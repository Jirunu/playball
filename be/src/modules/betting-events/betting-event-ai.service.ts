/**
 * @file betting-event-ai.service.ts
 * @description 이벤트에 연결된 경기의 AI 사전 정보 · 질의응답 · 사후 요약 조회와,
 * 그 경기가 붙어 있는지 자체를 묻는 조회.
 *
 * ## 넷 중 셋은 DB 만 읽고, 하나만 AI 를 부른다
 *
 * ```
 * 연결 여부   eventId → kbo_games 존재 확인                     ← DB 만 읽는다. AI 를 안 부른다
 * 사전 정보   eventId → kbo_games → ai_contents(PRE_INFO)      ← DB 만 읽는다. AI 를 안 부른다
 * 사후 요약   eventId            → ai_contents(RESULT_SUMMARY) ← DB 만 읽는다. AI 를 안 부른다
 * 질의응답    eventId → kbo_games 존재 확인 → [AiPort]          ← AI 만 부른다. DB 에 안 쓴다
 * ```
 *
 * **매다는 키가 다르다** — 사전 정보는 경기마다 하나라 `gameId`, 사후 요약은 이벤트마다
 * 하나라 `eventId` 다 (S15P21A503-486).
 *
 * **둘 다 만드는 것은 이 서비스가 아니다.** 사전 정보는 정오 수집 잡(S15P21A503-504)이,
 * 사후 요약은 **경기 다음 날 자정**에 도는 수집 잡(S15P21A503-494)이 미리 채워 두고 여기서는
 * 읽기만 한다 — 그래서 화면을 여는 사람이 LLM 을 기다리지 않는다. 대신 **아직 안 만들어진
 * 구간이 존재한다**(404).
 */

import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import {
  AI_PORT,
  AiError,
  type AiPort,
  type PregameBrief,
} from '../../clients/ai/ai.port';
import {
  PRE_INFO_TYPE,
  RESULT_SUMMARY_TYPE,
  resultSummaryContentSchema,
} from '../../common/ai-content-types';
import { MAX_BIGINT } from '../../common/bigint-range';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { toAiAnswerDto, type AiAnswerDto } from './dto/ai-answer.response.dto';
import type { AiAvailabilityDto } from './dto/ai-availability.response.dto';
import type { AiQuestionRequestDto } from './dto/ai-question.request.dto';
import {
  toPregameBriefDto,
  type PregameBriefDto,
} from './dto/pregame-brief.response.dto';
import {
  toResultSummaryDto,
  type ResultSummaryDto,
} from './dto/result-summary.response.dto';

/**
 * 저장된 `ai_contents.content` 의 모양.
 *
 * 어댑터가 만든 `PregameBrief` 를 그대로 직렬화한 값이라 **재정규화는 필요 없다.** 그런데도
 * 검증하는 이유가 둘이다.
 *
 * 1. **`content` 는 JSON 칸이 아니라 그냥 문자열 칸이다.** `JSON.parse` 의 반환 타입이 `any`
 *    라, `as PregameBrief` 로 눌러 담으면 값이 어긋나도 아무도 막지 않고 `undefined` 가
 *    그대로 응답에 실려 나간다. `any` 를 타입으로 바꾸는 정직한 방법이 런타임 검증뿐이다.
 * 2. **그 줄은 과거 배포가 넣어 둔 값이다.** `UNIQUE(type, eventKey, gameKey)` 와 수집 잡의
 *    "이미 있으면 건너뛴다" 때문에 **경기당 한 줄이 한 번 쓰이고 끝난다** — 덮어쓰기도
 *    마이그레이션도 없다. 앞으로 필드가 늘면 옛 줄에는 그 키가 없다.
 *
 * 쓰이지 않게 된 키는 zod 가 조용히 버리므로, 필드가 **없어지는** 변경은 여기서 안 깨진다.
 */
