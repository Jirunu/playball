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
  type CreateRecapParams,
  type DailySchedule,
  type FetchPregameBriefParams,
  type FetchScheduleParams,
  type GameRecap,
  type KeyPlayer,
  type LineupEntry,
  type PregameBrief,
  type PregameTeamBrief,
  type ScheduleGame,
  type StarterAnalysis,
  type TeamRecord,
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

/** `LineupEntry` (S15P21A503-597). `war` 만 AI 쪽에서 `float | None` 이다. */
const lineupEntrySchema = z.object({
  order: z.number(),
  position: z.string(),
  player: z.string(),
  war: z.number().nullish(),
});

/** `KeyPlayer` (S15P21A503-597). `category` 를 `z.enum` 으로 좁히지 않는 이유는 포트 주석에. */
const keyPlayerSchema = z.object({
  category: z.string(),
  rank: z.string(),
  player: z.string(),
  value: z.string().nullish(),
  detail: z.string().nullish(),
});

/**
 * `TeamRecord` (S15P21A503-597). **AI 가 주는 일곱 칸 중 넷만 적는다.**
 *
 * `team`·`season_record`·`recent_form` 은 이미 `TeamRankInfo`·`recent_form_a/b` 에 같은
 * 사실이 있다(포트의 `TeamRecord` 주석). **버리는 코드를 따로 쓰지 않는다** — zod 는 스키마에
 * 없는 키를 잘라내므로, 여기 안 적는 것이 곧 버리는 것이다.
 */
const teamRecordSchema = z.object({
  era: z.number().nullish(),
  avg: z.number().nullish(),
  avg_runs_scored: z.number().nullish(),
  avg_runs_allowed: z.number().nullish(),
});

/** `PitcherRecord` (S15P21A503-597). 아홉 칸 전부 AI 쪽 기본값이 `None` 이다. */
const pitcherRecordSchema = z.object({
  player: z.string().nullish(),
  style: z.string().nullish(),
  record: z.string().nullish(),
  era: z.number().nullish(),
  war: z.number().nullish(),
  games: z.number().nullish(),
  avg_innings: z.number().nullish(),
  qs: z.number().nullish(),
  whip: z.number().nullish(),
});

/**
 * `StarterAnalysis` (S15P21A503-597).
 *
 * `pitches` 만 `.nullish()` 가 아니다. AI 라우터가 `data.get("pitches") or []` 로 **항상
 * 배열을 채워** 보내므로 키가 빠지면 계약 위반이 맞다. 빈 배열은 정상값이라 그대로 싣는다.
 */
