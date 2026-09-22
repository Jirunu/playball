import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Wallet } from 'ethers';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { hashPassword } from '../src/modules/auth/password';
import { NftRefundService } from '../src/modules/nft/nft-refund.service';

/**
 * 발행 되돌리기 (S15P21A503-762).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * `nft-refund.service.spec.ts` 와 `nft-mints.service.spec.ts` 가 조건과 트랜잭션 모양을
 * 이미 본다. **여기서만 볼 수 있는 것은 DB 가 실제로 무엇을 하는가**다.
 *
 * 1. 🔴 **`imageCid` 를 비우면 부분 유니크 인덱스가 실제로 풀리는가** — 완료 기준 4
 *    (*"환불 뒤 같은 사용자가 다시 발행을 시도할 수 있다"*). 목으로는 증명할 수 없다
 * 2. **환불이 실제 잔액에 반영되는가** — `increment` 는 DB 가 계산한다
 * 3. **`updatedAt` 임계가 실제로 걸리는가** — `@updatedAt` 은 Prisma 가 관리한다
 * 4. **두 번 돌려도 한 번만 환불되는가** — 조건부 `updateMany` 가 DB 에서 판정한다
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 */

const PASSWORD = 'password1234!';
const START_MILEAGE = 5_000n;
const SPENT = 1_234n;

const OWNER = {
  loginId: 'e2e-nft-refund-owner',
  nickname: 'e2eNFT환불',
  email: 'e2e-nft-refund@example.com',
  phone: '010-0000-0301',
};

