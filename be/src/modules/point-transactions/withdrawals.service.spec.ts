import { HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Wallet, type HDNodeWallet } from 'ethers';
import { buildEip712Domain } from '@app/shared';
import {
  RelayerTxError,
  type ChainTxReceipt,
  type PlaceBetParam,
  type RelayerTxFailure,
  type RelayerTxPort,
  type WithdrawParam,
} from '../../clients/chain/relayer-tx.port';
import type { SentTx, SignedTx } from '../../clients/chain/admin-tx.port';
import type {
  ChainPort,
  NormalizedChainEvent,
  NonceBlockTag,
  PreviewOdds,
} from '../../clients/chain/chain.port';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import {
  MOCK_VERIFYING_CONTRACT,
  WITHDRAW_SIGNING_TYPES,
} from './withdraw-signature';
import { rawParams } from '../../../test/fixtures/raw-params';
import { WithdrawalsService } from './withdrawals.service';

/**
 * 포인트 인출 서비스 (S15P21A503-199).
 *
 * Prisma 는 목이다. 여기서 보려는 것은 **예약·해제의 순서와 체인으로 무엇을 보내는가**이고,
 * 그것은 DB 없이 확인된다. 실제 컬럼·봉투·가드는 `be/test/withdrawal.e2e-spec.ts` 가 본다.
 *
 * 서명은 **진짜로 만든다** — `ethers.Wallet` 로 서명하고 서비스가 되뽑게 한다. 서명 검증을
 * 목으로 덮으면 이 서비스에서 가장 중요한 검사(금액 위조 방지)가 테스트에서 사라진다.
 */

const CHAIN_ID = 31337;
const WITHDRAWAL_ID = 42n;
const USER_ID = 3n;
const TX_HASH = `0x${'a'.repeat(64)}`;
const AMOUNT = '5000';
const RECOVER_AFTER_MINUTES = 30;

const wallet = Wallet.createRandom();
const WALLET_ADDRESS = wallet.address.toLowerCase();

const domain = buildEip712Domain(CHAIN_ID, MOCK_VERIFYING_CONTRACT);

const user: AuthenticatedUser = {
  userId: USER_ID.toString(),
  nickname: '테스터',
  walletAddress: WALLET_ADDRESS,
  role: 'USER',
  tokenVersion: 0,
};

/** 지금부터 10분 뒤 (발급이 주는 값과 같은 규칙). */
function futureDeadline(): number {
  return Math.floor(Date.now() / 1000) + 600;
}

/**
 * 진짜 EIP-712 `Withdraw` 서명을 만든다.
 *
 * @param over.amount - 서명에 넣을 금액
 * @param over.nonce - 서명에 넣을 논스
 * @param over.deadline - 서명에 넣을 만료(유닉스 초)
 * @param over.signer - 서명자. 기본은 바인딩 지갑
 */
async function sign(
  over: {
    amount?: string;
    nonce?: string;
    deadline?: number;
    signer?: HDNodeWallet;
  } = {},
): Promise<{
  amount: string;
  nonce: string;
  deadline: number;
  signature: string;
}> {
  const amount = over.amount ?? AMOUNT;
  const nonce = over.nonce ?? '17320508075688772935';
  const deadline = over.deadline ?? futureDeadline();
  const signer = over.signer ?? wallet;

  const signature = await signer.signTypedData(domain, WITHDRAW_SIGNING_TYPES, {
    account: WALLET_ADDRESS,
    amount,
    nonce,
    deadline,
  });

  return { amount, nonce, deadline, signature };
}

/** 릴레이어 포트 테스트 더블. 어댑터 구현체를 import 할 수 없어(`ports-only-no-adapter-import`) 직접 만든다. */
class FakeRelayer implements RelayerTxPort {
  readonly withdrawals: WithdrawParam[] = [];
  readonly batches: PlaceBetParam[][] = [];
  private failure: RelayerTxFailure | null = null;

  /**
   * 카드 발행은 이 스펙의 관심사가 아니다. 포트를 만족시키려고 둔 자리다 —
   * 불리면 그 자체가 **이 서비스가 부르면 안 되는 것을 불렀다**는 신호라 던진다.
   */
  signMintCard(): Promise<SignedTx> {
    return Promise.reject(new Error('이 스펙은 카드 발행 서명을 쓰지 않는다'));
  }

  broadcast(): Promise<void> {
    return Promise.reject(
      new Error('이 스펙은 서명본 브로드캐스트를 쓰지 않는다'),
    );
  }

  failNext(failure: RelayerTxFailure): void {
    this.failure = failure;
  }

  placeBetBatch(requests: PlaceBetParam[]): Promise<SentTx> {
    this.batches.push(requests);
    return Promise.resolve({ chainId: CHAIN_ID, txHash: TX_HASH, nonce: 0 });
  }

  claimFor(): Promise<SentTx> {
    return Promise.reject(new Error('인출 테스트가 수령을 부를 일이 없다'));
  }

  withdrawFor(request: WithdrawParam): Promise<SentTx> {
    const failure = this.failure;
    this.failure = null;
    if (failure !== null) return Promise.reject(new RelayerTxError(failure));

    this.withdrawals.push(request);
    return Promise.resolve({ chainId: CHAIN_ID, txHash: TX_HASH, nonce: 9 });
  }

  getTransactionReceipt(): Promise<ChainTxReceipt | null> {
    return Promise.resolve(null);
  }
}

/**
 * 체인 조회 포트 테스트 더블. 논스 소비 여부만 답한다.
 *
 * 어댑터 구현체를 import 할 수 없어(`ports-only-no-adapter-import`) 직접 만든다.
 */
class FakeChain implements ChainPort {
  private used = new Set<string>();
  /**
   * 멤풀에만 있는 논스 (S15P21A503-443).
   *
   * `pending` 으로 물으면 `true`, `latest` 로 물으면 `false` 다 — 실제 노드에서
   * 브로드캐스트됐지만 아직 채굴되지 않은 상태가 이 모양이다.
   */
  private pendingOnly = new Set<string>();
  /** 조회 자체가 실패하는 상황(체인 장애) */
  failing = false;
  /** 마지막 조회가 어느 시점으로 물었는가. 복구가 `pending` 을 넘기는지 본다. */
  lastBlockTag: NonceBlockTag | null = null;

