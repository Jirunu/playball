# [FE] 알림 목록 커서 페이지네이션 전환 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-904](https://ssafy.atlassian.net/browse/S15P21A503-904) |
| 브랜치 | `feature/S15P21A503-904-notification-cursor-pagination` (from `develop` `6e33e2fc`) |
| 계획서 | [`docs/plan/frontend/S15P21A503-904-notification-cursor-pagination.md`](../../plan/frontend/S15P21A503-904-notification-cursor-pagination.md) |
| 상위 에픽 | `S15P21A503-869` |

**한 줄 결과** — 헤더 알림함이 `page`/`size` 대신 `after`/`before` 커서로 서버를 부르고,
폴링은 새 알림을 목록 **앞에** 병합, 새로 만든 더 보기 버튼은 과거를 **뒤에** 붙인다.
중복 없이 동작하는 것을 목업으로 확인했다. **실서버 검증은 `-876` 이후로 남는다.**

---

## §0 개념 정리

이 문서에 계속 나오는 말부터 잡는다.

| 말 | 뜻 |
|---|---|
| **offset 페이지네이션** | `?page=2&size=20` — *"21번째부터 20개"*. **자리를 센다** |
| **커서 페이지네이션** | `?before=1053&size=20` — *"1053번 알림보다 오래된 20개"*. **기준점을 가리킨다** |
| `after` | 미래 방향. 폴링이 쓴다 — *"이것보다 **새** 것"* |
| `before` | 과거 방향. 더 보기가 쓴다 — *"이것보다 **오래된** 것"* |
| `hasMore` | 과거가 더 있는가. 더 보기 버튼의 노출 조건 |
| **커서** | 기준점으로 쓰는 알림 id. 문자열이다 (`BIGINT` 라 숫자로 담으면 정밀도가 깨진다) |

### 왜 자리를 세면 안 되는가

알림은 **새 항목이 목록 앞에 꽂히는** 목록이다. 자리를 세는 동안 앞에 하나가 끼어들면
뒤의 모든 자리가 한 칸씩 밀린다.

```
처음:   [A B C] [D E F]      ← 1쪽 · 2쪽
새 알림 Z 도착
다시:   [Z A B] [C D E]      ← 2쪽을 다시 부르면 C 가 또 온다
```

**C 를 두 번 보게 된다.** 반대로 삭제되면 한 줄이 조용히 사라진다. 커서는 *"C 보다 오래된
것"* 을 묻기 때문에 앞에서 무슨 일이 일어나도 답이 흔들리지 않는다.

댓글(`S15P21A503-723`)이 같은 이유로 먼저 커서로 갔고, 알림도 `-876` 이 같은 모양으로
구현한다. 이 티켓은 **FE 를 그 모양에 맞추는 일**이다.

## §1 구조 — 무엇이 어디에 생겼나

```
fe/src/features/notifications/
├─ model/types.ts                    ✏️  NotificationsPage 재정의
│                                        NotificationsQuery → ListNotificationsRequest
├─ api/notificationsApi.ts           ✏️  쿼리 조립 · 파서
├─ lib/
│  ├─ notificationPolling.ts             (그대로) 폴링 주기
│  └─ notificationList.ts            ✨  신규 — 병합·커서 순수함수 4개
├─ adapters/
│  ├─ notificationsAdapterPort.ts    ✏️  list 시그니처
│  ├─ httpNotificationsAdapter.ts    ✏️  통과만
│  ├─ mockNotificationsAdapter.ts    ✏️  커서 슬라이싱
│  └─ notificationsAdapter.ts            (그대로) env 선택자
├─ components/
│  ├─ NotificationBell.tsx           ✏️  모드 3종 · 병합 · 더 보기 핸들러
│  ├─ NotificationPanel.tsx          ✏️  더 보기 버튼 추가
│  └─ NotificationToasts.tsx             (그대로)
├─ hooks/useNotificationPolling.ts       (그대로) 20초 · 탭 숨김 · 백오프
└─ index.ts                          ✏️  export 이름 교체
```

### 데이터가 흐르는 길

