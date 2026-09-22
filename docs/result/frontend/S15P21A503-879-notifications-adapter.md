# [FE] 알림 조회 어댑터 구현 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-879](https://ssafy.atlassian.net/browse/S15P21A503-879) · SP 2 · High |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) [DEV] 5.0 사용자가 알림을 받는다 |
| 브랜치 | `feature/S15P21A503-879-notifications-adapter` |
| 계획서 | [`docs/plan/frontend/S15P21A503-879-notifications-adapter.md`](../../plan/frontend/S15P21A503-879-notifications-adapter.md) |
| 결과 | **알림 feature 를 만들고 목업·http 두 어댑터를 붙였다. 화면은 없다** — 헤더 알림함(`-880`)과 토스트(`-881`)가 이 경계 위에 올라간다 |

## 0. 개념 정리 — 이 문서에 계속 나오는 말

### 0-1. 어댑터 패턴 (이 저장소의 목업 전략)

화면은 **포트**라는 인터페이스 하나만 안다. 그 뒤에 두 구현이 있다.

```
화면(-880 알림함, -881 토스트)
      │   notificationsAdapter 만 부른다
      ▼
NotificationsAdapter (포트)
      ├── MockNotificationsAdapter   프론트 안의 가짜 저장소
      └── HttpNotificationsAdapter   진짜 서버 호출
              ↑
     VITE_NOTIFICATIONS_ADAPTER 가 하나를 고른다
```

**왜 이렇게 하는가** — 서버가 아직 없어도 화면을 끝까지 만들 수 있다. 서버가 생기면 `.env`
한 줄을 바꾸고, 화면 코드는 한 글자도 건드리지 않는다.

### 0-2. 알림 한 줄에는 문장이 없다

서버의 알림 행은 **`type`(종류)과 `targetId`(가리키는 대상)뿐**이고, *"베팅이 거절되었습니다"*
같은 완성된 문장이 없다. BE `-870` 이 표를 만들면서 정한 것이다 — 문장을 저장하면 표현을
고칠 때 이미 쌓인 알림이 옛 문구로 남는다.

**그래서 문구를 만드는 것은 화면 몫이고, 이 티켓은 문구를 만들지 않는다.**

### 0-3. `targetId` 가 어느 표의 id 인지는 `type` 이 정한다

| `type` | `targetId` | 적재 티켓 |
|---|---|---|
| `BET_REJECTED` | `bets.id` | `-871` |
| `CHARGE_FAILED` | `point_transactions.id` | `-872` |
| `WITHDRAWAL_FAILED` | `point_transactions.id` | `-892` |
| `EVENT_CANCELLED` | `betting_events.id` | `-874` |
| `NFT_GENERATION_FAILED` | `nft_mints.id` | `-893` |

표를 가로지르는 외래키를 걸 수 없어 **DB 도 이 대응을 지켜 주지 못한다.** 가리키는 행이
지워져도 알림은 남는다 — 화면이 링크를 만들 때 404 를 각오해야 한다.

## 1. 구조 — 무엇이 어디에 생겼나

### 1-1. 새 파일 7장 + 환경 변수 1개

```
fe/src/features/notifications/
├─ index.ts                                   배럴. 밖에서는 여기만 import
├─ model/types.ts                             Notification · NotificationsPage · NotificationsQuery
├─ api/notificationsApi.ts                    HTTP 호출 + 응답 런타임 검증(파서)
└─ adapters/
   ├─ notificationsAdapterPort.ts             인터페이스 (list · markRead)
   ├─ httpNotificationsAdapter.ts             포트 → api 함수
   ├─ mockNotificationsAdapter.ts             포트 → 프론트 안의 가짜 저장소
   └─ notificationsAdapter.ts                 env 로 하나 고름 (오타면 throw)

fe/.env.example                               VITE_NOTIFICATIONS_ADAPTER=mock  (로컬 개발용)
fe/Dockerfile                                 ARG · ENV 두 줄                  (배포 빌드용, http)
infra/compose/fe.build.args                   VITE_NOTIFICATIONS_ADAPTER=http  (배포 빌드용)
```

