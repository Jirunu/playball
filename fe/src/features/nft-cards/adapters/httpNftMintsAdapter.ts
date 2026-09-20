import type { NftMintsAdapter } from '@/features/nft-cards/adapters/nftMintsAdapterPort'
import { fetchMintStatus, uploadPhoto } from '@/features/nft-cards/api/nftMintsApi'
import type { NftMint } from '@/features/nft-cards/model/types'

/** 백엔드 NFT 발행 API 를 부른다. 매핑과 검증은 전부 `api/` 에 있다. */
export class HttpNftMintsAdapter implements NftMintsAdapter {
  getStatus(userId: string, signal?: AbortSignal): Promise<NftMint> {
    return fetchMintStatus(userId, signal)
  }

  uploadPhoto(userId: string, file: File): Promise<NftMint> {
    return uploadPhoto(userId, file)
  }
}
