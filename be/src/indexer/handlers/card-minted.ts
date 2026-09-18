/**
 * @file card-minted
 * @description PlayerCard CardMinted 이벤트 로그를 수신하여 발행 행에 tokenId 와 온체인 좌표를 채우는 핸들러
 */

import { Logger } from '@nestjs/common';
import { NFT_MINT_STATUSES } from '@app/shared';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import { parseCardMinted, type CardMintedArgs } from './args';

const logger = new Logger('CardMintedHandler');

const MINTED = NFT_MINT_STATUSES[3];

/**
 * 카드 발행 관측을 `nft_mints` 행에 기록합니다 (S15P21A503-757).
 *
 * ## 왜 ERC-721 `Transfer` 가 아니라 이 로그인가
 *
 * 발행 한 번에 로그가 둘 나간다 — `Transfer(0x0 → owner, tokenId)` 와 `CardMinted` 다. 앞의
 * 것은 **ERC-20 과 `topic0` 가 같아** 어댑터가 topic 개수로 가려내 건너뛴다
 * (S15P21A503-714). 그 자리를 다시 열어 조건부로 통과시키는 대신, 컨트랙트가 겹치지 않는
 * 이름으로 따로 내 주는 이 로그를 읽는다 — [ADR-0015](../../../../docs/adr/0015-player-card-contract.md)
 * §결정 5 가 *"`tokenId` 기록 경로를 위험한 파싱에서 떼어 놓는다"* 며 이 이벤트를 만든 이유다.
 *
 * ## 🔴 워커가 아니라 인덱서가 쓴다
 *
 * `tokenId` 는 채굴돼야 정해지므로 전송 워커는 `txHash` 까지만 안다. 온체인 유래 데이터의
 * 기록자를 인덱서 하나로 두는 것이 ADR-0002 이고, ADR-0014 §근거 4 가 이 칸을 콕 집어
 * 인덱서 몫이라고 적었다.
 *
 * ## 확정 판정을 따로 두지 않는다 — 충전과 다른 점
 *
 * 충전은 관측(`handleTransfer`)과 확정(`MintFinalityService`)을 나눈다. **되돌릴 수 없는
 * 잔액이 걸려 있기 때문**이다. 카드에는 그런 것이 없고, 인덱서는 `finalized` 아래만 읽으므로
 * (S15P21A503-509) 여기서 바로 `MINTED` 로 넘긴다. 재조직으로 이 블록이 뒤집히는 경우의
 * 처리는 `ReorgService` 의 `LOG_ONLY` 에 있다 — 경보를 내고 사람이 본다.
 *
 * ## 멱등성
 *
 * 자물쇠가 둘이다. ①`(chainId, tokenId)` 로 이미 기록된 행이 있으면 시작도 하지 않고,
 * ②기록은 `where` 에 `tokenId: null` 을 실은 `updateMany` 라 두 번째 실행의 대상이 0건이다.
 * 새 유니크 인덱스를 만들지 않은 근거가 이것이다 — replay 로 같은 로그가 다시 와도 값이
 * 움직이지 않는다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param event - CardMinted 정규화 온체인 이벤트
 */
export async function handleCardMinted(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
): Promise<void> {
  const parsed = parseCardMinted(event.args);
  if (!parsed.ok) {
    logger.warn(`args 파싱 실패로 건너뜀 — ${parsed.reason}`);
    return;
  }
  const args = parsed.value;

  // ① 이미 기록된 발행인가. 같은 체인에서 토큰 번호는 하나뿐이다.
  const already = await tx.nftMint.findFirst({
    where: { chainId: event.chainId, tokenId: args.tokenId },
    select: { id: true },
  });
  if (already !== null) return;

  const row = await findMintRow(tx, event, args);
  if (row === null) return;

  // ② 좌표와 토큰 번호를 채우고 발행을 끝낸다.
  //
  // 🔴 `chainId`·`txHash` 는 **다시 쓰지 않는다.** 워커가 브로드캐스트 전에 적어 둔 값이고
  // (S15P21A503-761), 그 값으로 이 행을 찾았으므로 같은 값을 덮어쓰는 셈이다. 조회 조건과
  // 기록 대상이 같은 칸이면, 나중에 조회 조건만 바뀌었을 때 기록이 조용히 어긋난다.
  //
  // `MINTED` 로 넘기는 것이 **환불 경로도 함께 닫는다** — `NftMintsService.revert` 가
  // `status === MINTING` 인 행만 되돌리므로, 여기를 지난 행은 유기 회수의 대상이 아니다.
  await tx.nftMint.updateMany({
    where: { id: row.id, tokenId: null },
    data: {
      tokenId: args.tokenId,
      logIndex: event.logIndex,
      blockNumber: event.blockNumber,
      status: MINTED,
    },
  });
}

/**
 * 이 발행 로그의 짝이 되는 `nft_mints` 행을 찾습니다.
 *
 * ## `txHash` 로 짚고 `cid` 로 확인한다
 *
 * 워커가 **브로드캐스트 전에** `chainId`·`txHash` 를 쓰므로(S15P21A503-761 완료 기준),
 * 채굴된 발행에는 반드시 짝이 되는 행이 있다. `handleTransfer` 가 가진 금액 FIFO 폴백 같은
 * 추측 경로를 **두지 않는 이유**도 그것이다 — 발행은 사용자당 1회라 *"같은 값의 요청이 둘
 * 떠 있어 어느 쪽인지 모르는"* 모호함 자체가 없다.
 *
 * 🔴 **`cid` 가 다르면 채우지 않는다.** 로그의 `cid` 와 행의 `imageCid` 는 같은 서명
 * (`MintCard`)에서 나온 값이라 어긋날 수 없다. 어긋났다면 짚기가 틀렸다는 뜻이고, 그때
 * `tokenId` 를 박으면 **남의 카드가 남의 행에 붙는다.** 비어 있는 편이 낫다 —
 * `handleTransfer` 가 민팅 금액 불일치에서 하는 판단과 같다.
 *
 * ⚠️ 되돌려진 행은 여기서 자연히 걸러진다. `revert` 가 `imageCid` 를 비우므로 대조가 실패한다.
 *
 * @param tx - 활성 Prisma 트랜잭션 클라이언트
 * @param event - CardMinted 정규화 온체인 이벤트
 * @param args - 파싱된 CardMinted 인자
 * @returns 짝이 되는 발행 행, 없거나 대조에 실패하면 null
 */
async function findMintRow(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
  args: CardMintedArgs,
): Promise<{ id: bigint } | null> {
  // 🔴 `Bytes` 컬럼을 넣지 않는다 — `generatedImage` 가 수 MB 라 select 를 주지 않으면
  //    발행 로그 한 건마다 이미지가 통째로 메모리에 올라온다 (`nft-mints.service.ts` 와 같은 이유).
  const row = await tx.nftMint.findFirst({
    where: { chainId: event.chainId, txHash: event.txHash, tokenId: null },
    select: { id: true, imageCid: true },
  });

  if (row === null) {
    logger.warn(
      `짝이 되는 발행 행이 없어 건너뜀 — owner=${args.owner} ` +
        `tokenId=${args.tokenId.toString()} tx=${event.txHash}#${event.logIndex}`,
    );
    return null;
  }

  if (row.imageCid !== args.cid) {
    logger.warn(
      `🔴 발행 cid 가 행과 달라 기록하지 않음 — ` +
        `nftMintId=${row.id.toString()} row=${row.imageCid ?? 'null'} log=${args.cid} ` +
        `owner=${args.owner} tokenId=${args.tokenId.toString()}`,
    );
    return null;
  }

  return { id: row.id };
}
