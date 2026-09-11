/**
 * @file password
 * @description scrypt 및 timingSafeEqual 기반의 비밀번호 해싱 및 검증 유틸리티.
 *
 * 해시 형식: `scrypt$N$r$p$<base64 salt>$<base64 hash>`
 * 개별 파라미터를 해시 문자열에 보존하여 파라미터 변경 시에도 기존 해시 검증 호환성을 유지합니다.
 */

import {
  randomBytes,
  scrypt,
  timingSafeEqual,
  type BinaryLike,
  type ScryptOptions,
} from 'node:crypto';
import { promisify } from 'node:util';

/**
 * 🔴 **동기 버전(`scryptSync`)을 쓰지 않는다** (S15P21A503-482, 감사 AUTH-02).
 *
 * 해싱은 **의도적으로 느린 연산**이다 — 실측 33ms. 동기로 돌리면 그동안 Node 이벤트 루프가
 * 완전히 멈춰, 헬스체크도 조회도 인덱서 틱의 DB 콜백도 하나도 못 돈다. 로그인·가입은
 * `@Public()` 이고 483(레이트리밋)이 아직 없어 **요청을 몰아넣는 것을 막는 것이 없다.**
 *
 * ⚠️ **이것이 CPU 비용을 줄이지는 않는다.** 비동기 `scrypt` 는 libuv 스레드풀(기본 4)에서
 * 도므로 *"서버가 죽은 것처럼 보이는 것"* 은 막지만 *"CPU 를 태우는 것"* 은 못 막는다.
 * 그쪽은 S15P21A503-483 의 몫이고, 둘이 한 쌍이다.
 *
 * ⚠️ **타입을 손으로 적는다.** `scrypt` 는 오버로드가 둘(`options` 있음/없음)인데
 * `promisify` 는 **첫 번째만** 집어 가서, 옵션을 넘기면 *"인자 3개인데 4개를 줬다"* 로
 * 컴파일이 깨진다. `N`·`r`·`p` 를 넘기는 것이 이 파일의 존재 이유라 그 오버로드가 필요하다.
 */
const scryptAsync = promisify(scrypt) as (
  password: BinaryLike,
  salt: BinaryLike,
  keylen: number,
  options: ScryptOptions,
) => Promise<Buffer>;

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
 * ⚠️ **저장 포맷은 동기 시절과 한 글자도 다르지 않다** (S15P21A503-482). 파라미터도
 * 그대로다 — 기존 사용자·시드 계정의 해시가 전부 이 형식이라, 바꾸면 전원이 로그인하지
 * 못하고 해시는 되돌릴 수 없어 복구 수단이 없다. `password.spec.ts` 의 `LEGACY_HASH` 가
 * 그것을 잠근다.
 *
 * @param plain - 평문 비밀번호
 * @returns 포맷팅된 scrypt 해시 문자열 (`scrypt$N$r$p$salt$hash`)
 */
export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const derived = await scryptAsync(plain, salt, SCRYPT.keyLength, {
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
export async function verifyPassword(
  plain: string,
  stored: string,
): Promise<boolean> {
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
    actual = await scryptAsync(
      plain,
      Buffer.from(salt, 'base64'),
      expected.length,
      { N: Number(n), r: Number(r), p: Number(p) },
    );
  } catch {
    return false;
  }

  return timingSafeEqual(expected, actual);
}
