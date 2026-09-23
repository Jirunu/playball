import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import { appendNotification } from '../src/notifications/notification-log';
import { PrismaModule } from '../src/common/prisma/prisma.module';
import { PrismaService } from '../src/common/prisma/prisma.service';

/**
 * 알림 적재 (S15P21A503-870).
 *
 * ## 왜 실 DB 가 필요한가
 *
 * 티켓의 완료 기준이 *"마이그레이션이 적용되고, 적재 서비스를 호출하면 해당 사용자 앞으로
 * **알림 한 줄이 남는다**"* 다. **목으로는 줄이 남았는지 볼 수 없다** — 목은 `create` 가
 * 불렸다는 것만 말해 주고, 표가 실제로 있는지·컬럼 이름이 맞는지·기본값이 무엇인지는
 * 아무것도 확인하지 못한다.
 *
 * 이 파일이 확인하는 다섯 가지가 곧 그 완료 기준과 새 알림 종류 계약의 전부다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * 마이그레이션은 `pnpm --filter be test:e2e` 앞에 붙은 `db-sync.mts` 가 적용한다.
 */

const LOGIN_ID = 'notification-log-user';
const OTHER_LOGIN_ID = 'notification-log-other';
const WALLET = '0x9988776655443322119988776655443322119988';
const OTHER_WALLET = '0x8877665544332211998877665544332211998877';

/** 대상 표가 종류마다 달라 FK 가 없다 — 실재하지 않는 id 여도 저장된다. */
const TARGET_ID = 4242n;

