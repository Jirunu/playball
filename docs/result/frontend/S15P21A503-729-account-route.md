# S15P21A503-729 내 정보 화면 라우트를 `/account` 로 변경 — 결과

|        |                                                                                                                                  |
| ------ | -------------------------------------------------------------------------------------------------------------------------------- |
| 티켓   | [S15P21A503-729](https://ssafy.atlassian.net/browse/S15P21A503-729)                                                                |
| 브랜치 | `chore/S15P21A503-729-account-route` (`develop` `22d55bd5` 기준)                                                                   |
| 계획서 | [`docs/plan/frontend/S15P21A503-729-account-route.md`](../../plan/frontend/S15P21A503-729-account-route.md)                        |
| 담당   | 이현우 · SP 1 · Medium                                                                                                             |

**한 줄 결과** — 내 정보 화면의 브라우저 주소를 `/me` → `/account` 로 바꿨다. 실제로 동작을 바꾼 것은 `routePaths.ts` 한 파일이고, 나머지 5개 파일은 낡은 경로를 적어 둔 주석이다. 6파일 +15 −12.

---

## 0. 먼저 알아야 할 것

| 말                          | 뜻                                                                                                       |
| --------------------------- | -------------------------------------------------------------------------------------------------------- |
| **`ROUTE_PATHS`**           | `fe/src/app/routePaths.ts` 의 상수 객체. 이 앱의 **모든 브라우저 경로 문자열이 여기 한 곳에만** 있다       |
| **경로 문자열 / 키 이름**   | `me: '/me'` 에서 `me` 가 키, `'/me'` 가 경로 문자열이다. 이번에 바꾼 것은 **경로 문자열뿐**이다            |
| **`/me` 두 가지**           | 브라우저 주소 `/me` 와 서버 API `GET /users/me` 는 **다른 네임스페이스**다. 이 티켓은 앞의 것만 건드린다   |

`/me` 는 서버 API 관례(`GET /users/me`)에서 온 이름인데, 이 저장소의 BE 는 실제로 `/users/{userId}` 를 쓴다. 따라 갈 관례가 없고 브라우저 주소로는 무엇을 보는 화면인지 덜 분명해서 담당자 결정으로 `/account` 로 옮겼다.

---

## 1. 구조 — 무엇이 어디에서 바뀌었나

```
fe/src/
├─ app/
│  ├─ routePaths.ts                              ← 유일하게 동작이 바뀐 파일
│  └─ components/AppHeader.tsx                   ← 주석 4곳
└─ features/
   ├─ landing/components/LandingCta.tsx          ← 주석 2곳
   ├─ landing/components/LandingPage.tsx         ← 주석 1곳
   └─ point-charge/
      ├─ components/WalletHistory.tsx            ← 주석 1곳
      └─ model/types.ts                          ← 주석 1곳
```

| 파일                | 줄      | 성격                                             |
| ------------------- | ------- | ------------------------------------------------ |
| `routePaths.ts`     | +6 −3   | 상수 1개 신설 + 값 3개 + 주석 2줄                |
| `AppHeader.tsx`     | +4 −4   | 주석만                                           |
| `LandingCta.tsx`    | +2 −2   | 주석만                                           |
| `LandingPage.tsx`   | +1 −1   | 주석만                                           |
| `WalletHistory.tsx` | +1 −1   | 주석만                                           |
| `types.ts`          | +1 −1   | 주석만                                           |

**실제 동작이 바뀐 줄은 4줄이다** (상수 신설 1 + 값 3). 나머지 8줄은 주석이다.

### 1-1. 왜 한 파일만 고치면 되는가

계획서 §2-1 의 조사 결과가 그대로 맞았다. 이 세 곳 중 어디에도 경로 리터럴이 없다.

| 확인한 곳                           | 결과                                                  |
| ----------------------------------- | ----------------------------------------------------- |
| `fe/src/app/routes.tsx`             | 전부 `ROUTE_PATHS.*` 참조. 리터럴 경로 0건            |
| 링크·리다이렉트 (`Link`·`navigate`) | 리터럴 `/me` 0건                                      |
| `infra/nginx/*.conf`                | `location /api/v1/` 와 SPA 폴백뿐. 경로를 열거 안 함  |

그래서 상수만 바꾸면 라우트 정의·헤더 링크·랜딩 CTA·수령 진입이 **전부 따라온다.**

---

## 2. 파일별로 무엇을 왜

### 2-1. `fe/src/app/routePaths.ts` — 접두사를 상수로 묶었다

고치기 전에는 세 값이 각각 리터럴이었다.

```ts
me: '/me',
myBets: '/me/bets',                 // ← 파생이 아니라 리터럴
claim: '/me/bets/:eventId/claim',   // ← 여기도
```

🔴 **첫 줄만 고치면 조용히 어긋난다.** `/account` 와 `/me/bets` 가 공존하고, **둘 다 등록된 경로라 라우터는 정상 동작하며 오류도 나지 않는다.** 주소 공간만 앞뒤가 안 맞는 상태가 된다. 이게 완료 기준 2(경로 문자열이 한 곳에서만 나온다)가 막으려던 것이다.

같은 파일에 이미 본보기가 있었다 — 관리자 경로는 접두사를 상수로 묶어 두었고 `me` 계열만 그 방식이 아니었다. 그쪽을 따랐다.

```ts
const ADMIN = '/admin'
// 경로는 '/account' 지만 상수 이름은 ME 다 — 가리키는 것은 "내 영역" 이고,
// ROUTE_PATHS 의 키(me·myBets·claim)를 읽는 코드가 이미 그 이름을 쓴다 (S15P21A503-729).
const ME = '/account'

me: ME,
myBets: `${ME}/bets`,
claim: `${ME}/bets/:eventId/claim`,
```

**`ROUTE_PATHS` 의 키 이름(`me`·`myBets`·`claim`)은 바꾸지 않았다.** 키를 바꾸면 그 키를 읽는 코드가 전부 따라 바뀌어야 하고, 그건 주소를 바꾸는 이 티켓의 범위를 넘는다 (계획서 §3-1·§5). 상수 이름 `ME` 를 그대로 둔 이유도 같다 — 이 상수가 가리키는 것은 경로 글자가 아니라 "내 영역" 이다. 그 판단을 파일에서 읽을 수 있게 두 줄 주석으로 남겼다.

### 2-2. 나머지 5개 파일 — 주석 속 경로 표기만

동작과 무관하지만 **틀린 안내로 남으면 다음 사람이 `/me` 를 찾아 헤맨다.** 완료 기준 4 다. 문장은 다시 쓰지 않고 경로 표기만 바꿨다.

| 파일                | 줄                    | 바뀐 표기                 |
| ------------------- | --------------------- | ------------------------- |
| `AppHeader.tsx`     | 42 · 101 · 159 · 236  | `/me` → `/account`        |
| `LandingCta.tsx`    | 15 · 34               | `/me` → `/account`        |
| `LandingPage.tsx`   | 73                    | `/me/bets` → `/account/bets` |
| `WalletHistory.tsx` | 689                   | `/me/bets` → `/account/bets` |
| `types.ts`          | 93                    | `/me/bets` → `/account/bets` |

---

## 3. 하지 않은 것

계획서 §5 그대로다.

- **리다이렉트(`/me` → `/account`)를 만들지 않았다.** 아직 배포 전이라 저장된 링크가 없고, 완료 기준 1 이 옛 경로에 **404 를 요구한다**
- **nginx 를 건드리지 않았다** (§1-1)
- **BE·`docs/` 의 `/me` 를 건드리지 않았다.** 그쪽은 서버 API 경로다
- **내 정보 화면의 내용을 바꾸지 않았다** — `-730` 의 몫
- **다른 경로(`/charge`·`/withdraw` 등)를 손대지 않았다**

---

## 4. 검증 결과

계획서 §4 의 10항목 중 **9·10 만 실제로 돌렸다. 1~8 은 개발 서버를 띄우지 않아 확인하지 못했다** (§5-1 에 남긴다).

### 4-1. 실제로 돌린 것

```
pnpm install --frozen-lockfile        → 1206 패키지, 성공 (워크트리에 node_modules 가 없었다)
pnpm --filter @app/shared build       → 성공 (fe 가 참조하는 선행 빌드)
pnpm --filter fe typecheck            → tsc -b, 출력 없음 (통과)
pnpm --filter fe lint                 → oxlint, 출력 없음 (통과)
pnpm --filter fe build                → tsc -b && vite build, 428 모듈, 1.87s (통과)
```

빌드 전 `fe/.env.example` 을 `fe/.env` 로 복사했다. 둘 다 `.gitignore` 대상이라 변경에 남지 않는다.

### 4-2. 번들 확인 (§4 의 10)

| 확인          | 명령                                       | 결과                               |
| ------------- | ------------------------------------------ | ---------------------------------- |
| 앱 코드 생존  | `grep -rqF '/api/v1' fe/dist/assets`       | ✅ 있음 (죽은 번들이 아니다)       |
| 새 경로 반영  | 아래 §4-3 참고                             | ✅ `/account` 있음                 |
| 옛 경로 제거  | `grep -rqF '"/me"' fe/dist/assets`         | ✅ **없음**                        |

### 4-3. ⚠️ 번들에 `/account/bets` 가 **문자열 그대로는 없다** — 정상이다

`grep -rqF '/account/bets' fe/dist/assets` 는 **걸리지 않는다.** 번들을 열어 보면 이유가 나온다.

```js
var Zn=`/admin`,Qn=`/account`,M={ …, me:Qn, myBets:`${Qn}/bets`, claim:`${Qn}/bets/:eventId/claim`, … }
```

**미니파이어가 템플릿 리터럴을 상수 접기(constant folding)하지 않는다.** 실행 시점에 `${Qn}` 이 `/account` 로 풀리므로 런타임 값은 `/account/bets` 로 정확하다. 원래 있던 `adminEvents` 도 똑같이 `` `${Zn}/events` `` 로 남아 있고 `grep '/admin/events'` 역시 걸리지 않는다 — **이번 변경이 만든 현상이 아니라 `ADMIN` 접두사 때부터 있던 번들러 동작이다.**

즉 이 grep 은 구현이 아니라 **검사 방법이 틀린 것**이다. 번들에서 볼 수 있는 것은 `/account` 접두사까지이고, 합쳐진 최종 경로는 브라우저에서 확인해야 한다 (§5-1).

### 4-4. 옛 경로가 소스에 남아 있지 않다 (§4 의 9)

```
git grep -n "'/me" -- fe/src     → 0건
git grep -n '"/me'  -- fe/src    → 0건
git grep -n '/me/bets' -- fe/src → 0건
git grep -n '/me'   -- fe/src    → 2건 (둘 다 무관: metamask.io/download, ./lib/messageSigning)
```

완료 기준 2·4 충족.

> 💡 Git Bash 에서 이 검사를 할 때는 앞에 `MSYS_NO_PATHCONV=1` 을 붙여야 한다. `/` 로 시작하는 인자를 MSYS 가 Windows 경로로 바꿔 버려서, **그냥 돌리면 검색 자체가 안 되고 "0건" 처럼 보인다.** 처음 돌렸을 때 이걸로 한 번 속았다.

### 4-5. 작업 트리 상태

```
 M fe/src/app/components/AppHeader.tsx
 M fe/src/app/routePaths.ts
 M fe/src/features/landing/components/LandingCta.tsx
 M fe/src/features/landing/components/LandingPage.tsx
 M fe/src/features/point-charge/components/WalletHistory.tsx
 M fe/src/features/point-charge/model/types.ts
?? docs/plan/frontend/S15P21A503-729-account-route.md
```

계획서에 적힌 6개 파일 외에 바뀐 것이 없다. 임시 파일·새 의존성 없음. 커밋·push·MR 은 하지 않았다.

---

## 5. 아직 안 끝난 것 / 남은 위험

### 5-1. 🔴 화면으로 확인한 것이 하나도 없다 — 담당자 몫

개발 서버를 띄우지 않았으므로 **계획서 §4 의 1~8 은 전부 미확인**이다. 정적 검사(타입·린트·빌드)와 소스 grep 만 돌렸다.

| #   | 확인할 것                          | 기대                             | 상태          |
| --- | ---------------------------------- | -------------------------------- | ------------- |
| 1   | `/account` 진입                    | 내 정보 화면                     | ❌ 미확인     |
| 2   | `/account/bets` 진입               | 내 베팅 목록                     | ❌ 미확인     |
| 3   | **`/me` 직접 진입**                | **404 화면**                     | ❌ 미확인     |
| 4   | **`/me/bets` 직접 진입**           | **404 화면**                     | ❌ 미확인     |
| 5   | 헤더 잔액 칩 클릭                  | `/account` 로 이동               | ❌ 미확인     |
| 6   | 헤더 "내 베팅"                     | `/account/bets`                  | ❌ 미확인     |
| 7   | 랜딩 CTA                           | 새 경로로 이동                   | ❌ 미확인     |
| 8   | 내 베팅 → 수령 진입                | `/account/bets/:eventId/claim`   | ❌ 미확인     |
| 9   | `git grep "'/me"`                  | 0건                              | ✅ 확인 (§4-4) |
| 10  | 린트·타입체크·빌드 · 번들          | 통과 · 번들에 `/account`         | ✅ 확인 (§4-1~4-3) |

**3·4 가 핵심이다.** 옛 경로가 살아 있으면 완료 기준 1 을 못 채운다. 다만 `routePaths.ts` 에 `/me` 문자열이 한 글자도 남지 않았고 `routes.tsx` 가 이 상수만 읽으므로, 라우터에 `/me` 가 등록될 경로가 없다 — 위험은 낮다고 본다. 그래도 **눈으로 볼 값이다.**

### 5-2. 위험 — 브라우저·앱에 남은 옛 주소

`/me` 를 즐겨찾기했거나 탭에 열어 둔 사람은 이제 404 를 본다. 리다이렉트를 의도적으로 안 넣었기 때문이고(§3), 아직 배포 전이라 실제 사용자 영향은 없다. **팀 내부에서 `/me` 를 열어 둔 탭만 새로고침하면 된다.**

### 5-3. `/account` 라는 주소가 다음 티켓과 어긋나지 않는지

`-730` 이 내 정보 화면의 **내용**을 바꾼다. 이 티켓은 주소만 옮겼으므로 충돌 지점은 `routePaths.ts` 한 줄도 없다. 다만 `-730` 이 하위 경로를 새로 만든다면 `ME` 상수를 쓰라고 알려 둘 필요가 있다.
