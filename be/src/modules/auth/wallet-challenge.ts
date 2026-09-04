/**
 * @file wallet-challenge
 * @description 무상태(Stateless) 지갑 소유권 챌린지 논스 발급 및 EIP-191 서명 검증 유틸리티.
 *
 * HMAC-SHA256 기반의 자체 검증 가능한 논스(`<random>.<exp>.<mac>`)를 활용하여
 * 별도의 저장소 없이 지갑 주소 소유권 서명을 안전하게 검증합니다.
 */

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { verifyMessage } from 'ethers';

/** 챌린지 논스 유효 시간 (초 단위, 5분) */
const TTL_SECONDS = 300;

/** 논스 구성 요소 구분자 (base64url 문자와 겹치지 않는 '.' 사용) */
const NONCE_SEPARATOR = '.';

/** 한국 표준시(KST, UTC+9) 오프셋 (밀리초) */
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/**
 * 지갑 챌린지 발급 정보
 */
export type WalletChallenge = {
  /** `<random>.<exp>.<mac>` 형태의 서명 검증용 무상태 논스 */
  nonce: string;
  /** 사용자가 지갑에서 서명할 표준 안내 문구 */
  message: string;
  /** 만료 시각 (ISO 8601 UTC) */
  expiresAt: string;
};

/**
 * 지갑 주소와 만료 시각, 난수를 결합하여 HMAC-SHA256 무결성 태그를 생성합니다.
 *
 * @param secret - HMAC 서명 비밀키 (WALLET_CHALLENGE_SECRET)
 * @param walletAddress - 소문자로 정규화된 이더리움 지갑 주소
 * @param exp - 만료 Unix 타임스탬프 (초 단위)
 * @param random - 무작위 생성된 base64url 난수
 * @returns base64url 인코딩된 HMAC 해시
 */
export function computeChallengeMac(
  secret: string,
  walletAddress: string,
  exp: number,
  random: string,
): string {
  return createHmac('sha256', secret)
    .update(`${walletAddress}|${exp}|${random}`)
    .digest('base64url');
}

/**
 * 서명 대상 메시지에 표시될 만료 일시를 `YYYY-MM-DD HH:mm (KST)` 형식으로 포맷팅합니다.
 *
 * 서명 원본 메시지는 실행 환경(OS, Node ICU 버전, TZ 설정)에 영향을 받지 않고
 * 바이트 단위로 정확히 일치해야 하므로, UTC 기준 밀리초 시프트 및 toISOString()을 사용합니다.
 *
 * @param expiresAt - 만료 일시 Date 객체
 * @returns KST 기준 포맷팅 문자열
 */
function formatKstExpiry(expiresAt: Date): string {
  const shifted = new Date(expiresAt.getTime() + KST_OFFSET_MS);
  return `${shifted.toISOString().slice(0, 16).replace('T', ' ')} (KST)`;
}

/**
 * 사용자 지갑에 서명을 요청할 안내 문구를 조립합니다.
 *
 * 발급 시와 검증 시 동일한 문자열이 재현되어야 서명 검증이 통과됩니다.
 *
 * @param walletAddress - 소문자로 정규화된 지갑 주소
 * @param nonce - 발급된 챌린지 논스
 * @param expiresAt - 만료 일시 Date 객체
 * @returns 서명 대상 전체 원본 텍스트
 */
export function buildChallengeMessage(
  walletAddress: string,
  nonce: string,
  expiresAt: Date,
): string {
  return [
    '예측 서비스 지갑 소유권 확인',
    `주소: ${walletAddress}`,
    `논스: ${nonce}`,
    `만료: ${formatKstExpiry(expiresAt)}`,
  ].join('\n');
}

/**
 * 지갑 소유권 확인을 위한 챌린지 논스와 서명 문구를 발급합니다.
 *
 * @param secret - HMAC 서명 비밀키 (WALLET_CHALLENGE_SECRET)
 * @param walletAddress - 대상 지갑 주소 (내부에서 소문자 정규화)
 * @param now - 기준 시각 주입점 (테스트용)
 * @returns 챌린지 발급 결과
 */
