import AppRoutes from '@/app/routes'

export default function App() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-3xl px-4 py-3 font-semibold">예측 시스템</div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6">
        <AppRoutes />
      </main>
    </div>
  )
}
