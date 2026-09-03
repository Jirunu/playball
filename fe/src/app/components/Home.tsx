import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'
import { useAuth } from '@/features/auth'

// 지금 있는 화면으로 가는 링크만 두는 최소 홈이다. 리다이렉트로 때우지 않는 이유는
// /admin/events 로 보내면 일반 사용자에게 관리자 화면이 첫 화면이 되기 때문이다.
// 사용자용 배팅 목록이 생기면 그때 이 화면을 다시 짠다.
const CARD =
  'block rounded-lg border border-slate-200 bg-white p-5 hover:border-indigo-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600'

export default function Home() {
  const { status } = useAuth()

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">예측 시스템</h1>
        <p className="mt-2 text-sm text-slate-600">
          KBO 경기 결과를 예측하고 참가하는 블록체인 기반 플랫폼입니다.
        </p>
      </div>

      <nav className="grid gap-3 sm:grid-cols-2">
        {/*
          로그인했으면 회원가입 대신 내 정보를 보여준다. 이미 계정이 있는 사람에게
          회원가입 카드를 첫 화면에 두면 갈 곳을 잘못 안내하는 셈이다.
          loading 에는 둘 다 그리지 않는다 -- 세션 조회가 끝나기 전에 회원가입을
          보여줬다가 내 정보로 바뀌면 깜빡인다.
        */}
        {status === 'authenticated' ? (
          <Link className={CARD} to={ROUTE_PATHS.me}>
            <span className="font-semibold">내 정보</span>
            <span className="mt-1 block text-sm text-slate-600">
              회원정보와 연결된 지갑, 잔액을 확인합니다.
            </span>
          </Link>
        ) : null}

        {status === 'anonymous' ? (
          <Link className={CARD} to={ROUTE_PATHS.signup}>
            <span className="font-semibold">회원가입</span>
            <span className="mt-1 block text-sm text-slate-600">
              지갑을 연결하고 계정을 만듭니다.
            </span>
          </Link>
        ) : null}
        <Link className={CARD} to={ROUTE_PATHS.adminEvents}>
          <span className="font-semibold">관리자</span>
          <span className="mt-1 block text-sm text-slate-600">
            예측 이벤트를 만들고 관리합니다.
          </span>
        </Link>
      </nav>
    </section>
  )
}
