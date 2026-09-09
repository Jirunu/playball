import { HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  AdminTxError,
  type AdminTxFailure,
  type AdminTxPort,
  type SentTx,
} from '../../clients/chain/admin-tx.port';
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

/**
 * 전송 포트의 테스트 더블.
 *
 * `MockAdminTxAdapter` 를 가져다 쓰지 않는다 — `.dependency-cruiser.cjs` 의
 * `ports-only-no-adapter-import` 가 `modules/` 에서 어댑터 구현체를 import 하는 것을 막는다.
 * 여기서 필요한 것은 **무엇을 어떤 인자로 불렀나**와 **실패했을 때 어떻게 되나** 둘뿐이다.
 */
class FakeAdminTx implements AdminTxPort {
  readonly calls: { to: string; amount: bigint }[] = [];

  private nextFailure: AdminTxFailure | null = null;
  private nextDetail: string | undefined = undefined;

  failNext(failure: AdminTxFailure, detail?: string): void {
    this.nextFailure = failure;
    this.nextDetail = detail;
  }

  mint(to: string, amount: bigint): Promise<SentTx> {
    const failure = this.nextFailure;
    const detail = this.nextDetail;
    this.nextFailure = null;
    this.nextDetail = undefined;
    if (failure !== null) {
      return Promise.reject(new AdminTxError(failure, detail));
    }

    this.calls.push({ to, amount });
    return Promise.resolve({ chainId: 31337, txHash: TX_HASH, nonce: 0 });
  }

  createEvent(): Promise<SentTx> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  settle(): Promise<SentTx> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  cancel(): Promise<SentTx> {
    throw new Error('이 스펙은 부르지 않는다');
  }
}

type Mocks = {
  service: PointTransactionsService;
  adminTx: FakeAdminTx;
  create: jest.Mock;
  update: jest.Mock;
  findFirst: jest.Mock;
  findMany: jest.Mock;
  /** `grantSoft` · `clawbackSoft` 의 원시 문장. 갱신 건수를 돌려준다 */
  executeRaw: jest.Mock;
  /** 지금 트랜잭션 콜백 안인가. 원장 줄과 선지급이 한 트랜잭션인지 보는 데 쓴다 */
  inTransaction: { value: boolean };
};

/**
 * 이 서비스가 읽는 설정 키 셋.
 *
 * 한도 둘은 {@link PointTransactionsService} 가 `grantSoft` 에 **넘기기만** 하고 판정은
 * 원장 모듈이 한다(S15P21A503-356). 그래서 여기서 값을 바꿔도 목의 `$executeRaw` 결과가
 * 판정을 결정한다 — 한도 판정 자체는 `be/test/balance-ledger.integration-spec.ts` 와
 * `charge-soft-grant.e2e-spec.ts` 가 실 DB 로 본다.
 */