```
NotificationBell (모드를 정한다)
      │  { size } · { after } · { before, size }
      ▼
notificationsAdapter (싱글턴)          ← 화면은 목업인지 http 인지 모른다
      │
      ├─ Http → notificationsApi → apiRequest → 서버
      └─ Mock → 같은 파서를 거친다 (코드 규칙 3)
      │
      ▼  NotificationsPage
NotificationBell
      │  refresh → 갈아끼움 / poll → mergeNewer / 더 보기 → appendOlder
      ▼
NotificationPanel (그리기만 한다)
```

### 조회 모드가 셋이다

| 언제 | 요청 | 응답 | 목록 처리 |
|---|---|---|---|
| 마운트 · 패널 열 때 · 읽음 처리 뒤 · 다시 시도 | `{ size: 20 }` | `items` `totalCount` `unreadCount` `hasMore` | **갈아끼움** |
| 20초 폴링 | `{ after: 커서 }` | `items`(**새 것만**) `totalCount` `unreadCount` | **앞에 병합** |
| 더 보기 | `{ before: 가장 오래된 id, size: 20 }` | `items` `totalCount` `unreadCount` `hasMore` | **뒤에 붙임** |

## §2 코드 — 파일별로 무엇을 왜

### 2-1. `model/types.ts` — 네 칸이 사라졌다

`page` · `size` · `totalElements` · `totalPages` 를 지우고 `totalCount` · `hasMore?` 를 넣었다.

**지워도 되는 것이 확인됐다.** 저장소 전체를 grep 한 결과 이 네 칸을 읽는 곳이
**feature 밖에 하나도 없었다.** `NotificationBell` 조차 `items` 와 `unreadCount` 만 썼다 —
파서가 검사만 하고 아무도 안 보던 값이다.

`hasMore` 가 **선택 필드**인 것이 중요하다. 폴링(`after`) 응답에는 이 칸이 없다.

`NotificationsQuery`(page·size) 는 `ListNotificationsRequest`(size?·after?·before?) 가
됐다. **모드 파라미터를 따로 두지 않았다** — 모드는 `after`/`before` 의 유무가 정한다.
댓글에서 BE 가 `refresh` 파라미터를 없앴고, 화이트리스트 밖 파라미터는 400 이다.

### 2-2. `api/notificationsApi.ts` — 없는 것과 틀린 것을 가른다

```ts
if (value.hasMore !== undefined && typeof value.hasMore !== 'boolean') {
  throw new TypeError('알림 목록 응답 형식이 올바르지 않습니다.')
}
```

🔴 **`hasMore` 를 필수로 두면 20초마다 파싱이 던진다.** 폴링 응답에 그 칸이 없기 때문이다.
그렇다고 아무거나 받지는 않는다 — **없는 것(`undefined`)은 통과, 타입이 틀린 것은 거부**다.

쿼리 조립은 **값이 없는 키를 아예 넣지 않는다.** 빈 문자열로라도 실리면 서버가 다른 모드로
읽는다.

`parseNotification`(한 줄 파싱)은 **손대지 않았다.** 줄의 모양은 안 바뀌었다.

### 2-3. `lib/notificationList.ts` — 신규

| 함수 | 하는 일 |
|---|---|
| `mergeNewer` | 폴링 결과를 앞에 붙이고 id 로 중복 제거 |
| `appendOlder` | 더 보기 결과를 뒤에 붙이고 중복 제거 |
| `maxCursor` | 받은 최대 id (폴링 커서) |
| `oldestCursor` | 가장 오래된 id (더 보기 커서) |

🔴 **사전순 비교가 틀린다.** id 는 `BIGINT` 를 담은 문자열이라 `'9' > '10'` 이 `true` 다.
자릿수를 먼저 보고 같을 때만 사전순으로 비교한다. 댓글(`commentList.ts`)이 이미 겪은 함정을
그대로 가져왔다.

🔴 **댓글과 달리 뒤집지 않는다.** 댓글은 최신이 아래라 서버 순서를 화면에서 뒤집어야 했지만,
알림함은 최신이 위라 서버 순서가 곧 화면 순서다.

**`commentList.ts` 를 import 하지 않은 이유**: feature 끼리는 배럴로만 닿는데
`event-comments/index.ts` 는 이 함수들을 내보내지 않는다. 공용으로 올리려면 남의 feature 를
건드려야 해서, 폴링 훅(`-881`)이 같은 상황에서 내린 판단을 따랐다.

### 2-4. `adapters/mockNotificationsAdapter.ts`

