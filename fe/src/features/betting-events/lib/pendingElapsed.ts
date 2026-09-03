// 대기 줄이 짝 없이 남아 있는 시간을 재고 등급을 나눈다. 아무것도 import 하지 않는다.
//
// 등급을 화면이 나누는 이유 — 서버는 staleMinutes 보다 오래된 건만 준다. 그 값을 10(기본)으로
// 요청하면 방금 만든 건이 10분간 아무 화면에도 안 보이고, 1로 요청하면 정상 대기와 실패
// 의심이 한 덩어리로 온다. 그래서 조회는 1로 넓게 받고 구분은 여기서 한다.

/**
 * 실패 가능으로 보는 임계(분).
 *
 * 백엔드 `DEFAULT_STALE_MINUTES` 와 같은 값이다. 그쪽 근거가 "인덱서 폴링 주기와 확정 블록
 * 대기를 넉넉히 넘긴 값" 이라 프론트가 따로 정할 이유가 없다. 로컬은 수 초면 반영되어 이
 * 값이 관대하지만, 환경별로 다른 상수를 프론트에 두면 환경이 바뀔 때 조용히 어긋난다.
 */
export const SUSPECT_MINUTES = 10

/** `waiting` 은 아직 기다릴 만한 것, `suspect` 은 트랜잭션 실패를 의심할 것. */
export type PendingSeverity = 'waiting' | 'suspect'

/**
 * 대기 줄이 만들어진 뒤 흐른 시간(분).
 *
 * 읽을 수 없는 값이면 `null` 이다. 0 으로 떨어뜨리지 않는다 — 그러면 이상한 값이 "방금
 * 만들어진 정상 건" 으로 보인다.
 *
 * 미래 시각이면 0 으로 맞춘다. 서버와 브라우저 시계가 조금 어긋난 것이고, 음수 경과 시간을
 * 화면에 그릴 이유가 없다.
 */
export function elapsedMinutes(createdAt: string, now: Date): number | null {
  const created = new Date(createdAt).getTime()
  if (Number.isNaN(created)) return null

  const elapsed = now.getTime() - created
  return elapsed <= 0 ? 0 : Math.floor(elapsed / 60_000)
}

/** 읽을 수 없는 경과 시간은 `suspect` 다 — 값이 깨진 것 자체가 이상 신호다. */
export function pendingSeverity(minutes: number | null): PendingSeverity {
  if (minutes === null) return 'suspect'
  return minutes >= SUSPECT_MINUTES ? 'suspect' : 'waiting'
}

/** 사람이 읽는 경과 시간. 큰 단위부터 두 자리까지만 보여준다. */
export function formatElapsed(minutes: number | null): string {
  if (minutes === null) return '확인 필요'
  if (minutes < 1) return '1분 미만'
  if (minutes < 60) return `${minutes}분`

  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    const remainder = minutes % 60
    return remainder === 0 ? `${hours}시간` : `${hours}시간 ${remainder}분`
  }

  const days = Math.floor(hours / 24)
  const remainder = hours % 24
  return remainder === 0 ? `${days}일` : `${days}일 ${remainder}시간`
}
