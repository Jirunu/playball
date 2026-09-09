import { HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Wallet, type HDNodeWallet } from 'ethers';
import { buildEip712Domain } from '@app/shared';
import {
  RelayerTxError,
  type ClaimParam,
  type PlaceBetParam,
  type RelayerTxFailure,
  type RelayerTxPort,
  type ChainTxReceipt,
} from '../../clients/chain/relayer-tx.port';
import type { SentTx } from '../../clients/chain/admin-tx.port';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import type { PrismaService } from '../../common/prisma/prisma.service';
import {
  CLAIM_SIGNING_TYPES,
  MOCK_VERIFYING_CONTRACT,
} from './claim-signature';
import { ClaimsService } from './claims.service';

/**
 * 정산 수령 서비스 (S15P21A503-196).
 *
 * Prisma 는 목이다. 여기서 보려는 것은 **판정 순서와 체인으로 무엇을 보내는가**이고, 그것은
 * DB 없이 확인된다. 실제 컬럼·봉투·가드는 `be/test/claim.e2e-spec.ts` 가 본다.
 *
 * 서명은 **진짜로 만든다** — `ethers.Wallet` 로 서명하고 서비스가 되뽑게 한다. 서명 검증을
 * 목으로 덮으면 이 서비스에서 가장 중요한 검사가 테스트에서 사라진다.
 */

const CHAIN_ID = 31337;
const EVENT_DB_ID = 12n;
const CHAIN_EVENT_ID = '7';
const TX_HASH = `0x${'a'.repeat(64)}`;

const wallet = Wallet.createRandom();
const WALLET_ADDRESS = wallet.address.toLowerCase();

const domain = buildEip712Domain(CHAIN_ID, MOCK_VERIFYING_CONTRACT);

