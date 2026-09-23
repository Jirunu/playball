import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AiRetryOptions } from '../../clients/ai/ai-retry';
import {
  AiError,
  type AiPort,
  type DailySchedule,
  type FetchScheduleParams,
  type PregameBrief,
  type ScheduleGame,
} from '../../clients/ai/ai.port';
import type { Env } from '../../common/config/env.schema';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ScheduleCollectWorker } from './schedule-collect.worker';

/**
 * 경기 일정 수집 처리기 (S15P21A503-490).
 *
 * ## 이 스펙이 지키는 것
 *
 * 완료 기준은 둘이다 — *"같은 날 여러 번 실행해도 중복되지 않는다"* 와 *"취소된 경기가
 * 상태로 구분된다"*. 앞의 것은 절반을 DB 의 `@@unique` 가 지키므로 여기서는 **매번 같은
 * 유니크 키로 upsert 하는지**를 본다 (실제 행이 하나인지는 실 DB 가 있어야 보인다).
 *
 * 그리고 **AI 를 못 믿는 두 자리**가 여기의 핵심이다.
 *
 * 1. `KBO_GAME_STATUSES` 밖의 상태값이 저장되지 않는가 — 새면 -491 이 그 경기를 영영
 *    못 본다. DB 는 `VARCHAR(20)` 이라 안 막아 준다
 * 2. `startsAt: null` 이 `NOT NULL` 컬럼에 닿지 않는가 — 대신 **이미 있는 줄이면 상태만
 *    갱신**되는가. 이벤트가 붙은 경기가 취소되는 경로다
 */

/** KST 2026-09-11 06:00 정각 */
const AT_SIX = new Date('2026-09-10T21:00:00.000Z');
/** KST 05:59 — 게이트가 막아야 한다 */
const BEFORE_SIX = new Date('2026-09-10T20:59:00.000Z');
/** KST 15:00 — 06시에 서버가 꺼져 있다 늦게 뜬 경우 */
const AFTER_SIX = new Date('2026-09-11T06:00:00.000Z');

/** 위 시각들의 KST 달력 날짜 */
const TODAY = '2026-09-11';
/** `@db.Date` 비교·저장용 UTC 자정 값 */
const TODAY_DATE = new Date('2026-09-11T00:00:00.000Z');

/** 수동 수집(S15P21A503-863)이 고를 수 있는 오늘 아닌 날짜 */
const TOMORROW = '2026-09-12';
const TOMORROW_DATE = new Date('2026-09-12T00:00:00.000Z');

const SIX_THIRTY_PM = new Date('2026-09-11T09:30:00.000Z');

function scheduled(
  awayTeam: string,
  homeTeam: string,
  startsAt: Date | null = SIX_THIRTY_PM,
  stadium: string | null = '잠실야구장',
): ScheduleGame {
  // 점수 두 칸은 이 잡이 보지 않는 값이다 (S15P21A503-494 가 포트에 올렸다).
  return {
    awayTeam,
    homeTeam,
    startsAt,
    status: 'SCHEDULED',
    awayScore: null,
    homeScore: null,
    stadium,
  };
}

/** 시작 시각이 없는 경기 (취소·시각 미정). `updateMany` 경로로 간다. */
function withoutStartsAt(status: string): ScheduleGame {
  return {
    awayTeam: '두산',
    homeTeam: 'LG',
    startsAt: null,
    status,
    awayScore: null,
    homeScore: null,
    stadium: '잠실야구장',
  };
}

/** 포트의 테스트 더블. 어댑터 구현체는 `ports-only-no-adapter-import` 가 막는다. */
class FakeAi implements AiPort {
  readonly calls: FetchScheduleParams[] = [];
  private games: ScheduleGame[] = [];
  private failure: AiError | null = null;
  /** 남은 실패 횟수. `null` 이면 무한(= `fails()` 의 기존 동작) */
  private failuresLeft: number | null = null;
  /** 재시도 대상이 아닌 예외 (S15P21A503-545) */
  private fatal: Error | null = null;

  returns(games: ScheduleGame[]): void {
    this.games = games;
  }

  fails(): void {
    this.failure = new AiError(
      'AI 경기 일정 조회 실패 — HTTP 502 스크래퍼 실패',
    );
  }

