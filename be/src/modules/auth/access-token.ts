/**
 * @file access-token
 * @description JWT 액세스 토큰 페이로드 클레임 정의 및 런타임 타입 검증 유틸리티
 */

/** 액세스 토큰 유효 기간 (7일) */
export const ACCESS_TOKEN_TTL = '7d';

/**
 * JWT 액세스 토큰에 포함되는 클레임 구조
 */
export type AccessTokenClaims = {
  /** 대상 사용자 ID (BIGINT 식별자 정밀도 보존을 위한 문자열 표현) */
  sub: string;
  /** 발급 시점의 사용자 토큰 버전 (로그아웃/토큰 무효화 검증용) */
  tokenVersion: number;
};

/**
 * 디코딩된 JWT 페이로드 객체의 구조적 유효성을 런타임에 검증합니다.
 *
 * @param payload - 검증 대상 디코딩 페이로드
 * @returns 유효한 AccessTokenClaims 객체 또는 유효하지 않은 경우 null
 */
export function parseAccessTokenClaims(
  payload: unknown,
): AccessTokenClaims | null {
  if (typeof payload !== 'object' || payload === null) return null;

  const { sub, tokenVersion } = payload as Record<string, unknown>;

  // sub는 정수형 문자열이어야 함
  if (typeof sub !== 'string' || !/^\d+$/.test(sub)) return null;
  if (typeof tokenVersion !== 'number' || !Number.isInteger(tokenVersion)) {
    return null;
  }

  return { sub, tokenVersion };
}
