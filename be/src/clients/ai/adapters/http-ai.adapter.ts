/**
 * @file HttpAiAdapter
 * @description AI 서버(FastAPI)에 실제 HTTP 로 붙는 AiPort 어댑터. snake_case 응답을 도메인 모양으로 정규화한다.
 */

import { z } from 'zod';
import {
  AiError,
  type AiAnswer,
  type AiPort,
  type AskQuestionParams,
  type FetchPregameBriefParams,
  type PregameBrief,
  type PregameTeamBrief,
} from '../ai.port';

/**
 * AI 서버의 `TeamRankInfo`.
 *
 * `team` 을 뺀 나머지는 pydantic 기본값이 `None` 이라 **응답에 `null` 로 실려 온다.**
 * 키 자체가 빠지는 경우까지 받아 두고 `null` 로 눕힌다.
 */
const teamRankSchema = z.object({
  team: z.string(),
  rank: z.string().nullish(),
  w: z.string().nullish(),
  l: z.string().nullish(),
  d: z.string().nullish(),
  wpct: z.string().nullish(),
  gb: z.string().nullish(),
});

/**
 * `GET /api/pregame` 응답 (`ai/server/src/kbo_ai_server/models/pregame.py`)
 *
 * **전적 네 칸은 값이 없으면 `null` 로 온다** (S15P21A503-518). `teamRankSchema` 와 달리
 * `.nullish()` 가 아니라 `.nullable()` 인 것은 의도다 — 저쪽은 pydantic 기본값이 `None` 이라
 * 키가 빠질 여지를 열어 둔 것이고, 이 네 칸은 **키가 빠지면 그건 계약 위반이 맞다.**
 *
 * `news_summary_a/b` 만 여전히 `z.string()` 이다. AI 가 값이 없을 때도 `"관련 뉴스 없음"`
 * 문자열을 주기 때문이다 (`ai.port.ts` 의 `newsSummary` 주석 참고).
 */
const pregameResponseSchema = z.object({
  team_a: teamRankSchema,
  team_b: teamRankSchema,
  news_summary_a: z.string(),
  news_summary_b: z.string(),
  recent_form_a: z.string().nullable(),
  recent_form_b: z.string().nullable(),
  head_to_head_a: z.string().nullable(),
  head_to_head_b: z.string().nullable(),
});

/**
 * `POST /qna` 응답 (`ai/server/src/kbo_ai_server/models/qna.py`)
 *
 * `guardrail_triggered` 는 pydantic 기본값이 `False` 라 항상 실려 오지만, 값이 없을 때
 * 도메인 기본값(가드레일 안 걸림)이 명확해서 `.default(false)` 로 받아 둔다.
 */
const qnaResponseSchema = z.object({
  answer: z.string(),
  guardrail_triggered: z.boolean().default(false),
});

type PregameResponse = z.infer<typeof pregameResponseSchema>;
type TeamRank = z.infer<typeof teamRankSchema>;

/** 오류 로그에 실을 응답 본문 길이. 전문을 실으면 LLM 출력이 통째로 로그에 들어간다. */
const ERROR_BODY_CHARS = 200;

/**
 * AI 서버 HTTP 어댑터.
 *
 * **응답을 zod 로 검증한다.** 형식이 어긋난 채로 통과하면 `undefined` 가 섞인 JSON 이
 * `ai_contents` 에 저장되고, 경기당 한 번만 만들어지므로 **그 상태가 그대로 굳는다.**
 * 여기서 던져 저장을 막고 다음 실행에 다시 시도하게 한다.
 */
export class HttpAiAdapter implements AiPort {
  /**
   * **타임아웃이 둘인 것은 두 호출의 성격이 다르기 때문이다** (S15P21A503-504).
   * 사전 정보는 백그라운드 잡이 기다리는 수십 초짜리이고, 질의응답은 화면이 기다린다.
   */
  constructor(
    private readonly baseUrl: string,
    private readonly pregameTimeoutMs: number,
    private readonly qnaTimeoutMs: number,
  ) {}

  async fetchPregameBrief(
    params: FetchPregameBriefParams,
  ): Promise<PregameBrief> {
    const url = new URL('/api/pregame', this.baseUrl);
    url.searchParams.set('team_a', params.awayTeam);
    url.searchParams.set('team_b', params.homeTeam);

    const payload = await this.send(url, this.pregameTimeoutMs, '사전 정보');
    return toBrief(this.parse(pregameResponseSchema, payload, '사전 정보'));
  }

  async askQuestion(params: AskQuestionParams): Promise<AiAnswer> {
    const url = new URL('/qna', this.baseUrl);

    const payload = await this.send(url, this.qnaTimeoutMs, '질의응답', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // `game_id` 를 보내지 않는다 — AI 가 선언만 해 두고 `answer_question` 이 읽지 않는다
      // (`docs/ai_api_contract.md` §4-2).
      body: JSON.stringify({
        question: params.question,
        session_id: params.sessionId,
      }),
    });

    const parsed = this.parse(qnaResponseSchema, payload, '질의응답');
    return {
      answer: parsed.answer,
      isGuardrailTriggered: parsed.guardrail_triggered,
    };
  }

  /**
   * 타임아웃을 걸어 호출하고 JSON 본문까지 꺼낸다.
   *
   * `AbortSignal.timeout` 이 발화하면 `fetch` 가 `TimeoutError` 로 거절하므로, 연결 실패와
   * 같은 자리에서 잡힌다 — 둘의 대응이 같기 때문에 나누지 않는다 (`AiError` 주석 참고).
   */
  private async send(
    url: URL,
    timeoutMs: number,
    label: string,
    init?: RequestInit,
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new AiError(
        `AI 서버에 닿지 못했다 — ${url.pathname} (timeout ${timeoutMs}ms) ${String(error)}`,
        { cause: error },
      );
    }

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new AiError(
        `AI ${label} 호출 실패 — HTTP ${response.status} ${body.slice(0, ERROR_BODY_CHARS)}`,
      );
    }

    return await response.json().catch((error: unknown) => {
      throw new AiError(`AI ${label} 응답이 JSON 이 아니다`, { cause: error });
    });
  }

  /** 응답 검증. 형식이 어긋나면 던져 호출자가 값을 쓰지 못하게 한다. */
  private parse<S extends z.ZodType>(
    schema: S,
    payload: unknown,
    label: string,
  ): z.infer<S> {
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new AiError(
        `AI ${label} 응답 형식 불일치 — ${z.prettifyError(parsed.error).slice(0, ERROR_BODY_CHARS)}`,
      );
    }
    return parsed.data;
  }
}

/** AI 의 a/b 를 원정/홈으로 되돌린다. 보낼 때 `awayTeam → team_a` 로 맞춘 것의 역이다. */
function toBrief(response: PregameResponse): PregameBrief {
  return {
    away: toTeamBrief(
      response.team_a,
      response.news_summary_a,
      response.recent_form_a,
      response.head_to_head_a,
    ),
    home: toTeamBrief(
      response.team_b,
      response.news_summary_b,
      response.recent_form_b,
      response.head_to_head_b,
    ),
  };
}

function toTeamBrief(
  rank: TeamRank,
  newsSummary: string,
  recentForm: string | null,
  headToHead: string | null,
): PregameTeamBrief {
  return {
    team: rank.team,
    rank: rank.rank ?? null,
    wins: rank.w ?? null,
    losses: rank.l ?? null,
    draws: rank.d ?? null,
    winRate: rank.wpct ?? null,
    gamesBehind: rank.gb ?? null,
    newsSummary,
    recentForm,
    headToHead,
  };
}
