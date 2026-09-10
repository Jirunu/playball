import type { ConfigService } from '@nestjs/config';
import type {
  AdminTxPort,
  MintReceipt,
  SentTx,
  SignedTx,
} from '../../clients/chain/admin-tx.port';
import type {
  ChainPort,
  NormalizedChainEvent,
  PreviewOdds,
} from '../../clients/chain/chain.port';
import type { Finality, FinalityPort } from '../../clients/chain/finality.port';
import type { Env } from '../../common/config/env.schema';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ChargeRecoveryService } from './charge-recovery.service';

/**
 * 충전 장애 복구 서비스 (S15P21A503-359).
 *
 * ## 이 스펙이 지키는 것은 **처방의 분기**다
 *
 * 티켓의 완료 기준이 *"다섯을 구분한다"* 이므로, 같은 모양의 원장 줄에 서로 다른 체인
 * 응답을 주고 **각각 다른 일이 일어나는지**를 본다. 특히 두 가지를 반복해서 단정한다.
 *
 * 1. 🔴 **영수증 `null` 에서 Soft 를 걷지 않는다** — 걷으면 늦게 채굴된 민팅이 잔액 없이
 *    확정된다. S15P21A503-336 §2 가 경고한 경로이고, 이 스펙이 그 가드다
 * 2. 🔴 **복구는 체인에 아무것도 보내지 않는다** — `signMint`·`broadcast` 호출 0회
 *
 * 컬럼·실 트랜잭션 경계·실제 경과 시간은 `be/test/charge-recovery.integration-spec.ts`
 * 가 본다.
 */

const CHAIN_ID = 31337;
const TOKEN = `0x${'7c'.repeat(20)}`;
const WALLET = `0x${'1c'.repeat(20)}`;
const TX_HASH = `0x${'a'.repeat(64)}`;
const BLOCK_HASH = `0x${'b'.repeat(64)}`;

/** 목이 관찰한 한 걸음. */
type Step =
  | { step: 'getMintReceipt'; txHash: string }
  | { step: 'balanceOf'; account: string }
  | { step: 'finality'; blockNumber: bigint }
  | { step: 'ptUpdate'; id: bigint; data: Record<string, unknown> }
  | { step: 'ptUpdateMany'; where: Record<string, unknown> }
  | { step: 'executeRaw' }
  | { step: 'signMint' }
  | { step: 'broadcast' };

/**
 * 전송 포트의 테스트 더블.
 *
 * `MockAdminTxAdapter` 를 가져다 쓰지 않는다 — `.dependency-cruiser.cjs` 의
 * `ports-only-no-adapter-import` 가 `modules/` 에서 어댑터 구현체 import 를 막는다.
 */
class FakeAdminTx implements AdminTxPort {
  private readonly receipts = new Map<string, MintReceipt>();
  private throwOnQuery = false;

  constructor(private readonly steps: Step[]) {}

  setReceipt(txHash: string, receipt: MintReceipt): void {
    this.receipts.set(txHash, receipt);
  }

  failQuery(): void {
    this.throwOnQuery = true;
  }

  getMintReceipt(txHash: string): Promise<MintReceipt | null> {
    this.steps.push({ step: 'getMintReceipt', txHash });
    if (this.throwOnQuery) return Promise.reject(new Error('체인 응답 없음'));
    return Promise.resolve(this.receipts.get(txHash) ?? null);
  }

  // 🔴 복구는 체인에 아무것도 보내지 않는다. 불리면 스펙이 실패해야 한다.
  signMint(): Promise<SignedTx> {
    this.steps.push({ step: 'signMint' });
    throw new Error('복구가 서명하면 안 된다');
  }

