/**
 * @file ResultSummaryCollectWorker
 * @description 어제 끝난 경기의 AI 복기를 받아 ai_contents 에 채우는 처리기.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { KboGameStatus } from '@app/shared';
import { retryAiCall, type AiRetryOptions } from '../../clients/ai/ai-retry';
import {
  AI_PORT,
  AiError,
  type AiPort,
  type ScheduleGame,
} from '../../clients/ai/ai.port';
import {
  RESULT_SUMMARY_TYPE,
  resultSummaryContentSchema,
} from '../../common/ai-content-types';
import type { Env } from '../../common/config/env.schema';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';

/** 한 번 실행한 결과. 스케줄러가 로그를 남길지 판단하는 데 쓴다. */
export interface ResultSummaryCollectResult {
  /** 새로 저장한 경기 수 */
  collected: number;
  /** 만들 수 없어 넘긴 경기 수 (안 끝남 · 점수 없음 · 일정에 없음 · 이미 있음) */
  skipped: number;
  /** AI 호출·저장이 실패한 경기 수 */
  failed: number;
}

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/** 복기를 만들 수 있는 유일한 상태. 일정 응답으로만 판정한다 (머리말 참고). */
const FINISHED: KboGameStatus = 'FINISHED';

/**
 * 경기 결과 요약 수집 처리기 (S15P21A503-494).
 *
 * ## 왜 `kbo_games.status` 를 보지 않는가
 *
 * **그걸로 고르면 대상이 0건이다.** 일정 수집 잡(-490)은 06시에 **그날 날짜만** 받고 지난
 * 날짜를 다시 받지 않는다(`schedule-collect.worker.ts` 의 `kstDateString(now)`). 그래서 저녁에
 * 경기가 끝나도 그 줄은 `SCHEDULED` 로 남고, 아무도 `FINISHED` 로 갱신하지 않는다.
 *
 * 그래서 **후보는 DB 에서 고르고, 종료 여부와 점수는 일정 응답으로 판정한다.**
 *
 * ```
 * 후보   kbo_games   어제(KST) · 이벤트가 붙어 있다 · 그 이벤트에 요약이 없다
 * 판정   GET /api/schedule?date=어제   ← 회차당 한 번
 *        status === FINISHED 이고 점수 두 칸이 다 있는 경기만 만든다
 * ```
 *
 * 끝난 경기가 `SCHEDULED` 로 남는 것 자체는 -490 쪽 구멍이다. **고치지 않기로 확정했다**
 * (S15P21A503-548) — 여기서 고치면 종료 판정이 두 곳으로 갈리는 데다, `status` 를 읽는 곳
 * 넷이 이미 전부 안전하다. 이벤트 생성·사전 정보 워커는 `startsAt` 창이 끝난 경기를 막고,
 * 상세 응답의 `game.status` 는 FE 가 같은 응답의 `startsAt` 으로 대체할 수 있으며, -495 는
 * 우천취소가 당일 저녁에 결정돼 하루 1회 수집으로 적시성을 못 맞추므로 어차피 일정을 다시
 * 읽는다.
 *
 * ## 왜 정산이 아니라 자정인가
 *
 * `betting_events.status` 도 보지 않는다 — **`SETTLED` 가 아니어도 만든다.** 관리자가 결과
 * 확정을 잊거나 늦추면 그 경기는 요약을 영영 못 받는데, 요약은 예측·정산과 무관한 사실
 * 정보라 정산을 기다릴 이유가 없다. 정산 API 경로에 매달지 않는 이유는 따로 있다 — 그 API 는
 * 온체인 전송 접수증만 돌려주는 자리라 수 초짜리 호출을 얹을 수 없다.
 *
 * ## AI 호출만 같은 회차에서 재시도한다 (S15P21A503-546)
 *
 * 원래는 재시도가 없었다(2026-09-11 결정). 한 번 실패한 경기는 요약 없이 남는데, **후보
 * 조건이 "어제 경기" 라 자정이 지나면 영영 후보가 아니어서** 되살릴 경로가 `ai_contents` 에
 * 손으로 INSERT 하는 것뿐이었다.
 *
 * 지금은 `createRecap` 실패를 지수 백오프로 다시 시도한다(`clients/ai/ai-retry.ts`).
 * **늘어나는 것은 실패한 경기의 재호출뿐이다** — 대상이 "어제 하루" 로 고정된다는 전제는
 * 그대로다.
 *
 * ## 일정 호출도 같은 장치로 감싼다 (S15P21A503-545)
 *
 * -546 은 *"일정 호출이 1회로 끝난다"* 는 -494 의 전제를 건드리지 않기로 하고 그 호출을
 * 맨몸으로 두었다. 그런데 🔴 **그게 이 회차의 급소다** — 이 잡의 `fetchSchedule` 은 단순히
 * 종료 여부만 보는 게 아니라 **최종 점수의 유일한 출처다**(`kbo_games` 에 점수 칸이 없다).
 * 한 번 실패하면 후보를 아무리 골라 놓았어도 `createRecap` 을 **한 번도 못 부른다.**
 *
 * 그래서 일정 호출도 같은 `retryAiCall` 로 감싼다. **회차당 1회라는 전제는 유지된다** —
 * 성공하면 여전히 한 번이고, 늘어나는 것은 실패했을 때의 재호출뿐이다. 끝내 실패하면
 * 여전히 회차를 통째로 포기한다 — 그 응답이 없으면 어느 경기도 판정할 수 없기 때문이다.
 *
 * ⚠️ **AI 호출 실패만 재시도 대상이다.** 아직 안 끝난 경기 · 점수 없음 · 일정에 없음은 다시
 * 불러도 같은 답이라 그대로 건너뛴다(`toFinalScores`). 그 경기들에는 여전히 **로그가 유일한
 * 흔적**이고, 건너뛴 이유를 경기 단위로 남기는 것이 그만큼 중요하다.
 *
 * 스케줄러의 부팅 보충 실행은 이것과 별개로 남는다. 후보 조건이 *"요약이 없는 경기"* 라
 * 대상도 호출 횟수도 늘지 않고, 채워진 뒤에는 후보 0건으로 끝나 AI 를 아예 부르지 않는다.
 */
