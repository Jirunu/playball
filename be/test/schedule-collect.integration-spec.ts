import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import {
  AI_PORT,
  type AiPort,
  type DailySchedule,
  type FetchScheduleParams,
  type PregameBrief,
  type ScheduleGame,
} from '../src/clients/ai/ai.port';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ScheduleCollectWorker } from '../src/modules/kbo-games/schedule-collect.worker';

/**
 * 경기 일정 수집 — 실 DB 통합 (S15P21A503-490).
 *
 * ## 유닛 스펙과 나누는 기준
 *
 * `src/modules/kbo-games/schedule-collect.worker.spec.ts` 는 목으로 **어떤 인자로 무엇을
 * 부르는가**를 본다. 여기서는 **DB 가 있어야만 확인되는 것**만 본다.
 *
 * | 완료 기준 | 어디서 |
 * |---|---|
 * | 같은 날 여러 번 실행해도 중복되지 않는다 | **여기만** — 두 번 돌려 실제 행 수를 센다 |
 * | 취소된 경기가 상태로 구분된다 | 여기(저장된 행) + 유닛(upsert 인자) |
 * | 시각이 바뀌어도 같은 줄이다 | **여기만** — `@@unique` 가 UPDATE 로 만드는지는 행을 봐야 안다 |
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

/** KST 2026-09-11 06:00 정각. 워커의 시각 게이트를 통과한다. */
const AT_SIX_KST = new Date('2026-09-10T21:00:00.000Z');
/** 그 시각의 KST 달력 날짜 */
const TODAY_KST = new Date(Date.UTC(2026, 8, 11));
/** KST 18:30 시작 */
const STARTS_AT = new Date('2026-09-11T09:30:00.000Z');

/** 수동 수집(S15P21A503-863)이 고를 수 있는 오늘 아닌 날짜 */
const TOMORROW_KST = new Date(Date.UTC(2026, 8, 12));
const TOMORROW_STARTS_AT = new Date('2026-09-12T09:30:00.000Z');

/** 이 파일이 만들고 이 파일이 지우는 전용 팀명. 시드·다른 스펙과 겹치지 않게 둔다. */
const AWAY_TEAM = 'e2e-schedule-away';
const HOME_TEAM = 'e2e-schedule-home';
/** AI 가 정식명으로 바꿔서 주는 값이다 (S15P21A503-555). 팀명과 달리 축약명이 아니다. */
const STADIUM = '한화생명 볼파크';

/** 정해 준 일정을 그대로 돌려주는 포트 더블. */
class StubAi implements AiPort {
  games: ScheduleGame[] = [];

  fetchSchedule(params: FetchScheduleParams): Promise<DailySchedule> {
    return Promise.resolve({ date: params.date, games: this.games });
  }

  fetchPregameBrief(): Promise<PregameBrief> {
    throw new Error('이 스펙은 사전 정보를 부르지 않는다');
  }

  /** 일정 수집 잡은 챗봇을 부르지 않는다 (S15P21A503-182). 불리면 그 자체가 버그다. */
  askQuestion(): Promise<never> {
    return Promise.reject(
      new Error('일정 수집 잡이 askQuestion 을 부를 이유가 없다'),
    );
  }

  /** 복기 생성은 별도 잡이다 (S15P21A503-494). */
  createRecap(): Promise<never> {
    return Promise.reject(
      new Error('일정 수집 잡이 createRecap 을 부를 이유가 없다'),
    );
  }
}

function game(
  startsAt: Date | null,
  status: string,
  awayTeam = AWAY_TEAM,
  stadium: string | null = STADIUM,
): ScheduleGame {
  // 점수 두 칸은 이 잡이 보지 않는 값이다 (S15P21A503-494 가 포트에 올렸다).
  return {
    awayTeam,
    homeTeam: HOME_TEAM,
    startsAt,
    status,
    awayScore: null,
    homeScore: null,
    stadium,
  };
}

