import { KboRelayError } from '../kbo-relay.port';
import { NaverKboRelayAdapter } from './naver-kbo-relay.adapter';

/**
 * 네이버 중계 어댑터 (S15P21A503-496).
 *
 * ## 이 스펙이 지키는 것 넷
 *
 * 1. **정규화가 프로토타입과 같은 값을 낸다.** 이식이 목적인 티켓이라 값이 달라지면
 *    이식 자체가 실패한 것이다.
 * 2. **경기 전에도 스코어보드가 나온다.** 중계가 `null` 이어도 200 이어야 한다 — 마감 후
 *    경기 시작 전 구간이 화면에 실제로 있다.
 * 3. **캐시가 실패를 담지 않고, 만료된 것을 버린다.** 실패를 담으면 3초 동안 전 사용자가
 *    502 를 보고(S15P21A503-452 와 같은 함정), 안 버리면 시즌 내내 키가 쌓인다.
 * 4. **구조가 깨지면 조용히 200 이 아니라 `KboRelayError` 다.** 비공식 API 라 무공지로
 *    바뀔 수 있는데, 정규화의 방어적 기본값이 빈 스코어보드를 200 으로 내보내면 아무도
 *    모른 채 화면만 빈다.
 */

const GAME_ID = '20260911NCHH02026';

/** `/schedule/games` 목록 응답의 경기 하나. 구장·선발이 비어 있는 것이 실제 모양이다. */
const LIST_GAME = {
  gameId: GAME_ID,
  categoryId: 'kbo',
  homeTeamName: '한화',
  homeTeamScore: 0,
  awayTeamName: 'NC',
  awayTeamScore: 0,
  statusCode: 'STARTED',
  gameDateTime: '2026-09-11T18:30:00',
  stadium: null,
  homeStarterName: null,
};

/** 단건 응답. 목록에 없던 칸이 채워져 있다. */
const DETAIL_GAME = {
  ...LIST_GAME,
  stadium: '대전',
  weatherInfo: { weather: '맑음' },
  broadChannel: 'SPOTV',
  homeStarterName: '류현진',
  awayStarterName: '하트',
  homeTeamRheb: [2, 6, 0, 3],
  awayTeamRheb: [3, 8, 1, 4],
};

