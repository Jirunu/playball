import { AiError, type AskQuestionParams } from '../ai.port';
import { HttpAiAdapter } from './http-ai.adapter';

/**
 * AI 서버 HTTP 어댑터 (S15P21A503-504).
 *
 * ## 이 스펙이 보는 것 둘
 *
 * 1. **a/b ↔ 원정/홈 변환**. 이 변환이 뒤집히면 두 팀의 정보가 서로 바뀐 채로 저장되는데,
 *    경기당 한 번만 저장되므로 **그 상태가 그대로 굳는다.** 화면에 나가기 전까지 아무도
 *    모른다.
 * 2. **실패가 전부 `AiError` 로 나오는가**. 잡이 이걸로 "저장하지 않고 다음에 다시" 를
 *    판단한다. 새는 예외가 있으면 스케줄러의 `catch` 까지 올라가 그 회차가 통째로 멈춘다.
 * 3. **값 없음(`null`)과 계약 위반(키 누락)을 가르는가** (S15P21A503-522). 전자를 후자로
 *    취급하면 전적 한 칸 때문에 응답 전체가 버려진다.
 * 4. **질의응답이 계약대로 나가는가** (S15P21A503-182). 특히 경기 유무로 `game_id`·팀명
 *    **세 키가 통째로 갈리는 것**(S15P21A503-719)과, 두 타임아웃이 각자의 호출에 붙는 것.
 */

const BASE_URL = 'http://ai.test:8000';

/**
 * 타임아웃 넷을 **모두 다른 값으로** 둔다. 같은 값이면 생성자 인자가 뒤바뀌어도 테스트가
 * 통과한다 — 그러면 화면이 기다리는 챗봇이 60초짜리가 되는 사고를 못 잡는다.
 */
const PREGAME_TIMEOUT = 1000;
const QNA_TIMEOUT = 500;
const SCHEDULE_TIMEOUT = 2000;
const RECAP_TIMEOUT = 3000;

/**
 * `GET /api/pregame` 정상 응답 (`models/pregame.py` 와 같은 16필드).
 *
 * 뒤쪽 여덟 칸이 S15P21A503-597 이 더한 것이다. `team_record_*` 에는 **BE 가 버리는 세 칸**
 * (`team`·`season_record`·`recent_form`)도 넣어 둔다 — 실제 AI 응답에 있는 값이고, 빼면
 * "버린다" 를 검증할 수 없다.
 */
const RESPONSE = {
  team_a: {
    team: '두산',
    rank: '3',
    w: '70',
    l: '50',
    d: '2',
    wpct: '0.583',
    gb: '4.5',
  },
  team_b: {
    team: 'LG',
    rank: '1',
    w: '80',
    l: '40',
    d: '2',
    wpct: '0.667',
    gb: '0.0',
  },
  news_summary_a: '두산 선발 발표',
  news_summary_b: 'LG 불펜 소식',
  recent_form_a: '최근 5경기 3승 2패',
  recent_form_b: '최근 5경기 4승 1패',
  head_to_head_a: '4승 0무 2패',
  head_to_head_b: '2승 0무 4패',
  recent_lineup_a: [
    { order: 1, position: '중견수', player: '두산1번', war: 1.2 },
    { order: 2, position: '좌익수', player: '두산2번', war: null },
  ],
  recent_lineup_b: [
    { order: 1, position: '중견수', player: 'LG1번', war: 3.6 },
  ],
  key_players_a: [
    {
      category: 'win_contribution',
      rank: '1위',
      player: '두산타자',
      value: '+41.0% (07월19일)',
      detail: '4타수 2안타',
    },
    {
      category: 'avg',
      rank: '1위',
      player: '두산타자2',
      value: '0.308',
      detail: null,
    },
  ],
  key_players_b: [
    {
      category: 'win_contribution',
      rank: '1위',
      player: 'LG타자',
      value: '+28.8% (03월29일)',
      detail: null,
    },
    {
      category: 'avg',
      rank: '1위',
      player: 'LG타자2',
      value: '0.289',
      detail: null,
    },
  ],
  team_record_a: {
    team: '롯데',
    season_record: '53승 69패 2무',
    recent_form: '승패패승패',
    era: 4.82,
    avg: 0.269,
    avg_runs_scored: 4.7,
    avg_runs_allowed: 5.3,
  },
  team_record_b: {
    team: '삼성',
    season_record: '70승 50패 2무',
    recent_form: '승승패승패',
    era: 4.18,
    avg: 0.278,
    avg_runs_scored: 5.7,
    avg_runs_allowed: 4.5,
  },
  starter_analysis_a: {
    pitcher: {
      player: '두산선발',
      style: '우투우타',
      record: '시즌 3승 9패 VS LG 1패',
      era: 5.01,
      war: 1.36,
      games: 22,
      avg_innings: 5.1,
      qs: 9,
      whip: 1.51,
    },
    pitches: [{ type: '직구', usage_rate: '35.2%', avg_speed: '145.3km/h' }],
  },
  starter_analysis_b: {
    pitcher: {
      player: 'LG선발',
      style: '좌투좌타',
      record: '시즌 10승 4패',
      era: 2.9,
      war: 4.1,
      games: 24,
      avg_innings: 6.0,
      qs: 18,
      whip: 1.05,
    },
    pitches: [
      { type: '체인지업', usage_rate: '21.7%', avg_speed: '135.5km/h' },
    ],
  },
};

