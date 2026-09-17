# S15P21A503-587 · 서비스 내부 주석의 즉시 차감 서술 정정

| | |
|---|---|
| **티켓** | [S15P21A503-587](https://ssafy.atlassian.net/browse/S15P21A503-587) |
| **제목** | [BE] 서비스 내부 주석의 즉시 차감 서술 정정 |
| **브랜치** | `docs/S15P21A503-587-service-jsdoc-reserve-model` (base `develop` = `aa27a73`) |
| **담당** | 이예준 · SP 2 · Medium · 레이블 `BE` |
| **상위 에픽** | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) [DEV-BE] 백엔드 전수 감사 결함 수정 |
| **완료 기준** | 내부 주석이 예약/확정 모델과 일치한다. 마일리지(래플)는 실제로 즉시 차감이므로 건드리지 않고, *"옛 모델은 즉시 차감했고…"* 같은 회고 주석도 그대로 둔다 |
| **출처** | S15P21A503-467 결과 문서 §6-1 |

---

## 1. 왜 이 작업이 필요한가

S15P21A503-355 가 잔액 모델을 **즉시 차감 → 예약/확정** 으로 바꿨고, S15P21A503-467 이 그
변경을 **Swagger 표면**(컨트롤러 `@ApiOperation` · DTO `@ApiProperty`)에 반영했다. 그런데
**서비스 내부 JSDoc 은 옛 모델 그대로**다.

그래서 지금 같은 파일 안에서 서로 반대로 말하는 자리가 생겼다.

```ts
// be/src/modules/bets/bets.service.ts:3
 * @description 서명할 문서를 발급하고, 서명된 요청을 받아 포인트를 선반영 차감하며 …

// be/src/modules/bets/bets.service.ts:445  ← 같은 파일
      // 🔴 **접수는 차감하지 않는다. 예약한다** (S15P21A503-355).
```

**파일 머리말이 거짓이면 그 파일 전체의 신뢰가 떨어진다.** 읽는 사람은 어느 쪽이 최신인지
알 수 없고, 보통 먼저 읽는 쪽(머리말)을 믿는다.

### 🔴 틀린 주석이 실제로 위험한 자리가 둘 있다

단순 표현 문제가 아닌 것이 둘 있다. 조사 중에 드러났다.

**① `withdrawals.service.ts:206` — 사실이 정반대다**

```
   * ⑥ 인덱서가 Withdrawn 을 보고 그 줄을 COMPLETED (잔액은 건드리지 않는다)
```

새 모델에서 **인덱서는 잔액을 건드린다.** `indexer/handlers/withdraw.ts:124` 가
`hardBalance` 와 `hardReserved` 를 함께 줄인다 — 그 자리가 **잔액이 실제로 줄어드는
유일한 지점**이다. 이 주석을 믿고 확정 핸들러에서 잔액 처리를 빼면 *예약이 영원히 풀리지
않고 잔액도 줄지 않아* 같은 돈을 두 번 쓰게 된다.

**② `indexer/handlers/bet.ts:204` — 함수가 하는 일을 잘못 적었다**

```
 * BetRejected … 베팅을 REJECTED 상태로 변경하고 선차감된 포인트를 환불합니다.
 * … REJECTED 전이 및 포인트 환불(increment)을 단일 트랜잭션으로 수행합니다.
```

실제 본문은 `increment` 가 아니라 **예약 해제**다. 증액과 해제는 결과가 다르다 — 증액은
없던 돈을 만들고, 해제는 잠금만 푼다. 이 주석대로 고치면 **거절될 때마다 잔액이 늘어난다.**

---

## 2. 현재 상태 — 전수 조사 결과

`차감` 만 세면 놓친다. **같은 뜻을 `깎다` 로 쓴 자리가 9곳 더 있다.**

| 검색어 | 건수 (생성물·스펙 제외) |
|---|---|
| `차감` | 82 |
| `깎` | 19 |
| `선반영` | 7 |

