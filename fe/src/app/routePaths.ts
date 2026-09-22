// 라우트 경로 문자열은 여기만 있다. 정의(routes.tsx)와 링크(components)가 같은 값을 본다.

const ADMIN = '/admin'
// 경로는 '/account' 지만 상수 이름은 ME 다 — 가리키는 것은 "내 영역" 이고,
// ROUTE_PATHS 의 키(me·myBets·claim)를 읽는 코드가 이미 그 이름을 쓴다 (S15P21A503-729).
const ME = '/account'

export const ROUTE_PATHS = {
  home: '/',
  login: '/login',
  signup: '/signup',
  me: ME,
  myBets: `${ME}/bets`,
  /**
   * 내 응모 내역 (S15P21A503-857). `myBets` 와 짝이다.
   *
   * ⚠️ **서버 경로는 `/users/{id}/entries` 다.** 화면 경로를 `raffles` 로 두는 것은 사용자가
   * 읽는 말이기 때문이고, 목록(`/raffles`)과 같은 낱말을 쓰는 편이 `entries` 보다 낫다.
   */
  myRaffles: `${ME}/raffles`,
  // 수령은 참가 내역 하위다. 내 참가 내역에서 눌러 들어온다 (S15P21A503-337·-339).
  claim: `${ME}/bets/:eventId/claim`,
  charge: '/charge',
  chargeConfirm: '/charge/confirm',
  /**
   * 충전 결과. **결과가 경로를 갖는 이유가 있다** (S15P21A503-436, 감사 `PT-06`) — 확인
   * 화면의 state 로만 두면 완료 뒤 새로고침에 충전 폼이 다시 떠서 두 번째 결제가 나간다.
   */
  chargeResult: '/charge/result',
  withdraw: '/withdraw',
  // 확인 화면은 S15P21A503-349 가 만든다. 신청 화면의 제출 대상이라 경로만 먼저 둔다.
  withdrawConfirm: '/withdraw/confirm',
  events: '/events',
  eventDetail: '/events/:id',
  rankings: '/rankings',
  /*
    응모(래플) — 화면은 2.x 가 만든다. 여기서는 헤더가 가리킬 경로와 자리표시만 둔다
    (S15P21A503-396). 이름은 그 티켓들이 이미 적어 둔 것을 그대로 쓴다:
    목록 S15P21A503-375 · 관리 S15P21A503-383.

    등록(`/admin/raffles/new`, S15P21A503-381)은 가리키는 링크가 없어 두지 않는다.
    쓸 사람이 그때 만든다.
  */
  raffles: '/raffles',
  /**
   * 응모 상세. 화면은 S15P21A503-376 이 만들고, 지금은 자리표시가 걸려 있다.
   * "쓸 사람이 만든다" 는 규칙대로 **링크를 만드는 목록 티켓(S15P21A503-375)이** 상수를 뒀다.
   */
  raffleDetail: '/raffles/:id',
  /*
    투입·결과. 화면은 S15P21A503-377 · -380 이 만들고 지금은 자리표시가 걸려 있다.
    **상세(S15P21A503-376)가 이 두 곳으로 링크를 걸기 때문에** 같은 규칙("쓸 사람이
    만든다")대로 상세 티켓이 상수를 뒀다 — 목록이 상세 경로를 둔 것과 같은 방법이다.
  */
  raffleEntry: '/raffles/:id/entry',
  raffleResult: '/raffles/:id/result',
  /*
    NFT 카드. 발행은 **계정당 한 장**이라 목록이 아니라 단수다 (ADR-0014 §결정).

    세 경로를 함께 둔다. 화면은 티켓이 나뉘어 있지만 **업로드 화면이 나머지 둘로 보내는
    쪽**이라, 상수를 쓰는 첫 소비자가 S15P21A503-766 이다 ("쓸 사람이 만든다").

    ⚠️ `card`·`cardDecide` 는 **라우트가 아직 없다.** S15P21A503-768·-767 이 화면을 붙이기
    전까지 그리로 보내면 404 가 뜬다. 화면 없는 경로를 미리 열어 빈 페이지를 만드는 것보다
    404 가 정직하다.
  */
  /** 발행한 카드 조회. 화면은 S15P21A503-768 이 만든다. */
  card: '/card',
  /** 사진 업로드 (발행 시작). S15P21A503-766. */
  cardNew: '/card/new',
  /** 생성 결과 확인·민팅 서명. 화면은 S15P21A503-767 이 만든다. */
  cardDecide: '/card/decide',
  admin: ADMIN,
  // 중첩 라우트에도 절대경로를 쓴다. 상대경로("events")를 쓰면 상수에 없는 조각이
  // routes.tsx 에 남아 경로를 바꿀 때 두 곳을 고쳐야 한다.
  adminEvents: `${ADMIN}/events`,
  adminEventCreate: `${ADMIN}/events/new`,
  adminEventsPending: `${ADMIN}/events/pending`,
  /** 응모 관리. 화면은 S15P21A503-383 이 만든다 — 그 티켓이 "먼저 붙는 쪽이 라우트만 먼저 둔다" 고 적었다. */
  adminRaffles: `${ADMIN}/raffles`,
  /** 응모 이벤트 등록. 쓸 사람(S15P21A503-381)이 만들었다. */
  adminRaffleCreate: `${ADMIN}/raffles/new`,
} as const

export function eventDetailPath(id: string): string {
  return ROUTE_PATHS.eventDetail.replace(':id', encodeURIComponent(id))
}

export function raffleDetailPath(id: string): string {
  return ROUTE_PATHS.raffleDetail.replace(':id', encodeURIComponent(id))
}

export function raffleEntryPath(id: string): string {
  return ROUTE_PATHS.raffleEntry.replace(':id', encodeURIComponent(id))
}

export function raffleResultPath(id: string): string {
  return ROUTE_PATHS.raffleResult.replace(':id', encodeURIComponent(id))
}

export function claimPath(eventId: string): string {
  return ROUTE_PATHS.claim.replace(':eventId', encodeURIComponent(eventId))
}