describe('알림 적재 (Real DB on port 5443)', () => {
  let prisma: PrismaService;
  let userId: bigint;
  let otherUserId: bigint;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [testConfigModule(), PrismaModule],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    await prisma.$connect();
    await cleanUp();

    userId = await createUser(LOGIN_ID, WALLET, '알림테스터');
    otherUserId = await createUser(OTHER_LOGIN_ID, OTHER_WALLET, '알림남');
  });

  afterAll(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  /** 매 테스트는 두 사용자 모두 알림 0줄에서 시작한다. */
  beforeEach(async () => {
    await prisma.notification.deleteMany({
      where: { userId: { in: [userId, otherUserId] } },
    });
  });

  async function createUser(
    loginId: string,
    walletAddress: string,
    nickname: string,
  ): Promise<bigint> {
    const user = await prisma.user.create({
      data: {
        loginId,
        passwordHash: 'dummy',
        nickname,
        role: 'USER',
        walletAddress,
        address: '서울시 강남구',
        email: `${loginId}@example.com`,
        phone: '01000000000',
      },
      select: { id: true },
    });
    return user.id;
  }

  async function cleanUp() {
    // 알림은 사용자에 `onDelete: Cascade` 라 함께 지워진다.
    await prisma.user.deleteMany({
      where: { loginId: { in: [LOGIN_ID, OTHER_LOGIN_ID] } },
    });
  }

  const readNotifications = (id: bigint) =>
    prisma.notification.findMany({ where: { userId: id } });

  // ───────────────────────────────────────────────────────────
  // 완료 기준 — "적재 서비스를 호출하면 해당 사용자 앞으로 알림 한 줄이 남는다"
  // ───────────────────────────────────────────────────────────

  it('호출하면 그 사용자 앞으로 한 줄이 남는다', async () => {
    await appendNotification(prisma, {
      userId,
      type: 'BET_REJECTED',
      targetId: TARGET_ID,
    });

    const rows = await readNotifications(userId);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId,
      type: 'BET_REJECTED',
      targetId: TARGET_ID,
    });
  });

  it('남의 앞으로는 남지 않는다', async () => {
    await appendNotification(prisma, {
      userId,
      type: 'CHARGE_FAILED',
      targetId: TARGET_ID,
    });

    await expect(readNotifications(otherUserId)).resolves.toHaveLength(0);
  });

  it('새 줄은 안 읽음이다 — `readAt` 이 비어 있고 `createdAt` 은 채워진다', async () => {
    await appendNotification(prisma, {
      userId,
      type: 'NFT_GENERATION_FAILED',
      targetId: TARGET_ID,
    });

    const [row] = await readNotifications(userId);

    expect(row?.readAt).toBeNull();
    expect(row?.createdAt).toBeInstanceOf(Date);
  });

  it('인출 실패 종류도 같은 공통 적재 경로를 쓴다', async () => {
    await appendNotification(prisma, {
      userId,
      type: 'WITHDRAWAL_FAILED',
      targetId: TARGET_ID,
    });

    await expect(readNotifications(userId)).resolves.toHaveLength(1);
  });

  /**
   * 🔴 이 스펙이 이 파일에서 가장 중요하다.
   *
   * 적재가 자기 트랜잭션을 열면 호출자가 롤백해도 알림만 살아남는다 — *"거절되지 않았는데
   * 거절 알림을 받은 사용자"* 가 생긴다. 함수가 `tx` 를 받아 **쓰기만 하고** 트랜잭션을
   * 열지 않는다는 계약을 여기서 못 박는다.
   */
  it('호출자가 롤백하면 함께 사라진다 — 자기 트랜잭션을 열지 않는다', async () => {
    const boom = new Error('호출자가 실패했다');

    await expect(
      prisma.$transaction(async (tx) => {
        await appendNotification(tx, {
          userId,
          type: 'BET_REJECTED',
          targetId: TARGET_ID,
        });
        throw boom;
      }),
    ).rejects.toBe(boom);

    await expect(readNotifications(userId)).resolves.toHaveLength(0);
  });

  // ───────────────────────────────────────────────────────────
  // 중복 방지 유니크 키 (S15P21A503-902)
  // ───────────────────────────────────────────────────────────

  it('같은 키로 두 번 불러도 한 줄이다', async () => {
    const input = {
      userId,
      type: 'CHARGE_FAILED',
      targetId: TARGET_ID,
    } as const;

    await appendNotification(prisma, input);
    await appendNotification(prisma, input);

    await expect(readNotifications(userId)).resolves.toHaveLength(1);
  });

  it('사람이 다르면 같은 대상이어도 각자 받는다', async () => {
    const input = { type: 'EVENT_CANCELLED', targetId: TARGET_ID } as const;

    await appendNotification(prisma, { ...input, userId });
    await appendNotification(prisma, { ...input, userId: otherUserId });

    await expect(readNotifications(userId)).resolves.toHaveLength(1);
    await expect(readNotifications(otherUserId)).resolves.toHaveLength(1);
  });

  /**
   * 🔴 이 티켓의 핵심이다 — 유니크 키가 **정상 알림을 먹지 않는다**.
   *
   * 거절된 베팅은 같은 경기에 다시 걸 때 `bets.id` 가 그대로 재활용된다(S15P21A503-315).
   * 그래서 `(userId, BET_REJECTED, betId)` 가 정상적으로 두 번 생긴다. `dedupeKey` 가
   * 그 둘을 가르지 못하면 두 번째 거절 알림이 **조용히 사라진다.**
   */
  it('BET_REJECTED 는 논스가 다르면 같은 베팅이어도 두 줄이다 — 재활용 후 재거절', async () => {
    const input = {
      userId,
      type: 'BET_REJECTED',
      targetId: TARGET_ID,
    } as const;

    await appendNotification(prisma, { ...input, dedupeKey: '11' });
    // 재활용이 논스를 새 값으로 덮은 뒤 다시 거절된 상황.
    await appendNotification(prisma, { ...input, dedupeKey: '22' });

    await expect(readNotifications(userId)).resolves.toHaveLength(2);
  });

  it('BET_REJECTED 도 같은 논스면 한 줄이다 — 같은 시도의 replay', async () => {
    const input = {
      userId,
      type: 'BET_REJECTED',
      targetId: TARGET_ID,
    } as const;

    await appendNotification(prisma, { ...input, dedupeKey: '11' });
    await appendNotification(prisma, { ...input, dedupeKey: '11' });

    await expect(readNotifications(userId)).resolves.toHaveLength(1);
  });

  /**
   * 🔴 이 스펙이 `create` 로의 회귀를 잡는 유일한 자리다.
   *
   * 유니크 제약만 걸고 평범한 `INSERT` 를 쓰면 중복에서 P2002 가 나고, PostgreSQL 은
   * **트랜잭션 전체를 abort** 시킨다. 적재가 호출자의 트랜잭션 안에서 도는 구조라
   * 알림만 막히는 게 아니라 **그것을 감싼 상태 전이까지 롤백된다** — 베팅이 `REJECTED` 로
   * 못 가고 잔액 해제도 되돌아간다. 제약을 거는 것보다 나쁜 상태다.
   *
   * 아래는 그 구조를 그대로 흉내 낸다 — 중복 적재 **뒤에** 같은 트랜잭션으로 다른 쓰기를
   * 하고, 그것이 커밋됐는지 본다.
   */
  it('중복 적재가 호출자의 트랜잭션을 죽이지 않는다 — 뒤따르는 쓰기가 커밋된다', async () => {
    const input = {
      userId,
      type: 'WITHDRAWAL_FAILED',
      targetId: TARGET_ID,
    } as const;

    await appendNotification(prisma, input);

    await expect(
      prisma.$transaction(async (tx) => {
        // 이미 있는 키다. 여기서 던지면 아래 갱신까지 함께 죽는다.
        await appendNotification(tx, input);

        await tx.user.update({
          where: { id: userId },
          data: { nickname: '트랜잭션생존' },
        });
      }),
    ).resolves.not.toThrow();

    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { nickname: true },
    });
    expect(user.nickname).toBe('트랜잭션생존');
    await expect(readNotifications(userId)).resolves.toHaveLength(1);

    // 뒷 스펙이 닉네임에 기대지 않도록 되돌린다.
    await prisma.user.update({
      where: { id: userId },
      data: { nickname: '알림테스터' },
    });
  });
});
