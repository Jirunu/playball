import { useEffect, useRef } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { useAuth } from '@/features/auth'

/** 헤더 링크의 공통 모양. 같은 문자열을 여섯 곳에 늘어놓지 않는다. */
const NAV_LINK =
  'text-body-sm font-medium text-navy-l1 outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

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
        <div className="flex flex-wrap items-center gap-3">
          <Link
            className="text-body font-medium outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
            to={ROUTE_PATHS.home}
          >
            예측 시스템
          </Link>

          {/*
            **`이벤트` 라고 쓰지 않는다.** 2.x 가 붙으면 그 말이 예측과 응모 둘을 가리켜
            어느 쪽인지 알 수 없다 (S15P21A503-396).

            응모 화면은 아직 없고 자리표시로 이어진다. 링크를 먼저 올려 두는 것은, 없으면
            2.x 작업자가 자기 화면으로 가는 길을 새로 만들어야 하기 때문이다.
          */}
          <Link className={NAV_LINK} to={ROUTE_PATHS.events}>
            예측
          </Link>
          <Link className={NAV_LINK} to={ROUTE_PATHS.raffles}>
            응모
          </Link>

          {/*
            관리 진입은 관리자에게만 보인다. 전에는 홈 카드에 있어 모두에게 보였고,
            정작 관리자는 헤더에서 갈 길이 없었다.

            **`생성` 이 아니라 `관리` 를 가리킨다.** 관리자는 확정·취소·반영 대기 확인에
            시간을 쓰고 생성은 가끔이다. 생성 진입은 관리 화면 안에 이미 있다.
          */}
          {user?.role === 'ADMIN' ? (
            <>
              <Link className={NAV_LINK} to={ROUTE_PATHS.adminEvents}>
                예측 관리
              </Link>
              <Link className={NAV_LINK} to={ROUTE_PATHS.adminRaffles}>
                응모 관리
              </Link>
            </>
          ) : null}
        </div>

        {/*
          loading 에는 아무것도 그리지 않는다. 세션 복원 중에 "로그인" 을 보여주면
          로그인한 사용자가 새로고침할 때마다 헤더가 "로그인" → "닉네임님" 으로 깜빡인다.
        */}
        {/*
          가입 진입점을 헤더로 올린다 (S15P21A503-394). 전에는 **홈 카드 하나뿐**이라
          로그인 화면 아래 링크를 보지 못한 사람은 홈으로 돌아가야 했다. 홈은 랜딩 화면으로
          다시 짜기로 해 카드를 없앴으므로, 그 진입점이 사라지기도 했다.

          로그인 오른쪽에 둔다 — 이미 계정이 있는 사람이 훨씬 많아 그쪽이 먼저다.
        */}
        {status === 'anonymous' ? (
          <div className="flex items-center gap-3">
            <Link className={NAV_LINK} to={ROUTE_PATHS.login}>
              로그인
            </Link>
            <Link className={NAV_LINK} to={ROUTE_PATHS.signup}>
              회원가입
            </Link>
          </div>
        ) : null}

        {status === 'authenticated' && user !== null ? (
          <div className="flex items-center gap-3">
            {/*
              내 참가 내역(`-335`)은 화면이 있는데 진입점이 **베팅 완료 화면 하나뿐**이었다.
              한 번 그 화면을 떠나면 주소를 직접 치지 않고는 돌아갈 수 없었다.
              내 정보 왼쪽에 둔다 — 베팅이 이 서비스의 주 행동이고, 내 정보는 그 뒤다.
            */}
            <Link className={NAV_LINK} to={ROUTE_PATHS.myBets}>
              내 베팅
            </Link>
            {/* S15P21A503-130 이 헤더 충돌을 피해 미뤄 둔 링크다. 지금 진입점이 홈 카드뿐이라
                관리자 화면에서 내 정보로 가려면 홈을 거쳐야 했다. */}
            <Link className={NAV_LINK} to={ROUTE_PATHS.me}>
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
