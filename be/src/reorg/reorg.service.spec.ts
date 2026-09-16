import type { ConfigService } from '@nestjs/config';
import type {
  Finality,
  FinalityPort,
  FinalizedHead,
} from '../clients/chain/finality.port';
import type { Env } from '../common/config/env.schema';
import { PrismaService } from '../common/prisma/prisma.service';
import { REORG_REASON } from './reorg-reason';
import { ReorgService } from './reorg.service';

/**
 * 재조직 감지·처방 서비스 (S15P21A503-431).
 *
 * ## 이 스펙이 지키는 것
 *
 * 티켓의 완료 기준이 *"뒤집힌 블록 하나를 감지하면 그 블록의 모든 도메인 영향을 한 번에
 * 집어낸다"* 이므로 셋을 단정한다.
 *
 * 1. 🔴 **블록 단위로 판정한다** — 한 블록에 무엇이 몇 건 들었든 `check()` 는 1회다.
 *    359 에서 옮겨 온 스펙이고, 이관으로 동작이 바뀌지 않았다는 증거이기도 하다
 * 2. 🔴 **충전만 자동 처방을 갖는다** — 나머지 도메인은 잔액·상태를 **한 칸도** 안 건드린다.
 *    이것이 계획서 §1-3·§3-4 의 코드 표현이다
 * 3. 🔴 **모르는 상태에서 되돌리지 않는다** — `UNKNOWN`·`FINAL` 은 재조직이 아니다
 *
 * 충전 처방의 세부(좌표 재연결 · 음수 가드)는 359 에서 그대로 옮겨 왔다.
 */

const CHAIN_ID = 31337;
const BLOCK_HASH = `0x${'b'.repeat(64)}`;
const TX_HASH = `0x${'a'.repeat(64)}`;

/** 목이 관찰한 한 걸음. */
type Step =
  | { step: 'finality'; blockNumber: bigint }
  | { step: 'ptUpdate'; id: bigint; data: Record<string, unknown> }
  | { step: 'ptUpdateMany'; where: Record<string, unknown> }
  | {
      step: 'betUpdateMany';
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }
  | { step: 'executeRaw' }
  /** I2 면제 스위치 (S15P21A503-445). 무엇을 켰는지까지 단정하려고 SQL 을 담는다. */
  | { step: 'executeRawUnsafe'; sql: string };

/** 확정 판정 포트의 테스트 더블. 기본은 정상(FINAL)이다. */
class FakeFinality implements FinalityPort {
  private readonly verdicts = new Map<string, Finality>();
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

  /** 이 서비스는 부르지 않는다 — safeHead 는 인덱서의 몫이다 (S15P21A503-509). */
  getFinalizedHead(): Promise<FinalizedHead> {
    return Promise.resolve({ kind: 'UNSUPPORTED' });
  }
}

interface Mocks {
  service: ReorgService;
  finality: FakeFinality;
  steps: Step[];
  chainEventFindMany: jest.Mock;
  chainEventFindFirst: jest.Mock;
  ptFindMany: jest.Mock;
  ptFindUnique: jest.Mock;
  ptUpdateMany: jest.Mock;
  betFindUnique: jest.Mock;
  betFindMany: jest.Mock;
  betUpdateMany: jest.Mock;
  userFindUnique: jest.Mock;
  /** 잔액을 바꾸는 **유일한** 통로. 불리지 않았으면 잔액이 불변이라는 뜻이다. */
  executeRaw: jest.Mock;
}