  markUsed(account: string, nonce: string): void {
    this.used.add(`${account.toLowerCase()}:${nonce}`);
  }

  /** 브로드캐스트만 되고 채굴되지 않은 상태로 둔다. */
  markPendingOnly(account: string, nonce: string): void {
    this.pendingOnly.add(`${account.toLowerCase()}:${nonce}`);
  }

  isNonceUsed(
    _marketAddress: string,
    account: string,
    nonce: string,
    blockTag: NonceBlockTag,
  ): Promise<boolean> {
    this.lastBlockTag = blockTag;
    if (this.failing) return Promise.reject(new Error('RPC 끊김'));

    const key = `${account.toLowerCase()}:${nonce}`;
    if (this.used.has(key)) return Promise.resolve(true);

    return Promise.resolve(blockTag === 'pending' && this.pendingOnly.has(key));
  }

  getLatestBlockNumber(): Promise<bigint> {
    return Promise.resolve(0n);
  }

  getEvents(): Promise<NormalizedChainEvent[]> {
    return Promise.resolve([]);
  }

  /** 이 스펙은 대사를 돌리지 않는다. 포트를 만족시키기 위한 최소 구현이다. */
  balanceOf(): Promise<bigint> {
    return Promise.resolve(0n);
  }

  /** 인출은 배당률을 보지 않는다. 포트를 만족시키기 위한 최소 구현이다. */
  previewOdds(): Promise<PreviewOdds> {
    return Promise.resolve({
      available: false,
      netPool: 0n,
      optionPool: 0n,
    });
  }

  /** 이 스펙은 배당을 읽지 않는다. 포트를 만족시키기 위한 최소 구현이다. */
  previewOddsMany(): Promise<PreviewOdds[]> {
    return Promise.resolve([]);
  }
}

/**
 * Prisma 목을 만든다.
 *
 * `$transaction(callback)` 은 콜백을 그대로 실행한다 — 트랜잭션 경계 자체는 e2e 가 보고,
 * 여기서는 **어떤 문장이 어떤 순서로 나가는지**를 본다.
 *
 * @param over.balance - 사용자의 표시 잔액
 * @param over.row - 단건 조회 결과
 */
function makePrisma(
  over: {
    balance?: bigint;
    row?: Record<string, unknown> | null;
    stale?: Record<string, unknown>[];
    /**
     * `restore()` 의 조건부 전이가 바꾼 행 수 (S15P21A503-892).
     *
     * 0 은 **이미 누가 접었거나 확정한 줄**을 뜻한다 — 그 뒤로는 해제도 알림도 없어야 한다.
     */
    failedCount?: number;
  } = {},
) {
  const { balance = 10000n, row = null, stale = [], failedCount = 1 } = over;

  // 예약·해제는 `balance/ledger` 가 raw SQL 한 문장으로 한다 (S15P21A503-355).
  // 예약 문장의 첫 파라미터가 금액이므로 그것을 실제로 비교해야 "잔액과 정확히 같은
  // 금액은 통과, 1 이라도 크면 0건" 이 검증된다. 영향 행 0 이 곧 "부족" 이다.
  const executeRaw = jest.fn((_strings: unknown, ...values: unknown[]) => {
    const [first] = values;
    if (typeof first !== 'bigint') return Promise.resolve(1);
    return Promise.resolve(balance >= first ? 1 : 0);
  });

  const ptCreate = jest
    .fn()
    .mockResolvedValue({ id: WITHDRAWAL_ID, status: 'REQUESTED' });
  const ptUpdate = jest.fn().mockResolvedValue({ userId: USER_ID });
  // `restore()` 의 조건부 전이 (S15P21A503-892). 예약 해제의 `update` 와 갈라 둬야
  // **"전이는 안 했는데 해제는 했다"** 를 구분해 볼 수 있다.
  const ptUpdateMany = jest.fn().mockResolvedValue({ count: failedCount });
  const userUpdate = jest.fn().mockResolvedValue({});
  // 알림 적재 (S15P21A503-892). **목이 아니면 "안 불렀다" 를 증명할 수 없다** — 전송
  // 성패가 불명인 경로에 알림이 새지 않는 것이 이 티켓에서 가장 중요한 단정이다.
  const notificationCreateMany = jest.fn().mockResolvedValue({ count: 1 });

  const client = {
    $executeRaw: executeRaw,
    user: {
      // 발급 단계의 빠른 실패가 읽는다. 인출 가능액은 `hardBalance − hardReserved` 다.
      // 재배정도 같은 메서드를 쓰는데, 옮길 Soft 예약이 없어 즉시 돌아온다.
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        softBalance: 0n,
        hardBalance: balance,
        softReserved: 0n,
        hardReserved: 0n,
      }),
      update: userUpdate,
    },
    bet: {
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn().mockResolvedValue({}),
    },
    pointTransaction: {
      create: ptCreate,
      update: ptUpdate,
      updateMany: ptUpdateMany,
      findFirst: jest.fn().mockResolvedValue(row),
      findMany: jest.fn().mockResolvedValue(stale),
      findUniqueOrThrow: jest.fn().mockResolvedValue({ userId: USER_ID }),
      count: jest.fn().mockResolvedValue(0),
    },
    notification: {
      createMany: notificationCreateMany,
    },
  };

  const prisma = {
    ...client,
    $transaction: (run: (tx: unknown) => Promise<unknown>) => run(client),
  };

  return {
    prisma: prisma as unknown as PrismaService,
    executeRaw,
    userUpdate,
    ptCreate,
    ptUpdate,
    ptUpdateMany,
    ptFindFirst: client.pointTransaction.findFirst,
    ptFindMany: client.pointTransaction.findMany,
    ptCount: client.pointTransaction.count,
    notificationCreateMany,
  };
}

