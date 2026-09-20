import type { NftMintStatus } from '@app/shared'

import { ApiError } from '@/app/api/client'
import type { NftMintsAdapter } from '@/features/nft-cards/adapters/nftMintsAdapterPort'
import { mapNftMint, parseNftMintResponse } from '@/features/nft-cards/api/nftMintsApi'
import {
  PHOTO_MAX_BYTES,
  PHOTO_MIME_TYPES,
  type NftMint,
} from '@/features/nft-cards/model/types'

/**
 * 🔴 **개발 확인용 스위치.** `null` 이 아니면 그 상태를 가진 발행이 이미 있는 것처럼
 * 행동한다.
 *
 * FE 에 테스트 러너가 없어서, `MINTED`(이미 발행함)·`FAILED` 같은 분기를 눈으로 볼 방법이
 * 이것뿐이다. 시간 전이만으로는 `MINTED` 에 닿을 수 없다 — 거기까지 가려면 민팅이 필요하고
 * 그것은 S15P21A503-767 이 만든다.
 *
 * ⚠️ **확인이 끝나면 `null` 로 되돌린다.** 켜 둔 채 커밋하면 목업 환경의 모든 사용자가
 * 업로드 화면에서 막힌다.
 */
const SEED_STATUS: NftMintStatus | null = null

/** 목업이 이미지를 "만드는" 데 쓰는 시간. 실제 GPU 는 수십 초 걸린다. */
const GENERATING_MS = 8_000

/** 결정 시간 30분. ADR-0014 가 정한 값이고 BE 만료 배치가 같은 기준을 본다. */
const DECIDE_WINDOW_MS = 30 * 60 * 1_000

type MockMint = { mintId: string; startedAt: number }

/**
 * 프론트 내부 목업. **사용자별로 하나**다 — 발행이 계정당 한 번이라 컬렉션이 아니다.
 *
 * 🔴 **타이머를 쓰지 않는다.** 업로드 **시각만 적어 두고** 읽을 때 경과로 상태를 계산한다.
 * `setTimeout` 으로 전이시키면 화면을 떠나는 순간 타이머가 사라져 상태가 `GENERATING` 에
 * 굳는다 — 폴링을 확인하려고 만든 목업이 정작 화면 이동에서 거짓말을 하게 된다.
 *
 * ⚠️ **브라우저를 새로고침하면 이 Map 이 비어 "발행한 적 없음" 으로 돌아간다.** 목업이
 * 메모리에만 있어서다. 다른 목업 어댑터도 같고, 저장소를 쓰는 목업을 새로 만들 이유가
 * 되지 못한다 — 화면 안에서의 전이는 시각 계산으로 이미 정확하다.
 */
export class MockNftMintsAdapter implements NftMintsAdapter {
  private readonly mints = new Map<string, MockMint>()
  private nextId = 1

  getStatus(userId: string): Promise<NftMint> {
    return Promise.resolve(this.read(userId))
  }

  uploadPhoto(userId: string, file: File): Promise<NftMint> {
    // 서버와 같은 코드로 거절한다. 화면의 오류 분기를 목업으로 확인할 수 있어야 한다.
    if (!(PHOTO_MIME_TYPES as readonly string[]).includes(file.type)) {
      return Promise.reject(
        new ApiError('NFT_IMAGE_UNSUPPORTED_TYPE', 400, 'PNG 또는 JPEG 파일만 올릴 수 있어요.'),
      )
    }
    if (file.size > PHOTO_MAX_BYTES) {
      return Promise.reject(
        new ApiError('NFT_IMAGE_TOO_LARGE', 400, '사진 크기는 5MB 까지예요.'),
      )
    }

    const current = this.read(userId)

    // 409 를 둘로 가르는 것이 계약이다 — 앞은 기회를 다 쓴 것이고 뒤는 지금 진행 중인 것이라
    // 화면이 해야 할 일이 다르다 (BE `codes.ts`).
    if (current.status === 'MINTING' || current.status === 'MINTED') {
      return Promise.reject(
        new ApiError('NFT_ALREADY_MINTED', 409, '이미 카드를 발행하셨어요.'),
      )
    }
    if (current.status === 'GENERATING' || current.status === 'DECIDING') {
      return Promise.reject(
        new ApiError('NFT_MINT_IN_PROGRESS', 409, '진행 중인 발행이 있어요.'),
      )
    }

    const mintId = String(this.nextId)
    this.nextId += 1
    this.mints.set(userId, { mintId, startedAt: Date.now() })

    return Promise.resolve(this.read(userId))
  }

  /**
   * 경과 시간으로 상태를 만든다. **목업도 `parseNftMintResponse` 를 거친다** — 우회하면
   * 검증되지 않은 모양이 화면에 닿고, 연동하는 날 그 차이가 드러난다 (코드 규칙 3).
   */
  private read(userId: string): NftMint {
    if (SEED_STATUS !== null) {
      return mapNftMint(
        parseNftMintResponse({
          mintId: '1',
          status: SEED_STATUS,
          imageCid: SEED_STATUS === 'MINTED' ? 'bafkreimockcidmockcidmockcidmockcid' : null,
          tokenId: SEED_STATUS === 'MINTED' ? '1' : null,
          txHash: null,
          decideExpiresAt:
            SEED_STATUS === 'DECIDING'
              ? new Date(Date.now() + DECIDE_WINDOW_MS).toISOString()
              : null,
          createdAt: new Date().toISOString(),
        }),
      )
    }

    const mint = this.mints.get(userId)
    if (mint === undefined) {
      // 발행을 시작한 적이 없다. 오류가 아니라 `status: null` 이다.
      return mapNftMint(
        parseNftMintResponse({
          mintId: null,
          status: null,
          imageCid: null,
          tokenId: null,
          txHash: null,
          decideExpiresAt: null,
          createdAt: null,
        }),
      )
    }

    const elapsed = Date.now() - mint.startedAt
    const expiresAt = mint.startedAt + GENERATING_MS + DECIDE_WINDOW_MS

    let status: NftMintStatus = 'GENERATING'
    if (elapsed >= GENERATING_MS + DECIDE_WINDOW_MS) status = 'EXPIRED'
    else if (elapsed >= GENERATING_MS) status = 'DECIDING'

    return mapNftMint(
      parseNftMintResponse({
        mintId: mint.mintId,
        status,
        imageCid: null,
        tokenId: null,
        txHash: null,
        decideExpiresAt: status === 'DECIDING' ? new Date(expiresAt).toISOString() : null,
        createdAt: new Date(mint.startedAt).toISOString(),
      }),
    )
  }
}
