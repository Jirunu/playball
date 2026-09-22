import { useEffect, useRef, useState } from 'react'

import { useAuth } from '@/features/auth'
import type { BettingEventStatus } from '@/features/betting-events/model/types'
import CommentComposer from '@/features/event-comments/components/CommentComposer'
import CommentFeed from '@/features/event-comments/components/CommentFeed'
import { useEventComments } from '@/features/event-comments/hooks/useEventComments'
import {
  DOCK_BUTTON_SIZE,
  DOCK_FADE,
  DOCK_GAP,
  DOCK_INNER_GAP,
} from '@/features/event-comments/lib/dockLayout'
import { BUBBLES_OUT_MS } from '@/features/event-comments/lib/dockMotion'
import '@/features/event-comments/eventComments.css'

/**
 * 댓글 도크 (S15P21A503-724).
 *
 * ## 🔴 모달이 아니다 — 배경을 가리지 않는다
 *
 * 처음에는 `RewardDialog` 처럼 화면 전체를 덮는 모달로 만들었다가 **도크로 되돌렸다**
 * (2026-09-17). 계획서 §3-2 가 그 위험을 미리 적어 두었다:
 *
 * > 모달은 배경을 가린다. **중계를 보면서 댓글을 쓸 수 없다.**
 *
 * `features/chatbot/components/ChatbotDock.tsx` 와 같은 배선을 쓴다:
 *
 * | | |
 * |---|---|
 * | `aria-modal` | **`false`** — 배경도 여전히 페이지의 일부다 |
 * | z-index | **`--z-dropdown`(200)** — 모달(400)보다 **아래**여야 한다 |
 * | 배경 덮개 | **없다** |
 * | 바깥 클릭 | **닫는다** (2026-09-17 변경) |
 * | 자리 | **왼쪽 아래** — 챗봇이 오른쪽 아래를 쓴다 |
 *
 * ## 🔴 판 하나가 전부를 감싼다 — 입력창도 버튼 자리도 그 안이다
 *
 * 전에는 목록만 블러 판이고 입력창은 그 아래에 따로 떠 있었는데, **흐림이 목록에서 끊겨
 * 두 물건처럼 보였다.** 지금은 판을 버튼 줄까지 내리고 그 안에 입력창을 넣는다
 * (2026-09-17 결정).
 *
 * ```
 *   ┌────────────────────┐
 *   │  말풍선 …          │  ← CommentFeed
 *   │ [빈자리] [ 입력창 ] │  ← 아래 줄. 빈자리 위에 버튼이 겹쳐 앉는다
 *   └────────────────────┘
 *      (●)  ← EventCommentsButton (판 바깥의 fixed)
 * ```
 *
 * 버튼만 판 밖에 남는 이유는 **닫혀 있을 때도 혼자 살아 있어야** 하기 때문이다
 * (`lib/dockLayout.ts` 참고). 그래서 판은 버튼을 **뒤에서 감싸기만** 하고, 겹치는
 * 48×48 자리는 빈 칸으로 비워 둔다.
 *
 * ## 🔴 닫을 때 바로 사라지지 않는다
 *
 * `closing` 이 켜지면 **말풍선부터 위에서 아래로 빠지고 마지막에 판이 접힌다.** 그동안
 * 이 컴포넌트는 그대로 마운트되어 있어야 하므로, 언마운트 시점은 부모가
 * `CLOSE_TOTAL_MS` 타이머로 잡는다.
 *
 * ## 🔴 선도 헤더도 없다
 *
 * 헤더 막대·구분선·테두리·댓글 수 표시가 전부 없다. 판은 **흰 면이 아니라 블러**로 만든다.
 * 떠 있는 글씨("이전 댓글 더 보기" 등)는 알약 배경 대신 **후광 그림자**(`.ec-floating-text`)
 * 로 읽히게 한다.
 *
 * 닫는 경로는 셋이다 — **여닫이 버튼**(`×` 로 바뀐다) · **Esc** · **바깥 클릭**.
 *
 * ⚠️ 바깥 클릭으로 닫는 것은 **도크의 원래 취지와 상충한다.** 배경을 가리지 않는 이유가
 * "중계를 보면서 댓글을 쓰기" 였는데, 이제 뒤쪽을 한 번 누를 때마다 댓글창이 닫힌다.
 * 요청에 따라 넣었고, 거슬리면 이 `useEffect` 하나만 지우면 원래대로 돌아간다.
 */
/** 로딩 띠가 버튼 밖으로 나오는 폭(px). CSS `.ec-loading-ring` 의 `padding` 과 같다 */
const RING_EDGE = 3

