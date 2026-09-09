# S15P21A503-408 — 참가 내역에 정산 근거 금액 제공 계획

> 이 문서는 407번 작업 중에 **사전 계획**으로 먼저 썼고, 407 머지 후 착수하며 갱신했다.
> §5 의 저장 타입은 사용자 결정으로 `String?` 에서 **`BigInt?` 로 바뀌었다.**

## 1. 티켓

- 링크: [S15P21A503-408](https://ssafy.atlassian.net/browse/S15P21A503-408)
- 제목: **[BE] 참가 내역에 정산 근거 금액 제공**
- 브랜치: `feature/S15P21A503-408-claims-settlement-pool` ← `develop`
- 기준 커밋: `08deadf` — 407번 머지 직후의 `develop`
- 담당: 조은진. Jira 담당자와 로그인 계정 accountId 일치를 확인했다.
- 상태: 착수하며 `해야 할 일` → **`진행 중`** 으로 바꿨다. 우선순위 Medium, 스토리 포인트 미지정, 스프린트 미지정 백로그.
- 상위 에픽: [S15P21A503-95](https://ssafy.atlassian.net/browse/S15P21A503-95) — [DEV] 1.6 정산액이 결정된다.
- 구현 스토리: [S15P21A503-138](https://ssafy.atlassian.net/browse/S15P21A503-138) — Slice 1.6.1 정산액이 자동 산출된다
- 선행: [S15P21A503-406](https://ssafy.atlassian.net/browse/S15P21A503-406) (완료) — 프론트 API 요청 문서 확인
- 형제: [S15P21A503-407](https://ssafy.atlassian.net/browse/S15P21A503-407) (**완료**, `08deadf` 로 머지) — 같은 조회 파일을 만졌다
- 관련: [S15P21A503-409](https://ssafy.atlassian.net/browse/S15P21A503-409) — 본인 조회 경로 전환 (별개 작업)
- FE 요청 원문: [`fe/docs/api/my-bets-settlement-pool.md`](../../../fe/docs/api/my-bets-settlement-pool.md) · [S15P21A503-399](https://ssafy.atlassian.net/browse/S15P21A503-399)

완료 기준 원문:

> 정산 전·취소는 null, 정산된 실제 0은 "0"으로 구분한다. 기존 데이터 보충과 이벤트 재처리·replay 후 값 일치, 금액 정밀도, 목록/단건 응답을 검증한다. rake는 전체 수수료 금액이며 적중자 0명일 때 전체 풀과 같을 수 있다. 배당 계산·지급 로직은 변경하지 않는다.

티켓이 **컬럼 저장을 우선안**으로 지정했고, **저장 타입과 기존 정산 데이터 보충 방식은 이 계획서에서 확정**하라고 요구한다. 아래 §5·§6이 그 두 결정이다.

## 2. 왜 이 작업이 필요한가

`GET /api/v1/me/claims` 는 `payoutAmount` 하나만 준다. FE 의 [S15P21A503-344](https://ssafy.atlassian.net/browse/S15P21A503-344) 가 참가 내역 각 줄에 **산정 근거 표**를 붙였는데 채울 값이 없다.

```
수령 가능        2,375 P
├ 전체 풀       10,000 P   ← totalPool
├ 승자 측 풀     4,000 P   ← winnerPool
└ 수수료           500 P   ← rake
```

세 값은 이미 `EventSettled` 로그로 들어온다. `settle.ts` 가 배당 계산에 쓰고 **버린다** — `betting_events` 에 대응 컬럼이 없다. 그래서 응답에 실을 값이 없다.

FE 파서는 세 필드를 `optionalNullableString` 으로 읽어서 **오류가 나지 않는다.** 실서버에 붙이면 표는 그려진 채 세 칸만 `확인할 수 없음` 이 된다. 붙이는 사람이 "원래 이런 화면인가" 하고 지나칠 수 있어서 오히려 더 위험하다.

FE 는 "안 되면 프론트에서 계산하지 않고 표를 걷어내겠다" 고 적었다. 파리뮤추얼 나눗셈을 화면이 다시 구현하면 내림 처리 한 자리 차이로 *받지 못할 금액*을 사용자에게 보여주게 되기 때문이다. **온체인이 정본인 값을 화면이 짐작하게 두지 않는다** — 그래서 BE 가 준다.

## 3. 현재 상태

**들어오는 값 — 이미 다 있다**

- `be/src/clients/chain/watched-events.ts` — `event EventSettled(uint256 indexed eventId, uint8 winningOptionIndex, uint256 totalPool, uint256 winnerPool, uint256 rake)`
- `be/src/indexer/handlers/args.ts:237` `parseEventSettled` 가 세 값을 이미 `bigint` 로 정규화한다. **파서는 손댈 것이 없다.**
- `be/src/indexer/handlers/settle.ts:41` 이 구조분해로 받아 `netPool = totalPool - rake`, `payoutAmount = floor(amount × netPool / winnerPool)` 에만 쓰고 버린다.

**저장 자리 — 없다**

- `be/prisma/schema.prisma:223` `BettingEvent` 에 대응 컬럼이 없다. 정산 결과로 남는 것은 `status` · `winningOptionIndex` · `settledAt` 뿐이다.
- `chain_events.args` (JSON) 에 원본 로그가 그대로 남아 있다 — 보충의 재료가 여기 있다.

**나가는 자리**

- `claims.service.ts` 의 `CLAIM_SELECT` · `toClaimItem` 을 목록(`listMyClaims`)과 단건(`getMyClaim`)이 공유한다. 한 곳만 고치면 두 응답이 함께 바뀐다.
- `dto/my-claims.response.dto.ts` 의 `MyClaimItemDto` 가 목록 항목·단건 공통 DTO 다.
- `CLAIM_SELECT.event` 가 이미 `title` · `status` · `winningOptionIndex` · `settledAt` 을 뽑고 있다. **조인이 이미 있어서 추가 질의가 필요 없다.**

**재처리 · replay**

- `be/src/indexer/replay/` 가 프로젝션을 비우고 `chain_events` 를 `(blockNumber, logIndex)` 순으로 **폴러와 같은 `HANDLERS` 로** 재실행한다.
- `resetProjections` 는 `bets` · `aiContents` 가 붙은 `betting_events` 행을 **지우지 않고 남긴다.** 남은 행은 `EventCreated` 의 멱등 upsert 로 갱신되고, 이어서 `EventSettled` 의 `update` 가 정산 칸을 다시 쓴다. → **핸들러에 쓰기를 넣으면 replay 가 그대로 보충 경로가 된다.**
- `be/test/settle.integration-spec.ts:201` 이 이미 `ReplayService` 를 실제로 돌려 멱등성을 단언한다. 완료 기준의 "replay 후 값 일치" 를 검증할 자리가 이미 있다.
- ⚠️ `be/test/replay.integration-spec.ts` 는 전부 `it.todo` 다 (인계 대기). replay **자체**의 테스트는 없고, 위 settle 통합 테스트가 실질적인 유일한 replay 검증이다.

**기타**

- 407번이 `claims.service.ts` · `my-claims.response.dto.ts` · `claims.service.spec.ts` · `claim.e2e-spec.ts` 를 먼저 만졌다. **머지를 확인하고 그 위에서 착수했다** (`08deadf`). `CLAIM_SELECT` 에 `mileageGrant` 가, `toClaimItem` 에 `mileageAmount` 가 이미 들어와 있다 — 같은 자리에 세 필드를 더한다.
- 배당 산식·지급 경로(`payoutAmount` 계산, `claimFor`, 잔액 증액)는 **읽기만 한다.**

## 4. 무엇을 할 것인가 — 파일별

| 파일 | 변경 내용 |
|---|---|
| `be/prisma/schema.prisma` | `BettingEvent` 에 `totalPool` · `winnerPool` · `rake` 세 컬럼 추가 (타입은 §5). 주석으로 *정산 로그 스냅샷 · 표시 전용 · 취소는 null* 을 못박는다 |
| `be/prisma/migrations/<타임스탬프>_settlement_pool_amounts/` | `pnpm migrate` 가 생성. nullable 컬럼 추가라 기존 행에 영향 없음 |
| `be/src/indexer/handlers/settle.ts` | `handleEventSettled` **1번 단계** `bettingEvent.update` 의 `data` 에 세 값을 함께 싣는다. 새 쿼리·새 단계를 만들지 않는다. `handleEventCancelled` 는 손대지 않는다 (취소 = null) |
| `be/src/modules/claims/claims.service.ts` | `CLAIM_SELECT.event.select` 에 세 컬럼 추가. `toClaimItem` 입력 타입과 반환에 세 필드 매핑 |
| `be/src/modules/claims/dto/my-claims.response.dto.ts` | `totalPool` · `winnerPool` · `rake` (`string \| null`) 추가. `type: String`, `nullable: true`. 설명에 **`null` 과 `"0"` 의 차이**, **rake 는 비율이 아니라 금액**, **적중자 0명이면 rake 가 totalPool 과 같을 수 있음** 을 적는다 |
| `be/src/indexer/handlers/settle.spec.ts` | 정산 시 세 값이 `update` 에 실리는지, 취소는 안 실리는지 단위 검증 |
| `be/src/modules/claims/claims.service.spec.ts` | 목록·단건에서 값 있음 / `null` / `"0"` / 안전 정수 범위 밖 값 검증 |
| `be/test/settle.integration-spec.ts` | 기존 replay 멱등 테스트에 세 컬럼 단언 추가. 적중자 0명 케이스에 `rake === totalPool` 단언 추가 |
| `be/test/claim.e2e-spec.ts` | 실제 DB 에서 목록·단건 응답의 세 필드와 상호 동등성 검증 |
| `docs/api_convention.md` | §5 금액 규칙에 세 필드 계약을 `mileageAmount` 문단과 같은 자리에 짧게 추가 |
| `fe/docs/api/my-bets-settlement-pool.md` | **반영됨으로 닫는다.** §4 에서 고른 방법(A)과 §6 질문의 답(**rake 는 금액이 맞다**)을 적는다. FE 코드·화면은 건드리지 않는다 |
| `docs/result/backend/S15P21A503-408-claims-settlement-pool.md` | 구현 후 구조 → 코드 → 검증 → 남은 위험 순으로 작성 |

### 응답 의미표

| 상황 | `totalPool` · `winnerPool` · `rake` |
|---|---|
| 정산 완료(`SETTLED`), 값이 저장돼 있음 | 각각 정수 문자열 |
| 정산 완료, 실제 값이 0 (참여 0건 등) | `"0"` — `null` 과 다르다 |
| 정산 완료, 적중자 0명 | 값 그대로. `winnerPool = "0"` 이고 **`rake` 가 `totalPool` 과 같을 수 있다** |
| 정산 전 (`OPEN` · `CLOSED`) | `null` |
| 취소 (`CANCELLED`) | `null` — 정산이 없었으므로 근거 금액도 없다 |
| 이번 변경 전에 정산된 과거 행, 보충 전 | `null` (§6 의 보충으로 채운다) |

세 값은 **경기 단위**다. 같은 경기에 참여한 모든 사용자가 같은 값을 본다 — 개인 정보가 아니다. 사용자마다 다른 것은 `payoutAmount` 뿐이다.

## 5. 결정 ① — 저장 타입은 `BigInt?`

티켓이 "집계 금액 범위에 맞는 저장 타입" 을 확정하라고 한 지점이다. 두 안을 놓고 **`BigInt?` 로 정했다.**

```prisma
totalPool  BigInt?
winnerPool BigInt?
rake       BigInt?
```

| | **채택: `BigInt?`** | 검토 후 기각: `String? @db.VarChar(78)` |
|---|---|---|
| 담는 범위 | PostgreSQL `BIGINT` = 최대 `9223372036854775807` (약 9.2 × 10^18) | uint256 전체 (78자리) |
| 저장소 일관성 | **금액 컬럼 15개가 전부 `BigInt` 다. 예외 0** | 첫 예외가 된다 |
| SQL 에서 숫자 취급 | 된다 (`SUM(rake)` 같은 후속 집계) | 캐스팅해야 한다 |
| 범위 초과 시 | 드라이버가 던져 인덱서 커서 정지 | 없음 |

**일관성을 골랐다.** 저장소의 금액 컬럼은 `mileageBalance` · `softBalance` · `hardBalance` · `softReserved` · `hardReserved` · `minBet` · `maxBet` · `amount` · `reservedSoft` · `reservedHard` · `payoutAmount` · `entryPrice` 까지 **전부 `BigInt` 이고 예외가 하나도 없다.** 여기서 셋만 문자열로 두면 `schema.prisma` 를 처음 보는 사람이 멈추고, 나중에 누적 수수료 같은 집계를 뽑을 때 캐스팅이 필요해진다.

> 응답 계약과 헷갈리지 않는다. `docs/api_convention.md` 의 *"금액은 항상 문자열"* 은 **응답** 규칙이고, 어느 저장 타입을 골라도 응답은 `.toString()` 한 문자열이다. 갈리는 것은 DB 컬럼 타입 하나뿐이었다.

### 기각한 안과 남는 위험

`String` 안의 논거는 **오버플로 시 인덱서가 조용히 멈춘다**는 것이었다. `totalPool` 은 개별 베팅액이 아니라 **합계**여서, `bets.amount` 하나가 `BIGINT` 에 담기는 것을 보장하는 사슬(`maxBet` 가 `BIGINT` 컬럼값 → S15P21A503-311 가 입구에서 막음)이 합계에는 적용되지 않는다.

**그 위험을 알고도 `BigInt?` 로 간다.** 근거는 셋이다.

1. **그 전제가 이미 시스템에 깔려 있다.** `payoutAmount` 도 `BIGINT` 이고 승자가 하나면 배당이 거의 `totalPool` 만큼 나온다 — *"totalPool 은 `BIGINT` 에 담긴다"* 는 이 컬럼들이 없어도 이미 참이어야 하는 조건이다.
2. **넘기려면 의도적인 값이 필요하다.** 경기당 지갑 1건 제약이 있어 `maxBet` 가 4.6 × 10^18 쯤인 경기에 지갑 둘이 최대로 걸어야 한다. 일어난 적 없는 상황이고, **예상에 근거한 것은 넣지 않는다** (CLAUDE.md §2-2).
3. **되돌리는 비용이 낮다.** 값이 아직 없거나 적을 때 `USING` 캐스팅 마이그레이션 한 번이다.

**다만 터지는 범위가 넓어지는 것은 사실이다.** 컬럼이 없을 때는 승자가 여럿이면 각 배당이 작아 무사히 지나갔고 적중자 0명이면 배당 쓰기 자체가 없어 안 터졌는데, 컬럼이 생기면 그 두 경우에도 `update` 가 던진다.

### ⟲ 구현 중 추가 — 넓힌 만큼만 되돌린다

> 사용자가 *"이번 티켓에서 막을 수 있는 것은 막자"* 고 해서 **범위 초과 시 세 칸을 비우고 정산을 계속하는 분기를 넣었다.** 계획 단계에서는 "핸들러에서는 할 일이 없다" 고 썼는데, 다시 보니 **할 일이 있었다 — 저장을 포기하는 것.**
>
> 계획 단계의 판단은 *"값을 버리면 완료 기준이 깨진다"* 였다. 그런데 버렸을 때의 상태(`null`)는 **이미 정의된 상태**다 — *"정산 근거를 알 수 없다"*. 반면 던지면 인덱서가 통째로 멈춰 **표시용 값 하나 때문에 정산 자체가 안 된다.** 둘을 견주면 비우는 쪽이 명백히 낫다.
>
> 셋을 **함께** 비운다. 담을 수 있는 값만 골라 넣으면 *"전부 `null` 이거나 전부 값"* 계약이 깨진다. 넘은 사실은 `logger.error` 로 남긴다.
>
> 이 분기의 효과는 **이 티켓 이전의 실패 범위로 정확히 되돌리는 것**이다. 승자 독식 케이스에서 `payoutAmount` 가 넘어 멈추는 것은 원래 있던 위험이고 그대로 남는다 — 그것까지 막는 자리는 여전히 **`maxBet` 입구**(이벤트 생성 검증)이고 이 티켓 밖이다 (§8).

> 저장은 `parsed.value` 의 `bigint` 를 그대로 쓴다. 응답에서만 `.toString()` 한다 — `payoutAmount` · `amount` 와 같은 경로다.

## 6. 결정 ② — 기존 정산 데이터 보충은 `pnpm replay`

**새 백필 스크립트를 만들지 않는다.** 저장소에 이미 그 일을 하는 도구가 있다.

`replay` 는 `chain_events` 를 순서대로 **폴러와 같은 `HANDLERS` 로** 재실행한다. 세 값을 쓰는 코드가 `handleEventSettled` 안에 있으므로, 컬럼 추가 + 핸들러 수정 후 `pnpm replay` 를 한 번 돌리면 원장에 `EventSettled` 로그가 남아 있는 모든 경기가 채워진다. 참여가 있는 `betting_events` 행은 `resetProjections` 가 지우지 않고 남기므로 베팅·수령 내역은 그대로다.

| | **채택: `pnpm replay`** | 대안: 일회성 백필 스크립트 |
|---|---|---|
| 새 코드 | 없음 | `chain_events.args` 재파싱 + update 약 30줄 |
| 라이브 처리와의 일치 | **같은 핸들러라 정의상 일치** | 파싱·기록 규칙이 두 벌이 된다 |
| 영향 범위 | 프로젝션 전체 | 세 컬럼만 |
| 검증 | `settle.integration-spec.ts` 가 이미 replay 를 돌린다 | 스크립트용 테스트를 따로 써야 한다 |
| 남는 것 | 없음 (일회성 실행) | 다 쓰고 지워야 할 파일 |

완료 기준이 어차피 **"이벤트 재처리·replay 후 값 일치"** 를 요구한다. 그 검증을 통과한 경로를 보충에도 쓰는 것이 자연스럽고, 같은 규칙이 두 곳에 생기지 않는다 (CLAUDE.md §2-2).

**한계를 명시한다.** 원장에 `EventSettled` 로그가 없는 경기는 replay 로도 채워지지 않고 `null` 로 남는다. 로컬 체인을 재기동해 원장이 끊긴 구간이 그렇다. 이 경우 화면은 "정산됐는데 근거 없음" 으로 보인다 — **추정값으로 메우지 않는다.** 결과 문서에 남긴다.

### ⚠️ 시드 데이터는 보충 대상이 아니다 — replay 가 지운다

`be/prisma/seed.ts` 는 `chain_events` 를 **한 줄도 만들지 않는다.** `bettingEvent.create` 로 행을 직접 꽂고 `chainEventId: seed-N` 을 붙이며, 베팅·AI 콘텐츠도 만들지 않는다. 그래서 replay 를 돌리면 두 단계로 사라진다.

1. `resetProjections` 가 *"`bets` 도 `aiContents` 도 없는 행"* 을 지운다 → **시드 이벤트 4건이 전부 여기 걸린다**
2. 원장에 그 경기들의 로그가 없으니 **다시 만들어지지 않는다**

replay 는 원장 유래 경기만 조정한다. 시드는 그 밖이다. 세 가지가 따라온다.

- **replay 후 `pnpm seed` 를 다시 돌려야 로컬 개발 데이터가 돌아온다.** 실행 순서에 넣는다
- 시드의 `SETTLED` 경기(`seed.ts:119`)는 재실행 후에도 세 컬럼이 `null` 이다. **계약을 깨지는 않는다** — 시드는 베팅을 하나도 만들지 않아서 그 경기가 `GET /me/claims` 에 애초에 나오지 않는다
- 로컬에서 근거 표에 값이 뜨는 것을 보려면 **모의 체인으로 실제 정산을 태워야 한다.** 시드에 세 값을 채워 넣는 것은 이 티켓에서 하지 않는다 (§8)

### 누가 무엇을 실행하는가 — replay 는 전원 의무가 아니다

| 대상 | 마이그레이션 (컬럼 추가) | `pnpm replay` (과거 값 보충) |
|---|---|---|
| 팀원 로컬 | **자동.** `pnpm dev` · `test:e2e` 앞의 `be/prisma/db-sync.mts` 가 `prisma migrate deploy` 를 돌린다 (S15P21A503-272). 아무것도 치지 않아도 된다 | **선택.** 과거 정산 행이 `null` 인 것은 개발을 막지 않고, 새로 정산되는 건은 자동으로 채워진다. 돌리는 사람은 `pnpm seed` 재실행을 함께 감수한다 |
| 배포 dev·prod | **자동.** `be/Dockerfile` 의 `migration` 스테이지가 API 컨테이너 교체 **전에** one-shot 으로 돈다 | **별개 결정.** 이 티켓에서 자동화하지 않는다. 인덱서·인프라 담당과 시점을 맞춘다 |

nullable 컬럼 추가라 기존 행을 변형하지 않고 테이블 전체 락도 걸리지 않는다. 배포 직후 상태는 **기존 정산 행 전부 `null`, 이후 정산분부터 값 있음** 이다.

🔎 **저장소만으로 확인되지 않은 것 둘.** 배포 DB 에 `pnpm seed` 를 돌린 적이 있는지, 배포 환경 인덱서가 어느 체인을 보는지. `contracts/deployments/` 에 `31337.json`(로컬 하드햇) 하나뿐이라 **배포 환경에 정산된 실데이터가 있는지 자체가 불확실하다.** 없으면 배포 환경 보충은 논점이 아니고, 있으면 실행을 인프라 담당과 잡는다. 착수 시 확인한다.

## 7. 검증 계획

1. **핸들러 쓰기 → 단위 테스트** (`settle.spec.ts`)
   - `EventSettled` 처리 시 세 값이 1번 단계 `update` 의 `data` 에 실린다 → 확인: mock `update` 호출 인자 단언
   - 적중자 0명(`winnerPool = 0`) 분기에서도 저장된다 → 확인: 조기 `return` **앞**에서 쓰는지 단언
   - `EventCancelled` 는 세 컬럼을 쓰지 않는다 → 확인: `update` 인자에 키가 없음
   - 실행: `pnpm --filter be test --runInBand settle.spec.ts`

2. **응답 매핑 → 단위 테스트** (`claims.service.spec.ts`)
   - 목록·단건이 같은 값을 낸다 → 확인: 두 메서드를 실제로 호출해 비교
   - 저장값 있음 → 정수 문자열, `null` → `null`, **저장된 `0` → `"0"`**
   - **금액 정밀도** (완료 기준): `9007199254740993n` 처럼 JS 안전 정수(`2^53-1`)를 넘는 값이 응답 문자열에서 그대로 나온다 → 중간에 `Number` 로 새지 않는지 고정하는 단언. `BIGINT` 상한 `9223372036854775807n` 도 함께 본다
   - 적중자 0명 데이터에서 `rake === totalPool` 이 그대로 나온다 (서버가 보정하지 않는다)
   - 실행: `pnpm --filter be test --runInBand claims.service.spec.ts`

3. **재처리·replay 후 값 일치 → 통합 테스트** (`settle.integration-spec.ts`, db-test 5443)
   - 폴러 처리 결과의 세 값 → `ReplayService` 실행 → **같은 값** (기존 멱등 테스트에 이어서)
   - 같은 `EventSettled` 로그를 두 번 처리해도 값이 흔들리지 않는다
   - 세 컬럼을 일부러 `null` 로 만든 뒤 replay 로 복구되는지 확인 → **§6 의 보충 경로를 그대로 시험하는 단언**
   - 실행: `pnpm --filter be test:e2e --runInBand settle.integration-spec.ts`

4. **목록/단건 응답 → e2e** (`claim.e2e-spec.ts`, db-test 5443)
   - 정산된 경기는 세 필드가 문자열, 정산 전·취소는 `null`
   - 목록 항목과 단건 응답의 세 필드가 서로 같다
   - 기존 사용자 범위·상태 필터·페이지·수령 회귀를 함께 돌린다
   - 실행: `pnpm --filter be test:e2e --runInBand claim.e2e-spec.ts`
   - 기존 `test:e2e` 스크립트가 테스트 DB 를 동기화한다. 개발 DB 에 돌리지 않는다. 환경 제약으로 못 돌리면 결과 문서에 명시한다

5. **스키마 → 마이그레이션**
   - `pnpm migrate` → `pnpm generate` 순서를 지킨다 (CLAUDE.md §7)
   - 생성된 SQL 이 nullable 컬럼 3개 추가인지 확인한다. 기존 데이터 변형·백필 SQL 이 섞이지 않았는지 본다

6. **MR 직전 → 정적 검사·diff 검토**
   - 루트에서 `pnpm lint`, `pnpm typecheck` 를 **각각 한 번**
   - 모듈 경계를 바꾸지 않으므로 `pnpm depcruise` 는 기본 실행 대상이 아니다. 경계를 건드리게 되면 계획을 갱신하고 실행한다
   - FE 코드·번들 변경이 없으므로 `fe:build` 는 대상이 아니다
   - `git status` · staged diff 로 범위·생성물·비밀값·다른 사람 변경 혼입을 확인한다

## 8. 하지 않을 것

- **배당 계산·지급 로직 변경** — `netPool`·`payoutAmount` 산식, `claimFor`, 잔액 증액 경로는 읽기만 한다 (완료 기준 명시)
- `EventCancelled` 처리 변경, 취소 경기에 근거 금액을 만들어 넣기
- 세 값을 BE 가 다시 계산하거나 교차 검증(`totalPool == winnerPool + 패배풀` 같은)해 보정하기 — 온체인 값이 정본이다
- `bets` 테이블에 컬럼 추가 (경기 단위 값을 참여 건마다 복제하지 않는다)
- `be/prisma/seed.ts` 에 세 값 채워 넣기 — 시드 경기는 베팅이 없어 `GET /me/claims` 에 나오지 않으므로 이 티켓의 계약과 무관하다 (§6)
- FE 파서·목업·화면 구현 — [S15P21A503-344](https://ssafy.atlassian.net/browse/S15P21A503-344) 의 표시는 FE 후속 작업이다
- [S15P21A503-409](https://ssafy.atlassian.net/browse/S15P21A503-409) 의 경로 전환, 407번의 `mileageAmount`
- 새 엔드포인트·새 의존성·행별 추가 쿼리·일회성 백필 스크립트
- 요청하지 않은 Jira 필드·스프린트·릴리스 지정, 커밋·push·MR

## 9. 열린 질문

1. ~~**저장 타입**~~ — **닫혔다.** 사용자 결정으로 `BigInt?` 를 쓴다 (§5). 오버플로 방어는 필요해질 때 `maxBet` 입구에 넣고, 이 티켓에서는 넣지 않는다.
2. **replay 실행 권한·시점** — §6 의 보충은 운영 실행이다. 티켓도 *"인덱서·스키마 담당자와 범위를 조율한다"* 고 적었다. 배포 환경에 정산 실데이터가 있는지부터 확인하고 실행 주체·시점을 맞춘다.
3. ~~**시드에 세 값을 채울까**~~ — **닫혔다.** 사용자 결정으로 **채우지 않는다** (§8). 시드는 베팅을 만들지 않아 시드 경기가 `GET /me/claims` 에 나오지 않으므로 채워도 볼 화면이 없다. 테스트에서 필요할 때만 픽스처로 넣는다.
4. ~~**407 머지 대기**~~ — **해소됐다.** `08deadf` 로 머지된 `develop` 에서 브랜치를 땄다.
5. **스토리 포인트 미지정** — 스키마 + 마이그레이션 + 핸들러 + 조회 + 보충 절차라 407(2점)보다 크다. 착수 시 `jira-convention` 으로 산정한다.

## 10. 계획 단계 결과

- 408·406·407·399 티켓과 FE 요청 문서(`fe/docs/api/my-bets-settlement-pool.md`) 확인 완료
- 저장 타입(§5)·보충 방식(§6) 두 결정을 근거와 함께 확정했다. 둘 다 대안을 함께 적었다
- 저장 타입은 사용자 검토에서 `String? @db.VarChar(78)` → **`BigInt?`** 로 뒤집혔다. 기각 논거와 남는 위험을 §5 에 남겼다
- 착수: 407 머지 확인(`08deadf`) → `develop` pull → 브랜치 생성 → Jira `진행 중` → 구현
