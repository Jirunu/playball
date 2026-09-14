import { HttpStatus, type ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { AuthenticatedUser } from '../../../common/auth/authenticated-user';
import { IS_OPTIONAL_AUTH_KEY } from '../../../common/auth/optional-auth.decorator';
import { IS_PUBLIC_KEY } from '../../../common/auth/public.decorator';
import { AppException } from '../../../common/errors/app.exception';
import { ERROR_CODES } from '../../../common/errors/codes';
import type { AuthService } from '../auth.service';
import { JwtAuthGuard } from './jwt-auth.guard';

// 이 파일이 잠그는 것은 **가드가 직접 하는 일** 뿐이다 —
// 공개 여부 판정과 헤더에서 토큰을 꺼내는 것.
// 토큰의 서명·만료·tokenVersion 대조는 AuthService 몫이고 auth.service.spec.ts 가 본다.

const USER: AuthenticatedUser = {
  userId: '7',
  nickname: '유저07',
  walletAddress: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
  role: 'USER',
  tokenVersion: 0,
};

function createContext(headers: Record<string, string | undefined> = {}) {
  const request: { headers: typeof headers; user?: AuthenticatedUser } = {
    headers,
  };

  const context = {
    getHandler: () => jest.fn(),
    getClass: () => class Dummy {},
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;

  return { context, request };
}

function createGuard(options: {
  isPublic?: boolean;
  isOptional?: boolean;
  authenticate?: jest.Mock;
}) {
  const authenticate =
    options.authenticate ?? jest.fn().mockResolvedValue(USER);

  // 키마다 다른 값을 준다. 하나로 뭉뚱그리면 @Public 과 @OptionalAuth 가 구분되지 않아
  // 공개 라우트 스펙이 선택적 인증 스펙까지 통과시켜 버린다.
  const reflector = {
    getAllAndOverride: jest.fn((key: string) => {
      if (key === IS_PUBLIC_KEY)
        return options.isPublic === true ? true : undefined;
      if (key === IS_OPTIONAL_AUTH_KEY) {
        return options.isOptional === true ? true : undefined;
      }
      return undefined;
    }),
  } as unknown as Reflector;

  const authService = { authenticate } as unknown as AuthService;

  return { guard: new JwtAuthGuard(reflector, authService), authenticate };
}

describe('JwtAuthGuard — @Public()', () => {
  it('공개 엔드포인트는 그냥 통과한다', async () => {
    const { guard } = createGuard({ isPublic: true });
    const { context } = createContext();

    await expect(guard.canActivate(context)).resolves.toBe(true);
  });

  /**
   * **이 검사가 이 파일에서 가장 중요하다.**
   *
   * 프론트는 토큰이 있으면 모든 요청에 자동으로 싣는다. 공개 엔드포인트에서 토큰을
   * 검사해 버리면, 만료된 토큰을 가진 사람이 **이벤트 목록조차 못 본다**
   * (S15P21A503-179 의 완료 기준 "비로그인도 조회할 수 있다" 가 깨진다).
   */
  it('공개 엔드포인트에서는 토큰이 실려 와도 보지 않는다', async () => {
    const { guard, authenticate } = createGuard({ isPublic: true });
    const { context, request } = createContext({
      authorization: 'Bearer 만료됐거나-위조된-토큰',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(authenticate).not.toHaveBeenCalled();
    expect(request.user).toBeUndefined();
  });
});

describe('JwtAuthGuard — 인증이 필요한 엔드포인트', () => {
  it('Authorization 헤더가 없으면 401 이다', async () => {
    const { guard, authenticate } = createGuard({});
    const { context } = createContext();

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      code: ERROR_CODES.UNAUTHORIZED,
      status: HttpStatus.UNAUTHORIZED,
    });
    // 꺼낼 토큰이 없으므로 서비스까지 가지 않는다.
    expect(authenticate).not.toHaveBeenCalled();
  });

  it.each([
    ['Bearer 가 아님', 'Basic dXNlcjpwYXNz'],
    ['접두사만 있고 토큰이 없음', 'Bearer'],
    ['소문자 bearer', 'bearer abc.def.ghi'],
  ])('%s 이면 401 이다', async (_label, header) => {
    const { guard } = createGuard({});
    const { context } = createContext({ authorization: header });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      AppException,
    );
  });

  it('토큰만 잘라서 서비스에 넘긴다', async () => {
    const { guard, authenticate } = createGuard({});
    const { context } = createContext({
      authorization: 'Bearer abc.def.ghi',
    });

    await guard.canActivate(context);

    expect(authenticate).toHaveBeenCalledWith('abc.def.ghi');
  });

  it('통과하면 request.user 에 컨텍스트를 싣는다', async () => {
    const { guard } = createGuard({});
    const { context, request } = createContext({
      authorization: 'Bearer abc.def.ghi',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual(USER);
  });

  // 가드가 사유를 다시 판정하지 않는다. 서비스가 고른 코드가 그대로 나가야
  // 프론트가 "만료" 와 "미인증" 을 구분할 수 있다.
  it('서비스가 던진 예외를 그대로 올려보낸다', async () => {
    const expired = new AppException(
      ERROR_CODES.TOKEN_EXPIRED,
      HttpStatus.UNAUTHORIZED,
      '로그인이 만료되었습니다. 다시 로그인해 주세요.',
    );
    const { guard } = createGuard({
      authenticate: jest.fn().mockRejectedValue(expired),
    });
    const { context } = createContext({ authorization: 'Bearer abc.def.ghi' });

    await expect(guard.canActivate(context)).rejects.toBe(expired);
  });
});

// 공개(`@Public()`)와 인증 필수 사이의 세 번째 모드다.
// 누구나 보되 로그인한 사람에게만 개인 필드를 얹는 라우트가 쓴다.
describe('JwtAuthGuard — @OptionalAuth()', () => {
  it('토큰이 없으면 익명으로 통과한다', async () => {
    const { guard, authenticate } = createGuard({ isOptional: true });
    const { context, request } = createContext();

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(authenticate).not.toHaveBeenCalled();
    expect(request.user).toBeUndefined();
  });

  it('유효한 토큰이 실려 오면 검증해서 컨텍스트를 싣는다', async () => {
    const { guard, authenticate } = createGuard({ isOptional: true });
    const { context, request } = createContext({
      authorization: 'Bearer abc.def.ghi',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    // 여기가 @Public() 과 갈리는 지점이다. 공개는 토큰을 아예 보지 않는다.
    expect(authenticate).toHaveBeenCalledWith('abc.def.ghi');
    expect(request.user).toEqual(USER);
  });

  /**
   * **이 검사가 이 describe 에서 가장 중요하다.**
   *
   * 잘못된 토큰을 익명으로 떨어뜨리면, 세션이 만료된 사용자가 목록은 보이는데 개인 필드만
   * 비어 있는 화면을 만난다. 그건 "내 기록이 사라졌다" 로 읽히지 원인이 드러나지 않는다.
   */
  it('토큰이 잘못됐으면 익명이 아니라 401 이다', async () => {
    const expired = new AppException(
      ERROR_CODES.TOKEN_EXPIRED,
      HttpStatus.UNAUTHORIZED,
      '로그인이 만료되었습니다. 다시 로그인해 주세요.',
    );
    const { guard } = createGuard({
      isOptional: true,
      authenticate: jest.fn().mockRejectedValue(expired),
    });
    const { context } = createContext({ authorization: 'Bearer 만료된-토큰' });

    await expect(guard.canActivate(context)).rejects.toBe(expired);
  });

  // Bearer 접두사가 없으면 토큰을 안 보낸 것으로 본다. 우리가 읽는 형식이 아니라
  // 검증할 대상 자체가 없다 — 인증 필수 라우트에서 401 이 되는 것과 같은 판정이다.
  it.each([
    ['Bearer 가 아님', 'Basic dXNlcjpwYXNz'],
    ['접두사만 있고 토큰이 없음', 'Bearer'],
    ['소문자 bearer', 'bearer abc.def.ghi'],
  ])('%s 이면 익명으로 통과한다', async (_label, header) => {
    const { guard, authenticate } = createGuard({ isOptional: true });
    const { context, request } = createContext({ authorization: header });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(authenticate).not.toHaveBeenCalled();
    expect(request.user).toBeUndefined();
  });

  // 둘 다 붙는 일은 없어야 하지만, 붙으면 공개가 이긴다(먼저 판정한다).
  // 그 경우 토큰을 보지 않으므로 로그인한 사용자도 익명이 된다.
  it('@Public() 이 함께 있으면 공개가 이긴다', async () => {
    const { guard, authenticate } = createGuard({
      isPublic: true,
      isOptional: true,
    });
    const { context, request } = createContext({
      authorization: 'Bearer abc.def.ghi',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(authenticate).not.toHaveBeenCalled();
    expect(request.user).toBeUndefined();
  });
});
