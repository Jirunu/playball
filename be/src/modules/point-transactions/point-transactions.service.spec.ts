import { HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { CHARGE_AMOUNT_MAX, CHARGE_AMOUNT_MIN } from '@app/shared';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import type { CreateChargeRequestDto } from './dto/create-charge.request.dto';
import { PointTransactionsService } from './point-transactions.service';

/**
 * 포인트 충전 서비스 (S15P21A503-174).
 *
 * Prisma 는 목이다. 여기서 보려는 것은 **무엇을 어떤 순서로 하는가**이고 그것은 DB 없이
 * 확인된다 — 특히 *원장 줄을 민팅보다 먼저 넣는가*는 호출 순서라서 실 DB 로는 오히려
 * 보기 어렵다. 실제 컬럼·UNIQUE·봉투까지는 `be/test/point-charge.e2e-spec.ts` 가 본다.
 */

const WALLET = `0x${'1c'.repeat(20)}`;
const TX_HASH = `0x${'a'.repeat(64)}`;

const USER: AuthenticatedUser = {
  userId: '7',
  nickname: '충전러',
  walletAddress: WALLET,
  role: 'USER',
  tokenVersion: 0,
};

function request(
  overrides: Partial<CreateChargeRequestDto> = {},
): CreateChargeRequestDto {
  return {
    paymentId: 'mock-pay-1',
    amount: '10000',
    paymentResult: 'SUCCESS',
    ...overrides,
  };
}

type Mocks = {
  service: PointTransactionsService;
  create: jest.Mock;
  update: jest.Mock;
  findFirst: jest.Mock;
  findMany: jest.Mock;
  /** `grantSoft` · `clawbackSoft` 의 원시 문장. 갱신 건수를 돌려준다 */
  executeRaw: jest.Mock;
  /** 한도 초과 진단이 읽는 오늘 사용량 합계 (S15P21A503-648) */
  aggregate: jest.Mock;
  /** 지금 트랜잭션 콜백 안인가. 원장 줄과 선지급이 한 트랜잭션인지 보는 데 쓴다 */
  inTransaction: { value: boolean };
};

/**
 * 이 서비스가 읽는 설정 키 셋.
 *
 * 한도 셋은 {@link PointTransactionsService} 가 `grantSoft` 에 **넘기기만** 하고 판정은
 * 원장 모듈이 한다(S15P21A503-356 · 648). 그래서 여기서 값을 바꿔도 목의 `$executeRaw`
 * 결과가 판정을 결정한다 — 한도 판정 자체는 `be/test/balance-ledger.integration-spec.ts` 와
 * `charge-soft-grant.e2e-spec.ts` 가 실 DB 로 본다.
 *
 * ⚠️ **키가 빠지면 `undefined` 가 흘러간다.** `softGrantLimits()` 가 금액 키를 `BigInt()`
 * 로 감싸므로 그 자리에서 `TypeError` 가 나고, 실패가 이 서비스의 관심사와 무관한 곳에서
 * 터진다. 서비스가 읽는 키가 늘면 여기도 늘려야 한다.
 */
function fakeConfig(remintAfterMinutes: number): ConfigService<Env, true> {
  const values: Record<string, number> = {
    CHARGE_REMINT_AFTER_MINUTES: remintAfterMinutes,
    SOFT_BALANCE_MAX_PER_USER: 100_000,
    SOFT_PENDING_MAX_COUNT: 5,
    DAILY_CHARGE_MAX_PER_USER: 100_000,
  };

  return {
    get: (key: string) => values[key],
  } as unknown as ConfigService<Env, true>;
}

function createService(remintAfterMinutes = 30): Mocks {
  const create = jest.fn(
    (args: { data: { status: string; failReason: string | null } }) =>
      Promise.resolve({
        id: 1n,
        status: args.data.status,
        failReason: args.data.failReason,
      }),
  );
  // 갱신 결과를 그대로 되비춘다 — 한도 초과 경로가 `update` 의 반환값을 응답으로 쓴다.
  const update = jest.fn((args: { data: Record<string, unknown> }) =>
    Promise.resolve({
      id: 1n,
      userId: 7n,
      status: (args.data.status as string | undefined) ?? 'PAID',
      failReason: (args.data.failReason as string | undefined) ?? null,
    }),
  );
  // 기본값은 "그런 줄 없음". 찾아야 하는 테스트가 각자 채운다.
  const findFirst = jest.fn().mockResolvedValue(null);
  const findMany = jest.fn().mockResolvedValue([]);
  // 기본값은 선지급 성공(한 줄 갱신). 한도 초과를 보려는 테스트가 0 으로 바꾼다.
  const executeRaw = jest.fn().mockResolvedValue(1);

  const inTransaction = { value: false };

  // 한도 초과 진단이 오늘 사용량을 되읽는다(S15P21A503-648). 이 서비스의 관심사는
  // **어느 한도였는지가 아니라 실패했을 때 줄을 어떻게 남기는가**라, 기본값은 "오늘 충전
  // 없음"으로 둔다 — 그러면 진단이 기존 두 한도 분기로 떨어져 옛 스펙의 기대가 유지된다.
  const aggregate = jest.fn().mockResolvedValue({ _sum: { amount: null } });

  const prisma = {
    pointTransaction: { create, update, findFirst, findMany, aggregate },
    // `clawbackSoft` 가 회수 뒤 초과분을 확인할 때 읽는다. 예약이 없는 상태를 기본으로 둔다.
    user: {
      findUniqueOrThrow: jest
        .fn()
        .mockResolvedValue({ softBalance: 0n, softReserved: 0n }),
    },
    bet: { findFirst: jest.fn().mockResolvedValue(null), update: jest.fn() },
    $executeRaw: executeRaw,
    // 실제 트랜잭션 경계는 실 DB 스펙이 본다. 여기서는 **같은 클라이언트로 콜백을 실행**해
    // 호출 순서와 "그때 트랜잭션 안이었는가" 를 관찰한다.
    $transaction: async (run: (tx: unknown) => unknown) => {
      inTransaction.value = true;
      try {
        return await run(prisma);
      } finally {
        inTransaction.value = false;
      }
    },
  } as unknown as PrismaService;

  return {
    service: new PointTransactionsService(
      prisma,
      fakeConfig(remintAfterMinutes),
    ),
    create,
    update,
    findFirst,
    findMany,
    executeRaw,
    aggregate,
    inTransaction,
  };
}

/**
 * 목이 받은 **첫 호출의 첫 인자**. `jest.Mock.mock.calls` 는 `any[][]` 라 그대로 파고들면
 * lint 의 `no-unsafe-member-access` 에 걸린다. 여기 한 번만 좁혀 둔다.
 */
function firstArg(mock: jest.Mock): { data: Record<string, string> } {
  const calls = mock.mock.calls as [{ data: Record<string, string> }][];
  const first = calls[0];
  if (first === undefined) throw new Error('목이 한 번도 불리지 않았다');
  return first[0];
}

/** P2002 를 진짜 Prisma 오류 모양으로 만든다. `instanceof` 로 거르므로 흉내로는 안 된다. */
function uniqueViolation(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target: ['paymentId'] },
  });
}