#### 🔴 어댑터를 하나 더할 때는 **다섯 곳**이다 — 처음에 두 곳만 고쳤다

`infra/compose/fe.build.args` 가 못 박아 둔 규칙이다.

> **어댑터를 하나 더할 때는 `fe/src` · 이 파일 · `Dockerfile ARG` · `Dockerfile ENV` ·
> `.env.example` 다섯 곳이다.**

그 바로 위에 사고 기록이 있다 — **`-882`**: `-857`(내 응모 내역)이 어댑터와 `.env.example`
키만 넣고 이 파일·Dockerfile 을 빠뜨려 **배포 번들이 죽었다**(392KB, 정상 856KB).

**이 티켓도 처음에 `fe/src` 와 `.env.example` 두 곳만 고쳤다.** 나머지 셋을 뒤늦게 채웠다.

왜 위험한가 — 키가 선언되지 않으면 Vite 가 `undefined` 를 인라인하고, 어댑터 선택자의
`throw` 가 **모듈 최상위**라 미니파이어가 그것을 무조건 실행으로 증명한다. rollup 이 앱 트리를
통째로 지운다. **빌드도 배포도 성공하는데 화면만 백지가 된다.**

> 지금 당장은 드러나지 않는다 — 아무도 이 어댑터를 import 하지 않아 번들에 안 들어간다.
> **`-880` 이 머지되는 순간부터 다섯 곳이 맞아야 한다.**

**배포 값은 `http` 다.** 나머지 키와 같은 이유이자, 배포본에 `mock` 이 나가면 **15초마다
가짜 알림이 도착**해서 404 보다 나쁘기 때문이다.

`features/raffle-entries`(`-857`)와 **똑같은 7장 구성**이다. 새 모양을 만들지 않았다.

`components/` 를 만들지 않았다 — 이 티켓에 화면이 없다.

### 1-2. import 방향

```
components (아직 없음)
      ↓
adapters/  ──▶  api/  ──▶  app/api/client   (도메인을 모르는 HTTP 계층)
      ↓            ↓
   model/types  @app/shared  (NOTIFICATION_TYPES — BE·FE 공용 정본)
```

한 방향이다. 화면이 `fetch` 를 직접 부르는 자리가 없다.

### 1-3. 포트 — 메서드 둘뿐

| 메서드 | 서명 | `AbortSignal` |
|---|---|---|
| `list` | `(userId, {page, size}, signal?) → NotificationsPage` | **받는다** (조회) |
| `markRead` | `(userId, notificationId) → void` | **안 받는다** (쓰기) |

`AbortSignal` 이 갈리는 것은 코드 규칙 9다. 쓰기를 중간에 끊어도 **서버 처리는 취소되지
않아서**, 실제로 읽음이 된 것을 화면이 모르는 상태가 된다.

**넣지 않은 것**: `markAllRead`(`-877` 이 단건 API 이고 `-880` 완료 기준도 단건이면 충분),
안 읽음 개수 전용 메서드(`list` 의 `unreadCount` 가 정본이다 — 두 곳이 개수를 말하면 한쪽만
갱신되는 순간이 생긴다).

## 2. 코드 — 파일별로

### 2-1. `model/types.ts` — 도메인 타입

```ts
export type Notification = {
  id: string              // BIGINT → 문자열
  type: NotificationType  // @app/shared 에서 가져온다
  targetId: string        // BIGINT → 문자열
  readAt: string | null   // 🔴 null 이 곧 안 읽음
  createdAt: string
}
```

**id 가 문자열인 이유** — 서버에서 `BIGINT` 다. `number` 로 파싱하면 정밀도가 깨진다
(코드 규칙 4).

**`readAt` 이 `boolean` 이 아닌 이유** — `NULL` 이 곧 안 읽음이다. 한 칸이 *"읽었나"* 와
*"언제 읽었나"* 두 질문에 다 답한다. BE 스키마가 그렇게 돼 있다.