### 🔴 티켓의 집계와 실제가 다르다

| 티켓이 적은 것 | 실제 |
|---|---|
| `withdrawals.service.ts` 17곳 | **18곳** (`차감` 기준) |
| `bets.service.ts` 8곳 | **10곳** |
| `bets.module.ts` 1곳 | **`차감` 은 0곳** — 그 자리는 `깎아` 로 적혀 있다(`:16`) |

티켓은 `차감` 한 단어로만 센 것으로 보인다. 그래서 `bets.module.ts` 가 목록에 있는데
정작 `차감` 으로는 잡히지 않고, `relayer-tx.port.ts` 3곳 · `rpc-relayer-tx.adapter.ts` 1곳 ·
`bets.service.ts` 2곳은 **목록에서 빠져 있다.**

### 분류 — 고칠 것 / 그대로 둘 것

세 부류로 나눴다. **건드리지 않을 것을 먼저 정한 뒤**에 나머지를 고친다.

#### 🟢 그대로 둔다 ①: 마일리지는 진짜 즉시 차감이다

ADR-0008 이 마일리지 차감 원장을 두지 않기로 확정했고, 응모는 그 자리에서 마일리지를
실제로 줄인다. 포인트의 예약 모델과 **다른 자산이다.**

`modules/raffle-events/**` (전 19곳) · `modules/users/users.service.ts:185-188` ·
`common/errors/codes.ts:274`

#### 🟢 그대로 둔다 ②: 회고 서술 — 지우면 정보가 사라진다

*"옛 모델은 차감했고 새 모델은 예약한다"* 는 **틀린 서술이 아니라 변경 이력**이다. 지우면
`pointBalance` 같은 옛 이름이 왜 남아 있는지 설명할 근거가 없어진다.

`balance/ledger.ts:27-32 · 575 · 838` · `indexer/handlers/bet.ts:194-195` ·
`indexer/handlers/withdraw.ts:25-30` · `modules/users/users.service.ts:83-84`

#### 🟢 그대로 둔다 ③: 온체인 확정의 차감은 실재한다

확정 시점의 감소는 **진짜 차감**이다. 467 이 고쳐 둔 Swagger 표면이 여기 해당한다.

`bets.controller.ts:159 · 186` · `withdrawals.controller.ts:93-94` ·
`claims/dto/my-claims.response.dto.ts:180` · `my-claims.controller.ts:60` ·
`bets/dto/create-bet.response.dto.ts:79-80`

#### 🟢 그대로 둔다 ④: 다른 뜻의 차감

`clients/chain/adapters/rpc-chain.adapter.ts:185` 의 *"이미 차감된 `netPool`"* 은
**수수료** 차감이다. 잔액과 무관하다.

#### 🔴 고친다 — 6개 영역 48곳

| 파일 | 줄 | 무엇이 틀렸나 |
|---|---|---|
| `modules/bets/bets.service.ts` | 3 · 4 · 59 · 61 · 287 · 333 · 345 · 354 · 428 · 435 · 507 | 접수가 차감한다고 적혀 있다 |
| `modules/bets/bets.module.ts` | 16 | *"잔액을 깎아 대기열에 넣는다"* |
| `modules/bets/dto/create-bet.response.dto.ts` | 18-20 | **참조가 낡았다** — 아래 별도 설명 |
| `modules/point-transactions/withdrawals.service.ts` | 3 · 75 · 78 · 84 · 109 · 158 · 197 · 205 · 206 · 209-210 · 367 · 432 · 475 · 477 · 539 · 601 · 616 · 652 · 658 · 687 · 750 · 753 · 812 | 접수가 차감하고 실패가 그것을 되돌린다고 적혀 있다 |
| `modules/point-transactions/withdrawal-recovery.scheduler.ts` | 3 | *"판별·차감 복구"* |
| `clients/chain/chain.port.ts` | 98 · 111 | *"표시 잔액 차감 상태로 남는다"* |
| `clients/chain/relayer-tx.port.ts` | 109 · 136-137 · 166 | *"접수 시점에 이미 깎아 두었다"* |
| `clients/chain/adapters/rpc-relayer-tx.adapter.ts` | 222-223 | 같은 서술 |
| `common/errors/codes.ts` | 138 · 208 | *"선반영 차감에 실패"* · *"차감은 이미 되돌아가 있다"* |
| `common/bigint-range.ts` | 47 | *"차감을 앞으로 당기거나"* |
| `modules/betting-events/betting-events.service.ts` | 1052 | *"선반영 차감을 되돌린다"* |
| `indexer/handlers/bet.ts` | 204 · 207 | **함수가 하는 일을 잘못 적었다** (§1 ②) |