  broadcast(): Promise<void> {
    this.steps.push({ step: 'broadcast' });
    throw new Error('복구가 브로드캐스트하면 안 된다');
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

/** 조회 포트의 테스트 더블. */
class FakeChain implements ChainPort {
  private readonly balances = new Map<string, bigint>();

  constructor(private readonly steps: Step[]) {}

  setBalance(account: string, balance: bigint): void {
    this.balances.set(account.toLowerCase(), balance);
  }

  /**
   * 이 스펙은 부르지 않는다 — 재조직 감시 하한이 `FinalityPort` 로 옮겨 갔다
   * (S15P21A503-430). `ChainPort` 를 만족시키기 위해 남긴다.
   *
   * @returns 고정된 최신 블록 번호
   */
  getLatestBlockNumber(): Promise<bigint> {
    return Promise.resolve(1_000n);
  }

  balanceOf(_token: string, account: string): Promise<bigint> {
    this.steps.push({ step: 'balanceOf', account });
    const found = this.balances.get(account.toLowerCase());
    if (found === undefined) return Promise.reject(new Error('잔액 미설정'));
    return Promise.resolve(found);
  }

  getEvents(): Promise<NormalizedChainEvent[]> {
    return Promise.resolve([]);
  }

  isNonceUsed(): Promise<boolean> {
    return Promise.resolve(false);
  }

  previewOdds(): Promise<PreviewOdds> {
    return Promise.resolve({ available: false, netPool: 0n, optionPool: 0n });
  }
}

/** 확정 판정 포트의 테스트 더블. 기본은 정상(FINAL)이다. */
class FakeFinality implements FinalityPort {
  private readonly verdicts = new Map<string, Finality>();

  /**
   * 재조직 감시 하한 (S15P21A503-430).
   *
   * 500 은 옛 `REORG_WATCH_BLOCKS` 기본값에서 이 스펙이 쓰던 최신 1000 을 뺀 값이다 —
   * 하한 계산이 서비스에서 어댑터로 옮겨 갔을 뿐이라 기존 기대값을 그대로 유지한다.
   */
  private watchFloor: bigint | null = 500n;

  constructor(private readonly steps: Step[]) {}

  setVerdict(blockNumber: bigint, verdict: Finality): void {
    this.verdicts.set(blockNumber.toString(), verdict);
  }

  setReorgWatchFloor(floor: bigint | null): void {
    this.watchFloor = floor;
  }

  check(_chainId: number, blockNumber: bigint): Promise<Finality> {
    this.steps.push({ step: 'finality', blockNumber });
    return Promise.resolve(
      this.verdicts.get(blockNumber.toString()) ?? 'FINAL',
    );
  }

  getReorgWatchFloor(): Promise<bigint | null> {
    return Promise.resolve(this.watchFloor);
  }
}

/** 낙오한 충전 줄 하나 (전송은 됐고 민팅 로그는 없다). */
function stranded(id: bigint, attempts = 1, amount = 10_000n) {
  return {
    id,
    userId: 7n,
    amount,
    txHash: TX_HASH,
    mintAttempts: attempts,
    user: { walletAddress: WALLET },
  };
}

/** 성공 영수증 하나. 지갑·금액이 신청과 맞는다. */
function okReceipt(value = 10_000n, to = WALLET.toLowerCase()): MintReceipt {
  return {
    blockNumber: 900n,
    blockHash: BLOCK_HASH,
    status: 1,
    mint: { to, value },
  };
}

interface Mocks {
  service: ChargeRecoveryService;
  adminTx: FakeAdminTx;
  chain: FakeChain;
  finality: FakeFinality;
  steps: Step[];
  ptFindMany: jest.Mock;
  ptFindFirst: jest.Mock;
  ptUpdateMany: jest.Mock;
  chainEventFindMany: jest.Mock;
  queryRaw: jest.Mock;
  userFindUnique: jest.Mock;
}

function createService(maxAttempts = 3): Mocks {
  const steps: Step[] = [];

  const ptFindMany = jest.fn().mockResolvedValue([]);
  const ptFindFirst = jest.fn().mockResolvedValue(null);
  const ptUpdateMany = jest.fn((args: { where: Record<string, unknown> }) => {
    steps.push({ step: 'ptUpdateMany', where: args.where });
    return Promise.resolve({ count: 1 });
  });
  const ptUpdate = jest.fn(
    (args: { where: { id: bigint }; data: Record<string, unknown> }) => {
      steps.push({ step: 'ptUpdate', id: args.where.id, data: args.data });
      return Promise.resolve({ id: args.where.id, userId: 7n });
    },
  );
  const chainEventFindMany = jest.fn().mockResolvedValue([]);
  const queryRaw = jest.fn().mockResolvedValue([]);
  const executeRaw = jest.fn(() => {
    steps.push({ step: 'executeRaw' });
    return Promise.resolve(1);
  });
  const userFindUnique = jest.fn().mockResolvedValue(null);

  const prisma = {
    pointTransaction: {
      findMany: ptFindMany,
      findFirst: ptFindFirst,
      update: ptUpdate,
      updateMany: ptUpdateMany,
    },
    chainEvent: { findMany: chainEventFindMany, findFirst: jest.fn() },
    user: {
      findUnique: userFindUnique,
      // `clawbackSoft` 가 회수 뒤 초과분을 확인할 때 읽는다.
      findUniqueOrThrow: jest
        .fn()
        .mockResolvedValue({ softBalance: 0n, softReserved: 0n }),
    },
    bet: { findFirst: jest.fn().mockResolvedValue(null), update: jest.fn() },
    $queryRaw: queryRaw,
    $executeRaw: executeRaw,
    // 실제 트랜잭션 경계는 실 DB 스펙이 본다. 여기서는 같은 클라이언트로 콜백을 실행한다.
    $transaction: (run: (tx: unknown) => unknown) => run(prisma),
  } as unknown as PrismaService;

  const adminTx = new FakeAdminTx(steps);
  const chain = new FakeChain(steps);
  const finality = new FakeFinality(steps);

  const config = {
    get: (key: string) => {
      if (key === 'CHAIN_ID') return CHAIN_ID;
      if (key === 'CHAIN_POINT_TOKEN_ADDRESS') return TOKEN;
      if (key === 'CHARGE_REMINT_AFTER_MINUTES') return 30;
      if (key === 'CHARGE_REMINT_MAX_ATTEMPTS') return maxAttempts;
      return undefined;
    },
  } as unknown as ConfigService<Env, true>;

  return {
    service: new ChargeRecoveryService(
      prisma,
      adminTx,
      chain,
      finality,
      config,
    ),
    adminTx,
    chain,
    finality,
    steps,
    ptFindMany,
    ptFindFirst,
    ptUpdateMany,
    chainEventFindMany,
    queryRaw,
    userFindUnique,
  };
}

/** 판별 단계에만 후보를 준다. */
function onlyStranded(ptFindMany: jest.Mock, rows: unknown[]): void {
  ptFindMany.mockImplementation((args: { where: { logIndex?: unknown } }) =>
    Promise.resolve(args.where.logIndex === null ? rows : []),
  );
}

/** 사유 문자열을 남긴 `update` 를 찾는다. */
function reasonOf(steps: Step[]): string {
  const marked = steps.find(
    (s) => s.step === 'ptUpdate' && typeof s.data.failReason === 'string',
  );
  return marked?.step === 'ptUpdate' ? String(marked.data.failReason) : '';
}

describe('ChargeRecoveryService — 결과 불명은 보류한다', () => {
  // 🔴 이 스펙이 S15P21A503-336 §2 가 경고한 사고의 가드다.
  it('영수증이 null 이면 Soft 를 걷지 않고 사유만 남긴다', async () => {
    const { service, steps, ptFindMany } = createService();
    onlyStranded(ptFindMany, [stranded(1n)]);

    const result = await service.runOnce();

    expect(reasonOf(steps)).toMatch(/^MINT_UNCONFIRMED: /);
    // 회수는 `$executeRaw` 로 잔액을 건드린다. 한 번도 없어야 한다.
    expect(steps.some((s) => s.step === 'executeRaw')).toBe(false);
    // 상태 전이도 없다.
    expect(steps.some((s) => s.step === 'ptUpdateMany')).toBe(false);
    expect(result).toMatchObject({ scanned: 1, unconfirmed: 1, failed: 0 });
  });

  it('영수증 조회가 실패해도 상태를 바꾸지 않는다', async () => {
    const { service, adminTx, steps, ptFindMany } = createService();
    onlyStranded(ptFindMany, [stranded(1n)]);
    adminTx.failQuery();

    const result = await service.runOnce();

    // 조회 실패는 "안 갔다" 가 아니다. 아무 결론도 내리지 않는다.
    expect(steps.some((s) => s.step === 'ptUpdate')).toBe(false);
    expect(result).toMatchObject({ scanned: 1, unconfirmed: 0, failed: 0 });
  });

  it('한 건의 조회 실패가 나머지 후보를 막지 않는다', async () => {
    const { service, steps, ptFindMany } = createService();
    onlyStranded(ptFindMany, [stranded(1n), stranded(2n)]);

    await service.runOnce();

    const queried = steps.filter((s) => s.step === 'getMintReceipt');
    expect(queried).toHaveLength(2);
  });
});

describe('ChargeRecoveryService — 확정 실패는 접고 회수한다', () => {
  it('영수증 status = 0 이면 FAILED + REFUND_REQUIRED + Soft 회수다', async () => {
    const { service, adminTx, steps, ptFindMany } = createService();
    onlyStranded(ptFindMany, [stranded(1n)]);
    adminTx.setReceipt(TX_HASH, {
      blockNumber: 900n,
      blockHash: BLOCK_HASH,
      status: 0,
      mint: null,
    });

    const result = await service.runOnce();

    // 운영이 환불 대상을 찾는 질의가 `LIKE 'REFUND_REQUIRED:%'` 다 (정책 §5-2).
    const transition = steps.find((s) => s.step === 'ptUpdateMany');
    expect(transition?.step === 'ptUpdateMany' && transition.where).toEqual({
      id: 1n,
      status: 'PAID',
    });
    // 회수가 실제로 돌았다.
    expect(steps.some((s) => s.step === 'executeRaw')).toBe(true);
    expect(result).toMatchObject({ failed: 1, unconfirmed: 0 });
  });

  it('상태 전이를 status = PAID 조건부로 한다 — 중복 회수를 막는다', async () => {
    const { service, adminTx, steps, ptFindMany, ptUpdateMany } =
      createService();
    onlyStranded(ptFindMany, [stranded(1n)]);
    adminTx.setReceipt(TX_HASH, {
      blockNumber: 900n,
      blockHash: BLOCK_HASH,
      status: 0,
      mint: null,
    });
    // 다른 틱이 먼저 접었다 — 0건이 돌아온다.
    ptUpdateMany.mockResolvedValue({ count: 0 });

    await service.runOnce();

    // 읽고 나서 쓰면 둘 다 통과해 Soft 가 두 번 걷힌다.
    expect(steps.some((s) => s.step === 'executeRaw')).toBe(false);
  });

  it('지갑이 다르면 확정 실패로 접는다', async () => {
    const { service, adminTx, ptFindMany } = createService();
    onlyStranded(ptFindMany, [stranded(1n)]);
    adminTx.setReceipt(TX_HASH, okReceipt(10_000n, `0x${'9e'.repeat(20)}`));

    const result = await service.runOnce();

    // 정책 §5-1 ④ 의 "지갑·금액 불일치" 다. status 만으로는 판정할 수 없는 경우다.
    expect(result).toMatchObject({ failed: 1, alerts: 1 });
  });

  it('금액이 다르면 확정 실패로 접는다', async () => {
    const { service, adminTx, ptFindMany } = createService();
    onlyStranded(ptFindMany, [stranded(1n, 1, 10_000n)]);
    adminTx.setReceipt(TX_HASH, okReceipt(9_999n));

    const result = await service.runOnce();

    expect(result).toMatchObject({ failed: 1, alerts: 1 });
  });
});

describe('ChargeRecoveryService — 장기 지연은 사람을 부른다', () => {
  it('시도 상한을 넘기면 수동 확인 표시를 남긴다', async () => {
    const { service, steps, ptFindMany } = createService(3);
    onlyStranded(ptFindMany, [stranded(1n, 3)]);

    const result = await service.runOnce();

    expect(reasonOf(steps)).toMatch(/^MINT_DELAY_MANUAL_REVIEW: /);
    expect(result).toMatchObject({ delayed: 1, unconfirmed: 0, alerts: 1 });
  });

  // 🔴 걷으면 늦게 채굴된 민팅이 잔액 없이 확정된다 (정책 §5-3).
  it('상한을 넘겨도 Soft 를 회수하지 않는다', async () => {
    const { service, steps, ptFindMany } = createService(3);
    onlyStranded(ptFindMany, [stranded(1n, 5)]);

    await service.runOnce();

    expect(steps.some((s) => s.step === 'executeRaw')).toBe(false);
    expect(steps.some((s) => s.step === 'ptUpdateMany')).toBe(false);
  });

  it('상한 미만이면 아직 결과 불명이다', async () => {
    const { service, steps, ptFindMany } = createService(3);
    onlyStranded(ptFindMany, [stranded(1n, 2)]);

    const result = await service.runOnce();

    expect(reasonOf(steps)).toMatch(/^MINT_UNCONFIRMED: /);
    expect(result).toMatchObject({ delayed: 0, unconfirmed: 1 });
  });
});

describe('ChargeRecoveryService — 대사 신호', () => {
  it('민팅은 성공했는데 아무도 좌표를 안 가졌으면 인덱서 지연이다', async () => {
    const { service, adminTx, steps, ptFindMany } = createService();
    onlyStranded(ptFindMany, [stranded(1n)]);
    adminTx.setReceipt(TX_HASH, okReceipt());

    const result = await service.runOnce();

    expect(reasonOf(steps)).toMatch(/^RECONCILE_INDEXER_LAG: /);
    // 상태를 바꾸지 않는다 — 인덱서가 따라잡으면 저절로 연결되고 확정된다.
    expect(steps.some((s) => s.step === 'ptUpdateMany')).toBe(false);
    expect(result).toMatchObject({ alerts: 1, failed: 0 });
  });

  it('다른 줄이 그 좌표를 가졌으면 오귀속으로 표시만 한다', async () => {
    const { service, adminTx, steps, ptFindMany, ptFindFirst } =
      createService();
    onlyStranded(ptFindMany, [stranded(1n)]);
    adminTx.setReceipt(TX_HASH, okReceipt());
    ptFindFirst.mockResolvedValue({ id: 42n });

    const result = await service.runOnce();

    expect(reasonOf(steps)).toMatch(/^RECONCILE_MISATTRIBUTED: /);
    // 🔴 자동 교정하지 않는다. 크레딧을 줄 사이에서 옮기는 일이라 판단이 틀리면 손실이 난다.
    expect(steps.some((s) => s.step === 'executeRaw')).toBe(false);
    expect(steps.some((s) => s.step === 'ptUpdateMany')).toBe(false);
    expect(result).toMatchObject({ alerts: 1, failed: 0 });
  });

  it('영수증은 성공인데 민팅 로그가 없으면 경고만 남긴다', async () => {
    const { service, adminTx, steps, ptFindMany } = createService();
    onlyStranded(ptFindMany, [stranded(1n)]);
    adminTx.setReceipt(TX_HASH, {
      blockNumber: 900n,
      blockHash: BLOCK_HASH,
      status: 1,
      mint: null,
    });

    const result = await service.runOnce();

    // 있을 수 없는 상태다. 무엇으로도 단정하지 않는다.
    expect(steps.some((s) => s.step === 'ptUpdate')).toBe(false);
    expect(result).toMatchObject({ alerts: 1, failed: 0 });
  });
});

describe('ChargeRecoveryService — 재조직은 블록 단위로 판정한다', () => {
  it('같은 블록의 여러 줄에 판정을 한 번만 부른다', async () => {
    const { service, steps, chainEventFindMany } = createService();
    chainEventFindMany.mockResolvedValue([
      { blockNumber: 900n, blockHash: BLOCK_HASH },
    ]);

    await service.runOnce();

    // 🔴 줄 단위로 물으면 같은 질문을 N번 한다. 재조직은 블록 사건이다.
    expect(steps.filter((s) => s.step === 'finality')).toHaveLength(1);
  });

  it('블록마다 중복 없이 뽑는다', async () => {
    const { service, chainEventFindMany } = createService();

    await service.runOnce();

    const calls = chainEventFindMany.mock.calls as [
      { distinct: string[]; where: { blockNumber: { gt: bigint } } },
    ][];
    const args = calls[0]?.[0];
    expect(args.distinct).toEqual(['blockNumber']);
    // 감시 하한은 FinalityPort 가 준다 (S15P21A503-430).
    expect(args.where.blockNumber.gt).toBe(500n);
  });

  it('감시 하한이 0 이면 관측 블록 전부를 본다', async () => {
    const { service, finality, chainEventFindMany } = createService();
    finality.setReorgWatchFloor(0n);

    await service.runOnce();

    const calls = chainEventFindMany.mock.calls as [
      { where: { blockNumber: { gt: bigint } } },
    ][];
    const args = calls[0]?.[0];
    expect(args.where.blockNumber.gt).toBe(0n);
  });

  /**
   * 🔴 하한을 모르는 것과 *"전부 감시 대상"* 은 다르다. `0n` 으로 대신하면 노드가 죽어 있는
   * 동안 확정된 줄 전부를 매 틱 판정하려 들고, 그 판정은 어차피 전부 `UNKNOWN` 이다.
   */
  it('감시 하한을 얻지 못하면 아무것도 조회하지 않는다', async () => {
    const { service, finality, chainEventFindMany } = createService();
    finality.setReorgWatchFloor(null);

    const result = await service.runOnce();

    expect(chainEventFindMany).not.toHaveBeenCalled();
    expect(result.reorgedBlocks).toBe(0);
  });

  it('FINAL 인 블록은 아무것도 하지 않는다', async () => {
    const { service, chainEventFindMany, ptFindMany } = createService();
    chainEventFindMany.mockResolvedValue([
      { blockNumber: 900n, blockHash: BLOCK_HASH },
    ]);

    const result = await service.runOnce();

    expect(result.reorgedBlocks).toBe(0);
    // 영향받은 줄을 찾는 조회 자체가 없다.
    const affectedQuery = (
      ptFindMany.mock.calls as [{ where: Record<string, unknown> }][]
    ).find((c) => c[0].where.blockNumber !== undefined);
    expect(affectedQuery).toBeUndefined();
  });

  it('UNKNOWN 은 재조직으로 치지 않는다', async () => {
    const { service, finality, chainEventFindMany } = createService();
    chainEventFindMany.mockResolvedValue([
      { blockNumber: 900n, blockHash: BLOCK_HASH },
    ]);
    finality.setVerdict(900n, 'UNKNOWN');

    const result = await service.runOnce();

    // 모르는 상태에서 되돌리면 정상 확정을 깨뜨린다.
    expect(result.reorgedBlocks).toBe(0);
  });
});

describe('ChargeRecoveryService — 대사는 정지 상태에서만 한다', () => {
  it('후보 질의가 예약 두 칸이 0 인 사용자만 고른다', async () => {
    const { service, queryRaw } = createService();

    await service.runOnce();

    // `$queryRaw` 는 템플릿 조각 배열을 받는다. 조건 문자열을 합쳐서 본다.
    const calls = queryRaw.mock.calls as [string[]][];
    const sql = (calls[0]?.[0] ?? []).join('?');
    expect(sql).toContain('"softReserved" = 0');
    expect(sql).toContain('"hardReserved" = 0');
    // 마지막 대사 이후 잔액이 바뀐 사람만 — 안 그러면 같은 사람을 영원히 다시 묻는다.
    expect(sql).toContain(
      '"reconciledAt" IS NULL OR "reconciledAt" < "updatedAt"',
    );
  });

  it('미확정 충전이 있으면 체인에 묻지 않는다', async () => {
    const { service, steps, queryRaw, ptFindFirst } = createService();
    queryRaw.mockResolvedValue([{ id: 7n }]);
    // `isQuiescent` 의 사용자 조회는 통과시키고 미확정 충전에서 막는다.
    ptFindFirst.mockResolvedValue({ id: 1n });

    const result = await service.runOnce();

    expect(steps.some((s) => s.step === 'balanceOf')).toBe(false);
    expect(result.reconciled).toBe(0);
  });

  it('정지 상태이고 값이 같으면 조용하다', async () => {
    const { service, chain, queryRaw, userFindUnique } = createService();
    queryRaw.mockResolvedValue([{ id: 7n }]);
    userFindUnique
      .mockResolvedValueOnce({ softReserved: 0n, hardReserved: 0n })
      .mockResolvedValueOnce({ walletAddress: WALLET, hardBalance: 1_000n });
    chain.setBalance(WALLET, 1_000n);

    const result = await service.runOnce();

    expect(result).toMatchObject({ reconciled: 1, alerts: 0 });
  });

  it('정지 상태에서 값이 다르면 경보하되 잔액을 고치지 않는다', async () => {
    const { service, chain, steps, queryRaw, userFindUnique, ptFindFirst } =
      createService();
    queryRaw.mockResolvedValue([{ id: 7n }]);
    userFindUnique
      .mockResolvedValueOnce({ softReserved: 0n, hardReserved: 0n })
      .mockResolvedValueOnce({ walletAddress: WALLET, hardBalance: 1_000n });
    chain.setBalance(WALLET, 900n);
    // 표식을 붙일 최근 충전 줄
    ptFindFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 5n });

    const result = await service.runOnce();

    expect(result).toMatchObject({ reconciled: 1, alerts: 1 });
    expect(reasonOf(steps)).toMatch(/^RECONCILE_BALANCE_MISMATCH: /);
    // 🔴 원인을 모르는 채로 체인에 맞추면 놓친 이벤트가 나중에 두 번 반영된다.
    expect(steps.some((s) => s.step === 'ptUpdateMany')).toBe(false);
  });

  it('잔액 조회가 실패하면 그 사용자만 건너뛴다', async () => {
    const { service, queryRaw, userFindUnique } = createService();
    queryRaw.mockResolvedValue([{ id: 7n }]);
    userFindUnique
      .mockResolvedValueOnce({ softReserved: 0n, hardReserved: 0n })
      .mockResolvedValueOnce({ walletAddress: WALLET, hardBalance: 1_000n });
    // setBalance 를 안 했으므로 FakeChain 이 던진다.

    const result = await service.runOnce();

    // 조회 실패를 0 으로 읽으면 그것이 곧 거짓 경보다.
    expect(result).toMatchObject({ reconciled: 0, alerts: 0 });
  });
});

