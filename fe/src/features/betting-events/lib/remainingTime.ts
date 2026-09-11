/**
 * 마감까지 남은 시간 (S15P21A503-528).
 *
 * 목록 카드가 `2026. 10. 2. 오후 5:59` 대신 `3시간 12분 남음` 을 보여주기 위한 계산이다.
 * 절대 시각은 급한지 아닌지를 바로 알려주지 못한다.
 *
 * 🔴 **기준은 `displayClosesAt` 이다.** `closesAt` 으로 세면 실제로는 참가할 수 없는
 * 시간까지 남은 것처럼 보여 준다 — 둘 사이는 막판 베팅을 체인에 밀어 넣는 여유 구간이고,
 * 그 폭은 환경마다 달라 백엔드가 계산한다.
 *
 * `now` 를 인자로 받는다. 함수가 직접 `Date.now()` 를 부르면 화면이 언제 다시 그려지는지를
 * 이 파일이 정하게 되고, 카드마다 값이 미세하게 어긋난다.
 */

/** 이 밑으로 내려가면 뱃지가 붉어진다. */
const URGENT_MS = 12 * 60 * 60 * 1000

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/**
 * 뱃지가 그릴 세 가지 상태.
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

export function remainingTime(closesAt: string, now: number): RemainingTime {
  const target = new Date(closesAt).getTime()
  if (Number.isNaN(target)) return { kind: 'unreadable' }

  const left = target - now
  if (left <= 0) return { kind: 'closed' }

  return { kind: 'remaining', duration: formatDuration(left), urgent: left < URGENT_MS }
}
