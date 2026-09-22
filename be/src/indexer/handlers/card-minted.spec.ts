import { Logger } from '@nestjs/common';
import { getAddress } from 'ethers';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import { handleCardMinted } from './card-minted';

/**
 * `handleCardMinted` 의 **분기와 건너뛰는 경로**를 본다 (S15P21A503-757).
 *
 * 값이 실제로 DB 에 박히는지는 `be/test/nft-card-minted.integration-spec.ts` 가 맡는다.
 * 여기서 목을 쓰는 이유는 `transfer.spec.ts` 와 같다 — **"쓰지 않았다" 는 호출이 없었다는
 * 사실**이라, 실 DB 로는 update 를 시도했다가 조건에 안 걸린 것과 구분되지 않는다.
 */

/** 체크섬 표기가 소문자와 실제로 달라지도록 a~f 를 넣는다 (S15P21A503-158 의 교훈). */
const WALLET = `0x${'d'.repeat(40)}`;
const TX_HASH = `0x${'a'.repeat(64)}`;
const CID = 'bafkreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const MINT_ID = 42n;
const TOKEN_ID = 7n;
const CHAIN_ID = 31337;

function chainEvent(args: Record<string, unknown>): NormalizedChainEvent {
  return {
    chainId: CHAIN_ID,
    blockNumber: 10n,
    blockHash: '0xb',
    txHash: TX_HASH,
    logIndex: 3,
    address: '0xplayercard',
    eventName: 'CardMinted',
    args,
  };
}

/** 체인은 체크섬 표기로 준다. 파서가 소문자로 낮추는지까지 보려면 이 모양이어야 한다. */
function mintedArgs(over: Record<string, unknown> = {}) {
  return {
    tokenId: TOKEN_ID.toString(),
    owner: getAddress(WALLET),
    cid: CID,
    ...over,
  };
}

type Mocks = {
  tx: Prisma.TransactionClient;
  findFirst: jest.Mock;
  updateMany: jest.Mock;
};

/**
 * 핸들러가 부르는 두 메서드만 세운다.
 *
 * `already` — 멱등 가드가 찾는 행 (`tokenId` 로 조회)
 * `row`     — `txHash` 로 짚은 발행 행 (`undefined` 면 기본 행, `null` 이면 없음)
 *
 * 두 조회가 같은 `findFirst` 를 쓰므로 **호출 순서가 아니라 `where` 로 구분한다** —
 * 순서에 기대면 조회 순서를 바꾸는 리팩터링에 스펙이 조용히 따라오지 않는다.
 */
function setUp(
  found: {
    already?: boolean;
    row?: { id: bigint; imageCid: string | null } | null;
  } = {},
): Mocks {
  const findFirst = jest
    .fn()
    .mockImplementation((args: { where: Record<string, unknown> }) => {
      if (args.where.tokenId !== null) {
        return Promise.resolve(found.already === true ? { id: MINT_ID } : null);
      }
      return Promise.resolve(
        found.row === undefined ? { id: MINT_ID, imageCid: CID } : found.row,
      );
    });

  const updateMany = jest.fn().mockResolvedValue({ count: 1 });

  const tx = {
    nftMint: { findFirst, updateMany },
  } as unknown as Prisma.TransactionClient;

  return { tx, findFirst, updateMany };
}

/** 목이 몇 번째 호출에서 무엇을 받았는지 타입을 붙여 꺼낸다. */
function argOf<T>(mock: jest.Mock, callIndex = 0): T {
  const call = (mock.mock.calls as unknown as T[][])[callIndex];
  if (call === undefined) throw new Error(`${callIndex} 번째 호출이 없다`);

  const [arg] = call;
  if (arg === undefined)
    throw new Error(`${callIndex} 번째 호출에 인자가 없다`);

  return arg;
}

describe('handleCardMinted', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('토큰 번호와 좌표를 채우고 MINTED 로 넘긴다', async () => {
    const m = setUp();

    await handleCardMinted(m.tx, chainEvent(mintedArgs()));

    expect(m.updateMany).toHaveBeenCalledWith({
      // 🔴 `tokenId: null` 이 멱등의 자물쇠다. 빠지면 재처리가 같은 행을 다시 쓴다.
      where: { id: MINT_ID, tokenId: null },
      data: {
        tokenId: TOKEN_ID,
        logIndex: 3,
        blockNumber: 10n,
        status: 'MINTED',
      },
    });
  });

  it('워커가 적어 둔 chainId·txHash 를 덮어쓰지 않는다', async () => {
    const m = setUp();

    await handleCardMinted(m.tx, chainEvent(mintedArgs()));

    const { data } = argOf<{ data: Record<string, unknown> }>(m.updateMany);
    expect(data).not.toHaveProperty('chainId');
    expect(data).not.toHaveProperty('txHash');
  });

  it('이미 같은 토큰 번호가 기록돼 있으면 아무것도 하지 않는다 (멱등)', async () => {
    const m = setUp({ already: true });

    await handleCardMinted(m.tx, chainEvent(mintedArgs()));

    expect(m.updateMany).not.toHaveBeenCalled();
    // 짝을 찾는 두 번째 조회까지 가지 않는다.
    expect(m.findFirst).toHaveBeenCalledTimes(1);
  });

  it('짝이 되는 발행 행이 없으면 건너뛴다', async () => {
    const m = setUp({ row: null });

    await handleCardMinted(m.tx, chainEvent(mintedArgs()));

    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it('cid 가 행과 다르면 기록하지 않는다', async () => {
    const m = setUp({ row: { id: MINT_ID, imageCid: 'bafkreiothercid' } });

    await handleCardMinted(m.tx, chainEvent(mintedArgs()));

    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it('되돌려져 imageCid 가 비워진 행에는 기록하지 않는다', async () => {
    const m = setUp({ row: { id: MINT_ID, imageCid: null } });

    await handleCardMinted(m.tx, chainEvent(mintedArgs()));

    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it('args 파싱에 실패하면 던지지 않고 건너뛴다', async () => {
    const m = setUp();

    // 인덱서는 한 틱을 한 트랜잭션으로 묶으므로, 여기서 던지면 커서가 멈춰 같은 범위를
    // 영원히 다시 읽는다 (S15P21A503-714 가 어댑터에서 막은 것과 같은 모양).
    await expect(
      handleCardMinted(m.tx, chainEvent(mintedArgs({ tokenId: '0xff' }))),
    ).resolves.toBeUndefined();

    expect(m.findFirst).not.toHaveBeenCalled();
    expect(m.updateMany).not.toHaveBeenCalled();
  });

  it('이미지 바이트를 조회하지 않는다', async () => {
    const m = setUp();

    await handleCardMinted(m.tx, chainEvent(mintedArgs()));

    // `generatedImage` 는 수 MB 다. select 를 주지 않으면 로그 한 건마다 통째로 올라온다.
    const { select } = argOf<{ select: Record<string, unknown> }>(
      m.findFirst,
      1,
    );
    expect(select).toEqual({ id: true, imageCid: true });
  });
});
