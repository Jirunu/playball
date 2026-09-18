# [FE] 관리자 카드에 온체인 마감과 베팅 마감 함께 표시 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-791](https://ssafy.atlassian.net/browse/S15P21A503-791) · 작업 · `FE` · Medium |
| **브랜치** | `feature/S15P21A503-791-admin-card-close-times` (base: `develop` @ `158ee180`) |
| **계획서** | [`docs/plan/frontend/S15P21A503-791-admin-card-close-times.md`](../../plan/frontend/S15P21A503-791-admin-card-close-times.md) |
| **담당** | 조은진 |

**한 줄 결과** — 관리자 목록 카드에 **마감 두 개를 초 단위로 나란히** 적었다. 관리자가
`11:00` 으로 만든 이벤트가 화면에 `10:59` 로 보이던 것이 사라졌고, 결과 확정을 언제부터
누를 수 있는지가 **마지막 1분에는 초 카운트다운**으로 보인다. 공개 화면은 한 글자도
바뀌지 않았다.

---

## 0. 먼저 알아야 할 것

### 0-1. 한 이벤트에 마감이 두 개다

| 이름 | 값 | 무엇을 정하나 |
|---|---|---|
| **온체인 마감** `closesAt` | 관리자가 입력한 그 시각 | 컨트랙트와 BE 결산 가드가 보는 값. **결과 확정이 언제부터 되는가** |
| **화면 마감** `displayClosesAt` | `closesAt − CLOSE_MARGIN_SECONDS` | 베팅 접수가 언제 닫히는가 |

여유 구간(`CLOSE_MARGIN_SECONDS`)은 **로컬 15초 · 운영 45초**다. 환경마다 값이 다르고
기본값이 없는 필수 환경변수다. 막판 베팅이 배치로 체인에 도착하기 전에 `closesAt` 이
지나면 컨트랙트가 그 건들을 통째로 거절하므로, 접수를 먼저 닫아 밀어 넣을 시간을 번다.

### 0-2. 그래서 화면에 `10:59` 가 찍혔다

카드의 마감 줄은 `displayClosesAt` 하나만, 그것도 **분까지만** 보여줬다. `Intl` 은 초를
버릴 때 내림한다.

```
관리자가 넣은 값    closesAt        = 2026-09-18 11:00:00
백엔드가 빼서 준 값  displayClosesAt = 2026-09-18 10:59:45   (로컬 15초)
카드에 뜨던 글자                     2026. 9. 18. 오전 10:59
```

15초(운영 45초) 차이가 **1분 차이로 읽히고**, 화면 어디에도 `11:00` 이 없어서 관리자가
자기 입력을 확인할 방법이 없었다.

### 0-3. 두 값은 이미 응답에 있었다

`closesAt` · `displayClosesAt` 둘 다 관리자 목록 응답에 오고 FE 파서도 둘 다 싣고 있었다
([`adminBettingEventsApi.ts:201`](../../../fe/src/features/betting-events/api/adminBettingEventsApi.ts)).
**BE 변경은 없다.** 이 티켓은 이미 와 있는 값을 그리기만 한다.

---

## 1. 구조 — 무엇이 어디에 생겼나

```
fe/src/
├─ app/datetime.ts                                   ← 시각 표기의 유일한 자리
│   ├─ formatDateTimeSeconds()   (신규)  2026. 09. 18. 11:00:00
│   └─ secondsUntil()            (신규)  남은 초 또는 null
│
└─ features/betting-events/components/
    ├─ BettingEventCard.tsx                          ← 공개·관리자 공용 카드
    │   ├─ showCloseTimes prop   (신규, 기본 false)
    │   └─ <CloseTimes>          (신규 서브컴포넌트) ← 두 줄을 그린다
    │
    └─ AdminBettingEventCard.tsx                     ← 감싸는 쪽
        └─ <BettingEventCard … showCloseTimes />     ← 켜는 곳은 여기 하나뿐
```

**판정과 그리기를 나눴다.** 카드는 "관리자인지" 를 묻지 않고 받은 대로 그린다. 같은 파일의
`hot` prop 이 이미 그 규칙(*"판정은 목록이 한다"*)을 쓰고 있어 그대로 따랐다. 공개
목록(`PublicEventList`)은 이 prop 을 넘기지 않으므로 **기본값 꺼짐**으로 전과 동일하다.

