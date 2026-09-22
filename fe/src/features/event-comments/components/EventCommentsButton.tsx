import { useEffect, useRef, useState } from 'react'

import type { BettingEventStatus } from '@/features/betting-events/model/types'
import CommentPeek from '@/features/event-comments/components/CommentPeek'
import EventCommentsDock from '@/features/event-comments/components/EventCommentsDock'
import { useCommentPulse } from '@/features/event-comments/hooks/useCommentPulse'
import { DOCK_BUTTON_SIZE, DOCK_GAP } from '@/features/event-comments/lib/dockLayout'
import { CLOSE_TOTAL_MS, prefersReducedMotion } from '@/features/event-comments/lib/dockMotion'
import '@/features/event-comments/eventComments.css'

/**
 * 댓글 도크 여닫이 (S15P21A503-724).
 *
 * ## 🔴 닫혀 있을 때와 열려 있을 때가 **다른 물건**이다 (2026-09-22 결정)
 *
 * ```
 *  닫힘   ┌─────────────────────┐    열림   (×)  ← 48px 원
 *         │ (라) 라온  방금      │              판이 비워 둔 자리에 앉는다
 *         │ 오늘 선발 누구야?     │
 *         ├─────────────────────┤
 *         │ 댓글 24개 모두 보기 →│
 *         └─────────────────────┘
 * ```
 *
 * 닫혀 있으면 **내용을 들고 있는 카드**(`CommentPeek`), 열려 있으면 **닫기 원**이다.
 * 왜 카드인지는 그 파일에 있다 — 요약하면 동그란 버튼이 오른쪽 아래 챗봇과 구분되지
 * 않았고, 구석의 작은 알약은 글자를 붙여도 눈에 걸리지 않았다.
 *
 * 🔴 **원은 열렸을 때만 필요하다.** 판이 왼쪽 아래에 `DOCK_BUTTON_SIZE` 정사각형을 비워
 * 두는데(`lib/dockLayout.ts`) 그 자리에 앉을 것이 있어야 하고, 그때는 카드가 할 일이
 * 없다 — 목록이 이미 펼쳐져 있으니 최신 한 줄을 또 보여줄 이유가 없다.
 *
 * ⚠️ **둘 사이에 모핑 연출이 없다.** 카드(약 284×92)와 원(48×48)은 크기도 모양도 너무
 * 달라서 억지로 이으면 찌그러지는 장면이 된다. 대신 판이 **같은 모서리에서** 자라나며
 * 시선을 가져가고(`.ec-panel-in`), 닫을 때 카드가 다시 떠오른다(`.ec-peek-in`).
 *
 * 🔴 **화면 왼쪽 아래다.** `ChatbotDock` 이 `App.tsx` 에 전역으로 있고 랜딩 히어로를 뺀
 * 모든 화면에서 **오른쪽 아래**를 차지한다(`placement: 'corner'`) — 같은 자리면 포개진다.
 *
 * 챗봇과 다른 점 하나: **이것은 전역이 아니다.** 베팅 상세에서만 렌더된다.
 *
 * ## 🔴 데이터가 두 벌 돈다 — 겹치지 않게
 *
 * | | 누가 | 주기 | 언제 |
 * |---|---|---|---|
 * | 카드 | `useCommentPulse` | 15초 | **닫혀 있을 때만** (`enabled: !open`) |
 * | 목록 | `useEventComments` | 1초 | 열려 있을 때 (도크 안쪽) |
 *
 * 닫힌 동안에도 요청이 도는 것은 **의도된 변경**이다. 원래 설계는 "닫히면 폴링이 아예 안
 * 돈다" 였는데, 카드가 최신 한 줄을 들고 있으려면 누군가는 물어봐야 한다. 주기를 15배로
 * 벌린 근거는 `lib/commentPolling.ts` 에 있다.
 *
 * ## 🔴 상태가 셋이다 — 닫히는 중에도 도크는 살아 있다
 *
 * ```
 *  closed ──클릭──▶ open ──클릭/Esc──▶ closing ──CLOSE_TOTAL_MS──▶ closed
 *     ▲                                   │
 *     └──────── 다시 클릭하면 open 으로 ───┘
 * ```
 *
 * 닫기 연출(말풍선이 하나씩 버튼으로 빨려 들어감)이 도는 동안 도크를 언마운트하면
 * **아무것도 안 보이고 끝난다.** 그래서 `closing` 을 거쳐 타이머가 끝난 뒤에 내린다.
 *
 * ⚠️ 그 0.6초 동안 목록 폴링이 계속 돈다. 멈추려면 훅에 정지 신호를 하나 더 내야 하는데,
 * 요청 한두 번 값이라 그대로 뒀다.
 *
 * ## 🔴 판은 닫기 원 **뒤에** 그려야 한다
 *
 * 판이 원 자리까지 덮으므로 둘이 겹친다. 둘 다 같은 `z-index` 라 **DOM 순서가 승부를
 * 가른다** — 도크를 먼저 쓰고 원을 나중에 써야 원이 위로 온다. 뒤집으면 판이 원을 가려서
 * 닫을 수가 없다.
 */
