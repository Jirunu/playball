import {
  buildBoard,
  buildTeamBoard,
  canonicalTeam,
  deriveEntry,
  type RankingAggregate,
} from './ranking-board';

/**
 * 랭킹 보드 조립 스펙 (S15P21A503-795).
 *
 * ## 무엇을 고정하나
 *
 * DB 를 타지 않는 **순수 계산**만 본다 — 정렬·순위 부여·최소 건수 필터·페이지·`me`·요약.
 * 질의가 돌려준 배열이 주어졌을 때 화면이 받을 봉투가 무엇인지가 전부 여기서 결정된다.
 *
 * 🔴 **적중률 계산식은 `claims.service.ts` 의 `computeHitStats` 와 같아야 한다.**
 * 모듈 경계(`no-cross-module-import`) 때문에 그 함수를 부를 수 없어 규칙을 복제했고,
 * 두 값이 실제로 같은지는 e2e 가 지킨다(계획서 §4-8). 여기서는 **반올림 자릿수**만 고정한다.
 */

/** 기본값이 채워진 집계 한 줄. 테스트마다 필요한 칸만 덮어쓴다. */
function agg(
  over: Omit<Partial<RankingAggregate>, 'userId'> & { userId: number | bigint },
): RankingAggregate {
  return {
    nickname: `회원${over.userId}`,
    supportedTeam: '한화',
    joinedAt: new Date('2026-08-01T00:00:00.000Z'),
    // 기본은 카드 미발행이다. 발행자가 필요한 스펙만 덮어쓴다 (S15P21A503-858).
    cardImageCid: null,
    settledBets: 10,
    hitBets: 5,
    staked: 100_000n,
    payout: 100_000n,
    hitStaked: 50_000n,
    bestPayout: 20_000n,
    firstSettledAt: new Date('2026-09-14T15:00:00.000Z'),
    lastSettledAt: new Date('2026-09-18T07:00:00.000Z'),
    ...over,
    userId: typeof over.userId === 'bigint' ? over.userId : BigInt(over.userId),
  };
}

/** 최소 건수·페이지를 매번 적지 않기 위한 기본 인자. */
function board(
  rows: RankingAggregate[],
  over: Partial<Parameters<typeof buildBoard>[0]> = {},
) {
  return buildBoard({
    rows,
    metric: 'HIT_RATE',
    minSettledBets: 3,
    viewerId: null,
    page: 1,
    size: 20,
    ...over,
  });
}

describe('deriveEntry — 집계 한 줄에서 지표를 뽑는다', () => {
  it('적중률을 소수점 4자리로 자른다 (claims 와 같은 규칙)', () => {
    const entry = deriveEntry(agg({ userId: 1, settledBets: 14, hitBets: 9 }));

    // 9/14 = 0.642857… → 0.6429
    expect(entry.hitRate).toBe(0.6429);
  });

  /**
   * 🔴 `0` 은 "다 틀렸다" 이고 `null` 은 "판정할 것이 없다" 다. 두 값을 섞으면 신규 회원에게
   * 0% 를 보여주게 된다 — `claims.service.ts` 가 같은 구분을 쓴다.
   */
  it('정산된 참여가 없으면 적중률이 null 이다', () => {
    const entry = deriveEntry(agg({ userId: 1, settledBets: 0, hitBets: 0 }));

    expect(entry.hitRate).toBeNull();
  });

  it('전부 틀리면 적중률이 null 이 아니라 0 이다', () => {
    const entry = deriveEntry(agg({ userId: 1, settledBets: 4, hitBets: 0 }));

    expect(entry.hitRate).toBe(0);
  });

  it('순수익은 BigInt 이고 음수가 될 수 있다', () => {
    const entry = deriveEntry(
      agg({ userId: 1, staked: 100_000n, payout: 88_000n }),
    );

    expect(entry.netProfit).toBe(-12_000n);
    expect(typeof entry.netProfit).toBe('bigint');
  });

  it('수익률은 원금 대비 증감이다', () => {
    const entry = deriveEntry(
      agg({ userId: 1, staked: 100_000n, payout: 125_000n }),
    );

    expect(entry.roi).toBe(0.25);
  });

  it('평균 베팅액은 BigInt 나눗셈이라 내림한다', () => {
    const entry = deriveEntry(
      agg({ userId: 1, staked: 100_000n, settledBets: 3 }),
    );

    // 100000 / 3 = 33333.33… → 33333
    expect(entry.avgStake).toBe(33_333n);
  });

  it('미적중 건수를 함께 준다', () => {
    const entry = deriveEntry(agg({ userId: 1, settledBets: 14, hitBets: 9 }));

    expect(entry.missBets).toBe(5);
  });
});

