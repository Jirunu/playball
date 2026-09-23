import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Wallet } from 'ethers';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { hashPassword } from '../src/modules/auth/password';
import { NftGenerationWorker } from '../src/modules/nft/nft-generation.worker';
import { NftMintsService } from '../src/modules/nft/nft-mints.service';

/**
 * NFT 이미지 생성 (S15P21A503-759).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * `nft-generation.worker.spec.ts` 와 `nft-mints.service.spec.ts` 가 조건과 호출 인자를
 * 이미 본다. **여기서만 볼 수 있는 것은 DB 가 실제로 무엇을 하는가**다.
 *
 * 1. 🔴 **원본 사진을 담을 칸이 정말 없는가** — 스키마에서 빠졌다는 것을 실 DB 가 판정한다
 * 2. 🔴 **`FAILED` 로 끝나면 부분 유니크가 풀려 다시 올릴 수 있는가** —
 *    `nft_mints_user_active_unique` 조건 밖이라는 것을 DB 가 판정한다
 * 3. **두 번 돌려도 한 번만 처리되는가** — 조건부 `updateMany` 가 DB 에서 판정한다
 * 4. **고아 행 정리가 상한 전에는 안 도는가** — 방금 만든 행을 죽이면 정상 경로가 깨진다
 * 5. 🔴 **실패 알림이 한 줄만 남는가** (S15P21A503-893) — 전이와 알림이 한 트랜잭션이고
 *    닫힌 행이 다음 틱의 후보에서 빠진다는 것을 실 DB 가 판정한다
 *
 * ## 기본 어댑터가 목이다
 *
 * `be/.env.test` 에 `GPU_BASE_URL` 이 없어 `GPU_ADAPTER` 가 `mock` 으로 떨어진다.
 * `MockGpuAdapter` 는 시작에 `job_id` 를, 조회에 바로 `DONE` 을 준다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 */

const PASSWORD = 'password1234!';

/** PNG 시그니처로 시작하는 최소 바이트. */
const PHOTO = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const OWNER = {
  loginId: 'e2e-nft-generation-owner',
  nickname: 'e2eNFT생성',
  email: 'e2e-nft-generation@example.com',
  phone: '010-0000-0401',
};

