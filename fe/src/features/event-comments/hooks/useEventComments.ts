import { useCallback, useEffect, useRef, useState } from 'react'

import { ApiError } from '@/app/api/client'
import type { BettingEventStatus } from '@/features/betting-events/model/types'
import { eventCommentsAdapter } from '@/features/event-comments/adapters/eventCommentsAdapter'
import {
  appendNewer,
  markDeleted,
  maxCursor,
  prependOlder,
  replaceAll,
} from '@/features/event-comments/lib/commentList'
import {
  commentPollIntervalMs,
  IDLE_STOP_MS,
  retryDelayMs,
} from '@/features/event-comments/lib/commentPolling'
import type { EventComment } from '@/features/event-comments/model/types'

/**
 * 댓글 모달의 상태와 폴링 (S15P21A503-724).
 *
 * ## 🔴 커서는 "받은 최대 id" 이지 "그린 최대 id" 가 아니다
 *
 * 목록에 그려진 것만으로 커서를 잡으면 아직 안 그린 댓글을 5초마다 다시 받아 안 본 개수가
 * 계속 커진다. 그래서 **받은 것 전부**를 기준으로 커서를 올린다.
 *
 * 내가 쓴 댓글도 **서버가 준 진짜 id 를 받은 뒤에** 목록과 커서에 반영한다 — 먼저 그려
 * 두면 클린봇에 걸린 글이 떴다가 사라진다(`submit` 주석).
 *
 * ## 폴링을 멈추는 세 조건
 *
 * | | |
 * |---|---|
 * | 모달이 닫힘 | 이 훅이 언마운트된다 — 따로 처리할 것이 없다 |
 * | 탭이 백그라운드 | 복귀하면 **목록을 처음부터 다시 받는다** |
 * | 5분 무활동 | "계속 보기" 를 눌러야 재개한다 |
 *
 * 재개할 때 옛 커서를 이어받지 않는 이유는, 그 사이 쌓인 양에 따라 분기가 생기기 때문이다
 * (몇백 건이 한 번에 오거나, 옛 목록과 사이에 구멍이 뚫리거나). 처음부터 받으면 그 분기가
 * 통째로 사라진다. 대가는 "이전 댓글 더 보기" 로 읽은 내역이 초기화되는 것 하나다.
 */

const PAGE_SIZE = 20

