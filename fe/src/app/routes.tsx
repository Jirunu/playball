import { Navigate, Route, Routes } from 'react-router'

import Admin from '@/app/components/Admin'
import AdminRouteGuard from '@/app/components/AdminRouteGuard'
import AuthRouteGuard from '@/app/components/AuthRouteGuard'
import Home from '@/app/components/Home'
import NotFound from '@/app/components/NotFound'
import { ROUTE_PATHS } from '@/app/routePaths'
import { LoginPage, MyProfilePage, SignupFlow } from '@/features/auth'
import {
  AdminEventCreate,
  AdminEventList,
  AdminPendingEventList,
  PublicEventList,
  PublicEventDetail,
} from '@/features/betting-events'
import { ChargeConfirmPage, ChargePage } from '@/features/point-charge'

export default function AppRoutes() {
  return (
    <Routes>
      <Route path={ROUTE_PATHS.home} element={<Home />} />
      <Route path={ROUTE_PATHS.login} element={<LoginPage />} />
      <Route path={ROUTE_PATHS.signup} element={<SignupFlow />} />
      <Route path={ROUTE_PATHS.events} element={<PublicEventList />} />
      <Route path={ROUTE_PATHS.eventDetail} element={<PublicEventDetail />} />
      <Route
        path={ROUTE_PATHS.me}
        element={
          <AuthRouteGuard>
            <MyProfilePage />
          </AuthRouteGuard>
        }
      />
      <Route
        path={ROUTE_PATHS.charge}
        element={
          <AuthRouteGuard>
            <ChargePage />
          </AuthRouteGuard>
        }
      />
      <Route
        path={ROUTE_PATHS.chargeConfirm}
        element={
          <AuthRouteGuard>
            <ChargeConfirmPage />
          </AuthRouteGuard>
        }
      />
      <Route
        path={ROUTE_PATHS.admin}
        element={
          <AdminRouteGuard>
            <Admin />
          </AdminRouteGuard>
        }
      >
        {/* /admin 단독으로 들어오면 목록으로 보낸다. replace 라 뒤로가기가 여기로 되돌아오지 않는다. */}
        <Route index element={<Navigate replace to={ROUTE_PATHS.adminEvents} />} />
        <Route path={ROUTE_PATHS.adminEvents} element={<AdminEventList />} />
        <Route path={ROUTE_PATHS.adminEventCreate} element={<AdminEventCreate />} />
        <Route path={ROUTE_PATHS.adminEventsPending} element={<AdminPendingEventList />} />
      </Route>
      {/* 없는 경로는 빈 화면이 아니라 404 로 알린다. */}
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}
