# [S15P21A503-264] 생성 인덱서 핸들러 대기 줄 결합 키를 metadataHash 로 전환 — 결과 문서

| | |
|---|---|
| **티켓** | [S15P21A503-264](https://ssafy.atlassian.net/browse/S15P21A503-264) — `[BE] 생성 인덱서 핸들러 대기 줄 결합 키를 metadataHash 로 전환` |
| **상위 에픽** | [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) `[DEV] 1.2 관리자가 게임(이벤트)을 등록한다.` |
| **브랜치** | `feature/S15P21A503-264-metadata-hash-join` |
| **담당** | 이예준 · SP 2 · 우선순위 High · 라벨 BE |

### 완료 기준 달성 여부

- [x] `event-created.ts` 가 `metadataHash` 로 대기 줄을 조회한다
- [x] 유닛·통합 테스트 픽스처가 새 키를 쓴다
- [x] 쓰이지 않게 된 `pending_event_metadata.chainEventId` 컬럼을 제거한다 (마이그레이션 `20260903014142_remove_pending_chain_event_id`)
- [x] 해시 재계산 대조가 그대로 유지된다 (표시 메타 바꿔치기 검출)

---

## §1 무엇을 바꿨나

### 1-1. DB 스키마 및 마이그레이션
* [`be/prisma/schema.prisma`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/prisma/schema.prisma):
  * `PendingEventMetadata` 모델에서 불필요해진 `chainEventId String? @unique` 컬럼 삭제
  * `metadataHash` 단일 결합 키에 맞게 모델 주석 정리
* [`be/prisma/migrations/20260903014142_remove_pending_chain_event_id/migration.sql`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/prisma/migrations/20260903014142_remove_pending_chain_event_id/migration.sql):
  * `DROP COLUMN "chainEventId"` 마이그레이션 생성 및 적용

### 1-2. 인덱서 핸들러
* [`be/src/indexer/handlers/event-created.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/indexer/handlers/event-created.ts):
  * 조회 쿼리를 `where: { metadataHash: args.metadataHash }` 로 전환
  * `computeMetadataHash(pending) !== args.metadataHash` 위변조 검출 및 `labels.length !== args.optionCount` 일치 검증 100% 보존
  * 건너뜀 경고 로그 포맷을 `metadataHash=${args.metadataHash} eventId=${args.eventId}` 로 보강

### 1-3. 테스트 스위트 보정
* [`be/src/indexer/handlers/event-created.spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/indexer/handlers/event-created.spec.ts):
  * `pendingRow` 에서 `chainEventId` 제거
  * `findUnique` 가 `where: { metadataHash: MATCHING_HASH }` 로 호출되는지 단정 추가 (26/26 passed)
* [`be/test/event-created.integration-spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/test/event-created.integration-spec.ts):
  * `putPending` 과 `emitCreated` 픽스처가 `titleOf`/`hashOf` 헬퍼를 통해 실제 `metadataHash` 로 생성 및 조회하도록 갱신 (15/15 passed)
* [`be/test/rpc-chain.integration-spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/test/rpc-chain.integration-spec.ts):
  * `cleanUp` 및 `seedDbRows` 에서 `metadataHash: METADATA_HASH`, `category: 'KBO'` 로 교체하고 미사용 매개변수 정리

---

## §2 검증 결과

### 2-1. 단위 및 통합 테스트
```bash
# 1. 생성 핸들러 단위 테스트
pnpm --filter be test src/indexer/handlers/event-created.spec.ts
# PASS: 26 passed, 26 total

# 2. 생성 결합 및 Replay 통합 테스트
pnpm --filter be exec jest --config ./test/jest-e2e.json test/event-created.integration-spec.ts
# PASS: 15 passed, 15 total

# 3. 관리자 이벤트 생성 e2e 테스트
pnpm --filter be exec jest --config ./test/jest-e2e.json test/admin-create-event.e2e-spec.ts
# PASS: 18 passed, 18 total

# 4. 전체 백엔드 단위 테스트
pnpm --filter be test
# PASS: 18 test suites, 354 passed, 354 total

# 5. 전체 백엔드 E2E / 통합 테스트
pnpm --filter be test:e2e
# PASS: 12 test suites, 199 passed, 215 total (10 skipped, 6 todo)
```

### 2-2. 정적 분석
```bash
pnpm lint && pnpm typecheck && pnpm depcruise
# ESLint: Done (0 errors, 0 warnings)
# TypeScript: Done (0 errors)
# Dependency-cruiser: Done (0 violations)
```

---

## §3 아키텍처 규칙 준수 확인

* **규칙 1 (도메인 규칙 중복 금지):** 해시 계산은 `@app/shared` 의 단일 함수 `computeMetadataHash` 만을 사용하며 백엔드에 중복 구현하지 않음.
* **규칙 2 (온체인 유래 데이터 단일 기록자):** `betting_events` 및 `betting_options` 생성·수정은 `indexer/handlers/event-created.ts` 트랜잭션 내에서만 안전하게 실행됨.
* **규칙 3 (모듈 경계):** `pnpm depcruise` 검증 통과 (137 modules, 432 dependencies checked, 0 violations).
* **규칙 4 (추상화):** 불필요한 추상화 레이어를 추가하지 않고 기존 Prisma 트랜잭션 클라이언트와 핸들러 구조를 최소 변경으로 완성함.

---

## §4 남은 작업 / 후속 티켓

* 없음 — 관리자 이벤트 생성(`-177`)과 인덱서 핸들러 대기 줄 결합 키 전환(`-264`)이 완벽하게 맞물려 이벤트 생성 파이프라인이 최종 완료됨.
