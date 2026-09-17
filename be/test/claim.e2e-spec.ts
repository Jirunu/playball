import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Wallet } from 'ethers';
import request from 'supertest';
import { BALANCE_SELECT, availableForBet } from '../src/balance/ledger';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { ERROR_CODES } from '../src/common/errors/codes';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ClaimsService } from '../src/modules/claims/claims.service';
import { handleClaimed, handleRefunded } from '../src/indexer/handlers/claim';
import { hashPassword } from '../src/modules/auth/password';
import { claimed, refunded } from './fixtures/chain-events';

/**
 * 정산 수령 (S15P21A503-196, Slice 1.7.1).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * 1. **수령 확정이 진짜로 잔액을 올리는가** — 완료 기준 ⑤. 목 Prisma 는 `increment` 를
 *    실행하지 않는다. 실제 컬럼이 늘어나는지는 DB 가 있어야 보인다
 * 2. **표시와 잔액이 한 트랜잭션인가 · 두 번 처리해도 한 번만 오르는가** — 완료 기준 ⑥.
 *    멱등성의 자물쇠가 `claimedAt IS NULL` 조건부 갱신인데, 목은 그 조건을 평가하지 않는다
 * 3. **접수 → 확정 사이의 상태 전이가 화면에 보이는가** — 완료 기준 ③.
 *    `CLAIMABLE` → `CLAIMING` → `CLAIMED` 가 실제 컬럼 조합에서 나오는지
 *
 * 2번이 이 파일의 핵심이다. 같은 로그가 두 번 들어오는 것은 예외가 아니라 **설계된
 * 동작**이고(인덱서 재시작·replay), 여기서 새면 사용자 잔액이 두 배가 된다.
 *
 * 체인은 `CHAIN_ADAPTER=mock`(`.env.test`)이라 실제로 나가지 않는다. 서명은 진짜다 —
 * 서버가 내려준 도메인으로 테스트 지갑이 직접 서명한다.
 *
 * **인덱서 핸들러를 직접 부른다.** 폴러를 돌리지 않고 로그를 손으로 밀어 넣는 방식은
 * `bet-placement.e2e-spec.ts` 가 확정 핸들러에 쓴 것과 같다 — 이 파일이 보려는 것은
 * "로그가 도착했을 때 무슨 일이 일어나는가" 이지 폴링 자체가 아니다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const PASSWORD = 'password1234!';
const INTENTS_PATH = '/api/v1/claims/intents';
const CLAIMS_PATH = '/api/v1/claims';

/** 하드햇 2번 계정 키. 공개된 테스트 키이며 로컬 체인 밖에서는 아무 의미가 없다. */
const MEMBER_KEY =
  '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a';
/** 남의 서명이 거절되는지 보려면 다른 키가 필요하다. 하드햇 3번 계정. */
const OUTSIDER_KEY =
  '0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6';

const memberWallet = new Wallet(MEMBER_KEY);
const outsiderWallet = new Wallet(OUTSIDER_KEY);
const MEMBER_ADDRESS = memberWallet.address.toLowerCase();

const MEMBER = {
  loginId: 'e2e-claim-user',
  nickname: 'e2e수령일반',
  walletAddress: MEMBER_ADDRESS,
};

const LOGIN_IDS = [MEMBER.loginId];

const BALANCE = 5_000n;
const BET_AMOUNT = 1_000n;
const PAYOUT = 2_375n;

/**
 * 이 파일이 만드는 이벤트만 지운다 — 다른 e2e 파일과 DB 를 공유한다.
 *
 * ⚠️ **새 이벤트를 만들면 반드시 여기 등록한다.**
 */
const SETTLED_EVENT = '919601';
const PENDING_EVENT = '919602';
const LOST_EVENT = '919603';
const CANCELLED_EVENT = '919604';
const SEED_EVENT = 'seed-19605';
const CHAIN_EVENT_IDS = [
  SETTLED_EVENT,
  PENDING_EVENT,
  LOST_EVENT,
  CANCELLED_EVENT,
  SEED_EVENT,
];

const CHAIN_ID = 31337;

type SigningPayload = {
  domain: Record<string, unknown>;
  types: Record<string, Array<{ name: string; type: string }>>;
  message: { nonce: string; deadline: number; [key: string]: unknown };
};
type SuccessBody = { success: true; data: Record<string, unknown> };
type ErrorBody = { success: false; error: { code: string } };

