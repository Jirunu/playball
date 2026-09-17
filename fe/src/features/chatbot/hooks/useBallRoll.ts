import { useEffect, type RefObject } from 'react'

/**
 * 이동하면 굴러간다.
 *
 * ## 각도를 따로 정하지 않는다
 *
 * 원이 미끄러지지 않고 구르면 **굴러간 거리 = 호의 길이**다. 호도법에서 호의 길이는
 * `반지름 × 각도(라디안)` 이므로, 각도는 `이동거리 ÷ 반지름` 하나로 나온다. 연출마다
 * 회전량을 손으로 맞출 일이 없고, **무엇 때문에 움직였든**(착지 연출·창 크기 변경) 알아서
 * 맞는 만큼 돈다.
 *
 * ## 왜 매 프레임 위치를 읽나
 *
 * 움직이는 주체가 여럿이다 — Web Animations 가 거는 `translate`, 배치가 바뀌며 생기는
 * 이동. 그 값들을 각각 추적하는 대신 **결과만 본다.** `getBoundingClientRect` 는 읽기
 * 전용이라 레이아웃을 다시 계산하지 않는다(쓰기와 섞을 때만 문제가 된다).
 */
export function useBallRoll(
  bodyRef: RefObject<HTMLElement | null>,
  dockRef: RefObject<HTMLElement | null>,
  enabled: boolean,
): void {
  useEffect(() => {
    const body = bodyRef.current
    const dock = dockRef.current
    if (body === null || dock === null) return

    if (!enabled || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      body.style.rotate = ''
      return
    }

    let degrees = 0
    let lastLeft: number | null = null
    let frame = 0

    const tick = () => {
      const box = dock.getBoundingClientRect()

      if (box.width > 0) {
        if (lastLeft !== null) {
          const moved = box.left - lastLeft
          /*
            🔴 **반지름은 그때그때 읽는다.** 착지 연출 중에 공이 224px 에서 76px 로
            줄어드는데, 반지름을 상수로 두면 작아진 뒤 같은 거리를 훨씬 덜 구른다.
          */
          degrees += (moved / (box.width / 2)) * (180 / Math.PI)
          body.style.rotate = `${degrees.toFixed(1)}deg`
        }
        lastLeft = box.left
      }

      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(frame)
      body.style.rotate = ''
    }
  }, [bodyRef, dockRef, enabled])
}
