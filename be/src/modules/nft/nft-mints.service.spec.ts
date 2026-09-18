import { NFT_MINT_COST } from '@app/shared';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { Prisma } from '../../generated/prisma/client';
import type { PinnedFile } from '../../clients/pinata/pinata.port';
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

/** `NFT_DECIDE_MINUTES` 하나만 답하는 가짜 설정. */
const CONFIG = { get: () => DECIDE_MINUTES } as never;

function makeService(
  prisma: ReturnType<typeof makePrisma>['prisma'],
  pinata: MockPinata,
): NftMintsService {
  return new NftMintsService(prisma as never, pinata, CONFIG);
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
