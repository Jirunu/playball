/**
 * @file NaverKboRelayAdapter
 * @description 네이버 스포츠(비공식 공개 API)에 붙는 KboRelayPort 어댑터.
 * 프로토타입 `ai/kbo-web-prototype/lib/kbo/api.ts` 의 조회·캐시 로직을 옮겼다.
 *
 * **네이버 경기 번호(`gameId`) 해석이 이 파일 안에서 끝난다.** 그 값은 일정 응답 안에만
 * 있어 우리가 조립할 수 없고, 호출자(`eventId` 만 아는 서비스)가 알 필요도 없다.
 */

import { Logger } from '@nestjs/common';
import { z } from 'zod';
import {
  KboRelayError,
  type FetchRelaySnapshotParams,
  type KboRelayPort,
  type RelaySnapshot,
} from '../kbo-relay.port';
import { normalize } from './naver-normalize';
import type { NaverScheduleGame, NaverTextRelayData } from './naver-wire.types';

const BASE_URL = 'https://api-gw.sports.naver.com';

/**
 * 비공식 API 라 정체를 밝히고 부른다. 차단당했을 때 상대가 누구를 막는지 알 수 있어야 한다.
 */
const USER_AGENT = 'pred-block-be/0.1 (+KBO relay proxy)';

/**
 * 한 번의 네이버 호출에 허용하는 시간.
 *
 * env 로 빼지 않는다 — `-504` 가 `AI_TIMEOUT_MS` 와 `AI_PREGAME_TIMEOUT_MS` 를 나눈 것은
 * **같은 서버에 성격이 다른 호출 둘**(챗봇 3초 / 사전 정보 60초)이 있었기 때문이고,
 * 여기는 호출 성격이 하나이며 대상도 환경마다 바뀌지 않는 고정 공개 호스트다.
 */
const REQUEST_TIMEOUT_MS = 5000;

/**
 * 응답 캐시 수명.
 *
 * **프론트 폴링 주기(3초)와 같은 값이다.** 더 짧게 불러도 같은 값이 오므로 프론트가 주기를
 * 줄일 이유가 없고, 네이버로 나가는 요청은 **시청자 수와 무관하게** 경로당 3초에 한 번으로
 * 고정된다.
 */
const CACHE_TTL_MS = 3000;

/** 오류 로그에 실을 응답 본문 길이. 전문을 실으면 중계 JSON 이 통째로 로그에 들어간다. */
const ERROR_BODY_CHARS = 200;

/**
 * 얕은 구조 검증.
 *
 * **잎 필드까지 검사하지 않는다.** 개별 통계가 비는 것은 경기 전·이닝 교대 중에 정상적으로
 * 일어나는 일이라, 그것까지 막으면 멀쩡한 경기에 502 가 나간다. 여기서 거르는 것은
 * **정규화가 구조적으로 기대는 키가 통째로 사라진 경우**다 — 비공식 API 가 무공지로 바뀌면
 * (실제로 일정 API 의 `date=` 파라미터가 그렇게 폐기된 적이 있다) 정규화의 방어적 기본값이
 * **빈 스코어보드를 200 으로 조용히 내보내고 로그도 남지 않는다.** 그것을 막는 자리다.
 *
 * `z.looseObject` 라서 검사에 쓰지 않은 필드도 그대로 통과한다 — `z.object` 는 모르는 키를
 * 잘라내므로 여기서는 쓸 수 없다.
 */
const scheduleResponseSchema = z.looseObject({
  games: z.array(
    z.looseObject({
      gameId: z.string(),
      categoryId: z.string(),
      homeTeamName: z.string(),
      awayTeamName: z.string(),
      statusCode: z.string(),
      gameDateTime: z.string(),
    }),
  ),
});

const gameDetailResponseSchema = z.looseObject({
  game: z.looseObject({ gameId: z.string() }),
});

const relayResponseSchema = z.looseObject({
  // 경기 전에는 `null` 이다 — 그것이 정상이고 200 으로 나간다.
  textRelayData: z
    .looseObject({
      inn: z.number(),
      homeOrAway: z.string(),
      currentGameState: z.looseObject({}),
      textRelays: z.array(z.looseObject({})),
    })
    .nullable(),
});

/** 네이버 응답 봉투. `success` 가 `false` 면 본문이 있어도 실패다. */
const envelopeSchema = z.looseObject({
  success: z.boolean(),
  result: z.unknown(),
});

interface CacheEntry {
  expiresAt: number;
  value: unknown;
}

export class NaverKboRelayAdapter implements KboRelayPort {
  private readonly logger = new Logger(NaverKboRelayAdapter.name);

  /** 경로 → 응답. **성공만 담는다** (아래 `getJsonCached` 주석 참고). */
  private readonly cache = new Map<string, CacheEntry>();

  /** 경로 → 나가 있는 요청. 동시 요청을 한 건으로 합친다. */
  private readonly inflight = new Map<string, Promise<unknown>>();

  async fetchSnapshot(
    params: FetchRelaySnapshotParams,
  ): Promise<RelaySnapshot | null> {
    const schedule = await this.findScheduledGame(params);
    if (!schedule) return null;

    // 목록 응답에는 구장·선발투수·날씨가 비어 있어 단건으로 보강한다.
    // **실패해도 진행한다** — 그 세 칸이 비는 대신 나머지는 계속 나간다.
    const enriched = await this.fetchGameDetail(schedule.gameId).catch(
      (error: unknown) => {
        this.logger.warn(
          `단건 보강 실패, 목록 값으로 진행한다 — ${String(error)}`,
        );
        return schedule;
      },
    );

    const relay = await this.fetchRelay(schedule.gameId);
    return normalize(enriched, relay, new Date());
  }

