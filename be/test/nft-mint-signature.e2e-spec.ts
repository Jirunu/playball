import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { Wallet, type HDNodeWallet } from 'ethers';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { ERROR_CODES } from '../src/common/errors/codes';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { hashPassword } from '../src/modules/auth/password';
import {
  MINT_CARD_SIGNING_TYPES,
  buildMintCardDomain,
} from '../src/modules/nft/mint-card-signature';

/**
 * 민팅 서명 접수 (S15P21A503-761).
 *
 * ## 유닛으로는 확인할 수 없는 것
 *
 * `nft-mints.service.spec.ts` 가 서명 검증 자체는 진짜 지갑으로 이미 본다. 여기서 보는 것은
 * **유닛이 구조적으로 못 보는 것**이다.
 *
 * 1. **서버가 발급한 서명 문서로 실제로 서명이 되는가** — 도메인·타입을 서버가 조립해
 *    내려주고, 그것으로 서명한 값을 서버가 다시 검증한다. 한 바퀴가 닫히는지는 앱 전체를
 *    띄워야 보인다
 * 2. **전역 파이프가 잘못된 본문을 400 으로 막는가** — `deadline` 에 오프셋이 없는 경우
 * 3. **접수한 값이 실제로 컬럼에 들어갔는가** — 목은 저장을 하지 않는다
 * 4. **서명 덮어쓰기를 DB 가 막는가** — 두 번째 제출이 0행을 갱신해 409 가 된다
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 */

const PASSWORD = 'password1234!';
const CID = 'bafkreie2etestcidfornftmintsignaturespec';

/** 지갑을 매 실행 새로 뽑는다 — `walletAddress` 가 UNIQUE 다. */
const OWNER_WALLET = Wallet.createRandom();
const STRANGER_WALLET = Wallet.createRandom();

const OWNER = {
  loginId: 'e2e-nft-sig-owner',
  nickname: 'e2eNFT서명주인',
  email: 'e2e-nft-sig-owner@example.com',
  phone: '010-0000-0201',
};

type ErrorBody = { success: false; error: { code: string } };

