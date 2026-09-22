/**
 * @file PinataPort
 * @description IPFS(Pinata) 연동 포트. NFT 이미지 업로드와 경합 정리용 삭제 계약을 정의한다.
 */

/**
 * 핀된 파일 하나 (S15P21A503-716).
 *
 * ## 🔴 두 값을 **함께** 들고 다닌다
 *
 * `cid` 는 컨트랙트에 들어갈 값이고, `id` 는 **지울 때 필요한 값**이다. 삭제 엔드포인트가
 * CID 가 아니라 이 id 를 받으므로, **`id` 를 잃으면 그 파일을 영영 정리할 수 없다**
 * (`pinata_integration.md` §3). 무료 플랜의 파일 수 한도가 500개라 정리하지 못한 파일이
 * 쌓이면 그대로 상한이 된다.
 *
 * 그래서 포트가 둘을 **한 객체로** 돌려준다 — 하나만 돌려줄 수 있게 두면 호출자가 그중
 * 하나만 저장하는 실수가 성립한다.
 */
export interface PinnedFile {
  /**
   * 내용 주소. **`ipfs://` 접두사를 붙이지 않는다** — 온체인에 넣을 때 조립하는 것은
   * 컨트랙트·호출자 몫이고, 게이트웨이 주소로 바꾸는 것은 FE 가 한다
   * (`pinata_integration.md` §6).
   */
  cid: string;
  /** 🔴 삭제에 필요한 Pinata 파일 id. **CID 로는 지울 수 없다.** */
  id: string;
}

/**
 * IPFS(Pinata) 연동 포트.
 *
 * ## 쓰는 API 가 둘뿐이다
 *
 * 발행 절차(`pinata_integration.md` §5)에서 이 포트가 맡는 자리는 ②와 ④다.
 *
 * ```text
 * ① 진행 중 행 확인
 *       ↓
 * ② Pinata 업로드        ← upload()
 *       ↓
 * ③ imageCid 기록        관문 (nft_mints 부분 유니크 인덱스, S15P21A503-715)
 *       ↓
 * ④ 실패하면 unpin       ← remove()
 *       ↓
 * ⑤ 체인 전송
 * ```
 *
 * ⚠️ **열람은 이 포트가 하지 않는다.** 게이트웨이 URL 조립은 FE 몫이라고 문서 §6 이
 * 못 박았고, 컨트랙트에도 게이트웨이 주소를 넣지 않는다(업체에 영구히 묶인다).
 *
 * ⚠️ **재시도를 하지 않는다.** 같은 바이트가 항상 같은 CID 라 재시도 자체는 안전하지만
 * (문서 §3), **언제 다시 부를지는 파이프라인이 정한다.**
 */
export interface PinataPort {
  /**
   * 이미지를 공개(public) 네트워크에 올린다.
   *
   * @param image 올릴 바이트. 민팅이 확정된 생성 이미지다
   * @param fileName Pinata 대시보드에서 보일 이름. 내용 주소와는 무관하다
   * @throws {PinataError} 전송 실패 · 비정상 응답 · 형식 불일치
   */
  upload(image: Uint8Array, fileName: string): Promise<PinnedFile>;

  /**
   * 파일을 지운다. **이미 없는 파일에도 안전하다(멱등).**
   *
   * 🔴 **회수가 아니다.** 우리 핀을 떼는 것이지 네트워크에서 지우는 것이 아니다 —
   * 이미 전파됐다면 CID 를 아는 누구나 계속 가져갈 수 있다. **관문 경합 직후 정리에만**
   * 쓴다(문서 §4, ADR-0014 §근거 2).
   *
   * @param fileId {@link PinnedFile.id}
   * @throws {PinataError} 404 를 **제외한** 실패
   */
  remove(fileId: string): Promise<void>;
}

/**
 * Pinata 연동 실패.
 *
 * 🔴 **이 오류의 메시지에 `PINATA_JWT` 가 들어가면 안 된다.** 토큰은 `Authorization`
 * 헤더에만 쓰고, 메시지에는 URL · 상태 코드 · 응답 본문만 싣는다. 요청 객체(`init`·
 * `headers`)를 문자열화하면 그 순간 로그로 샌다 — `http-pinata.adapter.spec.ts` 가
 * 그것을 테스트로 막는다.
 */
export class PinataError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PinataError';
  }
}

/** PinataPort DI 토큰 */
export const PINATA_PORT = Symbol('PINATA_PORT');
