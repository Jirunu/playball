/**
 * @file 에러 코드 카탈로그 (Error Codes Catalog)
 * @description 시스템 전역 및 각 비즈니스 도메인에서 사용하는 표준 에러 코드를 정의한다.
 * 클라이언트는 HTTP 상태 코드 외에 본 에러 코드를 기준으로 UI 분기 처리를 수행하며,
 * 본 상수는 API 응답 봉투 및 Swagger 스펙의 기준이 된다.
 */
export const ERROR_CODES = {
  // ── 공통 에러 ──
  /** 잘못된 형식의 요청 (파라미터 누락, 변환 실패 등) */
  INVALID_REQUEST: 'INVALID_REQUEST',
  /** DTO 유효성 검증 실패 (class-validator 위반) */
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  /** 미인증 접근 또는 유효하지 않은 인증 토큰 */
  UNAUTHORIZED: 'UNAUTHORIZED',
  /** 리소스 접근 권한 부족 (관리자 전용 기능 일반 유저 접근 등) */
  FORBIDDEN: 'FORBIDDEN',
  /** 요청한 리소스를 찾을 수 없음 */
  NOT_FOUND: 'NOT_FOUND',
  /** 현재 리소스 상태와의 충돌 (중복 생성, 동시성 충돌 등) */
  CONFLICT: 'CONFLICT',
  /** 비즈니스 도메인 규칙 위반 (잔액 부족, 허용 범위 초과 등) */
  UNPROCESSABLE_ENTITY: 'UNPROCESSABLE_ENTITY',
  /** 허용 요청 빈도 초과 */
  TOO_MANY_REQUESTS: 'TOO_MANY_REQUESTS',
  /** 서버 내부 예기치 않은 오류 */
  INTERNAL_ERROR: 'INTERNAL_ERROR',

  // ── 인증 도메인 ──
  /** 이미 사용 중인 로그인 아이디 */
  USER_LOGIN_ID_DUPLICATED: 'USER_LOGIN_ID_DUPLICATED',
  /** 이미 사용 중인 닉네임 */
  USER_NICKNAME_DUPLICATED: 'USER_NICKNAME_DUPLICATED',
  /** 이미 다른 계정에 바인딩된 지갑 주소 */
  WALLET_ALREADY_BOUND: 'WALLET_ALREADY_BOUND',
  /** 만료되었거나 형식이 올바르지 않은 지갑 챌린지 논스 */
  NONCE_EXPIRED: 'NONCE_EXPIRED',
  /** EIP-712 지갑 전자서명 검증 실패 */
  SIGNATURE_INVALID: 'SIGNATURE_INVALID',
  /** 세션 만료 또는 로그아웃으로 무효화된 액세스 토큰 */
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',

  // ── 베팅 이벤트 도메인 ──
  /** 동일한 메타데이터 해시를 가진 이벤트가 이미 존재함 */
  EVENT_METADATA_DUPLICATED: 'EVENT_METADATA_DUPLICATED',
  /** 스마트 컨트랙트 실행 조건 위반으로 트랜잭션이 revert됨 (4xx) */
  EVENT_CHAIN_REJECTED: 'EVENT_CHAIN_REJECTED',
  /**
   * RPC 노드 통신 장애, 가스비 부족 등으로 체인 전송 실패 (5xx).
   * 도메인 접두사를 두지 않는다 — 포인트 충전(S15P21A503-174)도 같은 코드를 재사용한다.
   */
  CHAIN_SEND_FAILED: 'CHAIN_SEND_FAILED',

  // ── 포인트 충전 도메인 ──
  /** 동일한 결제 요청 식별자로 이미 처리된 충전 (409). 판정은 point_transactions.paymentId UNIQUE 가 한다 */
  CHARGE_PAYMENT_DUPLICATED: 'CHARGE_PAYMENT_DUPLICATED',
  /** 민팅 트랜잭션이 체인에서 revert 됨 (4xx). 브로드캐스트 전에 걸리므로 원장 줄은 FAILED 로 확정된다 */
  CHARGE_CHAIN_REJECTED: 'CHARGE_CHAIN_REJECTED',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
