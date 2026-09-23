import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  type Board,
  type BoardMetric,
  buildBoard,
  buildTeamBoard,
  type FormResult,
  MIN_STREAK,
  type RankingAggregate,
  type RankingMetric,
  type RankingPeriod,
  type TeamBoard,
} from './ranking-board';
import {
  type AggregateWindow,
  allTimeRange,
  periodRange,
  type PeriodRange,
} from './rankings.period';
import { fetchAggregates, fetchForms } from './rankings.query';

/** 사용자별 연속 적중과 최근 폼. */
type FormMap = Map<string, { streak: number; recentForm: FormResult[] }>;

/** 기간별 집계 스냅샷. */
interface AggregateSnapshot {
  rows: RankingAggregate[];
  range: PeriodRange;
  asOf: Date;
}

/** 기간을 타지 않는 폼 스냅샷. */
interface FormSnapshot {
  forms: FormMap;
  asOf: Date;
}

/**
 * 순위에 들기 위한 최소 정산 건수.
 *
 * 🔴 **이 숫자는 화면 문구가 된다.** 봉투의 `minSettledBets` 로 나가 *"정산 N건 이상 집계"*
 * 로 그려지므로, 바꾸면 화면도 함께 바뀐다.
 *
 * 계획서 초안은 3 · 10 · 30 이었는데 **실제 데이터를 세어 보고 낮췄다** (§7-2). `prisma/seed.ts`
 * 가 베팅을 의도적으로 만들지 않아(*"누가 무엇을 했는가는 넣지 않는다"*) 판정된 참여가 0건에서
 * 시작한다 — 30건 하한은 시즌 순위표를 통째로 비운다.
 *
 * ## ⚠️ 지금 값(전부 1)은 **유저테스트용 완화**다 (S15P21A503-855)
 *
 * 같은 이유가 한 번 더 걸렸다. 참가 인원이 6인 팀 + 소수 외부 인원이라 각자 참여할 수 있는
 * 경기가 몇 건뿐인데, 3 · 5 · 10 하한에서는 **참가자가 자기 이름을 못 본다.** 표본의 신뢰도보다
 * "화면이 실제로 채워지는가" 를 먼저 보는 기간이라 1 로 내렸다.
 *
 * 🔴 **되돌릴 값이다.** 실사용 데이터가 쌓이면 3 · 5 · 10 으로 복귀한다 — 하한이 1 이면
 * 1전 1승이 적중률 100% 로 1위에 서고, 그건 순위표가 아니라 우연이다. 되돌릴 때는 하한을
 * 글자로 적은 곳(`ranking-board.ts` 의 `MIN_TEAM_MEMBERS` · `RankingsPage.tsx` 의 구단 문구)도
 * 함께 본다.
 */
export const MIN_SETTLED_BETS: Record<RankingPeriod, number> = {
  DAILY: 1,
  WEEKLY: 1,
  SEASON: 1,
};

/**
 * 스냅샷 수명. 정산 직후 최대 이만큼 옛 순위가 보인다 — 그래서 `asOf` 를 함께 싣는다.
 *
 * ## 🔴 화면의 폴링 주기(30초)보다 **짧아야** 한다
 *
 * 한때 60초였다. 화면([`useLiveRankings`](../../../../fe/src/features/rankings/lib/useLiveRankings.ts))이
 * 30초마다 묻는데 수명이 그 **정확히 2배**여서, 두 번에 한 번은 캐시 히트라 `asOf` 가 그대로
 * 왔다. 화면 우상단의 *"자동 갱신 · N초 전"* 배지가 `asOf` 의 경과를 세므로, **자동 갱신이
 * 돌아도 배지가 안 움직이는 주기가 절반**이었다 — 사용자에게는 *"타이머가 계속 올라가기만
 * 한다"* 로 보인다 (S15P21A503-856).
 *
 * 게다가 만료 경계와 폴링 시점이 둘 다 스냅샷 생성 시각 기준 60000ms 라 **정확히 겹쳤다.**
 * 몇 ms 차이로 캐시 히트가 나면 다음 주기까지 밀려 배지가 1분 30초까지 올라갔다.
 *
 * 수명이 주기보다 짧으면 **모든 폴링이 캐시 미스**가 되어 매번 새 `asOf` 를 받는다. 20초는
 * 폴링 지터·네트워크 지연에 10초 여유를 둔 값이다.
 *
 * ⚠️ **지켜야 하는 것은 20 이라는 값이 아니라 `CACHE_TTL_MS < 폴링 주기` 라는 관계다.**
 * 두 값이 서로 다른 패키지(BE 상수 / FE 훅 기본값)에 있어 타입으로 묶을 방법이 없다 —
 * 한쪽만 바꾸면 위 증상이 조용히 되살아난다. 이 주석이 유일한 방어다.
 */
