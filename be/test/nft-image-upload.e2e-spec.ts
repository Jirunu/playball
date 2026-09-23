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
import { NFT_IMAGE_MAX_BYTES } from '../src/modules/nft/nft-image-upload';

/**
 * NFT 카드 사진 업로드 (S15P21A503-758).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * `nft-mints.service.spec.ts` 는 Prisma 도 multer 도 목으로 세운다. 그래서 못 보는 것이 넷이다.
 *
 * 1. **멀티파트가 실제로 파싱되는가** — 인터셉터·필드 이름·버퍼 저장은 전부 런타임 동작이다
 * 2. **크기·형식 위반이 표준 에러 봉투로 나가는가** — multer 가 던지는 413 은 전역 필터의
 *    폴백 표에 없어서, 그대로 두면 사용자 잘못이 **`INTERNAL_ERROR` 로 둔갑한다**
 * 3. **전역 가드가 이 라우트를 막는가** — `@Public()` 을 안 붙였다는 사실만으로 잠긴다
 * 4. 🔴 **원본 사진이 DB 에도 응답에도 남지 않는가** — 목은 `select` 를 해석하지 않는다.
 *    S15P21A503-759 부터 `sourceImage` 칸 자체가 없고, 사진은 이 요청 안에서 GPU 로 간다
 *
 * 부분 유니크 인덱스(`nft_mints_user_active_unique`)가 실제로 막는지는
 * `db-constraints.integration-spec.ts` 가 **앱을 우회한 raw SQL** 로 본다 — 그쪽이 그
 * 관심사의 정본이다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 */

const PASSWORD = 'password1234!';

const UPLOADER = {
  loginId: 'e2e-nft-upload',
  nickname: 'e2e업로더',
  email: 'e2e-nft-upload@example.com',
  phone: '010-0000-0111',
};

/** 남의 `userId` 를 찍는 쪽. 소유권 가드가 잡는다. */
const STRANGER = {
  loginId: 'e2e-nft-upload-stranger',
  nickname: 'e2e업로더타인',
  email: 'e2e-nft-upload-stranger@example.com',
  phone: '010-0000-0112',
};

/** PNG 시그니처 + 약간의 더미. 매직바이트 검사만 통과하면 된다. */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** JPEG 시그니처. 휴대폰 사진이 이쪽이다. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

type Body<T> = { success: true; data: T };
type ErrorBody = { success: false; error: { code: string; requestId: string } };

type StatusData = {
  mintId: string | null;
  status: string | null;
  imageCid: string | null;
  createdAt: string | null;
};