### 화면이 이렇게 된다

```
┌─ 관리자 카드 ───────────────────────────────────────────────────────┐
│  (제목 · 경기장 · 경기 일시 · 비율 바)                                │
│  참여 12명                                                           │ ← 마감 줄은 안 그린다
│  ──────────────────────────────────────────────────────────────     │
│  온체인 마감 (결산 기준 · 결과 확정 가능 시각)  11:00:00 (12초 후)     │
│  베팅 마감 (접수 마감)                          10:59:45              │
└─────────────────────────────────────────────────────────────────────┘
   [ 결과 확정 ] [ 이벤트 취소 ]

┌─ 공개 카드 (변경 없음) ─────────────────────────────────────────────┐
│  참여 12명                          베팅 마감까지 3시간 12분          │
└─────────────────────────────────────────────────────────────────────┘
```

---

## 2. 코드 — 파일별로 무엇을 왜

### 2-1. `fe/src/app/datetime.ts` — 함수 둘을 더했다

이 파일은 머리말에서 **"타임존은 여기서만 정한다"**, **"새 `Intl` 인스턴스를 화면에서
만들지 않는다"** 를 못 박는다. 포맷터가 12벌로 갈라져 같은 마감이 목록과 상세에서 다르게
보였던 사고(S15P21A503-433 `XCT-06`)의 결론이다. 그래서 카드 안에서 `Intl` 을 만들지 않고
여기에 더했다.

**`formatDateTimeSeconds(value, invalidFallback)`** — `2026. 09. 18. 11:00:00`

- **24시간제(`hourCycle: 'h23'`)다.** 이 포맷터의 용도는 두 시각을 세로로 놓고 **눈으로
  빼는** 것이라, `오전`/`오후` 가 앞에 붙으면 숫자 두 개가 멀어진다.
- `dateStyle`/`timeStyle` 대신 개별 옵션을 쓴다 — 바로 옆 `formatDeadline` 이 같은 방식이다.
  한 파일 안에서 두 방식을 섞지 않는다.
- 읽을 수 없는 값에 화면을 죽이지 않는다(`확인 필요`). 기존 세 포맷터와 같은 규칙이다.

**`secondsUntil(value, now): number | null`** — 남은 **초**, 지났으면 `null`

- 기존 `remainingTime` 을 쓸 수 없었다. 그쪽은 **분 단위**이고(`1분 미만` 이 최소 단위),
  주석이 *"초를 보여주면 1초마다 글자가 바뀌어 목록 전체가 깜빡이는 것처럼 읽힌다"* 며 그
  결정을 못 박아 뒀다. **그 판단은 공개 목록 카드의 것이라 뒤집지 않았다.**
- 우리가 세려는 구간은 15~45초라 **분으로는 아예 표현되지 않는다.**
- 올림이다. 0.4초 남았을 때 `0초 후` 라고 쓰면 이미 된 것처럼 읽힌다.
- **언제 보여줄지는 부르는 쪽이 정한다.** 다섯 시간 뒤 마감까지 초로 세어 내려가면 그 자체가
  소음이다.

### 2-2. `BettingEventCard.tsx` — 선택적 prop 하나와 서브컴포넌트 하나

**`showCloseTimes?: boolean` (기본 `false`)**

켜지면 `<CloseTimes>` 두 줄이 붙고, **기존 마감 줄(`timingLine`)은 그리지 않는다.**

```tsx
{showCloseTimes ? null : (
  <p className={…}>{timingLine(event, now)}</p>
)}
…
{showCloseTimes ? <CloseTimes event={event} now={now} /> : null}
```

한 카드가 같은 마감을 **덜 정밀하게 한 번 더** 말할 이유가 없어서다 — 두 줄이 카드 안으로
들어오자 `베팅 마감 … 오후 2:42` 와 `베팅 마감 (접수 마감) … 14:42:02` 가 같은 값을 두 번
말하는 것으로 읽혔다.

> ⚠️ **같이 사라지는 것이 있다.** 참여 가능한 이벤트의 남은 시간(`베팅 마감까지 3시간
> 12분`)과 12시간 미만일 때의 붉은 글자다. 관리자 카드는 마감을 아래 두 줄로만 말하기로
> 했다 — 상태마다 있다 없다 하면 "왜 지금은 없지" 를 설명할 자리가 없다. 관리자가 그
> 시각(접수 마감)에 할 일이 없다는 것도 근거다.