const teamBriefSchema = z.object({
  team: z.string(),
  rank: z.string().nullable(),
  wins: z.string().nullable(),
  losses: z.string().nullable(),
  draws: z.string().nullable(),
  winRate: z.string().nullable(),
  gamesBehind: z.string().nullable(),
  newsSummary: z.string(),
  recentForm: z.string().nullable(),
  headToHead: z.string().nullable(),
  // 🔴 아래 네 칸만 `.nullable()` 이 아니라 `.nullish()` 다 (S15P21A503-597).
  //
  // 위 주석의 *"앞으로 필드가 늘면 옛 줄에는 그 키가 없다"* 가 현실이 된 자리다. 이 배포
  // 이전에 수집된 줄에는 네 키가 아예 없고, 수집은 경기당 한 번뿐이라 채워질 일도 없다.
  // `.nullable()` 로 받으면 **그 경기들의 사전 정보 조회가 전부 500 이 된다.**
  //
  // `.transform` 이 붙은 것은 타입 때문이다 — `undefined` 인 채로 통과하면 DTO 에
  // `undefined` 가 실려 나가고, 응답 계약("값이 없으면 `null`")과 어긋난다.
  recentLineup: z
    .array(
      z.object({
        order: z.number(),
        position: z.string(),
        player: z.string(),
        war: z.number().nullable(),
      }),
    )
    .nullish()
    .transform((value) => value ?? null),
  keyPlayers: z
    .array(
      z.object({
        category: z.string(),
        rank: z.string(),
        player: z.string(),
        value: z.string().nullable(),
        detail: z.string().nullable(),
      }),
    )
    .nullish()
    .transform((value) => value ?? null),
  teamRecord: z
    .object({
      era: z.number().nullable(),
      avg: z.number().nullable(),
      avgRunsScored: z.number().nullable(),
      avgRunsAllowed: z.number().nullable(),
    })
    .nullish()
    .transform((value) => value ?? null),
  starterAnalysis: z
    .object({
      pitcher: z.object({
        player: z.string().nullable(),
        style: z.string().nullable(),
        record: z.string().nullable(),
        era: z.number().nullable(),
        war: z.number().nullable(),
        games: z.number().nullable(),
        avgInnings: z.number().nullable(),
        qs: z.number().nullable(),
        whip: z.number().nullable(),
      }),
      pitches: z.array(
        z.object({
          type: z.string(),
          usageRate: z.string(),
          avgSpeed: z.string(),
        }),
      ),
    })
    .nullish()
    .transform((value) => value ?? null),
});

const storedBriefSchema = z.object({
  away: teamBriefSchema,
  home: teamBriefSchema,
});

@Injectable()
export class BettingEventAiService {
  private readonly logger = new Logger(BettingEventAiService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(AI_PORT) private readonly ai: AiPort,
  ) {}

  /**
   * 이벤트에 KBO 경기가 붙어 있는지만 돌려준다 (S15P21A503-814). **AI 를 부르지 않는다.**
   *
   * 전역 챗봇 도크가 **자유 질문 창을 열지 고정 질문 창을 열지** 가르려고 부른다
   * (S15P21A503-799). 같은 사실이 상세 응답의 `game` 에도 있지만 그 경로는 풀 집계에
   * 선택지마다의 `eth_call` 까지 태운다 — 여기서는 PK 조회 하나와 `kbo_games` 의
   * `betting_event_id` 유니크 인덱스 하나뿐이다.
   *
   * **경기가 안 붙어 있는 것은 오류가 아니다.** 관리자가 손으로 만든 이벤트이고
   * (S15P21A503-488) 그것이 이 경로가 답하려는 질문 자체라 `hasGame: false` 로 200 이다 —
   * 같은 경우를 404 로 합치는 `getPregameBrief` 와 **다르다.**
   *
   * @param rawId 경로 파라미터로 받은 이벤트 ID 문자열 (형식은 DTO 가 이미 검증했다)
   * @returns 경기 연결 여부 한 칸
   * @throws {AppException} 404 NOT_FOUND 그 ID 의 이벤트가 없음
   */
  async getAiAvailability(rawId: string): Promise<AiAvailabilityDto> {
    const event = await this.prisma.bettingEvent.findUnique({
      where: { id: this.toEventId(rawId) },
      select: { kboGame: { select: { id: true } } },
    });

    if (event === null) throw this.eventNotFound();

    return { hasGame: event.kboGame !== null };
  }

