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
 * @returns `visible` 지금 떠 있는가 · `cycle` 지금까지 몇 번 떴는가(문구 고르기용)
 */
export function useTeaser(
  active: boolean,
  /**
   * 주기를 바꿔 끼울 자리 (S15P21A503-741).
   *
   * 놀이 모드는 3초/3초로 더 자주 말을 건다. **기본값이 기존 값이라 부르는 쪽을 고치지
   * 않으면 동작이 한 글자도 바뀌지 않는다** — 다른 화면의 주기를 건드리지 않으려고 인자로
   * 뺐다.
   */
  visibleMs: number = TEASER_VISIBLE_MS,
  hiddenMs: number = TEASER_HIDDEN_MS,
): { visible: boolean; cycle: number } {
  /**
   * 몇 번째로 떴는가 (S15P21A503-741).
   *
   * 🔴 **문구를 바꿔 가며 쓰려면 부르는 쪽이 "이번이 몇 번째인지" 를 알아야 한다.** 그
   * 값을 화면에서 세면 `visible` 이 참이 되는 것을 effect 로 지켜보게 되는데, 그건
   * 타이머로 생긴 일을 effect 로 되받는 것이라 렌더가 한 번 더 돈다. **켜는 그 자리에서**
   * 함께 올린다.
   */
  const [state, setState] = useState({ visible: false, cycle: 0 })

  useEffect(() => {
    if (!active) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return

    let timer = 0

    const flip = (next: boolean) => {
      setState((current) => ({
        visible: next,
        cycle: next ? current.cycle + 1 : current.cycle,
      }))
      timer = window.setTimeout(
        () => {
          flip(!next)
        },
        next ? visibleMs : hiddenMs,
      )
    }

    timer = window.setTimeout(() => {
      flip(true)
    }, TEASER_FIRST_DELAY_MS)

    return () => {
      clearTimeout(timer)
    }
  }, [active, visibleMs, hiddenMs])

  /*
    `active` 가 꺼져도 `visible` 을 되돌리지 않는다. effect 안에서 동기로 `setState` 하면
    렌더가 한 번 더 도는데, 여기서 파생으로 판정하면 그 왕복이 없다. 창이 열리는 순간
    말풍선이 사라져야 하고 그 판단은 `active` 하나로 충분하다.
  */
  return { visible: active && state.visible, cycle: state.cycle }
}
