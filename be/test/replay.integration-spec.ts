import { Test } from '@nestjs/testing';
import { getAddress } from 'ethers';
import { testConfigModule } from './fixtures/config';
import { expectInvariantsForAllUsers } from './fixtures/invariants';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ReplayService } from '../src/indexer/replay/replay.service';
import { MARKET_ADDRESS } from './fixtures/chain-events';

/**
 * replay 와 잔액 (S15P21A503-476, 감사 `IDX-01`).
 *
 * ## 이 파일이 오래 비어 있었다
 *
 * 워킹 스켈레톤(`DemoCommitted → demo_items`)이 S15P21A503-152 에서 제거되며 검증 대상을
 * 잃어 `it.todo` 여섯 줄만 남아 있었다. 그중 **`replay 를 두 번 돌려도 결과가 같다`** 를
 * 476 이 잔액 관점으로 채운다. 나머지(정렬·미등록 이벤트·프로젝션 손상 복구)는 잔액과
 * 무관해 인계 대상으로 남긴다.
 *
 * ## 🔴 무엇을 막는 파일인가
 *
 * ADR-0011 이 정한 것은 *"replay 는 잔액·예약을 재구축하지 않는다"* 이고, 그것이 **사고 없이
 * 성립하는 이유는 우연에 가깝다.** 잔액을 지키는 멱등 게이트가 전부 `resetProjections` 가
 * 손대지 않는 테이블(`bets` · `point_transactions` · `mileage_grants`)에 있어서, 잔액도
 * 안 지우고 게이트도 안 지우니 균형이 맞는 것뿐이다.
 *
 * 누군가 *"bets 도 제대로 재구축하자"* 며 삭제 목록을 넓히는 순간 **모든 `Claimed` 의
 * `hardBalance` 증액이 두 번 반영된다.** 예외도 오류도 나지 않는다 — 돈만 늘어난다.
 * 주석은 읽는 사람에게만 작동하므로, 여기서 **단정으로 잠근다.**
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 */

const WALLET = getAddress('0x00000000000000000000000000000000000e2eb1');
const LOGIN_ID = 'e2e-replay-claimer';
const CHAIN_EVENT_ID = '7701';
/**
 * 댓글만 달린 이벤트 (S15P21A503-723). 베팅도 AI 복기도 없어서 `resetProjections` 의
 * 삭제 조건에 정확히 걸리는 모양이다 — 보존 조건이 빠지면 여기서 FK 위반이 난다.
 */
const COMMENT_ONLY_CHAIN_EVENT_ID = '7702';
const FIXTURE_CHAIN_ID = 31337;

/** 시작 Hard. 수령 전 지갑에 이미 있던 몫이다. */
const START_HARD = 1000n;
/** 시작 Soft. **원장에 대응물이 없다** — replay 가 이 값을 만들 수도 지울 수도 없다. */
const START_SOFT = 500n;
/** 체인이 실제로 지급한 상금. */
const CLAIM_AMOUNT = 500n;

/** 커서가 replay 로 밀리지 않는지 보려고 미리 심어 두는 값. */
const CURSOR_ID = `${FIXTURE_CHAIN_ID}:${MARKET_ADDRESS.toLowerCase()}`;
const CURSOR_BLOCK = 999n;