describe('buildBoard — 최소 참여 건수', () => {
  it('하한에 못 미치는 참여자는 순위에서 빠진다', () => {
    const result = board(
      [
        agg({ userId: 1, settledBets: 10, hitBets: 9 }),
        agg({ userId: 2, settledBets: 2, hitBets: 2 }),
      ],
      { minSettledBets: 3 },
    );

    expect(result.items.map((i) => i.userId)).toEqual([1n]);
    expect(result.totalElements).toBe(1);
  });

  it('하한값을 봉투에 실어 화면이 그대로 적을 수 있게 한다', () => {
    const result = board([agg({ userId: 1 })], { minSettledBets: 10 });

    expect(result.minSettledBets).toBe(10);
  });
});

describe('buildBoard — 순위 번호', () => {
  /**
   * 표준 경쟁 순위다. 동점은 **지표 값이 같은 것**으로 판정하고, 아래 tiebreak 는
   * 표시 순서만 정한다 — tiebreak 까지 순위에 반영하면 동점이 영원히 생기지 않는다.
   */
  it('동점은 같은 순위를 받고 그다음이 건너뛴다 (1, 2, 2, 4)', () => {
    const result = board([
      agg({ userId: 1, settledBets: 10, hitBets: 9 }), // 0.9
      agg({ userId: 2, settledBets: 10, hitBets: 5 }), // 0.5
      agg({ userId: 3, settledBets: 10, hitBets: 5 }), // 0.5
      agg({ userId: 4, settledBets: 10, hitBets: 1 }), // 0.1
    ]);

    expect(result.items.map((i) => i.rank)).toEqual([1, 2, 2, 4]);
  });

  it('2페이지의 첫 행도 전체 기준 순위를 갖는다', () => {
    // 적중률을 전부 다르게 둔다 (1.00, 0.99, … 0.76). 동점이 섞이면 21번째 행의 순위가
    // 20 이하로 내려가 "페이지가 순위를 리셋하지 않는가" 를 못 본다.
    const rows = Array.from({ length: 25 }, (_, i) =>
      agg({ userId: i + 1, settledBets: 100, hitBets: 100 - i }),
    );

    const result = board(rows, { page: 2, size: 20 });

    expect(result.items[0]?.rank).toBe(21);
    expect(result.page).toBe(2);
    expect(result.totalPages).toBe(2);
  });
});

describe('buildBoard — 동점 정렬의 결정성', () => {
  /**
   * 🔴 마지막에 `userId` 가 없으면 같은 입력이 실행마다 다른 순서를 줄 수 있다.
   * 정렬이 불안정한 엔진에서 특히 그렇다.
   */
  it('모든 지표가 같으면 userId 오름차순으로 끊는다', () => {
    const rows = [
      agg({ userId: 9, settledBets: 10, hitBets: 5 }),
      agg({ userId: 3, settledBets: 10, hitBets: 5 }),
      agg({ userId: 7, settledBets: 10, hitBets: 5 }),
    ];

    expect(board(rows).items.map((i) => i.userId)).toEqual([3n, 7n, 9n]);
  });

  it('적중률이 같으면 표본이 큰 쪽이 위다', () => {
    const rows = [
      agg({ userId: 1, settledBets: 4, hitBets: 2 }),
      agg({ userId: 2, settledBets: 20, hitBets: 10 }),
    ];

    expect(board(rows).items.map((i) => i.userId)).toEqual([2n, 1n]);
  });

  it('같은 입력을 두 번 조립해도 순서가 같다', () => {
    const rows = [
      agg({ userId: 5, settledBets: 10, hitBets: 5 }),
      agg({ userId: 2, settledBets: 10, hitBets: 5 }),
      agg({ userId: 8, settledBets: 10, hitBets: 5 }),
    ];

    expect(board(rows).items.map((i) => i.userId)).toEqual(
      board(rows).items.map((i) => i.userId),
    );
  });
});

