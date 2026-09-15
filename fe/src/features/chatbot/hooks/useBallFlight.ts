import { useLayoutEffect, useRef, type RefObject } from 'react'

import { buildFlightFrames, type Perch } from '@/features/chatbot/lib/flightFrames'
import type { BallPlacement } from '@/features/chatbot/model/types'

/**
 * 내려올 때 지나는 자리. 오른쪽 아래로 흐르되 **한 번은 되튀어 올라가야** "튀어다닌다" 로
 * 읽힌다. 값은 뷰포트 비율이라 화면 크기와 무관하게 같은 그림이 나온다.
 */
const DESCENT_PERCHES: readonly Perch[] = [
  { fx: 0.27, fy: 0.42 },
  { fx: 0.54, fy: 0.34 },
  { fx: 0.35, fy: 0.61 },
  { fx: 0.69, fy: 0.45 },
]

/**
 * 돌아가는 길. **올 때보다 짧다** — 처음 등장은 구경거리지만, 되올릴 때마다 다섯 번씩
 * 튀면 스크롤을 방해한다.
 */
const RETURN_PERCHES: readonly Perch[] = [{ fx: 0.64, fy: 0.5 }]

const HOP_MS = 560

/**
 * 자리를 옮길 때 통통 튀며 날아간다.
 *
 * ## FLIP
 *
 * 요소를 **목적지에 먼저 놓고**(React 가 새 `style` 로 다시 그린다) 거기서부터 출발점까지
 * 되돌린 오프셋을 애니메이션한다. `top`·`left` 를 직접 움직이지 않아 레이아웃이 다시
 * 계산되지 않고, 컴포지터에서 돈다.
 *
 * 출발 위치는 **배치가 바뀌기 전에** 재야 한다. 그래서 측정은 `useBallPlacement` 가 상태를
 * 바꾸는 시점이 아니라, 이 훅이 직전 배치에서 붙잡아 둔 값으로 한다 — `useLayoutEffect` 는
 * DOM 이 이미 새 배치로 바뀐 뒤에 돌기 때문이다.
 *
 * ## 한 번 재생하고 끝낸다
 *
 * "돌아다니다가 자리 잡는다" 는 **끝이 있는 동작**이다. 스크롤에 묶으면 되감을 때마다
 * 되돌아가 영영 자리를 못 잡는다. 일회성이고 5초 미만(2.8초)이라 WCAG 2.2.2 의 예외에
 * 들어가, 멈출 수단을 따로 두지 않아도 된다. 동작 줄이기에서는 연출 없이 바로 놓는다.
 */
export function useBallFlight(
  dockRef: RefObject<HTMLElement | null>,
  squashRef: RefObject<HTMLElement | null>,
  placement: BallPlacement,
  /**
   * 지금 화면을 가리키는 값(경로). **바뀌면 연출하지 않는다.**
   *
   * 🔴 이것이 없으면 **랜딩에서 다른 화면으로 이동할 때 착지 연출이 그 화면에서 돈다** —
   * 랜딩의 `hero` 에서 다른 화면의 `corner` 로 바뀌는 것이 자리 이동과 구분되지 않기
   * 때문이다. 비로그인으로 랜딩을 보다 나가면 공이 아무 화면에서나 통통 튀어 다녔다.
   */
  sceneKey: string,
): void {
  /** 직전 배치에서의 화면상 위치. 첫 렌더에는 없다(= 연출 없이 그 자리에 나타난다). */
  const previous = useRef<{ placement: BallPlacement; box: DOMRect; sceneKey: string } | null>(null)
  const flight = useRef<Animation | null>(null)

  useLayoutEffect(() => {
    const dock = dockRef.current
    if (dock === null) return

    const before = previous.current
    const box = dock.getBoundingClientRect()

    // 다음 전환을 위해 **지금 자리**를 기록해 둔다. 아래에서 일찍 빠져나가도 해야 한다.
    previous.current = { placement, box, sceneKey }

    // 오갈 대상은 hero ↔ corner 뿐이다. hidden 에서 나오고 들어가는 것은 등장·퇴장이라
    // 날아갈 출발점이 없다.
    if (before === null) return
    if (before.sceneKey !== sceneKey) return
    if (before.placement === placement) return
    if (before.placement === 'hidden' || placement === 'hidden') return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    if (box.width === 0 || before.box.width === 0) return

    flight.current?.cancel()

    const {
      dock: dockFrames,
      squash: squashFrames,
      durationMs,
    } = buildFlightFrames({
      from: before.box,
      to: box,
      viewport: { width: innerWidth, height: innerHeight },
      via: placement === 'corner' ? DESCENT_PERCHES : RETURN_PERCHES,
      hopMs: HOP_MS,
    })

    dock.classList.add('mb-flying')
    const animation = dock.animate(dockFrames, { duration: durationMs, easing: 'linear' })
    flight.current = animation

    // 눌림은 같은 길이의 별도 트랙이다. 같은 요소에 두면 이동과 축소가 서로를 덮어쓴다.
    squashRef.current?.animate(squashFrames, { duration: durationMs, easing: 'linear' })

    const land = () => {
      // 그사이 다른 비행이 시작됐으면 이 정리는 남의 상태를 건드린다.
      if (flight.current !== animation) return
      dock.classList.remove('mb-flying')
      flight.current = null
    }
    animation.addEventListener('finish', land)
    animation.addEventListener('cancel', land)
  }, [dockRef, squashRef, placement, sceneKey])

  useLayoutEffect(
    () => () => {
      flight.current?.cancel()
    },
    [],
  )
}