const starterAnalysisSchema = z.object({
  pitcher: pitcherRecordSchema,
  pitches: z.array(
    z.object({
      type: z.string(),
      usage_rate: z.string(),
      avg_speed: z.string(),
    }),
  ),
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
  // S15P21A503-597 이 더한 여덟 칸. 전적 네 칸과 달리 `.nullish()` 다 — `stadium`(-555)과
  // 같은 이유로, **키가 통째로 없는 응답이 실제로 도는 경로가 둘 남아 있다**(배포
  // healthcheck 실패 시 롤백 이미지 · 옛 로컬 `ai` 컨테이너). `.nullable()` 로 막으면
  // 라인업 키 하나 때문에 그 경기의 사전 정보가 통째로 버려지고, 수집은 경기당 한 번뿐이라
  // 다시 채울 기회가 없다.
  recent_lineup_a: z.array(lineupEntrySchema).nullish(),
  recent_lineup_b: z.array(lineupEntrySchema).nullish(),
  key_players_a: z.array(keyPlayerSchema).nullish(),
  key_players_b: z.array(keyPlayerSchema).nullish(),
  team_record_a: teamRecordSchema.nullish(),
  team_record_b: teamRecordSchema.nullish(),
  starter_analysis_a: starterAnalysisSchema.nullish(),
  starter_analysis_b: starterAnalysisSchema.nullish(),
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

/**
 * `GET /api/schedule` 응답 (`ai/server/src/kbo_ai_server/models/schedule.py`)
 *
 * `starts_at` 은 `.nullable()` 이다 — 취소·시각 미정일 때 AI 가 정직하게 비운다.
 * `status` 는 `z.string()` 그대로 받는다. 여기서 `z.enum(KBO_GAME_STATUSES)` 로 막으면
 * **모르는 상태 하나 때문에 그날 일정 전체가 버려진다** — 나머지 경기는 멀쩡한데도.
 * 경기 단위로 걸러내는 것이 맞아서 검증은 워커가 한다.
 *
 * 점수 두 칸은 `kbo_games` 에 저장하지 않는다 — 그래도 받는다. **복기 생성 잡
 * (S15P21A503-494)이 종료 여부와 점수를 이 응답으로 판정하기 때문이다.** `kbo_games.status`
 * 로는 판정할 수 없다(일정 수집이 지난 날짜를 다시 받지 않아 끝난 경기도 `SCHEDULED` 로
 * 남는다). 일정 수집 잡은 이 두 칸을 그냥 안 본다.
 *
 * `starts_at` 과 달리 `.nullish()` 가 아니라 `.nullable()` 인 것은 의도다 — AI 의 `GameInfo`
 * 는 pydantic 기본값에 기대지 않고 **라우터가 두 칸을 명시로 채우므로**, 키가 빠지면 그건
 * 계약 위반이 맞다 (`recent_form_a` 와 같은 판단).
 *
 * `stadium` 만 `.nullish()` 다 (S15P21A503-555). 지금 AI 는 `stadium: str` 필수라 항상
 * 보내지만, **키가 통째로 없는 이미지가 도는 경로가 둘 남아 있다** — 배포 healthcheck 실패
 * 시의 롤백(`infra/deploy/deploy-compose.sh` 의 `old_ai_image`)과 로컬의 옛 `ai` 컨테이너다.
 * `.nullable()` 로 막으면 **구장 키 하나 때문에 그날 일정 전체가 버려지고** 이벤트가 하나도
 * 생기지 않는다. `status` 를 `z.enum` 으로 좁히지 않은 것과 같은 판단이다.
 */
const scheduleResponseSchema = z.object({
  date: z.string(),
  games: z.array(
    z.object({
      away_team: z.string(),
      home_team: z.string(),
      starts_at: z.string().nullable(),
      status: z.string(),
      away_score: z.number().nullable(),
      home_score: z.number().nullable(),
      stadium: z.string().nullish(),
    }),
  ),
});

type ScheduleResponse = z.infer<typeof scheduleResponseSchema>;

/** `POST /api/recap` 응답 (`ai/server/src/kbo_ai_server/models/recap.py`) */
const recapResponseSchema = z.object({
  summary: z.string(),
});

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
   * **타임아웃이 넷인 것은 네 호출의 성격이 다르기 때문이다** (S15P21A503-504 · -490 · -494).
   * 사전 정보는 백그라운드 잡이 기다리는 수십 초짜리, 질의응답은 화면이 기다리는 것,
   * 경기 일정은 AI 가 스크래퍼를 부르는 30초를 기다려야 하는 백그라운드 호출이고,
   * 복기는 AI 안에서 그 30초짜리가 **두 번 연달아** 도는 호출이다 (`env.schema.ts` 참고).
   */
  constructor(
    private readonly baseUrl: string,
    private readonly pregameTimeoutMs: number,
    private readonly qnaTimeoutMs: number,
    private readonly scheduleTimeoutMs: number,
    private readonly recapTimeoutMs: number,
  ) {}

  async fetchPregameBrief(
    params: FetchPregameBriefParams,
  ): Promise<PregameBrief> {
    const url = new URL('/api/pregame', this.baseUrl);
    url.searchParams.set('team_a', params.awayTeam);
    url.searchParams.set('team_b', params.homeTeam);
    // 응답에는 영향이 없다. AI 가 이 값을 받으면 응답을 만든 김에 챗봇 쪽 사전요약 캐시를
    // 백그라운드로 채운다 (S15P21A503-719 · 포트의 `gameId` 주석).
    url.searchParams.set('game_id', params.gameId);

    const payload = await this.send(url, this.pregameTimeoutMs, '사전 정보');
    return toBrief(this.parse(pregameResponseSchema, payload, '사전 정보'));
  }

  async askQuestion(params: AskQuestionParams): Promise<AiAnswer> {
    const url = new URL('/qna', this.baseUrl);

    const payload = await this.send(url, this.qnaTimeoutMs, '질의응답', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        question: params.question,
        session_id: params.sessionId,
        // 경기가 붙은 이벤트에서만 실린다 (S15P21A503-719). **셋을 같이 얹는다** — AI 는
        // `game_id` 없이 온 팀명을 조용히 무시하고, `game_id` 만 오면 캐시가 없을 때
        // 근거를 다시 만들 재료가 없다 (`qna_service._fetch_pregame_evidence`).
        ...(params.game && {
          game_id: params.game.id.toString(),
          team_a: params.game.awayTeam,
          team_b: params.game.homeTeam,
        }),
      }),
    });

    const parsed = this.parse(qnaResponseSchema, payload, '질의응답');
    return {
      answer: parsed.answer,
      isGuardrailTriggered: parsed.guardrail_triggered,
    };
  }

  async fetchSchedule(params: FetchScheduleParams): Promise<DailySchedule> {
    const url = new URL('/api/schedule', this.baseUrl);
    url.searchParams.set('date', params.date);

    const payload = await this.send(url, this.scheduleTimeoutMs, '경기 일정');
    return toSchedule(this.parse(scheduleResponseSchema, payload, '경기 일정'));
  }

  async createRecap(params: CreateRecapParams): Promise<GameRecap> {
    const url = new URL('/api/recap', this.baseUrl);

    const payload = await this.send(url, this.recapTimeoutMs, '경기 복기', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        game_date: params.gameDate,
        away_team: params.awayTeam,
        home_team: params.homeTeam,
        away_score: params.awayScore,
        home_score: params.homeScore,
      }),
    });

    // 실패는 502 로 와서 `send` 가 이미 던졌다. 여기까지 온 문구는 저장해도 되는 값이다.
    return this.parse(recapResponseSchema, payload, '경기 복기');
  }

  /**
   * 타임아웃을 걸어 호출하고 JSON 본문까지 꺼낸다.
   *
   * `AbortSignal.timeout` 이 발화하면 `fetch` 가 `TimeoutError` 로 거절하므로, 연결 실패와
   * 같은 자리에서 잡힌다 — 둘의 대응이 같기 때문에 나누지 않는다 (`AiError` 주석 참고).
   *
   * @param label 오류 메시지 앞머리. 로그만 보고 어느 호출이 실패했는지 갈린다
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

/** AI 의 snake_case 일정을 도메인 모양으로 눕힌다. */
function toSchedule(response: ScheduleResponse): DailySchedule {
  return {
    date: response.date,
    games: response.games.map(toScheduleGame),
  };
}

