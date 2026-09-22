# [FE] 알림 목록 커서 페이지네이션 전환

| | |
|---|---|
| 티켓 | [S15P21A503-904](https://ssafy.atlassian.net/browse/S15P21A503-904) |
| 브랜치 | `feature/S15P21A503-904-notification-cursor-pagination` (from `develop` `6e33e2fc`) |
| 담당 | 임지영 (FE) |
| 상위 에픽 | `S15P21A503-869` |
| SP · 우선순위 | 2 · High |
| 선행 | ⚠️ **`S15P21A503-876`(BE 알림 목록)가 먼저 머지돼야 한다** |

**완료 기준** — 헤더 알림함이 커서 응답으로 목록과 안 읽음 배지를 그리고, 폴링(`after`)과
더 보기(`before`)가 중복 없이 동작한다.

---

## 1. 왜 이 작업이 필요한가

알림은 **새 항목이 목록 앞에 꽂히는** 목록이다. offset(`page`/`size`) 방식은 "몇 번째부터
몇 개" 로 자리를 세는데, 세는 동안 앞에 항목이 끼어들면 **그 자리가 통째로 밀린다.**

2쪽을 보는 동안 새 알림 1건이 도착하면 1쪽의 마지막 줄이 2쪽의 첫 줄로 내려앉아 **같은 알림을
두 번 보게 된다.** 댓글(`S15P21A503-723`)이 같은 이유로 이미 커서로 갔고,
BE(`S15P21A503-876`)가 알림도 같은 모양으로 구현한다.

지금 FE 는 `?page=&size=` 로 부르고 `page`·`size`·`totalElements`·`totalPages` 를 **필수로**
파싱한다. 서버가 커서로 바뀌면 그 네 칸이 응답에서 사라지므로 `parseNotificationsPage` 가
`TypeError` 를 던지고 **알림함이 통째로 죽는다.** 타입 이름만 바꾸는 일이 아니라 호출·파싱·
병합이 함께 움직여야 한다.

## 2. 서버 규약 (티켓 본문, 댓글 API 와 같은 모양)

| 모드 | 요청 | 응답에 실리는 것 |
|---|---|---|
| 최초 진입 | `?size=20` | `items` · `totalCount` · `unreadCount` · `hasMore` |
| 폴링 | `?after=<id>` | 그보다 **새 알림만** · `totalCount` · `unreadCount` |
| 더 보기 | `?before=<id>&size=20` | `items` · `totalCount` · `unreadCount` · `hasMore` |

🔴 **폴링 응답에는 `hasMore` 가 없고, `items` 는 전체가 아니라 새 것뿐이다.** 지금 화면은
응답을 통째로 갈아끼우므로(`setItems(page.items)`) 그대로 두면 **폴링 한 번에 목록이 새 알림
1건짜리로 줄어든다.** 병합으로 바꾸는 것이 이 작업의 핵심이다.

## 3. 현재 상태

```
fe/src/features/notifications/
├─ model/types.ts          NotificationsPage(page·size·totalElements·totalPages·unreadCount)
│                          NotificationsQuery(page·size)
├─ api/notificationsApi.ts fetchMyNotifications() — URLSearchParams 로 page·size
│                          parseNotificationsPage() — 네 칸을 필수로 검사
├─ adapters/               Port(list/markRead) · http(통과) · mock(offset slice) · 선택자
├─ components/             NotificationBell(조회·폴링·토스트) · NotificationPanel(그리기만)
├─ hooks/                  useNotificationPolling — 20초 · 탭 숨김 · 백오프
└─ lib/                    notificationPolling — 주기 상수뿐
```

확인한 사실:

- **`page`·`size`·`totalElements`·`totalPages` 를 읽는 곳이 feature 밖에 하나도 없다**
  (저장소 전체 grep). `NotificationBell` 조차 `items` 와 `unreadCount` 만 쓴다. 네 칸은
  파서가 검사만 하고 아무도 안 보는 값이라, 커서로 가면서 **그냥 없어진다.**
- **`NotificationPanel` 에 더 보기 UI 가 없다.** 주석이 *"패널에 페이지 넘김을 두지 않으므로
  최근 20건이 전부"* 라고 적어 두었다 → **열린 질문 Q1.**
- **BE 에 알림 조회 경로가 아직 없다** (`be/src` 에 `notification-log.ts` 뿐, 컨트롤러 없음).
  `-876`·`-877` 둘 다 미머지다. 검증 수단은 목업 어댑터뿐이다.
- 댓글에 선례가 다 있다 — `event-comments/lib/commentList.ts` 의 병합·커서 함수, `api` 의
  쿼리 조립. **`maxCursor` 는 BIGINT 를 사전순으로 비교하면 틀린다는 것**(`'9' > '10'`)까지
  이미 겪어서 길이 우선 비교로 풀어 두었다.

## 4. 무엇을 할 것인가

### 4-1. `model/types.ts`

`NotificationsPage` 를 커서 응답으로 바꾼다. 댓글의 `CommentsPage` 와 같은 모양이다.

```ts
export type NotificationsPage = {
  items: Notification[]
  totalCount: number
  unreadCount: number
  /** 과거 방향으로 더 있는지. **폴링(after) 응답에는 없다** */
  hasMore?: boolean
}
```

`NotificationsQuery`(page·size) 를 지우고 `ListNotificationsRequest` 를 둔다. **모드는
`after`/`before` 의 유무로만 갈린다** — 별도 모드 파라미터를 두지 않는다 (댓글에서 BE 가
`refresh` 를 없앴고, 화이트리스트 밖 파라미터는 400 이다).

```ts
export type ListNotificationsRequest = {
  size?: number
  /** 폴링. **받은 최대 id** 를 보낸다 */
  after?: string
  /** 더 보기. 목록의 가장 오래된 id */
  before?: string
}
```

### 4-2. `api/notificationsApi.ts`

- `fetchMyNotifications` — `URLSearchParams` 를 `size`/`after`/`before` 로. 값이 없는 키는
  넣지 않는다.
- `parseNotificationsPage` — `totalCount`·`unreadCount` 를 필수 숫자로, `hasMore` 는
  **있으면 boolean, 없으면 `undefined`** 로. 폴링 응답에 없는 칸을 필수로 두면 폴링이 매번
  던진다.
- `parseNotification` 은 **손대지 않는다.** 한 줄의 모양은 안 바뀐다.

### 4-3. `lib/notificationList.ts` (신규)

순수함수 3개. `commentList.ts` 와 같은 자리·같은 이유다.

| 함수 | 하는 일 |
|---|---|
| `mergeNewer(current, incoming)` | 폴링 결과를 **앞에** 붙이고 id 로 중복 제거 |
| `appendOlder(current, incoming)` | 더 보기 결과를 **뒤에** 붙이고 중복 제거 |
| `maxCursor(previous, items)` | 받은 최대 id. **자릿수 먼저, 같으면 사전순** |

🔴 **댓글과 달리 뒤집지 않는다.** 댓글은 최신이 아래라 서버 순서(id 내림차순)를 뒤집지만,
알림함은 최신이 위라 서버 순서가 곧 화면 순서다.

`commentList.ts` 를 `import` 하지 않는 이유: feature 끼리는 배럴로만 닿고
`event-comments/index.ts` 는 이 함수들을 내보내지 않는다. 공용으로 올리려면 남의 feature 를
건드려야 해서, 폴링 훅(`-881`)이 같은 상황에서 내린 판단을 따른다.

### 4-4. 어댑터 3개

- `notificationsAdapterPort.ts` — `list(userId, request, signal?)` 로 시그니처 변경
- `httpNotificationsAdapter.ts` — 인자만 바꿔 통과
- `mockNotificationsAdapter.ts` — `list` 를 커서로. **파서는 그대로 거친다** (코드 규칙 3)
  - `after` → 그보다 큰 id 만, `hasMore` 없이
  - `before` → 그보다 작은 id 를 `size` 만큼, `hasMore` 포함
  - 둘 다 없으면 → 최신 `size` 건 + `hasMore`
  - `totalElements`/`totalPages` 자리에 `totalCount`

### 4-5. `components/NotificationBell.tsx` — 호출부

지금 `runLoad` 하나가 모든 조회를 맡는데, **모드가 셋으로 갈린다.**

| 언제 | 요청 | 목록 처리 |
|---|---|---|
| 마운트 · 패널 열 때 · 읽음 처리 뒤 · 다시 시도 | `{ size: 20 }` | **갈아끼운다** |
| 20초 폴링 | `{ after: cursor }` | **앞에 병합** |
| 더 보기 | `{ before: 가장 오래된 id, size: 20 }` | **뒤에 붙인다** |

- 커서(`cursorRef`)는 **받은 항목에서** `maxCursor` 로 갱신한다. 그려진 목록에서 뽑지 않는다.
- **커서가 아직 없으면(첫 조회 전·알림 0건) 폴링도 `{ size }` 로 부른다.** `after` 에 넣을
  id 가 없다.
- 토스트의 `seenIds`·`primed` 로직은 **그대로 둔다.** 갈아끼우기와 병합 양쪽에서 이미 맞게
  동작한다.
- 읽음 처리 뒤 재조회를 갈아끼우기로 두는 이유: `after` 폴링은 **이미 받아 둔 줄의 `readAt`
  변화를 알려주지 못한다** (댓글의 `deletedIds` 같은 칸이 알림에는 없다). 패널을 열 때마다
  갈아끼우므로 읽음 표시가 한 세션 안에서 어긋난 채 남지 않는다.

### 4-6. `components/NotificationPanel.tsx` — 더 보기 버튼 (D1)

목록 아래에 `더 보기` 를 둔다. **`hasMore` 가 `true` 일 때만 그린다.** 누르면 벨이
`before` 로 과거를 받아 뒤에 붙인다. 불러오는 동안에는 버튼을 잠그고 문구를 바꾼다.

패널은 지금처럼 **스스로 조회하지 않는다** — `hasMore`·`loadingMore`·`onLoadMore` 를
벨에서 받는다.

### 4-7. `index.ts`

`NotificationsQuery` → `ListNotificationsRequest` 로 export 이름 교체.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 타입·린트 | MR 직전 `pnpm --filter fe typecheck` · `lint` **각각 1회** |
| 2. 최초 진입 | `pnpm fe:dev` · 목업 · 로그인 → 벨 배지 4, 패널에 6건, 순서 최신순 |
| 3. 폴링 `after` | 15초 대기 → 새 알림 1건이 **앞에** 꽂히고 **기존 6건이 그대로 남는다** (병합 확인) · 토스트 1회 · 배지 +1 |
| 4. 중복 없음 | 3을 3회 반복 → 같은 id 가 두 줄이 되지 않는다 · 토스트가 재탕되지 않는다 |
| 5. 읽음 | 항목 클릭 → 배지 감소 · 점 사라짐 · 목록이 유지된다 |
| 6. 더 보기 `before` | `PAGE_SIZE` 를 **잠시 3 으로** 낮추고 → 더 보기 버튼 노출 · 과거 3건이 **뒤에** 붙음 · 중복 없음 · 끝에서 버튼이 사라짐 → **20 으로 되돌리고 `git diff` 로 확인** (D2) |
| 7. 오류 경로 | 로그아웃 상태로 패널 → 401 문구 + 다시 시도 |
| 8. CI 재현 | `@app/shared` 빌드 → `fe.build.args` 로 `fe:build` → 번들 `/api/v1` grep |

🔴 **6번은 목업 기준이다.** 목업 시드가 6건 + 도착 3건 = 최대 9건이라 `size=20` 에서는
`hasMore` 가 항상 `false` 여서 버튼이 뜨질 않는다. 시드를 늘리지 않기로 했으므로(D2)
`PAGE_SIZE` 를 잠시 낮춰 확인하고 되돌린다. **실서버 응답 기준 검증은 `-876` 이후로 남는다.**

## 6. 하지 않을 것

- **`parseNotification`(한 줄 파싱) 수정** — 줄의 모양은 안 바뀐다
- **`useNotificationPolling` · `notificationPolling.ts` 수정** — 주기·백오프·가시성은 그대로다
- **`NotificationToasts` 수정** — 받은 것을 그리기만 한다
- **읽음 API(`-877`) 관련 변경** — 이 티켓 밖이다
- **`commentList.ts` 를 공용 자리로 올리는 리팩터링** — 남의 feature 를 건드린다
- **다른 feature 의 offset 페이지네이션** — 알림만 커서로 간다

## 7. 결정된 것 (사용자 확인, 2026-09-22)

### D1. 더 보기(`before`) UI 를 **이번에 만든다**

`NotificationPanel` 아래에 `더 보기` 버튼을 넣어 `before` 경로를 실제로 연결한다.
`hasMore` 가 `true` 일 때만 보인다. 이로써 `NotificationPanel.tsx` 가 변경 대상에 추가된다
(티켓의 "바꿀 곳" 목록보다 한 파일 많다).

> 왜 쪽 번호가 아닌가 — 커서 응답에는 `totalPages` 가 없다. 서버가 답하는 것은
> *"이 id 보다 오래된 N건"* 뿐이라 **3쪽으로 건너뛰는 요청 자체를 만들 수 없다.** 쪽 번호를
> 없애는 것이 이 티켓의 목적이기도 하다 — 알림은 앞에 꽂히는 목록이라 쪽 경계가 밀린다.
> 내 베팅·마일리지·이벤트 목록이 쪽 번호를 유지하는 것은 **그쪽 API 가 offset 이기 때문**이고
> 이번 변경은 그것들을 건드리지 않는다.

### D2. 목업 시드는 **늘리지 않는다**

`hasMore` 를 `size=20` 에서 보려면 21건 이상이 필요한데, 목업에 있는 재료는
**베팅 10건(거절 3건) · 원장 7건**뿐이다. 21건을 채우려면 *"내 기록에 실제로 있는 일만
알린다"* 는 목업 원칙(`-881`)을 깨고 숫자용 더미를 넣어야 한다. 그 원칙은 **남의 일 같은
알림이 쏟아지던 것을 고치면서 세운 것**이라 검증 편의로 되돌리지 않는다.

대신 **검증 때만 `PAGE_SIZE` 를 3 으로 낮춰 `before` 경로를 확인하고 되돌린다.**
되돌린 것을 `git diff` 로 확인하고 결과 문서에 명시한다. 실서버 기준 `before` 검증은
`-876` 이 붙은 뒤로 남는다.

### D3. `-876` 머지를 기다리지 않고 **바로 MR 을 올린다**

티켓은 *"먼저 올리면 현재 page 기반 서버와 어긋난다"* 라고 경고하지만, **BE 에 알림 조회
경로가 아예 없다** (`be/src` 에 컨트롤러 없음). page 기반 서버도 없다는 뜻이라 배포본은 이
변경과 무관하게 이미 404 다 (`fe.build.args` 가 `VITE_NOTIFICATIONS_ADAPTER=http`).
지금 머지해도 나빠지는 것이 없고, `-876` 이 커서로 나오면 그때 맞아떨어진다.

**남는 위험**: 실서버 응답으로는 한 번도 확인하지 못한 채 머지된다. 결과 문서에 명시한다.
