import { HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Wallet } from 'ethers';
import type { Env } from '../../common/config/env.schema';
import { ERROR_CODES } from '../../common/errors/codes';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthService } from './auth.service';
import type { SignUpRequestDto } from './dto/sign-up.request.dto';
import { computeChallengeMac, issueWalletChallenge } from './wallet-challenge';

const SECRET = 'test-wallet-challenge-secret-at-least-32-chars';

// PrismaService·ConfigService 를 통째로 만들지 않고 이 서비스가 쓰는 갈래만 목으로 세운다.
// 실제 DB 를 붙이는 검증은 결과 문서의 수동 호출로 한다.
function createService(findUnique: jest.Mock, create?: jest.Mock): AuthService {
  const prisma = {
    user: { findUnique, create: create ?? jest.fn() },
  } as unknown as PrismaService;
  const config = {
    get: jest.fn().mockReturnValue(SECRET),
  } as unknown as ConfigService<Env, true>;

  return new AuthService(prisma, config);
}

describe('AuthService.isAvailable', () => {
  it('같은 아이디를 쓰는 사람이 없으면 사용 가능하다', async () => {
    const findUnique = jest.fn().mockResolvedValue(null);

    await expect(
      createService(findUnique).isAvailable('loginId', 'nobody'),
    ).resolves.toBe(true);
    expect(findUnique).toHaveBeenCalledWith({
      where: { loginId: 'nobody' },
      select: { id: true },
    });
  });

  it('같은 아이디를 쓰는 사람이 있으면 사용 불가다', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 1n });

    await expect(
      createService(findUnique).isAvailable('loginId', 'admin'),
    ).resolves.toBe(false);
  });

  it('닉네임도 같은 방식으로 판정한다', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 1n });

    await expect(
      createService(findUnique).isAvailable('nickname', '관리자'),
    ).resolves.toBe(false);
    expect(findUnique).toHaveBeenCalledWith({
      where: { nickname: '관리자' },
      select: { id: true },
    });
  });

  // 소문자로 바꿔 비교하면 "이미 사용 중" 이라고 답해 놓고 가입은 성공하는 불일치가 생긴다.
  // Postgres 의 UNIQUE 가 대소문자를 구분하므로 여기서도 원본 그대로 넘겨야 한다.
  it('값을 정규화하지 않고 그대로 조회한다', async () => {
    const findUnique = jest.fn().mockResolvedValue(null);

    await createService(findUnique).isAvailable('loginId', '  Admin  ');

    expect(findUnique).toHaveBeenCalledWith({
      where: { loginId: '  Admin  ' },
      select: { id: true },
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
