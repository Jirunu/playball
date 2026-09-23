/**
 * 화면에 보이는 **모든 시각**을 만드는 한 자리.
 *
 * 🔴 **타임존은 여기서만 정한다.** 화면마다 `Intl.DateTimeFormat` 을 만들면 옵션이
 * 갈라진다 — 실제로 갈라져 있었다(S15P21A503-433 `XCT-06`). 날짜 포맷터가 12벌이었고
 * 그중 셋만 `Asia/Seoul` 을 고정해서, **같은 이벤트의 마감이 목록과 상세에서 다르게**
 * 보일 수 있었다(`BettingEventCard` 는 브라우저 로컬, `PublicEventDetail` 은 KST).
 *
 * ## 왜 `Asia/Seoul` 고정인가
 *
 * KBO 경기 시각이다. 경기는 한국 시간으로 열리고, 관리자도 한국 시간으로 등록한다 —
 * 등록 폼이 `+09:00` 을 문자열로 붙이고(`raffle-events/api/adminRaffleEventsApi.ts` 의
 * `toOffsetIso`) 화면이 *"한국 시간(KST, +09:00) 기준입니다"* 라고 안내한다.
 * **입력이 KST 인데 표시가 브라우저 로컬이면 관리자가 넣은 시각과 다른 값이 보인다.**
 *
 * 거래 시각(충전·인출·마일리지 적립)도 같은 기준으로 둔다. 한 화면 안에서 경기 시각은
 * KST, 내 충전 시각은 로컬이면 **두 숫자를 나란히 놓고 비교할 수 없다.** 국내 서비스라
 * 두 기준이 갈릴 이유가 없다.
 *
 * ## 날짜 라이브러리를 쓰지 않는다
 *
 * `dayjs`·`date-fns` 없이 `Intl` 로 끝난다. 팀 합의 없이 의존성을 늘리지 않는다.
 */

/**
 * 표시용 포맷터. **인스턴스를 하나만 만든다** — `Intl.DateTimeFormat` 생성은 싸지 않고,
 * 옵션이 한 곳에 있어야 갈라지지 않는다.
 */
const KST_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Seoul',
})

/**
 * 시각 한 개를 표시 문자열로. `2026. 9. 10. 오후 2:30` 꼴이다.
 *
 * **읽을 수 없는 값에 화면을 죽이지 않는다.** `Intl` 은 유효하지 않은 `Date` 에
 * `RangeError` 를 던지므로, 여기서 막지 않으면 시각 하나 때문에 화면이 백지가 된다.
 *
 * @param value ISO 8601 문자열, 또는 이미 만들어 둔 `Date`(조회 시각 등)
 * @param invalidFallback 읽을 수 없을 때 대신 보여줄 문구. 내역 표는 원본 문자열을
 *   그대로 보여주는 쪽을 택해서 이 인자를 쓴다
 */
export function formatDateTime(value: string | Date, invalidFallback = '확인 필요'): string {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? invalidFallback : KST_FORMATTER.format(date)
}

/**
 * 초까지 보여주는 포맷터. `2026. 09. 18. 11:00:00` 꼴이다 (S15P21A503-791).
 *
 * **관리자 화면이 쓴다.** 한 이벤트에는 마감이 두 개다 — 온체인 마감(`closesAt`)과 화면
 * 마감(`displayClosesAt` = `closesAt − CLOSE_MARGIN_SECONDS`). 그 간격이 로컬 15초 ·
 * 운영 45초라 **분까지만 보여주면 두 값이 같아 보이거나 1분 차이로 읽힌다.**
 * 관리자가 `11:00` 으로 만든 이벤트가 `10:59` 로 보이던 것이 그 때문이다.
 *
 * 24시간제다(`hourCycle: 'h23'`). 이 포맷터의 용도는 두 시각을 세로로 놓고 **눈으로 빼는**
 * 것이라, `오전`/`오후` 가 앞에 붙으면 숫자 두 개가 멀어진다.
 *
 * `dateStyle`/`timeStyle` 대신 개별 옵션을 쓴다 — 바로 아래 `formatDeadline` 이 같은
 * 방식이다. 한 파일 안에서 두 방식을 섞지 않는다.
 */
const KST_PRECISE_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Seoul',
})

/**
 * 시각 한 개를 초까지. {@link formatDateTime} 과 같은 규칙으로 **읽을 수 없는 값에 화면을
 * 죽이지 않는다.**
 *
 * `ko-KR` 이 `2026. 09. 18. 11:00:00` 로 내주므로 문자열을 다듬지 않는다 — 두 줄을 세로로
 * 놓았을 때 자릿수가 이미 맞는다.
 *
 * @param value ISO 8601 문자열, 또는 이미 만들어 둔 `Date`
 * @param invalidFallback 읽을 수 없을 때 대신 보여줄 문구
 */
