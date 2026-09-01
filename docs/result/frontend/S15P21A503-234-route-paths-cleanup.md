# [S15P21A503-234] 라우트 경로 상수화와 잔여 정리 작업 결과

- **티켓**: [S15P21A503-234](https://ssafy.atlassian.net/browse/S15P21A503-234) — `[FE] 라우트 경로 상수화와 잔여 정리`
- **브랜치**: `feature/S15P21A503-234-route-paths-cleanup`
- **계획서**: [`docs/plan/frontend/S15P21A503-234-route-paths-cleanup.md`](../../plan/frontend/S15P21A503-234-route-paths-cleanup.md)

**완료 기준 달성**

| 기준 | 결과 |
|---|---|
| 라우트 경로 문자열이 `app/routePaths.ts` 한 곳에만 있다 | ✅ `grep` 으로 확인 (아래 검증 8) |
| 어댑터 환경변수에 오타를 넣으면 앱이 뜨지 않는다 | ✅ 실제로 오타·누락 두 경우 모두 확인 |

---

## 1. 바꾼 것

### 1-1. `fe/src/app/routePaths.ts` [신규]

```ts
const ADMIN = '/admin'

export const ROUTE_PATHS = {
  home: '/',
  signup: '/signup',
  admin: ADMIN,
  adminEvents: `${ADMIN}/events`,
  adminEventCreate: `${ADMIN}/events/new`,
} as const
```

중첩 라우트에도 **절대경로**를 넣었다. `routes.tsx` 의 `<Route path>` 와 컴포넌트의 `<Link to>`
가 같은 값을 보게 하려면 상대경로 조각(`"events"`)이 남아 있으면 안 된다.

react-router 는 부모 경로로 시작하는 절대경로 자식을 허용하므로 동작은 그대로다
(검증 4·5 에서 확인).

`routes.tsx` 의 `export const SIGNUP_PATH` 는 제거했다. 자기 파일에서만 쓰던 상수라 지워도
참조가 남지 않는다 (`grep -rn "SIGNUP_PATH" fe/src` → 0건).

### 1-2. 링크 3곳 교체

| 파일 | 전 | 후 |
|---|---|---|
| `AdminEventList.tsx:54` | `to="/admin/events/new"` | `to={ROUTE_PATHS.adminEventCreate}` |
| `AdminEventCreate.tsx:271` | `to="/admin/events"` | `to={ROUTE_PATHS.adminEvents}` |
| `AdminEventCreate.tsx:294` | `to="/admin/events"` | `to={ROUTE_PATHS.adminEvents}` |

### 1-3. 라우트 구멍 세 개 메움

| 경로 | 전 | 후 |
|---|---|---|
| `/` | 빈 화면 | `Home` — 회원가입 · 관리자 링크 2개 |
| `/admin` | 빈 `<Outlet />` | `index` 라우트가 `/admin/events` 로 `replace` 리다이렉트 |
| `*` | 빈 화면 | `NotFound` — 404 + 홈 링크 |

`fe/src/app/components/Home.tsx`, `fe/src/app/components/NotFound.tsx` 두 파일이 늘었다.

**홈을 리다이렉트로 때우지 않았다.** `/admin/events` 로 보내면 일반 사용자에게 관리자 화면이
첫 화면이 된다. 화면이 셋뿐이라 링크 두 개짜리 최소 화면으로 두고, 사용자용 배팅 목록이 생기면
그때 다시 짠다.

`/admin` 리다이렉트에 `replace` 를 붙였다. 안 붙이면 히스토리에 `/admin` 이 남아 뒤로가기가
다시 리다이렉트로 들어가 제자리를 맴돈다.

`/admin/없는경로` 도 최상위 `*` 로 떨어져 404 가 나온다 (검증 3). 부모 `/admin` 은 매칭되지만
자식이 없어 브랜치 전체가 매칭 실패로 처리되기 때문이다. 관리자 가드를 통과하지 않고 404 가
나오므로 권한 정보가 새지 않는다.

### 1-4. 어댑터 환경변수 — 이름 변경 + 기본값 제거 + `throw`

```
VITE_PREDICTION_EVENTS_ADAPTER  →  VITE_BETTING_EVENTS_ADAPTER
```

```ts
const adapterName: unknown = import.meta.env.VITE_BETTING_EVENTS_ADAPTER

if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(
    `VITE_BETTING_EVENTS_ADAPTER 값이 올바르지 않습니다: "${String(adapterName)}". ` +
      'mock 또는 http 여야 합니다. (예전 이름 VITE_PREDICTION_EVENTS_ADAPTER 를 쓰던 .env 라면 ' +
      'fe/.env.example 을 보고 키 이름을 바꿔 주세요.)',
  )
}
```

**`?? 'mock'` 기본값을 없앤 것이 핵심이다.** 이름만 바꾸고 기본값을 남기면, 팀원의 기존
`.env` 에는 새 이름이 아예 없어서 `undefined` → `'mock'` 으로 **조용히 떨어진다.** 오타를 막는
티켓에서 같은 구멍을 새로 파는 셈이 된다.

오류 문구에 **옛 이름을 적어 뒀다.** 팀원이 이 오류를 처음 만나면 원인이 "오타" 가 아니라
"이름이 바뀐 것" 이므로, 문구가 바로 그 사실을 말해 줘야 한다.

`fe/.env` 와 `fe/.env.example` 도 새 이름으로 고쳤다.

### 1-5. 주석 두 개 정정 (백엔드 지적 사항)

- `auth/model/types.ts` — *"`packages/shared` 가 나오면 이 파일을 지운다"* 를 **"`@app/shared`
  가 생겼지만 인증 DTO 는 거기 없다"** 로 바꿨다. 옛 주석을 믿고 파일을 지우면 전부 깨진다
- `wallet/model/types.ts` — `packages/contracts` → `@app/shared`

### 1-6. `.env.example` 컨트랙트 주소 항목

*"현재 contracts/ 에는 DemoEmitter 와 Ping 뿐"* 은 이제 사실이 아니다. `PredictionMarket` ·
`PointToken` 이 배포됐다. 이름만 정해서 주석으로 남겼다.

```dotenv
# VITE_MARKET_CONTRACT_ADDRESS=
# VITE_POINT_TOKEN_CONTRACT_ADDRESS=
```

백엔드 이름은 `be/.env.example` 을 직접 읽어 확인했다 — `CHAIN_MARKET_ADDRESS` ·
`CHAIN_POINT_TOKEN_ADDRESS`. 옛 주석이 적어 둔 `CHAIN_CONTRACT_ADDRESS` 는 삭제된 이름이다.

**읽는 코드는 넣지 않았다.** 쓰는 화면이 아직 없다.

### 1-7. 공통 에러 코드 3종 추가 (백엔드 `-230` 반영)

`CommonErrorCode` 와 `ERROR_MESSAGES` 양쪽에 넣었다.

| 코드 | 문구 |
|---|---|
| `CONFLICT` | 현재 상태에서는 처리할 수 없는 요청입니다. |
| `UNPROCESSABLE_ENTITY` | 요청 내용을 처리할 수 없습니다. |
| `TOO_MANY_REQUESTS` | 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요. |

`CONFLICT` 문구에서 **"다시 시도" 를 뺐다.** 다시 눌러도 같은 결과가 나오는 상황이라
재시도를 권하면 사용자가 헛수고한다.

계획서 초안에는 *"이미 사용 중이거나 처리된 요청입니다"* 라고 적었는데 바꿨다. 중복 가입은
`CONFLICT` 가 아니라 전용 코드(`USER_LOGIN_ID_DUPLICATED` · `USER_NICKNAME_DUPLICATED`)로
오기 때문이다 (`-169` 확정). `CONFLICT` 는 그 밖의 상태 충돌용이라 문구도 일반적이어야 한다.

## 2. 검증 결과

| 단계 | 방법 | 결과 |
|---|---|---|
| 1. `/` | 브라우저 | ✅ 홈 렌더 + 링크 2개, 콘솔 오류 없음 |
| 2. `/admin` | `location.pathname` 확인 | ✅ `/admin/events` |
| 3. `/없는경로` · `/admin/unknown` | 브라우저 | ✅ 둘 다 404 화면 |
| 4. 기존 라우트 | 브라우저 | ✅ `/signup` · `/admin/events` · `/admin/events/new` 정상 |
| 5. 링크 이동 | 실제 클릭 | ✅ 목록→생성→목록, 홈→회원가입 |
| 6. env 오타 | `=htpp` 로 바꿔 재실행 | ✅ 화면 백지 + 콘솔에 `"htpp"` 를 지목하는 오류 |
| 7. env 누락 | 키를 지우고 재실행 | ✅ 콘솔에 `"undefined"` 를 지목하는 오류 (목업으로 안 떨어짐) |
| 8. 경로 문자열 잔존 | `grep -rn "'/admin\|\"/admin\|'/signup\|to=\"/"` | ✅ `routePaths.ts` 만 남음 |
| 9. 에러 문구 | `new ApiError('CONFLICT', 409).message` | ✅ 세 코드 모두 폴백 아님, 모르는 코드는 폴백 유지 |
| 10. 정적 검사 | `typecheck` · `lint` · `fe:build` | ✅ 전부 통과 (build 264 modules) |

**6·7 번이 이 티켓의 핵심 확인이다.** 7번은 이 티켓이 새로 만들 수 있었던 위험을 막은 확인이라
실제로 키를 지워 놓고 돌려봤다.

검증 후 `fe/.env` 는 원래 값으로 복구했다 (`VITE_BETTING_EVENTS_ADAPTER=mock`).
`.env` 는 gitignore 대상이라 커밋에 들어가지 않는다.

`prettier --check` 로 변경 파일 11개를 확인하고 `Home.tsx` 한 건을 `--write` 로 정리했다.

## 3. 안 한 것

- **`authAdapter` 의 `?? 'mock'` 기본값 제거** — 이름이 안 바뀌어 스테일해질 일이 없다.
  범위 밖으로 두고 아래 4번에 기록했다
- **홈 화면 디자인** — 링크 두 개짜리 최소 화면
- **`AdminRouteGuard` 의 `IS_ADMIN_TEMPORARILY_ALLOWED` 플래그** — 로그인 티켓의 몫
- **컨트랙트 주소를 코드가 읽게 하는 것** — 쓰는 화면이 없다. 이름만 예약
- **모바일 반응형 확인** — 홈·404 는 카드 그리드(`sm:grid-cols-2`)뿐이라 육안 확인만 했다

## 4. 남은 위험 · 기록

**두 어댑터의 env 처리가 달라졌다.**

| | 기본값 | 오타 | 누락 |
|---|---|---|---|
| `authAdapter` | `'mock'` | throw | 조용히 mock |
| `adminBettingEventsAdapter` | 없음 | throw | **throw** |

betting-events 쪽만 이름이 바뀌어서 누락을 잡아야 했기 때문이다. **나중에 auth 쪽도 기본값을
없애 맞추는 것이 낫다** — 별도 판단이라 이 티켓에서 하지 않았다.

**팀에 알려야 할 것**: `fe/.env` 를 이미 갖고 있는 팀원은 이 브랜치가 머지된 뒤
`VITE_PREDICTION_EVENTS_ADAPTER` 를 `VITE_BETTING_EVENTS_ADAPTER` 로 바꿔야 한다.
안 바꾸면 앱이 아예 뜨지 않고, 콘솔 오류가 무엇을 고쳐야 하는지 알려준다.
