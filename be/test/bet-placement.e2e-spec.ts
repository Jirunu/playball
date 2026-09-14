import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
import {
  handleBetPlaced,
  handleBetRejected,
} from '../src/indexer/handlers/bet';
import { hashPassword } from '../src/modules/auth/password';
import { betPlaced, betRejected } from './fixtures/chain-events';

/**
 * 베팅 접수와 잔액 선반영 차감 (S15P21A503-185, Slice 1.4.1 ~ 1.4.3).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * 1. **조건부 갱신이 실제로 직렬화되는가** — 완료 기준 ①. 목 Prisma 는 동시성을 흉내내지
 *    못한다. 진짜 DB 두 요청을 동시에 밀어야 드러난다
 * 2. **1인 1이벤트·논스 중복을 DB UNIQUE 가 막는가** — 완료 기준 ③. 목은 제약을 모른다
 * 3. **차감과 접수가 정말 한 트랜잭션인가** — 완료 기준 ②. 실패 경로에서 잔액이 되돌아오는지
 * 4. **확정 핸들러(-189)가 이 API 가 만든 행을 찾아가는가** — 마지막 describe
 *
 * 4번이 이 파일의 핵심이다. 인덱서의 조회 열쇠는 `(walletAddress, nonce)` 하나뿐이고,
 * 표기가 어긋나면 **예외가 아니라 경고 한 줄만 남고** 확정도 거절도 일어나지 않는다.
 * 차감된 포인트는 복구되지 않는다. -189 결과 문서가 남긴 최대 위험이 *"논스 표기 규약이
 * 코드로 강제되지 않는다"* 였고, 그 강제를 이 테스트가 대신한다.
 *
 * 체인은 `CHAIN_ADAPTER=mock`(`.env.test`)이라 실제로 나가지 않는다. 서명은 진짜다 —
 * 서버가 내려준 도메인으로 테스트 지갑이 직접 서명한다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const PASSWORD = 'password1234!';
const INTENTS_PATH = '/api/v1/bets/intents';
const BETS_PATH = '/api/v1/bets';

/** 하드햇 0번 계정 키. 공개된 테스트 키이며 로컬 체인 밖에서는 아무 의미가 없다. */
const MEMBER_KEY =
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
/** 남의 서명이 거절되는지 보려면 다른 키가 필요하다. 하드햇 1번 계정. */
const OUTSIDER_KEY =
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';

const memberWallet = new Wallet(MEMBER_KEY);
const outsiderWallet = new Wallet(OUTSIDER_KEY);
const MEMBER_ADDRESS = memberWallet.address.toLowerCase();

const MEMBER = {
  loginId: 'e2e-bet-user',
  nickname: 'e2e베팅일반',
  walletAddress: MEMBER_ADDRESS,
};

const LOGIN_IDS = [MEMBER.loginId];

/** 재활용 테스트(-315)가 만든 배치를 정리할 때 쓰는 표식. */
const E2E_BATCH_MARK = 'E2E_315_ONCHAIN_REJECTED';

const MIN_BET = 1_000n;
const MAX_BET = 100_000n;
const BALANCE = 10_000n;
const AMOUNT = 8_000n;

// ───────────────────────────────────────────────────────────
// 공용 수락 경계 벡터 — S15P21A503-192
//
// **컨트랙트(`contracts/test/PredictionMarket.ts`)가 같은 파일을 읽는다.**
// 금액 범위는 양쪽 판정식이 글자 그대로 같고, 마감은 **의도적으로 다르다** —
// 컨트랙트는 온체인 마감(`closesAt`), 백엔드는 화면 마감
// (`closesAt − CLOSE_MARGIN_SECONDS`)을 본다. 벡터가 두 열을 나란히 들고 있고
// 이 파일은 `backendOpen` 열만, 컨트랙트는 `chainOpen` 열만 책임진다.
// ───────────────────────────────────────────────────────────

interface AmountCase {
  name: string;
  amount: string;
  accepted: boolean;
  rejectReasonCode: string | null;
}

interface ClosingCase {
  name: string;
  offsetFromClosesAt: number;
  chainOpen: boolean;
  backendOpen: boolean;
  chainRejectReasonCode: string | null;
}

interface AcceptanceVectors {
  description: string;
  amountRange: {
    note: string;
    minBet: string;
    maxBet: string;
    cases: AmountCase[];
  };
  closing: {
    note: string;
    chainRule: string;
    backendRule: string;
    closeMarginSeconds: number;
    closeMarginNote: string;
    cases: ClosingCase[];
  };
}

const ACCEPTANCE = JSON.parse(
  readFileSync(
    resolve(__dirname, '../../packages/test-vectors/betting/acceptance.json'),
    'utf8',
  ),
) as AcceptanceVectors;

/**
 * 경계 케이스마다 새 이벤트를 만든다 — 1인 1이벤트 제약과 얽히지 않게.
 * 벡터에 케이스를 더하면 여기서도 자동으로 늘어난다.
 */
const AMOUNT_CASE_EVENT_IDS = ACCEPTANCE.amountRange.cases.map(
  (_, index) => `9210${index}`,
);
const CLOSING_CASE_EVENT_IDS = ACCEPTANCE.closing.cases.map(
  (_, index) => `9220${index}`,
);

/**
 * 이 파일이 만드는 이벤트만 지운다 — 다른 e2e 파일과 DB 를 공유한다.
 *
 * ⚠️ **새 이벤트를 만들면 반드시 여기 등록한다.** 빠지면 공용 테스트 DB 에 남아
 *    다른 파일의 조회 결과를 오염시킨다.
 */
const CHAIN_EVENT_IDS = [
  '918501',
  '918502',
  '918503',
  ...AMOUNT_CASE_EVENT_IDS,
  ...CLOSING_CASE_EVENT_IDS,
];

type SigningPayload = {
  domain: Record<string, unknown>;
  types: Record<string, Array<{ name: string; type: string }>>;
  message: Record<string, unknown>;
};
type SuccessBody = { success: true; data: Record<string, unknown> };
type ErrorBody = { success: false; error: { code: string } };

