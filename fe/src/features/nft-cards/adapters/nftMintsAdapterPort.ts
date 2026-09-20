import type { NftMint } from '@/features/nft-cards/model/types'

/**
 * 화면이 호출하는 유일한 NFT 발행 경계.
 *
 * **지금 두 개뿐인 것이 의도다** (S15P21A503-766). 이 티켓의 화면은 사진을 올리고 진행을
 * 지켜보는 데까지 한다. 민팅(`mint`)·서명 제출(`submitSignature`)·폐기(`discard`)는
 * 결정 화면(S15P21A503-767)이 쓸 때 더한다 — 쓰는 사람이 만든다.
 *
 * 서명은 이 포트에 없다. 지갑 호출은 `features/wallet` 소관이고 화면이 그 사이를 잇는다
 * (`claims` 와 같은 구조).
 *
 * `AbortSignal` 은 조회만 받는다 (코드 규칙 9).
 */
export interface NftMintsAdapter {
  /** 내 발행 현재 상태. **이력이 없어도 성공**하고 그때 `status` 가 `null` 이다. */
  getStatus(userId: string, signal?: AbortSignal): Promise<NftMint>
  /**
   * 사진을 올려 발행을 시작한다. **되돌릴 수 있는 구간이다** — 마일리지도 빠지지 않고
   * IPFS 에도 올라가지 않는다. 그 둘은 결정 화면의 민팅에서 한꺼번에 일어난다.
   */
  uploadPhoto(userId: string, file: File): Promise<NftMint>
}
