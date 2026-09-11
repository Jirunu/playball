import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import { KBO_GAME_STATUSES, computeMetadataHash } from '@app/shared';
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
  MARKET_ADDRESS,
  eventCreated,
} from './fixtures/chain-events';

/**
 * `EventCreated` → `betting_events` + `betting_options` 결합 통합 테스트
 * (S15P21A503-178).
 *
 * ## 유닛 스펙과 나누는 기준
 *
 * `src/indexer/handlers/event-created.spec.ts` 는 목으로 **건너뛰는 경로**를 본다.
 * 여기서는 **DB 가 있어야만 확인되는 것**만 본다.
 *
 * | 완료 기준 | 어디서 |
 * |---|---|
 * | 1. 해시 재계산 대조 | 양쪽 (여기서는 결합 성공까지) |
 * | 2. `optionCount` 만큼만 생성 | 여기 — 실제 행 수 |
 * | 3. 대기 줄을 삭제하지 않는다 | 여기 — 실제 행 존재 |
 * | 4. 던지지 않는다 | 유닛 |
 * | 5. replay 로 복구된다 | **여기만** |
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const MARKET: readonly WatchedAddress[] = [
  { label: 'market', address: MARKET_ADDRESS },
];

/** 이 파일이 만들고 이 파일이 지우는 전용 계정. 시드와 겹치지 않게 둔다. */
const OWNER_LOGIN_ID = 'e2e-event-created-admin';

const TITLE = '두산 vs LG';
const DESCRIPTION = '잠실 홈경기';
const LABELS = ['두산 베어스', 'LG 트윈스'];
const STARTS_AT = new Date('2026-09-10T09:00:00.000Z');
const CLOSES_AT_SECONDS = 1757500000;

/** 대기소 메타로 실제 계산한 해시. 로그가 이 값을 싣고 오면 결합이 성립한다. */
const MATCHING_HASH = computeMetadataHash({
  title: TITLE,
  description: DESCRIPTION,
  labels: LABELS,
  startsAt: STARTS_AT,
});