/** `WITHDRAWAL_FAILED` 한 줄이 이 원장 줄 앞으로 나갔는지 (S15P21A503-892). */
function expectWithdrawalFailedNotice(create: jest.Mock, id: bigint): void {
  expect(create).toHaveBeenCalledTimes(1);
  expect(create).toHaveBeenCalledWith({
    // `targetId` 는 `point_transactions.id` 다. 사유는 싣지 않는다 — 화면이 이 id 로
    // 조인해 `failReason` 을 읽는다.
    data: [
      {
        userId: USER_ID,
        type: 'WITHDRAWAL_FAILED',
        targetId: id,
        dedupeKey: '',
      },
    ],
    skipDuplicates: true,
  });
}

/** 한 배출 틱이 다룰 최대 건수 (S15P21A503-609). */
const SEND_BATCH_SIZE = 20;

const config = {
  get: (key: string) => {
    if (key === 'CHAIN_ID') return CHAIN_ID;
    if (key === 'WITHDRAW_RECOVER_AFTER_MINUTES') return RECOVER_AFTER_MINUTES;
    if (key === 'WITHDRAW_SEND_BATCH_SIZE') return SEND_BATCH_SIZE;
    return undefined as unknown;
  },
} as unknown as ConfigService<Env, true>;

function makeService(
  prisma: PrismaService,
  relayer: RelayerTxPort,
  chain: ChainPort = new FakeChain(),
) {
  return new WithdrawalsService(prisma, relayer, chain, config);
}

/** 던져진 AppException 의 코드·상태를 확인한다. */
async function expectAppError(
  run: Promise<unknown>,
  code: string,
  status: HttpStatus,
): Promise<void> {
  await expect(run).rejects.toBeInstanceOf(AppException);
  await run.catch((error: AppException) => {
    expect(error.code).toBe(code);
    expect(error.getStatus()).toBe(status);
  });
}