  /**
   * 이벤트에 붙은 경기의 사전 정보를 돌려준다. **AI 를 부르지 않는다.**
   *
   * @param rawId 경로 파라미터로 받은 이벤트 ID 문자열 (형식은 DTO 가 이미 검증했다)
   * @throws {AppException} 404 NOT_FOUND 그 ID 의 이벤트가 없음
   * @throws {AppException} 404 PREGAME_BRIEF_NOT_READY 경기 연결이 없거나 아직 안 채워짐
   */
  async getPregameBrief(rawId: string): Promise<PregameBriefDto> {
    const event = await this.prisma.bettingEvent.findUnique({
      where: { id: this.toEventId(rawId) },
      select: { kboGame: { select: { id: true } } },
    });

    if (event === null) throw this.eventNotFound();

    // 관리자가 손으로 만든 이벤트에는 경기가 붙어 있지 않다.
    // 정상 화면이라면 상세 응답의 `game` 이 `null` 이라 여기까지 오지 않는다 — 안전망이다.
    if (event.kboGame === null) throw this.briefNotReady();

    const stored = await this.prisma.aiContent.findFirst({
      where: { gameId: event.kboGame.id, type: PRE_INFO_TYPE },
      select: { content: true, createdAt: true },
    });

    // 수집 잡이 아직 이 경기를 안 채웠다. **여기서 만들지 않는다.**
    if (stored === null) throw this.briefNotReady();

    return toPregameBriefDto({
      gameId: event.kboGame.id,
      generatedAt: stored.createdAt,
      brief: this.parseStored(stored.content, event.kboGame.id),
    });
  }

  /**
   * 끝난 경기의 복기를 돌려준다. **AI 를 부르지 않는다.**
   *
   * **사전 정보와 매다는 키가 다르다** — 사전 정보는 `gameId`, 요약은 `eventId` 다
   * (S15P21A503-486 · -494). 그래서 여기서는 경기 연결 여부를 따로 보지 않는다. 경기가 붙지
   * 않은 이벤트에는 애초에 요약 줄이 생기지 않으므로 같은 404 로 떨어진다.
   *
   * **정산 여부도 보지 않는다.** 요약이 정산과 **무관하기** 때문이다 (2026-09-11 트리거 변경) —
   * 워커는 경기 다음 날 자정에 `betting_events.status` 를 보지 않고 만든다. 여기서 `SETTLED`
   * 를 요구하면 정산 전 이벤트의 요약이 저장돼 있는데도 404 가 나간다.
   *
   * @param rawId 경로 파라미터로 받은 이벤트 ID 문자열 (형식은 DTO 가 이미 검증했다)
   * @throws {AppException} 404 NOT_FOUND 그 ID 의 이벤트가 없음
   * @throws {AppException} 404 RESULT_SUMMARY_NOT_READY 아직 안 만들어졌거나 생성에 실패함
   */
  async getResultSummary(rawId: string): Promise<ResultSummaryDto> {
    const eventId = this.toEventId(rawId);

    const event = await this.prisma.bettingEvent.findUnique({
      where: { id: eventId },
      select: { id: true },
    });

    if (event === null) throw this.eventNotFound();

    const stored = await this.prisma.aiContent.findFirst({
      where: { eventId, type: RESULT_SUMMARY_TYPE },
      select: { content: true, createdAt: true },
    });

    // 경기가 아직 안 끝났거나, 자정 워커(S15P21A503-494)가 아직 안 돌았거나, 그 회차에서
    // 실패했다(재시도하지 않는다). **여기서 만들지 않는다.** 셋 다 정상 응답이다.
    if (stored === null) throw this.summaryNotReady();

    return toResultSummaryDto({
      eventId,
      generatedAt: stored.createdAt,
      summary: this.parseStoredSummary(stored.content, eventId),
    });
  }

