# [S15P21A503-264] 생성 인덱서 핸들러 대기 줄 결합 키를 metadataHash 로 전환 — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-264](https://ssafy.atlassian.net/browse/S15P21A503-264) — `[BE] 생성 인덱서 핸들러 대기 줄 결합 키를 metadataHash 로 전환` |
| **상위 에픽** | [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) `[DEV] 1.2 관리자가 게임(이벤트)을 등록한다.` |
| **브랜치** | `feature/S15P21A503-264-metadata-hash-join` |
| **담당** | 이예준 · SP 2 · 우선순위 High · 라벨 BE |

**완료 기준 (티켓 원문)**
* `event-created.ts` 가 `metadataHash` 로 대기 줄을 조회한다
* 유닛·통합 테스트 픽스처가 새 키를 쓴다
* 쓰이지 않게 된 `pending_event_metadata.chainEventId` 컬럼을 제거한다 (마이그레이션)
* 해시 재계산 대조가 그대로 유지된다 (표시 메타 바꿔치기 검출)

---

## §1 왜 이 작업이 필요한가

### 1-1. 배경 — 왜 chainEventId 에서 metadataHash 로 결합 키를 바꾸었나

관리자 이벤트 생성 API(`-177`)는 관리자가 `POST /api/v1/admin/betting-events` 를 호출했을 때:
1. `metadataHash` 를 먼저 계산하고
2. DB 대기소(`pending_event_metadata`)에 제목·라벨·카테고리 메타데이터를 저장한 뒤
3. 관리자 트랜잭션 클라이언트(`AdminTxClient`)로 온체인 `createEvent` 트랜잭션을 브로드캐스트한다.

이 시점에 **온체인 `eventId` 를 알 수 없다.** 온체인 `eventId` 는 블록이 채굴되는 시점에
컨트랙트가 `++_eventCount` 로 배정하며, `AdminTxClient` 는 빠른 응답과 논스 분리를 위해
`tx.wait()` 를 기다리지 않고 즉시 영수증(`txHash`)만 반환하기 때문이다 (ADR-0002, ADR-0006).

반면 `metadataHash` 는 **API 가 직접 계산해 온체인 트랜잭션 인자로 실어 보내는 값**이므로,
**API 와 온체인 로그가 처음부터 같은 값**을 공유한다.

### 1-2. 두 단계 분리 머지 전략의 완결

`-177` 은 `pending_event_metadata` 에 `metadataHash` 컬럼을 추가하고, 기존 `chainEventId` 는
`nullable` 로 변경해 두었다 (독립 빌드 및 머지 가능하게 하기 위함).
이제 이 티켓(`-264`)이:
1. 핸들러(`event-created.ts`)의 조회 쿼리를 `where: { metadataHash: args.metadataHash }` 로 전환하고
2. 스키마에서 쓰이지 않는 `chainEventId` 컬럼을 완전히 삭제(마이그레이션)하여 결합 파이프라인을 최종 완성한다.

---

## §2 현재 상태 — 무엇이 있고 무엇이 바뀌어야 하나

| 대상 | 현재 상태 | 이 티켓에서의 변경 |
|---|---|---|
| `be/prisma/schema.prisma` | `chainEventId String? @unique` 잔류 | **컬럼 삭제 + 마이그레이션 생성** |
| `event-created.ts` | `where: { chainEventId: args.eventId }` 로 조회 | **`where: { metadataHash: args.metadataHash }` 로 전환** |
| `event-created.spec.ts` | `pendingRow` 에 `chainEventId` 포함 | `chainEventId` 제거, `metadataHash` 기준 단정 |
| `event-created.integration-spec.ts` | 자리표시자 해시(`0x00...1`) 사용 | **실제 `MATCHING_HASH` 기반 조회로 전환 (고유 해시 헬퍼 도입)** |
| `rpc-chain.integration-spec.ts` | `pendingEventMetadata` 에 `chainEventId` 주입 | **`chainEventId` 제거, `metadataHash` 및 `category` 주입** |

---

## §3 무엇을 할 것인가 — 파일 단위

