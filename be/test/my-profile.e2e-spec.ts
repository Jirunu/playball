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
 * 내 정보 조회 (S15P21A503-172, Slice 0.1.8).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * `users.service.spec.ts` 는 Prisma 를 목으로 세운다. 그래서 못 보는 것이 셋이다.
 *
 * 1. **전역 가드가 이 라우트를 실제로 막는가** — `@Public()` 을 안 붙였다는 사실만으로
 *    잠기는 구조라, 등록이 잘못되면 유닛은 통과하는데 엔드포인트가 열린다
 * 2. **응답이 봉투에 담겨 프론트가 아는 모양으로 나가는가** — 인터셉터는 목 밖에 있다
 * 3. **가입이 지갑 주소를 소문자로 저장하는가** — 목은 저장 자체를 하지 않는다
 *
 * ## 유저 둘을 다르게 만든다 — 일부러다
 *
 * | | 만드는 법 | 무엇을 보려고 |
 * |---|---|---|
 * | **A** | `POST /auth/sign-up` 을 실제로 태운다 | **신규 회원의 잔액이 `"0"`**, 대문자 섞인 주소가 소문자로 저장되는지 |
 * | **B** | Prisma 로 직접 시드 | 잔액이 0 이 아닐 때의 직렬화, **A 의 토큰으로 B 가 보이지 않는지** |
 *
 * A 를 가입 API 로 만드는 것이 요점이다. 시드로 넣으면 "소문자로 저장된 값을 소문자로
 * 돌려준다" 를 확인하는 셈이라 아무것도 증명하지 못한다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

const PASSWORD = 'password1234!';

/**
 * 가입 요청의 필수 동의 두 칸 (S15P21A503-722).
 *
 * 🔴 **400 을 기대하는 검사에도 넣는다.** 빼면 ValidationPipe 가 동의 누락으로 먼저
 * 400 을 내서 기대값은 그대로 통과하는데 **원래 보려던 것(이메일 누락·구단 오타 등)은
 * 검증되지 않는다.** 실패가 아니라 침묵으로 새는 종류의 사고다.
 *
 * 리터럴을 박지 않고 상수를 읽는다 — 버전이 오르면 이 파일이 함께 따라 오른다.
 */
const CONSENTS = {
  agreedTermsVersion: CONSENT_VERSIONS.TERMS_OF_SERVICE,
  agreedPrivacyVersion: CONSENT_VERSIONS.PRIVACY_COLLECTION,
} as const;

/** 가입 API 로 만드는 계정. 지갑은 매 실행마다 새로 뽑아 UNIQUE 충돌을 피한다. */
const A = {
  loginId: 'e2e-me-signup',
  nickname: 'e2e내정보가입',
  address: '서울특별시 강남구 테헤란로 212',
  email: 'e2e-me-signup@example.com',
  phone: '010-0000-0003',
};

/** 시드로 만드는 계정. 잔액이 0 이 아닌 경우를 맡는다. */
const B = {
  loginId: 'e2e-me-seeded',
  /*
    🔴 **구단을 심는 유일한 경로가 지금은 이것뿐이다** (S15P21A503-620). 가입(619)도
    수정(665)도 아직 없어서 API 로는 값을 넣을 수 없다. 그 둘이 들어오면 B 는 그대로
    두고 각자의 스펙이 자기 입구를 검사한다 — 여기는 **조회가 값을 싣는가**만 본다.
  */
  supportedTeam: 'LG',
  nickname: 'e2e내정보시드',
  walletAddress: '0x00000000000000000000000000000000000e2e04',
  address: '부산광역시 해운대구 센텀중앙로 90',
  email: 'e2e-me-seeded@example.com',
  phone: '010-0000-0004',
};

/**
 * 주소 없이 가입하는 계정 (S15P21A503-651).
 *
 * `address` **키를 아예 싣지 않는다.** 빈 문자열은 `@Length(1, 255)` 에 걸려 400 이 되므로
 * 그 구분이 여기서 중요하다. 이메일·전화번호는 **필수라 그대로 보낸다** — 정책상 가입에서
 * 빠진 것은 주소뿐이다.
 */
