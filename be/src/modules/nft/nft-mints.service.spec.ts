import { NFT_MINT_COST } from '@app/shared';
import { Wallet } from 'ethers';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { Prisma } from '../../generated/prisma/client';
import type { PinnedFile } from '../../clients/pinata/pinata.port';
import {
  MINT_CARD_SIGNING_TYPES,
  buildMintCardDomain,
} from './mint-card-signature';
import { NftMintsService } from './nft-mints.service';

/**
 * 발행 관문 (S15P21A503-760).
 *
 * ## 이 파일이 지키는 것
 *
 * 순서다 — **업로드는 트랜잭션 밖, 차감과 `imageCid` 기록은 트랜잭션 안, 실패하면 `unpin`.**
 * 그 순서가 어긋나면 되돌릴 수 없는 일이 되돌릴 수 있는 일보다 먼저 일어난다.
 *
 * 관문 자체(부분 유니크 인덱스)가 실제로 막는지는 **DB 가 판정하는 것**이라
 * `be/test/db-constraints.integration-spec.ts`(S15P21A503-715)가 이미 본다. 여기서는
 * **앱이 그 판정을 어떻게 다루는가**를 본다.
 */

const USER_ID = 42n;
const MINT_ID = 7n;
const IMAGE = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const PINNED: PinnedFile = { cid: 'bafy-test-cid', id: 'file-id-1' };

type MockPinata = { upload: jest.Mock; remove: jest.Mock };

function makePinata(): MockPinata {
  return {
    upload: jest.fn<Promise<PinnedFile>, [Uint8Array, string]>(() =>
      Promise.resolve(PINNED),
    ),
    remove: jest.fn<Promise<void>, [string]>(() => Promise.resolve()),
  };
}

/** 결정 대기 중인 정상 행. */
const DECIDING_ROW = {
  id: MINT_ID,
  userId: USER_ID,
  status: 'DECIDING',
  imageCid: null,
  generatedImage: IMAGE,
};

type TxMock = {
  user: { updateMany: jest.Mock };
  nftMint: { updateMany: jest.Mock };
};

/**
 * `$transaction(cb)` 를 실제로 실행해 콜백 안의 순서를 그대로 본다.
 * 콜백이 던지면 되감기 대신 **그 예외가 그대로 올라온다** — 실제 Prisma 와 같은 모양이다.
 */
function makePrisma(options: {
  row?: typeof DECIDING_ROW | null;
  alreadyPinned?: number;
  deductedCount?: number;
  movedCount?: number;
  gateError?: unknown;
}) {
  const tx: TxMock = {
    user: {
      updateMany: jest
        .fn()
        .mockResolvedValue({ count: options.deductedCount ?? 1 }),
    },
    nftMint: {
      updateMany: jest.fn(() => {
        // 관문이 던지는 경우를 재현한다. 던지는 값은 Prisma 예외라 Error 다.
        if (options.gateError instanceof Error) throw options.gateError;
        return Promise.resolve({ count: options.movedCount ?? 1 });
      }),
    },
  };

  return {
    tx,
    prisma: {
      nftMint: {
        findUnique: jest
          .fn()
          .mockResolvedValue(
            options.row === undefined ? DECIDING_ROW : options.row,
          ),
        count: jest.fn().mockResolvedValue(options.alreadyPinned ?? 0),
      },
      $transaction: jest.fn((cb: (t: TxMock) => Promise<unknown>) => cb(tx)),
    },
  };
}

/** 결정 시간. 조회가 `decideExpiresAt` 을 계산할 때만 쓴다. */
const DECIDE_MINUTES = 30;

/** 테스트가 쓰는 체인 ID. 서명 도메인에 들어가는 값이라 서명과 검증이 같아야 한다. */
const CHAIN_ID = 31337;

/** GPU 동시 상한. 운영 기본값(10)과 같게 둬야 계산이 헷갈리지 않는다. */
const MAX_INFLIGHT = 10;

/** 키별로 답하는 가짜 설정. 서명 검증이 도메인 값을 읽으므로 하나로 뭉갤 수 없다. */
const CONFIG = {
  get: (key: string): unknown => {
    if (key === 'NFT_DECIDE_MINUTES') return DECIDE_MINUTES;
    if (key === 'CHAIN_ID') return CHAIN_ID;
    if (key === 'RELAYER_EXPIRY_MARGIN_SECONDS') return 10;
    if (key === 'NFT_GENERATION_MAX_INFLIGHT') return MAX_INFLIGHT;
    // `CHAIN_PLAYER_CARD_ADDRESS` — mock 자리표시자를 쓰게 둔다.
    return undefined;
  },
} as never;

type MockGpu = { startGeneration: jest.Mock; getGeneration: jest.Mock };

/**
 * GPU 대역. **업로드 접수만 이것을 쓴다** — 원본 사진을 DB 에 두지 않기로 해서
 * 접수가 그 자리에서 GPU 를 부른다 (S15P21A503-759).
 */
function makeGpu(): MockGpu {
  return {
    startGeneration: jest.fn(() => Promise.resolve('job-1')),
    getGeneration: jest.fn(() => Promise.resolve({ status: 'PENDING' })),
  };
}

function makeService(
  prisma: ReturnType<typeof makePrisma>['prisma'],
  pinata: MockPinata,
  gpu: MockGpu = makeGpu(),
): NftMintsService {
  return new NftMintsService(prisma as never, pinata, gpu, CONFIG);
}

async function codeOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    if (error instanceof AppException) return error.code;
    throw error;
  }
  throw new Error('던지지 않았다 — 이 테스트의 전제가 깨졌다');
}