`NotificationsPage` 는 기존 목록과 같은 모양(`items`·`page`·`size`·`totalElements`·
`totalPages`)에 **`unreadCount` 하나가 더 있다.** 이 쪽이 아니라 **내 알림 전체 기준**이다 —
헤더 배지는 1쪽만 받아도 맞아야 한다.

### 2-2. 🔴 `NotificationType` 을 FE 에 다시 적지 않았다 — 이게 이 티켓의 판단점

착수 시점에 `@app/shared` 에 `NOTIFICATION_TYPES` 가 **없었다.** BE `-870` 브랜치가 들고
있었고 아직 머지 전이었다. 두 길이 있었다.

| | 얻는 것 | 잃는 것 |
|---|---|---|
| FE 에 값 3종을 임시로 베낀다 | 지금 당장 진행 | 정본이 둘이 된다 |
| **`-870` 머지를 기다린다** | 정본 하나 | 몇 시간 멈춘다 |

**기다리는 쪽을 택했다** (사용자 결정). 그 사이 `-870` 이 머지됐고, **후속 커밋
`1e3e9589` 가 종류를 3종에서 5종으로 늘렸다** — `WITHDRAWAL_FAILED` 와
`NFT_GENERATION_FAILED` 가 더해졌다.

즉 착수 시점의 3종을 베껴 뒀다면 **그 자리에서 이미 두 종류가 빠진 채 굳었고**, 파서가
`WITHDRAWAL_FAILED` 를 모르는 값으로 보고 **목록을 통째로 죽였을 것이다.**
`.claude/CLAUDE.md` 가 기록한 `CANCELED`/`CANCELLED` 사고와 같은 모양이다.

> ⚠️ **`pnpm --filter @app/shared build` 를 한 번 돌려야 한다.** `@app/shared` 의 `exports`
> 가 `dist/esm/index.d.ts` 를 가리켜서, `src` 만 머지된 상태로는 타입이 안 잡힌다. `dist/` 는
> gitignore 라 **팀원 각자 한 번씩 필요하다.** 이 브랜치를 받아 타입 에러가 나면 그것부터
> 돌린다.

### 2-3. `api/notificationsApi.ts` — 경로와 파서

```
GET   /api/v1/users/{userId}/notifications?page=1&size=20
PATCH /api/v1/users/{userId}/notifications/{id}/read
```

**이 두 경로는 아직 서버에 없다.** `-876`(목록)·`-877`(읽음)이 만들기 전이라 FE 가
`docs/api_convention.md` 를 근거로 먼저 정했다.

| 근거 | 조항 |
|---|---|
| `/users/{userId}` 하위 | §1 *"내 것 조회는 `/users/{userId}` 하위로 통일"* (`-409` 가 `/me` 에서 뒤집었다) |
| `page`(1부터)·`size` | §7. `-876` 완료 기준이 *"페이지 규약이 기존 목록 API 와 같다"* 라 커서가 아니라 페이지다 |
| `PATCH` + 명사 `read` | §2. 동사 URL 금지지만 `read` 는 상태를 가리키는 명사로 읽는다 (`/settlement`·`/cancellation`·`/result` 와 같은 자리) |

⚠️ **틀렸을 때 고칠 곳은 이 파일의 경로 문자열 두 줄이다.** 화면도 포트도 목업도 그대로다 —
어댑터를 두는 이유가 이것이다.

**파서는 모르는 종류를 통과시키지 않는다.**

```ts
function isNotificationType(value: unknown): value is NotificationType {
  return typeof value === 'string' && NOTIFICATION_TYPES.some((type) => type === value)
}
```

🔴 **그래서 알 수 없는 값 한 건이 목록을 통째로 죽인다. 알면서 이 쪽을 택했다** — 조용히
건너뛰면 **사용자에게 영영 안 보이는 알림**이 생기고, 그건 알림 기능이 거짓말을 하는 것이다.
정본이 `@app/shared` 하나라 어긋날 자리는 서버가 목록에 없는 값을 적재할 때뿐이고, `-870` 이
*"값을 늘리려면 실제 적재 티켓을 함께 확정하라"* 로 그것을 묶어 뒀다.

