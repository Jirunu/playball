import {
  type FormResult,
  MIN_STREAK,
  type RankingAggregate,
} from './ranking-board';
import { MIN_SETTLED_BETS, RankingsService } from './rankings.service';
import { fetchAggregates, fetchForms } from './rankings.query';

jest.mock('./rankings.query');

/**
 * 랭킹 서비스 스펙 (S15P21A503-795).
 *
 * ## 무엇을 고정하나
 *
 * 질의 자체가 아니라 **질의를 언제 부르고 결과를 어떻게 묶는가**를 본다 — 캐시 재사용,
 * 기간 경계 전달, 연속 적중 랭킹의 하한, 조회자 구단 조회.
 *
 * 질의 모듈을 통째로 대역으로 바꾼다. DB 를 띄우지 않고 검증할 수 있는 경계가 거기이고,
 * SQL 자체의 정확성은 e2e 가 본다.
 */

const fetchAggregatesMock = fetchAggregates as jest.MockedFunction<
  typeof fetchAggregates
>;
const fetchFormsMock = fetchForms as jest.MockedFunction<typeof fetchForms>;

function agg(
  over: Omit<Partial<RankingAggregate>, 'userId'> & { userId: number },
): RankingAggregate {
  return {
    nickname: `회원${over.userId}`,
    supportedTeam: '한화',
    joinedAt: new Date('2026-08-01T00:00:00.000Z'),
    settledBets: 20,
    hitBets: 10,
    staked: 100_000n,
    payout: 100_000n,
    hitStaked: 50_000n,
    bestPayout: 20_000n,
    firstSettledAt: new Date('2026-09-14T15:00:00.000Z'),
    lastSettledAt: new Date('2026-09-18T07:00:00.000Z'),
    ...over,
    userId: BigInt(over.userId),
  };
}

/**
 * 서비스가 쓰는 부분만 갖춘 프리즈마 대역.
 *
 * 대역과 그 안의 `findUnique` 대역을 **따로 돌려준다.** 객체에서 메서드를 꺼내 쓰면
 * `@typescript-eslint/unbound-method` 가 막기 때문이다 — 호출 여부를 단언하려면 떼어 낸
 * 참조가 필요하므로 만들 때부터 나눠 둔다.
 */
function fakePrisma(supportedTeam: string | null = 'LG') {
  const findUnique = jest.fn().mockResolvedValue({ supportedTeam });

  return {
    prisma: { user: { findUnique } } as unknown as ConstructorParameters<
      typeof RankingsService
    >[0],
    findUnique,
  };
}

