import type { NftMintsAdapter } from '@/features/nft-cards/adapters/nftMintsAdapterPort'
import {
  discard,
  fetchGeneratedImage,
  fetchMintStatus,
  mint,
  submitSignature,
  uploadPhoto,
} from '@/features/nft-cards/api/nftMintsApi'
import type {
  MintResult,
  NftCardGender,
  NftMint,
  SubmitSignatureRequest,
} from '@/features/nft-cards/model/types'

/** 백엔드 NFT 발행 API 를 부른다. 매핑과 검증은 전부 `api/` 에 있다. */
export class HttpNftMintsAdapter implements NftMintsAdapter {
  getStatus(userId: string, signal?: AbortSignal): Promise<NftMint> {
    return fetchMintStatus(userId, signal)
  }

  uploadPhoto(userId: string, file: File, gender: NftCardGender): Promise<NftMint> {
    return uploadPhoto(userId, file, gender)
  }

  getGeneratedImage(userId: string, mintId: string, signal?: AbortSignal): Promise<string> {
    return fetchGeneratedImage(userId, mintId, signal)
  }

  mint(userId: string, mintId: string): Promise<MintResult> {
    return mint(userId, mintId)
  }

  submitSignature(
    userId: string,
    mintId: string,
    request: SubmitSignatureRequest,
  ): Promise<NftMint> {
    return submitSignature(userId, mintId, request)
  }

  discard(userId: string, mintId: string): Promise<void> {
    return discard(userId, mintId)
  }
}
