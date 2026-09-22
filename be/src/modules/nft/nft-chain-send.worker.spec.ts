import type { ConfigService } from '@nestjs/config';
import type { SignedTx } from '../../clients/chain/admin-tx.port';
import {
  RelayerTxError,
  type ChainTxReceipt,
  type MintCardParam,
  type RelayerTxFailure,
  type RelayerTxPort,
} from '../../clients/chain/relayer-tx.port';
import type { Env } from '../../common/config/env.schema';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { NftChainSendWorker } from './nft-chain-send.worker';

/**
 * NFT 발행 체인 전송 처리기 (S15P21A503-761).
 *
 * ## 이 스펙이 지키는 것은 **순서**다
 *
 * 티켓의 완료 기준이 전부 *"어느 시점에 무엇이 DB 에 있었나"* 로 환원된다. 목이
 * `signMintCard` · `broadcast` · `update` 를 **불린 순서대로** 기록하고, 스펙은 그 순서를
 * 단정한다.
 *
 * ## 어댑터를 가져다 쓰지 않는다
 *
 * `.dependency-cruiser.cjs` 의 `ports-only-no-adapter-import` 가 `modules/` 에서 어댑터
 * 구현체를 import 하는 것을 막는다. `depcruise src` 는 `.spec.ts` 도 훑는다.
 */

const WALLET = `0x${'1c'.repeat(20)}`;
const CID = 'bafkreitestcid';
const SIGNATURE = `0x${'ab'.repeat(65)}`;
const NONCE = '1234567890';
const DEADLINE = new Date('2026-09-18T09:00:00.000Z');

/** 목이 관찰한 한 걸음. */
type Step =
  | { step: 'sign'; param: MintCardParam }
  | { step: 'broadcast'; rawTx: string }
  | { step: 'update'; id: bigint; data: Record<string, unknown> };

class FakeRelayer implements RelayerTxPort {
  constructor(private readonly steps: Step[]) {}

  private signFailure: RelayerTxFailure | null = null;
  private broadcastFailure: RelayerTxFailure | null = null;
  private seq = 0;

  failNextSign(failure: RelayerTxFailure): void {
    this.signFailure = failure;
  }

  /** 이후 **모든** 브로드캐스트를 실패시킨다. 한 번만이 아니다 — 차단 전파를 봐야 한다. */
  failBroadcast(failure: RelayerTxFailure): void {
    this.broadcastFailure = failure;
  }

  signMintCard(param: MintCardParam): Promise<SignedTx> {
    this.steps.push({ step: 'sign', param });

    const failure = this.signFailure;
    this.signFailure = null;
    if (failure !== null) return Promise.reject(new RelayerTxError(failure));

    const n = this.seq++;
    return Promise.resolve({
      chainId: 31337,
      txHash: `0x${String(n).padStart(64, 'c')}`,
      nonce: n,
      rawTx: `0x02${String(n).padStart(64, 'b')}`,
    });
  }

  broadcast(rawTx: string): Promise<void> {
    this.steps.push({ step: 'broadcast', rawTx });

    if (this.broadcastFailure !== null) {
      return Promise.reject(new RelayerTxError(this.broadcastFailure));
    }
    return Promise.resolve();
  }

  placeBetBatch(): Promise<never> {
    return Promise.reject(new Error('이 스펙은 배치를 쓰지 않는다'));
  }
  claimFor(): Promise<never> {
    return Promise.reject(new Error('이 스펙은 수령을 쓰지 않는다'));
  }
  withdrawFor(): Promise<never> {
    return Promise.reject(new Error('이 스펙은 인출을 쓰지 않는다'));
  }
  getTransactionReceipt(): Promise<ChainTxReceipt | null> {
    return Promise.resolve(null);
  }
}

