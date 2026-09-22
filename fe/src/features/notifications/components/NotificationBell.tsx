import { useCallback, useEffect, useRef, useState } from 'react'

import { ApiError } from '@/app/api/client'
import { useCurrentUserId } from '@/features/auth'
import { notificationsAdapter } from '@/features/notifications/adapters/notificationsAdapter'
import NotificationPanel from '@/features/notifications/components/NotificationPanel'
import NotificationToasts, {
  MAX_TOASTS,
} from '@/features/notifications/components/NotificationToasts'
import { useNotificationPolling } from '@/features/notifications/hooks/useNotificationPolling'
import {
  appendOlder,
  maxCursor,
  mergeNewer,
  oldestCursor,
} from '@/features/notifications/lib/notificationList'
import type {
  ListNotificationsRequest,
  Notification,
} from '@/features/notifications/model/types'

/**
 * 헤더의 알림 벨 + 안 읽음 배지 + 패널 (S15P21A503-880).
 *
 * ## 🔴 열림 상태를 자기가 들지 않는다
 *
 * 헤더에 드롭다운이 셋(알림·내 메뉴·관리)이고 **동시에 열리면 안 된다.** `-887` 이 각자
 * 상태를 들었다가 **키보드(Enter/Space)로 여는 경로에는 `pointerdown` 이 없어 둘이 같이
 * 열리는** 것을 검증에서 잡고, "어느 것이 열렸는가" 를 `AppHeader` 하나로 옮겼다. 알림도 그
 * 상태에 합류한다 — 따로 들면 그 버그가 되살아난다.
 *
 * ## 바깥 클릭·`Esc` 는 여기서 따로 처리한다
 *
 * `HeaderMenu` 에 같은 20줄이 있지만 훅으로 빼지 않았다 (사용자 결정, 2026-09-22). 그쪽은
 * 링크 목록이고 이쪽은 비동기 목록이라 앞으로 갈 길이 갈린다 — 한 훅으로 묶으면 알림을 고칠
 * 때마다 닉네임 메뉴까지 확인해야 한다. 셋째 소비자가 생기면 그때 뺀다.
 *
 * ## 조회 시점 — 모드가 셋이다 (S15P21A503-904)
 *
 * | 언제 | 요청 | 목록 |
 * |---|---|---|
 * | 마운트 | `{ size }` | **갈아끼운다.** 배지가 패널을 열기 전에도 맞아야 하고, 동시에 토스트의 기준선을 세운다 |
 * | **20초마다 (S15P21A503-881)** | `{ after: 커서 }` | **앞에 병합한다** |
 * | 패널을 열 때 | `{ size }` | 갈아끼운다. 그동안 쌓인 것을 반영 |
 * | 읽음 처리 뒤 | `{ size }` | 갈아끼운다. 배지·목록을 서버 값으로 맞춘다 |
 * | 더 보기 | `{ before: 가장 오래된 id, size }` | **뒤에 붙인다** |
 *
 * ## 🔴 폴링 응답을 갈아끼우면 목록이 사라진다
 *
 * 커서 규약에서 `after` 응답의 `items` 는 **전체가 아니라 그 커서보다 새 것뿐**이다. 예전처럼
 * `setItems(page.items)` 로 두면 **폴링 한 번에 목록이 새 알림 1건짜리로 줄어든다.** 그래서
 * 폴링만 `mergeNewer` 로 앞에 붙이고, 나머지 모드는 갈아끼운다.
 *
 * 읽음 처리 뒤를 굳이 갈아끼우는 이유도 여기 있다 — `after` 폴링은 **이미 받아 둔 줄의
 * `readAt` 변화를 알려주지 못한다** (댓글의 `deletedIds` 같은 칸이 알림에는 없다). 갈아끼워야
 * 읽음 표시가 서버와 맞는다.
 *
 * ## 🔴 폴링이 토스트와 배지를 한 벌로 먹인다 (S15P21A503-881)
 *
 * 토스트가 자기 폴링을 따로 돌리면 **같은 목록을 두 벌 부른다.** 배지와 토스트가 서로 다른
 * 순간의 데이터를 보게 되어 *"토스트는 떴는데 배지는 안 오르는"* 일이 생긴다. 그래서 조회를
 * 이미 들고 있던 이 컴포넌트가 폴링까지 맡고, 토스트는 그 결과를 받아 그리기만 한다.
 */

