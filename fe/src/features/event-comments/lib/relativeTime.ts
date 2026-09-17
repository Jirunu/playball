/**
 * 댓글 시각을 "방금" · "2분 전" 처럼 그린다 (S15P21A503-724).
 *
 * `app/datetime.ts` 의 함수들은 절대 시각(`2026-09-17 18:30`)이나 마감 카운트다운이라
 * 여기 맞는 것이 없다. 대화 화면에서는 **얼마나 지났는지**가 읽기 편하다.
 *
 * 하루가 넘으면 상대 표기가 오히려 불친절해져서(`37시간 전`) 날짜로 바꾼다.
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
