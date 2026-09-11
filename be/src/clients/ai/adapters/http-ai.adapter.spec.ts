import { AiError } from '../ai.port';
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
 */

const BASE_URL = 'http://ai.test:8000';
/** 일정 조회 타임아웃. 사전 정보(1000)와 **다른 값**이라 섞이면 테스트가 잡는다. */
const SCHEDULE_TIMEOUT_MS = 2000;

/** `GET /api/pregame` 정상 응답 (`models/pregame.py` 와 같은 8필드) */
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
};

function mockFetch(
  impl: (url: URL) => Promise<Response> | Response,
): jest.SpyInstance {
  return jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation((input: RequestInfo | URL) =>
      Promise.resolve(impl(input as URL)),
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
      1000,
      SCHEDULE_TIMEOUT_MS,
    ).fetchPregameBrief({
      awayTeam: '두산',
      homeTeam: 'LG',
    });

    expect(seen).toHaveLength(1);
    const url = seen[0];
    expect(url?.pathname).toBe('/api/pregame');
    expect(url?.searchParams.get('team_a')).toBe('두산');
    expect(url?.searchParams.get('team_b')).toBe('LG');
  });

  it('응답의 a/b 를 원정/홈으로 되돌린다', async () => {
    mockFetch(() => jsonResponse(RESPONSE));

    const result = await new HttpAiAdapter(
      BASE_URL,
      1000,
      SCHEDULE_TIMEOUT_MS,
    ).fetchPregameBrief({
      awayTeam: '두산',
      homeTeam: 'LG',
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
    });
    expect(result.home.team).toBe('LG');
    expect(result.home.newsSummary).toBe('LG 불펜 소식');
    expect(result.home.headToHead).toBe('2승 0무 4패');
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
      1000,
      SCHEDULE_TIMEOUT_MS,
    ).fetchPregameBrief({
      awayTeam: '두산',
      homeTeam: 'LG',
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
      1000,
      SCHEDULE_TIMEOUT_MS,
    ).fetchPregameBrief({
      awayTeam: '두산',
      homeTeam: 'LG',
    });

    expect(result.away.recentForm).toBeNull();
    expect(result.home.headToHead).toBeNull();
    // 한 칸이 비었다고 응답 전체가 버려지면 그 경기의 사전 정보가 영영 안 채워진다.
    expect(result.away.rank).toBe('3');
    expect(result.away.newsSummary).toBe('두산 선발 발표');
    expect(result.home.recentForm).toBe('최근 5경기 4승 1패');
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
        1000,
        SCHEDULE_TIMEOUT_MS,
      ).fetchPregameBrief({
        awayTeam: '두산',
        homeTeam: 'LG',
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
      1000,
      SCHEDULE_TIMEOUT_MS,
    ).fetchPregameBrief({
      awayTeam: '두산',
      homeTeam: 'LG',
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
        1000,
        SCHEDULE_TIMEOUT_MS,
      ).fetchPregameBrief({
        awayTeam: '두산',
        homeTeam: 'LG',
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
        },
      ],
    };

    it('date 를 쿼리로 보내고 응답을 도메인 모양으로 눕힌다', async () => {
      const fetchSpy = mockFetch(() => jsonResponse(SCHEDULE));

      const result = await new HttpAiAdapter(
        BASE_URL,
        1000,
        SCHEDULE_TIMEOUT_MS,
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
          },
        ],
      });
    });

    it('휴식일(games: [])은 실패가 아니다', async () => {
      mockFetch(() => jsonResponse({ date: '2026-09-11', games: [] }));

      const result = await new HttpAiAdapter(
        BASE_URL,
        1000,
        SCHEDULE_TIMEOUT_MS,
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
        1000,
        SCHEDULE_TIMEOUT_MS,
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
        1000,
        SCHEDULE_TIMEOUT_MS,
      ).fetchSchedule({ date: '2026-09-11' });

      expect(result.games[0]?.status).toBe('서스펜디드');
    });

    it.each([400, 502])('HTTP %s 는 AiError 다', async (status) => {
      // 400 날짜 형식 오류 · 502 스크래퍼 실패. 둘 다 "이번 회차를 포기" 로 대응이 같다.
      mockFetch(() => jsonResponse({ detail: '실패' }, status));

      const call = new HttpAiAdapter(
        BASE_URL,
        1000,
        SCHEDULE_TIMEOUT_MS,
      ).fetchSchedule({ date: '2026-09-11' });

      await expect(call).rejects.toBeInstanceOf(AiError);
      await expect(call).rejects.toThrow(
        `AI 경기 일정 조회 실패 — HTTP ${status}`,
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
        1000,
        SCHEDULE_TIMEOUT_MS,
      ).fetchSchedule({ date: '2026-09-11' });

      // 1000 이 나오면 사전 정보용 값이 새어 들어온 것이다.
      await expect(call).rejects.toThrow(`timeout ${SCHEDULE_TIMEOUT_MS}ms`);
    });

    it('games 키가 빠지면 던진다', async () => {
      mockFetch(() => jsonResponse({ date: '2026-09-11' }));

      const call = new HttpAiAdapter(
        BASE_URL,
        1000,
        SCHEDULE_TIMEOUT_MS,
      ).fetchSchedule({ date: '2026-09-11' });

      await expect(call).rejects.toBeInstanceOf(AiError);
      await expect(call).rejects.toThrow('형식 불일치');
    });
  });
});
