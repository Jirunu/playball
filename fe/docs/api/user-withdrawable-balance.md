# [FE→BE 요청 · ✅ 해결됨] 인출 가용액 — `GET /api/v1/users/{userId}/balance` 의 `availableForWithdraw`

> 작성: 임지영 (FE) · 2026-09-09 · 대상 티켓 [S15P21A503-418](https://ssafy.atlassian.net/browse/S15P21A503-418) `[FE] 인출 폼이 인출 가용액으로 검증하게`
> 받는 쪽: 조은진 (BE) · 관련 BE 티켓 [S15P21A503-355](https://ssafy.atlassian.net/browse/S15P21A503-355) `Soft/Hard 잔액 원장과 예약 처리`

---

## 0. ✅ 해결됨 — BE 가 이미 내주고 있다 (2026-09-10 확인)

이 요청은 **끝났다.** 다만 **응답 위치가 이 문서의 요청과 다르다** — `GET /users/{userId}` 에
칸을 더하는 대신 **잔액 전용 주소**가 생겼다.

| | 이 문서가 요청한 것 | BE 가 만든 것 |
|---|---|---|
| 경로 | `GET /api/v1/users/{userId}` 에 칸 추가 | `GET /api/v1/users/{userId}/balance` **새 자원** |
| 필드 | `withdrawableBalance` | `availableForWithdraw` |
| 함께 오는 것 | 없음 | 네 칸 분해값 · `availableForBet` · `softLimit` · `softPendingCount` · `softPendingLimit` |

근거: `be/src/modules/users/users.controller.ts` `@Get('balance')` ·
`be/src/modules/users/dto/my-balance.response.dto.ts` · `be/src/modules/users/users.service.ts`.
티켓은 [S15P21A503-356](https://ssafy.atlassian.net/browse/S15P21A503-356) (선지급).

**주소를 따로 둔 이유가 문서에 적혀 있다 — 폴링이다.** 충전 확정을 기다리며 잔액을 3초마다
다시 읽으면, 본인 조회는 이메일·전화번호·주소를 함께 실어 보내므로 **개인정보를 몇 초마다
다시 내보내게 된다.** 프론트가 §5 에서 "진입 시 한 번만 읽는 것도 함께 고친다" 고 적은 그
문제를 BE 가 자원 분리로 먼저 풀었다. 프론트 요청보다 이쪽이 낫다.

§4 에서 **원하지 않는다** 고 적은 분해값 네 칸도 함께 온다. 계산을 프론트로 옮기라는 뜻은
아니다 — `availableForBet`·`availableForWithdraw` 를 이미 계산해 주고, 네 칸은 *"1,700 있는데
왜 1,000 만 인출되나"* 를 화면이 **설명할 근거**로 준 것이다(DTO 주석). 프론트는 파생값 둘만
읽고 네 칸은 쓰지 않는다.

### 0-1. 물어본 것에 대한 답 (§6)

| 물음 | 답 | 근거 |
|---|---|---|
| ① 선지급 이후에도 정의가 그대로인가 | **그대로다.** `hardBalance − hardReserved` | `balance/ledger.ts` `availableForWithdraw()` |
| ② 진행 중인 인출이 이 값에서 이미 빠져 있나 | **빠져 있다.** 접수가 `hardReserved` 를 늘린다 | `reserveForWithdraw()` — `hardReserved += amount` |
| ③ 시점 | **이미 들어왔다.** `grantSoft` 에 호출자가 생겼다 | `point-transactions.service.ts` `createCharge` |

### 0-2. 🔴 그래서 지금 프론트는 틀린 값을 쓴다

§2-1 이 *"지금은 안 터진다 — Soft 가 항상 0"* 이라고 적은 전제가 **깨졌다.** `createCharge` 가
원장 줄과 **한 트랜잭션으로** `grantSoft` 를 부르므로, 충전을 넣는 순간 Soft 가 늘고 민팅이
확정될 때까지 두 값이 갈라진다.

프론트는 아직 `/balance` 를 읽지 않고 `parseMyProfile` 의 폴백(`pointBalance`)을 쓴다. 결과:

* 인출 폼 상한이 **가용 베팅액**이라 인출할 수 없는 금액을 입력할 수 있다 → 접수에서 거절
* 내 정보의 회색 `인출 가능 포인트` 가 실서버에서 **영원히 표시되지 않는다** (두 값이 같아지므로)

§5 의 표를 그대로 하면 된다. 바뀌는 것은 **읽는 주소**뿐이다.

---

> 📌 **아래는 요청 당시(2026-09-09)의 기록이다.** §2-1 의 *"Soft 가 항상 0"* 과 §7 의
> *"지금은 오히려 정확하다"* 는 더 이상 참이 아니다 — §0 이 최신이다. 요청서를 고치지 않고
> 남겨 두는 이유는, 무엇을 요청했고 BE 가 그것을 어떻게 다르게(그리고 더 낫게) 풀었는지가
> 다음 요청을 쓸 때의 참고가 되기 때문이다.

## 1. 한 줄 요청

`GET /users/{userId}` 응답에 **인출 가용액 한 칸**을 추가해 주세요. 값은 `balance/ledger.ts` 의
`availableForWithdraw(user)` 그대로입니다. **필드 이름은 BE 가 정해 주세요** — 프론트가
맞춥니다(아래는 제안).

> 📌 본인 조회 경로가 [S15P21A503-415](https://ssafy.atlassian.net/browse/S15P21A503-415) 로
> `GET /me` 에서 `GET /users/{userId}` 로 바뀌었습니다. 이 요청은 **그 응답에 칸 하나를
> 더하는 것**입니다.

## 2. 왜 필요한가 — 화면과 서버가 다른 숫자로 판정한다

| | 보는 값 | 어디서 |
|---|---|---|
| 인출 폼의 빨간 표시·버튼 비활성 | **가용 베팅액** `(soft − softReserved) + (hard − hardReserved)` | `GET /users/{userId}` 의 `pointBalance` |
| 서버의 인출 판정 | **가용 인출액** `hard − hardReserved` | `availableForWithdraw` (발급·접수 두 곳) |

체인에 실재하는 토큰만 소각할 수 있어 Soft 는 인출에 쓸 수 없습니다. 두 값이 벌어지면
**화면에는 충분해 보이는데 서버가 422 로 거절**합니다.

### 2-1. 지금은 안 터집니다 — 그래서 지금 요청합니다

`grantSoft` 를 부르는 코드가 아직 없어 Soft 가 항상 0 이고, 그래서 두 값이 같습니다.
**선지급 [S15P21A503-356](https://ssafy.atlassian.net/browse/S15P21A503-356) 이 들어오는
순간 정상 상태에서 상시 어긋납니다** — 선지급으로 받은 포인트는 베팅에는 쓰이고 인출에는
안 쓰이는 것이 설계이므로, 그 차이가 화면에 드러나야 합니다.

그때 급하게 붙이면 **"충전했는데 인출이 안 된다" 는 문의를 먼저 받고 나서** 고치게 됩니다.

## 3. 요청 스펙

| 항목 | 값 |
|---|---|
| 경로 | `GET /api/v1/users/{userId}` (기존 응답에 칸 추가) |
| 필드 | `withdrawableBalance` |
| 타입 | `string` — 정수 문자열 (기존 `pointBalance`·`mileageBalance` 와 같은 규칙) |
| 값 | `availableForWithdraw(user)` = `hardBalance − hardReserved` |
| 음수 | 발생하지 않는다고 보지만, 혹시 가능하면 `"0"` 으로 깎아 주세요 |

```json
{
  "success": true,
  "data": {
    "pointBalance": "45000",
    "withdrawableBalance": "30000",
    "mileageBalance": "1200"
  }
}
```

**이름·형식은 BE 가 편한 대로 정해 주세요 — 프론트가 맞춥니다.** 위 `withdrawableBalance` 는
기존 응답이 `~Balance` 로 통일돼 있어 붙인 제안일 뿐이고, `availableForWithdraw` 처럼 BE
함수명을 그대로 쓰셔도 됩니다. 이름 때문에 왕복하지 않는 편이 서로 빠릅니다.

다만 **`pointBalance` 는 그대로 두세요** — 베팅 화면이 그 값을 쓰고 있고, 의미(가용 베팅액)도
바뀌지 않았습니다.

## 4. 프론트가 계산할 수 없습니다

응답에 `softBalance`·`hardBalance`·`*Reserved` 분해값이 없어서 프론트에서는
가용 인출액을 만들 방법이 없습니다. 분해값 4개를 내려주는 방법도 있지만 **원하지 않습니다** —
잔액 계산 규칙이 프론트로 복제되고, 규칙이 바뀔 때 두 곳을 고쳐야 합니다. 계산은 서버가 하고
프론트는 결과 한 칸만 읽는 편이 맞습니다.

## 5. 받으면 프론트가 바꿀 것

| 자리 | 지금 | 받은 뒤 |
|---|---|---|
| `WithdrawPage.tsx` 진입 조회 | `profile.pointBalance` 를 상한으로 | `profile.withdrawableBalance` |
| `lib/withdrawAmount.ts` 판정 | 같은 값 | 같이 따라간다 |
| `WithdrawConfirmPage` 재검증 | 같은 값 | 같이 따라간다 |
| 인출 화면의 잔액 표시 | `사용 가능 포인트` | **인출 가능 포인트**로 문구까지 |

내 정보의 지갑 카드는 **그대로 둡니다** — 두 숫자를 나란히 두면 사용자가 "왜 포인트가 두
개냐" 를 먼저 묻게 되고, 그 설명은 선지급이 실제로 들어온 뒤에 하는 것이 자연스럽습니다.

폼이 진입 시 잔액을 한 번만 읽는 것(다른 탭에서 베팅하면 숫자가 낡습니다)도 이 필드를
받는 시점에 함께 고칩니다. 지금 고치면 같은 코드를 두 번 만지게 됩니다.

## 6. 물어볼 것

1. **선지급 이후에도 이 값의 정의가 그대로인가요?** `-356` 이 Soft 를 늘리기 시작하면
   `withdrawableBalance` 는 그대로 hard 기준이면 됩니다 — 맞나요?
2. **`BURNED`·예약이 진행 중인 인출이 있을 때** 이 값에서 이미 빠져 있나요?
   (`hardReserved` 에 잡혀 있으니 빠져 있다고 이해했습니다)
3. 넣을 수 있는 **대략의 시점**만 알려주세요. 프론트는 그때까지 `pointBalance` 로 두고,
   422 문구는 원인을 단정하지 않는 형태로 이미 고쳐 두었습니다
   ([S15P21A503-391](https://ssafy.atlassian.net/browse/S15P21A503-391)).

## 7. 지금 화면은 어떻게 두는가

`pointBalance` 로 검증합니다. Soft 가 0 인 동안은 그 값이 인출 가용액과 같아서 **오히려
정확합니다.** 그래서 이 요청이 늦어져도 사용자에게 보이는 문제는 없고, `-356` 이 들어오는
시점이 마감입니다.

422 를 만나는 사용자에게는 원인을 단정하지 않고 이렇게 안내하고 있습니다.

```
지금 인출할 수 있는 포인트가 부족합니다.
처리 중인 베팅·인출이 있거나, 충전이 아직 블록체인에 반영되지 않았을 수 있습니다.
잔액을 다시 확인해 주세요.
```