describe('NftMintsService.mint', () => {
  describe('정상 경로', () => {
    it('cid 와 파일 id 를 돌려준다', async () => {
      const { prisma } = makePrisma({});
      const pinata = makePinata();

      await expect(
        makeService(prisma, pinata).mint(USER_ID, MINT_ID),
      ).resolves.toEqual(PINNED);
    });

    it('🔴 차감을 판정과 한 문장으로 한다 — where 에 잔액 조건이 실린다', async () => {
      const { prisma, tx } = makePrisma({});
      await makeService(prisma, makePinata()).mint(USER_ID, MINT_ID);

      expect(tx.user.updateMany).toHaveBeenCalledWith({
        where: { id: USER_ID, mileageBalance: { gte: NFT_MINT_COST } },
        data: { mileageBalance: { decrement: NFT_MINT_COST } },
      });
    });

    it('🔴 차감액을 spentMileage 에 스냅샷으로 남긴다', async () => {
      const { prisma, tx } = makePrisma({});
      await makeService(prisma, makePinata()).mint(USER_ID, MINT_ID);

      const [[args]] = tx.nftMint.updateMany.mock.calls as [
        [{ data: { spentMileage: bigint; imageCid: string } }],
      ];
      expect(args.data.spentMileage).toBe(NFT_MINT_COST);
      expect(args.data.imageCid).toBe(PINNED.cid);
    });

    it('🔴 업로드는 트랜잭션 밖에서 끝난다', async () => {
      const { prisma } = makePrisma({});
      const pinata = makePinata();

      await makeService(prisma, pinata).mint(USER_ID, MINT_ID);

      // 업로드가 먼저 끝나야 트랜잭션이 시작된다. 순서가 뒤집히면 외부 HTTP 가
      // DB 커넥션을 수 MB 전송 시간만큼 잡는다.
      const uploadOrder = pinata.upload.mock.invocationCallOrder[0] ?? 0;
      const txOrder = prisma.$transaction.mock.invocationCallOrder[0] ?? 0;
      expect(uploadOrder).toBeLessThan(txOrder);
    });

    it('성공하면 unpin 하지 않는다', async () => {
      const { prisma } = makePrisma({});
      const pinata = makePinata();

      await makeService(prisma, pinata).mint(USER_ID, MINT_ID);

      expect(pinata.remove).not.toHaveBeenCalled();
    });
  });

  describe('선검사 — 업로드를 헛되게 하지 않는다', () => {
    it('행이 없으면 404 이고 업로드하지 않는다', async () => {
      const { prisma } = makePrisma({ row: null });
      const pinata = makePinata();

      expect(
        await codeOf(() => makeService(prisma, pinata).mint(USER_ID, MINT_ID)),
      ).toBe(ERROR_CODES.NOT_FOUND);
      expect(pinata.upload).not.toHaveBeenCalled();
    });

    it('🔴 남의 행은 없는 것과 같은 404 다 — 존재 여부를 흘리지 않는다', async () => {
      const { prisma } = makePrisma({
        row: { ...DECIDING_ROW, userId: 999n },
      });

      expect(
        await codeOf(() =>
          makeService(prisma, makePinata()).mint(USER_ID, MINT_ID),
        ),
      ).toBe(ERROR_CODES.NOT_FOUND);
    });

    it('결정 대기 상태가 아니면 409 이고 업로드하지 않는다', async () => {
      const { prisma } = makePrisma({
        row: { ...DECIDING_ROW, status: 'MINTING' },
      });
      const pinata = makePinata();

      expect(
        await codeOf(() => makeService(prisma, pinata).mint(USER_ID, MINT_ID)),
      ).toBe(ERROR_CODES.NFT_MINT_NOT_READY);
      expect(pinata.upload).not.toHaveBeenCalled();
    });

    it('이미 핀된 행이 있으면 409 이고 업로드하지 않는다', async () => {
      const { prisma } = makePrisma({ alreadyPinned: 1 });
      const pinata = makePinata();

      expect(
        await codeOf(() => makeService(prisma, pinata).mint(USER_ID, MINT_ID)),
      ).toBe(ERROR_CODES.NFT_ALREADY_MINTED);
      expect(pinata.upload).not.toHaveBeenCalled();
    });
  });

  describe('🔴 관문 실패 — 올린 것을 되돌린다', () => {
    it('잔액이 부족하면 422 이고 방금 올린 파일을 지운다', async () => {
      const { prisma } = makePrisma({ deductedCount: 0 });
      const pinata = makePinata();

      expect(
        await codeOf(() => makeService(prisma, pinata).mint(USER_ID, MINT_ID)),
      ).toBe(ERROR_CODES.NFT_MINT_INSUFFICIENT_MILEAGE);
      expect(pinata.remove).toHaveBeenCalledWith(PINNED.id);
    });

    /**
     * 선검사를 지나온 뒤에 관문에서 유니크가 터졌다는 것은 **그 사이 같은 사용자의 다른
     * 요청이 먼저 통과했다**는 뜻이다. 동시 요청 둘 중 하나만 통과하는 지점이다.
     */
    it('유니크 위반(P2002)은 409 로 바꾸고 파일을 지운다', async () => {
      const { prisma } = makePrisma({
        gateError: new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      });
      const pinata = makePinata();

      expect(
        await codeOf(() => makeService(prisma, pinata).mint(USER_ID, MINT_ID)),
      ).toBe(ERROR_CODES.NFT_ALREADY_MINTED);
      expect(pinata.remove).toHaveBeenCalledWith(PINNED.id);
    });

    it('상태가 그 사이 바뀌어 0행이 갱신되면 409 이고 파일을 지운다', async () => {
      const { prisma } = makePrisma({ movedCount: 0 });
      const pinata = makePinata();

      expect(
        await codeOf(() => makeService(prisma, pinata).mint(USER_ID, MINT_ID)),
      ).toBe(ERROR_CODES.NFT_MINT_NOT_READY);
      expect(pinata.remove).toHaveBeenCalledWith(PINNED.id);
    });

    /**
     * 🔴 정리 실패가 원래 오류를 덮으면 안 된다. 사용자가 받아야 할 것은 *"왜 발행이
     * 실패했나"* 이지 *"정리에 실패했다"* 가 아니다.
     */
    it('🔴 unpin 이 실패해도 원래 오류가 그대로 올라온다', async () => {
      const { prisma } = makePrisma({ deductedCount: 0 });
      const pinata = makePinata();
      pinata.remove.mockRejectedValue(new Error('pinata down'));

      expect(
        await codeOf(() => makeService(prisma, pinata).mint(USER_ID, MINT_ID)),
      ).toBe(ERROR_CODES.NFT_MINT_INSUFFICIENT_MILEAGE);
    });
  });
});

/**
 * 조회 (S15P21A503-764).
 *
 * ## 이 블록이 지키는 것
 *
 * 둘이다. **어느 행이 "현재" 인가** 하는 우선순위와, **`Bytes` 컬럼이 응답에 실리지 않는
 * 것.** 뒤엣것은 화면이 이 API 를 폴링하기 때문에 한 번이 아니라 수 초마다 새는 문제다.
 */

const CREATED_AT = new Date('2026-09-18T07:35:00.000Z');

/** `STATUS_SELECT` 가 읽는 칸만 담은 행. */
function row(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: MINT_ID,
    status: 'DECIDING',
    imageCid: null,
    tokenId: null,
    txHash: null,
    createdAt: CREATED_AT,
    ...overrides,
  };
}

/**
 * `findFirst` 를 호출 순서대로 답하게 만든다.
 *
 * 세 번의 호출이 각각 §우선순위 ①②③ 이다 — 앞에서 값을 주면 뒤는 불리지 않아야 한다.
 */
function makeReadPrisma(answers: Array<ReturnType<typeof row> | null>) {
  const findFirst = jest.fn();
  for (const answer of answers) findFirst.mockResolvedValueOnce(answer);
  findFirst.mockResolvedValue(null);

  return { findFirst, prisma: { nftMint: { findFirst } } };
}

