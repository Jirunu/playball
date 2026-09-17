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
 * 가입 시 약관·개인정보 동의 기록 (S15P21A503-722).
 *
 * ## 이 스펙이 지키는 것
 *
 * | | 무엇을 | 왜 |
 * |---|---|---|
 * | **A** | 동의 없이는 가입이 안 된다 | 동의를 안 받고 개인정보를 저장하는 상태를 막는다 |
 * | **B** | 구버전 동의는 400 이다 | FE 가 낡은 약관을 띄운 채 배포된 것을 그 자리에서 드러낸다 |
 * | **C** | 가입이 되면 동의 2행이 **함께** 남는다 | 중첩 create 가 같은 트랜잭션이라는 것 |
 * | **D** | 같은 항목·같은 버전은 두 번 못 쌓인다 | UNIQUE. 재동의는 **버전이 오를 때만** 새 줄이다 |
 * | **E** | 사용자를 지우면 동의도 지워진다 | `onDelete: Cascade`. 기본값(Restrict)이면 e2e 정리 코드가 FK 위반으로 깨진다 |
 *
 * ## 🔴 400 검사가 공허해지지 않게 하는 법
 *
 * 이 파일의 400 검사는 **동의 칸만 빼거나 틀리게** 하고 나머지는 전부 올바르게 보낸다.
 * 다른 칸까지 비우면 어느 이유로 400 인지 알 수 없어서, 동의 검증이 통째로 사라져도
 * 초록불이 유지된다. 그래서 `error.details` 의 **필드 이름까지** 확인한다.
 */
