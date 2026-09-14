import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Wallet } from 'ethers';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import {
  BALANCE_SELECT,
  availableForBet,
  availableForWithdraw,
  releaseReservation,
  reserveForBet,
} from '../src/balance/ledger';
import { configureApp } from '../src/bootstrap';
import type { NormalizedChainEvent } from '../src/clients/chain/chain.port';
import type { Env } from '../src/common/config/env.schema';
import { PrismaService } from '../src/common/prisma/prisma.service';
import type { Prisma } from '../src/generated/prisma/client';
import {
  handleBetPlaced,
  handleBetRejected,
} from '../src/indexer/handlers/bet';
import { handleClaimed } from '../src/indexer/handlers/claim';
import { handleTransfer } from '../src/indexer/handlers/transfer';
import { MintFinalityService } from '../src/indexer/mint-finality.service';
import { hashPassword } from '../src/modules/auth/password';
import { ChargeMintWorker } from '../src/modules/point-transactions/charge-mint.worker';
import {
  betPlaced,
  betRejected,
  claimed,
  minted,
} from './fixtures/chain-events';
import { expectInvariants } from './fixtures/invariants';

/**
 * 선반영 충전 정합성 **통합** 검증 (S15P21A503-363).
 *
 * ## 이 파일이 다른 여덟 스펙과 나누는 기준
 *
 * 355~362 가 각자 자기 모듈을 촘촘히 검증하며 끝났다. 이 파일은 **그 사이**를 본다.
 *
 * ```text
 * 충전 API → Soft 지급 → 베팅 접수 → 민팅 워커 → 최종 확정 → 재배정 → 온체인 확정
 *   356        356         360        357         358        354        bet.ts
 *              └───────────┴───────────┴───────────┴──────────┴─────────┘
 *                        ↑ 결함은 모듈 안이 아니라 이 인수인계 지점에 떨어진다
 * ```
 *
 * 계획서 §2-1 이 354 §8-3 의 경계 케이스 18 개를 기존 스펙에 하나씩 대조했다. **열네 개는
 * 이미 검증돼 있어 여기서 다시 쓰지 않는다.** 이 파일이 채우는 것은 네 개의 구멍과, 어느
 * 스펙도 하지 않던 두 가지다.
 *
 * | 무엇 | 왜 여기인가 |
 * |---|---|
 * | (a) 사슬 종단 §8-1 | `balance-ledger` 는 원장 함수를 직접 부른다. **실제 스택**으로 도는 곳이 없었다 |
 * | (b) 구멍 15·17 | 재배정 트리거 두 개 — 상금 수령, 재활용 × 해제 경쟁 |
 * | (c) 구멍 4·11 | 도메인을 가로지르는 역순 도착, 만료 뒤 늦게 온 확정 |
 * | (d) §8-5 | 충전 응답 지연과 온체인 확정 지연의 **분리** 측정 |
 *
 * ## 매 시나리오 끝에서 I1~I9 를 전수 검사한다
 *
 * 티켓이 명시한 요구다. 검사는 [`fixtures/invariants.ts`](./fixtures/invariants.ts) 에
 * 있고, `balance-ledger` 와 **같은 그물**을 쓴다. 특히 **I9** 가 이 파일의 핵심 계기다 —
 * I9 는 잔액 계산이 아니라 **재배정 호출 지점**을 지키고, 그 지점들은 원장 밖에 흩어져
 * 있다(`claim.ts` · `transfer.ts` · `relayer.service.ts`). 사슬을 도는 스펙만이 그 누락을
 * 볼 수 있다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const PASSWORD = 'password1234!';
const CHARGE_PATH = '/api/v1/point-transactions/charges';

/** 하드햇 0번 계정 키. 공개된 테스트 키이며 로컬 체인 밖에서는 아무 의미가 없다. */
const MEMBER_KEY =
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const memberWallet = new Wallet(MEMBER_KEY);
const WALLET = memberWallet.address.toLowerCase();

const LOGIN_ID = 'e2e-charge-consistency';
const LOGIN_IDS = [LOGIN_ID];