function toScheduleGame(game: ScheduleResponse['games'][number]): ScheduleGame {
  return {
    awayTeam: game.away_team,
    homeTeam: game.home_team,
    startsAt: toStartsAt(game.starts_at),
    status: game.status,
    awayScore: game.away_score,
    homeScore: game.home_score,
    // `??` 가 아니라 `||` 다. 스크래퍼가 빈 구장 셀을 `get_text(strip=True)` 로 읽어
    // **`null` 이 아닌 `""`** 를 주고, 그 값은 AI 변환표에도 없어 그대로 흘러온다. 저장하면
    // "구장 없음" 이 `NULL` 과 `''` 두 모양이 되어 한쪽이 `IS NULL` 에서 빠진다.
    stadium: game.stadium || null,
  };
}

/**
 * ISO 8601 문자열을 `Date` 로 바꾼다. **파싱 실패도 `null` 이다.**
 *
 * `new Date('아무거나')` 는 던지지 않고 `Invalid Date` 를 돌려준다. 그대로 통과시키면
 * Prisma 가 저장 시점에 던지거나 `kbo_games.startsAt` 에 이상한 값이 들어간다. 여기서
 * 눕혀 두면 워커의 "`startsAt` 이 없는 경기" 경로가 그대로 받아 준다 — AI 가 시각을 못
 * 준 것과 못 읽는 시각을 준 것은 **BE 입장에서 대응이 같다.**
 */
