import { HttpStatus, type ExecutionContext } from '@nestjs/common';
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
  } as unknown as ExecutionContext;
}

function run(options: {
  params?: Record<string, string | undefined>;
  user?: AuthenticatedUser;
}) {
  return new SelfOnlyGuard().canActivate(createContext(options));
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

describe('SelfOnlyGuard — 붙일 곳을 잘못 고르면 개발 실수로 던진다', () => {
  it('경로에 :userId 가 없으면 통과가 아니라 Error 다', () => {
    // 통과시키면 인가가 없는 경로가 조용히 생긴다.
    // AppException 이 아니라 Error 다 — 사용자 입력이 아니라 배선 실수이기 때문이다.
    expect(() => run({ params: {}, user: USER })).toThrow(
      /:userId 가 있는 라우트/,
    );
    expect(() => run({ params: {}, user: USER })).not.toThrow(AppException);
  });

  it('params 자체가 없어도 같다', () => {
    expect(() => run({ user: USER })).toThrow(/:userId 가 있는 라우트/);
  });
});
