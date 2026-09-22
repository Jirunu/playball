/**
 * @file PregameCollectWorker
 * @description 오늘 경기 중 사전 정보가 없는 것을 AI 서버에서 받아 ai_contents 에 채우는 처리기.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { KboGameStatus } from '@app/shared';
import { Prisma } from '../../generated/prisma/client';
import { retryAiCall, type AiRetryOptions } from '../../clients/ai/ai-retry';
import {
  AI_PORT,
  AiError,
  type AiPort,
  type PregameBrief,
} from '../../clients/ai/ai.port';
import { PRE_INFO_TYPE } from '../../common/ai-content-types';
import type { Env } from '../../common/config/env.schema';
import { PrismaService } from '../../common/prisma/prisma.service';
import { kstCalendarDate, kstHour } from '../../common/time/kst';
import {
  COLLECT_HOUR_KST,
  EVENT_CREATION_LEAD_MS,
} from './kbo-games.constants';

/** 한 번 실행한 결과. 스케줄러가 로그를 남길지 판단하는 데 쓴다. */
export interface PregameCollectResult {
  /** 새로 저장한 경기 수 */
  collected: number;
  /** AI 조회·저장이 실패한 경기 수 */
  failed: number;
  /** 최근 전적이 비어 저장하지 않은 경기 수 (S15P21A503-549) */
  empty: number;
}

/**
 * 최근 전적을 양 팀 다 못 가져왔는가 (S15P21A503-549).
 *
 * **`headToHead` 는 보지 않는다.** 그 칸은 AI 가 `/teamrank` 응답 안에서 꺼내므로
 * `/recent-games` 가 죽어도 멀쩡하고, `null` 이어도 "맞대결 기록이 없다" 는 **사실**이라
 * 다음 회차에 다시 받아도 같다. 저장을 미룰 이유가 되는 것은 **재시도로 달라질 수 있는
 * 칸뿐**이다. 네 칸을 묶어 판정하면 정작 `/recent-games` 만 죽은 흔한 경우를 못 막는다.
 *
 * -597 의 네 칸(라인업 · 키플레이어 · 팀 전력비교 · 선발 분석)도 보지 않는다. 그쪽
 * `null` 은 크롤링 실패와 "오늘 경기 미발견 · 선발 미발표" 가 구분되지 않아, 넣으면
 * 멀쩡한 경우까지 저장이 막힌다.
 *
 * 한 팀만 비면 저장한다 — 팀마다 호출이 따로라 한쪽만 실패할 수 있고, 버리면 멀쩡한
 * 나머지까지 잃는다.
 */
function hasNoRecentForm(brief: PregameBrief): boolean {
  return brief.away.recentForm === null && brief.home.recentForm === null;
}

/** 사전 정보를 만들 이유가 있는 유일한 상태. 취소·종료 경기는 대상이 아니다. */
const SCHEDULED: KboGameStatus = 'SCHEDULED';