function toStartsAt(raw: string | null): Date | null {
  if (raw === null) return null;

  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/** AI 의 a/b 를 원정/홈으로 되돌린다. 보낼 때 `awayTeam → team_a` 로 맞춘 것의 역이다. */
function toBrief(response: PregameResponse): PregameBrief {
  // 양 팀을 같이 봐야 정해지는 값이라 팀별 변환 밖에서 먼저 구한다.
  const [keyPlayersA, keyPlayersB] = toBalancedKeyPlayers(
    response.key_players_a,
    response.key_players_b,
  );

  return {
    away: toTeamBrief({
      rank: response.team_a,
      newsSummary: response.news_summary_a,
      recentForm: response.recent_form_a,
      headToHead: response.head_to_head_a,
      lineup: response.recent_lineup_a,
      keyPlayers: keyPlayersA,
      teamRecord: response.team_record_a,
      starter: response.starter_analysis_a,
    }),
    home: toTeamBrief({
      rank: response.team_b,
      newsSummary: response.news_summary_b,
      recentForm: response.recent_form_b,
      headToHead: response.head_to_head_b,
      lineup: response.recent_lineup_b,
      keyPlayers: keyPlayersB,
      teamRecord: response.team_record_b,
      starter: response.starter_analysis_b,
    }),
  };
}

/**
 * 한 팀 몫의 입력. **인자 나열이 아니라 객체다** (S15P21A503-597).
 *
 * 칸이 여덟이 되면서 같은 타입의 인자가 줄줄이 붙었는데, 이 파일에서 제일 비싼 실수가
 * **a/b 를 뒤바꿔 넘기는 것**이다 — 경기당 한 번 저장되고 그대로 굳어 화면에 나가기 전까지
 * 아무도 모른다. 이름을 붙여 자리 바뀜이 눈에 띄게 한다.
 */
interface TeamBriefInput {
  rank: TeamRank;
  newsSummary: string;
  recentForm: string | null;
  headToHead: string | null;
  lineup: PregameResponse['recent_lineup_a'];
  keyPlayers: KeyPlayer[] | null;
  teamRecord: PregameResponse['team_record_a'];
  starter: PregameResponse['starter_analysis_a'];
}

function toTeamBrief(input: TeamBriefInput): PregameTeamBrief {
  const { rank } = input;

  return {
    team: rank.team,
    rank: rank.rank ?? null,
    wins: rank.w ?? null,
    losses: rank.l ?? null,
    draws: rank.d ?? null,
    winRate: rank.wpct ?? null,
    gamesBehind: rank.gb ?? null,
    newsSummary: input.newsSummary,
    recentForm: input.recentForm,
    headToHead: input.headToHead,
    recentLineup: input.lineup?.map(toLineupEntry) ?? null,
    keyPlayers: input.keyPlayers,
    teamRecord: toTeamRecord(input.teamRecord),
    starterAnalysis: toStarterAnalysis(input.starter),
  };
}

/**
 * 키플레이어를 **양 팀 개수가 같을 때만** 통과시킨다 (S15P21A503-597).
 *
 * 스크래퍼(`_parse_key_players`)가 한 행에서 원정·홈 셀을 따로 처리하고 파싱 실패한 쪽만
 * 건너뛴다 — **원정 9명 / 홈 8명**이 정상 응답으로 나갈 수 있다. 그대로 흘리면 한 팀에만
 * 더 많은 선수가 보여서 `ai/CLAUDE.md` 의 *"양 팀에 동일한 카테고리로 균형 있게"* 를 화면이
 * 어긴다. 화면이 막을 수 있는 자리가 아니라 여기서 눕힌다.
 *
 * **라인업에는 같은 검사를 걸지 않는다.** 저쪽은 개수가 크롤링된 만큼이라 차이가 정상이고,
 * 타순은 "고른 선수" 가 아니라 위치 목록이라 한 칸 빠진 것이 한 팀에 유리한 서술이 되지 않는다.
 */
function toBalancedKeyPlayers(
  a: PregameResponse['key_players_a'],
  b: PregameResponse['key_players_b'],
): [KeyPlayer[] | null, KeyPlayer[] | null] {
  if (!a || !b || a.length !== b.length) return [null, null];
  return [a.map(toKeyPlayer), b.map(toKeyPlayer)];
}

function toLineupEntry(entry: {
  order: number;
  position: string;
  player: string;
  war?: number | null;
}): LineupEntry {
  return {
    order: entry.order,
    position: entry.position,
    player: entry.player,
    war: entry.war ?? null,
  };
}

function toKeyPlayer(player: {
  category: string;
  rank: string;
  player: string;
  value?: string | null;
  detail?: string | null;
}): KeyPlayer {
  return {
    category: player.category,
    rank: player.rank,
    player: player.player,
    value: player.value ?? null,
    detail: player.detail ?? null,
  };
}

function toTeamRecord(
  record: PregameResponse['team_record_a'],
): TeamRecord | null {
  if (!record) return null;
  return {
    era: record.era ?? null,
    avg: record.avg ?? null,
    avgRunsScored: record.avg_runs_scored ?? null,
    avgRunsAllowed: record.avg_runs_allowed ?? null,
  };
}

function toStarterAnalysis(
  starter: PregameResponse['starter_analysis_a'],
): StarterAnalysis | null {
  if (!starter) return null;

  const { pitcher } = starter;
  return {
    pitcher: {
      player: pitcher.player ?? null,
      style: pitcher.style ?? null,
      record: pitcher.record ?? null,
      era: pitcher.era ?? null,
      war: pitcher.war ?? null,
      games: pitcher.games ?? null,
      avgInnings: pitcher.avg_innings ?? null,
      qs: pitcher.qs ?? null,
      whip: pitcher.whip ?? null,
    },
    // 빈 배열을 `null` 로 눕히지 않는다 — 포트의 `StarterAnalysis.pitches` 주석 참고.
    pitches: starter.pitches.map((pitch) => ({
      type: pitch.type,
      usageRate: pitch.usage_rate,
      avgSpeed: pitch.avg_speed,
    })),
  };
}