describe('NFT 이미지 생성 (통합)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let worker: NftGenerationWorker;
  let mints: NftMintsService;
  let ownerId: bigint;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    worker = app.get(NftGenerationWorker);
    mints = app.get(NftMintsService);

    await cleanUp();

    const created = await prisma.user.create({
      data: {
        loginId: OWNER.loginId,
        passwordHash: await hashPassword(PASSWORD),
        nickname: OWNER.nickname,
        walletAddress: Wallet.createRandom().address.toLowerCase(),
        email: OWNER.email,
        phone: OWNER.phone,
        supportedTeam: '한화',
      },
      select: { id: true },
    });
    ownerId = created.id;
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  /**
   * `startsWith` 인 이유 — 동시 상한 검사가 `${OWNER.loginId}-other-*` 사용자를 만든다
   * (사용자당 1건 제약 때문에 동시 건수를 흉내 내려면 사람이 여럿 필요하다).
   * 정확히 일치로 두면 그것들이 남아 다음 실행의 유니크 제약을 깬다.
   */
  async function cleanUp(): Promise<void> {
    await prisma.user.deleteMany({
      where: { loginId: { startsWith: OWNER.loginId } },
    });
  }

  /** 검사마다 행과 구단을 초기 상태로 되돌린다. */
  async function reset(team: string | null = '한화'): Promise<void> {
    await prisma.nftMint.deleteMany({ where: { userId: ownerId } });
    await prisma.user.update({
      where: { id: ownerId },
      data: { supportedTeam: team },
    });
  }

  /** 업로드 API 를 서비스 수준에서 부른다 (멀티파트는 e2e 가 따로 본다). */
  async function upload(): Promise<bigint> {
    const status = await mints.startGeneration(ownerId, PHOTO, 'male');
    if (status.mintId === null) throw new Error('mintId 가 없다');
    return BigInt(status.mintId);
  }

  function load(id: bigint) {
    return prisma.nftMint.findUniqueOrThrow({
      where: { id },
      select: {
        status: true,
        generatedImage: true,
        gpuJobId: true,
        generationFailReason: true,
      },
    });
  }

  /**
   * 그 발행 건에 달린 실패 알림 (S15P21A503-893).
   *
   * `targetId` 로 좁힌다 — 한 스펙 안에서 여러 건이 만들어지고 `reset()` 은 `nft_mints` 만
   * 지우므로, 사용자로 세면 앞선 검사가 남긴 줄이 섞인다.
   */
  function notificationsFor(mintId: bigint) {
    return prisma.notification.findMany({
      where: { type: 'NFT_GENERATION_FAILED', targetId: mintId },
      select: { userId: true, readAt: true },
    });
  }

  describe('접수 — 원본을 DB 에 두지 않는다', () => {
    /**
     * 🔴 이 티켓의 핵심이다. 얼굴 사진이 Postgres 에 머무는 구간을 없앴다
     * (ADR-0014 §결과 2026-09-21 정정).
     */
    it('🔴 접수하면 job_id 만 남는다 — 사진 칸은 스키마에 없다', async () => {
      await reset();
      const id = await upload();

      const row = await load(id);
      expect(row.status).toBe('GENERATING');
      expect(row.gpuJobId).not.toBeNull();

      // 스키마에서 빠졌다는 것을 실 DB 로 확인한다. 남아 있으면 이 쿼리가 통과한다.
      const columns = await prisma.$queryRaw<{ column_name: string }[]>`
        SELECT column_name FROM information_schema.columns
        WHERE table_name = 'nft_mints' AND column_name = 'sourceImage'
      `;
      expect(columns).toHaveLength(0);
    });
  });

  describe('결과 수신', () => {
    it('🔴 한 틱에 결과를 받아 DECIDING 으로 옮긴다', async () => {
      await reset();
      const id = await upload();

      const result = await worker.runOnce();

      expect(result.done).toBe(1);

      const row = await load(id);
      expect(row.status).toBe('DECIDING');
      expect(row.generatedImage).not.toBeNull();
    });

    it('🔴 두 번째 틱은 아무것도 하지 않는다 — 멱등', async () => {
      await reset();
      const id = await upload();

      await worker.runOnce();
      const second = await worker.runOnce();

      expect(second).toEqual({ done: 0, failed: 0 });
      // 🔴 성공한 건에는 실패 알림이 없다 (S15P21A503-893 완료 기준 전반부의 반대쪽).
      expect(await notificationsFor(id)).toHaveLength(0);
    });
  });

  describe('응원 구단 미선택 (계약 -816)', () => {
    /**
     * 🔴 접수 시점에 GPU 를 부르므로 **구단이 없으면 행조차 만들지 않는다.** -759 초안이
     * 걱정했던 *"업로드 뒤 구단이 바뀌는"* 경합은 읽는 시점과 보내는 시점이 같아져
     * 성립하지 않는다.
     */
    it('🔴 구단이 없으면 422 이고 행이 생기지 않는다', async () => {
      await reset(null);

      await expect(
        mints.startGeneration(ownerId, PHOTO, 'male'),
      ).rejects.toMatchObject({ code: 'NFT_MINT_TEAM_REQUIRED' });

      await expect(
        prisma.nftMint.count({ where: { userId: ownerId } }),
      ).resolves.toBe(0);
    });

    it('🔴 목록에 없는 구단 문자열도 같은 거절이다', async () => {
      await reset('엘지');

      await expect(
        mints.startGeneration(ownerId, PHOTO, 'male'),
      ).rejects.toMatchObject({ code: 'NFT_MINT_TEAM_REQUIRED' });
    });
  });

  /**
   * GPU 동시 상한 (S15P21A503-759).
   *
   * 유닛은 `count` 인자만 본다. **여기서만 볼 수 있는 것은 그 쿼리가 실 DB 에서 정말
   * 의도한 행만 세는가**다 — `gpuJobId` NULL 인 고아와 `DECIDING` 을 빼야 한다.
   */
  describe('GPU 동시 상한', () => {
    /** 남의 진행 중 발행을 흉내 낸다. 사용자당 1건 제약 때문에 매번 다른 사용자가 필요하다. */
    async function seedOtherInFlight(count: number): Promise<void> {
      for (let index = 0; index < count; index += 1) {
        const other = await prisma.user.create({
          data: {
            loginId: `${OWNER.loginId}-other-${index.toString()}`,
            passwordHash: await hashPassword(PASSWORD),
            nickname: `e2eNFT동시${index.toString()}`,
            walletAddress: Wallet.createRandom().address.toLowerCase(),
            email: `e2e-nft-gen-other-${index.toString()}@example.com`,
            phone: `010-0000-${(5000 + index).toString()}`,
            supportedTeam: 'LG',
          },
          select: { id: true },
        });
        await prisma.nftMint.create({
          data: {
            userId: other.id,
            status: 'GENERATING',
            gpuJobId: `job-other-${index.toString()}`,
          },
          select: { id: true },
        });
      }
    }

    async function cleanUpOthers(): Promise<void> {
      await prisma.user.deleteMany({
        where: { loginId: { startsWith: `${OWNER.loginId}-other-` } },
      });
    }

    afterEach(async () => {
      await cleanUpOthers();
    });

    it('🔴 상한(10)에 닿으면 접수를 거절한다', async () => {
      await reset();
      await seedOtherInFlight(10);

      await expect(
        mints.startGeneration(ownerId, PHOTO, 'male'),
      ).rejects.toMatchObject({ code: 'NFT_GENERATION_BUSY' });

      await expect(
        prisma.nftMint.count({ where: { userId: ownerId } }),
      ).resolves.toBe(0);
    });

    /**
     * 🔴 `gpuJobId` 가 NULL 인 행은 **GPU 에 안 갔다.** 세면 GPU 는 한가한데 우리가 막는다.
     */
    it('🔴 job_id 없는 행(고아)은 세지 않는다', async () => {
      await reset();
      await seedOtherInFlight(9);
      // 10번째는 고아 — GPU 는 9건만 물고 있다.
      const orphanOwner = await prisma.user.create({
        data: {
          loginId: `${OWNER.loginId}-other-orphan`,
          passwordHash: await hashPassword(PASSWORD),
          nickname: 'e2eNFT고아',
          walletAddress: Wallet.createRandom().address.toLowerCase(),
          email: 'e2e-nft-gen-other-orphan@example.com',
          phone: '010-0000-5999',
          supportedTeam: 'LG',
        },
        select: { id: true },
      });
      await prisma.nftMint.create({
        data: { userId: orphanOwner.id, status: 'GENERATING' },
        select: { id: true },
      });

      await expect(
        mints.startGeneration(ownerId, PHOTO, 'male'),
      ).resolves.toHaveProperty('status', 'GENERATING');
    });

    /** `DECIDING` 은 GPU 가 이미 놓아준 행이다. 결정 대기 30분 동안 상한을 먹으면 안 된다. */
    it('🔴 DECIDING 행은 세지 않는다', async () => {
      await reset();
      for (let index = 0; index < 10; index += 1) {
        const other = await prisma.user.create({
          data: {
            loginId: `${OWNER.loginId}-other-d${index.toString()}`,
            passwordHash: await hashPassword(PASSWORD),
            nickname: `e2eNFT결정${index.toString()}`,
            walletAddress: Wallet.createRandom().address.toLowerCase(),
            email: `e2e-nft-gen-other-d${index.toString()}@example.com`,
            phone: `010-0000-${(6000 + index).toString()}`,
          },
          select: { id: true },
        });
        await prisma.nftMint.create({
          data: {
            userId: other.id,
            status: 'DECIDING',
            gpuJobId: `job-done-${index.toString()}`,
            generatedImage: new Uint8Array(PHOTO),
          },
          select: { id: true },
        });
      }

      await expect(
        mints.startGeneration(ownerId, PHOTO, 'male'),
      ).resolves.toHaveProperty('status', 'GENERATING');
    });
  });

  describe('고아 행 정리', () => {
    /** 접수가 `job_id` 를 적기 전에 죽은 모양을 직접 만든다. */
    async function seedOrphan(minutesAgo: number): Promise<bigint> {
      const created = await prisma.nftMint.create({
        data: {
          userId: ownerId,
          status: 'GENERATING',
          createdAt: new Date(Date.now() - minutesAgo * 60_000),
        },
        select: { id: true },
      });
      return created.id;
    }

    /**
     * 🔴 **이 조건이 빠지면 방금 INSERT 된 행을 그 자리에서 죽인다** — 업로드 요청이
     * 아직 GPU 호출을 밟는 중이다.
     */
    it('🔴 상한 안의 행은 건드리지 않는다', async () => {
      await reset();
      const id = await seedOrphan(0);

      const result = await worker.runOnce();

      expect(result.failed).toBe(0);
      expect((await load(id)).status).toBe('GENERATING');
    });

    it('🔴 상한을 넘긴 고아 행을 FAILED 로 닫는다', async () => {
      await reset();
      const id = await seedOrphan(60);

      const result = await worker.runOnce();

      expect(result.failed).toBe(1);
      const row = await load(id);
      expect(row.status).toBe('FAILED');
      expect(row.generationFailReason).toContain('job_id');

      // 그 사용자 앞으로 안 읽은 알림 한 줄 (S15P21A503-893).
      expect(await notificationsFor(id)).toEqual([
        { userId: ownerId, readAt: null },
      ]);
    });

    /**
     * 🔴 **완료 기준 후반부다** (S15P21A503-893). 워커는 몇 초마다 다시 돈다 —
     * `appendNotification` 은 중복을 막지 않으므로, 닫힌 행이 다음 틱의 후보에서 빠진다는
     * 사실만이 줄이 쌓이는 것을 막는다.
     */
    it('🔴 틱을 더 돌려도 알림은 한 줄 그대로다', async () => {
      await reset();
      const id = await seedOrphan(60);

      await worker.runOnce();
      const second = await worker.runOnce();

      expect(second.failed).toBe(0);
      expect(await notificationsFor(id)).toHaveLength(1);
    });

    /**
     * 🔴 **완료 기준 3 의 "재시도 여부" 가 여기서 증명된다.** `FAILED` 는
     * `nft_mints_user_active_unique`(`WHERE status IN ('GENERATING','DECIDING')`)
     * 조건 **밖**이라 같은 사용자가 다시 올릴 수 있어야 한다.
     */
    it('🔴 닫힌 뒤에는 같은 사용자가 다시 올릴 수 있다', async () => {
      await reset();
      await seedOrphan(60);
      await worker.runOnce();

      // 부분 유니크가 풀리지 않았다면 이 접수가 409 로 막힌다.
      await expect(upload()).resolves.toBeDefined();
    });
  });

  describe('다른 상태는 건드리지 않는다', () => {
    it('DECIDING 행을 다시 처리하지 않는다', async () => {
      await reset();
      const created = await prisma.nftMint.create({
        data: {
          userId: ownerId,
          status: 'DECIDING',
          generatedImage: new Uint8Array(PHOTO),
        },
        select: { id: true },
      });

      const result = await worker.runOnce();

      expect(result).toEqual({ done: 0, failed: 0 });
      expect((await load(created.id)).status).toBe('DECIDING');
    });
  });
});