describe('EventCreated 결합 (통합)', () => {
  let indexer: IndexerService;
  let replay: ReplayService;
  let prisma: PrismaService;
  let chain: MockChainAdapter;
  let ownerId: bigint;

  beforeEach(async () => {
    chain = new MockChainAdapter();

    const moduleRef = await Test.createTestingModule({
      imports: [testConfigModule()],
      providers: [
        IndexerService,
        ReplayService,
        PrismaService,
        { provide: CHAIN_PORT, useValue: chain },
        { provide: WATCHED_ADDRESSES, useValue: MARKET },
        { provide: FINALITY_PORT, useValue: new MockFinalityAdapter() },
      ],
    }).compile();

    indexer = moduleRef.get(IndexerService);
    replay = moduleRef.get(ReplayService);
    prisma = moduleRef.get(PrismaService);

    // FK 순서대로 지운다.
    // pending_event_metadata → kbo_games → betting_events 로 참조가 이어지므로
    // 경기 줄은 대기 줄 뒤, 이벤트 앞에 지운다 (S15P21A503-488).
    await prisma.bettingOption.deleteMany({});
    await prisma.pendingEventMetadata.deleteMany({});
    await prisma.kboGame.deleteMany({});
    await prisma.bettingEvent.deleteMany({});
    await prisma.chainEvent.deleteMany({});
    await prisma.indexerCursor.deleteMany({});
    await prisma.user.deleteMany({ where: { loginId: OWNER_LOGIN_ID } });

    // betting_events.createdBy 가 users 를 참조한다. 대기 줄의 createdBy 로도 쓴다.
    const owner = await prisma.user.create({
      data: {
        loginId: OWNER_LOGIN_ID,
        passwordHash: 'not-used-here',
        nickname: 'e2e생성관리자',
        walletAddress: '0x00000000000000000000000000000000000e2e78',
        address: '서울특별시 강남구 테헤란로 1',
        email: 'e2e-178@example.com',
        phone: '010-0000-0178',
      },
      select: { id: true },
    });
    ownerId = owner.id;

    // 목 어댑터는 emit 시점의 높이에 이벤트를 기록한다. 커서가 0 이면 첫 조회 범위가
    // from = 1 이라 블록 0 에 심은 이벤트는 영원히 읽히지 않는다.
    chain.advanceBlocks(1);
  });

  afterEach(async () => {
    await prisma.bettingOption.deleteMany({});
    await prisma.pendingEventMetadata.deleteMany({});
    await prisma.kboGame.deleteMany({});
    await prisma.bettingEvent.deleteMany({});
    await prisma.chainEvent.deleteMany({});
    await prisma.indexerCursor.deleteMany({});
    await prisma.user.deleteMany({ where: { loginId: OWNER_LOGIN_ID } });
    await prisma.$disconnect();
  });

  function titleOf(key: string): string {
    return key === '1' ? TITLE : `${TITLE} #${key}`;
  }

  function hashOf(title: string, labels: string[] = LABELS): string {
    return computeMetadataHash({
      title,
      description: DESCRIPTION,
      labels,
      startsAt: STARTS_AT,
    });
  }

  /** 관리자가 먼저 메타를 넣어 둔 상태를 만든다. */
  async function putPending(
    chainEventId: string,
    overrides: { labels?: string; title?: string; gameId?: bigint } = {},
  ) {
    const title = overrides.title ?? titleOf(chainEventId);
    let parsedLabels: string[] = LABELS;
    if (overrides.labels) {
      try {
        const parsed: unknown = JSON.parse(overrides.labels);
        if (
          Array.isArray(parsed) &&
          parsed.every((s) => typeof s === 'string')
        ) {
          parsedLabels = parsed;
        }
      } catch {
        // 유효하지 않은 JSON 은 그대로 두고 더미 해시를 쓴다
      }
    }
    const metadataHash = hashOf(title, parsedLabels);

    await prisma.pendingEventMetadata.create({
      data: {
        metadataHash,
        category: 'KBO',
        title,
        description: DESCRIPTION,
        labels: overrides.labels ?? JSON.stringify(LABELS),
        startsAt: STARTS_AT,
        createdBy: ownerId,
        // 생성 워커가 자동으로 만든 이벤트에만 있다 (S15P21A503-488).
        gameId: overrides.gameId ?? null,
      },
    });
  }

  /** 일정 수집 잡이 만들어 둔 경기 한 줄. 아직 이벤트가 없는 상태다. */
  async function putGame(): Promise<bigint> {
    const game = await prisma.kboGame.create({
      data: {
        gameDate: new Date('2026-09-10T00:00:00.000Z'),
        startsAt: STARTS_AT,
        awayTeam: '두산',
        homeTeam: 'LG',
        status: KBO_GAME_STATUSES[0],
      },
      select: { id: true },
    });

    return game.id;
  }

  /**
   * 체인이 생성 로그를 낸 상태를 만든다.
   *
   * `logIndex` 를 eventId 로 벌려 둔다 — 픽스처는 이벤트 이름으로 `txHash` 를 만들어서
   * 두 건이 같은 `(chainId, txHash, logIndex)` 가 되고, 원장의 UNIQUE 에 걸려 **두 번째가
   * 조용히 사라진다.**
   */
  function emitCreated(
    eventId: string,
    over: { metadataHash?: string; optionCount?: number } = {},
  ) {
    chain.emit(
      eventCreated(
        {
          eventId,
          metadataHash: over.metadataHash ?? hashOf(titleOf(eventId)),
          closesAt: CLOSES_AT_SECONDS,
          optionCount: over.optionCount ?? LABELS.length,
          minBet: 1000n,
          maxBet: 100000n,
        },
        { logIndex: Number(eventId) },
      ),
    );
  }

  /**
   * 블록을 충분히 전진시킨 뒤 틱한다.
   *
   * `.env.test` 가 `CHAIN_CONFIRMATIONS` 를 정하지 않아 기본값 5 다. 심어 둔 블록이
   * safeHead(`latest - 5`) 안쪽으로 들어오지 않으면 **틱이 아무것도 하지 않는다.**
   */
  async function advanceAndTick(blocks = 10) {
    chain.advanceBlocks(blocks);
    await indexer.tick();
  }

  describe('정상 결합', () => {
    beforeEach(async () => {
      await putPending('1');
      emitCreated('1');
      await advanceAndTick();
    });

    it('대기소의 표시 메타와 로그의 숫자가 한 행으로 합쳐진다', async () => {
      const row = await prisma.bettingEvent.findUnique({
        where: { chainEventId: '1' },
      });

      expect(row).toMatchObject({
        title: TITLE,
        description: DESCRIPTION,
        startsAt: STARTS_AT,
        metadataHash: MATCHING_HASH,
        status: 'OPEN',
        createdBy: ownerId,
        chainId: FIXTURE_CHAIN_ID,
      });
      // BigInt 컬럼은 문자열이 아니라 bigint 로 들어가야 한다.
      expect(row?.minBet).toBe(1000n);
      expect(row?.maxBet).toBe(100000n);
      // 로그의 초 단위가 Date 로 흡수됐는지.
      expect(row?.closesAt).toEqual(new Date(CLOSES_AT_SECONDS * 1000));
    });

    // 완료 기준 ② — 줄 생성 권한은 체인이다.
    it('선택지가 optionCount 만큼, 배열 순서대로 생긴다', async () => {
      const options = await prisma.bettingOption.findMany({
        orderBy: { optionIndex: 'asc' },
        select: { optionIndex: true, label: true },
      });

      expect(options).toEqual([
        { optionIndex: 0, label: '두산 베어스' },
        { optionIndex: 1, label: 'LG 트윈스' },
      ]);
    });

    // 완료 기준 ③ — 대기소는 DB 원본이다. 지우면 replay 가 결합할 메타를 잃는다.
    it('대기 줄이 그대로 남는다', async () => {
      const pending = await prisma.pendingEventMetadata.findUnique({
        where: { metadataHash: MATCHING_HASH },
      });

      expect(pending).not.toBeNull();
    });

    it('같은 로그를 두 번 흘려도 행이 늘지 않는다', async () => {
      // 커서가 이미 전진했으므로 같은 이벤트를 다시 읽히려면 커서를 되돌린다.
      await prisma.indexerCursor.deleteMany({});
      await indexer.tick();

      expect(await prisma.bettingEvent.count()).toBe(1);
      expect(await prisma.bettingOption.count()).toBe(2);
    });
  });

  /**
   * S15P21A503-488 의 완료 기준 후반부 —
   * *"이벤트가 결합되면 해당 경기 줄에 이벤트가 연결된다."*
   *
   * 유닛 스펙은 **어느 경로로 가는지**(대기 줄의 gameId 를 따라가는가)만 본다.
   * 행이 실제로 바뀌었는지는 DB 가 있어야 보이므로 여기서 본다.
   */
  describe('경기 줄 연결', () => {
    it('대기 줄에 경기가 적혀 있으면 결합과 함께 그 경기에 이벤트가 붙는다', async () => {
      const gameId = await putGame();
      await putPending('1', { gameId });
      emitCreated('1');
      await advanceAndTick();

      const event = await prisma.bettingEvent.findUniqueOrThrow({
        where: { chainEventId: '1' },
        select: { id: true },
      });
      const game = await prisma.kboGame.findUniqueOrThrow({
        where: { id: gameId },
        select: { bettingEventId: true },
      });

      expect(game.bettingEventId).toBe(event.id);
    });

    // 관리자가 손으로 만든 이벤트. 지금까지의 유일한 생성 경로이고, 여기서 결합이
    // 깨지면 기존 기능이 통째로 멈춘다.
    it('경기가 적혀 있지 않아도 결합은 정상으로 끝난다', async () => {
      await putPending('1');
      emitCreated('1');
      await advanceAndTick();

      expect(await prisma.bettingEvent.count()).toBe(1);
      expect(await prisma.bettingOption.count()).toBe(2);
    });

    // 커서를 되돌려 같은 로그를 다시 흘린다. 연결이 흔들리면 안 된다.
    it('같은 로그를 다시 흘려도 연결이 그대로다', async () => {
      const gameId = await putGame();
      await putPending('1', { gameId });
      emitCreated('1');
      await advanceAndTick();
      const first = await prisma.kboGame.findUniqueOrThrow({
        where: { id: gameId },
        select: { bettingEventId: true },
      });

      await prisma.indexerCursor.deleteMany({});
      await indexer.tick();

      const again = await prisma.kboGame.findUniqueOrThrow({
        where: { id: gameId },
        select: { bettingEventId: true },
      });
      expect(again.bettingEventId).toBe(first.bettingEventId);
      expect(await prisma.kboGame.count()).toBe(1);
    });
  });

  // 완료 기준 ⑤. 이 파일에서만 확인할 수 있는 항목이다.
  describe('replay 복구', () => {
    beforeEach(async () => {
      await putPending('1');
      await putPending('2');
      emitCreated('1');
      emitCreated('2');
      await advanceAndTick();
    });

    it('프로젝션을 지우고 replay 하면 폴러가 만든 것과 같아진다', async () => {
      const before = await snapshot();

      await prisma.bettingOption.deleteMany({});
      await prisma.bettingEvent.deleteMany({});
      const result = await replay.run();

      expect(result.applied).toBe(2);
      // 참여도 AI 콘텐츠도 없으므로 **완전 재구축**이다 (S15P21A503-263).
      // kept 가 0 이 아니면 그 replay 는 upsert 정합만 보장한다.
      expect(result.kept).toBe(0);
      expect(await snapshot()).toEqual(before);
    });

    it('프로젝션이 망가진 뒤에도 원장만으로 복구된다', async () => {
      const before = await snapshot();

      // 값을 조용히 틀리게 만든다 — 행을 지우는 것보다 검출이 어려운 상태다.
      await prisma.bettingEvent.updateMany({
        data: { title: '망가진 제목', status: 'CANCELLED' },
      });
      await prisma.bettingOption.updateMany({ data: { label: '망가진 라벨' } });

      await replay.run();

      expect(await snapshot()).toEqual(before);
    });

    it('replay 를 두 번 돌려도 결과가 같다', async () => {
      await replay.run();
      const once = await snapshot();
      await replay.run();

      expect(await snapshot()).toEqual(once);
    });

    /**
     * `resetProjections()` 의 존재 이유를 직접 본다.
     *
     * 위 두 테스트는 **upsert 만으로도 통과한다** — 값을 덮어쓰면 같아지기 때문이다.
     * 비우지 않으면 남는 것은 **원장에 짝이 없는 행**이고, 그것만이 "재구축했다" 는 말을
     * 거짓으로 만든다. 그래서 낡은 행을 손으로 심어 두고 replay 가 걷어내는지 본다.
     */
    it('원장에 짝이 없는 프로젝션 행은 replay 후 사라진다', async () => {
      const stale = await prisma.bettingEvent.create({
        data: {
          chainEventId: 'stale-999',
          category: 'KBO',
          title: '원장에 없는 이벤트',
          startsAt: STARTS_AT,
          metadataHash: `0x${'9'.repeat(64)}`,
          minBet: 1n,
          maxBet: 2n,
          closesAt: STARTS_AT,
          status: 'OPEN',
          createdBy: ownerId,
          chainId: FIXTURE_CHAIN_ID,
          txHash: `0x${'9'.repeat(64)}`,
          logIndex: 99,
          blockNumber: 99n,
        },
        select: { id: true },
      });
      // 자식까지 걷히는지 봐야 FK 삭제 순서가 검증된다.
      await prisma.bettingOption.create({
        data: {
          eventId: stale.id,
          optionIndex: 0,
          label: '유령 선택지',
          chainId: FIXTURE_CHAIN_ID,
          txHash: `0x${'9'.repeat(64)}`,
          logIndex: 99,
          blockNumber: 99n,
        },
      });

      await replay.run();

      expect(
        await prisma.bettingEvent.findUnique({
          where: { chainEventId: 'stale-999' },
        }),
      ).toBeNull();
      expect(await prisma.bettingOption.count()).toBe(4);
    });

    it('replay 가 대기 줄을 지우지 않는다', async () => {
      await replay.run();

      expect(await prisma.pendingEventMetadata.count()).toBe(2);
    });

    it('replay 가 커서를 건드리지 않는다', async () => {
      const before = await prisma.indexerCursor.findMany({
        orderBy: { id: 'asc' },
      });

      await replay.run();

      expect(
        await prisma.indexerCursor.findMany({ orderBy: { id: 'asc' } }),
      ).toEqual(before);
    });
  });

  describe('결합할 수 없는 상황', () => {
    it('대기 줄이 없으면 프로젝션을 만들지 않는다 — 원장에는 남는다', async () => {
      emitCreated('1');
      await advanceAndTick();

      expect(await prisma.bettingEvent.count()).toBe(0);
      // 원장에 있어야 원인을 고친 뒤 replay 로 되살릴 수 있다.
      expect(await prisma.chainEvent.count()).toBe(1);
    });

    it('메타를 나중에 넣고 replay 하면 결합된다', async () => {
      emitCreated('1');
      await advanceAndTick();
      expect(await prisma.bettingEvent.count()).toBe(0);

      await putPending('1');
      await replay.run();

      expect(await prisma.bettingEvent.count()).toBe(1);
      expect(await prisma.bettingOption.count()).toBe(2);
    });

    it('해시가 다르면 결합하지 않는다', async () => {
      await putPending('1');
      emitCreated('1', { metadataHash: `0x${'1'.repeat(64)}` });
      await advanceAndTick();

      expect(await prisma.bettingEvent.count()).toBe(0);
      // 건너뛴 건의 대기 줄은 남는다 — "장기 잔류" 화면에 드러나게 하려는 것이다.
      expect(await prisma.pendingEventMetadata.count()).toBe(1);
    });

    it('선택지 개수가 로그와 다르면 결합하지 않는다', async () => {
      await putPending('1');
      emitCreated('1', { optionCount: 3 });
      await advanceAndTick();

      expect(await prisma.bettingEvent.count()).toBe(0);
      expect(await prisma.bettingOption.count()).toBe(0);
    });

    // 한 건이 막혀도 나머지가 들어가야 한다. 던지면 트랜잭션이 통째로 롤백된다.
    it('한 건이 건너뛰어져도 다른 건은 결합된다', async () => {
      await putPending('2');
      emitCreated('1'); // 대기 줄 없음 → 건너뜀
      emitCreated('2');
      await advanceAndTick();

      const rows = await prisma.bettingEvent.findMany({
        select: { chainEventId: true },
      });
      expect(rows).toEqual([{ chainEventId: '2' }]);
      // 커서는 전진해야 한다 — 안 그러면 같은 구간을 영영 통과하지 못한다.
      expect(await prisma.indexerCursor.count()).toBe(1);
    });
  });

  /** 비교 대상이 되는 "정답". id 는 재구축마다 달라지므로 넣지 않는다. */
  async function snapshot() {
    const events = await prisma.bettingEvent.findMany({
      orderBy: { chainEventId: 'asc' },
      select: {
        chainEventId: true,
        category: true,
        title: true,
        description: true,
        startsAt: true,
        metadataHash: true,
        minBet: true,
        maxBet: true,
        closesAt: true,
        status: true,
        createdBy: true,
        chainId: true,
        txHash: true,
        logIndex: true,
        blockNumber: true,
      },
    });
    const options = await prisma.bettingOption.findMany({
      orderBy: [{ event: { chainEventId: 'asc' } }, { optionIndex: 'asc' }],
      select: {
        optionIndex: true,
        label: true,
        event: { select: { chainEventId: true } },
      },
    });
    return { events, options };
  }
});