function createService(): Mocks {
  const steps: Step[] = [];

  const chainEventFindMany = jest.fn().mockResolvedValue([]);
  const chainEventFindFirst = jest.fn().mockResolvedValue(null);
  const ptFindMany = jest.fn().mockResolvedValue([]);
  const ptFindUnique = jest.fn().mockResolvedValue(null);
  const ptUpdate = jest.fn(
    (args: { where: { id: bigint }; data: Record<string, unknown> }) => {
      steps.push({ step: 'ptUpdate', id: args.where.id, data: args.data });
      return Promise.resolve({ id: args.where.id });
    },
  );
  const ptUpdateMany = jest.fn((args: { where: Record<string, unknown> }) => {
    steps.push({ step: 'ptUpdateMany', where: args.where });
    return Promise.resolve({ count: 1 });
  });
  const betFindUnique = jest.fn().mockResolvedValue(null);
  const betFindMany = jest.fn().mockResolvedValue([]);
  const betUpdateMany = jest.fn(
    (args: {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    }) => {
      steps.push({
        step: 'betUpdateMany',
        where: args.where,
        data: args.data,
      });
      return Promise.resolve({ count: 1 });
    },
  );
  const userFindUnique = jest.fn().mockResolvedValue(null);
  const executeRaw = jest.fn(() => {
    steps.push({ step: 'executeRaw' });
    return Promise.resolve(1);
  });
  /**
   * 되돌림이 I2 면제 스위치를 켜는 자리다 (S15P21A503-445). SQL 문자열을 그대로 담아
   * 두어 아래 스펙이 *"무엇을 켰는지"* 까지 단정할 수 있게 한다.
   */
  const executeRawUnsafe = jest.fn((sql: string) => {
    steps.push({ step: 'executeRawUnsafe', sql });
    return Promise.resolve(1);
  });

  const prisma = {
    chainEvent: {
      findMany: chainEventFindMany,
      findFirst: chainEventFindFirst,
    },
    pointTransaction: {
      findMany: ptFindMany,
      findUnique: ptFindUnique,
      update: ptUpdate,
      updateMany: ptUpdateMany,
    },
    bet: {
      findUnique: betFindUnique,
      findMany: betFindMany,
      updateMany: betUpdateMany,
    },
    user: { findUnique: userFindUnique },
    $executeRaw: executeRaw,
    $executeRawUnsafe: executeRawUnsafe,
    // 실제 트랜잭션 경계는 실 DB 스펙이 본다. 여기서는 같은 클라이언트로 콜백을 실행한다.
    $transaction: (run: (tx: unknown) => unknown) => run(prisma),
  } as unknown as PrismaService;

  const finality = new FakeFinality(steps);

  const config = {
    get: (key: string) => (key === 'CHAIN_ID' ? CHAIN_ID : undefined),
  } as unknown as ConfigService<Env, true>;

  return {
    service: new ReorgService(prisma, finality, config),
    finality,
    steps,
    chainEventFindMany,
    chainEventFindFirst,
    ptFindMany,
    ptFindUnique,
    ptUpdateMany,
    betFindUnique,
    betFindMany,
    betUpdateMany,
    userFindUnique,
    executeRaw,
  };
}

/**
 * 서비스가 한 블록에서 읽는 이벤트 한 건.
 *
 * `args` 는 `BetRejected` 갈래만 읽는다 (S15P21A503-640). 스키마가 `args Json` 이라
 * 실제로는 항상 있지만, 기존 시나리오를 전부 고치지 않으려고 기본값을 둔다.
 */
interface ObservedEvent {
  eventName: string;
  txHash: string;
  logIndex: number;
  args?: Record<string, unknown>;
}

/**
 * 관측 블록 목록과 그 블록의 이벤트 목록을 한 목에서 나눠 준다.
 *
 * 서비스가 `chainEvent.findMany` 를 두 번 다르게 부른다 — 감지는 `distinct` 로 블록만,
 * 분기는 한 블록의 이벤트 전부를. `distinct` 유무로 가른다.
 */
function stubChainEvents(
  chainEventFindMany: jest.Mock,
  blocks: { blockNumber: bigint; blockHash: string }[],
  events: ObservedEvent[],
): void {
  const withArgs = events.map((event) => ({ args: {}, ...event }));
  chainEventFindMany.mockImplementation((args: { distinct?: unknown }) =>
    Promise.resolve(args.distinct === undefined ? withArgs : blocks),
  );
}

/** `bets` 에 실제로 쓴 사유 문자열을 꺼낸다. */
function betReasonOf(steps: Step[]): string {
  const marked = steps.find((s) => s.step === 'betUpdateMany');
  return marked?.step === 'betUpdateMany' &&
    typeof marked.data.failReason === 'string'
    ? marked.data.failReason
    : '';
}