export function formatDateTimeSeconds(value: string | Date, invalidFallback = '확인 필요'): string {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? invalidFallback : KST_PRECISE_FORMATTER.format(date)
}

/**
 * 경기 일시를 짧게. `09.11(금) 18:30` 꼴이다 (S15P21A503-528).
 *
 * 목록 카드가 쓴다. 카드 한 장에 제목·배당·마감까지 들어가는데 `2026. 9. 11. 오후 6:30` 은
 * 그 안에서 너무 길고, 목록에 보이는 경기는 전부 올해라 **연도가 정보를 주지 않는다.**
 *
 * **새 `Intl` 인스턴스를 화면에서 만들지 않는다** — 타임존은 이 파일에서만 정한다.
 * 아래 포맷터도 `Asia/Seoul` 고정이다.
 */
const KST_GAME_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  month: '2-digit',
  day: '2-digit',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Asia/Seoul',
})

/**
 * 기한을 또박또박. `2026년 09월 20일 00시` 꼴이다 (S15P21A503-727).
 *
 * 당첨 안내가 "언제까지 고쳐야 하는가" 를 말할 때 쓴다. `formatDateTime` 의
 * `2026. 9. 20. 오전 12:00` 은 **읽는 사람이 날짜인지 시각인지 한 번 더 생각해야** 하고,
 * 기한처럼 한 번에 박혀야 하는 값에는 약하다.
 *
 * 24시간제다(`hourCycle: 'h23'`). `오전 12시` 같은 표기가 자정인지 정오인지 헷갈리는 것을
 * 피한다. **새 `Intl` 인스턴스를 화면에서 만들지 않는다** — 타임존은 이 파일에서만 정한다.
 */
const KST_DEADLINE_FORMATTER = new Intl.DateTimeFormat('ko-KR', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
  timeZone: 'Asia/Seoul',
})

export function formatDeadline(value: string | Date, invalidFallback = '확인 필요'): string {
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return invalidFallback

  /*
    `ko-KR` 은 `2026. 09. 20. 00시` 로 내주지 그 자체로 `년 월 일` 을 붙여 주지 않는다.
    조각을 받아 직접 잇는다 — 문자열을 정규식으로 주무르면 로케일 데이터가 바뀔 때 조용히
    깨진다.
  */
  const parts = KST_DEADLINE_FORMATTER.formatToParts(date)
  const pick = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? ''

  return `${pick('year')}년 ${pick('month')}월 ${pick('day')}일 ${pick('hour')}시`
}

export function formatGameDateTime(value: string, invalidFallback = '확인 필요'): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return invalidFallback

  /*
    `ko-KR` 은 `09. 11. (금) 18:30` 처럼 점과 공백을 넣는다. 카드에서 한 덩어리로 읽히게
    다듬는다 — 문자열을 손보는 것이라 로케일을 바꾸는 것이 아니다.
  */
  return KST_GAME_FORMATTER.format(date).replace(/\.\s*/g, '.').replace('.(', '(')
}

/**
 * 지금이 **KST 기준 몇 년**인가. `2026` 같은 수를 돌려준다.
 *
 * 시즌 랭킹이 KST 달력 연도(1월 1일 ~ 현재)로 집계되기 때문에 필요하다 — 서버의
 * `SEASON_START_MONTH_DAY` 가 `{ month: 1, day: 1 }` 이다
 * (`be/src/modules/rankings/rankings.period.ts`).
 *
 * 🔴 **`new Date().getFullYear()` 를 쓰면 안 된다.** 그건 브라우저 로컬 연도라, 해가
 * 바뀌는 몇 시간 동안 한국과 어긋난다 — 서버는 이미 2027 시즌을 세는데 화면은 `2026`
 * 이라고 써 붙이게 된다. 타임존은 이 파일에서만 정한다는 규칙도 같은 이유다.
 */
const KST_YEAR_FORMATTER = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  timeZone: 'Asia/Seoul',
})

export function kstYear(now: Date = new Date()): number {
  return Number(KST_YEAR_FORMATTER.format(now))
}

/* ── 마감까지 남은 시간 ── */

/** 이 밑으로 내려가면 남은 시간이 붉어진다. */
const URGENT_MS = 12 * 60 * 60 * 1000

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/**
 * 남은 시간의 세 가지 상태.
 *
 * `unreadable` 을 `closed` 로 합치지 않는다. 읽을 수 없는 시각을 마감으로 말하면
 * **참가할 수 있는 이벤트를 마감으로 표시**하게 된다 — 틀린 쪽으로 단정하는 것이다.
 */
export type RemainingTime =
  /**
   * `duration` 은 **기간만** 담는다 — `4시간 53분`. `베팅 마감까지` 같은 앞말은 붙이지
   * 않는다. 문구는 화면의 몫이고, 여기가 문장을 만들면 다른 자리에서 다르게 쓸 수 없다.
   */
  | { kind: 'remaining'; duration: string; urgent: boolean }
  | { kind: 'closed' }
  | { kind: 'unreadable' }

