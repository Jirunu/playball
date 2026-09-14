import { HttpStatus, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { AppException } from '../errors/app.exception';
import { ERROR_CODES } from '../errors/codes';
import type { AuthenticatedUser } from './authenticated-user';
import { SelfOnlyGuard } from './self-only.guard';

// 이 파일이 잠그는 것은 **가드가 직접 하는 일** 뿐이다 —
// 경로 `userId` 의 형식 판정과 세션 대조, 그리고 그 둘의 순서.
// 인증(401)은 전역 JwtAuthGuard 몫이고 jwt-auth.guard.spec.ts 가 본다.

const USER: AuthenticatedUser = {
  userId: '42',
  nickname: '유저42',
  walletAddress: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
  role: 'USER',
  tokenVersion: 0,
};

function createContext(options: {
  params?: Record<string, string | undefined>;
  user?: AuthenticatedUser;
}) {
  const request = {
    params: options.params,
    user: options.user,
  };

  return {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => handlerRef,
    getClass: () => classRef,
  } as unknown as ExecutionContext;
}

/** 메타데이터를 매다는 대상. 실제 라우트의 핸들러·컨트롤러 자리를 흉내낸다. */
const handlerRef = function handler() {};
const classRef = class Controller {};

function run(options: {
  params?: Record<string, string | undefined>;
  user?: AuthenticatedUser;
  /** `@AllowOtherUsers()` 가 붙은 라우트인가 (S15P21A503-480) */
  allowsOtherUsers?: boolean;
}) {
  const reflector = {
    getAllAndOverride: () => options.allowsOtherUsers,
  } as unknown as Reflector;

  return new SelfOnlyGuard(reflector).canActivate(createContext(options));
}

describe('SelfOnlyGuard — 본인이면 통과한다', () => {
  it('경로 userId 가 세션 userId 와 같으면 통과한다', () => {
    expect(run({ params: { userId: '42' }, user: USER })).toBe(true);
  });

  it('DB 를 보지 않는다 — 큰 값이어도 본인이면 통과한다', () => {
    const user = { ...USER, userId: '9007199254740993' };
    expect(run({ params: { userId: '9007199254740993' }, user })).toBe(true);
  });
});

describe('SelfOnlyGuard — 형식이 틀리면 400 이다', () => {
  // 파이프(ValidationPipe)는 가드보다 늦게 돌아 400 을 만들 기회가 없다.
  // 그래서 형식 판정을 가드가 직접 한다 — 여기가 그것을 잠그는 자리다.
  it.each([
    ['숫자가 아님', 'abc'],
    ['0', '0'],
    ['앞자리 0', '007'],
    ['음수', '-1'],
    ['빈 문자열', ''],
    ['공백', ' 42'],
    ['소수', '4.2'],
  ])('%s → VALIDATION_FAILED 400', (_label, userId) => {
    try {
      run({ params: { userId }, user: USER });
      throw new Error('예외가 던져지지 않았습니다.');
    } catch (error) {
      expect(error).toBeInstanceOf(AppException);
      const exception = error as AppException;
      expect(exception.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect(exception.getStatus()).toBe(HttpStatus.BAD_REQUEST);
    }
  });

  it('형식이 틀린 동시에 타인이어도 400 이 먼저다', () => {
    // 순서가 뒤집히면 잘못된 형식이 403 으로 나가 완료 기준이 깨진다.
    try {
      run({ params: { userId: 'abc' }, user: USER });
      throw new Error('예외가 던져지지 않았습니다.');
    } catch (error) {
      expect((error as AppException).code).toBe(ERROR_CODES.VALIDATION_FAILED);
    }
  });
});

describe('SelfOnlyGuard — 타인이면 403 이다', () => {
  function expectForbidden(options: Parameters<typeof run>[0]) {
    try {
      run(options);
      throw new Error('예외가 던져지지 않았습니다.');
    } catch (error) {
      expect(error).toBeInstanceOf(AppException);
      const exception = error as AppException;
      expect(exception.code).toBe(ERROR_CODES.FORBIDDEN);
      expect(exception.getStatus()).toBe(HttpStatus.FORBIDDEN);
    }
  }

  it('존재하는 타인의 ID → FORBIDDEN 403', () => {
    expectForbidden({ params: { userId: '43' }, user: USER });
  });

  it('존재하지 않을 ID 도 404 가 아니라 403 이다', () => {
    // 404 를 주면 연속된 정수 ID 를 훑는 것만으로 가입 여부를 알아낼 수 있다.
    expectForbidden({ params: { userId: '999999999' }, user: USER });
  });

  it('관리자도 타인 조회는 막는다 — 역할을 보지 않는다', () => {
    expectForbidden({
      params: { userId: '43' },
      user: { ...USER, role: 'ADMIN' },
    });
  });

  it('세션이 없으면 통과시키지 않는다', () => {
    // 실제로는 전역 가드가 먼저 401 을 내지만, 여기서 통과시키면
    // 가드 순서가 바뀌는 순간 인가가 사라진다.
    expectForbidden({ params: { userId: '42' } });
  });
});

describe('SelfOnlyGuard — :userId 가 없는 경로는 통과시킨다 (전역 가드)', () => {
  /**
   * 🔴 **예전에는 여기서 던졌다** — 수동 부착 시절에는 *"붙일 곳을 잘못 골랐다"* 를
   * 개발 실수로 잡아 주는 장치였다. 전역이 된 지금(S15P21A503-480) 그러면 로그인·경기
   * 목록·헬스체크까지 전부 500 이 된다. 붙이는 행위가 사라졌으므로 잡아 줄 실수도 없다.
   */
  it('경로에 :userId 가 없으면 통과한다', () => {
    expect(run({ params: {}, user: USER })).toBe(true);
  });

  it('params 자체가 없어도 통과한다', () => {
    expect(run({ user: USER })).toBe(true);
  });

  it('세션이 없어도 통과한다 — 인증은 JwtAuthGuard 몫이다', () => {
    expect(run({ params: {} })).toBe(true);
  });
});

describe('SelfOnlyGuard — @AllowOtherUsers() 는 명시적 예외다', () => {
  /**
   * 예외 수단이 실제로 동작해야 기본값이 살아남는다 — 없으면 정당한 라우트가
   * **전역 가드를 지우는 것 말고 방법이 없어진다.**
   */
  it('타인의 ID 여도 통과한다', () => {
    expect(
      run({ params: { userId: '99' }, user: USER, allowsOtherUsers: true }),
    ).toBe(true);
  });

  /**
   * 🔴 형식 검사까지 함께 사라진다. 데코레이터를 붙인 라우트는 `userId` 를 스스로
   * 검증해야 한다 — 그 사실을 데코레이터 주석에도 적어 두었다.
   */
  it('형식이 틀린 ID 도 통과한다 — 검증 책임이 라우트로 넘어간다', () => {
    expect(
      run({ params: { userId: 'abc' }, user: USER, allowsOtherUsers: true }),
    ).toBe(true);
  });
});
