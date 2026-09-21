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

/**
 * 내 정보 수정 (S15P21A503-621).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * 이 엔드포인트의 방어선 셋이 **전부 서비스 바깥**에 있다.
 *
 * 1. **수정할 수 없는 필드를 막는 것은 전역 `ValidationPipe` 다** — `forbidNonWhitelisted`
 *    한 줄이 지갑 주소·권한·잔액을 400 으로 되돌린다. 서비스에는 그 코드가 없으므로
 *    유닛은 이 방어를 아예 보지 못한다. **설정이 바뀌면 조용히 뚫린다**
 * 2. **타인 ID 를 막는 것은 전역 `SelfOnlyGuard` 다** — 컨트롤러에 아무것도 붙어 있지 않다
 * 3. **닉네임 중복은 DB 의 UNIQUE 가 낸다** — Prisma 를 목으로 세우면 `P2002` 를 손으로
 *    지어내는 셈이라 실제로 그 코드가 오는지는 증명되지 않는다
 *
 * ## 저장소의 첫 `PATCH` 다
 *
 * `be/src` 에 `@Patch`·`@Put` 이 하나도 없었다. 인터셉터·예외 필터는 메서드를 가리지
 * 않으므로 **추가 설정이 필요 없다는 것이 가정**인데, 가정은 검사해야 가정이 아니게 된다.
 * `봉투가 PATCH 에도 씌워진다` 검사가 그 몫이다.
 *
 * ## 유저 둘을 만든다
 *
 * | | 만드는 법 | 무엇을 맡는가 |
 * |---|---|---|
 * | **A** | `POST /auth/sign-up` 을 실제로 태운다 | 수정 대상. 매 검사 전에 원래 값으로 되돌린다 |
 * | **B** | Prisma 로 직접 시드 | **닉네임 충돌 상대**, 그리고 A 의 토큰으로 못 건드리는 남 |
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const PASSWORD = 'password1234!';

/** 가입 API 로 만드는 계정. 매 검사 전에 이 네 값으로 되돌린다. */
const A = {
  loginId: 'e2e-patch-signup',
  nickname: 'e2e정보수정가입',
  address: '서울특별시 강남구 테헤란로 212',
  email: 'e2e-patch-signup@example.com',
  phone: '010-0000-0005',
};

/** 시드로 만드는 계정. 닉네임 충돌 상대이자 "남" 이다. */
const B = {
  loginId: 'e2e-patch-seeded',
  nickname: 'e2e정보수정시드',
  walletAddress: '0x00000000000000000000000000000000000e2e05',
  address: '부산광역시 해운대구 센텀중앙로 90',
  email: 'e2e-patch-seeded@example.com',
  phone: '010-0000-0006',
};

type ProfileBody = { success: true; data: Record<string, unknown> };
type ErrorBody = {
  success: false;
  error: { code: string; message?: string; requestId: string };
};

