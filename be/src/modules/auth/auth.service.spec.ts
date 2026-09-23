import { HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { CONSENT_VERSIONS } from '@app/shared';
import { Wallet } from 'ethers';
import type { Env } from '../../common/config/env.schema';
import { ERROR_CODES } from '../../common/errors/codes';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ACCESS_TOKEN_TTL, type AccessTokenClaims } from './access-token';
import { AuthService } from './auth.service';
import type { SignUpRequestDto } from './dto/sign-up.request.dto';
import { computeChallengeMac, issueWalletChallenge } from './wallet-challenge';

const SECRET = 'test-wallet-challenge-secret-at-least-32-chars';

/** 액세스 토큰 서명용. 챌린지 시크릿과 달라야 한다는 제약을 테스트에서도 지킨다. */
const JWT_SECRET = 'test-jwt-secret-at-least-32-characters';

/**
 * 테스트가 토큰을 들여다보거나 만들 때 쓰는, 서비스와 **같은 설정**의 인스턴스.
 * 설정이 다르면 왕복이 실패하는 것이 당연해져서 확인하는 의미가 없어진다.
 */
const jwtForTests = new JwtService({
  secret: JWT_SECRET,
  signOptions: { expiresIn: ACCESS_TOKEN_TTL },
});

// PrismaService·ConfigService 를 통째로 만들지 않고 이 서비스가 쓰는 갈래만 목으로 세운다.
// 실제 DB 를 붙이는 검증은 결과 문서의 수동 호출로 한다.
//
// **JwtService 만은 목이 아니라 진짜다.** 서명·검증이 실제로 왕복하는지가 보려는 것이라,
// 목으로 세우면 확인할 것이 남지 않는다.
function createService(
  findUnique: jest.Mock,
  create?: jest.Mock,
  update?: jest.Mock,
): AuthService {
  const prisma = {
    user: {
      findUnique,
      create: create ?? jest.fn(),
      update: update ?? jest.fn(),
    },
  } as unknown as PrismaService;
  const config = {
    get: jest.fn().mockReturnValue(SECRET),
  } as unknown as ConfigService<Env, true>;

  return new AuthService(prisma, config, jwtForTests);
}

describe('AuthService.checkAvailability', () => {
  it('같은 아이디를 쓰는 사람이 없으면 사용 가능하다', async () => {
    const findUnique = jest.fn().mockResolvedValue(null);

    await expect(
      createService(findUnique).checkAvailability('loginId', 'nobody'),
    ).resolves.toEqual({ available: true, reason: null });
    expect(findUnique).toHaveBeenCalledWith({
      where: { loginId: 'nobody' },
      select: { id: true },
    });
  });

  it('같은 아이디를 쓰는 사람이 있으면 DUPLICATED 다', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 1n });

    await expect(
      createService(findUnique).checkAvailability('loginId', 'yebin1'),
    ).resolves.toEqual({ available: false, reason: 'DUPLICATED' });
  });

  it('닉네임도 같은 방식으로 판정한다', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 1n });

    await expect(
      createService(findUnique).checkAvailability('nickname', '예빈'),
    ).resolves.toEqual({ available: false, reason: 'DUPLICATED' });
    expect(findUnique).toHaveBeenCalledWith({
      where: { nickname: '예빈' },
      select: { id: true },
    });
  });

  // 소문자로 바꿔 비교하면 "이미 사용 중" 이라고 답해 놓고 가입은 성공하는 불일치가 생긴다.
  // Postgres 의 UNIQUE 가 대소문자를 구분하므로 여기서도 원본 그대로 넘겨야 한다.
  it('값을 정규화하지 않고 그대로 조회한다', async () => {
    const findUnique = jest.fn().mockResolvedValue(null);

    await createService(findUnique).checkAvailability('loginId', '  Yebin  ');

    expect(findUnique).toHaveBeenCalledWith({
      where: { loginId: '  Yebin  ' },
      select: { id: true },
    });
  });

  /*
    🔴 **금지어와 중복은 `reason` 으로 갈린다** (S15P21A503-883). 셋 다 `available: false`
    라서, 사유까지 재지 않으면 이 스펙은 -861 이전과 같은 것만 보게 된다.

    ⚠️ 위 세 스펙의 표본 값이 원래 `admin`·`관리자`·`  Admin  ` 이었다. 금지어라 DB 를 치기
    전에 걸리게 되어, **제목과 다른 것을 재는 초록 테스트**가 될 뻔했다. 여기에 값을 더할
    때는 `restricted-name.spec.ts` 의 통과 목록에 있는 이름을 쓴다.
  */
  describe('사용 금지어는 DB 를 치지 않고 사유와 함께 거절한다', () => {
    it.each([
      ['loginId', 'admin09', 'IMPERSONATION'],
      ['loginId', 'tlqkf', 'PROFANITY'],
      ['nickname', '관리자', 'IMPERSONATION'],
      ['nickname', '씨발', 'PROFANITY'],
    ] as const)('%s = %s → %s', async (field, value, reason) => {
      const findUnique = jest.fn().mockResolvedValue(null);

      await expect(
        createService(findUnique).checkAvailability(field, value),
      ).resolves.toEqual({ available: false, reason });
      expect(findUnique).not.toHaveBeenCalled();
    });
  });
});

