// NFT 카드 발행. 상태와 비용을 `fe` 와 `be` 가 함께 쓴다 (S15P21A503-760).
//
// **왜 공용인가** — ADR-0016 이 비용 상수의 위치를 이 티켓에 넘기면서 *"FE 가 화면에 비용을
// 보여줘야 하면 공용"* 이라는 기준을 줬다. FE 티켓 둘(-766 업로드 화면 · -767 민팅 서명
// 화면)이 **비용과 상태를 모두 화면에 보여준다.** 그래서 공용이다.
//
// `statuses.ts` 와 같은 방식으로 `as const` 배열 + 인덱스 유니온을 쓴다. TS `enum` 은
// `fe` 의 `erasableSyntaxOnly` 와 함께 쓸 수 없다.

/**
 * 발행 한 건의 상태.
 *
 * ```text
 * GENERATING ─→ DECIDING ─→ MINTING ─→ MINTED
 *                    │           └────→ FAILED
 *                    └──────────────→ EXPIRED
 * ```
 *
 * | 상태 | 뜻 | 되돌릴 수 있나 |
 * |---|---|---|
 * | `GENERATING` | AI 가 이미지를 만드는 중 | ⭕ |
 * | `DECIDING` | 결과를 보여주고 사용자의 선택을 기다린다 (30분) | ⭕ |
 * | `MINTING` | 🔴 **핀·차감이 끝났다.** 체인 전송을 기다린다 | ❌ |
 * | `MINTED` | 체인에 토큰이 생겼다 | ❌ |
 * | `FAILED` | 체인 전송이 **확실히** 실패했다. 마일리지를 돌려준다 | — |
 * | `EXPIRED` | 30분 안에 결정하지 않아 생성 결과를 폐기했다 | — |
 *
 * 🔴 **`DECIDING` 과 `MINTING` 사이가 경계다.** `MINTING` 부터는 마일리지가 빠졌고 이미지가
 * IPFS 에 올라가 있다 — 만료 배치가 이 상태를 건드리면 **사용자는 돈을 냈는데 NFT 도 없고
 * 되돌릴 근거도 사라진다** (ADR-0014 §결과).
 *
 * ⚠️ **DB 는 이 값을 강제하지 않는다.** `nft_mints.status` 가 `VarChar(20)` 이고 FK 도 CHECK 도
 * 없다 (`user_consents.type` 과 같다). 오타를 막는 곳은 이 파일뿐이다.
 */
export const NFT_MINT_STATUSES = [
  'GENERATING',
  'DECIDING',
  'MINTING',
  'MINTED',
  'FAILED',
  'EXPIRED',
] as const;
export type NftMintStatus = (typeof NFT_MINT_STATUSES)[number];

/**
 * 발행 1회에 드는 마일리지 (S15P21A503-717, ADR-0016 §결정 1).
 *
 * 1,000 인 근거는 현재 값들의 눈금이다 — 적립이 베팅액의 10%, 응모 단가가 100·150·200 MLG
 * 이므로 **응모 5~10회분이고 베팅 누적 10,000 포인트**에 해당한다. "사용자당 한 번뿐인
 * 기념품" 의 위상에 맞춘 값이다.
 *
 * 🔴 **이 값을 바꿔도 과거 차감액은 왜곡되지 않는다.** 차감 시점 금액이
 * `nft_mints.spentMileage` 에 스냅샷으로 남기 때문이다 — `mileage_grants.amount` 가 적립률
 * 변경에 대비하는 것과 같은 구조다. 상수와 스냅샷은 배타가 아니라 짝이다.
 *
 * ⚠️ **실사용 데이터로 검증된 값이 아니다.** 시연에서 아무도 못 모으면 낮춰야 한다.
 */
export const NFT_MINT_COST = 1_000n;
