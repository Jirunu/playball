import { useEffect, useRef } from 'react'

import {
  NOTIFICATION_POLL_INTERVAL_MS,
  notificationRetryDelayMs,
} from '@/features/notifications/lib/notificationPolling'

/**
 * 로그인해 있는 동안 알림을 주기적으로 당겨 온다 (S15P21A503-881).
 *
 * ## 🔴 `useEventPolling`(`-813`)을 옮겨 오지 않았다 — 의도된 중복이다
 *
 * `features/betting-events/hooks/useEventPolling.ts` 가 타이머·가시성·백오프를 이미 갖췄지만
 * 그 feature 안에 있고 배럴에도 없다. 공용 자리로 옮기려면 **호출부 2곳과 백오프 의존까지**
 * 건드려야 해서, **알림 안에 따로 쓰기로 했다** (사용자 결정, 2026-09-22).
 *
 * 대가는 저장소에 같은 machinery 가 **4벌**이 되는 것이다(중계·댓글·베팅·알림). 그래서
 * 100줄을 통째로 베끼지 않고 **알림에 필요한 만큼만** 썼다 — 베팅의 *"상태에 따라 주기가
 * 바뀌고 `null` 이면 멈춘다"* 는 알림에 없다. 알림은 로그인해 있는 한 늘 올 수 있어 멈출
 * 조건이 탭 숨김뿐이다.
 *
 * 공용화가 필요해지는 날(다섯째 소비자, 또는 폴링 정책을 한 번에 바꿔야 할 때)의 후보는
 * `useEventPolling` 을 `app/` 으로 올리고 백오프를 인자로 받게 하는 것이다.
 *
 * ## 첫 조회를 하지 않는다
 *
 * 첫 조회는 부르는 쪽(`NotificationBell`)이 이미 마운트 effect 로 한다. 그쪽은 **기준선을
 * 세우는 조회**라(토스트를 띄우지 않는다) 성격이 다르다 — 여기가 맡으면 "처음 불러오기" 와
 * "갈아끼우기" 가 한 코드에 섞인다. `useEventPolling` 도 같은 이유로 그렇게 두었다.
 *
 * ## 탭이 숨으면 멈춘다
 *
 * 보이지 않는 화면에 토스트를 띄울 이유가 없다. 다시 보이면 **간격이 지났을 때만** 곧바로 한
 * 번 당긴다 — 탭을 빠르게 오가며 요청이 쏟아지지 않게.
 */
export function useNotificationPolling(
  /** 한 번 당겨 오기. 던지면 실패로 보고 백오프로 다시 시도한다. */
  poll: () => Promise<void>,
): void {
  /*
    콜백을 ref 로 들고 있는다. 인자로 받은 함수는 렌더마다 새로 만들어지므로 의존성에 넣으면
    **매 렌더마다 루프가 처음부터 다시 서서** 폴링이 영영 안 돈다.

    🔴 렌더 중에 덮지 않고 effect 에서 덮는다. 렌더는 버려질 수 있어(동시성 렌더링) 거기서
    ref 를 쓰면 그려지지 않은 값이 남는다. 의존성 없는 effect 라 커밋된 렌더마다 돈다.
  */
  const pollRef = useRef(poll)
  useEffect(() => {
    pollRef.current = poll
  })

  /*
    켜고 끄는 인자를 두지 않았다. 벨은 **인증 상태에서만 마운트**되므로 "지금 폴링해도
    되는가" 가 곧 "이 훅이 살아 있는가" 다. 쓰지 않을 유연성을 미리 만들지 않는다.
  */
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    /** 연속 실패 횟수. 성공하면 0 으로 돌아간다. */
    let failures = 0
    /** 마지막으로 폴을 시작한 시각. 탭이 돌아왔을 때 곧바로 당길지 판단한다. */
    let lastPollAt = Date.now()

    const clear = () => {
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
    }

    const scheduleNext = () => {
      clear()
      if (stopped) return
      // 숨은 탭에는 걸지 않는다. 다시 보이면 아래 `onVisibility` 가 깨운다.
      if (document.visibilityState === 'hidden') return

      timer = setTimeout(
        runPoll,
        failures === 0 ? NOTIFICATION_POLL_INTERVAL_MS : notificationRetryDelayMs(failures),
      )
    }

    function runPoll() {
      lastPollAt = Date.now()
      void pollRef.current().then(
        () => {
          if (stopped) return
          failures = 0
          scheduleNext()
        },
        () => {
          /*
            🔴 **실패를 화면에 올리지 않는다.** 보고 있던 배지·목록을 그대로 두고 다음 틱이
            다시 묻는다 — 잠깐의 끊김에 배지를 지우면 "알림이 사라졌다" 처럼 보인다. 실패를
            어떻게 다룰지는 `poll` 안에서 부르는 쪽이 이미 정했다.
          */
          if (stopped) return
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

      // 숨어 있는 동안 간격을 넘겼으면 곧바로 당긴다. 아니면 평소대로 다음 틱을 건다.
      if (Date.now() - lastPollAt >= NOTIFICATION_POLL_INTERVAL_MS) runPoll()
      else scheduleNext()
    }

    document.addEventListener('visibilitychange', onVisibility)
    scheduleNext()

    return () => {
      // 🔴 타이머만 지우면 **이탈 직후 도착한 응답이 다음 타이머를 건다.** 깃발로 함께 막는다.
      stopped = true
      document.removeEventListener('visibilitychange', onVisibility)
      clear()
    }
  }, [])
}
