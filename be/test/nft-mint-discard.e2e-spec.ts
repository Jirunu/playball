import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Wallet } from 'ethers';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { ERROR_CODES } from '../src/common/errors/codes';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { hashPassword } from '../src/modules/auth/password';

/**
 * 생성 결과 폐기 (S15P21A503-852).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * `nft-mints.service.spec.ts` 는 Prisma 를 목으로 세운다. 그래서 못 보는 것이 넷이다.
 *
 * 1. 🔴 **폐기 뒤 재업로드가 실제로 열리는가** — 이 티켓의 완료 기준 4다. 재업로드를 막는
 *    것은 서비스 코드가 아니라 부분 유니크 인덱스 `nft_mints_user_active_unique`
 *    (`WHERE status IN ('GENERATING','DECIDING')`)이고, **목은 인덱스를 모른다.**
 *    `EXPIRED` 가 그 조건 밖이라는 것은 DB 만 답할 수 있다
 * 2. **204 의 본문이 실제로 비는가** — `ResponseInterceptor` 는 204 에서도 봉투를 만든다.
 *    그것을 버리는 것은 Express 이고, 인터셉터도 Express 도 목 밖에 있다
 * 3. **`DELETE :mintId` 가 라우트로 잡히는가** — 등록 순서는 런타임 동작이다
 * 4. **전역 가드가 이 라우트를 막는가** — `@Public()` 을 안 붙였다는 사실만으로 잠긴다
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 */

const PASSWORD = 'password1234!';

/** 폐기하는 본인. */
const OWNER = {
  loginId: 'e2e-nft-discard',
  nickname: 'e2e폐기주인',
  email: 'e2e-nft-discard@example.com',
  phone: '010-0000-0111',
};

/** 남의 행 404 를 맡는 계정. */
const STRANGER = {
  loginId: 'e2e-nft-discard-other',
  nickname: 'e2e폐기타인',
  email: 'e2e-nft-discard-other@example.com',
  phone: '010-0000-0112',
};

/**
 * PNG 시그니처. 폐기가 바이트를 실제로 비우는지 보는 데 이것으로 충분하다.
 *
 * `Buffer` 가 아니라 `Uint8Array` 다 — Prisma 의 `Bytes` 입력 타입이
 * `Uint8Array<ArrayBuffer>` 인데 `Buffer` 는 `ArrayBufferLike` 라 대입되지 않는다.
 */
const IMAGE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** 재업로드에 실어 보낼 사진. `attach` 는 `Buffer` 를 받는다. */
const PNG = Buffer.from(IMAGE);

type ErrorBody = { success: false; error: { code: string; requestId: string } };