  /**
   * 질문 하나에 답한다. **DB 에 아무것도 쓰지 않는다.**
   *
   * 대화 맥락은 **사용자 · 이벤트 단위**로 서버가 잇는다 (S15P21A503-674) — 요청 본문에
   * `question` 밖에 없는 이유다.
   *
   * @param rawId 경로 파라미터로 받은 이벤트 ID 문자열
   * @param userId 로그인한 사용자의 `users.id`
   * @throws {AppException} 404 NOT_FOUND 그 ID 의 이벤트가 없음
   * @throws {AppException} 409 AI_QUESTION_NOT_AVAILABLE 이벤트에 경기가 연결돼 있지 않음
   * @throws {AppException} 502 AI_UNAVAILABLE AI 호출 실패 (재시도 가능)
   */
  async askQuestion(
    rawId: string,
    userId: string,
    body: AiQuestionRequestDto,
  ): Promise<AiAnswerDto> {
    const eventId = this.toEventId(rawId);

    // 🔴 **경기 연결을 요구한다** (S15P21A503-800). 붙어 있으면 AI 에 같이 넘겨 그 경기의
    // 사전요약을 근거로 쓰게 하고(S15P21A503-719), **안 붙어 있으면 아예 부르지 않는다.**
    // `getPregameBrief` 와 같은 조회다.
    const event = await this.prisma.bettingEvent.findUnique({
      where: { id: eventId },
      select: {
        id: true,
        kboGame: { select: { id: true, awayTeam: true, homeTeam: true } },
      },
    });

    if (event === null) throw this.eventNotFound();

    // 관리자가 손으로 만든 이벤트다(S15P21A503-488). **AI 를 부르기 전에 막는다** — 한 번
    // 부르면 답의 근거가 다른 경기여도 LLM 요금은 그대로 나간다.
    if (event.kboGame === null) throw this.questionNotAvailable();

    try {
      const answer = await this.ai.askQuestion({
        question: body.question,
        // 🔴 AI 의 세션 저장소는 **키 문자열만 보고** 맥락을 꺼내 준다. 그래서 이 키를
        // 클라이언트가 정하게 두면 남의 키를 찍어 그 사람의 대화를 볼 수 있다 —
        // S15P21A503-674 가 `sessionId` 를 요청 본문에서 없애고 여기서 만들게 한 이유다.
        //
        // **둘을 붙이는 이유가 각각 있다.** `userId` 는 키 공간을 사람별로 가른다.
        // `eventId` 는 화면별로 가른다 — 이것만 빼면 한 사람의 모든 경기 질문이 한
        // 대화로 섞이고, `eventId` 만 쓰면 그 경기를 보는 전원이 한 대화를 쓴다.
        //
        // ⚠️ 키가 고정이라 **새로고침이 더는 맥락 초기화가 아니다.** 초기화 수단은 AI 의
        // 유휴 TTL(S15P21A503-616) 하나뿐이고 BE 에는 없다.
        sessionId: `${userId}:${eventId}`,
        // ⚠️ 바로 위 세션 키와 **다른 ID 다.** 저쪽은 `eventId`(대화를 가르는 키), 이쪽은
        // `kbo_games.id`(AI 가 사전요약 캐시를 찾는 키)다. 정오 수집 잡이 같은 값으로
        // 채워 둔 것을 여기서 찾는다 (S15P21A503-719).
        //
        // 포트에서는 선택 필드지만 **여기서는 항상 찬다** — 위 검사가 `null` 을 걸러
        // 타입까지 좁혀 준다.
        game: event.kboGame,
      });
      return toAiAnswerDto(answer);
    } catch (error) {
      // `AiError` 만 502 로 바꾼다. 다른 예외는 우리 버그라 그대로 올려보내 전역 필터가
      // `INTERNAL_ERROR` 로 마스킹하게 둔다 — AI 탓으로 돌리면 원인이 가려진다.
      if (!(error instanceof AiError)) throw error;

      this.logger.error(`질의응답 실패 — eventId=${rawId}: ${error.message}`);

      // AI 응답 본문을 사용자에게 실어 보내지 않는다 (api_convention §4).
      throw new AppException(
        ERROR_CODES.AI_UNAVAILABLE,
        HttpStatus.BAD_GATEWAY,
        'AI 응답을 받지 못했습니다. 잠시 후 다시 시도해 주세요.',
      );
    }
  }

  /**
   * 경로 파라미터를 조회용 ID 로 바꾼다.
   *
   * 컬럼이 담을 수 없는 값은 가리킬 수 있는 이벤트가 아예 없다. 조회에 그대로 넣으면
   * 드라이버가 던져 500 이 된다 — 상세 조회(`getEvent`)와 같은 판단으로 404 다.
   */
  private toEventId(rawId: string): bigint {
    const id = BigInt(rawId);
    if (id > MAX_BIGINT) throw this.eventNotFound();
    return id;
  }