/** 뒤집힌 블록 하나를 세팅한다. */
function reorgedBlock(
  mocks: Mocks,
  events: ObservedEvent[] = [],
  blockNumber = 900n,
): void {
  mocks.finality.setVerdict(blockNumber, 'REORGED');
  stubChainEvents(
    mocks.chainEventFindMany,
    [{ blockNumber, blockHash: BLOCK_HASH }],
    events,
  );
}

describe('ReorgService — 블록 단위로 판정한다', () => {
  it('한 블록에 이벤트가 여럿이어도 판정을 한 번만 부른다', async () => {
    const mocks = createService();
    reorgedBlock(mocks, [
      { eventName: 'BetPlaced', txHash: TX_HASH, logIndex: 0 },
      { eventName: 'Claimed', txHash: TX_HASH, logIndex: 1 },
      { eventName: 'EventSettled', txHash: TX_HASH, logIndex: 2 },
    ]);

    await mocks.service.runOnce();

    // 🔴 줄 단위로 물으면 같은 질문을 N번 한다. 재조직은 블록 사건이다.
    expect(mocks.steps.filter((s) => s.step === 'finality')).toHaveLength(1);
  });

  it('블록마다 중복 없이 뽑는다', async () => {
    const { service, chainEventFindMany } = createService();

    await service.runOnce();

    expect(chainEventFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ distinct: ['blockNumber'] }),
    );
  });

  it('감시 하한 위의 블록만 본다', async () => {
    const { service, finality, chainEventFindMany } = createService();
    finality.setReorgWatchFloor(700n);

    await service.runOnce();

    expect(chainEventFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { chainId: CHAIN_ID, blockNumber: { gt: 700n } },
      }),
    );
  });

  it('감시 하한을 얻지 못하면 아무것도 조회하지 않는다', async () => {
    const { service, finality, chainEventFindMany } = createService();
    finality.setReorgWatchFloor(null);

    const result = await service.runOnce();

    // 🔴 `0n`(전부 감시) 으로 대신하면 판정 불가한 블록을 매 틱 전부 훑는다.
    expect(chainEventFindMany).not.toHaveBeenCalled();
    expect(result.reorgedBlocks).toBe(0);
  });

  it('FINAL 인 블록은 아무것도 하지 않는다', async () => {
    const mocks = createService();
    stubChainEvents(
      mocks.chainEventFindMany,
      [{ blockNumber: 900n, blockHash: BLOCK_HASH }],
      [],
    );

    const result = await mocks.service.runOnce();

    expect(result.reorgedBlocks).toBe(0);
    expect(mocks.ptFindMany).not.toHaveBeenCalled();
  });

  it('UNKNOWN 은 재조직으로 치지 않는다', async () => {
    const mocks = createService();
    mocks.finality.setVerdict(900n, 'UNKNOWN');
    stubChainEvents(
      mocks.chainEventFindMany,
      [{ blockNumber: 900n, blockHash: BLOCK_HASH }],
      [],
    );

    const result = await mocks.service.runOnce();

    // 모르는 상태에서 되돌리면 정상 확정을 깨뜨린다.
    expect(result.reorgedBlocks).toBe(0);
    expect(mocks.ptFindMany).not.toHaveBeenCalled();
  });
});

