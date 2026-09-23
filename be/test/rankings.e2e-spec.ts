import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { hashPassword } from '../src/modules/auth/password';

/**
 * 랭킹 조회 (S15P21A503-795).
 *
 * ## 이 스펙만 볼 수 있는 것
 *
 * 정렬·순위 부여·하한·페이지·`me` 는 `ranking-board.spec.ts` 가 배열을 직접 넣어 덮는다.
 * 기간 경계는 `rankings.period.spec.ts` 가 덮는다. **여기서는 목이 가려 주는 것만** 본다.
 *
 * | 확인 | 왜 유닛으로는 안 보이나 |
 * |---|---|
 * | 비로그인 200 · 깨진 토큰 401 | 전역 가드는 목 밖이다 |
 * | 적중률이 `/users/{id}/claims` 와 같다 | 두 모듈이 **규칙을 복제**했다. 같은 DB 를 같은 식으로 세는지는 실 DB 라야 보인다 |
 * | 관리자도 표에 선다 | 역할 필터가 **raw SQL 안에 있었다.** 단위 스펙은 집계를 목으로 갈아 끼워 못 본다 |
 * | 연속 적중이 **전 기간**을 본다 | 집계 창이 서비스 안쪽이고, 시즌 밖 데이터가 있어야 갈린다 |
 * | `supportedTeam` 이 코드로 나온다 | DB 에 정식명이 저장된 줄이 있어야 갈린다 |
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 *
 * ## 🔴 씨앗은 **첫 조회 전에 전부** 심는다
 *
 * 서비스가 집계 스냅샷을 60초 캐시한다. 조회 사이에 데이터를 넣으면 그 뒤 조회가 옛 스냅샷을
 * 보고, 원인을 찾기 어려운 실패가 된다. `beforeAll` 에서 다 심고 그 뒤로는 읽기만 한다.
 *
 * ## 🔴 절대 순위를 단정하지 않는다
 *
 * 앞선 스펙이 남긴 줄이 섞이면 등수가 밀린다. **포함/제외와 값**만 본다 — 이 스펙이 지키려는
 * 것도 그것이다.
 */

const PASSWORD = 'password1234!';
const PATH = '/api/v1/rankings';

/**
 * 사람마다 심는 시즌 참여 건수. 지갑당 이벤트 1건이라 곧 이벤트 수다.
 *
 * 원래는 **시즌 하한(10)을 넘기려고** 12 로 잡은 값이다. 유저테스트 동안 하한이 1 로 내려가
 * (S15P21A503-855) 지금은 여유가 크지만, 적중률 0.75·0.5·0.25 가 딱 떨어지는 수라 그대로 둔다.
 */
const SEASON_EVENTS = 12;

/** 시즌 밖(지난해) 이벤트 수. 연속 적중이 전 기간을 보는지 가르는 데이터다. */
const PAST_EVENTS = 3;

const STAKE = 1000n;

/**
 * 알파에게만 심을 카드 CID (S15P21A503-858).
 *
 * 값은 아무 문자열이어도 된다 — 모양 검사는 `nft-images.controller.ts` 의 `CID_PATTERN` 이
 * 하고 랭킹 API 는 DB 값을 그대로 흘린다. 진짜 CID 모양으로 둔 것은 읽는 사람을 위해서다.
 */
const ALPHA_CARD_CID =
  'bafkreigectgq4icn5f2pon2ty7ri25ry46zwsg5ywgrlvnvslo375v6oo4';

/**
 * 씨앗 사용자.
 *
 * `hits` 는 **뒤에서부터** 맞힌 개수다 — 최근 경기를 맞혀야 연속 적중이 생긴다.
 * `team` 에 정식명과 축약명을 섞어 둔 것은 응답이 코드로 통일되는지 보기 위해서다.
 */
const ALPHA = {
  loginId: 'e2e-rank-alpha',
  nickname: 'e2e랭킹알파',
  walletAddress: '0x00000000000000000000000000000000000e7951',
  role: 'USER',
  team: '두산 베어스',
  hits: 9,
};

const BETA = {
  loginId: 'e2e-rank-beta',
  nickname: 'e2e랭킹베타',
  walletAddress: '0x00000000000000000000000000000000000e7952',
  role: 'USER',
  team: '두산',
  hits: 6,
};

const GAMMA = {
  loginId: 'e2e-rank-gamma',
  nickname: 'e2e랭킹감마',
  walletAddress: '0x00000000000000000000000000000000000e7953',
  role: 'USER',
  team: 'LG',
  hits: 3,
};

