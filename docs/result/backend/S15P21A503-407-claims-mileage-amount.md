# [S15P21A503-407] 참가 내역 실제 적립 마일리지 제공 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-407](https://ssafy.atlassian.net/browse/S15P21A503-407) — `[BE] 참가 내역에 실제 적립 마일리지 제공` |
| **계획서** | [`docs/plan/backend/S15P21A503-407-claims-mileage-amount.md`](../../plan/backend/S15P21A503-407-claims-mileage-amount.md) |
| **상위 에픽** | [S15P21A503-96](https://ssafy.atlassian.net/browse/S15P21A503-96) — `[DEV] 1.7 사용자가 정산 결과를 수령한다` |
| **브랜치** | `feature/S15P21A503-407-claims-mileage-amount` |
| **담당** | 조은진 (BE) · SP 2 |
| **결과** | `GET /me/claims` 목록·단건에 **`mileageAmount`** 한 칸을 더했다. 조회는 관계 select 한 줄, 매핑은 한 줄이다. 스키마·적립 로직은 건드리지 않았다. 확인 과정에서 **FE 요청 문서의 전제 하나가 틀린 것을 찾아**([§4](#4-정정한-것--적중자-0명도-적립된다)) 그 문서와 API 컨벤션을 함께 고쳤다. |

---

## §0 용어 세 개

이 문서에 계속 나오는 값이다. **셋이 서로를 결정하지 않는다**는 것이 이 티켓의 전부다.

| 값 | 뜻 | 누가 쓰는가 |
|---|---|---|
| `payoutAmount` | **배당금.** 정산에서 이 베팅이 받을 금액 | 인덱서 `settle.ts` |
| `isHit` | **적중 여부.** 내 선택지 == 승리 선택지 | 조회 시점에 서버가 계산 |
| `mileageAmount` | **실제 적립된 마일리지.** 이번에 추가한 값 | 인덱서 `mileage.ts` 가 기록, 이 API 는 읽기만 |

**마일리지는 참여 보상이지 승리 보상이 아니다.** 베팅액의 10%를 절사해 적립하는데, 기준은
적중이 아니라 **포인트가 실제로 나갔는가**다. 그래서 `payoutAmount`·`isHit` 로
`mileageAmount` 를 추측할 수 없다.

---

## §1 구조 — 어디에 무엇이 생겼나

**새 파일도, 새 엔드포인트도, 새 쿼리도 없다.** 이미 있던 관계를 기존 select 에 실었다.

```text
Bet ──(선택적 1:1)── MileageGrant.amount        ← 스키마에 이미 있던 관계
 │
 └─ CLAIM_SELECT (목록·단건 공용)
     └─ mileageGrant: { select: { amount: true } }   ← [추가] 관계 한 줄
         │
         └─ toClaimItem (목록·단건 공용 매퍼)
             └─ mileageAmount: ...amount.toString() ?? null   ← [추가] 매핑 한 줄
                 │
                 └─ MyClaimItemDto.mileageAmount: string | null   ← [추가] 응답 필드
```

목록(`GET /me/claims`)과 단건(`GET /me/claims/{eventId}`)이 **원래부터 같은 select 와 같은
매퍼를 공유**한다. 그래서 한 곳만 고치면 두 응답이 함께 따라온다 — 계획서가 "일관성 검증"을
별도 구현이 아니라 테스트로 잡은 이유다.

### 응답 의미 — 판정 기준은 하나뿐이다

| 상황 | `mileageAmount` |
|---|---|
| 적립 기록이 있다 (적중·미적중·적중자 0명 **무관**) | 기록의 `amount` 를 정수 문자열로 |
| 적립 기록이 없다 (정산 전 · 취소 · `QUEUED`/`REJECTED` · 정산 후 미적립) | `null` |

취소나 정산 전이라는 **상태가 `null` 의 직접 판정 기준이 아니다.** API 는 관계의 존재 여부만
읽고, 그 상태들에서 `null` 이 나오는 것은 결과일 뿐이다. 이 구분이 중요한 이유는 §4 에 있다.

---

## §2 코드 — 파일별로 무엇을 왜

### 2-1. `be/src/modules/claims/claims.service.ts`

```ts
// CLAIM_SELECT
mileageGrant: { select: { amount: true } },

// toClaimItem
mileageAmount: row.mileageGrant?.amount.toString() ?? null,
```

**행마다 질의를 더 내지 않는다.** 공용 select 에 관계를 실으면 Prisma 가 목록 조회에 함께
싣는다. 항목별로 `mileageGrant.findUnique` 를 부르면 20건짜리 페이지가 21회 질의가 된다.

`amount` 는 `BigInt` 라 **문자열로 내린다** (`api_convention` §5 *"금액은 항상 문자열"*).
`?? null` 은 관계가 없을 때만 걸린다 — `amount` 가 `0n` 이면 `"0"` 이 그대로 나간다.

### 2-2. `dto/my-claims.response.dto.ts`

필수 nullable 문자열 한 칸. Swagger 설명에 **재계산 금지**와 **`isHit`·`payoutAmount` 로
추측 금지**를 명시했다. 화면이 `amount` 의 10%를 다시 계산하면 적립률이 바뀐 뒤 과거 기록과
어긋나는데, 그 규칙이 DTO 에만 적혀 있지 않으면 프론트에 같은 계산이 한 벌 더 생긴다.

### 2-3. 테스트 두 벌 — 나누는 기준

| | 무엇을 보는가 |
|---|---|
| `claims.service.spec.ts` (목 Prisma) | **매핑 규칙** — 재계산 안 함 · `"0"` 과 부재 구분 · 큰 정수 보존 |
| `claim.e2e-spec.ts` (실 DB) | **관계 조회 자체** — select 에서 빠뜨리면 목은 잡지 못한다 |

목 Prisma 는 넣어 준 객체를 그대로 돌려주므로, `CLAIM_SELECT` 에서 `mileageGrant` 를 지워도
단위 테스트는 전부 통과한다. **그 회귀는 실 DB 로만 잡힌다.** 그래서 e2e 에 실제
`mileage_grants` 행을 심는 픽스처(`placeSettledBet({ mileage })`)를 넣었다.

재계산 회귀는 **베팅액의 10%가 아닌 금액**(베팅 1000 → 적립 777)으로 잡는다. 서버가 다시
계산하면 `100` 이 나와 갈린다.

### 2-4. e2e 정리 순서

```ts
await prisma.mileageGrant.deleteMany({ where: { bet: { walletAddress: MEMBER_ADDRESS } } });
await prisma.bet.deleteMany({ where: { walletAddress: MEMBER_ADDRESS } });
```

`mileage_grants` 가 `bets` 를 참조하므로 베팅보다 먼저 지운다. **이 파일이 만든 베팅에 달린
것만** 지운다 — 여러 e2e 파일이 같은 DB 를 쓴다.

---

## §3 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test --runInBand claims.service.spec.ts` | **33 passed** (28 → 33, 신규 5) |
| `pnpm --filter be test:e2e --runInBand claim.e2e-spec.ts` | **38 passed** (34 → 38, 신규 4) |
| `pnpm lint` | Done (be · @app/shared) |
| `pnpm typecheck` | Done (be · fe · contracts · @app/shared) |
| Swagger(`/docs`) 스키마 육안 확인 | `GET /me/claims` 목록 항목에 `mileageAmount` 가 **`string \| null`** 로 노출됨 |
| Swagger `Try it out` — 실제 응답 육안 확인 | 개발 DB 에 참가 내역 5건을 넣고 `GET /me/claims` 호출. **아래 표대로 나왔다** |

### 실제 응답 확인 (수동)

개발 DB(`infra-db-1`)에 `user01` 명의의 참가 내역 5건을 심고 Swagger 에서 호출했다. 시드는
저장소에 넣지 않았다 — 일회성 확인용이다.

| 경기 | eventStatus / betStatus | isHit | payoutAmount | **mileageAmount** |
|---|---|---|---|---|
| 롯데 vs 한화 | SETTLED / CONFIRMED | `true` | `"2375"` | **`"777"`** |
| SSG vs 키움 | SETTLED / CONFIRMED | `false` | `"0"` | **`"100"`** |
| 삼성 vs KIA | CLOSED / CONFIRMED | `null` | `null` | `null` |
| NC vs KT | CANCELLED / CONFIRMED | `null` | `"1000"` | `null` |
| 두산 vs LG | CLOSED / REJECTED | `null` | `null` | `null` |

두 줄이 이 티켓의 요지를 그대로 보여준다.

- **`"777"`** — 적립 기록에 베팅액 1000 의 10%(=100)가 **아닌** 값을 일부러 심었다. 서버가
  재계산했다면 `"100"` 이 나왔을 자리다. 기록을 그대로 읽는다는 증거다
- **`"100"` 이 `isHit: false` · `payoutAmount: "0"` · `claimStatus: NOTHING_TO_CLAIM` 과 한
  항목에 같이 있다** — 미적중이어도 적립은 실제로 있었다. §4 가 정정한 전제 그대로다

취소·정산 전·`REJECTED` 세 줄은 적립 기록이 없어 `null` 이다. **상태 때문이 아니라 기록이
없기 때문**이라는 것은 위 두 줄이 보여준다 — 같은 SETTLED 상태에서 적중·미적중 양쪽 다 값이
있다.

e2e 는 `db-test`(5443)에서 돌렸다. **Docker 데몬이 꺼져 있어 `pnpm infra:up` 으로 컨테이너를
먼저 띄웠고**, `test:e2e` 스크립트가 마이그레이션 2건(`soft_hard_balance` ·
`drop_unused_charge_block_hash`)을 테스트 DB 에 적용한 뒤 실행됐다. 개발 DB 에는 돌리지
않았다.

신규 테스트가 고정한 것:

- 목록: 기록 금액 그대로(`"777"`) · 정산 전 `null`
- 목록: **미적중인데 적립은 있다** — `claimStatus: NOTHING_TO_CLAIM` · `isHit: false` ·
  `mileageAmount: "100"` 이 한 항목에서 동시에 성립
- 목록: 취소·`QUEUED` 는 `null`
- 단건: 목록과 같은 값 (`"777"`)
- 매핑: 큰 정수(`9007199254740993`) 문자열 보존 · 금액 0 기록은 `"0"`

`pnpm depcruise` 는 실행 대상이 아니다 — 모듈 경계를 바꾸지 않았다. `pnpm fe:build` 도
대상이 아니다 — FE 코드는 손대지 않았다(문서 한 파일만 고쳤다).

---

## §4 정정한 것 — 적중자 0명도 적립된다

계획 단계에서 FE 요청 문서(`fe/docs/api/my-bets-mileage.md`)의 전제 하나가 **코드와 다른
것**을 찾았고, 구현 중 실제 코드로 확인했다.

| | |
|---|---|
| 문서가 적은 것 | *"`null` 인 경우 — 적립이 없었을 때 · **적중자 0명(-291)** · 경기 취소 · 아직 정산 전"* |
| 코드가 하는 것 | `settle.ts` 는 `winnerPool === 0n` 분기에서도 `grantMileageForSettledEvent` 를 부른다 — *"적중자 0명이어도 포인트 지출이 발생했으므로 10% 적립"* |

`mileage.ts` 도 적중 여부를 보지 않는다. 대상은 **그 경기의 `CONFIRMED` 베팅 전부**이고,
제외되는 것은 계산 결과가 0 이하인 경우(베팅액 10 미만)와 이미 적립된 건뿐이다.

**이 전제를 그대로 구현했다면 실제로 쌓인 마일리지가 화면에서 사라졌을 것이다.** 미적중
사용자에게는 그것이 받은 유일한 보상인데, 요청 문서가 정확히 그 점을 이유로 든 요청이었다.

고친 곳 두 군데:

- `fe/docs/api/my-bets-mileage.md` §2-1 — 표에서 "적중자 0명"을 빼고, 근거와 함께 BE 정정
  블록을 달았다. §4 의 목업 설명(*"적중자 0명·취소 행에는 `null`"*)도 같이 정정했다
- `docs/api_convention.md` §5 — `mileageAmount` 가 실제로 열린 필드임을 적고, 재계산 금지와
  추측 금지를 한 문단으로 넣었다

**FE 코드·화면·파서는 건드리지 않았다.** 목업을 실제 응답으로 바꾸는 것은 FE 후속 작업이다.

---

## §5 하지 않은 것

계획서 §6 그대로다. 추가로 벗어난 것은 없다.

- Prisma 스키마·마이그레이션, 적립률·적립 로직 수정, 과거 데이터 백필
- `totalPool`·`winnerPool`·`rake` 추가 (406번의 **다른** 요청 — 아직 열려 있다)
- FE 파서·목업·화면, 적립 이력 목록 API(`GET /me/mileage-transactions`)
- 새 의존성·추상화

---

## §6 남은 위험

1. **과거 정산 건은 `null` 로 보인다.** 적립기가 붙기 전에 정산된 베팅에는 기록이 없다.
   추정값으로 메우거나 백필하지 않았다 — 이 API 는 기록만 읽는다. 시연 데이터에서 값이 비어
   보이면 백필 여부를 별도로 정해야 한다.
2. **`"0"` 은 지금 나올 수 없는 값이다.** `mileage.ts` 가 `grantAmount <= 0n` 이면 기록을
   만들지 않으므로, 베팅액 10 미만은 **기록 부재 → `null`** 이다. `"0"` 경로는 매핑이 값을
   임의로 지우지 않는지 확인하는 단위 테스트로만 존재한다. 적립률 정책이 바뀌어 0원 기록이
   생기면 그때 `null` 과 다르게 그려야 한다.
3. **FE 목업이 아직 옛 전제로 그린다.** §4 의 정정은 문서에만 반영됐다. 화면이 실제 응답을
   붙일 때 적중자 0명 행이 `null` 에서 값 있는 쪽으로 바뀐다.
4. **적립 이력 목록은 여전히 없다.** 내 정보의 마일리지 탭은 "준비 중"인 채다 — 요청 문서
   §3 이 별도 티켓으로 남긴 항목이고 이번 범위가 아니다.

## §7 실행하지 못한 검증

없다. 계획서 §5 의 네 단계에 실제 응답 육안 확인까지 마쳤다.

> **확인 중 한 번 헛디딘 것** — 처음에는 Swagger 의 *Example Value* 를 응답으로 읽을 뻔했다.
> 그 화면은 필드마다 붙인 `@ApiProperty` 의 `example` 을 모아 놓은 것이라 한 행의 실제 값이
> 아니다. `betStatus: "CONFIRMED"` 와 `rejectReason: "DEADLINE_EXPIRED"` 가 한 항목에 같이
> 보이는 것이 표시였다 — 매퍼가 `CONFIRMED` 면 `rejectReason` 을 `null` 로 만들므로 실제
> 응답에서는 성립할 수 없는 조합이다. `Try it out` 응답에서는 그 자리가 `null` 로 나왔다.
