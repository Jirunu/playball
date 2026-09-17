# [S15P21A503-729] 내 정보 화면 라우트를 `/account` 로 변경 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-729](https://ssafy.atlassian.net/browse/S15P21A503-729) |
| **브랜치** | `chore/S15P21A503-729-account-route` (`develop` `22d55bd5` 기준) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-104](https://ssafy.atlassian.net/browse/S15P21A503-104) [DEV] 3.1 사용자는 자신의 정보를 확인할 수 있다 |
| **레이블 · SP · 우선순위** | `FE` · 1 · Medium |
| **수정 버전** | 0.1.0 |

**완료 기준** (티켓 원문)

1. `/account` · `/account/bets` · `/account/bets/:eventId/claim` 로 바뀌고 `/me` 로 들어가면 404 다
2. 경로 문자열이 `routePaths.ts` **한 곳에서만** 나온다 (리터럴 중복 없음)
3. 헤더·랜딩 등 링크가 전부 새 경로로 간다
4. 낡은 `/me` 주석을 함께 고친다

---

## 1. 왜 이 작업이 필요한가

`/me` 는 **서버 API 관례**에서 온 이름이다(`GET /users/me` 류). 브라우저 주소로는 무엇을 보는
화면인지 덜 분명하고, 이 저장소의 BE 는 실제로 `/users/{userId}` 를 쓰므로 그 관례를 따를
이유도 없다. 담당자 결정으로 `/account` 로 바꾼다.

### 1-1. 🔴 한 줄만 고치면 조용히 어긋난다

```ts
// fe/src/app/routePaths.ts
me: '/me',                          // 9
myBets: '/me/bets',                 // 10  ← 파생이 아니라 리터럴
claim: '/me/bets/:eventId/claim',   // 12  ← 여기도
```

9번만 바꾸면 **`/account` 와 `/me/bets` 가 공존한다.** 둘 다 등록된 경로라 **라우터가 정상
동작하고 오류도 나지 않는다** — 주소 공간만 앞뒤가 안 맞는다. 완료 기준 2 가 그 방어다.

---

## 2. 현재 상태 — 조사 완료

### 2-1. 고칠 곳은 `routePaths.ts` 한 파일이다

| 확인한 것 | 결과 |
|---|---|
| `routes.tsx` | 전부 `ROUTE_PATHS.*`. 리터럴 경로 **0건** |
| 링크·리다이렉트(`Link`·`navigate`) | 코드에 리터럴 `/me` **0건** |
| nginx (`infra/nginx/*.conf`) | `location /api/v1/` 와 `location /`(SPA 폴백)뿐. **경로를 열거하지 않는다** |

즉 상수만 바꾸면 **동작은 전부 따라온다.**

### 2-2. 같은 파일에 이미 본보기가 있다

```ts
const ADMIN = '/admin'
adminEvents: `${ADMIN}/events`,
adminEventCreate: `${ADMIN}/events/new`,
```

관리자 경로는 접두사를 상수로 묶어 두었다. `me` 만 그 방식이 아니다.

### 2-3. 주석 5곳이 `/me` 를 말한다 (동작 무관)

```
fe/src/app/components/AppHeader.tsx          :42 :101 :159 :236
fe/src/features/landing/components/LandingCta.tsx   :15 :34
fe/src/features/landing/components/LandingPage.tsx  :73   (`/me/bets`)
fe/src/features/point-charge/components/WalletHistory.tsx :689  (`/me/bets`)
fe/src/features/point-charge/model/types.ts  :93   (`/me/bets`)
```

---

## 3. 무엇을 할 것인가

### 3-1. 접두사를 상수로 묶는다 (완료 기준 1·2)

```ts
const ADMIN = '/admin'
const ME = '/account'          // 신설

me: ME,
myBets: `${ME}/bets`,
claim: `${ME}/bets/:eventId/claim`,
```

**상수 이름은 `ME` 로 둔다.** 경로가 `/account` 여도 이 상수가 가리키는 것은 *"내 영역"* 이고,
`ROUTE_PATHS.me` 라는 키 이름을 바꾸면 그 키를 읽는 코드가 전부 따라 바뀌어야 한다 —
이 티켓이 하려는 일(주소 변경)의 범위를 넘는다. **경로 문자열만 바꾼다.**

### 3-2. 주석을 함께 고친다 (완료 기준 4)

§2-3 의 다섯 파일에서 `/me` → `/account`, `/me/bets` → `/account/bets`.
**주석 안의 경로 표기만 바꾼다. 문장을 다시 쓰지 않는다.**

### 3-3. 파일

| 파일 | 변경 |
|---|---|
| `fe/src/app/routePaths.ts` | `ME` 상수 신설 · 세 값을 템플릿으로 |
| `fe/src/app/components/AppHeader.tsx` | 주석 4곳 |
| `fe/src/features/landing/components/LandingCta.tsx` | 주석 2곳 |
| `fe/src/features/landing/components/LandingPage.tsx` | 주석 1곳 |
| `fe/src/features/point-charge/components/WalletHistory.tsx` | 주석 1곳 |
| `fe/src/features/point-charge/model/types.ts` | 주석 1곳 |

**BE 를 건드리지 않는다.** `docs/` 의 `/me` 는 대부분 **서버 API 경로**라 다른 네임스페이스다.

---

## 4. 검증

| # | 상황 | 기대 | 완료 기준 |
|---|---|---|---|
| 1 | `/account` 진입 | 내 정보 화면 | 1 |
| 2 | `/account/bets` 진입 | 내 베팅 목록 | 1 |
| 3 | **`/me` 직접 진입** | **404 화면** | 1 |
| 4 | **`/me/bets` 직접 진입** | **404 화면** | 1 |
| 5 | 헤더 잔액 클릭 | `/account` 로 간다 | 3 |
| 6 | 헤더 "내 베팅" | `/account/bets` | 3 |
| 7 | 랜딩 CTA | 새 경로로 간다 | 3 |
| 8 | 수령 진입 (내 베팅 → 수령) | `/account/bets/:eventId/claim` | 1·3 |
| 9 | `git grep "'/me"` | `routePaths.ts` 포함 **0건** | 2·4 |
| 10 | 린트·타입체크·빌드 | 통과 · 번들에 `/account` 존재 | — |

**3·4 가 핵심이다** — 옛 경로가 살아 있으면 완료 기준 1 을 못 채운다.

---

## 5. 하지 않을 것

- **`ROUTE_PATHS` 의 키 이름을 바꾸지 않는다** (`me` · `myBets` · `claim` 그대로). 경로
  문자열만 바꾼다 (§3-1)
- **BE API 경로를 건드리지 않는다.** `docs/` 의 `/me` 는 서버 경로다
- **리다이렉트(`/me` → `/account`)를 만들지 않는다.** 아직 배포 전이라 저장된 링크가 없고,
  넣으면 지워야 할 코드가 하나 는다. 완료 기준 1 이 **404 를 요구한다**
- **nginx 를 건드리지 않는다** (§2-1)
- **내 정보 화면의 내용을 바꾸지 않는다** — `-730` 의 몫
- **다른 경로(`/charge`·`/withdraw` 등)를 손대지 않는다**

---

## 6. 열린 질문

**없다.** 새 경로 값(`/account`)을 담당자가 정했고, 조사로 영향 범위가 확정됐다.