/** 2차 통과가 집는 모양의 행. */
function pendingRow(id: bigint) {
  return {
    id,
    imageCid: CID,
    mintSignature: SIGNATURE,
    signatureNonce: NONCE,
    signatureDeadline: DEADLINE,
    user: { walletAddress: WALLET },
  };
}

/** 1차 통과가 집는 모양의 행. */
function signedRow(id: bigint, rawTx: string) {
  return { id, mintRawTx: rawTx };
}

function makePrisma(options: {
  stale?: ReturnType<typeof signedRow>[];
  pending?: ReturnType<typeof pendingRow>[];
  steps: Step[];
  updateFails?: boolean;
}) {
  const findMany = jest.fn(
    (args: {
      where: Record<string, unknown>;
      select: Record<string, unknown>;
    }) => {
      // 1차와 2차를 `where` 로 가른다 — 호출 순서에 기대면 순서 자체를 검사할 수 없다.
      const isRebroadcast =
        'mintRawTx' in args.where && args.where.mintRawTx !== null;
      return Promise.resolve(
        isRebroadcast ? (options.stale ?? []) : (options.pending ?? []),
      );
    },
  );

  const update = jest.fn(
    (args: { where: { id: bigint }; data: Record<string, unknown> }) => {
      options.steps.push({
        step: 'update',
        id: args.where.id,
        data: args.data,
      });
      if (options.updateFails === true && 'mintRawTx' in args.data) {
        return Promise.reject(new Error('DB down'));
      }
      return Promise.resolve({});
    },
  );

  return { prisma: { nftMint: { findMany, update } }, findMany, update };
}

const CONFIG = {
  get: (key: string) => (key === 'NFT_RESEND_AFTER_MINUTES' ? 3 : 5),
} as unknown as ConfigService<Env, true>;

function makeWorker(
  prisma: { nftMint: { findMany: jest.Mock; update: jest.Mock } },
  relayer: RelayerTxPort,
): NftChainSendWorker {
  return new NftChainSendWorker(
    prisma as unknown as PrismaService,
    relayer,
    CONFIG,
  );
}

