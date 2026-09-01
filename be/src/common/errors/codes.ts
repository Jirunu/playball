/**
 * 에러 코드 카탈로그.
 *
 * **화면 분기는 HTTP 상태가 아니라 이 코드로 한다.** 상태 코드 400 하나가 수십 가지
 * 사유를 뭉뚱그리므로, 상태에서 사유를 역산할 수 없다 (S15P21A503-230).
 *
 * `envelope.ts` 의 `ApiErrorBody` 가 여기 값들로 Swagger `enum` 을 만든다.
 * **그래서 아무도 던지지 않는 코드를 미리 넣지 않는다** — 문서가 "이 API 는 이 코드를
 * 낼 수 있다" 고 말하게 되고, `ApiErrorBody` 는 전 엔드포인트가 공유하므로 `/health`
 * 에러 문서에까지 뜬다. 프론트가 오지 않을 코드에 분기를 만들 수 있다.
 *
 * ## 도메인 코드를 더할 때
 *
 * 접두사는 도메인 대문자 스네이크다 — `USER_` · `BET_` · `WALLET_`.
 * **그 코드를 실제로 던지는 티켓이** 아래 도메인 구획에 자기 코드를 더한다.
 *
 * ```ts
 * // 예: S15P21A503-169 가 회원가입을 만들 때
 * USER_LOGIN_ID_DUPLICATED: 'USER_LOGIN_ID_DUPLICATED',
 * ```
 */
export const ERROR_CODES = {
  // ── 공통 ── 전 트랙이 공유한다. `fe/src/app/types.ts` 의 CommonErrorCode 와 맞춘다
  INVALID_REQUEST: 'INVALID_REQUEST',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  UNPROCESSABLE_ENTITY: 'UNPROCESSABLE_ENTITY',
  TOO_MANY_REQUESTS: 'TOO_MANY_REQUESTS',
  INTERNAL_ERROR: 'INTERNAL_ERROR',

  // ── 도메인 ── 접두사별로 여기에 더한다. 지금은 던지는 곳이 없어서 비어 있다
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