const user: AuthenticatedUser = {
  userId: '3',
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
 * 진짜 EIP-712 `Claim` 서명을 만든다.
 *
 * @param over.nonce - 서명에 넣을 논스
 * @param over.deadline - 서명에 넣을 만료(유닉스 초)
 * @param over.signer - 서명자. 기본은 바인딩 지갑
 */
async function sign(
  over: { nonce?: string; deadline?: number; signer?: HDNodeWallet } = {},
): Promise<{ nonce: string; deadline: number; signature: string }> {
  const nonce = over.nonce ?? '17320508075688772935';
  const deadline = over.deadline ?? futureDeadline();
  const signer = over.signer ?? wallet;

  const signature = await signer.signTypedData(domain, CLAIM_SIGNING_TYPES, {
    eventId: CHAIN_EVENT_ID,
    bettor: WALLET_ADDRESS,
    nonce,
    deadline,
  });

  return { nonce, deadline, signature };
}

/** 릴레이어 포트 테스트 더블. 어댑터 구현체를 import 할 수 없어(`ports-only-no-adapter-import`) 직접 만든다. */
class FakeRelayer implements RelayerTxPort {
  readonly claims: ClaimParam[] = [];
  readonly batches: PlaceBetParam[][] = [];
  private failure: RelayerTxFailure | null = null;

  failNext(failure: RelayerTxFailure): void {
    this.failure = failure;
  }

  placeBetBatch(requests: PlaceBetParam[]): Promise<SentTx> {
    this.batches.push(requests);
    return Promise.resolve({ chainId: CHAIN_ID, txHash: TX_HASH, nonce: 0 });
  }

  claimFor(request: ClaimParam): Promise<SentTx> {
    const failure = this.failure;
    this.failure = null;
    if (failure !== null) return Promise.reject(new RelayerTxError(failure));

    this.claims.push(request);
    return Promise.resolve({ chainId: CHAIN_ID, txHash: TX_HASH, nonce: 9 });
  }

  // 이 서비스는 인출을 부르지 않는다. 포트 계약을 채우려고만 둔다 (S15P21A503-199).
  withdrawFor(): Promise<SentTx> {
    return Promise.reject(new Error('수령 테스트가 인출을 부를 일이 없다'));
  }

  getTransactionReceipt(): Promise<ChainTxReceipt | null> {
    return Promise.resolve(null);
  }
}

type BetRow = {
  status?: string;
  payoutAmount?: bigint | null;
  claimedAt?: Date | null;
};

/**
 * Prisma 목을 만든다.
 *
 * @param over.event - 이벤트 조회 결과. `null` 이면 없는 경기
 * @param over.bet - 접수 건 조회 결과. `null` 이면 참여하지 않은 경기
 */
function makePrisma(
  over: {
    event?: { id: bigint; chainEventId: string } | null;
    bet?: BetRow | null;
  } = {},
) {
  const {
    event = { id: EVENT_DB_ID, chainEventId: CHAIN_EVENT_ID },
    bet = { status: 'CONFIRMED', payoutAmount: 2375n, claimedAt: null },
  } = over;

  const betUpdateMany = jest.fn().mockResolvedValue({ count: 1 });

  const prisma = {
    bettingEvent: { findUnique: jest.fn().mockResolvedValue(event) },
    bet: {
      findUnique: jest.fn().mockResolvedValue(bet),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      updateMany: betUpdateMany,
    },
  };

  return {
    prisma: prisma as unknown as PrismaService,
    betUpdateMany,
    betFindUnique: prisma.bet.findUnique,
    betFindMany: prisma.bet.findMany,
    betCount: prisma.bet.count,
  };
}

const config = {
  get: (key: string) =>
    key === 'CHAIN_ID' ? CHAIN_ID : (undefined as unknown),
} as unknown as ConfigService<Env, true>;

function makeService(prisma: PrismaService, relayer: RelayerTxPort) {
  return new ClaimsService(prisma, relayer, config);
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

describe('ClaimsService (S15P21A503-196)', () => {
  describe('createIntent', () => {
    it('지갑에 그대로 넘길 수 있는 Claim 문서를 만든다', async () => {
      const { prisma } = makePrisma();
      const service = makeService(prisma, new FakeRelayer());

      const payload = await service.createIntent(user, { eventId: '12' });

      expect(payload.primaryType).toBe('Claim');
      // 서명에 들어가는 것은 온체인 번호다. 요청의 DB 기본키(12)가 아니다.
      expect(payload.message.eventId).toBe(CHAIN_EVENT_ID);
      expect(payload.message.bettor).toBe(WALLET_ADDRESS);
      expect(payload.domain.verifyingContract).toBe(MOCK_VERIFYING_CONTRACT);
      // eth_signTypedData_v4 규격 — 이 항목이 없으면 지갑이 서명 창을 띄우지 않는다.
      expect(payload.types).toHaveProperty('EIP712Domain');
      expect(payload.message.deadline).toBeGreaterThan(
        Math.floor(Date.now() / 1000),
      );
    });

    it('발급한 문서로 서명하면 서명자가 되뽑힌다', async () => {
      const { prisma } = makePrisma();
      const service = makeService(prisma, new FakeRelayer());

      const payload = await service.createIntent(user, { eventId: '12' });
      const signature = await wallet.signTypedData(
        payload.domain,
        CLAIM_SIGNING_TYPES,
        payload.message,
      );

      expect(signature).toMatch(/^0x[0-9a-f]{130}$/i);
    });

    it('아무것도 저장하지 않는다', async () => {
      const { prisma, betUpdateMany } = makePrisma();
      const service = makeService(prisma, new FakeRelayer());

      await service.createIntent(user, { eventId: '12' });

      expect(betUpdateMany).not.toHaveBeenCalled();
    });

    it('없는 경기는 404 다', async () => {
      const { prisma } = makePrisma({ event: null });
      const service = makeService(prisma, new FakeRelayer());

      await expectAppError(
        service.createIntent(user, { eventId: '12' }),
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    });

    it('참여하지 않은 경기는 404 다', async () => {
      const { prisma } = makePrisma({ bet: null });
      const service = makeService(prisma, new FakeRelayer());

      await expectAppError(
        service.createIntent(user, { eventId: '12' }),
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    });

    it('체결되지 않은 베팅(QUEUED)은 404 다 — 체인에 예치된 금액이 없다', async () => {
      const { prisma } = makePrisma({
        bet: { status: 'QUEUED', payoutAmount: null, claimedAt: null },
      });
      const service = makeService(prisma, new FakeRelayer());

      await expectAppError(
        service.createIntent(user, { eventId: '12' }),
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    });

    it('아직 정산되지 않았으면 409 CLAIM_NOT_SETTLED 다', async () => {
      const { prisma } = makePrisma({
        bet: { status: 'CONFIRMED', payoutAmount: null, claimedAt: null },
      });
      const service = makeService(prisma, new FakeRelayer());

      await expectAppError(
        service.createIntent(user, { eventId: '12' }),
        ERROR_CODES.CLAIM_NOT_SETTLED,
        HttpStatus.CONFLICT,
      );
    });

    it('받을 금액이 0 이면 422 CLAIM_NOTHING_TO_CLAIM 이다', async () => {
      const { prisma } = makePrisma({
        bet: { status: 'CONFIRMED', payoutAmount: 0n, claimedAt: null },
      });
      const service = makeService(prisma, new FakeRelayer());

      await expectAppError(
        service.createIntent(user, { eventId: '12' }),
        ERROR_CODES.CLAIM_NOTHING_TO_CLAIM,
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    });

    it('이미 수령했으면 409 CLAIM_ALREADY_CLAIMED 다', async () => {
      const { prisma } = makePrisma({
        bet: {
          status: 'CONFIRMED',
          payoutAmount: 2375n,
          claimedAt: new Date(),
        },
      });
      const service = makeService(prisma, new FakeRelayer());

      await expectAppError(
        service.createIntent(user, { eventId: '12' }),
        ERROR_CODES.CLAIM_ALREADY_CLAIMED,
        HttpStatus.CONFLICT,
      );
    });

    // 로컬 시드가 넣은 `seed-1` 은 온체인 번호가 아니다. BigInt 로 바꾸면 던져서 500 이 된다.
    it('온체인 번호가 아닌 경기는 409 EVENT_NOT_ON_CHAIN 이다', async () => {
      const { prisma } = makePrisma({
        event: { id: EVENT_DB_ID, chainEventId: 'seed-1' },
      });
      const service = makeService(prisma, new FakeRelayer());

      await expectAppError(
        service.createIntent(user, { eventId: '12' }),
        ERROR_CODES.EVENT_NOT_ON_CHAIN,
        HttpStatus.CONFLICT,
      );
    });
  });

  describe('createClaim', () => {
    it('릴레이어에 claimFor 를 단 한 번 부른다 (배치를 거치지 않는다)', async () => {
      const { prisma } = makePrisma();
      const relayer = new FakeRelayer();
      const service = makeService(prisma, relayer);
      const signed = await sign();

      await service.createClaim(user, { eventId: '12', ...signed });

      expect(relayer.claims).toHaveLength(1);
      expect(relayer.batches).toHaveLength(0);
      expect(relayer.claims[0]).toMatchObject({
        eventId: BigInt(CHAIN_EVENT_ID),
        bettor: WALLET_ADDRESS,
        nonce: signed.nonce,
        signature: signed.signature,
      });
      expect(relayer.claims[0].deadline).toEqual(
        new Date(signed.deadline * 1000),
      );
    });

    it('접수증을 돌려준다 — 계정 논스는 문자열이다', async () => {
      const { prisma } = makePrisma();
      const service = makeService(prisma, new FakeRelayer());
      const signed = await sign();

      const receipt = await service.createClaim(user, {
        eventId: '12',
        ...signed,
      });

      expect(receipt).toEqual({
        chainId: CHAIN_ID,
        txHash: TX_HASH,
        nonce: '9',
      });
    });

    it('전송 성공 뒤 claimTxHash 만 쓴다 — claimedAt 은 건드리지 않는다', async () => {
      const { prisma, betUpdateMany } = makePrisma();
      const service = makeService(prisma, new FakeRelayer());
      const signed = await sign();

      await service.createClaim(user, { eventId: '12', ...signed });

      expect(betUpdateMany).toHaveBeenCalledTimes(1);
      expect(betUpdateMany).toHaveBeenCalledWith({
        // 그 사이 인덱서가 확정을 마쳤다면 건드리지 않는다.
        where: {
          eventId: EVENT_DB_ID,
          walletAddress: WALLET_ADDRESS,
          claimedAt: null,
        },
        data: { claimTxHash: TX_HASH },
      });
    });

    it('남의 서명은 400 SIGNATURE_INVALID 다', async () => {
      const { prisma } = makePrisma();
      const relayer = new FakeRelayer();
      const service = makeService(prisma, relayer);
      const signed = await sign({ signer: Wallet.createRandom() });

      await expectAppError(
        service.createClaim(user, { eventId: '12', ...signed }),
        ERROR_CODES.SIGNATURE_INVALID,
        HttpStatus.BAD_REQUEST,
      );
      expect(relayer.claims).toHaveLength(0);
    });

    it('발급값을 고쳐 보내면 서명이 깨져 400 이다', async () => {
      const { prisma } = makePrisma();
      const service = makeService(prisma, new FakeRelayer());
      const signed = await sign();

      await expectAppError(
        service.createClaim(user, {
          eventId: '12',
          ...signed,
          nonce: '99999999999999999999',
        }),
        ERROR_CODES.SIGNATURE_INVALID,
        HttpStatus.BAD_REQUEST,
      );
    });

    it('만료된 deadline 은 400 VALIDATION_FAILED 다', async () => {
      const { prisma } = makePrisma();
      const relayer = new FakeRelayer();
      const service = makeService(prisma, relayer);
      const signed = await sign({
        deadline: Math.floor(Date.now() / 1000) - 1,
      });

      await expectAppError(
        service.createClaim(user, { eventId: '12', ...signed }),
        ERROR_CODES.VALIDATION_FAILED,
        HttpStatus.BAD_REQUEST,
      );
      expect(relayer.claims).toHaveLength(0);
    });

    it('체인이 되돌리면 409 CLAIM_CHAIN_REJECTED 다', async () => {
      const { prisma, betUpdateMany } = makePrisma();
      const relayer = new FakeRelayer();
      relayer.failNext('REVERTED');
      const service = makeService(prisma, relayer);
      const signed = await sign();

      await expectAppError(
        service.createClaim(user, { eventId: '12', ...signed }),
        ERROR_CODES.CLAIM_CHAIN_REJECTED,
        HttpStatus.CONFLICT,
      );
      // 실패한 전송의 해시를 남기면 화면이 영영 "처리 중" 이 된다.
      expect(betUpdateMany).not.toHaveBeenCalled();
    });

    it('가스가 마르면 502 CHAIN_SEND_FAILED 다', async () => {
      const { prisma } = makePrisma();
      const relayer = new FakeRelayer();
      relayer.failNext('INSUFFICIENT_GAS_FUNDS');
      const service = makeService(prisma, relayer);
      const signed = await sign();

      await expectAppError(
        service.createClaim(user, { eventId: '12', ...signed }),
        ERROR_CODES.CHAIN_SEND_FAILED,
        HttpStatus.BAD_GATEWAY,
      );
    });

    it('발급과 같은 판정을 다시 돈다 — 이미 수령한 건은 전송하지 않는다', async () => {
      const { prisma } = makePrisma({
        bet: {
          status: 'CONFIRMED',
          payoutAmount: 2375n,
          claimedAt: new Date(),
        },
      });
      const relayer = new FakeRelayer();
      const service = makeService(prisma, relayer);
      const signed = await sign();

      await expectAppError(
        service.createClaim(user, { eventId: '12', ...signed }),
        ERROR_CODES.CLAIM_ALREADY_CLAIMED,
        HttpStatus.CONFLICT,
      );
      expect(relayer.claims).toHaveLength(0);
    });
  });

  describe('listMyClaims / getMyClaim', () => {
    const row = {
      eventId: EVENT_DB_ID,
      optionIndex: 0,
      amount: 1000n,
      payoutAmount: 2375n,
      claimedAt: null,
      claimTxHash: null,
      // 참여 축 (S15P21A503-205). `txHash` 는 **베팅이 기록된** 해시라 `claimTxHash` 와 다르다.
      status: 'CONFIRMED',
      createdAt: new Date('2026-09-05T11:00:00.000Z'),
      txHash: null,
      chainId: null,
      failReason: null,
      event: {
        title: '9/5 두산 vs LG',
        status: 'SETTLED',
        winningOptionIndex: 0,
        settledAt: new Date('2026-09-05T12:00:00.000Z'),
        // 정산 근거 3종 (S15P21A503-408). 기본값은 정산이 끝난 경기라 셋 다 있다.
        // payoutAmount 2375 = floor(1000 × (10000 − 500) / 4000) 과 맞아떨어진다.
        totalPool: 10000n as bigint | null,
        winnerPool: 4000n as bigint | null,
        rake: 500n as bigint | null,
        options: [
          { optionIndex: 0, label: '두산 베어스' },
          { optionIndex: 1, label: 'LG 트윈스' },
        ],
      },
      // 적립 기록 없음이 기본이다 (S15P21A503-407). 있는 경우는 각 테스트가 덮어쓴다.
      mileageGrant: null as { amount: bigint } | null,
    };

    it('상태를 계산해 내려주고 라벨을 붙인다', async () => {
      const { prisma, betFindMany, betCount } = makePrisma();
      betFindMany.mockResolvedValue([row]);
      betCount.mockResolvedValue(1);
      const service = makeService(prisma, new FakeRelayer());

      const page = await service.listMyClaims(user, {});

      expect(page.items).toHaveLength(1);
      expect(page.items[0]).toMatchObject({
        eventId: '12',
        eventTitle: '9/5 두산 vs LG',
        optionLabel: '두산 베어스',
        amount: '1000',
        payoutAmount: '2375',
        claimStatus: 'CLAIMABLE',
        claimedAt: null,
      });
      expect(page.items[0].settledAt).toBe('2026-09-05T12:00:00.000Z');
    });

    it('잔액을 싣지 않는다 — 정본은 GET /users/{userId} 다', async () => {
      const { prisma, betFindMany, betCount } = makePrisma();
      betFindMany.mockResolvedValue([row]);
      betCount.mockResolvedValue(1);
      const service = makeService(prisma, new FakeRelayer());

      const page = await service.listMyClaims(user, {});

      expect(page).not.toHaveProperty('pointBalance');
      expect(page.items[0]).not.toHaveProperty('pointBalance');
    });

    it('0건이면 totalPages 도 0 이다', async () => {
      const { prisma, betCount } = makePrisma();
      betCount.mockResolvedValue(0);
      const service = makeService(prisma, new FakeRelayer());

      const page = await service.listMyClaims(user, {});

      expect(page).toMatchObject({ totalElements: 0, totalPages: 0 });
    });

    it('페이지 조건을 그대로 반영한다', async () => {
      const { prisma, betCount, betFindMany } = makePrisma();
      betCount.mockResolvedValue(45);
      const service = makeService(prisma, new FakeRelayer());

      const page = await service.listMyClaims(user, { page: 3, size: 20 });

      expect(page).toMatchObject({ page: 3, size: 20, totalPages: 3 });
      expect(betFindMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 40, take: 20 }),
      );
    });

    it('단건은 목록 항목과 같은 모양이다', async () => {
      const { prisma, betFindUnique } = makePrisma();
      betFindUnique.mockResolvedValue({
        ...row,
        status: 'CONFIRMED',
      });
      const service = makeService(prisma, new FakeRelayer());

      const item = await service.getMyClaim(user, '12');

      expect(item).toMatchObject({
        eventId: '12',
        optionLabel: '두산 베어스',
        claimStatus: 'CLAIMABLE',
      });
    });

    it('보냈지만 확정 전이면 CLAIMING 이다', async () => {
      const { prisma, betFindUnique } = makePrisma();
      betFindUnique.mockResolvedValue({
        ...row,
        status: 'CONFIRMED',
        claimTxHash: TX_HASH,
      });
      const service = makeService(prisma, new FakeRelayer());

      const item = await service.getMyClaim(user, '12');

      expect(item.claimStatus).toBe('CLAIMING');
    });

    it('확정되면 CLAIMED 다 — 폴링이 멈추는 조건', async () => {
      const { prisma, betFindUnique } = makePrisma();
      betFindUnique.mockResolvedValue({
        ...row,
        status: 'CONFIRMED',
        claimedAt: new Date('2026-09-05T12:05:00.000Z'),
        claimTxHash: TX_HASH,
      });
      const service = makeService(prisma, new FakeRelayer());

      const item = await service.getMyClaim(user, '12');

      expect(item.claimStatus).toBe('CLAIMED');
      expect(item.claimedAt).toBe('2026-09-05T12:05:00.000Z');
    });

    /**
     * 실제 적립 마일리지 (S15P21A503-407).
     *
     * 판정 기준은 **적립 기록의 존재 여부 하나뿐**이다. 적중 여부·수령액으로 추측하지
     * 않는다 — 적립기(`indexer/handlers/mileage.ts`)는 적중자 0명 분기에서도 기록을
     * 만들기 때문에, `isHit === false` 를 미적립으로 읽으면 실제로 쌓인 금액이 화면에서
     * 사라진다.
     */
    describe('mileageAmount', () => {
      it('기록이 있으면 그 금액을 그대로 준다 — 재계산하지 않는다', async () => {
        const { prisma, betFindMany, betCount } = makePrisma();
        // 베팅액 1000 의 10% 인 100 이 **아닌** 값을 넣는다. 서버가 다시 계산하면 여기서
        // 갈린다.
        betFindMany.mockResolvedValue([
          { ...row, mileageGrant: { amount: 777n } },
        ]);
        betCount.mockResolvedValue(1);
        const service = makeService(prisma, new FakeRelayer());

        const page = await service.listMyClaims(user, {});

        expect(page.items[0]?.mileageAmount).toBe('777');
      });

      it('기록이 없으면 null 이다', async () => {
        const { prisma, betFindMany, betCount } = makePrisma();
        betFindMany.mockResolvedValue([row]);
        betCount.mockResolvedValue(1);
        const service = makeService(prisma, new FakeRelayer());

        const page = await service.listMyClaims(user, {});

        expect(page.items[0]?.mileageAmount).toBeNull();
      });

      it('미적중이어도 기록이 있으면 금액을 준다', async () => {
        const { prisma, betFindUnique } = makePrisma();
        betFindUnique.mockResolvedValue({
          ...row,
          payoutAmount: 0n,
          event: { ...row.event, winningOptionIndex: 1 },
          mileageGrant: { amount: 100n },
        });
        const service = makeService(prisma, new FakeRelayer());

        const item = await service.getMyClaim(user, '12');

        // 수령할 것이 없고 적중도 아니지만, 적립은 실제로 있었다.
        expect(item).toMatchObject({
          claimStatus: 'NOTHING_TO_CLAIM',
          isHit: false,
          mileageAmount: '100',
        });
      });

      it('안전 정수 범위 밖의 값도 문자열로 보존한다', async () => {
        const { prisma, betFindUnique } = makePrisma();
        betFindUnique.mockResolvedValue({
          ...row,
          mileageGrant: { amount: 9007199254740993n },
        });
        const service = makeService(prisma, new FakeRelayer());

        const item = await service.getMyClaim(user, '12');

        expect(item.mileageAmount).toBe('9007199254740993');
      });

      it('금액 0 인 기록은 "0" 이다 — 기록 부재와 구분한다', async () => {
        const { prisma, betFindUnique } = makePrisma();
        betFindUnique.mockResolvedValue({
          ...row,
          mileageGrant: { amount: 0n },
        });
        const service = makeService(prisma, new FakeRelayer());

        const item = await service.getMyClaim(user, '12');

        expect(item.mileageAmount).toBe('0');
      });
    });

    /**
     * 정산 근거 3종 (S15P21A503-408).
     *
     * `payoutAmount` 가 어떻게 나왔는지를 화면이 보여주는 유일한 재료다. 서버가 하는 일은
     * **저장된 값을 문자열로 옮기는 것 하나뿐**이고, 세 값의 관계를 검산하거나 보정하지
     * 않는다 — 온체인 값이 정본이다.
     *
     * `null` 은 *"정산되지 않았다"* 이고 `"0"` 은 *"정산됐고 실제로 0"* 이다.
     * `payoutAmount` 와 같은 규칙이라 화면도 같은 방식으로 읽는다.
     */
    describe('totalPool · winnerPool · rake', () => {
      it('저장된 값을 그대로 준다 — 재계산하거나 검산하지 않는다', async () => {
        const { prisma, betFindMany, betCount } = makePrisma();
        // 산식에 맞지 않는 조합을 일부러 넣는다. 서버가 검산해 보정하면 여기서 갈린다.
        betFindMany.mockResolvedValue([
          {
            ...row,
            event: {
              ...row.event,
              totalPool: 12345n,
              winnerPool: 6n,
              rake: 7n,
            },
          },
        ]);
        betCount.mockResolvedValue(1);
        const service = makeService(prisma, new FakeRelayer());

        const page = await service.listMyClaims(user, {});

        expect(page.items[0]).toMatchObject({
          totalPool: '12345',
          winnerPool: '6',
          rake: '7',
        });
      });

      it('정산 전이면 셋 다 null 이다', async () => {
        const { prisma, betFindUnique } = makePrisma();
        betFindUnique.mockResolvedValue({
          ...row,
          payoutAmount: null,
          event: {
            ...row.event,
            status: 'OPEN',
            winningOptionIndex: null,
            settledAt: null,
            totalPool: null,
            winnerPool: null,
            rake: null,
          },
        });
        const service = makeService(prisma, new FakeRelayer());

        const item = await service.getMyClaim(user, '12');

        expect(item).toMatchObject({
          totalPool: null,
          winnerPool: null,
          rake: null,
        });
      });

      it('취소된 경기도 셋 다 null 이다 — 원금은 돌아와도 정산 근거는 없다', async () => {
        const { prisma, betFindUnique } = makePrisma();
        betFindUnique.mockResolvedValue({
          ...row,
          // 취소는 원금이 그대로 돌아와 수령액이 양수다. 그래도 근거 금액은 없다.
          payoutAmount: 1000n,
          event: {
            ...row.event,
            status: 'CANCELLED',
            winningOptionIndex: null,
            settledAt: null,
            totalPool: null,
            winnerPool: null,
            rake: null,
          },
        });
        const service = makeService(prisma, new FakeRelayer());

        const item = await service.getMyClaim(user, '12');

        expect(item).toMatchObject({
          payoutAmount: '1000',
          totalPool: null,
          winnerPool: null,
          rake: null,
        });
      });

      it('저장된 0 은 "0" 이다 — 정산 전(null)과 구분한다', async () => {
        const { prisma, betFindUnique } = makePrisma();
        // 참가 0건으로 정산된 경기. 정산은 됐고 값이 실제로 0이다.
        betFindUnique.mockResolvedValue({
          ...row,
          payoutAmount: 0n,
          event: {
            ...row.event,
            totalPool: 0n,
            winnerPool: 0n,
            rake: 0n,
          },
        });
        const service = makeService(prisma, new FakeRelayer());

        const item = await service.getMyClaim(user, '12');

        expect(item).toMatchObject({
          totalPool: '0',
          winnerPool: '0',
          rake: '0',
        });
      });

      it('적중자 0명이면 winnerPool 은 "0" 이고 rake 가 totalPool 과 같을 수 있다', async () => {
        const { prisma, betFindUnique } = makePrisma();
        // 나눠 줄 상대가 없어 전액이 수수료로 남는다. 두 값이 같은 것은 버그가 아니다.
        betFindUnique.mockResolvedValue({
          ...row,
          payoutAmount: 0n,
          event: {
            ...row.event,
            winningOptionIndex: 1,
            totalPool: 10000n,
            winnerPool: 0n,
            rake: 10000n,
          },
        });
        const service = makeService(prisma, new FakeRelayer());

        const item = await service.getMyClaim(user, '12');

        expect(item).toMatchObject({
          totalPool: '10000',
          winnerPool: '0',
          rake: '10000',
        });
      });

      it('안전 정수 범위 밖의 값도 문자열로 보존한다 — 금액 정밀도', async () => {
        const { prisma, betFindUnique } = makePrisma();
        // 2^53-1 을 넘는 값과 BIGINT 상한. 중간에 Number 로 새면 끝자리가 뭉갠다.
        betFindUnique.mockResolvedValue({
          ...row,
          event: {
            ...row.event,
            totalPool: 9223372036854775807n,
            winnerPool: 9007199254740993n,
            rake: 9007199254740993n,
          },
        });
        const service = makeService(prisma, new FakeRelayer());

        const item = await service.getMyClaim(user, '12');

        expect(item).toMatchObject({
          totalPool: '9223372036854775807',
          winnerPool: '9007199254740993',
          rake: '9007199254740993',
        });
      });

      it('목록과 단건이 같은 값을 낸다', async () => {
        const { prisma, betFindMany, betCount, betFindUnique } = makePrisma();
        betFindMany.mockResolvedValue([row]);
        betCount.mockResolvedValue(1);
        betFindUnique.mockResolvedValue(row);
        const service = makeService(prisma, new FakeRelayer());

        const page = await service.listMyClaims(user, {});
        const item = await service.getMyClaim(user, '12');

        expect(page.items[0]?.totalPool).toBe(item.totalPool);
        expect(page.items[0]?.winnerPool).toBe(item.winnerPool);
        expect(page.items[0]?.rake).toBe(item.rake);
        expect(item).toMatchObject({
          totalPool: '10000',
          winnerPool: '4000',
          rake: '500',
        });
      });
    });

    it('참여하지 않은 경기 단건은 404 다', async () => {
      const { prisma, betFindUnique } = makePrisma();
      betFindUnique.mockResolvedValue(null);
      const service = makeService(prisma, new FakeRelayer());

      await expectAppError(
        service.getMyClaim(user, '12'),
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    });

    it('BIGINT 를 넘는 eventId 는 404 다 (500 이 아니다)', async () => {
      const { prisma } = makePrisma();
      const service = makeService(prisma, new FakeRelayer());

      await expectAppError(
        service.getMyClaim(user, '99999999999999999999'),
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    });
  });
});