describe('ChargeRecoveryService — 복구는 체인에 아무것도 보내지 않는다', () => {
  // 🔴 완료 기준 "중복 민팅 방지". 전송 워커와 후보를 다투지 않는다는 증거다.
  it('모든 경로에서 signMint · broadcast 가 0회다', async () => {
    const { service, adminTx, steps, ptFindMany, chainEventFindMany } =
      createService();
    onlyStranded(ptFindMany, [stranded(1n), stranded(2n, 9)]);
    adminTx.setReceipt(TX_HASH, okReceipt());
    chainEventFindMany.mockResolvedValue([
      { blockNumber: 900n, blockHash: BLOCK_HASH },
    ]);

    await service.runOnce();

    expect(steps.some((s) => s.step === 'signMint')).toBe(false);
    expect(steps.some((s) => s.step === 'broadcast')).toBe(false);
  });

  it('후보가 없으면 체인을 한 번만 부른다 — 최신 블록 조회뿐', async () => {
    const { service, steps } = createService();

    const result = await service.runOnce();

    expect(steps.filter((s) => s.step === 'getMintReceipt')).toHaveLength(0);
    expect(steps.filter((s) => s.step === 'balanceOf')).toHaveLength(0);
    expect(result).toEqual({
      scanned: 0,
      unconfirmed: 0,
      failed: 0,
      delayed: 0,
      reorgedBlocks: 0,
      reorgHandled: 0,
      reconciled: 0,
      alerts: 0,
    });
  });
});

