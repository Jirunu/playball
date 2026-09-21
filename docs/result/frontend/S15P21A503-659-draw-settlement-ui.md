# S15P21A503-659 · 무승부 정산을 화면에 반영

| | |
|---|---|
| 티켓 | [S15P21A503-659](https://ssafy.atlassian.net/browse/S15P21A503-659) |
| 브랜치 | `feature/S15P21A503-659-draw-settlement-ui` (`origin/develop` `9161be14` 기준) |
| 계획서 | [`docs/plan/frontend/S15P21A503-659-draw-settlement-ui.md`](../../plan/frontend/S15P21A503-659-draw-settlement-ui.md) |
| 상위 에픽 | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) [DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다 |

**한 줄 결과**: 무승부를 "미적중" 으로 표시하던 **실서버 버그를 고치고**, 베팅 화면에
전액 손실 고지를, 관리자 화면에 무승부 선택지를 넣었다. 그 버그를 가리고 있던 **목업 네
곳도 서버와 같게** 맞췄다. 코드 8개 · 문서 1개, `be`·`contracts` 는 건드리지 않았다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| **무승부** | 야구 경기가 비긴 것. 예측 플랫폼에서는 **양쪽이 다 틀린 정산**이다 |
| **전액 회수** | 무승부일 때 판돈 전부가 하우스로 간다. 참가자에게 아무것도 돌아오지 않는다 (ADR-0012) |
| **전액 환불** | **취소**일 때 원금이 그대로 돌아온다. 무승부와 **결과가 정반대**다 |
| `NO_WINNER_OPTION_INDEX` | `255`. "적중자 없음" 을 뜻하는 예약 선택지 번호 (`packages/shared/src/settlement.ts`) |
| `settlementType` | 화면이 정산을 다섯 가지로 나눈 파생 상태. `UNSETTLED` · `PAYOUT` · `NO_WINNER` · `NO_PAYOUT` · `CANCELLED_REFUND` |

**왜 255 인가** — 온체인 `optionCount` 는 `uint8` 이고 `optionIndex >= optionCount` 인 베팅은
거절된다. 그래서 `255` 인 베팅은 **어떤 이벤트에도 존재할 수 없고**, 승자 측 풀이 반드시
0 이 되어 컨트랙트의 "적중자 0명" 산식이 그대로 적용된다.

## 1. 무엇이 문제였나

**무승부가 "미적중 · 미지급" 으로 표시됐다.** 화면이 판정을 틀리게 한 것이 아니라,
**서버가 보내는 값과 화면이 보는 값이 달랐다.**

```
컨트랙트 ──255──▶ 인덱서 ──255──▶ DB ──255──▶ 응답 ──255──▶ 화면이 `null` 을 본다 ✗
                (번역 없음)                                  ↑ 여기서 끊겼다
```

| 지점 | 값 |
|---|---|
| `be/src/indexer/handlers/settle.ts:94-108` | 온체인 로그의 `255` 를 번역 없이 저장 |
| `be/src/modules/claims/claims.service.ts:819` | 응답에 그대로 싣는다 → **`255`**, `null` 이 아니다 |
| `be/src/modules/claims/claims.service.ts:865-875` | `optionIndex === 255` 비교 → 참가자 전원 **`isHit: false`** |
| `fe/.../betsApi.ts:400` (수정 전, 옛 `:399`) | `winningOptionIndex === null` 을 봄 → 거짓 → 다음 줄로 |
| `fe/.../betsApi.ts:401` (수정 전, 옛 `:400`) | `isHit === false` 를 잡아 **`NO_PAYOUT`** |

그 결과 `MyBetsPage` 의 `적중자 0명 · 미지급` 문구와 `수수료 (적중자 0명)` 라벨은
**도달할 수 없는 코드**였고, 대신 `수수료 (5%)` 가 떴다. 무승부는 5% 가 아니라 판돈
**전액**이 회수되므로 화면이 틀린 숫자 설명을 붙이고 있었다.

그리고 **베팅 화면에는 이 규칙이 아예 없었다** (`grep -rn "무승부" fe/src` → 0건).

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 상수가 처음으로 FE 에 들어왔다

`NO_WINNER_OPTION_INDEX` 는 `packages/shared` 에 있었지만 **`fe/src` 에서 사용 0건**이었다.
이번에 다섯 파일이 들여온다. **어디에도 `255` 를 손으로 적지 않았다.**

```
packages/shared/src/settlement.ts  NO_WINNER_OPTION_INDEX = 255
        │
        ├── fe/src/features/bets/api/betsApi.ts                          (판정)
        ├── fe/src/features/bets/adapters/mockBetsAdapter.ts             (목업 시드)
        ├── fe/src/features/betting-events/components/AdminBettingEventCard.tsx  (입력)
        ├── fe/src/features/betting-events/adapters/mockBettingEventsAdapter.ts  (목업 검사)
        ├── fe/src/features/claims/components/ClaimPage.tsx              (문구)
        └── fe/src/features/claims/adapters/mockClaimsAdapter.ts         (목업 시드)
```

### 2-2. 바뀐 파일 9개

| 파일 | 역할 | 무엇이 바뀌었나 |
|---|---|---|
| `fe/src/features/bets/api/betsApi.ts` | **판정** | `NO_WINNER` 를 예약 번호로 판정 |
| `fe/src/features/betting-events/components/PublicEventDetail.tsx` | **고지** | 베팅 금액 아래에 전액 손실 안내 |
| `fe/src/features/betting-events/components/AdminBettingEventCard.tsx` | **입력** | "무승부" 라디오 · 확인 문구 |
| `fe/src/features/bets/components/MyBetsPage.tsx` | 표시 | `NO_WINNER` 설명에 전액 회수 |
| `fe/src/features/claims/components/ClaimPage.tsx` | 표시 | 무승부와 미적중을 갈라 말함 |
| `fe/src/features/bets/adapters/mockBetsAdapter.ts` | 목업 | 무승부 시드를 서버와 같게 · 마일리지 규칙 |
| `fe/src/features/betting-events/adapters/mockBettingEventsAdapter.ts` | 목업 | 255 를 받아들임 |
| `fe/src/features/claims/adapters/mockClaimsAdapter.ts` | 목업 | 승리 선택지 파생을 서버와 같게 |
| `fe/docs/api/my-bets.md` | 문서 | 판정 근거 표 |

### 2-3. 사용자가 보는 흐름

```
베팅 화면 ── "무승부로 확정되면 건 포인트를 전액 잃어요"     (미리 안다)
    │
    ▼  경기가 비김. 관리자가 [무승부] 라디오 → 255 전송
    │
내 베팅 목록 ── 배지 `적중자 0명 · 미지급`                    (미적중과 다른 말)
              설명 "판돈 전액이 회수돼요"                     (베팅 화면과 같은 말)
    │
    ▼  [결과 보기]
수령 화면 ── "무승부로 끝난 경기예요. …판돈 전액이 회수되고"  (또 같은 말)
```

## 3. 코드 — 파일별로 무엇을 왜

### 3-1. `betsApi.ts:402-412` — 판정 (완료 기준 ②)

```ts
if (value.eventStatus === 'CANCELLED') return 'CANCELLED_REFUND'
if (value.eventStatus === 'SETTLED' && value.winningOptionIndex === NO_WINNER_OPTION_INDEX) {
  return 'NO_WINNER'
}
if (value.isHit !== null) return value.isHit ? 'PAYOUT' : 'NO_PAYOUT'
```

**순서를 그대로 뒀다.** 무승부 응답은 `isHit: false` 라, `NO_WINNER` 줄을 `isHit` 분기
아래로 내리면 **다시 `NO_PAYOUT` 으로 떨어진다.** 함수 위 주석이 *"둘 다 서버가 `null` 로
주는 경우라"* 고 적고 있었는데 이제 사실이 아니므로 근거를 바꿔 다시 썼다 — 순서가
우연이 아니라는 것을 다음 사람이 알아야 한다.

### 3-2. `PublicEventDetail.tsx:843-862` — 고지 (완료 기준 ①)

> 무승부로 확정되면 건 포인트를 전액 잃어요. 전액 환불은 경기가 취소될 때만이에요.

세 가지 판단이 들어 있다.

1. **`PayoutQuoteLine` 안에 넣지 않았다.** 그 상자는 금액을 넣기 전(`state.kind === 'idle'`)
   `null` 을 반환한다. 규칙은 금액을 **정하기 전에** 읽혀야 하므로 사라지는 자리에 둘 수 없다.
2. **두 번째 문장을 넣었다.** 화면에 원래 있던 "전액" 은 취소 환불("건 금액이 그대로
   돌아와요")뿐이라, 첫 문장만 두면 그 기억과 섞여 반대로 읽힐 수 있다. 티켓이 요구한
   "취소 환불과 구분되게" 가 이 한 문장이다.
3. **빨강을 쓰지 않았다.** `design-system.md` §1 이 `failed` 를 **시스템 오류 전용**으로
   못 박았고 미적중·손실은 중립색이다. 색이 아니라 문장이 사실을 말한다 (`fe/AGENTS.md`).

### 3-3. `AdminBettingEventCard.tsx` — 입력 (완료 기준 ③)

라디오 하나를 `event.options.map` **뒤에** 더했다. 앞에 두면 읽는 순서가 바뀌고,
`event.options` 의 순서는 온체인 `optionIndex` 이자 메타데이터 해시의 재료라 건드리지
않는 편이 안전하다.

```tsx
<input … value={NO_WINNER_OPTION_INDEX} checked={isNoWinnerSelected}
       onChange={() => setSelectedOptionIndex(NO_WINNER_OPTION_INDEX)} />
무승부 (적중자 0명 · 판돈 전액 회수)
```

**빈 칸이 생기는 곳을 함께 막았다.** `selectedOption` 은 `event.options.find` 라 255 에서
`undefined` 다. 그대로 두면 확인 화면이 `승자: ` 뒤를 비운 채 **되돌릴 수 없는 요청**을
확인시킨다. 표시용 이름 `selectedResultLabel` 을 한 곳에서 정하고 두 자리가 읽는다.

문구도 `승자` → `결과` 로 바꿨다. 무승부는 **승자가 없는 확정**이라 `승자 선택` 이라는
legend 아래에 무승부 칸이 있으면 그 자체가 모순이다. 접수 문장은 조사를 피해
`결과 확정 요청을 접수했습니다 — 무승부.` 로 끊었다 (`무승부로` / `두산 베어스 승으로`
처럼 받침에 따라 갈리는 말을 넣지 않는다).

무승부를 고른 경우에만 한 줄이 더 뜬다.

> 참가자 전원이 미지급되고 판돈 전액이 회수됩니다. 원금이 돌아가는 이벤트 취소와 다릅니다.

관리자 카드에는 `결과 확정` 과 `이벤트 취소` 버튼이 나란히 있고 둘의 결과가 정반대라,
여기서 갈라 주지 않으면 바꿔 누를 수 있다.

**API 는 한 줄도 고치지 않았다.** `adminBettingEventsApi.ts:116` 이 받은 번호를 그대로
싣는다 — 티켓의 API 규약(새 필드도 새 엔드포인트도 없다) 그대로다.

### 3-4. `MyBetsPage.tsx:266-278` · `ClaimPage.tsx:598-611` — 표시 (완료 기준 ④)

배지 문구는 **이미 있었다.** ② 를 고치니 도달했다. 두 곳만 손댔다.

| 자리 | 전 | 후 |
|---|---|---|
| `MyBetsPage` 설명 | 수령액 0 P · 적중자가 없어 전원 미지급돼요. | 수령액 0 P · **무승부처럼** 적중자가 없는 정산이라 **판돈 전액이 회수돼요.** |
| `ClaimPage` | 적중하지 않았거나 적중자가 없어 지급이 이루어지지 않았어요. | (무승부) 무승부로 끝난 경기예요. 적중자가 없어 판돈 전액이 회수되고 아무에게도 지급되지 않아요. / (미적중) 적중하지 않아 지급이 이루어지지 않았어요. |

**배지 라벨 `적중자 0명 · 미지급` 은 바꾸지 않았다.** `미적중 · 미지급` 과 이미 구분되고,
`NO_WINNER` 는 무승부보다 넓은 개념이다 (`settlement.ts`: *"무승부처럼 양쪽이 다 틀린
정산"*). 사용자가 **무승부**라는 말을 만나는 자리는 그 아래 설명 문장으로 뒀다.

**수령 화면은 완료 기준에 없지만 범위에 넣었다.** 근거는 §5-1 에 적었다.

### 3-5. 목업 네 곳 — 버그를 가리고 있던 자리

🔴 **로컬에서는 멀쩡해 보였고 실서버에서만 틀렸다.** 목업이 무승부를 `winningOptionIndex:
null` 로 만들었기 때문이다. 판정만 고치고 목업을 그대로 뒀다면 **로컬에서 무승부가 다시
깨졌을 것**이다(이번엔 반대 방향으로).

| 파일 | 전 | 후 |
|---|---|---|
| `mockBetsAdapter.ts` 무승부 시드 | `winningOptionIndex: null`, `isHit: null` | `NO_WINNER_OPTION_INDEX`, `isHit: false` |
| `mockBetsAdapter.ts` `withMileage` | `winningOptionIndex === null` 이면 적립 제외 | **제외 자체를 없앰** (아래) |
| `mockClaimsAdapter.ts:357` | `payoutAmount === '0'` → `null` | `seedWinningOptionIndex()` 로 경기별 파생 |
| `mockBettingEventsAdapter.ts` `settle` | 선택지에 없는 번호는 400 | 예약 번호만 예외 |

**`withMileage` 는 값만 바꾸면 오히려 틀린다.** 주석이 이유를 *"적중자 0명·취소는 원금이
환불되어 적립이 없다"* 라고 적었는데 **무승부는 원금이 환불되지 않는다.** 그리고 BE 는
무승부에도 적립한다 — `be/src/indexer/handlers/settle.ts:126` 이 `winnerPool === 0n`
경로에서 `grantMileageForSettledEvent` 를 부르고 그 주석이 *"적중자 0명이어도 포인트
지출이 발생했으므로 10% 적립"* 이다. 그래서 `=== null` → `=== 255` 로 바꾸기만 하면
목업이 **여전히 서버와 다르다.** 제외 자체를 없애 BE 와 맞췄다. 취소 제외는 그대로 뒀다
(취소 핸들러는 적립을 부르지 않는다).

`mockClaimsAdapter` 는 `payoutAmount` 에서 역산하고 있었다. 그러면 **무승부(`53`)와
미적중(`51`)이 같은 값**이 되어 `ClaimPage` 의 새 분기가 목업에서 한 번도 돌지 않는다 —
이 티켓이 고치는 사고를 그대로 새로 만드는 셈이라 함께 고쳤다. `null` 이 나오는 자리는
서버와 같이 **정산 전과 취소** 둘뿐이다.

## 4. 검증 결과

### 4-1. 실행한 명령

| 명령 | 결과 |
|---|---|
| `pnpm install --frozen-lockfile` | 통과 (lockfile 변화 없음) |
| `pnpm --filter @app/shared build` | 통과 |
| `pnpm --filter fe lint` (oxlint) **1회** | **통과** — 경고 없음 |
| `pnpm --filter fe typecheck` (`tsc -b`) **1회** | **통과** |
| `pnpm --filter fe build` (배포 인자 14개) | **통과** — `index-CFVXw_Un.js` 724.78 kB |

`pnpm --filter fe format` 은 **돌리지 않았다.**

### 4-2. `settlementTypeOf` 판정표 — 값으로 직접 확인

🔴 **화면을 눌러 보는 것으로는 증명할 수 없다.** 목업을 같이 고쳤으므로 **목업 통과는
서버 통과의 증거가 되지 않는다.** Vite 의 `ssrLoadModule` 로 실제 소스를 그대로 올려
공개 매퍼 `mapMyBet`(내부에서 `settlementTypeOf` 를 부른다)을 값으로 호출했다.

| 경우 | eventStatus | winningOptionIndex | isHit | payoutAmount | 결과 | 기대 | 판정 |
|---|---|---|---|---|---|---|---|
| 무승부 (서버 실제 응답) | `SETTLED` | `255` | `false` | `'0'` | `NO_WINNER` | `NO_WINNER` | OK |
| 일반 적중 | `SETTLED` | `0` | `true` | `'2375'` | `PAYOUT` | `PAYOUT` | OK |
| 미적중 | `SETTLED` | `1` | `false` | `'0'` | `NO_PAYOUT` | `NO_PAYOUT` | OK |
| 취소 환불 | `CANCELLED` | `null` | `null` | `'1500'` | `CANCELLED_REFUND` | `CANCELLED_REFUND` | OK |
| 미정산 | `OPEN` | `null` | `null` | `null` | `UNSETTLED` | `UNSETTLED` | OK |
| ⚠️ 정산됐는데 승리 선택지가 `null` | `SETTLED` | `null` | `false` | `'0'` | `NO_PAYOUT` | `NO_PAYOUT` | OK |

`NO_WINNER_OPTION_INDEX = 255` · **6건 전부 일치.**

마지막 줄이 **수정 전 동작의 증거**다. 옛 규칙(`=== null`)에서 무승부(`255`)는 첫 조건을
통과하지 못해 정확히 이 분기 순서를 탔고, 표가 그 경로의 결과가 `NO_PAYOUT` 임을 보여준다.
티켓이 경고한 "미적중으로 잃혀진다" 가 그것이다.

### 4-3. 번들 표지

`infra/compose/fe.build.args` 를 주입해 빌드한 뒤 `grep -rF` 로 확인했다.

| 문구 | |
|---|---|
| `무승부로 확정되면 건 포인트를 전액 잃어요` | 들어감 |
| `전액 환불은 경기가 취소될 때만이에요` | 들어감 |
| `무승부 (적중자 0명 · 판돈 전액 회수)` | 들어감 |
| `판돈 전액이 회수돼요` | 들어감 |
| `무승부로 끝난 경기예요` | 들어감 |
| `참가자 전원이 미지급되고 판돈 전액이 회수됩니다` | 들어감 |
| `결과 선택` · `결과 확정 요청을 접수했습니다` | 들어감 |
| `승자 선택` · `마감된 이벤트의 승자 하나를` · `적중하지 않았거나 적중자가 없어` | **빠짐** (의도) |

## 5. 판단이 갈린 지점

### 5-1. 수령 화면을 범위에 넣었다

완료 기준 넷에 없다. 넣은 이유는 셋이다.

1. `MyBetsPage:976-983` 의 주석이 정확히 반대 판단을 남겨 뒀다 — 예전에 수령 블록에 있던
   *"미적중 또는 받을 금액이 없는 정산입니다"* 를 지우면서 *"그쪽 문장은 둘을 뭉개서
   `또는` 으로 말했고, 이 줄은 **갈라서** 말한다"* 고 적었다. 목록에서 가른 것을 수령
   화면에서 다시 `또는` 으로 합치면 같은 경기가 화면마다 다르게 읽힌다.
2. **새 필드가 필요 없다.** `MyClaim.winningOptionIndex` 가 이미 있다.
3. 무승부 참가자가 목록에서 `결과 보기` 를 눌러 **실제로 도착하는 화면**이 여기다.

범위는 두 곳으로 묶었다 — `describe()` 의 한 분기와 그것을 목업에서 돌게 하는 시드 파생.
`isRefund` 처럼 화면 곳곳에 퍼지는 플래그는 만들지 않았다.

### 5-2. 배지 라벨은 `적중자 0명 · 미지급` 그대로

`무승부` 로 바꾸는 쪽도 생각했다. 지금 이 제품에서 `NO_WINNER` 가 생기는 길은 관리자가
255 를 보내는 것뿐이니 사실상 같은 말이다. 그래도 바꾸지 않았다 — 상수의 정의가
*"무승부**처럼** 양쪽이 다 틀린 정산"* 이라 개념이 더 넓고, 배지를 좁히면 나중에 다른
이유로 적중자가 0명이 됐을 때 **화면이 거짓말을 한다.** 사용자가 `무승부` 라는 말을
만나는 자리는 바로 아래 설명 문장이다.

### 5-3. `withMileage` 는 "값 비교만 고치기" 를 하지 않았다

티켓이 지목한 대로 `=== null` 을 `=== 255` 로 바꾸면 **목업이 여전히 서버와 다르다** (§3-5).
지시의 글자보다 지시의 목적(목업이 서버를 가리지 않게)을 따랐다.

### 5-4. `my-bets.md:126` 은 고치지 않았다

티켓 코멘트가 `126, 159` 두 곳을 지목했지만 **126 은 지금도 맞다.** 그 줄은
`eventStatus: "OPEN"`, `betStatus: "QUEUED"` 인 **정산 전** 예시 안의
`"winningOptionIndex": null` 이고, 정산 전에 `null` 인 것은 서버 동작 그대로다.
고친 것은 판정 근거 표인 **159 한 줄**과 그 아래 새로 붙인 설명이다.

## 6. 범위 밖이라 고치지 않은 것 — **다른 파트가 봐야 한다**

### 6-1. 🔴 `be/src/indexer/handlers/settle.ts:98-99` 의 주석

```
// 이 값은 `betting_options` 에 없는 번호다. 화면은 그것으로 무승부를 판정한다
// (`fe/src/features/bets/api/betsApi.ts` 의 `settlementTypeOf`).
```

**이 MR 전까지 거짓이었다.** 화면은 그 번호가 아니라 `null` 을 보고 있었고, 주석이
가리키는 바로 그 함수가 틀려 있었다. `be/` 는 이 티켓의 범위가 아니라 고치지 않았다.
**이 MR 이 머지되면 이 주석은 참이 된다** — 지금은 고칠 것이 없지만, BE 담당자는 이
주석이 한동안 실제와 달랐다는 사실을 알아야 한다.

### 6-2. ⚠️ `contracts/contracts/PredictionMarket.sol:534` 의 주석

*"인덱서가 이 값을 다시 null 로 되돌려 DB·API 에 기록한다"* 라고 적혀 있는데 **코드는 255 를
그대로 저장한다.** 블록체인 파트 영역이라 **건드리지 않았다.** 이쪽은 아직도 거짓이므로
누군가 고쳐야 한다.

## 7. 아직 안 끝난 것 / 남은 위험

### 7-1. 완료 기준 대비

네 가지 모두 채웠다. 다만 ④ 는 **카드 단위에서만** 참이다 — 아래 7-3 을 함께 읽어야 한다.

### 7-2. 🔴 확인하지 못한 것

- **실서버에서 무승부를 실제로 재현하지 못했다.** 무승부 정산은 관리자가 마감된 이벤트에
  255 를 보내고 → 체인이 `EventSettled` 를 내고 → 인덱서가 읽어야 성립한다. 로컬 체인과
  BE·인덱서를 함께 띄우지 않았다. **확인한 것은 "서버가 이 모양으로 주면 화면이 이렇게
  판정한다" 까지**이고, 서버가 실제로 그 모양으로 준다는 것은 BE 코드를 읽어 확인했을
  뿐 실행으로 보지 않았다.
- **관리자 → BE 255 왕복을 실제로 보내지 않았다.** 목업 어댑터에서만 눌러 봤다.
  BE 쪽 통과 근거는 `betting-events.service.ts:1157` 의 코드다.
- **화면 스크린샷을 남기지 않았다.** 개발 서버를 띄우지 않았다 (다섯 작업이 동시에
  돌고 있어 5173 포트를 점유하지 않았다). 시각 확인은 번들 문구 검사로 갈음했다.

### 7-3. ⚠️ 무승부가 적중률에 **미적중으로 잡힌다**

서버가 무승부 참가자에게 `isHit: false` 를 준다 (`resolveIsHit` 가 `optionIndex === 255`
로 비교한다). `MyBetsPage` 는 그 값으로 두 가지를 그린다.

- `:542` 적중률 분모 (`isHit !== null`) → **무승부가 분모에 들어간다**
- `:337-347` 공 — `aria-label` 이 `빗나감` → **미적중과 똑같이 보인다**

이번 MR 은 **이것을 바꾸지 않았다.** FE 가 `settlementType` 으로 몰래 뒤집으면 서버가
계산해 내려주는 `page.hitRate` 와 공 개수가 어긋난다. 무승부를 적중률에서 뺄지는
`isHit` 을 소유한 **BE 의 판단**이고, 바꾸려면 `resolveIsHit` 이 무승부에 `null` 을 줘야
한다. 별도 티켓이 필요하다.

⚠️ 목업 시드를 서버와 같게 맞췄으므로 **이제 로컬에서도 그렇게 보인다.** 목업이 전보다
"나빠 보이는" 것이 아니라, 원래 그랬던 것이 드러난 것이다.

### 7-4. 공개 이벤트 목록에 승리 팀을 그리게 되면

공개 목록·상세 DTO 에는 `winningOptionIndex` 칸이 **아예 없다**. 목록에 승리 팀을 그리려면
BE 가 그 필드를 공개 응답에 실어야 하고, 그 순간 **255 가 공개 경로로도 들어온다.**
그 작업은 이 티켓과 파일은 겹치지 않지만 같은 상수를 쓰게 되므로 순서를 함께 정해야 한다.