describe('ReorgService — 충전은 359 처방 그대로다', () => {
  it('미확정 줄은 재채굴된 좌표로 다시 짚는다', async () => {
    const mocks = createService();
    reorgedBlock(mocks);
    mocks.ptFindMany.mockResolvedValue([
      {
        id: 1n,
        userId: 7n,
        amount: 10_000n,
        status: 'PAID',
        txHash: TX_HASH,
        logIndex: 3,
      },
    ]);
    mocks.chainEventFindFirst.mockResolvedValue({
      blockNumber: 950n,
      logIndex: 5,
    });

    const result = await mocks.service.runOnce();

    const update = mocks.steps.find((s) => s.step === 'ptUpdate');
    expect(update?.step === 'ptUpdate' && update.data).toMatchObject({
      blockNumber: 950n,
      logIndex: 5,
    });
    expect(result.chargeHandled).toBe(1);
  });

  it('재채굴 관측이 없으면 좌표를 비운다', async () => {
    const mocks = createService();
    reorgedBlock(mocks);
    mocks.ptFindMany.mockResolvedValue([
      {
        id: 1n,
        userId: 7n,
        amount: 10_000n,
        status: 'PAID',
        txHash: TX_HASH,
        logIndex: 3,
      },
    ]);

    await mocks.service.runOnce();

    const update = mocks.steps.find((s) => s.step === 'ptUpdate');
    expect(update?.step === 'ptUpdate' && update.data).toMatchObject({
      blockNumber: null,
      logIndex: null,
    });
  });

  it('확정 줄은 COMPLETED → PAID 로 되돌린다', async () => {
    const mocks = createService();
    reorgedBlock(mocks);
    mocks.ptFindMany.mockResolvedValue([
      {
        id: 1n,
        userId: 7n,
        amount: 10_000n,
        status: 'COMPLETED',
        txHash: TX_HASH,
        logIndex: 3,
      },
    ]);

    const result = await mocks.service.runOnce();

    // 조건부 전이가 중복 되돌림을 막는다.
    const transition = mocks.steps.find((s) => s.step === 'ptUpdateMany');
    expect(transition?.step === 'ptUpdateMany' && transition.where).toEqual({
      id: 1n,
      status: 'COMPLETED',
    });
    expect(result.chargeHandled).toBe(1);
  });

  /**
   * 🔴 **되돌림만 I2 상한 검사를 면제한다** (S15P21A503-445, ADR-0010).
   *
   * DB 에 `users_reservation_bounds` 지연 제약 트리거가 걸려 있어 커밋 시점에
   * `hardReserved > hardBalance` 면 트랜잭션을 거부한다. 그런데 되돌림은 정책 §5-1 ⑤
   * 대로 **그 상태를 의도적으로 남기는 유일한 경로**다 — 면제하지 않으면 되돌림 자체가
   * 커밋에서 실패해 충전이 `COMPLETED` 로 남는다(전체 e2e 에서 실제로 1건 깨졌다).
   *
   * ⚠️ **e2e 로는 이것을 못 잡는다.** 면제가 빠져도 실 DB 스펙은 *"되돌림이 실패했다"*
   * 만 보여 주지 원인이 스위치인지 알려 주지 않고, 무엇보다 이 스위치가 **다른 경로로
   * 새지 않는다**는 것은 여기서 호출 자체를 세어야 확인된다.
   */
  it('🔴 되돌림 트랜잭션이 I2 면제 스위치를 켠다', async () => {
    const mocks = createService();
    reorgedBlock(mocks);
    mocks.ptFindMany.mockResolvedValue([
      {
        id: 1n,
        userId: 7n,
        amount: 10_000n,
        status: 'COMPLETED',
        txHash: TX_HASH,
        logIndex: 3,
      },
    ]);

    await mocks.service.runOnce();

    const exemptions = mocks.steps.filter((s) => s.step === 'executeRawUnsafe');
    // 켜는 곳은 되돌림 한 곳뿐이다. 늘어나면 보증이 사라진다.
    expect(exemptions).toHaveLength(1);
    expect(exemptions[0]).toMatchObject({
      sql: "SET LOCAL app.allow_over_reservation = 'on'",
    });
  });

  it('🔴 되돌리면 잔액이 음수가 되면 되돌리지 않고 사람을 부른다', async () => {
    const mocks = createService();
    reorgedBlock(mocks);
    mocks.ptFindMany.mockResolvedValue([
      {
        id: 1n,
        userId: 7n,
        amount: 10_000n,
        status: 'COMPLETED',
        txHash: TX_HASH,
        logIndex: 3,
      },
    ]);
    // `revertToSoft` 는 `hardBalance >= amount` 를 WHERE 에 걸고, 0행이면 음수가 된다는
    // 뜻이라 false 를 돌려준다. 그 조건부 UPDATE 를 0행으로 만든다.
    mocks.executeRaw.mockImplementation(() => {
      mocks.steps.push({ step: 'executeRaw' });
      return Promise.resolve(0);
    });

    const result = await mocks.service.runOnce();

    const reason = mocks.steps.find(
      (s) => s.step === 'ptUpdate' && typeof s.data.failReason === 'string',
    );
    expect(
      reason?.step === 'ptUpdate' && String(reason.data.failReason),
    ).toContain(REORG_REASON.UNRECOVERABLE);
    // 되돌리지 못했으므로 처리 건수에 세지 않는다.
    expect(result.chargeHandled).toBe(0);
    expect(result.alerts).toBeGreaterThan(1);
  });
});

