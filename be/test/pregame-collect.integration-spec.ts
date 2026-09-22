import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import {
  AI_PORT,
  type AiPort,
  type FetchPregameBriefParams,
  type PregameBrief,
  type PregameTeamBrief,
} from '../src/clients/ai/ai.port';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { PregameCollectWorker } from '../src/modules/kbo-games/pregame-collect.worker';

/**
 * 경기 사전 정보 수집 — 실 DB 통합 (S15P21A503-504).
 *
 * ## 유닛 스펙과 나누는 기준
 *
 * `src/modules/kbo-games/pregame-collect.worker.spec.ts` 는 목으로 **조회 조건과 호출
 * 여부**를 본다. 여기서는 **DB 가 있어야만 확인되는 것**만 본다.
 *
 * | 완료 기준 | 어디서 |
 * |---|---|
 * | 경기당 한 번만 만들어진다 | **여기만** — 두 번 돌려 실제 행 수를 센다 |
 * | 이미 채워진 경기는 건너뛴다 | 여기(AI 재호출 없음) + 유닛(조회 조건) |
 * | 파생 칸 `gameKey` 가 채워진다 | **여기만** — 기본값 0 이 들어갔는지는 행을 봐야 안다 |
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

/** KST 12:00 정각. 워커의 시각 게이트를 통과한다. */
const NOON_KST = new Date('2026-09-11T03:00:00.000Z');
/** 그 시각의 KST 달력 날짜 */
const TODAY_KST = new Date(Date.UTC(2026, 8, 11));
/** 생성 시각(시작 6시간 전)이 아직 안 지난 경기 — KST 20:00 시작 */
const STARTS_AT = new Date('2026-09-11T11:00:00.000Z');

/** 이 파일이 만들고 이 파일이 지우는 전용 팀명. 시드·다른 스펙과 겹치지 않게 둔다. */
const AWAY_TEAM = 'e2e-pregame-away';
const HOME_TEAM = 'e2e-pregame-home';

/** 호출 횟수를 세는 포트 더블. 두 번째 실행이 AI 를 부르지 않는 것이 완료 기준이다. */
class CountingAi implements AiPort {
  calls = 0;
  /**
   * 앞의 몇 회차를 `recentForm` 이 빈 응답으로 준다 (S15P21A503-549).
   *
   * 예외가 아니라 **200 으로 오는 빈 값**이다 — `/recent-games` 만 죽은 모양.
   */
  blankRecentFormRounds = 0;

  fetchPregameBrief(params: FetchPregameBriefParams): Promise<PregameBrief> {
    this.calls += 1;

    const away = teamBrief(params.awayTeam);
    const home = teamBrief(params.homeTeam);
    if (this.blankRecentFormRounds > 0) {
      this.blankRecentFormRounds -= 1;
      away.recentForm = null;
      home.recentForm = null;
    }

    return Promise.resolve({ away, home });
  }

  /** 사전 정보 잡은 일정을 부르지 않는다 (S15P21A503-490). 불리면 그 자체가 버그다. */
  fetchSchedule(): Promise<never> {
    return Promise.reject(
      new Error('사전 정보 잡이 fetchSchedule 을 부를 이유가 없다'),
    );
  }

  /** 수집 잡은 챗봇을 부르지 않는다. 불리면 그 자체가 버그라 던진다. */
  askQuestion(): Promise<never> {
    return Promise.reject(
      new Error('수집 잡이 askQuestion 을 부를 이유가 없다'),
    );
  }

  /** 복기 생성도 별도 잡이다 (S15P21A503-494). */
  createRecap(): Promise<never> {
    return Promise.reject(
      new Error('수집 잡이 createRecap 을 부를 이유가 없다'),
    );
  }
}

function teamBrief(team: string): PregameTeamBrief {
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
    // S15P21A503-597 의 네 칸. 여기서는 **채워서** 준다 — 저장 경로가 `JSON.stringify` 라
    // 중첩 구조가 그대로 남는지 보려면 값이 있어야 한다.
    recentLineup: [
      { order: 1, position: '중견수', player: `${team}1번`, war: 1.2 },
    ],
    keyPlayers: [
      {
        category: 'win_contribution',
        rank: '1위',
        player: `${team}타자`,
        value: '+41.0% (07월19일)',
        detail: null,
      },
    ],
    teamRecord: {
      era: 4.82,
      avg: 0.269,
      avgRunsScored: 4.7,
      avgRunsAllowed: 5.3,
    },
    starterAnalysis: {
      pitcher: {
        player: `${team}선발`,
        style: '우투우타',
        record: '시즌 3승 9패',
        era: 5.01,
        war: 1.36,
        games: 22,
        avgInnings: 5.1,
        qs: 9,
        whip: 1.51,
      },
      pitches: [{ type: '직구', usageRate: '35.2%', avgSpeed: '145.3km/h' }],
    },
  };
}

