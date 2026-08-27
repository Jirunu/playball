import { Link } from 'react-router'

// 이벤트 생성 폼 구현 티켓과 합칠 때 이 골격을 교체한다.
export default function AdminEventCreate() {
  return (
    <section>
      <Link
        to="/admin/events"
        className="text-sm font-medium text-indigo-600 hover:text-indigo-700"
      >
        ← 이벤트 목록
      </Link>
      <h1 className="mt-4 text-2xl font-bold">이벤트 생성</h1>
      <p className="mt-2 text-sm text-slate-600">이벤트 생성 폼은 별도 작업에서 구현합니다.</p>
    </section>
  )
}