describe('ReorgService — 나머지 도메인은 잔액을 건드리지 않는다', () => {
  /** 잔액을 바꾸는 유일한 통로는 `$executeRaw` 다. 그것이 안 불리면 잔액은 불변이다. */
  const touchedBalance = (steps: Step[]): boolean =>
    steps.some((s) => s.step === 'executeRaw');

  it('베팅 확정이 뒤집히면 표식만 남기고 상태·잔액을 안 바꾼다', async () => {
    const mocks = createService();
    reorgedBlock(mocks, [
      { eventName: 'BetPlaced', txHash: TX_HASH, logIndex: 0 },
    ]);
    mocks.betFindUnique.mockResolvedValue({ id: 42n });

    const result = await mocks.service.runOnce();

    const marked = mocks.steps.find((s) => s.step === 'betUpdateMany');
    expect(marked?.step === 'betUpdateMany' && marked.where).toEqual({
      id: { in: [42n] },
    });
    // 🔴 `QUEUED` 로 되돌리면 릴레이어가 같은 논스를 재전송한다 (계획서 §3-4).
    expect(betReasonOf(mocks.steps)).toContain(REORG_REASON.MANUAL_REVIEW);
    expect(touchedBalance(mocks.steps)).toBe(false);
    expect(result.flagged).toBe(1);
  });

  it('수령이 뒤집히면 claimTxHash 로 찾아 표식만 남긴다', async () => {
    const mocks = createService();
    reorgedBlock(mocks, [
      { eventName: 'Claimed', txHash: TX_HASH, logIndex: 0 },
    ]);
    mocks.betFindMany.mockResolvedValue([{ id: 7n }]);

    const result = await mocks.service.runOnce();

    // 수령은 블록 좌표를 안 남긴다 — `claimTxHash` 가 유일한 열쇠다.
    expect(mocks.betFindMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { claimTxHash: TX_HASH } }),
    );
    expect(touchedBalance(mocks.steps)).toBe(false);
    expect(result.flagged).toBe(1);
  });

  it('인출 소각이 뒤집히면 원장 줄에 표식만 남긴다', async () => {
    const mocks = createService();
    reorgedBlock(mocks, [
      { eventName: 'Withdrawn', txHash: TX_HASH, logIndex: 0 },
    ]);
    mocks.ptFindUnique.mockResolvedValue({ id: 11n });

    const result = await mocks.service.runOnce();

    const marked = mocks.steps.find((s) => s.step === 'ptUpdateMany');
    expect(marked?.step === 'ptUpdateMany' && marked.where).toEqual({
      id: { in: [11n] },
    });
    expect(touchedBalance(mocks.steps)).toBe(false);
    expect(result.flagged).toBe(1);
  });

  it('정산은 사유 칸이 없어 경보만 낸다', async () => {
    const mocks = createService();
    reorgedBlock(mocks, [
      { eventName: 'EventSettled', txHash: TX_HASH, logIndex: 0 },
    ]);

    const result = await mocks.service.runOnce();

    expect(mocks.betUpdateMany).not.toHaveBeenCalled();
    expect(mocks.ptUpdateMany).not.toHaveBeenCalled();
    expect(touchedBalance(mocks.steps)).toBe(false);
    // 블록 자체의 경보 + 정산 경보.
    expect(result.alerts).toBe(2);
    expect(result.flagged).toBe(0);
  });

  it('🔴 미매핑 이벤트도 조용히 흘리지 않는다', async () => {
    const mocks = createService();
    reorgedBlock(mocks, [
      { eventName: 'SomethingNew', txHash: TX_HASH, logIndex: 0 },
    ]);

    const result = await mocks.service.runOnce();

    // 핸들러를 추가하고 분기를 빠뜨리면 여기서 경보가 난다.
    expect(result.alerts).toBe(2);
  });

  it('Transfer 는 충전 처방이 집으므로 두 번 세지 않는다', async () => {
    const mocks = createService();
    reorgedBlock(mocks, [
      { eventName: 'Transfer', txHash: TX_HASH, logIndex: 0 },
    ]);

    const result = await mocks.service.runOnce();

    // 충전 후보가 없으므로 블록 경보 하나뿐이다.
    expect(result.alerts).toBe(1);
    expect(result.flagged).toBe(0);
  });

  it('반영한 줄이 DB 에 없으면 경보를 내지 않는다', async () => {
    const mocks = createService();
    reorgedBlock(mocks, [
      { eventName: 'BetPlaced', txHash: TX_HASH, logIndex: 0 },
    ]);

    const result = await mocks.service.runOnce();

    // 인덱서가 그 이벤트를 아직 안 읽었다 — 되돌릴 것이 없다.
    expect(result.flagged).toBe(0);
    expect(result.alerts).toBe(1);
  });
});

