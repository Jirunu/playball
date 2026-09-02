/**
 * 인증을 통과한 요청에 실리는 사용자 (S15P21A503-171).
 *
 * `JwtAuthGuard` 가 만들어 `request.user` 에 넣고, 컨트롤러가 `@CurrentUser()` 로 받는다.
 *
 * ## 왜 `common/` 에 있나
 *
 * 인증이 필요한 엔드포인트는 앞으로 모든 모듈에 생긴다. 이 타입이 `modules/auth/` 에
 * 있으면 다른 모듈이 그것을 import 해야 하고, **`no-cross-module-import` 규칙에 걸린다**
 * (`be/.dependency-cruiser.cjs`). 아무것도 의존하지 않는 타입이라 `common/` 이 제자리다.
 *
 * ## 토큰이 아니라 **DB** 에서 만든다
 *
 * 넷 다 토큰에 넣어 둘 수도 있었지만 그러지 않았다 — **닉네임을 바꿔도 만료(7일)까지
 * 옛 값이 따라다닌다.** 어차피 가드가 `tokenVersion` 대조 때문에 유저 행을 읽으므로,
 * 같은 조회에서 최신값을 꺼내는 편이 정확하고 비용도 같다
 * (`modules/auth/access-token.ts` 참고).
 */
export type AuthenticatedUser = {
  /** `users.id`. **문자열이다** — BIGINT 라 number 로 다루면 정밀도를 잃는다. */
  userId: string;
  nickname: string;
  /** 항상 소문자다. 가입 때 정규화해 저장한다. */
  walletAddress: string;
  /** `USER` 또는 `ADMIN`. **이 티켓은 값을 싣기만 하고 판정하지 않는다** — 인가는 별도다. */
  role: string;
  /**
   * 발급 시점의 토큰 세대. 가드가 이미 DB 값과 대조했으므로 **여기 있는 값은 항상 최신**이다.
   *
   * 완료 기준이 요구하는 넷에 들어가지 않지만 하나 더 싣는다 — 로그아웃이 조건부 UPDATE
   * (`where` 에 `tokenVersion`)에 쓴다. 가드가 앞에서 대조하므로 기능적으로는 중복이지만,
   * **무효화의 정확성이 "가드가 붙어 있는지" 에 달려 있지 않게** 하려고 남긴 것이다
   * (S15P21A503-170 결과 문서 §3-6).
   */
  tokenVersion: number;
};