export type CommentsState =
  { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready' }

export type UseEventComments = {
  state: CommentsState
  /** 화면 순서(오래된 것이 위, 최신이 아래) */
  comments: EventComment[]
  totalCount: number
  hasMore: boolean
  /** 맨 아래에 있지 않은 동안 도착한 댓글 수 */
  unseenCount: number
  /** 무활동·탭 이탈로 폴링이 멈춘 상태 */
  paused: boolean
  loadingOlder: boolean
  loadOlder: () => void
  submit: (body: string) => Promise<void>
  remove: (commentId: string) => Promise<void>
  resume: () => void
  /** 사용자가 맨 아래를 보고 있는지 알려 준다. 안 본 개수 판정에 쓴다 */
  setAtBottom: (atBottom: boolean) => void
  /** 모달 안에서 조작이 있었다고 알린다. 무활동 타이머를 되돌린다 */
  markActive: () => void
}

export function useEventComments(
  eventId: string,
  status: BettingEventStatus | null,
): UseEventComments {
  const [state, setState] = useState<CommentsState>({ kind: 'loading' })
  const [comments, setComments] = useState<EventComment[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [unseenCount, setUnseenCount] = useState(0)
  const [paused, setPaused] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)

  /** 🔴 받은 최대 id. 목록에서 뽑지 않는다 */
  const cursorRef = useRef<string | null>(null)
  const atBottomRef = useRef(true)
  /*
    마지막 조작 시각. 렌더 중에 `Date.now()` 를 부르면 순수성 규칙에 걸리므로(oxlint
    `react(purity)`) 0 으로 두고 **폴링 effect 가 마운트될 때** 채운다.
  */
  const lastActiveAtRef = useRef(0)
  /*
    `loadOlder` 가 렌더마다 새로 만들어지지 않도록 목록과 진행 여부를 ref 로도 들고 있는다.
    이유는 `loadOlder` 주석에 있다.
  */
  const commentsRef = useRef<EventComment[]>([])
  const loadingOlderRef = useRef(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const failuresRef = useRef(0)
  /** 폴링 루프를 다시 깨우는 신호. 값이 바뀌면 effect 가 재시작한다 */
  const [pollEpoch, setPollEpoch] = useState(0)

  // 렌더 중에 ref 를 건드리지 않는다(oxlint `react(refs)`). 커밋된 뒤에 맞춰 둔다.
  useEffect(() => {
    commentsRef.current = comments
  }, [comments])

  const setAtBottom = useCallback((atBottom: boolean) => {
    atBottomRef.current = atBottom
    if (atBottom) setUnseenCount(0)
  }, [])

  const markActive = useCallback(() => {
    lastActiveAtRef.current = Date.now()
  }, [])

  const resume = useCallback(() => {
    lastActiveAtRef.current = Date.now()
    setPaused(false)
    setPollEpoch((epoch) => epoch + 1)
  }, [])

  /*
    폴링 루프. `relayPolling` 을 쓰는 `LiveRelayPanel` 과 같은 모양이다 —
    `setTimeout` 재귀라 **요청이 겹치지 않는다**(응답을 받은 뒤에 다음을 건다).

    🔴 화면을 떠나면 반드시 멈춘다. 타이머를 지우고 진행 중인 요청도 끊는다.
  */
  useEffect(() => {
    const controller = new AbortController()
    let cancelled = false

    // 마운트(그리고 resume·탭 복귀로 재시작할 때)가 곧 마지막 조작 시각이다.
    lastActiveAtRef.current = Date.now()

    /** 목록을 통째로 새로 받는다. 최초 진입과 재개가 같은 경로를 쓴다 */
    async function loadInitial(): Promise<void> {
      try {
        const page = await eventCommentsAdapter.list({
          eventId,
          size: PAGE_SIZE,
          signal: controller.signal,
        })
        if (cancelled) return
        setComments(replaceAll(page.items))
        setTotalCount(page.totalCount)
        setHasMore(page.hasMore ?? false)
        cursorRef.current = maxCursor(null, page.items)
        setUnseenCount(0)
        atBottomRef.current = true
        failuresRef.current = 0
        setState({ kind: 'ready' })
        schedule(commentPollIntervalMs(status))
      } catch (cause) {
        if (cancelled || controller.signal.aborted) return
        setState({
          kind: 'error',
          message: cause instanceof ApiError ? cause.message : '댓글을 불러오지 못했습니다.',
        })
      }
    }

    async function poll(): Promise<void> {
      if (cancelled) return

      // 무활동이면 멈춘다. "계속 보기" 가 resume() 으로 깨운다.
      if (Date.now() - lastActiveAtRef.current >= IDLE_STOP_MS) {
        setPaused(true)
        return
      }

      const after = cursorRef.current
      if (after === null) {
        schedule(commentPollIntervalMs(status))
        return
      }

      try {
        const page = await eventCommentsAdapter.list({
          eventId,
          after,
          signal: controller.signal,
        })
        if (cancelled) return

        failuresRef.current = 0
        /*
          🔴 **묘비는 "새 댓글" 이 아니다** (S15P21A503-743). 지워진 댓글도 `items` 에
          실려 오므로 그냥 세면 **읽을 것이 없는데 "새 댓글 1개 ↓" 가 뜬다.** 목록에는
          붙이되(자리를 지켜야 한다) 알림에서만 뺀다.
        */
        const arrived = page.items.filter((item) => !item.deleted).length

        setComments((current) => {
          const withNew = appendNewer(current, page.items)
          return markDeleted(withNew, page.deletedIds ?? [])
        })
        setTotalCount(page.totalCount)

        /*
          🔴 안 본 개수는 "맨 아래가 아닐 때 도착한 수" 다. 그리고 **지워진 것이 있으면
          같이 깎는다** — 안 그러면 "새 댓글 3개 ↓" 를 눌렀는데 2개만 나타난다.
        */
        if (arrived > 0 && !atBottomRef.current) {
          setUnseenCount((count) => count + arrived)
        }
        const deleted = page.deletedIds ?? []
        if (deleted.length > 0) {
          setUnseenCount((count) => Math.max(0, count - countUnseenDeleted(deleted)))
        }

        // 🔴 그리지 않은 것까지 포함해 커서를 올린다.
        cursorRef.current = maxCursor(cursorRef.current, page.items)
        schedule(commentPollIntervalMs(status))
      } catch (cause) {
        if (cancelled || controller.signal.aborted) return

        // 재시도할 수 없는 실패(4xx)는 멈춘다. 다시 물어도 같은 답이 온다.
        if (cause instanceof ApiError && cause.status < 500 && cause.status !== 429) {
          setPaused(true)
          return
        }
        failuresRef.current += 1
        schedule(retryDelayMs(failuresRef.current))
      }
    }

    /** 안 본 것 중 지워진 수. 지금은 상한 없이 세지 않고 보수적으로 1건씩만 깎는다 */
    function countUnseenDeleted(deletedIds: readonly string[]): number {
      return deletedIds.length === 0 ? 0 : 1
    }

    function schedule(delay: number): void {
      if (cancelled) return
      timerRef.current = setTimeout(() => void poll(), delay)
    }

    void loadInitial()

    /*
      탭을 벗어나면 멈추고, 돌아오면 **처음부터 다시 받는다.** 옛 커서를 이어받지 않는
      이유는 위 주석에 있다.
    */
    function onVisibility(): void {
      if (document.visibilityState === 'hidden') {
        clearTimeout(timerRef.current)
        return
      }
      clearTimeout(timerRef.current)
      lastActiveAtRef.current = Date.now()
      setPaused(false)
      void loadInitial()
    }
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      cancelled = true
      clearTimeout(timerRef.current)
      controller.abort()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [eventId, status, pollEpoch])

  /*
    과거를 더 불러온다. **위 끝에 닿으면 스크롤 핸들러가 부른다** — 버튼은 없앴다.

    🔴 **의존성이 `eventId` 뿐이어야 한다.** `comments` 나 `loadingOlder` 를 넣으면 이
    함수가 렌더마다 새로 만들어지고, 그것을 의존성으로 받는 `CommentFeed` 의 스크롤
    핸들러까지 매번 다시 붙는다 — **1초마다 목록이 바뀌는 화면**이라 그 비용이 계속 든다.
    그래서 목록과 진행 여부를 상태가 아니라 ref 로 읽는다.
  */
  const loadOlder = useCallback(() => {
    if (loadingOlderRef.current) return
    const oldest = commentsRef.current[0]
    if (oldest === undefined) return

    loadingOlderRef.current = true
    setLoadingOlder(true)
    markActive()
    void eventCommentsAdapter
      .list({ eventId, before: oldest.id, size: PAGE_SIZE })
      .then((page) => {
        setComments((current) => prependOlder(current, page.items))
        setTotalCount(page.totalCount)
        setHasMore(page.hasMore ?? false)
        // 🔴 과거를 읽는 일은 **커서를 건드리지 않는다.** 새 것을 받는 일과 무관하다.
      })
      .finally(() => {
        loadingOlderRef.current = false
        setLoadingOlder(false)
      })
  }, [eventId, markActive])

  /*
    🔴 **낙관적으로 먼저 그리지 않는다** (2026-09-17 결정).

    전에는 보내기 전에 말풍선을 붙여 두고 서버가 거절하면 되돌렸는데, 클린봇에 걸리는 글은
    **잠깐 올라갔다가 사라지는 것처럼 보였다.** 부적절한 표현이 한 번 화면에 떴다가 지워지는
    것이라 인상이 나쁘다.

    그래서 **서버가 받아 준 뒤에 붙인다.** 거절되면 애초에 아무것도 그려지지 않는다.

    대가는 한 왕복(로컬 기준 100ms 안팎)만큼 늦게 보이는 것이다. 폴링이 1초라 그 안에
    끝나므로 체감 차이가 거의 없고, **임시 id·되돌리기·`replaceTemp` 가 통째로 사라져**
    코드도 줄었다.

    ⚠️ **프런트에 욕설 사전을 넣어 미리 거르지는 않는다.** 그러면 즉시 막을 수 있지만
    번들이 670KB 늘고 판정 규칙이 서버와 두 벌이 되어 갈라진다 (계획서 §3-4).
    여기서 없애려던 것은 *"떴다가 사라지는 것"* 이고, 그건 이 변경으로 해결된다.
  */
  const submit = useCallback(
    async (body: string) => {
      markActive()
      const saved = await eventCommentsAdapter.create(eventId, body)
      setComments((current) => appendNewer(current, [saved]))
      setTotalCount((count) => count + 1)
      // 🔴 진짜 id 를 받은 **뒤에야** 커서를 올린다.
      cursorRef.current = maxCursor(cursorRef.current, [saved])
    },
    [eventId, markActive],
  )

  /**
   * 내 댓글을 지운다.
   *
   * 🔴 **줄을 빼지 않고 묘비로 바꾼다** (S15P21A503-743). 빼면 아래 내용이 위로 딸려
   * 올라와 읽던 자리가 밀린다 — 서버가 지워진 댓글을 계속 내려주는 이유가 그것이다.
   *
   * 여기서는 **먼저 바꾸고 나중에 보낸다.** 작성(`submit`)과 반대인데, 이유가 갈린다:
   * 작성은 클린봇에 걸려 **거절당할 수 있어서** 먼저 그리면 떴다가 사라지지만, 삭제는
   * 내 댓글에만 뜨는 버튼이라 거의 실패하지 않는다. 실패하면 되돌린다.
   */
  const remove = useCallback(
    async (commentId: string) => {
      markActive()
      const snapshot = comments
      setComments((current) => markDeleted(current, [commentId]))
      setTotalCount((count) => Math.max(0, count - 1))

      try {
        await eventCommentsAdapter.remove(commentId)
      } catch (cause) {
        // 이미 지워진 것이면 묘비가 된 상태가 맞다 — 되돌리지 않는다.
        if (cause instanceof ApiError && cause.code === 'COMMENT_NOT_FOUND') return
        setComments(snapshot)
        setTotalCount((count) => count + 1)
        throw cause
      }
    },
    [comments, markActive],
  )

  return {
    state,
    comments,
    totalCount,
    hasMore,
    unseenCount,
    paused,
    loadingOlder,
    loadOlder,
    submit,
    remove,
    resume,
    setAtBottom,
    markActive,
  }
}
