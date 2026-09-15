import { useEffect, useState } from 'react'

import {
  TEASER_FIRST_DELAY_MS,
  TEASER_GAP_MS,
  TEASER_LIMIT,
  TEASER_LINES,
  TEASER_VISIBLE_MS,
} from '@/features/chatbot/lib/copy'

/**
 * 캐릭터 옆에 뜨는 말풍선. 지금 보여줄 문구를 주고, 없으면 `null` 이다.
 *
 * ## 왜 무한 반복이 아닌가
 *
 * WCAG 2.2.2 는 **자동으로 갱신되는 콘텐츠에 멈출 수단**을 요구한다. 챗봇 말풍선에 일시정지
 * 버튼을 붙이는 것은 과하므로, **횟수를 유한하게** 만들어 그 요구를 비껴간다 — 세 번 뜨고
 * 그만둔다. 접근성 이전에, 영원히 말을 거는 캐릭터는 그냥 거슬린다.
 *
 * 동작 줄이기에서는 한 번도 띄우지 않는다. 저절로 나타났다 사라지는 것 자체가 그 설정이
 * 피하려는 움직임이다.
 *
 * @param active 코너에 있고 · 창이 닫혀 있고 · 아직 한 번도 연 적이 없을 때만 참.
 */
export function useTeaser(active: boolean): string | null {
  const [index, setIndex] = useState(0)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!active || index >= TEASER_LIMIT) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return

    // 첫 문구는 조금 늦게 뜬다. 화면에 들어오자마자 말을 걸면 읽던 것을 방해한다.
    const delay = index === 0 ? TEASER_FIRST_DELAY_MS : TEASER_GAP_MS

    let hide = 0
    const show = window.setTimeout(() => {
      setVisible(true)
      hide = window.setTimeout(() => {
        setVisible(false)
        // 다음 문구로 넘긴다. `index` 가 바뀌면 이 effect 가 다시 돌아 대기부터 시작한다.
        setIndex((current) => current + 1)
      }, TEASER_VISIBLE_MS)
    }, delay)

    return () => {
      clearTimeout(show)
      clearTimeout(hide)
    }
  }, [active, index])

  /*
    `active` 가 꺼져도 `visible` 을 되돌리지 않는다. effect 안에서 동기로 `setState` 하면
    렌더가 한 번 더 돌고, 여기서 **파생으로 판정하면 그 왕복이 아예 없다.** 창이 열리는
    순간 말풍선이 사라져야 하는데 그 판단은 `active` 하나로 충분하다.
  */
  if (!active || !visible) return null
  return TEASER_LINES[index] ?? null
}
