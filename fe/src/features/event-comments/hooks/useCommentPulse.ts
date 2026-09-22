import { useEffect, useRef, useState } from 'react'

import { ApiError } from '@/app/api/client'
import type { BettingEventStatus } from '@/features/betting-events/model/types'
import { eventCommentsAdapter } from '@/features/event-comments/adapters/eventCommentsAdapter'
import { maxCursor } from '@/features/event-comments/lib/commentList'
import { pulseIntervalMs, retryDelayMs } from '@/features/event-comments/lib/commentPolling'
import type { EventComment, LiveComment } from '@/features/event-comments/model/types'

/**
 * 닫힌 댓글 카드가 보여 줄 것 — **개수와 최신 한 줄**.
 *
 * ## 🔴 이 훅의 철학: 늘 최신 한 줄을 들고 있는다
 *
 * 관중석은 **항상 보인다.** 한때 "새 댓글이 올 때만 말풍선을 띄운다" 로 만들었는데, 그러면
 * 조용한 경기에서 진입점이 **아예 안 보인다** — 원래 풀려던 "눈에 안 띈다" 가 그대로 남는다.
 * 지금은 카드가 상시로 떠서 최신 한 줄을 보여주고, 이 훅은 그 한 줄을 갈아 끼우기만 한다.
 *
 * 그래서 여기에는 도착 감지도, 일련번호도, 타이머도 없다. **최신 상태 하나**가 전부다.
 *
 * ## 🔴 `useEventComments` 와 무엇이 다른가
 *
 * 그쪽은 목록·스크롤·작성·삭제·안 본 개수까지 들고 있는 무거운 훅이고, 이쪽은 **카드 하나가
 * 그릴 것만** 본다. 같은 훅을 재사용하지 않는 이유가 그것이다.
 *
 * | | 열린 모달 (`useEventComments`) | 닫힌 카드 (여기) |
 * |---|---|---|
 * | 주기 | 1초 | **15초** (`pulseIntervalMs`) |
 * | 요청 | `size=30` + 커서 | **`size=3`** (커서 없음) |
 * | 들고 있는 것 | 목록 전체 | 개수 하나 + 최신 한 줄 |
 *
 * 🔴 **커서(`after`)를 쓰지 않는다.** 커서는 *"그 뒤로 새로 온 것"* 을 묻는 방식이라 새 것이
 * 없으면 빈 배열이 온다. 카드는 **지금 맨 위가 무엇인지**를 늘 알아야 하므로 매번 최신
 * 몇 줄을 통째로 받는 편이 맞다. 응답이 세 줄짜리라 그래도 가볍다.
 *
 * 🔴 **세 줄을 받는 이유는 묘비 때문이다.** 맨 위가 지워진 댓글이면 보여 줄 본문이 없다.
 * 한 줄만 받으면 그때 카드가 빈다 — 살아 있는 줄이 나올 때까지 아래로 내려가야 한다.
 */
export type CommentPulse = {
  /** 살아 있는 댓글 수. 아직 한 번도 못 받았으면 `null` */
  totalCount: number | null
  /** 카드에 그릴 최신 한 줄. 없거나 전부 묘비면 `null` */
  latest: LiveComment | null
  /** 되살릴 수 없는 실패. 카드가 뼈대만 그리고 조용해진다 */
  failed: boolean
}

/** 한 번에 받는 줄 수. 맨 위가 묘비여도 살아 있는 줄을 찾을 만큼만 */
const PEEK_SIZE = 3

export function useCommentPulse({
  eventId,
  status,
  enabled,
}: {
  eventId: string
  status: BettingEventStatus | null
  /** 모달이 닫혀 있을 때만 돈다 — 열려 있으면 그쪽이 1초로 자기 폴링을 한다 */
  enabled: boolean
}): CommentPulse {
  const [totalCount, setTotalCount] = useState<number | null>(null)
  const [latest, setLatest] = useState<LiveComment | null>(null)
  const [failed, setFailed] = useState(false)

  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const failuresRef = useRef(0)

  useEffect(() => {
    if (!enabled) return

    let cancelled = false
    const controller = new AbortController()

    async function poll(): Promise<void> {
      try {
        const page = await eventCommentsAdapter.list({
          eventId,
          size: PEEK_SIZE,
          signal: controller.signal,
        })
        if (cancelled) return

        failuresRef.current = 0
        setTotalCount(page.totalCount)
        /*
          🔴 **`items` 는 id 내림차순이지만 그 순서에 기대지 않는다.** 살아 있는 줄만 추려
          그중 id 가 가장 큰 것을 고른다 — `useEventComments` 가 커서를 `maxCursor` 로
          잡는 것과 같은 이유다. 순서가 뒤집히면 *가장 오래된 줄*이 카드에 박힌다.
        */
        setLatest(newestLive(page.items))

        schedule(pulseIntervalMs(status))
      } catch (cause) {
        if (cancelled || controller.signal.aborted) return

        /*
          재시도할 수 없는 실패(4xx)는 **완전히 멈춘다.** 카드는 뼈대와 열기 버튼만 남는다 —
          모달 자체는 멀쩡히 열리고, 그 안에서 같은 오류를 제대로 보여 준다.
        */
        if (cause instanceof ApiError && cause.status < 500 && cause.status !== 429) {
          setFailed(true)
          return
        }
        failuresRef.current += 1
        schedule(retryDelayMs(failuresRef.current))
      }
    }

    function schedule(delay: number): void {
      if (cancelled) return
      timerRef.current = setTimeout(() => void poll(), delay)
    }

    void poll()

    /* 탭을 벗어나면 멈추고, 돌아오면 즉시 한 번 물어 본다 — 그동안 바뀌었을 수 있다 */
    function onVisibility(): void {
      clearTimeout(timerRef.current)
      if (document.visibilityState === 'hidden') return
      void poll()
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      cancelled = true
      clearTimeout(timerRef.current)
      controller.abort()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [eventId, status, enabled])

  return { totalCount, latest, failed }
}

/**
 * 살아 있는 줄 중 id 가 가장 큰 것. 전부 묘비면 `null`.
 *
 * id 비교를 여기서 새로 쓰지 않는다 — `BIGINT` 문자열이라 자릿수부터 봐야 하는데
 * `maxCursor` 가 이미 그 비교를 들고 있다. 두 벌이 되면 한쪽만 고쳐질 자리다.
 */
function newestLive(items: readonly EventComment[]): LiveComment | null {
  const live = items.filter((item): item is LiveComment => !item.deleted)
  const id = maxCursor(null, live)
  return id === null ? null : (live.find((item) => item.id === id) ?? null)
}
