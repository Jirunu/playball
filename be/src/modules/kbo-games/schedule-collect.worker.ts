/**
 * @file ScheduleCollectWorker
 * @description 오늘 경기 일정을 AI 서버에서 받아 kbo_games 에 넣는 처리기.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { KBO_GAME_STATUSES, KBO_TEAMS, type KboGameStatus } from '@app/shared';
import { retryAiCall, type AiRetryOptions } from '../../clients/ai/ai-retry';
import {
  AI_PORT,
  type AiPort,
  type ScheduleGame,
} from '../../clients/ai/ai.port';
import type { Env } from '../../common/config/env.schema';
import { PrismaService } from '../../common/prisma/prisma.service';
import { kstCalendarDate, kstHour } from '../../common/time/kst';
import { SCHEDULE_COLLECT_HOUR_KST } from './kbo-games.constants';

/** 한 번 실행한 결과. 스케줄러가 로그를 남길지 판단하는 데 쓴다. */
export interface ScheduleCollectResult {
  /** 새로 넣거나 갱신한 경기 수 */
  saved: number;
  /** 저장하지 않고 넘긴 경기 수 (모르는 상태 · 시각 없는 신규 경기) */
  skipped: number;
}

/**
 * 경기 일정 수집 처리기 (S15P21A503-490).
 *
 * ## 무엇이 이 잡의 어려운 부분인가
 *
 * 받아서 넣는 것 자체는 upsert 한 번이다. 까다로운 것은 **AI 가 준 값을 그대로 믿으면 안
 * 되는 두 자리**다.
 *
 * 1. **`status`** — AI 의 변환표는 `예정`·`완료`·`취소` 3종뿐이고 모르는 값은 한글 원본을
 *    그대로 통과시킨다(`_STATUS_KO_TO_EN.get(s, s)`). `kbo_games.status` 는 `VARCHAR(20)`
 *    이라 DB 도 안 막는다. 한글이 들어가면 이벤트 생성 워커(-491)가 그 경기를 `SCHEDULED`
 *    로도 `CANCELLED` 로도 못 보고 **조용히 지나친다.**
 * 2. **`startsAt`** — 취소·시각 미정이면 `null` 인데 컬럼은 `NOT NULL` 이다.
 *
 * ## 상태 변환은 여기서 하지 않는다
 *
 * 한글→영문 변환표는 **AI 에 있다** (2026-09-11 결정). BE 에 표를 두면 두 곳이 어긋난다.
 * 여기서 하는 것은 변환이 아니라 **검증**이다 — `KBO_GAME_STATUSES` 밖의 값은 저장하지
 * 않고 로그를 남긴다. 로그가 새 상태값(서스펜디드 등)이 등장했다는 유일한 신호다.
 *
 * ## 일정 호출만 같은 회차에서 재시도한다 (S15P21A503-545)
 *
 * 원래는 재시도가 없었다. 06시에 `fetchSchedule` 을 한 번 부르고 실패하면 회차를 포기하는데,
 * 🔴 **그러면 `kbo_games` 에 그날 줄이 생기지 않아 이벤트 생성 워커(-491)의 후보가 0건이
 * 되고 그날 베팅이 하나도 열리지 않는다.** 복구 경로가 서버 재기동(아래 스케줄러의 부팅 보충
 * 실행)뿐이라, 06시 장애를 아침에 발견하면 08시 이벤트 생성은 이미 지나가 있다.
 *
 * 지금은 그 호출을 지수 백오프로 다시 시도한다(`clients/ai/ai-retry.ts`). 설정은 복기 수집
 * 잡(-546)과 **같은 env 두 칸을 공유한다** — 잡별로 나누지 않았다.
 *
 * ⚠️ **바뀐 것은 몇 번 만에 포기하는가뿐이다.** 끝내 실패하면 여전히 그대로 throw 한다 —
 * 아래 `runOnce` 주석의 *"AI 호출이 하루 한 번뿐이라 실패하면 할 일이 없다"* 는 그대로다.
 *
 * ## 부르는 입구가 둘이다 (S15P21A503-863)
 *
 * | 입구 | 들어오는 자리 | 시각 게이트 | 날짜 |
 * |---|---|---|---|
 * | 스케줄러 (06시 cron · 부팅 보충) | `runOnce` | **지난다** | 오늘 |
 * | 관리자 수동 수집 API | `collectFor` | **없다** | 요청이 정한다 |
 *
 * 게이트와 날짜 결정이 `runOnce` 에만 있고, 실제 수집은 `collectFor` 하나다. **수동 경로가
 * 자동 경로와 같은 코드를 탄다** — 재시도·경고·저장 규칙이 전부 공유된다.
 *
 * ⚠️ **`isRunning` 중복 진입 차단은 스케줄러의 것이라 수동 경로에 적용되지 않는다.** 06시
 * 회차와 수동 호출이 겹치면 같은 날짜를 동시에 upsert 하게 되는데, 같은 값을 쓰는 멱등
 * 경로라 데이터는 깨지지 않는다. 최악은 유니크 충돌 한 번이다.
 */