const RELAY_DATA = {
  gameId: GAME_ID,
  inn: 7,
  // '0' = 원정 공격 = 초
  homeOrAway: '0',
  inningScore: { home: { '1': '0', '2': '2' }, away: { '1': '1' } },
  currentGameState: {
    homeScore: '2',
    awayScore: '3',
    pitcher: 'P1',
    batter: 'B1',
    ball: '2',
    strike: '1',
    out: '1',
    base1: '1',
    base2: '0',
    base3: '',
  },
  homeEntry: { batter: [], pitcher: [] },
  awayEntry: { batter: [], pitcher: [] },
  homeLineup: {
    batter: [],
    pitcher: [
      {
        name: '류현진',
        pcode: 'P1',
        inn: '6',
        er: 2,
        kk: 7,
        seasonEra: '3.21',
      },
    ],
  },
  awayLineup: {
    batter: [
      {
        name: '박건우',
        pcode: 'B1',
        posName: '중견수',
        batOrder: 1,
        seqno: 1,
        ab: 3,
        hit: 1,
        rbi: 1,
        pa: 4,
        todayHra: 0.333,
        seasonHra: 0.312,
      },
    ],
    pitcher: [],
  },
  textRelays: [
    {
      title: '1회초',
      no: 1,
      inn: 1,
      homeOrAway: '0',
      textOptions: [
        { text: '1번타자 박건우', seqno: 1 },
        { text: '====', seqno: 2 },
      ],
    },
    {
      title: '7회초',
      no: 2,
      inn: 7,
      homeOrAway: '0',
      textOptions: [
        {
          text: '3구 스트라이크',
          seqno: 10,
          type: 1,
          pitchNum: 1,
          pitchResult: 'S',
          speed: 148,
          stuff: '직구',
        },
      ],
      ptsOptions: [
        { ballcount: 1, crossPlateX: -0.2, topSz: 3.5, bottomSz: 1.5 },
      ],
      metricOption: { homeTeamWinRate: 62.4, awayTeamWinRate: 37.6 },
    },
  ],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** 네이버 봉투를 씌운다. 어댑터는 `result` 안쪽만 본다. */
function envelope(result: unknown): Response {
  return jsonResponse({ code: 200, success: true, result });
}

/** `fetch` 의 첫 인자에서 URL 문자열을 꺼낸다. `Request` 객체일 수도 있다. */
function urlOf(input: RequestInfo | URL): string {
  if (input instanceof URL) return input.href;
  return typeof input === 'string' ? input : input.url;
}

type Routes = Record<string, () => Response>;

/** 경로별 응답을 정해 주는 fetch 목. 호출된 경로 목록을 함께 돌려준다. */
function mockRoutes(routes: Routes): { calls: string[] } {
  const calls: string[] = [];
  jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation((input: RequestInfo | URL) => {
      const url = urlOf(input);
      calls.push(url);
      const respond = Object.entries(routes).find(([route]) =>
        url.includes(route),
      )?.[1];
      if (!respond) throw new Error(`예상치 못한 호출: ${url}`);
      return Promise.resolve(respond());
    });
  return { calls };
}

const HAPPY_ROUTES: Routes = {
  '/relay': () => envelope({ textRelayData: RELAY_DATA }),
  [`/schedule/games/${GAME_ID}`]: () => envelope({ game: DETAIL_GAME }),
  '/schedule/games?': () => envelope({ games: [LIST_GAME] }),
};

const PARAMS = { gameDate: '2026-09-11', awayTeam: 'NC', homeTeam: '한화' };

afterEach(() => jest.restoreAllMocks());

describe('정규화', () => {
  it('중계가 있으면 스코어·볼카운트·주자를 중계에서 읽는다', async () => {
    mockRoutes(HAPPY_ROUTES);

    const snapshot = await new NaverKboRelayAdapter().fetchSnapshot(PARAMS);

    expect(snapshot).not.toBeNull();
    expect(snapshot?.awayScore).toBe(3);
    expect(snapshot?.homeScore).toBe(2);
    expect(snapshot?.inning).toBe(7);
    expect(snapshot?.topBottom).toBe('top');
    expect(snapshot?.ball).toBe(2);
    // base1='1' 은 주자 있음, base2='0' 과 base3='' 은 둘 다 없음이다.
    expect(snapshot?.bases).toEqual({
      first: true,
      second: false,
      third: false,
    });
  });

  it('이닝 라인은 양 팀 칸 수를 맞추고 빈 이닝을 "-" 로 채운다', async () => {
    mockRoutes(HAPPY_ROUTES);

    const snapshot = await new NaverKboRelayAdapter().fetchSnapshot(PARAMS);

    expect(snapshot?.inningLine).toEqual({
      home: ['0', '2'],
      away: ['1', '-'],
    });
  });

  it('타자·투수 기록과 RHEB 를 만든다', async () => {
    mockRoutes(HAPPY_ROUTES);

    const snapshot = await new NaverKboRelayAdapter().fetchSnapshot(PARAMS);

    // 앞의 0 을 떼는 야구 관례 표기.
    expect(snapshot?.batterStats).toEqual({
      name: '박건우',
      pcode: 'B1',
      seasonAvg: '.312',
      todayLine: '3타수 1안타 1타점',
    });
    expect(snapshot?.pitcherStats?.todayLine).toBe('6이닝 2자책 7K');
    expect(snapshot?.awayRheb).toEqual({ r: 3, h: 8, e: 1, b: 4 });
  });

  it('구분선을 버리고 최신순으로 중계를 모은다', async () => {
    mockRoutes(HAPPY_ROUTES);

    const snapshot = await new NaverKboRelayAdapter().fetchSnapshot(PARAMS);

    expect(snapshot?.recentPlays).toEqual(['3구 스트라이크', '1번타자 박건우']);
    expect(snapshot?.inningPlays).toEqual([
      { inning: 1, topBottom: 'top', texts: ['1번타자 박건우'] },
      { inning: 7, topBottom: 'top', texts: ['3구 스트라이크'] },
    ]);
  });

  it('투구는 번호 앞의 "N구" 를 떼고 PTS 와 잇는다', async () => {
    mockRoutes(HAPPY_ROUTES);

    const snapshot = await new NaverKboRelayAdapter().fetchSnapshot(PARAMS);

    expect(snapshot?.currentAtBatPitches).toEqual([
      {
        num: 1,
        result: 'S',
        resultText: '스트라이크',
        stuff: '직구',
        speedKmh: 148,
        x: -0.2,
        // 운동학 계산에 필요한 값이 없으면 높이는 null 이다.
        z: null,
        topSz: 3.5,
        bottomSz: 1.5,
        stance: null,
      },
    ]);
  });

  it('승리 확률을 최신 타석에서 읽는다', async () => {
    mockRoutes(HAPPY_ROUTES);

    const snapshot = await new NaverKboRelayAdapter().fetchSnapshot(PARAMS);

    expect(snapshot?.winRate).toEqual({ home: 62.4, away: 37.6 });
  });

  it('승리 확률이 0/0 센티널뿐이면 null 이다', async () => {
    mockRoutes({
      ...HAPPY_ROUTES,
      '/relay': () =>
        envelope({
          textRelayData: {
            ...RELAY_DATA,
            textRelays: RELAY_DATA.textRelays.map((relay) => ({
              ...relay,
              metricOption: { homeTeamWinRate: 0, awayTeamWinRate: 0 },
            })),
          },
        }),
    });

    const snapshot = await new NaverKboRelayAdapter().fetchSnapshot(PARAMS);

    expect(snapshot?.winRate).toBeNull();
  });
});

describe('경기 전', () => {
  it('중계가 null 이어도 스코어보드를 채운다', async () => {
    mockRoutes({
      ...HAPPY_ROUTES,
      '/relay': () => envelope({ textRelayData: null }),
    });

    const snapshot = await new NaverKboRelayAdapter().fetchSnapshot(PARAMS);

    // 일정으로 채울 수 있는 칸은 그대로 나간다.
    expect(snapshot?.stadium).toBe('대전');
    expect(snapshot?.homeStarter).toBe('류현진');
    // 중계 유래 필드만 빈다.
    expect(snapshot?.inning).toBe(1);
    expect(snapshot?.topBottom).toBe('top');
    expect(snapshot?.recentPlays).toEqual([]);
    expect(snapshot?.lineups).toBeNull();
    expect(snapshot?.batterStats).toBeNull();
    expect(snapshot?.winRate).toBeNull();
  });
});

describe('경기 찾기', () => {
  it('팀명이 맞는 경기가 없으면 null 이다 — 예외가 아니다', async () => {
    mockRoutes(HAPPY_ROUTES);

    const snapshot = await new NaverKboRelayAdapter().fetchSnapshot({
      ...PARAMS,
      awayTeam: '두산',
    });

    expect(snapshot).toBeNull();
  });

  it('같은 날 시범경기(kbaseballetc)를 집지 않는다', async () => {
    mockRoutes({
      ...HAPPY_ROUTES,
      '/schedule/games?': () =>
        envelope({ games: [{ ...LIST_GAME, categoryId: 'kbaseballetc' }] }),
    });

    const snapshot = await new NaverKboRelayAdapter().fetchSnapshot(PARAMS);

    expect(snapshot).toBeNull();
  });

  it('단건 보강이 실패해도 목록 값으로 진행한다', async () => {
    mockRoutes({
      ...HAPPY_ROUTES,
      [`/schedule/games/${GAME_ID}`]: () => jsonResponse({}, 500),
    });

    const snapshot = await new NaverKboRelayAdapter().fetchSnapshot(PARAMS);

    // 보강에서 오던 칸만 빈다.
    expect(snapshot?.stadium).toBeNull();
    expect(snapshot?.homeStarter).toBeNull();
    // 나머지는 그대로 나간다.
    expect(snapshot?.awayScore).toBe(3);
    expect(snapshot?.homeTeamName).toBe('한화');
  });
});

describe('실패', () => {
  it.each([
    ['HTTP 5xx', () => jsonResponse({}, 503)],
    ['success:false 봉투', () => jsonResponse({ code: 500, success: false })],
    ['JSON 이 아닌 본문', () => new Response('<html>', { status: 200 })],
  ])('%s 는 KboRelayError 다', async (_label, respond) => {
    mockRoutes({ '/schedule/games?': respond });

    await expect(
      new NaverKboRelayAdapter().fetchSnapshot(PARAMS),
    ).rejects.toBeInstanceOf(KboRelayError);
  });

  it('연결 자체가 실패하면 KboRelayError 다', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('TimeoutError'));

    await expect(
      new NaverKboRelayAdapter().fetchSnapshot(PARAMS),
    ).rejects.toBeInstanceOf(KboRelayError);
  });

  it('구조가 깨지면 조용히 200 이 아니라 KboRelayError 다', async () => {
    // textRelays 가 통째로 사라진 경우 — 비공식 API 가 무공지로 바뀌면 이렇게 온다.
    const withoutRelays: Partial<typeof RELAY_DATA> = { ...RELAY_DATA };
    delete withoutRelays.textRelays;
    mockRoutes({
      ...HAPPY_ROUTES,
      '/relay': () => envelope({ textRelayData: withoutRelays }),
    });

    await expect(
      new NaverKboRelayAdapter().fetchSnapshot(PARAMS),
    ).rejects.toBeInstanceOf(KboRelayError);
  });

  it('오류 메시지에 어느 호출인지와 상태 코드가 담긴다', async () => {
    mockRoutes({ '/schedule/games?': () => jsonResponse({}, 503) });

    await expect(
      new NaverKboRelayAdapter().fetchSnapshot(PARAMS),
    ).rejects.toThrow(/503.*schedule\/games/s);
  });
});

