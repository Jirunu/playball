/**
 * @file ipfs-image-url.ts
 * @description CID 를 브라우저가 바로 쓸 수 있는 IPFS 게이트웨이 열람 URL 로 바꾸는 순수함수.
 */

/** 온체인 `tokenURI()` 가 쓰는 접두사. 우리 DB 는 붙이지 않지만 방어적으로 벗긴다. */
const IPFS_SCHEME = 'ipfs://';

/**
 * CID 를 `<img src>` 에 그대로 넣을 수 있는 열람 URL 로 바꾼다 (S15P21A503-854).
 *
 * ## 왜 서버가 조립하나
 *
 * 예전에는 화면이 조립했고, 게이트웨이 주소도 화면의 상수였다. 그 상수를 서버로 옮기면
 * **게이트웨이가 죽었을 때 프런트엔드 재배포 없이 갈아끼울 수 있다** — 공용 게이트웨이의
 * 속도 제한은 우리 통제 밖이고(S15P21A503-704 가 `ipfs.io` 에서 429 실측), 시연 중
 * 이미지가 안 뜨는 것이 가장 곤란한 실패다.
 *
 * 그렇다면 **주소만 알려 주고 조립은 화면에 맡기는 방법**도 있었다. 그러지 않은 이유는
 * 화면 쪽이 훨씬 까다로워지기 때문이다 — 주소를 부팅 때 따로 받아 와야 하고, 늦게 도착하면
 * 이미 그려진 `<img>` 가 낡은 주소에 갇히며(모듈 변수는 React 상태가 아니다), 못 받았을 때의
 * 폴백 상수가 서버 기본값과 두 벌로 갈린다. **완성된 URL 을 데이터와 함께 보내면 그 셋이
 * 전부 사라진다.**
 *
 * ## ⚠️ 서버가 이미지를 받아 오는 것이 아니다
 *
 * 조립만 한다. 실제로 그 주소로 가는 것은 **브라우저**이고, 우리 서버는 이미지 바이트를
 * 만지지 않는다 (프록시가 아니다 — 계획서 `docs/plan/backend/S15P21A503-854-…` §1).
 *
 * ## 🔴 CID 를 이 URL 로 **대체하지 않는다**
 *
 * 응답은 CID 와 URL 을 함께 싣는다. 프로필 사진 설정이 URL 이 아니라 **CID** 를 받고
 * (`PATCH /users/{id}` 의 `profileImageCid`), 서명 대상인 `MintNftResponseDto.cid` 도
 * CID 원문이어야 한다. URL 로 갈아치우면 그 경로들이 끊긴다.
 *
 * @param baseUrl 게이트웨이 뿌리 주소 (`IPFS_GATEWAY_BASE_URL`). 끝의 `/` 는 벗긴다
 * @param cid 이미지의 CID. `null` 이면 `null` 을 돌려준다 — 부르는 쪽의 분기를 줄인다
 * @returns 열람 URL. `cid` 가 `null` 이면 `null`
 */
export function ipfsImageUrl(baseUrl: string, cid: string): string;
export function ipfsImageUrl(baseUrl: string, cid: null): null;
export function ipfsImageUrl(
  baseUrl: string,
  cid: string | null,
): string | null;
// 오버로드를 두는 이유: CID 가 있는 것이 확실한 자리(리다이렉트 컨트롤러)에서 `string | null`
// 을 받으면 **일어날 수 없는 null 분기**를 쓰게 된다. 호출자가 아는 것을 타입도 알게 한다.
export function ipfsImageUrl(
  baseUrl: string,
  cid: string | null,
): string | null {
  if (cid === null) return null;

  const bare = cid.startsWith(IPFS_SCHEME)
    ? cid.slice(IPFS_SCHEME.length)
    : cid;

  // 🔴 끝의 `/` 를 벗긴다. 값이 **사람이 손으로 편집하는 env** 에서 오므로
  // `https://gw/` 가 들어오면 `//ipfs/…` 가 된다.
  return `${baseUrl.replace(/\/+$/, '')}/ipfs/${bare}`;
}