const CACHE_TTL_MS = 20 * 1000;

/**
 * 랭킹 조회 서비스.
 *
 * ## 질의를 언제 부르는가
 *
 * 요청당 한 번이 아니다. **기간별 집계 배열을 통째로 캐시하고, 페이지도 `me` 도 그 배열에서
 * 자른다.** 지표 3종 × 페이지 N 개 요청이 전부 같은 스냅샷 한 벌을 쓴다.
 *
 * 🔴 **집계와 폼의 캐시를 나눈 것은 의도다.** 폼 질의(`fetchForms`)는 기간 필터가 없어 전체를
 * 훑는 — 이 기능에서 가장 비싼 — 질의다. 기간별 스냅샷 안에 같이 넣으면 같은 결과를 얻으려고
 * 기간 수만큼 다시 돌게 된다.
 *
 * ⚠️ **캐시가 프로세스 메모리다.** 인스턴스가 늘면 인스턴스마다 다른 스냅샷을 들고 있어
 * 새로고침할 때마다 순위가 흔들릴 수 있다. 현재 배포는 단일 인스턴스다.
 *
 * ⚠️ 동시에 들어온 캐시 미스는 각자 질의한다. 중복 제거를 넣지 않은 것은 조회 빈도가 낮고,
 * 넣으면 진행 중 프라미스를 들고 있어야 해서다.
 *
 * ⚠️ **두 스냅샷의 시각이 서로 최대 `CACHE_TTL_MS` 만큼 어긋날 수 있다.** 캐시를 나눈 대가다 — 각자
 * 독립적으로 만료되므로 한 행의 `settledBets`(집계)와 `streak`(폼)이 다른 순간을 가리키는
 * 구간이 생긴다. 실측으로 확인했다: 데이터를 새로 넣은 직후 집계는 갱신됐는데 폼은 아직
 * 살아 있는 창이 있었다.
 *
 * 감수하는 이유는 **둘이 다른 질문에 답하기 때문**이다. 집계는 *"이 기간에 얼마나 잘했나"*,
 * 폼은 *"지금 몇 연승인가"* 이고, 후자는 원래 기간과 무관하다. 한 벌로 묶으면 가장 비싼
 * 질의(전체 스캔)를 기간 수만큼 돌려야 한다. 봉투의 `asOf` 는 **집계 기준**이다.
 */
@Injectable()
export class RankingsService {
  private readonly aggregateCache = new Map<
    AggregateWindow,
    AggregateSnapshot
  >();
  private formCache: FormSnapshot | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /**
   * 개인 랭킹을 조회한다.
   *
   * @param metric 정렬 지표
   * @param period 집계 기간
   * @param page 페이지 (1부터)
   * @param size 페이지 크기
   * @param viewerId 조회자. 비로그인이면 `null`
   * @returns 순위표와 봉투에 실을 기간·스냅샷 시각
   */
  async getRankings(
    metric: RankingMetric,
    period: RankingPeriod,
    page: number,
    size: number,
    viewerId: bigint | null,
  ): Promise<BoardResult<Board>> {
    return this.buildPersonalBoard({
      metric,
      window: period,
      page,
      size,
      viewerId,
      minSettledBets: MIN_SETTLED_BETS[period],
    });
  }

  /**
   * 연속 적중 랭킹을 조회한다.
   *
   * ## 기간 파라미터가 없는데 어떤 스냅샷을 쓰는가 — **전 기간**
   *
   * 연속 길이(`streak`)는 폼 질의가 기간 없이 계산한다. 그런데 순위표의 **나머지 칸**
   * (적중률·투입·회수)은 집계 배열에서 오므로 창을 하나 골라야 한다.
   *
   * 🔴 한때 시즌을 썼다. **1월 1일 00:00 에 지난해 연승자가 표에서 통째로 사라진다** —
   * 연속은 살아 있는데 집계 창에 줄이 없어 없는 사람이 된다. 이 랭킹이 답하려던 질문에
   * 정확히 반대로 답하는 상태다. 그래서 창을 전 기간으로 열어 두 값이 같은 범위를 보게 했다
   * (`allTimeRange`).
   *
   * ⚠️ 그래서 봉투의 `periodStart` 가 **1970-01-01** 이다. 화면은 이 값을 그리지 않는다.
   *
   * @param page 페이지 (1부터)
   * @param size 페이지 크기
   * @param viewerId 조회자. 비로그인이면 `null`
   * @returns 순위표와 봉투에 실을 기간·스냅샷 시각
   */
  async getStreaks(
    page: number,
    size: number,
    viewerId: bigint | null,
  ): Promise<BoardResult<Board>> {
    return this.buildPersonalBoard({
      metric: 'STREAK',
      window: 'ALL',
      page,
      size,
      viewerId,
      // 🔴 정산 건수가 아니라 **연속 길이**의 하한이다. 0 을 실으면 화면이 "0건 이상" 이 된다.
      minSettledBets: MIN_STREAK,
    });
  }