describe('buildBoard — me 는 세 갈래다', () => {
  const rows = [
    agg({ userId: 1, settledBets: 10, hitBets: 9 }),
    agg({ userId: 2, settledBets: 10, hitBets: 5 }),
    agg({ userId: 3, settledBets: 2, hitBets: 2 }), // 하한 미달
  ];

  it('비로그인이면 null 이다', () => {
    expect(board(rows, { viewerId: null }).me).toBeNull();
  });

  it('그 기간에 정산된 참여가 없으면 null 이다', () => {
    expect(board(rows, { viewerId: 99n }).me).toBeNull();
  });

  /**
   * 🔴 여기가 이 설계에서 가장 틀리기 쉬운 자리다. `rank` 만 `null` 이고 **통계는 살아
   * 있어야** 화면이 "몇 건 더 하면 순위에 드는지" 를 말할 수 있다.
   */
  it('하한 미달이면 rank 만 null 이고 통계는 남는다', () => {
    const me = board(rows, { viewerId: 3n, minSettledBets: 3 }).me;

    expect(me).not.toBeNull();
    expect(me?.rank).toBeNull();
    expect(me?.settledBets).toBe(2);
    expect(me?.toRankedBets).toBe(1);
  });

  it('순위가 있으면 rank 와 백분위를 함께 준다', () => {
    const me = board(rows, { viewerId: 2n }).me;

    expect(me?.rank).toBe(2);
    // 순위 대상 2명 중 2위 → 상위 100%
    expect(me?.percentile).toBe(1);
    expect(me?.toRankedBets).toBe(0);
  });

  it('현재 페이지 안에 있어도 me 를 그대로 싣는다', () => {
    // 중복 표시를 피하는 것은 화면의 판단이다. 서버가 페이지 내용에 따라
    // 응답 모양을 바꾸면 그 규칙이 양쪽에 흩어진다.
    const result = board(rows, { viewerId: 1n });

    expect(result.items.some((i) => i.userId === 1n)).toBe(true);
    expect(result.me?.userId).toBe(1n);
  });
});

describe('buildBoard — me.nextRank', () => {
  const rows = [
    agg({ userId: 1, settledBets: 10, hitBets: 9 }),
    agg({ userId: 2, settledBets: 10, hitBets: 7 }),
    agg({ userId: 3, settledBets: 10, hitBets: 5 }),
  ];

  it('바로 위 순위의 행을 items 와 같은 모양으로 준다', () => {
    const me = board(rows, { viewerId: 3n }).me;

    expect(me?.nextRank?.rank).toBe(2);
    expect(me?.nextRank?.userId).toBe(2n);
    expect(me?.nextRank?.hitRate).toBe(0.7);
  });

  it('1위에게는 없다', () => {
    expect(board(rows, { viewerId: 1n }).me?.nextRank).toBeNull();
  });

  it('순위가 없으면 없다', () => {
    const withUnranked = [
      ...rows,
      agg({ userId: 4, settledBets: 1, hitBets: 1 }),
    ];

    expect(board(withUnranked, { viewerId: 4n }).me?.nextRank).toBeNull();
  });
});

