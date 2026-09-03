import AppHeader from '@/app/components/AppHeader'
import AppRoutes from '@/app/routes'

export default function App() {
  return (
    // 캔버스는 n-25, 카드 면에만 순백(n-0)을 쓴다 (design-system.md §7-1).
    <div className="min-h-screen bg-n-25 text-navy">
      <AppHeader />
      {/*
        화면 콘텐츠 영역은 1200px 다 (design-system.md §4). max-w-3xl(768) 이 여기서
        모든 화면을 위에서 조이고 있었다 — 안쪽에서 넓혀도 이 값에 막힌다.
        좁아야 하는 화면은 각자 max-w-read(720) 를 쓴다.
      */}
      <main className="mx-auto max-w-content px-4 py-6">
        <AppRoutes />
      </main>
    </div>
  )
}