### 3-1. `be/prisma/schema.prisma` 및 마이그레이션
* `model PendingEventMetadata` 에서 `chainEventId String? @unique @db.VarChar(100)` 삭제
* 스키마 주석 갱신 (더 이상 전환 예정 안내가 아닌, `metadataHash` 단일 결합 키에 대한 깔끔한 설명으로 정리)
* `pnpm --filter be exec prisma migrate dev --name remove_pending_chain_event_id` 실행
* `pnpm generate` 로 최신 Prisma Client 갱신

### 3-2. `be/src/indexer/handlers/event-created.ts`
* 조회 쿼리 전환:
  ```typescript
  const pending = await tx.pendingEventMetadata.findUnique({
    where: { metadataHash: args.metadataHash },
  });
  if (pending === null) {
    logger.warn(`대기 줄이 없어 건너뜀 — metadataHash=${args.metadataHash} eventId=${args.eventId}`);
    return;
  }
  ```
* **대조 로직(표시 메타 바꿔치기 검출 및 optionCount 일치 검사)은 그대로 유지**:
  * 조회는 `metadataHash` 로 하지만, DB 대기소 내부의 `title`, `description`, `labels`, `startsAt` 이
    직접 변조되었을 경우 `computeMetadataHash(pending) !== args.metadataHash` 에서 정확히 걸러진다.

### 3-3. `be/src/indexer/handlers/event-created.spec.ts`
* `pendingRow` 에서 `chainEventId` 제거
* `findUnique` 가 `where: { metadataHash: MATCHING_HASH }` 로 호출되었는지 단정
* 경고 로그 메시지 변경에 맞추어 스펙 확인

### 3-4. `be/test/event-created.integration-spec.ts`
* `putPending` 헬퍼에서 `chainEventId` 제거
* 복수 이벤트 픽스처 생성 시 `@unique` 제약을 만족하도록 고유 메타 해시 헬퍼 함수 도입 (`hashOf(title)`)
* 단정문에서 `pendingEventMetadata` 조회 시 `where: { metadataHash }` 로 변경

### 3-5. `be/test/rpc-chain.integration-spec.ts`
* `seedDbRows` 및 `cleanUp` 에서 `pendingEventMetadata` 의 `chainEventId` 컬럼 참조를 제거하고, `metadataHash: METADATA_HASH`, `category: 'KBO'` 로 수정

---

## §4 검증 계획

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 마이그레이션 및 Prisma Client 정상 생성 | `pnpm migrate` ➔ `pnpm generate` 성공 |
| 2 | 핸들러 유닛 테스트 통과 | `pnpm --filter be test src/indexer/handlers/event-created.spec.ts` |
| 3 | 결합 및 Replay 통합 테스트 통과 | `pnpm --filter be exec jest --config ./test/jest-e2e.json test/event-created` |
| 4 | 관리자 이벤트 생성 e2e 통과 | `pnpm --filter be exec jest --config ./test/jest-e2e.json test/admin-create-event` |
| 5 | 실제 체인 opt-in 통합 테스트 통과 | `pnpm --filter be exec jest --config ./test/jest-e2e.json test/rpc-chain` |
| 6 | 전체 백엔드 단위 및 e2e 통과 | `pnpm --filter be test` (339 passed) & `pnpm --filter be test:e2e` (181 passed) |
| 7 | 린트, 타입체크, depcruise | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` 0 violations |

---

## §5 하지 않을 것

* `betting_events.chainEventId` 는 온체인 이벤트 ID(`eventId`)를 보관하는 프로젝션 컬럼이므로 건드리지 않는다 (`pending_event_metadata` 의 컬럼만 삭제).
* 관리자 이벤트 생성 API(`betting-events.service.ts`) 로직을 변경하지 않는다 (`-177` 에서 이미 `metadataHash` 기반으로 생성하도록 구현 완료됨).
* 해시 재계산 검증 로직(`computeMetadataHash`)을 제거하지 않는다 (바꿔치기 검출을 위해 반드시 유지).

---

## §6 열린 질문

* **Q1.** 계획서 내용이 실제 코드베이스의 요구사항(`schema.prisma`, `event-created.ts`, 통합/실체인 테스트 3종)을 100% 빈틈없이 반영하고 있습니다. 계획대로 구현 및 마이그레이션을 진행할까요?

> **⛔ 여기서 멈춘다.** 사용자 승인을 받은 후 코드 변경 및 마이그레이션을 시작한다.