  /**
   * 저장된 JSON 을 도메인 모양으로 되돌린다.
   *
   * **실패를 404 로 감추지 않는다.** 그러면 우리 버그가 "아직 준비 안 됨"으로 위장되어
   * 조용히 묻힌다. 던져서 전역 필터가 500 `INTERNAL_ERROR` 를 내게 하고 로그를 남긴다.
   */
  private parseStored(content: string, gameId: bigint): PregameBrief {
    const parsed = storedBriefSchema.safeParse(safeJsonParse(content));
    if (!parsed.success) {
      this.logger.error(
        `저장된 사전 정보 형식 불일치 — gameId=${gameId.toString()} ` +
          z.prettifyError(parsed.error),
      );
      throw new Error(
        `ai_contents 의 PRE_INFO 형식이 기대와 다르다 (gameId=${gameId.toString()})`,
      );
    }
    return parsed.data;
  }

  /** 그 ID 의 이벤트가 없다. 범위를 넘은 ID 도 같은 결론이라 같은 응답을 준다. */
  private eventNotFound(): AppException {
    return new AppException(
      ERROR_CODES.NOT_FOUND,
      HttpStatus.NOT_FOUND,
      '경기를 찾을 수 없습니다.',
    );
  }

  /**
   * 이벤트는 있는데 줄 사전 정보가 없다.
   *
   * **경기 연결 없음과 미수집을 나누지 않는다** — 화면이 할 일이 하나이고(그 영역만 접는다),
   * 상세 응답의 `game` 이 앞의 경우를 이미 구분해 준다 (계약 §2-1).
   */
  private briefNotReady(): AppException {
    return new AppException(
      ERROR_CODES.PREGAME_BRIEF_NOT_READY,
      HttpStatus.NOT_FOUND,
      '이 경기의 사전 정보가 아직 준비되지 않았습니다.',
    );
  }

  /**
   * 이벤트는 있는데 줄 요약이 없다.
   *
   * **정산 전 · 경기 연결 없음 · 미생성을 나누지 않는다** — 화면이 할 일이 하나이고
   * (그 영역만 접는다), 상세 응답의 `game` 과 `status` 가 앞의 둘을 이미 구분해 준다.
   * 계약 §2-4 가 *"둘 다 상세 응답에 있다"* 로 그 판단을 화면에 맡겨 둔 자리다.
   */
  private summaryNotReady(): AppException {
    return new AppException(
      ERROR_CODES.RESULT_SUMMARY_NOT_READY,
      HttpStatus.NOT_FOUND,
      '이 경기의 결과 요약이 아직 준비되지 않았습니다.',
    );
  }

  /**
   * 이벤트는 있는데 경기가 안 붙어 있어 질문을 받을 수 없다 (S15P21A503-800).
   *
   * **이웃 셋과 달리 404 가 아니라 409 다.** 셋은 GET 이라 404 가 *"달라는 산출물이 없다"*
   * 로 성립하지만, 이 경로는 아무것도 읽어 주지 않는 POST 액션이다 — 없는 것이 아니라
   * **그 이벤트 상태에서 할 수 없는 것**이라 `api_convention` §2 의 409 쪽이다.
   *
   * **재시도해도 달라지지 않는다** — 수동 생성 이벤트에는 경기가 영영 붙지 않는다.
   */
  private questionNotAvailable(): AppException {
    return new AppException(
      ERROR_CODES.AI_QUESTION_NOT_AVAILABLE,
      HttpStatus.CONFLICT,
      '이 이벤트에는 연결된 경기가 없어 질문에 답할 수 없습니다.',
    );
  }

  /**
   * 저장된 요약 JSON 에서 문단을 꺼낸다.
   *
   * `parseStored` 와 같은 판단이다 — **형식 불일치를 404 로 감추지 않는다.** 그러면 우리
   * 버그가 "아직 준비 안 됨" 으로 위장되어 조용히 묻힌다.
   */
  private parseStoredSummary(content: string, eventId: bigint): string {
    const parsed = resultSummaryContentSchema.safeParse(safeJsonParse(content));
    if (!parsed.success) {
      this.logger.error(
        `저장된 결과 요약 형식 불일치 — eventId=${eventId.toString()} ` +
          z.prettifyError(parsed.error),
      );
      throw new Error(
        `ai_contents 의 RESULT_SUMMARY 형식이 기대와 다르다 (eventId=${eventId.toString()})`,
      );
    }
    return parsed.data.summary;
  }
}

/** `JSON.parse` 가 던지면 `undefined` 로 눕힌다 — 그 뒤의 zod 가 형식 불일치로 잡는다. */
function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}