/** 헤더 드롭다운들이 공유하는 열림 식별자. `AppHeader` 의 `toggleMenu` 에 넘기는 값과 같다. */
export const NOTIFICATIONS_MENU_ID = 'notifications'

/**
 * 한 번에 받아 오는 수. 서버 기본값과 같다 (`docs/api_convention.md` §7).
 *
 * 더 보기를 누르면 이만큼씩 과거가 더 붙는다 (S15P21A503-904).
 */
const PAGE_SIZE = 20

/** 토스트가 저절로 사라지기까지(ms). 문장 하나를 읽고 판단할 만큼이면 된다. */
const TOAST_LIFETIME_MS = 6_000

const TRIGGER =
  'relative flex shrink-0 items-center rounded-full p-1.5 text-n-200 outline-none hover:text-lime focus-visible:ring-3 focus-visible:ring-lime focus-visible:ring-offset-2 focus-visible:ring-offset-navy-d2'

export default function NotificationBell({
  onClose,
  onToggle,
  open,
}: {
  onClose: () => void
  onToggle: () => void
  open: boolean
}) {
  const userId = useCurrentUserId()
  const [items, setItems] = useState<Notification[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  /**
   * **첫 응답 전에만 `true`** 라서 초깃값이 `true` 다.
   *
   * 🔴 `load` 안에서 `setLoading(true)` 를 하지 않는다. 그러면 아래 effect 가 렌더 중에
   * setState 를 부르는 모양이 되어 oxlint `react(set-state-in-effect)` 에 걸린다
   * (`-887` 이 같은 규칙 때문에 메뉴 닫기를 effect 에서 뺐다).
   *
   * 없앤 대신 얻은 것도 있다 — **다시 열 때 "불러오는 중" 이 깜빡이지 않는다.** 이미 받아 둔
   * 목록을 그대로 두고 조용히 갱신한다.
   */
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  /** 지금 떠 있는 토스트. 가장 새 것이 앞이다. */
  const [toasts, setToasts] = useState<Notification[]>([])
  /**
   * 과거가 더 있는가. **서버가 준 `hasMore` 그대로**다 (S15P21A503-904).
   *
   * 받은 개수로 추측하지 않는다 — 마지막 묶음이 마침 `PAGE_SIZE` 와 딱 떨어지면 "더 있다" 로
   * 잘못 읽는다.
   */
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)

  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  /**
   * 🔴 **완료 기준의 "같은 알림으로 다시 표시되지 않는다" 를 지키는 것이 이 둘이다.**
   *
   * `seenIds` — 이미 알고 있는 알림 id. 폴링 결과에서 여기 없는 것만 "새 것" 이다.
   * `primed` — 기준선을 세웠는가. **첫 조회는 토스트를 띄우지 않는다.**
   *
   * 첫 조회에서 띄우면 화면에 들어올 때마다 **쌓여 있던 알림이 한꺼번에 쏟아진다.**
   *
   * ⚠️ **읽음 여부로 판정하지 않는다.** 안 읽은 알림은 계속 안 읽은 채로 있으므로, 그것을
   * 기준으로 삼으면 폴링마다 같은 알림이 다시 뜬다.
   *
   * 기억을 메모리에만 둔다. 티켓이 *"화면에 머무는 동안"* 이라고 적었고, 새로고침하면 그때부터
   * 다시 기준선을 잡는다. `sessionStorage` 를 쓰지 않는 것은 **탭마다 갈리는 것이 오히려
   * 맞기 때문**이다 — 두 탭을 열어 두면 각자 자기가 머문 동안의 새 알림을 본다.
   */
  const seenIdsRef = useRef<Set<string>>(new Set())
  const primedRef = useRef(false)
  /** 자동으로 치우는 타이머들. 언마운트에서 함께 정리한다. */
  const toastTimersRef = useRef<ReturnType<typeof setTimeout>[]>([])
  // 🔴 신호가 연달아 오면 응답이 보낸 순서대로 오지 않아 **오래된 값이 새 값을 덮을 수 있다.**
  // 새 조회를 시작할 때 진행 중인 것을 끊는다 (`HeaderUser` 와 같은 처리).
  const inFlightRef = useRef<AbortController | null>(null)
  /**
   * 폴링 커서 — **지금까지 받은 최대 id** (S15P21A503-904).
   *
   * 🔴 **그려진 목록에서 뽑지 않는다.** 목록은 갈아끼워지지만 커서는 줄어들면 안 된다 —
   * 뒤로 가면 이미 본 알림을 다시 받아 **토스트가 재탕된다.** `maxCursor` 가 그것을 막는다.
   *
   * `null` 이면 아직 기준이 없다는 뜻이고, 그때는 폴링도 `{ size }` 로 부른다.
   */
  const cursorRef = useRef<string | null>(null)
  /** 더 보기 전용. 폴링과 따로 둔다 — 폴링이 진행 중인 더 보기를 끊으면 안 된다. */
  const moreControllerRef = useRef<AbortController | null>(null)

  const dismissToast = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id))
  }, [])

  /**
   * 한 번 당겨 와서 배지·목록·토스트를 맞춘다.
   *
   * 🔴 **실패하면 다시 던진다.** 폴링 훅이 그것으로 백오프를 건다 — 여기서 삼키면 서버가
   * 아픈 동안에도 20초마다 헛요청이 나간다. 화면에 보일 오류는 던지기 전에 이미 담았다.
   */
  const runLoad = useCallback(
    (mode: 'refresh' | 'poll'): Promise<void> => {
      inFlightRef.current?.abort()

      const controller = new AbortController()
      inFlightRef.current = controller

      /*
        폴링이어도 **커서가 없으면 `{ size }` 로 부른다.** 첫 조회 전이거나 알림이 0건이면
        `after` 에 넣을 id 자체가 없다.
      */
      const request: ListNotificationsRequest =
        mode === 'poll' && cursorRef.current !== null
          ? { after: cursorRef.current }
          : { size: PAGE_SIZE }
      const isRefresh = request.after === undefined

      /*
        🔴 `async`/`await` 로 쓰지 않는다. 그러면 oxlint `react(set-state-in-effect)` 가 아래
        `setItems` 를 **effect 안의 동기 호출로 본다** — 이 함수를 effect 가 부르기 때문이다.
        `.then` 콜백 안이면 비동기인 것이 드러난다. 동작은 같다.
      */
      return notificationsAdapter
        .list(userId, request, controller.signal)
        .then((page) => {
          if (controller.signal.aborted) return

          // 커서는 **받은 것**에서만 키운다. 더 보기로 붙은 과거는 여기 영향을 주지 않는다.
          cursorRef.current = maxCursor(cursorRef.current, page.items)

          if (isRefresh) {
            setItems(page.items)
            // `hasMore` 는 이 모드에만 실린다. 폴링 응답에는 없으므로 건드리지 않는다.
            setHasMore(page.hasMore === true)
          } else {
            setItems((current) => mergeNewer(current, page.items))
          }

          setUnreadCount(page.unreadCount)
          setError(null)
          setLoading(false)

          // 아직 모르는 id 만 새 것이다. 목록은 id 내림차순이라 `fresh` 도 새 것이 앞이다.
          const fresh = page.items.filter((item) => !seenIdsRef.current.has(item.id))
          for (const item of page.items) seenIdsRef.current.add(item.id)

          // 첫 조회는 기준선만 세운다 (위 주석).
          if (!primedRef.current) {
            primedRef.current = true
            return
          }
          if (fresh.length === 0) return

          // 새 것을 위에 쌓고 넘치는 만큼 오래된 것을 밀어낸다.
          setToasts((current) => [...fresh, ...current].slice(0, MAX_TOASTS))
          for (const item of fresh) {
            toastTimersRef.current.push(setTimeout(() => dismissToast(item.id), TOAST_LIFETIME_MS))
          }
        })
        .catch((cause: unknown) => {
          // 끊긴 요청은 실패가 아니다. 뒤따르는 조회가 상태를 채운다.
          if (controller.signal.aborted) return

          setError(cause instanceof ApiError ? cause.message : '알림을 불러오지 못했습니다.')
          setLoading(false)
          throw cause
        })
    },
    [dismissToast, userId],
  )

  /**
   * 결과를 기다리지 않는 조회. effect·핸들러가 쓴다.
   *
   * 실패는 위에서 이미 화면 상태에 담았으므로 여기서는 삼킨다 — 그러지 않으면 처리되지 않은
   * rejection 이 매번 콘솔에 쌓인다.
   */
  const load = useCallback(() => {
    void runLoad('refresh').catch(() => {})
  }, [runLoad])

  /**
   * 20초마다 (S15P21A503-881). 새 알림을 찾아 토스트를 띄우는 것이 목적이고, 배지도 함께
   * 맞는다. **폴링만 `after` 모드**라 받은 것을 목록 앞에 병합한다 (S15P21A503-904).
   */
  const poll = useCallback(() => runLoad('poll'), [runLoad])
  useNotificationPolling(poll)

  // 마운트 1회. 배지를 채우고 **토스트의 기준선을 세운다.**
  useEffect(() => {
    /*
      정리에서 쓸 배열을 **여기서 붙잡아 둔다.** 정리 함수가 `toastTimersRef.current` 를 직접
      읽으면 oxlint `exhaustive-deps` 가 경고한다 — 그때는 값이 바뀌어 있을 수 있어서다.
      이 ref 는 `.current` 를 다시 대입하지 않고 **같은 배열에 push 만** 하므로, 붙잡아 둔
      참조로도 그동안 쌓인 타이머가 전부 보인다.
    */
    const timers = toastTimersRef.current

    load()
    return () => {
      inFlightRef.current?.abort()
      moreControllerRef.current?.abort()
      for (const timer of timers) clearTimeout(timer)
    }
  }, [load])

  // 열릴 때마다 다시 본다. 닫혀 있는 동안 쌓인 것이 있다.
  useEffect(() => {
    if (!open) return
    load()
  }, [load, open])

  useEffect(() => {
    if (!open) return

    /*
      바깥을 누르면 닫는다. **`click` 이 아니라 `pointerdown`** 이다 — 누른 자리에서 손을
      떼기 전에 닫혀야, 패널 뒤에 있던 것을 누르려다 패널이 그 클릭을 먹는 일이 없다.
    */
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node) === true) return
      onClose()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      onClose()
      // 초점을 벨로 되돌린다. 그러지 않으면 사라진 요소에 초점이 남아 문서 처음으로 튄다.
      buttonRef.current?.focus()
    }

    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose, open])

  /**
   * 더 보기 — 과거를 한 묶음 더 받아 **뒤에** 붙인다 (S15P21A503-904).
   *
   * 🔴 **폴링의 `inFlightRef` 를 쓰지 않는다.** 그 자리를 같이 쓰면 20초 폴링이 진행 중인 더
   * 보기를 끊어 버려, 버튼을 눌렀는데 아무 일도 일어나지 않는 것처럼 보인다.
   *
   * 진입에서 진행 중인지 한 번 더 본다 (코드 규칙 8) — `loadingMore` 가 반영되기 전에
   * 연달아 눌리면 같은 커서로 두 번 나간다.
   */
  const handleLoadMore = () => {
    if (moreControllerRef.current !== null) return

    const before = oldestCursor(items)
    // 목록이 비어 있으면 기준이 없다. 그때는 더 보기 버튼도 뜨지 않지만 방어해 둔다.
    if (before === null) return

    const controller = new AbortController()
    moreControllerRef.current = controller
    setLoadingMore(true)

    void notificationsAdapter
      .list(userId, { before, size: PAGE_SIZE }, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return

        setItems((current) => appendOlder(current, page.items))
        setHasMore(page.hasMore === true)
        // 개수는 이 응답도 준다. 배지가 목록과 어긋난 채 남지 않게 함께 맞춘다.
        setUnreadCount(page.unreadCount)
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return

        setError(cause instanceof ApiError ? cause.message : '알림을 불러오지 못했습니다.')
      })
      .finally(() => {
        if (controller.signal.aborted) return

        moreControllerRef.current = null
        setLoadingMore(false)
      })
  }

  /** 알림함 항목과 토스트가 **같은 경로**를 쓴다. 두 곳의 동작이 갈리면 안 된다. */
  const handleSelect = (notification: Notification) => {
    onClose()
    // 누른 토스트는 치운다. 이동했는데 그 알림이 계속 떠 있으면 이상하다.
    dismissToast(notification.id)

    // 이미 읽은 것에는 요청을 보내지 않는다. 서버는 멱등이지만 헛요청을 만들 이유가 없다.
    if (notification.readAt !== null) return

    void notificationsAdapter
      .markRead(userId, notification.id)
      // 성공하면 서버 값으로 다시 맞춘다. 낙관적으로 깎지 않는 것은, 배지 숫자가 목록과
      // 어긋난 채 남는 상태를 만들지 않기 위해서다.
      .then(load)
      .catch(() => {
        // 읽음 처리가 실패해도 이동은 이미 일어났다. 배지가 그대로 남을 뿐이라 화면을
        // 가로막지 않는다 — 다음 조회에서 사실이 드러난다.
      })
  }

  return (
    /*
      🔴 **여기에 `relative` 를 두지 않는다.** 패널의 기준점은 **헤더 오른쪽 묶음**이다
      (`AppHeader` 의 인증 블록이 `relative` 를 든다).

      벨에 기준을 두면 `right-0` 이 **벨의 오른쪽 끝**에 맞춰져 패널이 로그아웃 버튼 폭만큼
      왼쪽으로 어긋난다. 기준을 묶음으로 올리면 패널이 헤더 오른쪽 여백에 붙는다.

      기준점만 옮겼고 벨 위치는 그대로다. 패널은 여전히 `absolute` 라 흐름에 없고, 열려도
      헤더 높이가 변하지 않는다.
    */
    <div ref={rootRef}>
      <button
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={unreadCount === 0 ? '알림' : `알림, 읽지 않음 ${unreadCount}개`}
        className={TRIGGER}
        onClick={onToggle}
        ref={buttonRef}
        type="button"
      >
        {/* 종. 글자가 없는 버튼이라 뜻은 `aria-label` 이 나른다. */}
        <svg
          aria-hidden="true"
          className="size-5"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth="1.5"
          viewBox="0 0 24 24"
        >
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.7 21a2 2 0 0 1-3.4 0" />
        </svg>

        {/*
          배지. **0 이면 그리지 않는다** — 0 을 띄우면 늘 무언가 붙어 있어 "새 것이 있다" 는
          신호가 죽는다.

          색은 `pending-on`("주의")이다. 라임을 쓰지 않는 이유는 헤더의 자산 칩이 이미
          라임이라 accent 가 둘이 되기 때문이다 (design-system §6). 글자는 잉크색이어야
          읽힌다 — 밝은 면 위의 흰 글씨는 대비가 나오지 않는다.

          숫자는 `aria-hidden` 이다. 같은 사실을 버튼의 `aria-label` 이 이미 말로 나른다.
        */}
        {unreadCount > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-pending-on px-1 text-center text-body-sm font-medium text-navy tabular-nums"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <NotificationPanel
          error={error}
          hasMore={hasMore}
          items={items}
          loading={loading}
          loadingMore={loadingMore}
          onLoadMore={handleLoadMore}
          // 다시 시도는 **이벤트 핸들러**라 여기서 상태를 만져도 된다 (effect 가 아니다).
          onRetry={() => {
            setError(null)
            setLoading(true)
            load()
          }}
          onSelect={handleSelect}
        />
      ) : null}

      {/*
        토스트는 이 `div` 안에 있지만 `fixed` 라 **화면 오른쪽 위**에 앉는다 (S15P21A503-881).
        여기 두는 이유는 조회를 한 벌로 유지하기 위해서다 — 위 주석 참고.

        ⚠️ 바깥 클릭 판정(`rootRef.current.contains`)에 걸리므로, **토스트를 눌러도 열려 있던
        패널이 닫히지 않는다.** 대신 `handleSelect` 가 명시적으로 닫는다.
      */}
      <NotificationToasts items={toasts} onDismiss={dismissToast} onSelect={handleSelect} />
    </div>
  )
}