  /** 처음 `times` 번만 실패하고 그 뒤에는 성공한다 (S15P21A503-545). */
  failsTimes(times: number): void {
    this.fails();
    this.failuresLeft = times;
  }

  /** `AiError` 가 아닌 예외를 던진다 — `retryAiCall` 이 재시도하지 않아야 한다. */
  failsFatally(): void {
    this.fatal = new TypeError('재시도 대상이 아닌 실패');
  }

  fetchSchedule(params: FetchScheduleParams): Promise<DailySchedule> {
    this.calls.push(params);

    if (this.fatal) return Promise.reject(this.fatal);

    if (this.failure) {
      if (this.failuresLeft === null) return Promise.reject(this.failure);
      if (this.failuresLeft > 0) {
        this.failuresLeft -= 1;
        return Promise.reject(this.failure);
      }
    }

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

type Mocks = {
  worker: ScheduleCollectWorker;
  ai: FakeAi;
  upsert: jest.Mock;
  updateMany: jest.Mock;
  warn: jest.SpyInstance;
};

/**
 * @param options.updatedRows `updateMany` 가 돌려줄 `count`
 * @param options.retry 재시도 설정. **기본값은 재시도 없음** — S15P21A503-545 이전
 *   동작이다. 간격을 0 으로 두어 가짜 타이머 없이 돌린다 (간격 자체는 `ai-retry.spec.ts` 가 본다)
 */
function createWorker(
  options: { updatedRows?: number; retry?: AiRetryOptions } = {},
): Mocks {
  const ai = new FakeAi();
  const upsert = jest.fn().mockResolvedValue({ id: 1n });
  const updateMany = jest
    .fn()
    .mockResolvedValue({ count: options.updatedRows ?? 0 });

  const prisma = {
    kboGame: { upsert, updateMany },
  } as unknown as PrismaService;

  const retry = options.retry ?? { maxAttempts: 1, baseDelayMs: 0 };
  const config = {
    get: (key: keyof AiRetryEnv) =>
      key === 'AI_RETRY_MAX_ATTEMPTS' ? retry.maxAttempts : retry.baseDelayMs,
  } as unknown as ConfigService<Env, true>;

  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

  return {
    worker: new ScheduleCollectWorker(prisma, ai, config),
    ai,
    upsert,
    updateMany,
    warn,
  };
}

/** 워커가 `ConfigService` 에서 읽는 칸. 스턴이 이 둘만 안다. */
type AiRetryEnv = {
  AI_RETRY_MAX_ATTEMPTS: number;
  AI_RETRY_BASE_DELAY_MS: number;
};

interface UpsertArg {
  where: unknown;
  create: Record<string, unknown>;
  update: Record<string, unknown>;
}

/** `upsert` 호출의 인자를 꺼낸다. */
function upsertArg(upsert: jest.Mock, index = 0): UpsertArg {
  return (upsert.mock.calls[index] as [UpsertArg])[0];
}

describe('ScheduleCollectWorker', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('시각 게이트', () => {
    it('06시 전에는 AI 를 부르지 않는다', async () => {
      const { worker, ai, upsert } = createWorker();
      ai.returns([scheduled('두산', 'LG')]);

      const result = await worker.runOnce(BEFORE_SIX);

      expect(ai.calls).toHaveLength(0);
      expect(upsert).not.toHaveBeenCalled();
      expect(result).toEqual({ saved: 0, skipped: 0 });
    });

    it('06시 정각이면 오늘(KST) 일정을 부른다', async () => {
      const { worker, ai } = createWorker();
      ai.returns([scheduled('두산', 'LG')]);

      const result = await worker.runOnce(AT_SIX);

      expect(ai.calls).toEqual([{ date: TODAY }]);
      expect(result).toEqual({ saved: 1, skipped: 0 });
    });

    it('06시를 지나 부팅해도 그날 몫을 집는다 (부팅 보충 실행)', async () => {
      const { worker, ai } = createWorker();
      ai.returns([scheduled('두산', 'LG')]);

      const result = await worker.runOnce(AFTER_SIX);

      // 같은 KST 날짜다 — UTC 로는 하루가 넘어가지만 KST 로는 아직 9/11 이다.
      expect(ai.calls).toEqual([{ date: TODAY }]);
      expect(result).toEqual({ saved: 1, skipped: 0 });
    });
  });

  describe('저장', () => {
    it('유니크 키로 upsert 하고 갱신은 startsAt·status·stadium 만 건드린다', async () => {
      const { worker, ai, upsert } = createWorker();
      ai.returns([scheduled('두산', 'LG')]);

      await worker.runOnce(AT_SIX);

      const arg = upsertArg(upsert);
      expect(arg.where).toEqual({
        gameDate_awayTeam_homeTeam: {
          gameDate: TODAY_DATE,
          awayTeam: '두산',
          homeTeam: 'LG',
        },
      });
      expect(arg.create).toEqual({
        gameDate: TODAY_DATE,
        startsAt: SIX_THIRTY_PM,
        awayTeam: '두산',
        homeTeam: 'LG',
        status: 'SCHEDULED',
        stadium: '잠실야구장',
      });
      // bettingEventId 는 인덱서 소유다. 여기서 덮으면 이미 만들어진 이벤트와의 연결이 끊긴다.
      expect(arg.update).toEqual({
        startsAt: SIX_THIRTY_PM,
        status: 'SCHEDULED',
        stadium: '잠실야구장',
      });
    });

    it('같은 날 두 번 실행해도 같은 키를 가리킨다 (완료 기준 — 중복 없음)', async () => {
      const { worker, ai, upsert } = createWorker();
      ai.returns([scheduled('두산', 'LG')]);

      await worker.runOnce(AT_SIX);
      await worker.runOnce(AFTER_SIX);

      expect(upsert).toHaveBeenCalledTimes(2);
      // 시각이 달라도 gameDate 가 KST 달력 날짜라 키가 같다 — @@unique 가 두 번째를 UPDATE 로 만든다.
      expect(upsertArg(upsert, 0).where).toEqual(upsertArg(upsert, 1).where);
    });

    it('취소된 경기가 CANCELLED 로 저장된다 (완료 기준 — 상태 구분)', async () => {
      const { worker, ai, upsert } = createWorker();
      ai.returns([
        { ...scheduled('두산', 'LG'), status: 'CANCELLED' },
        { ...scheduled('KIA', '삼성'), status: 'FINISHED' },
      ]);

      const result = await worker.runOnce(AT_SIX);

      expect(upsertArg(upsert, 0).create.status).toBe('CANCELLED');
      expect(upsertArg(upsert, 1).create.status).toBe('FINISHED');
      expect(result).toEqual({ saved: 2, skipped: 0 });
    });

    it('휴식일(games: [])은 실패가 아니다', async () => {
      const { worker, ai, upsert } = createWorker();
      ai.returns([]);

      const result = await worker.runOnce(AT_SIX);

      expect(upsert).not.toHaveBeenCalled();
      expect(result).toEqual({ saved: 0, skipped: 0 });
    });
  });

  describe('모르는 상태값 차단', () => {
    it('KBO_GAME_STATUSES 밖의 값은 저장하지 않고 경고를 남긴다', async () => {
      const { worker, ai, upsert, updateMany, warn } = createWorker();
      // AI 의 변환표는 3종뿐이고 모르는 값은 한글 원본을 그대로 흘려보낸다.
      ai.returns([{ ...scheduled('두산', 'LG'), status: '서스펜디드' }]);

      const result = await worker.runOnce(AT_SIX);

      expect(upsert).not.toHaveBeenCalled();
      expect(updateMany).not.toHaveBeenCalled();
      expect(result).toEqual({ saved: 0, skipped: 1 });
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('모르는 경기 상태'),
      );
    });

    it('한 경기가 걸러져도 나머지는 저장된다', async () => {
      const { worker, ai, upsert } = createWorker();
      ai.returns([
        { ...scheduled('두산', 'LG'), status: '서스펜디드' },
        scheduled('KIA', '삼성'),
      ]);

      const result = await worker.runOnce(AT_SIX);

      expect(upsert).toHaveBeenCalledTimes(1);
      expect(upsertArg(upsert).create.awayTeam).toBe('KIA');
      expect(result).toEqual({ saved: 1, skipped: 1 });
    });
  });

  describe('시작 시각이 없는 경기', () => {
    it('이미 있는 줄이면 상태만 갱신한다 (이벤트가 붙은 경기의 취소)', async () => {
      const { worker, ai, upsert, updateMany } = createWorker({
        updatedRows: 1,
      });
      ai.returns([withoutStartsAt('CANCELLED')]);

      const result = await worker.runOnce(AT_SIX);

      // startsAt 이 NOT NULL 이라 upsert 로는 갈 수 없다.
      expect(upsert).not.toHaveBeenCalled();
      expect(updateMany).toHaveBeenCalledWith({
        where: { gameDate: TODAY_DATE, awayTeam: '두산', homeTeam: 'LG' },
        // 시각은 건드리지 않는다 — 원래 값이 남아야 -495 가 언제 열린 경기였는지 안다.
        data: { status: 'CANCELLED' },
      });
      expect(result).toEqual({ saved: 1, skipped: 0 });
    });

    it('없는 경기면 만들지 않고 경고를 남긴다', async () => {
      const { worker, ai, upsert, warn } = createWorker({ updatedRows: 0 });
      ai.returns([withoutStartsAt('CANCELLED')]);

      const result = await worker.runOnce(AT_SIX);

      expect(upsert).not.toHaveBeenCalled();
      expect(result).toEqual({ saved: 0, skipped: 1 });
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('시작 시각 없는 신규 경기'),
      );
    });
  });

