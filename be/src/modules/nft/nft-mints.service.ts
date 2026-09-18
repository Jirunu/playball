/**
 * @file NftMintsService
 * @description NFT 카드 발행의 관문 처리. 이미지를 IPFS 에 올리고 마일리지 차감과 함께 1인 1민팅을 확정한다.
 */

import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { NFT_MINT_COST, NFT_MINT_STATUSES } from '@app/shared';
import {
  PINATA_PORT,
  type PinataPort,
  type PinnedFile,
} from '../../clients/pinata/pinata.port';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';

// 문자열 리터럴을 직접 쓰지 않는다 — `@app/shared` 가 상태값의 단일 정본이다.
const DECIDING = NFT_MINT_STATUSES[1];
const MINTING = NFT_MINT_STATUSES[2];

/**
 * 🔴 **`Bytes` 컬럼을 절대 넣지 않는다.**
 *
 * `generatedImage` 가 수 MB 인데 Prisma 는 `select` 를 주지 않으면 **모든 컬럼**을 가져온다.
 * 선검사가 그것을 읽으면 민팅 요청마다 이미지가 통째로 메모리에 올라온다
 * (`schema.prisma` 의 `NftMint` 주석 ⚠️).
 */
const GATE_SELECT = {
  id: true,
  userId: true,
  status: true,
  imageCid: true,
} as const;

/**
 * NFT 카드 발행 서비스 (S15P21A503-760).
 *
 * ## 이 서비스가 지키는 것은 **순서**다
 *
 * ```text
 * ① 선검사 (비차감)        편의 장치다. 보증은 ③ 이 한다
 *       ↓
 * ② Pinata 업로드          🔴 외부 HTTP — 트랜잭션 밖이어야 한다
 *       ↓
 * ③ [ 차감 + imageCid 기록 ]  관문. 한 트랜잭션
 *       ↓
 * ④ 실패하면 unpin
 * ```
 *
 * 되돌릴 수 있는 구간(①②)과 없는 구간(③ 이후)의 경계가 ③ 이다. 부분 유니크 인덱스
 * `nft_mints_user_pinned_unique` 가 걸린 그 자리가 **1인 1민팅을 강제하는 유일한 지점**이고,
 * 통과한 행에서만 체인 전송이 나가므로 이중 민팅이 성립하지 않는다 (ADR-0014 §근거 2).
 *
 * ## 체인 전송은 여기서 하지 않는다
 *
 * 이 API 는 **관문 통과까지**다. 사용자는 돌려받은 `cid` 로 `MintCard` 에 서명하고, 그
 * 서명을 받아 체인에 보내는 것은 [-761] 이 한다 — **서명에 `cid` 가 들어가는데 그 값은
 * 업로드가 끝나야 존재하기 때문**이다(ADR-0015 §결정 4).
 */
