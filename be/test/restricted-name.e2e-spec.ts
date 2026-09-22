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

/**
 * 아이디·닉네임 사용 금지어 (S15P21A503-861).
 *
 * ## 왜 파일을 따로 뺐나
 *
 * 한 규칙이 **세 엔드포인트**에 걸쳐 있다. `signup-consent.e2e-spec.ts` 는 머리말 표가
 * 동의 하나로 좁혀져 있어 여기를 얹으면 그 파일이 무엇을 지키는지 흐려진다.
 *
 * ## 이 스펙이 지키는 것
 *
 * | | 무엇을 | 왜 |
 * |---|---|---|
 * | **A** | 중복확인이 금지어에 `available: false` + 사유를 준다 | 화면이 제출 전에 막는 유일한 관문이다 |
 * | **B** | 가입이 400 `USER_NAME_NOT_ALLOWED` 로 거절한다 | FE 를 건너뛴 직접 호출을 막는 진짜 문 |
 * | **C** | 🔴 **서명 검증보다 먼저** 걸린다 | 순서가 뒤집히면 암호 연산을 헛돈다 |
 * | **D** | 내 정보 수정도 같은 문을 지난다 | 입구만 지키면 가입 뒤 바꿔 버리면 그만이다 |
 * | **E** | 정상 이름은 그대로 통과한다 | 🔴 오탐은 "가입 실패" 라 가장 비싼 실패다 |
 * | **F** | 이미 쓰는 이름은 `DUPLICATED` 다 | 금지어와 다른 사유로 갈려야 한다 |
 *
 * 판정 자체의 경계(`admiral`·`gmail` 은 통과, `admin09` 는 거절)는
 * `src/common/moderation/restricted-name.spec.ts` 가 정본이다. 여기서는 **HTTP 경계까지
 * 살아서 오는지**만 본다.
 */