/**
 * 경기 사전 정보 수집 처리기 (S15P21A503-504).
 *
 * ## 왜 정오인가
 *
 * 주요 뉴스가 정오 무렵에 뜬다. 그 전에 받으면 전날 내용만 남는데, **경기당 한 번만
 * 만들어지므로 그 빈약한 내용이 그대로 굳는다.** 시각 게이트가 이 잡의 존재 이유다.
 *
 * ## 시각 판정이 스케줄러가 아니라 여기 있는 이유
 *
 * 부르는 곳이 둘이다 — cron(매일 정오)과 부팅 보충 실행(아무 때나). cron 만 있으면 게이트가
 * 필요 없지만, 보충 실행은 09시에도 15시에도 일어난다. **"지금 수집해도 되나" 는 부르는
 * 쪽이 누구든 성립해야 하는 전제**라 워커가 판정한다. 저장소의 스케줄러들은 타이머라서 단위
 * 테스트가 없고, 이 판정은 이 티켓에서 제일 틀리기 쉬운 로직이다.
 *
 * ## AI 호출만 같은 회차에서 재시도한다 (S15P21A503-547)
 *
 * 원래는 재시도가 없었다. 🔴 **사전 정보는 경기당 AI 호출 한 번이 전부**라, 정오에 AI 가
 * 불통이면 그날 경기 다수가 사전 정보 없이 열렸다.
 *
 * *"실패한 경기는 저장하지 않으므로 다음 실행이 다시 후보로 집는다"* 는 **이벤트가 만들어지기
 * 전까지만** 참이다. 생성 워커(-491)가 지나가면 그 경기는 `startsAt` 창에서 빠져 이 잡의
 * 후보가 아니고, 생성 워커도 이미 이벤트를 만들었으니 다시 오지 않는다. 즉 실질 기회는
 * **정오 1회 + 생성 시점 1회**뿐이었다.
 *
 * 지금은 `fetchPregameBrief` 실패를 지수 백오프로 다시 시도한다(`clients/ai/ai-retry.ts`).
 * 감싼 자리가 `collectOne` **안**이라 부르는 쪽 둘(정오 잡 · 생성 워커)이 한 번에 덮인다.
 *
 * ⚠️ **생성 워커도 같은 정책을 쓴다.** 그쪽은 5분 cron 이라 한 경기 최악
 * (`AI_PREGAME_TIMEOUT_MS` 140초 × 3 + 백오프 6초 = 426초)이 그 틱을 잡고 다음 틱을 민다.
 * **그대로 두기로 확정했다** — 이벤트는 시작 6시간 전에 만들고 마감은 30분 전이라 5시간
 * 30분이 완충이고, `collectOne` 은 실패를 삼키므로 기다린 끝에 실패해도 이벤트 생성은
 * 이어진다. 경로별로 정책을 나누면 **정작 사전 정보의 마지막 기회에서 재시도를 빼는** 셈이
 * 된다.
 */
@Injectable()
export class PregameCollectWorker {
  private readonly logger = new Logger(PregameCollectWorker.name);

  /** AI 호출 하나의 인내심. 경기마다 같은 값이라 한 번만 읽는다 (S15P21A503-547). */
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
   * 실패한 경기는 저장하지 않으므로 다음 실행이 다시 후보로 집는다.
   *
   * @param now 판정 기준 시각. 테스트가 주입한다
   */
  async runOnce(now: Date = new Date()): Promise<PregameCollectResult> {
    if (kstHour(now) < COLLECT_HOUR_KST) {
      return { collected: 0, failed: 0, empty: 0 };
    }

    const games = await this.prisma.kboGame.findMany({
      where: {
        // gameDate 는 KST 달력 DATE 라 시각 계산 없이 "오늘" 이 정해진다.
        gameDate: kstCalendarDate(now),
        status: SCHEDULED,
        // 생성 시각(시작 6시간 전)이 이미 지난 경기는 생성 워커가 그 자리에서 채운다.
        startsAt: { gt: new Date(now.getTime() + EVENT_CREATION_LEAD_MS) },
        // 완료 기준 — 이미 채워진 경기는 건너뛴다.
        aiContents: { none: { type: PRE_INFO_TYPE } },
      },
      orderBy: { startsAt: 'asc' },
    });

    let collected = 0;
    let failed = 0;
    let empty = 0;

    // 순차로 부른다. 한 건이 수십 초지만 하루 5건 안팎이고, 병렬로 던지면 AI 서버의
    // 뉴스 API 와 LLM 을 동시에 때린다.
    for (const game of games) {
      const outcome = await this.collectOne(game);
      if (outcome === 'stored') collected += 1;
      else if (outcome === 'failed') failed += 1;
      else if (outcome === 'empty') empty += 1;
    }

    return { collected, failed, empty };
  }