### `create-bet.response.dto.ts:18-20` 은 성격이 다르다

이 자리는 **잔액 모델 서술이 아니라 다른 문서를 가리키는 참조**인데, 그 문서가 이미 고쳐졌다.

```ts
 * ⚠️ `api_convention` §6-4 는 아직 *"베팅 접수 즉시 차감(선반영)하므로 인출 가능액이
 * `pointBalance` 와 같다"* 로 적혀 있다. … 그 문서 갱신은 356 이 함께 한다.
```

**S15P21A503-589 가 §6-4 를 고쳤다** (`docs/api_convention.md:362` *"⟲ 원문 정정 2"*).
*"아직 … 로 적혀 있다"* 도 *"그 문서 갱신은 356 이 함께 한다"* 도 지금은 거짓이다.

---

## 3. 무엇을 할 것인가

### 3-1. 표현을 통일한다

낱말을 그때그때 고르면 또 갈라진다. **세 사건에 세 낱말을 고정한다.**

| 사건 | 쓸 말 | 쓰지 않을 말 |
|---|---|---|
| 접수 | **예약한다** · 잠근다 | 차감한다 · 깎는다 · 선반영한다 |
| 온체인 확정 | **차감한다** (잔액과 예약이 함께 준다) | — |
| 거절 · 만료 · 전송 실패 | **예약을 해제한다** | 차감을 되돌린다 · 환불한다 · 증액한다 |

세 번째가 특히 중요하다. **`되돌린다`·`환불한다`는 증액을 연상시키는데 실제 코드는
`releaseReservation` 이다.** `withdrawals.service.ts:679` 의 본문 주석이 이미
*"증액이 아니라 **해제**다"* 라고 못 박고 있는데, 같은 파일의 JSDoc 이 그것을 거스른다.

### 3-2. 파일별 작업

위 §2 표의 48곳을 순서대로 고친다. **문장을 새로 쓰는 것이 아니라 어긋난 부분만 바꾼다** —
주변 서술·형식·강조는 건드리지 않는다.

`withdrawals.service.ts:206` 과 `indexer/handlers/bet.ts:204-207` 두 곳만 **문장을 다시 쓴다.**
낱말 교체로는 정반대인 사실이 고쳐지지 않는다.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| ① 남은 `차감`·`깎`·`선반영` 이 전부 §2 의 🟢 목록에 속하는가 | 재-grep 후 줄 단위로 대조. **§2 분류표가 곧 기대값이다** |
| ② 고친 서술이 코드와 맞는가 | 각 자리에서 실제 호출을 확인 — `reserveForBet` · `reserveForWithdraw` · `releaseReservation` · `settleBet` · `settleWithdraw` |
| ③ 코드 동작이 안 바뀌었는가 | `pnpm --filter be test` — 주석 변경이므로 **건수가 그대로여야 한다** |
| ④ 로그 문자열 변경이 스펙을 깨지 않는가 | `"인출 차감 복구 실패"` 를 단언하는 스펙이 없음을 확인함(grep 0건). 그래도 ③으로 재확인 |
| ⑤ 린트·타입체크 | MR 직전 1회 |

### 🔴 자동 검사 스펙은 만들지 않는다 — 이유를 적는다