describe('가입 동의 기록 (S15P21A503-722)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;

  const PASSWORD = 'password1234!';

  /*
    지갑은 매 실행마다 새로 뽑는다 — `walletAddress` 가 UNIQUE 라 고정값이면 재실행이 충돌한다.

    🔴 **성공하는 가입마다 지갑이 달라야 한다.** 한 지갑을 돌려 쓰면 두 번째 가입이
    `WALLET_ALREADY_BOUND`(409) 로 떨어진다. 거절(400)되는 검사는 계정을 만들지 않으므로
    지갑을 소모하지 않아 하나를 공유해도 된다.
  */
  const walletRejected = Wallet.createRandom();
  const walletOk = Wallet.createRandom();
  const walletDup = Wallet.createRandom();
  const walletCascade = Wallet.createRandom();

  const LOGIN_IDS = [
    'e2e-consent-ok',
    'e2e-consent-none',
    'e2e-consent-stale',
    'e2e-consent-dup',
    'e2e-consent-cascade',
  ];

  /** 동의를 뺀 나머지 전부. 검사마다 여기에 동의 칸만 얹거나 뺀다. */
  function baseBody(loginId: string, address: string) {
    return {
      loginId,
      password: PASSWORD,
      nickname: `동의${loginId.slice(-6)}`,
      email: `${loginId}@example.com`,
      phone: '010-7222-0001',
      walletAddress: address,
    };
  }

  const CONSENTS = {
    agreedTermsVersion: CONSENT_VERSIONS.TERMS_OF_SERVICE,
    agreedPrivacyVersion: CONSENT_VERSIONS.PRIVACY_COLLECTION,
  } as const;

  /**
   * 논스를 발급받아 서명까지 붙인다 — 가입 API 를 실제 경로로 태운다.
   *
   * ⚠️ 파라미터를 `Wallet` 으로 적으면 안 된다. `Wallet.createRandom()` 이 돌려주는 것은
   * **`HDNodeWallet`** 이고 `Wallet` 의 하위 타입이 아니라 TS2345 가 난다. 여기서 필요한
   * 것은 주소와 서명 둘뿐이라 구조적으로만 요구한다.
   */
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

  function signUp(body: object) {
    return request(app.getHttpServer()).post('/api/v1/auth/sign-up').send(body);
  }

  function asError(response: { body: unknown }) {
    return response.body as {
      error: { code: string; details?: { field: string }[] };
    };
  }

  /** 400 이 **어느 칸 때문인지** 확인한다. 이것이 없으면 검사가 공허해진다. */
  function failedFields(response: { body: unknown }): string[] {
    return (asError(response).error.details ?? []).map(
      (detail) => detail.field,
    );
  }

  function readConsents(userId: bigint) {
    return prisma.userConsent.findMany({
      where: { userId },
      orderBy: { type: 'asc' },
      select: { type: true, version: true, agreedAt: true },
    });
  }

  async function readId(loginId: string): Promise<bigint> {
    const user = await prisma.user.findUniqueOrThrow({
      where: { loginId },
      select: { id: true },
    });
    return user.id;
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

  /**
   * 🔴 **사용자만 지운다.** 동의 행은 `onDelete: Cascade` 가 함께 지운다 — 여기서 동의를
   * 먼저 지워야 한다면 그건 Cascade 가 없다는 뜻이고, 검사 E 가 그것을 잡는다.
   */
  async function cleanUp(): Promise<void> {
    await prisma.user.deleteMany({ where: { loginId: { in: LOGIN_IDS } } });
  }

  describe('A. 동의 없이는 가입할 수 없다', () => {
    it.each([
      ['둘 다 없음', {}, ['agreedTermsVersion', 'agreedPrivacyVersion']],
      [
        '이용약관만 없음',
        { agreedPrivacyVersion: CONSENT_VERSIONS.PRIVACY_COLLECTION },
        ['agreedTermsVersion'],
      ],
      [
        '개인정보만 없음',
        { agreedTermsVersion: CONSENT_VERSIONS.TERMS_OF_SERVICE },
        ['agreedPrivacyVersion'],
      ],
    ])('🔴 %s → 400', async (_label, consents, expectedFields) => {
      const signed = await signedFields(walletRejected);

      const response = await signUp({
        ...baseBody('e2e-consent-none', walletRejected.address),
        ...consents,
        ...signed,
      }).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      // 400 의 이유가 동의 칸인지 확인한다 — 다른 칸 때문이면 이 검사는 거짓 초록이다.
      expect(failedFields(response).sort()).toEqual(expectedFields.sort());

      // 계정이 생기지 않았다는 것까지 본다. "400 을 받았다" 와 "안 만들어졌다" 는 다르다.
      expect(
        await prisma.user.findUnique({
          where: { loginId: 'e2e-consent-none' },
        }),
      ).toBeNull();
    });
  });

  describe('B. 구버전 동의는 받지 않는다', () => {
    /*
      FE 가 낡은 약관을 띄운 채 배포되면 사용자는 **지금 정본이 아닌 글**에 동의한 것이다.
      그것을 신버전 동의로 기록하면 되짚을 수 없는 거짓이 남는다 — 그 자리에서 터뜨린다.
    */
    it.each([
      ['이용약관이 구버전', { agreedTermsVersion: '2020-01-01' }],
      ['개인정보가 구버전', { agreedPrivacyVersion: '2020-01-01' }],
      ['버전 형식이 아님', { agreedTermsVersion: 'v1' }],
      ['빈 문자열', { agreedTermsVersion: '' }],
    ])('🔴 %s → 400', async (_label, override) => {
      const signed = await signedFields(walletRejected);

      const response = await signUp({
        ...baseBody('e2e-consent-stale', walletRejected.address),
        ...CONSENTS,
        ...override,
        ...signed,
      }).expect(400);

      expect(asError(response).error.code).toBe(ERROR_CODES.VALIDATION_FAILED);
      expect(failedFields(response)).toEqual(
        expect.arrayContaining(Object.keys(override)),
      );
    });
  });

  describe('C. 가입에 성공하면 동의가 함께 남는다', () => {
    it('동의 2행이 현재 버전으로 저장된다', async () => {
      const signed = await signedFields(walletOk);

      await signUp({
        ...baseBody('e2e-consent-ok', walletOk.address),
        ...CONSENTS,
        ...signed,
      }).expect(201);

      const consents = await readConsents(await readId('e2e-consent-ok'));

      // 정렬은 type 오름차순 — PRIVACY_COLLECTION 이 TERMS_OF_SERVICE 보다 앞이다.
      //
      // `agreedAt` 을 여기 섞지 않는다. `expect.any(Date)` 는 `any` 를 돌려줘
      // `no-unsafe-assignment` 에 걸리고, 무엇보다 시각은 아래에서 따로 본다.
      expect(consents.map(({ type, version }) => ({ type, version }))).toEqual([
        {
          type: 'PRIVACY_COLLECTION',
          version: CONSENT_VERSIONS.PRIVACY_COLLECTION,
        },
        {
          type: 'TERMS_OF_SERVICE',
          version: CONSENT_VERSIONS.TERMS_OF_SERVICE,
        },
      ]);

      for (const consent of consents) {
        expect(consent.agreedAt).toBeInstanceOf(Date);
      }
    });

    /*
      🔴 **`agreedAt` 을 DB 시계가 찍었는지** 본다. 애플리케이션이 채우면 서버 시각 오차가
      법적 의미를 가진 기록에 섞인다. 값이 있다는 것만으로는 부족해서 "가입 직전보다 뒤" 를
      함께 확인한다 — `@default(now())` 가 빠지면 이 검사가 잡는다.
    */
    it('agreedAt 이 가입 시점에 찍힌다', async () => {
      const user = await prisma.user.findUniqueOrThrow({
        where: { loginId: 'e2e-consent-ok' },
        select: { id: true, createdAt: true },
      });

      for (const consent of await readConsents(user.id)) {
        expect(consent.agreedAt.getTime()).toBeGreaterThanOrEqual(
          user.createdAt.getTime() - 1_000,
        );
      }
    });
  });

  describe('D. 같은 항목의 같은 버전은 두 번 쌓이지 않는다', () => {
    /*
      재동의는 **버전이 오를 때만** 새 줄이다. 같은 버전으로 줄이 쌓이면 "몇 번 동의했나"
      가 의미 없는 숫자가 되고, 동의 이력을 세는 코드가 전부 흔들린다.

      DTO 를 거치지 않고 Prisma 로 직접 넣는다 — 지키는 주체가 **DB 의 UNIQUE** 임을
      확인하는 것이 요점이라, 입구를 통과시키면 무엇이 막았는지 알 수 없다.
    */
    it('🔴 중복 INSERT 가 UNIQUE 에 걸린다', async () => {
      const signed = await signedFields(walletDup);

      await signUp({
        ...baseBody('e2e-consent-dup', walletDup.address),
        ...CONSENTS,
        ...signed,
      }).expect(201);

      const userId = await readId('e2e-consent-dup');

      await expect(
        prisma.userConsent.create({
          data: {
            userId,
            type: 'TERMS_OF_SERVICE',
            version: CONSENT_VERSIONS.TERMS_OF_SERVICE,
          },
        }),
      ).rejects.toMatchObject({ code: 'P2002' });
    });

    it('버전이 다르면 새 줄로 쌓인다 — 재동의 경로가 막히지 않는다', async () => {
      const userId = await readId('e2e-consent-dup');

      await prisma.userConsent.create({
        data: { userId, type: 'TERMS_OF_SERVICE', version: '2099-12-31' },
      });

      const terms = (await readConsents(userId)).filter(
        (consent) => consent.type === 'TERMS_OF_SERVICE',
      );

      expect(terms).toHaveLength(2);
    });
  });

  describe('E. 사용자를 지우면 동의도 함께 지워진다', () => {
    /*
      🔴 **이 검사가 없으면 다음 사람이 `onDelete: Cascade` 를 지운다.** 스키마에서 그
      한 줄이 사라지면 Prisma 기본값(Restrict)으로 돌아가고, 가입 API 를 태우는 e2e 의
      `prisma.user.deleteMany` 가 전부 FK 위반으로 깨진다 — 원인을 스키마에서 찾기까지
      한참 걸리는 종류의 실패다.
    */
    it('🔴 user.delete 가 동의 행을 데려간다 (Cascade)', async () => {
      const signed = await signedFields(walletCascade);

      await signUp({
        ...baseBody('e2e-consent-cascade', walletCascade.address),
        ...CONSENTS,
        ...signed,
      }).expect(201);

      const userId = await readId('e2e-consent-cascade');
      expect(await readConsents(userId)).toHaveLength(2);

      await prisma.user.delete({ where: { id: userId } });

      expect(await prisma.userConsent.count({ where: { userId } })).toBe(0);
    });
  });
});
