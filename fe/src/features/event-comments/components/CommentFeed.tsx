import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

import CommentBubble from '@/features/event-comments/components/CommentBubble'
import {
  OPEN_TOTAL_MS,
  bubbleDelayMs,
  prefersReducedMotion,
} from '@/features/event-comments/lib/dockMotion'
import type { EventComment } from '@/features/event-comments/model/types'

/**
 * 댓글 목록 (S15P21A503-724).
 *
 * ## 🔴 방향이 챗봇 대화창과 같다 — 최신이 맨 아래
 *
 * 그래서 **새 댓글이 아래에 붙고 위쪽 내용이 안 늘어나므로 읽던 줄이 안 밀린다.** 설계
 * 원안(최신이 맨 위)이 필요로 했던 대기열이 통째로 없어졌다. 남은 일은 *"맨 아래에 있으면
 * 따라 내려간다"* 하나다.
 *
 * ## 🔴 과거는 버튼이 아니라 **스크롤로** 불러온다 (2026-09-17 결정)
 *
 * "이전 댓글 더 보기" 버튼을 없애고, **위 끝에 닿으면 자동으로** 다음 20개를 붙인다.
 * 위쪽은 그라데이션으로 흐려지는 구간이라 거기 버튼을 두는 것 자체가 어색했다.
 *
 * 자동으로 바꾸면서 막아야 할 것이 둘 생겼다:
 *
 * | 함정 | 막는 법 |
 * |---|---|
 * | **화면이 튄다** — 과거가 위에 붙으면 읽던 줄이 밀린다 | 붙인 뒤 늘어난 높이만큼 `scrollTop` 을 더한다 (`useLayoutEffect`) |
 * | **무한 호출** — 내용이 짧아 굴릴 수 없으면 `scrollTop` 이 늘 0 이라 계속 부른다 | 굴릴 수 있을 때만(`scrollHeight > clientHeight`) 부른다 |
 *
 * 보정은 **`useLayoutEffect` 여야 한다.** `useEffect` 로 하면 한 프레임 동안 튄 화면이 보인다.
 *
 * ## 🔴 불러오는 중이라는 **문구를 목록에 두지 않는다** (2026-09-17 결정)
 *
 * "이전 댓글 불러오는 중…" 을 목록 맨 위에 띄웠었는데, 위쪽 여백(`padding-top`) 때문에
 * 판의 위쪽 1/4 지점에 가운데 정렬로 떴다가 사라졌다 — **응답이 빠를수록 깜빡여서
 * 버벅이는 것처럼 보였다.** 게다가 그 자리가 마스크 경계라 흐릿하게 나타났다 사라진다.
 *
 * 지금은 그 신호를 **입력창 테두리를 도는 선**이 대신한다(`CommentComposer`). 목록 안에서
 * 나타나고 사라지는 것이 하나도 없으니 아무것도 안 밀린다.
 *
 * ## 🔴 계단식 등장은 **여는 순간에만** 돈다
 *
 * 말풍선은 열 때 아래에서 위로 하나씩 나타나는데, 그 연출이 계속 살아 있으면 **폴링으로
 * 새 댓글이 붙을 때마다 0.1초씩 늦게 떠서** 느려 보인다. 그래서 `entering` 을 열기 연출
 * 길이만큼만 켰다가 끈다.
 *
 * 타이머를 이 컴포넌트에서 시작하는 것이 중요하다 — 도크가 열린 시점이 아니라 **목록이
 * 처음 그려진 시점**이 기준이어야 한다. 첫 응답이 늦으면 도크 기준 타이머는 말풍선이
 * 나오기도 전에 끝나 버린다.
 */

/** "맨 아래" 판정 여유(px). 정확히 0 을 요구하면 소수점 오차·확대 배율에서 영영 참이 안 된다 */
const BOTTOM_THRESHOLD_PX = 8

/**
 * 이만큼 위에 닿으면 과거를 더 불러온다(px).
 *
 * 0 이 아니라 여유를 두는 이유는 **보정 직후 다시 걸리지 않게** 하기 위해서다. 과거 20개가
 * 붙으면 `scrollTop` 이 그 높이만큼 커지므로 이 값보다 훨씬 아래가 된다.
 */
const TOP_LOAD_THRESHOLD_PX = 48

type Props = {
  comments: EventComment[]
  /** 도크가 닫히는 중. 순서가 뒤집혀 위 말풍선부터 버튼으로 빨려 들어간다 */
  closing: boolean
  hasMore: boolean
  loadingOlder: boolean
  onLoadOlder: () => void
  onDelete: (commentId: string) => void
  onAtBottomChange: (atBottom: boolean) => void
  onActivity: () => void
  /** 맨 아래로 내려달라는 요청이 바뀔 때마다 실행한다 ("새 댓글 N개 ↓" 버튼) */
  scrollToBottomSignal: number
}