// 논스 형식 자체는 wallet-challenge.spec.ts 가 잠근다.
// 여기서 보는 것은 **배선** — 어느 시크릿을 읽는지와 DB 를 안 만지는지다.
describe('AuthService.issueWalletNonce', () => {
  const ADDRESS = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';

  // JWT_SECRET 을 읽으면 두 시크릿을 분리한 의미가 사라진다.
  // env.schema 가 둘이 달라야 한다고 강제하는 이유이기도 하다.
  it('WALLET_CHALLENGE_SECRET 으로 논스를 만든다', () => {
    const findUnique = jest.fn();
    const service = createService(findUnique);

    const { nonce } = service.issueWalletNonce(ADDRESS);
    const [random, exp, mac] = nonce.split('.');

    expect(computeChallengeMac(SECRET, ADDRESS, Number(exp), random)).toBe(mac);
  });

  it('DB 를 만지지 않는다 — 저장소 없는 논스다', () => {
    const findUnique = jest.fn();

    createService(findUnique).issueWalletNonce(ADDRESS);

    expect(findUnique).not.toHaveBeenCalled();
  });
});

// 서명 검증 자체는 wallet-challenge.spec.ts 가 잠근다.
// 여기서 보는 것은 **가입이 그 판정에 어떻게 반응하는가** 다 —
// 실패하면 DB 를 안 만지는지, 무엇을 저장하는지, UNIQUE 위반을 어느 코드로 바꾸는지.
describe('AuthService.signUp', () => {
  const WALLET = new Wallet(
    '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
  );
  const ADDRESS = WALLET.address.toLowerCase();

  /** 프론트가 보낼 요청을 실제 서명까지 포함해 만든다. */
  async function buildRequest(
    overrides: Partial<SignUpRequestDto> = {},
  ): Promise<SignUpRequestDto> {
    const { nonce, message } = issueWalletChallenge(SECRET, ADDRESS);

    return {
      loginId: 'user06',
      password: 'password1234!',
      nickname: '유저06',
      address: '서울특별시 송파구 올림픽로 6',
      email: 'user06@example.com',
      phone: '010-1111-0006',
      walletAddress: ADDRESS,
      agreedTermsVersion: CONSENT_VERSIONS.TERMS_OF_SERVICE,
      agreedPrivacyVersion: CONSENT_VERSIONS.PRIVACY_COLLECTION,
      nonce,
      walletSignature: await WALLET.signMessage(message),
      ...overrides,
    };
  }

  function createdUser() {
    return {
      id: 7n,
      nickname: '유저06',
      walletAddress: ADDRESS,
      role: 'USER',
    };
  }

  /**
   * `prisma.user.create` 목. 인자 타입을 붙여 둔다 — 그냥 `jest.fn()` 이면
   * `mock.calls[0][0]` 이 any 로 새서 무엇을 저장했는지 확인하는 검사가 타입 없이 통과한다.
   */
  type UserCreateArgs = [{ data: Record<string, unknown> }];
  type CreateMock = jest.Mock<Promise<unknown>, UserCreateArgs>;

  function createMock(result: unknown = createdUser()): CreateMock {
    return jest
      .fn<Promise<unknown>, UserCreateArgs>()
      .mockResolvedValue(result);
  }

  /** 저장된 data 를 꺼낸다. */
  function savedData(create: CreateMock): Record<string, unknown> {
    const call = create.mock.calls[0];
    if (call === undefined) throw new Error('create 가 호출되지 않았다');

    return call[0].data;
  }

  function uniqueViolation(meta: Record<string, unknown>) {
    return new Prisma.PrismaClientKnownRequestError(
      'Unique constraint failed',
      {
        code: 'P2002',
        clientVersion: 'test',
        meta,
      },
    );
  }

  /**
   * `@prisma/adapter-pg` 가 실제로 넘기는 모양이다. 로컬 서버에서 P2002 을 찍어 확인했다.
   * **`target` 이 없고** 컬럼 이름에 따옴표가 붙어 있다.
   */
  function adapterMeta(field: string): Record<string, unknown> {
    return {
      modelName: 'User',
      driverAdapterError: {
        name: 'DriverAdapterError',
        cause: {
          originalCode: '23505',
          originalMessage: `duplicate key value violates unique constraint "users_${field}_key"`,
          kind: 'UniqueConstraintViolation',
          constraint: { fields: [`"${field}"`] },
        },
      },
    };
  }

  it('정상 요청이면 계정을 만들고 네 필드를 돌려준다', async () => {
    const create = createMock();

    await expect(
      createService(jest.fn(), create).signUp(await buildRequest()),
    ).resolves.toEqual({
      userId: '7',
      nickname: '유저06',
      walletAddress: ADDRESS,
      role: 'USER',
    });
  });

  // BIGINT 를 number 로 내보내면 조용히 정밀도를 잃는다. 프론트도 문자열로 받는다.
  it('userId 를 문자열로 내보낸다', async () => {
    const create = createMock({ ...createdUser(), id: 9007199254740993n });

    const result = await createService(jest.fn(), create).signUp(
      await buildRequest(),
    );

    expect(result.userId).toBe('9007199254740993');
  });

  it('비밀번호를 해시해서 저장한다 — 평문이 남지 않는다', async () => {
    const create = createMock();

    await createService(jest.fn(), create).signUp(await buildRequest());

    const data = savedData(create);
    expect(data.passwordHash).toMatch(/^scrypt\$16384\$8\$1\$/);
    expect(JSON.stringify(data)).not.toContain('password1234!');
  });

  // 섞인 채로 저장하면 같은 지갑이 UNIQUE 를 두 번 통과해 두 계정이 같은 지갑을 갖는다.
  it('지갑 주소를 소문자로 저장한다', async () => {
    const create = createMock();

    await createService(jest.fn(), create).signUp(
      await buildRequest({ walletAddress: WALLET.address }),
    );

    expect(savedData(create).walletAddress).toBe(ADDRESS);
  });

  it('응원 구단을 보내면 그대로 저장 데이터에 실린다', async () => {
    const create = createMock();

    await createService(jest.fn(), create).signUp(
      await buildRequest({ supportedTeam: 'LG' }),
    );

    expect(savedData(create).supportedTeam).toBe('LG');
  });

  /*
    🔴 **`null` 이 아니라 `undefined` 여야 한다.** Prisma 는 `undefined` 인 칸을 INSERT 에서
    **생략**하고 `null` 은 명시적으로 쓴다 — 지금은 결과가 같지만, 컬럼에 기본값이 생기면
    갈라진다. 서비스가 DTO 값을 **그대로** 넘기는지가 이 검사의 요점이다
    (S15P21A503-619, `address` 와 같은 방식).
  */
  it('응원 구단을 안 보내면 undefined 를 그대로 넘긴다 — 서비스가 값을 지어내지 않는다', async () => {
    const create = createMock();

    await createService(jest.fn(), create).signUp(await buildRequest());

    expect(savedData(create).supportedTeam).toBeUndefined();
  });

  /*
    🔴 **중첩 create 여야 한다** (S15P21A503-722). `user.create` 한 번에 실려야 사용자와
    동의가 같은 트랜잭션에 들어간다. 별도 호출로 나누면 그 사이에 실패했을 때
    **동의 없이 가입한 사용자**가 남는데, 그게 이 티켓이 없애려는 상태다.

    그래서 검사 대상은 "동의가 저장됐다" 가 아니라 **"`user.create` 의 data 안에 있다"** 다.
  */
  it('동의 2건을 user.create 안에 중첩해서 넣는다 — 같은 트랜잭션이다', async () => {
    const create = createMock();

    await createService(jest.fn(), create).signUp(await buildRequest());

    expect(savedData(create).consents).toEqual({
      create: [
        {
          type: 'TERMS_OF_SERVICE',
          version: CONSENT_VERSIONS.TERMS_OF_SERVICE,
        },
        {
          type: 'PRIVACY_COLLECTION',
          version: CONSENT_VERSIONS.PRIVACY_COLLECTION,
        },
      ],
    });
  });

  /*
    서비스가 상수를 다시 읽지 않고 **요청에 실린 값**을 그대로 저장하는지 본다.
    상수를 읽으면 "FE 가 구버전을 보냈다" 가 신버전으로 기록된다 — DTO 의 `@IsIn` 이
    지금은 그 경우를 400 으로 막지만, 그 방어가 사라져도 서비스가 거짓을 쓰지는 않아야 한다.
  */
  it('동의 버전을 지어내지 않고 요청 값을 그대로 쓴다', async () => {
    const create = createMock();

    await createService(jest.fn(), create).signUp(
      await buildRequest({
        agreedTermsVersion: '2020-01-01',
        agreedPrivacyVersion: '2021-02-03',
      }),
    );

    expect(savedData(create).consents).toMatchObject({
      create: [
        { type: 'TERMS_OF_SERVICE', version: '2020-01-01' },
        { type: 'PRIVACY_COLLECTION', version: '2021-02-03' },
      ],
    });
  });

  // 서버 시각 오차가 기록에 섞이지 않도록 DB 시계(@default(now()))에 맡긴다.
  it('agreedAt 을 애플리케이션이 채우지 않는다', async () => {
    const create = createMock();

    await createService(jest.fn(), create).signUp(await buildRequest());

    const consents = savedData(create).consents as {
      create: Record<string, unknown>[];
    };
    for (const consent of consents.create) {
      expect(consent).not.toHaveProperty('agreedAt');
    }
  });

  // 받았다면 아무나 ADMIN 으로 가입한다. DTO 에도 없고 여기서도 넣지 않는다.
  it('role·잔액을 저장 데이터에 넣지 않는다 — 스키마 기본값에 맡긴다', async () => {
    const create = createMock();

    await createService(jest.fn(), create).signUp(await buildRequest());

    const data = savedData(create);
    expect(data).not.toHaveProperty('role');
    expect(data).not.toHaveProperty('pointBalance');
    expect(data).not.toHaveProperty('mileageBalance');
  });

  // 티켓의 완료 기준이다 — "검증 실패 시 계정이 생성되지 않는다".
  it('서명이 틀리면 DB 를 만지지 않고 SIGNATURE_INVALID 를 던진다', async () => {
    const create = jest.fn();
    const other = new Wallet(
      '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
    );
    const { nonce, message } = issueWalletChallenge(SECRET, ADDRESS);

    const request = await buildRequest({
      nonce,
      walletSignature: await other.signMessage(message),
    });

    await expect(
      createService(jest.fn(), create).signUp(request),
    ).rejects.toMatchObject({
      code: ERROR_CODES.SIGNATURE_INVALID,
      status: HttpStatus.BAD_REQUEST,
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('논스가 깨졌으면 DB 를 만지지 않고 NONCE_EXPIRED 를 던진다', async () => {
    const create = jest.fn();

    await expect(
      createService(jest.fn(), create).signUp(
        await buildRequest({ nonce: 'broken-nonce' }),
      ),
    ).rejects.toMatchObject({
      code: ERROR_CODES.NONCE_EXPIRED,
      status: HttpStatus.BAD_REQUEST,
    });
    expect(create).not.toHaveBeenCalled();
  });

  // P2002 의 meta 모양은 드라이버·버전에 따라 다르다. 지금 쓰는 어댑터가 주는 모양(adapterMeta)이
  // 실제 경로이고, 나머지 둘은 어댑터를 바꾸거나 Prisma 를 올렸을 때를 대비한 것이다.
  describe.each([
    ['드라이버 어댑터 (현재)', adapterMeta],
    ['target 필드명 배열', (field: string) => ({ target: [field] })],
    ['target 제약 이름', (field: string) => ({ target: `users_${field}_key` })],
  ])('UNIQUE 위반을 도메인 코드로 바꾼다 (%s)', (_label, toMeta) => {
    it.each([
      ['loginId', ERROR_CODES.USER_LOGIN_ID_DUPLICATED],
      ['nickname', ERROR_CODES.USER_NICKNAME_DUPLICATED],
      ['walletAddress', ERROR_CODES.WALLET_ALREADY_BOUND],
    ])('%s 중복 → %s (409)', async (field, expected) => {
      const create = jest
        .fn()
        .mockRejectedValue(uniqueViolation(toMeta(field)));

      await expect(
        createService(jest.fn(), create).signUp(await buildRequest()),
      ).rejects.toMatchObject({
        code: expected,
        status: HttpStatus.CONFLICT,
      });
    });
  });

  it('어느 컬럼인지 못 가리면 CONFLICT 로 낸다 — 500 보다 사실에 가깝다', async () => {
    const create = jest
      .fn()
      .mockRejectedValue(uniqueViolation({ target: ['unknown_column'] }));

    await expect(
      createService(jest.fn(), create).signUp(await buildRequest()),
    ).rejects.toMatchObject({
      code: ERROR_CODES.CONFLICT,
      status: HttpStatus.CONFLICT,
    });
  });

  // UNIQUE 위반이 아닌 것까지 409 로 바꾸면 진짜 장애가 정상 응답처럼 보인다.
  it('UNIQUE 위반이 아닌 오류는 그대로 올려보낸다', async () => {
    const failure = new Error('connection refused');
    const create = jest.fn().mockRejectedValue(failure);

    await expect(
      createService(jest.fn(), create).signUp(await buildRequest()),
    ).rejects.toBe(failure);
  });
});

// ─────────────────────────────────────────────────────────────
// 로그인·로그아웃 (S15P21A503-170)
// ─────────────────────────────────────────────────────────────

const PASSWORD = 'password1234!';

/**
 * `PASSWORD` 의 scrypt 해시. **값을 박아 둔다** (S15P21A503-482).
 *
 * 482 가 해싱을 비동기로 바꾸면서 이 자리가 `hashPassword(PASSWORD)` 에서 바뀌었다.
 * 그냥 `await` 를 붙이면 `storedUser()` 가 async 가 되어 호출부 여러 곳이 함께 바뀌는데,
 * **이 값은 픽스처일 뿐 매번 새로 만들 이유가 없다.** 고정값이라 테스트도 빨라진다.
 *
 * ⚠️ 🔴 **타입 검사가 이 자리를 못 잡았다.** 객체 리터럴이 `Record<string, unknown>` 으로
 * 느슨해서 `Promise<string>` 이 그대로 들어갔고, 로그인 스펙 6건이 런타임에야 깨졌다.
 * `await` 누락을 타입이 잡아 준다는 기대가 **모든 자리에서 성립하지는 않는다.**
 */
const PASSWORD_HASH =
  'scrypt$16384$8$1$62jgz23zsFX5ABuywjL/Cw==$5Ut3YPIdhgmMw44KrMmX2XlETzjljyGj2fO3jZbFQ2kahGqIaMqu7Kh8ismxwlupUODYhwBUHyvGpuQAk6StQA==';

/** 로그인이 select 하는 컬럼 그대로. 여기 필드가 빠지면 서비스가 undefined 를 읽는다. */
function storedUser(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 7n,
    passwordHash: PASSWORD_HASH,
    tokenVersion: 0,
    nickname: '유저07',
    walletAddress: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
    role: 'USER',
    ...overrides,
  };
}

describe('AuthService.logIn', () => {
  it('아이디·비밀번호가 맞으면 유저와 토큰을 돌려준다', async () => {
    const findUnique = jest.fn().mockResolvedValue(storedUser());

    const result = await createService(findUnique).logIn({
      loginId: 'user07',
      password: PASSWORD,
    });

    expect(result.user).toEqual({
      userId: '7',
      nickname: '유저07',
      walletAddress: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
      role: 'USER',
    });
    expect(typeof result.accessToken).toBe('string');
  });

  // id 는 BIGINT 다. number 로 내보내면 큰 값에서 정밀도를 잃는다.
  it('userId 를 문자열로 내보낸다', async () => {
    const findUnique = jest
      .fn()
      .mockResolvedValue(storedUser({ id: 9007199254740993n }));

    const result = await createService(findUnique).logIn({
      loginId: 'user07',
      password: PASSWORD,
    });

    expect(result.user.userId).toBe('9007199254740993');
  });

  // `...user` 로 펼치면 해시가 그대로 응답에 실린다.
  it('passwordHash 를 응답에 담지 않는다', async () => {
    const findUnique = jest.fn().mockResolvedValue(storedUser());

    const result = await createService(findUnique).logIn({
      loginId: 'user07',
      password: PASSWORD,
    });

    expect(JSON.stringify(result)).not.toContain('scrypt');
  });

  it('토큰에 sub 와 tokenVersion 이 실린다', async () => {
    const findUnique = jest
      .fn()
      .mockResolvedValue(storedUser({ tokenVersion: 3 }));

    const { accessToken } = await createService(findUnique).logIn({
      loginId: 'user07',
      password: PASSWORD,
    });
    const claims =
      await jwtForTests.verifyAsync<AccessTokenClaims>(accessToken);

    expect(claims.sub).toBe('7');
    expect(claims.tokenVersion).toBe(3);
  });

  // 이 셋이 어긋나면 아이디 존재 여부가 응답에서 새어 나간다.
  describe('실패는 사유를 가리지 않는다', () => {
    it('아이디가 없으면 401 이다', async () => {
      const findUnique = jest.fn().mockResolvedValue(null);

      await expect(
        createService(findUnique).logIn({
          loginId: 'nobody',
          password: PASSWORD,
        }),
      ).rejects.toMatchObject({
        code: ERROR_CODES.INVALID_CREDENTIALS,
        status: HttpStatus.UNAUTHORIZED,
      });
    });

    it('비밀번호가 틀리면 401 이다', async () => {
      const findUnique = jest.fn().mockResolvedValue(storedUser());

      await expect(
        createService(findUnique).logIn({
          loginId: 'user07',
          password: 'wrong-password',
        }),
      ).rejects.toMatchObject({
        code: ERROR_CODES.INVALID_CREDENTIALS,
        status: HttpStatus.UNAUTHORIZED,
      });
    });

    // 미인증(UNAUTHORIZED)과 갈라져 있어야 프론트가 "세션이 끝났다" 와 "로그인에 실패했다"
    // 를 구분한다. 한 코드로 되돌리면 이미 로그인한 사용자가 비밀번호를 한 번 틀렸을 때
    // 멀쩡한 세션이 로그아웃된다 (S15P21A503-505 · -514).
    it('미인증 코드와 갈라져 있다', async () => {
      const findUnique = jest.fn().mockResolvedValue(null);

      await expect(
        createService(findUnique).logIn({
          loginId: 'nobody',
          password: PASSWORD,
        }),
      ).rejects.not.toMatchObject({ code: ERROR_CODES.UNAUTHORIZED });
    });

    it('두 실패의 코드·상태·메시지가 완전히 같다', async () => {
      const missing = await createService(jest.fn().mockResolvedValue(null))
        .logIn({ loginId: 'nobody', password: PASSWORD })
        .catch((error: unknown) => error);
      const wrong = await createService(
        jest.fn().mockResolvedValue(storedUser()),
      )
        .logIn({ loginId: 'user07', password: 'wrong-password' })
        .catch((error: unknown) => error);

      expect(missing).toMatchObject({
        code: ERROR_CODES.INVALID_CREDENTIALS,
        status: HttpStatus.UNAUTHORIZED,
        message: '아이디 또는 비밀번호를 확인해 주세요.',
      });
      expect(wrong).toMatchObject({
        code: ERROR_CODES.INVALID_CREDENTIALS,
        status: HttpStatus.UNAUTHORIZED,
        message: '아이디 또는 비밀번호를 확인해 주세요.',
      });
    });
  });
});

describe('AuthService.logOut', () => {
  const CLAIMS: AccessTokenClaims = { sub: '7', tokenVersion: 2 };

  // where 에 tokenVersion 이 함께 들어가는 것이 이 검사의 요점이다.
  // 빠지면 죽은 토큰으로도 로그아웃이 되어, 재로그인한 유저를 계속 튕겨낼 수 있다.
  it('토큰의 tokenVersion 이 DB 와 같을 때만 1 올린다', async () => {
    const update = jest.fn().mockResolvedValue({});

    await createService(jest.fn(), undefined, update).logOut(CLAIMS);

    expect(update).toHaveBeenCalledWith({
      where: { id: 7n, tokenVersion: 2 },
      data: { tokenVersion: { increment: 1 } },
    });
  });

  // 절대값을 쓰면 두 요청이 겹쳤을 때 나중 것이 앞의 증가를 덮어쓴다.
  // 조건도 where 에 실어 한 문장으로 처리한다 — 읽고-쓰기 사이에 끼어들 틈을 두지 않는다.
  it('읽어서 더하지 않고 increment 로 올린다', async () => {
    const findUnique = jest.fn();
    const update = jest.fn().mockResolvedValue({});

    await createService(findUnique, undefined, update).logOut(CLAIMS);

    expect(findUnique).not.toHaveBeenCalled();
  });

  // 유저가 사라진 경우와 이미 무효가 된 토큰이 같은 P2025 로 온다.
  // 둘을 구분해 알려 주지 않는다 — 어느 쪽이든 답은 "이 토큰으로는 안 된다" 다.
  it('맞는 행이 없으면 401 이다 — 500 이 아니다', async () => {
    const update = jest.fn().mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('not found', {
        code: 'P2025',
        clientVersion: 'test',
      }),
    );

    await expect(
      createService(jest.fn(), undefined, update).logOut(CLAIMS),
    ).rejects.toMatchObject({
      code: ERROR_CODES.UNAUTHORIZED,
      status: HttpStatus.UNAUTHORIZED,
    });
  });

  it('그 밖의 오류는 그대로 올려보낸다', async () => {
    const failure = new Error('connection refused');
    const update = jest.fn().mockRejectedValue(failure);

    await expect(
      createService(jest.fn(), undefined, update).logOut(CLAIMS),
    ).rejects.toBe(failure);
  });
});

describe('AuthService.verifyAccessToken', () => {
  it('자기가 발급한 토큰을 검증한다', async () => {
    const findUnique = jest.fn().mockResolvedValue(storedUser());
    const service = createService(findUnique);

    const { accessToken } = await service.logIn({
      loginId: 'user07',
      password: PASSWORD,
    });

    await expect(service.verifyAccessToken(accessToken)).resolves.toEqual({
      sub: '7',
      tokenVersion: 0,
    });
  });

  // 만료를 제외한 나머지는 사유를 나누지 않는다 — 나누면 어디까지 맞았는지 알려주는 셈이다.
  it.each([
    ['형식이 아님', 'not-a-token'],
    [
      '다른 시크릿으로 서명',
      new JwtService({ secret: 'another-secret-at-least-32-characters!' }).sign(
        {
          sub: '7',
          tokenVersion: 0,
        },
      ),
    ],
    ['tokenVersion 이 없음', jwtForTests.sign({ sub: '7' })],
    [
      'sub 가 숫자 문자열이 아님',
      jwtForTests.sign({ sub: 'abc', tokenVersion: 0 }),
    ],
  ])('%s 이면 UNAUTHORIZED 401 이다', async (_label, token) => {
    await expect(
      createService(jest.fn()).verifyAccessToken(token),
    ).rejects.toMatchObject({
      code: ERROR_CODES.UNAUTHORIZED,
      status: HttpStatus.UNAUTHORIZED,
    });
  });

  /**
   * 만료만 사유를 나눈다 (S15P21A503-171).
   *
   * `exp` 는 토큰 페이로드에 평문으로 들어 있어 **토큰을 가진 사람이 이미 읽을 수 있다.**
   * 알려 줘도 새로 새는 정보가 없고, 프론트가 안내 문구를 나눠 쓴다.
   */
  it('만료된 토큰은 TOKEN_EXPIRED 다 — 상태는 똑같이 401', async () => {
    const expired = jwtForTests.sign(
      { sub: '7', tokenVersion: 0 },
      { expiresIn: '-1s' },
    );

    await expect(
      createService(jest.fn()).verifyAccessToken(expired),
    ).rejects.toMatchObject({
      code: ERROR_CODES.TOKEN_EXPIRED,
      status: HttpStatus.UNAUTHORIZED,
    });
  });
});

// ─────────────────────────────────────────────────────────────
// 인증 컨텍스트 (S15P21A503-171)
// ─────────────────────────────────────────────────────────────

describe('AuthService.authenticate', () => {
  /** 가드가 쓰는 조회가 돌려주는 모양. logIn 의 select 와 컬럼이 다르다. */
  function authRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 7n,
      nickname: '유저07',
      walletAddress: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
      role: 'USER',
      tokenVersion: 0,
      ...overrides,
    };
  }

  function tokenFor(tokenVersion: number, sub = '7'): string {
    return jwtForTests.sign({ sub, tokenVersion });
  }

  it('유효한 토큰이면 컨텍스트를 돌려준다', async () => {
    const findUnique = jest.fn().mockResolvedValue(authRow());

    await expect(
      createService(findUnique).authenticate(tokenFor(0)),
    ).resolves.toEqual({
      userId: '7',
      nickname: '유저07',
      walletAddress: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
      role: 'USER',
      tokenVersion: 0,
    });
  });

  // 토큰에 담지 않고 DB 에서 꺼내는 것이 요점이다 —
  // 담아 두면 닉네임을 바꿔도 만료(7일)까지 옛 값이 따라다닌다.
  it('컨텍스트를 토큰이 아니라 DB 에서 만든다', async () => {
    const findUnique = jest
      .fn()
      .mockResolvedValue(authRow({ nickname: '바뀐닉' }));

    const user = await createService(findUnique).authenticate(tokenFor(0));

    expect(user.nickname).toBe('바뀐닉');
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: 7n },
      select: {
        id: true,
        nickname: true,
        walletAddress: true,
        role: true,
        tokenVersion: true,
      },
    });
  });

  /**
   * **170 의 무효화가 실제로 작동하는 지점이다.**
   * 이 검사가 빠지면 로그아웃해도 옛 토큰이 계속 통과한다.
   */
  it('로그아웃으로 tokenVersion 이 어긋나면 TOKEN_EXPIRED 다', async () => {
    const findUnique = jest
      .fn()
      .mockResolvedValue(authRow({ tokenVersion: 1 }));

    await expect(
      createService(findUnique).authenticate(tokenFor(0)),
    ).rejects.toMatchObject({
      code: ERROR_CODES.TOKEN_EXPIRED,
      status: HttpStatus.UNAUTHORIZED,
    });
  });

  // 만료가 아니라 "이 토큰의 주인이 없다" 이므로 TOKEN_EXPIRED 가 아니다.
  it('유저가 사라졌으면 UNAUTHORIZED 다', async () => {
    const findUnique = jest.fn().mockResolvedValue(null);

    await expect(
      createService(findUnique).authenticate(tokenFor(0)),
    ).rejects.toMatchObject({
      code: ERROR_CODES.UNAUTHORIZED,
      status: HttpStatus.UNAUTHORIZED,
    });
  });

  // 토큰이 이미 틀렸으면 DB 를 볼 이유가 없다. 위조 토큰으로 조회를 유발할 수 없어야 한다.
  it('토큰이 유효하지 않으면 DB 를 조회하지 않는다', async () => {
    const findUnique = jest.fn();

    await expect(
      createService(findUnique).authenticate('not-a-token'),
    ).rejects.toMatchObject({ code: ERROR_CODES.UNAUTHORIZED });
    expect(findUnique).not.toHaveBeenCalled();
  });
});