const C = {
  loginId: 'e2e-me-minimal',
  nickname: 'e2e내정보미입력',
  email: 'e2e-me-minimal@example.com',
  phone: '010-0000-0005',
};

/**
 * 응원 구단을 **고르고** 가입하는 계정 (S15P21A503-619).
 *
 * 619 의 완료 기준 — *"저장된 값이 내 정보 조회에 나타난다"* — 을 끝까지 잇는 계정이다.
 * B 는 픽스처로 심은 값을 조회가 싣는지만 봤고(620), D 는 **가입 API 로 들어간 값**이
 * 같은 경로로 되나오는지를 본다.
 */
const D = {
  loginId: 'e2e-me-team',
  nickname: 'e2e내정보구단',
  email: 'e2e-me-team@example.com',
  phone: '010-0000-0006',
  supportedTeam: 'LG',
};

/**
 * 구단을 **명시적 `null`** 로 보내며 가입하는 계정 (S15P21A503-619).
 *
 * 가입 시점에는 지울 값이 없어 *"안 보냄"* 과 *"null"* 이 같은 뜻이므로 통과시킨다.
 * `PATCH`(S15P21A503-665)는 `null` 이 *"지운다"* 라 사정이 다르다.
 */
const E = {
  loginId: 'e2e-me-nullteam',
  nickname: 'e2e내정보구단널',
  email: 'e2e-me-nullteam@example.com',
  phone: '010-0000-0007',
};

/**
 * 구단 검증에 걸려 **만들어지면 안 되는** 가입 시도들 (S15P21A503-619).
 *
 * 검사가 무너지면 이 계정들이 DB 에 남아 다음 실행을 UNIQUE 로 깨뜨린다. 정리 목록에
 * 넣어 두는 것이 그 2차 피해를 막는다 — 정상 동작에서는 지울 것이 없다.
 */
const REJECTED_LOGIN_IDS = ['e2e-me-badteam', 'e2e-me-blankteam'];

/**
 * `Number.MAX_SAFE_INTEGER + 2`.
 *
 * number 를 거치면 9007199254740992 로 내려앉는 값이다. 잔액을 문자열로 내보내는 것이
 * 형식 취향이 아니라는 것을 이 값 하나가 증명한다.
 */
const HUGE_POINT = 9007199254740993n;

type MeBody = { success: true; data: Record<string, unknown> };
type ErrorBody = {
  success: false;
  error: { code: string; message?: string; requestId: string };
};

function asMe(response: request.Response): MeBody {
  return response.body as MeBody;
}
function asError(response: request.Response): ErrorBody {
  return response.body as ErrorBody;
}

