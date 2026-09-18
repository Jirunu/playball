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
 * 내 NFT 발행 상태 조회 (S15P21A503-764).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * `nft-mints.service.spec.ts` 는 Prisma 를 목으로 세운다. 그래서 못 보는 것이 넷이다.
 *
 * 1. **`Bytes` 컬럼이 실제로 응답에서 빠지는가** — 목은 `select` 를 해석하지 않는다.
 *    서비스가 넘긴 `select` 인자를 본 것이지, **Prisma 가 그것을 지켰는지는 못 봤다**
 * 2. **응답이 봉투에 담기는가** — 인터셉터는 목 밖에 있다. 🔴 이미지 엔드포인트가
 *    바이너리가 아니라 data URI 인 이유가 바로 이 봉투다
 * 3. **전역 가드가 이 라우트를 막는가** — `@Public()` 을 안 붙였다는 사실만으로 잠긴다
 * 4. **`GET /nft-mints/status` 가 `:mintId` 라우트에 잡히지 않는가** — 라우트 등록 순서는
 *    런타임 동작이라 유닛이 볼 수 없다
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 */

const PASSWORD = 'password1234!';

/** 발행 이력이 있는 계정. */
const OWNER = {
  loginId: 'e2e-nft-owner',
  nickname: 'e2eNFT주인',
  email: 'e2e-nft-owner@example.com',
  phone: '010-0000-0101',
};

/** 발행을 시작한 적이 없는 계정. "없음" 응답과 **남의 행 404** 를 맡는다. */
const STRANGER = {
  loginId: 'e2e-nft-stranger',
  nickname: 'e2eNFT타인',
  email: 'e2e-nft-stranger@example.com',
  phone: '010-0000-0102',
};

/**
 * PNG 시그니처. 바이트가 그대로 되나오는지 보는 데 이것으로 충분하다.
 *
 * `Buffer` 가 아니라 `Uint8Array` 다 — Prisma 의 `Bytes` 입력 타입이
 * `Uint8Array<ArrayBuffer>` 인데 `Buffer` 는 `ArrayBufferLike` 라 대입되지 않는다.
 */
const IMAGE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

type Body<T> = { success: true; data: T };
type ErrorBody = { success: false; error: { code: string; requestId: string } };

type StatusData = {
  mintId: string | null;
  status: string | null;
  imageCid: string | null;
  tokenId: string | null;
  txHash: string | null;
  decideExpiresAt: string | null;
  createdAt: string | null;
};

