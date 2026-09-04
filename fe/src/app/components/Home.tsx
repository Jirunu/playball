import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { useAuth } from '@/features/auth'

// 지금 있는 화면으로 가는 링크만 두는 최소 홈이다. 리다이렉트로 때우지 않는 이유는
// /admin/events 로 보내면 일반 사용자에게 관리자 화면이 첫 화면이 되기 때문이다.
// 사용자용 배팅 목록이 생기면 그때 이 화면을 다시 짠다.
//
// 카드 테두리는 n-100 이다. 카드는 배경 대비와 그림자로도 구분되므로 경계가 유일한
// 식별 수단이 아니고, 그래서 3:1 을 요구하지 않는다 (design-system.md §6).
const CARD =
  'block rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised outline-none hover:border-n-400 focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2'

export default function Home() {
  const { status } = useAuth()

  return (
    <section className="space-y-8">
      <div>
        <h1 className="text-h1">예측 시스템</h1>
        <p className="mt-2 text-body text-n-400">
          KBO 경기 결과를 예측하고 참가하는 블록체인 기반 플랫폼입니다.
        </p>
      </div>

      {/*
        읽는 폭(720)으로 묶는다. 콘텐츠 영역 1200 을 카드 두 장이 반씩 나눠 가지면
        내용이 두 줄뿐인 카드가 590px 가 되어 허전해진다. 카드가 늘어나면 그때 넓힌다.
      */}
      <nav className="grid max-w-read grid-cols-2 gap-4">
        <Link className={CARD} to={ROUTE_PATHS.events}>
          <span className="text-h4">이벤트 목록</span>
          <span className="mt-1 block text-body-sm text-n-400">
            공개된 예측 이벤트를 확인합니다.
          </span>
        </Link>
        {/*
          로그인했으면 회원가입 대신 내 정보를 보여준다. 이미 계정이 있는 사람에게
          회원가입 카드를 첫 화면에 두면 갈 곳을 잘못 안내하는 셈이다.
          loading 에는 둘 다 그리지 않는다 -- 세션 조회가 끝나기 전에 회원가입을
          보여줬다가 내 정보로 바뀌면 깜빡인다.
        */}
        {status === 'authenticated' ? (
          <Link className={CARD} to={ROUTE_PATHS.me}>
            <span className="text-h4">내 정보</span>
            <span className="mt-1 block text-body-sm text-n-400">
              회원정보와 등록된 지갑, 잔액을 확인합니다.
            </span>
          </Link>
        ) : null}

        {/* 충전은 로그인·지갑 바인딩이 끝난 사용자만 쓸 수 있어 anonymous 에는 두지 않는다. */}
        {status === 'authenticated' ? (
          <Link className={CARD} to={ROUTE_PATHS.charge}>
            <span className="text-h4">포인트 충전</span>
            <span className="mt-1 block text-body-sm text-n-400">
              결제한 금액만큼 포인트를 지급받습니다.
            </span>
          </Link>
        ) : null}

        {status === 'anonymous' ? (
          <Link className={CARD} to={ROUTE_PATHS.signup}>
            <span className="text-h4">회원가입</span>
            <span className="mt-1 block text-body-sm text-n-400">
              지갑을 연결하고 계정을 만듭니다.
            </span>
          </Link>
        ) : null}
        <Link className={CARD} to={ROUTE_PATHS.adminEvents}>
          <span className="text-h4">관리자</span>
          <span className="mt-1 block text-body-sm text-n-400">
            예측 이벤트를 만들고 관리합니다.
          </span>
        </Link>
      </nav>
    </section>
  )
}