describe('PointTransactionsService.createCharge — 결제 성공', () => {
  it('줄을 PAID 로 만들고 direction 을 CHARGE 로 넣는다', async () => {
    const { service, create } = createService();

    await service.createCharge(USER, request());

    expect(create).toHaveBeenCalledWith({
      data: {
        userId: 7n,
        direction: 'CHARGE',
        amount: 10000n,
        // REQUESTED 로 두면 확정 핸들러가 예외 없이 조용히 건너뛰고 잔액이 영영 안 는다.
        status: 'PAID',
        paymentId: 'mock-pay-1',
        failReason: null,
      },
      select: { id: true, status: true, failReason: true },
    });
  });

  // 이 순서가 이 티켓의 설계다. 반대면 이미 나간 민팅을 되돌릴 수 없는 상태에서
  // UNIQUE 에 걸리는 경우가 생긴다.
  it('원장 줄 · 선지급 순으로 진행하고 거기서 끝난다', async () => {
    const { service, create, executeRaw } = createService();
    const order: string[] = [];

    create.mockImplementation(() => {
      order.push('insert');
      return Promise.resolve({ id: 1n, status: 'PAID', failReason: null });
    });
    executeRaw.mockImplementation(() => {
      order.push('grant');
      return Promise.resolve(1);
    });

    await service.createCharge(USER, request());

    // 🔴 S15P21A503-357: **'mint' 가 없다.** 전송은 `charge-mint.worker.ts` 가 폴링으로
    // 집어 간다. 이 목록에 전송이 다시 등장하면 요청 경로가 체인을 부르게 된 것이다.
    expect(order).toEqual(['insert', 'grant']);
  });

  // 🔴 S15P21A503-357 — 이 서비스는 체인 포트를 주입받지 않는다. 그 사실을 구조로만 두면
  // 누군가 다시 주입해도 스펙이 아무 말을 하지 않으므로, **식별 정보를 안 쓴다**를 관찰한다.
  it('민팅 식별 정보를 채우지 않는다 — 워커의 몫이다', async () => {
    const { service, create, update } = createService();

    await service.createCharge(USER, request());

    // 워커가 서명 후 한 UPDATE 로 넣는 네 칸이다. 요청 경로가 미리 채우면 그 줄은
    // "이미 서명했다" 로 보여 워커의 최초 전송 후보에서 빠진다 — 민팅이 영영 안 나간다.
    const identity = ['chainId', 'txHash', 'mintNonce', 'mintRawTx'];

    // INSERT 도, 이어지는 UPDATE 도 그 칸을 건드리지 않아야 한다. `update` 자체는
    // 불린다 — `grantSoft` 가 `softGranted` 를 적는다.
    const written = [
      Object.keys(firstArg(create).data),
      ...(update.mock.calls as [{ data: Record<string, unknown> }][]).map(
        (call) => Object.keys(call[0].data),
      ),
    ].flat();

    expect(written).not.toEqual(expect.arrayContaining(identity));
  });

  // 🔴 완료 기준 ①·불변식 I3 — 원장 줄과 Soft 지급이 한 트랜잭션이어야 한다.
  it('원장 줄과 선지급이 같은 트랜잭션 안에서 일어난다', async () => {
    const { service, create, executeRaw, inTransaction } = createService();
    const seen: boolean[] = [];

    create.mockImplementation(() => {
      seen.push(inTransaction.value);
      return Promise.resolve({ id: 1n, status: 'PAID', failReason: null });
    });
    executeRaw.mockImplementation(() => {
      seen.push(inTransaction.value);
      return Promise.resolve(1);
    });

    await service.createCharge(USER, request());

    // 갈라지면 원장 줄은 있는데 Soft 가 없거나(사용자 손해), Soft 는 있는데 출처 줄이
    // 없어(정본 없는 잔액) 불변식 I3 이 깨진다.
    expect(seen).toEqual([true, true]);
  });

  it('체인 좌표 중 logIndex·blockNumber 는 채우지 않는다 — 인덱서 영역이다', async () => {
    const { service, create } = createService();

    await service.createCharge(USER, request());

    // 그 좌표를 적는 행위가 확정 핸들러의 "이미 반영했다" 표시라서, API 가 미리 채우면
    // 멱등 가드가 오작동한다.
    expect(Object.keys(firstArg(create).data)).not.toContain('logIndex');
    expect(Object.keys(firstArg(create).data)).not.toContain('blockNumber');
  });

  it('응답에 잔액이 없고 체인 좌표가 비어 있다', async () => {
    const { service } = createService();

    const response = await service.createCharge(USER, request());

    // 잔액 정본은 `GET /users/{userId}/balance` 하나다(정책 §7-2). 좌표는 전송을 기다리지 않아
    // 아직 존재하지 않는다.
    expect(response).toEqual({
      id: '1',
      status: 'PAID',
      amount: '10000',
      chainId: null,
      txHash: null,
      failReason: null,
    });
  });
});