function asSuccess(response: request.Response): SuccessBody {
  return response.body as SuccessBody;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

describe('베팅 접수 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let token: string;
  let userId: bigint;
  /** 대부분의 테스트가 쓰는 기본 이벤트. */
  let eventId: bigint;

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
        phone: '010-0000-0185',
      },
      select: { id: true },
    });
    userId = member.id;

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
      // 🔴 네 칸을 **모두** 되돌린다. 옛 모델은 `pointBalance` 하나가 상태의 전부라
      // 그 값만 쓰면 초기화가 끝났지만, 새 모델은 앞 테스트가 남긴 예약이
      // `hardReserved` 에 남는다 — 그러면 다음 테스트가 잔액 부족(422)으로 시작한다.
      data: {
        softBalance: 0n,
        hardBalance: BALANCE,
        softReserved: 0n,
        hardReserved: 0n,
      },
    });

    eventId = await createEvent(CHAIN_EVENT_IDS[0]);
  });

  /**
   * 이 파일이 만든 베팅·이벤트를 지운다.
   *
   * **순서가 있다.** `bets` 와 `betting_options` 의 외래 키가 `ON DELETE RESTRICT` 라
   * 이벤트를 먼저 지우려 하면 제약에 걸린다.
   */
  async function removeEvents(): Promise<void> {
    await prisma.bet.deleteMany({ where: { walletAddress: MEMBER_ADDRESS } });
    // 재활용 테스트(-315)가 만든 배치. 베팅을 먼저 지워야 FK 에 걸리지 않는다.
    await prisma.txBatch.deleteMany({ where: { failReason: E2E_BATCH_MARK } });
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

  /**
   * 베팅을 받을 수 있는 이벤트를 만든다.
   *
   * 관리자 생성 API 를 쓰지 않는다 — 그쪽은 체인 전송을 거쳐 인덱서가 행을 만들기 때문에
   * (S15P21A503-177·178) e2e 한 번에 끝나지 않는다. 접수가 읽는 것은 이 행뿐이다.
   */
  async function createEvent(
    chainEventId: string,
    overrides: {
      closesAt?: Date;
      status?: string;
      minBet?: bigint;
      maxBet?: bigint;
    } = {},
  ): Promise<bigint> {
    const suffix = chainEventId.slice(-4);
    const event = await prisma.bettingEvent.create({
      data: {
        chainEventId,
        category: 'KBO',
        title: `e2e 베팅 ${chainEventId}`,
        startsAt: new Date(Date.now() + 3_600_000),
        metadataHash: `0x${suffix.padStart(64, '1')}`,
        // 공용 벡터 기반 경계 테스트(`-192`)가 이벤트별 상·하한을 바꿔 쓴다.
        minBet: overrides.minBet ?? MIN_BET,
        maxBet: overrides.maxBet ?? MAX_BET,
        // 화면 마감 = closesAt − CLOSE_MARGIN_SECONDS(15). 넉넉히 한 시간 뒤로 둔다.
        closesAt: overrides.closesAt ?? new Date(Date.now() + 3_600_000),
        status: overrides.status ?? 'OPEN',
        createdBy: userId,
        chainId: 31337,
        txHash: `0x${suffix.padStart(64, '2')}`,
        logIndex: 0,
        blockNumber: 1n,
        options: {
          create: [
            {
              optionIndex: 0,
              label: '두산 베어스',
              chainId: 31337,
              txHash: `0x${suffix.padStart(64, '2')}`,
              logIndex: 0,
              blockNumber: 1n,
            },
            {
              optionIndex: 1,
              label: 'LG 트윈스',
              chainId: 31337,
              txHash: `0x${suffix.padStart(64, '2')}`,
              logIndex: 0,
              blockNumber: 1n,
            },
          ],
        },
      },
      select: { id: true },
    });
    return event.id;
  }

  function post(
    path: string,
    auth: string | undefined,
    payload: Record<string, unknown>,
  ) {
    const call = request(app.getHttpServer()).post(path).send(payload);
    return auth === undefined
      ? call
      : call.set('Authorization', `Bearer ${auth}`);
  }

  /** 서명 재료를 받는다. */
  async function intent(
    overrides: Record<string, unknown> = {},
  ): Promise<SigningPayload> {
    const response = await post(INTENTS_PATH, token, {
      eventId: eventId.toString(),
      optionIndex: 0,
      amount: AMOUNT.toString(),
      ...overrides,
    }).expect(200);

    return asSuccess(response).data as unknown as SigningPayload;
  }

  /**
   * 서버가 준 문서에 서명한다.
   *
   * `EIP712Domain` 을 빼는 것이 필수다 — 응답에는 지갑(`eth_signTypedData_v4`)을 위해
   * 들어 있지만, ethers 는 주 타입을 "참조되지 않는 유일한 타입" 으로 추론하므로
   * 그대로 넘기면 후보가 둘이 되어 던진다.
   */
  async function sign(
    payload: SigningPayload,
    wallet: Wallet = memberWallet,
  ): Promise<string> {
    const types = Object.fromEntries(
      Object.entries(payload.types).filter(([name]) => name !== 'EIP712Domain'),
    );
    return wallet.signTypedData(payload.domain, types, payload.message);
  }

  /** 서명 재료를 받아 서명하고 접수 요청 본문을 만든다. */
  async function signedBody(
    overrides: Record<string, unknown> = {},
    intentOverrides: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> {
    const payload = await intent(intentOverrides);
    const signature = await sign(payload);
    const message = payload.message;

    return {
      eventId: intentOverrides.eventId ?? eventId.toString(),
      optionIndex: message.optionIndex,
      amount: message.amount,
      nonce: message.nonce,
      deadline: message.deadline,
      signature,
      ...overrides,
    };
  }

  async function balanceOf(): Promise<bigint> {
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: BALANCE_SELECT,
    });
    // 접수가 차감이 아니라 예약이 됐으므로(S15P21A503-355) 단일 칸을 읽을 수 없다.
    // 사용자가 실제로 쓸 수 있는 금액은 네 칸에서 파생된다.
    return availableForBet(user);
  }

  describe('로그인한 사용자만 부를 수 있다', () => {
    it('서명 재료 발급에 토큰이 없으면 401 이다', async () => {
      const response = await post(INTENTS_PATH, undefined, {
        eventId: '1',
        optionIndex: 0,
        amount: '1000',
      }).expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    it('접수에 토큰이 없으면 401 이다', async () => {
      const response = await post(BETS_PATH, undefined, {}).expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });
  });

  describe('서명 재료 발급', () => {
    it('지갑에 그대로 넘길 수 있는 문서를 준다', async () => {
      const payload = await intent();

      // FE 가 채워 넣을 값이 없어야 한다. 하나라도 비면 프론트가 조립하게 되고,
      // 틀린 값으로도 서명은 만들어져 수십 초 뒤 온체인 거절로만 드러난다.
      expect(payload.domain).toMatchObject({
        name: 'PredictionMarket',
        version: '1',
        chainId: 31337,
      });
      expect(payload.domain.verifyingContract).toMatch(/^0x[0-9a-fA-F]{40}$/);
      // eth_signTypedData_v4 가 요구한다. 빠지면 지갑이 서명 창을 띄우지 않는다.
      expect(payload.types.EIP712Domain).toBeDefined();
      expect(payload.types.Bet).toBeDefined();
    });

    it('서명 대상의 eventId 는 DB 기본키가 아니라 온체인 번호다', async () => {
      const payload = await intent();

      // 이것이 이 엔드포인트가 존재하는 이유다. 목록 API 는 DB 기본키만 내려주므로
      // 프론트는 이 값을 알 수 없다.
      expect(payload.message.eventId).toBe(CHAIN_EVENT_IDS[0]);
      expect(payload.message.eventId).not.toBe(eventId.toString());
    });

    it('bettor 는 토큰 주인의 지갑이다', async () => {
      const payload = await intent();

      expect(payload.message.bettor).toBe(MEMBER_ADDRESS);
    });

    it('논스는 앞자리 0 없는 10진 문자열이다 — 인덱서의 정규형', async () => {
      const payload = await intent();
      const nonce = payload.message.nonce as string;

      expect(nonce).toMatch(/^[1-9]\d*$/);
      expect(BigInt(nonce).toString()).toBe(nonce);
    });

    it('만료는 온체인 마감을 넘지 않는다', async () => {
      // 마감이 60초 뒤면 TTL(10분)이 아니라 마감이 상한이다. 넘겨 봐야 컨트랙트가
      // EVENT_NOT_OPEN 으로 거절하므로, 그 구간은 깎인 잔액만 오래 묶는다.
      const closesAt = new Date(Date.now() + 60_000);
      await prisma.bettingEvent.update({
        where: { id: eventId },
        data: { closesAt },
      });

      const payload = await intent();

      expect(payload.message.deadline).toBe(
        Math.floor(closesAt.getTime() / 1000),
      );
    });

    it('만료는 마감이 멀면 TTL 로 끊는다', async () => {
      const payload = await intent();
      const nowSeconds = Math.floor(Date.now() / 1000);

      // 마감이 한 시간 뒤인 기본 이벤트다. 상한이 없으면 깎인 포인트가 한 시간 묶인다.
      expect(payload.message.deadline as number).toBeLessThanOrEqual(
        nowSeconds + 600,
      );
      expect(payload.message.deadline as number).toBeGreaterThan(nowSeconds);
    });

    it('발급만으로는 아무것도 저장되지 않는다 — 완료 기준 ②', async () => {
      await intent();
      await intent();

      // 논스가 영속화되는 지점은 접수 트랜잭션 하나뿐이어야 한다. 여기서 저장하면
      // 쓰이지 않은 논스를 청소해야 하고, 차감과 논스 저장이 갈라진다.
      expect(await prisma.bet.count({ where: { userId } })).toBe(0);
      expect(await balanceOf()).toBe(BALANCE);
    });

    it('발급 단계에서도 마감·금액·중복을 걸러 헛서명을 막는다', async () => {
      const response = await post(INTENTS_PATH, token, {
        eventId: eventId.toString(),
        optionIndex: 0,
        amount: (MAX_BET + 1n).toString(),
      }).expect(422);

      expect(asError(response).error.code).toBe(
        ERROR_CODES.BET_AMOUNT_OUT_OF_RANGE,
      );
    });
  });

  describe('요청 검증 — 완료 기준 ③', () => {
    it.each([
      ['금액이 0', { amount: '0' }],
      ['금액이 음수', { amount: '-1' }],
      ['이벤트 ID 가 앞자리 0', { eventId: '007' }],
      ['선택지가 음수', { optionIndex: -1 }],
    ])('%s 이면 400 이다', async (_label, overrides) => {
      const response = await post(INTENTS_PATH, token, {
        eventId: eventId.toString(),
        optionIndex: 0,
        amount: AMOUNT.toString(),
        ...overrides,
      }).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('정의되지 않은 필드를 보내면 400 이다', async () => {
      // 지갑 주소를 실어 보내는 시도가 여기서 막힌다 — 대상은 토큰 주인의 지갑뿐이다.
      const response = await post(INTENTS_PATH, token, {
        eventId: eventId.toString(),
        optionIndex: 0,
        amount: AMOUNT.toString(),
        bettor: `0x${'9'.repeat(40)}`,
      }).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('없는 선택지는 400 이다 — 컨트랙트가 이 검사를 접수에 맡겼다', async () => {
      const response = await post(INTENTS_PATH, token, {
        eventId: eventId.toString(),
        optionIndex: 7,
        amount: AMOUNT.toString(),
      }).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('없는 경기는 404 다', async () => {
      const response = await post(INTENTS_PATH, token, {
        eventId: '99999999',
        optionIndex: 0,
        amount: AMOUNT.toString(),
      }).expect(404);

      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('🔴 int64 를 넘는 eventId 도 404 다 — 500 이 아니다', async () => {
      // 형식은 멀쩡한 정수라 정규식을 통과하고 BigInt 변환도 성공한다. 그대로 조회에
      // 넣으면 Postgres BIGINT 범위를 벗어나 드라이버가 던지고 **500 으로 나간다.**
      // -277 이 충전 건 조회에서 겪은 자리와 같다.
      const response = await post(INTENTS_PATH, token, {
        eventId: '99999999999999999999',
        optionIndex: 0,
        amount: AMOUNT.toString(),
      }).expect(404);

      expect(asError(response).error.code).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('🔴 int64 를 넘는 금액은 422 다 — 500 이 아니다', async () => {
      // 금액은 경기별 상한 검사가 먼저 걸러 준다. **그 안전성은 검사 순서에 의존한다** —
      // 차감을 앞으로 당기거나 상한 검사를 뒤로 미루면 500 이 조용히 돌아온다.
      // 이 테스트가 그 순서를 고정한다.
      const response = await post(INTENTS_PATH, token, {
        eventId: eventId.toString(),
        optionIndex: 0,
        amount: '99999999999999999999',
      }).expect(422);

      expect(asError(response).error.code).toBe(
        ERROR_CODES.BET_AMOUNT_OUT_OF_RANGE,
      );
    });

    it.each([
      ['최소 미만', MIN_BET - 1n],
      ['최대 초과', MAX_BET + 1n],
    ])('금액이 %s 이면 422 다', async (_label, amount) => {
      const response = await post(INTENTS_PATH, token, {
        eventId: eventId.toString(),
        optionIndex: 0,
        amount: amount.toString(),
      }).expect(422);

      expect(asError(response).error.code).toBe(
        ERROR_CODES.BET_AMOUNT_OUT_OF_RANGE,
      );
    });
  });

  describe('마감 판정', () => {
    it('화면 마감이 지나면 409 다 — 온체인 마감이 남아 있어도', async () => {
      // CLOSE_MARGIN_SECONDS=15 이므로 5초 뒤 마감은 화면상 이미 닫힌 것이다.
      // 여기서 받아 주면 배치가 체인에 도착하기 전에 마감을 넘겨 전부 거절된다.
      await prisma.bettingEvent.update({
        where: { id: eventId },
        data: { closesAt: new Date(Date.now() + 5_000) },
      });

      const response = await post(INTENTS_PATH, token, {
        eventId: eventId.toString(),
        optionIndex: 0,
        amount: AMOUNT.toString(),
      }).expect(409);

      expect(asError(response).error.code).toBe(ERROR_CODES.BET_EVENT_CLOSED);
    });

    it('상태가 OPEN 이 아니면 409 다', async () => {
      await prisma.bettingEvent.update({
        where: { id: eventId },
        data: { status: 'CANCELLED' },
      });

      const response = await post(INTENTS_PATH, token, {
        eventId: eventId.toString(),
        optionIndex: 0,
        amount: AMOUNT.toString(),
      }).expect(409);

      expect(asError(response).error.code).toBe(ERROR_CODES.BET_EVENT_CLOSED);
    });

    it('화면이 열려 있는 동안에는 deadline 검사가 400 을 내지 않는다', async () => {
      // S15P21A503-370 §4 C2 의 행동 확인.
      //
      // 두 검사가 같은 요청에 걸린다 — `assertOpen`(409, 기준 CLOSE_MARGIN_SECONDS)과
      // `assertDeadline`(400, 기준 RELAYER_EXPIRY_MARGIN_SECONDS)이다.
      // 마감이 임박한 이벤트의 서명 만료는 `closesAt` 이므로(`resolveDeadline`),
      // 화면이 열려 있는 동안 남은 시간은 항상 CLOSE_MARGIN_SECONDS 보다 크다.
      // CLOSE > EXPIRY 인 한 **deadline 검사가 먼저 걸리는 구간은 존재하지 않는다.**
      //
      // 뒤집히면 화면은 "베팅 가능" 인데 접수만 "입력값이 올바르지 않습니다" 를 내는
      // 설명 불가능한 상태가 된다. 그 조합 자체는 `env.schema.spec.ts` 의 교차 검증이
      // 부팅 시점에 막는다 — 이 테스트는 그 결과를 행동으로 확인하는 쪽이다.
      //
      // 여유 5초는 요청 왕복 시간을 위한 것이다. 경계를 1초로 좁히면 서명·왕복이
      // 그 안에 안 끝나 409 로 새어 나간다 — 여기서 보려는 것은 그 경계가 아니다.
      const closeMargin = 15; // .env.test 의 CLOSE_MARGIN_SECONDS
      await prisma.bettingEvent.update({
        where: { id: eventId },
        data: { closesAt: new Date(Date.now() + (closeMargin + 5) * 1000) },
      });

      const body = await signedBody();

      await post(BETS_PATH, token, body).expect(201);
    });
  });

  // ───────────────────────────────────────────────────────────
  // 공용 수락 경계 벡터 — S15P21A503-192
  //
  // 위 두 describe 가 이미 경계를 보지만 값이 이 파일 안에만 있다. 컨트랙트가 같은
  // 경계를 각자의 리터럴로 검증하면 **한쪽이 부등호를 뒤집어도 양쪽 테스트가 모두
  // 통과한다.** 하나의 벡터를 양쪽이 읽는 것이 그것을 막는다.
  // ───────────────────────────────────────────────────────────
  describe('공용 수락 경계 벡터 (S15P21A503-192)', () => {
    // 케이스별로 테스트를 나눈다 — 하나가 깨졌을 때 어느 경계인지 이름으로 보인다.
    const amountCases = ACCEPTANCE.amountRange.cases.map((testCase, index) => ({
      ...testCase,
      index,
    }));
    const closingCases = ACCEPTANCE.closing.cases.map((testCase, index) => ({
      ...testCase,
      index,
    }));

    it.each(amountCases)(
      '금액 범위 — $name',
      async ({ index, amount, accepted, rejectReasonCode }) => {
        const minBet = BigInt(ACCEPTANCE.amountRange.minBet);
        const maxBet = BigInt(ACCEPTANCE.amountRange.maxBet);

        // 최대 경계값까지 걸 수 있도록 넉넉히 채운다. 여기서 보려는 것은 금액 범위이지
        // 잔액이 아니다 — 모자라면 BET_INSUFFICIENT_BALANCE 로 새어 나간다.
        await prisma.user.update({
          where: { id: userId },
          data: { hardBalance: maxBet * 2n, hardReserved: 0n },
        });

        const caseEventId = await createEvent(AMOUNT_CASE_EVENT_IDS[index], {
          minBet,
          maxBet,
        });

        const response = await post(INTENTS_PATH, token, {
          eventId: caseEventId.toString(),
          optionIndex: 0,
          amount,
        });

        if (accepted) {
          // 양 끝은 포함이다 — `amount < min || amount > max` 라 경계 자체는 통과한다.
          expect(response.status).toBe(200);
          return;
        }

        expect(rejectReasonCode).toBe('AMOUNT_OUT_OF_RANGE');
        expect(response.status).toBe(422);
        expect(asError(response).error.code).toBe(
          ERROR_CODES.BET_AMOUNT_OUT_OF_RANGE,
        );
      },
    );

    it('벡터의 여유 값이 이 환경(.env.test)과 같다', () => {
      // 이것이 어긋나면 아래 마감 케이스의 기대가 통째로 무의미해진다.
      const margin = Number(
        app
          .get<ConfigService<Env, true>>(ConfigService)
          .get('CLOSE_MARGIN_SECONDS'),
      );

      expect(margin).toBe(ACCEPTANCE.closing.closeMarginSeconds);
    });

    it.each(closingCases)(
      '마감 경계 — $name',
      async ({ index, offsetFromClosesAt, backendOpen }) => {
        // 시계를 옮길 수 없으므로 `closesAt` 을 옮겨 "지금" 이 원하는 지점에 오게 한다.
        //   closesAt = now − offset  →  now = closesAt + offset
        //
        // ⚠️ 열려 있어야 하는 케이스에는 SLACK 을 더한다. 벡터의 `-16` 은 화면 마감
        //    **1초 전**이라 요청이 1초만 늦어도 닫힌 쪽으로 넘어가 테스트가 흔들린다.
        //    닫힌 케이스는 시간이 흐를수록 더 닫히므로 slack 이 필요 없다.
        //    그래서 이 테스트가 고정하는 것은 "정확히 그 1초" 가 아니라 **여유가
        //    적용된다는 사실**이다 — 정확한 ±1초 경계는
        //    `betting-events.service.spec.ts` 의 단위 테스트가 본다.
        const SLACK_MS = 3_000;
        const slack = backendOpen ? SLACK_MS : 0;

        const caseEventId = await createEvent(CLOSING_CASE_EVENT_IDS[index], {
          closesAt: new Date(Date.now() - offsetFromClosesAt * 1_000 + slack),
        });

        const response = await post(INTENTS_PATH, token, {
          eventId: caseEventId.toString(),
          optionIndex: 0,
          amount: AMOUNT.toString(),
        });

        if (backendOpen) {
          expect(response.status).toBe(200);
          return;
        }

        expect(response.status).toBe(409);
        expect(asError(response).error.code).toBe(ERROR_CODES.BET_EVENT_CLOSED);
      },
    );

    it('온체인 마감 직전은 체인만 열려 있다 — 두 경계가 다르다는 사실', () => {
      // 벡터에서 `chainOpen && !backendOpen` 인 시점이 존재해야 한다. 그것이
      // 여유(CLOSE_MARGIN_SECONDS)를 두는 이유 자체다 — 화면에서 먼저 닫아야
      // 릴레이어가 묶음을 체인에 올릴 시간이 남는다.
      const gap = ACCEPTANCE.closing.cases.filter(
        (c) => c.chainOpen && !c.backendOpen,
      );

      expect(gap.length).toBeGreaterThan(0);
    });
  });

  describe('접수 — 완료 기준 ①·②', () => {
    it('201 로 QUEUED 를 돌려주고 잔액이 즉시 깎인다', async () => {
      const response = await post(BETS_PATH, token, await signedBody()).expect(
        201,
      );
      const data = asSuccess(response).data;

      expect(data).toMatchObject({
        status: 'QUEUED',
        eventId: eventId.toString(),
        optionIndex: 0,
        amount: AMOUNT.toString(),
      });
      // 충전과 반대로 잔액을 싣는다 — 이 요청 안에서 실제로 깎였기 때문이다.
      expect(data.pointBalance).toBe((BALANCE - AMOUNT).toString());
      expect(typeof data.id).toBe('string');
      expect(await balanceOf()).toBe(BALANCE - AMOUNT);
    });

    it('릴레이어가 집어갈 수 있는 모양으로 저장된다', async () => {
      const response = await post(BETS_PATH, token, await signedBody()).expect(
        201,
      );
      const row = await prisma.bet.findUniqueOrThrow({
        where: { id: BigInt(asSuccess(response).data.id as string) },
      });

      // 릴레이어의 대기열 조건이다 (relayer.service.ts:planAndSubmitBatch).
      expect(row.status).toBe('QUEUED');
      expect(row.batchId).toBeNull();
      expect(row.walletAddress).toBe(MEMBER_ADDRESS);
      expect(row.signature).toMatch(/^0x[0-9a-f]{130}$/);
    });

    it('체인 컬럼과 failReason 은 비워 둔다 — 인덱서 영역이다', async () => {
      const response = await post(BETS_PATH, token, await signedBody()).expect(
        201,
      );
      const row = await prisma.bet.findUniqueOrThrow({
        where: { id: BigInt(asSuccess(response).data.id as string) },
      });

      // 미리 채우면 확정 핸들러의 좌표 유니크와 다툰다.
      expect(row.chainId).toBeNull();
      expect(row.txHash).toBeNull();
      expect(row.logIndex).toBeNull();
      expect(row.blockNumber).toBeNull();
      expect(row.failReason).toBeNull();
    });

    it('논스가 10진 정규형으로 저장된다 — 인덱서의 유일한 조회 열쇠', async () => {
      const response = await post(BETS_PATH, token, await signedBody()).expect(
        201,
      );
      const row = await prisma.bet.findUniqueOrThrow({
        where: { id: BigInt(asSuccess(response).data.id as string) },
      });

      // 표기가 어긋나면 에러가 아니라 조회 0건이 된다. 확정도 거절도 조용히 일어나지 않는다.
      expect(BigInt(row.nonce).toString()).toBe(row.nonce);
    });

    /**
     * 🔴 **접수는 차감이 아니라 예약이다** (S15P21A503-360, 정책 §3-1).
     *
     * 배정은 **Hard 우선, 부족분만 Soft** 다. 확정된 것부터 써야 그 베팅이 즉시 전송된다.
     * 이 사용자는 Hard 만 갖고 있으므로 전액 Hard 예약이어야 한다 — Soft 로 새면 릴레이어가
     * 집지 않아 전송되지 못한 채 만료된다.
     *
     * 위 *"잔액이 즉시 깎인다"* 는 **가용액**을 본다. 여기서는 그 가용액을 만드는 네 칸이
     * 실제로 어떻게 움직였는지를 본다 — 총액은 그대로이고 잠금만 는다.
     */
    it('🔴 차감이 아니라 Hard 예약이 잡힌다 — 총액은 그대로다', async () => {
      const response = await post(BETS_PATH, token, await signedBody()).expect(
        201,
      );
      const row = await prisma.bet.findUniqueOrThrow({
        where: { id: BigInt(asSuccess(response).data.id as string) },
      });
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: BALANCE_SELECT,
      });

      expect(row.reservedHard).toBe(AMOUNT);
      expect(row.reservedSoft).toBe(0n);

      // 총액은 움직이지 않았다. 실제 차감은 온체인 확정 때다.
      expect(user.hardBalance).toBe(BALANCE);
      expect(user.hardReserved).toBe(AMOUNT);
      expect(user.softReserved).toBe(0n);
    });
  });

  describe('서명 검증', () => {
    it('남의 키로 만든 서명은 400 이다', async () => {
      const payload = await intent();
      const signature = await sign(payload, outsiderWallet);

      const response = await post(BETS_PATH, token, {
        eventId: eventId.toString(),
        optionIndex: payload.message.optionIndex,
        amount: payload.message.amount,
        nonce: payload.message.nonce,
        deadline: payload.message.deadline,
        signature,
      }).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.SIGNATURE_INVALID);
      expect(await balanceOf()).toBe(BALANCE);
    });

    it('금액을 고쳐 보내면 400 이고 차감되지 않는다', async () => {
      // 서명은 8000 에 대해 만들고 본문만 9000 으로 바꾼다. 검증이 없으면 접수되고,
      // 체인에서 SIGNATURE_INVALID 로 거절될 때까지 잔액이 묶인다.
      const body = await signedBody({ amount: '9000' });

      const response = await post(BETS_PATH, token, body).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.SIGNATURE_INVALID);
      expect(await balanceOf()).toBe(BALANCE);
    });

    it('만료가 임박하면 400 이다 — 접수되자마자 거절될 건을 받지 않는다', async () => {
      const body = await signedBody({
        deadline: Math.floor(Date.now() / 1000) + 1,
      });

      const response = await post(BETS_PATH, token, body).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });
  });

  describe('1인 1이벤트 — 완료 기준 ③', () => {
    it('같은 경기에 두 번 걸면 409 이고 두 번째는 차감되지 않는다', async () => {
      await post(BETS_PATH, token, await signedBody()).expect(201);

      // 두 번째는 발급 단계에서 걸린다 — 헛서명을 막는다.
      const second = await post(INTENTS_PATH, token, {
        eventId: eventId.toString(),
        optionIndex: 1,
        amount: AMOUNT.toString(),
      }).expect(409);

      expect(asError(second).error.code).toBe(ERROR_CODES.BET_ALREADY_PLACED);
      expect(await balanceOf()).toBe(BALANCE - AMOUNT);
      expect(await prisma.bet.count({ where: { userId } })).toBe(1);
    });
  });

  describe('동시 요청 — 완료 기준 ①', () => {
    it('🔴 잔액 10000 에 8000 두 건을 동시에 보내면 하나만 통과한다', async () => {
      // **서로 다른 경기여야 한다.** 같은 경기면 1인 1이벤트 UNIQUE 가 먼저 걸려
      // 차감 경합을 보지 못한다.
      const secondEventId = await createEvent(CHAIN_EVENT_IDS[1]);

      const first = await signedBody();
      const second = await signedBody(
        { eventId: secondEventId.toString() },
        { eventId: secondEventId.toString() },
      );

      const [a, b] = await Promise.all([
        post(BETS_PATH, token, first),
        post(BETS_PATH, token, second),
      ]);

      const codes = [a.status, b.status].sort((x, y) => x - y);
      expect(codes).toEqual([201, 422]);

      const failed = a.status === 422 ? a : b;
      expect(asError(failed).error.code).toBe(
        ERROR_CODES.BET_INSUFFICIENT_BALANCE,
      );

      // 읽고→비교하고→쓰면 둘 다 통과해 잔액이 -6000 이 되거나 8000 만 깎인다.
      expect(await balanceOf()).toBe(BALANCE - AMOUNT);
      expect(await prisma.bet.count({ where: { userId } })).toBe(1);
    });
  });

  describe('논스 재사용 — 인덱서가 되짚지 못하는 상태를 만들지 않는다', () => {
    it('🔴 다른 경기에 같은 논스를 쓰면 409 이고 차감되지 않는다', async () => {
      const secondEventId = await createEvent(CHAIN_EVENT_IDS[1]);

      const first = await signedBody();
      await post(BETS_PATH, token, first).expect(201);

      // 두 번째 경기의 문서에 첫 번째 논스를 넣어 서명한다. 기존 UNIQUE
      // (eventId, walletAddress) 로는 막히지 않는 조합이다.
      //
      // 금액은 남은 잔액(2000) 안이어야 한다 — 아니면 논스가 아니라 잔액에서 먼저 걸려
      // 이 테스트가 보려는 경로에 닿지 못한다.
      const payload = await intent({
        eventId: secondEventId.toString(),
        amount: MIN_BET.toString(),
      });
      const reusedMessage: Record<string, unknown> = {
        ...payload.message,
        nonce: first.nonce,
      };
      const reused: SigningPayload = { ...payload, message: reusedMessage };
      const signature = await sign(reused);

      const response = await post(BETS_PATH, token, {
        eventId: secondEventId.toString(),
        optionIndex: reused.message.optionIndex,
        amount: reused.message.amount,
        nonce: reused.message.nonce,
        deadline: reused.message.deadline,
        signature,
      }).expect(409);

      // 막지 않으면 (walletAddress, nonce) 조회가 2건이 되어 인덱서가 **둘 다 건너뛴다** —
      // 확정도 거절도 되지 않고 깎인 포인트가 복구되지 않는다.
      expect(asError(response).error.code).toBe(
        ERROR_CODES.BET_NONCE_DUPLICATED,
      );
      expect(await balanceOf()).toBe(BALANCE - AMOUNT);
    });
  });

  // 이 파일이 있는 이유. 두 티켓의 계약이 실제 행에서 맞는지 본다.
  describe('확정 핸들러(S15P21A503-189)와 결합된다', () => {
    it('🔴 접수한 건이 BetPlaced 로 CONFIRMED 가 된다', async () => {
      const body = await signedBody();
      const created = await post(BETS_PATH, token, body).expect(201);
      const id = BigInt(asSuccess(created).data.id as string);

      // 체인이 뱉을 로그. 지갑도 논스도 이 API 가 저장한 그대로다.
      const event = {
        ...betPlaced({
          eventId: CHAIN_EVENT_IDS[0],
          bettor: MEMBER_ADDRESS,
          optionIndex: 0,
          amount: AMOUNT,
          nonce: body.nonce as string,
        }),
        blockNumber: 3n,
      };
      await prisma.$transaction((tx) => handleBetPlaced(tx, event));

      const row = await prisma.bet.findUniqueOrThrow({ where: { id } });
      // 표기가 어긋났다면 예외 없이 QUEUED 로 남는다 — 그것이 이 단언의 의미다.
      expect(row.status).toBe('CONFIRMED');
      expect(row.txHash).toBe(event.txHash);
      expect(row.blockNumber).toBe(3n);

      // 확정은 잔액을 건드리지 않는다. 이미 접수 때 깎였다.
      expect(await balanceOf()).toBe(BALANCE - AMOUNT);
    });
  });

  /**
   * 거절된 행을 제자리에서 재활용한다 (S15P21A503-315).
   *
   * `[eventId, walletAddress]` UNIQUE 가 상태를 보지 않아, 거절·환불된 사용자가 같은
   * 경기에 다시 걸 수 없었다. **온체인보다 엄격한 상태**였고(체인은 성사된 베팅만 참가로
   * 친다) 실제로 물리는 경로는 체인·릴레이어 장애로 만료 거절이 난 뒤 하나다.
   *
   * 목으로는 확인할 수 없다 — 재활용의 본체가 **DB 의 UNIQUE 와 조건부 UPDATE** 이기
   * 때문이다.
   */
  describe('거절된 뒤 재참여 (S15P21A503-315)', () => {
    /** 한 건 접수한 뒤 온체인 거절 로그로 `REJECTED` + 환불 상태를 만든다. */
    async function placeAndReject(): Promise<{
      id: bigint;
      nonce: string;
      createdAt: Date;
    }> {
      const body = await signedBody();
      const created = await post(BETS_PATH, token, body).expect(201);
      const id = BigInt(asSuccess(created).data.id as string);
      const nonce = body.nonce as string;

      await prisma.$transaction((tx) =>
        handleBetRejected(tx, {
          ...betRejected({
            bettor: MEMBER_ADDRESS,
            nonce,
            reason: 'DEADLINE_EXPIRED',
          }),
          blockNumber: 2n,
        }),
      );

      const row = await prisma.bet.findUniqueOrThrow({
        where: { id },
        select: { status: true, createdAt: true },
      });
      // 여기가 무너지면 아래 단언들이 다른 것을 재는 셈이 된다.
      expect(row.status).toBe('REJECTED');
      expect(await balanceOf()).toBe(BALANCE);

      return { id, nonce, createdAt: row.createdAt };
    }

    it('🔴 거절된 뒤 같은 경기에 다시 걸 수 있다 — 행이 재활용된다', async () => {
      const first = await placeAndReject();

      const second = await signedBody();
      const response = await post(BETS_PATH, token, second).expect(201);
      const data = asSuccess(response).data;

      // **새 행이 아니라 그 행이다.** 유니크를 그대로 두고 자리를 다시 쓰는 것이 이 티켓의
      // 방식이다.
      expect(BigInt(data.id as string)).toBe(first.id);
      expect(data.status).toBe('QUEUED');
      // 환불된 뒤 다시 한 번만 깎인다.
      expect(await balanceOf()).toBe(BALANCE - AMOUNT);

      const row = await prisma.bet.findUniqueOrThrow({
        where: { id: first.id },
      });
      expect(row.status).toBe('QUEUED');
      expect(row.nonce).toBe(second.nonce);
      expect(row.nonce).not.toBe(first.nonce);
      // 거절 흔적이 남아 있으면 릴레이어·화면이 옛 실패를 계속 말한다.
      expect(row.failReason).toBeNull();
    });

    /**
     * 🔴 **재활용된 행은 새 예약을 받는다** (S15P21A503-360).
     *
     * 거절 시 해제가 예약을 0 으로 만들지만, **해제와 재활용이 경쟁하면 예약이 남은 행을
     * 덮어쓸 수 있다.** 그래서 재활용이 두 칸을 명시적으로 0 으로 덮고 그 자리에서 다시
     * 예약한다. 옛 예약이 남으면 그만큼의 Hard 가 영영 묶인다.
     */
    it('🔴 재활용된 행의 예약이 옛 값이 아니라 새 값이다', async () => {
      const first = await placeAndReject();

      await post(BETS_PATH, token, await signedBody()).expect(201);

      const row = await prisma.bet.findUniqueOrThrow({
        where: { id: first.id },
      });
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: BALANCE_SELECT,
      });

      // Hard 가 넉넉하므로 전액 Hard 예약이어야 한다 — Soft 로 새면 릴레이어가 집지 않는다.
      expect(row.reservedHard).toBe(AMOUNT);
      expect(row.reservedSoft).toBe(0n);
      // 집계도 한 건분만 잠겨 있다. 옛 예약이 남았다면 두 배가 된다.
      expect(user.hardReserved).toBe(AMOUNT);
      expect(user.softReserved).toBe(0n);
    });

    it('서명 재료 발급도 통과한다 — 여기서 막히면 재활용에 도달하지 못한다', async () => {
      await placeAndReject();

      await post(INTENTS_PATH, token, {
        eventId: eventId.toString(),
        optionIndex: 0,
        amount: AMOUNT.toString(),
      }).expect(200);
    });

    it('재활용된 행의 createdAt 이 갱신된다 — 마이페이지 이력은 최신순이다', async () => {
      const first = await placeAndReject();

      await post(BETS_PATH, token, await signedBody()).expect(201);

      const row = await prisma.bet.findUniqueOrThrow({
        where: { id: first.id },
        select: { createdAt: true },
      });
      expect(row.createdAt.getTime()).toBeGreaterThan(
        first.createdAt.getTime(),
      );
    });

    it('🔴 온체인 거절로 batchId 가 남은 행도 재활용 뒤 대기열로 돌아간다', async () => {
      const body = await signedBody();
      const created = await post(BETS_PATH, token, body).expect(201);
      const id = BigInt(asSuccess(created).data.id as string);

      // 체인까지 갔다가 거절된 건의 모양. `handleBetRejected` 는 batchId 를 비우지 않는다.
      const batch = await prisma.txBatch.create({
        data: { status: 'FAILED', chainId: 31337, failReason: E2E_BATCH_MARK },
        select: { id: true },
      });
      await prisma.bet.update({
        where: { id },
        data: { batchId: batch.id },
      });
      await prisma.$transaction((tx) =>
        handleBetRejected(tx, {
          ...betRejected({
            bettor: MEMBER_ADDRESS,
            nonce: body.nonce as string,
            reason: 'INSUFFICIENT_BALANCE',
          }),
          blockNumber: 2n,
        }),
      );

      await post(BETS_PATH, token, await signedBody()).expect(201);

      const row = await prisma.bet.findUniqueOrThrow({ where: { id } });
      // 안 비우면 대기열 조회(status=QUEUED AND batchId IS NULL)에 걸리지 않아,
      // 접수는 됐는데 배치에 영영 실리지 않고 만료 처리도 되지 않는다.
      expect(row.batchId).toBeNull();
      expect(row.status).toBe('QUEUED');
    });

    it('확정된 건은 여전히 막힌다 — 완료 기준 ②', async () => {
      // 발급은 DB 에 아무것도 쓰지 않으므로 둘을 미리 받아 둘 수 있다. 확정된 **뒤**에는
      // 발급 자체가 409 라 두 번째 서명을 만들 방법이 없다.
      //
      // 금액을 최소로 거는 이유: 두 건을 잇달아 보내야 하는데 `AMOUNT` 로는 두 번째가
      // 잔액에서 먼저 걸려 **이 테스트가 보려는 경로에 닿지 못한다.**
      const amount = MIN_BET.toString();
      const first = await signedBody({}, { amount });
      const second = await signedBody({}, { amount });

      await post(BETS_PATH, token, first).expect(201);
      await prisma.$transaction((tx) =>
        handleBetPlaced(tx, {
          ...betPlaced({
            eventId: CHAIN_EVENT_IDS[0],
            bettor: MEMBER_ADDRESS,
            optionIndex: 0,
            amount: MIN_BET,
            nonce: first.nonce as string,
          }),
          blockNumber: 3n,
        }),
      );

      await post(INTENTS_PATH, token, {
        eventId: eventId.toString(),
        optionIndex: 0,
        amount,
      }).expect(409);

      const response = await post(BETS_PATH, token, second).expect(409);
      expect(asError(response).error.code).toBe(ERROR_CODES.BET_ALREADY_PLACED);
      // 두 번째는 차감되지 않는다.
      expect(await balanceOf()).toBe(BALANCE - MIN_BET);
    });

    it('🔴 옛 논스의 확정 로그가 재활용된 행을 건드리지 않는다 — 완료 기준 ③', async () => {
      const first = await placeAndReject();
      const second = await signedBody();
      await post(BETS_PATH, token, second).expect(201);

      // 뒤늦게 도착한 옛 논스의 로그. 재활용된 행은 이미 다른 베팅을 담고 있다.
      await prisma.$transaction((tx) =>
        handleBetPlaced(tx, {
          ...betPlaced({
            eventId: CHAIN_EVENT_IDS[0],
            bettor: MEMBER_ADDRESS,
            optionIndex: 0,
            amount: AMOUNT,
            nonce: first.nonce,
          }),
          blockNumber: 4n,
        }),
      );

      const row = await prisma.bet.findUniqueOrThrow({
        where: { id: first.id },
      });
      // 확정됐다면 **다른 베팅의 결과를 이 베팅에 덮어쓴 것**이다.
      expect(row.status).toBe('QUEUED');
      expect(row.txHash).toBeNull();
      expect(await balanceOf()).toBe(BALANCE - AMOUNT);
    });

    it('새 논스의 확정 로그는 재활용된 행을 CONFIRMED 로 만든다 — 완료 기준 ③', async () => {
      const first = await placeAndReject();
      const second = await signedBody();
      await post(BETS_PATH, token, second).expect(201);

      const event = {
        ...betPlaced({
          eventId: CHAIN_EVENT_IDS[0],
          bettor: MEMBER_ADDRESS,
          optionIndex: 0,
          amount: AMOUNT,
          nonce: second.nonce as string,
        }),
        blockNumber: 5n,
      };
      await prisma.$transaction((tx) => handleBetPlaced(tx, event));

      const row = await prisma.bet.findUniqueOrThrow({
        where: { id: first.id },
      });
      expect(row.status).toBe('CONFIRMED');
      expect(row.txHash).toBe(event.txHash);
    });

    it('🔴 재활용 경로에서 이미 쓴 논스는 409 BET_NONCE_DUPLICATED 다', async () => {
      const first = await placeAndReject();

      // 다른 경기에 논스를 하나 묶어 둔다. 금액은 잔액이 먼저 걸리지 않게 최소로 건다.
      const secondEventId = await createEvent(CHAIN_EVENT_IDS[1]);
      const other = await signedBody(
        {},
        { eventId: secondEventId.toString(), amount: MIN_BET.toString() },
      );
      await post(BETS_PATH, token, other).expect(201);

      // 그 논스로 첫 경기의 거절 행을 재활용하려 한다.
      const payload = await intent();
      const reused: SigningPayload = {
        ...payload,
        message: { ...payload.message, nonce: other.nonce },
      };
      const response = await post(BETS_PATH, token, {
        eventId: eventId.toString(),
        optionIndex: reused.message.optionIndex,
        amount: reused.message.amount,
        nonce: reused.message.nonce,
        deadline: reused.message.deadline,
        signature: await sign(reused),
      }).expect(409);

      // 중복 참가로 답하면 사용자가 할 수 있는 행동이 정반대가 된다 — 거절된 자리는
      // 비어 있고, 다시 받아야 하는 것은 서명 재료다.
      expect(asError(response).error.code).toBe(
        ERROR_CODES.BET_NONCE_DUPLICATED,
      );

      const row = await prisma.bet.findUniqueOrThrow({
        where: { id: first.id },
      });
      expect(row.status).toBe('REJECTED');
      expect(await balanceOf()).toBe(BALANCE - MIN_BET);
    });
  });
});
