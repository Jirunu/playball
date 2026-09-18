import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import { CHAIN_PORT, type ChainPort } from '../src/clients/chain/chain.port';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { reconcileUser } from '../src/reconcile/reconcile.report';
import { ReconcileService } from '../src/reconcile/reconcile.service';

/**
 * 잔액 대사 도구 통합 테스트 (S15P21A503-586).
 *
 * ## 무엇을 보는가
 *
 * 티켓이 요구한 것은 하나다 — *"**일부러 어긋낸 계정**을 만들어 실제로 검출되는지 확인한다."*
 *
 * 그래서 네 기준을 **각각 하나씩** 깨뜨린 계정을 만든다. 한 계정에 여러 개를 깨뜨리면
 * *"뭔가 걸렸다"* 만 알 수 있고 **어느 기준이 그것을 잡았는지** 모른다.
 *
 * ## 🔴 대사가 아무것도 고치지 않는지도 본다
 *
 * 티켓의 두 번째 요구다. 어긋난 계정을 대사한 **뒤에도 DB 가 한 칸도 안 바뀌어야** 한다.
 * 이 단정이 없으면 나중에 누군가 "이왕 찾았으니 고치자" 를 넣어도 테스트가 통과한다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 */

/** 이 파일이 만들고 이 파일이 지우는 전용 계정 접두사 */
const PREFIX = 'e2e-reconcile-';

/** 목 체인이 돌려줄 잔액. I7 케이스가 이 값과 DB 를 견준다 */
const ON_CHAIN = 10_000n;

