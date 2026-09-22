import type { ReactNode } from 'react'
import { Link } from 'react-router'

import { formatGameDateTime, formatRelativeTime } from '@/app/datetime'
import {
  type NotificationIcon,
  notificationCopy,
  notificationTarget,
} from '@/features/notifications/model/copy'
import type { Notification } from '@/features/notifications/model/types'

/**
 * 벨 아래에 열리는 알림 목록 (S15P21A503-880).
 *
 * **조회를 스스로 하지 않는다.** 배지가 패널을 열기 전에도 안 읽음 수를 알아야 해서, 조회는
 * 벨(`NotificationBell`)이 들고 있다. 이 컴포넌트는 받은 것을 그리기만 한다 —
 * `HeaderAssets` 가 `HeaderUser` 에게서 프로필을 받는 것과 같은 모양이다.
 *
 * 🔴 **잉크 면(`navy-d1`) 위다.** 흰 바탕용 색을 그대로 두면 대비가 미달한다
 * (design-system §2). 상태색은 `-on` 접미, 포커스 링은 `lime` 이다.
 */

/**
 * 아이콘 셋이 아직 확정되지 않아(`fe/docs/conventions/styling.md`) 헤더의 기존 방식대로
 * 인라인 SVG 를 쓴다. 로그아웃 버튼의 아이콘과 같은 규격(`stroke-width 1.5`, 24 viewBox)이다.
 *
 * 낭독기에는 숨긴다 — 곁의 문장이 뜻을 다 나른다.
 */