/**
 * 0인 자리는 생략한다 — `0일 3시간 12분` 이 아니라 `3시간 12분`.
 *
 * 분까지만 센다. 초를 보여주면 1초마다 글자가 바뀌어 목록 전체가 깜빡이는 것처럼 읽힌다.
 * 대신 1분이 채 안 남았을 때 `0분` 이라고 쓰지 않는다 — 아직 걸 수 있는 상태다.
 */
function formatDuration(left: number): string {
  const days = Math.floor(left / DAY_MS)
  const hours = Math.floor((left % DAY_MS) / HOUR_MS)
  const minutes = Math.floor((left % HOUR_MS) / MINUTE_MS)

  if (days === 0 && hours === 0 && minutes === 0) return '1분 미만'

  const parts: string[] = []
  if (days > 0) parts.push(`${days}일`)
  if (hours > 0) parts.push(`${hours}시간`)
  if (minutes > 0) parts.push(`${minutes}분`)

  return parts.join(' ')
}

/**
 * 마감까지 남은 시간 (S15P21A503-528).
 *
 * 목록 카드가 `2026. 10. 2. 오후 5:59` 대신 `3시간 12분` 을 보여주기 위한 계산이다.
 * 절대 시각은 급한지 아닌지를 바로 알려주지 못한다.
 *
 * 🔴 **`features/betting-events/lib/remainingTime.ts` 에 있던 것을 여기로 옮겼다**
 * (S15P21A503-692). 응모 목록도 같은 카운트다운을 쓰게 되면서 그대로 두면 feature 가
 * feature 를 가져온다. 이 함수는 ISO 문자열과 `now` 만 받고 도메인을 모르므로 시각을
 * 다루는 이 파일이 제자리다 — 무엇보다 **12시간 경계와 표기 규칙이 두 벌로 갈라지면 같은
 * 급함이 두 화면에서 다르게 읽힌다.**
 *
 * ⚠️ **어느 시각을 세는지는 부르는 쪽이 고른다.** 베팅은 `displayClosesAt` 이다 —
 * `closesAt` 으로 세면 실제로는 참가할 수 없는 시간까지 남은 것처럼 보여 준다(둘 사이는
 * 막판 베팅을 체인에 밀어 넣는 여유 구간이고, 그 폭은 환경마다 달라 백엔드가 계산한다).
 * 응모는 그 구간이 없어 `closesAt` 그대로다.
 *
 * `now` 를 인자로 받는다. 함수가 직접 `Date.now()` 를 부르면 화면이 언제 다시 그려지는지를
 * 이 파일이 정하게 되고, 카드마다 값이 미세하게 어긋난다.
 */
export function remainingTime(closesAt: string, now: number): RemainingTime {
  const target = new Date(closesAt).getTime()
  if (Number.isNaN(target)) return { kind: 'unreadable' }

  const left = target - now
  if (left <= 0) return { kind: 'closed' }

  return { kind: 'remaining', duration: formatDuration(left), urgent: left < URGENT_MS }
}

/**
 * 지난 시간을 `방금` · `3분 전` 처럼 그린다.
 *
 * 위의 함수들은 절대 시각(`2026. 9. 22. 오후 5:12`)이나 마감 카운트다운이라 여기 맞는 것이
 * 없다. 대화·알림처럼 **줄이 시간순으로 쌓이는 목록**에서는 얼마나 지났는지가 읽기 편하다.
 *
 * 하루가 넘으면 상대 표기가 오히려 불친절해져서(`37시간 전`) 날짜로 바꾼다.
 *
 * 🔴 **`features/event-comments/lib/relativeTime.ts` 에서 옮겨 왔다** (S15P21A503-880).
 * 알림함이 같은 표기를 쓰는데 그 파일은 댓글 feature 내부라 밖에서 부를 수 없었다. 베껴
 * 두면 포맷터가 두 벌이 되어, 이 파일 머리말이 경고하는 `-433` 의 상황(같은 시각이 화면마다
 * 다르게 보임)을 그대로 만든다. 도메인을 모르는 표시 함수라 여기가 제자리다.
 *
 * `now` 를 인자로 받는 이유는 `remainingTime` 과 같다.
 */
export function formatRelativeTime(iso: string, now: number = Date.now()): string {
  const at = new Date(iso).getTime()
  if (Number.isNaN(at)) return ''

  const elapsedSec = Math.floor((now - at) / 1000)
  // 시계가 살짝 어긋나 미래로 계산되는 경우가 있다. "방금" 으로 접는다.
  if (elapsedSec < 60) return '방금'

  const minutes = Math.floor(elapsedSec / 60)
  if (minutes < 60) return `${minutes}분 전`

  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}시간 전`

  return new Date(at).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })
}
