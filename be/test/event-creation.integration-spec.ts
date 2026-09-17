import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import {
  AI_PORT,
  type AiPort,
  type FetchPregameBriefParams,
  type PregameBrief,
} from '../src/clients/ai/ai.port';
import {
  ADMIN_TX_PORT,
  type AdminTxPort,
  type CreateEventParams,
  type SentTx,
} from '../src/clients/chain/admin-tx.port';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { EventCreationWorker } from '../src/modules/kbo-games/event-creation.worker';
import { PregameCollectWorker } from '../src/modules/kbo-games/pregame-collect.worker';

/**
 * 베팅 이벤트 생성 — 실 DB 통합 (S15P21A503-491).
 *
 * ## 유닛 스펙과 나누는 기준
 *
 * `src/modules/kbo-games/event-creation.worker.spec.ts` 는 목으로 **조회 조건과 전송
 * 내용**을 본다. 여기서는 **DB 가 있어야만 확인되는 것**만 본다.
 *
 * | 완료 기준 | 어디서 |
 * |---|---|
 * | 경기당 이벤트가 하나만 | **여기만** — 두 번 돌려 실제 대기 줄 수를 센다 |
 * | 취소·마감 지난 경기를 건너뛴다 | 여기(실제 조회) + 유닛(조회 조건) |
 * | 사전 정보가 없으면 먼저 수집 | **여기만** — `ai_contents` 에 실제로 줄이 생겼는지 |
 *
 * 두 번 돌리는 검사가 이 파일의 존재 이유다. 목 DB 는 `pendingMetadata: { none: {} }` 가
 * 빠져도 아무 말 없이 후보를 돌려주는데, 그 조건이 빠지면 **다음 틱이 온체인에 이벤트를
 * 하나 더 만든다.** 되돌릴 수 없는 종류의 버그라 실제 행으로 확인한다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

/** 판정 기준 시각 — KST 2026-09-11 12:00 */
const NOW = new Date('2026-09-11T03:00:00.000Z');
/** 그 시각의 KST 달력 날짜 */
const TODAY_KST = new Date(Date.UTC(2026, 8, 11));
/** KST 17:00 시작 — NOW 기준으로 생성 리드타임(6시간) 안에 들어와 있다 */
const STARTS_AT = new Date('2026-09-11T08:00:00.000Z');

/** 이 파일이 만들고 이 파일이 지우는 전용 값. 시드·다른 스펙과 겹치지 않게 둔다. */
const AWAY_TEAM = 'e2e-create-away';
const HOME_TEAM = 'e2e-create-home';
const ADMIN_LOGIN_ID = 'e2e-create-admin';

/** 전송 횟수를 세는 포트 더블. 두 번째 실행이 보내지 않는 것이 완료 기준이다. */
class CountingAdminTx implements AdminTxPort {
  readonly calls: CreateEventParams[] = [];

  createEvent(params: CreateEventParams): Promise<SentTx> {
    this.calls.push(params);

    return Promise.resolve({
      chainId: 31337,
      txHash: `0x${this.calls.length.toString().padStart(64, '0')}`,
      nonce: this.calls.length,
    });
  }

  settle(): Promise<never> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  cancel(): Promise<never> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  signMint(): Promise<never> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  broadcast(): Promise<never> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  getMintReceipt(): Promise<never> {
    throw new Error('이 스펙은 부르지 않는다');
  }
}

class StubAi implements AiPort {
  calls = 0;

  fetchPregameBrief(params: FetchPregameBriefParams): Promise<PregameBrief> {
    this.calls += 1;

    return Promise.resolve({
      away: teamBrief(params.awayTeam),
      home: teamBrief(params.homeTeam),
    });
  }

  /** 생성 잡은 챗봇도 일정 조회도 복기 생성도 부르지 않는다. 불리면 그 자체가 버그다. */
  askQuestion(): Promise<never> {
    return Promise.reject(
      new Error('생성 잡이 askQuestion 을 부를 이유가 없다'),
    );
  }

