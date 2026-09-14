import { scryptSync } from 'node:crypto';
import { hashPassword, verifyPassword } from './password';

// 이 파일이 잠그는 것은 **저장 포맷**이다.
//
// 포맷이 어긋나도 가입은 성공한다. 깨지는 것은 로그인(S15P21A503-170)이고,
// 그때 증상은 "시드 계정이 하나도 안 붙는다" 하나뿐이라 원인을 찾기 어렵다.
// 여기서 잡는다.

const PLAIN = 'password1234!';

/**
 * 🔴 **동기 시절(`scryptSync`) 코드가 실제로 만든 해시다** (S15P21A503-482).
 *
 * 482 가 해싱을 비동기로 바꾸면서 **저장 포맷이 그대로인지**를 증명해야 했는데,
 * *"새 코드로 만들고 새 코드로 검증"* 은 증명이 되지 않는다 — 양쪽이 같이 틀려도
 * 통과한다. 그래서 **고치기 전 코드로 뽑은 값을 여기 박아 둔다.**
 *
 * 시드와 기존 사용자 계정이 이 형식이므로, 이 단정이 곧 *"기존 저장값 호환"* 이다.
 * **이 상수를 새로 만들지 마라** — 다시 만드는 순간 증명이 사라진다.
 */
const LEGACY_PLAIN = 'legacy-password-1234!';
const LEGACY_HASH =
  'scrypt$16384$8$1$niQjtlOGNLYEwzBHSGE+ZA==$mrRllgMlQv5eL/nw5GLiaF5rhjFyN4C3UzntsfxuNjQJ/EWaQq39zsir0YE98TokRAp5QZ+GGoGesKgLp0xLlA==';

/** 저장된 문자열을 조각으로 되돌린다. 170 이 할 일이다. */
function splitHash(stored: string) {
  const [scheme, n, r, p, salt, hash] = stored.split('$');
  return { scheme, n, r, p, salt, hash };
}

/**
 * 🔴 **해싱이 도는 동안 이벤트 루프가 살아 있는가** (S15P21A503-482, 감사 AUTH-02).
 *
 * 실측하면 `scryptSync` 한 번이 **33ms** 다. 동기로 돌리면 그동안 Node 이벤트 루프가
 * **완전히 멈춘다** — 헬스체크도, 조회도, 인덱서 틱의 DB 콜백도 하나도 못 돈다.
 * 동시 로그인 100건이면 3.3초다. 공개 경로이고 483(레이트리밋)이 아직 없다.
 *
 * 타이머가 **몇 번 돌았는지**로 본다. 동기면 0, 비동기면 여러 번이라 경계가 뚜렷하다.
 *
 * @param run 측정할 비동기 작업
 * @returns 작업이 도는 동안 타이머가 깨어난 횟수
 */
async function countTimerTicksDuring(run: () => Promise<unknown>) {
  let ticks = 0;
  const timer = setInterval(() => {
    ticks += 1;
  }, 1);

  try {
    await run();
  } finally {
    clearInterval(timer);
  }

  return ticks;
}

/**
 * 🔴 이 describe 가 482 의 전부다. 위 포맷 단정들은 169·170 이 잠근 것이고 그대로 둔다 —
 * **포맷을 안 바꿨다는 것이 이 티켓의 제약**이기 때문이다.
 */
describe('🔴 이벤트 루프를 막지 않는다 (S15P21A503-482)', () => {
  it('🔴 해싱이 도는 동안 타이머가 돈다', async () => {
    const ticks = await countTimerTicksDuring(() => hashPassword(PLAIN));

    // 동기(scryptSync)면 0 이다. 비동기면 33ms 동안 여러 번 깨어난다.
    expect(ticks).toBeGreaterThan(0);
  });

  it('🔴 검증이 도는 동안에도 타이머가 돈다 — 로그인 경로다', async () => {
    const ticks = await countTimerTicksDuring(() =>
      verifyPassword(LEGACY_PLAIN, LEGACY_HASH),
    );

    expect(ticks).toBeGreaterThan(0);
  });

  /**
   * 동시에 여러 건이 들어와도 루프가 살아 있어야 한다. 이것이 *"동시 로그인 중에도 다른
   * 엔드포인트가 응답한다"* 의 단위 버전이다 — 실제 왕복은
   * `be/test/auth-concurrency.e2e-spec.ts` 가 본다.
   */
  it('🔴 동시 10건이 도는 동안에도 타이머가 돈다', async () => {
    const ticks = await countTimerTicksDuring(() =>
      Promise.all(Array.from({ length: 10 }, () => hashPassword(PLAIN))),
    );

    expect(ticks).toBeGreaterThan(0);
  });
});

/**
 * 🔴 **기존 저장값 호환** (S15P21A503-482 완료 기준).
 *
 * 시드와 기존 사용자 계정의 `passwordHash` 가 전부 동기 시절 형식이다. 비동기로 바꾸면서
 * 이것이 안 깨지는지가 이 티켓에서 **되돌릴 수 없는 유일한 위험**이다 — 깨지면 전원이
 * 로그인하지 못하고, 해시는 되돌릴 수 없으니 복구 수단이 없다.
 */