@Injectable()
export class NftMintsService {
  private readonly logger = new Logger(NftMintsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PINATA_PORT) private readonly pinata: PinataPort,
  ) {}

  /**
   * 생성 결과를 IPFS 에 올리고 관문을 통과시킨다.
   *
   * @param userId 발행하는 사용자 (세션 값)
   * @param mintId 결정 대기 중인 발행 행
   * @returns 컨트랙트에 넣을 `cid`. 사용자는 이 값으로 서명한다
   */
  async mint(userId: bigint, mintId: bigint): Promise<PinnedFile> {
    const image = await this.loadForMint(userId, mintId);

    // ② 외부 HTTP 다. 아래 트랜잭션 **밖**에서 끝낸다 — 안에 넣으면 업로드가 끝날 때까지
    //    DB 커넥션을 잡고 있게 되고, 수 MB 전송이라 그 시간이 짧지 않다.
    const pinned = await this.pinata.upload(image, `${mintId.toString()}.png`);

    try {
      await this.passGate(userId, mintId, pinned);
    } catch (cause) {
      // ④ 관문에 지면 방금 올린 것을 되돌린다. 유니크 위반이든 잔액 부족이든 같다 —
      //    남겨 두면 무료 한도(파일 500개)를 쓰레기가 먹는다.
      await this.cleanUp(pinned);
      throw cause;
    }

    return pinned;
  }

  /**
   * ① 선검사. **보증이 아니다.**
   *
   * 여기서 통과해도 ③ 에서 막힐 수 있다 — 그 사이에 같은 사용자의 다른 요청이 관문을
   * 통과하거나 잔액이 줄 수 있기 때문이다. 이 검사의 목적은 **업로드를 헛되게 하지 않는
   * 것**뿐이다 (`pinata_integration.md` §5 ① 이 같은 성격의 검사를 *"편의 장치이지 보증은
   * 아니다"* 라고 적어 뒀다).
   */
  private async loadForMint(
    userId: bigint,
    mintId: bigint,
  ): Promise<Uint8Array> {
    const row = await this.prisma.nftMint.findUnique({
      where: { id: mintId },
      select: { ...GATE_SELECT, generatedImage: true },
    });

    // 남의 행을 민팅하려는 것과 없는 행은 **같은 404** 다 — 남의 발행 존재 여부를 흘리지 않는다.
    if (row === null || row.userId !== userId) {
      throw new AppException(
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        '발행 대상을 찾을 수 없습니다.',
      );
    }

    if (row.status !== DECIDING || row.generatedImage === null) {
      throw new AppException(
        ERROR_CODES.NFT_MINT_NOT_READY,
        HttpStatus.CONFLICT,
        '지금은 발행할 수 있는 상태가 아닙니다.',
      );
    }

    const alreadyPinned = await this.prisma.nftMint.count({
      where: { userId, imageCid: { not: null } },
    });
    if (alreadyPinned > 0) {
      throw new AppException(
        ERROR_CODES.NFT_ALREADY_MINTED,
        HttpStatus.CONFLICT,
        '이미 카드를 발행했습니다.',
      );
    }

    return row.generatedImage;
  }

  /**
   * ③ 관문. **차감과 `imageCid` 기록이 한 트랜잭션이다.**
   *
   * ## 차감을 한 문장으로 쓰는 이유
   *
   * `updateMany` 의 `where` 에 잔액 조건을 실어 **판정과 차감을 한 문장**으로 만든다. 읽고
   * 비교한 뒤 쓰면 동시 요청 둘이 같은 잔액을 읽어 **둘 다 통과한다**
   * (`raffle-entries.service.ts:209-226` 과 같은 방식).
   *
   * ## 🔴 순서가 "차감 먼저, 기록 나중" 이다
   *
   * 잔액이 모자라면 `imageCid` 를 쓰기 전에 끝난다 — 관문을 소모하지 않는다. 반대로 하면
   * 잔액 부족으로 되감기더라도 그 사이 다른 요청이 관문에서 막힌다.
   */
  private async passGate(
    userId: bigint,
    mintId: bigint,
    pinned: PinnedFile,
  ): Promise<void> {
    try {
      await this.prisma.$transaction(async (tx) => {
        const deducted = await tx.user.updateMany({
          where: { id: userId, mileageBalance: { gte: NFT_MINT_COST } },
          data: { mileageBalance: { decrement: NFT_MINT_COST } },
        });

        if (deducted.count === 0) {
          throw new AppException(
            ERROR_CODES.NFT_MINT_INSUFFICIENT_MILEAGE,
            HttpStatus.UNPROCESSABLE_ENTITY,
            '마일리지가 부족합니다.',
          );
        }

        // 🔴 `status` 조건이 낙관적 잠금 역할을 한다. 같은 행에 두 요청이 들어오면
        //    뒤엣것은 0행을 갱신하고, 위 차감은 트랜잭션과 함께 되감긴다.
        const moved = await tx.nftMint.updateMany({
          where: { id: mintId, userId, status: DECIDING, imageCid: null },
          data: {
            imageCid: pinned.cid,
            pinataFileId: pinned.id,
            spentMileage: NFT_MINT_COST,
            status: MINTING,
          },
        });

        if (moved.count === 0) {
          throw new AppException(
            ERROR_CODES.NFT_MINT_NOT_READY,
            HttpStatus.CONFLICT,
            '지금은 발행할 수 있는 상태가 아닙니다.',
          );
        }
      });
    } catch (cause) {
      throw this.toGateError(cause);
    }
  }

  /**
   * 관문의 유니크 위반을 도메인 예외로 바꾼다.
   *
   * `nft_mints_user_pinned_unique` 가 터졌다는 것은 **그 사이에 같은 사용자의 다른 요청이
   * 먼저 통과했다**는 뜻이다. 선검사를 지나온 뒤라 여기서만 드러난다.
   */
  private toGateError(cause: unknown): unknown {
    if (
      cause instanceof Prisma.PrismaClientKnownRequestError &&
      cause.code === 'P2002'
    ) {
      return new AppException(
        ERROR_CODES.NFT_ALREADY_MINTED,
        HttpStatus.CONFLICT,
        '이미 카드를 발행했습니다.',
      );
    }
    return cause;
  }

  /**
   * ④ 방금 올린 파일을 되돌린다. **best-effort 다.**
   *
   * 🔴 정리 실패가 원래 오류를 덮으면 안 된다. 사용자가 받아야 할 것은 *"왜 발행이 실패했나"*
   * 이지 *"정리에 실패했다"* 가 아니다. 남은 파일은 한도(500개)를 갉아먹지만 그것은 로그로
   * 알리고 운영이 처리할 문제다.
   */
  private async cleanUp(pinned: PinnedFile): Promise<void> {
    try {
      await this.pinata.remove(pinned.id);
    } catch (error) {
      this.logger.warn(
        `관문 실패 후 정리 실패 — 파일이 Pinata 에 남는다. id=${pinned.id} cid=${pinned.cid} ${String(error)}`,
      );
    }
  }
}
