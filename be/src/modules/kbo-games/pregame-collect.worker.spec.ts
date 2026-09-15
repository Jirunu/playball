import {
  AiError,
  type AiPort,
  type DailySchedule,
  type FetchPregameBriefParams,
  type PregameBrief,
} from '../../clients/ai/ai.port';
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

  failFor(awayTeam: string): void {
    this.failOn.add(awayTeam);
  }

  /** 수집 잡은 챗봇을 부르지 않는다. 불리면 그 자체가 버그라 던진다. */
  askQuestion(): Promise<never> {
    return Promise.reject(
      new Error('수집 잡이 askQuestion 을 부를 이유가 없다'),
    );
  }

  fetchPregameBrief(params: FetchPregameBriefParams): Promise<PregameBrief> {
    this.calls.push(params);

    if (this.failOn.has(params.awayTeam)) {
      return Promise.reject(
        new AiError('AI 사전 정보 조회 실패 — HTTP 502 팀 순위 조회 실패'),
      );
    }

    return Promise.resolve(brief(params.awayTeam, params.homeTeam));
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

function createWorker(games: ReturnType<typeof game>[]): Mocks {
  const ai = new FakeAi();
  const findMany = jest.fn().mockResolvedValue(games);
  const create = jest.fn().mockResolvedValue({ id: 1n });

  const prisma = {
    kboGame: { findMany },
    aiContent: { create },
  } as unknown as PrismaService;

  return {
    worker: new PregameCollectWorker(prisma, ai),
    ai,
    findMany,
    create,
  };
}

describe('PregameCollectWorker', () => {
  describe('시각 게이트', () => {
    it('정오 전에는 후보를 조회하지도 AI 를 부르지도 않는다', async () => {
      const { worker, ai, findMany } = createWorker([game(1n, '두산', 'LG')]);

      const result = await worker.runOnce(BEFORE_NOON);

      // 뉴스가 아직 안 떴다. 여기서 받으면 빈약한 내용이 경기당 한 번 규칙으로 굳는다.
      expect(findMany).not.toHaveBeenCalled();
      expect(ai.calls).toHaveLength(0);
      expect(result).toEqual({ collected: 0, failed: 0 });
    });

    it('정오 정각이면 수집한다', async () => {
      const { worker, ai } = createWorker([game(1n, '두산', 'LG')]);

      const result = await worker.runOnce(AT_NOON);

      expect(ai.calls).toHaveLength(1);
      expect(result).toEqual({ collected: 1, failed: 0 });
    });

    it('정오를 지나 부팅해도 그날 몫을 집는다 (부팅 보충 실행)', async () => {
      const { worker, ai } = createWorker([game(1n, '두산', 'LG')]);

      const result = await worker.runOnce(AFTER_NOON);

      expect(ai.calls).toHaveLength(1);
      expect(result).toEqual({ collected: 1, failed: 0 });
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
      expect(result).toEqual({ collected: 0, failed: 0 });
    });
  });

  describe('저장', () => {
    it('원정·홈을 그대로 넘기고 받은 값을 PRE_INFO 로 저장한다', async () => {
      const { worker, ai, create } = createWorker([game(7n, '두산', 'LG')]);

      await worker.runOnce(AT_NOON);

      expect(ai.calls).toEqual([{ awayTeam: '두산', homeTeam: 'LG' }]);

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

  describe('실패 격리', () => {
    it('한 경기가 실패해도 나머지는 저장된다', async () => {
      const { worker, ai, create } = createWorker([
        game(1n, '두산', 'LG'),
        game(2n, 'KIA', '삼성'),
      ]);
      ai.failFor('두산');

      const result = await worker.runOnce(AT_NOON);

      expect(result).toEqual({ collected: 1, failed: 1 });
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
      expect(result).toEqual({ collected: 0, failed: 0 });
    });
  });
});