/**
 * 🔴 **전승이라 반드시 1위로 보인다.** 그래서 탐지력이 있다 — 역할 필터가 되살아나면
 * 이 계정이 표에서 사라지는 것으로 바로 드러난다 (S15P21A503-910).
 */
const ADMIN = {
  loginId: 'e2e-rank-admin',
  nickname: 'e2e랭킹관리자',
  walletAddress: '0x00000000000000000000000000000000000e7954',
  role: 'ADMIN',
  team: '한화',
  hits: SEASON_EVENTS,
};

/** 지난해에만 참여했다. 시즌 표에는 없고 연속 적중 표에는 있어야 한다. */
const VETERAN = {
  loginId: 'e2e-rank-veteran',
  nickname: 'e2e랭킹베테랑',
  walletAddress: '0x00000000000000000000000000000000000e7955',
  role: 'USER',
  team: '키움',
  hits: PAST_EVENTS,
};

const MEMBERS = [ALPHA, BETA, GAMMA, ADMIN, VETERAN];

type SuccessBody = { success: true; data: Record<string, unknown> };

type RankingItem = {
  rank: number;
  userId: string;
  nickname: string;
  supportedTeam: string | null;
  cardImageCid: string | null;
  settledBets: number;
  hitBets: number;
  hitRate: number | null;
  roi: number | null;
  streak: number;
  recentForm: string[];
};

type RankingsPage = {
  items: RankingItem[];
  me: (RankingItem & { rank: number | null; toRankedBets: number }) | null;
  minSettledBets: number;
  periodStart: string;
  periodEnd: string;
  summary: { rankedParticipants: number; totalParticipants: number };
};

type TeamsBody = {
  items: { rank: number; teamCode: string; memberCount: number }[];
  myTeam: string | null;
};

function asPage(response: request.Response): RankingsPage {
  return (response.body as SuccessBody).data as unknown as RankingsPage;
}

function asTeams(response: request.Response): TeamsBody {
  return (response.body as SuccessBody).data as unknown as TeamsBody;
}

function nicknames(page: RankingsPage): string[] {
  return page.items.map((item) => item.nickname);
}

function rowOf(page: RankingsPage, nickname: string): RankingItem {
  const found = page.items.find((item) => item.nickname === nickname);
  if (found === undefined) {
    throw new Error(`${nickname} 이 순위표에 없다: ${nicknames(page).join()}`);
  }
  return found;
}

