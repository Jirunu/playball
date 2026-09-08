// 라우트 경로 문자열은 여기만 있다. 정의(routes.tsx)와 링크(components)가 같은 값을 본다.

const ADMIN = '/admin'

export const ROUTE_PATHS = {
  home: '/',
  login: '/login',
  signup: '/signup',
  me: '/me',
  myBets: '/me/bets',
  // 수령은 참가 내역 하위다. 내 참가 내역에서 눌러 들어온다 (S15P21A503-337·-339).
  claim: '/me/bets/:eventId/claim',
  charge: '/charge',
  chargeConfirm: '/charge/confirm',
  withdraw: '/withdraw',
  // 확인 화면은 S15P21A503-349 가 만든다. 신청 화면의 제출 대상이라 경로만 먼저 둔다.
  withdrawConfirm: '/withdraw/confirm',
  events: '/events',
  eventDetail: '/events/:id',
  eventBet: '/events/:id/bet',
  admin: ADMIN,
  // 중첩 라우트에도 절대경로를 쓴다. 상대경로("events")를 쓰면 상수에 없는 조각이
  // routes.tsx 에 남아 경로를 바꿀 때 두 곳을 고쳐야 한다.
  adminEvents: `${ADMIN}/events`,
  adminEventCreate: `${ADMIN}/events/new`,
  adminEventsPending: `${ADMIN}/events/pending`,
} as const

export function eventDetailPath(id: string): string {
  return ROUTE_PATHS.eventDetail.replace(':id', encodeURIComponent(id))
}

export function eventBetPath(id: string): string {
  return ROUTE_PATHS.eventBet.replace(':id', encodeURIComponent(id))
}

export function claimPath(eventId: string): string {
  return ROUTE_PATHS.claim.replace(':eventId', encodeURIComponent(eventId))
}