describe('경기 일정 수집 (통합)', () => {
  let worker: ScheduleCollectWorker;
  let prisma: PrismaService;
  let ai: StubAi;

  beforeEach(async () => {
    ai = new StubAi();

    const moduleRef = await Test.createTestingModule({
      imports: [testConfigModule()],
      providers: [
        ScheduleCollectWorker,
        PrismaService,
        { provide: AI_PORT, useValue: ai },
      ],
    }).compile();

    worker = moduleRef.get(ScheduleCollectWorker);
    prisma = moduleRef.get(PrismaService);

    await cleanup();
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
    const teams = { in: [AWAY_TEAM, `${AWAY_TEAM}-2`] };
    await prisma.aiContent.deleteMany({ where: { game: { awayTeam: teams } } });
    await prisma.kboGame.deleteMany({ where: { awayTeam: teams } });
  }

  function findOne() {
    return prisma.kboGame.findUnique({
      where: {
        gameDate_awayTeam_homeTeam: {
          gameDate: TODAY_KST,
          awayTeam: AWAY_TEAM,
          homeTeam: HOME_TEAM,
        },
      },
    });
  }

  it('경기를 한 줄로 저장한다', async () => {
    ai.games = [game(STARTS_AT, 'SCHEDULED')];

    const result = await worker.runOnce(AT_SIX_KST);

    expect(result).toEqual({ saved: 1, skipped: 0 });

    const row = await findOne();
    expect(row?.gameDate).toEqual(TODAY_KST);
    expect(row?.startsAt).toEqual(STARTS_AT);
    expect(row?.status).toBe('SCHEDULED');
    // 받은 문자열 그대로다 — BE 에는 변환표가 없다 (S15P21A503-555).
    expect(row?.stadium).toBe(STADIUM);
    // 인덱서가 채우는 칸이다. 수집 잡이 값을 넣으면 안 된다.
    expect(row?.bettingEventId).toBeNull();
  });

  /**
   * 구장이 없는 경우 (S15P21A503-555).
   *
   * 어댑터가 세 모양(키 누락·`null`·빈 문자열)을 전부 `null` 로 눕혀서 여기까지 온다.
   * **실제 컬럼을 거쳐야 보이는 것이 둘**이다 — 새 줄이 `null` 로 만들어지는지, 그리고
   * 나중에 값이 생겼을 때 그 `null` 이 **이미 저장된 값을 지우지 않는지**. 뒤의 것은
   * `update` 에서 키를 빼는 것으로 지키는데, 목으로는 "키가 없다" 까지만 보이고 DB 가
   * 실제로 값을 남기는지는 여기서만 확인된다.
   */
  it('구장이 없어도 저장되고, 나중에 온 값이 채워진다', async () => {
    ai.games = [game(STARTS_AT, 'SCHEDULED', AWAY_TEAM, null)];
    await worker.runOnce(AT_SIX_KST);

    expect((await findOne())?.stadium).toBeNull();

    // AI 가 값을 주기 시작했다 — 같은 줄이 채워진다.
    ai.games = [game(STARTS_AT, 'SCHEDULED')];
    await worker.runOnce(AT_SIX_KST);

    expect((await findOne())?.stadium).toBe(STADIUM);
  });

  it('AI 가 구장을 빠뜨려도 이미 저장된 값이 지워지지 않는다', async () => {
    ai.games = [game(STARTS_AT, 'SCHEDULED')];
    await worker.runOnce(AT_SIX_KST);

    // 롤백·로컬 구버전으로 AI 가 이 칸을 못 주게 된 상황이다.
    ai.games = [game(STARTS_AT, 'SCHEDULED', AWAY_TEAM, null)];
    await worker.runOnce(AT_SIX_KST);

    expect((await findOne())?.stadium).toBe(STADIUM);
  });

  it('완료 기준 — 같은 날 두 번 돌려도 한 줄이다', async () => {
    ai.games = [game(STARTS_AT, 'SCHEDULED')];

    await worker.runOnce(AT_SIX_KST);
    const second = await worker.runOnce(AT_SIX_KST);

    // 두 번째도 saved 다 — 건너뛴 것이 아니라 UPDATE 로 갔다.
    expect(second).toEqual({ saved: 1, skipped: 0 });
    await expect(
      prisma.kboGame.count({ where: { awayTeam: AWAY_TEAM } }),
    ).resolves.toBe(1);
  });

  it('우천으로 시각이 바뀌어도 새 줄이 생기지 않는다', async () => {
    ai.games = [game(STARTS_AT, 'SCHEDULED')];
    await worker.runOnce(AT_SIX_KST);

    // 유니크 키에 시각이 없는 이유가 이것이다 — 들어 있으면 같은 경기가 두 줄이 되고
    // 이벤트도 두 개 생긴다 (schema.prisma 의 gameDate 주석).
    const delayed = new Date('2026-09-11T11:00:00.000Z');
    ai.games = [game(delayed, 'SCHEDULED')];
    await worker.runOnce(AT_SIX_KST);

    await expect(
      prisma.kboGame.count({ where: { awayTeam: AWAY_TEAM } }),
    ).resolves.toBe(1);
    expect((await findOne())?.startsAt).toEqual(delayed);
  });

  it('완료 기준 — 취소된 경기가 CANCELLED 로 구분된다', async () => {
    ai.games = [game(STARTS_AT, 'SCHEDULED')];
    await worker.runOnce(AT_SIX_KST);

    ai.games = [game(STARTS_AT, 'CANCELLED')];
    await worker.runOnce(AT_SIX_KST);

    expect((await findOne())?.status).toBe('CANCELLED');
  });

  /**
   * 이 경로가 Q1 결정("건너뛰되 기존 줄은 상태만 갱신")의 존재 이유다.
   *
   * `startsAt` 이 `NOT NULL` 이라 새 줄은 못 만들지만, **이미 이벤트가 붙은 경기가
   * 취소되는 것**은 놓치면 안 된다 — 그 조합(취소된 경기 + OPEN 인 이벤트)을 찾는 것이
   * S15P21A503-495 다.
   */
  it('시작 시각이 null 로 와도 이미 있는 줄의 상태는 갱신된다', async () => {
    ai.games = [game(STARTS_AT, 'SCHEDULED')];
    await worker.runOnce(AT_SIX_KST);

    ai.games = [game(null, 'CANCELLED')];
    const result = await worker.runOnce(AT_SIX_KST);

    expect(result).toEqual({ saved: 1, skipped: 0 });

    const row = await findOne();
    expect(row?.status).toBe('CANCELLED');
    // 시각은 원래 값이 남는다 — 언제 열려 있던 경기였는지가 사라지면 안 된다.
    expect(row?.startsAt).toEqual(STARTS_AT);
  });

  it('시작 시각이 null 인 신규 경기는 줄을 만들지 않는다', async () => {
    ai.games = [game(null, 'CANCELLED')];

    const result = await worker.runOnce(AT_SIX_KST);

    expect(result).toEqual({ saved: 0, skipped: 1 });
    await expect(findOne()).resolves.toBeNull();
  });

  /**
   * 목으로는 "저장 호출이 없다" 까지만 보인다. 여기서는 **DB 에 한글이 안 들어갔는지**를
   * 본다 — `status` 가 `VARCHAR(20)` 이라 DB 는 막아 주지 않으므로, 새면 이벤트 생성
   * 워커(-491)가 그 경기를 영영 못 본다.
   */
  it('모르는 상태값은 DB 에 닿지 않는다', async () => {
    ai.games = [game(STARTS_AT, '서스펜디드')];

    const result = await worker.runOnce(AT_SIX_KST);

    expect(result).toEqual({ saved: 0, skipped: 1 });
    await expect(findOne()).resolves.toBeNull();
  });

  it('한 경기가 걸러져도 나머지는 저장된다', async () => {
    ai.games = [
      game(STARTS_AT, '서스펜디드'),
      game(STARTS_AT, 'SCHEDULED', `${AWAY_TEAM}-2`),
    ];

    const result = await worker.runOnce(AT_SIX_KST);

    expect(result).toEqual({ saved: 1, skipped: 1 });
    await expect(
      prisma.kboGame.count({ where: { awayTeam: `${AWAY_TEAM}-2` } }),
    ).resolves.toBe(1);
  });

  /**
   * 수동 수집 (S15P21A503-863).
   *
   * 유닛 스펙은 *"시킨 날짜로 AI 를 부르는가"* 까지 본다. **여기서만 보이는 것은 그 날짜로
   * 실제 행이 앉는가** — `gameDate` 가 `@db.Date` 라 UTC 자정 값이 그대로 들어가야 하고,
   * 오늘이 아닌 날짜로도 유니크 키가 제 몫을 하는지는 DB 가 있어야 확인된다.
   */
  describe('수동 수집 — collectFor', () => {
    function findTomorrow() {
      return prisma.kboGame.findUnique({
        where: {
          gameDate_awayTeam_homeTeam: {
            gameDate: TOMORROW_KST,
            awayTeam: AWAY_TEAM,
            homeTeam: HOME_TEAM,
          },
        },
      });
    }

    it('오늘이 아닌 날짜로도 그 날짜의 행이 앉는다', async () => {
      ai.games = [game(TOMORROW_STARTS_AT, 'SCHEDULED')];

      const result = await worker.collectFor(TOMORROW_KST);

      expect(result).toEqual({ saved: 1, skipped: 0 });

      const row = await findTomorrow();
      expect(row?.gameDate).toEqual(TOMORROW_KST);
      expect(row?.startsAt).toEqual(TOMORROW_STARTS_AT);
      // 오늘 줄은 생기지 않았다 — 시킨 날짜만 건드린다.
      await expect(findOne()).resolves.toBeNull();
    });

    it('같은 날짜로 두 번 불러도 한 줄이다 — 멱등', async () => {
      ai.games = [game(TOMORROW_STARTS_AT, 'SCHEDULED')];

      await worker.collectFor(TOMORROW_KST);
      const second = await worker.collectFor(TOMORROW_KST);

      // 관리자가 응답을 못 받고 다시 누르는 상황이다. 두 번째도 saved(UPDATE)다.
      expect(second).toEqual({ saved: 1, skipped: 0 });
      await expect(
        prisma.kboGame.count({ where: { awayTeam: AWAY_TEAM } }),
      ).resolves.toBe(1);
    });

    it('자동 경로가 같은 날짜를 다시 수집해도 덮어쓸 뿐이다', async () => {
      // 내일 것을 미리 받아 뒀는데, 내일 06시 cron 이 같은 날을 다시 받는 경우다.
      ai.games = [game(TOMORROW_STARTS_AT, 'SCHEDULED')];
      await worker.collectFor(TOMORROW_KST);

      ai.games = [game(TOMORROW_STARTS_AT, 'CANCELLED')];
      await worker.collectFor(TOMORROW_KST);

      expect((await findTomorrow())?.status).toBe('CANCELLED');
      await expect(
        prisma.kboGame.count({ where: { awayTeam: AWAY_TEAM } }),
      ).resolves.toBe(1);
    });
  });
});