function fakeConfig(remintAfterMinutes: number): ConfigService<Env, true> {
  const values: Record<string, number> = {
    CHARGE_REMINT_AFTER_MINUTES: remintAfterMinutes,
    SOFT_BALANCE_MAX_PER_USER: 100_000,
    SOFT_PENDING_MAX_COUNT: 5,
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

  const prisma = {
    pointTransaction: { create, update, findFirst, findMany },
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
  const adminTx = new FakeAdminTx();

  return {
    service: new PointTransactionsService(
      prisma,
      adminTx,
      fakeConfig(remintAfterMinutes),
    ),
    adminTx,
    create,
    update,
    findFirst,
    findMany,
    executeRaw,
    inTransaction,
  };
}

/**
 * 응답 뒤에 시작한 민팅 전송이 끝나기를 기다린다.
 *
 * {@link PointTransactionsService.createCharge} 가 전송을 기다리지 않으므로
 * (S15P21A503-356 완료 기준 ①), 전송의 뒷정리를 보려면 이 시점을 잡아야 한다.
 */
async function settle(service: PointTransactionsService): Promise<void> {
  await service.whenMintSendsSettled();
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

  it('바인딩 지갑으로, 요청 금액 그대로 민팅을 보낸다', async () => {
    const { service, adminTx } = createService();

    await service.createCharge(USER, request({ amount: '25000' }));
    await settle(service);

    // 확정 핸들러가 (userId, CHARGE, PAID, amount) 로 짝을 찾는다.
    // 수수료·반올림으로 1이라도 달라지면 그 줄에 민팅이 붙지 않는다.
    expect(adminTx.calls).toEqual([{ to: WALLET, amount: 25000n }]);
  });

  // 이 순서가 이 티켓의 설계다. 반대면 이미 나간 민팅을 되돌릴 수 없는 상태에서
  // UNIQUE 에 걸리는 경우가 생긴다.
  it('원장 줄 · 선지급 · 민팅 순으로 진행한다', async () => {
    const { service, adminTx, create, executeRaw } = createService();
    const order: string[] = [];

    create.mockImplementation(() => {
      order.push('insert');
      return Promise.resolve({ id: 1n, status: 'PAID', failReason: null });
    });
    executeRaw.mockImplementation(() => {
      order.push('grant');
      return Promise.resolve(1);
    });
    jest.spyOn(adminTx, 'mint').mockImplementation(() => {
      order.push('mint');
      return Promise.resolve({ chainId: 31337, txHash: TX_HASH, nonce: 0 });
    });

    await service.createCharge(USER, request());
    await settle(service);

    expect(order).toEqual(['insert', 'grant', 'mint']);
  });

  // 🔴 완료 기준 ① — 이것이 선지급의 존재 이유다. 기다리면 실제 체인에서 사용자가
  // 블록 시간만큼 빈 화면을 본다.
  it('민팅 전송을 기다리지 않고 응답한다', async () => {
    const { service, adminTx } = createService();
    let released = (): void => {};
    jest.spyOn(adminTx, 'mint').mockImplementation(
      () =>
        new Promise((resolve) => {
          released = () =>
            resolve({ chainId: 31337, txHash: TX_HASH, nonce: 0 });
        }),
    );

    // 전송이 아직 끝나지 않았는데도 응답이 돌아온다.
    const response = await service.createCharge(USER, request());
    expect(response.status).toBe('PAID');

    released();
    await settle(service);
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
    await settle(service);

    // 갈라지면 원장 줄은 있는데 Soft 가 없거나(사용자 손해), Soft 는 있는데 출처 줄이
    // 없어(정본 없는 잔액) 불변식 I3 이 깨진다.
    expect(seen).toEqual([true, true]);
  });

  it('전송한 트랜잭션 해시를 원장에 남긴다 — 완료 기준', async () => {
    const { service, update } = createService();

    await service.createCharge(USER, request());
    await settle(service);

    expect(update).toHaveBeenCalledWith({
      where: { id: 1n },
      data: { chainId: 31337, txHash: TX_HASH },
    });
  });

  it('체인 좌표 중 logIndex·blockNumber 는 채우지 않는다 — 인덱서 영역이다', async () => {
    const { service, create } = createService();

    await service.createCharge(USER, request());
    await settle(service);

    // 그 좌표를 적는 행위가 확정 핸들러의 "이미 반영했다" 표시라서, API 가 미리 채우면
    // 멱등 가드가 오작동한다.
    expect(Object.keys(firstArg(create).data)).not.toContain('logIndex');
    expect(Object.keys(firstArg(create).data)).not.toContain('blockNumber');
  });

  it('응답에 잔액이 없고 체인 좌표가 비어 있다', async () => {
    const { service } = createService();

    const response = await service.createCharge(USER, request());
    await settle(service);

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

  it('해시 기록에 실패해도 응답은 이미 성공으로 나갔다', async () => {
    const { service, update } = createService();
    // 해시 기록만 실패시킨다. `update` 는 선지급(`softGranted`)에도 쓰이므로 통째로
    // 거절하면 트랜잭션이 되감겨 다른 것을 보는 스펙이 된다.
    update.mockImplementation((args: { data: Record<string, unknown> }) =>
      args.data.txHash === undefined
        ? Promise.resolve({ id: 1n })
        : Promise.reject(new Error('DB 커넥션 끊김')),
    );

    // 이 시점에 민팅은 이미 나갔다. 실패로 알리면 사용자가 다시 결제한다.
    const response = await service.createCharge(USER, request());
    await settle(service);

    expect(response.status).toBe('PAID');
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
    const { service, adminTx, executeRaw, update } = createService();
    executeRaw.mockResolvedValue(0); // 조건부 갱신이 아무 줄도 못 바꿨다 = 한도 초과

    const response = await service.createCharge(USER, request());
    await settle(service);

    // 체인에 토큰을 만들어 놓고 DB 에는 안 준 상태가 되면 그 토큰은 아무 원장 줄도
    // 가리키지 않는 유령이 된다.
    expect(adminTx.calls).toHaveLength(0);
    expect(response.status).toBe('FAILED');
    expect(firstArg(update).data.status).toBe('FAILED');
  });

  // 🔴 운영이 환불 대상을 찾는 질의가 `LIKE 'REFUND_REQUIRED:%'` 다(정책 §5-2).
  // 접두사가 아니면 그 줄은 영원히 발견되지 않는다.
  it('실패 사유가 REFUND_REQUIRED: 로 시작한다', async () => {
    const { service, executeRaw } = createService();
    executeRaw.mockResolvedValue(0);

    const response = await service.createCharge(USER, request());
    await settle(service);

    expect(response.failReason).toMatch(/^REFUND_REQUIRED: /);
    // 어느 한도였는지도 남아야 한다 — 총액 초과와 건수 초과의 처방이 다르다.
    // 목의 Soft 총액이 0 이라 원장 모듈은 건수 쪽으로 진단한다(둘 중 하나를 고르는
    // 판정은 `balance-ledger.integration-spec.ts` 가 실 DB 로 본다).
    expect(response.failReason).toContain('SOFT_PENDING_LIMIT_EXCEEDED');
  });

  // 롤백하면 원장 줄까지 사라져 "결제는 승인됐는데 아무 기록이 없는" 상태가 된다.
  it('원장 줄을 되감지 않는다 — INSERT 한 줄을 UPDATE 로 바꾼다', async () => {
    const { service, create, executeRaw, update } = createService();
    executeRaw.mockResolvedValue(0);

    await service.createCharge(USER, request());
    await settle(service);

    expect(create).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 1n } }),
    );
  });
});

