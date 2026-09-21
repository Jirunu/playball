/**
 * IPFS 열람 URL 조립. 순수함수만 둔다 — 아무것도 import 하지 않는다 (코드 규칙 5).
 *
 * ## 왜 전용 게이트웨이(`<이름>.mypinata.cloud`)를 쓰지 않나
 *
 * **기능상 필요가 없다.** BE 가 `network=public` 으로 올리므로
 * (`be/src/clients/pinata/adapters/http-pinata.adapter.ts`) 이미지는 IPFS 공개망에 있고
 * CID 만 알면 **어느 게이트웨이로든 읽힌다.** 전용 도메인의 실익은 속도와 rate limit 뿐이다.
 * (private 으로 올렸다면 달랐다 — 그때는 전용 게이트웨이가 유일한 경로다.)
 *
 * 실측 근거도 있다 — S15P21A503-704 가 *"`gateway.pinata.cloud` 는 200 이지만 `ipfs.io` 는
 * 429"* 를 남겼고, S15P21A503-716 이 공용으로 `network=public` 검증을 끝냈다.
 *
 * ## 왜 환경변수가 아닌가
 *
 * `VITE_*` 는 **빌드 시점에 번들로 인라인**된다. 값을 바꾸려면 어차피 재빌드·재배포라
 * **상수를 고치는 것과 비용이 같다.** 환경변수가 이기는 경우는 환경마다 값이 달라야 할
 * 때인데, dev·prod 가 다른 게이트웨이를 쓸 이유가 없다.
 *
 * 반대로 대가는 있다 — S15P21A503-633 · -747 에서 키 하나가 네 파일(`.env.example` ·
 * `Dockerfile` ARG · ENV · `fe.build.args`)에서 어긋나 **번들이 조용히 죽었다.** 안 그래도
 * 되는 곳에 그 면적을 늘리지 않는다 (CLAUDE.md §2-2).
 *
 * 바꿔야 할 날이 오면 아래 한 줄이다.
 */
const GATEWAY = 'https://gateway.pinata.cloud'

/** 온체인 `tokenURI()` 가 쓰는 접두사. 우리 API 는 붙이지 않지만 방어적으로 벗긴다. */
const IPFS_SCHEME = 'ipfs://'

/**
 * CID 를 `<img src>` 에 넣을 수 있는 열람 URL 로 바꾼다.
 *
 * 🔴 **쿼리스트링을 붙이지 않는다.** CID 가 내용의 해시라 **같은 URL 이 다른 내용을 줄 수
 * 없어** 캐시하기에 완벽한데, `?t=…` 하나가 그 이점을 통째로 버린다
 * (`docs/pinata_integration.md` §6, 티켓 완료 기준 3).
 *
 * `ipfs://` 접두사는 우리 API 응답에 **없다** — `NftMintStatusResponseDto` 가 *"열람 URL
 * 조립은 화면 몫"* 이라며 CID 원문을 준다. 그래도 벗겨 내는 것은 계약이 바뀌었을 때 화면이
 * 깨지는 대신 살아남게 하기 위해서다.
 *
 * @param cid Pinata 에 핀된 이미지의 CID
 * @returns 게이트웨이 열람 URL
 */
export function ipfsImageUrl(cid: string): string {
  const bare = cid.startsWith(IPFS_SCHEME) ? cid.slice(IPFS_SCHEME.length) : cid
  return `${GATEWAY.replace(/\/+$/, '')}/ipfs/${bare}`
}
