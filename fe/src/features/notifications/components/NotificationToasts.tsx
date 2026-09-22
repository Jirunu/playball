import { Link } from 'react-router'

import { formatGameDateTime } from '@/app/datetime'

import {
  type NotificationIcon,
  notificationCopy,
  notificationTarget,
} from '@/features/notifications/model/copy'
import type { Notification } from '@/features/notifications/model/types'

/**
 * 새로 도착한 알림을 화면 위쪽 가운데에 띄운다 (S15P21A503-881).
 *
 * ## 🔴 자리는 **위쪽 가운데**다 — 오른쪽 위는 알림함과 겹친다
 *
 * 처음에는 오른쪽 위에 뒀다. 벨 바로 아래라 *"어디서 온 알림인지 눈으로 이어진다"* 는
 * 이유였는데, **알림함 패널이 정확히 그 자리에 열린다.** 벨을 눌러 목록을 보는 동안 새
 * 알림이 오면 토스트가 그 위를 덮는다.
 *
 * 남은 자리를 따져 보면 가운데뿐이다 — **오른쪽 아래는 챗봇 공**(96 + 여백 24 = 120px),
 * **왼쪽 아래는 댓글 독**, **오른쪽 위는 알림함**이다.
 *
 * ## 이 저장소의 첫 토스트다 — 그래서 알림 전용이다
 *
 * `z-toast`(500) 토큰은 있었지만 쓰는 곳이 하나도 없었다. 공용 컴포넌트 규격이 아직
 * 확정되지 않았으므로(`fe/docs/conventions/styling.md`) **범용 토스트 시스템을 만들지 않는다.**
 * 두 번째 소비자가 생기고 규격이 정해지면 그때 올린다.
 *
 * ## 문구를 여기서 만들지 않는다
 *
 * 🔴 `model/copy.ts` 를 그대로 쓴다 — `-880` 의 알림함과 **같은 문장·아이콘·색·목적지**여야
 * 한다. 토스트가 자기 문구를 따로 만들면 같은 알림이 두 곳에서 다르게 읽힌다.
 */

/** 한 번에 쌓아 두는 최대 개수. 넘치면 오래된 것부터 밀어낸다. */
export const MAX_TOASTS = 3

const ICON_PATHS: Record<NotificationIcon, string[]> = {
  alert: ['M12 8v5', 'M12 16h.01', 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z'],
  warning: [
    'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
    'M12 9v4',
    'M12 17h.01',
  ],
  blocked: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z', 'M5.6 5.6l12.8 12.8'],
}

export default function NotificationToasts({
  items,
  onDismiss,
  onSelect,
}: {
  items: Notification[]
  /** 닫기 버튼. 그 한 건만 치운다. */
  onDismiss: (id: string) => void
  /** 토스트를 눌렀을 때. 읽음 처리는 벨이 맡는다 (알림함 항목과 같은 경로). */
  onSelect: (notification: Notification) => void
}) {
  if (items.length === 0) return null

  return (
    /*
      🔴 `z-(--z-toast)`(500)다. 헤더(`sticky` 100)·드롭다운(200)보다 위여야 알림함을 열어 둔
      채로도 보인다. 숫자를 직접 쓰지 않는다 (design-system §5).

      `top-20`(80px)은 헤더(62px) 아래다. 가로는 `left-1/2` + `-translate-x-1/2` 로 가운데에
      맞춘다 — 알림함(오른쪽 위)과 겹치지 않기 위해서다(위 주석).

      `pointer-events-none` 을 껍데기에 두어 **토스트가 없는 자리에서는 아래 화면을 그대로
      누를 수 있게** 하고, 각 토스트만 다시 살린다. 가운데는 본문이 지나는 자리라 이것이
      오른쪽 위에 있을 때보다 중요해졌다.

      낭독기에는 `polite` 로 전한다 — 하던 일을 끊지 않는다.
    */
    <div
      aria-live="polite"
      className="pointer-events-none fixed top-20 left-1/2 z-(--z-toast) flex w-80 -translate-x-1/2 flex-col gap-2"
      role="status"
    >
      {items.map((notification) => {
        const copy = notificationCopy(notification.type)

        return (
          <div
            className="pointer-events-auto flex items-start gap-2 rounded-lg border border-n-400 bg-navy-d1 p-3 shadow-overlay"
            key={notification.id}
          >
            <span className={copy.toneClass}>
              <svg
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0"
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth="1.5"
                viewBox="0 0 24 24"
              >
                {ICON_PATHS[copy.icon].map((d) => (
                  <path d={d} key={d} />
                ))}
              </svg>
            </span>

            {/*
              줄 전체가 링크다. 알림함 항목과 같은 이유 — `Link` 라야 새 탭으로 열기·주소
              복사가 되고 키보드로도 Tab 한 번에 닿는다.
            */}
            <Link
              className="min-w-0 flex-1 rounded-sm outline-none hover:text-lime focus-visible:ring-3 focus-visible:ring-lime focus-visible:ring-inset"
              onClick={() => onSelect(notification)}
              to={notificationTarget(notification.type)}
            >
              <span className="block text-body-sm font-medium text-n-0">{copy.message}</span>
              {/*
                알림함과 **같은 줄**을 붙인다 (S15P21A503-881). 토스트만 대상을 안 말하면
                *"무슨 일이 났는지는 아는데 어느 베팅인지는 알림함을 열어야 아는"* 상태가 된다.
                서버가 칸을 주기 전에는 없으므로 그리지 않는다.
              */}
              {notification.targetTitle === null ? null : (
                <span className="mt-0.5 block truncate text-body-sm text-n-200">
                  {notification.targetTitle}
                  {notification.targetDate === null
                    ? null
                    : ` · ${formatGameDateTime(notification.targetDate, '')}`}
                </span>
              )}
            </Link>

            {/*
              닫기. 자동으로도 사라지지만 **지금 치우고 싶은 사람에게 수단이 필요하다** —
              토스트가 가린 것을 누르려는 경우가 그렇다.
            */}
            <button
              aria-label="알림 닫기"
              className="shrink-0 rounded-sm text-n-300 outline-none hover:text-n-0 focus-visible:ring-3 focus-visible:ring-lime focus-visible:ring-inset"
              onClick={() => onDismiss(notification.id)}
              type="button"
            >
              <svg
                aria-hidden="true"
                className="size-4"
                fill="none"
                stroke="currentColor"
                strokeLinecap="round"
                strokeWidth="1.5"
                viewBox="0 0 24 24"
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        )
      })}
    </div>
  )
}