@Injectable()
export class ResultSummaryCollectWorker {
  private readonly logger = new Logger(ResultSummaryCollectWorker.name);

  /** AI 호출 하나의 인내심. 일정·복기 두 호출이 같은 값을 쓴다 (S15P21A503-545). */
  private readonly retry: AiRetryOptions;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(AI_PORT) private readonly ai: AiPort,
    config: ConfigService<Env, true>,
  ) {
    this.retry = {
      maxAttempts: config.get('AI_RETRY_MAX_ATTEMPTS', { infer: true }),
      baseDelayMs: config.get('AI_RETRY_BASE_DELAY_MS', { infer: true }),
    };
  }

  /**
   * 한 번 실행한다.
   *
   * **한 경기의 실패가 나머지를 막지 않는다.** 경기마다 따로 잡고 다음으로 넘어간다.
   * 다만 **일정 호출이 재시도까지 소진하면 회차를 통째로 포기한다** — 그 응답이 없으면
   * 어느 경기도 판정할 수 없어, 경기마다 같은 실패를 반복해 봐야 로그만 늘어난다.
   *
   * @param now 판정 기준 시각. 테스트가 주입한다
   */
  async runOnce(now: Date = new Date()): Promise<ResultSummaryCollectResult> {
    const yesterday = new Date(now.getTime() - ONE_DAY_MS);

    const games = await this.prisma.kboGame.findMany({
      where: {
        // gameDate 는 KST 달력 DATE 라 시각 계산 없이 "어제" 가 정해진다.
        gameDate: kstCalendarDate(yesterday),
        // 이벤트가 붙어 있어야 요약을 매달 자리가 생긴다 (요약은 eventId 로 매달린다).
        bettingEventId: { not: null },
        // 완료 기준 — 이벤트당 하나. ⚠️ kbo_games.aiContents 가 아니다. RESULT_SUMMARY 는
        // gameId 가 아니라 eventId 로 매달리므로 이벤트를 건너 봐야 한다 (S15P21A503-486).
        bettingEvent: { aiContents: { none: { type: RESULT_SUMMARY_TYPE } } },
      },
      orderBy: { startsAt: 'asc' },
      select: {
        id: true,
        gameDate: true,
        awayTeam: true,
        homeTeam: true,
        bettingEventId: true,
      },
    });

    // 휴식일·비시즌이거나 어제 몫이 이미 다 채워졌다. 스크래퍼를 깨울 이유가 없다.
    if (games.length === 0) return { collected: 0, skipped: 0, failed: 0 };

    const date = kstDateString(yesterday);
    // 🔴 이 호출이 최종 점수의 유일한 출처다 (S15P21A503-545). 머리말 참고.
    const schedule = await retryAiCall(
      () => this.ai.fetchSchedule({ date }),
      this.retry,
      (attempt, delayMs, error) =>
        this.logger.debug(
          `경기 일정 조회 재시도 — ${date} ${attempt}회차 실패, ${delayMs}ms 뒤 다시 시도 ` +
            `(${error.message})`,
        ),
    );
    const finals = new Map(
      schedule.games.map((game) => [
        teamKey(game.awayTeam, game.homeTeam),
        game,
      ]),
    );

    let collected = 0;
    let skipped = 0;
    let failed = 0;

    // 순차로 부른다. 한 건이 박스스코어 조회 + LLM 이라 수 초씩 걸리는데, 자정에 하루치가
    // 한꺼번에 몰리므로 병렬로 던지면 AI 서버의 스크래퍼와 LLM 을 동시에 때린다.
    for (const game of games) {
      const final = finals.get(teamKey(game.awayTeam, game.homeTeam));
      const label = `${date} ${game.awayTeam} vs ${game.homeTeam}`;

      const scores = this.toFinalScores(final, label);
      if (scores === null) {
        skipped += 1;
        continue;
      }

      const outcome = await this.collectOne(game, date, scores, label);
      if (outcome === 'stored') collected += 1;
      else if (outcome === 'skipped') skipped += 1;
      else failed += 1;
    }

    return { collected, skipped, failed };
  }

  /**
   * 일정 응답에서 최종 점수를 꺼낸다. 복기를 만들 수 없으면 `null` 이다.
   *
   * 🔴 **점수가 없으면 0 으로 메우지 않는다.** 0:0 짜리 복기가 만들어지면 이벤트당 한 번만
   * 쓰이는 줄에 틀린 내용이 영구 저장된다. **S15P21A503-546 의 재시도가 이것을 구해 주지
   * 않는다** — 재시도는 AI 호출 실패를 다시 부르는 것이고, 저장에 성공한 틀린 줄은 후보
   * 조건에서 빠져 덮어쓸 경로가 없다.
   *
   * 상태와 점수를 **둘 다** 본다. 스크래퍼에서 `완료` 는 점수 유무에서 파생되므로 사실상 같은
   * 조건이지만(`ai.port.ts` 의 `awayScore` 주석), 한쪽이 어긋나는 날 대가가 위와 같다.
   */
  private toFinalScores(
    final: ScheduleGame | undefined,
    label: string,
  ): { awayScore: number; homeScore: number } | null {
    if (final === undefined) {
      // 취소되어 일정에서 빠졌거나, 팀명 표기가 달라 못 찾았다. 후자라면 -490 이 넣은 줄과
      // 같은 응답을 보고 있으므로 일어나기 어렵다 — 그래도 조용히 사라지지는 않게 한다.
      this.logger.warn(`일정에 없는 경기 — ${label} (요약을 만들지 않는다)`);
      return null;
    }

    // `status` 는 `string` 이다 — AI 의 변환표가 3종뿐이라 모르는 값은 한글 원본이 그대로
    // 통과한다. 여기서는 `FINISHED` 하나만 통과시키므로 그 값들이 저절로 걸러진다.
    if (final.status !== FINISHED) {
      this.logger.warn(
        `아직 끝나지 않은 경기 — ${label} status=${final.status} (요약을 만들지 않는다)`,
      );
      return null;
    }

    if (final.awayScore === null || final.homeScore === null) {
      this.logger.warn(
        `점수가 비어 있는 종료 경기 — ${label} (요약을 만들지 않는다)`,
      );
      return null;
    }

    return { awayScore: final.awayScore, homeScore: final.homeScore };
  }

  /**
   * 한 경기의 복기를 받아 저장한다.
   *
   * @returns `stored` 저장함 · `skipped` 사이에 낀 실행이 이미 넣음 · `failed` 실패
   */
  private async collectOne(
    game: {
      gameDate: Date;
      awayTeam: string;
      homeTeam: string;
      bettingEventId: bigint | null;
    },
    date: string,
    scores: { awayScore: number; homeScore: number },
    label: string,
  ): Promise<'stored' | 'skipped' | 'failed'> {
    // 후보 조건(`bettingEventId: { not: null }`)이 이미 보장하지만 타입은 그걸 모른다.
    const eventId = game.bettingEventId;
    if (eventId === null) return 'failed';

    try {
      // ⚠️ 재시도가 감싸는 것은 **AI 호출 하나뿐이다.** 아래의 zod 검증과 INSERT 는 다시
      // 해도 결과가 같고(형식 불일치 · P2002), 여기 묶으면 그것들까지 세 번씩 돈다.
      const recap = await retryAiCall(
        () =>
          this.ai.createRecap({
            gameDate: date,
            awayTeam: game.awayTeam,
            homeTeam: game.homeTeam,
            ...scores,
          }),
        this.retry,
        (attempt, delayMs, error) =>
          // 끝내 실패한 경기만 warn 으로 남긴다 (완료 기준). 넘긴 실패는 debug 다.
          this.logger.debug(
            `경기 복기 재시도 — ${label} ${attempt}회차 실패, ${delayMs}ms 뒤 다시 시도 ` +
              `(${error.message})`,
          ),
      );

      // 어댑터가 이미 검증한 값이라 형식이 어긋날 리 없지만, **읽는 쪽이 파싱에 실패하면
      // 500 이 나고 그 줄은 고칠 기회가 없다** (S15P21A503-492 의 `getResultSummary`).
      // 저장 직전에 읽는 쪽과 같은 스키마로 한 번 더 막는다.
      const content = resultSummaryContentSchema.parse(recap);

      await this.prisma.aiContent.create({
        data: {
          type: RESULT_SUMMARY_TYPE,
          eventId,
          // ⚠️ 파생 칸이라 애플리케이션이 채운다. 빠뜨리면 기본값 0 이 들어가
          // UNIQUE(type, eventKey, gameKey) 가 무의미해진다 (S15P21A503-486).
          eventKey: eventId,
          // gameId 는 채우지 않는다 — 한 줄에 두 키를 다 채우면 DB 가 막지 못한다.
          content: JSON.stringify(content),
        },
      });

      return 'stored';
    } catch (error) {
      // 사이에 낀 동시 실행이 먼저 넣었다. 완료 기준 그대로 "이벤트당 한 번" 이므로
      // 덮지 않고 넘어간다 — 실패가 아니다.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return 'skipped';
      }

      // 재시도를 소진했거나(AiError) 재시도 대상이 아닌 실패다. 이 줄이 그 경기에 요약이
      // 없는 유일한 흔적이 된다.
      this.logger.warn(
        `경기 복기 생성 실패 — eventId=${eventId.toString()} ${label} ` +
          (error instanceof AiError ? error.message : String(error)),
      );
      return 'failed';
    }
  }
}

/** 일정 응답과 DB 줄을 맞추는 키. 팀명은 양쪽 다 스크래퍼 원본 그대로라 변환이 없다. */
function teamKey(awayTeam: string, homeTeam: string): string {
  return `${awayTeam}|${homeTeam}`;
}

/** KST 달력 날짜를 `@db.Date` 비교용 UTC 자정 값으로 만든다. */
function kstCalendarDate(at: Date): Date {
  const shifted = new Date(at.getTime() + KST_OFFSET_MS);
  return new Date(
    Date.UTC(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth(),
      shifted.getUTCDate(),
    ),
  );
}

/** KST 달력 날짜를 `YYYY-MM-DD` 로. AI 의 `date` 파라미터와 복기 요청이 이걸 공유한다. */
function kstDateString(at: Date): string {
  return new Date(at.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}