type Props = {
  eventId: string
  status: BettingEventStatus | null
  onClose: () => void
  /** 닫히는 연출이 도는 중. 켜지면 순서가 뒤집혀 버튼 쪽으로 빨려 들어간다 */
  closing: boolean
}

export default function EventCommentsDock({ eventId, status, onClose, closing }: Props) {
  const { user } = useAuth()
  const {
    state,
    comments,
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
  } = useEventComments(eventId, status)

  const [scrollSignal, setScrollSignal] = useState(0)
  const ringVisible = state.kind === 'loading' || loadingOlder
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    addEventListener('keydown', onKeyDown)
    return () => removeEventListener('keydown', onKeyDown)
  }, [onClose])

  /*
    바깥을 누르면 닫는다.

    🔴 **여닫이 버튼은 빼야 한다.** 버튼을 누르면 `pointerdown` 으로 여기서 한 번 닫고,
    이어서 `click` 으로 버튼이 다시 열어 버려서 **눌러도 안 닫히는** 것처럼 보인다.
    버튼에 붙은 `data-ec-toggle` 로 걸러 낸다.

    `click` 이 아니라 `pointerdown` 인 이유는 **드래그** 때문이다. 판 안에서 글자를
    선택하다 손이 밖에서 떨어지면 `click` 은 바깥에서 일어난 것으로 잡혀 닫힌다.
  */
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (panelRef.current?.contains(target) === true) return
      if (target.closest('[data-ec-toggle]') !== null) return
      onClose()
    }
    addEventListener('pointerdown', onPointerDown)
    return () => removeEventListener('pointerdown', onPointerDown)
  }, [onClose])

  return (
    <>
      <div
        aria-labelledby="event-comments-title"
        aria-modal="false"
        className={`ec-dock-panel fixed z-(--z-dropdown) flex flex-col overflow-hidden ${
          closing ? 'ec-panel-out' : 'ec-panel-in'
        }`}
        ref={panelRef}
        role="dialog"
        style={{
          // 판만 `DOCK_FADE` 만큼 바깥으로 나간다. 안쪽 padding 이 같은 값을 되돌려서
          // 내용 좌표는 그대로다 — CSS 의 `--ec-fade` 주석 참고.
          left: DOCK_GAP - DOCK_FADE,
          bottom: DOCK_GAP - DOCK_FADE,
          // 판은 말풍선이 전부 빠진 **뒤에** 접힌다. 열 때는 판이 먼저라 지연이 없다.
          animationDelay: closing ? `${BUBBLES_OUT_MS}ms` : undefined,
        }}
      >
        <h2 className="sr-only" id="event-comments-title">
          댓글
        </h2>

        {/*
          🔴 **목록 자리는 상태와 관계없이 늘 잡아 둔다.**

          이 껍데기가 없으면 불러오는 동안 판 안에 `flex-1` 짜리 자식이 하나도 없다.
          그러면 남는 자리를 먹을 것이 없어서 **입력창 줄이 판 맨 위에 붙었다가**, 목록이
          도착하는 순간 아래로 튕겨 내려간다 — 열 때마다 한 번 덜컹거리던 원인이다.

          빈 `div` 하나가 그 자리를 미리 차지해서, 입력창은 처음부터 끝까지 바닥에 있다.
        */}
        <div className="flex min-h-0 flex-1 flex-col">
          {state.kind === 'error' && (
            <p className="ec-floating-text m-auto px-4 text-center text-body-sm text-failed">
              {state.message}
            </p>
          )}

          {state.kind === 'ready' && (
            <>
              <CommentFeed
                closing={closing}
                comments={comments}
                hasMore={hasMore}
                loadingOlder={loadingOlder}
                onActivity={markActive}
                onAtBottomChange={setAtBottom}
                onDelete={(commentId) => void remove(commentId)}
                onLoadOlder={loadOlder}
                scrollToBottomSignal={scrollSignal}
              />

              {/*
              "새 댓글 N개 ↓" — 위로 올려 읽는 중에만 뜬다. 댓글은 **이미 목록에 붙어 있다**
              — 아래에 붙는 것은 읽던 줄을 밀지 않으므로 대기시킬 이유가 없다. 이 버튼은
              "밑에 새 게 있다" 를 알리고 데려다주는 역할만 한다.

              🔴 **라임 면 + 네이비 글자로 돌아왔다** (2026-09-17 결정). 라임 글씨를
              두 번 시도했다가(네이비 외곽선 → 맨 라임) 둘 다 안 보였는데, 원인이 취향이
              아니라 **디자인 시스템이 이미 금지해 둔 조합**이었다:

              > 라임은 **면으로만**. 라임 계열 글자가 필요하면 `lime-tx`. (§7-2)
              > `lime` 은 흰 배경 대비 **1.17** — 글자로 쓸 수 없다.

              같은 문서가 주 CTA 를 **`lime` 면 + `navy` 글자(10.53)** 로 정해 두었다.
              이 줄은 판에서 유일하게 "눌러 달라" 고 말하는 것이라 그 배합이 맞다.
              배경 없이 글자만 두는 규칙을 여기서만 깨는 셈인데, **안 보이면 없는 것과
              같아서** 그 규칙을 지킬 이유가 사라진다.
            */}
              {unseenCount > 0 && (
                <div className="shrink-0 pb-1 text-center">
                  <button
                    className="ec-raised rounded-full bg-lime px-3 py-1 text-body-sm font-semibold text-navy outline-none focus-visible:ring-3 focus-visible:ring-navy"
                    onClick={() => {
                      setScrollSignal((signal) => signal + 1)
                      setAtBottom(true)
                      markActive()
                    }}
                    type="button"
                  >
                    새 댓글 {unseenCount}개 ↓
                  </button>
                </div>
              )}

              {paused && (
                <div className="shrink-0 pb-1 text-center">
                  <button
                    className="ec-floating-text rounded-sm px-2 text-body-sm text-navy outline-none focus-visible:ring-3 focus-visible:ring-navy"
                    onClick={resume}
                    type="button"
                  >
                    자동 새로고침이 멈췄어요 — 계속 보기
                  </button>
                </div>
              )}
            </>
          )}
        </div>
        {/*
          아래 줄. 왼쪽 빈 칸은 **여닫이 버튼이 겹쳐 앉을 자리**다 — 버튼은 판 바깥의
          `fixed` 요소라 여기에는 자리만 비워 둔다. 폭이 어긋나면 버튼이 입력창을 덮는다.

          🔴 **`height` 가 아니라 `minHeight` 다** (S15P21A503-851). 입력창이 `textarea` 로
          바뀌어 내용만큼 자라는데, 높이를 고정하면 자란 만큼 **판 밖으로 삐져나간다.**

          | | |
          |---|---|
          | 한 줄(42px)일 때 | 줄 높이는 그대로 48px, `items-center` 가 오늘처럼 가운데 맞춘다 |
          | 자랐을 때 | 줄이 따라 자라고 **목록(`flex-1 min-h-0`)이 그만큼 양보한다** — 판 높이는 고정이다 |

          여닫이 버튼과는 어느 높이에서도 안 겹친다. 왼쪽 `DOCK_BUTTON_SIZE` 는 아래 빈 칸이
          계속 잡고 있고, 버튼은 판 바깥 `fixed` 라 판 왼쪽 **아래** 모서리에 그대로 앉는다.
        */}
        <div
          className="flex shrink-0 items-center"
          style={{ minHeight: DOCK_BUTTON_SIZE, gap: DOCK_INNER_GAP }}
        >
          <div aria-hidden="true" className="shrink-0" style={{ width: DOCK_BUTTON_SIZE }} />
          <div className="min-w-0 flex-1">
            <CommentComposer
              autoFocus
              canWrite={user !== null}
              onActivity={markActive}
              onSubmit={submit}
            />
          </div>
        </div>
      </div>
      {/*
        🔴 **불러오는 중 — 여닫이 버튼을 도는 라임 띠.**

        버튼은 이 컴포넌트가 아니라 부모(`EventCommentsButton`)가 그리지만, **불러오는지를
        아는 것은 여기**다. 상태를 부모까지 끌어올리는 대신 같은 좌표에 `fixed` 로 띠만
        겹쳐 놓는다 — 버튼과 이 띠는 `lib/dockLayout.ts` 의 같은 상수를 본다.

        띠가 버튼보다 `RING_EDGE` 만큼 커서 보이는 부분이 전부 버튼 **바깥**이다. 버튼이
        나중에 그려져 위에 오지만 겹치는 픽셀이 없다.
      */}
      {ringVisible && (
        <span
          aria-hidden="true"
          className="ec-loading-ring fixed z-(--z-dropdown)"
          style={{
            left: DOCK_GAP - RING_EDGE,
            bottom: DOCK_GAP - RING_EDGE,
            width: DOCK_BUTTON_SIZE + RING_EDGE * 2,
            height: DOCK_BUTTON_SIZE + RING_EDGE * 2,
          }}
        />
      )}

      {/* 도는 띠는 그림일 뿐이라 진행 상황을 소리로도 알린다 */}
      <span aria-live="polite" className="sr-only">
        {ringVisible ? '댓글을 불러오는 중' : ''}
      </span>
    </>
  )
}
