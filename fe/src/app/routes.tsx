import { Route, Routes } from 'react-router'

import Admin from '@/app/components/Admin'
import AdminRouteGuard from '@/app/components/AdminRouteGuard'

export default function AppRoutes() {
  return (
    <Routes>
      <Route
        path="/admin/events"
        element={
          <AdminRouteGuard>
            <Admin />
          </AdminRouteGuard>
        }
      />
    </Routes>
  )
}