  /** 그 날짜의 KBO 일정에서 팀명이 맞는 경기를 찾는다. 없으면 `null`. */
  private async findScheduledGame(
    params: FetchRelaySnapshotParams,
  ): Promise<NaverScheduleGame | null> {
    const path =
      `/schedule/games?upperCategoryId=kbaseball` +
      `&fromDate=${params.gameDate}&toDate=${params.gameDate}`;

    const payload = await this.getJsonCached(path);
    const parsed = scheduleResponseSchema.safeParse(payload);
    if (!parsed.success) {
      throw this.shapeError('일정', path, parsed.error);
    }

    const games = parsed.data.games as unknown as NaverScheduleGame[];
    return (
      games.find(
        (game) =>
          // 같은 날 시범경기·올스타전이 `kbaseballetc` 로 섞여 온다.
          game.categoryId === 'kbo' &&
          game.awayTeamName === params.awayTeam &&
          game.homeTeamName === params.homeTeam,
      ) ?? null
    );
  }

  private async fetchGameDetail(gameId: string): Promise<NaverScheduleGame> {
    const path = `/schedule/games/${gameId}`;
    const payload = await this.getJsonCached(path);
    const parsed = gameDetailResponseSchema.safeParse(payload);
    if (!parsed.success) {
      throw this.shapeError('단건 보강', path, parsed.error);
    }
    return parsed.data.game as unknown as NaverScheduleGame;
  }

  /** 중계. **경기 전에는 `null` 이 오고 그것이 정상이다.** */
  private async fetchRelay(gameId: string): Promise<NaverTextRelayData | null> {
    const path = `/schedule/games/${gameId}/relay`;
    const payload = await this.getJsonCached(path);
    const parsed = relayResponseSchema.safeParse(payload);
    if (!parsed.success) {
      throw this.shapeError('중계', path, parsed.error);
    }
    return parsed.data.textRelayData as unknown as NaverTextRelayData | null;
  }

  private shapeError(
    label: string,
    path: string,
    error: z.ZodError,
  ): KboRelayError {
    return new KboRelayError(
      `네이버 ${label} 응답 형식 불일치 — ${path} ${z
        .prettifyError(error)
        .slice(0, ERROR_BODY_CHARS)}`,
    );
  }

  /**
   * 짧은 TTL 인메모리 캐시 + 동시 요청 합치기.
   *
   * 🔴 **실패는 캐시하지 않는다.** 성공 경로에서만 `cache.set` 을 하고 `finally` 로
   * in-flight 를 지운다. 네이버가 순간 타임아웃 난 것을 담아 두면 **3초 동안 전 사용자가
   * 502 를 본다.** 같은 함정을 `rpc-chain.adapter.ts` 의 `deployedChecks` 가 한 번 밟았다
   * (S15P21A503-452).
   *
   * 🔴 **넣을 때 만료된 항목을 함께 지운다.** 키가 URL 이라 날짜·`gameId` 가 바뀔 때마다
   * 새 키가 생기고, 지우지 않으면 시즌 내내 쌓인다(하루 11개 × 중계 JSON 수백 KB).
   * 프로토타입은 몇 분 돌고 꺼지는 데모라 드러나지 않았지만 **상시 구동 서버에서는 누수**다.
   * 어느 시점에도 살아 있는 키는 열 개 남짓이라 순회 비용은 무시할 수 있다.
   */
  private async getJsonCached(path: string): Promise<unknown> {
    const cached = this.cache.get(path);
    if (cached && cached.expiresAt > Date.now()) return cached.value;

    const pending = this.inflight.get(path);
    if (pending) return pending;

    const request = this.getJson(path)
      .then((value) => {
        this.evictExpired();
        this.cache.set(path, { expiresAt: Date.now() + CACHE_TTL_MS, value });
        return value;
      })
      .finally(() => this.inflight.delete(path));

    this.inflight.set(path, request);
    return request;
  }

  private evictExpired(): void {
    const now = Date.now();
    for (const [key, entry] of this.cache) {
      if (entry.expiresAt <= now) this.cache.delete(key);
    }
  }

  /**
   * 타임아웃을 건 GET.
   *
   * `AbortSignal.timeout` 이 발화하면 `fetch` 가 거절하므로 연결 실패와 같은 자리에서
   * 잡힌다 — 호출자 입장에서 둘의 대응이 같다(502).
   */
  private async getJson(path: string): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`${BASE_URL}${path}`, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      throw new KboRelayError(
        `네이버에 닿지 못했다 — ${path} (timeout ${REQUEST_TIMEOUT_MS}ms) ${String(error)}`,
        { cause: error },
      );
    }

    const text = await response.text().catch(() => '');
    if (!response.ok) {
      throw new KboRelayError(
        `네이버 조회 실패 — HTTP ${response.status} ${path} ${text.slice(0, ERROR_BODY_CHARS)}`,
      );
    }

    let payload: unknown;
    try {
      payload = JSON.parse(text);
    } catch (error) {
      throw new KboRelayError(
        `네이버 응답이 JSON 이 아니다 — ${path} ${text.slice(0, ERROR_BODY_CHARS)}`,
        { cause: error },
      );
    }

    const envelope = envelopeSchema.safeParse(payload);
    if (!envelope.success || !envelope.data.success) {
      throw new KboRelayError(
        `네이버가 실패 응답을 보냈다 — ${path} ${text.slice(0, ERROR_BODY_CHARS)}`,
      );
    }
    return envelope.data.result;
  }
}
