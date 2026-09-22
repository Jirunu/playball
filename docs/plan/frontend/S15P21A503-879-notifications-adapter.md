# [FE] 알림 조회 어댑터 구현 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-879](https://ssafy.atlassian.net/browse/S15P21A503-879) · SP 2 · High |
| 상위 에픽 | [S15P21A503-869](https://ssafy.atlassian.net/browse/S15P21A503-869) [DEV] 5.0 사용자가 알림을 받는다 |
| 브랜치 | `feature/S15P21A503-879-notifications-adapter` (`develop` 기준) |
| 담당 | 임지영 (FE) |
| 완료 기준 | mock 모드에서 화면이 동작하고, http 모드로 전환하면 실제 알림 API 를 호출한다 |

## 1. 왜 이 작업이 필요한가

에픽 `-869` 는 알림 기능을 BE 6장 · FE 3장으로 쪼갰다. 이 티켓은 그중 **FE 쪽의 첫 장**이고,
나머지 FE 두 장을 **blocks** 로 막고 있다.

```
-870 알림 테이블·적재 (BE, 머지 완료) ─┐
-871 베팅 거절 적재   (BE, 해야 할 일) │
-872 충전 실패 적재   (BE, 해야 할 일) ├─ 알림이 쌓인다
-874 이벤트 취소 적재 (BE, 해야 할 일) ┘
-876 목록 조회 API    (BE, 해야 할 일) ──┐ 알림을 읽는다
-877 읽음 처리 API    (BE, 해야 할 일) ──┘

-879 ★이 티켓★ 어댑터  ──blocks──▶ -880 헤더 알림함 UI
                        └─blocks──▶ -881 새 알림 토스트
```

**BE 읽기 쪽(-876·-877)이 아직 시작되지 않았다.** 그것을 기다리면 FE 세 장이 전부 멈춘다.
이 저장소가 어댑터 패턴을 쓰는 이유가 바로 이 상황이다 — 화면은 포트 하나만 알고, 서버가
없는 동안 목업이 그 포트를 채운다. `-880`·`-881` 은 이 티켓이 끝나는 순간 서버와 무관하게
시작할 수 있다.

**한 줄로**: 알림 세계의 경계를 먼저 긋고, 그 경계 뒤를 목업으로 채운다.

## 2. 현재 상태 — 있는 것과 없는 것

### 2-1. 저장소에 알림 코드가 전혀 없다

`fe/src` 전체에서 `notification` 을 grep 한 결과 실제 알림 코드는 **0건**이다
(걸린 두 줄은 무관한 변수명이다). BE 도 `develop` 기준으로 `notifications` 테이블·모듈이
없다.

### 2-2. `@app/shared` 의 `NOTIFICATION_TYPES` — 기다렸다가 정본을 쓴다

BE `-870` 이 `packages/shared/src/notifications.ts` 로 알림 종류를 공유 자산에 올렸다.
**착수 시점에는 `develop` 에 없어서** 임시 선언을 둘지 기다릴지가 갈렸고, **기다리는 쪽으로
정했다** (사용자 결정, 2026-09-22).

**그 판단이 맞았다.** 기다리는 사이 `-870` 이 머지됐고(`59697bda`), 후속 커밋
`1e3e9589` 가 **종류를 3종에서 5종으로 늘렸다.**

| 값 | 언제 | `targetId` | 적재 티켓 |
|---|---|---|---|
| `BET_REJECTED` | 베팅이 `REJECTED` 로 | `bets.id` | `-871` |
| `CHARGE_FAILED` | 충전 원장이 `FAILED` 로 | `point_transactions.id` | `-872` |
| `WITHDRAWAL_FAILED` | 인출 원장이 `FAILED` 로 | `point_transactions.id` | `-892` |
| `EVENT_CANCELLED` | 이벤트가 `CANCELLED` 로 | `betting_events.id` | `-874` |
| `NFT_GENERATION_FAILED` | NFT 생성이 `FAILED` 로 | `nft_mints.id` | `-893` |

착수 시점의 3종을 베껴 뒀다면 **그 자리에서 이미 두 종류가 빠진 채** 굳었고, 파서가
`WITHDRAWAL_FAILED` 를 모르는 값으로 보고 목록을 통째로 죽였을 것이다 —
`.claude/CLAUDE.md` 가 기록한 `CANCELED`/`CANCELLED` 사고와 같은 모양이다.

⚠️ **FE 가 이 타입을 쓰려면 `pnpm --filter @app/shared build` 를 한 번 돌려야 한다.**
`@app/shared` 의 `exports` 가 `dist/esm/index.d.ts` 를 가리키므로 `src` 만 머지된 상태로는
타입이 잡히지 않는다. `dist/` 는 gitignore 라 **팀원 각자 한 번씩 돌려야 한다.**

### 2-3. BE 의 데이터 모양 (`-870` 머지본 기준)

| 칸 | 타입 | 뜻 |
|---|---|---|
| `id` | `BIGINT` | `BIGSERIAL` 이라 id 내림차순이 곧 최신순 |
| `userId` | `BIGINT` | 받는 사람 |
| `type` | `VARCHAR(40)` | `NOTIFICATION_TYPES` 의 값 |
| `targetId` | `BIGINT` | **`type` 이 어느 표의 id 인지 정한다** (FK 없음) |
| `readAt` | `TIMESTAMPTZ` | **`NULL` 이 곧 안 읽음** (`isRead` 불리언이 아니다) |
| `createdAt` | `TIMESTAMPTZ` | 생성 시각 |

`type` → `targetId` 대응은 §2-2 의 표에 있다.

🔴 **알림 행에 완성된 문장이 없다.** `-870` 결과 문서가 못 박아 둔 결정이다 — *"문구는 FE 가
만든다"*. 그러니 이 티켓의 도메인 타입도 문장을 갖지 않고, 문구를 만드는 일은 `-880`·`-881`
의 몫이다.

### 2-4. 기존 어댑터 규약 (이 티켓이 그대로 따를 것)

`features/raffle-entries`(`-857`)를 본으로 삼는다. 파일 7장이 같은 모양이다.

| 파일 | 하는 일 |
|---|---|
| `model/types.ts` | 도메인·쿼리 타입 |
| `api/*Api.ts` | `apiRequest` 호출 + **응답 런타임 검증(파서)** |
| `adapters/*AdapterPort.ts` | 화면이 아는 유일한 인터페이스 |
| `adapters/http*Adapter.ts` | 포트 → api 함수 |
| `adapters/mock*Adapter.ts` | 포트 → 가짜 저장소. **같은 파서를 거친다** |
| `adapters/*Adapter.ts` | `VITE_*_ADAPTER` 로 하나 고름. **오타면 `throw`** |
| `index.ts` | 배럴. 밖에서는 여기만 import |

지켜야 하는 규칙 (`.claude/CLAUDE.md` 코드 규칙):

- 3번 — 목업도 **같은 파서**를 거친다. 우회하면 연동 시점에 검증 안 된 모양으로 붙는다
- 4번 — id 는 `BIGINT` 라 **문자열**이다. `number` 로 파싱하면 정밀도가 깨진다
- 9번 — **조회는 `AbortSignal` 을 받고, 쓰기는 받지 않는다**
- 10번 — env 값이 `mock`·`http` 둘 중 하나가 아니면 **던진다**

## 3. 무엇을 할 것인가 — 파일 단위

### 3-1. 새 feature 폴더

```
fe/src/features/notifications/
├─ index.ts                              배럴
├─ model/types.ts                        Notification · NotificationsPage · NotificationsQuery
├─ api/notificationsApi.ts               파서 + fetchMyNotifications + markNotificationRead
└─ adapters/
   ├─ notificationsAdapterPort.ts         list · markRead
   ├─ httpNotificationsAdapter.ts
   ├─ mockNotificationsAdapter.ts
   └─ notificationsAdapter.ts             env 분기 (오타면 throw)
```

`components/` 를 만들지 않는다 — 이 티켓에 화면이 없다. 빈 선행 디렉터리를 만들지 않는
규칙(`fe/AGENTS.md`)대로다.

### 3-2. 포트 — 메서드 둘

```ts
export interface NotificationsAdapter {
  /** 내 알림 최신순 한 쪽 + 안 읽음 개수. 조회라서 AbortSignal 을 받는다. */
  list(userId: string, query: NotificationsQuery, signal?: AbortSignal): Promise<NotificationsPage>
  /** 알림 하나를 읽음으로. 쓰기라서 AbortSignal 을 받지 않는다. */
  markRead(userId: string, notificationId: string): Promise<void>
}
```

**`markAllRead` 를 넣지 않는다.** `-877` 이 SP 1 짜리 단건 API 이고, `-880` 의 완료 기준도
*"알림을 열어 읽음 처리하면 배지 수가 줄어든다"* 라 단건으로 충분하다. 전체 읽음 버튼은
요청받지 않았다.

### 3-3. 도메인 타입

```ts
export type Notification = {
  id: string          // BIGINT → 문자열
  type: NotificationType
  targetId: string    // BIGINT → 문자열
  readAt: string | null   // null 이 곧 안 읽음
  createdAt: string
}

export type NotificationsPage = {
  items: Notification[]
  page: number
  size: number
  totalElements: number
  totalPages: number
  unreadCount: number    // 헤더 배지용 (-876 이 "함께 준다" 고 적은 값)
}

export type NotificationsQuery = { page: number; size: number }
```

`NotificationType` 은 **`@app/shared` 에서 가져온다** (§2-2). FE 에 값을 다시 적지 않는다 —
정본이 둘이 되는 순간 `-870` 이 종류를 늘릴 때마다 조용히 어긋난다.

### 3-4. API 경로 — FE 가 먼저 정하고 BE 에 채택 요청

`-876`·`-877` 이 아직 경로를 안 정했다. `docs/api_convention.md` 를 근거로 이렇게 정한다.

| 동작 | 경로 |
|---|---|
| 목록 | `GET /api/v1/users/{userId}/notifications?page=1&size=20` |
| 읽음 | `PATCH /api/v1/users/{userId}/notifications/{id}/read` |

근거:

- **"내 것" 조회는 `/users/{userId}` 하위로 통일** (§1). `/me` 는 `-409` 가 뒤집었다
- **`page`(1부터)·`size`** (§7). `-876` 의 완료 기준이 *"페이지 규약이 기존 목록 API 와 같다"*
  라 댓글식 커서가 아니라 페이지다
- **`PATCH` 는 200** (§2). 동사 URL 금지지만 `read` 는 상태를 가리키는 명사로 읽는다
  (`/settlement`·`/cancellation`·`/result` 와 같은 자리)

⚠️ 틀렸을 때의 비용: `notificationsApi.ts` 의 **경로 문자열 두 줄**이다. 화면도 포트도
목업도 그대로다 — 어댑터를 두는 이유가 이것이다.

### 3-5. 파서 — 응답을 믿지 않는다

`parseNotification` · `parseNotificationsPage` 를 `export` 한다 (목업이 같은 파서를 거쳐야
하므로). `type` 은 `NOTIFICATION_TYPES` 안의 값인지 확인하고, 모르는 값이면 `TypeError` 다.

> 🔴 **이것은 양날이다.** `.claude/CLAUDE.md` 에 적힌 `CANCELED`/`CANCELLED` 사고가 이
> 구조에서 났다 — 모르는 값 한 건이 목록을 통째로 죽인다. 그래도 거르지 않고 던지는 쪽을
> 택한다: 알림 종류는 `-870` 이 *"값을 늘리려면 실제 적재 티켓을 함께 확정하라"* 로 묶어
> 두었고, 조용히 건너뛰면 **사용자에게 안 보이는 알림**이 생겨 알림 기능 자체가 거짓이 된다.
> 정본이 `@app/shared` 하나(§3-3)라 어긋날 자리도 없다.

### 3-6. 목업 — 시간이 흐르면 알림이 도착한다

`mockEventCommentsAdapter`(`-724`)의 방식을 따른다. **타이머를 두지 않고**, 읽을 때마다
경과 시간만큼 세상을 움직인다(`tick`).

| 흉내 내는 것 | 무엇을 확인하려고 | 어느 티켓이 쓰나 |
|---|---|---|
| 시드 6건 (읽음 2 · 안 읽음 4, **종류 5종 전부**) | 종류별 문구·아이콘, 안 읽음 배지 숫자 | `-880` |
| **~15초마다 새 알림 1건 도착** | 폴링 → 토스트 1회, 배지 증가 | `-881` |
| `markRead` 가 `readAt` 을 채움 (두 번 호출해도 같음) | 배지 감소, 멱등 | `-880` |
| 로그인 안 했으면 401 | 실서버 컨트롤러 관문 대체 | 공통 |

**왜 "도착" 까지 넣는가** — `-881` 의 완료 기준(*"새 알림이 생기면 토스트가 한 번 뜨고 같은
알림으로 다시 표시되지 않는다"*)은 **새 알림이 실제로 도착해야** 확인할 수 있다. FE 에 테스트
러너가 없어(`fe/package.json` 에 test 스크립트도 vitest 도 없다) 손으로 보는 것이 유일한
수단이고, 도착이 없으면 `-881` 은 BE 5장(`-870`·`-871`·`-872`·`-874`·`-876`)이 전부 끝나야
비로소 확인 가능해진다. 15줄로 그 의존을 끊는다.

⚠️ 목업은 메모리에만 있다. 브라우저를 새로고침하면 시드 5건으로 돌아간다.

### 3-7. 환경 변수

`fe/.env.example` 에 키를 추가한다 (커밋 대상).

```dotenv
# 알림 (S15P21A503-879). mock: 프론트 내부 목업, http: 백엔드 알림 API 사용.
#
# 🔴 http 로 올리려면 BE -876(목록)·-877(읽음) 이 먼저 머지돼야 한다. 지금은 없는 경로라 404 다.
VITE_NOTIFICATIONS_ADAPTER=mock
```

내 `fe/.env`(gitignore)에도 같은 키를 넣는다. 팀원에게 **따로 알린다** — `.env` 는 공유되지
않고, 값이 없으면 어댑터가 던진다.

> 지금 당장 남의 앱이 깨지지는 않는다. 어댑터 모듈을 **아직 아무도 import 하지 않아서**
> 그 `throw` 가 실행되지 않는다. `-880` 이 헤더에 붙이는 순간부터 키가 필수가 된다.

## 4. 검증

화면이 없는 티켓이라 **눈으로 볼 대상이 없다.** dev 서버에서 모듈을 직접 불러 확인한다
(Vite dev 가 `/src/...` 를 그대로 서빙한다). 임시 소비 컴포넌트를 만들지 않는다 — 만들면
지우는 것을 잊고 커밋에 섞인다.

| 단계 | 확인 방법 |
|---|---|
| 1. mock 목록 | 콘솔에서 `list('1', {page:1,size:20})` → 6건 · `unreadCount:4` · id 내림차순 |
| 2. mock 읽음 | `markRead` 후 다시 `list` → 그 건 `readAt` 채워짐 · `unreadCount:3`. 같은 id 로 또 불러도 3 |
| 3. mock 도착 | ~15초 뒤 `list` → 7건 · 새 건이 맨 앞 · `unreadCount` +1 |
| 4. mock 401 | 로그아웃 상태에서 `list` → `ApiError('UNAUTHORIZED', 401)` |
| 5. env 오타 | `VITE_NOTIFICATIONS_ADAPTER=htpp` → dev 재시작 후 모듈 로드 시 `throw` |
| 6. http 분기 | `http` 로 바꿔 재시작 → 네트워크에 `GET /api/v1/users/1/notifications?page=1&size=20` 이 **실제로 나간다** (BE 에 경로가 없어 404. 요청이 나가는 것이 이 단계의 확인 대상이다) |
| 7. 정적 검사 | `pnpm --filter fe typecheck` · `pnpm --filter fe lint` · `pnpm fe:build` **각각 한 번** |

⚠️ 6번은 **BE 가 없는 경로라 404** 다. "실제 알림 API 를 호출한다" 는 완료 기준을 지금
증명할 수 있는 최대치가 *"요청이 그 주소로 나간다"* 까지다. 200 을 받는 확인은 `-876`
머지 후로 남는다 — 결과 문서에 그대로 적는다.

## 5. 하지 않을 것

- **`packages/shared/src/notifications.ts` 를 건드리지 않는다.** `-870` 이 만든 BE 쪽 정본이다 (§2-2)
- **화면·컴포넌트·라우트를 만들지 않는다.** 헤더 알림함은 `-880`, 토스트는 `-881`
- **문구·아이콘·상대시각 표기를 만들지 않는다.** `-870` 이 화면 몫으로 넘긴 것이고, 소비처가
  둘로 갈리므로 그 둘 중 먼저 오는 티켓이 정한다
- **폴링 훅을 만들지 않는다.** `-881` 이 주기·중복 제거를 정한다
- **`markAllRead`·필터·`targetId` 대상 조회를 만들지 않는다.** 요청받지 않았다
- **`app/api/client.ts` 를 건드리지 않는다.** 알림에 전용 에러 코드가 없다
- **`API_PREFIX` 상수화를 곁들이지 않는다.** `.claude/CLAUDE.md` 에 남은 별건이고 18개 파일을
  건드린다

## 6. 열린 질문

### 6-1. 정해진 것 (2026-09-22, 사용자 결정)

| 질문 | 결정 |
|---|---|
| 목업이 시간이 지나면 새 알림을 받는가 | **넣는다.** `-881` 을 서버 없이 확인할 유일한 수단이다 (§3-6) |
| `@app/shared` 에 없는 `NOTIFICATION_TYPES` | **`-870` 머지를 기다린다.** 기다리는 사이 종류가 5종으로 늘어 판단이 맞았다 (§2-2) |

### 6-2. 남은 것 — BE 와 맞춰야 한다

1. **§3-4 의 경로.** `-876`·`-877` 이 아직 시작 전이라 FE 가 컨벤션 근거로 먼저 정했다.
   연동 시점에 다르면 `notificationsApi.ts` 의 **문자열 두 줄**을 고친다.
2. **`unreadCount` 를 목록 응답에 싣는가.** `-876` 이 *"헤더 배지가 쓸 안 읽음 개수를 함께
   준다"* 라 적어서 그대로 따랐다. 별도 경로로 가면 포트에 메서드가 하나 는다.
3. **`-876` 이 응답에 문맥 필드를 더하는가.** `-870` 결과 문서가 *"`targetId` 를 `type` 으로
   분기해 조인할 표를 고른다"* 라 적어 둬서, 이벤트 제목 같은 칸이 더 올 수 있다. 파서는
   **모르는 칸을 무시**하므로 그때 타입만 넓히면 된다 (깨지지 않는 변경이다).
