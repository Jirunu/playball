# S15P21A503-434 — 인출 가용액을 잔액 전용 API 에서 읽기 (계획서)

| | |
|---|---|
| 티켓 | [S15P21A503-434](https://ssafy.atlassian.net/browse/S15P21A503-434) `[FE] 인출 가용액을 잔액 전용 API 에서 읽기` |
| 상위 에픽 | [S15P21A503-389](https://ssafy.atlassian.net/browse/S15P21A503-389) `[TEST] 1.8까지 프론트 화면 통합 점검` |
| 브랜치 | `feature/S15P21A503-434-balance-endpoint` |
| 담당 | 임지영 · Medium · SP 3 |
| 완료 기준 | 실서버 기준으로 내 정보의 회색 `인출 가능 포인트` 가 실제 값으로 보이고, 인출 폼 상한이 가용 인출액이 된다 |

---

## 1. 왜 이 작업이 필요한가

인출은 **체인에 실재하는 토큰만 소각할 수 있다.** 그래서 서버는 잔액을 두 개로 나눠 계산한다.

```text
포인트(가용 베팅액) = (soft − softReserved) + (hard − hardReserved)
인출 가능 포인트     =                        (hard − hardReserved)
차이                 =  soft − softReserved
```

`soft` 는 **결제는 끝났지만 민팅이 확정되지 않은 충전**이다. 베팅에는 쓸 수 있고 인출에는 못 쓴다.

`-418` 을 할 때는 `grantSoft` 를 부르는 코드가 없어 `soft` 가 항상 0 이었다. 그래서 두 값이
같았고, 프론트는 `GET /users/{userId}` 의 `pointBalance` 하나로 버텼다. **그 전제가 깨졌다** —
선지급(`-356`)이 들어와 `createCharge` 가 원장 줄과 한 트랜잭션으로 `grantSoft` 를 부른다.
이제 충전을 넣는 순간 두 값이 갈라진다.

지금 프론트는 그 사실을 **물어보지도 않는다.** 실서버에 붙는 순간 두 가지가 깨진다.

| 자리 | 증상 |
|---|---|
| 인출 폼 상한 | 가용 **베팅**액이라 인출할 수 없는 금액을 입력할 수 있다 → 접수에서 422 거절 |
| 내 정보의 회색 `인출 가능 포인트` | 폴백이 두 값을 같게 만들어 **영원히 표시되지 않는다** |

목업에서는 안 보인다. 목업 씨앗이 두 값을 따로 들고 있어서 화면은 멀쩡해 보인다.

## 2. 현재 상태

### 있는 것

* 서버는 이미 준다 — `GET /api/v1/users/{userId}/balance` (`users.controller.ts` `@Get('balance')`).
  응답 10칸: `pointBalance` · `softBalance` · `hardBalance` · `softReserved` · `hardReserved` ·
  `availableForBet` · `availableForWithdraw` · `softLimit` · `softPendingCount` · `softPendingLimit`
* 화면 셋이 이미 `profile.withdrawableBalance` 를 읽는다 — `MyProfilePage`(회색 숫자),
  `WithdrawPage`(상한), `WithdrawConfirmPage`(재검증)
* 목업이 두 값을 따로 씨앗에 두고, `mockPointLedger` 가 둘을 함께 움직인다

### 없는 것 / 잘못된 것

* 🔴 **프론트가 `/balance` 를 한 번도 부르지 않는다.** `fe` 전체 grep 결과 0건
* 🔴 `MyProfile` 타입에 `withdrawableBalance` 가 있는데 **그 응답에는 없는 필드**다.
  `parseMyProfile` 이 없으면 `pointBalance` 로 채운다 — 타입이 거짓말을 하고 있고, 그
  거짓말이 폴백으로 감춰진다

## 3. 무엇을 할 것인가

### 3-1. 타입 — 잔액을 별도 자원으로 (`model/types.ts`)

```ts
/** GET /users/{userId}/balance. 지금 쓰는 두 칸만 받는다. */
export type MyBalance = {
  availableForBet: string
  availableForWithdraw: string
}
```

`MyProfile` 에서 **`withdrawableBalance` 를 뺀다.** 그 응답에 없는 필드를 타입에 두면 다음
사람이 또 믿는다. `pointBalance` · `mileageBalance` 는 그대로 둔다 — 그 응답에 실제로 있다.

10칸 중 둘만 받는 이유: 나머지 여덟은 지금 화면이 쓰지 않는다. `softLimit` 계열은 충전 화면이
한도를 미리 막을 때(`-362`) 필요해지므로 그때 넓힌다.

### 3-2. API 계층 (`api/authApi.ts`)

* `parseMyBalance(value)` 추가 — 두 필드가 문자열인지 확인하고 아니면 던진다
* `getMyBalance(userId, signal)` 추가 — `${usersBase(userId)}/balance`
* `parseMyProfile` 에서 **폴백을 지운다.** 없는 값을 만들어 내던 자리다

### 3-3. 어댑터

| 파일 | 할 일 |
|---|---|
| `authAdapterPort.ts` | `getMyBalance(userId, signal): Promise<MyBalance>` 추가 |
| `httpAuthAdapter.ts` | `authApi.getMyBalance` 로 위임 |
| `mockAuthAdapter.ts` | 씨앗의 두 값을 `parseMyBalance` 에 태워 돌려준다. **목업도 같은 파서를 거친다** |

목업 씨앗의 `withdrawableBalance` 필드명은 그대로 둔다 — 그건 목업 내부 저장 이름이고,
파서를 통과하는 순간 `availableForWithdraw` 라는 API 이름으로 바뀐다.

### 3-4. 화면 셋

세 화면 모두 **프로필과 잔액을 각각 읽는다.** 한 화면에서 두 번 부르는 것이 맞다 — 서버가
자원을 나눈 이유가 "잔액만 자주 읽어도 개인정보가 안 따라 나오게" 이기 때문이다.

| 화면 | 지금 | 바꾼 뒤 |
|---|---|---|
| `MyProfilePage` | `getMyProfile` 하나 | + `getMyBalance`. 회색 숫자는 `availableForWithdraw` |
| `WithdrawPage` | `getMyProfile` 로 상한 | `getMyBalance` 하나면 된다 (다른 필드를 안 쓴다) |
| `WithdrawConfirmPage` | 같음 | 같음 |

⚠️ **티켓 본문에는 `MyProfilePage` 를 손대지 않는다고 적었다.** 잔액이 별도 자원이 되면 그
화면도 한 번 더 불러야 해서 그 약속을 지킬 수 없다. §7 에 대안을 적었다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 파서가 형태를 지킨다 | 목업 어댑터가 `parseMyBalance` 를 통과한다. 필드를 지우면 던지는지 눈으로 |
| 2. 목업에서 회귀 없음 | `/me` 회색 숫자 `30,000 P`, `/withdraw` 상한 30,000, 31,000 입력 시 거절 |
| 3. **실서버에서 값이 갈라진다** | `pnpm infra:up` → `migrate`·`seed` → `pnpm dev`, `VITE_AUTH_ADAPTER=http`·`VITE_POINT_WITHDRAWAL_ADAPTER=http`. `user1`/`password1234!` 로 충전 → 확정 전에 `/me` 를 보면 **두 숫자가 달라야 한다** |
| 4. 확정 후 다시 같아진다 | 민팅 확정(BE `CHAIN_ADAPTER=mock`)을 기다린 뒤 새로고침 → 회색 숫자가 사라진다 |
| 5. 정적 검사 | `pnpm --filter fe typecheck` · `lint` 각 1회 |

3·4번이 이 티켓의 **진짜 완료 기준**이다. 목업만으로는 이 변경이 옳은지 알 수 없다.

## 5. 하지 않을 것

* **폴링으로 바꾸지 않는다.** `/balance` 가 폴링용으로 만들어진 것은 맞지만, 지금은
  `WalletHistory` 가 확정을 보면 잔액을 다시 읽는 구조(`-391`)로 이미 동작한다.
  주기적 재조회는 `-362`(선반영 충전 상태 표시)에서 다룬다
* `softLimit` · `softPendingCount` · `softPendingLimit` 을 읽지 않는다 — `-362` 범위
* 베팅 화면(`PublicEventDetail`·`PlaceBetPage`)의 `pointBalance` 는 건드리지 않는다.
  그쪽은 가용 **베팅**액이 맞다
* 화면 디자인을 바꾸지 않는다. `-394` 가 만든 표시를 그대로 쓴다

## 6. 충돌 위험 — 먼저 확인해야 한다

이현우 님의 미머지 브랜치 여섯 개 중 **둘이 같은 파일을 건드린다.**

| 브랜치 | 겹치는 파일 |
|---|---|
| `fix/S15P21A503-436-charge-withdraw-guard` (6커밋) | `WithdrawConfirmPage.tsx` · 충전 확인 화면 |
| `docs/S15P21A503-437-withdraw-reservation-wording` (1커밋) | `point-withdrawal/api` 주석 |

`git_convention` 의 **"같은 파일을 두 사람이 동시에 건드리지 않는다"** 에 걸린다.
`-436` 이 머지된 뒤 시작하는 것이 안전하다. §7 ①.

## 7. 열린 질문

1. 🔴 **`-436` 머지를 기다릴까?** 지금 시작하면 `WithdrawConfirmPage.tsx` 에서 충돌이 난다.
   - (a) 기다린다 — 안전. 그동안 `-397`(랜딩) 을 먼저 한다
   - (b) 지금 한다 — 충돌은 내가 푼다. `-436` 이 그 파일의 **제출 방어**를 고치고 나는
     **잔액 출처**를 고치므로 겹치는 줄은 적을 것으로 본다
2. **`MyProfile.withdrawableBalance` 를 뺄까, 둘까?**
   - (a) **뺀다** (계획서 본안) — 타입이 응답과 일치한다. 화면 셋이 각각 두 번 부른다
   - (b) 둔다 — `getMyProfile` 안에서 `/balance` 를 함께 불러 합친다. 화면은 안 바뀌지만
     **프로필 한 번에 요청 두 개**가 숨고, 티켓 본문의 "MyProfilePage 손대지 않는다" 는 지킨다
3. **실서버 검증을 이 티켓에서 할까?** §4 의 3·4번은 Docker 를 띄워야 한다. 못 하면 이 티켓은
   "목업에서 회귀 없음" 까지만 확인하고 끝나고, **정작 고치려던 것을 확인하지 못한 채 머지된다.**

---

⛔ **여기서 멈춘다.** §7 의 세 가지를 정해 주시면 코드를 시작한다.
