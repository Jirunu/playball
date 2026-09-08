import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { BALANCE_SELECT, availableForBet } from '../src/balance/ledger';
import { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import {
  CHAIN_PORT,
  WATCHED_ADDRESSES,
  type WatchedAddress,
} from '../src/clients/chain/chain.port';
import { envSchema } from '../src/common/config/env.schema';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { IndexerService } from '../src/indexer/indexer.service';
import { ReplayService } from '../src/indexer/replay/replay.service';
import { TOKEN_ADDRESS, burned, minted } from './fixtures/chain-events';

/**
 * 민팅 확정 통합 테스트 (S15P21A503-175, Slice 1.0.2).
 *
 * ## 유닛 스펙과 나누는 기준
 *
 * `src/indexer/handlers/transfer.spec.ts` 는 목으로 **분기와 건너뛰는 경로**를 본다.
 * 여기서는 **DB 가 있어야만 확인되는 것**만 본다.
 *
 * | 완료 기준 | 어디서 |
 * |---|---|
 * | 1. 원장을 완료 처리한다 | 여기 — 실제 행 상태 |
 * | 2. 표시 잔액을 증가시킨다 | 여기 — 실제 잔액 |
 * | 3. **결제 성공 시점이 아니라 민팅 확정 시점에만** 늘어난다 | **여기만** |
 * | 4. **재처리해도 중복 증가하지 않는다** | **여기만** — 재틱 · replay |
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const TOKEN: readonly WatchedAddress[] = [
  { label: 'token', address: TOKEN_ADDRESS },
];

/** 이 파일이 만들고 이 파일이 지우는 전용 계정. 시드와 겹치지 않게 둔다. */
const LOGIN_ID = 'e2e-mint-confirm-user';
/** 체크섬 표기가 소문자와 실제로 달라지도록 a~f 를 넣는다. */
const WALLET = `0x${'d'.repeat(40)}`;

const AMOUNT = 10_000n;

describe('민팅 확정 (통합)', () => {
  let indexer: IndexerService;
  let replay: ReplayService;
  let prisma: PrismaService;
  let chain: MockChainAdapter;
  let userId: bigint;

  beforeEach(async () => {
    chain = new MockChainAdapter();

    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate: (c) => envSchema.parse(c),
        }),
      ],
      providers: [
        IndexerService,
        ReplayService,
        PrismaService,
        { provide: CHAIN_PORT, useValue: chain },
        { provide: WATCHED_ADDRESSES, useValue: TOKEN },
      ],
    }).compile();

    indexer = moduleRef.get(IndexerService);
    replay = moduleRef.get(ReplayService);
    prisma = moduleRef.get(PrismaService);

    await cleanUp();

    const user = await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: 'not-used-here',
        nickname: 'e2e충전유저',
        // 가입 시 소문자로 저장된다 (auth.service.ts). 체인은 체크섬으로 주므로
        // 파서가 낮추지 않으면 아래 조회가 0건이 된다.
        walletAddress: WALLET,
        address: '서울특별시 강남구 테헤란로 1',
        email: 'e2e-175@example.com',
        phone: '010-0000-0175',
      },
      select: { id: true },
    });
    userId = user.id;

    chain.advanceBlocks(1);
  });

  afterEach(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  async function cleanUp() {
    await prisma.pointTransaction.deleteMany({
      where: { user: { loginId: LOGIN_ID } },
    });
    await prisma.chainEvent.deleteMany({});
    await prisma.indexerCursor.deleteMany({});
    await prisma.user.deleteMany({ where: { loginId: LOGIN_ID } });
  }

  /**
   * 충전 API(S15P21A503-174)가 만들 줄을 손으로 넣는다. 그 티켓이 미착수라
   * **이 파일이 그 계약을 표현하는 유일한 곳**이다 — `direction: 'CHARGE'`,
   * `status: 'PAID'`, 체인 컬럼은 비어 있음.
   */
  async function putPaidCharge(amount = AMOUNT) {
    return prisma.pointTransaction.create({
      data: { userId, direction: 'CHARGE', status: 'PAID', amount },
      select: { id: true },
    });
  }

  /**
   * `.env.test` 가 `CHAIN_CONFIRMATIONS` 를 정하지 않아 기본값 5 다. 심어 둔 블록이
   * safeHead(`latest - 5`) 안쪽으로 들어오지 않으면 틱이 아무것도 하지 않는다.
   */
  async function advanceAndTick(blocks = 10) {
    chain.advanceBlocks(blocks);
    await indexer.tick();
  }

  const balanceOf = async () =>
    availableForBet(
      await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: BALANCE_SELECT,
      }),
    );

  describe('정상 확정', () => {
    beforeEach(async () => {
      await putPaidCharge();
      chain.emit(minted({ to: WALLET, value: AMOUNT }));
      await advanceAndTick();
    });

    // 완료 기준 ②
    it('표시 잔액이 민팅 금액만큼 늘어난다', async () => {
      expect(await balanceOf()).toBe(AMOUNT);
    });

    // 완료 기준 ①
    it('원장이 COMPLETED 가 되고 체인 좌표 4개가 채워진다', async () => {
      const row = await prisma.pointTransaction.findFirstOrThrow({
        where: { userId },
      });

      expect(row.status).toBe('COMPLETED');
      expect(row.chainId).not.toBeNull();
      expect(row.txHash).not.toBeNull();
      expect(row.logIndex).not.toBeNull();
      expect(row.blockNumber).not.toBeNull();
    });

    it('원장 줄이 늘지 않는다 — 기존 줄을 고치는 것이다', async () => {
      expect(await prisma.pointTransaction.count({ where: { userId } })).toBe(
        1,
      );
    });
  });

  // 완료 기준 ③ — 이 파일에서만 확인할 수 있는 항목이다.
  describe('결제만으로는 잔액이 늘지 않는다', () => {
    it('PAID 줄만 있고 민팅 로그가 없으면 잔액이 0 이다', async () => {
      await putPaidCharge();

      await advanceAndTick();

      expect(await balanceOf()).toBe(0n);
      const row = await prisma.pointTransaction.findFirstOrThrow({
        where: { userId },
      });
      expect(row.status).toBe('PAID');
    });

    /**
     * 결정 A-1 — `REQUESTED` 줄에 민팅이 붙으면 *결제를 확인하지 않고 민팅했다* 는
     * 사고를 정상 처리해 버린다. 걸러내면 그 줄이 `REQUESTED` 로 잔류해 드러난다.
     */
    it('REQUESTED 줄에는 민팅이 붙지 않는다', async () => {
      await prisma.pointTransaction.create({
        data: {
          userId,
          direction: 'CHARGE',
          status: 'REQUESTED',
          amount: AMOUNT,
        },
      });
      chain.emit(minted({ to: WALLET, value: AMOUNT }));

      await advanceAndTick();

      expect(await balanceOf()).toBe(0n);
      const row = await prisma.pointTransaction.findFirstOrThrow({
        where: { userId },
      });
      expect(row.status).toBe('REQUESTED');
    });
  });

  // 완료 기준 ④ — 잔액은 누적값이라 본질적으로 멱등하지 않다. 가장 위험한 항목이다.
  describe('재처리해도 중복 증가하지 않는다', () => {
    beforeEach(async () => {
      await putPaidCharge();
      chain.emit(minted({ to: WALLET, value: AMOUNT }));
      await advanceAndTick();
      expect(await balanceOf()).toBe(AMOUNT);
    });

    it('커서를 되돌려 같은 구간을 다시 흘려도 잔액이 그대로다', async () => {
      await prisma.indexerCursor.deleteMany({});
      await indexer.tick();

      expect(await balanceOf()).toBe(AMOUNT);
    });

    it('replay 를 돌려도 잔액이 그대로다', async () => {
      await replay.run();

      expect(await balanceOf()).toBe(AMOUNT);
    });

    it('replay 를 두 번 돌려도 잔액이 그대로다', async () => {
      await replay.run();
      await replay.run();

      expect(await balanceOf()).toBe(AMOUNT);
    });

    /**
     * **멱등 가드가 실제로 필요한 유일한 경우다.**
     *
     * `status: PAID` 조건 자체가 두 번째 멱등 장치로 동작한다 — 한 번 확정된 줄은
     * COMPLETED 가 되어 다시 잡히지 않는다. 그래서 PAID 줄이 하나면 가드를 지워도
     * 테스트가 통과한다(실측: 통합 16건 전부 통과).
     *
     * 구멍은 **같은 금액의 PAID 줄이 또 남아 있을 때**다. 가드가 없으면 replay 가 그
     * 줄을 잡아 잔액을 한 번 더 늘린다 — 결제 한 건에 포인트 두 배다.
     */
    it('같은 금액 PAID 줄이 더 있어도 replay 가 잔액을 늘리지 않는다', async () => {
      await putPaidCharge();

      await replay.run();

      expect(await balanceOf()).toBe(AMOUNT);
      expect(
        await prisma.pointTransaction.count({
          where: { userId, status: 'COMPLETED' },
        }),
      ).toBe(1);
    });

    it('replay 가 원장 줄을 늘리거나 상태를 되돌리지 않는다', async () => {
      await replay.run();

      const rows = await prisma.pointTransaction.findMany({
        where: { userId },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]?.status).toBe('COMPLETED');
    });
  });

  describe('결합할 수 없는 상황', () => {
    it('짝이 되는 PAID 줄이 없으면 잔액이 안 움직이고 원장 줄도 생기지 않는다', async () => {
      chain.emit(minted({ to: WALLET, value: AMOUNT }));

      await advanceAndTick();

      expect(await balanceOf()).toBe(0n);
      // **원장에 없는 돈을 만들지 않는다**(결정 B-1).
      expect(await prisma.pointTransaction.count({ where: { userId } })).toBe(
        0,
      );
      // 원장(chain_events)에는 남아야 나중에 replay 로 되살릴 수 있다.
      expect(await prisma.chainEvent.count()).toBe(1);
    });

    it('충전 줄을 나중에 넣고 replay 하면 확정된다', async () => {
      chain.emit(minted({ to: WALLET, value: AMOUNT }));
      await advanceAndTick();
      expect(await balanceOf()).toBe(0n);

      await putPaidCharge();
      await replay.run();

      expect(await balanceOf()).toBe(AMOUNT);
    });

    it('금액이 다르면 붙지 않는다', async () => {
      await putPaidCharge(AMOUNT);
      chain.emit(minted({ to: WALLET, value: AMOUNT + 1n }));

      await advanceAndTick();

      expect(await balanceOf()).toBe(0n);
    });

    it('가입하지 않은 지갑으로 민팅되면 건너뛴다', async () => {
      await putPaidCharge();
      chain.emit(minted({ to: `0x${'c'.repeat(40)}`, value: AMOUNT }));

      await advanceAndTick();

      expect(await balanceOf()).toBe(0n);
    });

    /**
     * 소각(인출 확정)은 S15P21A503-199 의 몫이다. 이 티켓은 자리만 비워 뒀다.
     *
     * **PAID 줄을 남겨 둔 상태로 소각을 흘리는 것이 요점이다.** 확정 뒤에 소각하면 잡을
     * 줄이 없어서 소각이 잘못 처리돼도 잔액이 안 움직인다.
     *
     * 무엇을 잡는지 실측으로 확인했다 — 사용자를 `args.to` 대신 `args.from` 으로 찾도록
     * 망가뜨리면(소각이 충전으로 처리된다) 이 테스트가 깨진다. 반면 분기 조건만
     * `from === 0x0 || to === 0x0` 으로 넓히는 것은 **동작을 바꾸지 않아** 깨지지 않는다 —
     * 소각의 `to` 가 0x0 이라 사용자 조회가 실패해 그대로 건너뛰기 때문이다.
     * 그 차이는 warn 로그로만 드러나고, 유닛 스펙의 `소각 … 경고를 남기지 않는다` 가 본다.
     */
    it('소각 로그는 PAID 줄이 남아 있어도 확정하지 않는다', async () => {
      await putPaidCharge();
      chain.emit(burned({ from: WALLET, value: AMOUNT }));

      await advanceAndTick();

      expect(await balanceOf()).toBe(0n);
      const row = await prisma.pointTransaction.findFirstOrThrow({
        where: { userId },
      });
      expect(row.status).toBe('PAID');
    });

    it('확정 이후에 온 소각도 잔액을 줄이지 않는다', async () => {
      await putPaidCharge();
      chain.emit(minted({ to: WALLET, value: AMOUNT }, { logIndex: 0 }));
      await advanceAndTick();
      expect(await balanceOf()).toBe(AMOUNT);

      chain.emit(burned({ from: WALLET, value: AMOUNT }, { logIndex: 1 }));
      await advanceAndTick();

      expect(await balanceOf()).toBe(AMOUNT);
    });
  });

  describe('같은 금액 두 건', () => {
    /**
     * 로그에 원장 id 가 없어 `(userId, CHARGE, PAID, amount)` FIFO 로 찾는다. 그래서
     * **어느 줄에 붙을지는 임의**다. 다만 총액과 줄 개수는 정확해야 한다 — 그것이
     * 이 매칭 규칙의 보장 범위다.
     */
    it('둘 다 민팅되면 총액과 완료 줄 개수가 맞는다', async () => {
      await putPaidCharge();
      await putPaidCharge();
      chain.emit(minted({ to: WALLET, value: AMOUNT }, { logIndex: 0 }));
      chain.emit(minted({ to: WALLET, value: AMOUNT }, { logIndex: 1 }));

      await advanceAndTick();

      expect(await balanceOf()).toBe(AMOUNT * 2n);
      expect(
        await prisma.pointTransaction.count({
          where: { userId, status: 'COMPLETED' },
        }),
      ).toBe(2);
    });

    // 한 건만 민팅되면 나머지가 PAID 로 잔류한다 — 그것이 실패 신호가 된다.
    it('한 건만 민팅되면 나머지는 PAID 로 남는다', async () => {
      await putPaidCharge();
      await putPaidCharge();
      chain.emit(minted({ to: WALLET, value: AMOUNT }));

      await advanceAndTick();

      expect(await balanceOf()).toBe(AMOUNT);
      expect(
        await prisma.pointTransaction.count({
          where: { userId, status: 'PAID' },
        }),
      ).toBe(1);
    });
  });
});
