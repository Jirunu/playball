/**
 * @file NftMintsService
 * @description NFT 카드 발행. 사진을 접수해 생성 대기 행을 만들고, 이미지를 IPFS 에 올려 마일리지 차감과 함께 1인 1민팅을 확정한다.
 */

import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  NFT_MINT_COST,
  NFT_MINT_STATUSES,
  issueNonce,
  type Eip712Domain,
  type NftMintStatus,
} from '@app/shared';
import {
  GPU_PORT,
  type GpuGender,
  type GpuPort,
} from '../../clients/gpu/gpu.port';
import {
  PINATA_PORT,
  type PinataPort,
  type PinnedFile,
} from '../../clients/pinata/pinata.port';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { GeneratedImageResponseDto } from './dto/generated-image.response.dto';
import type { NftMintStatusResponseDto } from './dto/nft-mint-status.response.dto';
import { assertImageBytes, toImageDataUri } from './nft-image-upload';
import { isUsableTeamKey } from './nft-team-key';
import type { SubmitMintSignatureRequestDto } from './dto/submit-mint-signature.request.dto';
import {
  MINT_SIGNATURE_TTL_SECONDS,
  buildMintCardDomain,
  buildMintCardSigningPayload,
  recoverMintCardSigner,
  type MintCardSigningPayload,
} from './mint-card-signature';

// 문자열 리터럴을 직접 쓰지 않는다 — `@app/shared` 가 상태값의 단일 정본이다.
const GENERATING = NFT_MINT_STATUSES[0];
const DECIDING = NFT_MINT_STATUSES[1];
const MINTING = NFT_MINT_STATUSES[2];
const FAILED = NFT_MINT_STATUSES[4];
const EXPIRED = NFT_MINT_STATUSES[5];

const MS_PER_MINUTE = 60_000;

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
 * 조회 응답이 읽는 칸. **{@link GATE_SELECT} 와 같은 이유로 `Bytes` 를 넣지 않는다.**
 *
 * 🔴 이쪽은 위험이 한 단계 더 크다 — 화면이 이 응답을 **폴링**하므로, 새면 한 번이 아니라
 * 수 초마다 이미지가 실려 나간다.
 */
const STATUS_SELECT = {
  id: true,
  status: true,
  imageCid: true,
  tokenId: true,
  txHash: true,
  createdAt: true,
} as const;

