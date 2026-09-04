/**
 * @file password
 * @description scrypt 및 timingSafeEqual 기반의 비밀번호 해싱 및 검증 유틸리티.
 *
 * 해시 형식: `scrypt$N$r$p$<base64 salt>$<base64 hash>`
 * 개별 파라미터를 해시 문자열에 보존하여 파라미터 변경 시에도 기존 해시 검증 호환성을 유지합니다.
 */

import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/**
 * 기본 scrypt 비용 파라미터
 * - N: CPU/메모리 비용 (16384)
 * - r: 블록 크기 (8)
 * - p: 병렬화 인자 (1)
 * - keyLength: 파생 키 바이트 길이 (64)
 */
const SCRYPT = { N: 16384, r: 8, p: 1, keyLength: 64 } as const;

/** 해시 필드 구분자 */
const FIELD_SEPARATOR = '$';

/** 무작위 솔트 바이트 길이 */
const SALT_BYTES = 16;

/**
 * 평문 비밀번호를 scrypt 해시 문자열로 변환합니다.
 *
 * @param plain - 평문 비밀번호
 * @returns 포맷팅된 scrypt 해시 문자열 (`scrypt$N$r$p$salt$hash`)
 */
export function hashPassword(plain: string): string {
  const salt = randomBytes(SALT_BYTES);
  const derived = scryptSync(plain, salt, SCRYPT.keyLength, {
    N: SCRYPT.N,
    r: SCRYPT.r,
    p: SCRYPT.p,
  });

  return [
    'scrypt',
    SCRYPT.N,
    SCRYPT.r,
    SCRYPT.p,
    salt.toString('base64'),
    derived.toString('base64'),
  ].join(FIELD_SEPARATOR);
}

/**
 * 평문 비밀번호와 저장된 해시 문자열의 일치 여부를 검증합니다.
 *
 * 타이밍 공격 방지를 위해 `timingSafeEqual`을 사용하며,
 * 비정상적이거나 손상된 해시 포맷의 경우 내부 예외를 전파하지 않고 false를 반환합니다.
 *
 * @param plain - 사용자가 입력한 평문 비밀번호
 * @param stored - 데이터베이스에 저장된 포맷팅된 해시 문자열
 * @returns 비밀번호 일치 여부
 */
export function verifyPassword(plain: string, stored: string): boolean {
  const [scheme, n, r, p, salt, hash, extra] = stored.split(FIELD_SEPARATOR);

  // 필드 구성 요소 개수 및 스키마 명칭 검증
  if (
    scheme !== 'scrypt' ||
    n === undefined ||
    r === undefined ||
    p === undefined ||
    salt === undefined ||
    hash === undefined ||
    extra !== undefined
  ) {
    return false;
  }

  const expected = Buffer.from(hash, 'base64');
  if (expected.length === 0) return false;

  let actual: Buffer;
  try {
    actual = scryptSync(plain, Buffer.from(salt, 'base64'), expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
    });
  } catch {
    return false;
  }

  return timingSafeEqual(expected, actual);
}