describe('buildBoard — summary 는 필터 전 전체를 본다', () => {
  const rows = [
    agg({ userId: 1, settledBets: 10, hitBets: 8, staked: 100n, payout: 150n }),
    agg({ userId: 2, settledBets: 10, hitBets: 4, staked: 100n, payout: 50n }),
    agg({ userId: 3, settledBets: 1, hitBets: 1, staked: 10n, payout: 30n }), // 미달
  ];

  it('참여자 수와 순위 대상 수를 나눠서 준다', () => {
    const { summary, totalElements } = board(rows, { minSettledBets: 3 });

    expect(summary.totalParticipants).toBe(3);
    expect(summary.rankedParticipants).toBe(2);
    expect(summary.rankedParticipants).toBe(totalElements);
  });

  it('평균·중앙값·최고 적중률은 순위 대상에서 낸다', () => {
    const { summary } = board(rows, { minSettledBets: 3 });

    expect(summary.topHitRate).toBe(0.8);
    expect(summary.averageHitRate).toBe(0.6);
    expect(summary.medianHitRate).toBe(0.6);
  });

  it('총계는 미달자를 포함한 전체다', () => {
    const { summary } = board(rows, { minSettledBets: 3 });

    expect(summary.totalSettledBets).toBe(21);
    expect(summary.totalStaked).toBe(210n);
    expect(summary.totalPayout).toBe(230n);
  });

  it('순위 대상이 없으면 비율 통계가 null 이다', () => {
    const { summary } = board(rows, { minSettledBets: 99 });

    expect(summary.rankedParticipants).toBe(0);
    expect(summary.averageHitRate).toBeNull();
    expect(summary.topHitRate).toBeNull();
  });
});

describe('buildBoard — 지표마다 정렬이 바뀐다', () => {
  const rows = [
    agg({ userId: 1, settledBets: 10, hitBets: 9, staked: 100n, payout: 110n }),
    agg({ userId: 2, settledBets: 10, hitBets: 2, staked: 100n, payout: 300n }),
  ];

  it('HIT_RATE 는 적중률 순이다', () => {
    expect(
      board(rows, { metric: 'HIT_RATE' }).items.map((i) => i.userId),
    ).toEqual([1n, 2n]);
  });

  it('ROI 는 수익률 순이다', () => {
    expect(board(rows, { metric: 'ROI' }).items.map((i) => i.userId)).toEqual([
      2n,
      1n,
    ]);
  });

  it('NET_PROFIT 은 순수익 순이다', () => {
    expect(
      board(rows, { metric: 'NET_PROFIT' }).items.map((i) => i.userId),
    ).toEqual([2n, 1n]);
  });

  /** 연속 적중은 별도 경로지만 순위 조립 기계는 같은 것을 쓴다. */
  it('STREAK 는 연속 적중 순이다', () => {
    const withStreak = [
      agg({ userId: 1, streak: 1 }),
      agg({ userId: 2, streak: 4 }),
      agg({ userId: 3, streak: 2 }),
    ];

    const result = board(withStreak, { metric: 'STREAK', minSettledBets: 0 });

    // `MIN_STREAK` 이 1 이라 1연승도 들어온다 (S15P21A503-855 의 유저테스트용 완화).
    expect(result.items.map((i) => i.userId)).toEqual([2n, 3n, 1n]);
  });

  /**
   * 🔴 **하한을 1로 내려도 이 성질은 지켜야 한다.** `MIN_STREAK` 이 0 이 되면 직전 경기를
   * 틀린 사람까지 들어와 "연속 적중" 이라는 이름이 아무것도 뜻하지 않게 된다. 하한이
   * 다시 움직일 때 여기가 먼저 깨지라고 둔 테스트다.
   */
  it('STREAK 는 연속이 끊긴 사람을 넣지 않는다', () => {
    const withBroken = [
      agg({ userId: 1, streak: 0 }),
      agg({ userId: 2, streak: 1 }),
    ];

    const result = board(withBroken, { metric: 'STREAK', minSettledBets: 0 });

    expect(result.items.map((i) => i.userId)).toEqual([2n]);
  });
});