describe('NFT 사진 업로드 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let uploaderId: bigint;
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

    uploaderId = await seedUser(UPLOADER);
    strangerId = await seedUser(STRANGER);
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  async function seedUser(user: typeof UPLOADER): Promise<bigint> {
    const created = await prisma.user.create({
      data: {
        loginId: user.loginId,
        passwordHash: await hashPassword(PASSWORD),
        nickname: user.nickname,
        walletAddress: Wallet.createRandom().address.toLowerCase(),
        email: user.email,
        phone: user.phone,
        // 🔴 **업로드의 전제다** (S15P21A503-759, 계약 -816). GPU 가 어느 구단 유니폼을
        // 입힐지 알아야 해서, 이 칸이 비면 접수 자체가 422 다. 미선택 경로는 아래
        // '응원 구단' 블록이 따로 본다.
        supportedTeam: '한화',
      },
      select: { id: true },
    });
    return created.id;
  }

  /** `nft_mints` 는 사용자에 `onDelete: Cascade` 라 사용자만 지우면 함께 사라진다. */
  async function cleanUp(): Promise<void> {
    await prisma.user.deleteMany({
      where: { loginId: { in: [UPLOADER.loginId, STRANGER.loginId] } },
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

  async function resetMints(): Promise<void> {
    await prisma.nftMint.deleteMany({ where: { userId: uploaderId } });
  }

  /**
   * `async` 로 두면 supertest 의 체이닝(`.expect()`)이 Promise 뒤로 숨는다.
   *
   * 🔴 **성별을 기본으로 붙인다** (S15P21A503-873). 필수 칸이라 빼면 이 파일의 모든
   * 검사가 400 으로 끝난다 — 성별 자체를 보는 검사는 아래 `성별` 블록이 `raw()` 로 따로
   * 만든다.
   */
  function upload(token: string, userId: bigint): request.Test {
    return raw(token, userId).field('gender', 'male');
  }

  /** 성별을 붙이지 않은 요청. 그 칸을 검사하는 쪽만 쓴다. */
  function raw(token: string, userId: bigint): request.Test {
    return request(app.getHttpServer())
      .post(`/api/v1/users/${userId.toString()}/nft-mints`)
      .set('Authorization', `Bearer ${token}`);
  }

  describe('접수', () => {
    it('PNG 를 올리면 201 이고 GENERATING 행이 생긴다', async () => {
      await resetMints();
      const token = await issueToken(UPLOADER.loginId);

      const response = await upload(token, uploaderId)
        .attach('image', PNG, { filename: 'me.png', contentType: 'image/png' })
        .expect(201);

      const { data } = response.body as Body<StatusData>;
      expect(data.status).toBe('GENERATING');
      expect(data.imageCid).toBeNull();
      expect(data.mintId).not.toBeNull();

      const saved = await prisma.nftMint.findUniqueOrThrow({
        where: { id: BigInt(data.mintId as string) },
        select: { status: true, userId: true, gpuJobId: true },
      });
      expect(saved.userId).toBe(uploaderId);
      expect(saved.status).toBe('GENERATING');
      // 🔴 **같은 요청 안에서 GPU 에 넘겼다는 증거다** (S15P21A503-759). 원본 사진은 DB 에
      //    들어가지 않으므로, 이 값이 비어 있으면 워커가 결과를 되짚을 방법이 없다.
      expect(saved.gpuJobId).not.toBeNull();
    });

    it('JPEG 도 받는다 — 휴대폰 사진이 이쪽이다', async () => {
      await resetMints();
      const token = await issueToken(UPLOADER.loginId);

      await upload(token, uploaderId)
        .attach('image', JPEG, {
          filename: 'me.jpg',
          contentType: 'image/jpeg',
        })
        .expect(201);
    });

    /**
     * 🔴 유닛은 서비스가 넘긴 `select` 인자를 봤을 뿐이다. 여기서는 **Prisma 가 그것을
     * 지켜 방금 넣은 5MB 가 되돌아오지 않는 것**을 본다.
     */
    it('🔴 방금 올린 바이트가 응답에 되돌아오지 않는다', async () => {
      await resetMints();
      const token = await issueToken(UPLOADER.loginId);

      const response = await upload(token, uploaderId)
        .attach('image', PNG, { filename: 'me.png', contentType: 'image/png' })
        .expect(201);

      const { data } = response.body as Body<StatusData>;
      expect(data).not.toHaveProperty('sourceImage');
      expect(data).not.toHaveProperty('generatedImage');
      expect(data).not.toHaveProperty('image');
    });
  });

  describe('거절', () => {
    it('사진을 안 붙이면 400 VALIDATION_FAILED 다', async () => {
      await resetMints();
      const token = await issueToken(UPLOADER.loginId);

      const response = await upload(token, uploaderId).expect(400);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.VALIDATION_FAILED,
      );
    });

    /**
     * 🔴 multer 가 던지는 것은 413 인데 전역 필터의 폴백 표에 413 이 없다. 그대로 두면
     * **사용자 잘못이 `INTERNAL_ERROR` 로 나간다** — 화면이 "사진이 너무 큽니다" 를 말할
     * 근거를 잃는다. 이 검사가 그 변환을 고정한다.
     */
    it('🔴 상한을 넘기면 400 NFT_IMAGE_TOO_LARGE 다 (500 이 아니다)', async () => {
      await resetMints();
      const token = await issueToken(UPLOADER.loginId);

      // 시그니처는 PNG 로 두고 크기만 넘긴다 — 형식 위반과 섞이지 않게.
      const tooLarge = Buffer.concat([
        PNG,
        Buffer.alloc(NFT_IMAGE_MAX_BYTES, 0x00),
      ]);

      const response = await upload(token, uploaderId)
        .attach('image', tooLarge, {
          filename: 'huge.png',
          contentType: 'image/png',
        })
        .expect(400);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.NFT_IMAGE_TOO_LARGE,
      );
    });

    it('PNG·JPEG 가 아닌 형식이면 400 NFT_IMAGE_UNSUPPORTED_TYPE 다', async () => {
      await resetMints();
      const token = await issueToken(UPLOADER.loginId);

      const response = await upload(token, uploaderId)
        .attach('image', Buffer.from('hello'), {
          filename: 'note.txt',
          contentType: 'text/plain',
        })
        .expect(400);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.NFT_IMAGE_UNSUPPORTED_TYPE,
      );
    });

    /**
     * 🔴 `Content-Type` 은 클라이언트가 지어낸 문자열이다. 헤더만 보면 `image/png` 라고
     * 적힌 아무 파일이나 통과한다.
     */
    it('🔴 헤더만 image/png 인 파일도 막는다 — 시그니처를 본다', async () => {
      await resetMints();
      const token = await issueToken(UPLOADER.loginId);

      const response = await upload(token, uploaderId)
        .attach('image', Buffer.from('PNG 가 아니다'), {
          filename: 'fake.png',
          contentType: 'image/png',
        })
        .expect(400);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.NFT_IMAGE_UNSUPPORTED_TYPE,
      );
    });

    it('진행 중인 발행이 있으면 409 NFT_MINT_IN_PROGRESS 다', async () => {
      await resetMints();
      const token = await issueToken(UPLOADER.loginId);

      await upload(token, uploaderId)
        .attach('image', PNG, { filename: 'me.png', contentType: 'image/png' })
        .expect(201);

      const response = await upload(token, uploaderId)
        .attach('image', PNG, { filename: 'me.png', contentType: 'image/png' })
        .expect(409);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.NFT_MINT_IN_PROGRESS,
      );
    });

    /**
     * ⚠️ 위와 **다른 코드여야 한다.** 이쪽은 기회를 다 쓴 것이라 화면이 발행 버튼 자체를
     * 없애야 하고, 위쪽은 진행 중인 화면으로 보내면 된다.
     */
    it('이미 발행을 마쳤으면 409 NFT_ALREADY_MINTED 다', async () => {
      await resetMints();
      await prisma.nftMint.create({
        data: {
          userId: uploaderId,
          status: 'MINTED',
          imageCid: 'bafy-e2e-upload-pinned',
        },
        select: { id: true },
      });

      const token = await issueToken(UPLOADER.loginId);
      const response = await upload(token, uploaderId)
        .attach('image', PNG, { filename: 'me.png', contentType: 'image/png' })
        .expect(409);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.NFT_ALREADY_MINTED,
      );
    });

    /**
     * 🔴 생성이 실패하거나 30분이 지나 폐기된 사용자는 **다시 올릴 수 있어야 한다** —
     * 진행 중 제한이 "평생 한 번" 으로 번지면 ADR-0014 가 기각한 대안 F 가 되어 버린다.
     *
     * 그 제한을 DB 가 실제로 어떻게 거는지는 `db-constraints.integration-spec.ts` 가
     * raw SQL 로 본다(앱을 아예 우회한다). 여기서는 **API 가 받아 주는지**만 본다.
     */
    it('끝난 이력은 여러 개여도 된다 — 재시도가 막히면 안 된다', async () => {
      await resetMints();
      await prisma.nftMint.create({
        data: { userId: uploaderId, status: 'FAILED' },
        select: { id: true },
      });
      await prisma.nftMint.create({
        data: { userId: uploaderId, status: 'EXPIRED' },
        select: { id: true },
      });

      const token = await issueToken(UPLOADER.loginId);
      await upload(token, uploaderId)
        .attach('image', PNG, { filename: 'me.png', contentType: 'image/png' })
        .expect(201);
    });
  });

  /**
   * 응원 구단 (S15P21A503-759, 계약 -816).
   *
   * GPU 가 **어느 구단 유니폼을 입힐지** 알아야 해서 `team_key` 가 필수인데, 그 값인
   * `users.supportedTeam` 은 미선택(`null`)이 정상값이다.
   *
   * 🔴 여기서 막지 않으면 사용자가 5MB 를 올리고 3분을 기다린 끝에 실패를 본다. 게다가
   * 그동안 `GENERATING` 행이 부분 유니크를 잡고 있어 **다시 올리지도 못한다.**
   */
  describe('응원 구단', () => {
    /** 이 블록만 구단을 건드리므로 끝나고 되돌린다. */
    async function setTeam(team: string | null): Promise<void> {
      await prisma.user.update({
        where: { id: uploaderId },
        data: { supportedTeam: team },
      });
    }

    afterEach(async () => {
      await setTeam('한화');
    });

    it('🔴 구단을 고르지 않았으면 422 이고 행이 생기지 않는다', async () => {
      await resetMints();
      await setTeam(null);
      const token = await issueToken(UPLOADER.loginId);

      const response = await upload(token, uploaderId)
        .attach('image', PNG, { filename: 'me.png', contentType: 'image/png' })
        .expect(422);

      expect((response.body as ErrorBody).error.code).toBe(
        'NFT_MINT_TEAM_REQUIRED',
      );

      // 🔴 행이 생기면 그 사용자는 구단을 고른 뒤에도 다시 올리지 못한다.
      await expect(
        prisma.nftMint.count({ where: { userId: uploaderId } }),
      ).resolves.toBe(0);
    });

    /** DB 에 FK 도 CHECK 도 없어 목록 밖 문자열이 들어갈 수 있다. */
    it('🔴 목록에 없는 구단 문자열도 같은 422 다', async () => {
      await resetMints();
      await setTeam('엘지');
      const token = await issueToken(UPLOADER.loginId);

      await upload(token, uploaderId)
        .attach('image', PNG, { filename: 'me.png', contentType: 'image/png' })
        .expect(422);
    });

    it('구단을 고르고 나면 올릴 수 있다', async () => {
      await resetMints();
      await setTeam(null);
      const token = await issueToken(UPLOADER.loginId);

      await upload(token, uploaderId)
        .attach('image', PNG, { filename: 'me.png', contentType: 'image/png' })
        .expect(422);

      await setTeam('LG');
      await upload(token, uploaderId)
        .attach('image', PNG, { filename: 'me.png', contentType: 'image/png' })
        .expect(201);
    });
  });

  /**
   * 성별 (S15P21A503-873, 계약 §7-2).
   *
   * GPU 계약에 필수 `gender`(`male`·`female`)가 추가됐다. **구단과 값의 출처가 다르다** —
   * 저쪽은 `users.supportedTeam` 을 읽어 오지만 사용자 테이블에 성별 칸이 없어서 이 요청의
   * 입력으로 받는다.
   *
   * 🔴 그래서 거절 코드도 다르다. 구단 미선택은 422 (프로필에 가서 고칠 일), 성별은
   * **400 `VALIDATION_FAILED`** (이 폼 안에서 고칠 일)다.
   *
   * ⚠️ 여기서 보는 것은 **경계까지**다. 이 값이 GPU 요청 본문에 실리는지는
   * `MockGpuAdapter` 를 타는 e2e 로는 볼 수 없고 `nft-mints.service.spec.ts` 가 본다.
   */
  describe('성별', () => {
    it('🔴 성별이 없으면 400 VALIDATION_FAILED 이고 행이 생기지 않는다', async () => {
      await resetMints();
      const token = await issueToken(UPLOADER.loginId);

      const response = await raw(token, uploaderId)
        .attach('image', PNG, { filename: 'me.png', contentType: 'image/png' })
        .expect(400);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.VALIDATION_FAILED,
      );

      // 🔴 행이 생기면 그 사용자는 성별을 붙여 다시 올려도 409 에 막힌다.
      await expect(
        prisma.nftMint.count({ where: { userId: uploaderId } }),
      ).resolves.toBe(0);
    });

    /** 목록 밖 값은 누락과 같은 400 이다 — 사용자가 할 일이 "다시 고르기" 로 같다. */
    it.each(['남성', 'MALE', 'other', ''])(
      '🔴 목록에 없는 값 %p 도 같은 400 이다',
      async (gender) => {
        await resetMints();
        const token = await issueToken(UPLOADER.loginId);

        const response = await raw(token, uploaderId)
          .field('gender', gender)
          .attach('image', PNG, {
            filename: 'me.png',
            contentType: 'image/png',
          })
          .expect(400);

        expect((response.body as ErrorBody).error.code).toBe(
          ERROR_CODES.VALIDATION_FAILED,
        );
        await expect(
          prisma.nftMint.count({ where: { userId: uploaderId } }),
        ).resolves.toBe(0);
      },
    );

    it('female 도 받는다 — 허용값 둘이 대칭이다', async () => {
      await resetMints();
      const token = await issueToken(UPLOADER.loginId);

      await raw(token, uploaderId)
        .field('gender', 'female')
        .attach('image', PNG, { filename: 'me.png', contentType: 'image/png' })
        .expect(201);
    });
  });

  describe('인증·소유권', () => {
    it('토큰이 없으면 401 이다', async () => {
      await request(app.getHttpServer())
        .post(`/api/v1/users/${uploaderId.toString()}/nft-mints`)
        .field('gender', 'male')
        .attach('image', PNG, { filename: 'me.png', contentType: 'image/png' })
        .expect(401);
    });

    it('남의 userId 로는 403 이다', async () => {
      const token = await issueToken(UPLOADER.loginId);

      const response = await upload(token, strangerId)
        .attach('image', PNG, { filename: 'me.png', contentType: 'image/png' })
        .expect(403);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.FORBIDDEN,
      );
    });
  });
});