/**
 * 선지급 한도 (S15P21A503-356, 정책 §5-3).
 *
 * 판정은 원장 모듈의 조건부 갱신 한 문장이 한다. 여기서 보는 것은 **거절됐을 때 이 서비스가
 * 무엇을 하는가** — 롤백하지 않고 `FAILED` 로 남기며 민팅을 보내지 않는가다.
 */
describe('PointTransactionsService.createCharge — 선지급 한도 초과', () => {
  it('줄을 FAILED 로 남기고 민팅을 보내지 않는다', async () => {
    const { service, executeRaw, update } = createService();
    executeRaw.mockResolvedValue(0); // 조건부 갱신이 아무 줄도 못 바꿨다 = 한도 초과

    const response = await service.createCharge(USER, request());

    // 체인에 토큰을 만들어 놓고 DB 에는 안 준 상태가 되면 그 토큰은 아무 원장 줄도
    // 가리키지 않는 유령이 된다.
    expect(response.status).toBe('FAILED');
    expect(firstArg(update).data.status).toBe('FAILED');
  });

  // 🔴 운영이 환불 대상을 찾는 질의가 `LIKE 'REFUND_REQUIRED:%'` 다(정책 §5-2).
  // 접두사가 아니면 그 줄은 영원히 발견되지 않는다.
  it('실패 사유가 REFUND_REQUIRED: 로 시작한다', async () => {
    const { service, executeRaw } = createService();
    executeRaw.mockResolvedValue(0);

    const response = await service.createCharge(USER, request());

    expect(response.failReason).toMatch(/^REFUND_REQUIRED: /);
    // 어느 한도였는지도 남아야 한다 — 총액 초과와 건수 초과의 처방이 다르다.
    // 목의 Soft 총액이 0 이라 원장 모듈은 건수 쪽으로 진단한다(둘 중 하나를 고르는
    // 판정은 `balance-ledger.integration-spec.ts` 가 실 DB 로 본다).
    expect(response.failReason).toContain('SOFT_PENDING_LIMIT_EXCEEDED');
  });

  /**
   * 🔴 **일일 한도만 문구가 달라야 한다** (S15P21A503-648).
   *
   * 앞의 두 한도는 민팅이 확정되면 풀리지만 일일 한도는 자정까지 유지된다. 세 사유를 같은
   * 문구로 묶으면 사용자가 *"조금 기다리면 된다"* 는 **틀린 기대**를 갖는다. 사유 코드는
   * 운영용이고 화면에 보이는 것은 이 꼬리말이라, 여기가 그 구별이 남는 유일한 자리다.
   *
   * 오늘 사용량을 한도 이상으로 돌려주면 원장 모듈의 진단이 일일 쪽으로 떨어진다 —
   * 어느 쪽으로 떨어지는지 자체는 `balance-ledger.integration-spec.ts` 가 실 DB 로 본다.
   */
  it('일일 한도에 걸리면 사유와 문구가 다른 두 한도와 구별된다', async () => {
    const { service, executeRaw, aggregate } = createService();
    executeRaw.mockResolvedValue(0);
    // fakeConfig 의 DAILY_CHARGE_MAX_PER_USER 가 100_000 이다.
    aggregate.mockResolvedValue({ _sum: { amount: 100_000n } });

    const response = await service.createCharge(USER, request());

    expect(response.failReason).toMatch(/^REFUND_REQUIRED: /);
    expect(response.failReason).toContain('DAILY_CHARGE_LIMIT_EXCEEDED');
    expect(response.failReason).toContain('일일 충전 한도를 초과했습니다.');
    expect(response.failReason).not.toContain('선지급 한도');
  });

  // 롤백하면 원장 줄까지 사라져 "결제는 승인됐는데 아무 기록이 없는" 상태가 된다.
  it('원장 줄을 되감지 않는다 — INSERT 한 줄을 UPDATE 로 바꾼다', async () => {
    const { service, create, executeRaw, update } = createService();
    executeRaw.mockResolvedValue(0);

    await service.createCharge(USER, request());

    expect(create).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 1n } }),
    );
  });
});

