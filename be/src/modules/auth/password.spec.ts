import { scryptSync, timingSafeEqual } from 'node:crypto';
import { hashPassword } from './password';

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

// 170(로그인)이 할 계산을 미리 재현한다. `be/prisma/seed.ts` 의 verifyPassword 와 같은 로직이다.
// 이게 통과하면 169 가 만든 해시와 시드가 만든 해시를 170 이 같은 코드로 검증할 수 있다.
function verifyLikeSeed(plain: string, stored: string): boolean {
  const { scheme, n, r, p, salt, hash } = splitHash(stored);
  if (scheme !== 'scrypt') return false;

  const expected = Buffer.from(hash ?? '', 'base64');
  const actual = scryptSync(
    plain,
    Buffer.from(salt ?? '', 'base64'),
    expected.length,
    {
      N: Number(n),
      r: Number(r),
      p: Number(p),
    },
  );

  return timingSafeEqual(expected, actual);
}

describe('170 이 검증할 수 있다', () => {
  it('저장된 파라미터만으로 같은 해시를 재현한다', () => {
    expect(verifyLikeSeed(PLAIN, hashPassword(PLAIN))).toBe(true);
  });

  it('비밀번호가 틀리면 재현되지 않는다', () => {
    expect(verifyLikeSeed('wrong-password', hashPassword(PLAIN))).toBe(false);
  });
});
