import type {
  MintResult,
  NftCardGender,
  NftMint,
  SubmitSignatureRequest,
} from '@/features/nft-cards/model/types'

/**
 * 화면이 호출하는 유일한 NFT 발행 경계.
 *
 * 서명은 이 포트에 없다. 지갑 호출은 `features/wallet` 소관이고 화면이 그 사이를 잇는다
 * (`claims` 와 같은 구조).
 *
 * `AbortSignal` 은 조회만 받는다 (코드 규칙 9). 쓰기 셋은 끊어도 서버에서 일어난 일이
 * 취소되지 않아, 실제로 벌어진 일을 사용자에게 못 알려주는 상태가 된다.
 */
export interface NftMintsAdapter {
  /** 내 발행 현재 상태. **이력이 없어도 성공**하고 그때 `status` 가 `null` 이다. */
  getStatus(userId: string, signal?: AbortSignal): Promise<NftMint>
  /**
   * 사진을 올려 발행을 시작한다. **되돌릴 수 있는 구간이다** — 마일리지도 빠지지 않고
   * IPFS 에도 올라가지 않는다.
   *
   * `gender` 는 화면이 받아서 넘긴다 (S15P21A503-875). 구단과 달리 서버에 정본이 없다.
   */
  uploadPhoto(userId: string, file: File, gender: NftCardGender): Promise<NftMint>
  /** 결정 대기 중인 생성 결과. `<img src>` 에 넣는 data URI 한 개. */
  getGeneratedImage(userId: string, mintId: string, signal?: AbortSignal): Promise<string>
  /**
   * 🔴 **되돌릴 수 없다.** 성공하면 마일리지가 빠지고 이미지가 IPFS 에 영구히 올라간다.
   * 돌아온 서명 문서로 서명해 `submitSignature` 까지 가야 실제 발행이 나간다.
   */
  mint(userId: string, mintId: string): Promise<MintResult>
  /** 서명 접수. **이것이 성공해야 워커가 체인 전송을 시작한다.** 덮어쓸 수 없다. */
  submitSignature(
    userId: string,
    mintId: string,
    request: SubmitSignatureRequest,
  ): Promise<NftMint>
  /**
   * 생성 결과를 지금 폐기한다. 30분 만료를 당겨서 하는 것이다.
   *
   * BE `DELETE /users/{userId}/nft-mints/{mintId}` 와 짝이다 (S15P21A503-852 에서 붙었다).
   * `DECIDING` 만 받고, 그 밖의 상태는 409 다.
   */
  discard(userId: string, mintId: string): Promise<void>
}