describe('NFT 생성 결과 폐기 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let ownerId: bigint;
  let strangerId: bigint;

  const tokens = new Map<string, string>();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    await cleanUp();

    ownerId = await seedUser(OWNER);
    strangerId = await seedUser(STRANGER);
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  async function seedUser(user: typeof OWNER): Promise<bigint> {
    const created = await prisma.user.create({
      data: {
        loginId: user.loginId,
        passwordHash: await hashPassword(PASSWORD),
        nickname: user.nickname,
        walletAddress: Wallet.createRandom().address.toLowerCase(),
        email: user.email,
        phone: user.phone,
        // 폐기 뒤 재업로드 검사가 이 칸을 읽는다 — 비어 있으면 접수가 422 다
        // (S15P21A503-759).
        supportedTeam: '한화',
      },
      select: { id: true },
    });
    return created.id;
  }

  /** `nft_mints` 는 사용자에 `onDelete: Cascade` 라 사용자만 지우면 함께 사라진다. */
  async function cleanUp(): Promise<void> {
    await prisma.user.deleteMany({
      where: { loginId: { in: [OWNER.loginId, STRANGER.loginId] } },
    });
  }

  async function issueToken(loginId: string): Promise<string> {
    const cached = tokens.get(loginId);
    if (cached !== undefined) return cached;

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/log-in')
      .send({ loginId, password: PASSWORD })
      .expect(200);

    const token = (response.body as { data: { accessToken: string } }).data
      .accessToken;
    tokens.set(loginId, token);
    return token;
  }

  /**
   * 검사마다 이력을 새로 깐다. 🔴 **부분 유니크 인덱스 때문에 반드시 필요하다** —
   * 앞 검사가 남긴 `DECIDING` 행이 있으면 다음 `seedMint` 가 인덱스에 걸려 터진다.
   */
  async function resetMints(userId: bigint = ownerId): Promise<void> {
    await prisma.nftMint.deleteMany({ where: { userId } });
  }

  async function seedMint(data: {
    userId?: bigint;
    status: string;
    imageCid?: string;
    generatedImage?: Uint8Array<ArrayBuffer>;
  }): Promise<bigint> {
    const created = await prisma.nftMint.create({
      data: {
        userId: data.userId ?? ownerId,
        status: data.status,
        imageCid: data.imageCid ?? null,
        generatedImage: data.generatedImage ?? IMAGE,
      },
      select: { id: true },
    });
    return created.id;
  }

  /** `async` 로 두면 supertest 의 체이닝(`.expect()`)이 Promise 뒤로 숨는다. */
  function discard(
    token: string,
    userId: bigint,
    mintId: bigint,
  ): request.Test {
    return request(app.getHttpServer())
      .delete(
        `/api/v1/users/${userId.toString()}/nft-mints/${mintId.toString()}`,
      )
      .set('Authorization', `Bearer ${token}`);
  }

  describe('폐기', () => {
    it('204 를 주고 본문이 비어 있다', async () => {
      await resetMints();
      const mintId = await seedMint({ status: 'DECIDING' });
      const token = await issueToken(OWNER.loginId);

      const response = await discard(token, ownerId, mintId).expect(204);

      // 🔴 인터셉터가 봉투를 만들지만 Express 가 204 의 본문을 버린다. 그것을 여기서 본다 —
      //    FE 의 공용 `client.ts` 가 204 를 본문 없이 갈라내는 전제다.
      expect(response.body).toEqual({});
      expect(response.text).toBe('');
    });

    it('행이 EXPIRED 로 내려가고 이미지가 비워진다', async () => {
      await resetMints();
      const mintId = await seedMint({ status: 'DECIDING' });
      const token = await issueToken(OWNER.loginId);

      await discard(token, ownerId, mintId).expect(204);

      const saved = await prisma.nftMint.findUniqueOrThrow({
        where: { id: mintId },
        select: { status: true, generatedImage: true },
      });
      expect(saved.status).toBe('EXPIRED');
      expect(saved.generatedImage).toBeNull();
    });

    /**
     * 🔴 **이 티켓의 완료 기준 4이고, 실 DB 로만 볼 수 있다.**
     *
     * 재업로드를 막고 있는 것은 앱이 아니라 부분 유니크 인덱스다. 폐기가 상태를 인덱스
     * 조건 밖(`EXPIRED`)으로 내보내기 때문에 열리는 것이라, **인덱스가 걸린 진짜 DB 에서만
     * 성립한다.** 폐기와 "다시 만들기" 에 엔드포인트를 하나만 둔 근거가 이 검사다.
     */
    it('🔴 폐기 직후 같은 사용자가 사진을 다시 올릴 수 있다', async () => {
      await resetMints();
      const mintId = await seedMint({ status: 'DECIDING' });
      const token = await issueToken(OWNER.loginId);

      // 폐기 전에는 인덱스가 막는다 — 이것이 확인돼야 뒤의 성공이 의미를 가진다.
      const blocked = await request(app.getHttpServer())
        .post(`/api/v1/users/${ownerId.toString()}/nft-mints`)
        .set('Authorization', `Bearer ${token}`)
        .field('gender', 'male')
        .attach('image', PNG, { filename: 'me.png', contentType: 'image/png' })
        .expect(409);
      expect((blocked.body as ErrorBody).error.code).toBe(
        ERROR_CODES.NFT_MINT_IN_PROGRESS,
      );

      await discard(token, ownerId, mintId).expect(204);

      await request(app.getHttpServer())
        .post(`/api/v1/users/${ownerId.toString()}/nft-mints`)
        .set('Authorization', `Bearer ${token}`)
        .field('gender', 'male')
        .attach('image', PNG, { filename: 'me.png', contentType: 'image/png' })
        .expect(201);
    });
  });

  describe('거절', () => {
    it('없는 행은 404 다', async () => {
      await resetMints();
      const token = await issueToken(OWNER.loginId);

      const response = await discard(token, ownerId, 99_999_999n).expect(404);
      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.NOT_FOUND,
      );
    });

    /** 남의 발행이 존재하는지를 응답 코드로 흘리지 않는다 — 없는 행과 같은 404 다. */
    it('남의 행도 같은 404 다', async () => {
      await resetMints();
      await resetMints(strangerId);
      const othersMintId = await seedMint({
        userId: strangerId,
        status: 'DECIDING',
      });
      const token = await issueToken(OWNER.loginId);

      const response = await discard(token, ownerId, othersMintId).expect(404);
      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.NOT_FOUND,
      );

      // 남의 행이 그대로 남아 있어야 한다. 404 를 주고 지웠으면 최악이다.
      const untouched = await prisma.nftMint.findUniqueOrThrow({
        where: { id: othersMintId },
        select: { status: true, generatedImage: true },
      });
      expect(untouched.status).toBe('DECIDING');
      expect(untouched.generatedImage).not.toBeNull();
    });

    /**
     * 🔴 **되돌릴 수 없는 구간이다.** 마일리지가 빠지고 IPFS 에 올라간 뒤라, 지우면
     * 사용자는 비용은 냈는데 NFT 도 없고 되돌릴 근거도 사라진다.
     */
    it('🔴 MINTING 행은 409 이고 아무것도 바뀌지 않는다', async () => {
      await resetMints();
      const mintId = await seedMint({
        status: 'MINTING',
        imageCid: 'bafy-e2e-discard-pinned',
      });
      const token = await issueToken(OWNER.loginId);

      const response = await discard(token, ownerId, mintId).expect(409);
      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.NFT_MINT_NOT_READY,
      );

      const saved = await prisma.nftMint.findUniqueOrThrow({
        where: { id: mintId },
        select: { status: true, imageCid: true, generatedImage: true },
      });
      expect(saved.status).toBe('MINTING');
      expect(saved.imageCid).toBe('bafy-e2e-discard-pinned');
      expect(saved.generatedImage).not.toBeNull();
    });

    it('두 번째 폐기는 409 다', async () => {
      await resetMints();
      const mintId = await seedMint({ status: 'DECIDING' });
      const token = await issueToken(OWNER.loginId);

      await discard(token, ownerId, mintId).expect(204);

      const response = await discard(token, ownerId, mintId).expect(409);
      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.NFT_MINT_NOT_READY,
      );
    });

    it('mintId 형식이 틀리면 400 이다', async () => {
      const token = await issueToken(OWNER.loginId);

      const response = await request(app.getHttpServer())
        .delete(`/api/v1/users/${ownerId.toString()}/nft-mints/abc`)
        .set('Authorization', `Bearer ${token}`)
        .expect(400);
      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.VALIDATION_FAILED,
      );
    });
  });

  describe('인가', () => {
    it('토큰이 없으면 401 이다', async () => {
      await request(app.getHttpServer())
        .delete(`/api/v1/users/${ownerId.toString()}/nft-mints/1`)
        .expect(401);
    });

    /** 경로의 `userId` 는 `SelfOnlyGuard` 가 서비스보다 **먼저** 판정한다. */
    it('남의 userId 경로는 403 이다', async () => {
      const token = await issueToken(OWNER.loginId);

      const response = await discard(token, strangerId, 1n).expect(403);
      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.FORBIDDEN,
      );
    });
  });
});
