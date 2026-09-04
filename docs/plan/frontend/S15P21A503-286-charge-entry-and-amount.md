# [S15P21A503-286] 충전 화면 진입 자격 확인과 금액 검증 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-286](https://ssafy.atlassian.net/browse/S15P21A503-286) `[FE] 충전 화면 진입 자격 확인과 금액 검증` |
| 상위 에픽 | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| 스토리 | [S15P21A503-132](https://ssafy.atlassian.net/browse/S15P21A503-132) `Slice 1.0.1 충전 자격과 금액을 확인한다` (`implements`) |
| 브랜치 | `feature/S15P21A503-286-charge-entry-and-amount` (`develop` `df5daf4` 기준) |
| 담당 | 임지영 (FE) |
| 포인트 | 3 · High |

**완료 기준 (티켓 원문)**

- 비로그인은 로그인으로 유도된다
- 브라우저에 연결된 지갑이 등록 지갑과 다르면 안내가 뜬다
- 유효한 금액에서만 결제 시작이 동작한다
- 금액은 표시 단위 정수 문자열로 다룬다 (PointToken 소수점 0)

---

## 1. 왜 이 작업이 필요한가

충전은 **오프체인 결제 → 온체인 민팅** 두 단계다(`docs/adr/0005-closed-point-token.md`).
결제가 시작되면 그 뒤는 돌이키기 어렵다 — 모킹 PG라도 원장(`point_transactions`)에 줄이
생기고, 성공하면 백엔드가 민팅 트랜잭션을 보낸다.

그래서 **결제를 시작하기 전이 유일하게 값싸게 막을 수 있는 지점**이다. 이 화면이 하는 일은
"잘못된 값으로 그 문을 열지 못하게 하는 것" 하나다. 금액 검증을 결제 화면이나 백엔드
응답에 미루면, 사용자는 이미 결제 흐름에 들어간 뒤에 거절을 보게 된다.

금액을 `number` 로 다루지 않는 이유도 여기 있다. PointToken 은 소수점 0 이고 잔액은 체인
값이라 자바스크립트 안전 정수 범위를 넘을 수 있다. `Number()` 를 한 번 거치면 조용히
값이 틀어진다 — 이미 `MyProfilePage.formatBalance` 가 같은 이유로 `BigInt` 를 쓴다.

---

## 2. 현재 상태

### 2-1. 백엔드 — 없다. 목업도 필요 없다

`be/src/modules/` 에 포인트 관련 모듈이 없다. 열려 있는 컨트롤러는 `auth` · `me` ·
`admin/betting-events` · `betting-events` · `health` 뿐이다. 충전 신청 API
([S15P21A503-174](https://ssafy.atlassian.net/browse/S15P21A503-174))는 `해야 할 일` 상태다.

**이 티켓은 API 를 부르지 않는다.** 신청 POST 는 슬라이스 1.0.2
([S15P21A503-287](https://ssafy.atlassian.net/browse/S15P21A503-287))의 몫이다. 그래서
어댑터·목업·환경 변수를 이 티켓에서 만들지 않는다 (§6).

경로 이름만 확정되어 있다 — `POST /api/v1/point-transactions/charges`
(`docs/api_convention.md` §2).

### 2-2. 프런트엔드 — 재사용할 것이 이미 다 있다

| 필요한 것 | 이미 있는 것 |
|---|---|
| 로그인 판정 + 로딩/비로그인 구분 | `app/components/AuthRouteGuard.tsx` (`-128`) |
| 로그인 사용자와 등록 지갑 주소 | `useAuth().user.walletAddress` (`AuthUser`, `-127`) |
| 연결 지갑 ↔ 등록 지갑 대조 안내 | `features/auth/components/WalletBindingStatus.tsx` (`-126`) |
| 경로 상수 | `app/routePaths.ts` (`-234`) |
| 버튼·폼 스타일 | `features/auth/components/buttonStyles.ts` (`-275`) |
| 오류 표시 | `app/api/errorView.ts` (`-250`) |

### 2-3. "지갑 미바인딩" 상태는 존재하지 않는다

티켓 등록 과정에서 확인한 사실이다. `users.walletAddress` 가 `NOT NULL UNIQUE` 이고 지갑
바인딩이 가입 절차 안에서 끝난다(`fe/src/features/auth/model/types.ts:16`,
`be/prisma/schema.prisma`). **로그인한 사용자는 항상 바인딩된 지갑이 있다.**

스토리 `-132` 의 완료 조건은 "미로그인 또는 지갑 미바인딩 상태에는 필요한 조치가
안내된다" 지만, 뒤쪽은 코드에서 만들 수 없는 화면이다. 대신 실제로 일어나는 것은
**브라우저에 연결된 지갑이 등록 지갑과 다른 경우**이고, 그것을 안내한다.

---

## 3. 판단이 필요한 지점 — 지갑 불일치로 충전을 막지 않는다

막고 싶은 유혹이 있지만 막으면 틀린다. **민팅 대상은 서버가 아는 바인딩 지갑이고, 브라우저
연결 상태와 무관하다.** 백엔드가 `mint(user.walletAddress, amount)` 를 보내므로 MetaMask 가
꺼져 있어도 충전은 정상 동작한다.

그래서 이 화면에서 연결 상태는 **정보**다.

- 등록 지갑 주소를 보여준다 → 사용자가 "어디로 들어오는지" 확인할 수 있다
- 다른 지갑이 연결돼 있으면 `WalletBindingStatus` 가 경고를 띄운다 → 오해를 막는다
- 그러나 **결제 시작 버튼을 비활성화하지 않는다**

베팅(`1.4`)은 사용자 서명이 필요해 연결 상태가 곧 차단 조건이 되지만, 충전은 아니다.
여기서 막으면 "지갑 안 켰는데 충전이 안 된다"는 실제로 존재하지 않는 문제를 만든다.

---

## 4. 무엇을 할 것인가

```
fe/src/
├─ app/
│  ├─ routePaths.ts                    charge: '/charge' 추가
│  ├─ routes.tsx                       /charge → AuthRouteGuard + ChargePage
│  └─ components/Home.tsx              충전 카드 1개 추가 (authenticated 에만)
└─ features/
   ├─ auth/
   │  ├─ index.ts                      WalletBindingStatus · useWalletBinding export
   │  ├─ hooks/useWalletBinding.ts     지갑 대조 상태 (§4-4 에서 추가됨)
   │  └─ components/WalletBindingStatus.tsx  그 훅을 쓰도록 정리
   └─ point-charge/                    ← 새 feature
      ├─ index.ts                      공개 API (ChargePage)
      ├─ model/types.ts                CHARGE_AMOUNT_PRESETS, 하한·상한
      └─ components/ChargePage.tsx     화면 + 금액 검증
```

### 4-1. `features/point-charge/model/types.ts`

- `CHARGE_AMOUNT_PRESETS` — 프리셋 금액 4종. **정수 문자열 배열**로 둔다
- 금액 하한·상한 상수

`@app/shared` 의 `CHARGE_STATUSES` 는 **여기서 쓰지 않는다.** 상태 표시는 `-288` 이고, 이
화면은 아직 충전 건을 만들지 않아 상태라는 개념이 없다.

### 4-2. `features/point-charge/components/ChargePage.tsx`

- 프리셋 버튼 + 직접 입력 하나. 프리셋을 누르면 입력값이 그 값으로 채워진다
  (입력창을 별도 상태로 두지 않는다 — 두 개가 어긋나면 어느 쪽이 결제되는지 모호해진다)
- 검증은 순수 함수로 쓰되 **이 파일 안에 둔다.** 소비자가 하나뿐이면 파일로 빼지 않는다는
  기존 규칙(`fe/docs/conventions/coding.md`)을 따른다. `-287` 이 같은 함수를 필요로 하면
  그때 `lib/` 로 옮긴다
- 검증 규칙: 빈 값 · 숫자 아닌 문자 · 소수점 · 0 이하 · 하한 미만 · 상한 초과
- `BigInt` 로 비교한다. `Number` 를 거치지 않는다
- 등록 지갑 주소 + `WalletBindingStatus` 를 함께 표시 (§3)
- 결제 시작 버튼: 유효하지 않으면 `disabled`, 오류 사유를 `role="alert"` 로 노출.
  **색만으로 알리지 않는다** (AGENTS.md 접근성 규칙)

### 4-3. 결제 시작 버튼이 눌렸을 때

`ROUTE_PATHS.chargePayment`(`/charge/payment`)로 이동한다. 금액은 **쿼리 문자열**로 넘긴다
(`/charge/payment?amount=10000`).

라우터 state 가 아니라 쿼리인 이유는 새로고침이다. state 는 새로고침에서 사라져 `-287` 이
"금액을 모르는 결제 화면" 을 처리해야 하는데, 쿼리는 살아남는다. 값이 URL 에 드러나지만
금액은 비밀이 아니고, `-287` 과 백엔드가 어차피 다시 검증한다.

**`-287` 이 그 화면을 만들기 전까지 이 이동은 404 다.** 두 티켓이 같은 담당이고 연달아
진행하므로 그 창을 감수한다 (2026-09-03 사용자 결정).

### 4-4. 결제 버튼 위 지급 지갑 안내 (계획 추가, 2026-09-03)

1차 구현을 사용자가 확인한 뒤 추가됐다. 지급 지갑 사실이 화면 아래 카드에만 있어서 버튼과
떨어져 있고, 사용자가 그것을 안 보고 결제할 수 있다는 지적이다.

- 결제 버튼 바로 위에 한 줄을 둔다. 평상시 회색 안내, 불일치면 빨간 경고
- **여전히 결제를 막지 않는다** (§3 유지)
- 그러려면 `ChargePage` 가 불일치 여부를 알아야 한다 → `WalletBindingStatus` 안의 상태
  로직을 `features/auth/hooks/useWalletBinding.ts` 로 뺀다. 동작은 그대로다
- 함께 검토했다가 접은 안: 지갑 카드를 오른쪽에 배치(720 → 1200 2단 개편이 필요),
  MetaMask 팝업 유도(충전은 서명이 없어 창을 띄울 방법이 없다)

---

## 5. 검증

dev 서버(`pnpm fe:dev`, 5173)에서 확인한다. `VITE_AUTH_ADAPTER=mock` 기준.

| 단계 | 확인 방법 |
|---|---|
| 비로그인으로 `/charge` 직접 진입 | `/login` 으로 replace 이동한다 |
| 로그인 후 진입 | 등록 지갑 주소와 프리셋이 보인다 |
| 프리셋 클릭 | 입력값이 그 금액으로 바뀌고 버튼이 활성화된다 |
| `0` · `-1` · `1.5` · 빈 값 입력 | 각각 사유가 표시되고 버튼이 비활성이다 |
| 하한 미만 · 상한 초과 | 사유가 표시되고 버튼이 비활성이다 |
| `01000` 입력 | 정규화되어 버튼 문구가 `1,000 P` 로 나온다 |
| 유효한 금액으로 제출 | `/charge/payment?amount=…` 로 이동한다 (지금은 404) |
| 잘못된 값에서 Enter | 이동하지 않고 사유만 표시된다 |
| MetaMask 미설치 / 연결 안 됨 | 안내만 뜨고 버튼은 활성이다 |
| 홈 카드 | 로그인 상태에서만 충전 카드가 보인다 |

MR 직전에 `pnpm --filter fe lint` · `pnpm --filter fe typecheck` 를 **각각 한 번** 실행한다.
라우트를 건드리므로 `pnpm fe:build` 까지 돌린다.

---

## 6. 하지 않을 것

- **어댑터·API 레이어·목업·`VITE_POINT_CHARGE_ADAPTER`** — 부를 API 가 없다. `-287` 몫이다
- **모킹 결제 화면** (`-287`) · **처리 상태·잔액 갱신** (`-288`) · **충전 내역** (`-289`)
- **잔액 조회** — 이 화면에 현재 포인트를 표시하지 않는다. `GET /me` 를 부르면 프로필
  조회가 또 하나 생기고, 충전 금액을 정하는 데 잔액이 필요하지도 않다
- **금액 상·하한의 온체인/서버 강제** — 컨트랙트는 `amount > 0` 만 본다. 화면 제약이다
- **헤더 내비게이션에 충전 링크 추가** — 헤더가 이미 3요소로 붐빈다. 진입점은 홈 카드로 둔다
- **공용 버튼·입력 컴포넌트 추출** — `design-system.md` §6 이 컴포넌트 규격을 별도 티켓으로
  미뤄 두었다
- **`docs/plan/fe/` 폴더 사용** — FE 문서는 `docs/plan/frontend/` 에 22건이 쌓여 있다.
  `fe/` 는 `-276` 이 한 번 만든 것이고, 통합은 별도 정리 사항으로 남긴다

---

## 7. 결정된 것 (2026-09-03, 사용자 확인)

**1. 결제 시작 버튼** — `/charge/payment?amount=…` 로 이동까지 구현한다. `-287` 전까지 404
구간이 생기는 것을 감수한다. (대안이던 "onClick 비워 두기" 는 먹통 버튼이라, "`-286`+`-287`
한 브랜치" 는 티켓 1:1 원칙이 깨져 탈락)

**2. 금액 범위** — 프리셋 `1,000 / 5,000 / 10,000 / 50,000`, 하한 `1,000`, 상한 `1,000,000`.
**근거는 "시연에 무리 없는 범위" 가 전부다.** 기획·백엔드가 값을 정하면 `model/types.ts`
상수 두 줄만 고치면 된다.

**3. 직접 입력** — 유지한다. 프리셋만 두면 잘못된 입력이 존재하지 않게 되어 "유효하지 않은
금액으로 결제를 시작할 수 없다" 는 완료 조건을 화면으로 보여줄 수 없다.

---

## 8. 남은 협의 사항 (이 티켓을 막지 않음)

- **백엔드의 금액 제약** — `-174` 가 신청 API 를 만들 때 서버 쪽 하한·상한을 정하면
  화면 상수와 맞춰야 한다. 지금은 FE 단독 값이다
- **`docs/plan/fe/` 와 `docs/plan/frontend/` 이원화** — 별도 정리 사항