@Injectable()
export class ScheduleCollectWorker {
  private readonly logger = new Logger(ScheduleCollectWorker.name);

  /** 일정 호출 하나의 인내심. 회차마다 같은 값이라 한 번만 읽는다. */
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
   * **예외를 삼키지 않는다.** 사전 정보 수집(-504)은 경기마다 AI 를 부르므로 한 건의 실패를
   * 격리할 이유가 있었지만, 여기는 AI 호출이 하루 한 번뿐이라 그게 실패하면 할 일이 없다.
   * 스케줄러의 `catch` 로 올려 보내 로그 한 줄로 끝낸다.
   *
   * @param now 판정 기준 시각. 테스트가 주입한다
   */
  async runOnce(now: Date = new Date()): Promise<ScheduleCollectResult> {
    if (kstHour(now) < SCHEDULE_COLLECT_HOUR_KST) {
      return { saved: 0, skipped: 0 };
    }

    return this.collectFor(kstCalendarDate(now));
  }

  /**
   * 하루치를 수집한다 — **시각 게이트가 없다** (S15P21A503-863).
   *
   * `runOnce` 에서 갈라 나온 부분이다. 위가 *"지금 수집해도 되는 시각인가 · 어느 날인가"* 를
   * 정하고, 여기는 **정해진 하루를 받아 실제로 수집한다.** 관리자 수동 수집 API 가 게이트를
   * 지나지 않고 이쪽으로 바로 들어온다.
   *
   * ## 날짜를 문자열이 아니라 `Date` 로 받는 이유
   *
   * 수동 경로에는 `2026-02-31` 같은 값이 들어올 수 있는데 `new Date()` 는 **던지지 않고 3월로
   * 굴러간다.** 그 검사는 `admin-kbo-games.service.ts` 의 `toCalendarDate` 가 하고, 그 함수가
   * **검사하면서 `Date` 를 만들어 준다.** 여기가 문자열을 받으면 부르는 쪽이 검사만 하려고
   * 그 함수를 부른 뒤 결과를 버려야 하는데, 🔴 **결과를 안 쓰는 줄은 지워도 오류가 안 나고
   * 그러면 검사가 조용히 사라진다.** `Date` 를 받으면 값을 넘겨야 하므로 지울 수 없다.
   *
   * AI 가 쓰는 `YYYY-MM-DD` 는 아래에서 되만든다 — 문자열→`Date` 변환이 `toCalendarDate`
   * 한 곳에만 남는다.
   *
   * @param gameDate 수집할 KST 달력일 (`@db.Date` 비교용 UTC 자정 값)
   * @returns 넣거나 갱신한 수 · 건너뛴 수
   * @throws {AiError} 일정 조회가 재시도까지 실패했다
   */
  async collectFor(gameDate: Date): Promise<ScheduleCollectResult> {
    const date = gameDate.toISOString().slice(0, 10);
    // 휴식일은 games: [] 로 온다 — 실패가 아니다. 그대로 0건 결과가 된다.
    //
    // ⚠️ 재시도가 감싸는 것은 **AI 호출 하나뿐이다.** 아래의 중복 경고와 경기별 저장은
    // 다시 해도 결과가 같고(같은 경고 · 같은 upsert), 여기 묶으면 그것들까지 세 번씩 돌는다.
    const schedule = await retryAiCall(
      () => this.ai.fetchSchedule({ date }),
      this.retry,
      (attempt, delayMs, error) =>
        // 끝내 실패한 회차만 스케줄러의 error 로 남는다. 넘긴 실패는 debug 다.
        this.logger.debug(
          `경기 일정 조회 재시도 — ${date} ${attempt}회차 실패, ${delayMs}ms 뒤 다시 시도 ` +
            `(${error.message})`,
        ),
    );

    this.warnOnDuplicateKeys(schedule.games, date);
    this.warnOnUnknownTeams(schedule.games, date);

    let saved = 0;
    let skipped = 0;

    for (const game of schedule.games) {
      const outcome = await this.saveOne(game, gameDate);
      if (outcome === 'saved') saved += 1;
      else skipped += 1;
    }

    return { saved, skipped };
  }

