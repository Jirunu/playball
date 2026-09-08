import { useEffect, useRef } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { useAuth } from '@/features/auth'

export default function AppHeader() {
  const { status, user, logOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  // 홈으로 이동하는 중인지. 렌더에 쓰지 않으므로 state 가 아니라 ref 다.
  const leavingRef = useRef(false)

  /**
   * 홈에 도착한 뒤에 세션을 지운다.
   *
   * 보호된 화면(/admin/*)에 선 채로 세션을 지우면 AdminRouteGuard 가 anonymous 를 보고
   * /login 으로 튕겨 낸다. 로그아웃했더니 로그인 화면이 뜨는 흐름이 된다.
   *
   * 헤더에서 먼저 navigate 하고 곧바로 세션을 지우는 방법을 시도했으나, 라우터 상태가
   * 커밋되기 전에 세션이 지워져 가드의 replace 가 이동을 덮었다. flushSync 로도 잡히지
   * 않았다 — 라우터의 상태 갱신이 그 안에서 커밋되지 않는다.
   *
   * 그래서 순서 경쟁을 포기하고 **도착을 확인한 뒤** 지운다. 홈에는 가드가 없다.
   */
  useEffect(() => {
    if (!leavingRef.current || location.pathname !== ROUTE_PATHS.home) return

    leavingRef.current = false
    // logOut 은 던지지 않는다. 서버 호출이 실패해도 로컬 토큰과 상태는 지워진다
    // (S15P21A503-127). 그래서 오류 표시가 필요 없다.
    void logOut()
  }, [location.pathname, logOut])

  const handleLogOut = () => {
    if (leavingRef.current) return

    // 이미 홈이면 이동이 없어 위 effect 가 다시 돌지 않는다. 여기서 바로 지운다.
    if (location.pathname === ROUTE_PATHS.home) {
      void logOut()
      return
    }

    leavingRef.current = true
    void navigate(ROUTE_PATHS.home)
  }

  return (
    // 헤더는 카드가 아니라 캔버스 위에 얹힌 띠라 그림자를 주지 않는다. 구분선 하나로 족하다.
    <header className="border-b border-n-100 bg-n-0">
      {/* main 과 같은 폭이어야 로고와 본문 왼쪽 끝이 맞는다. */}
      <div className="mx-auto flex max-w-content flex-wrap items-center justify-between gap-2 px-4 py-3">
        <Link
          className="text-body font-medium outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
          to={ROUTE_PATHS.home}
        >
          예측 시스템
        </Link>

        {/*
          loading 에는 아무것도 그리지 않는다. 세션 복원 중에 "로그인" 을 보여주면
          로그인한 사용자가 새로고침할 때마다 헤더가 "로그인" → "닉네임님" 으로 깜빡인다.
        */}
        {status === 'anonymous' ? (
          <Link
            className="text-body-sm font-medium text-navy-l1 outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
            to={ROUTE_PATHS.login}
          >
            로그인
          </Link>
        ) : null}

        {status === 'authenticated' && user !== null ? (
          <div className="flex items-center gap-3">
            {/*
              내 참가 내역(`-335`)은 화면이 있는데 진입점이 **베팅 완료 화면 하나뿐**이었다.
              한 번 그 화면을 떠나면 주소를 직접 치지 않고는 돌아갈 수 없었다.
              내 정보 왼쪽에 둔다 — 베팅이 이 서비스의 주 행동이고, 내 정보는 그 뒤다.
            */}
            <Link
              className="text-body-sm font-medium text-navy-l1 outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
              to={ROUTE_PATHS.myBets}
            >
              내 베팅
            </Link>
            {/* S15P21A503-130 이 헤더 충돌을 피해 미뤄 둔 링크다. 지금 진입점이 홈 카드뿐이라
                관리자 화면에서 내 정보로 가려면 홈을 거쳐야 했다. */}
            <Link
              className="text-body-sm font-medium text-navy-l1 outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
              to={ROUTE_PATHS.me}
            >
              내 정보
            </Link>
            <span className="text-body-sm break-all text-n-400">{user.nickname}님</span>
            <button
              className="rounded-md border border-n-400 bg-n-0 px-3 py-2 text-body-sm font-medium outline-none hover:bg-n-50 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
              onClick={handleLogOut}
              type="button"
            >
              로그아웃
            </button>
          </div>
        ) : null}
      </div>
    </header>
  )
}