function asProfile(response: request.Response): ProfileBody {
  return response.body as ProfileBody;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

describe('내 정보 수정 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let idA: bigint;
  let idB: bigint;
  let tokenA: string;

  /** 매 실행 새로 뽑는다. `.address` 는 EIP-55 체크섬 표기라 대소문자가 섞여 있다. */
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
    await cleanUp();

    await signUpA();

    await prisma.user.create({
      data: {
        loginId: B.loginId,
        passwordHash: await hashPassword(PASSWORD),
        nickname: B.nickname,
        walletAddress: B.walletAddress,
        address: B.address,
        email: B.email,
        phone: B.phone,
      },
    });

    idA = await readId(A.loginId);
    idB = await readId(B.loginId);
    tokenA = await issueToken(A.loginId);
  });

  /**
   * **검사마다 A 를 원래 값으로 되돌린다.** 이 스펙은 수정을 다루므로 앞 검사가 남긴
   * 값이 뒤 검사의 전제를 깨뜨린다 — 예를 들어 닉네임을 바꾼 채로 "자기 닉네임을 그대로
   * 보낸다" 를 돌리면 아무것도 증명하지 못한다.
   */
  beforeEach(async () => {
    await prisma.user.update({
      where: { loginId: A.loginId },
      data: {
        nickname: A.nickname,
        address: A.address,
        email: A.email,
        phone: A.phone,
        /*
          🔴 **구단도 되돌린다** (S15P21A503-665). 이 칸을 빼면 앞 검사가 붙인 `'한화'` 가
          뒤로 새어 나가, *"안 보낸 칸은 그대로 둔다"* 검사가 **이미 값이 있는 상태**를
          전제하지 못하고 무엇을 증명하는지 모호해진다.
        */
        supportedTeam: null,
      },
    });
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  async function cleanUp(): Promise<void> {
    await prisma.user.deleteMany({
      where: { loginId: { in: [A.loginId, B.loginId] } },
    });
  }

  async function readId(loginId: string): Promise<bigint> {
    const user = await prisma.user.findUniqueOrThrow({
      where: { loginId },
      select: { id: true },
    });
    return user.id;
  }

  /** DB 를 직접 읽는다. 응답이 아니라 **저장된 값**을 확인해야 하는 검사가 있다. */
  function readUser(loginId: string) {
    return prisma.user.findUniqueOrThrow({
      where: { loginId },
      select: {
        nickname: true,
        address: true,
        email: true,
        phone: true,
        walletAddress: true,
        role: true,
        // S15P21A503-665 — 구단을 바꾸고 지우는 검사가 DB 값을 직접 본다.
        supportedTeam: true,
      },
    });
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
        // 필수 동의 (S15P21A503-722). 리터럴을 박지 않고 상수를 읽는다.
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

  /**
   * 수정 요청을 부른다. 토큰을 주지 않으면 헤더 없이 보낸다.
   *
   * `userId` 기본값이 A 인 것은 대부분의 검사가 A 로 돌기 때문이다. `SelfOnlyGuard` 가
   * 세션과 대조하므로 **토큰의 주인과 `userId` 가 맞아야 200 이다.**
   */
  function patchMe(body: object, token?: string, userId: bigint = idA) {
    const call = request(app.getHttpServer())
      .patch(`/api/v1/users/${userId}`)
      .send(body);

    return token === undefined
      ? call
      : call.set('Authorization', `Bearer ${token}`);
  }

  describe('인증과 인가', () => {
    // @Public() 을 붙이지 않은 것만으로 잠긴다. 등록이 잘못되면 여기서 200 이 나온다.
    it('토큰이 없으면 401 UNAUTHORIZED 다', async () => {
      const response = await patchMe({ phone: '010-9999-9999' }).expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    /**
     * 컨트롤러에 가드가 **붙어 있지 않다.** 전역 `SelfOnlyGuard` 가 막는 것이라,
     * 등록이 빠지면 여기서 200 이 나오고 그것은 남의 데이터 변조다.
     */
    it('남의 userId 로 부르면 403 이고 그 계정은 그대로다', async () => {
      const response = await patchMe(
        { nickname: '뚫렸다' },
        tokenA,
        idB,
      ).expect(403);

      expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
      await expect(readUser(B.loginId)).resolves.toMatchObject({
        nickname: B.nickname,
      });
    });

    it('존재하지 않는 userId 도 같은 403 이다 — 계정 존재 여부를 흘리지 않는다', async () => {
      const response = await patchMe(
        { nickname: '아무개' },
        tokenA,
        9_999_999_999n,
      ).expect(403);

      expect(asError(response).error.code).toBe(ERROR_CODES.FORBIDDEN);
    });
  });

  describe('보낸 필드만 바뀐다', () => {
    it('phone 만 보내면 phone 만 바뀌고 나머지 셋은 그대로다', async () => {
      const response = await patchMe({ phone: '010-7777-7777' }, tokenA).expect(
        200,
      );

      expect(asProfile(response).data).toMatchObject({
        phone: '010-7777-7777',
        nickname: A.nickname,
        address: A.address,
        email: A.email,
      });

      // 응답만 맞고 저장이 안 되는 경우를 배제한다.
      await expect(readUser(A.loginId)).resolves.toMatchObject({
        phone: '010-7777-7777',
        nickname: A.nickname,
        address: A.address,
        email: A.email,
      });
    });

    it('네 필드를 한 번에 바꿀 수 있다', async () => {
      const next = {
        nickname: 'e2e정보수정바뀜',
        address: '대전광역시 유성구 대학로 99',
        email: 'e2e-patch-changed@example.com',
        phone: '010-8888-8888',
      };

      await patchMe(next, tokenA).expect(200);

      await expect(readUser(A.loginId)).resolves.toMatchObject(next);
    });

    /**
     * 수정 직후 화면이 `GET` 을 한 번 더 부르지 않아도 되게 하려는 계약이다.
     * 잔액 두 칸이 빠지면 화면이 조회와 수정에서 다른 모양을 받는다.
     */
    it('응답이 GET 과 같은 열한 필드다', async () => {
      const response = await patchMe(
        { address: '광주광역시 서구 상무중앙로 1' },
        tokenA,
      ).expect(200);

      expect(Object.keys(asProfile(response).data).sort()).toEqual(
        [
          'address',
          'email',
          'mileageBalance',
          'nickname',
          'phone',
          'pointBalance',
          // S15P21A503-832. 헤더 아바타가 이 칸을 읽으므로 수정 응답에서 빠지면
          // 프로필을 고친 직후 아바타가 사라진다.
          'profileImageCid',
          'role',
          'supportedTeam',
          'userId',
          'walletAddress',
        ].sort(),
      );
    });

    // 저장소의 첫 PATCH 다. 인터셉터가 메서드를 가리지 않는다는 가정을 여기서 고정한다.
    it('봉투가 PATCH 에도 씌워진다', async () => {
      const response = await patchMe({ phone: '010-5555-5555' }, tokenA).expect(
        200,
      );

      expect(response.body).toMatchObject({ success: true });
      expect(asProfile(response).data).toBeInstanceOf(Object);
    });
  });

  /*
    응원 구단은 **이 DTO 에서 유일하게 `null` 이 유효한 칸**이다 (S15P21A503-665).
    나머지 넷은 `NOT NULL` 이라 "안 보냄" 만 뜻이 있는데, 구단은 지울 수 있어야 한다.

    🔴 **가르는 것은 Prisma 다.** `undefined` 인 칸은 UPDATE 에서 생략하고 `null` 은
    명시적으로 쓴다. 서비스에 분기가 없으므로, 그 규칙이 정말 그런지를 검사가 대신 잠근다.
  */
  describe('응원 구단 — 바꾸기와 지우기', () => {
    it('구단을 바꿀 수 있다', async () => {
      const response = await patchMe({ supportedTeam: '한화' }, tokenA).expect(
        200,
      );

      expect(asProfile(response).data.supportedTeam).toBe('한화');
      await expect(readUser(A.loginId)).resolves.toMatchObject({
        supportedTeam: '한화',
      });
    });

    it('null 을 보내면 지워진다', async () => {
      await patchMe({ supportedTeam: 'LG' }, tokenA).expect(200);

      const response = await patchMe({ supportedTeam: null }, tokenA).expect(
        200,
      );

      expect(asProfile(response).data.supportedTeam).toBeNull();
      await expect(readUser(A.loginId)).resolves.toMatchObject({
        supportedTeam: null,
      });
    });

    /*
      🔴 **이 검사가 진짜 감시다.** "null 로 지워진다" 만 보고 넘어가면, 보내지 않은 칸까지
      함께 지워지는 구현도 그 검사를 통과한다 — 전화번호만 바꿨는데 구단이 사라지는
      사고가 그것이다. 여기서 **이미 값이 있는 상태**를 만들어 두고 확인한다.
    */
    it('구단을 안 보내면 그대로 둔다 — 다른 칸만 바꿔도 사라지지 않는다', async () => {
      await patchMe({ supportedTeam: 'KIA' }, tokenA).expect(200);

      const response = await patchMe({ phone: '010-9999-9999' }, tokenA).expect(
        200,
      );

      expect(asProfile(response).data).toMatchObject({
        phone: '010-9999-9999',
        supportedTeam: 'KIA',
      });
      await expect(readUser(A.loginId)).resolves.toMatchObject({
        supportedTeam: 'KIA',
      });
    });

    // DB 에 FK 도 CHECK 도 없어서 `@IsIn` 이 뚫리면 오타가 그대로 저장된다 (가입과 같다).
    it('상수에 없는 구단 코드는 400 이고 구단은 그대로다', async () => {
      await patchMe({ supportedTeam: 'SSG' }, tokenA).expect(200);

      const response = await patchMe({ supportedTeam: '엘지' }, tokenA).expect(
        400,
      );

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      await expect(readUser(A.loginId)).resolves.toMatchObject({
        supportedTeam: 'SSG',
      });
    });

    /*
      **빈 문자열은 지움이 아니다.** 둘이 같아지면 화면이 빈 폼을 그대로 제출했을 때
      구단이 조용히 지워진다 — 지움은 명시적 `null` 로만 가능해야 한다.
    */
    it('구단을 빈 문자열로 보내면 400 이다 — null 과 같지 않다', async () => {
      await patchMe({ supportedTeam: 'NC' }, tokenA).expect(200);

      const response = await patchMe({ supportedTeam: '' }, tokenA).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      await expect(readUser(A.loginId)).resolves.toMatchObject({
        supportedTeam: 'NC',
      });
    });
  });

  describe('닉네임은 UNIQUE 다', () => {
    it('남이 쓰는 닉네임이면 409 USER_NICKNAME_DUPLICATED 다', async () => {
      const response = await patchMe({ nickname: B.nickname }, tokenA).expect(
        409,
      );

      expect(asError(response).error.code).toBe(
        ERROR_CODES.USER_NICKNAME_DUPLICATED,
      );
      // 거절됐으면 A 의 닉네임이 그대로여야 한다.
      await expect(readUser(A.loginId)).resolves.toMatchObject({
        nickname: A.nickname,
      });
    });

    /**
     * 화면이 폼 전체를 보낼 때 늘 일어나는 경우다. UNIQUE 위반은 *다른 행*과 충돌할
     * 때만이고 같은 행을 같은 값으로 갱신하는 것은 충돌이 아니다.
     */
    it('자기 닉네임을 그대로 다시 보내는 것은 통과한다', async () => {
      const response = await patchMe(
        { nickname: A.nickname, phone: '010-4444-4444' },
        tokenA,
      ).expect(200);

      expect(asProfile(response).data).toMatchObject({
        nickname: A.nickname,
        phone: '010-4444-4444',
      });
    });
  });

  describe('받지 않는 것은 400 으로 되돌린다', () => {
    /**
     * 🔴 **이 검사가 지키는 것은 `bootstrap.ts` 의 `forbidNonWhitelisted` 한 줄이다.**
     * 서비스에는 지갑 주소를 막는 코드가 없다 — 그 설정이 꺼지면 조용히 뚫리고, 그때
     * 알려 주는 것이 여기뿐이다.
     */
    it('지갑 주소를 실으면 400 이고 주소는 그대로다', async () => {
      const before = await readUser(A.loginId);

      const response = await patchMe(
        { walletAddress: '0x' + '1'.repeat(40) },
        tokenA,
      ).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      await expect(readUser(A.loginId)).resolves.toMatchObject({
        walletAddress: before.walletAddress,
      });
    });

    it('권한을 실으면 400 이고 권한은 그대로다', async () => {
      const response = await patchMe({ role: 'ADMIN' }, tokenA).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      await expect(readUser(A.loginId)).resolves.toMatchObject({
        role: 'USER',
      });
    });

    it('잔액을 실으면 400 이다', async () => {
      const response = await patchMe({ hardBalance: '999999' }, tokenA).expect(
        400,
      );

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    /**
     * 네 칸이 전부 `@IsOptional` 이라 `{}` 는 `ValidationPipe` 를 통과한다.
     * 막는 것은 서비스의 가드 한 줄이다.
     */
    it('빈 바디는 400 이다', async () => {
      const response = await patchMe({}, tokenA).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    it('이메일 형식이 아니면 400 이고 이메일은 그대로다', async () => {
      const response = await patchMe({ email: 'not-an-email' }, tokenA).expect(
        400,
      );

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      await expect(readUser(A.loginId)).resolves.toMatchObject({
        email: A.email,
      });
    });

    it('닉네임이 상한을 넘으면 400 이다', async () => {
      const response = await patchMe(
        { nickname: 'ㄱ'.repeat(51) },
        tokenA,
      ).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    /**
     * 형식 오류(400)가 소유권 판정(403)보다 **먼저** 나오는 것은 `SelfOnlyGuard` 가
     * 형식 검사까지 직접 하기 때문이다 — `ValidationPipe` 는 가드보다 늦게 돈다.
     */
    it('userId 가 정수 문자열이 아니면 400 이다', async () => {
      const response = await request(app.getHttpServer())
        .patch('/api/v1/users/abc')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({ phone: '010-3333-3333' })
        .expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });
  });
});
