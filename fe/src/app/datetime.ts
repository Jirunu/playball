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

export function formatGameDateTime(value: string, invalidFallback = '확인 필요'): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return invalidFallback

  /*
    `ko-KR` 은 `09. 11. (금) 18:30` 처럼 점과 공백을 넣는다. 카드에서 한 덩어리로 읽히게
    다듬는다 — 문자열을 손보는 것이라 로케일을 바꾸는 것이 아니다.
  */
  return KST_GAME_FORMATTER.format(date).replace(/\.\s*/g, '.').replace('.(', '(')
}