describe('내 정보 조회 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  /**
   * 두 계정의 `users.id` (S15P21A503-409).
   * 경로가 `/users/{userId}` 라 계정을 만든 뒤에야 정해진다.
   */
  let idA: bigint;
  let idB: bigint;

  /** 매 실행 새로 뽑는다. `.address` 는 EIP-55 체크섬 표기라 대소문자가 섞여 있다. */
  const walletA = Wallet.createRandom();
  /** C 도 같은 이유로 매 실행 새로 뽑는다. */
  const walletC = Wallet.createRandom();
  /** D 도 마찬가지 (S15P21A503-619). */
  const walletD = Wallet.createRandom();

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
        supportedTeam: B.supportedTeam,
        address: B.address,
        email: B.email,
        phone: B.phone,
        hardBalance: HUGE_POINT,
        mileageBalance: 1200n,
      },
    });

    idA = await readId(A.loginId);
    idB = await readId(B.loginId);
  });

  async function readId(loginId: string): Promise<bigint> {
    const user = await prisma.user.findUniqueOrThrow({
      where: { loginId },
      select: { id: true },
    });
    return user.id;
  }

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  async function cleanUp(): Promise<void> {
    await prisma.user.deleteMany({
      where: {
        loginId: {
          in: [
            A.loginId,
            B.loginId,
            C.loginId,
            D.loginId,
            E.loginId,
            ...REJECTED_LOGIN_IDS,
          ],
        },
      },
    });
  }

  /**
   * 가입 API 를 그대로 태운다 — 논스 발급 → 서명 → 가입.
   *
   * **대문자가 섞인 체크섬 주소를 보낸다.** 서버가 소문자로 맞춰 저장하는지가
   * 이 티켓 완료 기준의 절반이고, 시드로 넣으면 그 경로를 지나지 않는다.
   */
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
        ...CONSENTS,
        password: PASSWORD,
        walletAddress: walletA.address,
        nonce,
        walletSignature: await walletA.signMessage(message),
      })
      .expect(201);
  }

  /**
   * **주소를 보내지 않고** 가입한다 (S15P21A503-651). 이메일·전화번호는 함께 보낸다.
   *
   * `signUpA` 와 거의 같지만 일부러 따로 둔다 — A 는 "주소를 보낸 경로", C 는 "안 보낸
   * 경로" 를 각각 잠그므로, 하나로 합치면 한쪽을 고칠 때 다른 쪽이 딸려 바뀐다.
   */
  async function signUpC(): Promise<void> {
    const nonceResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/wallet-nonce')
      .send({ walletAddress: walletC.address })
      .expect(200);

    const { nonce, message } = (
      nonceResponse.body as { data: { nonce: string; message: string } }
    ).data;

    await request(app.getHttpServer())
      .post('/api/v1/auth/sign-up')
      .send({
        ...C,
        ...CONSENTS,
        password: PASSWORD,
        walletAddress: walletC.address,
        nonce,
        walletSignature: await walletC.signMessage(message),
      })
      .expect(201);
  }

  /** {@link issueToken} 이 계정별로 한 번만 받아 두는 토큰. */
  const tokens = new Map<string, string>();

  /**
   * 로그인해서 액세스 토큰을 받는다. **같은 계정은 한 번만 로그인한다.**
   *
   * 🔴 `POST /auth/log-in` 은 `@Throttle(AUTH_THROTTLE)` 이 걸려 있어 **60초에 10회**다
   * (`be/.env.test` 의 `THROTTLE_AUTH_LIMIT=10`). 검사마다 새로 로그인하면 검사 수가 곧
   * 로그인 수라, 한도(10)에 닿는 순간 **원인과 상관없는 뒤쪽 검사가 429 로 무너진다** —
   * S15P21A503-620 에서 검사 둘을 더하다 실제로 겪었고, 그때 깨진 것은 더한 검사가 아니라
   * 맨 마지막 검사였다. 계정별로 한 번만 받으면 둘이 분리된다.
   *
   * ⚠️ **로그아웃은 `tokenVersion` 을 올려 그 계정의 토큰을 전부 죽인다.** 로그아웃하는
   * 검사가 {@link forgetToken} 으로 캐시를 직접 비운다 — 안 비우면 그 뒤 검사가 죽은
   * 토큰을 들고 401 을 맞는다.
   */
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

  /** 토큰을 무효화한 검사가 캐시를 비운다. */
  function forgetToken(loginId: string): void {
    tokens.delete(loginId);
  }

  /**
   * 본인 정보 조회를 부른다.
   *
   * 경로에 `userId` 가 들어가고(S15P21A503-409) `SelfOnlyGuard` 가 세션과 대조하므로,
   * **토큰의 주인과 `userId` 가 맞아야 200 이다.** 기본값이 A 인 것은 대부분의 검사가
   * A 로 돌기 때문이고, B 로 부르는 곳은 `idB` 를 명시한다.
   *
   * 401 을 보는 검사들은 전역 인증 가드에서 먼저 막혀 이 값에 닿지 않는다.
   */
  function getMe(token?: string, userId: bigint = idA) {
    const call = request(app.getHttpServer()).get(`/api/v1/users/${userId}`);
    return token === undefined
      ? call
      : call.set('Authorization', `Bearer ${token}`);
  }

  describe('인증이 필요하다', () => {
    // @Public() 을 붙이지 않은 것만으로 잠긴다. 등록이 잘못되면 여기서 200 이 나온다.
    it('토큰이 없으면 401 UNAUTHORIZED 다', async () => {
      const response = await getMe().expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    it('위조된 토큰은 401 이다', async () => {
      const response = await getMe((await issueToken(B.loginId)) + 'x').expect(
        401,
      );

      expect(asError(response).error.code).toBe(ERROR_CODES.UNAUTHORIZED);
    });

    // 로그아웃이 tokenVersion 을 올려 이 토큰을 죽인다. 만료와 같은 코드로 답한다.
    it('로그아웃한 토큰으로는 조회할 수 없다', async () => {
      const token = await issueToken(B.loginId);

      await request(app.getHttpServer())
        .post('/api/v1/auth/log-out')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);

      forgetToken(B.loginId);

      const response = await getMe(token).expect(401);

      expect(asError(response).error.code).toBe(ERROR_CODES.TOKEN_EXPIRED);
    });
  });

  describe('가입 직후 계정 (A)', () => {
    // 원본 스토리 S15P21A503-112 의 완료 조건이다 —
    // "신규 회원의 포인트와 마일리지는 모두 0으로 표시된다".
    it('포인트와 마일리지가 문자열 "0" 이다', async () => {
      const response = await getMe(await issueToken(A.loginId)).expect(200);

      expect(asMe(response).data).toMatchObject({
        pointBalance: '0',
        mileageBalance: '0',
      });
    });

    // 대문자가 섞인 주소로 가입했는데 소문자로 나와야 한다. 섞인 채로 저장되면
    // 같은 지갑이 UNIQUE 를 두 번 통과해 두 계정이 같은 지갑을 갖는다.
    it('지갑 주소가 소문자로 나온다 — 가입 때 보낸 것은 체크섬 표기였다', async () => {
      const response = await getMe(await issueToken(A.loginId)).expect(200);

      expect(walletA.address).not.toBe(walletA.address.toLowerCase());
      expect(asMe(response).data.walletAddress).toBe(
        walletA.address.toLowerCase(),
      );
    });

    // 프론트 parseMyProfile 이 검사하는 아홉 필드다. 하나라도 빠지면 마이페이지가
    // TypeError 로 통째로 뜨지 않는다.
    it('프론트가 요구하는 아홉 필드가 모두 문자열로 온다', async () => {
      const response = await getMe(await issueToken(A.loginId)).expect(200);
      const { data } = asMe(response);

      for (const field of [
        'userId',
        'nickname',
        'walletAddress',
        'role',
        'address',
        'email',
        'phone',
        'pointBalance',
        'mileageBalance',
      ]) {
        expect(typeof data[field]).toBe('string');
      }
      expect(data).toMatchObject({
        nickname: A.nickname,
        role: 'USER',
        address: A.address,
        email: A.email,
        phone: A.phone,
      });
    });

    /*
      🔴 **위의 "아홉 필드" 검사에 구단을 넣지 않는다** (S15P21A503-620). 그 검사는 목록을
      돌며 전부 `typeof === 'string'` 을 단언하는데, 이 칸은 `null` 일 수 있는 열 번째
      칸이라 여기서 바로 깨진다. 그 검사가 잠그는 것은 *"BigInt·숫자가 섞여 나오지
      않는다"* 이지 *"필드가 아홉 개다"* 가 아니라서, 성격이 다른 이 칸은 따로 세운다.
    */
    it('구단을 고르지 않았으면 supportedTeam 이 null 이다 — 빈 문자열이 아니다', async () => {
      const response = await getMe(await issueToken(A.loginId)).expect(200);
      const { data } = asMe(response);

      expect(data.supportedTeam).toBeNull();
      // 키 자체는 있어야 한다. 빠지면 프론트가 "미선택" 과 "구버전 응답" 을 못 가른다.
      expect(data).toHaveProperty('supportedTeam');
    });

    it('비밀번호 해시와 내부 필드가 새지 않는다', async () => {
      const response = await getMe(await issueToken(A.loginId)).expect(200);
      const { data } = asMe(response);

      expect(data).not.toHaveProperty('passwordHash');
      expect(data).not.toHaveProperty('tokenVersion');
      expect(data).not.toHaveProperty('id');
      expect(JSON.stringify(data)).not.toContain(PASSWORD);
    });
  });

  /*
    가입 단계에서 **주소만** 받지 않는다 (S15P21A503-651). 이메일·전화번호는 필수 그대로다.

    🔴 **A 의 "아홉 필드가 모두 문자열" 검사를 지우지 않는다.** 주소를 보낸 경로는 지금과
    똑같이 동작해야 하고, 그 검사가 그것을 잠근다. 여기 C 는 안 보낸 경로만 맡는다.
  */
  describe('주소 없이 가입한 계정 (C)', () => {
    it('주소를 보내지 않아도 가입되고, 조회하면 주소만 null 이다', async () => {
      await signUpC();
      const idC = await readId(C.loginId);

      const response = await getMe(await issueToken(C.loginId), idC).expect(
        200,
      );
      const { data } = asMe(response);

      expect(data.address).toBeNull();
      /*
        🔴 **이메일·전화번호가 함께 비지 않는다는 것까지 본다.** 세 칸을 한꺼번에
        nullable 로 만들었다가 주소만 남기는 쪽으로 정책이 바뀌었으므로, 되돌리다 만
        상태를 이 두 줄이 잡는다.
      */
      expect(data.email).toBe(C.email);
      expect(data.phone).toBe(C.phone);
      // 나머지는 평소 가입과 같다 — 빠진 것이 주소뿐이라는 것까지 확인한다.
      expect(data).toMatchObject({
        nickname: C.nickname,
        role: 'USER',
        walletAddress: walletC.address.toLowerCase(),
        pointBalance: '0',
        mileageBalance: '0',
      });
    });

    /*
      이메일·전화번호는 **여전히 필수다.** 정책이 "주소만 안 받는다" 로 좁혀졌으므로,
      되돌림이 덜 된 채로 머지되는 것을 여기서 막는다.
    */
    it('이메일을 빼면 400 이다 — 주소와 달리 선택 입력이 아니다', async () => {
      const wallet = Wallet.createRandom();

      const nonceResponse = await request(app.getHttpServer())
        .post('/api/v1/auth/wallet-nonce')
        .send({ walletAddress: wallet.address })
        .expect(200);

      const { nonce, message } = (
        nonceResponse.body as { data: { nonce: string; message: string } }
      ).data;

      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/sign-up')
        .send({
          loginId: 'e2e-me-noemail',
          nickname: 'e2e내정보이메일없음',
          phone: '010-0000-0006',
          ...CONSENTS,
          password: PASSWORD,
          walletAddress: wallet.address,
          nonce,
          walletSignature: await wallet.signMessage(message),
        })
        .expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });

    /*
      "안 보냄" 과 "빈 문자열" 은 다르다 — `@IsOptional()` 은 값이 없을 때만 검사를
      건너뛰고, `''` 는 `@Length(1, 255)` 에 걸린다. DTO 주석이 프론트에 **키를 빼고
      보내라**고 요구하는 근거가 이것이라, 말로만 두지 않고 여기서 잠근다.

      ⚠️ **이메일·전화번호를 함께 보낸다.** 빼면 그쪽 누락 때문에 400 이 나서, 주소가
      원인이라는 것을 증명하지 못한다.
    */
    it('주소를 빈 문자열로 보내면 400 이다 — 생략과 같지 않다', async () => {
      const wallet = Wallet.createRandom();

      const nonceResponse = await request(app.getHttpServer())
        .post('/api/v1/auth/wallet-nonce')
        .send({ walletAddress: wallet.address })
        .expect(200);

      const { nonce, message } = (
        nonceResponse.body as { data: { nonce: string; message: string } }
      ).data;

      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/sign-up')
        .send({
          loginId: 'e2e-me-blank',
          nickname: 'e2e내정보빈값',
          address: '',
          email: 'e2e-me-blank@example.com',
          phone: '010-0000-0007',
          ...CONSENTS,
          password: PASSWORD,
          walletAddress: wallet.address,
          nonce,
          walletSignature: await wallet.signMessage(message),
        })
        .expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
    });
  });

  /*
    응원 구단은 **선택 입력**이다 (S15P21A503-619).

    🔴 **DB 가 값을 검사하지 않는다.** `schema.prisma` 의 `supportedTeam` 주석대로 teams
    테이블을 두지 않기로 해서 FK 도 CHECK 도 없다 — `@IsIn` 이 뚫리면 `'엘지'` 같은 값이
    그대로 저장되고, 화면이 코드를 못 찾아 **아무것도 못 그리는데 오류는 나지 않는다.**
    그래서 거절 경로를 성공 경로만큼 촘촘히 잠근다.

    B(620)는 픽스처로 심은 값을 조회가 싣는지만 봤다. 여기 D 는 **가입 API 로 들어간 값**이
    같은 경로로 되나오는지를 본다 — 619 완료 기준의 "저장된 값이 내 정보 조회에 나타난다".
  */
  describe('구단을 고르고 가입한 계정 (D)', () => {
    it('고른 구단이 저장되고 내 정보 조회에 나타난다', async () => {
      const nonceResponse = await request(app.getHttpServer())
        .post('/api/v1/auth/wallet-nonce')
        .send({ walletAddress: walletD.address })
        .expect(200);

      const { nonce, message } = (
        nonceResponse.body as { data: { nonce: string; message: string } }
      ).data;

      await request(app.getHttpServer())
        .post('/api/v1/auth/sign-up')
        .send({
          ...D,
          ...CONSENTS,
          password: PASSWORD,
          walletAddress: walletD.address,
          nonce,
          walletSignature: await walletD.signMessage(message),
        })
        .expect(201);

      const idD = await readId(D.loginId);
      const response = await getMe(await issueToken(D.loginId), idD).expect(
        200,
      );

      expect(asMe(response).data.supportedTeam).toBe(D.supportedTeam);
    });

    /*
      "안 보냄" 과 "null" 이 가입에서는 같은 뜻이다 — 지울 값이 없기 때문이다.
      `@IsOptional()` 이 둘 다 통과시키는 것을 **의도로 확정**한다 (계획서 §6).
    */
    it('구단을 null 로 보내도 가입된다 — 미선택으로 저장된다', async () => {
      const wallet = Wallet.createRandom();

      const nonceResponse = await request(app.getHttpServer())
        .post('/api/v1/auth/wallet-nonce')
        .send({ walletAddress: wallet.address })
        .expect(200);

      const { nonce, message } = (
        nonceResponse.body as { data: { nonce: string; message: string } }
      ).data;

      await request(app.getHttpServer())
        .post('/api/v1/auth/sign-up')
        .send({
          ...E,
          ...CONSENTS,
          supportedTeam: null,
          password: PASSWORD,
          walletAddress: wallet.address,
          nonce,
          walletSignature: await wallet.signMessage(message),
        })
        .expect(201);

      const saved = await prisma.user.findUniqueOrThrow({
        where: { loginId: E.loginId },
        select: { supportedTeam: true },
      });

      expect(saved.supportedTeam).toBeNull();
    });

    /*
      🔴 **`@IsIn` 이 뚫리면 되돌릴 방법이 수동뿐이다.** 400 만 보지 않고 **계정이 생기지
      않았는지**까지 확인하는 이유다 — DB 가 막아 주지 않으므로, 한 번 저장되면 화면은
      조용히 비고 원인은 DB 를 뒤져야 나온다.
    */
    it('상수에 없는 구단 코드는 400 이다 — 계정이 생기지 않는다', async () => {
      const wallet = Wallet.createRandom();

      const nonceResponse = await request(app.getHttpServer())
        .post('/api/v1/auth/wallet-nonce')
        .send({ walletAddress: wallet.address })
        .expect(200);

      const { nonce, message } = (
        nonceResponse.body as { data: { nonce: string; message: string } }
      ).data;

      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/sign-up')
        .send({
          loginId: 'e2e-me-badteam',
          nickname: 'e2e내정보잘못된구단',
          email: 'e2e-me-badteam@example.com',
          phone: '010-0000-0008',
          // 정식명도 축약명도 아닌 값. 사람이 가장 쉽게 저지르는 오타다.
          supportedTeam: '엘지',
          ...CONSENTS,
          password: PASSWORD,
          walletAddress: wallet.address,
          nonce,
          walletSignature: await wallet.signMessage(message),
        })
        .expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      await expect(
        prisma.user.findUnique({ where: { loginId: 'e2e-me-badteam' } }),
      ).resolves.toBeNull();
    });

    // 빈 문자열은 목록에 없어서 `@IsIn` 에 걸린다 — `address` 와 같은 규칙이다.
    it('구단을 빈 문자열로 보내면 400 이다 — null 과 같지 않다', async () => {
      const wallet = Wallet.createRandom();

      const nonceResponse = await request(app.getHttpServer())
        .post('/api/v1/auth/wallet-nonce')
        .send({ walletAddress: wallet.address })
        .expect(200);

      const { nonce, message } = (
        nonceResponse.body as { data: { nonce: string; message: string } }
      ).data;

      const response = await request(app.getHttpServer())
        .post('/api/v1/auth/sign-up')
        .send({
          loginId: 'e2e-me-blankteam',
          nickname: 'e2e내정보빈구단',
          email: 'e2e-me-blankteam@example.com',
          phone: '010-0000-0009',
          supportedTeam: '',
          ...CONSENTS,
          password: PASSWORD,
          walletAddress: wallet.address,
          nonce,
          walletSignature: await wallet.signMessage(message),
        })
        .expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      await expect(
        prisma.user.findUnique({ where: { loginId: 'e2e-me-blankteam' } }),
      ).resolves.toBeNull();
    });
  });

  describe('시드 계정 (B)', () => {
    // number 로 직렬화하면 마지막 자리가 조용히 바뀐다.
    it('안전 정수를 넘는 잔액도 정확한 문자열로 온다', async () => {
      const response = await getMe(await issueToken(B.loginId), idB).expect(
        200,
      );

      expect(asMe(response).data.pointBalance).toBe('9007199254740993');
    });

    it('고른 구단이 코드로 온다 — 이름은 싣지 않는다', async () => {
      const response = await getMe(await issueToken(B.loginId), idB).expect(
        200,
      );
      const { data } = asMe(response);

      expect(data.supportedTeam).toBe('LG');
      // 이름을 함께 내리면 `@app/shared` 의 사본이 런타임에 둘이 된다 (S15P21A503-620).
      expect(JSON.stringify(data)).not.toContain('트윈스');
    });
  });

  // 원본 스토리 S15P21A503-112 의 완료 조건이다 — "본인의 정보만 조회할 수 있다".
  //
  // 경로에도 쿼리에도 id 가 없어서 **B 를 요청할 문법 자체가 없다.** 그래서 확인할 수 있는
  // 것은 "A 의 토큰으로는 A 만 나온다" 뿐이고, 그것이 이 설계에서 볼 수 있는 전부다.
  it('토큰 주인의 정보만 나온다 — 다른 계정을 지정할 방법이 없다', async () => {
    const response = await getMe(await issueToken(A.loginId)).expect(200);
    const { data } = asMe(response);

    expect(data.email).toBe(A.email);
    expect(data.nickname).toBe(A.nickname);
    expect(data.email).not.toBe(B.email);
    expect(data.walletAddress).not.toBe(B.walletAddress);
  });
});