export default function EventCommentsButton({
  eventId,
  status,
}: {
  eventId: string
  status: BettingEventStatus | null
}) {
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>('closed')
  /** 카드의 바와 닫기 원이 번갈아 물려받는다. 닫은 뒤 포커스를 되돌릴 곳이다 */
  const toggleRef = useRef<HTMLButtonElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const open = phase !== 'closed'
  const { totalCount, latest, failed } = useCommentPulse({ eventId, status, enabled: !open })

  useEffect(() => () => clearTimeout(timerRef.current), [])

  function finishClose(): void {
    setPhase('closed')
    toggleRef.current?.focus()
  }

  /** 연출을 시작하고, 끝나면 도크를 내린다 */
  function beginClose(): void {
    // 이미 닫히는 중이면 무시한다 — Esc 를 연타하면 타이머가 계속 새로 걸려 안 닫힌다.
    if (phase === 'closing') return
    clearTimeout(timerRef.current)
    // 움직임을 줄이는 설정이면 기다릴 연출이 없다 — 바로 내린다.
    if (prefersReducedMotion()) {
      finishClose()
      return
    }
    setPhase('closing')
    timerRef.current = setTimeout(finishClose, CLOSE_TOTAL_MS)
  }

  /** 닫히는 도중에 다시 눌러도 열린다. 타이머를 지우지 않으면 곧 저절로 닫힌다 */
  function openDock(): void {
    clearTimeout(timerRef.current)
    setPhase('open')
  }

  /*
    🔴 **포커스가 살아서 건너간다.** 카드의 바와 닫기 원은 서로 다른 DOM 요소라, 키보드로
    바를 눌러 열면 그 요소가 사라지면서 포커스가 `<body>` 로 떨어진다. 도크가 열릴 때
    입력창으로 `autoFocus` 가 들어가 그 구멍을 메우고(`CommentComposer`), 닫을 때는
    `finishClose` 가 새로 그려진 바로 되돌린다.
  */
  if (!open) {
    return (
      <CommentPeek
        buttonRef={toggleRef}
        failed={failed}
        latest={latest}
        onOpen={openDock}
        totalCount={totalCount}
      />
    )
  }

  return (
    <>
      {/* 🔴 도크가 먼저다 — 닫기 원이 판 위로 올라와야 한다 (위 주석 참고) */}
      <EventCommentsDock
        closing={phase === 'closing'}
        eventId={eventId}
        onClose={beginClose}
        status={status}
      />

      <button
        aria-expanded={true}
        aria-haspopup="dialog"
        aria-label="댓글 닫기"
        className="ec-dock-button fixed z-(--z-dropdown) grid place-items-center rounded-full bg-navy text-lime shadow-overlay outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
        data-ec-toggle=""
        /* 🔴 `closing` 중에 누르면 **다시 열린다** — `beginClose` 만 걸면 그 경로가 막힌다 */
        onClick={() => (phase === 'open' ? beginClose() : openDock())}
        ref={toggleRef}
        style={{
          left: DOCK_GAP,
          bottom: DOCK_GAP,
          width: DOCK_BUTTON_SIZE,
          height: DOCK_BUTTON_SIZE,
        }}
        type="button"
      >
        <svg
          aria-hidden="true"
          className="ec-dock-icon"
          fill="none"
          height={22}
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          viewBox="0 0 24 24"
          width={22}
          xmlns="http://www.w3.org/2000/svg"
        >
          <path d="M6 6 18 18M18 6 6 18" />
        </svg>
      </button>
    </>
  )
}