  /**
   * 구장 저장 (S15P21A503-555).
   *
   * 완료 기준 둘이 여기에 걸린다 — *"수집 워커가 채운다"* 와 *"AI 가 필드를 주지 않아도
   * 죽지 않는다"*. 뒤의 것은 어댑터가 `null` 로 눕혀서 오므로 여기서는 **그 `null` 이 기존
   * 값을 지우지 않는지**를 본다. 지우면 AI 가 잠깐 옛 이미지로 돌아간 사이에 이미 채워진
   * 구장이 사라진다.
   */
  describe('구장', () => {
    it('AI 가 준 구장명을 그대로 넣는다', async () => {
      const { worker, ai, upsert } = createWorker();
      ai.returns([scheduled('두산', 'LG', SIX_THIRTY_PM, '한화생명 볼파크')]);

      await worker.runOnce(AT_SIX);

      // 변환표는 AI 에 있다 — BE 는 받은 문자열을 손대지 않는다.
      expect(upsertArg(upsert).create.stadium).toBe('한화생명 볼파크');
      expect(upsertArg(upsert).update.stadium).toBe('한화생명 볼파크');
    });

    it('구장이 없으면 update 에 키를 넣지 않는다 (기존 값을 지우지 않는다)', async () => {
      const { worker, ai, upsert } = createWorker();
      ai.returns([scheduled('두산', 'LG', SIX_THIRTY_PM, null)]);

      await worker.runOnce(AT_SIX);

      // create 는 null 로 만들어도 된다 — 어차피 없던 줄이다.
      expect(upsertArg(upsert).create.stadium).toBeNull();
      // update 는 다르다. 키가 있으면 Prisma 가 null 을 써서 기존 값을 지운다.
      expect(upsertArg(upsert).update).not.toHaveProperty('stadium');
    });

    it('구장이 없어도 경기는 저장된다', async () => {
      const { worker, ai, upsert } = createWorker();
      ai.returns([scheduled('두산', 'LG', SIX_THIRTY_PM, null)]);

      const result = await worker.runOnce(AT_SIX);

      expect(upsert).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ saved: 1, skipped: 0 });
    });
  });

  describe('더블헤더 감지', () => {
    it('한 응답에 같은 팀 조합이 두 번 오면 경고한다', async () => {
      const { worker, ai, warn } = createWorker();
      ai.returns([scheduled('두산', 'LG'), scheduled('두산', 'LG')]);

      await worker.runOnce(AT_SIX);

      // 유니크 키가 2차전으로 1차전을 덮어써 조용히 사라진다 — 로그가 유일한 신호다.
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('같은 팀 조합이 하루에 두 번'),
      );
    });

    it('다른 경기들끼리는 경고하지 않는다', async () => {
      const { worker, ai, warn } = createWorker();
      ai.returns([scheduled('두산', 'LG'), scheduled('KIA', '삼성')]);

      await worker.runOnce(AT_SIX);

      expect(warn).not.toHaveBeenCalled();
    });
  });

  /**
   * 모르는 팀명 (S15P21A503-687).
   *
   * 수집한 팀명은 그대로 이벤트 선택지 라벨이 되고, 그 제목이 온체인 메타데이터
   * 해시의 입력이라 **이벤트가 열린 뒤에는 표기를 고칠 수 없다.**
   *
   * 그런데 여기서 모르는 상태값처럼 **거르면 안 된다** — 팀명 하나 틀렸다고 경기를
   * 버리면 그날 베팅이 안 열린다. 그래서 이 스펙의 핵심은 경고가 남는지보다
   * **경고를 남기고도 저장이 그대로 진행되는가**에 있다.
   */
  describe('모르는 팀명', () => {
    it('KBO_TEAMS 밖의 팀명은 경고를 남기고도 그대로 저장된다', async () => {
      const { worker, ai, upsert, warn } = createWorker();
      // KBO 가 표기를 바꾸면 이런 모양으로 들어온다 — 스크래퍼는 원본을 그대로 준다.
      ai.returns([scheduled('두산', '서울 LG')]);

      const result = await worker.runOnce(AT_SIX);

      expect(warn).toHaveBeenCalledWith(expect.stringContaining('모르는 팀명'));
      // 핵심은 이쪽이다 — 거르면 그날 베팅이 안 열린다.
      expect(upsert).toHaveBeenCalledTimes(1);
      expect(upsertArg(upsert).create.homeTeam).toBe('서울 LG');
      expect(result).toEqual({ saved: 1, skipped: 0 });
    });

    it('원정·홈이 둘 다 모르는 값이면 한 줄에 둘 다 적는다', async () => {
      const { worker, ai, warn } = createWorker();
      ai.returns([scheduled('서울 히어로즈', '인천 SSG')]);

      await worker.runOnce(AT_SIX);

      // 같은 경기에 두 줄이 나는 것보다 한 줄이 읽기 낫다.
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('unknown=서울 히어로즈,인천 SSG'),
      );
    });

    it('알려진 팀명에는 경고하지 않는다', async () => {
      const { worker, ai, warn } = createWorker();
      // 축약명이 열쇠다 (ADR-0013). 정식명으로 비교했다면 여기서 전부 경고가 난다.
      ai.returns([scheduled('두산', 'LG'), scheduled('KIA', '삼성')]);

      await worker.runOnce(AT_SIX);

      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe('AI 실패', () => {
    it('예외를 삼키지 않고 스케줄러로 올려 보낸다', async () => {
      const { worker, ai, upsert } = createWorker();
      ai.fails();

      // 하루 한 번뿐인 호출이라 격리할 나머지가 없다 — 스케줄러의 catch 가 로그를 남긴다.
      await expect(worker.runOnce(AT_SIX)).rejects.toThrow(AiError);
      expect(upsert).not.toHaveBeenCalled();
    });
  });

  /**
   * 재시도 (S15P21A503-545).
   *
   * 이 잡의 실패는 **그날 베팅이 하나도 안 열리는 것**으로 끝난다 — `kbo_games` 에
   * 줄이 없으면 이벤트 생성 워커(-491)의 후보가 0건이다. 재시도가 그 경로를 막는다.
   */
  describe('재시도', () => {
    const RETRY: AiRetryOptions = { maxAttempts: 3, baseDelayMs: 0 };

    it('1회 실패 뒤 복구하면 그날 일정을 수집한다', async () => {
      const { worker, ai, upsert } = createWorker({ retry: RETRY });
      ai.failsTimes(1);
      ai.returns([scheduled('두산', 'LG')]);

      // 완료 기준 그 자체다 — 일시적 실패 뒤 재시도로 그날 일정이 수집된다.
      const result = await worker.runOnce(AT_SIX);

      expect(ai.calls).toHaveLength(2);
      expect(result).toEqual({ saved: 1, skipped: 0 });
      expect(upsert).toHaveBeenCalledTimes(1);
    });

    it('소진하면 여전히 스케줄러로 올려 보낸다', async () => {
      const { worker, ai, upsert } = createWorker({ retry: RETRY });
      ai.fails();

      // 바뀐 것은 *몇 번 만에 포기하는가* 뿐이다. -490 의 "예외를 삼키지 않는다" 는 그대로다.
      await expect(worker.runOnce(AT_SIX)).rejects.toThrow(AiError);
      expect(ai.calls).toHaveLength(3);
      expect(upsert).not.toHaveBeenCalled();
    });

    it('재시도 대상이 아닌 예외는 첫 시도에서 그대로 던진다', async () => {
      const { worker, ai } = createWorker({ retry: RETRY });
      ai.failsFatally();

      // `retryAiCall` 의 계약이 이 자리에서도 유지되는가 — 3번 반복되면 원인만 늦게 드러난다.
      await expect(worker.runOnce(AT_SIX)).rejects.toThrow(TypeError);
      expect(ai.calls).toHaveLength(1);
    });

    it('정상 회차는 여전히 한 번만 부른다', async () => {
      const { worker, ai } = createWorker({ retry: RETRY });
      ai.returns([scheduled('두산', 'LG')]);

      const result = await worker.runOnce(AT_SIX);

      // 재시도 장치가 정상 경로를 건드리지 않는다.
      expect(ai.calls).toHaveLength(1);
      expect(result).toEqual({ saved: 1, skipped: 0 });
    });
  });

  /**
   * 수동 수집 입구 (S15P21A503-863).
   *
   * 위의 모든 블록은 `runOnce` 로 들어간다 — **시각 게이트를 지나 오늘을 보는 경로**다.
   * 여기서 보는 것은 갈라 나온 `collectFor` 가 *"게이트 없이, 시킨 날짜를"* 수집하는가다.
   *
   * 🔴 **게이트가 없다는 것을 인자 모양이 증명한다.** `collectFor` 는 `now` 를 받지 않아
   * 시각을 판정할 방법 자체가 없다. 그래서 여기 테스트는 "몇 시에 불렀나" 가 아니라
   * **"시킨 날짜로 갔나"** 를 본다.
   */
  describe('수동 수집 입구 — collectFor', () => {
    it('시킨 날짜로 AI 를 부르고 그 날짜로 저장한다', async () => {
      const { worker, ai, upsert } = createWorker();
      ai.returns([scheduled('두산', 'LG')]);

      const result = await worker.collectFor(TOMORROW_DATE);

      // 오늘이 아니다 — `runOnce` 였다면 나올 수 없는 날짜다.
      expect(ai.calls).toEqual([{ date: TOMORROW }]);
      expect(upsertArg(upsert).create).toMatchObject({
        gameDate: TOMORROW_DATE,
      });
      expect(result).toEqual({ saved: 1, skipped: 0 });
    });

    it('미래 날짜에 상한이 없다 — 막는 것은 -862 의 판정이지 이 잡이 아니다', async () => {
      const { worker, ai } = createWorker();
      ai.returns([scheduled('두산', 'LG'), scheduled('KIA', '한화')]);

      // 되돌릴 수 없는 것이 없어서 열어 둔다. 이벤트 생성 쪽 상한(TOO_EARLY)과 다른 판단이다.
      const result = await worker.collectFor(
        new Date('2026-12-25T00:00:00.000Z'),
      );

      expect(ai.calls).toEqual([{ date: '2026-12-25' }]);
      expect(result).toEqual({ saved: 2, skipped: 0 });
    });

    it('재시도가 수동 경로에도 걸린다 — 자동 경로와 같은 코드다', async () => {
      const { worker, ai } = createWorker({
        retry: { maxAttempts: 3, baseDelayMs: 0 },
      });
      ai.failsTimes(1);
      ai.returns([scheduled('두산', 'LG')]);

      const result = await worker.collectFor(TODAY_DATE);

      expect(ai.calls).toHaveLength(2);
      expect(result).toEqual({ saved: 1, skipped: 0 });
    });

    it('소진하면 그대로 던진다 — 502 번역은 서비스가 한다', async () => {
      const { worker, ai } = createWorker({
        retry: { maxAttempts: 3, baseDelayMs: 0 },
      });
      ai.fails();

      // 여기서 삼키면 관리자는 "수집했다" 는 200 을 받고 빈 테이블을 본다.
      await expect(worker.collectFor(TODAY_DATE)).rejects.toThrow(AiError);
    });

    it('건너뛴 경기도 그대로 센다 — 저장 규칙이 자동 경로와 같다', async () => {
      const { worker, ai } = createWorker();
      ai.returns([scheduled('두산', 'LG'), scheduled('KIA', '한화', null)]);

      const result = await worker.collectFor(TOMORROW_DATE);

      // 시작 시각 없는 신규 경기는 저장하지 않는다 — 수동 경로라고 봐주지 않는다.
      expect(result).toEqual({ saved: 1, skipped: 1 });
    });
  });
});