S15P21A503-594·465 는 정적 스펙을 붙였다. 이 티켓에는 **붙이지 않는다.**

저 둘은 기계가 판정할 수 있는 규칙이었다 (*"리터럴 백슬래시-n 이 0건"*, *"문서의 경로가
실제 라우트에 있다"*). 여기서 검사해야 하는 것은 **낱말이 그 문맥에서 참인가**이고, 같은
낱말이 마일리지에서는 참이고 포인트에서는 거짓이다. 그것을 스펙으로 만들면 줄 번호
허용 목록이 되고, **주석을 한 줄 고칠 때마다 깨진다.** 검사가 아니라 족쇄다.

대신 §2 의 분류표를 결과 문서에 그대로 옮겨 **다음 사람이 재-grep 으로 대조할 수 있게** 한다.

---

## 5. 하지 않을 것

- **마일리지·래플 관련 서술** — 완료 기준이 명시적으로 제외한다
- **회고 서술** — 같음
- **`docs/` 문서** — 이 티켓은 코드 주석이다. `api_convention` §6-4 는 589 가 이미 고쳤다
- **`restore()` 메서드 이름과 `WithdrawalRecoveryResult.restored` 필드** — `restored` 는
  단위 스펙 5곳과 e2e 2곳이 값을 단언한다. 이름 자체가 *"복구됐다"* 라 틀리지도 않았다
- **로직 변경** — 한 줄도 바꾸지 않는다

---

## 6. 검토 및 확정된 결정 사항 (열린 질문 정리)

### ① `deductAndInsert` 를 `reserveAndInsert` 로 변경 → **채택**

`withdrawals.service.ts:490` 의 **private** 메서드다. 이름이 곧 이 티켓이 고치려는 거짓이고,
JSDoc 을 *"예약하고 원장 줄을 만든다"* 로 고치면 **이름과 설명이 어긋난다.**

| | |
|---|---|
| 참조 | 같은 파일 3곳뿐 (`:252` 호출 · `:490` 선언 · `:576` `{@link}`) |
| 위험 | private 이라 외부 영향 없음. TS 컴파일러가 누락을 즉시 검증 |
| 결정 | **변경 채택.** 메서드명이 `deduct`로 남아 있으면 "주석은 예약인데 코드는 차감"이라는 새로운 혼란이 발생하므로 일치시킨다. |

### ② 로그 문자열 `"인출 차감 복구 실패"` 수정 → **채택**

`withdrawals.service.ts:687`. 주석이 아니라 **운영자가 보는 로그**다. 단언하는 스펙은 없다(grep 0건).

- **결정**: `"인출 예약 해제 실패"`로 정정 채택.
- **사유**: 장애 대응 시 운영자가 "차감을 되돌리지 못해 잔액이 부족해졌나?"로 오해하지 않고, "풀리지 않은 예약(locked reservation)이 남았다"로 정확히 상황을 인지할 수 있도록 한다.

### ③ 스펙 파일의 `describe` 문구 수정 → **채택**

`withdrawals.service.spec.ts:568` 의 `'createWithdrawal — 전송 실패와 차감 복구 (완료 기준 ⑤)'`.

- **결정**: `'createWithdrawal — 전송 실패와 예약 해제 (완료 기준 ⑤)'`로 정정 채택.
- **사유**: 테스트 실패 리포트 출력 시 잘못된 용어가 전파되는 것을 방지하고, 내부 동작 일관성을 유지한다.

---

## 7. 부수적으로 발견한 것 (고치지 않음 · 보고만)

`withdrawals.service.ts:672` 의 `private async restore(id, amount, detail)` 에서 **`amount`
파라미터가 실질적으로 죽어 있다.** 예약 해제가 금액을 쓰지 않게 되면서(`releaseReservation`
은 `id` 로 찾는다) 남은 쓰임이 **에러 로그 한 줄뿐**이다.

CLAUDE.md §2-3 *"원래부터 죽어 있던 코드는 요청받았을 때만 지운다"* 에 따라 **보고만 한다.**
지우려면 별도 판단이 필요하다 — 로그에서 금액이 보이는 것은 대응에 쓸모가 있다.

---

## 8. 변경 대상 파일

| 파일 경로 | 변경 유형 | 설명 |
|---|---|---|
| `docs/plan/backend/S15P21A503-587-service-jsdoc-reserve-model.md` | `NEW` | 작업 계획서 (본 문서) |
| `be/src/modules/bets/bets.service.ts` | `MODIFY` | 베팅 서비스 클래스 JSDoc, 메서드 주석 정정 |
| `be/src/modules/bets/bets.module.ts` | `MODIFY` | 베팅 모듈 헤더 JSDoc 정정 |
| `be/src/modules/bets/dto/create-bet.response.dto.ts` | `MODIFY` | DTO 클래스 JSDoc 정정 |
| `be/src/modules/point-transactions/withdrawals.service.ts` | `MODIFY` | 인출 서비스 JSDoc, private 메서드명(`deductAndInsert` → `reserveAndInsert`), 에러 로그 정정 |
| `be/src/modules/point-transactions/withdrawal-recovery.scheduler.ts` | `MODIFY` | 인출 복구 스케줄러 JSDoc 정정 |
| `be/src/clients/chain/chain.port.ts` | `MODIFY` | `requestBet` 메서드 JSDoc 정정 |
| `be/src/clients/chain/relayer-tx.port.ts` | `MODIFY` | `requestBet` 메서드 JSDoc 정정 |
| `be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts` | `MODIFY` | RPC 어댑터 클래스 및 `requestBet` 메서드 JSDoc 정정 |
| `be/src/common/errors/codes.ts` | `MODIFY` | `INSUFFICIENT_BALANCE` 에러 코드 JSDoc 정정 |
| `be/src/common/bigint-range.ts` | `MODIFY` | `BET_AMOUNT` 상수 JSDoc 정정 |
| `be/src/modules/betting-events/betting-events.service.ts` | `MODIFY` | 이벤트 생성 서비스 내부 베팅 접수 흐름 JSDoc 정정 |
| `be/src/indexer/handlers/bet.ts` | `MODIFY` | 인덱서 베팅 핸들러 주석 정정 |
| `be/src/modules/point-transactions/withdrawals.service.spec.ts` | `MODIFY` | 테스트 describe 블록 문구 정정 |
| `docs/result/backend/S15P21A503-587-service-jsdoc-reserve-model.md` | `NEW` | 작업 결과 문서 |

---

## 9. 커밋 계획

`git-convention` 및 `codex-work-rule` 에 따라 단계별/파일별로 명시적 커밋을 진행한다.

- **브랜치**: `docs/S15P21A503-587-service-jsdoc-reserve-model`
- **커밋 메시지**:
  ```text
  docs: [S15P21A503-587] 서비스 내부 JSDoc 및 주석의 즉시 차감 서술을 예약 모델로 정정
  ```
- **스테이징 계획**:
  ```bash
  git add docs/plan/backend/S15P21A503-587-service-jsdoc-reserve-model.md
  git add be/src/modules/bets/bets.service.ts
  git add be/src/modules/bets/bets.module.ts
  git add be/src/modules/bets/dto/create-bet.response.dto.ts
  git add be/src/modules/point-transactions/withdrawals.service.ts
  git add be/src/modules/point-transactions/withdrawal-recovery.scheduler.ts
  git add be/src/clients/chain/chain.port.ts
  git add be/src/clients/chain/relayer-tx.port.ts
  git add be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts
  git add be/src/common/errors/codes.ts
  git add be/src/common/bigint-range.ts
  git add be/src/modules/betting-events/betting-events.service.ts
  git add be/src/indexer/handlers/bet.ts
  git add be/src/modules/point-transactions/withdrawals.service.spec.ts
  git add docs/result/backend/S15P21A503-587-service-jsdoc-reserve-model.md
  ```
