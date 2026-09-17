import { useEffect, useRef, useState } from 'react'

import type { BettingEventStatus } from '@/features/betting-events/model/types'
import EventCommentsDock from '@/features/event-comments/components/EventCommentsDock'
import { DOCK_BUTTON_SIZE, DOCK_GAP } from '@/features/event-comments/lib/dockLayout'
import { CLOSE_TOTAL_MS, prefersReducedMotion } from '@/features/event-comments/lib/dockMotion'
import '@/features/event-comments/eventComments.css'

/**
 * 댓글 도크 여닫이 (S15P21A503-724).
 *
 * 🔴 **네이비 원에 라임 아이콘.** 처음에는 이모지(💬)와 글자 `×` 를 썼는데 이모지는
 * **OS 마다 다른 그림**이 나오고 — 윈도우·맥·안드로이드가 제각각이다 — 글자 `×` 는 세로
 * 중심이 폰트 기준이라 원 안에서 미세하게 떠 보였다. 둘 다 SVG 로 바꿔 획 두께와 끝모양을
 * 우리가 정한 값으로 고정했다. 모양·색·눌림은 `eventComments.css` 에 있다.
 *
 * 🔴 **화면 왼쪽 아래에 고정된 동그란 버튼이다.** 챗봇의 코너 버튼과 같은 모양이고,
 * 자리만 반대쪽이다 — `ChatbotDock` 이 `App.tsx` 에 전역으로 있고 랜딩 히어로를 뺀 모든
 * 화면에서 **오른쪽 아래**를 차지해서(`placement: 'corner'`) 같은 자리에 두면 포개진다.
 *
 * 챗봇과 다른 점 하나: **이 버튼은 전역이 아니다.** 베팅 상세에서만 렌더되므로 댓글이 없는
 * 화면에는 나타나지 않는다.
 *
 * 🔴 **버튼이 곧 토글이다.** 도크에 헤더 줄을 두지 않기로 해서(선을 없앤 디자인) 닫는
 * 경로가 셋이다 — 이 버튼 · Esc · 도크 모서리의 `×`.
 *
 * 상태·데이터·폴링은 전부 `EventCommentsDock` 안쪽에 있다. 그래서 `PublicEventDetail` 은
 * import 하나와 JSX 한 줄만 바뀐다. 닫혀 있으면 도크가 언마운트되어 **폴링이 아예 안 돈다.**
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
 * ⚠️ 그 0.6초 동안 **폴링이 계속 돈다.** 멈추려면 훅에 정지 신호를 하나 더 내야 하는데,
 * 요청 한두 번 값이라 그대로 뒀다.
 *
 * ## 🔴 판은 버튼 **뒤에** 그려야 한다
 *
 * 블러 판이 버튼 자리까지 덮으므로 둘이 겹친다. 둘 다 같은 `z-index` 라 **DOM 순서가
 * 승부를 가른다** — 도크를 먼저 쓰고 버튼을 나중에 써야 버튼이 위로 온다. 순서를 뒤집으면
 * 판이 버튼을 가려서 닫을 수가 없다.
 */
export default function EventCommentsButton({
  eventId,
  status,
}: {
  eventId: string
  status: BettingEventStatus | null
}) {
  const [phase, setPhase] = useState<'closed' | 'open' | 'closing'>('closed')
  const buttonRef = useRef<HTMLButtonElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => clearTimeout(timerRef.current), [])

  function finishClose(): void {
    setPhase('closed')
    buttonRef.current?.focus()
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

  const open = phase !== 'closed'

  return (
    <>
      {/* 🔴 도크가 먼저다 — 버튼이 판 위로 올라와야 한다 (위 주석 참고) */}
      {open && (
        <EventCommentsDock
          closing={phase === 'closing'}
          eventId={eventId}
          onClose={beginClose}
          status={status}
        />
      )}

      <button
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={open ? '댓글 닫기' : '댓글 열기'}
        className="ec-dock-button fixed z-(--z-dropdown) grid place-items-center rounded-full bg-navy text-lime shadow-overlay outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
        data-ec-toggle=""
        onClick={() => (phase === 'open' ? beginClose() : openDock())}
        ref={buttonRef}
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
          /* key 를 바꿔 아이콘이 갈릴 때마다 등장 애니메이션을 다시 태운다 */
          key={open ? 'close' : 'open'}
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          viewBox="0 0 24 24"
          width={22}
          xmlns="http://www.w3.org/2000/svg"
        >
          {open ? (
            <path d="M6 6 18 18M18 6 6 18" />
          ) : (
            <>
              {/* 말풍선. 오른쪽 아래 꼬리가 본체에서 이어져 한 획으로 그려진다 */}
              <path d="M20.5 11.6a7.7 7.7 0 0 1-8.3 7.7 8.7 8.7 0 0 1-3.5-.7l-5.2 1.6 1.7-4.7a7.6 7.6 0 0 1-.9-3.6 7.7 7.7 0 0 1 7.7-7.7h.5a7.7 7.7 0 0 1 8 7.4z" />
              {/* 점 셋. `strokeLinecap: round` 라 길이 0 짜리 획이 동그라미로 찍힌다 */}
              <path d="M8.9 11.8h.01M12.1 11.8h.01M15.3 11.8h.01" />
            </>
          )}
        </svg>
      </button>
    </>
  )
}
