import { useEffect, useState } from 'react'

/** 한 번 흐르는 데 걸리는 시간(ms). `-653` 의 count-up 과 같은 값이다. */
const TRANSITION_MS = 900

/** 금액·배당을 정수로 다루는 배율. `BigInt` 라 소수를 곱할 수 없다. */
const PERMILLE = 1000n

/**
 * 값이 바뀔 때마다 **직전 값에서 새 값으로** 흐르게 한다 (S15P21A503-813).
 *
 * ## 왜 `-653` 의 count-up 을 그대로 못 쓰는가
 *
 * 그쪽은 **화면을 열었다는 연출**이라 늘 정해진 출발점(균등분할 · 0)에서 시작한다. 폴링
 * 갱신에 그대로 쓰면 주기마다 **바가 50 대 50 으로 튀었다가 다시 벌어지고 금액이 0 으로
 * 떨어진다.**
 *
 * 출발점을 인자로 받으면 두 경우가 한 식으로 합쳐진다.
 *
 * | 언제 | `from` |
 * |---|---|
 * | 첫 진입 | `initialFrom` (균등분할 · 0) — 지금 연출 그대로 |
 * | 값이 바뀜 | **직전 목표값** |
 *
 * ⚠️ **직전 "표시값" 이 아니라 직전 "목표값" 이다.** 흐름이 끝나기 전에 또 바뀌면 둘이
 * 갈라지지만, 흐름은 0.9초이고 가장 짧은 폴링 주기가 10초라 실제로는 겹치지 않는다.
 *
 * ## 값 묶음을 통째로 받는다
 *
 * 🔴 **훅을 칸마다 부를 수 없다.** 칸 수가 데이터에 달려 있어 훅 개수가 렌더마다 흔들린다.
 * 그래서 지분·금액·배당을 한 덩어리로 받아 한 번만 부른다. 실제 보간은 부르는 쪽이
 * {@link lerp} · {@link lerpAmount} 로 한다 — 여기는 `T` 를 모른다.
 *
 * ⚠️ animation 은 `fe/docs/conventions/styling.md` §Deferred Decisions 가 아직 합의 전으로
 * 둔 항목이다. `-653` 이 그래서 훅을 `EventOddsPanel` 안에 국소로 두었는데, **목록과 상세가
 * 같은 움직임을 쓰게 되어 파일로 뺐다.** 디자인 시스템 문서에는 적지 않는다.
 *
 * @param target 지금 목표값 묶음
 * @param changeKey 이 문자열이 바뀌면 "값이 달라졌다" 로 본다 (`lib/eventChanged.ts`)
 * @param initialFrom 첫 진입의 출발점
 */
export function useValueTransition<T>(
  target: T,
  changeKey: string,
  initialFrom: T,
): { from: T; progress: number } {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  /*
    흐름 하나를 state 한 덩어리로 든다. **ref 를 쓰지 않는다** — 렌더 중에 ref 를 덮으면
    버려진 렌더의 값이 남을 수 있다(동시성 렌더링). state 는 커밋된 것만 살아남는다.

    `settled` 는 **마지막으로 흐름이 시작된 시점의 목표값**이다. 다음에 값이 바뀌면 그것이
    곧 출발점이 된다.
  */
  const [flow, setFlow] = useState(() => ({
    key: changeKey,
    from: initialFrom,
    settled: target,
    progress: reduce ? 1 : 0,
  }))

  /*
    🔴 **렌더 중에 맞춘다.** effect 에서 하면 한 프레임 동안 새 값이 `progress = 1` 로
    그려졌다가 출발점으로 되돌아가 **뚝 끊겨 보인다.** 리액트가 권하는 "prop 이 바뀔 때
    state 를 맞추는" 방식이고, 조건이 있어 무한 루프가 되지 않는다.

    출발점이 `flow.settled` — **직전 목표값**이다. `target` 을 넣으면 출발점과 도착점이
    같아져 아무것도 움직이지 않는다.
  */
  if (changeKey !== flow.key) {
    setFlow({
      key: changeKey,
      from: flow.settled,
      settled: target,
      progress: reduce ? 1 : 0,
    })
  }

  useEffect(() => {
    if (reduce) return

    let frame = 0
    const startedAt = performance.now()

    const step = (now: number) => {
      const elapsed = Math.min(1, (now - startedAt) / TRANSITION_MS)
      // 끝에서 감속한다. 등속이면 멈추는 순간이 뚝 끊겨 보인다 (`-653` 과 같은 곡선).
      setFlow((current) => ({ ...current, progress: 1 - Math.pow(1 - elapsed, 3) }))
      if (elapsed < 1) frame = requestAnimationFrame(step)
    }

    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [flow.key, reduce])

  return { from: flow.from, progress: flow.progress }
}

/** 수 하나를 진행도만큼 흘린다. */
export function lerp(from: number, to: number, progress: number): number {
  return from + (to - from) * progress
}

/**
 * 표시 단위 정수 문자열을 진행도만큼 흘린다.
 *
 * **읽을 수 없는 값은 그대로 흘려보낸다.** 금액은 `BigInt` 라 자바스크립트 `number` 로
 * 바꾸면 큰 값에서 정밀도가 깨진다 (`uint256` 을 문자열로 받는 이유와 같다).
 */
export function lerpAmount(from: string, to: string, progress: number): string {
  if (!/^\d+$/.test(from) || !/^\d+$/.test(to)) return to

  const start = BigInt(from)
  const end = BigInt(to)
  const permille = BigInt(Math.round(progress * 1000))

  return String(start + ((end - start) * permille) / PERMILLE)
}

/**
 * 배당률을 흘린다.
 *
 * 🔴 **`0` 까지 떨어뜨리지 않는다.** `0` 은 "산정할 배당이 없다" 는 센티널이라, 그대로 두면
 * 첫 프레임이 `—` 로 보였다가 숫자로 튄다. 최소 `1`(= `0.00배`)에서 출발시킨다. 목표값이
 * 진짜 센티널이거나 읽을 수 없는 값이면 애초에 건드리지 않는다.
 */
export function lerpOdds(from: string, to: string, progress: number): string {
  if (!/^\d+$/.test(to) || BigInt(to) === 0n) return to

  const flowed = lerpAmount(from, to, progress)
  if (!/^\d+$/.test(flowed)) return flowed

  return BigInt(flowed) > 0n ? flowed : '1'
}
