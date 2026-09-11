/**
 * @file betting-event-ai.service.ts
 * @description 이벤트에 연결된 경기의 AI 사전 정보 조회와 질의응답.
 *
 * ## 두 경로가 하는 일이 정반대다
 *
 * ```
 * 사전 정보   eventId → kbo_games → ai_contents(PRE_INFO)     ← DB 만 읽는다. AI 를 안 부른다
 * 질의응답    eventId 존재 확인 → [AiPort]                     ← AI 만 부른다. DB 에 안 쓴다
 * ```
 *
 * **사전 정보를 만드는 것은 이 서비스가 아니다.** 정오 수집 잡(S15P21A503-504)이 미리 채워
 * 두고 여기서는 읽기만 한다 — 그래서 화면을 여는 사람이 LLM 을 기다리지 않는다.
 */

import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import {
  AI_PORT,
  AiError,
  type AiPort,
  type PregameBrief,
} from '../../clients/ai/ai.port';
import { PRE_INFO_TYPE } from '../../common/ai-content-types';
import { MAX_BIGINT } from '../../common/bigint-range';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { toAiAnswerDto, type AiAnswerDto } from './dto/ai-answer.response.dto';
import type { AiQuestionRequestDto } from './dto/ai-question.request.dto';
import {
  toPregameBriefDto,
  type PregameBriefDto,
} from './dto/pregame-brief.response.dto';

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
   * 질문 하나에 답한다. **DB 에 아무것도 쓰지 않는다.**
   *
   * @param rawId 경로 파라미터로 받은 이벤트 ID 문자열
   * @param userId 로그인한 사용자의 `users.id`
   * @throws {AppException} 404 NOT_FOUND 그 ID 의 이벤트가 없음
   * @throws {AppException} 502 AI_UNAVAILABLE AI 호출 실패 (재시도 가능)
   */
  async askQuestion(
    rawId: string,
    userId: string,
    body: AiQuestionRequestDto,
  ): Promise<AiAnswerDto> {
    // 경로가 가리키는 리소스가 실제로 있는지만 본다. 경기 연결은 요구하지 않는다 —
    // AI 의 `/qna` 는 경기 없이도 답하고, 계약 §2-2 의 실패 목록에도 그 경우가 없다.
    const event = await this.prisma.bettingEvent.findUnique({
      where: { id: this.toEventId(rawId) },
      select: { id: true },
    });

    if (event === null) throw this.eventNotFound();

    try {
      const answer = await this.ai.askQuestion({
        question: body.question,
        sessionId: `${userId}:${body.sessionId}`,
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
}

/** `JSON.parse` 가 던지면 `undefined` 로 눕힌다 — 그 뒤의 zod 가 형식 불일치로 잡는다. */
function safeJsonParse(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}