/**
 * 354 §8-1 표의 숫자를 그대로 쓴다. 다른 값을 쓰면 표와 대조할 수 없고, 대조할 수 없는
 * 시나리오는 정책이 바뀌었을 때 어느 쪽이 틀렸는지 알려주지 못한다.
 */
const CHARGE_AMOUNT = 1_000n;
const BET_AMOUNT = 300n;
const REMAINDER = CHARGE_AMOUNT - BET_AMOUNT; // 700

/** 이 파일이 만들고 이 파일이 지우는 경기들. 시드와 겹치지 않게 둔다. */
const CHAIN_EVENT_IDS = ['363001', '363002', '363003'];

type SuccessBody = { success: true; data: Record<string, unknown> };
const asSuccess = (r: request.Response) => r.body as SuccessBody;

describe('선반영 충전 정합성 (통합)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let token: string;
  let userId: bigint;
  let eventIds: bigint[];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    // main.ts 와 같은 함수로 설정한다. 손으로 복제하면 운영과 다른 앱을 검사하게 된다.
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    await cleanUp();

    const member = await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: await hashPassword(PASSWORD),
        nickname: 'e2e정합성',
        walletAddress: WALLET,
        address: '서울특별시 강남구 테헤란로 363',
        email: `${LOGIN_ID}@example.com`,
        phone: '010-0000-0363',
      },
      select: { id: true },
    });
    userId = member.id;

    eventIds = [];
    for (const [index, chainEventId] of CHAIN_EVENT_IDS.entries()) {
      const event = await prisma.bettingEvent.create({
        data: {
          chainEventId,
          metadataHash: `0x${'ab'.repeat(32)}`,
          title: `정합성 테스트 경기 ${index.toString()}`,
          category: 'KBO',
          status: 'OPEN',
          startsAt: new Date(Date.now() + 3_600_000),
          closesAt: new Date(Date.now() + 7_200_000),
          minBet: 1n,
          maxBet: 1_000_000n,
          createdBy: userId,
          chainId: 31337,
          txHash: `0x${'3'.repeat(63)}${index.toString()}`,
          logIndex: 0,
          blockNumber: 100n,
        },
        select: { id: true },
      });
      eventIds.push(event.id);
    }

    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/log-in')
      .send({ loginId: LOGIN_ID, password: PASSWORD })
      .expect(200);
    token = asSuccess(login).data.accessToken as string;
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  /** 매 시나리오는 잔액 0 · 예약 0 · 베팅 0 · 원장 0 에서 시작한다. */
  beforeEach(async () => {
    await prisma.bet.deleteMany({ where: { userId } });
    await prisma.pointTransaction.deleteMany({ where: { userId } });
    await prisma.chainEvent.deleteMany({ where: { chainId: 31337 } });
    await prisma.user.update({
      where: { id: userId },
      data: {
        softBalance: 0n,
        hardBalance: 0n,
        softReserved: 0n,
        hardReserved: 0n,
      },
    });
  });

  async function cleanUp(): Promise<void> {
    await prisma.bet.deleteMany({
      where: { user: { loginId: { in: LOGIN_IDS } } },
    });
    await prisma.pointTransaction.deleteMany({
      where: { user: { loginId: { in: LOGIN_IDS } } },
    });
    await prisma.bettingOption.deleteMany({
      where: { event: { chainEventId: { in: CHAIN_EVENT_IDS } } },
    });
    await prisma.bettingEvent.deleteMany({
      where: { chainEventId: { in: CHAIN_EVENT_IDS } },
    });
    await prisma.user.deleteMany({ where: { loginId: { in: LOGIN_IDS } } });
  }

  // ───────────────────────────────────────────────────────────
  // 헬퍼 — 실제 스택의 각 마디를 한 번씩 돌린다
  // ───────────────────────────────────────────────────────────

  const balances = () =>
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: BALANCE_SELECT,
    });

  /** 충전 API. **체인을 부르지 않는다** — 그 사실이 (d) 의 측정 대상이다. */
  function charge(amount: bigint = CHARGE_AMOUNT) {
    return request(app.getHttpServer())
      .post(CHARGE_PATH)
      .set('Authorization', `Bearer ${token}`)
      .send({
        paymentId: `mock-pay-${Math.random().toString(36).slice(2, 12)}`,
        amount: amount.toString(),
        paymentResult: 'SUCCESS',
      });
  }

  /**
   * 민팅 전송 처리기 한 틱 (S15P21A503-357).
   *
   * 테스트 환경에서는 스케줄러가 뜨지 않으므로(NODE_ENV 가드) 스펙이 직접 돌린다. 폴링을
   * 켜고 기다리면 간헐 실패가 된다.
   */
  const runMintWorker = () => app.get(ChargeMintWorker).runOnce();

  /** 민팅 최종 확정 판정 틱. 목 판정 어댑터의 기본값이 `FINAL` 이다. */
  const judgeFinality = () => app.get(MintFinalityService).tick();

  /**
   * 인덱서 틱 한 번을 흉내낸다 — 원장 적재와 핸들러 실행을 한 트랜잭션에서.
   *
   * **원장 적재를 빼면 확정 판정이 재조직 기준선(블록 해시)을 찾을 수 없다**
   * (S15P21A503-358). 실제 인덱서는 언제나 둘을 함께 한다.
   */
  async function index(
    event: NormalizedChainEvent,
    handle: (tx: Prisma.TransactionClient) => Promise<unknown>,
  ): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await tx.chainEvent.createMany({
        data: [
          {
            chainId: event.chainId,
            blockNumber: event.blockNumber,
            blockHash: event.blockHash,
            txHash: event.txHash,
            logIndex: event.logIndex,
            address: event.address,
            eventName: event.eventName,
            args: event.args as Prisma.InputJsonObject,
          },
        ],
        skipDuplicates: true,
      });
      await handle(tx);
    });
  }

  /** 픽스처에 블록 높이를 붙인다 — 픽스처는 높이를 모른다(`ChainEventFixture`). */
  const at = (
    fixture: Omit<NormalizedChainEvent, 'blockNumber'>,
    block: bigint,
  ): NormalizedChainEvent => ({ ...fixture, blockNumber: block });

  /**
   * 민팅 로그 한 건을 인덱싱한다.
   *
   * 🔴 `seq` 로 좌표를 나누는 이유 — `minted()` 는 `(from, to)` 로 txHash 를 만든다.
   * 같은 지갑의 충전 두 건이 **같은 좌표**를 갖고, 원장 유니크가
   * `(chainId, txHash, logIndex)` 라 두 번째가 `skipDuplicates` 에 걸려 조용히 사라진다.
   * 증상은 "두 번째 충전이 확정되지 않는다" 로만 보여 픽스처 문제로 보이지 않는다.
   */
  function indexMint(block = 1n, seq = 0): Promise<void> {
    const event = at(
      minted(
        { to: WALLET, value: CHARGE_AMOUNT },
        { txHash: `0x${'6'.repeat(63)}${seq.toString()}` },
      ),
      block,
    );
    return index(event, (tx) => handleTransfer(tx, event));
  }

  /**
   * 접수 행을 직접 만든다.
   *
   * 접수 API 를 쓰지 않는 이유는 **이 파일의 관심사가 서명·마감 검증이 아니기 때문**이다.
   * 그쪽은 `bet-placement.e2e-spec.ts` 가 본다. 여기서는 예약이 어느 칸에 걸리는지와
   * 그 예약이 사슬을 따라 어떻게 옮겨지는지만 본다. 접수 API 를 끌어오면 서명 재료 발급과
   * EIP-712 서명이 시나리오마다 붙어 **무엇을 검사하는 파일인지 흐려진다.**
   */
  async function placeBet(
    eventIndex: number,
    amount: bigint,
    nonce: string,
  ): Promise<bigint> {
    const row = await prisma.bet.create({
      data: {
        eventId: eventIds[eventIndex] ?? 0n,
        walletAddress: WALLET,
        userId,
        optionIndex: 0,
        amount,
        status: 'QUEUED',
        signature: `0x${'f'.repeat(130)}`,
        nonce,
        deadline: new Date(Date.now() + 3_600_000),
      },
      select: { id: true },
    });
    return row.id;
  }

  const readBet = (id: bigint) =>
    prisma.bet.findUniqueOrThrow({ where: { id } });

  // ───────────────────────────────────────────────────────────
  // (a) 사슬 종단 — §8-1 을 실제 스택으로 다시 돈다
  // ───────────────────────────────────────────────────────────

  describe('(a) 사슬 종단 — 충전 API 부터 온체인 확정까지', () => {
    /**
     * `balance-ledger.integration-spec.ts` 가 같은 표를 원장 함수 직접 호출로 돈다.
     * **여기서는 HTTP → 워커 → 판정 → 핸들러로 돈다.** 확인하는 것은 값이 아니라
     * **인수인계**다 — 각 마디가 다음 마디에 무엇을 넘기는가.
     */
    it('§8-1 네 단계가 실제 스택에서도 표와 같다', async () => {
      // ① 충전 1000 선지급 — Soft 만 는다.
      const created = await charge().expect(201);
      const chargeId = BigInt(asSuccess(created).data.id as string);

      expect(await balances()).toMatchObject({
        softBalance: CHARGE_AMOUNT,
        hardBalance: 0n,
        softReserved: 0n,
        hardReserved: 0n,
      });
      await expectInvariants(prisma, userId);

      // ② 베팅 300 접수 — 가용 Hard 가 0 이라 전액 Soft 예약이 된다.
      const betId = await placeBet(0, BET_AMOUNT, '363001');
      await reserve(betId, BET_AMOUNT);

      const afterPlace = await balances();
      expect(afterPlace).toMatchObject({
        softBalance: CHARGE_AMOUNT,
        hardBalance: 0n,
        softReserved: BET_AMOUNT,
        hardReserved: 0n,
      });
      // 가용 베팅액 700 · 가용 인출액 0 — 체인에 없는 토큰은 인출할 수 없다.
      expect(availableForBet(afterPlace)).toBe(REMAINDER);
      expect(availableForWithdraw(afterPlace)).toBe(0n);
      // 🔴 전송 대기. reservedSoft > 0 인 베팅을 릴레이어가 집으면 없는 토큰을 보낸다.
      expect((await readBet(betId)).reservedSoft).toBe(BET_AMOUNT);
      await expectInvariants(prisma, userId);

      // ③ 민팅 워커 → 확정 판정. 전환은 **이동이지 지급이 아니다**(I6).
      const beforeTotal = afterPlace.softBalance + afterPlace.hardBalance;
      await runMintWorker();
      await indexMint();
      await judgeFinality();

      const afterFinal = await balances();
      expect(afterFinal).toMatchObject({
        softBalance: 0n,
        hardBalance: CHARGE_AMOUNT,
        softReserved: 0n,
        hardReserved: BET_AMOUNT,
      });
      // I6 를 두 시점 비교로 직접 본다 — 공용 불변식 검사가 못 보는 성질이다.
      expect(afterFinal.softBalance + afterFinal.hardBalance).toBe(beforeTotal);
      // 예약이 Soft 에서 Hard 로 **옮겨졌다.** 이제 릴레이어가 집어 갈 수 있다.
      const moved = await readBet(betId);
      expect(moved.reservedSoft).toBe(0n);
      expect(moved.reservedHard).toBe(BET_AMOUNT);
      expect(
        (
          await prisma.pointTransaction.findUniqueOrThrow({
            where: { id: chargeId },
          })
        ).status,
      ).toBe('COMPLETED');
      await expectInvariants(prisma, userId);

      // ④ 베팅 온체인 확정 — hard 와 hardReserved 가 **같은 값만큼** 함께 준다.
      await index(
        at(
          betPlaced({
            eventId: CHAIN_EVENT_IDS[0] ?? '0',
            bettor: WALLET,
            optionIndex: 0,
            amount: BET_AMOUNT,
            nonce: '363001',
          }),
          2n,
        ),
        (tx) =>
          handleBetPlaced(
            tx,
            at(
              betPlaced({
                eventId: CHAIN_EVENT_IDS[0] ?? '0',
                bettor: WALLET,
                optionIndex: 0,
                amount: BET_AMOUNT,
                nonce: '363001',
              }),
              2n,
            ),
          ),
      );

      const afterConfirm = await balances();
      expect(afterConfirm).toMatchObject({
        softBalance: 0n,
        hardBalance: REMAINDER,
        softReserved: 0n,
        hardReserved: 0n,
      });
      // 가용 Hard 가 변하지 않았다 — 소비는 잔액과 예약을 같이 줄인다.
      expect(availableForBet(afterConfirm)).toBe(REMAINDER);
      expect(availableForWithdraw(afterConfirm)).toBe(REMAINDER);
      await expectInvariants(prisma, userId);
    });
  });

  // ───────────────────────────────────────────────────────────
  // (b) 재배정 트리거 — 구멍 15 · 17
  // ───────────────────────────────────────────────────────────

  describe('(b) 재배정 트리거 — 원장 밖에서 부르는 지점', () => {
    /**
     * 구멍 #15 — 354 §8-3.
     *
     * `claim.ts:149` 가 `rebalanceReservations` 를 부른다. 그런데 `claim.e2e-spec.ts` 는
     * **잔액이 늘었는지만** 본다. 재배정이 실제로 대기 베팅을 살리는지는 아무도 안 봤다.
     * 이 줄을 지우면 상금을 받은 사용자의 대기 베팅이 눈앞의 Hard 를 두고 만료된다.
     */
    it('상금 수령으로 Hard 가 늘면 Soft 에 걸린 베팅이 전송 가능해진다', async () => {
      await charge().expect(201);
      const betId = await placeBet(0, BET_AMOUNT, '363010');
      await reserve(betId, BET_AMOUNT);

      // 전제 — 전액 Soft 예약이고 가용 Hard 는 0 이다 (I9).
      expect((await readBet(betId)).reservedSoft).toBe(BET_AMOUNT);
      expect(availableForWithdraw(await balances())).toBe(0n);

      // 수령할 것이 있어야 한다 — `applyClaim` 은 그 경기에 미수령 베팅이 없으면
      // 조용히 건너뛴다(`marked.count === 0`). 다른 경기에서 이긴 건을 만들어 둔다.
      await settledWin(1, '363011');

      // 상금이 체인에서 들어온다. hardBalance 가 는다.
      const event = at(
        claimed({
          eventId: CHAIN_EVENT_IDS[1] ?? '0',
          user: WALLET,
          amount: BET_AMOUNT,
        }),
        3n,
      );
      await index(event, (tx) => handleClaimed(tx, event));

      // 🔴 잔액만 보면 통과한다. 예약이 옮겨졌는지가 이 테스트의 전부다.
      const moved = await readBet(betId);
      expect(moved.reservedSoft).toBe(0n);
      expect(moved.reservedHard).toBe(BET_AMOUNT);

      const after = await balances();
      expect(after.hardBalance).toBe(BET_AMOUNT);
      expect(after.softReserved).toBe(0n);
      expect(after.hardReserved).toBe(BET_AMOUNT);
      await expectInvariants(prisma, userId);
    });

    /**
     * 구멍 #17 — 티켓 본문이 명시한 확정 사항.
     *
     * 거절된 행은 제자리에서 재활용된다(S15P21A503-315). 재활용은 행을 `QUEUED` 로
     * 되살리는데, 거절이 부른 `releaseReservation` 은 예약을 0 으로 만든다. **둘이 경쟁하면
     * 되살아난 행에 옛 예약이 남거나, 산 예약이 지워질 수 있다.**
     * `bets.service.ts:576` 이 이 위험을 주석으로만 인지하고 있었다.
     *
     * 요구는 하나다 — **순서와 무관하게 예약 두 칸이 0 으로 수렴한다.**
     */
    it('해제가 먼저 와도 예약 두 칸이 0 으로 수렴한다', async () => {
      const betId = await setUpRejectedBet('363020');

      await prisma.$transaction((tx) => releaseReservation(tx, 'BET', betId));
      await recycle(betId, '363021');

      const bet = await readBet(betId);
      expect(bet.reservedSoft).toBe(0n);
      expect(bet.reservedHard).toBe(0n);
      await expectInvariants(prisma, userId);
    });

    it('재활용이 먼저 와도 예약 두 칸이 0 으로 수렴한다', async () => {
      const betId = await setUpRejectedBet('363030');

      await recycle(betId, '363031');
      await prisma.$transaction((tx) => releaseReservation(tx, 'BET', betId));

      const bet = await readBet(betId);
      expect(bet.reservedSoft).toBe(0n);
      expect(bet.reservedHard).toBe(0n);
      await expectInvariants(prisma, userId);
    });
  });

  // ───────────────────────────────────────────────────────────
  // (c) 도메인 교차 — 구멍 4 · 11
  // ───────────────────────────────────────────────────────────

  describe('(c) 도메인을 가로지르는 순서', () => {
    /**
     * 구멍 #4 — 354 §8-3.
     *
     * `mint-confirm` 이 보는 역순은 **충전 두 건 사이**의 역순이다. 도메인을 가로지르는
     * 역순은 어느 스펙도 안 본다.
     *
     * ## 🔴 먼저, 도달할 수 없는 역순이 하나 있다
     *
     * *"어떤 베팅의 확정이 **그 베팅이 기대던 충전**의 민팅 확정보다 먼저 온다"* 는
     * **일어날 수 없다.** 그 베팅은 `reservedSoft > 0` 이고, 릴레이어는
     * [`relayer.service.ts:937`](../src/relayer/relayer.service.ts) 에서 `reservedSoft: 0`
     * 인 건만 집는다. 전송되지 않은 베팅은 `BetPlaced` 로그를 만들 수 없다.
     *
     * 이것은 정책의 결론이지 우연이 아니다 — *"Soft 로는 온체인 전송을 하지 않는다"*
     * (스키마 `bets.reservedSoft` 주석). 그래서 그 순서를 테스트로 만들면 **실제로는
     * 존재할 수 없는 상태를 단언**하게 된다.
     *
     * ## 도달할 수 있는 역순은 이것이다
     *
     * 베팅이 **이미 있던 Hard** 로 덮여 전송된 뒤, **다른 충전**이 아직 떠 있는 경우.
     * 두 로그는 서로 독립이므로 어느 쪽이 먼저 와도 된다. 검사하는 것은 **두 도메인이
     * 서로의 계산을 흔들지 않는가** 다.
     */
    it('베팅 확정과 다른 충전의 민팅 확정은 순서와 무관하게 같은 값을 남긴다', async () => {
      // 1차 충전을 확정해 Hard 1000 을 만든다.
      await charge().expect(201);
      await runMintWorker();
      await indexMint(1n);
      await judgeFinality();
      expect(await balances()).toMatchObject({
        softBalance: 0n,
        hardBalance: CHARGE_AMOUNT,
      });

      // 그 Hard 로 베팅을 덮는다 — 전송 가능한 상태다.
      const betId = await placeBet(0, BET_AMOUNT, '363040');
      await reserve(betId, BET_AMOUNT);
      expect((await readBet(betId)).reservedHard).toBe(BET_AMOUNT);
      expect((await readBet(betId)).reservedSoft).toBe(0n);

      // 2차 충전이 떠 있다 (Soft 1000).
      await charge().expect(201);
      await runMintWorker();

      // 베팅 확정이 **먼저** 온다.
      const placed = at(
        betPlaced({
          eventId: CHAIN_EVENT_IDS[0] ?? '0',
          bettor: WALLET,
          optionIndex: 0,
          amount: BET_AMOUNT,
          nonce: '363040',
        }),
        2n,
      );
      await index(placed, (tx) => handleBetPlaced(tx, placed));
      // 베팅 소비가 2차 충전의 Soft 를 건드리지 않았다.
      expect(await balances()).toMatchObject({
        softBalance: CHARGE_AMOUNT,
        hardBalance: REMAINDER,
        hardReserved: 0n,
      });

      // 그다음 2차 충전의 민팅 확정.
      await indexMint(3n, 1);
      await judgeFinality();

      // 두 도메인의 결과가 정확히 더해진다 — 어느 쪽도 상대를 덮지 않았다.
      const after = await balances();
      expect(after).toMatchObject({
        softBalance: 0n,
        hardBalance: REMAINDER + CHARGE_AMOUNT,
        softReserved: 0n,
        hardReserved: 0n,
      });
      expect((await readBet(betId)).status).toBe('CONFIRMED');
      await expectInvariants(prisma, userId);
    });

    /**
     * 구멍 #11 — 티켓 완료 기준에 직접 적혀 있다.
     * *"미전송 대기 만료 후 늦게 성공한 충전은 보존되며"*
     *
     * 베팅은 죽었지만 **돈은 사용자 것이다.** 전환을 건너뛰면 사용자가 결제한 1000 이
     * Soft 에 남아 영원히 인출되지 않는다.
     */
    it('대기 베팅이 만료된 뒤 늦게 확정된 충전은 잔액으로 보존된다', async () => {
      await charge().expect(201);
      const betId = await placeBet(0, BET_AMOUNT, '363050');
      await reserve(betId, BET_AMOUNT);
      await runMintWorker();

      // 전송되지 못한 채 마감이 지나 거절된다 — 예약이 풀린다.
      await prisma.$transaction(async (tx) => {
        await releaseReservation(tx, 'BET', betId);
        await tx.bet.update({
          where: { id: betId },
          data: { status: 'REJECTED', failReason: 'DEADLINE_EXPIRED' },
        });
      });
      expect(await balances()).toMatchObject({
        softBalance: CHARGE_AMOUNT,
        softReserved: 0n,
      });

      // 그 **뒤에** 충전이 확정된다.
      await indexMint(4n);
      await judgeFinality();

      // 🔴 베팅은 죽었어도 1000 은 그대로 사용자 것이고, 이제 인출 가능한 Hard 다.
      const after = await balances();
      expect(after).toMatchObject({
        softBalance: 0n,
        hardBalance: CHARGE_AMOUNT,
        softReserved: 0n,
        hardReserved: 0n,
      });
      expect(availableForWithdraw(after)).toBe(CHARGE_AMOUNT);
      await expectInvariants(prisma, userId);
    });
  });

  // ───────────────────────────────────────────────────────────
  // (d) 지연 분리 측정 — §8-5
  // ───────────────────────────────────────────────────────────

  describe('(d) 지연 — 두 값을 분리해서 잰다', () => {
    /**
     * 354 §8-5. **이 티켓의 핵심 주장을 숫자로 만드는 자리다** —
     * *"충전 응답이 빨라지는 것과 베팅이 체인에 들어가는 것은 별개다."*
     *
     * 🔴 **온체인 확정 시간에는 임계값을 걸지 않는다.** 정책 문서가 *"목표를 걸지
     * 않는다"* 고 못 박았고, 로컬 값에 임계값을 걸면 CI 가 체인 속도로 흔들린다.
     * 측정해서 남기기만 한다. 전송 여유·마감 여유의 실제 값은 Amoy 실측 후
     * 후속 티켓([-369](https://ssafy.atlassian.net/browse/S15P21A503-369))이 정한다.
     */
    it('충전 응답은 체인을 기다리지 않는다 — DB 왕복 수준이다', async () => {
      const startedAt = process.hrtime.bigint();
      await charge().expect(201);
      const responseMs =
        Number(process.hrtime.bigint() - startedAt) / 1_000_000;

      // 단언의 본체는 시간이 아니라 **체인 호출이 없었다는 사실**이다. 시간은 그
      // 사실의 결과일 뿐이고, 느슨한 상한은 회귀(동기 체인 호출 유입)만 잡는다.
      expect(await prisma.pointTransaction.count({ where: { userId } })).toBe(
        1,
      );
      expect(await balances()).toMatchObject({ hardBalance: 0n });
      expect(responseMs).toBeLessThan(2_000);

      console.info(
        `[363] 충전 API 응답 ${responseMs.toFixed(1)}ms (로컬 기준 · 체인 호출 0회)`,
      );
    });

    it('온체인 참여 확정까지의 시간은 재기만 한다 — 목표를 걸지 않는다', async () => {
      await charge().expect(201);
      const betId = await placeBet(0, BET_AMOUNT, '363060');
      await reserve(betId, BET_AMOUNT);

      const startedAt = process.hrtime.bigint();
      await runMintWorker();
      await indexMint(5n);
      await judgeFinality();
      const placedEvent = at(
        betPlaced({
          eventId: CHAIN_EVENT_IDS[0] ?? '0',
          bettor: WALLET,
          optionIndex: 0,
          amount: BET_AMOUNT,
          nonce: '363060',
        }),
        6n,
      );
      await index(placedEvent, (tx) => handleBetPlaced(tx, placedEvent));
      const confirmMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;

      expect((await readBet(betId)).status).toBe('CONFIRMED');
      await expectInvariants(prisma, userId);

      // 🔴 단언 없음. 로컬 값은 로컬 기준일 뿐이다 (§8-5).
      console.info(
        `[363] 온체인 참여 확정 ${confirmMs.toFixed(1)}ms ` +
          `(로컬 목 체인 기준 · Amoy 실측은 S15P21A503-369)`,
      );
    });
  });

  // ───────────────────────────────────────────────────────────
  // 시나리오 조립 헬퍼
  // ───────────────────────────────────────────────────────────

  /** 접수가 하는 일 — Hard 우선, 부족분만 Soft (§3-1). */
  async function reserve(betId: bigint, amount: bigint): Promise<void> {
    await prisma.$transaction(async (tx) => {
      const result = await reserveForBet(tx, userId, betId, amount);
      expect(result.ok).toBe(true);
    });
  }

  /**
   * 온체인 거절까지 끝난 베팅 하나를 만든다. (b) 의 경쟁 시나리오 출발점이다.
   *
   * 거절 핸들러가 이미 `releaseReservation` 을 부르므로, 경쟁을 만들려면 **그 뒤에**
   * 해제나 재활용을 한 번 더 넣는다. 그것이 실제로 일어나는 모양이다 — 릴레이어의 만료
   * 처리와 인덱서의 거절 처리가 같은 행을 동시에 본다.
   */
  async function setUpRejectedBet(nonce: string): Promise<bigint> {
    await charge().expect(201);
    const betId = await placeBet(0, BET_AMOUNT, nonce);
    await reserve(betId, BET_AMOUNT);

    const event = at(
      betRejected({ bettor: WALLET, nonce, reason: 'DEADLINE_EXPIRED' }),
      7n,
    );
    await index(event, (tx) => handleBetRejected(tx, event));
    return betId;
  }

  /**
   * 다른 경기에서 적중해 **수령을 기다리는** 확정 베팅 하나를 만든다.
   *
   * `applyClaim` 은 `(eventId, walletAddress, claimedAt IS NULL)` 로 대상을 찾고, 없으면
   * 잔액을 건드리지 않고 돌아간다. 상금 경로를 검사하려면 그 대상이 실제로 있어야 한다.
   *
   * 예약은 0 이다 — 이미 온체인 확정된 건이라 잠글 것이 없다. `QUEUED` 가 아니므로
   * I4·I5 의 합에도 들어가지 않는다.
   */
  async function settledWin(eventIndex: number, nonce: string): Promise<void> {
    await prisma.bet.create({
      data: {
        eventId: eventIds[eventIndex] ?? 0n,
        walletAddress: WALLET,
        userId,
        optionIndex: 0,
        amount: BET_AMOUNT,
        status: 'CONFIRMED',
        signature: `0x${'e'.repeat(130)}`,
        nonce,
        deadline: new Date(Date.now() + 3_600_000),
        // 산출해 둔 예상액. 체인이 보낸 값과 달라도 경보만 남지만, 맞춰 두면 그 경보가
        // 이 스펙의 출력에 섞이지 않는다.
        payoutAmount: BET_AMOUNT,
        reservedSoft: 0n,
        reservedHard: 0n,
      },
    });
  }

  /**
   * 거절된 행의 제자리 재활용 (S15P21A503-315) — `bets.service.ts` 가 하는 일과 같은
   * 모양으로, 행을 `QUEUED` 로 되살리고 새 논스를 심는다.
   */
  async function recycle(betId: bigint, nonce: string): Promise<void> {
    await prisma.bet.update({
      where: { id: betId },
      data: {
        status: 'QUEUED',
        failReason: null,
        nonce,
        deadline: new Date(Date.now() + 3_600_000),
      },
    });
  }
});
