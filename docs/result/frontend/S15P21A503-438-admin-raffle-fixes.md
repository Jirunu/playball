# S15P21A503-438 — 관리자 응모 화면의 검증 누락과 목록 상한 처리 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-438](https://ssafy.atlassian.net/browse/S15P21A503-438) `[FE] 관리자 응모 화면의 검증 누락과 목록 상한 처리` |
| 계획서 | [`docs/plan/frontend/S15P21A503-433-fe-full-audit-plan.md`](../../plan/frontend/S15P21A503-433-fe-full-audit-plan.md) §3-2 `RAF-04` · `RAF-05` |
| 브랜치 | `fix/S15P21A503-438-admin-raffle-fixes` (`develop` `4dd737f` 기준) |
| 상위 에픽 | [S15P21A503-102](https://ssafy.atlassian.net/browse/S15P21A503-102) `[DEV] 2.4 추첨이 실행된다.` |

**한 줄 결과** — 등록 폼에 *"마감은 현재보다 뒤"* 검사를 넣고 **백엔드 동작을 잘못 적은
주석을 정정했으며**(`RAF-04`), 관리자 응모 목록에 쪽 이동을 붙여 51번째부터 추첨을 못 하던
상태를 없앴다(`RAF-05`).

---

## 0. 두 가지가 한 티켓인 이유

같은 화면군(`features/raffle-events` 의 관리자 두 화면)이고, 둘 다 **관리자가 정당한 작업을
못 하게 되는** 결함이다. 감사 §5-1 이 `T4` 로 묶은 그대로다.

---

## (a) `RAF-04` — 과거 마감시각

### 1. 서버가 실제로 무엇을 막는가

**먼저 백엔드 함수 전문을 열어 읽었다.** `be/src/modules/raffle-events/raffle-events.service.ts`
의 `assertConsistent`(`:463`)가 보는 것은 **정확히 둘**이다.

| # | 검사 | 실패 시 |
|---|---|---|
| 1 | `values.closesAt.getTime() <= Date.now()` | `details: [{ field: 'closesAt', reasons: ['closesAt must be in the future'] }]` |
| 2 | `values.opensAt.getTime() >= values.closesAt.getTime()` | `details: [{ field: 'opensAt', reasons: ['opensAt must be earlier than closesAt'] }]` |

둘 중 하나라도 걸리면 400 `VALIDATION_FAILED` 다.

> 🔑 **`opensAt` 이 과거인지는 서버가 보지 않는다.** 함수 전체에 `opensAt` 과 `Date.now()`
> 를 비교하는 줄이 없다.

### 2. 판단 — `opensAt` 도 막을 것인가

**막지 않는다.**

| | `closesAt` | `opensAt` |
|---|---|---|
| 서버가 과거를 막는가 | ✅ 막는다 | ❌ 막지 않는다 |
| FE 가 막아야 하는가 | ✅ **막는다** | ❌ **막지 않는다** |

근거는 티켓이 지시한 기준 그대로다 — **서버와 같은 기준으로만 막는다.** `opensAt` 을 FE 가
막으면 서버가 받아 주는 등록을 관리자가 못 하게 된다. *"이미 시작한 상태로 이벤트를 연다"*
는 서버가 허용하는 동작이고, 화면이 그것을 금지할 근거가 없다.

이 판단은 저장소에 이미 두 번 적혀 있던 원칙이기도 하다 —
`lib/raffleStage.ts:26-27` (*"여기서 시각으로 뒤집으면 서버가 받는 응모를 화면만 거부하는
상태가 된다"*)와 정정 전 `validateCreateForm` 주석의 마지막 문장이 같은 말을 한다.
**틀린 것은 그 원칙이 아니라 "백엔드가 막지 않는다" 는 사실 서술이었다.**

`opensAt < closesAt` 검사는 **원래 있었다**(`closes <= opens`). 서버 검사 2와 같다.

### 3. `now` 를 어떻게 받았는가 — 순수함수 성질을 어떻게 지켰는가

`validateCreateForm.ts` 는 **아무것도 import 하지 않는 모듈**이다(파일 머리 주석).
`lib/raffleStage.ts` 의 `resolveRaffleStage(event, now)` 가 이미 같은 문제를 `now: number`
인자로 푼 선례라 **그 모양을 따랐다**.

```ts
export function validateCreateForm(form: CreateFormInput, now: number): CreateFormErrors
```

호출부는 `AdminRaffleCreate.tsx` 하나뿐이고, `handleSubmit` 안에서 `Date.now()` 를 넘긴다
(렌더가 아니라 이벤트 핸들러다).

### 4. 더 어려웠던 문제 — 무엇과 비교할 것인가

**폼의 값은 KST 벽시계고 `now` 는 UTC 밀리초다.** 이 둘을 잇는 데 함정이 있다.

기존 비교(`toComparable`)는 `"YYYY-MM-DDTHH:MM"` 문자열의 **사전순 비교**다. 주석이 그 이유를
🔴 로 못박아 두었다 — *"`Date` 를 거치면 브라우저 타임존이 끼어들어, 같은 입력이 기기마다
다르게 판정될 수 있다"*. 그러니 `now` 도 **같은 자 위에 올려야** 한다.

| 방법 | 판단 |
|---|---|
| `new Date(...)` 로 폼 값을 파싱해 `now` 와 비교 | ❌ 주석이 금지한 바로 그것이다. 브라우저 TZ 가 끼어든다 |
| `Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul' })` 로 now 를 포맷 | 정확하지만 `formatToParts` 조립이 길고, 로케일 출력 형식에 기댄다 |
| **UTC ms 에 +09:00 을 더하고 `toISOString().slice(0, 16)`** (**택함**) | 두 줄. 브라우저 TZ 와 무관하다 |

```ts
const KST_OFFSET_MS = 9 * 60 * 60 * 1000
function toKstComparable(now: number): string {
  return new Date(now + KST_OFFSET_MS).toISOString().slice(0, 16)
}
```

**왜 정확한가** — `toISOString()` 은 항상 UTC 필드를 출력한다(로컬 필드를 읽지 않는다).
UTC 밀리초를 9시간 앞으로 밀어 놓고 UTC 필드를 읽으면 그게 곧 KST 벽시계다.

**왜 +09:00 을 상수로 박아도 되는가** — 한국은 1988년 이후 서머타임이 없다. 그리고 **저장소가
이미 같은 상수를 박고 있다**: `api/adminRaffleEventsApi.ts` 의
`toOffsetIso = (date, time) => \`${date}T${time}:00+09:00\`` 이 등록 요청을 그렇게 만들고,
화면도 관리자에게 *"한국 시간(KST, +09:00) 기준입니다"* 라고 안내한다. 검증만 다른 기준을
쓰면 안내와 어긋난다.

`node` 로 확인: `toKstComparable(0)` → `1970-01-01T09:00`, 길이 16. ✅

### 5. 오류 문구를 어느 칸에 붙였는가

**`closesAtDate`** — 기존 순서 오류와 같은 칸이다. 초점 이동(`firstInvalidField`)이 그 키로
간다. 문구는 `응모 마감은 현재 시각보다 뒤여야 합니다.`

**두 오류를 `else if` 로 뒀다.** 한 필드에 문구는 하나뿐이라 어느 쪽을 먼저 보일지 정해야
했다. 순서 오류를 먼저 둔다 — 마감을 시작 뒤로 미루는 것이 대개 과거도 함께 벗어나는
방향이고, 기존 동작을 그대로 두는 쪽이기도 하다.

> ⚠️ 두 번 왕복하는 입력이 여전히 가능하다. 예: 시작 2030년, 마감 과거 → 마감을 "지금 이후"
> 로만 고치면 이번엔 순서 오류가 뜬다. 서버는 `details` 배열로 둘을 한 번에 주지만, 화면은
> 필드당 문구가 하나라 그렇게 못 한다. 필드당 여러 문구를 담으려면 `CreateFormErrors` 타입을
> 바꿔야 해서 이 티켓 범위 밖으로 뒀다.

### 6. 주석 정정

| | 내용 |
|---|---|
| 전 | ⚠️ **과거 시각을 막지 않는다.** **백엔드가 막지 않고**(등록 시점 기준 검사가 없다), 지난 이벤트를 만들어야 하는 운영 사정이 있을 수 있다. … |
| 후 | ⚠️ **마감만 과거를 막는다. 시작은 막지 않는다.** 서버의 `assertConsistent`(`…:463`)가 보는 것이 정확히 둘이다 — `closesAt` 이 현재 이하면 400, `opensAt` 이 `closesAt` 이상이면 400. **`opensAt` 이 과거인지는 서버가 보지 않는다.** … |

**틀렸던 사실을 지우지 않고 남겼다** — 다음 사람이 같은 결론에 다시 도달하지 않도록:

> ⚠️ 전에 이 자리에 *"백엔드가 막지 않는다"* 고 적혀 있었는데 **`closesAt` 에 대해서는 틀린
> 말이었다.** 서버가 400 `VALIDATION_FAILED` 로 막는데 화면이 통과시켜, 관리자는 어느 칸이
> 틀렸는지 화면에서 안내받지 못했다 (S15P21A503-438).

항목 수를 세는 자리 두 곳(`여섯` → `일곱`)도 함께 고쳤다 — 파일 머리 주석과 함수 JSDoc,
그리고 `AdminRaffleCreate.tsx:96` 의 같은 문장이다. **세 자리가 같은 수를 말해야 한다.**

---

## (b) `RAF-05` — 목록 50건 상한

### 1. `WalletHistory` 패턴을 그대로 가져왔다

새 방식을 만들지 않았다. `point-charge/components/WalletHistory.tsx` 에서 가져온 것:

| 가져온 것 | 출처 |
|---|---|
| `MAX_PAGE_BUTTONS = 5` | `:51` |
| `visiblePages(current, total)` — 끝쪽에서 버튼 수가 줄지 않게 시작점을 당긴다 | `:179-184` |
| `PAGE_BUTTON` · `PAGE_BUTTON_IDLE` · `PAGE_BUTTON_CURRENT` 클래스 문자열 | `:149-154` |
| `‹`/`›` + 번호 버튼, `aria-current="page"`, `aria-label="쪽 이동"` | `:480-521` |

**클래스 문자열은 import 하지 않고 값만 맞췄다.** 같은 파일의 `DANGER_BUTTON` 이 이미 같은
판단을 내려 두었다(*"feature 를 넘어 import 하지 않고 값만 맞춘다"*).

**가져오지 않은 것**: 개수 선택 `<select>`(`PAGE_SIZES`). 이 화면에는 필터가 토글 하나뿐이고,
`WalletHistory` 가 그 줄을 항상 남기는 이유(*"개수 선택이 여기 있어서"*)가 여기엔 없다.
그래서 **쪽이 하나면 `nav` 를 아예 그리지 않는다.**

### 2. 이 화면에만 있는 문제 — 추첨하면 그 줄이 목록에서 빠진다

`WalletHistory` 를 그대로 옮기는 것만으로는 부족한 자리가 하나 있었다.

기본 목록은 `status=CLOSED` 로 거른 **추첨 대상**이다. 추첨을 실행하면 그 이벤트가 `DRAWN`
이 되어 **이 목록에서 사라진다.** 마지막 쪽에 한 건만 남은 상태에서 그것을 돌리면
**그 쪽이 통째로 없어져 빈 화면에 갇힌다** — 쪽 이동을 붙였기 때문에 새로 생기는 경로다.

```ts
setTotalPages(Math.max(1, page.totalPages))

if (page.totalPages > 0 && pageNumber > page.totalPages) {
  setPageNumber(page.totalPages)   // effect 가 다시 돌면서 그 쪽을 읽는다
  return
}
```

`Math.max(1, …)` 은 0건일 때 서버가 `totalPages: 0` 을 주기 때문이다
(`point-withdrawal/model/types.ts` 가 같은 사실을 적어 두었다 — *"0건이면 0 이다"*).

### 3. 그 밖에 건드린 것

| 자리 | 무엇 | 왜 |
|---|---|---|
| effect 의존성 | `[showAll, reloadCount]` → `[showAll, reloadCount, pageNumber]` | 쪽을 바꾸면 다시 읽어야 한다 |
| 전체 보기 토글 | `setPageNumber(1)` 추가 | 거른 목록과 전체 목록은 쪽 수가 다르다. 3쪽에서 토글하면 없는 쪽이 된다 |
| `PAGE_SIZE` | **50 그대로 뒀다** | 티켓은 *"닿을 수 없다"* 를 고치라고 했지 한 쪽 크기를 바꾸라고 하지 않았다 |

---

## 3. 판단이 갈렸던 지점 (요약)

| # | 갈림길 | 택한 것 | 근거 |
|---|---|---|---|
| 1 | `opensAt` 과거도 막을까 | **막지 않는다** | 서버가 안 막는다(§(a)1). 화면이 더 엄격하면 정당한 등록을 못 한다 |
| 2 | `now` 를 어떻게 넘길까 | `now: number` 인자 | `raffleStage.ts` 선례. 모듈의 무-import 성질 유지 |
| 3 | KST 를 어떻게 얻을까 | UTC ms + 9h → `toISOString().slice(0,16)` | `Date` 로컬 필드·`Intl` 없이 두 줄. 요청 조립이 쓰는 `+09:00` 과 같은 상수 |
| 4 | 두 시각 오류의 순서 | 순서 오류 먼저 | 기존 동작 유지. 마감을 미루면 대개 둘 다 풀린다 |
| 5 | 쪽 크기 선택 UI | **안 넣는다** | 이 화면엔 그 줄을 항상 남길 이유가 없다 |
| 6 | 추첨 후 쪽이 사라지는 경우 | 마지막 쪽으로 당긴다 | 쪽 이동을 붙였기 때문에 새로 생긴 경로다 — 내가 만든 것은 내가 치운다 |

---

## 4. 검증 결과

### 4-1. 실행한 것

| # | 확인 | 명령 · 방법 | 결과 |
|---|---|---|---|
| 1 | 서버가 무엇을 막는가 | `raffle-events.service.ts` 의 `assertConsistent` 전문을 읽음 | ✅ `closesAt > now`, `opensAt < closesAt` 둘뿐 |
| 2 | KST 변환이 맞는가 | `node -e` 로 `toKstComparable(0)` · `toKstComparable(Date.now())` | ✅ `1970-01-01T09:00` · 16자 |
| 3 | 폼 값이 KST 벽시계인가 | `toOffsetIso`(`+09:00` 하드코딩) · 화면 안내 문구 확인 | ✅ 일치 |
| 4 | 목업이 쪽을 실제로 나누는가 | `mockRaffleEventsAdapter.ts:483-491` (`slice(start, start+size)`, `Math.ceil`) | ✅ `page`·`totalPages` 를 제대로 준다 |
| 5 | 호출부가 하나뿐인가 | `grep -rn "validateCreateForm" fe/src` | ✅ `AdminRaffleCreate.tsx` 만 |
| 6 | 린트 (fe) | `pnpm --filter fe lint` (oxlint) | ✅ 통과 |
| 7 | 타입체크 (fe) | `pnpm --filter fe typecheck` (`tsc -b`) | ✅ 통과 |

### 4-2. 실행하지 못한 것

**브라우저로 확인하지 않았다.** 다른 세션이 5173 을 쓰고 있어 개발 서버를 띄우지 않았다.
확인이 필요한 것 셋:

| # | 못 한 확인 | 왜 필요한가 |
|---|---|---|
| 1 | 과거 마감시각으로 등록 시도 → 마감 칸에 문구가 뜨고 초점이 그리로 가는지 | 초점 이동은 정적으로 확인할 수 없다 |
| 2 | 응모 이벤트를 51건 이상 만들어 2쪽으로 넘어가는지 | 목업 데이터가 50건을 넘지 않으면 쪽 이동이 아예 안 보인다 |
| 3 | 마지막 쪽의 마지막 건을 추첨했을 때 앞쪽으로 당겨지는지 | §(b)2 의 경로다. **직접 만든 로직이라 확인이 필요하다** |

3번이 가장 확인이 필요하다.

---

## 5. 완료 기준 점검

> **과거 마감시각이 폼에서 필드 단위로 걸린다. 응모 이벤트가 50건을 넘어도 전부 도달할 수 있다.**

| 기준 | 상태 | 근거 |
|---|---|---|
| 과거 마감시각이 필드 단위로 걸린다 | ⚠️ **코드로만 확인** | `errors.closesAtDate` 에 붙어 `firstInvalidField` 가 그 키를 준다. 브라우저 미확인(§4-2 #1) |
| 서버와 같은 기준으로만 막는다 | ✅ | §(a)1·2 |
| 주석이 백엔드 동작을 바르게 서술한다 | ✅ | §(a)6 |
| 50건을 넘어도 전부 도달할 수 있다 | ⚠️ **코드로만 확인** | 쪽 이동이 붙었고 목업이 쪽을 나눈다(§4-1 #4). 브라우저 미확인(§4-2 #2) |

---

## 6. 남은 위험 · 이 티켓 밖으로 둔 것

**한 필드에 문구가 하나뿐이라 두 번 왕복할 수 있다**(§(a)5). 서버는 `details` 로 둘을 한
번에 주는데 화면은 못 받는다. `CreateFormErrors` 타입 변경이 필요해 범위 밖으로 뒀다.

**날짜 포맷이 여전히 브라우저 로컬이다.** `AdminRaffleList` 의 `DATE_FORMATTER` 에
`timeZone` 이 없어, 관리자가 KST 로 입력한 마감을 다른 타임존 기기에서는 다른 시각으로
읽는다. **`S15P21A503-439` 가 그것을 다룬다** — 이 티켓에서 건드리지 않았다.

**목록이 여전히 공개 API 재사용이다.** 관리자 전용 목록 API 가 없어 `status=CLOSED` 필터로
추첨 대상을 고른다. 쪽 이동은 그 위에 붙인 것이라 API 가 생기면 다시 볼 자리다.

**쪽 이동 코드가 두 벌이 됐다**(`WalletHistory` 와 여기). 감사 §4 가 중복을 🟡 로 이미
적어 둔 항목이고, 공용화는 별도 판단이 필요해 하지 않았다.

---

## 7. 바뀐 파일

```
fe/src/features/raffle-events/components/AdminRaffleCreate.tsx |  7 +-
fe/src/features/raffle-events/components/AdminRaffleList.tsx   | 99 ++++++++++++++++++--
fe/src/features/raffle-events/lib/validateCreateForm.ts        | 43 +++++++--
3 files changed, 139 insertions(+), 10 deletions(-)
```

**`features/auth/` 를 건드리지 않았다. 생성물·임시 파일·새 의존성 없음.**