describe('아이디·닉네임 사용 금지어 (S15P21A503-861)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  const PASSWORD = 'password1234!';

  /*
    성공하는 가입마다 지갑이 달라야 한다 — `walletAddress` 가 UNIQUE 라 돌려 쓰면 두 번째가
    `WALLET_ALREADY_BOUND`(409) 다. 거절되는 검사는 계정을 만들지 않아 하나를 공유해도 된다.
  */
  const walletRejected = Wallet.createRandom();
  const walletOk = Wallet.createRandom();
  const walletEditor = Wallet.createRandom();

  /** 🔴 `admiral` 은 `admin` 접두사의 경계다 — 포함 검사였으면 이 아이디가 막혔다. */
  const OK_LOGIN_ID = 'admiral2026';
  const EDITOR_LOGIN_ID = 'e2e.name.editor';
  const LOGIN_IDS = [OK_LOGIN_ID, EDITOR_LOGIN_ID];

  function asError(response: { body: unknown }) {
    return response.body as { error: { code: string } };
  }

  function asAvailability(response: { body: unknown }) {
    return (
      response.body as {
        data: { available: boolean; reason: string | null };
      }
    ).data;
  }

  async function signedFields(signer: {
    address: string;
    signMessage(message: string): Promise<string>;
  }) {
    const nonceResponse = await request(app.getHttpServer())
      .post('/api/v1/auth/wallet-nonce')
      .send({ walletAddress: signer.address })
      .expect(200);

    const { nonce, message } = (
      nonceResponse.body as { data: { nonce: string; message: string } }
    ).data;

    return { nonce, walletSignature: await signer.signMessage(message) };
  }

  /** 이름 두 칸만 바꿔 가며 태운다. 나머지는 전부 올바른 값이다. */
  function body(loginId: string, nickname: string, address: string) {
    return {
      loginId,
      password: PASSWORD,
      nickname,
      email: 'name-check@example.com',
      phone: '010-7333-0001',
      walletAddress: address,
      agreedTermsVersion: CONSENT_VERSIONS.TERMS_OF_SERVICE,
      agreedPrivacyVersion: CONSENT_VERSIONS.PRIVACY_COLLECTION,
    };
  }

  function signUp(payload: object) {
    return request(app.getHttpServer())
      .post('/api/v1/auth/sign-up')
      .send(payload);
  }

  function availability(field: string, value: string) {
    return request(app.getHttpServer())
      .get('/api/v1/auth/availability')
      .query({ field, value });
  }

  async function cleanUp(): Promise<void> {
    await prisma.user.deleteMany({ where: { loginId: { in: LOGIN_IDS } } });
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    await cleanUp();
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  describe('A. 중복확인이 금지어를 걸러 낸다', () => {
    /*
      🔴 **화면이 실제로 막히는 지점이 여기다.** 가입 화면은 이 확인의 통과를 제출 조건으로
      강제하므로(`SignupInformationStep.tsx`), 금지어를 친 사용자는 정보 입력 단계를 못
      벗어난다.

      **사유까지 잰다** (S15P21A503-883). `available` 만 보면 금지어와 중복이 같은 `false`
      라 이 검사가 둘을 구분하지 못한다 — 화면이 사유별로 다른 문구를 그리는 것이 이 칸을
      만든 이유다.
    */
    it.each([
      ['loginId', 'admin09', 'IMPERSONATION'],
      ['loginId', 'tlqkf', 'PROFANITY'],
      ['nickname', '관리자', 'IMPERSONATION'],
      ['nickname', '씨발', 'PROFANITY'],
    ])('%s = %s → %s', async (field, value, reason) => {
      const response = await availability(field, value).expect(200);

      expect(asAvailability(response)).toEqual({ available: false, reason });
    });

    it.each([
      ['loginId', 'admiral'],
      ['loginId', 'gmail'],
      ['nickname', '병살타'],
    ])('🔴 정상 이름은 %s = %s → available:true', async (field, value) => {
      const response = await availability(field, value).expect(200);

      expect(asAvailability(response)).toEqual({
        available: true,
        reason: null,
      });
    });
  });

  describe('B. 가입이 400 USER_NAME_NOT_ALLOWED 로 거절한다', () => {
    it.each([
      ['아이디 사칭어', 'admin09', '정상닉'],
      ['아이디 욕설', 'tlqkf', '정상닉'],
      ['닉네임 사칭어', 'e2e.name.bad', '운영자'],
      ['닉네임 욕설', 'e2e.name.bad', '씨발'],
    ])('%s → 400', async (_label, loginId, nickname) => {
      const signed = await signedFields(walletRejected);

      const response = await signUp({
        ...body(loginId, nickname, walletRejected.address),
        ...signed,
      }).expect(400);

      expect(asError(response).error.code).toBe(
        ERROR_CODES.USER_NAME_NOT_ALLOWED,
      );
      expect(await prisma.user.count({ where: { loginId } })).toBe(0);
    });
  });

  /*
    🔴 **순서를 고정한다.** 이름 검사가 서명 검증 뒤로 내려가면 이 검사가 `SIGNATURE_INVALID`
    를 받고 빨개진다. 거절할 값에 암호 연산을 돌릴 이유가 없고, 새는 정보도 없다 — 어떤
    이름이 막히는지는 공개 엔드포인트인 중복확인이 이미 알려 준다(검사 A).
  */
  describe('C. 서명이 틀려도 이름이 먼저 걸린다', () => {
    it('엉터리 서명 + 금지어 → SIGNATURE_INVALID 가 아니라 USER_NAME_NOT_ALLOWED', async () => {
      const response = await signUp({
        ...body('admin09', '정상닉', walletRejected.address),
        nonce: 'not.a.real.nonce',
        walletSignature: `0x${'a'.repeat(130)}`,
      }).expect(400);

      expect(asError(response).error.code).toBe(
        ERROR_CODES.USER_NAME_NOT_ALLOWED,
      );
    });
  });

  describe('D. 내 정보 수정도 같은 문을 지난다', () => {
    let token: string;
    let userId: bigint;

    beforeAll(async () => {
      const signed = await signedFields(walletEditor);
      await signUp({
        ...body(EDITOR_LOGIN_ID, '이름검사', walletEditor.address),
        ...signed,
      }).expect(201);

      const user = await prisma.user.findUniqueOrThrow({
        where: { loginId: EDITOR_LOGIN_ID },
        select: { id: true },
      });
      userId = user.id;

      const login = await request(app.getHttpServer())
        .post('/api/v1/auth/log-in')
        .send({ loginId: EDITOR_LOGIN_ID, password: PASSWORD })
        .expect(200);

      token = (login.body as { data: { accessToken: string } }).data
        .accessToken;
    });

    it.each(['운영자', '씨발'])(
      '닉네임을 %s 로 바꾸려 하면 400 이다',
      async (nickname) => {
        const response = await request(app.getHttpServer())
          .patch(`/api/v1/users/${userId}`)
          .set('Authorization', `Bearer ${token}`)
          .send({ nickname })
          .expect(400);

        expect(asError(response).error.code).toBe(
          ERROR_CODES.USER_NAME_NOT_ALLOWED,
        );
      },
    );

    it('🔴 정상 닉네임은 그대로 바뀐다', async () => {
      await request(app.getHttpServer())
        .patch(`/api/v1/users/${userId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ nickname: '두산팬' })
        .expect(200);

      const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { nickname: true },
      });
      expect(user.nickname).toBe('두산팬');
    });
  });

  /*
    🔴 **오탐이 가장 비싼 실패다.** 이름 오탐은 "그 사람이 계정을 못 만드는 것" 이고,
    아이디는 가입 후 바꾸는 경로가 없어 배포해야 풀린다. 포함 검사였으면 `admiral` 이
    `admin` 에, `gmail` 이 `gm` 에 걸려 이 가입이 통째로 막혔다.
  */
  describe('E. 정상 이름은 끝까지 통과한다', () => {
    it(`${OK_LOGIN_ID} / 병살타 로 가입된다`, async () => {
      const signed = await signedFields(walletOk);

      await signUp({
        ...body(OK_LOGIN_ID, '병살타', walletOk.address),
        ...signed,
      }).expect(201);

      expect(await prisma.user.count({ where: { loginId: OK_LOGIN_ID } })).toBe(
        1,
      );
    });
  });

  /*
    **E 가 만든 계정에 기댄다.** 중복을 재려면 실제로 존재하는 이름이 있어야 하는데, 이
    파일이 이미 하나를 만들고 있어서 따로 심지 않는다 — 그래서 A 가 아니라 E 뒤에 있다.
  */
  describe('F. 이미 쓰는 이름은 DUPLICATED 다', () => {
    it.each([
      ['loginId', OK_LOGIN_ID],
      ['nickname', '병살타'],
    ])('%s = %s → DUPLICATED', async (field, value) => {
      const response = await availability(field, value).expect(200);

      expect(asAvailability(response)).toEqual({
        available: false,
        reason: 'DUPLICATED',
      });
    });
  });
});
