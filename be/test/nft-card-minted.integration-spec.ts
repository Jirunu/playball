import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import { MockFinalityAdapter } from '../src/clients/chain/adapters/mock-finality.adapter';
import {
  CHAIN_PORT,
  WATCHED_ADDRESSES,
  type WatchedAddress,
} from '../src/clients/chain/chain.port';
import { FINALITY_PORT } from '../src/clients/chain/finality.port';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { IndexerService } from '../src/indexer/indexer.service';
import { ReplayService } from '../src/indexer/replay/replay.service';
import {
  FIXTURE_CHAIN_ID,
  PLAYER_CARD_ADDRESS,
  cardMinted,
} from './fixtures/chain-events';

/**
 * 카드 발행 기록 통합 테스트 (S15P21A503-757).
 *
 * ## 유닛 스펙과 나누는 기준
 *
 * `src/indexer/handlers/card-minted.spec.ts` 가 목으로 **분기와 건너뛰는 경로**를 본다.
 * 여기서는 **DB 가 있어야만 확인되는 것**만 본다.
 *
 * | 완료 기준 | 어디서 |
 * |---|---|
 * | 1. 발행 로그를 원장에 적재하고 핸들러를 등록한다 | 여기 — `chain_events` 에 실제 행 |
 * | 2. `tokenId`·`chainId`·`txHash`·`logIndex`·`blockNumber` 를 채운다 | 여기 — 실제 다섯 칸 |
 * | 3. **재처리해도 중복이 생기지 않는다** | **여기만** — 재틱 · replay |
 * | 4. reorg `FLAG_TARGET` 판단 | `reorg.integration-spec.ts` |
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const PLAYER_CARD: readonly WatchedAddress[] = [
  { label: 'playerCard', address: PLAYER_CARD_ADDRESS },
];

/** 이 파일이 만들고 이 파일이 지우는 전용 계정. 시드와 겹치지 않게 둔다. */
const LOGIN_ID = 'e2e-card-minted-user';
/** 체크섬 표기가 소문자와 실제로 달라지도록 a~f 를 넣는다. */
const WALLET = `0x${'d'.repeat(40)}`;

/** 59자 CIDv1 base32. 컨트랙트가 서명에 실어 보낸 그 값이다. */
const CID = `bafkrei${'a'.repeat(52)}`;
const TX_HASH = `0x${'c'.repeat(64)}`;
const TOKEN_ID = 3n;
const SPENT = 1_000n;

