import { useEffect } from 'react'

/**
 * 비로그인 진입 시 말풍선까지 저절로 내려가는 안내 (S15P21A503-739).
 *
 * ## 🔴 재생 모드를 바꾸지 않는다 — 스크롤만 움직인다
 *
 * 티켓 본문은 *"시간 기반으로 자동 재생하고, 끝나면 스크롤 구동으로 되돌린다"* 로 적혀
 * 있고 그 전환에서 화면이 튀는 것을 가장 큰 위험으로 잡았다. **그 전환을 만들지 않았다.**
 *
 * 히어로는 `view-timeline: --pb-cinema` 에 묶여 있어 **재생 위치가 곧 스크롤 위치**다.
 *
 * ```text
 * scrollY = 히어로 top                  → 진행률 0  (투수 그립)
 * scrollY = 히어로 bottom − 뷰포트 높이 → 진행률 1  (타격 버스트)
 * ```
 *
 * 그래서 **페이지를 내리면 히어로는 그 결과로 재생된다.** 자동 스크롤이 끝난 순간
 * `scrollY` 는 목표 지점이고 애니메이션은 이미 그 위치의 상태다 — 갈아탈 것이 없고,
 * 사용자가 바로 위로 올리면 그대로 되감긴다.
 *
 * ⚠️ 다음 사람이 티켓만 보고 "모드 전환이 빠졌다" 고 읽지 않도록 여기 적어 둔다.
 *
 * ## 흐름
 *
 * ```text
 * 진입 ── 1.2초 가만히 ── rAF 로 3.5초에 걸쳐 목표까지 ── 도착. 그 뒤로는 아무것도 안 한다
 * ```
 *
 * @param enabled 비로그인 랜딩일 때만 참
 * @param targetId 화면에 들어와야 하는 요소의 DOM id (말풍선 블록)
 */

/**
 * 가만히 있는 시간. 진입하자마자 끌려가면 무슨 일이 난 건지 알 수 없다.
 *
 * 1.2초로 시작했다가 **0.5초로 줄였다** (사용자 확인, 2026-09-18). 첫 화면이 투구 정지
 * 프레임 한 장뿐이라 더 붙잡고 있을 것이 없었다.
 */
const STILL_MS = 500
/** 목표까지 걸리는 시간. 680vh(6.8화면)를 3.5초 — 한 화면당 0.5초 꼴이다. */
const SCROLL_MS = 3500
/**
 * 여기보다 더 내려가 있으면 시작하지 않는다.
 *
 * 브라우저가 스크롤 위치를 복원했거나 사용자가 이미 굴린 상태에서 0 부터 다시 끌고 가면
 * **위로 튀었다가 내려가는** 꼴이 된다.
 */
const START_TOLERANCE_PX = 4

export function useAutoIntro(enabled: boolean, targetId: string): void {
  useEffect(() => {
    if (!enabled) return
    /*
      동작 줄이기: 하지 않는다 (WCAG 2.3.3 · 2.2.2). 저절로 움직이는 페이지는 그 설정이
      피하려는 것 자체다. 히어로는 그대로 스크롤 구동이라 직접 굴리면 된다.
    */
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return

    let cancelled = false
    let startTimer = 0
    let frame = 0

    /*
      🔴 **`scroll` 을 듣지 않는다.** 우리가 움직이는 것도 `scroll` 을 쏘므로, 그걸 들으면
      첫 프레임에 자기 자신에 걸려 멈춘다. 사람이 하는 입력만 듣는다.
    */
    const SCROLL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '])

    const stop = () => {
      cancelled = true
      clearTimeout(startTimer)
      cancelAnimationFrame(frame)
      removeEventListener('wheel', stop)
      removeEventListener('touchstart', stop)
      removeEventListener('pointerdown', stop)
      removeEventListener('keydown', onKeyDown)
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key)) stop()
    }

    /*
      사용자가 손대면 즉시 놓는다. 저절로 움직이는 페이지를 거스르면 싸움이 되고, 그
      싸움은 늘 사용자가 진다.

      **되돌리지 않는다** — 멈춘 그 자리에 선다. 사용자가 굴린 결과가 남아야 한다.
    */
    addEventListener('wheel', stop, { passive: true })
    addEventListener('touchstart', stop, { passive: true })
    addEventListener('pointerdown', stop, { passive: true })
    addEventListener('keydown', onKeyDown)

    startTimer = window.setTimeout(() => {
      if (cancelled) return

      const target = document.getElementById(targetId)
      // 말풍선이 없는 상태(로그인·세션 확인 중)면 할 일이 없다.
      if (target === null) return stop()

      const from = window.scrollY
      if (from > START_TOLERANCE_PX) return stop()

      /*
        🔴 **목표를 상수로 박지 않고 잰다.** 히어로 높이가 폭에 따라 680vh / 520vh 로
        갈리고(`hero.css` 의 820px 분기) 말풍선 높이는 문구에 따라 변한다. 재서 쓰면
        둘 다 알아서 맞는다.

        `rect.bottom` 에는 말풍선 블록의 아래 여백(`pb-16`, 64px)이 포함돼 있다 — 그만큼이
        도착했을 때의 아래 숨통이 된다.
      */
      const to = target.getBoundingClientRect().bottom + from - innerHeight
      if (to <= from) return stop()

      const startedAt = performance.now()
      const step = (now: number) => {
        if (cancelled) return
        const progress = Math.min(1, (now - startedAt) / SCROLL_MS)
        // ease-out cubic — 말풍선 앞에서 부드럽게 선다.
        const eased = 1 - (1 - progress) ** 3
        scrollTo(0, from + (to - from) * eased)

        if (progress < 1) frame = requestAnimationFrame(step)
        else stop()
      }
      frame = requestAnimationFrame(step)
    }, STILL_MS)

    return stop
  }, [enabled, targetId])
}