describe('내 NFT 발행 상태 조회 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let ownerId: bigint;
  let strangerId: bigint;
  /** 결정 시간. 만료 시각 계산이 env 와 맞는지 보려고 앱에서 그대로 읽는다. */
  let decideMinutes: number;

  const tokens = new Map<string, string>();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    const config = app.get<ConfigService<Env, true>>(ConfigService);
    configureApp(app, config);
    await app.init();

    decideMinutes = config.get('NFT_DECIDE_MINUTES', { infer: true });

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

  /** 검사마다 이력을 새로 깐다 — 우선순위를 보려면 행 구성이 매번 달라야 한다. */
  async function resetMints(): Promise<void> {
    await prisma.nftMint.deleteMany({ where: { userId: ownerId } });
  }

  async function seedMint(data: {
    status: string;
    imageCid?: string;
    tokenId?: bigint;
    txHash?: string;
    generatedImage?: Uint8Array<ArrayBuffer>;
    createdAt?: Date;
  }): Promise<bigint> {
    const created = await prisma.nftMint.create({
      data: {
        userId: ownerId,
        status: data.status,
        imageCid: data.imageCid ?? null,
        tokenId: data.tokenId ?? null,
        txHash: data.txHash ?? null,
        generatedImage: data.generatedImage ?? null,
        // 원본 사진이 응답에 새지 않는 것을 보려면 값이 실제로 들어 있어야 한다.
        sourceImage: IMAGE,
        ...(data.createdAt === undefined ? {} : { createdAt: data.createdAt }),
      },
      select: { id: true },
    });
    return created.id;
  }

  /** `async` 로 두면 supertest 의 체이닝(`.expect()`)이 Promise 뒤로 숨는다. */
  function getStatus(token: string, userId: bigint): request.Test {
    return request(app.getHttpServer())
      .get(`/api/v1/users/${userId.toString()}/nft-mints/status`)
      .set('Authorization', `Bearer ${token}`);
  }

  describe('현재 상태', () => {
    it('발행 이력이 없으면 200 이고 status 가 null 이다', async () => {
      const token = await issueToken(STRANGER.loginId);
      const response = await getStatus(token, strangerId).expect(200);

      const body = response.body as Body<StatusData>;
      expect(body.success).toBe(true);
      expect(body.data.status).toBeNull();
      expect(body.data.mintId).toBeNull();
    });

    /**
     * 🔴 되돌릴 수 없는 구간에 들어간 발행이 있으면 그것이 언제나 "현재" 다.
     * 나중에 만들어진 행이 있어도 마찬가지다.
     */
    it('🔴 핀된 행이 진행 중인 행보다 먼저다', async () => {
      await resetMints();
      const pinnedId = await seedMint({
        status: 'MINTING',
        imageCid: 'bafy-e2e-pinned',
        createdAt: new Date('2026-09-18T00:00:00.000Z'),
      });
      await seedMint({
        status: 'GENERATING',
        createdAt: new Date('2026-09-18T01:00:00.000Z'),
      });

      const token = await issueToken(OWNER.loginId);
      const response = await getStatus(token, ownerId).expect(200);

      const { data } = response.body as Body<StatusData>;
      expect(data.mintId).toBe(pinnedId.toString());
      expect(data.imageCid).toBe('bafy-e2e-pinned');
    });

    /**
     * 🔴 유닛은 서비스가 넘긴 `select` 인자를 봤을 뿐이다. 여기서는 **Prisma 가 그것을
     * 지켜 응답에 바이트가 없는 것**을 본다. 화면이 이 API 를 폴링하므로 새면 한 번이
     * 아니라 수 초마다 수 MB 가 나간다.
     */
    it('🔴 Bytes 컬럼이 응답에 없다', async () => {
      await resetMints();
      await seedMint({ status: 'DECIDING', generatedImage: IMAGE });

      const token = await issueToken(OWNER.loginId);
      const response = await getStatus(token, ownerId).expect(200);

      const { data } = response.body as Body<StatusData>;
      expect(data).not.toHaveProperty('generatedImage');
      expect(data).not.toHaveProperty('sourceImage');
      expect(JSON.stringify(data)).not.toContain('iVBOR');
    });

    it('결정 대기면 만료 시각을 준다 — 만료 배치와 같은 식이다', async () => {
      await resetMints();
      const createdAt = new Date('2026-09-18T07:35:00.000Z');
      await seedMint({ status: 'DECIDING', generatedImage: IMAGE, createdAt });

      const token = await issueToken(OWNER.loginId);
      const response = await getStatus(token, ownerId).expect(200);

      const { data } = response.body as Body<StatusData>;
      expect(data.decideExpiresAt).toBe(
        new Date(createdAt.getTime() + decideMinutes * 60_000).toISOString(),
      );
    });

    it('tokenId 가 문자열로 내려간다 — uint256 이 정밀도를 잃지 않는다', async () => {
      await resetMints();
      await seedMint({
        status: 'MINTED',
        imageCid: 'bafy-e2e-minted',
        tokenId: 9007199254740993n,
      });

      const token = await issueToken(OWNER.loginId);
      const response = await getStatus(token, ownerId).expect(200);

      const { data } = response.body as Body<StatusData>;
      expect(data.tokenId).toBe('9007199254740993');
    });

    it('토큰이 없으면 401 이다', async () => {
      await request(app.getHttpServer())
        .get(`/api/v1/users/${ownerId.toString()}/nft-mints/status`)
        .expect(401);
    });

    it('남의 userId 로는 403 이다', async () => {
      const token = await issueToken(STRANGER.loginId);
      await getStatus(token, ownerId).expect(403);
    });
  });

  describe('생성 결과 이미지', () => {
    it('data URI 로 내려가고 바이트가 원본과 같다', async () => {
      await resetMints();
      const mintId = await seedMint({
        status: 'DECIDING',
        generatedImage: IMAGE,
      });

      const token = await issueToken(OWNER.loginId);
      const response = await request(app.getHttpServer())
        .get(
          `/api/v1/users/${ownerId.toString()}/nft-mints/${mintId.toString()}/generated-image`,
        )
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      const { data } = response.body as Body<{ image: string }>;
      const prefix = 'data:image/png;base64,';
      expect(data.image.startsWith(prefix)).toBe(true);
      expect(
        Buffer.from(data.image.slice(prefix.length), 'base64').equals(
          Buffer.from(IMAGE),
        ),
      ).toBe(true);
    });

    it('이미지가 비워진 행은 404 다', async () => {
      await resetMints();
      const mintId = await seedMint({
        status: 'MINTING',
        imageCid: 'bafy-e2e-no-image',
      });

      const token = await issueToken(OWNER.loginId);
      const response = await request(app.getHttpServer())
        .get(
          `/api/v1/users/${ownerId.toString()}/nft-mints/${mintId.toString()}/generated-image`,
        )
        .set('Authorization', `Bearer ${token}`)
        .expect(404);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.NOT_FOUND,
      );
    });

    /**
     * 🔴 남의 행·없는 행·비워진 행이 전부 같은 404 여야 한다. 가르면 남의 발행이 어느
     * 단계인지가 응답 코드로 새어 나간다.
     */
    it('🔴 남의 행도 같은 404 다', async () => {
      await resetMints();
      const mintId = await seedMint({
        status: 'DECIDING',
        generatedImage: IMAGE,
      });

      const token = await issueToken(STRANGER.loginId);
      const response = await request(app.getHttpServer())
        .get(
          `/api/v1/users/${strangerId.toString()}/nft-mints/${mintId.toString()}/generated-image`,
        )
        .set('Authorization', `Bearer ${token}`)
        .expect(404);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.NOT_FOUND,
      );
    });

    /**
     * `BigInt('abc')` 가 서비스까지 흘러가면 500 이 된다. 경로 DTO 가 그 앞에서 막는다.
     */
    it('mintId 형식이 틀리면 400 이다', async () => {
      const token = await issueToken(OWNER.loginId);
      const response = await request(app.getHttpServer())
        .get(
          `/api/v1/users/${ownerId.toString()}/nft-mints/abc/generated-image`,
        )
        .set('Authorization', `Bearer ${token}`)
        .expect(400);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.VALIDATION_FAILED,
      );
    });

    /**
     * 형식은 멀쩡한데 `BIGINT` 를 넘는 값이다. 그대로 조회에 넣으면 드라이버가 던져
     * 500 이 나간다 — 담을 수 없는 값은 가리킬 줄이 없다는 뜻이라 404 다.
     */
    it('BIGINT 범위를 넘는 mintId 는 404 다 — 500 이 아니다', async () => {
      const token = await issueToken(OWNER.loginId);
      const response = await request(app.getHttpServer())
        .get(
          `/api/v1/users/${ownerId.toString()}/nft-mints/99999999999999999999/generated-image`,
        )
        .set('Authorization', `Bearer ${token}`)
        .expect(404);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.NOT_FOUND,
      );
    });
  });
});