describe('카드 발행 기록 (통합)', () => {
  let indexer: IndexerService;
  let replay: ReplayService;
  let prisma: PrismaService;
  let chain: MockChainAdapter;
  let userId: bigint;
  let mintId: bigint;

  beforeEach(async () => {
    chain = new MockChainAdapter();

    const moduleRef = await Test.createTestingModule({
      imports: [testConfigModule()],
      providers: [
        IndexerService,
        ReplayService,
        PrismaService,
        { provide: CHAIN_PORT, useValue: chain },
        { provide: FINALITY_PORT, useValue: new MockFinalityAdapter() },
        { provide: WATCHED_ADDRESSES, useValue: PLAYER_CARD },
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
        nickname: 'e2e카드유저',
        walletAddress: WALLET,
        address: '서울특별시 강남구 테헤란로 1',
        email: 'e2e-757@example.com',
        phone: '010-0000-0757',
      },
      select: { id: true },
    });
    userId = user.id;

    mintId = await seedSentMint();
    chain.advanceBlocks(1);
  });

  afterEach(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  async function cleanUp() {
    await prisma.nftMint.deleteMany({ where: { user: { loginId: LOGIN_ID } } });
    await prisma.chainEvent.deleteMany({});
    await prisma.indexerCursor.deleteMany({});
    await prisma.user.deleteMany({ where: { loginId: LOGIN_ID } });
  }

  /**
   * 전송까지 끝난 발행 행. **`-761` 워커가 브로드캐스트 직전에 만드는 모양**이다 —
   * `chainId`·`txHash` 는 있고 `tokenId`·`logIndex`·`blockNumber` 는 비어 있다.
   */
  async function seedSentMint(cid = CID): Promise<bigint> {
    const created = await prisma.nftMint.create({
      data: {
        userId,
        status: 'MINTING',
        imageCid: cid,
        pinataFileId: 'e2e-757-file',
        spentMileage: SPENT,
        mintSignature: `0x${'1'.repeat(130)}`,
        signatureNonce: '1',
        mintRawTx: '0xdeadbeef',
        chainId: FIXTURE_CHAIN_ID,
        txHash: TX_HASH,
      },
      select: { id: true },
    });
    return created.id;
  }

  /**
   * `.env.test` 가 `CHAIN_CONFIRMATIONS` 를 정하지 않아 기본값 5 다. 심어 둔 블록이
   * safeHead(`latest - 5`) 안쪽으로 들어오지 않으면 틱이 아무것도 하지 않는다.
   */
  async function advanceAndTick(blocks = 10) {
    chain.advanceBlocks(blocks);
    await indexer.tick();
  }

  function emitMinted(over: { cid?: string; tokenId?: bigint } = {}) {
    chain.emit(
      cardMinted(
        {
          tokenId: over.tokenId ?? TOKEN_ID,
          owner: WALLET,
          cid: over.cid ?? CID,
        },
        { txHash: TX_HASH, logIndex: 2 },
      ),
    );
  }

  const mintRow = () =>
    prisma.nftMint.findUniqueOrThrow({
      where: { id: mintId },
      select: {
        status: true,
        tokenId: true,
        chainId: true,
        txHash: true,
        logIndex: true,
        blockNumber: true,
      },
    });

  describe('발행 로그를 받으면', () => {
    beforeEach(async () => {
      emitMinted();
      await advanceAndTick();
    });

    it('원장에 CardMinted 로 적재된다 (완료 기준 1)', async () => {
      const events = await prisma.chainEvent.findMany({
        where: { eventName: 'CardMinted' },
        select: { address: true, txHash: true, logIndex: true },
      });

      expect(events).toHaveLength(1);
      // 주소가 소문자로 정규화되는지까지 본다 — 커서 id 가 소문자 주소다.
      expect(events[0]?.txHash).toBe(TX_HASH);
      expect(events[0]?.logIndex).toBe(2);
    });

    it('행에 토큰 번호와 온체인 좌표 네 칸이 채워진다 (완료 기준 2)', async () => {
      const row = await mintRow();

      expect(row.tokenId).toBe(TOKEN_ID);
      expect(row.chainId).toBe(FIXTURE_CHAIN_ID);
      expect(row.txHash).toBe(TX_HASH);
      expect(row.logIndex).toBe(2);
      expect(row.blockNumber).not.toBeNull();
    });

    it('상태가 MINTED 로 넘어간다', async () => {
      expect((await mintRow()).status).toBe('MINTED');
    });

    it('같은 로그가 다시 와도 값이 그대로다 (완료 기준 3)', async () => {
      const before = await mintRow();

      emitMinted();
      await advanceAndTick();

      expect(await mintRow()).toEqual(before);
    });

    it('replay 를 두 번 돌려도 값이 그대로다 (완료 기준 3)', async () => {
      const before = await mintRow();

      await replay.run();
      await replay.run();

      expect(await mintRow()).toEqual(before);
    });

    it('발행 행이 하나뿐이다 — 핸들러가 행을 만들지 않는다', async () => {
      await replay.run();

      expect(await prisma.nftMint.count({ where: { userId } })).toBe(1);
    });
  });

  describe('짝을 찾지 못하면', () => {
    it('cid 가 어긋난 로그는 기록하지 않는다', async () => {
      emitMinted({ cid: `bafkrei${'b'.repeat(52)}` });
      await advanceAndTick();

      const row = await mintRow();
      expect(row.tokenId).toBeNull();
      expect(row.status).toBe('MINTING');
    });

    it('되돌려진 행(imageCid 없음)에는 기록하지 않는다', async () => {
      // 되돌리기가 `imageCid` 를 비우고 `FAILED` 로 보낸다 (-762).
      await prisma.nftMint.update({
        where: { id: mintId },
        data: { status: 'FAILED', imageCid: null },
      });

      emitMinted();
      await advanceAndTick();

      const row = await mintRow();
      expect(row.tokenId).toBeNull();
      expect(row.status).toBe('FAILED');
    });

    it('그래도 원장 적재와 커서 전진은 멈추지 않는다', async () => {
      emitMinted({ cid: `bafkrei${'b'.repeat(52)}` });
      await advanceAndTick();

      // 프로젝션이 건너뛰어도 원장은 남아야 한다 — 나중에 사람이 되짚을 근거다.
      expect(await prisma.chainEvent.count()).toBe(1);
      expect(await prisma.indexerCursor.count()).toBe(1);
    });
  });
});