파서를 `export` 하는 이유는 **목업도 같은 파서를 거치기 때문**이다 (코드 규칙 3). 우회하면
연동 시점에 검증 안 된 모양으로 붙는다.

### 2-4. `adapters/mockNotificationsAdapter.ts` — 가만히 있지 않는다

| 흉내 내는 것 | 무엇을 확인하려고 | 쓰는 티켓 |
|---|---|---|
| 시드 6건 (안 읽음 4 · 읽음 2, **종류 5종 전부**) | 종류별 문구·아이콘 · 배지 숫자 | `-880` |
| **~15초마다 새 알림 1건 도착** | 폴링 → 토스트 1회 · 배지 증가 | `-881` |
| `markRead` 가 `readAt` 을 채움 (두 번 불러도 같음) | 배지 감소 · 멱등 | `-880` |
| 없는 id 에 404 · 로그인 안 했으면 401 | 실패 경로 | 공통 |

**왜 "도착" 까지 넣었나** (사용자 결정) — `-881` 의 완료 기준은 *"새 알림이 생기면 토스트가
한 번 뜨고, 같은 알림으로 다시 표시되지 않는다"* 인데 **새 알림이 실제로 도착해야** 확인할 수
있다. FE 에 테스트 러너가 없어(`fe/package.json` 에 test 스크립트도 vitest 도 없다) 손으로
보는 것이 유일한 수단이고, 도착이 없으면 `-881` 은 BE 다섯 장(`-870`·`-871`·`-872`·`-874`·
`-876`)이 전부 끝나야 비로소 확인 가능해진다.

**타이머를 쓰지 않는다.** 읽을 때마다 세상을 움직인다(`tick`).

`setInterval` 을 걸면 **아무도 보고 있지 않은 동안에도 목업이 자라서**, `-881` 이 확인해야
하는 *"화면을 떠나면 폴링이 멈춘다"* 를 볼 수 없다. `mockEventCommentsAdapter`(`-724`)가 같은
이유로 같은 방식을 쓴다.

#### 🔴 처음 쓴 `tick` 이 틀렸다 — 서버를 켜 두고 발견했다

처음에는 지난 간격을 **전부 되메웠다.**

```ts
while (now - this.lastArrivalAt >= ARRIVAL_EVERY_MS) {   // ❌ 처음 쓴 것
  this.lastArrivalAt += ARRIVAL_EVERY_MS
  …push(…)
}
```

검증을 마친 뒤 dev 서버를 그대로 켜 둔 채 8분쯤 지나 다시 열었더니 **알림이 36건**(안 읽음
34)이 돼 있었다. 되메우기 때문이다 — 탭을 한 시간 두고 오면 **첫 폴링 한 번에 240건이 생기고**,
`-881` 의 토스트가 그 전부에 대해 터진다. 확인하려고 만든 목업이 확인을 방해하는 셈이다.

```ts
if (now - this.lastArrivalAt < ARRIVAL_EVERY_MS) return   // ✅ 고친 것
this.lastArrivalAt = now
…push(…)                                                  // 한 번 읽을 때 최대 한 건
```

본으로 삼은 `mockEventCommentsAdapter` 가 `while` 이 아니라 `if` + `= now` 인 이유가 이것이었다.
**본을 따른다고 하면서 이 한 줄을 다르게 썼다가 같은 함정을 다시 밟았다.**

`markRead` 는 **`readAt ??=`** 로 채운다 — 이미 읽었으면 그대로 둔다. 두 번 눌러도 결과가
같아야 한다(`-877` 완료 기준).

⚠️ **메모리에만 있다. 새로고침하면 시드 6건으로 돌아간다.**

### 2-5. `adapters/notificationsAdapter.ts` — env 오타를 삼키지 않는다

```ts
if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(`VITE_NOTIFICATIONS_ADAPTER 값이 올바르지 않습니다: "…"`)
}
```

