import { useEffect, useState } from 'react'

import type { BallPlacement } from '@/features/chatbot/model/types'

/**
 * 랜딩에서 캐릭터가 앉을 자리. `HeroPrompt` 가 이 `id` 를 단 칸을 비워 둔다.
 *
 * **DOM id 로 잇는 것이 맞다.** 두 컴포넌트가 트리에서 멀리 떨어져 있고(챗봇은 `App` 직속,
 * 자리는 랜딩 화면 안쪽), 챗봇이 랜딩을 import 하면 전역 셸이 특정 화면을 알게 된다.
 * 반대 방향(랜딩 → 챗봇의 상수 하나)이 훨씬 얕다.
 */
export const HERO_SLOT_ID = 'myball-hero-slot'

/** 자리의 **문서 기준** 좌표. 뷰포트 기준이 아니라 스크롤해도 값이 변하지 않는다. */
export type HeroBox = { top: number; left: number; size: number }

/**
 * 스티키 헤더의 높이.
 *
 * 🔴 **이 값만큼 판정선을 내린다.** 헤더(`z-sticky` 100)보다 캐릭터(`z-dropdown` 200)가
 * 위에 있어서, 자리가 헤더 아래로 밀려 들어가면 **공이 네비게이션을 덮고 지나간다.**
 * 그 전에 코너로 보내면 겹칠 일 자체가 없다.
 *
 * z-index 를 헤더보다 낮추는 방법은 쓰지 않는다 — 본문(`z-base` 0)보다는 위여야 하는데
 * 0 과 100 사이에 쓸 토큰이 없다(design-system §5). 숫자를 지어내는 대신 **겹치지 않게
 * 비킨다.**
 *
 * ⚠️ 헤더는 좁은 화면에서 `flex-wrap` 으로 두 줄이 될 수 있다. 여기서는 관찰자를 만들 때
 * 한 번만 재므로, 그 뒤에 줄 수가 바뀌면 판정선이 그만큼 어긋난다. 창 크기를 바꾸는 중에만
 * 생기는 일이라 그대로 둔다.
 */
function stickyHeaderHeight(): number {
  return document.querySelector('header')?.getBoundingClientRect().height ?? 0
}

/**
 * 캐릭터를 어디에 둘지 판정한다.
 *
 * ## 세 상태가 필요한 이유
 *
 * 랜딩 히어로는 680vh 라, 자리에 **닿기 전**과 **지나간 뒤**가 둘 다 "자리가 화면에 없음"
 * 이다. 둘을 같게 다루면 첫 화면(투구 연출)부터 코너에 공이 떠 있게 된다.
 *
 * 그래서 `boundingClientRect.top` 의 부호로 방향을 가른다 — 양수면 자리가 **아래**에 있어
 * 아직 안 왔고(`hidden`), 음수면 **위**로 지나갔다(`corner`).
 *
 * @param enabled 비로그인 랜딩일 때만 참. 그 밖에서는 항상 `corner` 다.
 */
export function useBallPlacement(enabled: boolean): {
  placement: BallPlacement
  heroBox: HeroBox | null
} {
  /*
    랜딩에서만 쓰는 값이다. **`enabled` 가 거짓일 때의 답(`corner`)은 저장하지 않고 아래에서
    파생한다** — effect 안에서 동기로 `setState` 하면 렌더가 한 번 더 도는데, 이미 아는 답을
    얻자고 그럴 이유가 없다.

    초기값이 `hidden` 인 것은, 자리를 아직 재지 못한 상태에서 코너에 띄우면 **자리가 잡히는
    순간 공이 코너에서 갑자기 커지며 튀어 올라가기** 때문이다. 관찰자는 `observe()` 직후
    첫 항목을 바로 주므로 이 값이 보이는 시간은 한 프레임 남짓이다.
  */
  const [landing, setLanding] = useState<{ placement: BallPlacement; heroBox: HeroBox | null }>({
    placement: 'hidden',
    heroBox: null,
  })

  useEffect(() => {
    if (!enabled) return

    const slot = document.getElementById(HERO_SLOT_ID)
    // 자리가 아직 없다(세션 판정 중이거나 렌더 전). 초기값 `hidden` 그대로 둔다.
    if (slot === null) return

    const measureBox = (): HeroBox => {
      const box = slot.getBoundingClientRect()
      return {
        top: box.top + window.scrollY,
        left: box.left + window.scrollX,
        size: box.width,
      }
    }

    const measure = () => {
      setLanding((current) => ({ ...current, heroBox: measureBox() }))
    }

    // 판정선을 헤더 아래로 내린다. 이 값이 관찰자에 박히므로 한 번만 잰다.
    const headerHeight = stickyHeaderHeight()

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            // 자리가 다시 보이면 되돌아간다. 위치가 바뀌었을 수 있어 다시 잰다.
            setLanding({ placement: 'hero', heroBox: measureBox() })
          } else {
            /*
              위로 지나갔나(`corner`), 아직 안 왔나(`hidden`). **판정선도 헤더 아래다** —
              `top` 은 뷰포트 기준이라 `rootMargin` 의 영향을 받지 않으므로 여기서 직접 뺀다.
              0 과 비교하면 헤더에 막 걸친 구간이 "아직 안 옴" 으로 읽혀 공이 사라진다.
            */
            setLanding((current) => ({
              ...current,
              placement: entry.boundingClientRect.top > headerHeight ? 'hidden' : 'corner',
            }))
          }
        }
      },
      /*
        🔴 **자리가 헤더에 닿는 순간 비운다.**

        `rootMargin` 이 판정 영역의 윗변을 헤더 높이만큼 끌어내리고, `threshold` 가 1 에
        가까워서 **자리가 그 선 아래에 온전히 있을 때만** `hero` 다. 즉 자리 윗부분이 헤더로
        1~2px 들어가는 순간 코너로 내려간다.

        1 이 아니라 0.98 인 것은 소수점 픽셀 때문이다 — 정확히 1 로 두면 같은 자리에서
        참·거짓이 오가며 공이 떨었다.
      */
      { threshold: 0.98, rootMargin: `-${String(headerHeight)}px 0px 0px 0px` },
    )
    observer.observe(slot)

    addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      removeEventListener('resize', measure)
    }
  }, [enabled])

  // 랜딩이 아니거나 로그인 상태면 답이 하나다. 저장하지 않고 여기서 만든다.
  if (!enabled) return { placement: 'corner', heroBox: null }
  return landing
}
