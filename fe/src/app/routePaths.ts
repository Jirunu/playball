// 라우트 경로 문자열은 여기만 있다. 정의(routes.tsx)와 링크(components)가 같은 값을 본다.

const ADMIN = '/admin'

export const ROUTE_PATHS = {
  home: '/',
  login: '/login',
  signup: '/signup',
  me: '/me',
  charge: '/charge',
  // 화면은 S15P21A503-287 이 만든다. 그 전까지 이 경로는 404 다.
  chargePayment: '/charge/payment',
  events: '/events',
  admin: ADMIN,
  // 중첩 라우트에도 절대경로를 쓴다. 상대경로("events")를 쓰면 상수에 없는 조각이
  // routes.tsx 에 남아 경로를 바꿀 때 두 곳을 고쳐야 한다.
  adminEvents: `${ADMIN}/events`,
  adminEventCreate: `${ADMIN}/events/new`,
  adminEventsPending: `${ADMIN}/events/pending`,
} as const
