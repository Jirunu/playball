/*
  착지 연출의 키프레임을 만든다. 아무것도 import 하지 않는 순수 함수다 — DOM 을 건드리는
  것은 부르는 쪽(`useBallFlight`)이 한다.

  ## 왜 키프레임을 손으로 찍나

  포물선은 CSS easing 으로 표현되지 않는다. `cubic-bezier` 는 **한 값의 변화 곡선**이라
  "가로는 등속, 세로는 위로 솟았다 내려옴" 을 한 번에 담을 수 없다. 그래서 구간마다
  촘촘히 샘플링해 좌표를 직접 적는다 — `animate()` 한 번에 들어가므로 비용은 같다.

  ## 회전은 여기서 만들지 않는다

  굴러가는 각도는 **화면상 이동 거리에서 나온다** (`useBallRoll`). 여기서 같이 계산하면
  두 곳이 같은 사실을 따로 셈하게 되고, 연출이 아닌 이동(모드 전환 등)에서는 굴러가지 않는다.
*/

/** 스테이지(뷰포트) 기준 비율로 찍은 경유지. */
export type Perch = { fx: number; fy: number }

export type FlightFrames = {
  /** dock 에 거는 이동·축소 트랙. */
  dock: Keyframe[]
  /** 착지할 때 눌리는 트랙. dock 과 길이가 같아야 박자가 맞는다. */
  squash: Keyframe[]
  durationMs: number
}

/** 구간당 키프레임 수. 늘려도 눈에 띄지 않고 프레임만 무거워진다. */
const SAMPLES = 14

type Point = { x: number; y: number }

const centerOf = (rect: DOMRect): Point => ({
  x: rect.left + rect.width / 2,
  y: rect.top + rect.height / 2,
})

/**
 * `from` 에서 `to` 로 튀어 가는 트랙을 만든다.
 *
 * 좌표는 전부 **`to` 중심을 원점으로 한 오프셋**이다. 요소를 목적지에 먼저 놓고 거기서부터
 * 되돌려 그리는 방식(FLIP)이라, `left`·`top` 을 건드리지 않아 레이아웃이 다시 계산되지 않는다.
 *
 * @param viewport 경유지 비율을 픽셀로 풀 기준. 뷰포트 크기다.
 */
export function buildFlightFrames(options: {
  from: DOMRect
  to: DOMRect
  viewport: { width: number; height: number }
  via: readonly Perch[]
  hopMs: number
}): FlightFrames {
  const { from, to, viewport, via, hopMs } = options

  const origin = centerOf(to)
  const start = centerOf(from)
  const scale0 = from.width / to.width

  const points: Point[] = [{ x: start.x - origin.x, y: start.y - origin.y }]
  for (const perch of via) {
    points.push({
      x: viewport.width * perch.fx - origin.x,
      y: viewport.height * perch.fy - origin.y,
    })
  }
  points.push({ x: 0, y: 0 })

  const hops = points.length - 1
  const dock: Keyframe[] = []
  const squash: Keyframe[] = [{ offset: 0, scale: '1 1' }]

  for (let hop = 0; hop < hops; hop++) {
    // `noUncheckedIndexedAccess` 때문에 인덱스 접근이 `Point | undefined` 다. 루프 범위상
    // 항상 존재하지만 `!` 로 우회하지 않고 확인한다.
    const a = points[hop]
    const b = points[hop + 1]
    if (a === undefined || b === undefined) continue

    const distance = Math.hypot(b.x - a.x, b.y - a.y)
    /*
      튀어 오르는 높이. 멀리 갈수록 높되 화면 밖으로 나가지 않게 막는다. 마지막 `+ 20` 은
      제자리에 가까운 짧은 구간에서도 **눈에 보이게 튀도록** 주는 최소치다.
    */
    const arc = Math.min(viewport.height * 0.22, distance * 0.42) + 20

    for (let step = 0; step < SAMPLES; step++) {
      const t = step / SAMPLES
      const progress = (hop + t) / hops
      const x = a.x + (b.x - a.x) * t
      const y = a.y + (b.y - a.y) * t - arc * 4 * t * (1 - t)

      dock.push({
        offset: progress,
        translate: `${x.toFixed(1)}px ${y.toFixed(1)}px`,
        scale: (scale0 + (1 - scale0) * progress).toFixed(3),
      })
    }

    // 착지 순간의 눌림. 바닥에 닿기 직전에 펴고, 닿는 순간 눌렀다가, 조금 지나 되튄다.
    const land = (hop + 1) / hops
    squash.push({ offset: Math.max(0.001, land - 0.055), scale: '1 1' })
    squash.push({ offset: Math.min(1, land - 0.001), scale: '1.16 0.84' })
    squash.push({ offset: Math.min(1, land + 0.05), scale: '0.94 1.06' })
    squash.push({ offset: Math.min(1, land + 0.1), scale: '1 1' })
  }

  dock.push({ offset: 1, translate: '0px 0px', scale: '1' })

  // `offset` 이 오름차순이 아니면 `animate()` 가 던진다. 마지막 구간의 `+0.1` 이 1 을
  // 넘어 잘리면서 같은 값이 겹칠 수 있어 정렬해 둔다.
  squash.sort((left, right) => (left.offset ?? 0) - (right.offset ?? 0))

  return { dock, squash, durationMs: hopMs * hops }
}
