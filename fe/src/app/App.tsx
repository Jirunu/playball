import AppHeader from '@/app/components/AppHeader'
import AppRoutes from '@/app/routes'

export default function App() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <AppHeader />
      <main className="mx-auto max-w-3xl px-4 py-6">
        <AppRoutes />
      </main>
    </div>
  )
}
