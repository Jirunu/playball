# S15P21A503-177 — 관리자 이벤트 생성 API 결과

| | |
|---|---|
| 티켓 | [S15P21A503-177](https://ssafy.atlassian.net/browse/S15P21A503-177) — **[BE] 관리자 이벤트 생성 API 구현** |
| 브랜치 | `feature/S15P21A503-177-admin-create-event` |
| 계획서 | [`docs/plan/backend/S15P21A503-177-admin-create-event.md`](../../plan/backend/S15P21A503-177-admin-create-event.md) |
| 결과 | **관리자가 이벤트를 만들 수 있게 됐다.** 대기소에 표시용 메타를 남기고 온체인 생성을 요청한 뒤 즉시 응답한다. 결합 키를 `metadataHash` 로 옮겨 "POST 시점에 이벤트 번호를 모른다" 는 막힘을 풀었다 |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

이 기능은 **하나의 이벤트가 두 곳에 나뉘어 저장된다**는 사실 위에 서 있다.

| 말 | 뜻 |
|---|---|
| **체인** | 스마트컨트랙트(`PredictionMarket`). 마감 시각·베팅 범위 같은 **숫자**와 해시만 저장한다. 제목·선택지 같은 글자는 올리지 않는다 |
| **대기소** | `pending_event_metadata` 테이블. 관리자가 입력한 **글자**가 여기 있다. 관리자 API 가 쓰고 인덱서가 읽는다 |
| **인덱서** | 체인 로그를 읽어 DB 프로젝션을 만드는 컴포넌트. **온체인 유래 데이터를 DB 에 쓰는 유일한 주체**다(ADR-0002) |
| **`metadataHash`** | 제목·설명·라벨 배열·경기 시작 시각을 뭉쳐 만든 지문. 체인에 커밋되고, **이 티켓에서 대기소의 결합 키가 됐다** |
| **결합** | 로그(숫자)와 대기 줄(글자)을 합쳐 `betting_events` 한 줄을 만드는 일. 인덱서가 한다 |
| **장기 잔류** | 대기 줄은 있는데 `betting_events` 에 짝이 없는 상태. 어딘가 실패했다는 신호다 |

```
관리자 폼
   │  POST /api/v1/admin/betting-events
   ▼
① 해시 계산 → ② 대기소 INSERT → ③ 트랜잭션 전송 → ④ 201 즉시 응답
                                   ⋯ 채굴 ⋯
                        ⑤ 인덱서: 로그의 metadataHash 로 ②를 찾아 결합
                                   ▼
                          betting_events + betting_options  → 목록 화면
```

---

## 1. 무엇이 막혀 있었나 — 이 티켓의 실제 내용

컨트랙트(`-176`)도 전송 클라이언트(`-153`)도 인덱서 핸들러(`-178`)도 이미 머지돼 있었다.
**출발점만 없었다.** 그런데 만들려고 보니 대기소에 넣을 값 하나가 비어 있었다.

```solidity
eventId = ++_eventCount;   // 채굴될 때 정해진다
```

인덱서는 대기 줄을 `chainEventId`(= 온체인 이벤트 번호)로 찾게 돼 있었는데,

- 상태를 바꾸는 함수의 `returns (uint256)` 는 **호출자에게 도달하지 않는다**
- `-153` 이 `tx.wait()` 를 부르지 않기로 했다 (`SentTx` 주석: "영수증이 아니다")
- `_eventCount` 는 `private` 라 미리 읽을 수도 없다

즉 **`NOT NULL @unique` 컬럼에 넣을 값이 없어서 INSERT 자체가 불가능**했다.

### 결정 — 결합 키를 `metadataHash` 로

`-176` 결과 문서에는 *"영수증에서 `eventId` 를 꺼내는 안(1안)으로 백엔드 채택"* 이라고
기록돼 있었다. 재검토해서 **뒤집었다.** 이예준 님(`-178` 담당)과 합의했고, 그 문서
§4-3-1 에 정정 블록을 넣었다.

| | 1안 (영수증에서 번호) | **채택: `metadataHash` 결합** |
|---|---|---|
| 흐름 | 전송 → 채굴 대기 → 로그 파싱 → INSERT | 해시 계산 → INSERT → 전송 |
| 메타 유실 | ⚠️ 전송 성공 후 INSERT 전에 죽으면 제목·라벨이 사라지고 **장기 잔류에도 안 뜬다** | 없다 |
| reorg | ⚠️ `wait(1)` vs 인덱서 5컨펌 | 무관 |
| 즉시 응답 (완료 기준) | ❌ 채굴을 기다린다 | ✅ |
| `-153` 포트·목 어댑터 | 변경 필요 | 그대로 |
| 중복 제출 | 못 막는다 | UNIQUE 가 막는다 |

**핵심은 이것 하나다** — `metadataHash` 는 API 가 직접 계산해 트랜잭션에 실어 보내고
로그에도 그대로 실려 온다. **양쪽이 처음부터 같은 값을 안다.** 그래서 채굴을 기다릴 이유가
없고, 대기 줄을 전송보다 **먼저** 넣을 수 있다.

---

## 2. 구조 — 무엇이 어디에 생겼나

```
be/
├── prisma/
│   ├── schema.prisma                                   (수정) PendingEventMetadata
│   └── migrations/20260902174612_pending_metadata_hash_category/
├── src/
│   ├── app.module.ts                                   (수정) BettingEventsModule 등록
│   ├── common/
│   │   ├── auth/admin.guard.ts                         (신규) 관리자 인가
│   │   └── errors/codes.ts                             (수정) 에러 코드 3종
│   ├── indexer/handlers/
│   │   ├── event-created.ts                            (수정) category 출처 연결
│   │   └── event-created.spec.ts                       (수정) 픽스처
│   └── modules/betting-events/                         (신규)
│       ├── admin-betting-events.controller.ts
│       ├── betting-events.service.ts
│       ├── betting-events.service.spec.ts
│       ├── betting-events.module.ts
│       └── dto/
│           ├── create-betting-event.request.dto.ts
│           ├── create-betting-event.response.dto.ts
│           ├── stale-pending-events.query.dto.ts
│           └── stale-pending-events.response.dto.ts
└── test/
    ├── admin-create-event.e2e-spec.ts                  (신규)
    └── event-created.integration-spec.ts               (수정) 픽스처
docs/
├── ARCHITECTURE.md                                     (수정) 엔드포인트 표 · 인가 설명
└── result/blockchain/S15P21A503-176-create-event.md    (수정) §4-3-1 정정
```

### 엔드포인트 둘

| 메서드 | 경로 | 인증 | 하는 일 |
|---|---|---|---|
| `POST` | `/api/v1/admin/betting-events` | 관리자 | 이벤트 생성. 201 로 `chainId`·`txHash`·`nonce` |
| `GET` | `/api/v1/admin/betting-events/pending` | 관리자 | 장기 잔류 대기 건 (`?staleMinutes=10`) |

### 스키마 변경

```diff
  model PendingEventMetadata {
+   metadataHash String  @unique @db.VarChar(66)   // 새 결합 키
+   category     String  @db.VarChar(50)           // betting_events.category 의 유일한 출처
-   chainEventId String  @unique @db.VarChar(100)
+   chainEventId String? @unique @db.VarChar(100)  // 지우지 않는다 — 아래 참조
```

**`chainEventId` 를 남긴 이유.** 지우면 `-178` 핸들러의 `findUnique({ where: { chainEventId } })`
가 컴파일되지 않는다. 그 파일의 조회 키 전환은 이예준 님 요청으로
[S15P21A503-264](https://ssafy.atlassian.net/browse/S15P21A503-264) 로 분리했으므로,
NOT NULL 만 풀어 **두 MR 이 각각 독립적으로 초록불**이 되게 했다. 컬럼 삭제는 `-264` 가 한다.

> ⚠️ **그래서 이 MR 만으로는 결합이 아직 동작하지 않는다.** 내 API 가 넣는 줄은
> `chainEventId` 가 비어 있고 핸들러는 아직 그 값으로 찾는다. `-264` 가 들어와야 완성이다.
> 이 경로를 실제로 쓰는 곳이 아직 없어 다른 기능에는 영향이 없다.

---

## 3. 코드 — 파일별로 무엇을 왜

### 3-1. `betting-events.service.ts` — 순서가 설계다

```ts
assertConsistent({ startsAt, closesAt, minBet, maxBet });
const metadataHash = computeMetadataHash({ title, description: null, labels, startsAt });
await this.savePending(...);        // ② 전송보다 먼저
const sent = await this.adminTx.createEvent({ metadataHash, closesAt, optionCount, ... });
return { chainId, txHash, nonce: sent.nonce.toString() };
```

**②가 ③보다 앞인 것이 이 파일의 요점이다.** 반대면 전송 성공 직후 서버가 죽었을 때
제목·라벨이 메모리에만 있어 사라진다. 지금 순서면 최악이 "짝 없는 대기 줄 한 줄" 이고,
그것은 장기 잔류 목록에 드러난다.

해시는 `packages/shared` 의 `computeMetadataHash` **하나로만** 계산한다. 인덱서가 같은
함수로 재계산해 온체인 값과 대조하므로, 구현이 둘이 되면 그 대조가 성립하지 않는다.

**전송 실패 시 대기 줄 처리를 사유로 나눴다.**

| 실패 | 브로드캐스트 됐나 | 대기 줄 | 응답 |
|---|---|---|---|
| `REVERTED` | 아니다 (ethers 가 `eth_estimateGas` 에서 먼저 던진다) | **지운다** | 422 `EVENT_CHAIN_REJECTED` |
| `INSUFFICIENT_GAS_FUNDS` | 아니다 | **지운다** | 502 `CHAIN_SEND_FAILED` |
| `NONCE_CONFLICT` · `CHAIN_UNREACHABLE` | **알 수 없다** | 남긴다 | 502 `CHAIN_SEND_FAILED` |

지우는 이유는 재시도 때문이다 — 남기면 같은 입력이 UNIQUE 에 걸려 409 로 막힌다.
남기는 이유는 그 반대다 — 지웠는데 실제로 갔으면 제목·라벨이 영영 사라진다.

**revert 만 4xx 인 이유**: 예외 필터가 5xx 의 `message` 를 지운다(내부 정보 보호).
revert 는 대부분 우리 검증이 놓친 입력 오류라, 5xx 로 두면 관리자가 사유를 못 본다.

### 3-2-0. 라벨 중복 차단 — 착수 후 추가된 완료 조건

프론트 폼은 이미 막고 있었다(`AdminEventCreate.tsx`: *"두 선택지를 다르게 입력하세요."*).
그런데 **서버에는 검사가 없어서 API 를 직접 부르면 통과했다.** 라벨은 해시에 들어가
생성 후 고칠 수 없으므로, 같은 이름 둘이 박히면 되돌릴 방법이 없다.

```ts
@ArrayUnique((label: string) => label.trim())
labels!: string[];
```

`trim` 후 비교하는 것까지 프론트와 맞췄다. 원문 그대로 비교하면 `'두산'` 과 `'두산 '` 이
**서버에서만 통과**해 두 검증이 어긋난다.

> **화면 검증은 사용자 편의이고, 규칙의 집행은 서버 몫이다.** 이 항목이 그 원칙을 어긴
> 자리였다. 다른 필드는 서버가 다 보고 있었는데 라벨 중복만 화면에만 있었다.

### 3-2. 필드 **사이의** 검증은 DTO 가 아니라 서비스에 있다

`closesAt` 이 미래인가 · 마감이 경기 시작보다 앞인가 · 최대 ≥ 최소.

class-validator 의 날짜 비교 데코레이터는 기준 시각이 **클래스 로드 시점에 굳어서**,
서버가 오래 떠 있으면 과거를 미래로 판정한다. 실패 모양은 `ValidationPipe` 와 맞췄다
(`VALIDATION_FAILED` + `details: [{ field, reasons }]`) — 클라이언트가 두 종류의 검증
실패를 다르게 다룰 이유가 없다.

**마감 < 경기 시작을 막는 것이 이 중 제일 중요하다.** 반대로 넣으면 경기가 시작된 뒤에도
베팅이 열려 있는데, 컨트랙트는 `startsAt` 을 모르고 DB 도 두 timestamp 로만 보므로
**아무 데서도 에러가 나지 않는다.** 게다가 `startsAt` 은 해시에 들어가 나중에 못 고친다.

### 3-3. `labels` 는 JSON 배열 문자열로 저장한다

```ts
labels: JSON.stringify(request.labels)   // '["두산 베어스","LG 트윈스"]'
```

`PendingEventMetadata.labels` 는 텍스트 **한 칸**이다. 형식은 읽는 쪽(`-178`)이 먼저
고정했고 이 티켓이 그것을 따랐다. 다른 형식으로 쓰면 **예외가 아니라 조용히 결합이 안 된다** —
핸들러가 `JSON.parse` 에 실패해 그 이벤트를 건너뛴다. 그래서 유닛·e2e 양쪽에서 이 문자열을
그대로 단정해 못 박았다.

### 3-4. `admin.guard.ts` — 저장소의 첫 인가 장치

`request.user.role !== 'ADMIN'` 이면 403. 인증은 전역 가드가 이미 끝냈고, 이 가드는
그 결과의 `role` 만 본다.

**전역이 아니라 컨트롤러에 붙인다.** 인증은 "기본이 잠금" 이 맞지만(빠뜨리면 401 로 드러난다)
인가는 라우트마다 다르다. `common/auth/` 에 둔 것은 `-191`(확정·취소)도 같은 판정이
필요한데 모듈 간 직접 import 가 금지돼 있기 때문이다.

### 3-5. `event-created.ts` — `category` 의 출처가 생겼다

```diff
- const CATEGORY_FALLBACK: CategoryFallback = 'KBO';
- category: CATEGORY_FALLBACK,
+ category: pending.category,
```

이예준 님이 걸어 둔 타입 장치가 의도대로 작동했다 — 컬럼을 추가하자
`CategoryFallback` 이 `never` 가 되어 `pnpm typecheck` 가 깨졌고, 그 자리를 고칠 수밖에
없었다. **테스트로는 안 잡히는 종류의 버그**(관리자가 고른 종목이 전부 `'KBO'` 로 박힘)를
컴파일러가 대신 잡아 준 사례다.

`update:` 분기에도 `category` 를 넣었다. replay 로 같은 로그를 다시 흘렸을 때 결과가
달라지지 않아야 하고, `title` 과 출처가 같기 때문이다.

### 3-6. 장기 잔류 조회 — 컬럼 없이 파생된다

```
장기 잔류 = 대기 줄은 있는데 betting_events 에 짝이 없다  (+ createdAt 임계)
```

`consumedAt` 같은 컬럼이 필요 없다. 인덱서가 **결합 후에도 대기 줄을 지우지 않기**
때문이다(`-178` 이 DB 원본 소유권과 replay 복구를 근거로 그렇게 정했다).

조인이 아니라 쿼리 두 번인 이유 — 두 테이블 사이에 FK 관계가 없어 Prisma 의 `none:` 을
쓸 수 없고, raw SQL 을 쓰면 타입이 사라진다. **정상 운영이면 비어 있어야 하는 목록**이라
규모를 걱정할 자리가 아니다.

이 화면이 드러내는 실패는 넷이다. 전부 지금은 서버 로그의 `warn` 한 줄로만 남는다.

```
트랜잭션이 체인에서 실패했다  ·  표시 메타가 바꿔치기됐다(해시 불일치)
선택지 개수가 로그와 다르다   ·  인덱서가 멈춰 있다
```

### 3-7. 프론트 계약을 그대로 맞췄다

`-233` 이 확정해 머지한 타입과 파서 기준이다. **프론트는 한 줄도 안 고쳤다.**

| | |
|---|---|
| 요청 | `{ title, category, labels, startsAt, closesAt, minBet, maxBet }` |
| 응답 | `{ chainId: number, txHash: string, nonce: string }` |

`nonce` 는 `SentTx` 에서 `number` 인데 **응답에서 문자열로 바꾼다** — 프론트
`parseCreateResult` 가 `typeof value.nonce !== 'string'` 이면 던진다. 인터셉터의 bigint
변환에 기대지 않고 DTO 에서 명시 변환한 이유는, 기대면 Swagger 문서와 실제 응답이
갈라지기 때문이다(문서는 DTO 타입 선언을 본다).

`description` 은 **받지 않는다.** 생성 폼에 입력칸이 없어 항상 비어 있고, 서버가 `null` 로
채운다. 해시 함수가 `null` 을 빈 문자열로 정규화하므로 나중에 칸이 생겨도 계산 규칙은
바뀌지 않는다.

---

## 4. 검증 결과

전부 실제로 돌렸다. Node 22(fnm), DB 는 `infra` 컨테이너 2종.

| 명령 | 결과 |
|---|---|
| `prisma migrate deploy` (dev 5442 · test 5443) | 적용 완료 |
| `pnpm --filter be exec tsc --noEmit` | 통과 |
| `pnpm lint` | 통과 |
| `pnpm depcruise` | `no dependency violations (135 modules, 420 dependencies)` |
| `pnpm --filter be test` (유닛) | **17 suites · 300 tests 통과** |
| `pnpm --filter be test:e2e` | **11 suites · 167 tests 통과** (todo 6) |
| 손수 확인 (§5-3) | 실제 로컬 체인 전송 · 프론트 연동 · 인덱서 동작 |

### 이 티켓이 새로 덮은 것

**유닛** (`betting-events.service.spec.ts`) — Prisma 목 + 포트 테스트 더블

- 공유 함수로 계산한 해시가 그대로 체인에 간다
- `labels` 가 `'["두산 베어스","LG 트윈스"]'` 로 저장되고 `description` 은 `null`
- **대기 줄이 전송보다 먼저 들어간다** (호출 순서)
- 응답의 `nonce` 가 문자열
- 전송 실패 4종 × 대기 줄 삭제/보존 · 상태 코드
- P2002 → 409 이고, 그때 체인에는 보내지 않는다
- 필드 관계 검증 3종이 400 + `details.field`

**e2e** (`admin-create-event.e2e-spec.ts`) — 실 DB · 전체 앱

- 토큰 없음 401 · 일반 회원 403 · 관리자 201
- 응답이 프론트 파서와 같은 조건을 만족하고 이벤트 번호가 없다
- 대기 줄에 해시·종목·JSON 라벨·`createdBy` 가 남는다
- 검증 실패 7종 400 + 정의되지 않은 필드 400 (**같은 라벨 둘 · 공백만 다른 라벨 둘** 포함)
- 같은 내용 두 번 → 409
- 장기 잔류: 방금 만든 건은 안 나오고, 임계를 넘기면 나오고, 짝이 생기면 빠진다

**포트 테스트 더블을 직접 만든 이유** — `MockAdminTxAdapter` 를 import 하면
`.dependency-cruiser.cjs` 의 `ports-only-no-adapter-import` 에 걸린다(`modules/` 에서
어댑터 구현체 직접 import 금지). 스펙도 같은 규칙 아래 있어서 15줄짜리 더블을 뒀다.

---

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. 🔴 결합은 `-264` 가 들어와야 완성된다

이 MR 은 대기 줄에 `metadataHash` 를 쓰지만 인덱서는 아직 `chainEventId` 로 찾는다.
**지금 이벤트를 만들면 목록에 뜨지 않는다.** 두 MR 을 각각 초록불로 두기 위한 의도된
중간 상태이고, [S15P21A503-264](https://ssafy.atlassian.net/browse/S15P21A503-264)(이예준)
가 조회 키를 옮기고 `chainEventId` 컬럼을 지우면 이어진다.

### 5-2. 완료 기준 중 못 채운 것 — "관리자 화면에서 확인"

티켓 완료 기준은 *"입력 검증 실패와 장기 잔류 대기 건을 **관리자 화면에서** 확인할 수 있다"*
이다. **백엔드까지만 했다.**

- 입력 검증 실패 → `VALIDATION_FAILED` + `details` 로 나가고, 프론트 생성 폼이 `message` 를
  이미 띄운다. 실질적으로 충족
- 장기 잔류 → **API 는 있는데 부르는 화면이 없다.** 그 화면은 FE 파트 티켓이다

### 5-3. 실제 체인·프론트로 손수 확인한 것 — 자동 테스트 밖의 검증

`-176` 결과 문서가 *"백엔드가 실제로 트랜잭션을 보내 성공하는 것"* 을 미확인 항목으로
남겨 뒀었다. **이 티켓에서 실물로 확인했다.**

**① 실제 로컬 체인 전송** (`pnpm chain:node` + `pnpm chain:deploy:local`, `CHAIN_ADAPTER=rpc`)

```
부팅 로그   AdminTxModule 관리자 전송 계정 0xf39Fd6e5…  = 컨트랙트 admin() 과 일치
POST 201    { chainId: 31337, txHash: 0xd49bc783…, nonce: "3" }
영수증      status 0x1 · block 4 · gasUsed 136,485
온체인 로그  EventCreated(eventId=1, metadataHash=0xb8c7f83e…,
                         closesAt=1788480137, optionCount=2, minBet=1000, maxBet=100000)
DB 대기 줄  metadataHash = 0xb8c7f83e…        ← 온체인 값과 완전히 일치
```

가장 큰 수확은 **`-153` 이 추정으로 박아 둔 ABI 조각이 배포된 컨트랙트와 맞는다는 확인**이다
(`ADMIN_FUNCTIONS` 주석: *"인자 타입 폭은 추정이다"*). 어긋났다면 셀렉터가 달라 전송 자체가
실패했을 것이다. 마감 시각 초 변환·`optionCount`·uint256 금액 인코딩도 로그의 값으로 확인됐다.

**② 프론트 연동** (`VITE_BETTING_EVENTS_ADAPTER=http`)

로그인 → `/admin/events/new` → 폼 제출 → 성공 화면(txHash 표시) → DB 대기 줄까지 확인했다.
프론트 `parseCreateResult` 가 `nonce` 를 `string` 으로 검사하므로, 이 화면이 떴다는 것
자체가 응답 계약이 맞았다는 뜻이다. **프론트는 한 줄도 고치지 않았다.**

**③ 인덱서가 예상 지점에서 멈추는 것도 확인했다** — `-264` 의 필요성이 실물로 드러난 자리다.

```
WARN [EventCreatedHandler] 대기 줄이 없어 건너뜀 — chainEventId=1
 LOG [IndexerService] 커서 전진 [market 0→5, token 0→5] (이벤트 1건, safeHead 5)
```

로그는 원장에 적재됐고, 핸들러가 옛 키(`chainEventId`)로 찾다가 못 찾고 건너뛰었다.
**던지지 않았고 커서는 전진했다** — 이벤트 하나가 인덱서 전체를 세우지 않는다는
`-178` 의 설계가 실물에서 지켜졌다. 원장에 로그가 남아 있으므로 `-264` 이후 replay 로
이 이벤트를 되살릴 수 있다.

**아직 못 한 것** — `betting_events` 가 실제로 만들어지는 **종단 흐름**은 `-264` 가 조회 키를
옮긴 뒤에야 가능하다.

> 검증 후 `be/.env` 는 `CHAIN_ADAPTER=mock` 으로 되돌렸다. 테스트로 만든 대기 줄과 원장·
> 커서도 정리했다(시드 데이터는 그대로).

### 5-4. 남은 위험

| 위험 | 상태 |
|---|---|
| 동일 메타 재생성이 409 로 막힌다 | 전송 실패 사유에 따라 대기 줄을 지운다(§3-1). 지우지 않는 두 경우는 장기 잔류 목록에 뜨므로 사람이 판단할 수 있다 |
| `category` 값 집합이 정해진 적 없다 | 문자열로 받는다. 종목이 늘면 상태값처럼 `@app/shared` 로 올리는 것이 안전하다(프론트 주석도 같은 판단) |
| 새 에러 코드 3종을 프론트가 모른다 | 프론트는 `code` 를 `string` 으로 받고 `message` 를 띄운다 — 화면이 코드로 분기하게 되면 그때 맞춘다 |
| `-176` 결과 문서의 합의를 뒤집었다 | 이예준 님과 합의 후 그 문서 §4-3-1 에 정정 블록을 넣었다. 이정태 님께 공유 필요 |
