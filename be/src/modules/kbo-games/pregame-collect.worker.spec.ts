import type { ConfigService } from '@nestjs/config';
import type { AiRetryOptions } from '../../clients/ai/ai-retry';
import {
  AiError,
  type AiPort,
  type DailySchedule,
  type FetchPregameBriefParams,
  type PregameBrief,
} from '../../clients/ai/ai.port';
import type { Env } from '../../common/config/env.schema';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PregameCollectWorker } from './pregame-collect.worker';

/**
 * 경기 사전 정보 수집 처리기 (S15P21A503-504).
 *
 * ## 이 스펙이 지키는 것은 **누구를 고르고 언제 부르는가**다
 *
 * 완료 기준(*"경기당 한 번만, 이미 채워진 경기는 건너뛴다"*)의 절반은 DB 의 UNIQUE 가
 * 지키고 나머지 절반은 후보 조회 조건이 지킨다. 실제 행이 하나인지는 실 DB 가 있어야
 * 보이므로 `be/test/pregame-collect.integration-spec.ts` 가 맡고, 여기서는 **조회 조건과
 * 호출 여부**를 본다.
 *
 * 특히 **시각 게이트**를 여기서 본다. cron 과 부팅 보충 실행 둘 다 이 판정을 지나가는데,
 * 스케줄러 쪽은 타이머라 테스트가 닿지 않는다.
 */

/** KST 12:00 정각 */
const AT_NOON = new Date('2026-09-11T03:00:00.000Z');
/** KST 11:59 — 게이트가 막아야 한다 */
const BEFORE_NOON = new Date('2026-09-11T02:59:00.000Z');
/** KST 15:00 — 정오에 서버가 꺼져 있다 늦게 뜬 경우 */
const AFTER_NOON = new Date('2026-09-11T06:00:00.000Z');

/** 위 시각들의 KST 달력 날짜. `@db.Date` 비교용 UTC 자정 값 */
const TODAY_KST = new Date(Date.UTC(2026, 8, 11));

