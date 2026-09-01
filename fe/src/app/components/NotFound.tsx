import { Link } from 'react-router'

import { ROUTE_PATHS } from '@/app/routePaths'

export default function NotFound() {
  return (
    <section className="space-y-4">
      <p className="text-sm font-medium text-indigo-600">404</p>
      <h1 className="text-2xl font-bold">페이지를 찾을 수 없습니다</h1>
      <p className="text-sm text-slate-600">
        주소가 바뀌었거나 없는 경로입니다. 주소를 다시 확인해 주세요.
      </p>
      <Link
        className="inline-block text-sm font-medium text-indigo-600 hover:text-indigo-700"
        to={ROUTE_PATHS.home}
      >
        ← 처음으로
      </Link>
    </section>
  )
}