  /**
   * 구단 랭킹을 조회한다. DB 를 다시 읽지 않고 같은 스냅샷을 팀으로 재집계한다.
   *
   * @param period 집계 기간
   * @param viewerId 조회자. 비로그인이면 `null`
   * @returns 팀 순위와 봉투에 실을 기간·스냅샷 시각
   */
  async getTeamRankings(
    period: RankingPeriod,
    viewerId: bigint | null,
  ): Promise<BoardResult<TeamBoard>> {
    const [snapshot, viewerTeam] = await Promise.all([
      this.getAggregates(period),
      this.readViewerTeam(viewerId),
    ]);

    return {
      board: buildTeamBoard({
        rows: snapshot.rows,
        minSettledBets: MIN_SETTLED_BETS[period],
        viewerTeam,
      }),
      asOf: snapshot.asOf,
      periodStart: snapshot.range.from,
      periodEnd: snapshot.range.to,
    };
  }

  /** 개인·연속 랭킹이 공유하는 조립 경로. 둘의 차이는 지표와 하한뿐이다. */
  private async buildPersonalBoard(params: {
    metric: BoardMetric;
    window: AggregateWindow;
    page: number;
    size: number;
    viewerId: bigint | null;
    minSettledBets: number;
  }): Promise<BoardResult<Board>> {
    const [snapshot, forms] = await Promise.all([
      this.getAggregates(params.window),
      this.getForms(),
    ]);

    const rows = snapshot.rows.map((row) => {
      const form = forms.get(row.userId.toString());

      return { ...row, streak: form?.streak, recentForm: form?.recentForm };
    });

    return {
      board: buildBoard({
        rows,
        metric: params.metric,
        minSettledBets: params.minSettledBets,
        viewerId: params.viewerId,
        page: params.page,
        size: params.size,
      }),
      asOf: snapshot.asOf,
      periodStart: snapshot.range.from,
      periodEnd: snapshot.range.to,
    };
  }

  /** 조회자의 응원 구단. **컨트롤러가 DB 를 모르도록** 여기서 읽는다. */
  private async readViewerTeam(
    viewerId: bigint | null,
  ): Promise<string | null> {
    if (viewerId === null) return null;

    const row = await this.prisma.user.findUnique({
      where: { id: viewerId },
      select: { supportedTeam: true },
    });

    return row?.supportedTeam ?? null;
  }

  private async getAggregates(
    window: AggregateWindow,
  ): Promise<AggregateSnapshot> {
    const cached = this.aggregateCache.get(window);
    if (cached !== undefined && isFresh(cached.asOf)) return cached;

    const now = new Date();
    const range =
      window === 'ALL' ? allTimeRange(now) : periodRange(window, now);
    const snapshot: AggregateSnapshot = {
      rows: await fetchAggregates(this.prisma, range.from, range.to),
      range,
      asOf: now,
    };

    this.aggregateCache.set(window, snapshot);

    return snapshot;
  }

  private async getForms(): Promise<FormMap> {
    if (this.formCache !== null && isFresh(this.formCache.asOf)) {
      return this.formCache.forms;
    }

    const now = new Date();
    const forms = await fetchForms(this.prisma);

    this.formCache = { forms, asOf: now };

    return forms;
  }
}

/** 조회 결과에 봉투용 시각 셋이 따라붙는다. */
export interface BoardResult<T> {
  board: T;
  /** 스냅샷을 만든 시각. 화면이 "19:42 기준" 을 적는다 */
  asOf: Date;
  periodStart: Date;
  periodEnd: Date;
}

function isFresh(asOf: Date): boolean {
  return Date.now() - asOf.getTime() < CACHE_TTL_MS;
}
