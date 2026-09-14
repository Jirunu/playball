import { Logger } from '@nestjs/common';
import {
  AiError,
  type AiPort,
  type CreateRecapParams,
  type DailySchedule,
  type FetchScheduleParams,
  type GameRecap,
  type ScheduleGame,
} from '../../clients/ai/ai.port';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import { ResultSummaryCollectWorker } from './result-summary-collect.worker';

/**
 * 경기 결과 요약 수집 처리기 (S15P21A503-494).
 *
 * ## 이 스펙이 지키는 것
 *
 * 완료 기준은 셋이다 — *"자정 실행 한 번에 어제 끝난 경기가 일괄 처리된다"*,
 * *"이벤트당 요약은 한 번만 생성된다"*, *"실패한 경기는 저장하지 않고 로그만 남긴다"*.
 *
 * 그중 **제일 비싼 실수는 "만들면 안 되는 경기에 만드는 것"** 이다. 이 잡은 재시도하지 않고
 * 줄은 이벤트당 한 번 쓰이고 끝나서, **틀린 요약이 들어가면 고칠 경로가 없다.** 그래서
 * 판정 분기 넷(안 끝남 · 점수 없음 · 일정에 없음 · 이미 있음)을 전부 본다.
 *
 * 후보 조건도 본다 — `kbo_games.status` 를 보면 대상이 0건이 되고(§ 워커 머리말),
 * 요약 존재 확인을 `gameId` 축으로 하면 **매번 전부 다시 만든다.**
 */

/** KST 2026-09-11 00:00 정각 — cron 이 발화하는 시각 */
const AT_MIDNIGHT = new Date('2026-09-10T15:00:00.000Z');
/** KST 2026-09-11 14:00 — 자정에 서버가 꺼져 있다 낮에 뜬 경우 (부팅 보충 실행) */
const AT_AFTERNOON = new Date('2026-09-11T05:00:00.000Z');

/** 위 두 시각 기준의 "어제" */
const YESTERDAY = '2026-09-10';
/** `@db.Date` 비교용 UTC 자정 값 */
const YESTERDAY_DATE = new Date('2026-09-10T00:00:00.000Z');

function finished(
  awayTeam: string,
  homeTeam: string,
  awayScore: number | null = 5,
  homeScore: number | null = 2,
): ScheduleGame {
  return {
    awayTeam,
    homeTeam,
    startsAt: new Date('2026-09-10T09:30:00.000Z'),
    status: 'FINISHED',
    awayScore,
    homeScore,
    // 이 잡은 구장을 보지 않는다 (S15P21A503-555 가 포트에 올렸다). 포트를 만족시키는 값.
    stadium: '잠실야구장',
  };
}

/** 이벤트가 붙은 어제 경기 한 줄. 워커의 `select` 와 같은 칸만 담는다. */
function candidate(id: bigint, awayTeam: string, homeTeam: string) {
  return {
    id,
    gameDate: YESTERDAY_DATE,
    awayTeam,
    homeTeam,
    bettingEventId: id * 10n,
  };
}

/** 포트의 테스트 더블. 어댑터 구현체는 `ports-only-no-adapter-import` 가 막는다. */
class FakeAi implements AiPort {
  readonly scheduleCalls: FetchScheduleParams[] = [];
  readonly recapCalls: CreateRecapParams[] = [];
  private games: ScheduleGame[] = [];
  private scheduleFailure: AiError | null = null;
  private recapFailOn = new Set<string>();

  returns(games: ScheduleGame[]): void {
    this.games = games;
  }

  failsSchedule(): void {
    this.scheduleFailure = new AiError(
      'AI 경기 일정 호출 실패 — HTTP 502 스크래퍼 실패',
    );
  }

  failsRecapFor(awayTeam: string): void {
    this.recapFailOn.add(awayTeam);
  }