세 모드를 서버와 같은 규약으로 흉내 낸다.

🔴 **`after` 응답에 `hasMore` 를 싣지 않는다.** 서버가 안 주는 칸을 목업이 주면, 그 칸에
기대는 코드가 들어가도 목업에서는 멀쩡히 돌아가 **연동 시점에야 드러난다.**

🔴 **비교를 `bigint` 로 한다.** 문자열끼리 비교하면 커서가 어긋난다.

**시드는 늘리지 않았다** (계획서 D2). 자세한 이유는 §4.

### 2-5. `components/NotificationBell.tsx` — 이 작업의 핵심

**진짜 위험은 타입이 아니라 폴링이었다.**

```ts
// 전 — 어떤 응답이든 통째로 갈아끼움
setItems(page.items)

// 후 — 폴링만 병합
if (isRefresh) { setItems(page.items); setHasMore(page.hasMore === true) }
else           { setItems((current) => mergeNewer(current, page.items)) }
```

커서 규약에서 `after` 응답의 `items` 는 **그 커서보다 새 것뿐**이다. 예전 코드 그대로 두면
**폴링 한 번에 목록이 새 알림 1건짜리로 줄어든다.**

**커서는 받은 것에서만 키운다** (`maxCursor(cursorRef.current, page.items)`). 그려진
목록에서 뽑으면 목록이 갈아끼워질 때 커서가 뒤로 가고, 그러면 이미 본 알림을 다시 받아
**토스트가 재탕된다.**

**커서가 없으면 폴링도 `{ size }` 로 부른다.** 첫 조회 전이거나 알림이 0건이면 `after` 에
넣을 id 자체가 없다.

**읽음 처리 뒤를 갈아끼우는 이유** — `after` 폴링은 이미 받아 둔 줄의 `readAt` 변화를
알려주지 못한다 (댓글의 `deletedIds` 같은 칸이 알림에는 없다). 갈아끼워야 읽음 표시가
서버와 맞는다.

**더 보기는 폴링과 다른 `AbortController` 를 쓴다.** 같은 자리를 공유하면 20초 폴링이
진행 중인 더 보기를 끊어 **버튼을 눌렀는데 아무 일도 안 일어난 것처럼** 보인다. 진입에서
진행 중인지 한 번 더 확인한다 (코드 규칙 8).

**토스트 로직(`seenIds`·`primed`)은 손대지 않았다.** 갈아끼우기와 병합 양쪽에서 이미 맞게
동작한다.

### 2-6. `components/NotificationPanel.tsx` — 더 보기 버튼

`hasMore` 가 참일 때만 그린다. **받은 개수로 추측하지 않는다** — 마지막 묶음이 마침
`PAGE_SIZE` 와 딱 떨어지면 "더 있다" 로 잘못 읽는다. 서버가 아는 것을 쓴다.

패널은 지금처럼 **스스로 조회하지 않는다.** `hasMore`·`loadingMore`·`onLoadMore` 를 벨에서
받는다.

> **쪽 번호가 아닌 이유**: 커서 응답에는 `totalPages` 가 없다. 서버가 답하는 것은 *"이 id
> 보다 오래된 N건"* 뿐이라 3쪽으로 건너뛰는 요청 자체를 만들 수 없다. 내 베팅·마일리지·
> 이벤트 목록이 쪽 번호를 유지하는 것은 **그쪽 API 가 offset 이기 때문**이고 이번 변경은
> 그것들을 건드리지 않았다.

## §3 검증 결과

### 명령

| 명령 | 결과 |
|---|---|
| `pnpm --filter @app/shared build` | ✅ |
| `pnpm --filter fe typecheck` | ✅ 무출력 |
| `pnpm --filter fe lint` (oxlint) | ✅ 무출력 |
| `pnpm --filter fe build` (`fe.build.args` 적용) | ✅ 828.30 kB |
| 번들 표지 `grep -rqF -- '/api/v1' fe/dist/assets` | ✅ |

번들 812K — `-633`·`-747` 의 죽은 번들(221~284KB)이 아니다.

### 화면 (dev 5175 · 목업)

> 이 worktree 는 5173 이 다른 세션에 잡혀 있어 `fe-epic2`(5175) 설정으로 띄웠다.

