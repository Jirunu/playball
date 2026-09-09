# S15P21A503-418 — 인출 폼이 인출 가용액으로 검증하게 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-418](https://ssafy.atlassian.net/browse/S15P21A503-418) |
| 유형 · 우선순위 · SP | 작업 · Medium · 2 |
| 상위 에픽 | [S15P21A503-389](https://ssafy.atlassian.net/browse/S15P21A503-389) `[TEST] 1.8까지 프론트 화면 통합 점검` |
| 담당 · 상태 | 임지영 · `진행 중` |
| 브랜치 | `docs/S15P21A503-418-withdrawable-balance` (`develop` `d373a3f` 기준) |

**완료 기준 (티켓)**

> `fe/docs/api/` 에 `withdrawableBalance` 추가 요청 문서를 남긴다. 서버가 그 칸을 주면 폼
> 검증과 `인출 가능 포인트` 표시가 그 값을 쓴다. 받기 전에는 문서까지가 범위다.

---

## 1. 왜 이 작업이 필요한가

**화면이 판정하는 숫자와 서버가 판정하는 숫자가 다르다.**

| | 보는 값 | 어디 |
|---|---|---|
| 인출 폼의 빨간 표시·버튼 비활성 | **가용 베팅액** = (soft − softReserved) + (hard − hardReserved) | `GET /users/{userId}` 의 `pointBalance` |
| 서버의 인출 판정 | **가용 인출액** = hard − hardReserved | `availableForWithdraw` |

체인에 실재하는 토큰만 소각할 수 있어 Soft 는 인출에 쓸 수 없다. 두 값이 벌어지면 **화면에는
충분해 보이는데 서버가 422 로 거절한다.**

`-391` 점검에서 이 문구를 고칠 때 확인한 사실이다. 그때는 문구만 손대고(원인을 단정하지 않게)
근본 원인은 티켓으로 뗐다.

**지금은 안 터진다.** `grantSoft` 를 부르는 코드가 아직 없어 Soft 가 항상 0 이고, 그래서 두
값이 같다. 선지급 [S15P21A503-356](https://ssafy.atlassian.net/browse/S15P21A503-356) 이
들어오는 순간 **정상 상태에서 상시 어긋난다** — 그전에 요청을 넣어 두는 것이 이 티켓의 목적이다.

## 2. 현재 상태 — 코드를 훑어 확인한 것

**백엔드**

- `be/src/balance/ledger.ts` — `availableForBet`(soft+hard−reserved) · `availableForWithdraw`(hard−hardReserved) 두 함수가 나뉘어 있다
- `be/src/modules/users/users.service.ts` — `GET /users/{userId}` 의 `pointBalance` 에 `availableForBet` 을 담는다. 인출 가용액은 **응답에 없다**
- `be/src/modules/point-transactions/withdrawals.service.ts` — 발급(빠른 실패)과 접수(조건부 갱신) 두 곳에서 `availableForWithdraw` 로 판정한다
- `grantSoft` 호출자 없음 (`point-transactions.service.ts` 주석이 `-356` 이 붙일 자리라고 적어 둠)

**프론트엔드**

- `fe/src/features/point-withdrawal/components/WithdrawPage.tsx` — 진입 시 `authAdapter.getMyProfile()` 한 번, `profile.pointBalance` 를 `available` 로 넘긴다
- `fe/src/features/point-withdrawal/lib/withdrawAmount.ts` — `checkWithdrawAmount(amount, available)` 가 상한을 그 값으로 본다
- `WithdrawConfirmPage` 도 같은 값으로 다시 검증한다 (쿼리를 고칠 수 있어서)

즉 **`pointBalance` 하나가 화면 세 곳의 기준**이다. 서버가 칸을 하나 더 주면 바꿀 자리는 이 셋이다.

## 3. 무엇을 할 것인가

> 🔄 **계획 변경 (2026-09-09, 담당자 지시)** — 처음에는 "요청 문서만 내고 서버 회신을 기다린다"
> 로 잡았다. **필요를 프론트에서 먼저 찾았으면 프론트가 먼저 만들고 요청한다**는 이 프로젝트
> 방식(`-335`·`-350` 이 서버에 없는 필드를 가정해 먼저 그렸다)에 맞춰 범위를 넓혔다.

| 파일 | 무엇 |
|---|---|
| `fe/docs/api/user-withdrawable-balance.md` 🆕 | `GET /users/{userId}` 에 인출 가용액 칸 추가 요청. **이름은 BE 가 정한다** |
| `features/auth/model/types.ts` | `MyProfile.withdrawableBalance` 추가 |
| `features/auth/api/authApi.ts` | 파서 — **없으면 `pointBalance` 로 폴백** |
| `features/auth/adapters/mockAuthAdapter.ts` | 계정 시드에 값. `wallet` 만 **어긋나게**(50,000 / 30,000) |
| `features/auth/adapters/mockPointLedger.ts` | 두 값을 함께 움직인다 (0 에서 멈춘다) |
| `point-withdrawal/components/WithdrawPage.tsx` | 상한·표시를 인출 가용액으로 |
| `point-withdrawal/components/WithdrawConfirmPage.tsx` | 재검증도 같은 값. `남는 인출 가능액` 라벨 |

**폴백이 이 작업의 핵심 판단이다.** 필수 필드로 두면 실서버에 붙는 날 내 정보와 인출 화면이
통째로 죽는다 — 파서가 모르는 모양이라고 던지기 때문이다(`CANCELED`/`BURNED` 로 목록이
죽었던 것과 같은 종류). 폴백을 두면 서버가 주기 전까지 지금과 같은 값으로 검증하고, Soft 가
0 인 동안은 그 판정이 정확하다.

**목업은 soft/hard 를 흉내 내지 않는다.** 계정 시드 하나만 어긋나게 둔다 — 목적은 모델 재현이
아니라 **어긋난 화면을 눌러보는 것**이다.
## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 문서가 BE 가 바로 읽고 판단할 수 있는 형태인가 | 스펙·근거·질문이 각각 있는지 눈으로 확인. 기존 요청 문서 두 장과 같은 구조인지 대조 |
| 코드 변경이 없는 것이 맞는가 | `git status` 에 `docs/` 밖 파일이 없다 |
| 정적 검사 | **대상 아님** — 문서만 바뀐다. 결과 문서에 그 사실을 적는다 |

## 5. 하지 않을 것

- **목업에 soft/hard 원장 도입** — 계정 시드 하나만 어긋나게 둔다. 모델을 흉내 내면 서버 계약이 확정될 때 두 번 고친다
- **내 정보 지갑 카드에 두 숫자 나란히 두기** — 인출 화면만 바꾼다(§6-2)
- **폼의 잔액 재조회(자동 갱신)** — §6-1
- **422 문구 수정** — `-391` 에서 이미 원인을 단정하지 않도록 고쳤다
- `-356`(선지급) 관련 화면 작업 — 그 티켓의 범위다

## 6. 결정한 것 (착수 전 확인)

| 질문 | 결정 |
|---|---|
| 폼이 잔액을 한 번만 읽는 것을 지금 고칠까 | **안 한다.** 요청 문서에 "이 필드를 받는 시점에 함께 고친다" 고 적었다 |
| `인출 가능 포인트` 를 화면에 따로 보여줄까 | **인출 화면만** 바꾼다. 내 정보 지갑 카드는 그대로 |
| 필드 이름 | **BE 가 정한다.** 프론트는 제안만 적고 따라간다 |