function brief(awayTeam: string, homeTeam: string): PregameBrief {
  return {
    away: teamBrief(awayTeam),
    home: teamBrief(homeTeam),
  };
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

/** 포트의 테스트 더블. 어댑터 구현체는 `ports-only-no-adapter-import` 가 막는다. */
class FakeAi implements AiPort {
  readonly calls: FetchPregameBriefParams[] = [];
  private failOn = new Set<string>();
  /** 팀별로 앞의 몇 번만 실패시킨다 — 일시적 장애 (S15P21A503-547) */
  private transientFailsLeft = new Map<string, number>();
  /** 재시도 대상이 아닌 예외를 던질 팀 (S15P21A503-547) */
  private fatalOn = new Set<string>();
  /** 팀별로 `null` 로 내보낼 칸 (S15P21A503-549) */
  private blankCells = new Map<string, ('recentForm' | 'headToHead')[]>();

  failFor(awayTeam: string): void {
    this.failOn.add(awayTeam);
  }

  /** 앞의 `times` 번은 `AiError` 로 실패하고 그다음 성공한다. */
  failTimesFor(awayTeam: string, times: number): void {
    this.transientFailsLeft.set(awayTeam, times);
  }

  /** `AiError` 가 아닌 예외를 던진다 — `retryAiCall` 이 재시도하지 않아야 한다. */
  fatalFor(awayTeam: string): void {
    this.fatalOn.add(awayTeam);
  }

  /**
   * 그 팀의 칸을 `null` 로 내보낸다 (S15P21A503-549).
   *
   * 예외가 아니라 **200 으로 오는 빈 값**이다 — `/recent-games` 만 죽으면 AI 는
   * `recentForm` 만 비운 정상 응답을 준다. 팀명은 원정·홈 어느 쪽이든 된다.
   */
  blankFor(team: string, ...cells: ('recentForm' | 'headToHead')[]): void {
    this.blankCells.set(team, cells);
  }

  /** 수집 잡은 챗봇을 부르지 않는다. 불리면 그 자체가 버그라 던진다. */
  askQuestion(): Promise<never> {
    return Promise.reject(
      new Error('수집 잡이 askQuestion 을 부를 이유가 없다'),
    );
  }

  fetchPregameBrief(params: FetchPregameBriefParams): Promise<PregameBrief> {
    this.calls.push(params);

    if (this.fatalOn.has(params.awayTeam)) {
      return Promise.reject(new TypeError('재시도 대상이 아닌 실패'));
    }

    const transient = this.transientFailsLeft.get(params.awayTeam) ?? 0;
    if (transient > 0) {
      this.transientFailsLeft.set(params.awayTeam, transient - 1);
      return Promise.reject(
        new AiError('AI 사전 정보 조회 실패 — HTTP 502 일시적'),
      );
    }

    if (this.failOn.has(params.awayTeam)) {
      return Promise.reject(
        new AiError('AI 사전 정보 조회 실패 — HTTP 502 팀 순위 조회 실패'),
      );
    }

    const result = brief(params.awayTeam, params.homeTeam);
    for (const side of [result.away, result.home]) {
      for (const cell of this.blankCells.get(side.team) ?? []) {
        side[cell] = null;
      }
    }
    return Promise.resolve(result);
  }

  /** 이 스펙은 사전 정보 잡만 본다 — 일정 수집(S15P21A503-490)은 별도 스펙이다. */
  fetchSchedule(): Promise<DailySchedule> {
    throw new Error('이 스펙은 일정을 부르지 않는다');
  }

  /** 복기 생성(S15P21A503-494)도 별도 잡이다. */
  createRecap(): Promise<never> {
    return Promise.reject(
      new Error('수집 잡이 createRecap 을 부를 이유가 없다'),
    );
  }
}

function game(id: bigint, awayTeam: string, homeTeam: string) {
  return { id, awayTeam, homeTeam };
}

type Mocks = {
  worker: PregameCollectWorker;
  ai: FakeAi;
  findMany: jest.Mock;
  create: jest.Mock;
};

/**
 * @param options.retry 재시도 설정. **기본값은 재시도 없음** — S15P21A503-547 이전
 *   동작이다. 간격을 0 으로 두어 가짜 타이머 없이 돌린다 (간격 자체는 `ai-retry.spec.ts` 가 본다)
 */
function createWorker(
  games: ReturnType<typeof game>[],
  options: { retry?: AiRetryOptions } = {},
): Mocks {
  const ai = new FakeAi();
  const findMany = jest.fn().mockResolvedValue(games);
  const create = jest.fn().mockResolvedValue({ id: 1n });

  const prisma = {
    kboGame: { findMany },
    aiContent: { create },
  } as unknown as PrismaService;

  const retry = options.retry ?? { maxAttempts: 1, baseDelayMs: 0 };
  const config = {
    get: (key: keyof AiRetryEnv) =>
      key === 'AI_RETRY_MAX_ATTEMPTS' ? retry.maxAttempts : retry.baseDelayMs,
  } as unknown as ConfigService<Env, true>;

  return {
    worker: new PregameCollectWorker(prisma, ai, config),
    ai,
    findMany,
    create,
  };
}

/** 워커가 `ConfigService` 에서 읽는 칸. 스턴이 이 둘만 안다. */
type AiRetryEnv = {
  AI_RETRY_MAX_ATTEMPTS: number;
  AI_RETRY_BASE_DELAY_MS: number;
};

describe('PregameCollectWorker', () => {
  describe('시각 게이트', () => {
    it('정오 전에는 후보를 조회하지도 AI 를 부르지도 않는다', async () => {
      const { worker, ai, findMany } = createWorker([game(1n, '두산', 'LG')]);

      const result = await worker.runOnce(BEFORE_NOON);

      // 뉴스가 아직 안 떴다. 여기서 받으면 빈약한 내용이 경기당 한 번 규칙으로 굳는다.
      expect(findMany).not.toHaveBeenCalled();
      expect(ai.calls).toHaveLength(0);
      expect(result).toEqual({ collected: 0, failed: 0, empty: 0 });
    });

    it('정오 정각이면 수집한다', async () => {
      const { worker, ai } = createWorker([game(1n, '두산', 'LG')]);

      const result = await worker.runOnce(AT_NOON);

      expect(ai.calls).toHaveLength(1);
      expect(result).toEqual({ collected: 1, failed: 0, empty: 0 });
    });

    it('정오를 지나 부팅해도 그날 몫을 집는다 (부팅 보충 실행)', async () => {
      const { worker, ai } = createWorker([game(1n, '두산', 'LG')]);

      const result = await worker.runOnce(AFTER_NOON);

      expect(ai.calls).toHaveLength(1);
      expect(result).toEqual({ collected: 1, failed: 0, empty: 0 });
    });
  });

  describe('후보 선별', () => {
    it('오늘(KST) · 예정 · 생성 시각 전 · 사전 정보 없음 인 경기만 고른다', async () => {
      const { worker, findMany } = createWorker([]);

      await worker.runOnce(AT_NOON);

      expect(findMany).toHaveBeenCalledTimes(1);
      const where = (
        findMany.mock.calls[0] as [{ where: Record<string, unknown> }]
      )[0].where;

      expect(where.gameDate).toEqual(TODAY_KST);
      expect(where.status).toBe('SCHEDULED');
      // 생성 시각(시작 6시간 전)이 이미 지난 경기는 생성 워커가 그 자리에서 채운다.
      expect(where.startsAt).toEqual({
        gt: new Date('2026-09-11T09:00:00.000Z'),
      });
      // 완료 기준 — 이미 채워진 경기는 애초에 후보가 아니다.
      expect(where.aiContents).toEqual({ none: { type: 'PRE_INFO' } });
    });

    it('후보가 없으면 AI 를 부르지 않는다', async () => {
      const { worker, ai, create } = createWorker([]);

      const result = await worker.runOnce(AT_NOON);

      expect(ai.calls).toHaveLength(0);
      expect(create).not.toHaveBeenCalled();
      expect(result).toEqual({ collected: 0, failed: 0, empty: 0 });
    });
  });

  describe('저장', () => {
    it('원정·홈·경기 ID 를 그대로 넘기고 받은 값을 PRE_INFO 로 저장한다', async () => {
      const { worker, ai, create } = createWorker([game(7n, '두산', 'LG')]);

      await worker.runOnce(AT_NOON);

      // `gameId` 는 이 응답에 안 쓰인다 — AI 가 그 값으로 챗봇 쪽 사전요약 캐시를 채우고,
      // 나중에 챗봇이 같은 문자열로 찾는다 (S15P21A503-719).
      expect(ai.calls).toEqual([
        { awayTeam: '두산', homeTeam: 'LG', gameId: '7' },
      ]);

      const data = (
        create.mock.calls[0] as [{ data: Record<string, unknown> }]
      )[0].data;
      expect(data.type).toBe('PRE_INFO');
      expect(data.gameId).toBe(7n);
      // ⚠️ 파생 칸. 빠뜨리면 0 이 들어가 UNIQUE 가 무의미해진다 (S15P21A503-486).
      expect(data.gameKey).toBe(7n);
      // 한 줄에 두 키를 다 채우면 DB 가 막지 못한다.
      expect(data.eventId).toBeUndefined();
      expect(JSON.parse(data.content as string)).toEqual(brief('두산', 'LG'));
    });
  });

  describe('최근 전적이 빈 응답 (S15P21A503-549)', () => {
    /** `/recent-games` 만 죽은 응답. headToHead 는 `/teamrank` 에서 와서 차 있다. */
    function blankRecentForm(ai: FakeAi): void {
      ai.blankFor('두산', 'recentForm');
      ai.blankFor('LG', 'recentForm');
    }

    it('양 팀 recentForm 이 비면 — headToHead 가 차 있어도 — 저장하지 않고 empty 로 센다', async () => {
      // ⚠️ **이 스펙이 판정 범위를 고정한다.** 티켓 문구대로 전적 네 칸을 AND 로 묶으면
      // headToHead 가 살아 있는 이 응답은 통과해 버리는데, `/recent-games` 만 죽는
      // 것이 가장 흔한 실패 모양이라 정작 막아야 할 경우를 못 막는다.
      const { worker, ai, create } = createWorker([game(7n, '두산', 'LG')]);
      blankRecentForm(ai);

      const result = await worker.runOnce(AT_NOON);

      expect(create).not.toHaveBeenCalled();
      expect(result).toEqual({ collected: 0, failed: 0, empty: 1 });
    });

    it('원정 recentForm 만 비면 저장한다', async () => {
      // 팀마다 호출이 따로라 한쪽만 실패할 수 있다. 버리면 멀쩡한 나머지까지 잃는다.
      const { worker, ai, create } = createWorker([game(7n, '두산', 'LG')]);
      ai.blankFor('두산', 'recentForm');

      const result = await worker.runOnce(AT_NOON);

      expect(create).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ collected: 1, failed: 0, empty: 0 });
    });

    it('headToHead 만 양 팀 다 비면 저장한다', async () => {
      // 그 `null` 은 "맞대결 기록이 없다" 는 사실이라 다음 회차에도 같다. 저장을 미룰
      // 이유가 되는 것은 재시도로 달라질 수 있는 칸뿐이다.
      const { worker, ai, create } = createWorker([game(7n, '두산', 'LG')]);
      ai.blankFor('두산', 'headToHead');
      ai.blankFor('LG', 'headToHead');

      const result = await worker.runOnce(AT_NOON);

      expect(create).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ collected: 1, failed: 0, empty: 0 });
    });

    it('빈 응답을 재시도하지 않는다', async () => {
      // 호출은 성공했다. 원인이 스크래퍼 타임아웃이라 몇 초 뒤도 같은 답일 가능성이
      // 높은데 비용은 AI_PREGAME_TIMEOUT_MS × 재시도 횟수다 — 다음 회차로 미룬다.
      const { worker, ai } = createWorker([game(7n, '두산', 'LG')], {
        retry: { maxAttempts: 3, baseDelayMs: 0 },
      });
      blankRecentForm(ai);

      await worker.runOnce(AT_NOON);

      expect(ai.calls).toHaveLength(1);
    });

    it('storeEmpty 면 비어도 저장한다 — 마지막 기회', async () => {
      // 이벤트 생성 시점에는 다시 올 회차가 없다. 여기서 막으면 최근 전적 두 칸을
      // 아끼려다 순위·상대 전적·뉴스·선발까지 통째로 잃는다.
      const { worker, ai, create } = createWorker([]);
      blankRecentForm(ai);

      const outcome = await worker.collectOne(game(7n, '두산', 'LG'), {
        storeEmpty: true,
      });

      expect(outcome).toBe('stored');
      expect(create).toHaveBeenCalledTimes(1);
    });
  });

  describe('실패 격리', () => {
    it('한 경기가 실패해도 나머지는 저장된다', async () => {
      const { worker, ai, create } = createWorker([
        game(1n, '두산', 'LG'),
        game(2n, 'KIA', '삼성'),
      ]);
      ai.failFor('두산');

      const result = await worker.runOnce(AT_NOON);

      expect(result).toEqual({ collected: 1, failed: 1, empty: 0 });
      // 실패한 경기는 저장하지 않는다 — 다음 실행이 다시 후보로 집는다.
      expect(create).toHaveBeenCalledTimes(1);
      const data = (create.mock.calls[0] as [{ data: { gameId: bigint } }])[0]
        .data;
      expect(data.gameId).toBe(2n);
    });

    it('사이에 낀 실행이 먼저 넣었으면(P2002) 실패로 세지 않는다', async () => {
      const { worker, create } = createWorker([game(1n, '두산', 'LG')]);
      create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('중복', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      const result = await worker.runOnce(AT_NOON);

      // 덮지 않고 넘어간다. 완료 기준 그대로 "이미 채워짐" 이다.
      expect(result).toEqual({ collected: 0, failed: 0, empty: 0 });
    });
  });

  /**
   * 재시도 (S15P21A503-547).
   *
   * 사전 정보는 경기당 AI 호출 한 번이 전부고, 이벤트가 만들어진 뒤에는 이 잡도 생성
   * 워커도 그 경기를 다시 집지 않는다. 재시도가 그 한 방 승부를 막는다.
   */
  describe('재시도', () => {
    const RETRY: AiRetryOptions = { maxAttempts: 3, baseDelayMs: 0 };

    it('일시적 실패 뒤 재시도로 수집된다', async () => {
      const { worker, ai, create } = createWorker([game(1n, '두산', 'LG')], {
        retry: RETRY,
      });
      ai.failTimesFor('두산', 1);

      const result = await worker.runOnce(AT_NOON);

      // 완료 기준 그 자체다 — 502 한 번으로 그 경기의 사전 정보가 영영 비지 않는다.
      expect(ai.calls).toHaveLength(2);
      expect(result).toEqual({ collected: 1, failed: 0, empty: 0 });
      expect(create).toHaveBeenCalledTimes(1);
    });

    it('상한까지 실패하면 저장하지 않는다 — 다음 실행이 다시 후보로 집는다', async () => {
      const { worker, ai, create } = createWorker([game(1n, '두산', 'LG')], {
        retry: RETRY,
      });
      ai.failFor('두산');

      const result = await worker.runOnce(AT_NOON);

      expect(ai.calls).toHaveLength(3);
      expect(create).not.toHaveBeenCalled();
      expect(result).toEqual({ collected: 0, failed: 1, empty: 0 });
    });

    it('재시도 대상이 아닌 예외는 다시 부르지 않는다', async () => {
      const { worker, ai } = createWorker([game(1n, '두산', 'LG')], {
        retry: RETRY,
      });
      ai.fatalFor('두산');

      const result = await worker.runOnce(AT_NOON);

      // `collectOne` 이 모든 예외를 삼키므로 호출 횟수로만 구분된다.
      expect(ai.calls).toHaveLength(1);
      expect(result).toEqual({ collected: 0, failed: 1, empty: 0 });
    });

    it('P2002 은 AI 를 다시 부르지 않는다', async () => {
      const { worker, ai, create } = createWorker([game(1n, '두산', 'LG')], {
        retry: RETRY,
      });
      create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('중복', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      const result = await worker.runOnce(AT_NOON);

      // 재시도가 감싸는 것은 AI 호출뿐이다. 중복은 다시 불러도 중복이다.
      expect(ai.calls).toHaveLength(1);
      expect(result).toEqual({ collected: 0, failed: 0, empty: 0 });
    });
  });
});