describe('PointTransactionsService.createCharge — 결제 거절', () => {
  it('줄을 FAILED 로 남기고 민팅을 보내지 않는다 — 완료 기준', async () => {
    const { service, create } = createService();

    const response = await service.createCharge(
      USER,
      request({ paymentResult: 'REJECTED', failReason: '카드 한도 초과' }),
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          failReason: '카드 한도 초과',
        }) as object,
      }),
    );
    expect(response).toMatchObject({
      status: 'FAILED',
      failReason: '카드 한도 초과',
      chainId: null,
      txHash: null,
    });
  });

  it('사유를 안 보내면 기본 문구를 넣는다', async () => {
    const { service } = createService();

    const response = await service.createCharge(
      USER,
      request({ paymentResult: 'REJECTED' }),
    );

    // 빈 칸으로 두면 "왜 실패했나" 가 아무 데도 안 남는다.
    expect(response.failReason).toBe('모킹 결제가 거절되었습니다.');
  });
});

describe('PointTransactionsService.createCharge — 중복 결제', () => {
  it('같은 paymentId 면 409 이고 민팅을 보내지 않는다 — 완료 기준', async () => {
    const { service, create } = createService();
    create.mockRejectedValue(uniqueViolation());

    await expect(service.createCharge(USER, request())).rejects.toMatchObject({
      code: ERROR_CODES.CHARGE_PAYMENT_DUPLICATED,
      status: HttpStatus.CONFLICT,
    });
  });

  it('P2002 가 아닌 DB 오류는 그대로 올린다', async () => {
    const { service, create } = createService();
    create.mockRejectedValue(new Error('연결 실패'));

    const error = await service
      .createCharge(USER, request())
      .catch((cause: unknown) => cause);

    // 무엇이든 409 로 뭉개면 진짜 장애가 "중복 결제" 로 보고된다.
    expect(error).not.toBeInstanceOf(AppException);
    expect(error).toMatchObject({ message: '연결 실패' });
  });
});

