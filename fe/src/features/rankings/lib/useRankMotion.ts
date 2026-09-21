import { useCallback, useLayoutEffect, useRef } from 'react'

/**
 * 순위가 바뀔 때 행이 **제자리로 미끄러져 가게** 한다 (FLIP).
 *
 * ## 왜 CSS transition 만으로는 안 되는가
 *
 * 목록의 행은 문서 흐름 안에 있어서 순서가 바뀌면 브라우저가 **새 위치에 즉시 그린다.**
 * `transition: transform` 은 `transform` 값이 변할 때 도는 것이지 레이아웃이 재배치될 때
 * 도는 게 아니라, 행은 그냥 순간이동한다.
 *
 * FLIP 은 그 순서를 뒤집는다 — **F**irst(옛 위치 기록) → **L**ast(새로 그려진 위치 측정) →
 * **I**nvert(옛 위치로 보이도록 `transform` 을 걸어 둠) → **P**lay(0 으로 풀며 재생).
 * 실제 레이아웃은 이미 끝나 있고 눈에 보이는 것만 따라간다.
 *
 * ## 라이브러리를 쓰지 않는 이유
 *
 * `Web Animations API` 는 브라우저 내장이라 의존성이 0 이다. `fe/AGENTS.md` 가 새 의존성에
 * 사용자 승인을 요구하고, animation 은 `styling.md` 의 **미확정 영역**이라 더욱 그렇다 —
 * 여기 격리해 두고 결정이 내려지면 옮긴다.
 *
 * ## 🔴 `prefers-reduced-motion` 을 지킨다
 *
 * 움직임에 민감한 사용자에게 30초마다 목록이 미끄러지는 것은 고통이다. 그 설정이 켜져 있으면
 * **아무것도 하지 않는다** — 순위는 어차피 새 위치에 정확히 그려져 있으므로 **잃는 정보가 없다.**
 *
 * ## 🔴 순서가 바뀐 렌더에서만 재생한다
 *
 * 위치가 달라졌다고 다 움직이면, 순위와 무관한 렌더(상세 열기 등)에서도 목록이 미끄러진다.
 * 자세한 사정은 아래 `lastOrder` 주석에 있다.
 *
 * @param keys 현재 화면에 그려진 행의 열쇠들. 순서가 곧 화면 순서다
 * @returns 각 행에 달 `ref` 를 만들어 주는 함수
 */
export function useRankMotion(keys: string[]): (key: string) => (node: HTMLElement | null) => void {
  const nodes = useRef(new Map<string, HTMLElement>())
  const lastTop = useRef(new Map<string, number>())
  const binders = useRef(new Map<string, (node: HTMLElement | null) => void>())

  /*
    🔴 **순서가 바뀐 렌더에서만 재생한다.**

    전에는 위치가 달라지기만 하면 움직였다. 그런데 이 목록은 순위와 **무관한 이유로도**
    렌더링된다 — 회원을 눌러 상세를 열 때가 그렇다. 그때 위치가 달라져 있으면 순위는 그대로인데
    목록 전체가 미끄러진다.

    실제로 새로고침 직후에 그랬다. 첫 렌더 때 구단 로고가 아직 안 받아져 행 높이가 덜 잡혀
    있었고, 이미지가 들어오며 자리가 밀렸는데 **리렌더가 없어 기록은 옛 값 그대로**였다.
    그 뒤 처음 일어나는 렌더(= 상세를 누르는 순간)가 그 차이를 전부 순위 이동으로 착각했다.

    위치는 렌더마다 계속 다시 잰다 — 그래야 이런 어긋남이 쌓이지 않는다. 다만 **재생은
    순서가 실제로 바뀌었을 때만** 한다.
  */
  const order = keys.join('|')
  const lastOrder = useRef(order)

  useLayoutEffect(() => {
    const previous = lastTop.current
    const next = new Map<string, number>()
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const reordered = lastOrder.current !== order
    lastOrder.current = order

    for (const [key, node] of nodes.current) {
      /*
        🔴 **`getBoundingClientRect()` 가 아니라 `offsetTop` 이다.**

        rect 는 **뷰포트 기준**이라 순위와 무관한 것들이 섞여 들어온다.

        | 섞여 들던 것 | 결과 |
        |---|---|
        | 스크롤 | 갱신이 도착한 순간 스크롤 위치가 달랐으면, 순위가 그대로여도 **목록 전체가 그만큼 미끄러진다** |
        | 조상의 `transform` | 탭 전환 연출(`board-swap`)이 6px 내려앉는 동안 갱신이 겹치면 전 행이 6px 튄다 |

        `offsetTop` 은 문서 안에서의 자리라 스크롤과 조상 변형에 흔들리지 않는다. 우리가
        재려는 것은 정확히 그것 — **행이 목록 안에서 몇 칸 옮겨 갔는가** 다.
      */
      const top = node.offsetTop
      next.set(key, top)

      // 🔴 위치는 계속 기록하되 **재생만 건너뛴다.** 기록까지 멈추면 설정을 끈 순간
      // 첫 갱신에서 화면 전체가 한꺼번에 미끄러진다. 순서가 그대로인 렌더도 마찬가지다.
      if (reduced || !reordered) continue

      const before = previous.get(key)
      // 이번에 처음 나타난 행은 비교할 옛 위치가 없다. 튀어 들어오지 않게 그냥 둔다.
      if (before === undefined) continue

      const delta = before - top
      if (Math.abs(delta) < 1) continue

      node.animate([{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }], {
        duration: 520,
        // 처음에 빠르고 끝에서 부드럽게 멎는다 — 순위가 "올라갔다" 는 인상을 준다.
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      })
    }

    lastTop.current = next
  }, [keys, order])

  /*
    🔴 **행마다 같은 함수를 돌려준다.**

    렌더마다 새 함수를 만들면 React 가 그것을 "ref 가 바뀌었다" 로 보고 **커밋마다 옛 ref 를
    `null` 로 끊었다가 다시 잇는다.** 그 사이 행이 `nodes` 에서 빠지므로, 측정 직전에 목록이
    잠깐 비는 창이 생긴다 — 순위 이동을 놓칠 수 있는 자리다.

    한 번 만든 함수를 열쇠별로 들고 있으면 ref 가 바뀌지 않으니 그 왕복 자체가 없어진다.
  */
  return useCallback((key: string) => {
    const cached = binders.current.get(key)
    if (cached !== undefined) return cached

    const binder = (node: HTMLElement | null) => {
      if (node === null) nodes.current.delete(key)
      else nodes.current.set(key, node)
    }
    binders.current.set(key, binder)
    return binder
  }, [])
}
