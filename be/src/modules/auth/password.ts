import { randomBytes, scryptSync } from 'node:crypto';

/**
 * 비밀번호 해시 — **저장하는 것은 해시뿐이고 평문은 어디에도 남기지 않는다.**
 *
 * scrypt 를 쓰는 이유는 메모리를 많이 요구하는 알고리즘이라 GPU 로 병렬 무차별 대입을
 * 하기 어렵기 때문이다. Node 내장(`node:crypto`)이라 새 의존성도 없다.
 *
 * ## 포맷
 *
 * ```
 * scrypt$16384$8$1$<base64 salt(16B)>$<base64 hash(64B)>
 *        N     r p
 * ```
 *
 * **파라미터를 해시와 함께 저장한다.** 나중에 강도를 올려도(예: N 을 키워도) 그 전에
 * 가입한 사람의 해시를 여전히 검증할 수 있어야 하기 때문이다. 파라미터를 코드 상수로만
 * 두면 값을 바꾸는 순간 기존 유저가 전부 로그인 불가가 된다.
 *
 * salt 는 계정마다 다르다. 같은 비밀번호를 쓴 두 사람의 해시가 달라지므로, 유출된
 * 해시 목록을 한 번에 훑는 공격(레인보우 테이블)이 통하지 않는다.
 *
 * ## ⚠️ 이 파일이 시드 스크립트와 **공유**된다
 *
 * `be/prisma/seed.ts` 가 이 모듈을 import 한다. 복사해 두지 않는 이유는
 * **포맷이 어긋나도 에러가 나지 않기 때문**이다 — 로그인(S15P21A503-170)에서
 * "시드 계정이 하나도 안 붙는다" 로만 드러나고 원인을 찾기 어렵다. 한 함수면 어긋날 수 없다.
 *
 * 검증(`verifyPassword`)은 여기 없다. 그것을 부르는 티켓(170 로그인)이 더한다.
 * 시드는 자체 점검용으로 자기 파일에 하나 갖고 있다.
 */

/**
 * scrypt 파라미터.
 *
 * `N=16384` 은 Node 기본 `maxmem`(32MB) 안에 들어가는 값이다. 더 키우면 옵션으로
 * `maxmem` 을 함께 올려야 하고, 안 올리면 런타임에 던진다.
 */
const SCRYPT = { N: 16384, r: 8, p: 1, keyLength: 64 } as const;

/** 필드 구분자. base64 알파벳에 `$` 가 없어 쪼갤 때 모호해지지 않는다. */
const FIELD_SEPARATOR = '$';

const SALT_BYTES = 16;

/**
 * 평문 비밀번호를 저장 가능한 문자열로 바꾼다.
 *
 * 출력 길이는 약 145자로 고정이다 — `users.passwordHash` 가 `VarChar(255)` 라 여유가 있다.
 * 입력 길이에 상한을 두지 않는 것은 scrypt 가 입력 길이와 무관하게 64바이트를 내놓기 때문이다.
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