describe('🔴 동기 시절 해시를 그대로 검증한다 (S15P21A503-482)', () => {
  it('🔴 고치기 전 코드가 만든 해시가 통과한다', async () => {
    expect(await verifyPassword(LEGACY_PLAIN, LEGACY_HASH)).toBe(true);
  });

  it('그 해시에 틀린 비밀번호는 여전히 false 다', async () => {
    expect(await verifyPassword('wrong', LEGACY_HASH)).toBe(false);
  });
});

describe('hashPassword', () => {
  it('scrypt$N$r$p$salt$hash 여섯 조각이다', async () => {
    expect((await hashPassword(PLAIN)).split('$')).toHaveLength(6);
  });

  // 파라미터를 해시와 함께 저장해야 나중에 강도를 올려도 기존 해시를 검증할 수 있다.
  it('스킴과 파라미터가 시드와 같은 값이다', async () => {
    const { scheme, n, r, p } = splitHash(await hashPassword(PLAIN));

    expect(scheme).toBe('scrypt');
    expect(n).toBe('16384');
    expect(r).toBe('8');
    expect(p).toBe('1');
  });

  it('salt 는 16바이트, 해시는 64바이트다', async () => {
    const { salt, hash } = splitHash(await hashPassword(PLAIN));

    expect(Buffer.from(salt ?? '', 'base64')).toHaveLength(16);
    expect(Buffer.from(hash ?? '', 'base64')).toHaveLength(64);
  });

  // salt 가 고정이면 같은 비밀번호를 쓴 사람들의 해시가 같아진다.
  it('같은 비밀번호라도 매번 다른 해시가 나온다', async () => {
    const hashes = new Set(
      await Promise.all(Array.from({ length: 20 }, () => hashPassword(PLAIN))),
    );

    expect(hashes.size).toBe(20);
  });

  it('평문이 저장 문자열에 남지 않는다', async () => {
    expect(await hashPassword(PLAIN)).not.toContain(PLAIN);
  });
});

// 여기까지가 169 가 잠근 것이다. 아래부터는 170 이 더한 검증이다.
//
// 예전에는 이 자리에 `verifyLikeSeed` 라는 재현 구현이 있었다 — 검증 함수가 아직 없어서
// "170 이 검증할 수 있는가" 를 흉내로 확인했다. 170 이 진짜 함수를 만들었으므로 지우고
// 그것을 직접 부른다. **흉내를 남겨 두면 진짜와 흉내가 갈라져도 테스트는 통과한다.**

describe('verifyPassword', () => {
  it('hashPassword 가 만든 해시와 왕복한다', async () => {
    expect(await verifyPassword(PLAIN, await hashPassword(PLAIN))).toBe(true);
  });

  it('비밀번호가 틀리면 false 다', async () => {
    expect(
      await verifyPassword('wrong-password', await hashPassword(PLAIN)),
    ).toBe(false);
  });

  // 한 글자 차이도 걸러야 한다. 앞부분만 맞아도 통과하면 무차별 대입이 훨씬 싸진다.
  it('한 글자만 달라도 false 다', async () => {
    expect(await verifyPassword(`${PLAIN}x`, await hashPassword(PLAIN))).toBe(
      false,
    );
  });

  // 파라미터를 코드 상수가 아니라 저장 문자열에서 읽는지 확인한다.
  // 이게 성립해야 나중에 N 을 올려도 기존 계정이 로그인된다.
  it('저장 문자열의 파라미터로 계산한다 — 상수를 쓰지 않는다', async () => {
    const weaker = [
      'scrypt',
      1024,
      8,
      1,
      Buffer.alloc(16, 7).toString('base64'),
      scryptSync(PLAIN, Buffer.alloc(16, 7), 64, {
        N: 1024,
        r: 8,
        p: 1,
      }).toString('base64'),
    ].join('$');

    expect(await verifyPassword(PLAIN, weaker)).toBe(true);
  });

  // 아래는 전부 "던지지 않고 false" 여야 한다.
  // 인증 경로에서 예외는 500 이 되어 "이 계정은 뭔가 다르다" 를 알려 주는 신호가 된다.
  //
  // ⚠️ 표의 값은 **수집 시점**에 만들어지므로 `await` 를 쓸 수 없다 (S15P21A503-482).
  // 해시가 필요한 두 줄은 위 `LEGACY_HASH` 를 쓴다 — 진짜 해시이고 값이 고정이라
  // 오히려 낫다.
  describe('깨진 저장 문자열은 던지지 않고 false 다', () => {
    it.each([
      ['빈 문자열', ''],
      ['조각이 모자람', 'scrypt$16384$8$1$c2FsdA'],
      ['조각이 더 많음', `${LEGACY_HASH}$extra`],
      ['스킴이 다름', LEGACY_HASH.replace('scrypt', 'bcrypt')],
      ['파라미터가 숫자가 아님', 'scrypt$abc$8$1$c2FsdA$aGFzaA'],
      ['해시가 비어 있음', 'scrypt$16384$8$1$c2FsdA$'],
    ])('%s', async (_label, stored) => {
      await expect(verifyPassword(PLAIN, stored)).resolves.not.toThrow();
      expect(await verifyPassword(PLAIN, stored)).toBe(false);
    });
  });
});
