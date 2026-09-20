import { useEffect, useRef } from 'react'

import { eventRetryDelayMs } from '@/features/betting-events/lib/eventPolling'

type EventPollingOptions = {
  /** 지금 폴링해도 되는 상태인가. 거짓이면 타이머를 아예 걸지 않는다. */
  enabled: boolean
  /**
   * 다음 폴까지의 간격(ms). **매 틱마다 다시 물어본다** — 상태가 바뀌면 간격도 바뀐다.
   * `null` 이면 멈춘다.
   */
  intervalMs: () => number | null
  /** 한 번 당겨 오기. 던지면 실패로 보고 백오프로 다시 시도한다. */
  poll: (signal: AbortSignal) => Promise<void>
}

/**
 * 주기적으로 당겨 온다 (S15P21A503-813).
 *
 * `LiveRelayPanel` 이 effect 안에 직접 짜 둔 루프를 훅으로 뺐다 — 소비자가 목록·상세
 * 둘이라 뺄 값이 있다. 모양은 그쪽과 같다.
 *
 * ## 🔴 첫 폴을 하지 않는다
 *
 * 첫 조회는 화면이 이미 갖고 있는 effect 가 한다. 그쪽은 **스켈레톤을 띄우고 실패하면
 * 오류 화면으로 간다.** 이 훅이 첫 조회까지 맡으면 그 규칙을 여기로 옮겨 와야 하고,
 * 그러면 "조용히 갈아끼우기" 와 "처음 불러오기" 가 한 코드에 섞인다.
 *
 * ## 🔴 언마운트에서 둘 다 정리한다
 *
 * 타이머만 지우면 **이탈 직후 도착한 응답이 다음 타이머를 건다** — 아무도 안 보는 화면을
 * 위한 폴링이 그대로 남는다. 요청도 함께 끊는다 (`LiveRelayPanel` 주석).
 *
 * ## 탭이 숨으면 멈춘다
 *
 * 보이지 않는 화면을 위해 요청을 보내지 않는다. 다시 보이면 **곧바로 한 번 당긴다** —
 * 돌아왔을 때 낡은 값을 보고 있는 것이 이 티켓이 없애려던 것이다. 다만 탭을 빠르게
 * 오가며 요청이 쏟아지지 않도록 **마지막 폴에서 간격만큼 지났을 때만** 그렇게 한다.
 */
export function useEventPolling({ enabled, intervalMs, poll }: EventPollingOptions): void {
  /*
    콜백을 ref 로 들고 있는다. 인자로 받은 함수는 렌더마다 새로 만들어지므로 의존성에
    넣으면 **매 렌더마다 루프가 처음부터 다시 선다** — 타이머가 계속 초기화되어 폴링이
    영영 안 돈다.

    🔴 **렌더 중에 덮지 않고 effect 에서 덮는다.** 렌더는 버려질 수 있어서(동시성 렌더링)
    거기서 ref 를 쓰면 실제로 그려지지 않은 값이 남는다. 의존성이 없는 effect 라 **커밋된
    렌더마다** 돌아 늘 최신이다.
  */
  const intervalRef = useRef(intervalMs)
  const pollRef = useRef(poll)

  useEffect(() => {
    intervalRef.current = intervalMs
    pollRef.current = poll
  })

  useEffect(() => {
    if (!enabled) return

    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    /** 연속 실패 횟수. 성공하면 0으로 돌아간다. 백오프의 근거다. */
    let failures = 0
    /** 마지막으로 폴을 시작한 시각. 탭이 돌아왔을 때 곧바로 당길지 판단한다. */
    let lastPollAt = Date.now()

    const clear = () => {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
    }

    /**
     * 다음 폴을 건다.
     *
     * 🔴 간격을 **매번 다시 계산한다.** 상세에서 `OPEN` 이 `SETTLED` 로 바뀌면 그 다음
     * 틱부터 `null` 이 되어 저절로 멈춘다.
     */
    const scheduleNext = () => {
      clear()
      if (controller.signal.aborted) return
      // 숨은 탭에는 걸지 않는다. 다시 보이면 아래 `onVisibility` 가 깨운다.
      if (document.visibilityState === 'hidden') return

      const base = intervalRef.current()
      if (base === null) return

      timer = setTimeout(runPoll, failures === 0 ? base : eventRetryDelayMs(failures))
    }

    function runPoll() {
      lastPollAt = Date.now()
      void pollRef.current(controller.signal).then(
        () => {
          if (controller.signal.aborted) return
          failures = 0
          scheduleNext()
        },
        () => {
          /*
            🔴 **실패를 화면에 올리지 않는다.** 보고 있던 값을 그대로 두고 다음 틱이 다시
            묻는다 — 잠깐의 끊김에 목록을 지우면 "이벤트가 없어졌다" 처럼 보인다. 실패를
            어떻게 다룰지는 부르는 쪽이 `poll` 안에서 이미 정했고, 여기까지 온 것은
            "다시 시도할 것" 이라는 뜻이다.
          */
          if (controller.signal.aborted) return
          failures += 1
          scheduleNext()
        },
      )
    }

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        clear()
        return
      }

      const base = intervalRef.current()
      if (base === null) return

      // 숨어 있는 동안 간격을 넘겼으면 곧바로 당긴다. 아니면 평소대로 다음 틱을 건다.
      if (Date.now() - lastPollAt >= base) runPoll()
      else scheduleNext()
    }

    document.addEventListener('visibilitychange', onVisibility)
    scheduleNext()

    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      controller.abort()
      clear()
    }
  }, [enabled])
}
