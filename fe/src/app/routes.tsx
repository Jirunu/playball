import { Route, Routes } from 'react-router'

import Admin from '@/app/components/Admin'
import AdminRouteGuard from '@/app/components/AdminRouteGuard'
import SignupFlow from '@/app/components/signup/SignupFlow'
import { AdminEventCreate, AdminEventList } from '@/features/prediction-events'

export const SIGNUP_PATH = '/signup'

export default function AppRoutes() {
  return (
    <Routes>
      <Route path={SIGNUP_PATH} element={<SignupFlow />} />
      <Route
        path="/admin"
        element={
          <AdminRouteGuard>
            <Admin />
          </AdminRouteGuard>
        }
      >
        <Route path="events" element={<AdminEventList />} />
        <Route path="events/new" element={<AdminEventCreate />} />
      </Route>
    </Routes>
  )
}