  /**
   * 한 경기를 저장한다.
   *
   * @returns `saved` 넣거나 갱신함 · `skipped` 저장하지 않음
   */
  private async saveOne(
    game: ScheduleGame,
    gameDate: Date,
  ): Promise<'saved' | 'skipped'> {
    const label = `${gameDate.toISOString().slice(0, 10)} ${game.awayTeam} vs ${game.homeTeam}`;

    if (!isKboGameStatus(game.status)) {
      // 저장하면 -491 이 이 경기를 영영 못 본다. 새 상태값이 생겼다는 신호이므로 로그가 남는다.
      this.logger.warn(
        `모르는 경기 상태 — ${label} status=${game.status} (저장하지 않는다)`,
      );
      return 'skipped';
    }

    // 유니크 키. create·update 어느 쪽으로 가든 같은 줄을 가리킨다 — 멱등성의 근거다.
    const key = {
      gameDate_awayTeam_homeTeam: {
        gameDate,
        awayTeam: game.awayTeam,
        homeTeam: game.homeTeam,
      },
    };

    if (game.startsAt === null) {
      // startsAt 은 NOT NULL 이라 새 줄을 만들 수 없다. 대신 **이미 있는 줄이면 상태만
      // 갱신한다** — 이벤트가 붙은 경기가 취소되는 것이 이 경로의 진짜 목적이고, 그 조합을
      // 찾는 것이 -495 다. 여기서 갱신하지 않으면 DB 가 SCHEDULED 로 남아 조합이 안 생긴다.
      const { count } = await this.prisma.kboGame.updateMany({
        where: {
          gameDate,
          awayTeam: game.awayTeam,
          homeTeam: game.homeTeam,
        },
        data: { status: game.status },
      });

      if (count === 0) {
        // 아직 없는 경기다. 시작 시각이 없으면 -491 이 "6시간 전" 을 잴 수 없어 이벤트를
        // 만들 수도 없으므로, 줄을 만들지 않는 것이 손해가 아니다.
        this.logger.warn(
          `시작 시각 없는 신규 경기 — ${label} status=${game.status} (저장하지 않는다)`,
        );
        return 'skipped';
      }

      return 'saved';
    }

    await this.prisma.kboGame.upsert({
      where: key,
      create: {
        gameDate,
        startsAt: game.startsAt,
        awayTeam: game.awayTeam,
        homeTeam: game.homeTeam,
        status: game.status,
        stadium: game.stadium,
      },
      // bettingEventId 는 인덱서 소유라 건드리지 않는다 — 우천으로 시각이 바뀌거나 경기가
      // 끝나면 아래 칸들만 움직인다.
      update: {
        startsAt: game.startsAt,
        status: game.status,
        // **값이 없으면 키를 아예 넣지 않는다** (S15P21A503-555). 넣지 않으면 이 컬럼이
        // 생기기 전부터 있던 오늘 경기 줄은 영영 null 로 남고(수집은 하루 한 번이라 같은
        // 날 두 번째 실행부터는 전부 이 경로다), 무조건 덮어쓰면 AI 가 잠깐 옛 이미지로
        // 돌아갔을 때 이미 채워진 값이 지워진다. 둘을 동시에 피하는 모양이다.
        ...(game.stadium === null ? {} : { stadium: game.stadium }),
      },
    });

    return 'saved';
  }

