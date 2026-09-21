# S15P21A503-659 · 무승부 정산을 화면에 반영

| | |
|---|---|
| 티켓 | [S15P21A503-659](https://ssafy.atlassian.net/browse/S15P21A503-659) |
| 브랜치 | `feature/S15P21A503-659-draw-settlement-ui` (`origin/develop` `9161be14` 기준) |
| 담당 | 이현우 (FE) |
| 상위 에픽 | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) [DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다 |
| 완료 기준 | ① 베팅 화면에 무승부 시 전액을 잃는다는 규칙을 고지 (취소 환불과 구분되게) ② `settlementTypeOf` 의 `NO_WINNER` 판정을 `NO_WINNER_OPTION_INDEX` 비교로 ③ 관리자 결과 확정 UI 에 "무승부" 선택지 ④ 내 베팅 목록에서 무승부가 "미적중" 과 구분돼 보인다 |

> ⚠️ **이 계획서는 착수 전 결정 문서이자 기록이다.** 티켓에 두 차례 사전 조사 코멘트가
> 달려 있어(2026-09-16, 2026-09-18) 조사를 반복하지 않고 그 결론을 검증만 한 뒤 착수했다.

---

## 1. 왜 이 작업이 필요한가

무승부로 끝난 경기는 **양쪽이 다 틀린 정산**이다. 참가자는 판돈 전액을 잃고 그 돈은
하우스로 회수된다 (`docs/adr/0012-rake-sweep.md`, S15P21A503-557).

컨트랙트와 백엔드는 이 경우를 처리한다. **화면만 모른다.** 그래서 두 가지가 동시에 깨져
있다.

1. **고지가 없다.** `grep -rn "무승부" fe/src` → **0건**. 사용자는 전액을 잃는다는 사실을
   모르는 채로 베팅한다. 화면에 있는 유일한 "전액" 문구는 **취소 환불**("건 금액이 그대로
   돌아와요")이라, 오히려 반대로 읽힐 여지가 있다.
2. **판정이 틀렸다.** 이건 정리가 아니라 **실서버에 살아 있는 버그**다.

### 1-1. 살아 있는 버그의 경로

BE 가 보내는 값과 FE 가 보는 값이 다르다. 코드로 확인한 경로다.

| 위치 | 하는 일 |
|---|---|
| `be/src/indexer/handlers/settle.ts:94-108` | 온체인 로그의 `winningOptionIndex = 255` 를 **번역 없이 그대로** DB 에 저장 |
| `be/src/modules/claims/claims.service.ts:819` | 그 값을 응답에 그대로 싣는다 → 무승부 응답은 **`255`**, `null` 이 아니다 |
| `be/src/modules/claims/claims.service.ts:865-875` `resolveIsHit` | `row.optionIndex === 255` 비교라 **모든 참가자가 `isHit: false`** |
| `fe/src/features/bets/api/betsApi.ts:399` | FE 는 `winningOptionIndex === null` 을 본다 → 조건이 거짓, 다음 줄로 떨어짐 |
| `fe/src/features/bets/api/betsApi.ts:400` | `isHit === false` 를 잡아 **`NO_PAYOUT`** 으로 판정 |

**결과**: 무승부가 `적중자 0명 · 미지급` 이 아니라 **`미적중 · 미지급`** 으로 뜬다.
`MyBetsPage.tsx:214` 의 `NO_WINNER` 문구와 `:266` 의 `수수료 (적중자 0명)` 은 **도달 불가능한
코드**이고, 대신 `:268` 의 `수수료 (5%)` 가 뜬다. 무승부는 5% 가 아니라 **판돈 전액**이
회수되므로 화면이 틀린 숫자 설명을 붙이고 있다.

### 1-2. 목업이 이 버그를 가린다

로컬에서는 멀쩡해 보인다. 목업이 무승부를 `winningOptionIndex: null` 로 만들기 때문이다.
같은 거짓 가정이 네 곳에 있다.

| 위치 | 거짓 가정 |
|---|---|
| `fe/src/features/bets/adapters/mockBetsAdapter.ts:203-205` | 무승부 시드가 `winningOptionIndex: null`, `isHit: null` |
| `fe/src/features/bets/adapters/mockBetsAdapter.ts:517-522` (`withMileage`) | `noWinner` 를 `winningOptionIndex === null` 로 판정 |
| `fe/src/features/claims/adapters/mockClaimsAdapter.ts:357` | `payoutAmount === '0'` 이면 `winningOptionIndex: null` |
| `fe/docs/api/my-bets.md:159` | 표가 `NO_WINNER` 근거를 `winningOptionIndex === null` 로 적음 |

**목업이 실제 서버보다 좁은 곳이 하나 더 있다.**
`fe/src/features/betting-events/adapters/mockBettingEventsAdapter.ts:596-598` 이 이벤트에
속하지 않은 `optionIndex` 를 400 으로 거부해 **255 를 보낼 수 없다.** BE 는
`be/src/modules/betting-events/betting-events.service.ts:1157` 에서 255 를 통과시킨다.
목업을 안 고치면 완료 기준 ③ 을 로컬에서 한 번도 눌러 볼 수 없다.

## 2. 현재 상태

### 2-1. 상수는 있고, FE 는 한 번도 쓰지 않는다

`packages/shared/src/settlement.ts:35` 에 `NO_WINNER_OPTION_INDEX = 255` 가 있고
`packages/shared/src/index.ts:67` 이 배럴로 내보낸다. **`fe/src` 에서 사용 0건** —
이 티켓이 처음 들여오는 자리다. 255 를 손으로 적지 않는다.

### 2-2. 화면별로 무엇이 있고 무엇이 없나

| 화면 | 파일 | 지금 |
|---|---|---|
| 베팅 (이벤트 상세) | `fe/src/features/betting-events/components/PublicEventDetail.tsx:839-842` | 금액 아래 예상 수령액 상자만. 무승부 고지 **없음** |
| 관리자 결과 확정 | `fe/src/features/betting-events/components/AdminBettingEventCard.tsx:140-153` | 라디오가 `event.options.map` 뿐. "무승부" 칸 **없음** |
| 내 베팅 목록 | `fe/src/features/bets/components/MyBetsPage.tsx:211-268` | 문구는 **이미 있다**. 판정만 도달하지 못한다 |
| 수령 | `fe/src/features/claims/components/ClaimPage.tsx:598` | 뭉뚱그린 한 문장 — "적중하지 않았거나 적중자가 없어" |

베팅 화면은 하나뿐이다. 전용 베팅 화면은 S15P21A503-728 에서 삭제됐다
(`PayoutQuoteLine.tsx` 주석이 그 사실을 적고 있다).

## 3. 무엇을 할 것인가

완료 기준 넷을 **판정 → 표시 → 입력 → 목업** 순으로 나눈다. 판정(②)을 먼저 고쳐야
나머지 셋의 확인이 의미를 갖는다.

### 3-1. ② 판정 — `settlementTypeOf`

| 파일 : 줄 | 어떻게 |
|---|---|
| `fe/src/features/bets/api/betsApi.ts:399` | `winningOptionIndex === null` → `winningOptionIndex === NO_WINNER_OPTION_INDEX` |
| `betsApi.ts:6` 근처 | `@app/shared` import 에 상수 추가 |

`CANCELLED_REFUND` 와 `NO_WINNER` 를 `isHit` 보다 먼저 거르는 **순서는 그대로 둔다.**
무승부 응답은 `isHit: false` 라, 순서를 바꾸면 다시 `NO_PAYOUT` 으로 떨어진다. 함수 위
주석이 "둘 다 서버가 `null` 로 주는 경우라" 라고 적고 있는데 이제 사실이 아니므로 같이
고친다.

### 3-2. ① 고지 — 베팅 화면

`PublicEventDetail.tsx` 의 예상 수령액 상자 **바로 아래**에 한 줄을 더한다.

- 상자 **안**이 아니라 밖이다. `PayoutQuoteLine` 은 금액을 안 넣으면 `null` 을 반환한다
  (`state.kind === 'idle'`). 규칙 고지는 **금액을 넣기 전에도 보여야** 한다.
- 문구(요체, 취소와 구분):
  > 무승부로 확정되면 건 포인트를 전액 잃어요. 전액 환불은 경기가 취소될 때만이에요.
- 색만으로 알리지 않는다 (`fe/AGENTS.md:61`). **빨강을 쓰지 않는다** —
  `design-system.md` §1·§2 가 `failed` 를 시스템 오류 전용으로 못 박았다. 옆 줄과 같은
  `text-body-sm text-n-500` 으로 두고 **문장이 사실을 말하게** 한다.

### 3-3. ③ 입력 — 관리자 결과 확정

| 파일 : 줄 | 어떻게 |
|---|---|
| `AdminBettingEventCard.tsx:140-153` | `event.options.map` 뒤에 "무승부" 라디오 하나 추가. `value` 는 `NO_WINNER_OPTION_INDEX` |
| 같은 파일 `:37-39` | `selectedOption` 옆에 `selectedResultLabel` 을 둔다 — 255 는 `event.options.find` 로 안 잡힌다 |
| 같은 파일 `:105`·`:186` | `승자` 라고 단정하던 두 자리를 `결과` 로. 무승부일 때 `승자: undefined` 가 되는 것을 막는다 |
| 같은 파일 확인 단계 | 무승부를 고른 경우에만 "전원 미지급 · 판돈 전액 회수, 취소(전액 환불)와 다름" 을 한 줄 더한다 |
| `mockBettingEventsAdapter.ts:596-598` | 선택지 소속 검사에 `NO_WINNER_OPTION_INDEX` 예외를 준다 (BE 와 같은 폭) |

`adminBettingEventsApi.ts:116` 은 받은 번호를 그대로 싣는다 — **고칠 것이 없다.**
새 필드도 새 엔드포인트도 없다는 티켓의 API 규약대로다.

### 3-4. ④ 표시 — 내 베팅 목록

표시 문구는 **이미 있다.** ② 를 고치면 도달한다. 여기서는 두 가지만 손댄다.

| 파일 : 줄 | 어떻게 |
|---|---|
| `MyBetsPage.tsx:260` | `settlementMessage('NO_WINNER')` 에 **판돈 전액 회수**를 넣는다. 지금은 "전원 미지급" 까지만 말해서 베팅 화면 고지와 말이 이어지지 않는다 |
| `mockBetsAdapter.ts:202-215` | 무승부 시드를 서버와 같게 — `winningOptionIndex: NO_WINNER_OPTION_INDEX`, `isHit: false` |
| `mockBetsAdapter.ts:517-524` | `withMileage` 의 `noWinner` 제외를 **없앤다** (아래 §3-6) |
| `fe/docs/api/my-bets.md:159` | 표의 `NO_WINNER` 근거를 상수 비교로 |

배지 라벨 `적중자 0명 · 미지급` 은 **그대로 둔다** — `미적중 · 미지급` 과 이미 구분되고,
`NO_WINNER` 는 무승부보다 넓은 개념이다 (`settlement.ts` 주석: *"무승부처럼 양쪽이 다 틀린
정산"*). 사용자가 **무승부**라는 말을 만나는 자리는 그 아래 설명 문장으로 둔다.

### 3-5. 수령 화면 — **범위에 넣는다**

티켓의 완료 기준 넷에는 없다. 그래도 넣는 이유:

1. `ClaimPage:598` 의 문장은 *"적중하지 않았거나 적중자가 없어"* 로 **두 경우를 `또는` 으로
   뭉갠다.** `MyBetsPage:970-976` 의 주석이 같은 종류의 문장을 지우면서 남긴 판단이 이것과
   정반대다 — *"그쪽 문장은 둘을 뭉개서 `또는` 으로 말했고, 이 줄은 갈라서 말한다."*
   내 베팅 목록에서 갈라 놓고 수령 화면에서 다시 뭉개면 같은 경기가 화면마다 달리 읽힌다.
2. **새 필드가 필요 없다.** `MyClaim.winningOptionIndex` 가 이미 있다
   (`fe/src/features/claims/model/types.ts:166`, BE DTO `:66`).
3. 무승부 참가자가 목록에서 `결과 보기` 를 눌러 **실제로 도착하는 화면**이 여기다.

넣는 범위는 **딱 두 곳**이다. 그 이상은 안 한다.

| 파일 : 줄 | 어떻게 |
|---|---|
| `ClaimPage.tsx:597-598` | `NOTHING_TO_CLAIM` 을 무승부와 그 밖으로 가른다 |
| `mockClaimsAdapter.ts:357` | 무승부 시드(`53`)가 `255` 를 주도록. 안 고치면 새 분기가 목업에서 **한 번도 안 돌고**, 그게 바로 이 티켓이 고치는 사고다 |

### 3-6. `withMileage` 는 값 비교만 고치면 오히려 틀린다

`mockBetsAdapter.ts:517-524` 는 `noWinner` 면 마일리지를 안 준다. 주석이 이유를
*"적중자 0명·취소는 원금이 환불되어 적립이 없다"* 라고 적었는데 **무승부는 원금이 환불되지
않는다.** 그리고 BE 는 무승부에도 적립한다 —
`be/src/indexer/handlers/settle.ts:126` 이 `winnerPool === 0n` 경로에서
`grantMileageForSettledEvent` 를 부르고, 그 주석이 *"적중자 0명이어도 포인트 지출이
발생했으므로 10% 적립"* 이다.

그래서 `=== null` 을 `=== 255` 로 바꾸기만 하면 목업이 **여전히 서버와 다르다.**
`noWinner` 제외 자체를 없애 BE 와 맞춘다. 취소(`cancelled`) 제외는 그대로 둔다 —
취소 핸들러는 적립을 부르지 않는다.

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 설치·공유 패키지 빌드 | `pnpm install --frozen-lockfile` → `pnpm --filter @app/shared build` |
| 2 | 린트 | `pnpm --filter fe lint` **1회** |
| 3 | 타입체크 | `pnpm --filter fe typecheck` **1회** |
| 4 | 번들 | `infra/compose/fe.build.args` 를 주입해 `pnpm --filter fe build` → 새 문구를 `grep -rqF` |
| 5 | **판정표** | `settlementTypeOf` 를 노드로 직접 호출해 5종(255 / 적중 / 미적중 / 취소 / 미정산)을 표로 남긴다 |

5번이 이 티켓의 핵심 검증이다. 화면을 눌러 보는 것으로는 `255` 와 `null` 의 차이를
증명할 수 없다 — 목업을 같이 고치므로 **목업을 통과한 것이 서버를 통과한 증거가 되지
않는다.** 함수를 값으로 직접 때린다.

## 5. 하지 않을 것

- **`be/` 를 고치지 않는다.** `settle.ts:98-99` 의 주석이 *"화면은 그것으로 무승부를
  판정한다"* 라고 적었는데 이 MR 이 들어가기 전까지는 거짓이다. 이 MR 뒤에는 참이 된다.
  **결과 문서에 적기만 한다.**
- **`contracts/` 를 고치지 않는다.** `PredictionMarket.sol:534` 에
  *"인덱서가 이 값을 다시 null 로 되돌려 기록한다"* 라는 거짓 주석이 있다. 블록체인 파트
  영역이다. 보고만 한다.
- **`isHit` 을 FE 에서 다시 판정하지 않는다.** 무승부 참가자는 서버가 `isHit: false` 로
  준다. 그래서 `MyBetsPage:532` 의 적중률 분모와 `:327-340` 의 공에 **미적중과 똑같이**
  들어간다. 무승부를 적중률에서 뺄지는 `isHit` 을 소유한 BE 의 판단이고, 화면이 몰래
  뒤집으면 서버가 계산한 `page.hitRate` 와 공 개수가 어긋난다. **남은 위험으로 보고한다.**
- 배지 라벨 `적중자 0명 · 미지급` 을 `무승부` 로 바꾸지 않는다 (§3-4).
- `pnpm --filter fe format` 을 돌리지 않는다.
- 커밋·push·MR 을 하지 않는다.

## 6. 열린 질문

1. **무승부가 적중률에 미적중으로 잡히는 것이 맞나?** (위 §5) 지금 실서버가 그렇게
   동작한다. 바꾸려면 BE 의 `resolveIsHit` 이 무승부에 `null` 을 줘야 한다.
2. **공개 이벤트 목록에 승리 팀을 그리게 되면** 공개 DTO 에도 255 가 들어온다. 지금
   `betting-events-page.response.dto.ts` 에는 `winningOptionIndex` 칸이 아예 없다.
   그 작업과 이 상수 도입 지점이 겹친다 (티켓 코멘트 2026-09-18 의 별건).
