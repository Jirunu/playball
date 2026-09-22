import { useEffect, useState } from 'react'

import { gameInfoAdapter } from '@/features/game-info'

/** 지금 화면의 이벤트에 KBO 경기가 붙어 있는가. */
export type GamePresence =
  /** 아직 모른다 — 조회 전이거나 응답을 기다리는 중. */
  | 'unknown'
  /** 경기가 붙어 있다. 자유 질문이 된다. */
  | 'linked'
  /** 안 붙어 있다(관리자 수동 생성) 또는 물어보지 못했다. 고정 질문만. */
  | 'none'

/**
 * 경기 연결 여부를 **도크가 직접 확인한다** (S15P21A503-799).
 *
 * `ChatbotDock` 은 `App.tsx` 에 전역으로 걸려 있어 경로에서 뽑은 `id` 말고는 아무것도
 * 모른다 — 상세 화면이 받아 온 `game` 은 그쪽 지역 상태 안에 있고 앱에 공용 캐시가 없다.
 * 그래서 **경량 경로**(`-814`)로 값 하나를 따로 묻는다.
 *
 * ## 🔴 `'unknown'` 을 `'linked'` 로 낙관하지 않는다
 *
 * 응답 전에 자유 질문 쪽으로 기울면 헬멧 쓴 공이 잠깐 떴다가 고정 질문 창으로 바뀐다 —
 * 완료 기준 4번이 막는 장면이다. 부르는 쪽이 그 구간 동안 **창을 아예 안 연다.**
 *
 * ## 🔴 실패는 `'none'` 이다
 *
 * `'unknown'` 으로 남기면 그 화면에서 공이 영영 안 눌린다. 조회가 실패했다는 것은 상세
 * 화면도 오류 화면이라는 뜻이라, 거기서 자유 질문을 여는 쪽이 더 이상하다.
 *
 * ⚠️ 실패에 401 이 섞이지만 따로 가르지 않는다. 그때는 `notifyUnauthorized()` 가 이미
 * 세션을 내린 뒤라 **도크 자체가 사라진다**(S15P21A503-602) — 없는 화면을 위한 분기가 된다.
 *
 * ## 판정을 `eventId` 와 함께 들고 있는다
 *
 * 🔴 **늦게 온 응답이 다음 경기의 판정을 덮지 못하게 하는 장치다.** 상세를 빠르게 옮겨
 * 다니면 이전 요청의 응답이 나중에 도착한다. 판정만 저장하면 그 값이 새 경기의 답인 것처럼
 * 남으므로, **어느 이벤트의 답인지를 같이 저장하고 지금 보는 것과 다르면 `'unknown'` 으로
 * 읽는다.** `eventId` 가 바뀌는 순간 저절로 초기화되는 셈이라 되돌리는 코드가 따로 없다.
 *
 * @param eventId 지금 보고 있는 이벤트. 경기 상세가 아니면 `undefined`
 * @param enabled 지금 물어봐도 되는가. **비로그인·관리자·인증 조회 중에는 꺼야 한다** —
 *   이 경로는 로그인이 필요해서 401 이 멀쩡한 방문자의 세션을 내린다. `ChatbotDock` 이
 *   판정한다
 */
export function useEventGamePresence(
  eventId: string | undefined,
  enabled: boolean,
): GamePresence {
  const [result, setResult] = useState<{
    eventId: string
    presence: 'linked' | 'none'
  } | null>(null)

  useEffect(() => {
    if (!enabled || eventId === undefined) return

    const controller = new AbortController()

    void gameInfoAdapter.getAiAvailability(eventId, controller.signal).then(
      (availability) => {
        if (controller.signal.aborted) return
        setResult({ eventId, presence: availability.hasGame ? 'linked' : 'none' })
      },
      () => {
        if (controller.signal.aborted) return
        setResult({ eventId, presence: 'none' })
      },
    )

    return () => controller.abort()
  }, [eventId, enabled])

  // 지금 보는 이벤트의 답일 때만 쓴다. 위 머리말의 마지막 절.
  return result !== null && result.eventId === eventId ? result.presence : 'unknown'
}