describe('NftMintsService.findStatus', () => {
  it('발행 이력이 없으면 status 가 null 이다 — "없음" 은 상태값이 아니다', async () => {
    const { prisma } = makeReadPrisma([null, null, null]);

    await expect(
      makeService(prisma as never, makePinata()).findStatus(USER_ID),
    ).resolves.toEqual({
      mintId: null,
      status: null,
      imageCid: null,
      tokenId: null,
      txHash: null,
      decideExpiresAt: null,
      createdAt: null,
    });
  });

  /**
   * 🔴 되돌릴 수 없는 구간에 들어간 발행이 있으면 그것이 언제나 "현재" 다.
   * 그 사용자는 이미 마일리지를 냈고 재발행이 잠겨 있다.
   */
  it('🔴 핀된 행이 있으면 그것을 돌려주고 뒤를 묻지 않는다', async () => {
    const pinned = row({ status: 'MINTING', imageCid: 'bafy-x' });
    const { prisma, findFirst } = makeReadPrisma([pinned]);

    const result = await makeService(prisma as never, makePinata()).findStatus(
      USER_ID,
    );

    expect(result.imageCid).toBe('bafy-x');
    expect(findFirst).toHaveBeenCalledTimes(1);
  });

  it('핀된 행이 없으면 진행 중인 행을 돌려준다', async () => {
    const { prisma, findFirst } = makeReadPrisma([null, row()]);

    const result = await makeService(prisma as never, makePinata()).findStatus(
      USER_ID,
    );

    expect(result.status).toBe('DECIDING');
    expect(findFirst).toHaveBeenCalledTimes(2);
  });

  it('진행 중인 행도 없으면 가장 최근 이력을 돌려준다', async () => {
    const { prisma } = makeReadPrisma([null, null, row({ status: 'EXPIRED' })]);

    const result = await makeService(prisma as never, makePinata()).findStatus(
      USER_ID,
    );

    expect(result.status).toBe('EXPIRED');
  });

  /**
   * 🔴 `select` 가 빠지면 Prisma 가 모든 컬럼을 가져온다. 화면이 이 API 를 폴링하므로
   * 수 MB 짜리 이미지가 수 초마다 실려 나간다.
   */
  it('🔴 Bytes 컬럼을 select 하지 않는다', async () => {
    const { prisma, findFirst } = makeReadPrisma([row()]);
    await makeService(prisma as never, makePinata()).findStatus(USER_ID);

    const [[args]] = findFirst.mock.calls as [
      [{ select: Record<string, unknown> }],
    ];
    expect(args.select).not.toHaveProperty('generatedImage');
    expect(args.select).not.toHaveProperty('sourceImage');
  });

  it('결정 대기면 만료 시각을 함께 준다 — 남은 초가 아니다', async () => {
    const { prisma } = makeReadPrisma([null, row()]);

    const result = await makeService(prisma as never, makePinata()).findStatus(
      USER_ID,
    );

    expect(result.decideExpiresAt).toBe('2026-09-18T08:05:00.000Z');
  });

  it('결정 대기가 아니면 만료 시각이 null 이다', async () => {
    const { prisma } = makeReadPrisma([
      row({ status: 'MINTING', imageCid: 'c' }),
    ]);

    const result = await makeService(prisma as never, makePinata()).findStatus(
      USER_ID,
    );

    expect(result.decideExpiresAt).toBeNull();
  });

  it('BigInt 를 문자열로 내린다 — uint256 이 정밀도를 잃지 않는다', async () => {
    const { prisma } = makeReadPrisma([
      row({ status: 'MINTED', imageCid: 'c', tokenId: 9007199254740993n }),
    ]);

    const result = await makeService(prisma as never, makePinata()).findStatus(
      USER_ID,
    );

    expect(result.mintId).toBe('7');
    expect(result.tokenId).toBe('9007199254740993');
  });
});

describe('NftMintsService.loadGeneratedImage', () => {
  function makeImagePrisma(value: unknown) {
    return {
      nftMint: { findUnique: jest.fn().mockResolvedValue(value) },
    };
  }

  it('생성 결과를 data URI 로 돌려준다', async () => {
    const prisma = makeImagePrisma({ userId: USER_ID, generatedImage: IMAGE });

    await expect(
      makeService(prisma as never, makePinata()).loadGeneratedImage(
        USER_ID,
        MINT_ID,
      ),
    ).resolves.toEqual({
      image: `data:image/png;base64,${Buffer.from(IMAGE).toString('base64')}`,
    });
  });

  /**
   * 🔴 셋을 가르면 남의 발행이 어느 단계인지가 응답 코드로 새어 나간다.
   */
  it.each([
    ['행이 없다', null],
    ['남의 행이다', { userId: 99n, generatedImage: IMAGE }],
    ['이미 비워졌다', { userId: USER_ID, generatedImage: null }],
  ])('🔴 %s — 전부 같은 404 다', async (_label, value) => {
    const prisma = makeImagePrisma(value);

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).loadGeneratedImage(
          USER_ID,
          MINT_ID,
        ),
      ),
    ).toBe(ERROR_CODES.NOT_FOUND);
  });

  it('🔴 원본 사진(sourceImage)을 select 하지 않는다', async () => {
    const prisma = makeImagePrisma({ userId: USER_ID, generatedImage: IMAGE });
    await makeService(prisma as never, makePinata()).loadGeneratedImage(
      USER_ID,
      MINT_ID,
    );

    const [[args]] = prisma.nftMint.findUnique.mock.calls as [
      [{ select: Record<string, unknown> }],
    ];
    expect(args.select).not.toHaveProperty('sourceImage');
  });
});

/**
 * 생성 결과 폐기 (S15P21A503-852).
 *
 * ## 이 블록이 지키는 것
 *
 * **`DECIDING` 밖으로 손이 나가지 않는 것**이다. `MINTING` 이후는 마일리지가 빠지고 IPFS 에
 * 올라간 뒤라, 한 건이라도 닿으면 사용자는 비용은 냈는데 NFT 도 없고 되돌릴 근거도 잃는다.
 * 그래서 *"거절했다"* 로 끝내지 않고 **`updateMany` 가 아예 불리지 않았음**까지 본다.
 *
 * ⚠️ **"폐기 뒤 재업로드가 열린다" 는 여기서 볼 수 없다.** 그것을 막고 있는 것은 서비스가
 * 아니라 부분 유니크 인덱스이고 목 Prisma 는 인덱스를 모른다 —
 * `be/test/nft-mint-discard.e2e-spec.ts` 가 실 DB 로 본다.
 */
describe('NftMintsService.discard', () => {
  function makeDiscardPrisma(row: unknown, count = 1) {
    const updateMany = jest.fn().mockResolvedValue({ count });

    return {
      updateMany,
      prisma: {
        nftMint: { findUnique: jest.fn().mockResolvedValue(row), updateMany },
      },
    };
  }

  it('결정 대기 행의 이미지를 비우고 EXPIRED 로 내린다', async () => {
    const { prisma, updateMany } = makeDiscardPrisma({
      userId: USER_ID,
      status: 'DECIDING',
    });

    await expect(
      makeService(prisma as never, makePinata()).discard(USER_ID, MINT_ID),
    ).resolves.toBeUndefined();

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { generatedImage: null, status: 'EXPIRED' },
      }),
    );
  });

  /**
   * 🔴 `status` 만으로도 걸러지지만 `imageCid` 를 함께 싣는다. 두 값이 어긋난 행이
   * 생기더라도 **핀된 것은 절대 건드리지 않는다** — 만료 배치와 같은 이중 방어다.
   */
  it('🔴 갱신 조건에 status 와 imageCid 를 모두 싣는다', async () => {
    const { prisma, updateMany } = makeDiscardPrisma({
      userId: USER_ID,
      status: 'DECIDING',
    });

    await makeService(prisma as never, makePinata()).discard(USER_ID, MINT_ID);

    const [[args]] = updateMany.mock.calls as [
      [{ where: Record<string, unknown> }],
    ];
    expect(args.where).toMatchObject({
      id: MINT_ID,
      userId: USER_ID,
      status: 'DECIDING',
      imageCid: null,
    });
  });

  it('🔴 수 MB 짜리 generatedImage 를 select 하지 않는다', async () => {
    const { prisma } = makeDiscardPrisma({
      userId: USER_ID,
      status: 'DECIDING',
    });

    await makeService(prisma as never, makePinata()).discard(USER_ID, MINT_ID);

    const [[args]] = prisma.nftMint.findUnique.mock.calls as [
      [{ select: Record<string, unknown> }],
    ];
    expect(args.select).not.toHaveProperty('generatedImage');
  });

  it.each([
    ['행이 없다', null],
    ['남의 행이다', { userId: 99n, status: 'DECIDING' }],
  ])('%s — 같은 404 다', async (_label, row) => {
    const { prisma, updateMany } = makeDiscardPrisma(row);

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).discard(USER_ID, MINT_ID),
      ),
    ).toBe(ERROR_CODES.NOT_FOUND);
    expect(updateMany).not.toHaveBeenCalled();
  });

  /**
   * 🔴 이 네 줄이 이 파일에서 가장 중요하다. `MINTING`·`MINTED` 에 손이 닿으면 되돌릴 수
   * 없는 구간을 지우는 것이다.
   */
  it.each([
    ['🔴 MINTING', 'MINTING'],
    ['🔴 MINTED', 'MINTED'],
    ['이미 폐기됐다', 'EXPIRED'],
    ['생성 중이다', 'GENERATING'],
    ['실패했다', 'FAILED'],
  ])('%s — 409 이고 갱신을 시도조차 하지 않는다', async (_label, status) => {
    const { prisma, updateMany } = makeDiscardPrisma({
      userId: USER_ID,
      status,
    });

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).discard(USER_ID, MINT_ID),
      ),
    ).toBe(ERROR_CODES.NFT_MINT_NOT_READY);
    expect(updateMany).not.toHaveBeenCalled();
  });

  /**
   * 선검사와 갱신 사이에 만료 배치나 중복 요청이 끼어든 경우다. 조건이 안 맞아 0행이고,
   * 그때 선검사가 통과했다는 이유로 204 를 내면 **바꾸지 않은 것을 바꿨다고 답하게 된다.**
   */
  it('선검사 뒤 상태가 바뀌어 0행이면 409 다', async () => {
    const { prisma } = makeDiscardPrisma(
      { userId: USER_ID, status: 'DECIDING' },
      0,
    );

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).discard(USER_ID, MINT_ID),
      ),
    ).toBe(ERROR_CODES.NFT_MINT_NOT_READY);
  });
});