describe('ReplayService — 잔액 (Real DB: 5443)', () => {
  let replay: ReplayService;
  let prisma: PrismaService;

  let userId: bigint;
  let eventRowId: bigint;
  let betId: bigint;

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [testConfigModule()],
      providers: [ReplayService, PrismaService],
    }).compile();

    replay = moduleRef.get(ReplayService);
    prisma = moduleRef.get(PrismaService);

    await cleanUp();

    const user = await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: 'dummy',
        walletAddress: WALLET.toLowerCase(),
        nickname: 'e2e리플레이',
        hardBalance: START_HARD,
        softBalance: START_SOFT,
        mileageBalance: 0n,
        address: '서울시',
        email: 'replay-476@example.com',
        phone: '010-0000-0476',
      },
      select: { id: true },
    });
    userId = user.id;

    // 🔴 I3(`softBalance = Σ CHARGE.softGranted`)를 세우는 줄이다. 이것이 없으면
    // 불변식 검사가 Soft 에서 깨져, 정작 보려던 replay 의 성질을 못 본다.
    await prisma.pointTransaction.create({
      data: {
        userId,
        direction: 'CHARGE',
        amount: START_SOFT,
        status: 'PAID',
        softGranted: START_SOFT,
        paymentId: 'e2e-replay-476-charge',
      },
    });

    const event = await prisma.bettingEvent.create({
      data: {
        chainEventId: CHAIN_EVENT_ID,
        category: 'BASEBALL',
        title: 'e2e replay 수령 경기',
        status: 'SETTLED',
        startsAt: new Date('2026-09-10T09:00:00.000Z'),
        closesAt: new Date('2026-09-10T08:50:00.000Z'),
        metadataHash: `0x${'5'.repeat(64)}`,
        minBet: 100n,
        maxBet: 10000n,
        createdBy: userId,
        chainId: FIXTURE_CHAIN_ID,
        txHash: `0x${'4'.repeat(64)}`,
        logIndex: 0,
        blockNumber: 1n,
      },
      select: { id: true },
    });
    eventRowId = event.id;

    const bet = await prisma.bet.create({
      data: {
        eventId: eventRowId,
        userId,
        walletAddress: WALLET.toLowerCase(),
        optionIndex: 0,
        amount: 1000n,
        nonce: '7701',
        deadline: new Date('2026-09-10T08:00:00.000Z'),
        signature: '0xnot-used',
        status: 'CONFIRMED',
        payoutAmount: CLAIM_AMOUNT,
        // 아직 수령 전이다. 이 NULL 이 `handleClaimed` 의 자물쇠다.
        claimedAt: null,
      },
      select: { id: true },
    });
    betId = bet.id;

    // 원장에 Claimed 로그 한 건. 폴러를 거치지 않고 직접 넣는다 — 여기서 보려는 것은
    // 폴러가 아니라 **원장에서 다시 재생할 때** 무엇이 일어나는가다.
    await prisma.chainEvent.create({
      data: {
        chainId: FIXTURE_CHAIN_ID,
        blockNumber: 10n,
        blockHash: `0x${'6'.repeat(64)}`,
        txHash: `0x${'7'.repeat(64)}`,
        logIndex: 0,
        address: MARKET_ADDRESS.toLowerCase(),
        eventName: 'Claimed',
        args: {
          eventId: CHAIN_EVENT_ID,
          user: WALLET,
          amount: CLAIM_AMOUNT.toString(),
        },
      },
    });

    await prisma.indexerCursor.create({
      data: { id: CURSOR_ID, lastProcessedBlock: CURSOR_BLOCK },
    });
  });

  afterEach(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  async function cleanUp(): Promise<void> {
    await prisma.eventComment.deleteMany({
      where: { user: { loginId: LOGIN_ID } },
    });
    await prisma.bet.deleteMany({ where: { user: { loginId: LOGIN_ID } } });
    await prisma.pointTransaction.deleteMany({
      where: { user: { loginId: LOGIN_ID } },
    });
    await prisma.bettingOption.deleteMany({
      where: { event: { chainEventId: CHAIN_EVENT_ID } },
    });
    await prisma.bettingEvent.deleteMany({
      where: {
        chainEventId: { in: [CHAIN_EVENT_ID, COMMENT_ONLY_CHAIN_EVENT_ID] },
      },
    });
    await prisma.chainEvent.deleteMany({});
    await prisma.indexerCursor.deleteMany({});
    await prisma.user.deleteMany({ where: { loginId: LOGIN_ID } });
  }

  async function balanceOf() {
    return prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        softBalance: true,
        hardBalance: true,
        softReserved: true,
        hardReserved: true,
      },
    });
  }

  /**
   * 🔴 **이 파일의 핵심 단정.**
   *
   * 두 번째 `replay.run()` 이 `hardBalance` 를 다시 올리면 안 된다. 막는 것은
   * `handleClaimed` 의 `claimedAt IS NULL` 조건이고, 그 조건이 사는 `bets` 를
   * `resetProjections` 가 **지우지 않기 때문에** 성립한다.
   *
   * 삭제 목록에 `bets` 가 들어가는 순간 이 단정이 깨진다 — 그것이 이 테스트의 존재 이유다.
   */
  it('🔴 Claimed 가 있는 원장을 두 번 replay 해도 hardBalance 가 두 배가 되지 않는다', async () => {
    const first = await replay.run();
    expect(first.applied).toBe(1);

    // 1차: 수령이 반영된다.
    expect((await balanceOf()).hardBalance).toBe(START_HARD + CLAIM_AMOUNT);
    const marked = await prisma.bet.findUniqueOrThrow({ where: { id: betId } });
    expect(marked.claimedAt).toBeInstanceOf(Date);

    // 2차: 같은 원장을 다시 재생한다. 핸들러는 돌지만 게이트에 걸려 잔액을 건드리지 않는다.
    // `applied` 를 함께 보는 이유는, 2차가 **아무것도 안 돌아서** 잔액이 그대로인 경우와
    // **돌았는데 게이트에 걸려서** 그대로인 경우를 구분하기 위해서다. 후자라야 증명이 된다.
    const second = await replay.run();
    expect(second.applied).toBe(1);

    expect((await balanceOf()).hardBalance).toBe(START_HARD + CLAIM_AMOUNT);

    // 🔴 게이트가 사는 행이 살아 있어야 위 성질이 성립한다. 잔액 단정만 두면 목록이
    // 넓어졌을 때 *"금액이 왜 다르지"* 까지만 알고 원인을 못 짚는다 — 여기서 바로 짚는다.
    await expect(
      prisma.bet.findUniqueOrThrow({ where: { id: betId } }),
    ).resolves.toMatchObject({ id: betId });
  });

  it('두 번 replay 한 뒤에도 회계 불변식이 성립한다', async () => {
    await replay.run();
    await replay.run();

    await expectInvariantsForAllUsers(prisma, [LOGIN_ID]);
  });

  /**
   * ADR-0011 이 정한 범위를 코드로 못박는다.
   *
   * Soft 와 예약은 원장에 대응물이 없다 — `grantSoft` · `reserveForBet` ·
   * `reserveForWithdraw` 의 호출자가 전부 API 이고 `HANDLERS` 에 없다. 그래서 replay 는
   * 이 값들을 **만들지도 지우지도 않는다.** 그 사실이 바뀌면 여기서 드러난다.
   */
  it('replay 는 Soft 와 예약 세 칸을 건드리지 않는다 — 재구축 범위 밖이다', async () => {
    const before = await balanceOf();

    await replay.run();

    const after = await balanceOf();
    expect(after.softBalance).toBe(before.softBalance);
    expect(after.softReserved).toBe(before.softReserved);
    expect(after.hardReserved).toBe(before.hardReserved);
  });

  // 커서는 프로젝션이 아니라 원장의 메타데이터다. 폴러는 이벤트가 없는 구간도 지나가며
  // 전진시키므로 `커서 > 원장 마지막 블록` 이 정상 상태이고, 원장 기준으로 "복원" 하면
  // 오히려 뒤로 밀린다 (`replay/README.md`).
  it('커서를 건드리지 않는다', async () => {
    await replay.run();

    const cursor = await prisma.indexerCursor.findUniqueOrThrow({
      where: { id: CURSOR_ID },
    });
    expect(cursor.lastProcessedBlock).toBe(CURSOR_BLOCK);
  });

  /**
   * 🔴 **커서 순회가 한 줄도 빠뜨리거나 겹치지 않는다** (S15P21A503-471).
   *
   * ## 왜 삽입 순서를 일부러 뒤집는가
   *
   * 완료 기준은 커서를 *"마지막 id 기준"* 으로 적었는데 **그렇게 하면 순서가 바뀐다.**
   * `id` 는 삽입 순서이고 이 루프의 정렬은 `(blockNumber, logIndex)` 다. 평소에는 둘이
   * 일치해서 `id` 커서로도 통과해 버린다 — 그래서 **일치하지 않는 원장을 일부러 만든다.**
   * 재조직 뒤 늦게 적재된 줄이 실제로 이 모양이다.
   *
   * ## 왜 `(30, 0)` 과 `(30, 1)` 이 배치 경계를 걸치게 두는가
   *
   * `batchSize = 5` 라 첫 배치가 `(30, 0)` 에서 끝나고 커서가 거기 선다. 다음 배치는
   * *"같은 블록에서 `logIndex` 가 더 큰 줄"* 을 집어야 `(30, 1)` 을 가져온다. 커서 조건의
   * 둘째 항을 지우면 **그 줄이 통째로 사라진다** — 한 블록에 로그가 둘 이상인 것은
   * 일상이므로, 이 경계가 없으면 조용히 유실된다.
   *
   * 핸들러가 없는 이벤트를 쓰는 것은 **부수효과 없이 순회만 재기 위해서**다.
   * 그 줄들이 `skipped` 로 세어지는 것 자체가 *"핸들러 없는 이벤트는 건너뛴다"* 의 확인이다.
   */
  it('🔴 삽입 순서와 블록 순서가 어긋나도 모든 줄을 정확히 한 번씩 재생한다', async () => {
    // 삽입 순서(id)는 아래 배열 순서, 블록 순서는 그 역이다.
    const scattered: { blockNumber: bigint; logIndex: number }[] = [
      { blockNumber: 30n, logIndex: 1 },
      { blockNumber: 30n, logIndex: 0 },
      { blockNumber: 20n, logIndex: 0 },
      { blockNumber: 12n, logIndex: 0 },
      { blockNumber: 11n, logIndex: 0 },
    ];

    for (const at of scattered) {
      await prisma.chainEvent.create({
        data: {
          chainId: FIXTURE_CHAIN_ID,
          blockNumber: at.blockNumber,
          blockHash: `0x${'8'.repeat(64)}`,
          txHash: `0x${at.blockNumber.toString().padStart(64, '9')}`,
          logIndex: at.logIndex,
          address: MARKET_ADDRESS.toLowerCase(),
          // 핸들러가 없는 이름이라 프로젝션을 건드리지 않는다.
          eventName: 'UnhandledForOrderProbe',
          args: {},
        },
      });
    }

    // 정렬하면 (10,0)Claimed · (11,0) · (12,0) · (20,0) · (30,0) · (30,1) 여섯 줄이고,
    // 상한 5 라 첫 배치가 (30,0) 에서 끊긴다.
    const result = await replay.run(5);

    expect(result.total).toBe(6);
    // 빠뜨리면 5보다 작고, 겹치면 5보다 크다.
    expect(result.skipped).toBe(5);
    // 원장의 Claimed 는 여전히 적용된다 — 순회를 고치면서 재생을 망가뜨리지 않았다.
    expect(result.applied).toBe(1);
  });

  /**
   * 🔴 **댓글이 replay 를 죽이지 않는지 본다** (S15P21A503-723).
   *
   * `resetProjections` 는 *"재구축 불가한 데이터가 붙지 않은 행만 지운다"* 는 원칙으로
   * `bets: none` · `aiContents: none` 인 이벤트를 지운다. 댓글은 사용자가 쓴 것이고 체인
   * 로그에 대응물이 없어 **정확히 그 원칙이 보호해야 할 부류**인데, 보존 조건에 들어 있지
   * 않으면 삭제 대상이 되어 **FK 위반으로 replay 트랜잭션 전체가 롤백된다.**
   *
   * 댓글이 안 되는 게 아니라 **replay 가 아예 안 도는** 증상이고, 에러 메시지만 봐서는
   * 댓글 때문인 줄 모른다. 로컬·개발에서 특히 잦다 — 시드 이벤트에 댓글만 달아 테스트하는
   * 흐름이 기본이고 replay 를 제일 자주 돌리는 곳도 거기다.
   *
   * ADR-0011 이 `mileage_grants.betId` 에 대해 같은 양상을 적어 두었다.
   */
  it('🔴 댓글만 달린 이벤트는 replay 후에도 남는다', async () => {
    const commentOnly = await prisma.bettingEvent.create({
      data: {
        chainEventId: COMMENT_ONLY_CHAIN_EVENT_ID,
        category: 'BASEBALL',
        title: 'e2e 댓글만 달린 경기',
        status: 'OPEN',
        startsAt: new Date('2026-09-11T09:00:00.000Z'),
        closesAt: new Date('2026-09-11T08:50:00.000Z'),
        metadataHash: `0x${'a'.repeat(64)}`,
        minBet: 100n,
        maxBet: 10000n,
        createdBy: userId,
        chainId: FIXTURE_CHAIN_ID,
        txHash: `0x${'b'.repeat(64)}`,
        logIndex: 0,
        blockNumber: 2n,
      },
      select: { id: true },
    });

    await prisma.eventComment.create({
      data: { eventId: commentOnly.id, userId, body: '오늘 선발 누구예요' },
    });

    // 보존 조건이 빠져 있으면 이 호출이 FK 위반으로 던진다.
    await expect(replay.run()).resolves.toBeDefined();

    const survived = await prisma.bettingEvent.count({
      where: { id: commentOnly.id },
    });
    expect(survived).toBe(1);

    // 댓글도 그대로다 — 이벤트만 남고 댓글이 사라지면 보존한 의미가 없다.
    const comments = await prisma.eventComment.count({
      where: { eventId: commentOnly.id },
    });
    expect(comments).toBe(1);
  });

  it.todo('프로젝션이 망가진 뒤에도 원장만으로 복구된다');
});