기본값을 두지 않는다. 오타가 조용히 목업으로 떨어지면 *"백엔드를 붙였는데 가짜 데이터가
나오는"* 상황을 한나절 헤맨다 (코드 규칙 10).

> **지금은 이 `throw` 가 실행되지 않는다.** 어댑터 모듈을 **아직 아무도 import 하지 않아서**
> 번들에 들어가지 않는다. `-880` 이 헤더에 붙이는 순간부터 `.env` 에 이 키가 필수가 된다.

## 3. 검증 결과 — 실제로 돌린 것

화면이 없는 티켓이라 **눈으로 볼 대상이 없다.** dev 서버(Vite)가 `/src/...` 를 그대로
서빙하므로 **브라우저 콘솔에서 모듈을 직접 불러** 확인했다. 임시 소비 컴포넌트를 만들지
않았다 — 만들면 지우는 것을 잊고 커밋에 섞인다.

> ⚠️ **5173 이 아니라 5176 에서 돌렸다.** 다른 worktree 세션이 5173 을 잡고 있어
> `.claude/launch.json` 의 `fe-wt3`(5176, strictPort)를 썼다. 포트를 바꾼 것이 아니라 이미
> 있던 설정이다.

### 3-1. 목업 (`VITE_NOTIFICATIONS_ADAPTER=mock`)

| 확인 | 결과 |
|---|---|
| 어댑터 선택 | `MockNotificationsAdapter` ✅ |
| 목록 | 6건 · `unreadCount: 4` · `totalPages: 1` · **종류 5종 전부** ✅ |
| 정렬 | id 내림차순 (`6→5→4→3→2→1`) ✅ |
| 쪽 나누기 | `size:3` → 1쪽 `[6,5,4]` · 2쪽 `[3,2,1]`, **겹침 없음** ✅ |
| 읽음 처리 | `markRead('4')` → `readAt` 채워짐 · `unreadCount` 5→4 ✅ |
| **멱등** | 같은 id 로 다시 → `readAt` **같은 값** · `unreadCount` 그대로 4 ✅ |
| 없는 id | `ApiError/NOT_FOUND/404` ✅ |
| **새 알림 도착** | 16초 뒤 8건→9건 · 새 건이 맨 앞(id 9) · `unreadCount` 5→6 ✅ |
| 비로그인 | 토큰 제거 후 `list`·`markRead` 모두 `ApiError/UNAUTHORIZED/401` ✅ |

### 3-2. env 오타

`VITE_NOTIFICATIONS_ADAPTER=htpp` 로 두고 dev 재시작 → 모듈 로드 시점에

```
Error: VITE_NOTIFICATIONS_ADAPTER 값이 올바르지 않습니다: "htpp".
mock 또는 http 여야 합니다. (fe/.env.example 을 참고해 fe/.env 에 키를 추가해 주세요.)
```

조용히 목업으로 떨어지지 않는다 ✅

### 3-3. http 모드 — 요청이 실제로 나가는지

`VITE_NOTIFICATIONS_ADAPTER=http` 로 두고 dev 재시작 → 네트워크 로그:

```
GET   http://localhost:3000/api/v1/users/1/notifications?page=1&size=20   [FAILED]
PATCH http://localhost:3000/api/v1/users/1/notifications/4/read           [FAILED]
```

어댑터도 `HttpNotificationsAdapter` 로 바뀌었다 ✅

🔴 **`FAILED` 는 예상된 결과다.** 서버에 그 경로가 없고(`-876`·`-877` 이 만들기 전), 게다가
dev 를 5176 에서 돌려 BE 의 `CORS_ORIGIN=http://localhost:5173` 과 오리진이 어긋난다
(preflight `OPTIONS` 는 204 로 돌아왔고 본 요청이 막혔다).

**이 단계가 증명하는 것은 "요청이 그 주소로 나간다" 까지다.** 200 을 받는 확인은
§5 에 남겼다.