function asSuccess(response: request.Response): SuccessBody {
  return response.body as SuccessBody;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

/** ethers 는 `EIP712Domain` 이 들어 있으면 주 타입 추론이 모호해져 던진다. */
function withoutDomainType(
  types: SigningPayload['types'],
): SigningPayload['types'] {
  return Object.fromEntries(
    Object.entries(types).filter(([name]) => name !== 'EIP712Domain'),
  );
}

describe('정산 수령 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let token: string;
  let userId: bigint;
  /**
   * 내 수령 현황 경로 (S15P21A503-409).
   * 경로에 `userId` 가 들어가서 사용자를 만든 뒤에야 정해진다 — 그래서 상수가 아니다.
   */
  let MY_CLAIMS_PATH: string;
  /** chainEventId → DB 기본키 */
  let eventIds: Map<string, bigint>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    await cleanUp();

    const member = await prisma.user.create({
      data: {
        loginId: MEMBER.loginId,
        passwordHash: await hashPassword(PASSWORD),
        nickname: MEMBER.nickname,
        walletAddress: MEMBER.walletAddress,
        address: '서울특별시 강남구 테헤란로 1',
        email: `${MEMBER.loginId}@example.com`,
        phone: '010-0000-0196',
      },
      select: { id: true },
    });
    userId = member.id;
    MY_CLAIMS_PATH = `/api/v1/users/${userId}/claims`;

    const logIn = await request(app.getHttpServer())
      .post('/api/v1/auth/log-in')
      .send({ loginId: MEMBER.loginId, password: PASSWORD })
      .expect(200);
    token = (logIn.body as { data: { accessToken: string } }).data.accessToken;
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  beforeEach(async () => {
    await removeEvents();
    await prisma.user.update({
      where: { id: userId },
      data: { hardBalance: BALANCE },
    });

    eventIds = new Map();
    for (const chainEventId of CHAIN_EVENT_IDS) {
      eventIds.set(chainEventId, await createEvent(chainEventId));
    }
  });

  /**
   * 이 파일이 만든 적립 기록·베팅·이벤트를 지운다.
   *
   * **순서가 있다.** `bets`·`claim_requests` 의 외래 키가 `ON DELETE RESTRICT` 라 이벤트를
   * 먼저 지울 수 없다.
   * 적립 기록(S15P21A503-407)도 `bets` 를 참조하므로 베팅보다 먼저 지운다 — 이 파일이
   * 만든 베팅에 달린 것만 지워 다른 e2e 파일의 데이터를 건드리지 않는다.
   */
  async function removeEvents(): Promise<void> {
    // 수령 접수도 이벤트를 참조한다 (S15P21A503-693). 베팅과 같은 이유로 먼저 지운다.
    await prisma.claimRequest.deleteMany({
      where: { walletAddress: MEMBER_ADDRESS },
    });
    await prisma.mileageGrant.deleteMany({
      where: { bet: { walletAddress: MEMBER_ADDRESS } },
    });
    await prisma.bet.deleteMany({ where: { walletAddress: MEMBER_ADDRESS } });
    await prisma.bettingOption.deleteMany({
      where: { event: { chainEventId: { in: CHAIN_EVENT_IDS } } },
    });
    await prisma.bettingEvent.deleteMany({
      where: { chainEventId: { in: CHAIN_EVENT_IDS } },
    });
  }

  async function cleanUp(): Promise<void> {
    await removeEvents();
    await prisma.user.deleteMany({ where: { loginId: { in: LOGIN_IDS } } });
  }

  /** 정산이 끝난(또는 아직 안 끝난) 이벤트 하나를 만든다. */
  async function createEvent(chainEventId: string): Promise<bigint> {
    const suffix = chainEventId.replace(/\D/g, '').slice(-4);
    const event = await prisma.bettingEvent.create({
      data: {
        chainEventId,
        category: 'KBO',
        title: `e2e 수령 ${chainEventId}`,
        startsAt: new Date(Date.now() - 7_200_000),
        metadataHash: `0x${suffix.padStart(64, '1')}`,
        minBet: 1_000n,
        maxBet: 100_000n,
        closesAt: new Date(Date.now() - 3_600_000),
        status: 'OPEN',
        createdBy: userId,
        chainId: CHAIN_ID,
        txHash: `0x${suffix.padStart(64, '3')}`,
        logIndex: 0,
        blockNumber: 1n,
        options: {
          create: [0, 1].map((optionIndex) => ({
            optionIndex,
            label: optionIndex === 0 ? '두산 베어스' : 'LG 트윈스',
            chainId: CHAIN_ID,
            txHash: `0x${suffix.padStart(64, '3')}`,
            logIndex: 0,
            blockNumber: 1n,
          })),
        },
      },
      select: { id: true },
    });
    return event.id;
  }

  /** 정산 결과를 프로젝션에 심는다. 정산 핸들러(-194)가 남겼을 상태를 그대로 만든다. */
  async function placeSettledBet(
    chainEventId: string,
    over: {
      status?: string;
      eventStatus?: string;
      payoutAmount?: bigint | null;
      winningOptionIndex?: number | null;
      // 참여 축 (S15P21A503-205). 베팅이 기록된 해시는 수령 해시와 다른 값이다.
      txHash?: string | null;
      chainId?: number | null;
      failReason?: string | null;
      /** 실제 적립 기록 (S15P21A503-407). 안 주면 기록을 만들지 않는다. */
      mileage?: bigint;
      /**
       * 정산 근거 3종 (S15P21A503-408). 안 주면 정산 핸들러와 같이 동작한다 —
       * `SETTLED` 면 기본 세 값이 들어가고, 그 외(정산 전·취소)는 `null` 이다.
       */
      pools?: { totalPool: bigint; winnerPool: bigint; rake: bigint } | null;
    } = {},
  ): Promise<bigint> {
    const eventId = eventIds.get(chainEventId)!;
    const {
      status = 'CONFIRMED',
      eventStatus = 'SETTLED',
      payoutAmount = PAYOUT,
      winningOptionIndex = 0,
      txHash = null,
      chainId = null,
      failReason = null,
      mileage,
      // 정산 로그가 실어 온 값. payout 2375 = floor(1000 × (10000 − 500) / 4000) 과 맞다.
      pools = eventStatus === 'SETTLED'
        ? { totalPool: 10_000n, winnerPool: 4_000n, rake: 500n }
        : null,
    } = over;

    await prisma.bettingEvent.update({
      where: { id: eventId },
      data: {
        status: eventStatus,
        winningOptionIndex,
        settledAt: eventStatus === 'SETTLED' ? new Date() : null,
        cancelledAt: eventStatus === 'CANCELLED' ? new Date() : null,
        // 정산 근거 3종 (S15P21A503-408). 정산 전·취소는 null 이다.
        totalPool: pools?.totalPool ?? null,
        winnerPool: pools?.winnerPool ?? null,
        rake: pools?.rake ?? null,
      },
    });

    const bet = await prisma.bet.create({
      data: {
        eventId,
        userId,
        walletAddress: MEMBER_ADDRESS,
        optionIndex: 0,
        amount: BET_AMOUNT,
        status,
        signature: `0x${'b'.repeat(130)}`,
        nonce: `${chainEventId.replace(/\D/g, '')}1`,
        deadline: new Date(Date.now() - 1_000),
        payoutAmount,
        txHash,
        chainId,
        failReason,
        // 체인 4종은 함께 채워야 UNIQUE(chainId, txHash, logIndex)가 성립한다.
        ...(txHash === null ? {} : { logIndex: 0, blockNumber: 1n }),
      },
      select: { id: true },
    });

    // 적립기가 남겼을 기록을 그대로 심는다 (S15P21A503-407). 적립 알고리즘은 여기서
    // 재현하지 않는다 — 이 API 가 보는 것은 기록의 존재와 금액뿐이다.
    if (mileage !== undefined) {
      await prisma.mileageGrant.create({
        data: { betId: bet.id, userId, amount: mileage },
      });
    }

    return eventId;
  }

  function post(path: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  function get(path: string) {
    return request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${token}`);
  }

  /** 발급 → 서명까지 한 번에. 접수 요청 본문을 돌려준다. */
  async function signIntent(
    dbEventId: bigint,
    signer: Wallet = memberWallet,
  ): Promise<Record<string, unknown>> {
    const issued = await post(INTENTS_PATH, {
      eventId: dbEventId.toString(),
    }).expect(200);
    const payload = asSuccess(issued).data as unknown as SigningPayload;

    const signature = await signer.signTypedData(
      payload.domain,
      withoutDomainType(payload.types),
      payload.message,
    );

    return {
      eventId: dbEventId.toString(),
      nonce: payload.message.nonce,
      deadline: payload.message.deadline,
      signature,
    };
  }

  /** 온체인 로그가 도착한 상황을 만든다. 인덱서가 열어 주는 트랜잭션까지 흉내낸다. */
  async function deliverClaimLog(
    chainEventId: string,
    kind: 'Claimed' | 'Refunded',
    amount: bigint,
    txHash = `0x${'c'.repeat(64)}`,
  ): Promise<void> {
    const fixture = (kind === 'Claimed' ? claimed : refunded)({
      eventId: chainEventId,
      user: MEMBER_ADDRESS,
      amount,
    });

    await prisma.$transaction(async (tx) => {
      const handler = kind === 'Claimed' ? handleClaimed : handleRefunded;
      await handler(tx, {
        chainId: CHAIN_ID,
        blockNumber: 30n,
        blockHash: '0xb',
        txHash,
        logIndex: 0,
        address: '0xmarket',
        eventName: fixture.eventName,
        args: fixture.args,
      });
    });
  }

  async function readBalance(): Promise<bigint> {
    const row = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: BALANCE_SELECT,
    });
    return availableForBet(row);
  }

  // ─────────────────────────────────────────────────────────
  // 서명 재료 발급
  // ─────────────────────────────────────────────────────────

  describe('POST /claims/intents', () => {
    it('지갑에 그대로 넘길 수 있는 Claim 문서를 200 으로 준다', async () => {
      const eventId = await placeSettledBet(SETTLED_EVENT);

      const response = await post(INTENTS_PATH, {
        eventId: eventId.toString(),
      }).expect(200);

      const payload = asSuccess(response).data as unknown as SigningPayload;
      expect(payload).toMatchObject({ primaryType: 'Claim' });
      // 서명에 들어가는 것은 온체인 번호다. 요청에 넣은 DB 기본키가 아니다.
      expect(payload.message).toMatchObject({
        eventId: SETTLED_EVENT,
        bettor: MEMBER_ADDRESS,
      });
      expect(payload.types).toHaveProperty('EIP712Domain');
    });

    it('아무것도 저장하지 않는다 — 논스도 남지 않는다', async () => {
      const eventId = await placeSettledBet(SETTLED_EVENT);
      const before = await prisma.bet.findUniqueOrThrow({
        where: {
          eventId_walletAddress: { eventId, walletAddress: MEMBER_ADDRESS },
        },
        select: { nonce: true, claimTxHash: true, claimedAt: true },
      });

      await post(INTENTS_PATH, { eventId: eventId.toString() }).expect(200);

      const after = await prisma.bet.findUniqueOrThrow({
        where: {
          eventId_walletAddress: { eventId, walletAddress: MEMBER_ADDRESS },
        },
        select: { nonce: true, claimTxHash: true, claimedAt: true },
      });
      expect(after).toEqual(before);
    });

    it('아직 정산되지 않았으면 409 CLAIM_NOT_SETTLED 다', async () => {
      const eventId = await placeSettledBet(PENDING_EVENT, {
        eventStatus: 'CLOSED',
        payoutAmount: null,
        winningOptionIndex: null,
      });

      const response = await post(INTENTS_PATH, {
        eventId: eventId.toString(),
      }).expect(409);

      expect(asError(response).error.code).toBe(ERROR_CODES.CLAIM_NOT_SETTLED);
    });

    it('미적중이면 422 CLAIM_NOTHING_TO_CLAIM 이다', async () => {
      const eventId = await placeSettledBet(LOST_EVENT, {
        payoutAmount: 0n,
        winningOptionIndex: 1,
      });

      const response = await post(INTENTS_PATH, {
        eventId: eventId.toString(),
      }).expect(422);

      expect(asError(response).error.code).toBe(
        ERROR_CODES.CLAIM_NOTHING_TO_CLAIM,
      );
    });

    it('참여하지 않은 경기는 404 다', async () => {
      const eventId = eventIds.get(SETTLED_EVENT)!;

      const response = await post(INTENTS_PATH, {
        eventId: eventId.toString(),
      }).expect(404);

      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('체결되지 않은 베팅(QUEUED)은 404 다', async () => {
      const eventId = await placeSettledBet(SETTLED_EVENT, {
        status: 'QUEUED',
        payoutAmount: null,
      });

      await post(INTENTS_PATH, { eventId: eventId.toString() }).expect(404);
    });

    // 로컬 시드가 넣은 `seed-*` 는 온체인 번호가 아니다. BigInt 로 바꾸면 500 이 된다.
    it('온체인 번호가 아닌 경기는 409 EVENT_NOT_ON_CHAIN 이다', async () => {
      const eventId = await placeSettledBet(SEED_EVENT);

      const response = await post(INTENTS_PATH, {
        eventId: eventId.toString(),
      }).expect(409);

      expect(asError(response).error.code).toBe(ERROR_CODES.EVENT_NOT_ON_CHAIN);
    });

    it('BIGINT 를 넘는 eventId 는 404 다 (500 이 아니다)', async () => {
      await post(INTENTS_PATH, { eventId: '99999999999999999999' }).expect(404);
    });

    it('토큰이 없으면 401 이다', async () => {
      await request(app.getHttpServer())
        .post(INTENTS_PATH)
        .send({ eventId: '1' })
        .expect(401);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 수령 접수
  // ─────────────────────────────────────────────────────────

  describe('POST /claims', () => {
    /**
     * 🔴 **접수는 보내지 않는다** (S15P21A503-693). 전송이 워커로 옮겨가면서 접수 시점에는
     * 트랜잭션이 없다 — 좌표가 `null` 인 것이 곧 *"아직 배출 안 됐다"* 다.
     */
    it('🔴 202 접수증의 좌표는 null 이고 해시도 아직 없다', async () => {
      const eventId = await placeSettledBet(SETTLED_EVENT);
      const body = await signIntent(eventId);

      const response = await post(CLAIMS_PATH, body).expect(202);

      const receipt = asSuccess(response).data;
      expect(receipt.chainId).toBeNull();
      expect(receipt.txHash).toBeNull();
      // 서명 논스를 그대로 돌려준다 — 릴레이어 계정 논스는 아직 배정 전이다.
      expect(receipt.nonce).toBe(body.nonce);

      const bet = await prisma.bet.findUniqueOrThrow({
        where: {
          eventId_walletAddress: { eventId, walletAddress: MEMBER_ADDRESS },
        },
        select: { claimTxHash: true, claimedAt: true },
      });
      expect(bet.claimTxHash).toBeNull();
      expect(bet.claimedAt).toBeNull();
    });

    /**
     * 🔴 **큐가 실제로 흐르는지를 실 DB 로 본다** (S15P21A503-693).
     *
     * 단위 스펙은 배출 판단을 보지만, 접수가 남긴 `claim_requests` 행을 배출기가 **정말
     * 집어 가는지**는 같은 DB 를 거쳐야 안다.
     */
    it('🔴 배출 틱이 돌면 그 베팅에 claimTxHash 가 붙는다', async () => {
      const eventId = await placeSettledBet(SETTLED_EVENT);
      await post(CLAIMS_PATH, await signIntent(eventId)).expect(202);

      const result = await app.get(ClaimsService).drainQueuedClaims();

      expect(result).toMatchObject({ sent: 1, expired: 0 });
      const bet = await prisma.bet.findUniqueOrThrow({
        where: {
          eventId_walletAddress: { eventId, walletAddress: MEMBER_ADDRESS },
        },
        select: { claimTxHash: true, claimedAt: true },
      });
      expect(bet.claimTxHash).toMatch(/^0x[0-9a-f]{64}$/);
      // 확정은 인덱서 몫이다. 배출만으로 찍히면 안 된다.
      expect(bet.claimedAt).toBeNull();
    });

    /**
     * 🔴 **마감이 지나면 보내지 않는다.** 백엔드는 다시 서명할 수 없어, 보내 봐야
     * 컨트랙트가 되돌리고 릴레이어 가스만 탄다. 접수를 끝내면 부분 유니크가 풀려
     * 사용자가 새 서명으로 다시 접수할 수 있다.
     */
    it('🔴 마감이 지난 접수는 보내지 않고 끝낸다', async () => {
      const eventId = await placeSettledBet(SETTLED_EVENT);
      await post(CLAIMS_PATH, await signIntent(eventId)).expect(202);

      const result = await app
        .get(ClaimsService)
        .drainQueuedClaims(new Date(Date.now() + 24 * 60 * 60 * 1000));

      expect(result).toMatchObject({ sent: 0, expired: 1 });
      const bet = await prisma.bet.findUniqueOrThrow({
        where: {
          eventId_walletAddress: { eventId, walletAddress: MEMBER_ADDRESS },
        },
        select: { claimTxHash: true },
      });
      expect(bet.claimTxHash).toBeNull();

      const request = await prisma.claimRequest.findFirstOrThrow({
        where: { eventId, walletAddress: MEMBER_ADDRESS },
        select: { status: true, failReason: true },
      });
      expect(request.status).toBe('FAILED');
      expect(request.failReason).toContain('서명 마감');
    });

    it('접수해도 잔액은 그대로다 — 확정 전이다', async () => {
      const eventId = await placeSettledBet(SETTLED_EVENT);
      const body = await signIntent(eventId);

      await post(CLAIMS_PATH, body).expect(202);

      expect(await readBalance()).toBe(BALANCE);
    });

    it('남의 서명은 400 SIGNATURE_INVALID 다', async () => {
      const eventId = await placeSettledBet(SETTLED_EVENT);
      const body = await signIntent(eventId, outsiderWallet);

      const response = await post(CLAIMS_PATH, body).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.SIGNATURE_INVALID);
    });

    it('발급값을 고쳐 보내면 400 이다', async () => {
      const eventId = await placeSettledBet(SETTLED_EVENT);
      const body = await signIntent(eventId);

      const response = await post(CLAIMS_PATH, {
        ...body,
        nonce: '12345678901234567890',
      }).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.SIGNATURE_INVALID);
    });

    it('본문에 없는 필드를 보내면 400 이다', async () => {
      const eventId = await placeSettledBet(SETTLED_EVENT);
      const body = await signIntent(eventId);

      await post(CLAIMS_PATH, { ...body, amount: '2375' }).expect(400);
    });

    it('이미 확정된 건은 409 CLAIM_ALREADY_CLAIMED 다', async () => {
      const eventId = await placeSettledBet(SETTLED_EVENT);
      const body = await signIntent(eventId);
      await deliverClaimLog(SETTLED_EVENT, 'Claimed', PAYOUT);

      const response = await post(CLAIMS_PATH, body).expect(409);

      expect(asError(response).error.code).toBe(
        ERROR_CODES.CLAIM_ALREADY_CLAIMED,
      );
    });
  });

  // ─────────────────────────────────────────────────────────
  // 수령 확정 — 온체인 로그가 근거다
  // ─────────────────────────────────────────────────────────

  describe('Claimed / Refunded 로그 처리', () => {
    it('잔액이 로그 금액만큼 늘고 수령 시각이 찍힌다', async () => {
      const eventId = await placeSettledBet(SETTLED_EVENT);

      await deliverClaimLog(SETTLED_EVENT, 'Claimed', PAYOUT);

      expect(await readBalance()).toBe(BALANCE + PAYOUT);
      const bet = await prisma.bet.findUniqueOrThrow({
        where: {
          eventId_walletAddress: { eventId, walletAddress: MEMBER_ADDRESS },
        },
        select: { claimedAt: true, claimTxHash: true },
      });
      expect(bet.claimedAt).not.toBeNull();
      expect(bet.claimTxHash).toBe(`0x${'c'.repeat(64)}`);
    });

    it('같은 로그를 두 번 처리해도 잔액은 한 번만 오른다 (멱등성)', async () => {
      await placeSettledBet(SETTLED_EVENT);

      await deliverClaimLog(SETTLED_EVENT, 'Claimed', PAYOUT);
      await deliverClaimLog(SETTLED_EVENT, 'Claimed', PAYOUT);

      expect(await readBalance()).toBe(BALANCE + PAYOUT);
    });

    it('취소 이벤트는 Refunded 로 원금이 들어온다', async () => {
      await placeSettledBet(CANCELLED_EVENT, {
        eventStatus: 'CANCELLED',
        payoutAmount: BET_AMOUNT,
        winningOptionIndex: null,
      });

      await deliverClaimLog(CANCELLED_EVENT, 'Refunded', BET_AMOUNT);

      expect(await readBalance()).toBe(BALANCE + BET_AMOUNT);
    });

    it('확정이 접수 해시를 덮어쓴다 — 실제로 성사된 트랜잭션이 남는다', async () => {
      const eventId = await placeSettledBet(SETTLED_EVENT);
      const body = await signIntent(eventId);
      const accepted = await post(CLAIMS_PATH, body).expect(202);
      const acceptedHash = asSuccess(accepted).data.txHash as string;

      const minedHash = `0x${'d'.repeat(64)}`;
      await deliverClaimLog(SETTLED_EVENT, 'Claimed', PAYOUT, minedHash);

      const bet = await prisma.bet.findUniqueOrThrow({
        where: {
          eventId_walletAddress: { eventId, walletAddress: MEMBER_ADDRESS },
        },
        select: { claimTxHash: true },
      });
      expect(bet.claimTxHash).toBe(minedHash);
      expect(bet.claimTxHash).not.toBe(acceptedHash);
    });
  });

  // ─────────────────────────────────────────────────────────
  // 조회 — 완료 기준 ③
  // ─────────────────────────────────────────────────────────

  describe('GET /users/{userId}/claims', () => {
    it('상태 4종을 각각 구분해 내려준다', async () => {
      await placeSettledBet(SETTLED_EVENT);
      await placeSettledBet(PENDING_EVENT, {
        eventStatus: 'CLOSED',
        payoutAmount: null,
        winningOptionIndex: null,
      });
      await placeSettledBet(LOST_EVENT, {
        payoutAmount: 0n,
        winningOptionIndex: 1,
      });
      await placeSettledBet(CANCELLED_EVENT, {
        eventStatus: 'CANCELLED',
        payoutAmount: BET_AMOUNT,
        winningOptionIndex: null,
      });
      await deliverClaimLog(CANCELLED_EVENT, 'Refunded', BET_AMOUNT);

      const response = await get(MY_CLAIMS_PATH).expect(200);

      const page = asSuccess(response).data as unknown as {
        items: { eventId: string; claimStatus: string }[];
        totalElements: number;
      };
      const byEventId = new Map(
        page.items.map((item) => [item.eventId, item.claimStatus]),
      );
      expect(byEventId.get(eventIds.get(SETTLED_EVENT)!.toString())).toBe(
        'CLAIMABLE',
      );
      expect(byEventId.get(eventIds.get(PENDING_EVENT)!.toString())).toBe(
        'PENDING_SETTLEMENT',
      );
      expect(byEventId.get(eventIds.get(LOST_EVENT)!.toString())).toBe(
        'NOTHING_TO_CLAIM',
      );
      expect(byEventId.get(eventIds.get(CANCELLED_EVENT)!.toString())).toBe(
        'CLAIMED',
      );
    });

    // S15P21A503-196 이 보던 범위다. 필터를 열었어도 이 값 하나로 그대로 재현된다 —
    // 그것이 `-205` 가 새 경로를 내지 않고 필터를 연 근거다.
    it('?status=CONFIRMED 면 체결된 것만 온다', async () => {
      await placeSettledBet(SETTLED_EVENT);
      await placeSettledBet(LOST_EVENT, {
        status: 'REJECTED',
        payoutAmount: null,
      });

      const response = await get(`${MY_CLAIMS_PATH}?status=CONFIRMED`).expect(
        200,
      );

      const { items } = asSuccess(response).data as unknown as {
        items: { betStatus: string }[];
      };
      expect(items).toHaveLength(1);
      expect(items[0]?.betStatus).toBe('CONFIRMED');
    });

    // 이것이 없으면 사용자는 **포인트가 빠진 채 기록이 없는 구간**을 만난다 (완료 기준 ④).
    it('status 를 안 주면 거절된 베팅도 온다', async () => {
      await placeSettledBet(SETTLED_EVENT, {
        status: 'REJECTED',
        payoutAmount: null,
        failReason: 'DEADLINE_EXPIRED',
      });

      const response = await get(MY_CLAIMS_PATH).expect(200);

      const { items } = asSuccess(response).data as unknown as {
        items: {
          betStatus: string;
          claimStatus: string | null;
          isHit: boolean | null;
          rejectReason: string | null;
        }[];
      };
      expect(items).toHaveLength(1);
      expect(items[0]?.betStatus).toBe('REJECTED');
      // 거절된 건에는 정산될 것이 없다. PENDING_SETTLEMENT 로 보이면 안 된다.
      expect(items[0]?.claimStatus).toBeNull();
      expect(items[0]?.isHit).toBeNull();
      // 만료와 온체인 거절이 같은 REJECTED 라, 둘을 구분하는 것은 이 값뿐이다.
      expect(items[0]?.rejectReason).toBe('DEADLINE_EXPIRED');
    });

    // ── 거절 사유의 두 축 (S15P21A503-458) ──────────────────────
    //
    // `bets.failReason` 에는 성격이 다른 둘이 들어간다 — 사용자에게 보여 줄 **거절 사유**
    // (REJECTED 행)와 운영자가 SQL 로 찾는 **표식**(비종결 행). 뒤엣것이 API 로 나가면
    // 내부 식별자가 사용자에게 흘러간다.

    it('🔴 서버 발행 사유(SOFT_CLAWBACK)도 그대로 내려준다', async () => {
      // 카탈로그에 없으면 FE 가 폴백으로 "온체인 반영에 실패했습니다" 를 보여 준다 —
      // 체인은 관여한 적이 없으므로 거짓 설명이다. 코드가 그대로 와야 문구를 고를 수 있다.
      await placeSettledBet(SETTLED_EVENT, {
        status: 'REJECTED',
        payoutAmount: null,
        failReason: 'SOFT_CLAWBACK',
      });

      const response = await get(MY_CLAIMS_PATH).expect(200);

      const { items } = asSuccess(response).data as unknown as {
        items: { rejectReason: string | null }[];
      };
      expect(items[0]?.rejectReason).toBe('SOFT_CLAWBACK');
    });

    it('🔴 QUEUED 행의 운영자용 표식은 응답에 실리지 않는다', async () => {
      // S15P21A503-450 의 회수기가 `STRANDED_MANUAL_REVIEW:batch=N` 을, -431 의 재조직이
      // `REORG_MANUAL_REVIEW:` 를 **QUEUED 행에** 붙인다. 둘 다 사람이 볼 값이고 배치 id
      // 같은 내부 식별자를 달고 있다. 예전에는 `CONFIRMED` 가 아니기만 하면 내려보내
      // 이 값이 그대로 나갔다.
      await placeSettledBet(SETTLED_EVENT, {
        status: 'QUEUED',
        payoutAmount: null,
        failReason: 'STRANDED_MANUAL_REVIEW:batch=90',
      });

      const response = await get(MY_CLAIMS_PATH).expect(200);

      const { items } = asSuccess(response).data as unknown as {
        items: { betStatus: string; rejectReason: string | null }[];
      };
      expect(items[0]?.betStatus).toBe('QUEUED');
      expect(items[0]?.rejectReason).toBeNull();
    });

    it('QUEUED 로도 좁힐 수 있다', async () => {
      await placeSettledBet(SETTLED_EVENT, {
        status: 'QUEUED',
        payoutAmount: null,
      });
      await placeSettledBet(LOST_EVENT);

      const response = await get(`${MY_CLAIMS_PATH}?status=QUEUED`).expect(200);

      const { items } = asSuccess(response).data as unknown as {
        items: { betStatus: string }[];
      };
      expect(items).toHaveLength(1);
      expect(items[0]?.betStatus).toBe('QUEUED');
    });

    it('집합 밖의 status 는 400 이다', async () => {
      const response = await get(`${MY_CLAIMS_PATH}?status=FOO`).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    // 완료 기준 ④ 가 요구하는 "트랜잭션 식별자" 는 **베팅이 기록된** 해시다.
    it('betTxHash 는 claimTxHash 와 다른 값이다', async () => {
      const betTx = `0x${'c'.repeat(64)}`;
      await placeSettledBet(SETTLED_EVENT, { txHash: betTx, chainId: 31337 });

      const response = await get(MY_CLAIMS_PATH).expect(200);

      const { items } = asSuccess(response).data as unknown as {
        items: {
          betTxHash: string | null;
          claimTxHash: string | null;
          chainId: number | null;
          createdAt: string;
        }[];
      };
      expect(items[0]?.betTxHash).toBe(betTx);
      expect(items[0]?.claimTxHash).toBeNull();
      expect(items[0]?.chainId).toBe(31337);
      expect(typeof items[0]?.createdAt).toBe('string');
    });

    // ───────────────────────────────────────────────────────
    // 적중률 — 완료 기준 ⑤
    // ───────────────────────────────────────────────────────

    describe('적중률', () => {
      it('분모에서 취소·미정산·미체결을 뺀다', async () => {
        // 적중 1
        await placeSettledBet(SETTLED_EVENT);
        // 미적중 1 — 승리 선택지가 1인데 0에 걸었다
        await placeSettledBet(LOST_EVENT, {
          payoutAmount: 0n,
          winningOptionIndex: 1,
        });
        // 취소 — 없던 일이 됐으므로 맞고 틀리고가 없다
        await placeSettledBet(CANCELLED_EVENT, {
          eventStatus: 'CANCELLED',
          payoutAmount: BET_AMOUNT,
          winningOptionIndex: null,
        });
        // 미정산 — 아직 판정할 것이 없다
        await placeSettledBet(PENDING_EVENT, {
          eventStatus: 'CLOSED',
          payoutAmount: null,
          winningOptionIndex: null,
        });

        const response = await get(MY_CLAIMS_PATH).expect(200);

        const page = asSuccess(response).data as unknown as {
          hitRate: number | null;
          settledBets: number;
          hitBets: number;
          items: { isHit: boolean | null; eventId: string }[];
        };
        expect(page.settledBets).toBe(2);
        expect(page.hitBets).toBe(1);
        expect(page.hitRate).toBe(0.5);

        // 행 단위 판정도 같은 규칙이다 — 취소·미정산은 false 가 아니라 null 이다.
        const byEventId = new Map(
          page.items.map((item) => [item.eventId, item.isHit]),
        );
        expect(byEventId.get(eventIds.get(SETTLED_EVENT)!.toString())).toBe(
          true,
        );
        expect(byEventId.get(eventIds.get(LOST_EVENT)!.toString())).toBe(false);
        expect(
          byEventId.get(eventIds.get(CANCELLED_EVENT)!.toString()),
        ).toBeNull();
        expect(
          byEventId.get(eventIds.get(PENDING_EVENT)!.toString()),
        ).toBeNull();
      });

      // 0 은 "다 틀렸다" 이고 null 은 "아직 판정할 것이 없다" 다. 신규 회원에게 0% 를
      // 보여주면 안 된다.
      it('판정할 것이 없으면 0 이 아니라 null 이다', async () => {
        const response = await get(MY_CLAIMS_PATH).expect(200);

        const page = asSuccess(response).data as unknown as {
          hitRate: number | null;
          settledBets: number;
        };
        expect(page.settledBets).toBe(0);
        expect(page.hitRate).toBeNull();
      });

      // 한 쪽만의 적중률은 의미가 없다. 필터를 타면 화면이 걸 때마다 다른 전적을 본다.
      it('필터를 걸어도 집계는 전체 기준이다', async () => {
        await placeSettledBet(SETTLED_EVENT);
        await placeSettledBet(LOST_EVENT, {
          payoutAmount: 0n,
          winningOptionIndex: 1,
        });
        await placeSettledBet(PENDING_EVENT, {
          status: 'QUEUED',
          eventStatus: 'CLOSED',
          payoutAmount: null,
          winningOptionIndex: null,
        });

        const response = await get(`${MY_CLAIMS_PATH}?status=QUEUED`).expect(
          200,
        );

        const page = asSuccess(response).data as unknown as {
          items: unknown[];
          hitRate: number | null;
          settledBets: number;
        };
        expect(page.items).toHaveLength(1);
        // 목록은 1건인데 집계는 체결·정산된 2건 기준이다.
        expect(page.settledBets).toBe(2);
        expect(page.hitRate).toBe(0.5);
      });
    });

    /**
     * 실제 적립 마일리지 (S15P21A503-407).
     *
     * 목으로는 관계 조회 자체가 확인되지 않는다 — `mileageGrant` 를 select 에서 빠뜨려도
     * 목은 넣어 준 객체를 그대로 돌려주기 때문이다. 실제 테이블에 기록을 심고 읽어 온다.
     */
    describe('mileageAmount', () => {
      it('실제 적립 기록의 금액을 주고, 기록이 없으면 null 이다', async () => {
        // 베팅액 1000 의 10% 인 100 이 **아닌** 값을 심는다. 서버가 다시 계산하면 갈린다.
        await placeSettledBet(SETTLED_EVENT, { mileage: 777n });
        await placeSettledBet(PENDING_EVENT, {
          eventStatus: 'CLOSED',
          payoutAmount: null,
          winningOptionIndex: null,
        });

        const response = await get(MY_CLAIMS_PATH).expect(200);

        const { items } = asSuccess(response).data as unknown as {
          items: { eventId: string; mileageAmount: string | null }[];
        };
        const byEventId = new Map(
          items.map((item) => [item.eventId, item.mileageAmount]),
        );
        expect(byEventId.get(eventIds.get(SETTLED_EVENT)!.toString())).toBe(
          '777',
        );
        // 정산 전이라 적립될 것이 아직 없다.
        expect(
          byEventId.get(eventIds.get(PENDING_EVENT)!.toString()),
        ).toBeNull();
      });

      // 적립기는 미적중·적중자 0명 분기에서도 기록을 만든다. 적중 여부로 가리면 실제로
      // 쌓인 금액이 화면에서 사라진다.
      it('미적중이어도 기록이 있으면 금액을 준다', async () => {
        await placeSettledBet(LOST_EVENT, {
          payoutAmount: 0n,
          winningOptionIndex: 1,
          mileage: 100n,
        });

        const response = await get(MY_CLAIMS_PATH).expect(200);

        const { items } = asSuccess(response).data as unknown as {
          items: {
            claimStatus: string | null;
            isHit: boolean | null;
            mileageAmount: string | null;
          }[];
        };
        expect(items[0]).toMatchObject({
          claimStatus: 'NOTHING_TO_CLAIM',
          isHit: false,
          mileageAmount: '100',
        });
      });

      it('취소·미체결은 기록이 없어 null 이다', async () => {
        await placeSettledBet(CANCELLED_EVENT, {
          eventStatus: 'CANCELLED',
          payoutAmount: BET_AMOUNT,
          winningOptionIndex: null,
        });
        await placeSettledBet(PENDING_EVENT, {
          status: 'QUEUED',
          payoutAmount: null,
        });

        const response = await get(MY_CLAIMS_PATH).expect(200);

        const { items } = asSuccess(response).data as unknown as {
          items: { mileageAmount: string | null }[];
        };
        expect(items).toHaveLength(2);
        for (const item of items) expect(item.mileageAmount).toBeNull();
      });
    });

    /**
     * 정산 근거 3종 (S15P21A503-408).
     *
     * 화면이 `payoutAmount` 옆에 산정 근거 표를 그리는 재료다. 저장된 값을 옮기기만
     * 하고 서버가 검산·보정하지 않는다는 것을, 실제 DB 를 거쳐 확인한다.
     */
    describe('totalPool · winnerPool · rake', () => {
      it('정산된 경기는 값을 주고, 정산 전이면 셋 다 null 이다', async () => {
        await placeSettledBet(SETTLED_EVENT);
        await placeSettledBet(PENDING_EVENT, {
          eventStatus: 'CLOSED',
          payoutAmount: null,
          winningOptionIndex: null,
        });

        const response = await get(MY_CLAIMS_PATH).expect(200);

        const { items } = asSuccess(response).data as unknown as {
          items: {
            eventId: string;
            totalPool: string | null;
            winnerPool: string | null;
            rake: string | null;
          }[];
        };
        const byEventId = new Map(items.map((item) => [item.eventId, item]));

        expect(
          byEventId.get(eventIds.get(SETTLED_EVENT)!.toString()),
        ).toMatchObject({
          totalPool: '10000',
          winnerPool: '4000',
          rake: '500',
        });
        expect(
          byEventId.get(eventIds.get(PENDING_EVENT)!.toString()),
        ).toMatchObject({
          totalPool: null,
          winnerPool: null,
          rake: null,
        });
      });

      it('취소된 경기는 원금이 돌아와도 셋 다 null 이다', async () => {
        await placeSettledBet(CANCELLED_EVENT, {
          eventStatus: 'CANCELLED',
          payoutAmount: BET_AMOUNT,
          winningOptionIndex: null,
        });

        const response = await get(MY_CLAIMS_PATH).expect(200);

        const { items } = asSuccess(response).data as unknown as {
          items: {
            payoutAmount: string | null;
            totalPool: string | null;
            winnerPool: string | null;
            rake: string | null;
          }[];
        };
        expect(items[0]).toMatchObject({
          payoutAmount: '1000',
          totalPool: null,
          winnerPool: null,
          rake: null,
        });
      });

      it('적중자 0명이면 winnerPool 이 "0" 이고 rake 가 totalPool 과 같다', async () => {
        // "0" 은 정산됐고 값이 0 이라는 뜻이다. null(정산 전)과 구분되어야 한다.
        await placeSettledBet(LOST_EVENT, {
          payoutAmount: 0n,
          winningOptionIndex: 1,
          pools: { totalPool: 2_000n, winnerPool: 0n, rake: 2_000n },
        });

        const response = await get(MY_CLAIMS_PATH).expect(200);

        const { items } = asSuccess(response).data as unknown as {
          items: {
            totalPool: string | null;
            winnerPool: string | null;
            rake: string | null;
          }[];
        };
        expect(items[0]).toMatchObject({
          totalPool: '2000',
          winnerPool: '0',
          rake: '2000',
        });
      });

      it('안전 정수 범위 밖의 값도 그대로 온다 — 금액 정밀도', async () => {
        // 2^53-1 을 넘는 값과 BIGINT 상한. 어딘가에서 Number 로 새면 끝자리가 뭉갠다.
        await placeSettledBet(SETTLED_EVENT, {
          pools: {
            totalPool: 9_223_372_036_854_775_807n,
            winnerPool: 9_007_199_254_740_993n,
            rake: 9_007_199_254_740_993n,
          },
        });

        const response = await get(MY_CLAIMS_PATH).expect(200);

        const { items } = asSuccess(response).data as unknown as {
          items: {
            totalPool: string | null;
            winnerPool: string | null;
            rake: string | null;
          }[];
        };
        expect(items[0]).toMatchObject({
          totalPool: '9223372036854775807',
          winnerPool: '9007199254740993',
          rake: '9007199254740993',
        });
      });

      it('목록과 단건이 같은 값을 낸다', async () => {
        const eventId = await placeSettledBet(SETTLED_EVENT);

        const list = await get(MY_CLAIMS_PATH).expect(200);
        const single = await get(`${MY_CLAIMS_PATH}/${eventId}`).expect(200);

        const { items } = asSuccess(list).data as unknown as {
          items: Record<string, unknown>[];
        };
        const item = asSuccess(single).data;

        for (const field of ['totalPool', 'winnerPool', 'rake'] as const) {
          expect(item[field]).toBe(items[0]?.[field]);
        }
        expect(item).toMatchObject({
          totalPool: '10000',
          winnerPool: '4000',
          rake: '500',
        });
      });
    });

    it('잔액을 싣지 않는다 — 정본은 GET /users/{userId} 다', async () => {
      await placeSettledBet(SETTLED_EVENT);

      const response = await get(MY_CLAIMS_PATH).expect(200);

      expect(asSuccess(response).data).not.toHaveProperty('pointBalance');
    });

    it('page·size 가 범위 밖이면 400 이다', async () => {
      await get(`${MY_CLAIMS_PATH}?page=0`).expect(400);
      await get(`${MY_CLAIMS_PATH}?size=101`).expect(400);
    });
  });

  describe('GET /users/{userId}/claims/:eventId (확정 폴링)', () => {
    /**
     * 🔴 **`ACCEPTED` 가 새로 생긴 칸이다** (S15P21A503-693).
     *
     * 큐 전환 전에는 `CLAIMABLE` 다음이 곧 `CLAIMING` 이었다 — 요청 안에서 즉시 보냈기
     * 때문이다. 이제 접수와 전송 사이가 벌어지고, 화면은 그 구간에도 폴링해야 한다.
     */
    it('접수 전후로 CLAIMABLE → ACCEPTED → CLAIMING → CLAIMED 로 바뀐다', async () => {
      const eventId = await placeSettledBet(SETTLED_EVENT);
      const path = `${MY_CLAIMS_PATH}/${eventId.toString()}`;

      const before = await get(path).expect(200);
      expect(asSuccess(before).data).toMatchObject({
        claimStatus: 'CLAIMABLE',
        payoutAmount: PAYOUT.toString(),
        optionLabel: '두산 베어스',
      });

      await post(CLAIMS_PATH, await signIntent(eventId)).expect(202);

      // 접수만 된 구간. 아직 체인에 안 갔으므로 해시가 없다.
      const accepted = await get(path).expect(200);
      expect(asSuccess(accepted).data).toMatchObject({
        claimStatus: 'ACCEPTED',
        claimTxHash: null,
        claimedAt: null,
      });

      await app.get(ClaimsService).drainQueuedClaims();

      const claiming = await get(path).expect(200);
      expect(asSuccess(claiming).data).toMatchObject({
        claimStatus: 'CLAIMING',
        claimedAt: null,
      });

      await deliverClaimLog(SETTLED_EVENT, 'Claimed', PAYOUT);

      const done = await get(path).expect(200);
      expect(asSuccess(done).data).toMatchObject({ claimStatus: 'CLAIMED' });
      expect(asSuccess(done).data.claimedAt).not.toBeNull();
    });

    it('목록 항목과 필드가 같다 — 화면이 같은 렌더러를 쓴다', async () => {
      const eventId = await placeSettledBet(SETTLED_EVENT);

      const listed = await get(MY_CLAIMS_PATH).expect(200);
      const single = await get(
        `${MY_CLAIMS_PATH}/${eventId.toString()}`,
      ).expect(200);

      const item = (
        asSuccess(listed).data as unknown as {
          items: Record<string, unknown>[];
        }
      ).items[0];
      expect(Object.keys(asSuccess(single).data).sort()).toEqual(
        Object.keys(item).sort(),
      );
    });

    // 목록과 단건이 같은 select·매퍼를 쓰므로 값도 같아야 한다 (S15P21A503-407).
    it('적립 금액도 목록과 같은 값이다', async () => {
      const eventId = await placeSettledBet(SETTLED_EVENT, { mileage: 777n });

      const single = await get(
        `${MY_CLAIMS_PATH}/${eventId.toString()}`,
      ).expect(200);

      expect(asSuccess(single).data).toMatchObject({ mileageAmount: '777' });
    });

    it('참여하지 않은 경기는 404 다', async () => {
      const eventId = eventIds.get(SETTLED_EVENT)!;

      const response = await get(
        `${MY_CLAIMS_PATH}/${eventId.toString()}`,
      ).expect(404);

      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('형식이 틀린 eventId 는 400 이다', async () => {
      await get(`${MY_CLAIMS_PATH}/abc`).expect(400);
    });
  });
});