export function issueWalletChallenge(
  secret: string,
  walletAddress: string,
  now: Date = new Date(),
): WalletChallenge {
  const address = walletAddress.toLowerCase();

  // 초 단위 내림 처리하여 만료 시각의 밀리초 단위를 제거
  const exp = Math.floor(now.getTime() / 1000) + TTL_SECONDS;
  const expiresAt = new Date(exp * 1000);

  const random = randomBytes(16).toString('base64url');
  const mac = computeChallengeMac(secret, address, exp, random);
  const nonce = [random, exp, mac].join(NONCE_SEPARATOR);

  return {
    nonce,
    message: buildChallengeMessage(address, nonce, expiresAt),
    expiresAt: expiresAt.toISOString(),
  };
}

/**
 * 지갑 챌린지 검증 결과 판정
 */
export type ChallengeVerdict =
  { ok: true } | { ok: false; reason: 'NONCE_EXPIRED' | 'SIGNATURE_INVALID' };

const EXPIRED: ChallengeVerdict = { ok: false, reason: 'NONCE_EXPIRED' };
const INVALID: ChallengeVerdict = { ok: false, reason: 'SIGNATURE_INVALID' };

/**
 * 타이밍 공격을 방지하기 위한 상수 시간 문자열 비교 유틸리티.
 *
 * @param a - 비교 대상 문자열 1
 * @param b - 비교 대상 문자열 2
 * @returns 두 문자열의 일치 여부
 */
function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);

  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * 지갑 소유권 챌린지 논스와 사용자가 제출한 서명의 유효성을 검증합니다.
 *
 * 검증 절차:
 * 1. 논스 구조 및 만료 시각 유효성 확인 -> 실패 시 NONCE_EXPIRED
 * 2. 원본 메시지 조립 및 서명 복구 주소 추출 -> 실패 시 SIGNATURE_INVALID
 * 3. 복구된 주소와 주장 주소 일치 여부 확인 -> 불일치 시 SIGNATURE_INVALID
 * 4. 복구된 주소 기반 HMAC 무결성 상수 시간 대조 -> 불일치 시 NONCE_EXPIRED
 *
 * @param secret - HMAC 서명 비밀키
 * @param walletAddress - 클라이언트가 주장하는 지갑 주소
 * @param nonce - 제출된 챌린지 논스
 * @param signature - 개인키로 서명된 EIP-191 서명 값
 * @param now - 기준 시각 주입점 (테스트용)
 * @returns 검증 통과 여부 및 실패 사유
 */
export function verifyWalletChallenge(
  secret: string,
  walletAddress: string,
  nonce: string,
  signature: string,
  now: Date = new Date(),
): ChallengeVerdict {
  const [random, rawExp, mac, extra] = nonce.split(NONCE_SEPARATOR);

  // 구분자 개수 및 구성 요소 완전성 검증
  if (
    random === undefined ||
    rawExp === undefined ||
    mac === undefined ||
    extra !== undefined
  ) {
    return EXPIRED;
  }

  // 타임스탬프 정수 변환 및 유효 범위 확인
  const exp = Number(rawExp);
  if (rawExp.length === 0 || !Number.isInteger(exp)) return EXPIRED;

  const expiresAt = new Date(exp * 1000);
  if (expiresAt.getTime() <= now.getTime()) return EXPIRED;

  const claimed = walletAddress.toLowerCase();
  const message = buildChallengeMessage(claimed, nonce, expiresAt);

  let recovered: string;
  try {
    recovered = verifyMessage(message, signature).toLowerCase();
  } catch {
    return INVALID;
  }

  if (recovered !== claimed) return INVALID;

  return constantTimeEquals(
    computeChallengeMac(secret, recovered, exp, random),
    mac,
  )
    ? { ok: true }
    : EXPIRED;
}