/**
 * 서명 접수 (S15P21A503-761).
 *
 * ## 이 블록이 지키는 것
 *
 * **무엇에 서명했는지를 서버가 정한다**는 것이다. `owner` 와 `cid` 를 클라이언트가 보낸
 * 값으로 쓰면 검증이 *"당신이 보낸 것에 서명했나"* 가 되어 아무것도 막지 못한다.
 *
 * 서명은 진짜 지갑으로 만든다 — 목으로 만들면 `verifyTypedData` 가 하는 일을 검사하지
 * 못하고, 그 계산이 컨트랙트가 하는 것과 같은지가 이 티켓의 요점이다.
 */

const SIGNER = Wallet.createRandom();
const PINNED_CID = 'bafkreitestcid';

/** 서명 접수가 읽는 칸. 리터럴 타입으로 굳지 않게 명시한다 — 검사마다 값을 바꿔 덮는다. */
type SignatureRow = {
  userId: bigint;
  status: string;
  imageCid: string | null;
  mintSignature: string | null;
};

/** 관문을 통과해 서명을 기다리는 행. */
const AWAITING_SIGNATURE: SignatureRow = {
  userId: USER_ID,
  status: 'MINTING',
  imageCid: PINNED_CID,
  mintSignature: null,
};

/** 실제 지갑으로 `MintCard` 에 서명한다. 도메인은 서비스가 쓰는 것과 같아야 한다. */
async function sign(deadline: Date, overrides: Partial<{ cid: string }> = {}) {
  const domain = buildMintCardDomain(CHAIN_ID, undefined);
  const nonce = '1234567890';
  const message = {
    owner: SIGNER.address,
    cid: overrides.cid ?? PINNED_CID,
    nonce,
    deadline: Math.floor(deadline.getTime() / 1000),
  };

  return {
    nonce,
    deadline: deadline.toISOString(),
    signature: await SIGNER.signTypedData(
      domain,
      MINT_CARD_SIGNING_TYPES,
      message,
    ),
  };
}

function makeSignaturePrisma(row: SignatureRow | null, movedCount = 1) {
  const updateMany = jest.fn().mockResolvedValue({ count: movedCount });

  return {
    updateMany,
    prisma: {
      nftMint: {
        findUnique: jest.fn().mockResolvedValue(row),
        updateMany,
        // 접수 뒤 `findStatus` 가 도는 자리. 이 블록의 관심사가 아니라 빈 값으로 둔다.
        findFirst: jest.fn().mockResolvedValue(null),
      },
      user: {
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ walletAddress: SIGNER.address.toLowerCase() }),
      },
    },
  };
}

function laterBy(minutes: number): Date {
  return new Date(Date.now() + minutes * 60_000);
}

describe('NftMintsService.submitSignature', () => {
  it('본인 서명이면 세 칸을 기록한다', async () => {
    const { prisma, updateMany } = makeSignaturePrisma(AWAITING_SIGNATURE);
    const input = await sign(laterBy(10));

    await makeService(prisma as never, makePinata()).submitSignature(
      USER_ID,
      MINT_ID,
      input,
    );

    const [[args]] = updateMany.mock.calls as [
      [{ data: Record<string, unknown> }],
    ];
    expect(args.data).toMatchObject({
      mintSignature: input.signature,
      signatureNonce: input.nonce,
    });
  });

  /**
   * 🔴 조건이 빠지면 동시 제출 둘이 모두 통과해 뒤엣것이 앞엣것을 덮는다. 서명이 바뀌면
   * 이미 서명된 `mintRawTx` 와 어긋난다.
   */
  it('🔴 경합을 DB 에 맡긴다 — where 에 mintSignature: null 이 실린다', async () => {
    const { prisma, updateMany } = makeSignaturePrisma(AWAITING_SIGNATURE);

    await makeService(prisma as never, makePinata()).submitSignature(
      USER_ID,
      MINT_ID,
      await sign(laterBy(10)),
    );

    const [[args]] = updateMany.mock.calls as [
      [{ where: Record<string, unknown> }],
    ];
    expect(args.where).toMatchObject({ mintSignature: null });
  });

  it('행이 없거나 남의 행이면 404 다', async () => {
    const input = await sign(laterBy(10));

    for (const row of [null, { ...AWAITING_SIGNATURE, userId: 999n }] as (
      typeof AWAITING_SIGNATURE | null
    )[]) {
      const { prisma } = makeSignaturePrisma(row);
      expect(
        await codeOf(() =>
          makeService(prisma as never, makePinata()).submitSignature(
            USER_ID,
            MINT_ID,
            input,
          ),
        ),
      ).toBe(ERROR_CODES.NOT_FOUND);
    }
  });

  it.each<[string, Partial<SignatureRow>]>([
    ['관문 전이다', { status: 'DECIDING', imageCid: null }],
    ['이미 서명이 있다', { mintSignature: '0xdead' }],
  ])('%s → 409', async (_label, overrides) => {
    const { prisma } = makeSignaturePrisma({
      ...AWAITING_SIGNATURE,
      ...overrides,
    });
    const input = await sign(laterBy(10));

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).submitSignature(
          USER_ID,
          MINT_ID,
          input,
        ),
      ),
    ).toBe(ERROR_CODES.NFT_MINT_NOT_READY);
  });

  it('0행이 갱신되면 409 다 — 그 사이 누가 먼저 제출했다', async () => {
    const { prisma } = makeSignaturePrisma(AWAITING_SIGNATURE, 0);
    const input = await sign(laterBy(10));

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).submitSignature(
          USER_ID,
          MINT_ID,
          input,
        ),
      ),
    ).toBe(ERROR_CODES.NFT_MINT_NOT_READY);
  });

  /**
   * 마감이 아직 안 지났어도 **전송 전에 지날 여유**까지 본다. 통과시키면 릴레이어가 가스를
   * 태운 뒤 컨트랙트의 `SignatureExpired` 로 되돌아온다.
   */
  it.each([
    ['이미 지났다', -1],
    ['여유 안에 든다', 0],
  ])('마감이 %s → 422', async (_label, minutes) => {
    const { prisma } = makeSignaturePrisma(AWAITING_SIGNATURE);
    const input = await sign(laterBy(minutes));

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).submitSignature(
          USER_ID,
          MINT_ID,
          input,
        ),
      ),
    ).toBe(ERROR_CODES.NFT_MINT_SIGNATURE_EXPIRED);
  });

  /**
   * 🔴 `cid` 는 **행에 적힌 값**으로 검증한다. 다른 이미지에 서명한 값을 보내면 복원 주소가
   * 달라져 거절돼야 한다 — 통과하면 사용자가 서명하지 않은 이미지가 영구히 박힌다.
   */
  it('🔴 다른 cid 에 서명한 값은 422 다', async () => {
    const { prisma } = makeSignaturePrisma(AWAITING_SIGNATURE);
    const input = await sign(laterBy(10), { cid: 'bafkreiotherimage' });

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).submitSignature(
          USER_ID,
          MINT_ID,
          input,
        ),
      ),
    ).toBe(ERROR_CODES.NFT_MINT_SIGNATURE_INVALID);
  });

  it('남의 지갑으로 만든 서명은 422 다', async () => {
    const { prisma } = makeSignaturePrisma(AWAITING_SIGNATURE);
    const stranger = Wallet.createRandom();
    const deadline = laterBy(10);
    const signature = await stranger.signTypedData(
      buildMintCardDomain(CHAIN_ID, undefined),
      MINT_CARD_SIGNING_TYPES,
      {
        owner: SIGNER.address,
        cid: PINNED_CID,
        nonce: '1234567890',
        deadline: Math.floor(deadline.getTime() / 1000),
      },
    );

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).submitSignature(
          USER_ID,
          MINT_ID,
          { nonce: '1234567890', deadline: deadline.toISOString(), signature },
        ),
      ),
    ).toBe(ERROR_CODES.NFT_MINT_SIGNATURE_INVALID);
  });

  it('형식이 깨진 서명은 500 이 아니라 422 다', async () => {
    const { prisma } = makeSignaturePrisma(AWAITING_SIGNATURE);

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).submitSignature(
          USER_ID,
          MINT_ID,
          {
            nonce: '1234567890',
            deadline: laterBy(10).toISOString(),
            signature: `0x${'00'.repeat(65)}`,
          },
        ),
      ),
    ).toBe(ERROR_CODES.NFT_MINT_SIGNATURE_INVALID);
  });
});

