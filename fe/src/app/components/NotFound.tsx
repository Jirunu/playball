import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'

export default function NotFound() {
  return (
    <section className="space-y-4">
      {/* 404 는 상태 표시가 아니라 분류 라벨이다. 신호(라임)가 아니라 보조 텍스트로 둔다. */}
      <p className="text-body-sm font-medium text-n-400">404</p>
      <h1 className="text-h2">페이지를 찾을 수 없습니다</h1>
      <p className="text-body text-n-400">
        주소가 바뀌었거나 없는 경로입니다. 주소를 다시 확인해 주세요.
      </p>
      <Link
        className="inline-block font-medium text-navy-l1 underline underline-offset-4 outline-none hover:text-navy focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2"
        to={ROUTE_PATHS.home}
      >
        처음으로
      </Link>
    </section>
  )
}