describe('경기 사전 정보 수집 (통합)', () => {
  let worker: PregameCollectWorker;
  let prisma: PrismaService;
  let ai: CountingAi;
  let gameId: bigint;

  beforeEach(async () => {
    ai = new CountingAi();

    const moduleRef = await Test.createTestingModule({
      imports: [testConfigModule()],
      providers: [
        PregameCollectWorker,
        PrismaService,
        { provide: AI_PORT, useValue: ai },
      ],
    }).compile();

    worker = moduleRef.get(PregameCollectWorker);
    prisma = moduleRef.get(PrismaService);

    await cleanup();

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
   * ⚠️ `ai_contents` 를 먼저 지운다. `ai_contents.gameId` 가 `onDelete: Restrict` 라
   * 경기 줄을 먼저 지우면 FK 위반이 난다 (S15P21A503-486).
   */
  async function cleanup(): Promise<void> {
    await prisma.aiContent.deleteMany({
      where: { game: { awayTeam: AWAY_TEAM } },
    });
    await prisma.kboGame.deleteMany({ where: { awayTeam: AWAY_TEAM } });
  }

  it('사전 정보를 PRE_INFO 한 줄로 저장한다', async () => {
    const result = await worker.runOnce(NOON_KST);

    expect(result).toEqual({ collected: 1, failed: 0, empty: 0 });

    const rows = await prisma.aiContent.findMany({ where: { gameId } });
    expect(rows).toHaveLength(1);

    const row = rows[0];
    expect(row?.type).toBe('PRE_INFO');
    // 파생 칸이 기본값 0 으로 들어가면 UNIQUE 가 무의미해진다 (S15P21A503-486).
    expect(row?.gameKey).toBe(gameId);
    // 한 줄에 두 키를 다 채우면 DB 가 막지 못한다.
    expect(row?.eventId).toBeNull();
    expect(row?.eventKey).toBe(0n);
  });

  it('저장한 내용이 그대로 다시 읽힌다', async () => {
    await worker.runOnce(NOON_KST);

    const row = await prisma.aiContent.findFirstOrThrow({ where: { gameId } });
    const brief = JSON.parse(row.content) as PregameBrief;

    // 원정·홈이 뒤바뀌지 않는다. 뒤집히면 경기당 한 번 규칙 때문에 그대로 굳는다.
    expect(brief.away.team).toBe(AWAY_TEAM);
    expect(brief.home.team).toBe(HOME_TEAM);
    expect(brief.away.newsSummary).toBe(`${AWAY_TEAM} 선발 발표`);

    // S15P21A503-597 의 네 칸도 중첩 구조 그대로 남는다. 이 줄은 경기당 한 번 쓰이고
    // 끝이라, 저장 시점에 빠진 값은 나중에 채울 방법이 없다.
    expect(brief.away.recentLineup).toEqual([
      { order: 1, position: '중견수', player: `${AWAY_TEAM}1번`, war: 1.2 },
    ]);
    expect(brief.home.starterAnalysis?.pitcher.player).toBe(`${HOME_TEAM}선발`);
    expect(brief.away.teamRecord?.avgRunsAllowed).toBe(5.3);
  });

  it('완료 기준 — 두 번 돌려도 경기당 한 줄이고 AI 를 다시 부르지 않는다', async () => {
    await worker.runOnce(NOON_KST);
    const second = await worker.runOnce(NOON_KST);

    expect(second).toEqual({ collected: 0, failed: 0, empty: 0 });
    expect(ai.calls).toBe(1);
    await expect(prisma.aiContent.count({ where: { gameId } })).resolves.toBe(
      1,
    );
  });

  it('완료 기준 — 최근 전적이 빈 회차는 저장하지 않고 다음 실행이 다시 집는다', async () => {
    // **DB 가 있어야만 보이는 것이다.** 유닛 스펙은 `create` 를 안 부르는 것까지만 본다 —
    // 행이 안 생겼기 때문에 후보 조건(`aiContents: { none: PRE_INFO }`)이 그 경기를
    // 다시 집는다는 것은 실제 행을 세야 확인된다.
    ai.blankRecentFormRounds = 1;

    const first = await worker.runOnce(NOON_KST);
    expect(first).toEqual({ collected: 0, failed: 0, empty: 1 });
    await expect(prisma.aiContent.count({ where: { gameId } })).resolves.toBe(
      0,
    );

    const second = await worker.runOnce(NOON_KST);
    expect(second).toEqual({ collected: 1, failed: 0, empty: 0 });
    expect(ai.calls).toBe(2);

    const row = await prisma.aiContent.findFirstOrThrow({ where: { gameId } });
    const brief = JSON.parse(row.content) as PregameBrief;
    expect(brief.away.recentForm).toBe('최근 5경기 3승 2패');
  });

  it('취소된 경기는 건너뛴다', async () => {
    await prisma.kboGame.update({
      where: { id: gameId },
      data: { status: 'CANCELLED' },
    });

    const result = await worker.runOnce(NOON_KST);

    expect(result).toEqual({ collected: 0, failed: 0, empty: 0 });
    expect(ai.calls).toBe(0);
  });

  /**
   * 생성 시각(시작 6시간 전)이 이미 지난 경기 — 주말 낮경기가 이 모양이다.
   * 이벤트 생성 워커(S15P21A503-491)가 그 자리에서 채우므로 여기서 건드리지 않는다.
   */
  it('생성 시각이 이미 지난 경기는 건너뛴다', async () => {
    await prisma.kboGame.update({
      where: { id: gameId },
      // KST 17:00 시작 → 생성은 11:00 로 정오보다 이르다.
      data: { startsAt: new Date('2026-09-11T08:00:00.000Z') },
    });

    const result = await worker.runOnce(NOON_KST);

    expect(result).toEqual({ collected: 0, failed: 0, empty: 0 });
    expect(ai.calls).toBe(0);
  });
});