describe('RankingsService', () => {
  let service: RankingsService;

  beforeEach(() => {
    jest.clearAllMocks();
    fetchAggregatesMock.mockResolvedValue([
      agg({ userId: 1 }),
      agg({ userId: 2 }),
    ]);
    fetchFormsMock.mockResolvedValue(
      new Map<string, { streak: number; recentForm: FormResult[] }>([
        ['1', { streak: 4, recentForm: ['HIT', 'HIT', 'HIT', 'HIT'] }],
        ['2', { streak: 1, recentForm: ['HIT', 'MISS'] }],
      ]),
    );
    service = new RankingsService(fakePrisma().prisma);
  });

  describe('getRankings', () => {
    it('기간에 맞는 하한을 적용한다', async () => {
      const daily = await service.getRankings('HIT_RATE', 'DAILY', 1, 20, null);

      expect(daily.board.minSettledBets).toBe(MIN_SETTLED_BETS.DAILY);
    });

    it('집계 질의에 그 기간의 경계를 넘긴다', async () => {
      const { periodStart, periodEnd } = await service.getRankings(
        'HIT_RATE',
        'WEEKLY',
        1,
        20,
        null,
      );

      expect(fetchAggregatesMock).toHaveBeenCalledWith(
        expect.anything(),
        periodStart,
        periodEnd,
      );
    });

    it('폼 정보를 집계 행에 얹어 준다', async () => {
      const { board } = await service.getRankings(
        'HIT_RATE',
        'SEASON',
        1,
        20,
        null,
      );
      const first = board.items.find((item) => item.userId === 1n);

      expect(first?.streak).toBe(4);
      expect(first?.recentForm).toEqual(['HIT', 'HIT', 'HIT', 'HIT']);
    });
  });

  describe('캐시', () => {
    it('TTL 안에서는 질의를 다시 하지 않는다', async () => {
      await service.getRankings('HIT_RATE', 'WEEKLY', 1, 20, null);
      await service.getRankings('ROI', 'WEEKLY', 2, 20, null);

      expect(fetchAggregatesMock).toHaveBeenCalledTimes(1);
    });

    it('기간이 다르면 집계를 다시 한다', async () => {
      await service.getRankings('HIT_RATE', 'WEEKLY', 1, 20, null);
      await service.getRankings('HIT_RATE', 'DAILY', 1, 20, null);

      expect(fetchAggregatesMock).toHaveBeenCalledTimes(2);
    });

    /**
     * 🔴 폼 질의는 **기간을 타지 않는다.** 기간마다 다시 부르면 가장 비싼 질의(전체 스캔)를
     * 같은 결과를 얻으려고 세 번 돌리게 된다.
     */
    it('폼 질의는 기간이 달라도 한 번만 한다', async () => {
      await service.getRankings('HIT_RATE', 'WEEKLY', 1, 20, null);
      await service.getRankings('HIT_RATE', 'DAILY', 1, 20, null);
      await service.getRankings('HIT_RATE', 'SEASON', 1, 20, null);

      expect(fetchFormsMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('getStreaks', () => {
    /**
     * 🔴 연속 적중 랭킹의 하한은 **정산 건수가 아니라 연속 길이**(`MIN_STREAK`)다.
     * 여기에 0 을 실어 보내면 화면이 "0건 이상 집계" 라고 적는다.
     */
    it('봉투의 하한이 연속 길이 하한이다', async () => {
      const { board } = await service.getStreaks(1, 20, null);

      expect(board.minSettledBets).toBe(MIN_STREAK);
    });

    it('연속 1회는 순위에 들지 않는다', async () => {
      const { board } = await service.getStreaks(1, 20, null);

      expect(board.items.map((item) => item.userId)).toEqual([1n]);
    });

    /**
     * 🔴 `periodStart` 를 1970년으로 내려보내면 **화면이 "1970년부터" 라고 적는다.**
     * 연속 자체는 전 기간이지만 행에 실린 통계는 시즌 집계라, 봉투는 그 시즌 구간을 말해야
     * 한다 (연속이 전 기간이라는 것은 `streak` 필드 설명이 진다).
     */
    it('봉투의 기간은 행이 실제로 집계된 시즌 구간이다', async () => {
      const streaks = await service.getStreaks(1, 20, null);
      const season = await service.getRankings(
        'HIT_RATE',
        'SEASON',
        1,
        20,
        null,
      );

      expect(streaks.periodStart).toEqual(season.periodStart);
      expect(streaks.periodEnd).toEqual(season.periodEnd);
    });

    it('개인 랭킹과 같은 시즌 스냅샷을 쓴다', async () => {
      await service.getRankings('HIT_RATE', 'SEASON', 1, 20, null);
      await service.getStreaks(1, 20, null);

      expect(fetchAggregatesMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('getTeamRankings', () => {
    /** 조회자 구단 조회는 컨트롤러가 아니라 서비스의 일이다 — 컨트롤러는 DB 를 모른다. */
    it('로그인한 조회자의 응원 구단을 채운다', async () => {
      service = new RankingsService(fakePrisma('두산').prisma);

      const { board } = await service.getTeamRankings('WEEKLY', 7n);

      expect(board.myTeam).toBe('두산');
    });

    it('비로그인이면 구단을 조회하지 않는다', async () => {
      const { prisma, findUnique } = fakePrisma('두산');
      service = new RankingsService(prisma);

      const { board } = await service.getTeamRankings('WEEKLY', null);

      expect(board.myTeam).toBeNull();
      expect(findUnique).not.toHaveBeenCalled();
    });

    it('구단 랭킹도 기간 하한을 그대로 쓴다', async () => {
      const { board } = await service.getTeamRankings('SEASON', null);

      expect(board.minSettledBets).toBe(MIN_SETTLED_BETS.SEASON);
    });
  });
});