/**
 * 🔴 **재조직된 `BetRejected` 가 표식을 남긴다** (S15P21A503-640).
 *
 * ## 이 describe 가 생긴 이유
 *
 * 431 이 재조직 표식을 만든 뒤로 **`BetRejected` 시나리오가 한 건도 없었다**(grep 0건).
 * 그 사이 `FLAG_TARGET.BetRejected` 는 `'BET_COORD'` 였는데, 거절 핸들러는 좌표를 안
 * 남긴다 — 즉 **조회가 언제나 0건**이라 선언만 있고 효과가 없었다. 테스트가 없어서
 * 아무도 몰랐다.
 *
 * ## 무엇으로 찾는가
 *
 * `chain_events.args` 의 `(bettor, nonce)` 다. 좌표를 쓰게 고치는 길도 있었지만, 그러면
 * **거절 행 재활용이 낡은 좌표를 물려받아** 엉뚱한 베팅에 표식이 붙는다 —
 * S15P21A503-512 가 *"거절 행에 좌표가 없어서"* 성립하지 않는다고 닫은 그 문제다.
 */
describe('ReorgService — 재조직된 BetRejected (S15P21A503-640)', () => {
  const BETTOR = `0x${'1'.repeat(40)}`;
  const NONCE = '12345678901234567890';

  /** 뒤집힌 `BetRejected` 한 건이 든 블록. */
  function rejectedBlock(mocks: Mocks, args: Record<string, unknown>): void {
    reorgedBlock(mocks, [
      { eventName: 'BetRejected', txHash: TX_HASH, logIndex: 3, args },
    ]);
  }

  /**
   * 정상 인수.
   *
   * ⚠️ **`reason` 이 문자열이다.** 체인 인수는 `chain_events.args` 에 JSON 으로 저장되고
   * 수치는 문자열로 직렬화된다 — 파서도 그렇게 검사한다(`숫자를 주면 "문자열이 아니다"`).
   * 주소는 파서가 `getAddress().toLowerCase()` 로 정규화한다.
   */
  function validArgs(): Record<string, unknown> {
    return { bettor: BETTOR, nonce: NONCE, reason: '1' };
  }

  /**
   * 뒤집힌 블록 하나가 **그 자체로** 남기는 경보 수.
   *
   * `runOnce` 가 재조직을 감지한 자리에서 이미 `alerts += 1` 을 한다(`reorg.service.ts`
   * 의 *"재조직 감지 — blockNumber=…"*). 아래 단정이 이 값을 더해 세는 이유다 —
   * 빼고 쓰면 **기준선을 내 경보로 착각**한다.
   */
  const BLOCK_ALERT = 1;

  it('🔴 그 베팅에 REORG_MANUAL_REVIEW 표식을 남긴다', async () => {
    const mocks = createService();
    rejectedBlock(mocks, validArgs());
    mocks.betFindMany.mockResolvedValue([{ id: 77n }]);

    const result = await mocks.service.runOnce();

    // 🔴 이 단정이 이 티켓의 전부다. 고치기 전에는 언제나 0건이었다.
    expect(betReasonOf(mocks.steps)).toContain(REORG_REASON.MANUAL_REVIEW);
    expect(result.flagged).toBe(1);
    expect(result.alerts).toBe(BLOCK_ALERT + 1);

    const marked = mocks.steps.find((s) => s.step === 'betUpdateMany');
    expect(marked?.step === 'betUpdateMany' && marked.where).toEqual({
      id: { in: [77n] },
    });
  });

  it('좌표가 아니라 (지갑, 논스) 로 찾는다', async () => {
    const mocks = createService();
    rejectedBlock(mocks, validArgs());
    mocks.betFindMany.mockResolvedValue([{ id: 77n }]);

    await mocks.service.runOnce();

    // 🔴 좌표 조회를 쓰면 안 된다 — 거절 행에는 좌표가 없다.
    expect(mocks.betFindUnique).not.toHaveBeenCalled();
    expect(mocks.betFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        // 파서가 getAddress().toLowerCase() 를 돌려준다. 표기가 어긋나면 조용히 0건이 된다.
        where: { walletAddress: BETTOR.toLowerCase(), nonce: NONCE },
        take: 2,
      }),
    );
  });

  /**
   * 🔴 **가장 위험한 경우다.**
   *
   * 거절된 행은 사용자가 다시 베팅하면 **재활용된다**(`bets.service.ts`). 재활용은 논스를
   * 갈아 끼우므로 옛 논스로는 안 찾힌다. 그 베팅은 이미 없다 — 표식을 찍을 자리가 없다.
   *
   * ⚠️ **재활용된 새 베팅에 찍으면 안 된다.** 그것은 다른 베팅이고, 찍으면 512 가 다룬
   * *"엉뚱한 행에 표식"* 이 된다. 그래서 **표식 없이 경보만** 남긴다.
   *
   * 고치기 전에는 이 경우가 `flagged=0, alerts=0` 으로 **완전히 조용**했다.
   */
  it('🔴 대상을 못 찾으면 표식 없이 경보만 남긴다 (재활용된 경우)', async () => {
    const mocks = createService();
    rejectedBlock(mocks, validArgs());
    mocks.betFindMany.mockResolvedValue([]);

    const result = await mocks.service.runOnce();

    expect(mocks.steps.some((s) => s.step === 'betUpdateMany')).toBe(false);
    expect(result.flagged).toBe(0);
    // 🔴 여기가 요점이다. 0건이어도 사람을 불러야 한다.
    expect(result.alerts).toBe(BLOCK_ALERT + 1);
  });

  /**
   * `(지갑, 논스)` 는 유니크가 아니다 — `handleBetRejected` 의 `findBet` 도 `take: 2` 로
   * 읽고 `'ambiguous'` 를 따로 다룬다. 어느 쪽인지 모르는 채 찍으면 틀린 행을 건드린다.
   */
  it('같은 (지갑, 논스) 가 둘이면 찍지 않고 경보만 남긴다', async () => {
    const mocks = createService();
    rejectedBlock(mocks, validArgs());
    mocks.betFindMany.mockResolvedValue([{ id: 77n }, { id: 78n }]);

    const result = await mocks.service.runOnce();

    expect(mocks.steps.some((s) => s.step === 'betUpdateMany')).toBe(false);
    expect(result.flagged).toBe(0);
    expect(result.alerts).toBe(BLOCK_ALERT + 1);
  });

  it('인수가 깨져 있어도 멈추지 않고 경보만 남긴다', async () => {
    const mocks = createService();
    // bettor 가 주소가 아니다 — 파서가 실패한다.
    rejectedBlock(mocks, {
      bettor: 'not-an-address',
      nonce: NONCE,
      reason: '1',
    });

    const result = await mocks.service.runOnce();

    // 🔴 던지면 그 블록의 나머지 도메인 처방까지 멈춘다.
    expect(mocks.steps.some((s) => s.step === 'betUpdateMany')).toBe(false);
    expect(result.alerts).toBe(BLOCK_ALERT + 1);
    expect(mocks.betFindMany).not.toHaveBeenCalled();
  });

  it('잔액을 한 칸도 건드리지 않는다', async () => {
    const mocks = createService();
    rejectedBlock(mocks, validArgs());
    mocks.betFindMany.mockResolvedValue([{ id: 77n }]);

    await mocks.service.runOnce();

    // 431 의 규칙 — 자동 처방이 없는 도메인은 표식만 남긴다.
    expect(mocks.executeRaw).not.toHaveBeenCalled();
  });
});