  createRecap(): Promise<never> {
    return Promise.reject(
      new Error('생성 잡이 createRecap 을 부를 이유가 없다'),
    );
  }

  fetchSchedule(): Promise<never> {
    return Promise.reject(
      new Error('생성 잡이 fetchSchedule 을 부를 이유가 없다'),
    );
  }
}

function teamBrief(team: string) {
  return {
    team,
    rank: '3',
    wins: '70',
    losses: '50',
    draws: '2',
    winRate: '0.583',
    gamesBehind: '4.5',
    newsSummary: `${team} 선발 발표`,
    recentForm: '최근 5경기 3승 2패',
    headToHead: '4승 0무 2패',
    // S15P21A503-597 의 네 칸. 이 스펙이 보는 것과 무관해서 전부 `null` 로 둔다.
    recentLineup: null,
    keyPlayers: null,
    teamRecord: null,
    starterAnalysis: null,
  };
}

describe('베팅 이벤트 생성 (통합)', () => {
  let worker: EventCreationWorker;
  let prisma: PrismaService;
  let adminTx: CountingAdminTx;
  let ai: StubAi;
  let gameId: bigint;

  beforeEach(async () => {
    adminTx = new CountingAdminTx();
    ai = new StubAi();

    const moduleRef = await Test.createTestingModule({
      imports: [testConfigModule()],
      providers: [
        EventCreationWorker,
        PregameCollectWorker,
        PrismaService,
        { provide: ADMIN_TX_PORT, useValue: adminTx },
        { provide: AI_PORT, useValue: ai },
      ],
    }).compile();

    worker = moduleRef.get(EventCreationWorker);
    prisma = moduleRef.get(PrismaService);

    await cleanup();

    // 워커는 `role='ADMIN'` 중 id 최솟값을 쓴다. 시드된 관리자가 있으면 그쪽이 잡히므로
    // **이 계정이 쓰였는지는 단언하지 않는다** — 관리자가 하나는 있어야 한다는 것만 보장한다.
    await prisma.user.create({
      data: {
        loginId: ADMIN_LOGIN_ID,
        passwordHash: 'x',
        nickname: ADMIN_LOGIN_ID,
        role: 'ADMIN',
        walletAddress: `0x${'e'.repeat(40)}`,
        address: '테스트',
        email: 'e2e@example.com',
        phone: '010-0000-0000',
      },
    });

    const game = await prisma.kboGame.create({
      data: {
        gameDate: TODAY_KST,
        startsAt: STARTS_AT,
        awayTeam: AWAY_TEAM,
        homeTeam: HOME_TEAM,
        status: 'SCHEDULED',
      },
    });
    gameId = game.id;
  });

  afterEach(async () => {
    await cleanup();
    await prisma.$disconnect();
  });

  /**
   * ⚠️ 삭제 순서가 참조를 거슬러 간다 — `pending_event_metadata` · `ai_contents` 가
   * `kbo_games` 를 가리키고, `ai_contents.gameId` 는 `onDelete: Restrict` 라 경기 줄을
   * 먼저 지우면 FK 위반이 난다 (S15P21A503-486 · -488).
   */
  async function cleanup(): Promise<void> {
    await prisma.pendingEventMetadata.deleteMany({
      where: { game: { awayTeam: AWAY_TEAM } },
    });
    await prisma.aiContent.deleteMany({
      where: { game: { awayTeam: AWAY_TEAM } },
    });
    await prisma.kboGame.deleteMany({ where: { awayTeam: AWAY_TEAM } });
    await prisma.user.deleteMany({ where: { loginId: ADMIN_LOGIN_ID } });
  }

  it('대기 줄에 gameId 를 적는다 — 인덱서가 이 값을 따라간다', async () => {
    const result = await worker.runOnce(NOW);

    expect(result).toEqual({ created: 1, failed: 0 });

    const rows = await prisma.pendingEventMetadata.findMany({
      where: { gameId },
    });
    expect(rows).toHaveLength(1);

    const row = rows[0];
    // ★ 이 워커가 존재하는 이유 (S15P21A503-488).
    expect(row?.gameId).toBe(gameId);
    expect(row?.title).toBe(`9/11 ${AWAY_TEAM} vs ${HOME_TEAM}`);
    expect(row?.category).toBe('KBO');
    expect(JSON.parse(row?.labels ?? '[]')).toEqual([AWAY_TEAM, HOME_TEAM]);
    // 전송 뒤에 기록한다. 결합되지 못한 대기 줄의 유일한 추적 단서다 (S15P21A503-271).
    expect(row?.chainId).toBe(31337);
    expect(row?.txHash).toBe(`0x${'0'.repeat(63)}1`);
  });

  it('createdBy 가 실재하는 관리자를 가리킨다', async () => {
    await worker.runOnce(NOW);

    const row = await prisma.pendingEventMetadata.findFirstOrThrow({
      where: { gameId },
    });
    const creator = await prisma.user.findUniqueOrThrow({
      where: { id: row.createdBy },
    });

    expect(creator.role).toBe('ADMIN');
  });

  it('완료 기준 — 두 번 돌려도 경기당 대기 줄 하나고 다시 보내지 않는다', async () => {
    await worker.runOnce(NOW);
    const second = await worker.runOnce(NOW);

    // 🔴 이 검사가 이 파일의 존재 이유다. `pendingMetadata: { none: {} }` 가 빠지면
    // 여기서 2건이 되고, 운영이면 온체인에 이벤트가 둘 생긴다.
    expect(second).toEqual({ created: 0, failed: 0 });
    expect(adminTx.calls).toHaveLength(1);
    await expect(
      prisma.pendingEventMetadata.count({ where: { gameId } }),
    ).resolves.toBe(1);
  });

  it('사전 정보가 없으면 먼저 채우고 이벤트를 만든다', async () => {
    const result = await worker.runOnce(NOW);

    expect(result).toEqual({ created: 1, failed: 0 });
    expect(ai.calls).toBe(1);

    // 수집은 경기당 한 번뿐이라, 이벤트만 먼저 만들면 이 줄은 영영 안 생긴다.
    const rows = await prisma.aiContent.findMany({ where: { gameId } });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.type).toBe('PRE_INFO');
  });

  it('사전 정보가 이미 있으면 AI 를 부르지 않는다', async () => {
    await prisma.aiContent.create({
      data: {
        type: 'PRE_INFO',
        gameId,
        gameKey: gameId,
        content: JSON.stringify({ already: true }),
      },
    });

    await worker.runOnce(NOW);

    expect(ai.calls).toBe(0);
    expect(adminTx.calls).toHaveLength(1);
  });

  it('취소된 경기는 건너뛴다', async () => {
    await prisma.kboGame.update({
      where: { id: gameId },
      data: { status: 'CANCELLED' },
    });

    const result = await worker.runOnce(NOW);

    expect(result).toEqual({ created: 0, failed: 0 });
    expect(adminTx.calls).toHaveLength(0);
  });

  it('마감 시각이 이미 지난 경기는 건너뛴다', async () => {
    await prisma.kboGame.update({
      where: { id: gameId },
      // NOW + 29분 시작 → 마감(시작 30분 전)이 이미 지났다.
      data: { startsAt: new Date('2026-09-11T03:29:00.000Z') },
    });

    const result = await worker.runOnce(NOW);

    expect(result).toEqual({ created: 0, failed: 0 });
    expect(adminTx.calls).toHaveLength(0);
  });

  it('생성 리드타임이 아직 안 된 경기는 건너뛴다', async () => {
    await prisma.kboGame.update({
      where: { id: gameId },
      // NOW + 6시간 1분 시작 → 아직 이르다. 다음 틱이 집는다.
      data: { startsAt: new Date('2026-09-11T09:01:00.000Z') },
    });

    const result = await worker.runOnce(NOW);

    expect(result).toEqual({ created: 0, failed: 0 });
    expect(adminTx.calls).toHaveLength(0);
  });
});