describe('NftChainSendWorker — 2차 통과 (신규 서명·전송)', () => {
  it('서명 → 저장 → 브로드캐스트 순서로 돈다', async () => {
    const steps: Step[] = [];
    const { prisma } = makePrisma({ pending: [pendingRow(7n)], steps });

    const result = await makeWorker(prisma, new FakeRelayer(steps)).runOnce();

    expect(result.sent).toBe(1);
    expect(steps.map((s) => s.step)).toEqual(['sign', 'update', 'broadcast']);
  });

  /**
   * 🔴 ②가 ③보다 먼저인 것이 완료 기준 그 자체다. DB 가 실패할 수 있는 시점에는 체인에
   * 아무것도 없고, 체인에 뭔가 있는 시점에는 식별자가 이미 DB 에 있다.
   */
  it('🔴 식별 정보 네 칸을 브로드캐스트 전에 한 UPDATE 로 남긴다', async () => {
    const steps: Step[] = [];
    const { prisma } = makePrisma({ pending: [pendingRow(7n)], steps });

    await makeWorker(prisma, new FakeRelayer(steps)).runOnce();

    const update = steps.find((s) => s.step === 'update');
    expect(update).toMatchObject({
      data: {
        chainId: 31337,
        txHash: expect.stringMatching(/^0x/) as unknown,
        mintRawTx: expect.stringMatching(/^0x02/) as unknown,
        mintAttempts: 1,
      },
    });
  });

  it('🔴 저장이 실패하면 브로드캐스트하지 않고 틱을 끝낸다', async () => {
    const steps: Step[] = [];
    const { prisma } = makePrisma({
      pending: [pendingRow(7n)],
      steps,
      updateFails: true,
    });

    const result = await makeWorker(prisma, new FakeRelayer(steps)).runOnce();

    expect(result.sent).toBe(0);
    expect(result.blocked).toBe(true);
    expect(steps.some((s) => s.step === 'broadcast')).toBe(false);
  });

  it('사용자 서명 네 칸을 그대로 넘긴다 — 하나라도 바꾸면 컨트랙트가 거절한다', async () => {
    const steps: Step[] = [];
    const { prisma } = makePrisma({ pending: [pendingRow(7n)], steps });

    await makeWorker(prisma, new FakeRelayer(steps)).runOnce();

    const sign = steps.find((s) => s.step === 'sign');
    expect(sign).toEqual({
      step: 'sign',
      param: {
        owner: WALLET,
        cid: CID,
        nonce: NONCE,
        deadline: DEADLINE,
        signature: SIGNATURE,
      },
    });
  });

  /**
   * 완료 기준 1·4 — 서명이 없거나 이미 보낸 행을 집지 않는다. 조건은 `where` 에 있고,
   * 그것이 빠지면 **서명 없는 행을 전송하거나 같은 행을 두 번 보낸다.**
   */
  it('🔴 2차 후보 조건에 서명·imageCid·미전송이 모두 걸려 있다', async () => {
    const steps: Step[] = [];
    const { prisma, findMany } = makePrisma({ steps });

    await makeWorker(prisma, new FakeRelayer(steps)).runOnce();

    const call = findMany.mock.calls
      .map(([args]) => args)
      .find((args) => args.where.mintRawTx === null);

    expect(call?.where).toMatchObject({
      imageCid: { not: null },
      mintSignature: { not: null },
      mintRawTx: null,
      txHash: null,
      mintFailReason: null,
    });
  });

  it('🔴 Bytes 컬럼을 select 하지 않는다', async () => {
    const steps: Step[] = [];
    const { prisma, findMany } = makePrisma({ steps });

    await makeWorker(prisma, new FakeRelayer(steps)).runOnce();

    for (const [args] of findMany.mock.calls) {
      expect(args.select).not.toHaveProperty('generatedImage');
      expect(args.select).not.toHaveProperty('sourceImage');
    }
  });
});

describe('NftChainSendWorker — 1차 통과 (재브로드캐스트)', () => {
  /**
   * 🔴 같은 바이트를 다시 보내는 것이 이 워커의 핵심이다. 새 트랜잭션을 만들면 첫 전송이
   * 늦게 성공했을 때 `NonceAlreadyUsed` revert 가 나고, 그 분류가 확정 실패로 읽혀
   * **성공한 민팅을 환불한다.**
   */
  it('🔴 저장된 바이트를 그대로 다시 보낸다 — 새로 서명하지 않는다', async () => {
    const steps: Step[] = [];
    const rawTx = `0x02${'f'.repeat(64)}`;
    const { prisma } = makePrisma({ stale: [signedRow(7n, rawTx)], steps });

    const result = await makeWorker(prisma, new FakeRelayer(steps)).runOnce();

    expect(result.rebroadcast).toBe(1);
    expect(steps.some((s) => s.step === 'sign')).toBe(false);
    expect(steps.find((s) => s.step === 'broadcast')).toEqual({
      step: 'broadcast',
      rawTx,
    });
  });

  /**
   * 🔴 보낸 뒤에 세면 그 사이 프로세스가 죽었을 때 횟수가 안 늘어 상한이 영원히 안 찬다.
   */
  it('🔴 보내기 전에 시도 횟수를 센다', async () => {
    const steps: Step[] = [];
    const rawTx = `0x02${'f'.repeat(64)}`;
    const { prisma } = makePrisma({ stale: [signedRow(7n, rawTx)], steps });

    await makeWorker(prisma, new FakeRelayer(steps)).runOnce();

    const order = steps.map((s) => s.step);
    expect(order.indexOf('update')).toBeLessThan(order.indexOf('broadcast'));
  });

  it('상한을 넘긴 행을 후보에서 뺀다', async () => {
    const steps: Step[] = [];
    const { prisma, findMany } = makePrisma({ steps });

    await makeWorker(prisma, new FakeRelayer(steps)).runOnce();

    const call = findMany.mock.calls
      .map(([args]) => args)
      .find((args) => args.where.mintRawTx !== null);

    expect(call?.where).toMatchObject({ mintAttempts: { lt: 5 } });
  });

  /**
   * 논스는 순번이라 N 이 채굴되지 않으면 N+1 도 채굴되지 않는다. 막힌 논스 뒤에 새 서명을
   * 쌓으면 **채굴될 수 없는 서명본**이 된다.
   */
  it('🔴 결과 불명이 하나 나오면 그 틱의 신규 서명을 멈춘다', async () => {
    const steps: Step[] = [];
    const { prisma } = makePrisma({
      stale: [signedRow(7n, `0x02${'f'.repeat(64)}`)],
      pending: [pendingRow(8n)],
      steps,
    });
    const relayer = new FakeRelayer(steps);
    relayer.failBroadcast('CHAIN_UNREACHABLE');

    const result = await makeWorker(prisma, relayer).runOnce();

    expect(result.blocked).toBe(true);
    expect(result.sent).toBe(0);
    expect(steps.some((s) => s.step === 'sign')).toBe(false);
  });
});

