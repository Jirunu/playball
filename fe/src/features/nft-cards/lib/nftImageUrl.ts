import { apiBaseUrl } from '@/app/api/client'

/**
 * 카드 이미지 열람 경로 조립 (S15P21A503-854).
 *
 * ## 화면은 IPFS 게이트웨이를 모른다
 *
 * 예전에는 이 자리에 `gateway.pinata.cloud` 상수가 있었고 화면이 `게이트웨이 + /ipfs/ + CID`
 * 를 조립했다. 그러면 **게이트웨이가 죽었을 때 번들을 다시 빌드·배포해야** 바꿀 수 있다 —
 * 시연 도중에 할 수 있는 일이 아닌데, 공용 게이트웨이의 속도 제한은 우리 통제 밖이다
 * (S15P21A503-704 가 `ipfs.io` 에서 429 실측).
 *
 * 지금은 **우리 서버 경로**를 만들고, 서버가 `302` 로 게이트웨이에 넘긴다
 * (`be/src/modules/nft/nft-images.controller.ts`). 게이트웨이를 갈아끼우려면 서버 env 한 줄을
 * 고치고 백엔드만 재시작하면 된다.
 *
 * ## ⚠️ 서버가 이미지를 날라 주는 것이 아니다
 *
 * 리다이렉트만 낸다. 실제 바이트는 **브라우저가 게이트웨이에서 직접** 받는다 — 우리 서버는
 * 프록시가 아니고, 5MB 이미지가 백엔드를 지나가지 않는다.
 *
 * ## 🔴 조회 응답에는 URL 이 없다 — CID 를 받아 여기서 만든다
 *
 * 카드 상태 조회는 5초마다 폴링되고 프로필 조회는 개인정보를 싣는다. 표시용 URL 을 그 응답에
 * 얹지 않기로 했다. 화면이 아는 것은 CID 뿐이고, 그것으로 이 경로를 만든다.
 */

/** 서버의 리다이렉트 엔드포인트. `be/src/modules/nft/nft-images.controller.ts` 와 짝이다. */
const NFT_IMAGE_PATH = '/api/v1/nft-images'

/** 온체인 `tokenURI()` 가 쓰는 접두사. 우리 API 는 붙이지 않지만 방어적으로 벗긴다. */
const IPFS_SCHEME = 'ipfs://'

/**
 * CID 를 `<img src>` 에 넣을 수 있는 주소로 바꾼다.
 *
 * 🔴 **쿼리스트링을 붙이지 않는다.** CID 가 내용의 해시라 **같은 URL 이 다른 내용을 줄 수
 * 없어** 캐시하기에 완벽한데, `?t=…` 하나가 그 이점을 통째로 버린다
 * (`docs/pinata_integration.md` §6).
 *
 * `apiBaseUrl` 을 붙이는 것이 중요하다 — 개발에서는 백엔드가 **다른 오리진**
 * (`http://localhost:3000`)이라, 상대 경로만 쓰면 프런트 서버로 가서 404 가 된다.
 *
 * @param cid Pinata 에 핀된 이미지의 CID
 * @returns 우리 서버의 리다이렉트 주소
 */
export function nftImageUrl(cid: string): string {
  const bare = cid.startsWith(IPFS_SCHEME) ? cid.slice(IPFS_SCHEME.length) : cid
  return `${apiBaseUrl}${NFT_IMAGE_PATH}/${encodeURIComponent(bare)}`
}
