import { useEffect, useState } from 'react'

import {
  TEASER_FIRST_DELAY_MS,
  TEASER_HIDDEN_MS,
  TEASER_VISIBLE_MS,
} from '@/features/chatbot/lib/copy'

/**
 * 말풍선을 지금 보여줄 때인가.
 *
 * ## 문구가 아니라 참·거짓을 준다
 *
 * 부르는 쪽이 말풍선을 **계속 그려 두고 이 값으로 투명도만 바꾸게** 하려는 것이다. 감출 때
 * React 가 요소를 지우면 사라지는 장면이 없어 툭 끊긴다 — CSS 전환은 **남아 있는 요소**에만
 * 걸린다.
 *
 * ## 5초 주기로 오간다
 *
 * `setInterval` 이 아니라 매번 다음 시각을 새로 잡는다. 보이는 시간과 쉬는 시간이 다를 수
 * 있어서 한 간격으로는 표현되지 않는다.
 *
 * 동작 줄이기에서는 한 번도 띄우지 않는다. 저절로 나타났다 사라지는 것 자체가 그 설정이
 * 피하려는 움직임이다.
 *
 * @param active 코너에 있고 · 창이 닫혀 있고 · 아직 한 번도 연 적이 없을 때만 참.
 */
export function useTeaser(active: boolean): boolean {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (!active) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return

    let timer = 0

    const flip = (next: boolean) => {
      setVisible(next)
      timer = window.setTimeout(
        () => {
          flip(!next)
        },
        next ? TEASER_VISIBLE_MS : TEASER_HIDDEN_MS,
      )
    }

    timer = window.setTimeout(() => {
      flip(true)
    }, TEASER_FIRST_DELAY_MS)

    return () => {
      clearTimeout(timer)
    }
  }, [active])

  /*
    `active` 가 꺼져도 `visible` 을 되돌리지 않는다. effect 안에서 동기로 `setState` 하면
    렌더가 한 번 더 도는데, 여기서 파생으로 판정하면 그 왕복이 없다. 창이 열리는 순간
    말풍선이 사라져야 하고 그 판단은 `active` 하나로 충분하다.
  */
  return active && visible
}
