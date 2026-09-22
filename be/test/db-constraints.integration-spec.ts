import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import { PrismaModule } from '../src/common/prisma/prisma.module';
import { PrismaService } from '../src/common/prisma/prisma.service';

/**
 * 잔액·예약 무결성을 **DB 가** 강제하는지 본다 (S15P21A503-445, ADR-0010).
 *
 * ## 왜 이 파일이 따로 있나
 *
 * 461 이 친 그물은 **테스트 시간**에 돈다 — 스펙이 끝날 때마다 불변식을 검사한다.
 * 여기서 보는 것은 **운영 시간**의 그물이다. 앱 코드를 거치지 않고 raw SQL 로 직접
 * 때려도 DB 가 거절하는가, 그것이 이 티켓의 완료 기준이다.
 *
 * 그래서 이 파일은 **일부러 원장 함수를 쓰지 않는다.** `$executeRaw` 로 직접 쓴다 —
 * 앱을 우회한 경로가 막히는지가 관심사다.
 *
 * ## 규칙마다 검사 시점이 다르다
 *
 * | 규칙 | 수단 | 언제 터지나 |
 * |---|---|---|
 * | 음수 금지 | 즉시 `CHECK` | 문장 실행 즉시 |
 * | 예약 ≤ 잔액 (I1·I2) | 지연 제약 트리거 | **커밋 시점** |
 * | 지갑 주소 소문자 | 즉시 `CHECK` | 문장 실행 즉시 |
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 */

/** 이 파일이 만들고 이 파일이 지우는 전용 계정. */
const LOGIN_ID = 'e2e-db-constraints-user';
const WALLET = '0x0000000000000000000000000000000000000445';