describe('민팅 서명 접수 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let ownerId: bigint;
  let token: string;
  let chainId: number;
  let playerCardAddress: string | undefined;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    const config = app.get<ConfigService<Env, true>>(ConfigService);
    configureApp(app, config);
    await app.init();

    chainId = config.get('CHAIN_ID', { infer: true });
    playerCardAddress = config.get('CHAIN_PLAYER_CARD_ADDRESS', {
      infer: true,
    });

    prisma = app.get(PrismaService);
    await cleanUp();

    const created = await prisma.user.create({
      data: {
        loginId: OWNER.loginId,
        passwordHash: await hashPassword(PASSWORD),
        nickname: OWNER.nickname,
        walletAddress: OWNER_WALLET.address.toLowerCase(),
        email: OWNER.email,
        phone: OWNER.phone,
      },
      select: { id: true },
    });
    ownerId = created.id;

    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/log-in')
      .send({ loginId: OWNER.loginId, password: PASSWORD })
      .expect(200);
    token = (response.body as { data: { accessToken: string } }).data
      .accessToken;
  });

  afterAll(async () => {
    await cleanUp();
    await app.close();
  });

  async function cleanUp(): Promise<void> {
    await prisma.user.deleteMany({ where: { loginId: OWNER.loginId } });
  }

  /** 관문을 통과한 행을 직접 심는다 — 그 앞 단계(-758·-759)가 아직 없다. */
  async function seedAwaitingSignature(): Promise<bigint> {
    await prisma.nftMint.deleteMany({ where: { userId: ownerId } });

    const created = await prisma.nftMint.create({
      data: {
        userId: ownerId,
        status: 'MINTING',
        imageCid: CID,
        pinataFileId: 'e2e-file-id',
        spentMileage: 1000n,
      },
      select: { id: true },
    });
    return created.id;
  }

  /** 🔴 서버가 쓰는 것과 **같은 도메인·타입**으로 서명한다. 다르면 전부 거부된다. */
  async function sign(
    wallet: HDNodeWallet,
    deadline: Date,
    overrides: { cid?: string } = {},
  ) {
    const nonce = '987654321';
    return {
      nonce,
      deadline: deadline.toISOString(),
      signature: await wallet.signTypedData(
        buildMintCardDomain(chainId, playerCardAddress),
        MINT_CARD_SIGNING_TYPES,
        {
          owner: OWNER_WALLET.address,
          cid: overrides.cid ?? CID,
          nonce,
          deadline: Math.floor(deadline.getTime() / 1000),
        },
      ),
    };
  }

  function submit(mintId: bigint, body: object) {
    return request(app.getHttpServer())
      .post(
        `/api/v1/users/${ownerId.toString()}/nft-mints/${mintId.toString()}/signature`,
      )
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  function laterBy(minutes: number): Date {
    return new Date(Date.now() + minutes * 60_000);
  }

  it('서버가 내려준 문서로 서명하면 접수되고 컬럼에 들어간다 — 200', async () => {
    const mintId = await seedAwaitingSignature();
    const input = await sign(OWNER_WALLET, laterBy(10));

    await submit(mintId, input).expect(200);

    const row = await prisma.nftMint.findUniqueOrThrow({
      where: { id: mintId },
      select: {
        mintSignature: true,
        signatureNonce: true,
        signatureDeadline: true,
      },
    });
    expect(row.mintSignature).toBe(input.signature);
    expect(row.signatureNonce).toBe(input.nonce);
    expect(row.signatureDeadline?.toISOString()).toBe(input.deadline);
  });

  /**
   * 🔴 서명이 바뀌면 이미 서명된 `mintRawTx` 와 어긋난다. 조건이 `where` 에 실려 있어
   * 두 번째 제출이 0행을 갱신한다.
   */
  it('🔴 두 번째 제출은 409 다 — 서명은 덮어쓸 수 없다', async () => {
    const mintId = await seedAwaitingSignature();

    await submit(mintId, await sign(OWNER_WALLET, laterBy(10))).expect(200);

    const response = await submit(
      mintId,
      await sign(OWNER_WALLET, laterBy(11)),
    ).expect(409);
    expect((response.body as ErrorBody).error.code).toBe(
      ERROR_CODES.NFT_MINT_NOT_READY,
    );
  });

  it('마감이 지난 서명은 422 다', async () => {
    const mintId = await seedAwaitingSignature();

    const response = await submit(
      mintId,
      await sign(OWNER_WALLET, laterBy(-1)),
    ).expect(422);
    expect((response.body as ErrorBody).error.code).toBe(
      ERROR_CODES.NFT_MINT_SIGNATURE_EXPIRED,
    );
  });

  it('남의 지갑으로 만든 서명은 422 다', async () => {
    const mintId = await seedAwaitingSignature();

    const response = await submit(
      mintId,
      await sign(STRANGER_WALLET, laterBy(10)),
    ).expect(422);
    expect((response.body as ErrorBody).error.code).toBe(
      ERROR_CODES.NFT_MINT_SIGNATURE_INVALID,
    );
  });

  /**
   * 🔴 `cid` 는 **행에 적힌 값**으로 검증한다. 통과하면 사용자가 서명하지 않은 이미지가
   * 영구히 박힌다.
   */
  it('🔴 다른 cid 에 서명한 값은 422 다', async () => {
    const mintId = await seedAwaitingSignature();

    const response = await submit(
      mintId,
      await sign(OWNER_WALLET, laterBy(10), { cid: 'bafkreiotherimage' }),
    ).expect(422);
    expect((response.body as ErrorBody).error.code).toBe(
      ERROR_CODES.NFT_MINT_SIGNATURE_INVALID,
    );
  });

  it('deadline 에 UTC 오프셋이 없으면 400 이다', async () => {
    const mintId = await seedAwaitingSignature();
    const input = await sign(OWNER_WALLET, laterBy(10));

    const response = await submit(mintId, {
      ...input,
      deadline: '2026-09-18T08:30:00',
    }).expect(400);
    expect((response.body as ErrorBody).error.code).toBe(
      ERROR_CODES.VALIDATION_FAILED,
    );
  });

  it('요청 본문에 없는 키를 실으면 400 이다', async () => {
    const mintId = await seedAwaitingSignature();
    const input = await sign(OWNER_WALLET, laterBy(10));

    await submit(mintId, { ...input, owner: OWNER_WALLET.address }).expect(400);
  });

  it('관문을 지나지 않은 행이면 409 다', async () => {
    await prisma.nftMint.deleteMany({ where: { userId: ownerId } });
    const created = await prisma.nftMint.create({
      data: { userId: ownerId, status: 'DECIDING' },
      select: { id: true },
    });

    const response = await submit(
      created.id,
      await sign(OWNER_WALLET, laterBy(10)),
    ).expect(409);
    expect((response.body as ErrorBody).error.code).toBe(
      ERROR_CODES.NFT_MINT_NOT_READY,
    );
  });

  it('mintId 형식이 틀리면 400 이다', async () => {
    const input = await sign(OWNER_WALLET, laterBy(10));

    await request(app.getHttpServer())
      .post(`/api/v1/users/${ownerId.toString()}/nft-mints/abc/signature`)
      .set('Authorization', `Bearer ${token}`)
      .send(input)
      .expect(400);
  });
});