describe('랭킹 조회 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const ids = new Map<string, bigint>();
  let alphaToken: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    await cleanUp();

    for (const member of MEMBERS) {
      ids.set(member.loginId, await seedUser(member));
    }

    await seedSeason();
    await seedPast();
    await seedAlphaCard();

    alphaToken = await issueToken(ALPHA.loginId);
  }, 60_000);

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  async function seedUser(member: (typeof MEMBERS)[number]): Promise<bigint> {
    const row = await prisma.user.create({
      data: {
        loginId: member.loginId,
        passwordHash: await hashPassword(PASSWORD),
        nickname: member.nickname,
        role: member.role,
        supportedTeam: member.team,
        walletAddress: member.walletAddress,
        address: '서울특별시 강남구 테헤란로 1',
        email: `${member.loginId}@example.com`,
        phone: '010-0000-0795',
      },
      select: { id: true },
    });

    return row.id;
  }

  /** FK 순서대로 지운다 — 목록 스펙과 같은 순서다. */
  async function clearEvents(): Promise<void> {
    await prisma.bet.deleteMany({});
    await prisma.bettingOption.deleteMany({});
    await prisma.eventComment.deleteMany({});
    await prisma.kboGame.deleteMany({});
    await prisma.bettingEvent.deleteMany({});
  }

  async function cleanUp(): Promise<void> {
    await clearEvents();
    await prisma.user.deleteMany({
      where: { loginId: { in: MEMBERS.map((member) => member.loginId) } },
    });
  }

  async function issueToken(loginId: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/log-in')
      .send({ loginId, password: PASSWORD })
      .expect(200);

    return (response.body as { data: { accessToken: string } }).data
      .accessToken;
  }

  /**
   * 정산된 이벤트 하나. **정답은 언제나 0번**이라, 참가자는 선택지로 적중/미적중을 정한다.
   */
  async function seedEvent(key: string, settledAt: Date): Promise<bigint> {
    const projection = {
      chainId: 31337,
      txHash: `0x${key.padStart(64, '0')}`,
      logIndex: 0,
      blockNumber: 1n,
    };

    const event = await prisma.bettingEvent.create({
      data: {
        chainEventId: `rank-${key}`,
        category: 'KBO',
        title: `랭킹 픽스처 ${key}`,
        description: null,
        startsAt: new Date(settledAt.getTime() - 7_200_000),
        metadataHash: `0x${key.padStart(64, 'f')}`,
        minBet: 100n,
        maxBet: 1_000_000n,
        closesAt: new Date(settledAt.getTime() - 3_600_000),
        status: 'SETTLED',
        winningOptionIndex: 0,
        settledAt,
        createdBy: ids.get(ADMIN.loginId) ?? 0n,
        ...projection,
      },
      select: { id: true },
    });

    await prisma.bettingOption.createMany({
      data: [
        { eventId: event.id, optionIndex: 0, label: '홈 승', ...projection },
        { eventId: event.id, optionIndex: 1, label: '원정 승', ...projection },
      ],
    });

    return event.id;
  }

  /**
   * 확정 베팅 한 건. 접수 API 를 태우지 않는다 — 이 스펙이 보는 것은 **읽는 쪽**이고,
   * 서명·논스·잔액까지 실제로 태우면 랭킹과 무관한 실패가 섞인다.
   */
  async function seedBet(
    eventId: bigint,
    member: (typeof MEMBERS)[number],
    isHit: boolean,
  ): Promise<void> {
    await prisma.bet.create({
      data: {
        eventId,
        userId: ids.get(member.loginId) ?? 0n,
        walletAddress: member.walletAddress,
        optionIndex: isHit ? 0 : 1,
        amount: STAKE,
        status: 'CONFIRMED',
        // 적중이면 두 배로 돌려받는다 — 수익률 +100%p 가 되어 식이 눈에 보인다.
        payoutAmount: isHit ? STAKE * 2n : 0n,
        signature: `0x${'1'.repeat(130)}`,
        nonce: `${member.walletAddress}-${eventId}`,
        deadline: new Date(Date.now() + 3_600_000),
      },
    });
  }

  /**
   * 올해(시즌 안) 12경기.
   *
   * 🔴 **맞히는 것은 뒤쪽 경기다.** 연속 적중은 최신순으로 세므로, 앞에서 맞히면 모두
   * `streak = 0` 이 되어 연속 랭킹이 통째로 비어 버린다.
   */
  async function seedSeason(): Promise<void> {
    const now = Date.now();

    for (let index = 0; index < SEASON_EVENTS; index += 1) {
      // 오래된 것부터 정산된 것으로 만든다 (index 가 클수록 최근).
      const settledAt = new Date(now - (SEASON_EVENTS - index) * 60_000);
      const eventId = await seedEvent(`s${index}`, settledAt);

      for (const member of [ALPHA, BETA, GAMMA, ADMIN]) {
        await seedBet(eventId, member, index >= SEASON_EVENTS - member.hits);
      }
    }
  }

  /** 지난해 3경기 — 베테랑만 참여하고 전부 적중한다. */
  async function seedPast(): Promise<void> {
    const kstYear = Number(
      new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Seoul',
        year: 'numeric',
      }).format(new Date()),
    );

    for (let index = 0; index < PAST_EVENTS; index += 1) {
      const settledAt = new Date(Date.UTC(kstYear - 1, 5, 1 + index, 3, 0, 0));
      const eventId = await seedEvent(`p${index}`, settledAt);

      await seedBet(eventId, VETERAN, true);
    }
  }

  /**
   * 알파에게만 발행 완료된 카드를 하나 심는다 (S15P21A503-858).
   *
   * 🔴 **한 명만 심는 것이 핵심이다.** 전원에게 심으면 조인이 모두를 채워도 통과해 버려,
   * `LEFT JOIN` 이 제대로 걸렸는지(미발행자가 `null` 인지)를 못 본다.
   *
   * ✅ 뒷정리가 없다 — `NftMint.user` 가 `onDelete: Cascade` 라 `cleanUp` 의
   * `user.deleteMany` 가 이 행까지 함께 지운다.
   */
  async function seedAlphaCard(): Promise<void> {
    await prisma.nftMint.create({
      data: {
        userId: ids.get(ALPHA.loginId) ?? 0n,
        status: 'MINTED',
        imageCid: ALPHA_CARD_CID,
      },
    });
  }

  // ── 문 ────────────────────────────────────────────────────────────────

  describe('접근', () => {
    it.each([
      ['개인', `${PATH}?metric=HIT_RATE&period=SEASON`],
      ['연속 적중', `${PATH}/streaks`],
      ['구단', `${PATH}/teams?period=SEASON`],
    ])('%s 랭킹은 비로그인도 200 이다', async (_label, url) => {
      await request(app.getHttpServer()).get(url).expect(200);
    });

    it('비로그인이면 me 가 null 이다', async () => {
      const response = await request(app.getHttpServer())
        .get(`${PATH}?metric=HIT_RATE&period=SEASON`)
        .expect(200);

      expect(asPage(response).me).toBeNull();
    });

    it('비로그인이면 myTeam 이 null 이다', async () => {
      const response = await request(app.getHttpServer())
        .get(`${PATH}/teams?period=SEASON`)
        .expect(200);

      expect(asTeams(response).myTeam).toBeNull();
    });

    /**
     * 🔴 **익명으로 떨어뜨리지 않는다.** 개인 칸을 실으려면 토큰을 봐야 하고, 본 이상
     * 만료·위조를 조용히 무시하면 *"로그인했는데 내 자리가 없다"* 가 된다.
     */
    it('깨진 토큰은 401 이다', async () => {
      await request(app.getHttpServer())
        .get(`${PATH}?metric=HIT_RATE&period=SEASON`)
        .set('Authorization', 'Bearer not-a-real-token')
        .expect(401);
    });

    it.each([
      ['metric', `${PATH}?metric=WHATEVER`],
      ['period', `${PATH}?period=YEARLY`],
      ['size 상한', `${PATH}?size=101`],
    ])('%s 가 정의되지 않은 값이면 400 이다', async (_label, url) => {
      await request(app.getHttpServer()).get(url).expect(400);
    });
  });

  // ── 집계 ──────────────────────────────────────────────────────────────

  describe('시즌 개인 랭킹', () => {
    let page: RankingsPage;

    beforeAll(async () => {
      page = asPage(
        await request(app.getHttpServer())
          .get(`${PATH}?metric=HIT_RATE&period=SEASON&size=100`)
          .expect(200),
      );
    });

    it('적중률이 씨앗 그대로 계산된다', () => {
      expect(rowOf(page, ALPHA.nickname).hitRate).toBe(0.75);
      expect(rowOf(page, BETA.nickname).hitRate).toBe(0.5);
      expect(rowOf(page, GAMMA.nickname).hitRate).toBe(0.25);
    });

    /** 적중이면 두 배로 돌려받으므로 `수익률 = 2 × 적중률 − 1` 이다. */
    it('수익률이 적중률과 배당에서 나온다', () => {
      expect(rowOf(page, ALPHA.nickname).roi).toBe(0.5);
      expect(rowOf(page, BETA.nickname).roi).toBe(0);
      expect(rowOf(page, GAMMA.nickname).roi).toBe(-0.5);
    });

    it('적중률이 높은 쪽이 앞에 선다', () => {
      const order = nicknames(page);

      expect(order.indexOf(ALPHA.nickname)).toBeLessThan(
        order.indexOf(BETA.nickname),
      );
      expect(order.indexOf(BETA.nickname)).toBeLessThan(
        order.indexOf(GAMMA.nickname),
      );
    });

    /**
     * 🔴 **유저테스트 동안 관리자도 순위표에 선다** (S15P21A503-910).
     *
     * 원래는 반대를 단언하던 자리다 — *"운영 계정이 공개 순위표에 서면 안 된다"*. 그런데
     * 유저테스트에서는 참여자 대부분이 팀 계정이라 그 규칙이 **순위표를 통째로 비웠다.**
     * 하한을 1 로 내린 것([-855](https://ssafy.atlassian.net/browse/S15P21A503-855))과 같은 성격의 완화이고, **되돌릴 때 이 두 건도 함께
     * 되돌린다.**
     *
     * 씨앗의 관리자는 전승이라 필터가 되살아나면 표에서 사라져 바로 드러난다.
     */
    it('관리자도 순위표에 선다', () => {
      expect(nicknames(page)).toContain(ADMIN.nickname);
    });

    it('관리자도 참여자 수에 센다', () => {
      // 알파·베타·감마·관리자 넷이 시즌 창에 줄이 있다 (베테랑은 지난해뿐).
      expect(page.summary.rankedParticipants).toBe(4);
      expect(page.summary.totalParticipants).toBe(4);
    });

    /**
     * 🔴 DB 에는 `'두산 베어스'`(정식명)와 `'두산'`(코드)이 섞여 있다. 응답이 그것을 그대로
     * 흘리면 **같은 구단이 화면에서 두 가지로 보인다.**
     */
    it('구단이 코드 한 가지로 통일돼 나온다', () => {
      expect(rowOf(page, ALPHA.nickname).supportedTeam).toBe('두산');
      expect(rowOf(page, BETA.nickname).supportedTeam).toBe('두산');
    });

    /**
     * 🔴 **카드 조인은 e2e 만 볼 수 있다** (S15P21A503-858). 단위 스펙은 `fetchAggregates` 를
     * 목으로 갈아 끼우므로 raw SQL 의 `LEFT JOIN` 이 맞는지 알 수 없다.
     *
     * 두 줄을 함께 본다 — 발행자에게 CID 가 실리는 것과, **미발행자가 `null` 인 것.** 뒤쪽이
     * 없으면 조인이 모두를 채우는 사고(유니크 제약이 없어 행이 복제되는 경우 등)를 못 잡는다.
     */
    it('카드를 발행한 회원만 CID 가 실린다', () => {
      expect(rowOf(page, ALPHA.nickname).cardImageCid).toBe(ALPHA_CARD_CID);
      expect(rowOf(page, BETA.nickname).cardImageCid).toBeNull();
      expect(rowOf(page, GAMMA.nickname).cardImageCid).toBeNull();
    });

    /**
     * 🔴 `nft_mints` 에 `userId` 유니크 제약이 없어, 조인을 잘못 짜면 **집계 행이 복제되어
     * 정산 건수가 두 배**가 된다. 카드를 가진 알파의 건수가 안 늘었는지 못 박아 둔다.
     */
    it('카드 조인이 집계를 부풀리지 않는다', () => {
      expect(rowOf(page, ALPHA.nickname).settledBets).toBe(SEASON_EVENTS);
      expect(rowOf(page, BETA.nickname).settledBets).toBe(SEASON_EVENTS);
    });

    it('최근 5경기가 최신순으로 다섯 칸이다', () => {
      const form = rowOf(page, GAMMA.nickname).recentForm;

      // 감마는 마지막 3경기만 맞혔다 — 최신순이면 앞의 셋이 HIT 다.
      expect(form).toEqual(['HIT', 'HIT', 'HIT', 'MISS', 'MISS']);
    });
  });

  /**
   * 🔴 **두 모듈이 적중률 규칙을 복제했다.**
   *
   * 모듈 경계(`no-cross-module-import`) 때문에 랭킹이 `claims.service.ts` 의
   * `computeHitStats` 를 부를 수 없어 같은 식을 다시 썼다. 반올림 자릿수가 갈리거나 한쪽이
   * 취소 경기를 다르게 세면 **`/account` 와 랭킹이 다른 적중률을 말한다** — 예외가 나지
   * 않아 아무도 모른다. 그 두 값을 같은 데이터로 실제로 맞춰 보는 자리가 여기다.
   *
   * ⚠️ 알파는 **올해에만** 참여했다. `/claims` 는 전 기간이므로 시즌 창과 일치할 때만
   * 비교가 성립한다.
   */
  it('적중률이 내 수령 목록의 값과 같다', async () => {
    const alphaId = ids.get(ALPHA.loginId);

    const claims = await request(app.getHttpServer())
      .get(`/api/v1/users/${alphaId}/claims`)
      .set('Authorization', `Bearer ${alphaToken}`)
      .expect(200);

    const rankings = await request(app.getHttpServer())
      .get(`${PATH}?metric=HIT_RATE&period=SEASON&size=100`)
      .set('Authorization', `Bearer ${alphaToken}`)
      .expect(200);

    const mine = asPage(rankings).me;
    const summary = (claims.body as SuccessBody).data as unknown as {
      hitRate: number | null;
      settledBets: number;
      hitBets: number;
    };

    expect(mine).not.toBeNull();
    expect(mine?.hitRate).toBe(summary.hitRate);
    expect(mine?.settledBets).toBe(summary.settledBets);
    expect(mine?.hitBets).toBe(summary.hitBets);
  });

  it('로그인하면 me 에 내 자리가 실린다', async () => {
    const response = await request(app.getHttpServer())
      .get(`${PATH}?metric=HIT_RATE&period=SEASON&size=100`)
      .set('Authorization', `Bearer ${alphaToken}`)
      .expect(200);

    const mine = asPage(response).me;

    expect(mine?.nickname).toBe(ALPHA.nickname);
    expect(mine?.rank).not.toBeNull();
    expect(mine?.toRankedBets).toBe(0);
  });

  // ── 연속 적중 ─────────────────────────────────────────────────────────

  describe('연속 적중 랭킹', () => {
    let page: RankingsPage;
    let season: RankingsPage;

    beforeAll(async () => {
      page = asPage(
        await request(app.getHttpServer())
          .get(`${PATH}/streaks?size=100`)
          .expect(200),
      );
      season = asPage(
        await request(app.getHttpServer())
          .get(`${PATH}?metric=HIT_RATE&period=SEASON&size=100`)
          .expect(200),
      );
    });

    /**
     * 🔴 **집계 창이 시즌이면 해가 바뀌는 순간 연승자가 사라진다.**
     *
     * 베테랑은 지난해에만 참여했다. 시즌 표에는 줄이 없는 것이 맞지만, 연속 3회는 **지금도
     * 살아 있으므로** 연속 랭킹에는 있어야 한다. 창을 시즌으로 잡으면 여기서 사라진다 —
     * 이 랭킹이 답하려던 질문에 정확히 반대로 답하는 상태다.
     */
    it('시즌 밖 참여자도 연속이 살아 있으면 표에 있다', () => {
      expect(nicknames(season)).not.toContain(VETERAN.nickname);
      expect(nicknames(page)).toContain(VETERAN.nickname);
      expect(rowOf(page, VETERAN.nickname).streak).toBe(PAST_EVENTS);
    });

    it('봉투의 기간이 전 기간이다', () => {
      expect(new Date(page.periodStart).getTime()).toBe(0);
      expect(new Date(page.periodEnd).getTime()).toBeGreaterThan(Date.now());
    });

    /** 하한이 정산 건수가 아니라 **연속 길이**다. 0 을 실으면 화면이 "0건 이상" 이 된다. */
    it('하한이 연속 길이 하한이다', () => {
      // 유저테스트 동안 `MIN_STREAK` 이 2 → 1 이다 (S15P21A503-855).
      expect(page.minSettledBets).toBe(1);
    });

    /** 개인 순위표와 같은 완화다 — 함께 되돌린다 (S15P21A503-910). */
    it('관리자는 여기에도 선다', () => {
      expect(nicknames(page)).toContain(ADMIN.nickname);
    });

    it('연속이 긴 쪽이 앞에 선다', () => {
      const order = nicknames(page);

      // 알파 9연속 > 베타 6연속 > 베테랑 3연속 > 감마 3연속(동률, 순서는 보지 않는다)
      expect(order.indexOf(ALPHA.nickname)).toBeLessThan(
        order.indexOf(BETA.nickname),
      );
      expect(rowOf(page, ALPHA.nickname).streak).toBe(ALPHA.hits);
    });
  });

  // ── 구단 ──────────────────────────────────────────────────────────────

  describe('구단 랭킹', () => {
    it('정식명과 코드가 한 팀으로 묶인다', async () => {
      const response = await request(app.getHttpServer())
        .get(`${PATH}/teams?period=SEASON`)
        .expect(200);

      const doosan = asTeams(response).items.find(
        (team) => team.teamCode === '두산',
      );

      // 알파('두산 베어스')와 베타('두산')가 같은 줄에 선다.
      expect(doosan?.memberCount).toBe(2);
    });

    /**
     * ⚠️ **원래는 반대를 단언하던 자리다** — 회원 2명 하한에서 감마 혼자인 LG 가 떨어졌다.
     * 유저테스트 기간 동안 `MIN_TEAM_MEMBERS` 를 1 로 내려 LG 가 들어온다
     * (S15P21A503-855). 하한을 되돌릴 때 이 테스트도 같이 되돌린다.
     */
    it('회원이 한 명뿐인 구단도 들어온다', async () => {
      const response = await request(app.getHttpServer())
        .get(`${PATH}/teams?period=SEASON`)
        .expect(200);

      const lg = asTeams(response).items.find((team) => team.teamCode === 'LG');

      expect(lg?.memberCount).toBe(1);
    });

    it('로그인하면 내 구단이 코드로 실린다', async () => {
      const response = await request(app.getHttpServer())
        .get(`${PATH}/teams?period=SEASON`)
        .set('Authorization', `Bearer ${alphaToken}`)
        .expect(200);

      // 알파는 `'두산 베어스'` 로 저장돼 있다.
      expect(asTeams(response).myTeam).toBe('두산');
    });
  });
});