describe('buildTeamBoard — 구단 랭킹은 행의 의미가 다르다', () => {
  /**
   * 한화: 한 명이 20전 16승(0.8), 한 명이 2전 0승(0.0)
   * LG  : 두 명이 각각 10전 6승(0.6)
   *
   * 🔴 이 데이터에서 **두 적중률 정의가 갈린다.**
   *   한화 pool = 16/22 = 0.7273,  한화 memberAvg = (0.8 + 0.0) / 2 = 0.4
   *   LG   pool = 12/20 = 0.6,     LG   memberAvg = 0.6
   * 어느 하나가 옳지 않아서 둘 다 내려준다.
   */
  const rows = [
    agg({ userId: 1, supportedTeam: '한화', settledBets: 20, hitBets: 16 }),
    agg({ userId: 2, supportedTeam: '한화', settledBets: 2, hitBets: 0 }),
    agg({ userId: 3, supportedTeam: 'LG', settledBets: 10, hitBets: 6 }),
    agg({ userId: 4, supportedTeam: 'LG', settledBets: 10, hitBets: 6 }),
  ];

  function teams(over: Partial<Parameters<typeof buildTeamBoard>[0]> = {}) {
    return buildTeamBoard({
      rows,
      minSettledBets: 3,
      viewerTeam: null,
      ...over,
    });
  }

  it('두 적중률 정의를 모두 내려준다', () => {
    const hanwha = teams().items.find((t) => t.teamCode === '한화');

    expect(hanwha?.poolHitRate).toBe(0.7273);
    expect(hanwha?.memberAvgHitRate).toBe(0.4);
  });

  it('기본 정렬은 건수 가중 적중률이다', () => {
    expect(teams().items.map((t) => t.teamCode)).toEqual(['한화', 'LG']);
  });

  it('참여 회원 수와 합계를 함께 준다', () => {
    const hanwha = teams().items.find((t) => t.teamCode === '한화');

    expect(hanwha?.memberCount).toBe(2);
    expect(hanwha?.settledBets).toBe(22);
    expect(hanwha?.hitBets).toBe(16);
  });

  /** 미선택을 하나의 팀처럼 세우면 없는 구단이 순위에 오른다. */
  it('구단 미선택 회원은 어느 팀에도 들어가지 않는다', () => {
    const withNull = [...rows, agg({ userId: 5, supportedTeam: null })];

    expect(teams({ rows: withNull }).items.map((t) => t.teamCode)).toEqual([
      '한화',
      'LG',
    ]);
  });

  /**
   * ⚠️ **원래는 반대를 단언하던 자리다** — *"한 사람이 운 좋은 팀이 1위가 되면 구단 랭킹이
   * 아니라 그 사람 랭킹"* 이라 `MIN_TEAM_MEMBERS` 가 2 였다.
   *
   * 유저테스트 기간에는 참가자가 열 구단으로 흩어져 2 에서 표가 통째로 비므로 1 로 내렸다
   * (S15P21A503-855). 하한을 되돌릴 때 **이 테스트를 같이 되돌려야** 한다는 표식이다.
   */
  it('참여 회원이 한 명이어도 순위에 든다', () => {
    const withSolo = [
      ...rows,
      agg({ userId: 6, supportedTeam: '두산', settledBets: 10, hitBets: 10 }),
    ];

    const solo = teams({ rows: withSolo }).items.find(
      (t) => t.teamCode === '두산',
    );

    expect(solo?.memberCount).toBe(1);
  });

  it('팀 정산 건수가 하한에 못 미치면 빠진다', () => {
    const thin = [
      agg({ userId: 7, supportedTeam: 'KT', settledBets: 1, hitBets: 1 }),
      agg({ userId: 8, supportedTeam: 'KT', settledBets: 1, hitBets: 1 }),
    ];

    expect(teams({ rows: thin, minSettledBets: 10 }).items).toHaveLength(0);
  });

  it('순위 번호는 개인 랭킹과 같은 규칙이다', () => {
    expect(teams().items.map((t) => t.rank)).toEqual([1, 2]);
  });

  /** 구단 랭킹에는 me 가 없다. 대신 내 구단을 알려 주어 화면이 그 행을 강조한다. */
  it('내 구단 코드를 그대로 돌려준다', () => {
    expect(teams({ viewerTeam: 'LG' }).myTeam).toBe('LG');
    expect(teams({ viewerTeam: null }).myTeam).toBeNull();
  });
});