  /**
   * 한 응답에 같은 (원정, 홈) 조합이 두 번 오면 경고한다.
   *
   * 유니크 키가 `(gameDate, awayTeam, homeTeam)` 이라 **더블헤더 2차전은 1차전을 덮어쓰고
   * 조용히 사라진다.** KBO 가 더블헤더를 편성하지 않아 지금은 부딪히지 않지만, 규정이 바뀌면
   * 눈에 띄지 않는 실패가 된다 — 줄 수가 맞지 않는다는 것을 아무도 세어 보지 않는다.
   * -488 결과 문서가 이 경고를 여기에 두자고 남겨 둔 자리다.
   */
  private warnOnDuplicateKeys(games: ScheduleGame[], date: string): void {
    const seen = new Set<string>();

    for (const game of games) {
      const key = `${game.awayTeam}|${game.homeTeam}`;
      if (seen.has(key)) {
        this.logger.warn(
          `같은 팀 조합이 하루에 두 번 — ${date} ${game.awayTeam} vs ${game.homeTeam} ` +
            '(더블헤더라면 유니크 키가 2차전을 덮어쓴다 — gameNo 가 필요하다)',
        );
      }
      seen.add(key);
    }
  }

  /**
   * `KBO_TEAMS` 에 없는 팀명이 오면 경고한다. **거르지 않는다** (S15P21A503-687).
   *
   * 순서가 중요하다 — 이 값은 그대로 이벤트 선택지 라벨로 올라가고(-491의
   * `labels = [awayTeam, homeTeam]`), 그 제목이 온체인 메타데이터 해시의 입력이라
   * 🔴 **이벤트가 열린 뒤에는 표기를 고칠 수 없다.** 그날 안에 알아야 하는 이유다.
   *
   * ## 왜 저장은 그대로 하는가
   *
   * 위의 `status` 가드와 **판단이 반대다.** 모르는 상태값은 저장해도 -491 이 그 경기를
   * 못 보므로 거르는 편이 낫지만, **팀명이 틀려도 경기 자체는 유효하다.** 여기서
   * 거부하면 표기가 하나 바뀐 날 그 경기가 통째로 안 들어와 베팅이 아예 안 열린다 —
   * 조용한 실패를 고치려다 서비스를 멈추는 실패로 바꾸는 셈이다.
   *
   * ## `saveOne` 안이 아니라 여기인 이유
   *
   * `saveOne` 은 *저장할지 말지*를 정하는 함수이고 이 검사는 그 판정을 건드리지 않는다.
   * 게다가 그 함수는 모르는 상태값에서 먼저 빠져나가므로, 그 뒤에 두면 **상태값과
   * 팀명이 동시에 이상한 날 팀명 신호가 묻힌다** — 가장 알고 싶은 경우에 로그가 사라진다.
   *
   * ⚠️ **관리자 생성 이벤트에는 적용되지 않는다.** 그 경로는 `kbo_games` 를 지나지 않고,
   * 라벨이 구단명일 이유도 없다(DTO 에 `@IsIn` 이 없다). 옮겨 붙이지 말 것.
   *
   * ⚠️ **이 경고를 자동으로 보는 사람은 없다.** 로그 집계도 알림도 없어 `docker logs` 를
   * 뒤져야 보인다. 사전 감지가 아니라 **제보가 온 뒤 원인을 좁히는 용도**다.
   */
  private warnOnUnknownTeams(games: ScheduleGame[], date: string): void {
    for (const game of games) {
      const unknown = [game.awayTeam, game.homeTeam].filter(
        (team) => !KBO_TEAM_CODES.has(team),
      );
      if (unknown.length === 0) continue;

      this.logger.warn(
        `모르는 팀명 — ${date} ${game.awayTeam} vs ${game.homeTeam} ` +
          `unknown=${unknown.join(',')} (그대로 저장한다 — KBO_TEAMS 갱신이 필요하다)`,
      );
    }
  }
}

/**
 * `@app/shared` 의 10구단 축약명. 회차마다 다시 만들지 않으려고 모듈에 한 번 편다.
 *
 * `code` 가 한글 축약명(`'두산'`)이고 수집한 팀명도 같은 표기라 **변환표 없이 그대로
 * 비교된다** (ADR-0013). 정식명으로 비교하면 한 건도 안 맞는다.
 */
const KBO_TEAM_CODES: ReadonlySet<string> = new Set(
  KBO_TEAMS.map((team) => team.code),
);

/** `@app/shared` 의 3종 안에 드는 값인가. AI 가 흘려보낸 한글을 여기서 거른다. */
function isKboGameStatus(status: string): status is KboGameStatus {
  return (KBO_GAME_STATUSES as readonly string[]).includes(status);
}