describe('캐시', () => {
  it('3초 안의 같은 경로는 네이버를 다시 부르지 않는다', async () => {
    const { calls } = mockRoutes(HAPPY_ROUTES);
    const adapter = new NaverKboRelayAdapter();

    await adapter.fetchSnapshot(PARAMS);
    await adapter.fetchSnapshot(PARAMS);

    // 경로 3종 × 1회. 두 번째 호출은 전부 캐시에서 나온다.
    expect(calls).toHaveLength(3);
  });

  it('동시에 들어온 요청을 한 건으로 합친다', async () => {
    const { calls } = mockRoutes(HAPPY_ROUTES);
    const adapter = new NaverKboRelayAdapter();

    await Promise.all([
      adapter.fetchSnapshot(PARAMS),
      adapter.fetchSnapshot(PARAMS),
      adapter.fetchSnapshot(PARAMS),
    ]);

    expect(calls).toHaveLength(3);
  });

  it('🔴 실패를 캐시하지 않는다 — 한 번 실패해도 다음 호출은 성공한다', async () => {
    let first = true;
    jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation((input: RequestInfo | URL) => {
        const url = urlOf(input);
        if (url.includes('/schedule/games?') && first) {
          first = false;
          return Promise.resolve(jsonResponse({}, 503));
        }
        const respond = Object.entries(HAPPY_ROUTES).find(([route]) =>
          url.includes(route),
        )?.[1];
        if (!respond) throw new Error(`예상치 못한 호출: ${url}`);
        return Promise.resolve(respond());
      });

    const adapter = new NaverKboRelayAdapter();

    await expect(adapter.fetchSnapshot(PARAMS)).rejects.toBeInstanceOf(
      KboRelayError,
    );
    // 실패가 담겼다면 3초 동안 이것도 502 로 돌아온다.
    await expect(adapter.fetchSnapshot(PARAMS)).resolves.not.toBeNull();
  });

  it('🔴 만료된 항목이 쌓이지 않는다', async () => {
    jest.useFakeTimers();
    try {
      mockRoutes(HAPPY_ROUTES);
      const adapter = new NaverKboRelayAdapter();
      const cache = (adapter as unknown as { cache: Map<string, unknown> })
        .cache;

      await adapter.fetchSnapshot(PARAMS);
      expect(cache.size).toBe(3);

      // TTL 을 넘긴 뒤 다른 날짜를 부르면 앞의 세 줄은 버려져야 한다.
      jest.setSystemTime(Date.now() + 10_000);
      await adapter.fetchSnapshot({ ...PARAMS, gameDate: '2026-09-12' });

      expect(cache.size).toBe(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it('🔴 정규화가 캐시된 값을 오염시키지 않는다', async () => {
    mockRoutes(HAPPY_ROUTES);
    const adapter = new NaverKboRelayAdapter();

    // 같은 캐시 줄을 두 번 정규화한다. 제자리 정렬이 있으면 두 번째가 달라진다.
    const first = await adapter.fetchSnapshot(PARAMS);
    const second = await adapter.fetchSnapshot(PARAMS);

    expect(second?.recentPlays).toEqual(first?.recentPlays);
    expect(second?.inningPlays).toEqual(first?.inningPlays);
  });
});