/**
 * 민팅 전송 실패 (S15P21A503-356 이후).
 *
 * 🔴 **전송 실패는 더 이상 응답으로 나가지 않는다.** 전송을 기다리지 않으므로 실패를
 * 알게 되는 시점에 응답은 이미 나갔다. 그래서 여기서 보는 것은 전부 **원장에 남는 것**이다.
 */
describe('PointTransactionsService.getCharge', () => {
  const CREATED_AT = new Date('2026-09-04T08:41:12.482Z');

  function row(overrides: Record<string, unknown> = {}) {
    return {
      id: 42n,
      status: 'PAID',
      amount: 10000n,
      createdAt: CREATED_AT,
      chainId: 31337,
      txHash: TX_HASH,
      failReason: null,
      ...overrides,
    };
  }

  it('소유자·방향까지 where 로 좁혀서 한 번에 찾는다', async () => {
    const { service, findFirst } = createService();
    findFirst.mockResolvedValue(row());

    await service.getCharge(USER, 42n);

    // 소유자 검사를 조회 뒤 분기로 하면 "없는 줄" 과 "남의 줄" 이 갈라져 404/403 이
    // 나뉘고, 그 차이가 남의 결제 존재 여부를 알려준다. where 에 함께 넣어 구분이
    // 애초에 생기지 않게 한다.
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 42n, userId: 7n, direction: 'CHARGE' },
      }),
    );
  });

  it.each(['PAID', 'COMPLETED', 'FAILED'])(
    '%s 를 저장값 그대로 돌려준다',
    async (status) => {
      const { service, findFirst } = createService();
      findFirst.mockResolvedValue(row({ status }));

      // 조회 시점 판정을 하지 않는 것이 이 API 의 계약이다 — 화면이 보는 상태와
      // 원장이 가진 상태가 갈라지면 안 된다(S15P21A503-289).
      await expect(service.getCharge(USER, 42n)).resolves.toMatchObject({
        status,
      });
    },
  );

  it('BigInt 를 문자열로, 시각을 ISO 8601 로 옮긴다', async () => {
    const { service, findFirst } = createService();
    findFirst.mockResolvedValue(row());

    await expect(service.getCharge(USER, 42n)).resolves.toEqual({
      id: '42',
      status: 'PAID',
      amount: '10000',
      createdAt: '2026-09-04T08:41:12.482Z',
      chainId: 31337,
      txHash: TX_HASH,
      failReason: null,
    });
  });

  it('🔴 txHash 가 NULL 인 줄도 그대로 돌려준다', async () => {
    const { service, findFirst } = createService();
    findFirst.mockResolvedValue(row({ chainId: null, txHash: null }));

    // NULL 은 "안 보냈다" 가 아니라 "보냈는지 모른다" 다. 숨기거나 빈 문자열로 바꾸면
    // 복구가 필요한 줄과 정상 대기 줄을 구분할 수 없게 된다(S15P21A503-174).
    await expect(service.getCharge(USER, 42n)).resolves.toMatchObject({
      status: 'PAID',
      chainId: null,
      txHash: null,
    });
  });

  it('FAILED 줄은 사유를 함께 돌려준다', async () => {
    const { service, findFirst } = createService();
    findFirst.mockResolvedValue(
      row({
        status: 'FAILED',
        chainId: null,
        txHash: null,
        failReason: '카드 한도 초과',
      }),
    );

    await expect(service.getCharge(USER, 42n)).resolves.toMatchObject({
      status: 'FAILED',
      failReason: '카드 한도 초과',
    });
  });

  it('짝이 없으면 404 다 — 남의 줄도 없는 줄도 똑같이', async () => {
    const { service } = createService();

    // findFirst 기본값이 null 이다. where 가 소유자·방향을 이미 걸렀으므로 서비스는
    // "왜 없는지" 를 알지 못하고, 그래서 응답이 갈라질 수 없다.
    await expect(service.getCharge(USER, 999n)).rejects.toMatchObject({
      code: ERROR_CODES.NOT_FOUND,
      status: HttpStatus.NOT_FOUND,
    });
  });
});