describe('PointTransactionsService.createCharge — 결제 거절', () => {
  it('줄을 FAILED 로 남기고 민팅을 보내지 않는다 — 완료 기준', async () => {
    const { service, adminTx, create } = createService();

    const response = await service.createCharge(
      USER,
      request({ paymentResult: 'REJECTED', failReason: '카드 한도 초과' }),
    );

    expect(adminTx.calls).toHaveLength(0);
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
    const { service, adminTx, create } = createService();
    create.mockRejectedValue(uniqueViolation());

    await expect(service.createCharge(USER, request())).rejects.toMatchObject({
      code: ERROR_CODES.CHARGE_PAYMENT_DUPLICATED,
      status: HttpStatus.CONFLICT,
    });

    expect(adminTx.calls).toHaveLength(0);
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
describe('PointTransactionsService.createCharge — 민팅 전송 실패', () => {
  it.each<AdminTxFailure>(['REVERTED', 'INSUFFICIENT_GAS_FUNDS'])(
    '%s 는 브로드캐스트 전이라 줄을 FAILED 로 확정하고 Soft 를 회수한다',
    async (failure) => {
      const { service, adminTx, update, executeRaw } = createService();
      adminTx.failNext(failure, '민터가 아닙니다');

      // 응답은 성공이다 — 선지급은 실제로 됐고, 전송은 그 뒤에 실패했다.
      const response = await service.createCharge(USER, request());
      expect(response.status).toBe('PAID');

      await settle(service);

      const failing = update.mock.calls.find(
        (call) =>
          (call as [{ data: Record<string, unknown> }])[0].data.status ===
          'FAILED',
      ) as [{ data: Record<string, string> }] | undefined;

      // 결제는 승인됐는데 포인트를 주지 못한 경우다 — 사람이 환불해야 한다.
      expect(failing?.[0].data.failReason).toMatch(/^REFUND_REQUIRED: /);
      expect(failing?.[0].data.failReason).toContain('민터가 아닙니다');

      // 회수하지 않으면 FAILED 인데 Soft 가 남아 불변식 I3 이 깨진다 —
      // 사용자는 결제도 실패했는데 베팅 가능액이 부풀어 있다.
      // 첫 문장은 선지급, 그 뒤가 `clawbackSoft` 의 회수다.
      expect(executeRaw.mock.calls.length).toBeGreaterThan(1);
    },
  );

  it.each<AdminTxFailure>(['CHAIN_UNREACHABLE', 'NONCE_CONFLICT'])(
    '%s 는 갔는지 모르므로 줄과 Soft 를 그대로 둔다',
    async (failure) => {
      const { service, adminTx, update, executeRaw } = createService();
      adminTx.failNext(failure);

      await service.createCharge(USER, request());
      await settle(service);

      // FAILED 로 바꿨는데 실제로 민팅이 성사되면 확정 핸들러가 짝을 못 찾아
      // 결제는 됐는데 포인트가 없는 상태가 조용히 남는다.
      const changedStatus = update.mock.calls.some(
        (call) =>
          (call as [{ data: Record<string, unknown> }])[0].data.status !==
          undefined,
      );
      expect(changedStatus).toBe(false);

      // Soft 도 걷지 않는다. 걷으면 늦게 성공한 충전이 잔액 없이 확정된다.
      expect(executeRaw).toHaveBeenCalledTimes(1); // 선지급 한 번뿐
    },
  );

  it('긴 revert 사유를 255자로 자른다', async () => {
    const { service, adminTx, update } = createService();
    adminTx.failNext('REVERTED', 'x'.repeat(400));

    await service.createCharge(USER, request());
    await settle(service);

    const failing = update.mock.calls.find(
      (call) =>
        (call as [{ data: Record<string, unknown> }])[0].data.status ===
        'FAILED',
    ) as [{ data: Record<string, string> }] | undefined;

    // 자르지 않으면 컬럼 폭 초과로 UPDATE 가 던진다.
    expect(failing?.[0].data.failReason).toHaveLength(255);
  });

  it('실패 처리가 실패해도 요청은 이미 성공으로 끝났다', async () => {
    const { service, adminTx, update } = createService();
    adminTx.failNext('REVERTED');

    const response = await service.createCharge(USER, request());
    update.mockRejectedValue(new Error('DB 커넥션 끊김'));

    // 떠 있는 프로미스가 던지면 프로세스가 죽는다. 삼키는 것이 정답이고,
    // 남는 것은 `PAID` + `txHash` NULL 이라 복구 루틴이 다시 집는다.
    await expect(settle(service)).resolves.toBeUndefined();
    expect(response.status).toBe('PAID');
  });
});

/**
 * 충전 건 단건 조회 (S15P21A503-277).
 *
 * 화면이 "충전 완료" 를 말할 수 있는 근거가 이 응답 하나다. 그래서 여기서 보는 것은
 * **원장에 있는 것을 그대로 옮기는가**와 **남의 줄을 못 읽게 막는가** 둘이다.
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
    const { service, create, adminTx } = createService();

    await expect(
      service.createCharge(USER, request({ amount: '99999999999999999999' })),
    ).rejects.toMatchObject({
      code: ERROR_CODES.VALIDATION_FAILED,
      status: HttpStatus.BAD_REQUEST,
    });

    // INSERT 까지 가면 컬럼 범위 초과로 드라이버가 던지고 500 이 나간다.
    expect(create).not.toHaveBeenCalled();
    // 원장 줄이 없으니 민팅도 없어야 한다 — 순서상 당연하지만 뒤집히면 담보 없는 포인트가 된다.
    expect(adminTx.calls).toHaveLength(0);
  });

  it('경계값(BIGINT 최댓값)은 정상 처리한다', async () => {
    const { service, adminTx } = createService();

    // 경계에서 한 칸 어긋나면 실재 가능한 금액이 영영 거절된다.
    const response = await service.createCharge(
      USER,
      request({ amount: '9223372036854775807' }),
    );

    expect(response.status).toBe('PAID');
    expect(adminTx.calls).toEqual([
      { to: WALLET, amount: 9223372036854775807n },
    ]);
  });
});

/**
 * 미전송 충전 재민팅 복구.
 *
 * 보는 것은 **누구를 후보로 집는가**와 **실패를 어떻게 남기는가** 둘이다. 후보 조건이 한
 * 칸이라도 넓어지면 아직 채굴 중인 트랜잭션에 민팅을 겹쳐 보내 이중 지급이 난다.
 */
describe('PointTransactionsService.recoverUnsentCharges', () => {
  const NOW = new Date('2026-09-07T12:00:00.000Z');

  function staleRow(id = 11n, amount = 10000n) {
    return { id, amount, user: { walletAddress: WALLET } };
  }

  it('PAID · txHash NULL · 임계 경과 셋을 모두 만족하는 줄만 후보다', async () => {
    const { service, findMany } = createService(30);

    await service.recoverUnsentCharges(NOW);

    // `txHash` 가 있는 PAID 줄은 전송이 성공하고 채굴을 기다리는 중이다.
    // 그 조건이 빠지면 정상 대기 건에 민팅을 한 번 더 보낸다.
    expect(findMany).toHaveBeenCalledWith({
      where: {
        direction: 'CHARGE',
        status: 'PAID',
        txHash: null,
        updatedAt: { lte: new Date('2026-09-07T11:30:00.000Z') },
      },
      orderBy: { updatedAt: 'asc' },
      take: 20,
      select: {
        id: true,
        amount: true,
        // 원장에 지갑 컬럼이 없어 조인해야 `mint(to, …)` 를 부를 수 있다.
        user: { select: { walletAddress: true } },
      },
    });
  });

  it('임계값을 분 단위로 읽는다', async () => {
    const { service, findMany } = createService(5);

    // ms 로 오해하면 임계값이 사실상 0 이 되어 방금 실패한 줄까지 즉시 재전송한다.
    await service.recoverUnsentCharges(NOW);

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          updatedAt: { lte: new Date('2026-09-07T11:55:00.000Z') },
        }) as object,
      }),
    );
  });

  it('후보가 없으면 체인을 부르지 않는다', async () => {
    const { service, adminTx } = createService();

    await expect(service.recoverUnsentCharges(NOW)).resolves.toEqual({
      scanned: 0,
      recovered: 0,
      failed: 0,
    });
    expect(adminTx.calls).toHaveLength(0);
  });

  it('원장의 지갑·금액 그대로 재민팅하고 해시를 남긴다', async () => {
    const { service, adminTx, update, findMany } = createService();
    findMany.mockResolvedValue([staleRow()]);

    const result = await service.recoverUnsentCharges(NOW);

    expect(adminTx.calls).toEqual([{ to: WALLET, amount: 10000n }]);
    // 해시가 생기는 순간 이 줄은 다음 틱의 `txHash: null` 조건에서 빠진다 —
    // 재전송이 한 번으로 끝나는 근거가 이것이다.
    expect(update).toHaveBeenCalledWith({
      where: { id: 11n },
      data: { chainId: 31337, txHash: TX_HASH },
    });
    expect(result).toEqual({ scanned: 1, recovered: 1, failed: 0 });
  });

  it.each<AdminTxFailure>(['REVERTED', 'INSUFFICIENT_GAS_FUNDS'])(
    '%s 는 브로드캐스트 전이라 줄을 FAILED 로 확정한다',
    async (failure) => {
      const { service, adminTx, update, findMany } = createService();
      findMany.mockResolvedValue([staleRow()]);
      adminTx.failNext(failure, '민터가 아닙니다');

      const result = await service.recoverUnsentCharges(NOW);

      expect(firstArg(update).data).toMatchObject({ status: 'FAILED' });
      expect(result).toEqual({ scanned: 1, recovered: 0, failed: 1 });
    },
  );

  it.each<AdminTxFailure>(['CHAIN_UNREACHABLE', 'NONCE_CONFLICT'])(
    '%s 는 갔는지 몰라 PAID 로 두고 사유만 갱신한다 — 그 갱신이 백오프다',
    async (failure) => {
      const { service, adminTx, update, findMany } = createService();
      findMany.mockResolvedValue([staleRow()]);
      adminTx.failNext(failure);

      const result = await service.recoverUnsentCharges(NOW);

      // `status` 를 함께 쓰면 실제로 성사된 민팅이 FAILED 로 남아 확정 핸들러가
      // 짝을 못 찾는다. `failReason` 만 써서 `@updatedAt` 을 미는 것이 목적이다.
      expect(Object.keys(firstArg(update).data)).toEqual(['failReason']);
      expect(firstArg(update).data.failReason).toContain('REMINT_FAILED');
      expect(result).toEqual({ scanned: 1, recovered: 0, failed: 0 });
    },
  );

  it('긴 실패 사유를 255자로 자른다', async () => {
    const { service, adminTx, update, findMany } = createService();
    findMany.mockResolvedValue([staleRow()]);
    adminTx.failNext('REVERTED', 'x'.repeat(400));

    await service.recoverUnsentCharges(NOW);

    // 자르지 않으면 컬럼 폭 초과로 UPDATE 가 던지고 실패 사유가 아무 데도 안 남는다.
    expect(firstArg(update).data.failReason).toHaveLength(255);
  });

  it('한 건이 던져도 나머지 후보를 계속 처리한다', async () => {
    const { service, adminTx, findMany } = createService();
    findMany.mockResolvedValue([staleRow(11n), staleRow(12n, 500n)]);
    jest
      .spyOn(adminTx, 'mint')
      .mockRejectedValueOnce(new AdminTxError('CHAIN_UNREACHABLE'))
      .mockResolvedValueOnce({ chainId: 31337, txHash: TX_HASH, nonce: 1 });

    const result = await service.recoverUnsentCharges(NOW);

    // 앞 건에서 멈추면 체인이 잠깐 흔들릴 때 뒤 건이 임계값만큼 더 기다린다.
    expect(result).toEqual({ scanned: 2, recovered: 1, failed: 0 });
  });

  it('🔴 해시 기록이 실패해도 재전송 실패로 적지 않는다', async () => {
    const { service, update, findMany } = createService();
    findMany.mockResolvedValue([staleRow()]);
    update.mockRejectedValue(new Error('DB 커넥션 끊김'));

    const result = await service.recoverUnsentCharges(NOW);

    // 이 시점에 민팅은 이미 나갔다. `failReason` 을 쓰면 그 줄이 "재전송 실패" 로
    // 남으면서도 여전히 후보라, 다음 틱에 같은 금액을 또 민팅한다.
    expect(update).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ scanned: 1, recovered: 1, failed: 0 });
  });
});
