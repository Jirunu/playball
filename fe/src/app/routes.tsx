import { Navigate, Route, Routes } from 'react-router'

import Admin from '@/app/components/Admin'
import AdminRouteGuard from '@/app/components/AdminRouteGuard'
import AuthRouteGuard from '@/app/components/AuthRouteGuard'
import GuestRouteGuard from '@/app/components/GuestRouteGuard'
import NotFound from '@/app/components/NotFound'
import { ROUTE_PATHS } from '@/app/routePaths'
import { LoginPage, MyProfilePage, SignupFlow } from '@/features/auth'
import { LandingPage } from '@/features/landing'
import {
  AdminEventCreate,
  AdminEventList,
  AdminPendingEventList,
  PublicEventList,
  PublicEventDetail,
} from '@/features/betting-events'
import { MyBetsPage } from '@/features/bets'
import { ClaimPage } from '@/features/claims'
import { MyNftCardPage, NftDecidePage, NftUploadPage } from '@/features/nft-cards'
import { ChargeConfirmPage, ChargePage, ChargeResultPage } from '@/features/point-charge'
import { MyRafflesPage } from '@/features/raffle-entries'
import { WithdrawConfirmPage, WithdrawPage } from '@/features/point-withdrawal'
import {
  AdminRaffleCreate,
  AdminRaffleList,
  RaffleDetailPage,
  RaffleEntryPage,
  RaffleListPage,
  RaffleResultPage,
} from '@/features/raffle-events'
import { RankingsPage } from '@/features/rankings'

export default function AppRoutes() {
  return (
    <Routes>
      <Route path={ROUTE_PATHS.home} element={<LandingPage />} />
      {/* 로그인·가입은 비로그인 전용이다. 로그인한 채로 들어오면 홈으로 보낸다 (S15P21A503-513). */}
      <Route
        path={ROUTE_PATHS.login}
        element={
          <GuestRouteGuard>
            <LoginPage />
          </GuestRouteGuard>
        }
      />
      <Route
        path={ROUTE_PATHS.signup}
        element={
          <GuestRouteGuard>
            <SignupFlow />
          </GuestRouteGuard>
        }
      />
      <Route path={ROUTE_PATHS.events} element={<PublicEventList />} />
      <Route path={ROUTE_PATHS.eventDetail} element={<PublicEventDetail />} />
      <Route path={ROUTE_PATHS.rankings} element={<RankingsPage />} />
      {/* 가드를 씌우지 않는다 — 이 슬라이스의 조건이 "비로그인도 200" 이다. */}
      <Route path={ROUTE_PATHS.raffles} element={<RaffleListPage />} />
      {/* 상세도 조회라 가드가 없다 — 비로그인도 200 이다. */}
      <Route path={ROUTE_PATHS.raffleDetail} element={<RaffleDetailPage />} />
      {/* 투입은 인증 필수 엔드포인트다. 조회(목록·상세·결과)와 다르게 가드를 씌운다. */}
      <Route
        path={ROUTE_PATHS.raffleEntry}
        element={
          <AuthRouteGuard>
            <RaffleEntryPage />
          </AuthRouteGuard>
        }
      />
      {/* 결과는 **비로그인도 본다.** 공개 명단이라 가드를 씌우지 않는다. */}
      <Route path={ROUTE_PATHS.raffleResult} element={<RaffleResultPage />} />
      <Route
        path={ROUTE_PATHS.me}
        element={
          <AuthRouteGuard>
            <MyProfilePage />
          </AuthRouteGuard>
        }
      />
      <Route
        path={ROUTE_PATHS.myBets}
        element={
          <AuthRouteGuard>
            <MyBetsPage />
          </AuthRouteGuard>
        }
      />
      {/*
        내 응모 내역은 **본인 것만** 보는 화면이다 (S15P21A503-857). 조회(목록·상세·결과)에
        가드가 없는 것과 반대다 — 서버도 남의 `userId` 를 403 으로 막는다.
      */}
      <Route
        path={ROUTE_PATHS.myRaffles}
        element={
          <AuthRouteGuard>
            <MyRafflesPage />
          </AuthRouteGuard>
        }
      />
      {/* 수령도 서명이 필요하다. 베팅과 같은 가드를 씌운다. */}
      <Route
        path={ROUTE_PATHS.claim}
        element={
          <AuthRouteGuard>
            <ClaimPage />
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
        path={ROUTE_PATHS.chargeResult}
        element={
          <AuthRouteGuard>
            <ChargeResultPage />
          </AuthRouteGuard>
        }
      />
      {/*
        카드 발행·조회는 지갑 주소에 묶이는 동작이라 비로그인이 들어올 자리가 없다.
        `/card` 가 이 흐름의 입구다 — 발행 전이면 만들러 가는 길을 낸다.
      */}
      <Route
        path={ROUTE_PATHS.card}
        element={
          <AuthRouteGuard>
            <MyNftCardPage />
          </AuthRouteGuard>
        }
      />
      <Route
        path={ROUTE_PATHS.cardNew}
        element={
          <AuthRouteGuard>
            <NftUploadPage />
          </AuthRouteGuard>
        }
      />
      {/* 결정 화면은 지갑 서명까지 간다. 업로드와 같은 가드를 씌운다. */}
      <Route
        path={ROUTE_PATHS.cardDecide}
        element={
          <AuthRouteGuard>
            <NftDecidePage />
          </AuthRouteGuard>
        }
      />
      <Route
        path={ROUTE_PATHS.withdraw}
        element={
          <AuthRouteGuard>
            <WithdrawPage />
          </AuthRouteGuard>
        }
      />
      <Route
        path={ROUTE_PATHS.withdrawConfirm}
        element={
          <AuthRouteGuard>
            <WithdrawConfirmPage />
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
        <Route path={ROUTE_PATHS.adminRaffles} element={<AdminRaffleList />} />
        <Route path={ROUTE_PATHS.adminRaffleCreate} element={<AdminRaffleCreate />} />
      </Route>
      {/* 없는 경로는 빈 화면이 아니라 404 로 알린다. */}
      <Route path="*" element={<NotFound />} />
    </Routes>
  )
}
