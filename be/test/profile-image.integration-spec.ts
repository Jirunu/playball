import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { CONSENT_VERSIONS } from '@app/shared';
import { Wallet } from 'ethers';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { ERROR_CODES } from '../src/common/errors/codes';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { hashPassword } from '../src/modules/auth/password';
import { NftMintsService } from '../src/modules/nft/nft-mints.service';

/**
 * 프로필 사진(카드 CID) 설정·해제 (S15P21A503-832).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * 이 기능의 방어선이 **전부 서비스 바깥**에 있다.
 *
 * 1. **남의 `userId` 를 막는 것은 전역 `SelfOnlyGuard` 다** — 컨트롤러에 아무것도 붙어
 *    있지 않다
 * 2. **소유권 판정은 `nft_mints` 를 실제로 읽어야 성립한다** — 목을 세우면 "없다고 답하게
 *    시킨 목이 없다고 답했다" 를 확인하는 셈이다
 * 3. 🔴 **설정과 환불의 경합은 DB 의 행 잠금이 판정한다** (`users.service.ts` 의
 *    `updateWithOwnedImage`). 두 트랜잭션을 실제로 띄우지 않으면 증명할 방법이 없고,
 *    **이 스펙이 없으면 그 설계가 맞는지 아무도 모른다**
 *
 * ## 유저 둘을 만든다
 *
 * | | 무엇을 맡는가 |
 * |---|---|
 * | **A** | 가입 API 로 만든다. 카드를 가진 본인 |
 * | **B** | 시드. **남** — B 의 카드 CID 를 A 가 걸려는 시도가 422 여야 한다 |
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 */

const PASSWORD = 'password1234!';
const SPENT = 1_000n;
const START_MILEAGE = 5_000n;

/** A 의 카드 CID. `ipfs://` 접두사가 없는 것이 저장 규약이다. */
const CID_A = 'bafkreie2eprofileimagecidaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
/** B 의 카드 CID. A 가 이 값을 걸려고 하면 422 여야 한다. */
const CID_B = 'bafkreie2eprofileimagecidbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

const A = {
  loginId: 'e2e-profile-image-owner',
  nickname: 'e2e프사본인',
  address: '서울특별시 강남구 테헤란로 212',
  email: 'e2e-profile-image-owner@example.com',
  phone: '010-0000-0401',
};

const B = {
  loginId: 'e2e-profile-image-other',
  nickname: 'e2e프사타인',
  walletAddress: '0x00000000000000000000000000000000000e2e41',
  email: 'e2e-profile-image-other@example.com',
  phone: '010-0000-0402',
};

type ProfileBody = { success: true; data: Record<string, unknown> };
type ErrorBody = { success: false; error: { code: string } };