function mockFetch(
  impl: (url: URL, init?: RequestInit) => Promise<Response> | Response,
): jest.SpyInstance {
  return jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation((input: RequestInfo | URL, init?: RequestInit) =>
      Promise.resolve(impl(input as URL, init)),
    );
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('HttpAiAdapter', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('원정을 team_a, 홈을 team_b 로 보낸다', async () => {
    const seen: URL[] = [];
    mockFetch((url) => {
      seen.push(url);
      return jsonResponse(RESPONSE);
    });

    await new HttpAiAdapter(
      BASE_URL,
      PREGAME_TIMEOUT,
      QNA_TIMEOUT,
      SCHEDULE_TIMEOUT,
      RECAP_TIMEOUT,
    ).fetchPregameBrief({
      awayTeam: '두산',
      homeTeam: 'LG',
      gameId: '42',
    });

    expect(seen).toHaveLength(1);
    const url = seen[0];
    expect(url?.pathname).toBe('/api/pregame');
    expect(url?.searchParams.get('team_a')).toBe('두산');
    expect(url?.searchParams.get('team_b')).toBe('LG');
    // 응답에는 안 쓰이는 값이다. 이 쿼리가 있어야 AI 가 챗봇 쪽 사전요약 캐시를 채우고,
    // 그래야 `askQuestion` 이 같은 키로 찾는다 (S15P21A503-719).
    expect(url?.searchParams.get('game_id')).toBe('42');
  });

  it('응답의 a/b 를 원정/홈으로 되돌린다', async () => {
    mockFetch(() => jsonResponse(RESPONSE));

    const result = await new HttpAiAdapter(
      BASE_URL,
      PREGAME_TIMEOUT,
      QNA_TIMEOUT,
      SCHEDULE_TIMEOUT,
      RECAP_TIMEOUT,
    ).fetchPregameBrief({
      awayTeam: '두산',
      homeTeam: 'LG',
      gameId: '42',
    });

    expect(result.away).toEqual({
      team: '두산',
      rank: '3',
      wins: '70',
      losses: '50',
      draws: '2',
      winRate: '0.583',
      gamesBehind: '4.5',
      newsSummary: '두산 선발 발표',
      recentForm: '최근 5경기 3승 2패',
      headToHead: '4승 0무 2패',
      recentLineup: [
        { order: 1, position: '중견수', player: '두산1번', war: 1.2 },
        { order: 2, position: '좌익수', player: '두산2번', war: null },
      ],
      keyPlayers: [
        {
          category: 'win_contribution',
          rank: '1위',
          player: '두산타자',
          value: '+41.0% (07월19일)',
          detail: '4타수 2안타',
        },
        {
          category: 'avg',
          rank: '1위',
          player: '두산타자2',
          value: '0.308',
          detail: null,
        },
      ],
      // `team`·`seasonRecord`·`recentForm` 이 없다 — 있으면 `toEqual` 이 잡는다.
      teamRecord: {
        era: 4.82,
        avg: 0.269,
        avgRunsScored: 4.7,
        avgRunsAllowed: 5.3,
      },
      starterAnalysis: {
        pitcher: {
          player: '두산선발',
          style: '우투우타',
          record: '시즌 3승 9패 VS LG 1패',
          era: 5.01,
          war: 1.36,
          games: 22,
          avgInnings: 5.1,
          qs: 9,
          whip: 1.51,
        },
        pitches: [{ type: '직구', usageRate: '35.2%', avgSpeed: '145.3km/h' }],
      },
    });
    expect(result.home.team).toBe('LG');
    expect(result.home.newsSummary).toBe('LG 불펜 소식');
    expect(result.home.headToHead).toBe('2승 0무 4패');
    // 새 네 칸도 a/b 가 뒤바뀌지 않았는지 본다. 뒤바뀌면 두 팀의 라인업이 서로 바뀐 채로
    // 저장되고, 경기당 한 번 저장이라 그대로 굳는다.
    expect(result.home.recentLineup).toEqual([
      { order: 1, position: '중견수', player: 'LG1번', war: 3.6 },
    ]);
    expect(result.home.starterAnalysis?.pitcher.player).toBe('LG선발');
  });

  it('순위 칸이 null 이어도 받는다 (순위표에 없는 신생 팀 등)', async () => {
    mockFetch(() =>
      jsonResponse({
        ...RESPONSE,
        team_a: {
          team: '두산',
          rank: null,
          w: null,
          l: null,
          d: null,
          wpct: null,
          gb: null,
        },
      }),
    );

    const result = await new HttpAiAdapter(
      BASE_URL,
      PREGAME_TIMEOUT,
      QNA_TIMEOUT,
      SCHEDULE_TIMEOUT,
      RECAP_TIMEOUT,
    ).fetchPregameBrief({
      awayTeam: '두산',
      homeTeam: 'LG',
      gameId: '42',
    });

    expect(result.away.rank).toBeNull();
    expect(result.away.wins).toBeNull();
    // 문자열 칸은 그대로 온다.
    expect(result.away.newsSummary).toBe('두산 선발 발표');
  });

  it('전적 칸이 null 이어도 나머지를 버리지 않는다', async () => {
    // S15P21A503-518 이후 AI 가 주는 모양 — 스크래퍼에 최근 경기 기록이 없거나
    // 맞대결 기록이 없으면 그 칸만 null 이다.
    mockFetch(() =>
      jsonResponse({ ...RESPONSE, recent_form_a: null, head_to_head_b: null }),
    );

    const result = await new HttpAiAdapter(
      BASE_URL,
      PREGAME_TIMEOUT,
      QNA_TIMEOUT,
      SCHEDULE_TIMEOUT,
      RECAP_TIMEOUT,
    ).fetchPregameBrief({
      awayTeam: '두산',
      homeTeam: 'LG',
      gameId: '42',
    });

    expect(result.away.recentForm).toBeNull();
    expect(result.home.headToHead).toBeNull();
    // 한 칸이 비었다고 응답 전체가 버려지면 그 경기의 사전 정보가 영영 안 채워진다.
    expect(result.away.rank).toBe('3');
    expect(result.away.newsSummary).toBe('두산 선발 발표');
    expect(result.home.recentForm).toBe('최근 5경기 4승 1패');
  });

  /**
   * S15P21A503-597 이 더한 여덟 칸.
   *
   * 여기서 보는 것은 **"값을 옮긴다" 가 아니라 "옮기지 않기로 한 것들"** 이다 — 키가 없는
   * 옛 이미지, 탭 하나만 실패한 부분 성공, 양 팀 비대칭, 버리는 세 칸. 전부 정상 200 안에서
   * 일어나는 일이라 오류로 드러나지 않고, 틀리면 경기당 한 번 저장돼 그대로 굳는다.
   */
  describe('라인업·키플레이어·전력분석 (S15P21A503-597)', () => {
    /** 여덟 칸이 통째로 빠진 옛 응답. 롤백 이미지·옛 로컬 컨테이너에서 실제로 온다. */
    const WITHOUT_EXTRAS = {
      team_a: RESPONSE.team_a,
      team_b: RESPONSE.team_b,
      news_summary_a: RESPONSE.news_summary_a,
      news_summary_b: RESPONSE.news_summary_b,
      recent_form_a: RESPONSE.recent_form_a,
      recent_form_b: RESPONSE.recent_form_b,
      head_to_head_a: RESPONSE.head_to_head_a,
      head_to_head_b: RESPONSE.head_to_head_b,
    };

    function fetchBrief() {
      return new HttpAiAdapter(
        BASE_URL,
        PREGAME_TIMEOUT,
        QNA_TIMEOUT,
        SCHEDULE_TIMEOUT,
        RECAP_TIMEOUT,
      ).fetchPregameBrief({ awayTeam: '두산', homeTeam: 'LG', gameId: '42' });
    }

    it('여덟 칸이 통째로 빠져도 응답을 버리지 않는다', async () => {
      mockFetch(() => jsonResponse(WITHOUT_EXTRAS));

      const result = await fetchBrief();

      // 던지면 그 경기의 사전 정보가 영영 안 채워진다 (`stadium` -555 와 같은 판단).
      expect(result.away.recentLineup).toBeNull();
      expect(result.away.keyPlayers).toBeNull();
      expect(result.away.teamRecord).toBeNull();
      expect(result.away.starterAnalysis).toBeNull();
      expect(result.home.starterAnalysis).toBeNull();
      // 기존 열 칸은 멀쩡해야 한다.
      expect(result.away.rank).toBe('3');
      expect(result.home.newsSummary).toBe('LG 불펜 소식');
    });

    it('탭 하나만 실패한 부분 성공에서 나머지를 살린다', async () => {
      // AI 문서는 "8개가 한꺼번에 null" 이라고 하지만, 스크래퍼는 탭을 순서대로 클릭하며
      // 마지막이 라인업이라 **라인업만 비는 응답**이 실제 경로다. 넷을 묶어 판정하면
      // 나머지 셋까지 같이 버려진다.
      mockFetch(() =>
        jsonResponse({
          ...RESPONSE,
          recent_lineup_a: null,
          recent_lineup_b: null,
        }),
      );

      const result = await fetchBrief();

      expect(result.away.recentLineup).toBeNull();
      expect(result.home.recentLineup).toBeNull();
      expect(result.away.keyPlayers).toHaveLength(2);
      expect(result.away.teamRecord?.era).toBe(4.82);
      expect(result.home.starterAnalysis?.pitcher.player).toBe('LG선발');
    });

    it('키플레이어 수가 양 팀에서 다르면 양쪽 다 null 이다', async () => {
      // 스크래퍼가 한쪽 셀만 파싱 실패하면 원정 2명 / 홈 1명이 정상 200 으로 나온다.
      // 그대로 흘리면 한 팀 선수만 더 보여서 비교가 기운다.
      mockFetch(() =>
        jsonResponse({
          ...RESPONSE,
          key_players_b: RESPONSE.key_players_b.slice(0, 1),
        }),
      );

      const result = await fetchBrief();

      expect(result.away.keyPlayers).toBeNull();
      expect(result.home.keyPlayers).toBeNull();
      // 키플레이어만 눕힌다 — 나머지 셋은 멀쩡하다.
      expect(result.away.recentLineup).toHaveLength(2);
      expect(result.away.teamRecord).not.toBeNull();
    });

    it('라인업 수는 양 팀에서 달라도 그대로 둔다', async () => {
      // 키플레이어와 갈리는 자리다. 라인업은 "크롤링된 만큼" 이라 개수 차이가 정상이고,
      // 타순은 고른 선수가 아니라 위치 목록이라 한쪽이 길어도 편향이 되지 않는다.
      mockFetch(() => jsonResponse(RESPONSE));

      const result = await fetchBrief();

      expect(result.away.recentLineup).toHaveLength(2);
      expect(result.home.recentLineup).toHaveLength(1);
    });

    it('팀명·시즌성적·최근5경기는 teamRecord 에 싣지 않는다', async () => {
      mockFetch(() => jsonResponse(RESPONSE));

      const result = await fetchBrief();

      // 셋 다 이 응답에 같은 사실이 이미 있다. 두 번 실으면 화면이 어느 쪽을 믿을지 정해야 한다.
      expect(result.away.teamRecord).toEqual({
        era: 4.82,
        avg: 0.269,
        avgRunsScored: 4.7,
        avgRunsAllowed: 5.3,
      });
    });

    it('구종만 비면 빈 배열로 둔다 — starterAnalysis 를 null 로 만들지 않는다', async () => {
      // "구종 정보 없음" 과 "선발투수 정보 자체가 없음" 은 화면이 접을 범위가 다르다.
      mockFetch(() =>
        jsonResponse({
          ...RESPONSE,
          starter_analysis_a: { ...RESPONSE.starter_analysis_a, pitches: [] },
        }),
      );

      const result = await fetchBrief();

      expect(result.away.starterAnalysis).not.toBeNull();
      expect(result.away.starterAnalysis?.pitches).toEqual([]);
      expect(result.away.starterAnalysis?.pitcher.whip).toBe(1.51);
    });
  });

  it.each([
    ['404 (순위표에 없는 팀명)', 404],
    ['502 (순위표 조회 실패)', 502],
  ])(
    '%s 를 AiError 로 바꾸고 상태 코드를 메시지에 싣는다',
    async (_, status) => {
      mockFetch(() => jsonResponse({ detail: '오류' }, status));

      const call = new HttpAiAdapter(
        BASE_URL,
        PREGAME_TIMEOUT,
        QNA_TIMEOUT,
        SCHEDULE_TIMEOUT,
        RECAP_TIMEOUT,
      ).fetchPregameBrief({
        awayTeam: '두산',
        homeTeam: 'LG',
        gameId: '42',
      });

      // 분류를 나누지 않는다 — 둘 다 "저장하지 않고 다음에 다시" 로 대응이 같다.
      await expect(call).rejects.toBeInstanceOf(AiError);
      await expect(call).rejects.toThrow(`HTTP ${status}`);
    },
  );

  it('연결 실패·타임아웃도 AiError 다', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(
        new DOMException(
          'The operation was aborted due to timeout',
          'TimeoutError',
        ),
      );

    const call = new HttpAiAdapter(
      BASE_URL,
      PREGAME_TIMEOUT,
      QNA_TIMEOUT,
      SCHEDULE_TIMEOUT,
      RECAP_TIMEOUT,
    ).fetchPregameBrief({
      awayTeam: '두산',
      homeTeam: 'LG',
      gameId: '42',
    });

    await expect(call).rejects.toBeInstanceOf(AiError);
    await expect(call).rejects.toThrow('timeout 1000ms');
  });

  it.each(['news_summary_b', 'recent_form_a'])(
    '%s 키가 빠지면 저장되기 전에 던진다',
    async (missingKey) => {
      // 통과시키면 undefined 가 섞인 JSON 이 저장되고, 경기당 한 번만 만들어지므로
      // 그 상태가 굳는다. `recent_form_a` 는 값이 null 로 올 수는 있어도 (위 케이스)
      // 키 자체가 없는 건 계약 위반이다 — 스키마가 `.nullish()` 가 아니라 `.nullable()`
      // 인 이유가 이것이다.
      const broken: Record<string, unknown> = { ...RESPONSE };
      delete broken[missingKey];
      mockFetch(() => jsonResponse(broken));

      const call = new HttpAiAdapter(
        BASE_URL,
        PREGAME_TIMEOUT,
        QNA_TIMEOUT,
        SCHEDULE_TIMEOUT,
        RECAP_TIMEOUT,
      ).fetchPregameBrief({
        awayTeam: '두산',
        homeTeam: 'LG',
        gameId: '42',
      });

      await expect(call).rejects.toBeInstanceOf(AiError);
      await expect(call).rejects.toThrow('형식 불일치');
    },
  );

  /**
   * `GET /api/schedule` (S15P21A503-490).
   *
   * 사전 정보와 성질이 다른 자리가 둘이다.
   *
   * 1. **`starts_at` 이 `null` 이거나 못 읽는 값일 수 있다.** `Invalid Date` 를 통과시키면
   *    Prisma 가 저장 시점에 던지거나 이상한 값이 `kbo_games` 에 들어간다.
   * 2. **`status` 를 여기서 막지 않는다.** 모르는 상태 하나 때문에 그날 일정 전체를 버리면
   *    멀쩡한 나머지 경기까지 사라진다. 거르는 것은 워커의 몫이다.
   */
  describe('fetchSchedule', () => {
    const SCHEDULE = {
      date: '2026-09-11',
      games: [
        {
          away_team: '두산',
          home_team: 'LG',
          starts_at: '2026-09-11T18:30:00+09:00',
          status: 'SCHEDULED',
          away_score: null,
          home_score: null,
          stadium: '잠실야구장',
        },
      ],
    };

    it('date 를 쿼리로 보내고 응답을 도메인 모양으로 눕힌다', async () => {
      const fetchSpy = mockFetch(() => jsonResponse(SCHEDULE));

      const result = await new HttpAiAdapter(
        BASE_URL,
        PREGAME_TIMEOUT,
        QNA_TIMEOUT,
        SCHEDULE_TIMEOUT,
        RECAP_TIMEOUT,
      ).fetchSchedule({ date: '2026-09-11' });

      const url = (fetchSpy.mock.calls[0] as unknown as [URL])[0];
      expect(url.pathname).toBe('/api/schedule');
      expect(url.searchParams.get('date')).toBe('2026-09-11');

      expect(result).toEqual({
        date: '2026-09-11',
        games: [
          {
            awayTeam: '두산',
            homeTeam: 'LG',
            startsAt: new Date('2026-09-11T09:30:00.000Z'),
            status: 'SCHEDULED',
            awayScore: null,
            homeScore: null,
            stadium: '잠실야구장',
          },
        ],
      });
    });

    /**
     * 구장 (S15P21A503-555).
     *
     * 지금 AI 는 `stadium: str` 필수라 항상 보낸다. 그런데도 세 모양을 전부 받아 주는 것은
     * **키가 없는 이미지가 도는 경로가 남아 있기** 때문이다 — 배포 healthcheck 실패 시의
     * 롤백과 로컬의 옛 `ai` 컨테이너. 여기서 막으면 구장 하나 때문에 **그날 일정 전체**가
     * 버려지고 이벤트가 하나도 생기지 않는다.
     *
     * 빈 문자열은 다른 이유다 — 스크래퍼가 빈 셀을 `get_text(strip=True)` 로 읽어 `""` 를
     * 준다. 그대로 저장하면 "구장 없음" 이 `NULL` 과 `''` 두 모양으로 갈린다.
     */
    it.each([
      ['키가 아예 없으면 (550 이전 AI)', {}],
      ['null 이면', { stadium: null }],
      ['빈 문자열이면 (스크래퍼의 빈 셀)', { stadium: '' }],
    ])('stadium 이 %s null 로 눕고 응답은 버리지 않는다', async (_l, patch) => {
      const game = { ...SCHEDULE.games[0] };
      delete (game as { stadium?: unknown }).stadium;

      mockFetch(() =>
        jsonResponse({
          date: '2026-09-11',
          games: [{ ...game, ...patch }],
        }),
      );

      const result = await new HttpAiAdapter(
        BASE_URL,
        PREGAME_TIMEOUT,
        QNA_TIMEOUT,
        SCHEDULE_TIMEOUT,
        RECAP_TIMEOUT,
      ).fetchSchedule({ date: '2026-09-11' });

      expect(result.games).toHaveLength(1);
      expect(result.games[0]?.stadium).toBeNull();
      // 나머지 칸은 멀쩡해야 한다 — 구장 하나가 경기를 못 쓰게 만들면 안 된다.
      expect(result.games[0]?.awayTeam).toBe('두산');
    });

    it('휴식일(games: [])은 실패가 아니다', async () => {
      mockFetch(() => jsonResponse({ date: '2026-09-11', games: [] }));

      const result = await new HttpAiAdapter(
        BASE_URL,
        PREGAME_TIMEOUT,
        QNA_TIMEOUT,
        SCHEDULE_TIMEOUT,
        RECAP_TIMEOUT,
      ).fetchSchedule({ date: '2026-09-11' });

      expect(result.games).toEqual([]);
    });

    it.each([
      ['null 이면', null],
      ['못 읽는 값이면', '미정'],
    ])('starts_at 이 %s startsAt 이 null 이다', async (_label, startsAt) => {
      // 둘 다 BE 입장에서 대응이 같다 — 시각을 모르니 이벤트를 만들 수 없다.
      mockFetch(() =>
        jsonResponse({
          date: '2026-09-11',
          games: [{ ...SCHEDULE.games[0], starts_at: startsAt }],
        }),
      );

      const result = await new HttpAiAdapter(
        BASE_URL,
        PREGAME_TIMEOUT,
        QNA_TIMEOUT,
        SCHEDULE_TIMEOUT,
        RECAP_TIMEOUT,
      ).fetchSchedule({ date: '2026-09-11' });

      expect(result.games[0]?.startsAt).toBeNull();
    });

    it('모르는 상태값이어도 응답 전체를 버리지 않는다', async () => {
      // AI 의 변환표는 3종뿐이고 모르는 값은 한글 원본을 그대로 흘려보낸다. 여기서 막으면
      // 그 한 경기 때문에 그날 일정이 통째로 사라진다 — 거르는 것은 워커가 한다.
      mockFetch(() =>
        jsonResponse({
          date: '2026-09-11',
          games: [{ ...SCHEDULE.games[0], status: '서스펜디드' }],
        }),
      );

      const result = await new HttpAiAdapter(
        BASE_URL,
        PREGAME_TIMEOUT,
        QNA_TIMEOUT,
        SCHEDULE_TIMEOUT,
        RECAP_TIMEOUT,
      ).fetchSchedule({ date: '2026-09-11' });

      expect(result.games[0]?.status).toBe('서스펜디드');
    });

    it.each([400, 502])('HTTP %s 는 AiError 다', async (status) => {
      // 400 날짜 형식 오류 · 502 스크래퍼 실패. 둘 다 "이번 회차를 포기" 로 대응이 같다.
      mockFetch(() => jsonResponse({ detail: '실패' }, status));

      const call = new HttpAiAdapter(
        BASE_URL,
        PREGAME_TIMEOUT,
        QNA_TIMEOUT,
        SCHEDULE_TIMEOUT,
        RECAP_TIMEOUT,
      ).fetchSchedule({ date: '2026-09-11' });

      await expect(call).rejects.toBeInstanceOf(AiError);
      await expect(call).rejects.toThrow(
        `AI 경기 일정 호출 실패 — HTTP ${status}`,
      );
    });

    it('사전 정보와 다른 타임아웃을 쓴다', async () => {
      jest
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(
          new DOMException('aborted due to timeout', 'TimeoutError'),
        );

      const call = new HttpAiAdapter(
        BASE_URL,
        PREGAME_TIMEOUT,
        QNA_TIMEOUT,
        SCHEDULE_TIMEOUT,
        RECAP_TIMEOUT,
      ).fetchSchedule({ date: '2026-09-11' });

      // 1000 이 나오면 사전 정보용 값이 새어 들어온 것이다.
      await expect(call).rejects.toThrow(`timeout ${SCHEDULE_TIMEOUT}ms`);
    });

    it('끝난 경기의 점수 두 칸을 싣는다 (S15P21A503-494)', async () => {
      // 복기 생성 잡이 종료 여부와 점수를 **이 응답으로만** 판정한다. 여기서 버리면
      // 그 잡은 판정할 근거가 사라진다 (kbo_games.status 는 끝난 경기도 SCHEDULED 다).
      mockFetch(() =>
        jsonResponse({
          date: '2026-09-10',
          games: [
            {
              ...SCHEDULE.games[0],
              status: 'FINISHED',
              away_score: 5,
              home_score: 2,
            },
          ],
        }),
      );

      const result = await new HttpAiAdapter(
        BASE_URL,
        PREGAME_TIMEOUT,
        QNA_TIMEOUT,
        SCHEDULE_TIMEOUT,
        RECAP_TIMEOUT,
      ).fetchSchedule({ date: '2026-09-10' });

      expect(result.games[0]?.awayScore).toBe(5);
      expect(result.games[0]?.homeScore).toBe(2);
    });

    it('점수 키가 빠지면 던진다', async () => {
      // `.nullish()` 가 아니라 `.nullable()` 인 이유. AI 라우터가 두 칸을 명시로 채우므로
      // 키가 없는 것은 계약 위반이고, 0 으로 눕혀 통과시키면 0:0 복기가 만들어진다.
      mockFetch(() =>
        jsonResponse({
          date: '2026-09-10',
          games: [
            {
              away_team: '두산',
              home_team: 'LG',
              starts_at: null,
              status: 'FINISHED',
              home_score: 2,
            },
          ],
        }),
      );

      const call = new HttpAiAdapter(
        BASE_URL,
        PREGAME_TIMEOUT,
        QNA_TIMEOUT,
        SCHEDULE_TIMEOUT,
        RECAP_TIMEOUT,
      ).fetchSchedule({ date: '2026-09-10' });

      await expect(call).rejects.toBeInstanceOf(AiError);
      await expect(call).rejects.toThrow('형식 불일치');
    });

    it('games 키가 빠지면 던진다', async () => {
      mockFetch(() => jsonResponse({ date: '2026-09-11' }));

      const call = new HttpAiAdapter(
        BASE_URL,
        PREGAME_TIMEOUT,
        QNA_TIMEOUT,
        SCHEDULE_TIMEOUT,
        RECAP_TIMEOUT,
      ).fetchSchedule({ date: '2026-09-11' });

      await expect(call).rejects.toBeInstanceOf(AiError);
      await expect(call).rejects.toThrow('형식 불일치');
    });
  });

  describe('질의응답 (S15P21A503-182)', () => {
    const ask = (game?: AskQuestionParams['game']) =>
      new HttpAiAdapter(
        BASE_URL,
        PREGAME_TIMEOUT,
        QNA_TIMEOUT,
        SCHEDULE_TIMEOUT,
        RECAP_TIMEOUT,
      ).askQuestion({
        question: '두산 선발 누구야?',
        sessionId: '42:abc123',
        game,
      });

    /** 보낸 요청 본문을 JSON 으로 꺼낸다. */
    function sentBody(init: RequestInit | undefined): unknown {
      // `body` 는 `BodyInit` 이라 스트림일 수도 있다. 문자열인 것부터 확인하지 않으면
      // 뒤의 JSON.parse 가 '[object Object]' 를 읽고 엉뚱하게 실패한다.
      const body: unknown = init?.body;
      expect(typeof body).toBe('string');
      return JSON.parse(body as string);
    }

    it('경기가 붙어 있으면 game_id·team_a·team_b 까지 보낸다', async () => {
      let seenUrl: URL | undefined;
      let seenInit: RequestInit | undefined;
      mockFetch((url, init) => {
        seenUrl = url;
        seenInit = init;
        return jsonResponse({
          answer: '벤자민입니다.',
          guardrail_triggered: false,
        });
      });

      await ask({ id: 777n, awayTeam: '두산', homeTeam: 'LG' });

      expect(seenUrl?.pathname).toBe('/qna');
      expect(seenInit?.method).toBe('POST');

      // 세션 키 안의 번호(`42`)와 `game_id`(`777`)를 **일부러 다른 숫자로 둔다.** 같은
      // 값으로 두면 `kbo_games.id` 자리에 다른 ID 를 넣는 버그가 통과한다.
      expect(sentBody(seenInit)).toEqual({
        question: '두산 선발 누구야?',
        session_id: '42:abc123',
        game_id: '777',
        team_a: '두산',
        team_b: 'LG',
      });
    });

    it('경기가 없으면 세 키를 아예 싣지 않는다', async () => {
      let seenInit: RequestInit | undefined;
      mockFetch((_url, init) => {
        seenInit = init;
        return jsonResponse({
          answer: '벤자민입니다.',
          guardrail_triggered: false,
        });
      });

      await ask();

      // `null` 이나 빈 문자열로 채우지 않는다. AI 는 `game_id` 의 **유무**로 사전요약 경로를
      // 탈지 정하는데(`_fetch_pregame_evidence`), 빈 문자열을 보내면 그 판정이 흐려진다.
      expect(sentBody(seenInit)).toEqual({
        question: '두산 선발 누구야?',
        session_id: '42:abc123',
      });
    });

    it('guardrail_triggered 를 isGuardrailTriggered 로 옮긴다', async () => {
      mockFetch(() =>
        jsonResponse({
          answer: '예측은 하지 않아요.',
          guardrail_triggered: true,
        }),
      );

      await expect(ask()).resolves.toEqual({
        answer: '예측은 하지 않아요.',
        isGuardrailTriggered: true,
      });
    });

    /**
     * 챗봇에 사전 정보용 타임아웃(60초)이 붙으면 **화면이 1분을 기다린다.** 생성자 인자가
     * 뒤바뀌어도 에러가 안 나는 자리라 값으로 확인한다.
     */
    it('사전 정보가 아니라 질의응답 타임아웃을 쓴다', async () => {
      jest
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(
          new DOMException(
            'The operation was aborted due to timeout',
            'TimeoutError',
          ),
        );

      await expect(ask()).rejects.toThrow(`timeout ${QNA_TIMEOUT}ms`);
    });

    it.each([
      ['5xx', 503],
      ['4xx', 422],
    ])('%s 응답을 AiError 로 바꾼다', async (_, status) => {
      mockFetch(() => jsonResponse({ detail: '오류' }, status));

      // 계약 §2-2 가 챗봇의 실패를 502 하나로 확정했으므로 여기서도 나누지 않는다.
      await expect(ask()).rejects.toBeInstanceOf(AiError);
      await expect(ask()).rejects.toThrow(`HTTP ${status}`);
    });

    it('answer 키가 빠지면 던진다', async () => {
      mockFetch(() => jsonResponse({ guardrail_triggered: false }));

      await expect(ask()).rejects.toThrow('형식 불일치');
    });
  });

  describe('경기 복기 (S15P21A503-494)', () => {
    const recap = () =>
      new HttpAiAdapter(
        BASE_URL,
        PREGAME_TIMEOUT,
        QNA_TIMEOUT,
        SCHEDULE_TIMEOUT,
        RECAP_TIMEOUT,
      ).createRecap({
        gameDate: '2026-09-10',
        awayTeam: 'SSG',
        homeTeam: '두산',
        awayScore: 1,
        homeScore: 0,
      });

    it('POST /api/recap 로 날짜·팀·점수를 snake_case 로 보낸다', async () => {
      let seenUrl: URL | undefined;
      let seenInit: RequestInit | undefined;
      mockFetch((url, init) => {
        seenUrl = url;
        seenInit = init;
        return jsonResponse({ summary: '잠실에서 열린 경기에서 …' });
      });

      const result = await recap();

      expect(seenUrl?.pathname).toBe('/api/recap');
      expect(seenInit?.method).toBe('POST');

      const body: unknown = seenInit?.body;
      expect(typeof body).toBe('string');

      // 점수 두 칸이 빠지면 AI 의 RecapRequest 검증이 422 로 떨어진다 — 필수 인자다.
      expect(JSON.parse(body as string)).toEqual({
        game_date: '2026-09-10',
        away_team: 'SSG',
        home_team: '두산',
        away_score: 1,
        home_score: 0,
      });
      expect(result).toEqual({ summary: '잠실에서 열린 경기에서 …' });
    });

    it('502 를 AiError 로 바꾼다', async () => {
      // AI 가 스크래퍼의 실패 안내 문구를 200 대신 502 로 바꿔 준다 (S15P21A503-499).
      // 여기서 던져야 워커가 그 문구를 ai_contents 에 영구 저장하지 않는다.
      mockFetch(() =>
        jsonResponse({ detail: '요약 생성에 실패했습니다' }, 502),
      );

      await expect(recap()).rejects.toBeInstanceOf(AiError);
      await expect(recap()).rejects.toThrow(
        'AI 경기 복기 호출 실패 — HTTP 502',
      );
    });

    it('다른 셋과 다른 타임아웃을 쓴다', async () => {
      jest
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(
          new DOMException('aborted due to timeout', 'TimeoutError'),
        );

      // AI 쪽 상한이 60초(httpx 30초 × 2단계)라, 사전 정보용 값이 새어 들어오면
      // 502 가 오기 직전에 BE 가 먼저 끊는다.
      await expect(recap()).rejects.toThrow(`timeout ${RECAP_TIMEOUT}ms`);
    });

    it('summary 키가 빠지면 던진다', async () => {
      mockFetch(() => jsonResponse({}));

      await expect(recap()).rejects.toThrow('형식 불일치');
    });
  });
});