  fetchSchedule(params: FetchScheduleParams): Promise<DailySchedule> {
    this.scheduleCalls.push(params);

    if (this.scheduleFailure) return Promise.reject(this.scheduleFailure);

    return Promise.resolve({ date: params.date, games: this.games });
  }

  createRecap(params: CreateRecapParams): Promise<GameRecap> {
    this.recapCalls.push(params);

    if (this.recapFailOn.has(params.awayTeam)) {
      // AI 가 스크래퍼의 실패 안내 문구를 502 로 바꿔 준 경우 (S15P21A503-499).
      return Promise.reject(
        new AiError(
          'AI 경기 복기 호출 실패 — HTTP 502 요약 생성에 실패했습니다',
        ),
      );
    }

    return Promise.resolve({
      summary: `${params.awayTeam} ${params.awayScore} : ${params.homeScore} ${params.homeTeam} 복기`,
    });
  }

  fetchPregameBrief(): Promise<never> {
    return Promise.reject(
      new Error('결과 요약 잡이 fetchPregameBrief 를 부를 이유가 없다'),
    );
  }

  askQuestion(): Promise<never> {
    return Promise.reject(
      new Error('결과 요약 잡이 askQuestion 을 부를 이유가 없다'),
    );
  }
}

type Mocks = {
  worker: ResultSummaryCollectWorker;
  ai: FakeAi;
  findMany: jest.Mock;
  create: jest.Mock;
};

function createWorker(games: ReturnType<typeof candidate>[]): Mocks {
  const ai = new FakeAi();
  const findMany = jest.fn().mockResolvedValue(games);
  const create = jest.fn().mockResolvedValue({ id: 1n });

  const prisma = {
    kboGame: { findMany },
    aiContent: { create },
  } as unknown as PrismaService;

  return {
    worker: new ResultSummaryCollectWorker(prisma, ai),
    ai,
    findMany,
    create,
  };
}