describe('PointTransactionsService.getCharge — id 범위', () => {
  it('int64 를 넘는 id 는 조회 없이 404 다', async () => {
    const { service, findFirst } = createService();

    await expect(
      service.getCharge(USER, 99999999999999999999n),
    ).rejects.toMatchObject({
      code: ERROR_CODES.NOT_FOUND,
      status: HttpStatus.NOT_FOUND,
    });

    // DB 까지 가면 BIGINT 범위 초과로 드라이버가 던지고 500 이 나간다.
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('경계값(int64 최댓값)은 정상 조회한다', async () => {
    const { service, findFirst } = createService();

    // 경계에서 한 칸 어긋나면 실재할 수 있는 줄이 영영 404 가 된다.
    await expect(
      service.getCharge(USER, 9223372036854775807n),
    ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });

    expect(findFirst).toHaveBeenCalled();
  });
});

describe('PointTransactionsService.createCharge — amount 범위', () => {
  it('BIGINT 를 넘는 금액은 400 이고 원장 줄을 만들지 않는다', async () => {
    const { service, create } = createService();

    await expect(
      service.createCharge(USER, request({ amount: '99999999999999999999' })),
    ).rejects.toMatchObject({
      code: ERROR_CODES.VALIDATION_FAILED,
      status: HttpStatus.BAD_REQUEST,
    });

    // INSERT 까지 가면 컬럼 범위 초과로 드라이버가 던지고 500 이 나간다.
    expect(create).not.toHaveBeenCalled();
  });

  /**
   * ⚠️ **이 스펙은 S15P21A503-660 에서 기대가 뒤집혔다.**
   *
   * 660 이전에는 업무 상한이 없어서 `BIGINT` 최댓값이 정상 접수됐다. 이제 건당 상한
   * (`CHARGE_AMOUNT_MAX`)이 생겨 그 값은 거절된다 — **`MAX_BIGINT` 가드가 죽은 것이 아니라
   * 더 좁은 검사가 뒤이어 걸리는 것이다.** 가드 자체의 동작은 그대로다(위 스펙).
   */
  it('BIGINT 최댓값은 이제 건당 상한에 걸린다', async () => {
    const { service, create } = createService();

    await expect(
      service.createCharge(USER, request({ amount: '9223372036854775807' })),
    ).rejects.toMatchObject({
      code: ERROR_CODES.VALIDATION_FAILED,
      status: HttpStatus.BAD_REQUEST,
    });

    expect(create).not.toHaveBeenCalled();
  });
});

/**
 * 건당 금액 상·하한 (S15P21A503-660).
 *
 * 🔴 **원장 줄을 만들기 전에 끊는다.** 접수한 뒤 누적 한도에서 떨어지면 결과가
 * `FAILED` + `REFUND_REQUIRED:`(사람이 환불해야 하는 표식)로 남는다 — 입력값 실수 때문에
 * 운영 업무가 생기는 것을 막는 것이 이 검사의 목적이다.
 *
 * 값은 `@app/shared` 한 벌이다. 화면과 서버가 같은 파일을 보므로 여기서도 상수를 import 해
 * 쓴다 — 숫자를 다시 적으면 그 순간 두 벌이 된다.
 */
describe('PointTransactionsService.createCharge — 건당 금액 상·하한', () => {
  const MIN = BigInt(CHARGE_AMOUNT_MIN);
  const MAX = BigInt(CHARGE_AMOUNT_MAX);

  it('하한 미만은 400 이고 원장 줄을 만들지 않는다', async () => {
    const { service, create } = createService();

    await expect(
      service.createCharge(USER, request({ amount: (MIN - 1n).toString() })),
    ).rejects.toMatchObject({
      code: ERROR_CODES.VALIDATION_FAILED,
      status: HttpStatus.BAD_REQUEST,
    });

    expect(create).not.toHaveBeenCalled();
  });

  it('상한 초과는 400 이고 원장 줄을 만들지 않는다', async () => {
    const { service, create } = createService();

    await expect(
      service.createCharge(USER, request({ amount: (MAX + 1n).toString() })),
    ).rejects.toMatchObject({
      code: ERROR_CODES.VALIDATION_FAILED,
      status: HttpStatus.BAD_REQUEST,
    });

    expect(create).not.toHaveBeenCalled();
  });

  // 경계에서 한 칸 어긋나면 실제로 허용해야 하는 금액이 영영 거절된다.
  it('하한·상한 경계값은 통과한다', async () => {
    for (const amount of [MIN, MAX]) {
      const { service } = createService();

      const response = await service.createCharge(
        USER,
        request({ amount: amount.toString() }),
      );

      expect(response.status).toBe('PAID');
    }
  });

  /**
   * 🔴 거절 경로도 막는다. `REJECTED` 는 원장 줄을 `FAILED` 로 **바로 넣는데**, 범위 밖
   * 금액이 그 줄에 적히면 나중에 금액으로 조회·집계할 때 말이 안 되는 값이 섞인다.
   */
  it('결제 거절 요청도 범위 밖이면 400 이다', async () => {
    const { service, create } = createService();

    await expect(
      service.createCharge(
        USER,
        request({ amount: '1', paymentResult: 'REJECTED' }),
      ),
    ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_FAILED });

    expect(create).not.toHaveBeenCalled();
  });

  it('어느 필드가 틀렸는지 details 로 알린다', async () => {
    const { service } = createService();

    await expect(
      service.createCharge(USER, request({ amount: '1' })),
    ).rejects.toMatchObject({
      details: [{ field: 'amount', reasons: expect.any(Array) as string[] }],
    });
  });
});
