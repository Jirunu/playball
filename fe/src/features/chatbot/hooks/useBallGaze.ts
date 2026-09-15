import { useEffect, type RefObject } from 'react'

/**
 * 눈이 커서를 따라가고 가끔 깜빡인다.
 *
 * ## 왜 state 를 쓰지 않나
 *
 * 포인터가 움직일 때마다 `setState` 하면 **마우스를 한 번 흔드는 동안 컴포넌트가 수십 번
 * 다시 그려진다.** 여기서 바뀌는 것은 눈 두 개의 위치뿐이라 DOM 을 직접 만진다 — React 가
 * 관리하는 트리 구조는 건드리지 않고 `style` 만 쓴다.
 *
 * `pointermove` 하나로 마우스·펜·터치를 모두 받는다. 터치는 누르는 동안만 오는데, 그래서
 * 손을 뗀 자리를 눈이 계속 보고 있게 된다 — 모바일에서는 거의 티가 나지 않아 그대로 둔다.
 */
export function useBallGaze(eyesRef: RefObject<HTMLElement | null>, enabled: boolean): void {
  useEffect(() => {
    const eyes = eyesRef.current
    if (eyes === null) return

    if (!enabled || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      eyes.style.translate = ''
      return
    }

    let queued = false
    let pointerX = 0
    let pointerY = 0

    const apply = () => {
      queued = false
      const box = eyes.getBoundingClientRect()
      if (box.width === 0) return

      const centerX = box.left + box.width / 2
      // 눈은 공 한가운데가 아니라 조금 아래에 있다. 그 자리를 기준으로 각도를 잰다.
      const centerY = box.top + box.height * 0.52
      const dx = pointerX - centerX
      const dy = pointerY - centerY
      const distance = Math.hypot(dx, dy) || 1

      /*
        멀수록 더 보지만 한계가 있다. 최대 이동은 **공 지름의 2.2%** — 이보다 크면 검은
        타원이 흰 몸통 밖으로 비어져 나온다. 세로를 0.8 배로 줄인 것은 눈이 세로로 길어
        같은 거리를 움직이면 위아래로 더 많이 빠져나오기 때문이다.
      */
      const reach = Math.min(1, distance / 400) * (box.width * 0.022)
      const x = ((dx / distance) * reach).toFixed(2)
      const y = ((dy / distance) * reach * 0.8).toFixed(2)
      eyes.style.translate = `${x}px ${y}px`
    }

    const onPointerMove = (event: PointerEvent) => {
      pointerX = event.clientX
      pointerY = event.clientY
      if (queued) return
      queued = true
      // 프레임당 한 번으로 묶는다. 포인터 이벤트는 프레임보다 자주 온다.
      requestAnimationFrame(apply)
    }

    addEventListener('pointermove', onPointerMove, { passive: true })

    /*
      깜빡임은 **불규칙해야 살아 있어 보인다.** 일정 간격이면 기계로 읽힌다. 그래서
      `setInterval` 이 아니라 매번 다음 시각을 새로 잡는 재귀 타이머다.
    */
    let blinkTimer = 0
    let openTimer = 0

    const scheduleBlink = () => {
      blinkTimer = window.setTimeout(
        () => {
          eyes.style.scale = '1 0.08'
          openTimer = window.setTimeout(() => {
            eyes.style.scale = ''
            scheduleBlink()
          }, 85)
        },
        2600 + Math.random() * 4200,
      )
    }
    scheduleBlink()

    return () => {
      removeEventListener('pointermove', onPointerMove)
      clearTimeout(blinkTimer)
      clearTimeout(openTimer)
      eyes.style.translate = ''
      eyes.style.scale = ''
    }
  }, [eyesRef, enabled])
}