/**
 * 되돌리기 (S15P21A503-762).
 *
 * ## 이 블록이 지키는 것
 *
 * **환불이 일어나는 조건과 일어나지 않는 조건.** `imageCid` 를 비우는 것이 1인 1민팅 잠금을
 * 푸는 일이라, 조건 하나가 느슨해지면 이중 민팅이 된다.
 */

const SPENT = 1234n;

/** 되돌릴 수 있는 행. `spentMileage` 를 상수와 다르게 둬 **스냅샷을 쓰는지** 본다. */
const REVERTABLE: {
  userId: bigint;
  spentMileage: bigint | null;
  pinataFileId: string | null;
  imageCid: string | null;
  status: string;
} = {
  userId: USER_ID,
  spentMileage: SPENT,
  pinataFileId: 'file-id-1',
  imageCid: 'bafkreirevertme',
  status: 'MINTING',
};

function makeRevertPrisma(
  row: Partial<typeof REVERTABLE> | null,
  movedCount = 1,
) {
  const nftUpdateMany = jest.fn().mockResolvedValue({ count: movedCount });
  const userUpdate = jest.fn().mockResolvedValue({});
  // 프로필 사진 정리 (S15P21A503-832). `update` 와 **다른 목이다** — 환급과 정리가
  // 섞이면 "환불하지 않는다" 검사가 정리 호출만으로도 통과해 버린다.
  const userUpdateMany = jest.fn().mockResolvedValue({ count: 0 });
  const tx = {
    nftMint: { updateMany: nftUpdateMany },
    user: { update: userUpdate, updateMany: userUpdateMany },
  };

  return {
    nftUpdateMany,
    userUpdate,
    userUpdateMany,
    prisma: {
      nftMint: {
        findUnique: jest
          .fn()
          .mockResolvedValue(row === null ? null : { ...REVERTABLE, ...row }),
      },
      $transaction: jest.fn((cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
    },
  };
}

describe('NftMintsService.revert', () => {
  it('상태를 FAILED 로 내리고 관문을 풀고 이미지를 비운다', async () => {
    const { prisma, nftUpdateMany } = makeRevertPrisma({});

    await expect(
      makeService(prisma as never, makePinata()).revert(MINT_ID),
    ).resolves.toBe(true);

    const [[args]] = nftUpdateMany.mock.calls as [
      [{ data: Record<string, unknown> }],
    ];
    expect(args.data).toEqual({
      status: 'FAILED',
      imageCid: null,
      pinataFileId: null,
      generatedImage: null,
    });
  });

  /**
   * 🔴 비용 상수를 나중에 바꿔도 과거 차감액이 왜곡되지 않아야 한다. `spentMileage` 컬럼이
   * 있는 이유가 이것이다 (ADR-0016 §결정 1).
   */
  it('🔴 상수가 아니라 행의 스냅샷을 환급한다', async () => {
    const { prisma, userUpdate } = makeRevertPrisma({});

    await makeService(prisma as never, makePinata()).revert(MINT_ID);

    expect(userUpdate).toHaveBeenCalledWith({
      where: { id: USER_ID },
      data: { mileageBalance: { increment: SPENT } },
    });
    expect(SPENT).not.toBe(NFT_MINT_COST);
  });

  /**
   * 🔴 조건이 안 맞으면 0행이고, 그때 환불도 일어나면 안 된다. 이것이 이중 환불을 막는
   * 유일한 장치다.
   */
  it('🔴 0행이 갱신되면 환불하지 않는다', async () => {
    const { prisma, userUpdate } = makeRevertPrisma({}, 0);

    await expect(
      makeService(prisma as never, makePinata()).revert(MINT_ID),
    ).resolves.toBe(false);
    expect(userUpdate).not.toHaveBeenCalled();
  });

  it('MINTING 이 아닌 행은 건드리지 않는다', async () => {
    const { prisma, nftUpdateMany } = makeRevertPrisma({ status: 'MINTED' });

    await expect(
      makeService(prisma as never, makePinata()).revert(MINT_ID),
    ).resolves.toBe(false);
    expect(nftUpdateMany).not.toHaveBeenCalled();
  });

  it('행이 없으면 건드리지 않는다', async () => {
    const { prisma, nftUpdateMany } = makeRevertPrisma(null);

    await expect(
      makeService(prisma as never, makePinata()).revert(MINT_ID),
    ).resolves.toBe(false);
    expect(nftUpdateMany).not.toHaveBeenCalled();
  });

  /**
   * 관문이 `spentMileage` 와 `imageCid` 를 함께 쓰므로 만들어질 수 없는 행이다. 그래도
   * **0 으로 치환하지 않는다** — 조용히 넘어가면 원인을 영영 모른다.
   */
  it('환불액이 비어 있으면 되돌리지 않는다', async () => {
    const { prisma, nftUpdateMany } = makeRevertPrisma({ spentMileage: null });

    await expect(
      makeService(prisma as never, makePinata()).revert(MINT_ID),
    ).resolves.toBe(false);
    expect(nftUpdateMany).not.toHaveBeenCalled();
  });

  it('requireUnsigned 면 where 에 mintSignature: null 을 싣는다', async () => {
    const { prisma, nftUpdateMany } = makeRevertPrisma({});

    await makeService(prisma as never, makePinata()).revert(MINT_ID, {
      requireUnsigned: true,
    });

    const [[args]] = nftUpdateMany.mock.calls as [
      [{ where: Record<string, unknown> }],
    ];
    expect(args.where).toMatchObject({ mintSignature: null });
  });

  it('기본값이면 mintSignature 조건을 싣지 않는다', async () => {
    const { prisma, nftUpdateMany } = makeRevertPrisma({});

    await makeService(prisma as never, makePinata()).revert(MINT_ID);

    const [[args]] = nftUpdateMany.mock.calls as [
      [{ where: Record<string, unknown> }],
    ];
    expect(args.where).not.toHaveProperty('mintSignature');
  });

  /**
   * 🔴 `pinataFileId` 를 트랜잭션 안에서 비우므로, 그 전에 읽어 두지 않으면 삭제할 인자를
   * 잃는다 — CID 로는 Pinata 파일을 지울 수 없다.
   */
  it('🔴 비우기 전에 읽어 둔 파일 id 로 핀을 뗀다', async () => {
    const { prisma } = makeRevertPrisma({});
    const pinata = makePinata();

    await makeService(prisma as never, pinata).revert(MINT_ID);

    expect(pinata.remove).toHaveBeenCalledWith('file-id-1');
  });

  it('unpin 이 실패해도 되돌리기는 성립한다 — best-effort 다', async () => {
    const { prisma } = makeRevertPrisma({});
    const pinata = makePinata();
    pinata.remove.mockRejectedValue(new Error('pinata down'));

    await expect(
      makeService(prisma as never, pinata).revert(MINT_ID),
    ).resolves.toBe(true);
  });

  it('되돌리지 못했으면 핀을 떼지 않는다', async () => {
    const { prisma } = makeRevertPrisma({}, 0);
    const pinata = makePinata();

    await makeService(prisma as never, pinata).revert(MINT_ID);

    expect(pinata.remove).not.toHaveBeenCalled();
  });

  /**
   * 되돌린 카드를 프로필 사진으로 걸어 둔 상태였다면 함께 내린다 (S15P21A503-832).
   *
   * 🔴 **`where` 의 `profileImageCid` 가 요점이다.** 빠지면 이 코드가 *"환불이 일어나면
   * 프로필을 무조건 지운다"* 가 되어, 다른 카드를 걸어 둔 사용자의 설정을 날린다.
   *
   * ⚠️ 그 CID 는 트랜잭션이 비우기 **전에** 읽어 둔 값이어야 한다 — 안에서 읽으면 이미
   * `NULL` 이라 아무것도 못 지운다.
   */
  it('🔴 걸어 둔 프로필 사진을 같은 트랜잭션에서 내린다', async () => {
    const { prisma, userUpdateMany } = makeRevertPrisma({});

    await makeService(prisma as never, makePinata()).revert(MINT_ID);

    expect(userUpdateMany).toHaveBeenCalledWith({
      where: { id: USER_ID, profileImageCid: 'bafkreirevertme' },
      data: { profileImageCid: null },
    });
  });

  it('되돌리지 못했으면 프로필 사진도 건드리지 않는다', async () => {
    const { prisma, userUpdateMany } = makeRevertPrisma({}, 0);

    await makeService(prisma as never, makePinata()).revert(MINT_ID);

    expect(userUpdateMany).not.toHaveBeenCalled();
  });
});

/**
 * 업로드 접수 (S15P21A503-758 · **-759 에서 구조 변경**).
 *
 * ## 이 블록이 지키는 것
 *
 * 1. 🔴 **원본 사진이 DB 로 가지 않는다** — `create` 의 `data` 에 사진 바이트가 없어야 한다
 * 2. 🔴 **순서** — INSERT(자리 확보) → GPU 호출 → `job_id` 기록. 뒤집으면 고아 작업이 생긴다
 * 3. 🔴 **GPU 가 실패하면 그 행을 닫는다** — 안 닫으면 사용자가 다시 올리지도 못한다
 * 4. **거절 종류가 갈린다** — "이미 발행했다" · "이미 하고 있다" · "구단이 없다" 는 화면의 행동이 다르다
 * 5. **선검사를 통과해도 유니크 위반이 같은 409 가 된다** — 경합에서 막는 것은 인덱스뿐이다
 *
 * 인덱스가 실제로 막는지는 DB 가 판정하는 것이라 e2e(`nft-image-upload.e2e-spec.ts`)가 본다.
 * 여기서는 **앱이 그 판정을 어떻게 다루는가**를 본다.
 */

/** PNG 시그니처로 시작하는 최소 바이트. 매직바이트 검사만 통과하면 된다. */
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** JPEG 시그니처. */
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);

function makeUploadPrisma(options: {
  existing?: { status: string; imageCid: string | null } | null;
  createError?: unknown;
  /**
   * 사용자의 응원 구단. `undefined` 면 정상값을 준다 (S15P21A503-759).
   * `null` 은 **미선택**이라는 정상 상태다 — 그 칸은 nullable 이고 백필도 없다.
   */
  supportedTeam?: string | null;
  /** GPU 가 지금 물고 있는 건수. 상한(`MAX_INFLIGHT`)에 닿으면 거절된다. */
  inFlight?: number;
}) {
  const findFirst = jest.fn().mockResolvedValue(options.existing ?? null);
  const create = jest.fn();
  if (options.createError instanceof Error) {
    create.mockRejectedValue(options.createError);
  } else {
    create.mockResolvedValue(row({ status: 'GENERATING' }));
  }
  const updateMany = jest.fn().mockResolvedValue({ count: 1 });
  // GPU 가 지금 물고 있는 건수 (S15P21A503-759). 기본 0 = 한가하다.
  const count = jest.fn().mockResolvedValue(options.inFlight ?? 0);

  const userFindUnique = jest.fn().mockResolvedValue({
    supportedTeam:
      options.supportedTeam === undefined ? 'LG' : options.supportedTeam,
  });

  return {
    findFirst,
    create,
    updateMany,
    count,
    userFindUnique,
    prisma: {
      nftMint: { findFirst, create, updateMany, count },
      user: { findUnique: userFindUnique },
    },
  };
}

describe('NftMintsService.startGeneration', () => {
  it('GENERATING 행을 만들고 현재 상태를 돌려준다', async () => {
    const { prisma, create } = makeUploadPrisma({});

    const result = await makeService(
      prisma as never,
      makePinata(),
    ).startGeneration(USER_ID, PNG_BYTES, 'male');

    expect(result.status).toBe('GENERATING');

    const [[args]] = create.mock.calls as [
      [{ data: { userId: bigint; status: string } }],
    ];
    expect(args.data.status).toBe('GENERATING');
    expect(args.data.userId).toBe(USER_ID);
  });

  /**
   * 🔴 **이 티켓의 핵심이다.** 얼굴 사진을 DB 에 넣지 않으므로 지울 것도, 지우다 놓칠
   * 자리도 없다. `data` 에 바이트가 다시 들어오면 그것이 회귀다
   * (ADR-0014 §결과 2026-09-21 정정).
   */
  it('🔴 원본 사진을 DB 에 저장하지 않는다', async () => {
    const { prisma, create } = makeUploadPrisma({});

    await makeService(prisma as never, makePinata()).startGeneration(
      USER_ID,
      PNG_BYTES,
      'male',
    );

    const [[args]] = create.mock.calls as [[{ data: Record<string, unknown> }]];
    expect(args.data).not.toHaveProperty('sourceImage');
    for (const value of Object.values(args.data)) {
      expect(value).not.toBeInstanceOf(Uint8Array);
    }
  });

  it('🔴 사진과 구단과 성별을 그 요청 안에서 GPU 에 넘긴다', async () => {
    const { prisma } = makeUploadPrisma({ supportedTeam: '한화' });
    const gpu = makeGpu();

    await makeService(prisma as never, makePinata(), gpu).startGeneration(
      USER_ID,
      PNG_BYTES,
      'male',
    );

    const [[mintId, dataUri, teamKey, gender]] = gpu.startGeneration.mock
      .calls as [[bigint, string, string, string]];
    expect(mintId).toBe(MINT_ID);
    expect(teamKey).toBe('한화');
    expect(gender).toBe('male');
    expect(dataUri).toMatch(/^data:image\/png;base64,/);
  });

  /**
   * 🔴 **이 티켓의 핵심이다** (S15P21A503-873). 성별이 빠진 요청은 GPU 가 400 으로
   * 되돌려 보내고, 그 400 은 사용자에게 "잠시 뒤 다시" 로 보이지만 다시 해도 결과가 같다.
   *
   * 구단과 달리 **서비스가 조달하지 않는다** — `users` 에 성별 칸이 없어서 요청으로
   * 들어온 값이 그대로 지나간다. 그러니 여기서 확인할 것은 *"받은 값이 바뀌지 않고
   * 나가는가"* 다.
   */
  it('🔴 받은 성별이 그대로 GPU 로 간다 — female 도 마찬가지다', async () => {
    const { prisma } = makeUploadPrisma({});
    const gpu = makeGpu();

    await makeService(prisma as never, makePinata(), gpu).startGeneration(
      USER_ID,
      PNG_BYTES,
      'female',
    );

    const [[, , , gender]] = gpu.startGeneration.mock.calls as [
      [bigint, string, string, string],
    ];
    expect(gender).toBe('female');
  });

  /**
   * ⚠️ 성별은 **저장하지 않는다.** 사용자 테이블에 칸이 없고, 발행 행에도 넣지 않기로
   * 했다 — 이 요청 안에서 GPU 로 흘러가고 끝이다(원본 사진과 같은 취급).
   */
  it('🔴 성별을 DB 에 저장하지 않는다', async () => {
    const { prisma, create } = makeUploadPrisma({});

    await makeService(prisma as never, makePinata()).startGeneration(
      USER_ID,
      PNG_BYTES,
      'female',
    );

    const [[args]] = create.mock.calls as [[{ data: Record<string, unknown> }]];
    expect(args.data).not.toHaveProperty('gender');
    expect(Object.values(args.data)).not.toContain('female');
  });

  it('JPEG 는 data URI 의 MIME 도 JPEG 다', async () => {
    const { prisma } = makeUploadPrisma({});
    const gpu = makeGpu();

    await makeService(prisma as never, makePinata(), gpu).startGeneration(
      USER_ID,
      JPEG_BYTES,
      'male',
    );

    const [[, dataUri]] = gpu.startGeneration.mock.calls as [
      [bigint, string, string],
    ];
    expect(dataUri).toMatch(/^data:image\/jpeg;base64,/);
  });

  /**
   * 🔴 **순서가 설계다.** 뒤집으면 같은 사용자의 동시 요청 둘이 GPU 작업을 둘 만든 뒤
   * 하나가 INSERT 에서 막힌다 — 고아 작업이 생긴다.
   */
  it('🔴 행을 먼저 만들고 그다음 GPU 를 부른다', async () => {
    const order: string[] = [];
    const { prisma, create } = makeUploadPrisma({});
    create.mockImplementation(() => {
      order.push('insert');
      return Promise.resolve(row({ status: 'GENERATING' }));
    });
    const gpu = makeGpu();
    gpu.startGeneration.mockImplementation(() => {
      order.push('gpu');
      return Promise.resolve('job-1');
    });

    await makeService(prisma as never, makePinata(), gpu).startGeneration(
      USER_ID,
      PNG_BYTES,
      'male',
    );

    expect(order).toEqual(['insert', 'gpu']);
  });

  it('받은 job_id 를 기록해 워커에게 넘긴다', async () => {
    const { prisma, updateMany } = makeUploadPrisma({});
    const gpu = makeGpu();
    gpu.startGeneration.mockResolvedValue('job-xyz');

    await makeService(prisma as never, makePinata(), gpu).startGeneration(
      USER_ID,
      PNG_BYTES,
      'male',
    );

    const [[args]] = updateMany.mock.calls as [
      [{ where: { gpuJobId: null }; data: { gpuJobId: string } }],
    ];
    expect(args.data.gpuJobId).toBe('job-xyz');
    expect(args.where.gpuJobId).toBeNull();
  });

  /**
   * GPU 동시 상한 (S15P21A503-759).
   *
   * GPU 는 한 장당 10~18초 **순차 처리**라 많이 보낸다고 빨리 끝나지 않는다. 상한을 넘겨
   * 받으면 뒤쪽은 어차피 타임아웃이므로 **즉시 거절**한다.
   */
  describe('GPU 동시 상한', () => {
    it('🔴 상한에 닿으면 429 로 거절하고 행을 만들지 않는다', async () => {
      const { prisma, create } = makeUploadPrisma({ inFlight: MAX_INFLIGHT });
      const gpu = makeGpu();

      expect(
        await codeOf(() =>
          makeService(prisma as never, makePinata(), gpu).startGeneration(
            USER_ID,
            PNG_BYTES,
            'male',
          ),
        ),
      ).toBe(ERROR_CODES.NFT_GENERATION_BUSY);

      // 🔴 INSERT 전에 막아야 한다. 뒤에 두면 거절할 행을 만들었다 닫는 일이 된다.
      expect(create).not.toHaveBeenCalled();
      expect(gpu.startGeneration).not.toHaveBeenCalled();
    });

    it('상한 바로 아래면 통과한다 — 경계', async () => {
      const { prisma } = makeUploadPrisma({ inFlight: MAX_INFLIGHT - 1 });

      await expect(
        makeService(prisma as never, makePinata()).startGeneration(
          USER_ID,
          PNG_BYTES,
          'male',
        ),
      ).resolves.toHaveProperty('status', 'GENERATING');
    });

    /**
     * 🔴 `gpuJobId` 가 **있는** `GENERATING` 행만 센다.
     *
     * - NULL 인 행은 아직 GPU 에 안 갔다(고아). 세면 GPU 는 한가한데 우리가 막는다
     * - `DECIDING` 은 GPU 가 이미 놓아준 행이다. 부하와 무관하다
     */
    it('🔴 GPU 가 실제로 물고 있는 행만 센다', async () => {
      const { prisma, count } = makeUploadPrisma({});

      await makeService(prisma as never, makePinata()).startGeneration(
        USER_ID,
        PNG_BYTES,
        'male',
      );

      const [[args]] = count.mock.calls as [
        [{ where: { status: string; gpuJobId: { not: null } } }],
      ];
      expect(args.where.status).toBe('GENERATING');
      expect(args.where.gpuJobId).toEqual({ not: null });
    });

    it('거절 응답에 현재 건수와 상한을 실어 준다', async () => {
      const { prisma } = makeUploadPrisma({ inFlight: MAX_INFLIGHT });

      try {
        await makeService(prisma as never, makePinata()).startGeneration(
          USER_ID,
          PNG_BYTES,
          'male',
        );
        throw new Error('던지지 않았다');
      } catch (error) {
        expect((error as AppException).details).toEqual({
          inFlight: MAX_INFLIGHT,
          maxInFlight: MAX_INFLIGHT,
        });
      }
    });
  });

  describe('GPU 가 받지 못했을 때', () => {
    it('502 NFT_GENERATION_UNAVAILABLE 로 거절한다', async () => {
      const { prisma } = makeUploadPrisma({});
      const gpu = makeGpu();
      gpu.startGeneration.mockRejectedValue(new Error('connect ECONNREFUSED'));

      expect(
        await codeOf(() =>
          makeService(prisma as never, makePinata(), gpu).startGeneration(
            USER_ID,
            PNG_BYTES,
            'male',
          ),
        ),
      ).toBe(ERROR_CODES.NFT_GENERATION_UNAVAILABLE);
    });

    /**
     * 🔴 방금 만든 행을 닫지 않으면 `GENERATING` 이 부분 유니크를 잡고 있어
     * **"다시 올려 주세요" 라고 해 놓고 문을 잠그는** 셈이 된다.
     */
    it('🔴 방금 만든 행을 FAILED 로 닫아 재업로드를 푼다', async () => {
      const { prisma, updateMany } = makeUploadPrisma({});
      const gpu = makeGpu();
      gpu.startGeneration.mockRejectedValue(new Error('boom'));

      await codeOf(() =>
        makeService(prisma as never, makePinata(), gpu).startGeneration(
          USER_ID,
          PNG_BYTES,
          'male',
        ),
      );

      const [[args]] = updateMany.mock.calls as [
        [{ where: { id: bigint; status: string }; data: { status: string } }],
      ];
      expect(args.where.id).toBe(MINT_ID);
      expect(args.where.status).toBe('GENERATING');
      expect(args.data.status).toBe('FAILED');
    });
  });

  it('JPEG 도 받는다', async () => {
    const { prisma } = makeUploadPrisma({});

    await expect(
      makeService(prisma as never, makePinata()).startGeneration(
        USER_ID,
        JPEG_BYTES,
        'male',
      ),
    ).resolves.toHaveProperty('status', 'GENERATING');
  });

  /**
   * 🔴 멀티파트 헤더(`Content-Type`)는 클라이언트가 지어낸 문자열이다. 그것만 믿으면
   * `image/png` 라고 적힌 아무 파일이나 통과한다.
   */
  it('🔴 헤더가 아니라 시그니처로 형식을 판정한다', async () => {
    const { prisma, create } = makeUploadPrisma({});

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).startGeneration(
          USER_ID,
          Buffer.from('PNG 라고 우기는 텍스트'),
          'male',
        ),
      ),
    ).toBe(ERROR_CODES.NFT_IMAGE_UNSUPPORTED_TYPE);
    expect(create).not.toHaveBeenCalled();
  });

  it('이미 핀된 행이 있으면 "이미 발행했다" 로 거절한다', async () => {
    const { prisma } = makeUploadPrisma({
      existing: { status: 'MINTED', imageCid: 'bafy-x' },
    });

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).startGeneration(
          USER_ID,
          PNG_BYTES,
          'male',
        ),
      ),
    ).toBe(ERROR_CODES.NFT_ALREADY_MINTED);
  });

  /**
   * ⚠️ 위 케이스와 **같은 409 로 뭉치면 안 된다.** 이쪽은 사용자가 잃은 것이 없어
   * 진행 중인 화면으로 보내야 하고, 저쪽은 발행 버튼 자체를 없애야 한다.
   */
  it('진행 중인 행이 있으면 "이미 하고 있다" 로 거절한다', async () => {
    const { prisma } = makeUploadPrisma({
      existing: { status: 'GENERATING', imageCid: null },
    });

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).startGeneration(
          USER_ID,
          PNG_BYTES,
          'male',
        ),
      ),
    ).toBe(ERROR_CODES.NFT_MINT_IN_PROGRESS);
  });

  /**
   * 🔴 선검사와 INSERT 사이에 같은 사용자의 다른 요청이 들어오면 **선검사는 둘 다
   * 통과한다.** 막는 것은 부분 유니크 인덱스뿐이고, 그 P2002 는 선검사와 **같은 응답**이
   * 되어야 한다 — 사용자에게는 같은 상황이다.
   */
  it('🔴 선검사를 통과해도 유니크 위반이면 같은 409 다', async () => {
    const { prisma } = makeUploadPrisma({
      createError: new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    });

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).startGeneration(
          USER_ID,
          PNG_BYTES,
          'male',
        ),
      ),
    ).toBe(ERROR_CODES.NFT_MINT_IN_PROGRESS);
  });

  /**
   * 🔴 **응원 구단 미선택** (S15P21A503-759, 계약 -816).
   *
   * GPU 가 어느 구단 유니폼을 입힐지 알아야 해서 `team_key` 가 필수다. 여기서 막지 않으면
   * 사용자가 5MB 를 올리고 3분을 기다린 끝에 실패를 본다.
   */
  it('🔴 응원 구단을 고르지 않았으면 행을 만들지 않고 422 로 거절한다', async () => {
    const { prisma, create } = makeUploadPrisma({ supportedTeam: null });

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).startGeneration(
          USER_ID,
          PNG_BYTES,
          'male',
        ),
      ),
    ).toBe(ERROR_CODES.NFT_MINT_TEAM_REQUIRED);
    expect(create).not.toHaveBeenCalled();
  });

  /** DB 에 FK 도 CHECK 도 없어 목록 밖 문자열이 들어갈 수 있다. 미선택과 같게 다룬다. */
  it('🔴 목록에 없는 구단 문자열도 같은 422 다', async () => {
    const { prisma } = makeUploadPrisma({ supportedTeam: '엘지' });

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).startGeneration(
          USER_ID,
          PNG_BYTES,
          'male',
        ),
      ),
    ).toBe(ERROR_CODES.NFT_MINT_TEAM_REQUIRED);
  });

  /**
   * 🔴 **순서가 있다.** 이미 발행했거나 진행 중인 사용자에게 *"구단을 고르세요"* 라고
   * 하면 안 된다 — 구단을 골라도 어차피 못 올린다.
   */
  it('🔴 이미 발행한 사용자에게는 구단이 아니라 발행 상태로 거절한다', async () => {
    const { prisma } = makeUploadPrisma({
      existing: { status: 'MINTED', imageCid: 'bafy-x' },
      supportedTeam: null,
    });

    expect(
      await codeOf(() =>
        makeService(prisma as never, makePinata()).startGeneration(
          USER_ID,
          PNG_BYTES,
          'male',
        ),
      ),
    ).toBe(ERROR_CODES.NFT_ALREADY_MINTED);
  });

  it('P2002 가 아닌 오류는 그대로 올린다 — 409 로 뭉개지 않는다', async () => {
    const { prisma } = makeUploadPrisma({
      createError: new Error('connection lost'),
    });

    await expect(
      makeService(prisma as never, makePinata()).startGeneration(
        USER_ID,
        PNG_BYTES,
        'male',
      ),
    ).rejects.toThrow('connection lost');
  });

  /**
   * 🔴 방금 넣은 5MB 를 되받으면 응답 경로로 그대로 돌아온다. 선검사 쪽도 같다 —
   * `select` 가 빠지면 Prisma 가 모든 컬럼을 가져온다.
   */
  it('🔴 조회에도 INSERT 에도 Bytes 컬럼을 select 하지 않는다', async () => {
    const { prisma, findFirst, create } = makeUploadPrisma({});

    await makeService(prisma as never, makePinata()).startGeneration(
      USER_ID,
      PNG_BYTES,
      'male',
    );

    type SelectCall = [{ select: Record<string, unknown> }];
    const calls = [
      ...(findFirst.mock.calls as SelectCall[]),
      ...(create.mock.calls as SelectCall[]),
    ];
    for (const [args] of calls) {
      expect(args.select).not.toHaveProperty('sourceImage');
      expect(args.select).not.toHaveProperty('generatedImage');
    }
  });
});