**`<CloseTimes>` 서브컴포넌트**

같은 파일의 `TitleWithHomeBadge` · `OptionSplit` · `MinorityBubble` 과 같은 관용구다.

| | |
|---|---|
| 마크업 | `<dl>` — 라벨·값 쌍이다. `tabular-nums` 로 두 줄의 자릿수를 세로로 맞춘다 (맞지 않으면 15초 차이를 눈으로 뺄 수 없다) |
| 구분 | 카드 본문과 `border-t` 로 가른다. 마감 줄과 붙어 있으면 네 줄이 한 덩어리로 읽힌다 |
| 색 | `text-n-400` 보조 정보. 관리자가 먼저 볼 것은 여전히 제목과 버튼이다 |
| 조건 | **상태로 가르지 않는다.** `SETTLED`·`CANCELLED` 에서도 보여준다 — 끝난 이벤트의 마감 시각도 관리자에게는 기록이고, 조건이 없어야 목록 전체에서 카드 높이가 같다 |

**카운트다운은 온체인 마감 줄에만 붙는다.**

```tsx
const COUNTDOWN_FROM_SECONDS = 60

const secondsLeft = secondsUntil(event.closesAt, now)
const countdown =
  secondsLeft !== null && secondsLeft <= COUNTDOWN_FROM_SECONDS ? ` (${secondsLeft}초 후)` : ''
```

| `closesAt` 까지 | 표시 |
|---|---|
| 61초 이상 | 절대 시각만 |
| 60초 ~ 1초 | `(60초 후)` → `(1초 후)` |
| 이미 지남 · 깨진 값 | 붙지 않음 |

- **60초인 이유** — 운영 여유 구간이 45초라 1분이면 그 구간을 통째로 덮는다. 이보다 멀면
  절대 시각으로 충분하고, 다섯 시간 뒤 마감까지 초를 세면 목록의 모든 카드가 1초마다
  바뀐다.
- **접수 마감 줄에는 안 붙인다.** 관리자가 이 카드에서 기다리는 것은 결과 확정을 누를 수
  있는 때 하나다.
- **절대 시각과 남은 초는 답하는 질문이 다르다** — `11:00:00` 은 "기준이 언제냐",
  `(12초 후)` 는 "지금 기다려야 하냐". 중복이 아니다.
- 카드가 이미 1초마다 `now` 를 받고 있어 **별도 타이머를 만들지 않았다**
  ([`AdminEventList.tsx:37`](../../../fe/src/features/betting-events/components/AdminEventList.tsx)).

### 2-3. `AdminBettingEventCard.tsx` — 켜기만 한다

```tsx
<BettingEventCard event={event} now={now} showCloseTimes />
```

시각을 이 파일에서 포맷하지 않으므로 `formatDateTimeSeconds` import 도 필요 없다.
그리는 것은 카드가 하고, **관리자 화면에서만 켠다는 판정은 여기서** 한다.

### 2-4. 문서

**고치지 않았다.** 새 토큰도 새 규칙도 없고, `datetime.ts` 와 `showCloseTimes` 의 주석이
이 변경의 근거를 담는다.

---

## 3. 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| 1 | `pnpm typecheck` | ✅ 통과 (be · fe · contracts · shared) |
| 2 | `pnpm lint` | ✅ 통과 (oxlint · eslint) |
| 3 | `pnpm fe:build` | ✅ 통과 (463 modules, 732ms) |
| 4 | 공개 화면 불변 | ✅ `grep -rn "showCloseTimes" fe/src` → **켜는 곳은 `AdminBettingEventCard` 한 줄뿐.** prop 기본값이 꺼짐이므로 `PublicEventList` 는 전과 동일하다 |
| 5 | 두 값이 초까지 갈린다 | ✅ 로컬 `/admin/events` 에서 `14:14:00` / `14:13:45` 확인 (로컬 마진 15초) |
| 6 | 라벨 부가 설명 · 초 카운트다운 | ✅ 담당자가 로컬 화면에서 확인 (2026-09-18) |

### 🔴 로컬 확인에 앞서 DB 를 초기화해야 했다