describe('프로필 사진 설정·해제 (통합)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let mints: NftMintsService;
  let idA: bigint;
  let idB: bigint;
  let tokenA: string;

  const walletA = Wallet.createRandom();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    // main.ts 와 같은 함수로 설정한다. 손으로 복제하면 운영과 다른 앱을 검사하게 된다.
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    mints = app.get(NftMintsService);

    await cleanUp();
    await signUpA();

    await prisma.user.create({
      data: {
        loginId: B.loginId,
        passwordHash: await hashPassword(PASSWORD),
        nickname: B.nickname,
        walletAddress: B.walletAddress,
        email: B.email,
        phone: B.phone,
      },
    });

    idA = await readId(A.loginId);
    idB = await readId(B.loginId);
    tokenA = await issueToken(A.loginId);

    // B 의 카드는 한 번만 만든다. 이 스펙은 B 를 건드리지 않는다.
    await seedCard(idB, CID_B);
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  async function cleanUp(): Promise<void> {
    // `nft_mints` 는 `onDelete: Cascade` 라 함께 사라진다.
    await prisma.user.deleteMany({
      where: { loginId: { in: [A.loginId, B.loginId] } },
    });
  }

  /**
   * 검사마다 A 를 카드 하나 · 프로필 미설정 상태로 되돌린다.
   *
   * 🔴 **카드를 지웠다 다시 만든다.** 부분 유니크(`nft_mints_user_pinned_unique`)가
   * 사용자당 `imageCid` 하나를 강제하므로, 앞 검사가 남긴 행이 있으면 `create` 가 터진다.
   *
   * ⚠️ **전화번호도 되돌린다.** 이 스펙에는 다른 칸을 함께 보내는 검사가 있어, 안 되돌리면
   * 앞 검사가 바꾼 값이 *"거절되면 다른 칸도 안 바뀐다"* 의 기준선을 오염시킨다.
   */
  async function reset(): Promise<bigint> {
    await prisma.nftMint.deleteMany({ where: { userId: idA } });
    await prisma.user.update({
      where: { id: idA },
      data: {
        profileImageCid: null,
        phone: A.phone,
        mileageBalance: START_MILEAGE,
      },
    });
    return seedCard(idA, CID_A);
  }

  /**
   * 되돌릴 수 있는 카드 한 장을 심는다.
   *
   * `pinataFileId` 를 비워 두는 것은 **`revert` 의 `unpin` 을 타지 않기 위해서**다 —
   * 이 스펙이 보려는 것은 DB 의 행동이지 Pinata 호출이 아니다.
   */
  async function seedCard(userId: bigint, imageCid: string): Promise<bigint> {
    const created = await prisma.nftMint.create({
      data: {
        userId,
        status: 'MINTING',
        imageCid,
        spentMileage: SPENT,
      },
      select: { id: true },
    });
    return created.id;
  }

  async function readId(loginId: string): Promise<bigint> {
    const user = await prisma.user.findUniqueOrThrow({
      where: { loginId },
      select: { id: true },
    });
    return user.id;
  }

  /** DB 를 직접 읽는다. 응답이 아니라 **저장된 값**을 봐야 하는 검사가 있다. */
  function storedCid(): Promise<string | null> {
    return prisma.user
      .findUniqueOrThrow({
        where: { id: idA },
        select: { profileImageCid: true },
      })
      .then((u) => u.profileImageCid);
  }

  /** 가입 API 를 그대로 태운다 — 논스 발급 → 서명 → 가입. */
  async function signUpA(): Promise<void> {
    const nonceResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/wallet-nonce')
      .send({ walletAddress: walletA.address })
      .expect(200);

    const { nonce, message } = (
      nonceResponse.body as { data: { nonce: string; message: string } }
    ).data;

    await request(app.getHttpServer())
      .post('/api/v1/auth/sign-up')
      .send({
        ...A,
        agreedTermsVersion: CONSENT_VERSIONS.TERMS_OF_SERVICE,
        agreedPrivacyVersion: CONSENT_VERSIONS.PRIVACY_COLLECTION,
        password: PASSWORD,
        walletAddress: walletA.address,
        nonce,
        walletSignature: await walletA.signMessage(message),
      })
      .expect(201);
  }

  async function issueToken(loginId: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/log-in')
      .send({ loginId, password: PASSWORD })
      .expect(200);

    return (response.body as { data: { accessToken: string } }).data
      .accessToken;
  }

  function patch(body: object, userId: bigint = idA) {
    return request(app.getHttpServer())
      .patch(`/api/v1/users/${userId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send(body);
  }

  describe('설정과 해제', () => {
    it('내 카드 CID 를 걸면 응답과 DB 에 그대로 남는다', async () => {
      await reset();

      const response = await patch({ profileImageCid: CID_A }).expect(200);

      expect((response.body as ProfileBody).data.profileImageCid).toBe(CID_A);
      expect(await storedCid()).toBe(CID_A);
    });

    /**
     * 🔴 **완료 기준 2.** 헤더 아바타가 이 응답을 읽는다 — 별도 조회를 만들지 않은 근거가
     * 여기 실린다는 것이다.
     */
    it('🔴 본인 조회 응답에도 같은 칸이 실린다', async () => {
      await reset();
      await patch({ profileImageCid: CID_A }).expect(200);

      const response = await request(app.getHttpServer())
        .get(`/api/v1/users/${idA}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(200);

      expect((response.body as ProfileBody).data.profileImageCid).toBe(CID_A);
    });

    it('`null` 을 보내면 해제된다', async () => {
      await reset();
      await patch({ profileImageCid: CID_A }).expect(200);

      const response = await patch({ profileImageCid: null }).expect(200);

      expect((response.body as ProfileBody).data.profileImageCid).toBeNull();
      expect(await storedCid()).toBeNull();
    });

    /**
     * `supportedTeam` 과 같은 규칙이다 — `undefined` 는 "안 바꿈" 이지 "지움" 이 아니다.
     * 둘이 같아지면 연락처만 고친 요청이 프로필 사진을 조용히 날린다.
     */
    it('칸을 빼고 보낸 수정은 프로필 사진을 건드리지 않는다', async () => {
      await reset();
      await patch({ profileImageCid: CID_A }).expect(200);

      await patch({ phone: '010-9999-9999' }).expect(200);

      expect(await storedCid()).toBe(CID_A);
    });

    it('다른 칸과 한 요청에 실어도 함께 반영된다', async () => {
      await reset();

      const response = await patch({
        profileImageCid: CID_A,
        phone: '010-8888-8888',
      }).expect(200);

      const { data } = response.body as ProfileBody;
      expect(data.profileImageCid).toBe(CID_A);
      expect(data.phone).toBe('010-8888-8888');
    });
  });

  describe('🔴 남의 CID 를 막는다 (완료 기준 4)', () => {
    it('남의 카드 CID 는 422 PROFILE_IMAGE_NOT_OWNED 다', async () => {
      await reset();

      const response = await patch({ profileImageCid: CID_B }).expect(422);

      expect((response.body as ErrorBody).error.code).toBe(
        ERROR_CODES.PROFILE_IMAGE_NOT_OWNED,
      );
      expect(await storedCid()).toBeNull();
    });

    it('아무도 안 가진 CID 도 같은 422 다', async () => {
      await reset();

      await patch({ profileImageCid: 'bafkreinobodyhasthiscid' }).expect(422);

      expect(await storedCid()).toBeNull();
    });

    /**
     * 🔴 **거절이 같은 요청의 다른 칸까지 되감아야 한다.** 한 `UPDATE` 이므로 당연해
     * 보이지만, 소유권 검사를 별도 트랜잭션으로 옮기면 **전화번호만 바뀌고 422 가 나가는**
     * 상태가 만들어진다.
     */
    it('🔴 거절되면 같은 요청의 다른 칸도 안 바뀐다', async () => {
      await reset();

      await patch({
        profileImageCid: CID_B,
        phone: '010-7777-7777',
      }).expect(422);

      const user = await prisma.user.findUniqueOrThrow({
        where: { id: idA },
        select: { phone: true },
      });
      expect(user.phone).toBe(A.phone);
    });

    it('남의 `userId` 로는 403 이다 — 가드가 먼저 막는다', async () => {
      await reset();

      await patch({ profileImageCid: CID_A }, idB).expect(403);
    });
  });

  /**
   * 🔴 **환불과의 경합** (완료 기준 5 · 계획서 §3-7).
   *
   * 설정은 `nft_mints` 를 **읽고** `users` 를 **쓴다.** 환불은 `nft_mints` 를 **쓰고**
   * `users` 를 **쓴다.** 순진하게 짜면(확인 → 저장) 그 사이에 환불이 지나가 *"가리키는
   * 카드가 없는 CID"* 가 남는다.
   *
   * 막는 방법은 **`users` 행을 먼저 쓰고 확인을 나중에 하는 것**이다 — 환불도 마일리지
   * 환급으로 같은 행을 쓰므로 둘이 그 잠금에서 줄을 선다.
   *
   * **어느 순서로 끝나든 최종값이 `null` 이어야 한다.** 아래 세 검사가 그것을 세 각도에서
   * 본다.
   */
  describe('🔴 환불과 겹칠 때', () => {
    it('환불이 프로필 사진을 함께 내린다', async () => {
      const mintId = await reset();
      await patch({ profileImageCid: CID_A }).expect(200);

      await expect(mints.revert(mintId)).resolves.toBe(true);

      expect(await storedCid()).toBeNull();
    });

    /**
     * 프로필로 안 걸어 둔 사용자가 대부분이다. 정리를 `update` 로 짜면 그때 `P2025` 가
     * 나 **환불이 통째로 실패한다.**
     */
    it('프로필로 걸지 않았어도 환불은 성공한다', async () => {
      const mintId = await reset();

      await expect(mints.revert(mintId)).resolves.toBe(true);

      expect(await storedCid()).toBeNull();
    });

    it('환불이 먼저 끝났으면 설정은 422 이고 값은 null 로 남는다', async () => {
      const mintId = await reset();
      await mints.revert(mintId);

      await patch({ profileImageCid: CID_A }).expect(422);

      expect(await storedCid()).toBeNull();
    });

    /**
     * 🔴 **`updateWithOwnedImage` 가 기대고 있는 전제를 직접 증명한다.**
     *
     * 그 설계의 논증은 한 문장에 달려 있다 — *"환불도 `users` 행을 쓰므로, 우리가 먼저
     * 쓰면 환불이 그 잠금에서 기다린다."* 이것이 **사실인지는 DB 만 답할 수 있고**, 틀리면
     * 설정과 환불 사이의 방어가 통째로 없는 것이 된다.
     *
     * 그래서 설정 경로가 하는 일을 손으로 재현한다 — `users` 행을 쓰고 트랜잭션을 **연 채로
     * 둔 다음**, 환불이 정말 멈춰 있는지 본다.
     *
     * ⚠️ 여기서 `pending` 을 트랜잭션 **안에서** 기다리면 교착이다. 환불은 우리 커밋을,
     * 우리는 환불을 기다리게 된다.
     */
    it('🔴 환불이 `users` 행 잠금에서 기다린다 — 방어의 전제', async () => {
      const mintId = await reset();
      let settled = false;
      let pending: Promise<boolean> | undefined;

      await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: idA },
          data: { profileImageCid: CID_A },
        });

        pending = mints.revert(mintId).then((ok) => {
          settled = true;
          return ok;
        });

        // 이벤트 루프를 충분히 양보해도 끝나지 않아야 한다. 끝난다면 잠금이 안 걸린
        // 것이고, 그 순간 설정 경로의 방어가 사라진다.
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(settled).toBe(false);
      });

      // 커밋했으니 이제 풀린다. 우리가 쓴 값을 환불이 보고 내려야 한다.
      await expect(pending).resolves.toBe(true);
      expect(await storedCid()).toBeNull();
    });

    /**
     * 위 검사들이 두 순서를 각각 고정하므로, 이것은 **연기 검사**다 — 둘을 그냥 같이
     * 던져도 끊어진 CID 가 남지 않는지 본다.
     *
     * ⚠️ **이 검사만으로는 순서 설계를 증명하지 못한다.** HTTP 요청이 가드·인증 조회를
     * 거치는 동안 `revert` 는 이미 서비스 호출이라, 위험한 끼어들기 구간이 자연히 재현되지
     * 않는다 — 확인을 먼저 하도록 뒤집어도 이 검사는 통과한다(실측). 순서 자체를 지키는
     * 것은 `users.service.spec.ts` 의 *"소유권 확인보다 저장이 먼저다"* 이고, 잠금이
     * 실제로 걸리는지는 바로 위 검사다.
     *
     * 설정이 이기면 200 이고 환불이 값을 내린다. 환불이 이기면 설정이 422 다.
     * **둘 다 정상이라 상태 코드를 단정하지 않는다.**
     */
    it('동시에 던져도 끊어진 CID 가 남지 않는다 (연기 검사)', async () => {
      const mintId = await reset();

      const [, reverted] = await Promise.all([
        patch({ profileImageCid: CID_A }).then((r) => r.status),
        mints.revert(mintId),
      ]);

      expect(reverted).toBe(true);
      expect(await storedCid()).toBeNull();
    });
  });
});