describe('DB 무결성 제약 (S15P21A503-445)', () => {
  let prisma: PrismaService;
  let userId: bigint;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [testConfigModule(), PrismaModule],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    await prisma.$connect();
  });

  afterAll(async () => {
    await cleanUp();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await cleanUp();
    const user = await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: 'not-used-here',
        nickname: '제약검증',
        walletAddress: WALLET,
        address: '서울특별시 강남구 테헤란로 1',
        email: 'e2e-445@example.com',
        phone: '010-0000-0445',
        hardBalance: 1000n,
      },
      select: { id: true },
    });
    userId = user.id;
  });

  /** 베팅 → 경기 → 충전 → 사용자 순서로 지운다. 반대로 하면 외래 키에 걸린다. */
  async function cleanUp() {
    await prisma.bet.deleteMany({ where: { user: { loginId: LOGIN_ID } } });
    await prisma.bettingEvent.deleteMany({
      where: { chainEventId: '445001' },
    });
    await prisma.pointTransaction.deleteMany({
      where: { user: { loginId: LOGIN_ID } },
    });
    await prisma.user.deleteMany({ where: { loginId: LOGIN_ID } });
  }

  const userRow = () =>
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        softBalance: true,
        hardBalance: true,
        softReserved: true,
        hardReserved: true,
      },
    });

  // ───────────────────────────────────────────────────────────
  // ① 음수 금지 — 즉시 CHECK
  // ───────────────────────────────────────────────────────────

  describe('음수 금지 (즉시 CHECK)', () => {
    /**
     * 🔴 **이것이 티켓의 완료 기준이다.** 감산 세 곳(`consumeReservation` ·
     * `releaseReservation` · `clawbackSoft`)에 하한 조건이 없어, 한 번 어긋나면 잔액이
     * 조용히 음수가 되고 `reserveForBet` 이 그 음수를 그대로 먹는다.
     */
    it('🔴 users 잔액·예약 네 칸에 음수를 쓸 수 없다', async () => {
      const columns = [
        'softBalance',
        'hardBalance',
        'softReserved',
        'hardReserved',
      ] as const;

      for (const column of columns) {
        await expect(
          prisma.$executeRawUnsafe(
            `UPDATE "users" SET "${column}" = -1 WHERE "id" = $1`,
            userId,
          ),
        ).rejects.toThrow(new RegExp(`users_${column}_nonneg`));
      }
    });

    it('🔴 bets 예약 두 칸에 음수를 쓸 수 없다', async () => {
      const bet = await putBet();

      for (const column of ['reservedSoft', 'reservedHard'] as const) {
        await expect(
          prisma.$executeRawUnsafe(
            `UPDATE "bets" SET "${column}" = -1 WHERE "id" = $1`,
            bet,
          ),
        ).rejects.toThrow(new RegExp(`bets_${column}_nonneg`));
      }
    });

    /**
     * 티켓 설명은 *"예약 2칸"* 이라 적었지만 감사 원문은 **"예약 4칸"** 이다. 여기 두 칸이
     * 빠지면 충전 실패 복구(`clawbackSoft`)가 감산하는 자리가 무방비로 남는다.
     */
    it('🔴 point_transactions 두 칸에 음수를 쓸 수 없다', async () => {
      const charge = await putCharge();

      for (const column of ['softGranted', 'reservedHard'] as const) {
        await expect(
          prisma.$executeRawUnsafe(
            `UPDATE "point_transactions" SET "${column}" = -1 WHERE "id" = $1`,
            charge,
          ),
        ).rejects.toThrow(new RegExp(`point_transactions_${column}_nonneg`));
      }
    });

    /**
     * 제약의 값어치는 *"그 문장만 실패"* 가 아니라 **트랜잭션 전체가 되감기는 것**이다.
     * 한 문장만 튕기고 나머지가 커밋되면 오히려 더 이상한 상태가 남는다.
     */
    it('🔴 위반이 트랜잭션 전체를 되감는다', async () => {
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.user.update({
            where: { id: userId },
            data: { nickname: '바뀌면안된다' },
          });
          await tx.$executeRaw`
            UPDATE "users" SET "hardBalance" = -1 WHERE "id" = ${userId}
          `;
        }),
      ).rejects.toThrow(/users_hardBalance_nonneg/);

      const row = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { nickname: true },
      });
      expect(row.nickname).toBe('제약검증');
    });
  });

  // ───────────────────────────────────────────────────────────
  // ② 예약 상한 I1·I2 — 지연 제약 트리거
  // ───────────────────────────────────────────────────────────

  describe('예약 상한 (커밋 시점 지연 트리거)', () => {
    /**
     * 🔴 **이 단정이 설계의 핵심이다.**
     *
     * 정책 354 §8-2 가 *"중간 상태(잔액만 옮기고 재배정 전)는 깨져 있는 것이 정상이다"* 로
     * 정했고 `confirmToHard` 가 그 모양이다. 그래서 상한은 즉시 CHECK 가 될 수 없다 —
     * 넣으면 **정상 동작이 거부된다.**
     *
     * 그리고 지연 트리거라도 `NEW` 를 쓰면 같은 문제가 난다. 지연된 AFTER ROW 트리거는
     * 커밋 때 큐에 쌓인 이벤트를 하나씩 발화하고 **각 이벤트는 그 문장 시점의 튜플**을
     * 들고 오기 때문이다. 트리거 함수가 현재 행을 다시 읽어야만 이 테스트가 통과한다.
     */
    it('🔴 중간에 상한을 깨도 커밋 시점에 회복되면 통과한다', async () => {
      await prisma.$transaction(async (tx) => {
        // Hard 1000 을 전액 잠근다.
        await tx.$executeRaw`
          UPDATE "users" SET "hardReserved" = 1000 WHERE "id" = ${userId}
        `;
        // 🔴 여기서 잔액만 줄어 hardReserved(1000) > hardBalance(400) 이 된다.
        await tx.$executeRaw`
          UPDATE "users" SET "hardBalance" = 400 WHERE "id" = ${userId}
        `;
        // 재배정에 해당하는 회복.
        await tx.$executeRaw`
          UPDATE "users" SET "hardReserved" = 300 WHERE "id" = ${userId}
        `;
      });

      expect(await userRow()).toMatchObject({
        hardBalance: 400n,
        hardReserved: 300n,
      });
    });

    it('🔴 커밋 시점에도 Hard 예약이 잔액을 넘으면 거부된다 (I2)', async () => {
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRaw`
            UPDATE "users" SET "hardReserved" = 9999 WHERE "id" = ${userId}
          `;
        }),
      ).rejects.toThrow(/I2 위반/);

      // 되감겼다.
      expect(await userRow()).toMatchObject({
        hardBalance: 1000n,
        hardReserved: 0n,
      });
    });

    it('🔴 커밋 시점에도 Soft 예약이 잔액을 넘으면 거부된다 (I1)', async () => {
      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRaw`
            UPDATE "users" SET "softReserved" = 500 WHERE "id" = ${userId}
          `;
        }),
      ).rejects.toThrow(/I1 위반/);
    });

    /**
     * 🔴 **재조직 되돌림만의 예외** (정책 §5-1 ⑤ · `reorg.service.ts`).
     *
     * 체인이 되감기면 지갑의 토큰이 실제로 사라지는데, 그 돈에 걸린 베팅은 **죽이지 않는
     * 것**이 제품 결정이다 — 재조직은 드물고 잘못 죽이면 되살릴 수 없다. 그 순간 I2 는
     * 진짜로 성립하지 않으므로, 그 트랜잭션만 스스로를 면제한다.
     *
     * 면제 없이 트리거를 걸었더니 전체 e2e 815건 중 되돌림 테스트 1건이 실제로 깨졌다.
     */
    it('🔴 재조직 면제 스위치를 켠 트랜잭션은 상한을 넘겨도 커밋된다', async () => {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          "SET LOCAL app.allow_over_reservation = 'on'",
        );
        await tx.$executeRaw`
          UPDATE "users"
             SET "hardBalance" = 0, "hardReserved" = 1000
           WHERE "id" = ${userId}
        `;
      });

      expect(await userRow()).toMatchObject({
        hardBalance: 0n,
        hardReserved: 1000n,
      });
    });

    /**
     * `SET LOCAL` 이므로 트랜잭션과 함께 사라져야 한다. 새면 그 뒤의 모든 트랜잭션이
     * 조용히 무방비가 된다 — 스위치를 둔 대가가 그것이라 여기서 못 박는다.
     */
    it('🔴 면제는 다음 트랜잭션으로 새지 않는다', async () => {
      await prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          "SET LOCAL app.allow_over_reservation = 'on'",
        );
        await tx.$executeRaw`
          UPDATE "users" SET "hardReserved" = 1000 WHERE "id" = ${userId}
        `;
      });

      await expect(
        prisma.$transaction(async (tx) => {
          await tx.$executeRaw`
            UPDATE "users" SET "hardBalance" = 1 WHERE "id" = ${userId}
          `;
        }),
      ).rejects.toThrow(/I2 위반/);
    });
  });

  // ───────────────────────────────────────────────────────────
  // ③ 지갑 주소 소문자 (감사 DB-11)
  // ───────────────────────────────────────────────────────────

  describe('지갑 주소 소문자', () => {
    /**
     * 가입은 소문자로 저장하고(`auth.service.ts`) 체인 파서는 로그의 체크섬 주소를 낮춰
     * 조회한다. 한쪽이라도 대문자로 들어오면 **조회가 0건이 되는데 오류는 나지 않는다** —
     * 인덱서가 사용자를 못 찾고 조용히 지나간다.
     */
    it('🔴 대문자가 섞인 지갑 주소를 저장할 수 없다', async () => {
      await expect(
        prisma.$executeRaw`
          UPDATE "users"
             SET "walletAddress" = '0xAAAA000000000000000000000000000000000445'
           WHERE "id" = ${userId}
        `,
      ).rejects.toThrow(/users_walletAddress_lowercase/);
    });

    /**
     * 정상 경로가 막히면 안 된다. 가입은 소문자로 저장하므로 그 값은 그대로 통과한다.
     *
     * ⚠️ `NULL` 은 검사하지 않는다 — `users.walletAddress` 는 `String @unique` 라
     * **NOT NULL** 이다. CHECK 의 NULL 통과 성질은 이 컬럼에서는 쓸 자리가 없다.
     */
    it('소문자 주소는 그대로 저장된다', async () => {
      const next = `0x${'b'.repeat(40)}`;

      await prisma.user.update({
        where: { id: userId },
        data: { walletAddress: next },
      });

      const row = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { walletAddress: true },
      });
      expect(row.walletAddress).toBe(next);
    });
  });

  // ───────────────────────────────────────────────────────────

  /** 예약 칸을 가진 베팅 줄 하나. 경기·옵션 없이 최소 컬럼만 채운다. */
  async function putBet(): Promise<bigint> {
    const event = await prisma.bettingEvent.create({
      data: {
        chainEventId: '445001',
        category: 'KBO',
        title: '제약 검증용',
        startsAt: new Date('2026-09-14T09:00:00.000Z'),
        metadataHash: `0x${'4'.repeat(64)}`,
        minBet: 100n,
        maxBet: 1_000n,
        closesAt: new Date('2026-09-14T08:00:00.000Z'),
        status: 'OPEN',
        createdBy: userId,
        chainId: 31337,
        txHash: `0x${'4'.repeat(64)}`,
        logIndex: 0,
        blockNumber: 1n,
      },
      select: { id: true },
    });

    const bet = await prisma.bet.create({
      data: {
        eventId: event.id,
        walletAddress: WALLET,
        userId,
        optionIndex: 0,
        amount: 100n,
        status: 'QUEUED',
        signature: `0x${'4'.repeat(130)}`,
        nonce: '445001',
        deadline: new Date('2026-09-14T08:00:00.000Z'),
      },
      select: { id: true },
    });
    return bet.id;
  }

  /** 예약·선지급 칸을 가진 충전 줄 하나. */
  async function putCharge(): Promise<bigint> {
    const row = await prisma.pointTransaction.create({
      data: {
        userId,
        direction: 'CHARGE',
        amount: 100n,
        status: 'PAID',
        paymentId: 'db-constraints-445',
      },
      select: { id: true },
    });
    return row.id;
  }

  // ───────────────────────────────────────────────────────────
  // ④ NFT 발행 1회 제한 — 부분 유니크 인덱스 (S15P21A503-715)
  // ───────────────────────────────────────────────────────────

  describe('NFT 발행 제한 (부분 유니크 둘, S15P21A503-715 · S15P21A503-758)', () => {
    /**
     * 🔴 **제한의 기준은 행의 존재가 아니라 `imageCid` 의 존재다** (ADR-0014 §결정).
     *
     * `userId @unique` 였다면 생성 실패·폐기·만료로 생긴 행 하나가 그 사용자의 기회를
     * 영영 소모한다. ADR-0014 가 그것을 **대안 F 로 기각**했고, 그래서 제약이
     * `WHERE "imageCid" IS NOT NULL` 인 부분 유니크다.
     *
     * 이 파일의 방침대로 **앱 코드를 거치지 않고** raw SQL 로 직접 때린다. 파이프라인이
     * 아직 없기도 하지만, 관심사가 *"앱을 우회한 경로가 막히는가"* 이기 때문이다.
     *
     * `updatedAt` 을 직접 넣는 이유 — `@updatedAt` 은 **Prisma 가** 채우는 값이라 DB
     * 기본값이 없다. raw INSERT 는 그 관리 밖이다.
     *
     * ⚠️ **`status` 를 인자로 받는다** (S15P21A503-758). 예전에는 전부 `'DECIDING'` 이었는데,
     * 진행 중 행을 하나로 묶는 두 번째 부분 유니크가 생겨 **쌓아 둘 이력은 끝난 상태여야**
     * 한다. 핀된 행에 `'MINTED'` 를 쓰는 것은 실제 파이프라인과도 맞는다 — 관문이
     * `imageCid` 기록과 `MINTING` 전이를 한 트랜잭션에서 하므로 `imageCid` 가 있는데
     * `DECIDING` 인 행은 현실에 없다.
     */
    const insertMint = (imageCid: string | null, status = 'MINTED') =>
      prisma.$executeRaw`
        INSERT INTO "nft_mints" ("userId", "status", "imageCid", "updatedAt")
        VALUES (${userId}, ${status}, ${imageCid}, now())
      `;

    it('🔴 imageCid 가 채워진 행은 사용자당 하나뿐이다', async () => {
      await insertMint('bafybeihgxdzljxb26q6nf3r3eif-first');

      await expect(
        insertMint('bafybeihgxdzljxb26q6nf3r3eif-second'),
      ).rejects.toThrow(/nft_mints_user_pinned_unique/);
    });

    it('🔴 imageCid 가 NULL 인 행은 여러 개 만들 수 있다 — 핀 전이면 몇 번이든 재시도한다', async () => {
      await insertMint(null, 'FAILED');
      await insertMint(null, 'EXPIRED');
      await insertMint(null, 'DECIDING');

      await expect(prisma.nftMint.count({ where: { userId } })).resolves.toBe(
        3,
      );
    });

    it('핀 전 시도가 여러 번 쌓여 있어도 그중 하나만 핀될 수 있다', async () => {
      await insertMint(null, 'FAILED');
      await insertMint(null, 'EXPIRED');
      await insertMint('bafybeihgxdzljxb26q6nf3r3eif-winner');

      await expect(
        insertMint('bafybeihgxdzljxb26q6nf3r3eif-loser'),
      ).rejects.toThrow(/nft_mints_user_pinned_unique/);
    });

    /**
     * 🔴 **진행 중인 발행은 사용자당 하나다** (S15P21A503-758).
     *
     * 위 인덱스와 **축이 다르다.** 저쪽은 `WHERE "imageCid" IS NOT NULL` 이라 핀을 마친
     * 행만 본다 — 핀 전 구간이 비어 있어서, 업로드를 동시에 두 번 보내면 `GENERATING`
     * 행이 둘 생기고 GPU 작업이 두 번 돈다. 앱의 선검사는 읽기 → 쓰기라 그 사이를 막지
     * 못하므로, **막는 것은 이 인덱스뿐이다.**
     */
    it('🔴 진행 중(GENERATING·DECIDING) 행은 사용자당 하나뿐이다', async () => {
      await insertMint(null, 'GENERATING');

      await expect(insertMint(null, 'DECIDING')).rejects.toThrow(
        /nft_mints_user_active_unique/,
      );
    });

    /**
     * 위 제한이 "평생 한 번" 이 되면 안 된다 — 생성이 실패한 사용자가 영영 카드를 못 만든다.
     * ADR-0014 가 대안 F(`userId @unique`)를 기각한 이유가 그것이다.
     */
    it('끝난 이력(FAILED·EXPIRED)은 진행 중 하나를 막지 않는다', async () => {
      await insertMint(null, 'FAILED');
      await insertMint(null, 'EXPIRED');

      await expect(insertMint(null, 'GENERATING')).resolves.toBe(1);
    });
  });
});