| # | 확인한 것 | 결과 |
|---|---|---|
| 1 | 최초 진입 `{size:20}` | 배지 4, 목록 6건, 최신순 ✅ |
| 2 | **폴링 병합** | 6건 → **7건**, 새 알림이 맨 앞, 배지 4→5 ✅ |
| 3 | 반복 폴링 중복 | 9건 전부 고유 (`new Set(rows).size === 9`) ✅ |
| 4 | `hasMore=false` 일 때 | 더 보기 버튼 **안 보임** (9건 < 20) ✅ |
| 5 | **더 보기 `before`** | 3건 → **6건**, 과거가 뒤에, 시간순 유지, 중복 0 ✅ |
| 6 | 다 불러온 뒤 | 버튼이 **사라짐** ✅ |

**2번이 이 작업의 핵심 검증이다.** 병합이 깨져 있었다면 6건이 **1건으로 줄었을** 것이다.

5·6번은 계획서 D2 대로 `PAGE_SIZE` 를 잠시 3 으로 낮춰 확인하고 **되돌렸다.**
`git diff` 에 `PAGE_SIZE` 변경이 남아 있지 않음을 확인했다.

## §4 아직 안 끝난 것 / 남은 위험

### 🔴 실서버 응답으로 한 번도 확인하지 못했다

**BE 에 알림 조회 경로가 아직 없다** (`be/src` 에 `notification-log.ts` 뿐, 컨트롤러 없음).
`-876`(목록)·`-877`(읽음) 둘 다 미머지라 검증은 **전부 목업 기준**이다.

목업은 규약을 흉내 낼 뿐이므로, 서버가 다르게 구현하면 어긋날 수 있는 지점:

- `hasMore` 를 `after` 응답에도 싣는 경우 → 파서는 통과하지만 화면이 그 값을 무시한다
- `after` 응답이 개수 상한을 두는 경우 → 오래 자리를 비우면 일부를 놓친다 (목업은 상한 없음)
- `before` 경계 포함 여부 → 목업은 **미포함**(`id < before`)이다. 서버가 포함하면 한 줄이
  겹치는데, `appendOlder` 의 id 중복 제거가 흡수한다

### 티켓 경고와 실제가 달랐다

티켓은 *"`-876` 이 먼저 머지돼야 한다. 먼저 올리면 현재 page 기반 서버와 어긋난다"* 라고
적었지만 **page 기반 서버도 없었다.** 배포본은 이 변경과 무관하게 이미 404 다
(`fe.build.args` 가 `VITE_NOTIFICATIONS_ADAPTER=http`). 지금 머지해도 나빠지는 것이 없어
**바로 MR 을 올리기로 했다** (계획서 D3, 사용자 결정).

### 목업으로 재현 못 한 경로

- **오류·다시 시도 UI** — 목업이 401 을 던지려면 비로그인이어야 하는데, 그 상태에서는 벨
  자체가 마운트되지 않는다. 변경하지 않은 코드라 회귀 위험은 낮다
- **폴링 백오프** — 실패를 만들 방법이 목업에 없다. 훅은 건드리지 않았다
- **`hasMore` 와 함께 오는 실제 20건 묶음** — 목업 최대 9건

### 목업 시드를 늘리지 않았다

`hasMore` 를 `size=20` 에서 보려면 21건 이상이 필요한데, 목업에 있는 재료는
**베팅 10건(거절 3건) · 원장 7건**뿐이다. 채우려면 *"내 기록에 실제로 있는 일만 알린다"* 는
목업 원칙(`-881`)을 깨고 숫자용 더미를 넣어야 한다. 그 원칙은 **남의 일 같은 알림이 쏟아지던
것을 고치면서 세운 것**이라 검증 편의로 되돌리지 않았다.

**대가**: 평소 개발 중에는 더 보기 버튼을 볼 수 없다. 다시 확인해야 하면 `PAGE_SIZE` 를
잠시 낮춘다.

### 로컬 환경 변수 (팀 전달 필요 없음)

`fe/.env` 에 `VITE_NOTIFICATIONS_ADAPTER` 가 빠져 있어 앱이 뜨지 않았다. `-879` 가
`.env.example` 에만 넣고 내 `.env` 에 반영되지 않았던 것이다. 로컬에 추가했다 —
`.env` 는 gitignore 대상이고 `.env.example` 에는 이미 있으므로 **팀에 전달할 변경은 없다.**