describe('ChargeRecoveryService — 판별 후보 조건', () => {
  it('좌표가 다 찬 줄은 집지 않는다 — 확정 판정의 것이다', async () => {
    const { service, ptFindMany } = createService();

    await service.runOnce();

    const calls = ptFindMany.mock.calls as [
      { where: Record<string, unknown> },
    ][];
    const strandedQuery = calls.find((c) => c[0].where.logIndex === null);
    expect(strandedQuery?.[0].where).toMatchObject({
      direction: 'CHARGE',
      status: 'PAID',
      chainId: CHAIN_ID,
      txHash: { not: null },
      logIndex: null,
    });
  });

  it('임계 시간을 분 단위로 읽어 후보를 거른다', async () => {
    const { service, ptFindMany } = createService();
    const now = new Date('2026-09-10T12:00:00.000Z');

    await service.runOnce(now);

    const calls = ptFindMany.mock.calls as [
      { where: { logIndex?: unknown; updatedAt?: { lte: Date } } },
    ][];
    const strandedQuery = calls.find((c) => c[0].where.logIndex === null);
    // 30분 — 판별 임계에 새 변수를 만들지 않고 재전송 임계를 재사용한다.
    expect(strandedQuery?.[0].where.updatedAt?.lte).toEqual(
      new Date('2026-09-10T11:30:00.000Z'),
    );
  });
});