검증 5번을 하려는데 **관리자가 만든 이벤트가 목록에 아예 안 나타났다.** 원인은 이 티켓과
무관했다 — 로컬 체인을 재배포(`31337.json` `deployedAt` 15:52)하면서 **DB 를 안 밀어서**,
새 체인이 1부터 다시 세는 `eventId` 가 옛 행의 `chainEventId` 와 겹쳐 인덱서가 결합하지
못하고 있었다. `metadataHash` 까지 겹쳐 두 겹으로 막혀 있었다.

[`docs/adr/0018-redeploy-full-reset.md`](../../adr/0018-redeploy-full-reset.md) 가 정한
전면 초기화 절차대로 `prisma migrate reset` + `pnpm seed` 로 풀었다. **재배포는 체인과 DB 를
함께 미는 일이다.**

> 눈으로 하는 확인은 `VITE_BETTING_EVENTS_ADAPTER=http` 에서 해야 한다. 목업 어댑터는 씨앗
> 값을 그대로 내려주므로 두 값의 실제 간격을 보여주지 못한다 (현재 로컬 `fe/.env` 는 이미
> `http` 다).

**완료 기준 두 줄은 모두 채웠다** — ① 관리자 목록 카드에 두 마감이 초 단위로 구분되어
보인다 ② 공개 목록·상세 카드의 표시는 그대로다.

---

## 4. 아직 안 끝난 것 / 남은 위험

### 4-1. 라벨이 길어 좁은 화면에서 줄이 접힌다

`온체인 마감 (결산 기준 · 결과 확정 가능 시각)` 은 길다. `flex-wrap` 이라 좁은 폭에서는
값이 아랫줄로 내려간다. 관리자 화면이라 크게 문제 삼지 않았지만, 거슬리면 `결산 기준 ·` 를
빼면 된다.

### 4-2. 🔴 결과 확정 버튼은 여전히 여유 구간 동안 미리 뜬다 — 별건

이 작업 중에 드러났다. 릴레이어 잡 `closeExpiredEvents` 가 `closesAt − margin` 에 **DB 의
`status` 를 `CLOSED` 로 UPDATE** 하고, FE `canSettleBettingEvent` 가 그 `status` 로 버튼을
연다. 그래서 15초(운영 45초) 동안 버튼이 떠 있고 누르면 `409 EVENT_NOT_CLOSED` 다.

[S15P21A503-789](https://ssafy.atlassian.net/browse/S15P21A503-789) 가 조회 시점 파생 기준을
`closesAt` 으로 바꿨지만 **저장값이 먼저 닫히면 파생이 적용될 기회가 없다**
(`deriveStatus` 는 `OPEN` 을 닫기만 한다).

**이 티켓에서 고치지 않았다** — 서버 판정 변경이고 BE 작업이라
[S15P21A503-806](https://ssafy.atlassian.net/browse/S15P21A503-806) 으로 분리했다. 원인 분석과
대안 비교는 계획서 §8 에 있다.

> 실사용 영향은 크지 않다. `closesAt = startsAt − 30분` 이고 결산은 경기가 끝난 뒤라,
> 관리자가 확정을 누르는 시점은 `closesAt` 으로부터 **세 시간 반쯤 뒤**다. 이번에 드러난
> 것도 마감을 1분 뒤로 잡고 경계에 일부러 서 있었기 때문이다.

이번 티켓의 카운트다운이 **그 사이를 메우는 인지 장치**다. 버튼 타이밍을 고치지는 못하지만,
결과 확정 기준 시각이 언제인지를 관리자가 초 단위로 읽을 수 있다.

### 4-3. 발견했지만 손대지 않은 문서 어긋남 셋

| 문서 | 적힌 것 | 실제 |
|---|---|---|
| `be/src/relayer/README.md` | 폴링 주기 "기본값 1초" | `env.schema.ts:244` → `3000`ms |
| `be/src/relayer/README.md` | 배치 상태 머신에 `CONFIRMED` | `TX_BATCH_STATUSES = ['BUILDING','SUBMITTED','FAILED']` (423에서 삭제) |
| `docs/ARCHITECTURE.md:336` | "로컬 15 / **Sepolia 60**" | Amoy **45** (`infra/PROD-SETUP.md:143`) |

같은 README 의 환불 서술 정정은 이미
[S15P21A503-464](https://ssafy.atlassian.net/browse/S15P21A503-464) 로 백로그에 있다. 셋을
거기에 묶는 것을 제안한다.
