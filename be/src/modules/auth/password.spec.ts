import { scryptSync } from 'node:crypto';
import { hashPassword, verifyPassword } from './password';

// 이 파일이 잠그는 것은 **저장 포맷**이다.
//
// 포맷이 어긋나도 가입은 성공한다. 깨지는 것은 로그인(S15P21A503-170)이고,
// 그때 증상은 "시드 계정이 하나도 안 붙는다" 하나뿐이라 원인을 찾기 어렵다.
// 여기서 잡는다.

const PLAIN = 'password1234!';

/** 저장된 문자열을 조각으로 되돌린다. 170 이 할 일이다. */
function splitHash(stored: string) {
  const [scheme, n, r, p, salt, hash] = stored.split('$');
  return { scheme, n, r, p, salt, hash };
}

describe('hashPassword', () => {
  it('scrypt$N$r$p$salt$hash 여섯 조각이다', () => {
    expect(hashPassword(PLAIN).split('$')).toHaveLength(6);
  });

  // 파라미터를 해시와 함께 저장해야 나중에 강도를 올려도 기존 해시를 검증할 수 있다.
  it('스킴과 파라미터가 시드와 같은 값이다', () => {
    const { scheme, n, r, p } = splitHash(hashPassword(PLAIN));

    expect(scheme).toBe('scrypt');
    expect(n).toBe('16384');
    expect(r).toBe('8');
    expect(p).toBe('1');
  });

  it('salt 는 16바이트, 해시는 64바이트다', () => {
    const { salt, hash } = splitHash(hashPassword(PLAIN));

    expect(Buffer.from(salt ?? '', 'base64')).toHaveLength(16);
    expect(Buffer.from(hash ?? '', 'base64')).toHaveLength(64);
  });

  // salt 가 고정이면 같은 비밀번호를 쓴 사람들의 해시가 같아진다.
  it('같은 비밀번호라도 매번 다른 해시가 나온다', () => {
    const hashes = new Set(
      Array.from({ length: 20 }, () => hashPassword(PLAIN)),
    );

    expect(hashes.size).toBe(20);
  });

  it('평문이 저장 문자열에 남지 않는다', () => {
    expect(hashPassword(PLAIN)).not.toContain(PLAIN);
  });
});

// 여기까지가 169 가 잠근 것이다. 아래부터는 170 이 더한 검증이다.
//
// 예전에는 이 자리에 `verifyLikeSeed` 라는 재현 구현이 있었다 — 검증 함수가 아직 없어서
// "170 이 검증할 수 있는가" 를 흉내로 확인했다. 170 이 진짜 함수를 만들었으므로 지우고
// 그것을 직접 부른다. **흉내를 남겨 두면 진짜와 흉내가 갈라져도 테스트는 통과한다.**

describe('verifyPassword', () => {
  it('hashPassword 가 만든 해시와 왕복한다', () => {
    expect(verifyPassword(PLAIN, hashPassword(PLAIN))).toBe(true);
  });

  it('비밀번호가 틀리면 false 다', () => {
    expect(verifyPassword('wrong-password', hashPassword(PLAIN))).toBe(false);
  });

  // 한 글자 차이도 걸러야 한다. 앞부분만 맞아도 통과하면 무차별 대입이 훨씬 싸진다.
  it('한 글자만 달라도 false 다', () => {
    expect(verifyPassword(`${PLAIN}x`, hashPassword(PLAIN))).toBe(false);
  });

  // 파라미터를 코드 상수가 아니라 저장 문자열에서 읽는지 확인한다.
  // 이게 성립해야 나중에 N 을 올려도 기존 계정이 로그인된다.
  it('저장 문자열의 파라미터로 계산한다 — 상수를 쓰지 않는다', () => {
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

    expect(verifyPassword(PLAIN, weaker)).toBe(true);
  });

  // 아래는 전부 "던지지 않고 false" 여야 한다.
  // 인증 경로에서 예외는 500 이 되어 "이 계정은 뭔가 다르다" 를 알려 주는 신호가 된다.
  describe('깨진 저장 문자열은 던지지 않고 false 다', () => {
    it.each([
      ['빈 문자열', ''],
      ['조각이 모자람', 'scrypt$16384$8$1$c2FsdA'],
      ['조각이 더 많음', `${hashPassword(PLAIN)}$extra`],
      ['스킴이 다름', hashPassword(PLAIN).replace('scrypt', 'bcrypt')],
      ['파라미터가 숫자가 아님', 'scrypt$abc$8$1$c2FsdA$aGFzaA'],
      ['해시가 비어 있음', 'scrypt$16384$8$1$c2FsdA$'],
    ])('%s', (_label, stored) => {
      expect(() => verifyPassword(PLAIN, stored)).not.toThrow();
      expect(verifyPassword(PLAIN, stored)).toBe(false);
    });
  });
});