export default function CommentFeed({
  comments,
  closing,
  hasMore,
  loadingOlder,
  onLoadOlder,
  onDelete,
  onAtBottomChange,
  onActivity,
  scrollToBottomSignal,
}: Props) {
  const boxRef = useRef<HTMLDivElement>(null)
  const atBottomRef = useRef(true)
  const [entering, setEntering] = useState(!prefersReducedMotion())
  /** 직전 렌더의 첫 댓글 id 와 그때의 scrollHeight. 과거가 앞에 붙었는지 판정한다 */
  const prevFirstIdRef = useRef<string | undefined>(undefined)
  const prevScrollHeightRef = useRef(0)

  const isAtBottom = useCallback((box: HTMLDivElement): boolean => {
    return box.scrollHeight - box.scrollTop - box.clientHeight <= BOTTOM_THRESHOLD_PX
  }, [])

  const handleScroll = useCallback(() => {
    const box = boxRef.current
    if (box === null) return

    const atBottom = isAtBottom(box)
    if (atBottom !== atBottomRef.current) {
      atBottomRef.current = atBottom
      onAtBottomChange(atBottom)
    }
    onActivity()

    /*
      🔴 위 끝에 닿으면 과거를 자동으로 더 붙인다.

      `scrollHeight > clientHeight` 조건이 **무한 호출을 막는다.** 댓글이 몇 개뿐이라 굴릴
      수 없으면 `scrollTop` 이 늘 0 이고, 그 조건이 없으면 스크롤 이벤트가 날 때마다 서버를
      계속 부른다.
    */
    if (
      hasMore &&
      !loadingOlder &&
      box.scrollHeight > box.clientHeight &&
      box.scrollTop <= TOP_LOAD_THRESHOLD_PX
    ) {
      onLoadOlder()
    }
  }, [hasMore, isAtBottom, loadingOlder, onActivity, onAtBottomChange, onLoadOlder])

  /*
    🔴 목록이 바뀔 때마다 두 갈래로 갈린다.

    ① 과거가 **앞에** 붙었다 → 늘어난 높이만큼 scrollTop 을 더해 읽던 줄을 제자리에 둔다
    ② 새 것이 **뒤에** 붙었다 → 맨 아래에 있었을 때만 따라 내려간다

    판정은 "첫 댓글 id 가 바뀌었는가" 로 한다. 앞에 붙으면 바뀌고, 뒤에 붙으면 안 바뀐다.
  */
  useLayoutEffect(() => {
    const box = boxRef.current
    if (box === null) return

    const firstId = comments[0]?.id
    const prependedOlder =
      prevFirstIdRef.current !== undefined &&
      firstId !== undefined &&
      firstId !== prevFirstIdRef.current

    if (prependedOlder) {
      box.scrollTop += box.scrollHeight - prevScrollHeightRef.current
    } else if (atBottomRef.current) {
      // 컨테이너만 굴린다. `scrollIntoView` 는 도크 바깥까지 움직일 수 있다
      // (`ChatPanel` 이 같은 이유로 그렇게 한다).
      box.scrollTop = box.scrollHeight
    }

    prevFirstIdRef.current = firstId
    prevScrollHeightRef.current = box.scrollHeight
  }, [comments])

  /** 열기 연출이 끝나면 계단을 끈다. 이후 새 댓글은 지연 없이 바로 붙는다 */
  useEffect(() => {
    const timer = setTimeout(() => setEntering(false), OPEN_TOTAL_MS)
    return () => clearTimeout(timer)
  }, [])

  /** "새 댓글 N개 ↓" 가 누르면 맨 아래로 내려간다 */
  useEffect(() => {
    const box = boxRef.current
    if (box === null || scrollToBottomSignal === 0) return
    box.scrollTop = box.scrollHeight
  }, [scrollToBottomSignal])

  /**
   * 말풍선을 펼치거나 접어 높이가 바뀌면 판정을 다시 한다.
   *
   * 🔴 **한 프레임 뒤에 잰다** (S15P21A503-851). 이 함수는 말풍선의 `onClick` 안에서
   * 불리는데, 그 시점의 DOM 은 아직 **접기 전 높이**다 — React 는 핸들러가 끝난 뒤에야
   * 다시 그린다. 그대로 재면 바뀌기 **전** 목록을 재게 된다.
   *
   * 접기에서 특히 티가 난다: 중간쯤 읽다가 위쪽 말풍선을 접으면 목록이 짧아지면서
   * 브라우저가 `scrollTop` 을 끝으로 당긴다 — **실제로는 맨 아래인데** 옛 높이로 잰 값은
   * "아니다" 라고 답한다. 그러면 `새 댓글 N개 ↓` 가 떠 있는 채로 새 댓글이 따라 내려오지
   * 않는다.
   */
  const handleHeightChange = useCallback(() => {
    requestAnimationFrame(() => {
      const box = boxRef.current
      if (box === null) return
      const atBottom = isAtBottom(box)
      atBottomRef.current = atBottom
      onAtBottomChange(atBottom)
    })
  }, [isAtBottom, onAtBottomChange])

  return (
    <div
      className="comment-feed flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-3"
      onScroll={handleScroll}
      ref={boxRef}
    >
      {comments.length === 0 ? (
        <p className="ec-floating-text mx-auto w-fit py-8 text-body-sm text-navy">
          첫 댓글을 남겨 보세요
        </p>
      ) : (
        /*
          🔴 `mt-auto` 로 **아래에 붙인다.** 목록 위에 그라데이션을 피하려고 둔 여백
          (`.comment-feed` 의 `padding-top`)이 있어서, 댓글이 몇 개뿐일 때 위에서부터
          쌓으면 **판 한가운데에 둥둥 떠 보인다.** 대화창처럼 바닥부터 차오르게 한다.
        */
        <ul className="mt-auto flex flex-col gap-2">
          {comments.map((comment, index) => (
            <CommentBubble
              /* 맨 아래가 0. 계단은 이 값으로 놓인다 — `dockMotion` 주석 참고 */
              animation={closing ? 'out' : entering ? 'in' : null}
              animationDelayMs={bubbleDelayMs(comments.length - 1 - index, closing)}
              comment={comment}
              key={comment.id}
              onDelete={onDelete}
              onHeightChange={handleHeightChange}
            />
          ))}
        </ul>
      )}
    </div>
  )
}