  /**
   * 한 경기의 사전 정보를 받아 저장한다.
   *
   * **`private` 이 아니다** — 생성 워커(S15P21A503-491)가 부른다. 티켓이 *"사전 정보가
   * 아직 없으면 먼저 수집한 뒤 만든다"* 고 요구하는데, 정오 수집을 놓친 경기(서버가 내려가
   * 있었거나 일정이 늦게 들어온 경우)가 이벤트만 먼저 생기면 **그 경기는 사전 정보를
   * 영영 못 받는다.** 수집은 경기당 한 번뿐이기 때문이다.
   *
   * 같은 모듈 안이라 depcruise `no-cross-module-import` 와 무관하다.
   *
   * **재시도가 여기 있는 이유도 그것이다** (S15P21A503-547) — 부르는 쪽 둘이 같은 장치를
   * 지나야 한다. 생성 워커 쪽 대기 시간은 클래스 주석에 적었다.
   *
   * @param opts.storeEmpty 최근 전적이 비어도 저장한다. **마지막 기회에서만 켠다**
   *   (S15P21A503-549) — 이벤트 생성 시점에 버리면 그 경기는 다시 올 기회가 없어
   *   사전 정보가 통째로 0 이 된다. 기본값을 "막는다" 로 두는 것은 예외가 한 자리뿐이라
   *   **부르는 쪽이 눈에 보이게 적게** 하려는 것이다.
   * @returns `stored` 저장함 · `skipped` 사이에 낀 실행이 이미 넣음 ·
   *   `empty` 최근 전적이 비어 저장하지 않음 · `failed` 실패
   */
  async collectOne(
    game: {
      id: bigint;
      awayTeam: string;
      homeTeam: string;
    },
    opts: { storeEmpty?: boolean } = {},
  ): Promise<'stored' | 'skipped' | 'empty' | 'failed'> {
    try {
      // ⚠️ 재시도가 감싸는 것은 **AI 호출 하나뿐이다.** 아래의 INSERT 는 다시 해도 결과가
      // 같고(P2002), 여기 묶으면 그것까지 세 번씩 돈다.
      const brief = await retryAiCall(
        () =>
          this.ai.fetchPregameBrief({
            awayTeam: game.awayTeam,
            homeTeam: game.homeTeam,
            // 이 호출이 챗봇 쪽 사전요약 캐시를 채우는 자리다 (S15P21A503-719). 챗봇이
            // 나중에 같은 값으로 그 캐시를 찾으므로 **`kbo_games.id` 여야 한다.**
            gameId: game.id.toString(),
          }),
        this.retry,
        (attempt, delayMs, error) =>
          // 끝내 실패한 경기만 아래 warn 으로 남긴다. 넘긴 실패는 debug 다.
          this.logger.debug(
            `사전 정보 수집 재시도 — gameId=${game.id.toString()} ` +
              `${attempt}회차 실패, ${delayMs}ms 뒤 다시 시도 (${error.message})`,
          ),
      );

      // 200 으로 온 빈 응답은 아래 catch 에 걸리지 않는다 — 호출은 성공했기 때문이다.
      // 저장을 막는 그물이 예외뿐이라 여기에 따로 판정을 둔다 (S15P21A503-549).
      if (hasNoRecentForm(brief)) {
        this.logger.warn(
          `사전 정보 최근 전적 없음 — gameId=${game.id.toString()} ` +
            `${game.awayTeam} vs ${game.homeTeam} ` +
            (opts.storeEmpty
              ? '마지막 기회라 그대로 저장한다'
              : '저장하지 않는다 (다음 실행이 다시 집는다)'),
        );
        if (!opts.storeEmpty) {
          return 'empty';
        }
      }

      await this.prisma.aiContent.create({
        data: {
          type: PRE_INFO_TYPE,
          gameId: game.id,
          // ⚠️ 파생 칸이라 애플리케이션이 채운다. 빠뜨리면 기본값 0 이 들어가
          // UNIQUE(type, eventKey, gameKey) 가 무의미해진다 (S15P21A503-486).
          gameKey: game.id,
          // eventId 는 채우지 않는다 — 한 줄에 두 키를 다 채우면 DB 가 막지 못한다.
          content: JSON.stringify(brief),
        },
      });

      return 'stored';
    } catch (error) {
      // 사이에 낀 동시 실행이 먼저 넣었다. 완료 기준 그대로 "이미 채워짐" 이므로
      // 덮지 않고 넘어간다 — 실패가 아니다.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return 'skipped';
      }

      this.logger.warn(
        `사전 정보 수집 실패 — gameId=${game.id.toString()} ` +
          `${game.awayTeam} vs ${game.homeTeam} ` +
          (error instanceof AiError ? error.message : String(error)),
      );
      return 'failed';
    }
  }
}