describe('buildTeamBoard — 구단 표기 흔들림', () => {
  /**
   * 🔴 `users.supportedTeam` 의 정본은 **축약 코드**다 (`@app/shared` 의 `KBO_TEAMS`,
   * 가입 DTO 의 검증). 그런데 DB 는 `VarChar` 라 CHECK 가 없어서 **아무 문자열이나 들어간다** —
   * 실제로 시드/수동 삽입으로 정식명(`'KIA 타이거즈'`)이 들어가 있었다.
   *
   * 그대로 문자열로 묶으면 같은 구단이 **두 줄로 갈라져** 둘 다 회원 수 하한에 걸리거나
   * 순위표에 같은 팀이 두 번 나온다.
   */
  it('축약명과 정식명을 같은 구단으로 묶는다', () => {
    const rows = [
      agg({ userId: 1, supportedTeam: 'KIA', settledBets: 10, hitBets: 6 }),
      agg({
        userId: 2,
        supportedTeam: 'KIA 타이거즈',
        settledBets: 10,
        hitBets: 4,
      }),
    ];

    const { items } = buildTeamBoard({
      rows,
      minSettledBets: 3,
      viewerTeam: null,
    });

    expect(items).toHaveLength(1);
    expect(items[0]?.teamCode).toBe('KIA');
    expect(items[0]?.memberCount).toBe(2);
  });

  it('내 구단도 코드로 정규화해서 돌려준다', () => {
    const board = buildTeamBoard({
      rows: [],
      minSettledBets: 3,
      viewerTeam: 'LG 트윈스',
    });

    expect(board.myTeam).toBe('LG');
  });

  /** 알 수 없는 값은 버린다 — 없는 구단이 순위에 오르면 안 된다. */
  it('KBO 구단이 아닌 값은 순위에서 빠진다', () => {
    const rows = [
      agg({
        userId: 1,
        supportedTeam: '아무거나',
        settledBets: 10,
        hitBets: 6,
      }),
      agg({
        userId: 2,
        supportedTeam: '아무거나',
        settledBets: 10,
        hitBets: 4,
      }),
    ];

    expect(
      buildTeamBoard({ rows, minSettledBets: 3, viewerTeam: null }).items,
    ).toHaveLength(0);
  });
});

/**
 * 개인 랭킹 한 줄의 구단 표기.
 *
 * 🔴 **구단 랭킹만 정규화하고 개인 랭킹은 원값을 내보내고 있었다** — 같은 응답 안에서
 * `teamCode` 는 `'KIA'` 인데 `supportedTeam` 은 `'KIA 타이거즈'` 인 상태가 가능했다.
 *
 * 🔴 다만 **버리는 규칙은 가져오지 않는다.** 구단 순위는 모르는 값을 `null` 로 떨어뜨려
 * 집계에서 빼지만, 개인 줄에서 같은 일을 하면 구단을 고른 사람이 미선택으로 바뀐다.
 */
describe('canonicalTeam', () => {
  it('정식명을 코드로 맞춘다', () => {
    expect(canonicalTeam('KIA 타이거즈')).toBe('KIA');
  });

  it('이미 코드면 그대로 둔다', () => {
    expect(canonicalTeam('KIA')).toBe('KIA');
  });

  it('미선택은 null 그대로다', () => {
    expect(canonicalTeam(null)).toBeNull();
  });

  it('알 수 없는 값은 지우지 않고 원값을 돌려준다', () => {
    expect(canonicalTeam('아무거나')).toBe('아무거나');
  });

  it('구단 순위의 teamCode 와 같은 표기가 된다', () => {
    const rows = [
      agg({
        userId: 1,
        supportedTeam: 'LG 트윈스',
        settledBets: 10,
        hitBets: 6,
      }),
      agg({ userId: 2, supportedTeam: 'LG', settledBets: 10, hitBets: 4 }),
    ];
    const { items } = buildTeamBoard({
      rows,
      minSettledBets: 3,
      viewerTeam: null,
    });

    expect(items[0]?.teamCode).toBe(canonicalTeam('LG 트윈스'));
    expect(items[0]?.memberCount).toBe(2);
  });
});
