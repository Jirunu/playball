import type { FormResult } from '../model/types'

/**
 * 최근 폼 — **왼쪽이 오래된 경기, 오른쪽이 최신**이다.
 *
 * ## 🔴 점에서 **기울어진 칸**으로
 *
 * 처음엔 초록 막대, 다음엔 동그란 점이었다. 둘 다 "센 개수" 로만 읽히고 **흐름**으로는
 * 읽히지 않았다. 기울어진 칸을 잇대어 놓으면 게임의 기력 막대처럼 **한 줄기**로 보여,
 * 개수가 아니라 *"요즘 어떤 상태인가"* 가 먼저 전달된다.
 *
 * 기울임(`skewX`)이 핵심이다. 반듯한 사각형은 아무리 붙여도 서로 남남인 칸들이지만,
 * 같은 각도로 누우면 하나의 띠를 조각낸 것으로 보인다.
 *
 * ## 순서를 뒤집었다
 *
 * 서버는 최신순으로 준다. 점이던 때는 **최신이 왼쪽**이었는데, 띠가 되고 나니 그 방향이
 * 어색하다 — 가로로 이어진 것은 왼쪽에서 오른쪽으로 읽히므로 **오른쪽 끝이 지금**이어야
 * 시간이 흐르는 것으로 보인다. 그래서 그릴 때 한 번 뒤집는다.
 *
 * ## 색만으로 전달하지 않는다
 *
 * 적중은 **차 있고** 미적중은 비어 있다. 채움/비움은 색과 무관한 차이라 색을 못 보는
 * 사람도 읽힌다. 같은 내용을 `sr-only` 로 한 번 더 둔다.
 *
 * 🔴 발광을 걸지 않는다. 한 줄에 다섯 개가 늘어서는 작은 칸이라, 빛을 주면 서로 번져 칸
 * 경계가 뭉개진다 — 세어야 할 것을 못 세게 만든다.
 *
 * 길이는 0~5 로 가변이라 **다섯 개를 가정하지 않는다** — 정산이 세 건뿐인 사람은 칸이 셋이다.
 */
export function RecentForm({ form }: { form: FormResult[] }) {
  if (form.length === 0) return <span className="text-body-sm text-n-300">기록 없음</span>

  const hits = form.filter((result) => result === 'HIT').length

  return (
    <span className="inline-flex items-center">
      <span aria-hidden="true" className="flex items-center gap-1">
        {[...form].reverse().map((result, index) => (
          <span
            key={index}
            className={`h-4 w-3.5 -skew-x-12 rounded-xs ${
              result === 'HIT' ? 'bg-success' : 'bg-n-100'
            }`}
          />
        ))}
      </span>
      <span className="sr-only">
        최근 {form.length}경기 중 {hits}경기 적중
      </span>
    </span>
  )
}