describe('NftChainSendWorker — 실패 판정', () => {
  /**
   * 🔴 이 집합이 곧 환불 조건이 되고, 환불은 `imageCid` 를 비워 1인 1민팅 잠금을 푼다.
   * 갔는지 모르는 상태에서 확정으로 읽으면 진짜 이중 민팅이다.
   */
  it.each<[RelayerTxFailure, boolean]>([
    ['REVERTED', true],
    ['INSUFFICIENT_GAS_FUNDS', true],
    ['CHAIN_UNREACHABLE', false],
    ['NONCE_CONFLICT', false],
    ['UNKNOWN', false],
    ['RATE_LIMITED', false],
  ])('%s → 확정 실패 표시 %s', async (failure, confirmed) => {
    const steps: Step[] = [];
    const { prisma } = makePrisma({ pending: [pendingRow(7n)], steps });
    const relayer = new FakeRelayer(steps);
    relayer.failNextSign(failure);

    const result = await makeWorker(prisma, relayer).runOnce();

    expect(result.failed).toBe(confirmed ? 1 : 0);
    expect(
      steps.some(
        (s) => s.step === 'update' && 'mintFailReason' in (s.data as object),
      ),
    ).toBe(confirmed);
  });

  /**
   * 🔴 상태를 `FAILED` 로 바꾸거나 마일리지를 돌려주는 것은 이 워커의 일이 아니다
   * (S15P21A503-762). 여기서 되돌리면 환불이 두 번 일어난다.
   */
  it('🔴 확정 실패에도 상태를 바꾸거나 환불하지 않는다', async () => {
    const steps: Step[] = [];
    const { prisma } = makePrisma({ pending: [pendingRow(7n)], steps });
    const relayer = new FakeRelayer(steps);
    relayer.failNextSign('REVERTED');

    await makeWorker(prisma, relayer).runOnce();

    for (const step of steps) {
      if (step.step !== 'update') continue;
      expect(step.data).not.toHaveProperty('status');
      expect(step.data).not.toHaveProperty('imageCid');
    }
  });

  it('확정 실패는 다음 행으로 넘어간다 — 논스를 아무도 안 썼다', async () => {
    const steps: Step[] = [];
    const { prisma } = makePrisma({
      pending: [pendingRow(7n), pendingRow(8n)],
      steps,
    });
    const relayer = new FakeRelayer(steps);
    relayer.failNextSign('REVERTED');

    const result = await makeWorker(prisma, relayer).runOnce();

    expect(result.failed).toBe(1);
    expect(result.sent).toBe(1);
    expect(result.blocked).toBe(false);
  });
});
