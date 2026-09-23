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
 * 카드 사진을 요청할 **가로 픽셀** (S15P21A503-912).
 *
 * 🔴 **백엔드 허용 목록과 같은 값이어야 한다** (`nft-images.controller.ts` 의
 * `ALLOWED_WIDTHS`). 다른 값을 보내면 400 이 아니라 **원본(949KB)** 이 와서 조용히 느려진다.
 *
 * 값은 **CSS 크기 × 2**(레티나)에서 왔다.
 *
 * | 자리 | CSS | 2x | 고른 값 |
 * |---|---|---|---|
 * | 목록 카드 · 헤더 아바타 | 48 · 32 | 96 · 64 | `sm` 96 |
 * | 시상대 2·3위 | 96 | 192 | `md` 192 |
 * | 시상대 1위 · 상세 카드 | 128 · 144 | 256 · 288 | `lg` 288 |
 *
 * ⚠️ `nftImageUrl` 바로 옆에 둔다 — **둘 다 백엔드 계약에 묶여 있어** 한쪽만 고치면 어긋난다.
 */
export const CARD_IMAGE_WIDTH = { sm: 96, md: 192, lg: 288 } as const

/**
 * CID 를 `<img src>` 에 넣을 수 있는 주소로 바꾼다.
 *
 * 🔴 **캐시를 깨는 쿼리스트링을 붙이지 않는다.** CID 가 내용의 해시라 **같은 URL 이 다른
 * 내용을 줄 수 없어** 캐시하기에 완벽한데, `?t=…` 하나가 그 이점을 통째로 버린다
 * (`docs/pinata_integration.md` §6).
 *
 * ## 축소본은 그 규칙을 어기지 않는다 (S15P21A503-912)
 *
 * `width` 는 **그리는 자리의 크기**라 값이 고정이다. 같은 CID + 같은 폭이면 언제나 같은
 * 주소, 같은 바이트라 캐시가 그대로 완벽하다 — 금지 대상인 *"값이 매번 달라지는 쿼리"* 와
 * 정반대다. 오히려 받는 양이 949KB → 1.8KB 라 **캐시가 더 잘 듣는다.**
 *
 * 🔴 **재시도용으로 이 인자를 쓰지 않는다.** 폭을 흔들어 이미지를 다시 받게 하는 순간
 * 그것이 곧 `?t=…` 이고, 위 규칙을 어기는 것이 된다.
 *
 * ## 폭은 서버가 아는 값만 받는다
 *
 * 서버가 허용 목록(`96 · 192 · 288`)으로 거른다 — 공개 엔드포인트라 임의 폭이 통과하면
 * Pinata 변환 할당량이 샌다. **목록에 없으면 400 이 아니라 원본**이 오므로, 여기서 틀린
 * 값을 보내도 사진은 뜬다(느릴 뿐이다).
 *
 * `apiBaseUrl` 을 붙이는 것이 중요하다 — 개발에서는 백엔드가 **다른 오리진**
 * (`http://localhost:3000`)이라, 상대 경로만 쓰면 프런트 서버로 가서 404 가 된다.
 *
 * @param cid Pinata 에 핀된 이미지의 CID
 * @param width 축소본 가로 픽셀. **생략하면 원본**이고 쿼리도 붙지 않는다
 * @returns 우리 서버의 리다이렉트 주소
 */
export function nftImageUrl(cid: string, width?: number): string {
  const bare = cid.startsWith(IPFS_SCHEME) ? cid.slice(IPFS_SCHEME.length) : cid
  const url = `${apiBaseUrl}${NFT_IMAGE_PATH}/${encodeURIComponent(bare)}`

  return width === undefined ? url : `${url}?w=${width}`
}