/** 아직 발행을 시작한 적이 없는 사용자의 응답. `status` 가 `null` 인 것이 "없음" 이다. */
const NO_MINT: NftMintStatusResponseDto = {
  mintId: null,
  status: null,
  imageCid: null,
  tokenId: null,
  txHash: null,
  decideExpiresAt: null,
  createdAt: null,
};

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

  /** 결정 시간. 만료 배치(`NftExpiryService`)와 **같은 값을 봐야** 화면과 서버가 어긋나지 않는다. */
  private readonly decideMinutes: number;
  /** 서명 도메인. 부팅 시 한 번 만든다 — 값이 바뀌지 않는다. */
  private readonly domain: Eip712Domain;
  /** 마감 여유. 수령·인출 서명과 같은 값을 쓴다 — 마감 판정이 도메인마다 다를 이유가 없다. */
  private readonly expiryMarginSeconds: number;
  /** GPU 에 동시에 맡겨 둘 수 있는 건수. 넘으면 접수를 거절한다 (S15P21A503-759). */
  private readonly maxInFlight: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PINATA_PORT) private readonly pinata: PinataPort,
    // 업로드 접수가 **같은 요청 안에서** GPU 를 부른다 — 원본을 DB 에 두지 않기로 해서다
    // (S15P21A503-759). 결과 폴링은 `NftGenerationWorker` 가 따로 한다.
    @Inject(GPU_PORT) private readonly gpu: GpuPort,
    config: ConfigService<Env, true>,
  ) {
    this.decideMinutes = config.get('NFT_DECIDE_MINUTES', { infer: true });
    this.domain = buildMintCardDomain(
      config.get('CHAIN_ID', { infer: true }),
      config.get('CHAIN_PLAYER_CARD_ADDRESS', { infer: true }),
    );
    this.expiryMarginSeconds = config.get('RELAYER_EXPIRY_MARGIN_SECONDS', {
      infer: true,
    });
    this.maxInFlight = config.get('NFT_GENERATION_MAX_INFLIGHT', {
      infer: true,
    });
  }

  /**
   * 지갑에 그대로 넘길 `MintCard` 서명 문서를 만든다 (S15P21A503-761).
   *
   * ## 🔴 논스와 마감을 **서버가 정한다**
   *
   * 클라이언트가 정하게 두면 마감을 몇 시간으로 늘려 서명이 오래 살아 있게 만들 수 있다.
   * 베팅·수령·인출이 전부 서버 발급이고(`withdrawals.service.ts` 의 `SIGNATURE_TTL_SECONDS`),
   * 그 규약을 그대로 따른다.
   *
   * ⚠️ **발급한 값을 저장하지 않는다.** 사용자가 서명과 함께 되돌려주고, 서버는 그 값으로
   * 서명을 검증한다 — 인출과 같은 방식이다. 값이 바뀌면 복원 주소가 달라져 거절된다.
   *
   * @param walletAddress 카드를 받을 주소 (세션 값)
   * @param cid 관문을 통과하며 확정된 이미지 CID
   * @returns 지갑이 `eth_signTypedData_v4` 로 바로 받을 수 있는 문서
   */
  buildSigningPayload(
    walletAddress: string,
    cid: string,
  ): MintCardSigningPayload {
    return buildMintCardSigningPayload(this.domain, {
      owner: walletAddress,
      cid,
      nonce: issueNonce(),
      deadline: Math.floor(Date.now() / 1000) + MINT_SIGNATURE_TTL_SECONDS,
    });
  }

  /**
   * 사용자가 만든 `MintCard` 서명을 접수한다 (S15P21A503-761).
   *
   * ## 이 호출이 전송의 방아쇠다
   *
   * 관문을 지난 행은 `MINTING` 이지만 **서명이 없으면 워커가 집지 않는다.** 여기서 세 칸이
   * 채워지는 순간 전송 대상이 된다.
   *
   * ## 🔴 서명을 서버에서 한 번 검증한다 — 중복이지만 공짜가 아니다
   *
   * 컨트랙트도 같은 검사를 한다. 그래도 여기서 막는 이유는 **잘못된 서명이 릴레이어 가스를
   * 태우는 것**을 막기 위해서다. 그리고 컨트랙트까지 가면 `InvalidSignature` 로 revert 하는데,
   * 그 분류(`REVERTED`)가 곧 환불 조건이라 **사용자 실수가 환불 경로를 깨운다.**
   *
   * @param userId 제출하는 사용자 (세션 값)
   * @param mintId 관문을 통과한 발행 행
   * @param input 서명 세 칸
   * @returns 갱신된 현재 상태
   * @throws {AppException} NOT_FOUND 행이 없거나 남의 행일 때
   * @throws {AppException} NFT_MINT_NOT_READY 관문 전이거나 이미 서명이 있을 때
   * @throws {AppException} NFT_MINT_SIGNATURE_EXPIRED 마감이 지났거나 임박할 때
   * @throws {AppException} NFT_MINT_SIGNATURE_INVALID 복원한 주소가 본인 지갑이 아닐 때
   */
  async submitSignature(
    userId: bigint,
    mintId: bigint,
    input: SubmitMintSignatureRequestDto,
  ): Promise<NftMintStatusResponseDto> {
    const row = await this.prisma.nftMint.findUnique({
      where: { id: mintId },
      select: {
        userId: true,
        status: true,
        imageCid: true,
        mintSignature: true,
      },
    });

    // 남의 행과 없는 행은 **같은 404** 다 — `loadForMint` 와 같은 규약.
    if (row === null || row.userId !== userId) {
      throw new AppException(
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        '발행 대상을 찾을 수 없습니다.',
      );
    }

    // 관문을 지나지 않았거나(=`cid` 가 없어 서명할 대상이 없다) 이미 서명이 있다.
    // 덮어쓰기를 막는 것이 중요하다 — 서명이 바뀌면 이미 서명된 `mintRawTx` 와 어긋난다.
    if (
      row.status !== MINTING ||
      row.imageCid === null ||
      row.mintSignature !== null
    ) {
      throw new AppException(
        ERROR_CODES.NFT_MINT_NOT_READY,
        HttpStatus.CONFLICT,
        '지금은 서명을 제출할 수 있는 상태가 아닙니다.',
      );
    }

    const deadline = new Date(input.deadline);
    // 🔴 지금 지나지 않았더라도 **전송 전에 지날 여유**까지 본다. 여기서 통과시키면
    //    릴레이어가 가스를 태운 뒤 컨트랙트의 `SignatureExpired` 로 되돌아온다.
    if (deadline.getTime() <= Date.now() + this.expiryMarginSeconds * 1000) {
      throw new AppException(
        ERROR_CODES.NFT_MINT_SIGNATURE_EXPIRED,
        HttpStatus.UNPROCESSABLE_ENTITY,
        '서명 유효 시간이 지났습니다. 다시 서명해 주세요.',
      );
    }

    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { walletAddress: true },
    });

    this.assertSignedByOwner(user.walletAddress, row.imageCid, deadline, input);

    const moved = await this.prisma.nftMint.updateMany({
      // `mintSignature: null` 을 조건에 실어 **동시 제출 경합을 DB 에 맡긴다.** 위 선검사는
      // 편의이고, 둘이 동시에 오면 뒤엣것이 0행을 갱신한다.
      where: {
        id: mintId,
        userId,
        status: MINTING,
        imageCid: { not: null },
        mintSignature: null,
      },
      data: {
        mintSignature: input.signature,
        signatureNonce: input.nonce,
        signatureDeadline: deadline,
      },
    });

    if (moved.count === 0) {
      throw new AppException(
        ERROR_CODES.NFT_MINT_NOT_READY,
        HttpStatus.CONFLICT,
        '지금은 서명을 제출할 수 있는 상태가 아닙니다.',
      );
    }

    return this.findStatus(userId);
  }

  /**
   * 발행을 되돌린다 — 상태를 `FAILED` 로 내리고 마일리지를 돌려주고 관문을 푼다
   * (S15P21A503-762).
   *
   * ## 🔴 `imageCid` 를 비우는 것이 이 메서드의 핵심이다
   *
   * 그 칸이 채워져 있는 동안 부분 유니크 인덱스가 **그 사용자의 재발행을 막는다.** 비우지
   * 않으면 *"마일리지는 돌려받았는데 NFT 는 영영 못 만드는"* 사용자가 생긴다
   * ([ADR-0016](../../../docs/adr/0016-nft-mint-mileage-deduction.md) §결정 3).
   *
   * 🔴 **그 안전성은 호출부의 판정이 엄격한지에 전적으로 달려 있다.** 체인에 갔는지 모르는
   * 행을 되돌리면 늦게 성공한 민팅과 겹쳐 진짜 이중 민팅이 된다.
   *
   * ## 환불액은 상수가 아니라 스냅샷이다
   *
   * 행의 `spentMileage` 를 쓴다. 비용 상수를 나중에 바꿔도 과거 차감액이 왜곡되지 않게
   * 하려고 그 칸을 둔 것이다(ADR-0016 §결정 1).
   *
   * ## 조건이 곧 이중 환불 방어다
   *
   * `updateMany` 의 `where` 에 `status`·`imageCid` 를 실어 **낙관적 잠금**으로 쓴다. 조건이
   * 안 맞으면 0행이고, 그때 트랜잭션을 통째로 되감아 환불도 일어나지 않는다.
   *
   * ## 프로필 사진도 함께 내린다 (S15P21A503-832)
   *
   * 되돌린 카드를 프로필 사진으로 걸어 둔 상태였다면 `users.profileImageCid` 도 비운다.
   * 안 그러면 **핀이 떨어져 게이트웨이가 404 를 주는 CID** 가 프로필에 남는다 — 화면은
   * 조용히 기본 동그라미로 되돌리므로 사용자에게는 안 보이고, 값만 거짓인 채로 굳는다.
   *
   * 🔴 **판정은 한 글자도 바뀌지 않았다.** 위 `where` 는 그대로이고, 정리는 *"되돌리기로
   * 이미 결정된 뒤"* 에만 실행된다.
   *
   * @param mintId 되돌릴 발행 행
   * @param options `requireUnsigned` 면 **서명이 아직 없는 행만** 되돌린다 (유기 행 회수용)
   * @returns 실제로 되돌렸으면 true. 조건이 안 맞아 건너뛰었으면 false
   */
  async revert(
    mintId: bigint,
    options: { requireUnsigned?: boolean } = {},
  ): Promise<boolean> {
    // 🔴 `pinataFileId` 와 `imageCid` 를 **비우기 전에** 읽어 둔다. 트랜잭션 안에서 지우면
    //    그 뒤의 `remove` 가 부를 인자를 잃고(CID 로는 Pinata 파일을 지울 수 없다),
    //    프로필 사진 정리도 무엇을 지울지 모르게 된다.
    const row = await this.prisma.nftMint.findUnique({
      where: { id: mintId },
      select: {
        userId: true,
        spentMileage: true,
        pinataFileId: true,
        imageCid: true,
        status: true,
      },
    });

    if (row === null || row.status !== MINTING) return false;

    if (row.spentMileage === null) {
      // 관문이 `spentMileage` 와 `imageCid` 를 한 트랜잭션에서 함께 쓰므로 만들어질 수 없는
      // 행이다. 그래도 컬럼이 nullable 이라 분기가 필요하다. **0 으로 치환하지 않는다** —
      // 조용히 넘어가면 원인을 영영 모른다.
      this.logger.error(
        `환불액이 비어 있어 되돌리지 않는다 — nftMintId=${mintId.toString()}`,
      );
      return false;
    }

    const refund = row.spentMileage;
    const reverted = await this.prisma.$transaction(async (tx) => {
      const moved = await tx.nftMint.updateMany({
        where: {
          id: mintId,
          status: MINTING,
          imageCid: { not: null },
          // 유기 행 회수는 **서명이 들어오기 전에만** 유효하다. 9분 59초에 서명이 제출되고
          // 10분에 배치가 집는 경합을 이 조건이 막는다 — 서명 제출은 상태를 바꾸지 않으므로
          // `status` 조건만으로는 걸리지 않는다.
          ...(options.requireUnsigned === true ? { mintSignature: null } : {}),
        },
        data: {
          status: FAILED,
          imageCid: null,
          pinataFileId: null,
          // 핀도 떼므로 DB 에 남길 이유가 없다. ⚠️ 다시 발행하려면 AI 생성부터다.
          generatedImage: null,
        },
      });

      if (moved.count === 0) return false;

      // ⚠️ **이 `UPDATE` 가 프로필 사진 설정과의 경합도 막고 있다** (S15P21A503-832).
      // `users.service.ts` 의 `updateWithOwnedImage` 가 *"우리도 같은 `users` 행을 쓰니
      // 행 잠금에서 줄을 선다"* 에 기대어 서 있다. 환급을 다른 방식으로 바꾸면(예: 원장
      // 테이블로 옮기기) **그쪽 방어가 조용히 사라진다** — 그때는 그 파일도 함께 고친다.
      await tx.user.update({
        where: { id: row.userId },
        data: { mileageBalance: { increment: refund } },
      });

      // 지워진 카드를 프로필 사진으로 걸어 둔 상태였다면 함께 내린다 (S15P21A503-832).
      //
      // 🔴 **트랜잭션 밖으로 빼면 자가 치유가 안 된다.** `imageCid` 는 이미 비워져 다음
      // 틱이 이 행을 다시 집지 않으므로, 밖에서 실패하면 **가리키는 카드가 없는 CID** 가
      // 영구히 남는다. `unpin` 을 밖에 둔 것과 다른 판단인데, 저쪽은 실패해도 Pinata
      // 한도 관리 문제일 뿐이고 이쪽은 사용자에게 보이는 값이다.
      //
      // `where` 에 `profileImageCid` 를 싣는 것은 **다른 카드를 걸어 둔 프로필을 지우지
      // 않기 위해서**다. 조건이 없으면 이 코드가 "환불이면 프로필을 무조건 지운다" 가 된다.
      // `update` 가 아니라 `updateMany` 인 것은 **0행이 정상이기 때문**이다 — 프로필로
      // 안 걸어 둔 사용자가 대부분이고, `update` 는 그때 `P2025` 로 환불을 통째로 깬다.
      await tx.user.updateMany({
        where: { id: row.userId, profileImageCid: row.imageCid },
        data: { profileImageCid: null },
      });

      return true;
    });

    if (!reverted) return false;

    // 🔴 트랜잭션 **밖**이고 best-effort 다 (ADR-0016 §결정 3 · 완료 기준 3).
    if (row.pinataFileId !== null) {
      await this.unpin(row.pinataFileId, '되돌림 후');
    }

    this.logger.log(
      `발행 되돌림 — nftMintId=${mintId.toString()} 환급 ${refund.toString()} MLG`,
    );

    return true;
  }

  /**
   * 핀을 뗀다. **실패해도 무시한다.**
   *
   * `unpin` 은 회수가 아니라 우리 핀을 떼는 것뿐이고(`pinata_integration.md` §4), 목적은
   * 파일 수 한도(500개) 관리다. 실패가 관문 오류를 덮거나 환불을 되돌릴 이유가 되지 않는다 —
   * 사용자가 받아야 할 것은 *"왜 실패했나"* 이지 *"정리에 실패했다"* 가 아니다.
   *
   * @param fileId Pinata 파일 id. ⚠️ **CID 로는 지울 수 없다**
   * @param context 로그에 남길 상황 설명
   */
  private async unpin(fileId: string, context: string): Promise<void> {
    try {
      await this.pinata.remove(fileId);
    } catch (error) {
      this.logger.warn(
        `${context} 핀 정리 실패 — 파일이 Pinata 에 남는다. id=${fileId} ${String(error)}`,
      );
    }
  }

  /**
   * 서명에서 주소를 복원해 본인 지갑과 대조한다.
   *
   * 🔴 **서명 대상 네 칸 중 셋을 서버가 채운다** — `owner` 는 세션의 지갑, `cid` 는 행에
   * 적힌 값이다. 클라이언트가 보낸 것을 그대로 쓰면 *"무엇에 서명했는지"* 를 클라이언트가
   * 정하게 되어 검증이 의미를 잃는다.
   */
  private assertSignedByOwner(
    walletAddress: string,
    cid: string,
    deadline: Date,
    input: SubmitMintSignatureRequestDto,
  ): void {
    const recovered = recoverMintCardSigner(
      this.domain,
      {
        owner: walletAddress,
        cid,
        nonce: input.nonce,
        deadline: Math.floor(deadline.getTime() / 1000),
      },
      input.signature,
    );

    if (recovered !== walletAddress.toLowerCase()) {
      throw new AppException(
        ERROR_CODES.NFT_MINT_SIGNATURE_INVALID,
        HttpStatus.UNPROCESSABLE_ENTITY,
        '본인 지갑으로 서명한 값이 아닙니다.',
      );
    }
  }

  /**
   * 사진을 접수해 GPU 에 넘긴다 (S15P21A503-758 · **-759 에서 구조 변경**).
   *
   * ## 🔴 원본 사진을 DB 에 저장하지 않는다
   *
   * -758 은 사진을 `sourceImage`(`bytea`)에 넣고 워커가 꺼내 보내는 구조였다. 근거는
   * ADR-0014 의 *"생성에 수십 초가 걸려 요청 핸들러 안에서 끝낼 수 없다"* 였는데,
   * **그것은 생성 완료를 기다리는 이야기다** — 계약 §7-2 의 `POST /nft/generate` 는
   * 202 를 즉시 돌려준다. 시작은 느리지 않다.
   *
   * 그래서 받은 바이트를 **이 요청 안에서** GPU 로 넘기고 `job_id` 만 남긴다. 얼굴 사진이
   * Postgres 에 머무는 구간이 사라져 **지울 것도, 지우다 놓칠 자리도 없다.**
   *
   * ⚠️ 대가가 있다 — **일시적 GPU 장애의 자동 재시도가 없다.** 되살릴 사진이 우리에게
   * 없어서, 사용자가 같은 사진을 다시 올려야 한다(`NFT_GENERATION_UNAVAILABLE`).
   *
   * ## 순서가 설계다
   *
   * ```text
   * ① INSERT (GENERATING)   🔴 부분 유니크가 1인 1발행을 여기서 잡는다
   *       ↓
   * ② POST /nft/generate    🔴 외부 HTTP — 트랜잭션 밖이다 (민팅의 Pinata 업로드와 같다)
   *       ↓
   * ③ UPDATE gpuJobId       여기부터 워커가 폴링한다
   * ```
   *
   * ①이 ②보다 먼저다. 뒤집으면 같은 사용자의 동시 요청 둘이 **GPU 작업을 둘 만든 뒤**
   * 하나가 INSERT 에서 막힌다 — 고아 작업이 생긴다.
   *
   * ②와 ③ 사이에 프로세스가 죽으면 `gpuJobId` 가 빈 **고아 행**이 남는다. 되살릴 사진이
   * 없으므로 워커가 상한 뒤 `FAILED` 로 정리한다 (`nft-generation.worker.ts`).
   *
   * ## 구단을 여기서 본다 (S15P21A503-759, 계약 -816)
   *
   * GPU 가 **어느 구단 유니폼을 입힐지** 알아야 해서 `team_key` 가 필수인데, 그 값인
   * `users.supportedTeam` 은 미선택(`null`)이 정상값이다. 그대로 두면 사용자가 5MB 를
   * 올리고 3분을 기다린 끝에 실패를 본다 — **시작하기 전에 끊는 편이 낫다.**
   *
   * 🔴 **이것만으로는 못 막는다.** `supportedTeam` 은 `PATCH /users/me` 로 언제든 `null` 이
   * 되므로 업로드 직후 구단을 지우면 워커가 `null` 을 만난다. 워커도 같은 검사를 한다
   * (`nft-generation.worker.ts`) — 이쪽은 **사용자 경험**, 저쪽은 **정확성**이다.
   *
   * ## 진행 중 하나는 DB 가 지킨다
   *
   * 선검사는 5MB 를 헛되게 받지 않으려는 **편의 장치**다. 보증은
   * `nft_mints_user_active_unique`(부분 유니크, `WHERE status IN ('GENERATING','DECIDING')`)가
   * 하고, 경합으로 선검사를 통과한 두 번째 요청은 INSERT 에서 막혀 같은 409 가 된다.
   *
   * ## 성별은 조달하지 않고 받는다 (S15P21A503-873)
   *
   * `team_key` 는 여기서 DB 를 읽어 오지만 **성별은 읽을 곳이 없다** — `users` 에 그 칸이
   * 없어서 업로드 요청의 입력으로 들어온다. 그래서 검증도 여기가 아니라 **경계(DTO)**에서
   * 끝난다 — 이 메서드에 도달한 값은 이미 `male` · `female` 중 하나다.
   *
   * @param userId 올리는 사용자 (세션 값)
   * @param image 원본 사진 바이트. 크기·헤더는 인터셉터가 이미 걸렀다
   * @param gender 요청에 실려 온 성별. **저장하지 않고** GPU 로 흘려보낸다
   * @returns 만들어진 행의 현재 상태 (`GENERATING`)
   * @throws {AppException} NFT_IMAGE_UNSUPPORTED_TYPE 시그니처가 PNG·JPEG 가 아닐 때
   * @throws {AppException} NFT_ALREADY_MINTED 이미 발행을 마쳤을 때
   * @throws {AppException} NFT_MINT_IN_PROGRESS 진행 중인 발행이 있을 때
   * @throws {AppException} NFT_MINT_TEAM_REQUIRED 응원 구단을 고르지 않았을 때
   * @throws {AppException} NFT_GENERATION_BUSY GPU 가 상한만큼 물고 있을 때
   * @throws {AppException} NFT_GENERATION_UNAVAILABLE GPU 가 요청을 받지 못했을 때
   */
  async startGeneration(
    userId: bigint,
    image: Buffer,
    gender: GpuGender,
  ): Promise<NftMintStatusResponseDto> {
    assertImageBytes(image);
    // 🔴 순서가 있다. **이미 발행했거나 진행 중인 사용자에게 구단을 고르라고 하면 안 된다** —
    //    구단을 골라도 어차피 못 올린다. 상태 거절이 먼저다.
    await this.assertCanStart(userId);
    const teamKey = await this.requireTeamKey(userId);
    // 🔴 **INSERT 전에 본다.** 뒤에 두면 거절할 행을 만들었다 닫는 일이 된다.
    await this.assertGpuHasRoom();

    let created;
    try {
      // ① 자리를 먼저 잡는다. 부분 유니크가 여기서 1인 1발행을 강제한다.
      created = await this.prisma.nftMint.create({
        data: { userId, status: GENERATING },
        select: STATUS_SELECT,
      });
    } catch (cause) {
      throw this.toStartError(cause);
    }

    // ② GPU 에 넘긴다. 🔴 트랜잭션 밖이다 — 외부 HTTP 를 트랜잭션에 넣으면 커넥션이
    //    네트워크 대기만큼 잡힌다 (민팅의 Pinata 업로드와 같은 규칙).
    const jobId = await this.handOffToGpu(created.id, image, teamKey, gender);

    // ③ 워커에게 넘긴다. 이 줄이 실패하면 고아 행이 되고 워커가 상한 뒤 정리한다.
    await this.prisma.nftMint.updateMany({
      where: { id: created.id, status: GENERATING, gpuJobId: null },
      data: { gpuJobId: jobId },
    });

    return this.toStatusDto(created);
  }

  /**
   * GPU 가 더 받을 수 있는 상태인지 본다 (S15P21A503-759).
   *
   * ## 🔴 왜 세는가 — 많이 보낸다고 빨리 끝나지 않는다
   *
   * GPU 는 **한 장당 10~18초, 순차 처리**다(2026-09-21 AI 파트 확인). 상한 없이 받으면
   * 뒤쪽 사용자는 몇 분을 기다리다 **타임아웃으로 실패한다.** 받아 놓고 끊는 것보다
   * *"잠시 후 다시"* 를 즉시 말하는 편이 정직하다.
   *
   * ## 무엇을 세는가
   *
   * `gpuJobId` 가 **있는** `GENERATING` 행만 센다 — GPU 가 실제로 물고 있는 것들이다.
   *
   * - `gpuJobId` 가 NULL 인 행은 **아직 GPU 에 안 갔다**(고아). 세면 GPU 는 한가한데
   *   우리가 막는다
   * - `DECIDING` 은 **GPU 가 이미 놓아준** 행이다(사용자가 30분 안에 결정 중). 부하와 무관
   *
   * ⚠️ **사용자당 1건 제약과 다른 축이다.** `nft_mints_user_active_unique` 는 한 사람이
   * 둘을 시작하지 못하게 할 뿐이라, 사람이 다르면 얼마든지 쌓인다.
   *
   * ⚠️ **소프트 상한이다.** 동시 요청 둘이 같은 값을 읽고 둘 다 통과할 수 있다. 1~2건
   * 초과는 타임아웃 여유가 흡수한다 — 엄밀히 막으려면 DB 제약이 필요한데 과하다.
   *
   * @throws {AppException} NFT_GENERATION_BUSY
   */
  private async assertGpuHasRoom(): Promise<void> {
    const inFlight = await this.prisma.nftMint.count({
      where: { status: GENERATING, gpuJobId: { not: null } },
    });

    if (inFlight < this.maxInFlight) return;

    throw new AppException(
      ERROR_CODES.NFT_GENERATION_BUSY,
      HttpStatus.TOO_MANY_REQUESTS,
      '사용량이 많아 지금은 카드를 만들 수 없습니다. 잠시 후 다시 시도해 주세요.',
      { inFlight, maxInFlight: this.maxInFlight },
    );
  }

  /**
   * GPU 에 생성을 맡기고 `job_id` 를 받는다.
   *
   * 🔴 **실패하면 방금 만든 행을 `FAILED` 로 닫는다.** 그대로 두면 `GENERATING` 이 부분
   * 유니크를 잡고 있어 **사용자가 다시 올리지도 못한다** — 재시도하라고 안내해 놓고 문을
   * 잠그는 셈이 된다.
   *
   * @throws {AppException} NFT_GENERATION_UNAVAILABLE
   */
  private async handOffToGpu(
    mintId: bigint,
    image: Buffer,
    teamKey: string,
    gender: GpuGender,
  ): Promise<string> {
    try {
      return await this.gpu.startGeneration(
        mintId,
        toImageDataUri(image),
        teamKey,
        gender,
      );
    } catch (cause) {
      this.logger.error(
        `GPU 생성 시작 실패 — nftMintId=${mintId.toString()} ${
          cause instanceof Error ? cause.message : String(cause)
        }`,
      );

      await this.prisma.nftMint.updateMany({
        where: { id: mintId, status: GENERATING },
        data: {
          status: FAILED,
          generationFailReason: 'GPU 가 생성 요청을 받지 못했다',
        },
      });

      throw new AppException(
        ERROR_CODES.NFT_GENERATION_UNAVAILABLE,
        HttpStatus.BAD_GATEWAY,
        '지금은 카드를 만들 수 없습니다. 잠시 뒤 사진을 다시 올려 주세요.',
      );
    }
  }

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
   * 사용자의 **현재** 발행 상태를 돌려준다.
   *
   * ## 어느 행이 "현재" 인가 — 순서가 곧 규칙이다
   *
   * 1인 1민팅이지만 실패·만료 행이 쌓일 수 있어 우선순위가 필요하다.
   *
   * ```text
   * ① imageCid 가 있는 행          부분 유니크 인덱스가 최대 1개를 보장한다
   * ② GENERATING · DECIDING 중 최신
   * ③ 그 밖의 최신 (FAILED · EXPIRED 이력)
   * ④ 없으면 status = null
   * ```
   *
   * 🔴 **① 이 ② 보다 먼저다.** 되돌릴 수 없는 구간에 들어간 발행이 있으면 그것이 언제나
   * "현재" 여야 한다 — 그 사용자는 이미 마일리지를 냈고 재발행이 잠겨 있다.
   *
   * 앞에서 걸리면 뒤를 묻지 않는다. ① 은 부분 유니크 인덱스를 그대로 타므로 가장 흔한
   * 경로가 가장 싸다.
   *
   * @param userId 조회하는 사용자 (세션 값)
   * @returns 현재 상태. 발행을 시작한 적이 없으면 모든 칸이 `null`
   */
  async findStatus(userId: bigint): Promise<NftMintStatusResponseDto> {
    const pinned = await this.prisma.nftMint.findFirst({
      where: { userId, imageCid: { not: null } },
      select: STATUS_SELECT,
    });
    if (pinned !== null) return this.toStatusDto(pinned);

    const active = await this.prisma.nftMint.findFirst({
      where: { userId, status: { in: [GENERATING, DECIDING] } },
      orderBy: { createdAt: 'desc' },
      select: STATUS_SELECT,
    });
    if (active !== null) return this.toStatusDto(active);

    const latest = await this.prisma.nftMint.findFirst({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: STATUS_SELECT,
    });

    return latest === null ? NO_MINT : this.toStatusDto(latest);
  }

  /**
   * 결정 대기 중인 생성 결과를 data URI 로 돌려준다.
   *
   * ⚠️ **`DECIDING` 구간 전용이다.** 민팅이 확정되면 이미지는 비워지고, 화면은 IPFS
   * 게이트웨이에서 직접 읽는다. 비워진 행은 404 다.
   *
   * 🔴 `select` 에 `sourceImage` 를 넣지 않는다 — 얼굴 원본 사진이라 실어 나를 이유가 없다.
   *
   * @param userId 조회하는 사용자 (세션 값)
   * @param mintId 생성 결과를 담고 있는 발행 행
   * @returns `data:image/png;base64,…` 형태의 문자열
   * @throws {AppException} NOT_FOUND 행이 없거나 남의 행이거나 이미지가 비어 있을 때
   */
  async loadGeneratedImage(
    userId: bigint,
    mintId: bigint,
  ): Promise<GeneratedImageResponseDto> {
    const row = await this.prisma.nftMint.findUnique({
      where: { id: mintId },
      select: { userId: true, generatedImage: true },
    });

    // 남의 행과 없는 행은 **같은 404** 다 — 기존 `loadForMint` 와 같은 규약.
    // 이미지가 비어 있는 것도 같은 404 로 모은다: 셋을 가르면 남의 발행이 어느 단계인지가
    // 응답 코드로 새어 나간다.
    if (row === null || row.userId !== userId || row.generatedImage === null) {
      throw new AppException(
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        '볼 수 있는 생성 결과가 없습니다.',
      );
    }

    // 형식이 PNG 인 것은 파이프라인 전체의 전제다 — 업로드도 `<mintId>.png` 로 올린다.
    const base64 = Buffer.from(row.generatedImage).toString('base64');

    return { image: `data:image/png;base64,${base64}` };
  }

  /**
   * 결정 대기 중인 생성 결과를 사용자가 지금 폐기한다 (S15P21A503-852).
   *
   * ## 만료 배치를 당겨 쓰는 것이다
   *
   * `NftExpiryService` 가 30분 뒤 하는 일과 **결과가 같다** — 이미지를 비우고 `EXPIRED` 로
   * 내린다. 그래서 새 상태값을 만들지 않았다. 사용자가 버린 것과 시간이 지나 버려진 것은
   * 남는 것이 같은데, 값을 늘리면 `@app/shared`·화면 라벨·부분 유니크 인덱스 조건이 함께
   * 늘어난다.
   *
   * ## 폐기 하나로 "다시 만들기" 까지 열린다
   *
   * 재업로드를 막고 있는 것은 앱이 아니라 부분 유니크 인덱스 `nft_mints_user_active_unique`
   * (`WHERE status IN ('GENERATING','DECIDING')`)다. `EXPIRED` 는 그 조건 밖이라 **이 갱신이
   * 끝나는 순간 같은 사용자가 사진을 다시 올릴 수 있다.** 엔드포인트를 하나만 두는 이유다.
   *
   * ## 🔴 `DECIDING` 만 건드린다
   *
   * `MINTING` 이후는 **이미 마일리지가 빠지고 IPFS 에 올라간** 행이다. 지우면 사용자는 돈을
   * 냈는데 NFT 도 없고 되돌릴 근거도 사라진다. `imageCid: null` 을 조건에 함께 싣는 것도
   * 같은 이유다 — 상태로도 걸러지지만, 두 값이 어긋난 행이 생기더라도 **핀된 것은 절대
   * 건드리지 않는다.** `nft-expiry.service.ts` 가 같은 조건을 같은 이유로 쓴다.
   *
   * ## 선검사와 갱신 조건을 둘 다 둔다
   *
   * 선검사만으로는 만료 배치·중복 요청과 경합한다. 갱신 조건만으로는 404 와 409 를 가를 수
   * 없다 — 둘 다 `count === 0` 이다. `submitSignature` 가 이미 같은 짝을 쓴다.
   *
   * ⚠️ **만료 배치가 한발 먼저 내린 행은 409 다.** 사용자가 원한 결과는 이미 이뤄졌지만
   * 상태가 `DECIDING` 이 아니라 거절된다. 화면을 새로 고치면 `EXPIRED` 가 보이고 재업로드도
   * 열려 있어 갇히지는 않는다.
   *
   * @param userId 폐기하는 사용자 (세션 값)
   * @param mintId 결정 대기 중인 발행 행
   * @throws {AppException} NOT_FOUND 행이 없거나 남의 행일 때
   * @throws {AppException} NFT_MINT_NOT_READY `DECIDING` 이 아닐 때
   */
  async discard(userId: bigint, mintId: bigint): Promise<void> {
    const row = await this.prisma.nftMint.findUnique({
      where: { id: mintId },
      // `generatedImage` 를 읽지 않는다 — 비우기만 하면 되는데 수 MB 를 실어 올 이유가 없다.
      select: { userId: true, status: true },
    });

    // 남의 행과 없는 행은 **같은 404** 다 — `loadGeneratedImage` 와 같은 규약.
    // 메시지도 `toNftMintId` 의 범위 초과 404 와 같은 문자열이다. 다르면 그 차이만으로
    // "그 ID 대는 존재한다" 가 새어 나간다.
    if (row === null || row.userId !== userId) {
      throw new AppException(
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        '볼 수 있는 생성 결과가 없습니다.',
      );
    }

    if (row.status !== DECIDING) throw this.notDecidable();

    const discarded = await this.prisma.nftMint.updateMany({
      // 🔴 `status`·`imageCid` 를 조건에 실어 **낙관적 잠금**으로 쓴다. 위 선검사와 이 사이에
      //    만료 배치나 민팅이 끼어들면 0행이 되어 아무것도 바꾸지 않는다.
      where: { id: mintId, userId, status: DECIDING, imageCid: null },
      data: { generatedImage: null, status: EXPIRED },
    });

    if (discarded.count === 0) throw this.notDecidable();
  }

  /** 폐기할 수 있는 상태가 아니다. 선검사와 갱신 경합이 **같은 응답**을 내야 해서 한곳에 둔다. */
  private notDecidable(): AppException {
    return new AppException(
      ERROR_CODES.NFT_MINT_NOT_READY,
      HttpStatus.CONFLICT,
      '지금은 폐기할 수 있는 상태가 아닙니다.',
    );
  }

  /**
   * 조회한 행을 응답 모양으로 바꾼다.
   *
   * `BigInt` 는 여기서 문자열로 바꾼다. `ResponseInterceptor` 도 직렬화 단계에서 같은 일을
   * 하지만 그쪽은 **정밀도 유실을 막는 안전망**이고, 응답 타입을 실제로 맞추는 것은
   * 서비스 몫이다 — `users.service.ts` 와 같은 방식이다. 캐스트로 타입만 속이면 DTO 가
   * 선언한 `string` 과 런타임 값이 갈린다.
   */
  private toStatusDto(row: {
    id: bigint;
    status: string;
    imageCid: string | null;
    tokenId: bigint | null;
    txHash: string | null;
    createdAt: Date;
  }): NftMintStatusResponseDto {
    return {
      mintId: row.id.toString(),
      status: row.status as NftMintStatus,
      imageCid: row.imageCid,
      tokenId: row.tokenId?.toString() ?? null,
      txHash: row.txHash,
      decideExpiresAt:
        row.status === DECIDING
          ? new Date(
              row.createdAt.getTime() + this.decideMinutes * MS_PER_MINUTE,
            ).toISOString()
          : null,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /**
   * 업로드 선검사 (S15P21A503-758). **보증이 아니다** — `startGeneration` 머리말 참고.
   *
   * 한 번의 조회로 두 거절을 가른다. `imageCid` 가 있으면 *"기회를 다 썼다"* 이고, 없으면
   * *"이미 하고 있다"* 다 — **화면이 할 일이 달라서** 코드를 가른다.
   *
   * @param userId 올리는 사용자
   * @throws {AppException} NFT_ALREADY_MINTED · NFT_MINT_IN_PROGRESS
   */
  private async assertCanStart(userId: bigint): Promise<void> {
    const existing = await this.prisma.nftMint.findFirst({
      where: {
        userId,
        OR: [
          { imageCid: { not: null } },
          { status: { in: [GENERATING, DECIDING] } },
        ],
      },
      // `Bytes` 를 넣지 않는다 (`GATE_SELECT` 와 같은 이유). 판정에 두 칸이면 충분하다.
      select: { status: true, imageCid: true },
    });

    if (existing === null) return;

    if (existing.imageCid !== null) {
      throw new AppException(
        ERROR_CODES.NFT_ALREADY_MINTED,
        HttpStatus.CONFLICT,
        '이미 카드를 발행했습니다.',
      );
    }

    throw this.inProgress();
  }

  /**
   * 응원 구단을 읽는다. 없으면 접수를 거절한다 (S15P21A503-759, 계약 -816).
   *
   * GPU 가 **어느 구단 유니폼을 입힐지** 알아야 해서 `team_key` 가 필수다. 값은
   * `users.supportedTeam` 이고 `KBO_TEAMS` 코드와 형식이 같아 **변환표가 없다.**
   *
   * 🔴 **`null` 과 목록 밖 값을 같은 거절로 모은다.** 사용자가 할 일이 *"구단을 (다시)
   * 고르는 것"* 하나로 같다 — 판정은 `isUsableTeamKey` 가 한곳에서 한다.
   *
   * ⚠️ **검사이면서 조달이다.** 같은 요청 안에서 GPU 를 부르므로 여기서 읽은 값이 그대로
   * 실려 나간다 — 읽는 시점과 보내는 시점이 갈리지 않아, -759 초안이 걱정했던
   * *"업로드 뒤 구단이 바뀌는"* 경합이 **성립하지 않는다.**
   *
   * @param userId 올리는 사용자
   * @returns GPU 에 보낼 `team_key`
   * @throws {AppException} NFT_MINT_TEAM_REQUIRED
   */
  private async requireTeamKey(userId: bigint): Promise<string> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { supportedTeam: true },
    });

    // 사용자가 없는 경우는 여기서 다루지 않는다 — 세션이 가리키는 id 이고, 없으면
    // 아래 INSERT 가 FK 로 막는다. 여기서 404 를 새로 만들면 판정이 두 곳이 된다.
    if (user !== null && isUsableTeamKey(user.supportedTeam)) {
      return user.supportedTeam;
    }

    throw new AppException(
      ERROR_CODES.NFT_MINT_TEAM_REQUIRED,
      HttpStatus.UNPROCESSABLE_ENTITY,
      '응원 구단을 먼저 선택해 주세요.',
    );
  }

  /**
   * INSERT 가 진행 중 부분 유니크에 걸렸을 때 409 로 옮긴다.
   *
   * 🔴 **이 경로가 진짜 보증이다.** 선검사와 INSERT 사이에 같은 사용자의 다른 요청이
   * 들어오면 선검사는 둘 다 통과한다 — 막는 것은 인덱스뿐이다.
   * `claims.service.ts` 의 `toAcceptError` 와 같은 구조다.
   *
   * 여기서 걸릴 수 있는 유니크는 **하나뿐**이다. 핀 관문 인덱스는 `imageCid IS NOT NULL`
   * 조건부인데 이 INSERT 는 그 칸을 채우지 않는다.
   */
  private toStartError(cause: unknown): unknown {
    if (
      cause instanceof Prisma.PrismaClientKnownRequestError &&
      cause.code === 'P2002'
    ) {
      return this.inProgress();
    }
    return cause;
  }

  /** 진행 중 거절. 선검사와 유니크 위반이 **같은 응답**이어야 한다. */
  private inProgress(): AppException {
    return new AppException(
      ERROR_CODES.NFT_MINT_IN_PROGRESS,
      HttpStatus.CONFLICT,
      '이미 진행 중인 발행이 있습니다.',
    );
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
    await this.unpin(pinned.id, `관문 실패 후 (cid=${pinned.cid})`);
  }
}