### 3-4. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | ✅ 통과 (`tsc -b`) |
| `pnpm --filter fe lint` | ✅ 통과 (oxlint, 경고 0) |
| `pnpm fe:build` | ✅ 통과 (522 modules, 590ms) |
| `npx prettier --write src/features/notifications/**/*.ts` | 1파일 정렬 (`notificationsAdapterPort.ts` 시그니처 한 줄로) |
| **VITE_ 키 다섯 곳 대조** (`run-ci.sh` 의 `-748` 가드를 손으로 재현) | ✅ `fe/src`·`fe.build.args`·`Dockerfile ARG`·`Dockerfile ENV`·`.env.example` 전부 일치 |

> ⚠️ **빌드는 이 feature 를 검증하지 않는다.** 아무도 import 하지 않아 트리셰이킹으로 통째로
> 빠진다. *"아무것도 깨뜨리지 않았다"* 까지만 뜻한다. 번들 크기 경고는 이전부터 있던 것이다.

## 4. 남은 위험

1. **§2-3 의 경로가 BE 와 다를 수 있다.** `-876`·`-877` 이 시작 전이라 FE 가 먼저 정했다.
   다르면 `notificationsApi.ts` 의 문자열 두 줄을 고친다.
2. **`unreadCount` 를 목록 응답에 싣는 것이 맞는지 미확정.** `-876` 이 *"헤더 배지가 쓸 안 읽음
   개수를 함께 준다"* 라 적어서 그대로 따랐다. 별도 경로로 가면 포트에 메서드가 하나 는다.
3. **`-876` 이 응답에 문맥 필드를 더할 수 있다.** `-870` 결과 문서가 *"`targetId` 를 `type` 으로
   분기해 조인할 표를 고른다"* 라 적어 둬서 이벤트 제목 같은 칸이 올 수 있다. **파서는 모르는
   칸을 무시**하므로 그때 타입만 넓히면 된다 (깨지지 않는 변경).
4. **팀원 각자 `.env` 에 키를 넣어야 한다.** `.env` 는 gitignore 라 공유되지 않는다. 지금은
   아무도 이 어댑터를 import 하지 않아 없어도 앱이 뜨지만, **`-880` 이 머지되는 순간부터 키가
   없는 사람은 앱이 통째로 안 뜬다.**
5. **`@app/shared` 를 빌드해야 타입이 잡힌다** (§2-2 경고). 브랜치를 받아 타입 에러가 나면
   `pnpm --filter @app/shared build` 를 먼저 돌린다.

## 5. 실행하지 못한 검증

| 못 한 것 | 왜 | 언제 가능한가 |
|---|---|---|
| **http 모드에서 200 응답 받기** | 서버에 경로가 없다 | `-876`·`-877` 머지 후 |
| http 모드 CORS 통과 | dev 를 5176 에서 돌렸다 (5173 은 다른 세션이 점유) | 5173 이 비면 |
| 실제 알림이 적재된 상태 확인 | `-871`·`-872`·`-874`·`-892`·`-893` 전부 시작 전 | 적재 티켓들 이후 |
| 화면에서의 동작 | 이 티켓에 화면이 없다 | `-880`·`-881` |
| 자동화 테스트 | FE 에 테스트 러너가 없다 (팀 합의 없이 추가하지 않는다) | — |

## 6. 이 위에 올라갈 것 — `-880` · `-881` 이 알아야 하는 것

| 항목 | 내용 |
|---|---|
| 부르는 법 | `import { notificationsAdapter } from '@/features/notifications'`. `useCurrentUserId()` 로 `userId` 를 얻는다 |
| 문구·아이콘 | **없다. 만들어야 한다.** 종류 5종 각각 (§0-2) |
| 배지 숫자 | `list(...).unreadCount`. 이 쪽이 아니라 전체 기준 |
| 링크 | `type` 으로 분기해 `targetId` 가 어느 화면인지 고른다 (§0-3). **대상이 지워졌을 수 있다** |
| 폴링 주기 | 정하지 않았다. `-881` 이 정한다. 목업은 ~15초마다 1건 도착 |
| 새로고침 | 목업은 메모리라 시드 6건으로 돌아간다 |