/** 실패 경로가 로그만 남기는지 보려면 경고를 세어야 한다. 출력은 막는다. */
function spyWarn(): jest.SpyInstance {
  return jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('ResultSummaryCollectWorker', () => {
  describe('후보 선별', () => {
    it('어제(KST) · 이벤트 연결됨 · 요약 없음 인 경기만 고른다', async () => {
      const { worker, findMany } = createWorker([]);

      await worker.runOnce(AT_MIDNIGHT);

      expect(findMany).toHaveBeenCalledTimes(1);
      const where = (
        findMany.mock.calls[0] as [{ where: Record<string, unknown> }]
      )[0].where;

      expect(where.gameDate).toEqual(YESTERDAY_DATE);
      expect(where.bettingEventId).toEqual({ not: null });
      // 🔴 kbo_games.aiContents 가 아니다. RESULT_SUMMARY 는 gameId 가 아니라 eventId 로
      //    매달리므로 이벤트를 건너 봐야 한다 — 축을 틀리면 매 회차가 전부 다시 만든다.
      expect(where.bettingEvent).toEqual({
        aiContents: { none: { type: 'RESULT_SUMMARY' } },
      });
      // 🔴 status 조건이 없어야 한다. 일정 수집이 지난 날짜를 다시 받지 않아 끝난 경기도
      //    DB 에는 SCHEDULED 로 남는다 — 걸면 대상이 0건이 된다.
      expect(where.status).toBeUndefined();
    });

    it('후보가 없으면 AI 를 부르지 않는다', async () => {
      const { worker, ai } = createWorker([]);

      // 휴식일·비시즌이거나 어제 몫이 이미 다 채워졌다. 스크래퍼를 깨울 이유가 없다.
      const result = await worker.runOnce(AT_MIDNIGHT);

      expect(ai.scheduleCalls).toHaveLength(0);
      expect(result).toEqual({ collected: 0, skipped: 0, failed: 0 });
    });

    it('자정을 지나 부팅해도 같은 "어제" 를 집는다 (부팅 보충 실행)', async () => {
      const { worker, ai, findMany } = createWorker([
        candidate(1n, 'SSG', '두산'),
      ]);
      ai.returns([finished('SSG', '두산')]);

      const result = await worker.runOnce(AT_AFTERNOON);

      // 대상이 "어제" 라 언제 불러도 이미 끝난 날이다 — 그래서 시각 게이트가 없다.
      const where = (
        findMany.mock.calls[0] as [{ where: Record<string, unknown> }]
      )[0].where;
      expect(where.gameDate).toEqual(YESTERDAY_DATE);
      expect(ai.scheduleCalls).toEqual([{ date: YESTERDAY }]);
      expect(result.collected).toBe(1);
    });
  });

  describe('종료 판정', () => {
    it('일정을 회차당 한 번만 부른다', async () => {
      const { worker, ai } = createWorker([
        candidate(1n, 'SSG', '두산'),
        candidate(2n, 'KIA', 'LG'),
      ]);
      ai.returns([finished('SSG', '두산'), finished('KIA', 'LG')]);

      await worker.runOnce(AT_MIDNIGHT);

      // 재시도를 뺀 대가로 얻은 것이 이것이다 — 대상이 "어제" 로 고정되어 호출이 1회다.
      expect(ai.scheduleCalls).toEqual([{ date: YESTERDAY }]);
      expect(ai.recapCalls).toHaveLength(2);
    });

    it('아직 끝나지 않은 경기는 만들지 않는다', async () => {
      const warn = spyWarn();
      const { worker, ai, create } = createWorker([
        candidate(1n, 'SSG', '두산'),
      ]);
      ai.returns([{ ...finished('SSG', '두산'), status: 'SCHEDULED' }]);

      const result = await worker.runOnce(AT_MIDNIGHT);

      expect(ai.recapCalls).toHaveLength(0);
      expect(create).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ collected: 0, skipped: 1, failed: 0 });
    });

    it('모르는 상태값(한글 원본)도 만들지 않는다', async () => {
      spyWarn();
      const { worker, ai } = createWorker([candidate(1n, 'SSG', '두산')]);
      // AI 의 변환표는 3종뿐이라 모르는 값은 한글이 그대로 통과한다.
      ai.returns([{ ...finished('SSG', '두산'), status: '서스펜디드' }]);

      const result = await worker.runOnce(AT_MIDNIGHT);

      expect(ai.recapCalls).toHaveLength(0);
      expect(result.skipped).toBe(1);
    });

    it.each([
      ['원정', null, 2],
      ['홈', 5, null],
      ['양쪽', null, null],
    ])(
      '%s 점수가 비면 0 으로 메우지 않고 건너뛴다',
      async (_label, awayScore, homeScore) => {
        const warn = spyWarn();
        const { worker, ai, create } = createWorker([
          candidate(1n, 'SSG', '두산'),
        ]);
        ai.returns([finished('SSG', '두산', awayScore, homeScore)]);

        const result = await worker.runOnce(AT_MIDNIGHT);

        // 🔴 0 으로 메우면 0:0 짜리 복기가 만들어지고, 이벤트당 한 줄이라 고칠 기회가 없다.
        expect(ai.recapCalls).toHaveLength(0);
        expect(create).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(result).toEqual({ collected: 0, skipped: 1, failed: 0 });
      },
    );

    it('일정에 없는 후보는 건너뛴다', async () => {
      const warn = spyWarn();
      const { worker, ai } = createWorker([candidate(1n, 'SSG', '두산')]);
      // 취소되어 일정에서 빠졌거나 팀명 표기가 다르다. 조용히 사라지지는 않게 한다.
      ai.returns([finished('KIA', 'LG')]);

      const result = await worker.runOnce(AT_MIDNIGHT);

      expect(ai.recapCalls).toHaveLength(0);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ collected: 0, skipped: 1, failed: 0 });
    });

    it('일정 호출이 실패하면 회차를 통째로 포기한다', async () => {
      const { worker, ai, create } = createWorker([
        candidate(1n, 'SSG', '두산'),
      ]);
      ai.failsSchedule();

      // 그 응답이 없으면 어느 경기도 판정할 수 없다. 경기마다 같은 실패를 반복할 이유가
      // 없어 스케줄러의 catch 로 올려 보낸다.
      await expect(worker.runOnce(AT_MIDNIGHT)).rejects.toBeInstanceOf(AiError);
      expect(ai.recapCalls).toHaveLength(0);
      expect(create).not.toHaveBeenCalled();
    });
  });

  describe('저장', () => {
    it('eventId 축으로 저장하고 gameId 는 채우지 않는다', async () => {
      const { worker, ai, create } = createWorker([
        candidate(3n, 'SSG', '두산'),
      ]);
      ai.returns([finished('SSG', '두산', 1, 0)]);

      const result = await worker.runOnce(AT_MIDNIGHT);

      expect(ai.recapCalls).toEqual([
        {
          gameDate: YESTERDAY,
          awayTeam: 'SSG',
          homeTeam: '두산',
          awayScore: 1,
          homeScore: 0,
        },
      ]);
      expect(create).toHaveBeenCalledWith({
        data: {
          type: 'RESULT_SUMMARY',
          eventId: 30n,
          // ⚠️ 파생 칸. 빠뜨리면 기본값 0 이 들어가 UNIQUE 가 무의미해진다.
          eventKey: 30n,
          content: JSON.stringify({ summary: 'SSG 1 : 0 두산 복기' }),
        },
      });
      // gameId 를 함께 채우면 한 줄에 두 키가 담겨 DB 가 막지 못한다 (S15P21A503-486).
      const data = (
        create.mock.calls[0] as [{ data: Record<string, unknown> }]
      )[0].data;
      expect(data).not.toHaveProperty('gameId');
      expect(result).toEqual({ collected: 1, skipped: 0, failed: 0 });
    });

    it('사이에 낀 실행이 먼저 넣었으면(P2002) 실패가 아니다', async () => {
      const warn = spyWarn();
      const { worker, ai, create } = createWorker([
        candidate(1n, 'SSG', '두산'),
      ]);
      ai.returns([finished('SSG', '두산')]);
      create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('중복', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      const result = await worker.runOnce(AT_MIDNIGHT);

      // 완료 기준 "이벤트당 한 번" 그대로다. 덮지 않고 넘어가며 로그도 남기지 않는다.
      expect(result).toEqual({ collected: 0, skipped: 1, failed: 0 });
      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe('실패 격리', () => {
    it('한 경기의 502 가 나머지 경기를 막지 않는다', async () => {
      const warn = spyWarn();
      const { worker, ai, create } = createWorker([
        candidate(1n, 'SSG', '두산'),
        candidate(2n, 'KIA', 'LG'),
        candidate(3n, 'NC', '롯데'),
      ]);
      ai.returns([
        finished('SSG', '두산'),
        finished('KIA', 'LG'),
        finished('NC', '롯데'),
      ]);
      ai.failsRecapFor('KIA');

      const result = await worker.runOnce(AT_MIDNIGHT);

      expect(create).toHaveBeenCalledTimes(2);
      expect(result).toEqual({ collected: 2, skipped: 0, failed: 1 });
      // 다시 시도하지 않으므로 이 로그가 그 경기에 요약이 없는 유일한 이유다.
      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('실패한 경기를 저장하지 않는다', async () => {
      spyWarn();
      const { worker, ai, create } = createWorker([
        candidate(1n, 'SSG', '두산'),
      ]);
      ai.returns([finished('SSG', '두산')]);
      ai.failsRecapFor('SSG');

      const result = await worker.runOnce(AT_MIDNIGHT);

      // AI 가 실패 안내 문구를 502 로 바꿔 준다(S15P21A503-499). 저장하면 "요약을 생성할
      // 수 없습니다" 가 화면에 영구히 실려 나간다.
      expect(create).not.toHaveBeenCalled();
      expect(result.failed).toBe(1);
    });
  });
});