describe('발행 되돌리기 (통합)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let refund: NftRefundService;
  let ownerId: bigint;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    refund = app.get(NftRefundService);

    await cleanUp();

    const created = await prisma.user.create({
      data: {
        loginId: OWNER.loginId,
        passwordHash: await hashPassword(PASSWORD),
        nickname: OWNER.nickname,
        walletAddress: Wallet.createRandom().address.toLowerCase(),
        email: OWNER.email,
        phone: OWNER.phone,
        mileageBalance: START_MILEAGE,
      },
      select: { id: true },
    });
    ownerId = created.id;
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  async function cleanUp(): Promise<void> {
    await prisma.user.deleteMany({ where: { loginId: OWNER.loginId } });
  }

  /** 검사마다 행과 잔액을 초기 상태로 되돌린다. */
  async function reset(): Promise<void> {
    await prisma.nftMint.deleteMany({ where: { userId: ownerId } });
    await prisma.user.update({
      where: { id: ownerId },
      data: { mileageBalance: START_MILEAGE },
    });
  }

  async function seedMinting(
    overrides: {
      cid?: string;
      mintFailReason?: string;
      mintSignature?: string;
      minutesAgo?: number;
    } = {},
  ): Promise<bigint> {
    const created = await prisma.nftMint.create({
      data: {
        userId: ownerId,
        status: 'MINTING',
        imageCid: overrides.cid ?? 'bafkreie2erefundtestcid',
        pinataFileId: 'e2e-refund-file',
        spentMileage: SPENT,
        mintFailReason: overrides.mintFailReason ?? null,
        mintSignature: overrides.mintSignature ?? null,
      },
      select: { id: true },
    });

    // `@updatedAt` 은 Prisma 가 관리해 `create` 로 지정할 수 없다. 임계 검사를 하려면
    // 과거로 밀어야 하므로 raw 로 쓴다.
    if (overrides.minutesAgo !== undefined) {
      const at = new Date(Date.now() - overrides.minutesAgo * 60_000);
      await prisma.$executeRaw`UPDATE "nft_mints" SET "updatedAt" = ${at} WHERE "id" = ${created.id}`;
    }

    return created.id;
  }

  function mileageOf(): Promise<bigint> {
    return prisma.user
      .findUniqueOrThrow({
        where: { id: ownerId },
        select: { mileageBalance: true },
      })
      .then((u) => u.mileageBalance);
  }

  describe('확정 실패', () => {
    it('상태·관문·잔액이 한 번에 되돌아간다', async () => {
      await reset();
      const mintId = await seedMinting({ mintFailReason: 'REVERTED' });

      const result = await refund.runOnce();

      expect(result.failed).toBe(1);
      const row = await prisma.nftMint.findUniqueOrThrow({
        where: { id: mintId },
        select: { status: true, imageCid: true, pinataFileId: true },
      });
      expect(row.status).toBe('FAILED');
      expect(row.imageCid).toBeNull();
      expect(row.pinataFileId).toBeNull();
      expect(await mileageOf()).toBe(START_MILEAGE + SPENT);
    });

    /**
     * 🔴 **완료 기준 4.** `nft_mints_user_pinned_unique` 는
     * `WHERE "imageCid" IS NOT NULL` 부분 유니크라, 비운 행은 세지 않는다. 이것이 실제로
     * 성립하는지는 **DB 만 답할 수 있다.**
     */
    it('🔴 되돌린 뒤 같은 사용자가 다시 핀할 수 있다', async () => {
      await reset();
      await seedMinting({ mintFailReason: 'REVERTED' });
      await refund.runOnce();

      await expect(
        prisma.nftMint.create({
          data: {
            userId: ownerId,
            status: 'MINTING',
            imageCid: 'bafkreianothertry',
            spentMileage: SPENT,
          },
        }),
      ).resolves.toBeDefined();
    });

    it('🔴 두 번 돌려도 환불은 한 번이다', async () => {
      await reset();
      await seedMinting({ mintFailReason: 'REVERTED' });

      await refund.runOnce();
      const after = await mileageOf();
      await refund.runOnce();

      expect(await mileageOf()).toBe(after);
    });

    /**
     * 🔴 표식이 없다는 것은 **결과가 불명하다**는 뜻이다. 되돌리면 늦게 성공한 민팅과
     * 겹쳐 진짜 이중 민팅이 된다.
     */
    it('🔴 표식이 없는 행은 건드리지 않는다', async () => {
      await reset();
      const mintId = await seedMinting();

      const result = await refund.runOnce();

      expect(result.failed).toBe(0);
      const row = await prisma.nftMint.findUniqueOrThrow({
        where: { id: mintId },
        select: { status: true, imageCid: true },
      });
      expect(row.status).toBe('MINTING');
      expect(row.imageCid).not.toBeNull();
      expect(await mileageOf()).toBe(START_MILEAGE);
    });
  });

  describe('서명 미제출 회수', () => {
    it('임계를 넘긴 행을 회수한다', async () => {
      await reset();
      const mintId = await seedMinting({ minutesAgo: 30 });

      const result = await refund.runOnce();

      expect(result.abandoned).toBe(1);
      const row = await prisma.nftMint.findUniqueOrThrow({
        where: { id: mintId },
        select: { status: true, imageCid: true },
      });
      expect(row.status).toBe('FAILED');
      expect(row.imageCid).toBeNull();
      expect(await mileageOf()).toBe(START_MILEAGE + SPENT);
    });

    it('임계 안이면 건드리지 않는다 — 아직 기다려 준다', async () => {
      await reset();
      await seedMinting({ minutesAgo: 1 });

      expect((await refund.runOnce()).abandoned).toBe(0);
      expect(await mileageOf()).toBe(START_MILEAGE);
    });

    /**
     * 🔴 서명이 온 행은 전송 대기 중이다. 회수하면 **보내려던 것을 되돌린다.**
     */
    it('🔴 서명이 들어온 행은 오래됐어도 회수하지 않는다', async () => {
      await reset();
      await seedMinting({
        minutesAgo: 30,
        mintSignature: `0x${'ab'.repeat(65)}`,
      });

      expect((await refund.runOnce()).abandoned).toBe(0);
      expect(await mileageOf()).toBe(START_MILEAGE);
    });

    it('관문을 지나지 않은 행은 대상이 아니다', async () => {
      await reset();
      await prisma.nftMint.create({
        data: { userId: ownerId, status: 'DECIDING' },
      });

      expect(await refund.runOnce()).toEqual({ failed: 0, abandoned: 0 });
      expect(await mileageOf()).toBe(START_MILEAGE);
    });
  });
});