describe('WithdrawalsService (S15P21A503-199)', () => {
  describe('createIntent', () => {
    it('지갑에 그대로 넘길 수 있는 Withdraw 문서를 만든다', async () => {
      const { prisma } = makePrisma();
      const service = makeService(prisma, new FakeRelayer());

      const payload = await service.createIntent(user, { amount: AMOUNT });

      expect(payload.primaryType).toBe('Withdraw');
      // 서명 대상에 금액이 들어간다 — 수령(Claim)과 갈리는 지점이다.
      expect(payload.message.amount).toBe(AMOUNT);
      expect(payload.message.account).toBe(WALLET_ADDRESS);
      expect(payload.domain.verifyingContract).toBe(MOCK_VERIFYING_CONTRACT);
      // eth_signTypedData_v4 규격 — 이 항목이 없으면 지갑이 서명 창을 띄우지 않는다.
      expect(payload.types).toHaveProperty('EIP712Domain');
      expect(payload.message.deadline).toBeGreaterThan(
        Math.floor(Date.now() / 1000),
      );
    });

    it('발급 단계에서는 잔액을 건드리지 않는다', async () => {
      const { prisma, executeRaw, ptCreate } = makePrisma();
      const service = makeService(prisma, new FakeRelayer());

      await service.createIntent(user, { amount: AMOUNT });

      expect(executeRaw).not.toHaveBeenCalled();
      expect(ptCreate).not.toHaveBeenCalled();
    });

    it('잔액이 모자라면 서명 문서를 주지 않는다', async () => {
      const { prisma } = makePrisma({ balance: 4999n });
      const service = makeService(prisma, new FakeRelayer());

      await expectAppError(
        service.createIntent(user, { amount: AMOUNT }),
        ERROR_CODES.WITHDRAW_INSUFFICIENT_BALANCE,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    });

    it('BIGINT 범위를 넘는 금액은 422 다', async () => {
      const { prisma } = makePrisma();
      const service = makeService(prisma, new FakeRelayer());

      await expectAppError(
        service.createIntent(user, { amount: '9223372036854775808' }),
        ERROR_CODES.WITHDRAW_AMOUNT_INVALID,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    });
  });

  describe('createWithdrawal — 접수와 예약', () => {
    it('원장 줄을 만들고 Hard 를 예약한다 — 전송은 하지 않는다', async () => {
      const { prisma, executeRaw, ptUpdate, ptCreate } = makePrisma();
      const relayer = new FakeRelayer();
      const service = makeService(prisma, relayer);
      const signed = await sign();

      const response = await service.createWithdrawal(user, signed);

      // 판정과 갱신이 한 문장이다 — 완료 기준 ② (S15P21A503-355 에서 차감 → 예약).
      // 문장에 금액과 대상 사용자가 실렸는지를 본다. 문장 자체의 정확성은 실 DB 를
      // 쓰는 `test/balance-ledger.integration-spec.ts` 가 본다.
      expect(executeRaw).toHaveBeenCalledTimes(1);
      expect(rawParams(executeRaw)).toEqual([5000n, USER_ID, 5000n]);
      // 예약한 금액을 그 인출 줄에 적는다 — 사용자 집계를 되짚는 근거다(I5).
      expect(ptUpdate).toHaveBeenCalledWith({
        where: { id: WITHDRAWAL_ID },
        data: { reservedHard: 5000n },
      });
      // 인출 줄의 모양을 통째로 고정한다. 체인 좌표 넷은 **비워 두는 것이 계약이다** —
      // API 가 미리 채우면 확정 핸들러의 멱등 가드가 오작동한다.
      expect(ptCreate).toHaveBeenCalledWith({
        data: {
          userId: USER_ID,
          direction: 'WITHDRAW',
          amount: 5000n,
          status: 'REQUESTED',
          signature: signed.signature,
          nonce: signed.nonce,
          deadline: new Date(signed.deadline * 1000),
        },
        select: { id: true, status: true },
      });
      // 🔴 **접수는 보내지 않는다** (S15P21A503-609). 요청 안에서 보내면 그 대기가
      // 그대로 HTTP 응답 지연이 된다. 전송은 `drainQueuedWithdrawals` 가 한다.
      expect(relayer.withdrawals).toHaveLength(0);
      expect(relayer.batches).toHaveLength(0);
      expect(response.id).toBe(WITHDRAWAL_ID.toString());
      expect(response.status).toBe('REQUESTED');
      // 아직 안 보냈으니 좌표가 없다. 둘 다 이미 nullable 이라 규약은 그대로다.
      expect(response.txHash).toBeNull();
      expect(response.chainId).toBeNull();
    });

    it('서명 재료를 그대로 원장 줄에 남긴다 — 배출기가 이것으로 보낸다', async () => {
      const { prisma, ptCreate } = makePrisma();
      const relayer = new FakeRelayer();
      const service = makeService(prisma, relayer);
      const signed = await sign();

      await service.createWithdrawal(user, signed);

      // 🔴 큐가 성립하는 근거다. 서명·논스·마감이 행에 남아야 나중에 보낼 수 있다 —
      // 백엔드가 다시 서명할 수 없기 때문이다.
      expect(ptCreate).toHaveBeenCalledWith({
        data: {
          userId: USER_ID,
          direction: 'WITHDRAW',
          amount: 5000n,
          status: 'REQUESTED',
          signature: signed.signature,
          nonce: signed.nonce,
          deadline: new Date(signed.deadline * 1000),
        },
        select: { id: true, status: true },
      });
      expect(relayer.withdrawals).toHaveLength(0);
    });

    it('잔액과 정확히 같은 금액은 통과한다', async () => {
      const { prisma } = makePrisma({ balance: 5000n });
      const relayer = new FakeRelayer();
      const service = makeService(prisma, relayer);

      const response = await service.createWithdrawal(user, await sign());

      expect(response.status).toBe('REQUESTED');
      expect(relayer.withdrawals).toHaveLength(0);
    });

    it('1 이라도 모자라면 422 이고 전송하지 않는다', async () => {
      const { prisma } = makePrisma({ balance: 4999n });
      const relayer = new FakeRelayer();
      const service = makeService(prisma, relayer);

      await expectAppError(
        service.createWithdrawal(user, await sign()),
        ERROR_CODES.WITHDRAW_INSUFFICIENT_BALANCE,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );

      expect(relayer.withdrawals).toHaveLength(0);
    });

    // 예약이 INSERT 뒤로 옮겨졌으므로(예약 함수가 줄 ID 를 필요로 한다) 부족해도 INSERT 는
    // 한 번 나간다. **되감는 것은 트랜잭션이다.** 이 목의 `$transaction` 은 콜백을 그대로
    // 실행할 뿐이라 되감기를 흉내 내지 못하므로, "줄이 남지 않는다" 는 실 DB 를 쓰는
    // `test/withdrawal.e2e-spec.ts` 가 본다. 여기서 보는 것은 예약이 거절됐다는 사실뿐이다.
    it('부족하면 예약 문장이 0건을 돌려준다 — 되감기는 트랜잭션이 한다', async () => {
      const { prisma, executeRaw } = makePrisma({ balance: 4999n });
      const service = makeService(prisma, new FakeRelayer());

      await expectAppError(
        service.createWithdrawal(user, await sign()),
        ERROR_CODES.WITHDRAW_INSUFFICIENT_BALANCE,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );

      await expect(executeRaw.mock.results[0]?.value).resolves.toBe(0);
    });

    it('금액을 고쳐 보내면 서명자가 달라져 400 이다', async () => {
      const { prisma, executeRaw } = makePrisma();
      const relayer = new FakeRelayer();
      const service = makeService(prisma, relayer);
      const signed = await sign();

      await expectAppError(
        // 서명은 5000 에 했는데 9999 로 바꿔 보낸다 — 릴레이어 금액 조작에 해당한다.
        service.createWithdrawal(user, { ...signed, amount: '9999' }),
        ERROR_CODES.SIGNATURE_INVALID,
        HttpStatus.BAD_REQUEST,
      );

      // 🔴 서명 검증이 예약보다 먼저다. 잔액을 헛되이 건드리지 않는다.
      expect(executeRaw).not.toHaveBeenCalled();
    });

    it('다른 지갑이 서명하면 400 이다', async () => {
      const { prisma } = makePrisma();
      const service = makeService(prisma, new FakeRelayer());
      const signed = await sign({ signer: Wallet.createRandom() });

      await expectAppError(
        service.createWithdrawal(user, signed),
        ERROR_CODES.SIGNATURE_INVALID,
        HttpStatus.BAD_REQUEST,
      );
    });

    it('만료된 서명은 전송 전에 막는다', async () => {
      const { prisma, executeRaw } = makePrisma();
      const service = makeService(prisma, new FakeRelayer());
      const signed = await sign({
        deadline: Math.floor(Date.now() / 1000) - 1,
      });

      await expectAppError(
        service.createWithdrawal(user, signed),
        ERROR_CODES.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
      );

      expect(executeRaw).not.toHaveBeenCalled();
    });
  });

  /**
   * 🔴 **접수에서 논스 중복을 끊는 것이 인덱서를 지킨다** (S15P21A503-446).
   *
   * 같은 논스로 `REQUESTED` 두 줄이 생기면, 소각 로그 하나가 두 줄을 동시에 물어 **같은
   * 온체인 좌표**를 쓰고 `UNIQUE(chainId, txHash, logIndex)` 를 위반한다. 인덱서 틱 전체가
   * 롤백되고 커서가 영구히 선다 — 인출만이 아니라 충전 확정·베팅 확정·정산·수령이 전부
   * 멈춘다.
   *
   * 판정은 DB 의 `UNIQUE(userId, nonce)` 가 하고, 여기서는 **그 P2002 를 409 로 옮기는
   * 변환**만 본다. 제약이 실제로 두 줄을 막는지는 실 DB 가 필요해
   * `test/withdrawal.e2e-spec.ts` 가 본다.
   */
  describe('createWithdrawal — 논스 중복 (S15P21A503-446)', () => {
    /** 접수 INSERT 가 UNIQUE 에 부딪힌 상황. Prisma 가 실제로 던지는 오류 형태다. */
    function uniqueViolation(): Prisma.PrismaClientKnownRequestError {
      return new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: 'test',
        meta: { target: ['userId', 'nonce'] },
      });
    }

    it('🔴 이미 쓴 논스로 접수하면 409 WITHDRAW_NONCE_DUPLICATED 다', async () => {
      const { prisma, ptCreate } = makePrisma();
      ptCreate.mockRejectedValueOnce(uniqueViolation());
      const service = makeService(prisma, new FakeRelayer());

      await expectAppError(
        service.createWithdrawal(user, await sign()),
        ERROR_CODES.WITHDRAW_NONCE_DUPLICATED,
        HttpStatus.CONFLICT,
      );
    });

    /**
     * 🔴 **거절은 체인에 닿기 전에 끝나야 한다.** 두 번째 요청을 릴레이어로 보내면 온체인
     * `NonceAlreadyUsed` 로 되돌아오며 **가스만 태운다.** 그리고 그때는 이미 DB 에 두 줄이
     * 생긴 뒤라 위 정지 사슬을 막지도 못한다.
     */
    it('🔴 중복 접수는 릴레이어를 부르지 않는다', async () => {
      const { prisma, ptCreate } = makePrisma();
      ptCreate.mockRejectedValueOnce(uniqueViolation());
      const relayer = new FakeRelayer();
      const service = makeService(prisma, relayer);

      await service.createWithdrawal(user, await sign()).catch(() => undefined);

      expect(relayer.withdrawals).toHaveLength(0);
    });

    /**
     * P2002 만 옮긴다. 연결 끊김 같은 다른 DB 오류를 409 로 바꾸면 **재시도하면 되는 상황을
     * "다시 서명하라" 로 안내**하게 되고, 그 사용자는 영영 인출하지 못한다.
     */
    it('P2002 가 아닌 오류는 그대로 올려 보낸다', async () => {
      const { prisma, ptCreate } = makePrisma();
      ptCreate.mockRejectedValueOnce(new Error('연결이 끊겼습니다'));
      const service = makeService(prisma, new FakeRelayer());

      await expect(
        service.createWithdrawal(user, await sign()),
      ).rejects.toThrow('연결이 끊겼습니다');
    });
  });

  /**
   * 🔴 **배출(큐) 경로** (S15P21A503-609).
   *
   * 예전에는 이 판정이 `createWithdrawal` 안에서 일어났다. 전송이 워커로 옮겨가면서
   * 실패 처리도 함께 옮겨 왔다 — **판정표(`RESTORE_ON`)는 그대로다.**
   *
   * ⚠️ 다만 결론이 하나 달라진다. 요청 경로는 실패를 **예외로 사용자에게** 돌려줬지만,
   * 배출기는 던지지 않는다. 한 줄의 실패가 나머지 배출을 막으면 안 되기 때문이다.
   */
  describe('drainQueuedWithdrawals — 배출 (S15P21A503-609)', () => {
    const FUTURE = new Date(Date.now() + 5 * 60 * 1000);
    const PAST = new Date(Date.now() - 1000);

    /** 배출 후보 한 줄. `makePrisma` 의 `findMany` 가 이것을 돌려준다. */
    function queued(deadline: Date) {
      return [
        {
          id: WITHDRAWAL_ID,
          amount: 5000n,
          nonce: '12345678901234567890',
          deadline,
          signature: `0x${'f'.repeat(130)}`,
          user: { walletAddress: WALLET_ADDRESS },
        },
      ];
    }

    it('🔴 마감 안에 있는 줄을 릴레이어로 보내고 좌표를 적는다', async () => {
      const { prisma, ptUpdate, notificationCreateMany } = makePrisma({
        stale: queued(FUTURE),
      });
      const relayer = new FakeRelayer();
      const service = makeService(prisma, relayer);

      const result = await service.drainQueuedWithdrawals();

      expect(relayer.withdrawals).toHaveLength(1);
      expect(relayer.withdrawals[0]?.amount).toBe(5000n);
      expect(relayer.withdrawals[0]?.account).toBe(WALLET_ADDRESS);
      expect(result).toEqual({ scanned: 1, sent: 1, expired: 0 });
      expect(ptUpdate).toHaveBeenCalledWith({
        where: { id: WITHDRAWAL_ID },
        data: { chainId: CHAIN_ID, txHash: TX_HASH },
      });
      // 실패 알림은 실패한 줄에만 붙는다 (S15P21A503-892).
      expect(notificationCreateMany).not.toHaveBeenCalled();
    });

    /**
     * 🔴 **이 티켓이 새로 들이는 실패 모드다.**
     *
     * 사용자 서명의 마감은 10분이고 백엔드는 다시 서명할 수 없다. 마감이 지난 줄을
     * 보내면 컨트랙트가 되돌리고 릴레이어 가스만 탄다 — 보내지 않고 **잠긴 가용
     * 인출액을 즉시 풀어 준다.**
     */
    it('🔴 마감이 지난 줄은 보내지 않고 예약을 푼다', async () => {
      const { prisma, ptUpdate, ptUpdateMany, notificationCreateMany } =
        makePrisma({ stale: queued(PAST) });
      const relayer = new FakeRelayer();
      const service = makeService(prisma, relayer);

      const result = await service.drainQueuedWithdrawals();

      expect(relayer.withdrawals).toHaveLength(0);
      expect(result).toEqual({ scanned: 1, sent: 0, expired: 1 });
      // 증액이 아니라 해제다 — 소각이 나가지 않았으므로 되돌릴 잔액이 없다.
      expect(ptUpdate).toHaveBeenCalledWith({
        where: { id: WITHDRAWAL_ID },
        data: { reservedHard: 0n },
      });
      // 🔴 `update` 가 아니라 `updateMany` + `status: REQUESTED` 다 (S15P21A503-892).
      // 이미 접혔거나 확정된 줄을 덮지 않는 자물쇠다.
      expect(ptUpdateMany).toHaveBeenCalledWith({
        where: { id: WITHDRAWAL_ID, status: 'REQUESTED' },
        data: {
          status: 'FAILED',
          // 문구를 그대로 적는다. 사용자에게 나가는 말이라 바뀌면 여기서 걸리는 편이 낫다
          // — 스펙이 매처로 뭉개면 문구가 조용히 달라진다 (기존 실패 사유 단정과 같은 형태).
          failReason:
            '서명 마감이 지나 전송하지 못했습니다. 다시 요청해 주세요.',
        },
      });
      // 🔴 마감 경과에도 알림을 남긴다 (S15P21A503-892 결정 ①). 티켓 설명은 이 사유를
      // 열거하지 않았지만 완료 기준(*"`FAILED` 로 확정되면"*)이 이것도 포함하고, 무엇보다
      // **사유가 유일하게 "다시 요청해 주세요" 라는 할 일을 담고 있다.**
      expectWithdrawalFailedNotice(notificationCreateMany, WITHDRAWAL_ID);
    });

    it('후보는 REQUESTED + txHash NULL 이고 배치 크기로 묶는다', async () => {
      const { prisma, ptFindMany } = makePrisma({ stale: [] });
      const service = makeService(prisma, new FakeRelayer());

      await service.drainQueuedWithdrawals();

      expect(ptFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { direction: 'WITHDRAW', status: 'REQUESTED', txHash: null },
          // 완료 기준 ② — 배출 속도를 설정으로 조절한다.
          take: 20,
        }),
      );
    });

    it.each<[RelayerTxFailure, string]>([
      ['REVERTED', '체인이 인출 요청을 거절했습니다.'],
      ['INSUFFICIENT_GAS_FUNDS', '체인이 인출 요청을 거절했습니다.'],
    ])('%s — 체인에 안 갔음이 확실하므로 예약을 푼다', async (failure) => {
      const { prisma, userUpdate, ptUpdate, notificationCreateMany } =
        makePrisma({
          stale: queued(FUTURE),
        });
      const relayer = new FakeRelayer();
      const service = makeService(prisma, relayer);
      relayer.failNext(failure);

      const result = await service.drainQueuedWithdrawals();

      // 🔴 던지지 않는다. 한 줄의 실패가 나머지 배출을 막으면 안 된다.
      expect(result).toEqual({ scanned: 1, sent: 0, expired: 0 });
      expect(ptUpdate).toHaveBeenCalledWith({
        where: { id: WITHDRAWAL_ID },
        data: { reservedHard: 0n },
      });
      expect(userUpdate).not.toHaveBeenCalled();
      // 티켓이 이름으로 지목한 둘이다 — *"체인 거절·가스 부족"* (S15P21A503-892).
      expectWithdrawalFailedNotice(notificationCreateMany, WITHDRAWAL_ID);
    });

    /**
     * `UNKNOWN` 이 여기 있는 것이 S15P21A503-442 의 요점이다. 예전에는 노드 다운·
     * 레이트리밋이 `REVERTED` 로 분류돼 `RESTORE_ON` 에 걸렸고, 그래서 나중에 소각돼도
     * `consumeReservation` 이 돌지 않았다(감사 WD-02).
     */
    it.each<RelayerTxFailure>([
      'NONCE_CONFLICT',
      'CHAIN_UNREACHABLE',
      'UNKNOWN',
    ])('%s — 갔는지 모르므로 손대지 않고 다음 틱에 맡긴다', async (failure) => {
      const {
        prisma,
        executeRaw,
        userUpdate,
        ptUpdate,
        notificationCreateMany,
      } = makePrisma({ stale: queued(FUTURE) });
      const relayer = new FakeRelayer();
      const service = makeService(prisma, relayer);
      relayer.failNext(failure);

      const result = await service.drainQueuedWithdrawals();

      // 🔴 여기서 예약을 풀면 실제로 소각됐을 때 그 금액을 두 번 쓸 수 있게 된다.
      expect(result).toEqual({ scanned: 1, sent: 0, expired: 0 });
      expect(executeRaw).not.toHaveBeenCalled();
      expect(userUpdate).not.toHaveBeenCalled();
      // 상태도 좌표도 건드리지 않는다 — REQUESTED + txHash NULL 그대로 남는다.
      expect(ptUpdate).not.toHaveBeenCalled();
      // 🔴 티켓이 명시적으로 제외한 경로다 — *"전송 성패가 불명인 `REQUESTED` 상태"*
      // (S15P21A503-892). 여기에 알림이 새면 **뒤늦게 `COMPLETED` 로 갈 인출에 실패
      // 알림이 간다.**
      expect(notificationCreateMany).not.toHaveBeenCalled();
    });

    /**
     * 🔴 **조건부 전이의 가드가 실제로 서는지** (S15P21A503-892).
     *
     * `restore()` 의 호출자는 둘이고 각자 다른 스케줄러가 돌린다 — 배출기(3초)와
     * 복구기(60초)다. 마감(10분)도 지나고 복구 임계값(30분)도 넘긴 줄은 **양쪽 후보에
     * 함께 든다.** 30분 넘게 죽어 있다가 재기동할 때 그 모양이 만들어진다.
     *
     * 그리고 더 나쁜 창이 하나 더 있었다 — 복구기가 체인 조회를 기다리는 사이 인덱서가
     * 그 줄을 `COMPLETED` 로 확정하면, 무조건 `update` 는 **실제로 태운 인출을 실패로
     * 뒤집었다.** `count === 0` 이 그 둘을 함께 닫는다.
     */
    it('🔴 이미 접혔거나 확정된 줄은 해제도 알림도 하지 않는다', async () => {
      const { prisma, ptUpdate, notificationCreateMany } = makePrisma({
        stale: queued(PAST),
        // 조건(`status: REQUESTED`)에 걸려 한 행도 안 바뀐 상황.
        failedCount: 0,
      });
      const service = makeService(prisma, new FakeRelayer());

      const result = await service.drainQueuedWithdrawals();

      // 훑기는 했다. 접은 것이 이 틱이 아닐 뿐이다.
      expect(result).toEqual({ scanned: 1, sent: 0, expired: 1 });
      // 예약 해제(`reservedHard: 0n`)가 돌지 않았다.
      expect(ptUpdate).not.toHaveBeenCalled();
      expect(notificationCreateMany).not.toHaveBeenCalled();
    });
  });

  describe('조회', () => {
    it('목록은 인출 방향만 좁혀 읽고 0건이면 totalPages 가 0 이다', async () => {
      const { prisma, ptFindMany, ptCount } = makePrisma();
      const service = makeService(prisma, new FakeRelayer());

      const page = await service.listMyWithdrawals(user, {});

      expect(ptFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: USER_ID, direction: 'WITHDRAW' },
          orderBy: { createdAt: 'desc' },
        }),
      );
      expect(ptCount).toHaveBeenCalled();
      expect(page.totalPages).toBe(0);
      expect(page.items).toEqual([]);
    });

    it('단건은 저장된 상태를 그대로 돌려준다', async () => {
      const createdAt = new Date('2026-09-07T08:41:12.482Z');
      const { prisma, ptFindFirst } = makePrisma({
        row: {
          id: WITHDRAWAL_ID,
          status: 'COMPLETED',
          amount: 5000n,
          createdAt,
          chainId: CHAIN_ID,
          txHash: TX_HASH,
          failReason: null,
        },
      });
      const service = makeService(prisma, new FakeRelayer());

      const item = await service.getMyWithdrawal(user, '42');

      // 소유자·방향 조건을 분기하지 않고 where 에 함께 넣는다 — 남의 줄과 없는 줄이
      // 구분되지 않아야 한다.
      expect(ptFindFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: WITHDRAWAL_ID,
            userId: USER_ID,
            direction: 'WITHDRAW',
          },
        }),
      );
      expect(item.status).toBe('COMPLETED');
      expect(item.amount).toBe('5000');
      expect(item.createdAt).toBe(createdAt.toISOString());
    });

    it('🔴 아직 안 나간 인출은 회수 예정 시각을 준다 (S15P21A503-613)', async () => {
      const deadline = new Date('2026-09-07T08:51:12.482Z');
      const { prisma, ptFindFirst } = makePrisma({
        row: {
          id: WITHDRAWAL_ID,
          status: 'REQUESTED',
          amount: 5000n,
          createdAt: new Date('2026-09-07T08:41:12.482Z'),
          chainId: null,
          txHash: null,
          failReason: null,
          deadline,
        },
      });
      const service = makeService(prisma, new FakeRelayer());

      const item = await service.getMyWithdrawal(user, '42');

      // 잔액이 실제로 풀리는 시각은 복구 임계(30분)가 아니라 서명 마감이다 —
      // 배출기가 마감을 지나는 즉시 예약을 푼다.
      expect(item.recoverBy).toBe(deadline.toISOString());
      // 마감을 읽지 않으면 계산할 수 없다. select 에서 빠지면 이 필드는 조용히 null 이
      // 되므로, 모의 행에 deadline 이 들어 있다는 것만으로는 잡히지 않는다.
      const [[query]] = ptFindFirst.mock.calls as [
        [{ select: Record<string, boolean> }],
      ];
      expect(query.select.deadline).toBe(true);
    });

    it('🔴 이미 보낸 건과 끝난 건은 회수 대상이 아니다 (S15P21A503-613)', async () => {
      for (const row of [
        // 체인에 나갔다 — 배출기가 집지 않고, 되돌릴지는 논스 판정이 정한다.
        { status: 'REQUESTED', txHash: TX_HASH },
        // 이미 종결됐다 — 풀 예약이 없다.
        { status: 'COMPLETED', txHash: TX_HASH },
        { status: 'FAILED', txHash: null },
      ]) {
        const { prisma } = makePrisma({
          row: {
            id: WITHDRAWAL_ID,
            amount: 5000n,
            createdAt: new Date('2026-09-07T08:41:12.482Z'),
            chainId: CHAIN_ID,
            failReason: null,
            deadline: new Date('2026-09-07T08:51:12.482Z'),
            ...row,
          },
        });
        const service = makeService(prisma, new FakeRelayer());

        const item = await service.getMyWithdrawal(user, '42');

        expect(item.recoverBy).toBeNull();
      }
    });

    it('남의 줄·없는 줄·충전 줄은 모두 같은 404 다', async () => {
      const { prisma } = makePrisma({ row: null });
      const service = makeService(prisma, new FakeRelayer());

      await expectAppError(
        service.getMyWithdrawal(user, '42'),
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    });

    it('BIGINT 범위를 넘는 id 는 조회하지 않고 404 다', async () => {
      const { prisma, ptFindFirst } = makePrisma();
      const service = makeService(prisma, new FakeRelayer());

      await expectAppError(
        service.getMyWithdrawal(user, '9223372036854775808'),
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );

      // 드라이버까지 내려가면 500 이 된다.
      expect(ptFindFirst).not.toHaveBeenCalled();
    });
  });

  describe('recoverStrandedWithdrawals — 미전송 판별과 복구', () => {
    /** 임계값을 넘긴 후보 한 건. */
    function staleRow(nonce = '17320508075688772935') {
      return {
        id: WITHDRAWAL_ID,
        amount: 5000n,
        nonce,
        user: { walletAddress: WALLET_ADDRESS },
      };
    }

    it('후보는 REQUESTED + txHash NULL + 임계값 경과다', async () => {
      const { prisma, ptFindMany } = makePrisma();
      const service = makeService(prisma, new FakeRelayer());
      const now = new Date('2026-09-07T12:00:00.000Z');

      await service.recoverStrandedWithdrawals(now);

      expect(ptFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            direction: 'WITHDRAW',
            status: 'REQUESTED',
            // 🔴 txHash 가 있는 줄은 전송이 성공한 것이다. 건드리면 이미 태운 포인트를
            // 되살리게 된다 — 그쪽은 인덱서 리플레이로 푼다.
            txHash: null,
            updatedAt: {
              lte: new Date(now.getTime() - RECOVER_AFTER_MINUTES * 60_000),
            },
          },
          orderBy: { updatedAt: 'asc' },
          take: 20,
        }),
      );
    });

    it('논스가 안 쓰였으면 예약을 풀고 FAILED 로 확정한다', async () => {
      const {
        prisma,
        executeRaw,
        userUpdate,
        ptUpdate,
        notificationCreateMany,
      } = makePrisma({ stale: [staleRow()] });
      const service = makeService(prisma, new FakeRelayer(), new FakeChain());

      const result = await service.recoverStrandedWithdrawals();

      expect(result).toEqual({ scanned: 1, restored: 1, pendingOnChain: 0 });
      // 증액이 아니라 해제다 — 소각이 나가지 않았으므로 되돌릴 잔액이 없다.
      expect(executeRaw).toHaveBeenCalledTimes(1);
      expect(userUpdate).not.toHaveBeenCalled();
      expect(ptUpdate).toHaveBeenCalledWith({
        where: { id: WITHDRAWAL_ID },
        data: { reservedHard: 0n },
      });
      // 티켓이 이름으로 지목한 셋째다 — *"미전송 복구"* (S15P21A503-892). 기본 30분 뒤에
      // 도는 경로라 화면의 접수 직후 폴링은 이미 끝나 있다.
      expectWithdrawalFailedNotice(notificationCreateMany, WITHDRAWAL_ID);
    });

    /**
     * 🔴 복구기가 `isNonceUsed` 를 기다리는 사이 인덱서가 그 줄을 `COMPLETED` 로 확정한
     * 경우다 (S15P21A503-892). 공개 RPC 로드밸런싱 때문에 `pending` 조회가 소각을 못 볼
     * 수 있다고 `recoverStrandedWithdrawals` 가 이미 경고해 둔 창이다.
     *
     * 조건부 전이 전에는 **실제로 태운 인출을 `FAILED` 로 뒤집었다.**
     */
    it('🔴 조회 사이에 확정된 줄은 되돌리지 않는다', async () => {
      const { prisma, executeRaw, ptUpdate, notificationCreateMany } =
        makePrisma({
          stale: [staleRow()],
          failedCount: 0,
        });
      const service = makeService(prisma, new FakeRelayer(), new FakeChain());

      const result = await service.recoverStrandedWithdrawals();

      // 후보로 집어 복구를 시도한 것까지는 맞다.
      expect(result).toEqual({ scanned: 1, restored: 1, pendingOnChain: 0 });
      // 하지만 잔액도 예약도 알림도 건드리지 않았다.
      expect(executeRaw).not.toHaveBeenCalled();
      expect(ptUpdate).not.toHaveBeenCalled();
      expect(notificationCreateMany).not.toHaveBeenCalled();
    });

    it('🔴 멤풀에만 있는 소각은 되돌리지 않는다 (S15P21A503-443)', async () => {
      // 이 티켓의 핵심이다.
      //
      // 브로드캐스트는 됐는데 아직 채굴되지 않은 상태다. `latest` 로 물으면 `false` —
      // 예전에는 그 답을 믿고 예약을 풀었고, 그 tx 가 뒤늦게 착지하면 원장과 체인이
      // 어긋났다(감사 WD-03). `pending` 으로 물으면 `true` 라 손대지 않는다.
      const chain = new FakeChain();
      chain.markPendingOnly(WALLET_ADDRESS, '17320508075688772935');
      const {
        prisma,
        executeRaw,
        userUpdate,
        ptUpdate,
        notificationCreateMany,
      } = makePrisma({ stale: [staleRow()] });
      const service = makeService(prisma, new FakeRelayer(), chain);

      const result = await service.recoverStrandedWithdrawals();

      expect(result).toEqual({ scanned: 1, restored: 0, pendingOnChain: 1 });
      expect(executeRaw).not.toHaveBeenCalled();
      expect(userUpdate).not.toHaveBeenCalled();
      expect(ptUpdate).not.toHaveBeenCalled();
      // 🔴 이 소각은 착지한다 — 그 줄은 `COMPLETED` 로 간다. 실패 알림이 새면 **성공할
      // 인출을 실패로 알리는 것**이다 (S15P21A503-892).
      expect(notificationCreateMany).not.toHaveBeenCalled();
    });

    it('🔴 복구는 pending 시점으로 묻는다', async () => {
      // 위 케이스가 성립하는 근거다. `latest` 로 물으면 멤풀이 안 보인다.
      const chain = new FakeChain();
      const { prisma } = makePrisma({ stale: [staleRow()] });
      const service = makeService(prisma, new FakeRelayer(), chain);

      await service.recoverStrandedWithdrawals();

      expect(chain.lastBlockTag).toBe('pending');
    });

    it('🔴 논스가 이미 쓰였으면 손대지 않는다 — 소각이 성사된 건이다', async () => {
      const chain = new FakeChain();
      chain.markUsed(WALLET_ADDRESS, '17320508075688772935');
      const { prisma, userUpdate, ptUpdate, notificationCreateMany } =
        makePrisma({
          stale: [staleRow()],
        });
      const service = makeService(prisma, new FakeRelayer(), chain);

      const result = await service.recoverStrandedWithdrawals();

      // 여기서 되돌리면 체인에 없는 포인트가 되살아난다. 인덱서가 밀렸을 뿐이다.
      expect(result).toEqual({ scanned: 1, restored: 0, pendingOnChain: 1 });
      expect(userUpdate).not.toHaveBeenCalled();
      expect(ptUpdate).not.toHaveBeenCalled();
      expect(notificationCreateMany).not.toHaveBeenCalled();
    });

    it('논스 조회가 실패하면 아무것도 바꾸지 않는다', async () => {
      const chain = new FakeChain();
      chain.failing = true;
      const { prisma, userUpdate, ptUpdate } = makePrisma({
        stale: [staleRow()],
      });
      const service = makeService(prisma, new FakeRelayer(), chain);

      const result = await service.recoverStrandedWithdrawals();

      // **판별하지 못한 줄을 복구하면 안 된다.** 다음 틱에 다시 본다.
      expect(result).toEqual({ scanned: 1, restored: 0, pendingOnChain: 0 });
      expect(userUpdate).not.toHaveBeenCalled();
      expect(ptUpdate).not.toHaveBeenCalled();
    });

    it('한 건이 실패해도 나머지 후보를 계속 처리한다', async () => {
      const chain = new FakeChain();
      chain.markUsed(WALLET_ADDRESS, 'A-nonce');
      const { prisma, executeRaw } = makePrisma({
        stale: [staleRow('A-nonce'), staleRow('B-nonce')],
      });
      const service = makeService(prisma, new FakeRelayer(), chain);

      const result = await service.recoverStrandedWithdrawals();

      expect(result).toEqual({ scanned: 2, restored: 1, pendingOnChain: 1 });
      // 두 건 중 논스가 안 쓰인 한 건만 해제된다.
      expect(executeRaw).toHaveBeenCalledTimes(1);
    });
  });
});
