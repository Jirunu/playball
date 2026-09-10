import AppHeader from '@/app/components/AppHeader'
import ErrorBoundary from '@/app/components/ErrorBoundary'
import AppRoutes from '@/app/routes'

export default function App() {
  return (
    // 캔버스는 n-25, 카드 면에만 순백(n-0)을 쓴다 (design-system.md §7-1).
    <div className="min-h-screen bg-n-25 text-navy">
      {/*
        앱이 그리는 것 전부를 하나의 바운더리로 감싼다. 헤더까지 안에 두는 것은 헤더가
        던져도 백지가 되기 때문이다 — 대신 폴백이 헤더 자리까지 대신하므로, 폴백에는
        반드시 스스로 빠져나갈 수단(다시 시도)이 있어야 한다.
      */}
      <ErrorBoundary>
        <AppHeader />
        {/*
          화면 콘텐츠 영역은 1200px 다 (design-system.md §4). max-w-3xl(768) 이 여기서
          모든 화면을 위에서 조이고 있었다 — 안쪽에서 넓혀도 이 값에 막힌다.
          좁아야 하는 화면은 각자 max-w-read(720) 를 쓴다.
        */}
        <main className="mx-auto max-w-content px-4 py-6">
          <AppRoutes />
        </main>
      </ErrorBoundary>
    </div>
  )
}