describe('잔액 대사 도구 (통합)', () => {
  let prisma: PrismaService;
  let service: ReconcileService;
  let chain: MockChainAdapter;
  let rpcChain: ChainPort;

  beforeEach(async () => {
    chain = new MockChainAdapter();

    const moduleRef = await Test.createTestingModule({
      // 🔴 `rpc` 로 둬야 서비스가 I7 을 본다. 목 어댑터면 건너뛰는 것이 정상 동작이고
      // (그 자체를 아래에서 따로 검증한다), 여기서는 판정식을 보려는 것이다.
      imports: [
        testConfigModule({
          CHAIN_ADAPTER: 'rpc',
          CHAIN_RPC_URL: 'http://127.0.0.1:8545',
          CHAIN_MARKET_ADDRESS: `0x${'1'.repeat(40)}`,
          CHAIN_POINT_TOKEN_ADDRESS: `0x${'2'.repeat(40)}`,
          // 🔴 S15P21A503-761 부터 rpc 모드의 필수 값이다. 이 스펙의 관심사는 아니지만
          // 없으면 env 검증이 모듈 조립 자체를 막는다.
          CHAIN_PLAYER_CARD_ADDRESS: `0x${'5'.repeat(40)}`,
          CHAIN_ADMIN_PRIVATE_KEY: `0x${'3'.repeat(64)}`,
          CHAIN_RELAYER_PRIVATE_KEY: `0x${'4'.repeat(64)}`,
        }),
      ],
      providers: [
        ReconcileService,
        PrismaService,
        { provide: CHAIN_PORT, useValue: chain },
      ],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    service = moduleRef.get(ReconcileService);
    rpcChain = chain;

    await cleanUp();
  });

  afterEach(async () => {
    await cleanUp();
  });

  afterAll(async () => {
    if (prisma !== undefined) await prisma.$disconnect();
  });

  async function cleanUp(): Promise<void> {
    const users = await prisma.user.findMany({
      where: { loginId: { startsWith: PREFIX } },
      select: { id: true },
    });
    const ids = users.map((u) => u.id);
    if (ids.length === 0) return;

    await prisma.bet.deleteMany({ where: { userId: { in: ids } } });
    await prisma.pointTransaction.deleteMany({
      where: { userId: { in: ids } },
    });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }

  /** 잔액 네 칸을 그대로 꽂아 만든다. 정합성은 각 케이스가 알아서 깨뜨린다 */
  async function seedUser(
    key: string,
    balances: {
      softBalance?: bigint;
      hardBalance?: bigint;
      softReserved?: bigint;
      hardReserved?: bigint;
    } = {},
  ): Promise<bigint> {
    const seq = Math.abs(
      [...key].reduce((a, c) => a + c.charCodeAt(0), 0) % 9999,
    );
    const user = await prisma.user.create({
      data: {
        loginId: `${PREFIX}${key}`,
        passwordHash: 'not-used-here',
        nickname: `e2e대사${key}`,
        // 소문자만 저장된다 — DB 에 CHECK 제약이 있다.
        walletAddress: `0x${key.toLowerCase().padEnd(40, '0').slice(0, 40)}`,
        address: '서울특별시 강남구 테헤란로 1',
        email: `e2e-586-${key}@example.com`,
        phone: `010-0586-${String(seq).padStart(4, '0')}`,
        ...balances,
      },
      select: { id: true },
    });
    return user.id;
  }

  /** 대상 사용자의 모든 잔액 칸을 읽는다. 대사 전후 비교에 쓴다 */
  async function snapshot(userId: bigint): Promise<Record<string, bigint>> {
    const u = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        softBalance: true,
        hardBalance: true,
        softReserved: true,
        hardReserved: true,
      },
    });
    return { ...u };
  }

  describe('일부러 어긋낸 계정을 검출한다', () => {
    it('I3 — softBalance 가 CHARGE 합과 다르면 잡는다', async () => {
      // 충전 줄은 500 인데 잔액은 1,000 이라고 주장한다.
      const userId = await seedUser('aa3', { softBalance: 1_000n });
      await prisma.pointTransaction.create({
        data: {
          userId,
          direction: 'CHARGE',
          status: 'PAID',
          amount: 500n,
          softGranted: 500n,
          paymentId: 'e2e-586-i3',
        },
      });

      const report = await reconcileUser(prisma, userId);

      expect(report.mismatches).toHaveLength(1);
      expect(report.mismatches[0]?.check).toBe('I3');
      expect(report.mismatches[0]?.actual).toBe(1_000n);
      expect(report.mismatches[0]?.expected).toBe(500n);
    });

    it('I4 — softReserved 가 대기 베팅 합과 다르면 잡는다', async () => {
      // 대기 베팅이 없는데 Soft 예약 300 을 들고 있다.
      const userId = await seedUser('bb4', {
        softBalance: 1_000n,
        softReserved: 300n,
        // I9(softReserved > 0 → 가용 Hard 0)를 함께 깨지 않도록 Hard 는 0 으로 둔다.
      });
      await prisma.pointTransaction.create({
        data: {
          userId,
          direction: 'CHARGE',
          status: 'PAID',
          amount: 1_000n,
          softGranted: 1_000n,
          paymentId: 'e2e-586-i4',
        },
      });

      const report = await reconcileUser(prisma, userId);

      expect(report.mismatches).toHaveLength(1);
      expect(report.mismatches[0]?.check).toBe('I4');
      expect(report.mismatches[0]?.actual).toBe(300n);
      expect(report.mismatches[0]?.expected).toBe(0n);
    });

    it('I5 — hardReserved 가 베팅+인출 합과 다르면 잡는다', async () => {
      const userId = await seedUser('cc5', {
        hardBalance: 1_000n,
        hardReserved: 700n,
      });
      // 인출 예약은 400 뿐이다. 남은 300 은 근거가 없다.
      await prisma.pointTransaction.create({
        data: {
          userId,
          direction: 'WITHDRAW',
          status: 'REQUESTED',
          amount: 400n,
          reservedHard: 400n,
          nonce: '586000000000000001',
        },
      });

      const report = await reconcileUser(prisma, userId);

      expect(report.mismatches).toHaveLength(1);
      expect(report.mismatches[0]?.check).toBe('I5');
      expect(report.mismatches[0]?.actual).toBe(700n);
      expect(report.mismatches[0]?.expected).toBe(400n);
    });

    it('I7 — 정지 상태에서 hardBalance 가 체인과 다르면 잡는다', async () => {
      // 체인은 10,000 인데 DB 는 7,000 이라고 주장한다.
      const userId = await seedUser('dd7', { hardBalance: 7_000n });
      const wallet = (
        await prisma.user.findUniqueOrThrow({
          where: { id: userId },
          select: { walletAddress: true },
        })
      ).walletAddress;
      chain.setBalance(wallet, ON_CHAIN);

      const report = await reconcileUser(prisma, userId, {
        port: rpcChain,
        tokenAddress: `0x${'2'.repeat(40)}`,
      });

      expect(report.isQuiescent).toBe(true);
      expect(report.mismatches).toHaveLength(1);
      expect(report.mismatches[0]?.check).toBe('I7');
      expect(report.mismatches[0]?.actual).toBe(7_000n);
      expect(report.mismatches[0]?.expected).toBe(ON_CHAIN);
    });
  });

  describe('정상 계정과 판정할 수 없는 계정', () => {
    it('어긋남이 없으면 보고하지 않는다', async () => {
      const userId = await seedUser('ok0', {
        // 🔴 충전이 **확정된** 계정이라야 정지 상태다. `PAID` 줄이 하나라도 있으면
        // `isQuiescent` 가 막아 I7 이 SKIPPED 로 빠진다 — 그러면 "어긋남도 건너뜀도
        // 없다" 를 볼 수 없다. 확정 뒤에는 Soft 가 0 으로 넘어가므로 I3 도 0 = 0 이다.
        softBalance: 0n,
        hardBalance: ON_CHAIN,
      });
      await prisma.pointTransaction.create({
        data: {
          userId,
          direction: 'CHARGE',
          status: 'COMPLETED',
          amount: ON_CHAIN,
          softGranted: 0n,
          paymentId: 'e2e-586-ok',
        },
      });
      const wallet = (
        await prisma.user.findUniqueOrThrow({
          where: { id: userId },
          select: { walletAddress: true },
        })
      ).walletAddress;
      chain.setBalance(wallet, ON_CHAIN);

      const report = await reconcileUser(prisma, userId, {
        port: rpcChain,
        tokenAddress: `0x${'2'.repeat(40)}`,
      });

      expect(report.mismatches).toEqual([]);
      expect(report.skipped).toEqual([]);
    });

    it('🔴 진행 중이면 I7 을 통과가 아니라 SKIPPED 로 남긴다', async () => {
      // 예약이 있다 = 전송했지만 아직 인덱싱되지 않은 흐름이 있다.
      const userId = await seedUser('run7', {
        hardBalance: 1_000n,
        hardReserved: 1_000n,
      });
      await prisma.pointTransaction.create({
        data: {
          userId,
          direction: 'WITHDRAW',
          status: 'REQUESTED',
          amount: 1_000n,
          reservedHard: 1_000n,
          nonce: '586000000000000002',
        },
      });
      const wallet = (
        await prisma.user.findUniqueOrThrow({
          where: { id: userId },
          select: { walletAddress: true },
        })
      ).walletAddress;
      // 체인 값을 일부러 다르게 둔다 — 판정했다면 불일치로 잡혔을 상황이다.
      chain.setBalance(wallet, ON_CHAIN);

      const report = await reconcileUser(prisma, userId, {
        port: rpcChain,
        tokenAddress: `0x${'2'.repeat(40)}`,
      });

      expect(report.isQuiescent).toBe(false);
      // 🔴 통과가 아니다. 어긋남으로도 잡히지 않고 **건너뛴 것으로 남는다.**
      expect(report.mismatches).toEqual([]);
      expect(report.skipped).toHaveLength(1);
      expect(report.skipped[0]?.check).toBe('I7');
      expect(report.skipped[0]?.reason).toContain('정지 상태가 아니다');
    });

    it('체인 포트가 없으면 I7 을 SKIPPED 로 남긴다', async () => {
      const userId = await seedUser('nop7', { hardBalance: 7_000n });

      const report = await reconcileUser(prisma, userId);

      expect(report.mismatches).toEqual([]);
      expect(report.skipped).toHaveLength(1);
      expect(report.skipped[0]?.check).toBe('I7');
    });
  });

  describe('🔴 아무것도 고치지 않는다', () => {
    it('어긋난 계정을 대사해도 DB 가 한 칸도 바뀌지 않는다', async () => {
      const userId = await seedUser('nof', {
        softBalance: 1_000n,
        hardBalance: 7_000n,
        hardReserved: 700n,
      });

      const before = await snapshot(userId);
      const report = await reconcileUser(prisma, userId);
      const after = await snapshot(userId);

      // 어긋남이 실제로 잡혔는지 먼저 확인한다 — 안 잡혔다면 아래 비교가 공허하다.
      expect(report.mismatches.length).toBeGreaterThan(0);
      expect(after).toEqual(before);
    });
  });

  describe('서비스 — 집계와 출력', () => {
    it('어긋난 사용자만 보고서에 담고 기준별로 센다', async () => {
      const badId = await seedUser('agg1', { softBalance: 1_000n });
      await seedUser('agg2', {});

      const result = await service.run();

      expect(result.scanned).toBeGreaterThanOrEqual(2);
      const ids = result.reports.map((r) => r.userId);
      expect(ids).toContain(badId);
      expect(result.byCheck.I3).toBeGreaterThanOrEqual(1);
    });

    it('userId 를 주면 그 한 명만 본다', async () => {
      const target = await seedUser('one1', { softBalance: 1_000n });
      await seedUser('one2', { softBalance: 2_000n });

      const result = await service.run({ userId: target });

      expect(result.scanned).toBe(1);
      expect(result.reports).toHaveLength(1);
      expect(result.reports[0]?.userId).toBe(target);
    });

    it('🔴 상한에 걸리면 잘렸다고 알린다 — 못 본 사용자가 정상으로 읽히면 안 된다', async () => {
      await seedUser('trc1', { softBalance: 1_000n });
      await seedUser('trc2', { softBalance: 1_000n });

      const result = await service.run({ limit: 1 });

      expect(result.scanned).toBe(1);
      expect(result.truncated).toBe(true);
      expect(service.format(result)).toContain('상한에 걸려');
    });

    it('출력에 기준의 뜻과 차이가 함께 들어간다', async () => {
      const userId = await seedUser('fmt1', { softBalance: 1_000n });

      const text = service.format(await service.run({ userId }));

      expect(text).toContain('I3');
      expect(text).toContain('softBalance = Σ CHARGE.softGranted');
      expect(text).toContain('차이 +1000');
    });
  });
});