const ICON_PATHS: Record<NotificationIcon, string[]> = {
  // 느낌표 동그라미 — "주의"
  alert: ['M12 8v5', 'M12 16h.01', 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z'],
  // 경고 삼각형 — 시스템 오류
  warning: [
    'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
    'M12 9v4',
    'M12 17h.01',
  ],
  // 사선 그은 동그라미 — 취소
  blocked: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z', 'M5.6 5.6l12.8 12.8'],
}

function NotificationTypeIcon({ icon }: { icon: NotificationIcon }) {
  return (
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
      {ICON_PATHS[icon].map((d) => (
        <path d={d} key={d} />
      ))}
    </svg>
  )
}

/** 로딩·빈 목록·오류가 같은 자리를 쓴다. 높이가 튀지 않게 여백을 맞춘다. */
function PanelNotice({ children }: { children: ReactNode }) {
  return <p className="px-3 py-6 text-center text-body-sm text-n-300">{children}</p>
}

export default function NotificationPanel({
  error,
  hasMore,
  items,
  loading,
  loadingMore,
  onLoadMore,
  onRetry,
  onSelect,
}: {
  error: string | null
  /** 과거가 더 있는가. 서버가 준 `hasMore` 다 — 화면이 개수로 추측하지 않는다. */
  hasMore: boolean
  items: Notification[]
  loading: boolean
  loadingMore: boolean
  /** 더 보기. 커서(`before`) 조회는 벨이 맡는다. */
  onLoadMore: () => void
  onRetry: () => void
  /** 항목을 골랐을 때. 읽음 처리와 패널 닫기는 벨이 맡는다. */
  onSelect: (notification: Notification) => void
}) {
  return (
    /*
      `absolute` 다. 흐름에 두면 패널이 열릴 때 헤더가 그만큼 높아져 모든 화면이 내려간다
      (`HeaderMenu` 와 같은 근거).

      🔴 `z-(--z-dropdown)` 이다. 헤더가 `z-(--z-sticky)`(100)라 그보다 위여야 한다.
      숫자를 직접 쓰지 않는다 (design-system §5).

      폭을 고정하고 높이만 제한한다 — 20건이 들어와도 화면을 다 덮지 않게 `max-h` 를 두고
      넘치면 그 안에서 스크롤한다.
    */
    <div
      aria-label="알림"
      className="absolute top-full right-0 z-(--z-dropdown) mt-2 max-h-96 w-80 overflow-y-auto rounded-lg border border-n-400 bg-navy-d1 p-1 shadow-raised"
      role="region"
    >
      {loading && items.length === 0 ? <PanelNotice>불러오는 중…</PanelNotice> : null}

      {error !== null ? (
        <div className="px-3 py-6 text-center">
          <p className="text-body-sm text-n-300">{error}</p>
          <button
            className="mt-2 rounded-full border border-n-300 px-3 py-1 text-body-sm font-medium text-n-100 outline-none hover:bg-navy hover:text-lime focus-visible:ring-3 focus-visible:ring-lime focus-visible:ring-inset"
            onClick={onRetry}
            type="button"
          >
            다시 시도
          </button>
        </div>
      ) : null}

      {error === null && !loading && items.length === 0 ? (
        <PanelNotice>받은 알림이 없습니다.</PanelNotice>
      ) : null}

      {items.map((notification) => {
        const copy = notificationCopy(notification.type)
        const unread = notification.readAt === null

        return (
          /*
            줄 전체가 링크다. `Link` 라서 새 탭으로 열기·주소 복사가 그대로 되고, 키보드로도
            Tab 한 번에 닿는다. 버튼으로 감싸고 안에서 navigate 하면 그 둘을 잃는다.

            🔴 **읽음 처리를 `onClick` 에서 한다.** 이동 자체는 라우터가 막지 않으므로
            읽음 요청이 중간에 끊겨도 화면 전환은 그대로 일어난다.
          */
          <Link
            className="flex gap-2 rounded-md px-3 py-2 outline-none hover:bg-navy focus-visible:ring-3 focus-visible:ring-lime focus-visible:ring-inset"
            key={notification.id}
            onClick={() => onSelect(notification)}
            to={notificationTarget(notification.type)}
          >
            <span className={copy.toneClass}>
              <NotificationTypeIcon icon={copy.icon} />
            </span>

            <span className="min-w-0 flex-1">
              {/*
                🔴 **안 읽음을 색으로만 말하지 않는다** (design-system §6). 굵기와 곁의 점이
                함께 나른다 — 색각 이상이나 저대비 화면에서 색 하나로는 구분되지 않는다.
              */}
              <span
                className={`block text-body-sm ${unread ? 'font-medium text-n-0' : 'text-n-300'}`}
              >
                {copy.message}
              </span>

              {/*
                🔴 **어느 베팅 얘기인지를 말하는 줄이다** (S15P21A503-881). 문구가 종류별
                고정 문장이라 이 줄이 없으면 취소된 경기 셋이 똑같은 문장 세 줄로 쌓인다.

                **서버가 아직 안 주므로 없으면 그리지 않는다.** 빈 줄을 남기지 않는 것이
                중요하다 — 자리만 잡아 두면 실서버에서 모든 알림에 빈칸이 하나씩 붙는다.

                날짜는 **경기 시각**이고 아래 `<time>` 은 **알림이 생긴 시각**이다. 둘이 한
                카드에 있으므로 형식을 다르게 그려 섞이지 않게 한다.
              */}
              {notification.targetTitle === null ? null : (
                <span className="mt-0.5 block truncate text-body-sm text-n-200">
                  {notification.targetTitle}
                  {notification.targetDate === null
                    ? null
                    : ` · ${formatGameDateTime(notification.targetDate, '')}`}
                </span>
              )}
              {/*
                🔴 **`n-400` 을 쓰지 않는다.** 디자인시스템 표의 5.42 는 **흰 바탕 기준**이고,
                잉크 면에서는 뒤집혀 `n-400` 이 3.18 로 본문 기준(4.5)에 미달한다. 여기서
                읽히는 값은 `n-300`(6.47)이다 (`AppHeader` 의 로그아웃 버튼 주석과 같은 근거).
              */}
              <time
                className="mt-0.5 block text-body-sm text-n-300"
                dateTime={notification.createdAt}
              >
                {formatRelativeTime(notification.createdAt)}
              </time>
            </span>

            {unread ? (
              /*
                안 읽음 점. **배지와 같은 색이다** — 둘이 같은 사실("안 읽은 것이 있다")을
                말하는데 색이 갈리면 연결이 끊긴다. 라임은 쓰지 않는다: 헤더의 자산 칩이 이미
                라임이라 accent 가 둘이 된다 (design-system §6).

                낭독기에는 말로 전한다. 점 모양은 보이는 사람만 쓴다.
              */
              <span className="mt-1.5 size-2 shrink-0 rounded-full bg-pending-on">
                <span className="sr-only">읽지 않음</span>
              </span>
            ) : null}
          </Link>
        )
      })}

      {/*
        더 보기 (S15P21A503-904).

        🔴 **쪽 번호가 아니다.** 커서 응답에는 `totalPages` 가 없다 — 서버가 답하는 것은
        *"이 id 보다 오래된 N건"* 뿐이라 3쪽으로 건너뛰는 요청을 만들 수 없다. 과거로 가는
        길은 이 버튼 하나다.

        **`hasMore` 가 참일 때만 그린다.** 개수로 추측하지 않는 이유는, 마지막 묶음이
        마침 `size` 와 딱 떨어질 때 "더 있다" 로 잘못 읽기 때문이다. 서버가 아는 것을 쓴다.
      */}
      {hasMore ? (
        <button
          className="mt-1 w-full rounded-md px-3 py-2 text-body-sm font-medium text-n-200 outline-none hover:bg-navy hover:text-lime focus-visible:ring-3 focus-visible:ring-lime focus-visible:ring-inset disabled:text-n-300 disabled:hover:bg-transparent disabled:hover:text-n-300"
          disabled={loadingMore}
          onClick={onLoadMore}
          type="button"
        >
          {loadingMore ? '불러오는 중…' : '더 보기'}
        </button>
      ) : null}
    </div>
  )
}
