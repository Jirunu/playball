/**
 * @file 수령 상태 판정 (Claim Status)
 * @description bets 의 세 컬럼 조합을 화면이 쓰는 단일 상태값으로 환산하는 순수 함수.
 */

/**
 * 수령 상태 5종 (S15P21A503-196).
 *
 * `@app/shared` 에 올리지 않는다. **DB 에 저장되는 값이 아니라 응답 시점에 계산되는 파생값**
 * 이고, 저장되는 상태(`BET_STATUSES` 등)와 성질이 다르다. 공유 패키지는 *"도메인 enum"*
 * (양쪽이 같은 값을 저장·대조하는 것)만 담는다는 규칙을 따른다.
 */
export const CLAIM_STATUSES = [
  'PENDING_SETTLEMENT',
  'CLAIMABLE',
  'CLAIMING',
  'CLAIMED',
  'NOTHING_TO_CLAIM',
] as const;

/** 수령 상태 유니온 타입 */
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

/** 상태 판정에 필요한 베팅 컬럼 */
export interface ClaimStatusInput {
  payoutAmount: bigint | null;
  claimedAt: Date | null;
  claimTxHash: string | null;
}

/**
 * 수령 상태를 판정한다.
 *
 * 판정표는 `schema.prisma` 의 `Bet` 주석이 정한 것 그대로다.
 *
 * ```
 * payoutAmount NULL   = 정산 전
 *              0      = 종결(수령 없음)
 *              양수 + claimedAt NULL = 수령 가능
 *              양수 + claimedAt      = 완료
 * ```
 *
 * 여기에 `CLAIMING`(보냈는데 아직 확정 안 됨) 하나를 더한다 — `claimTxHash` 가 그 구간을
 * 표현한다. **서버가 계산해서 내려주는 이유**는 프론트가 세 컬럼 조합으로 판정하면 같은
 * 규칙이 두 곳에 생기기 때문이다.
 *
 * ⚠️ **`CLAIMED` 를 가장 먼저 본다.** 확정된 뒤에도 `claimTxHash` 는 남아 있어서, 순서를
 * 바꾸면 완료된 건이 영원히 `CLAIMING` 으로 보인다.
 *
 * @param bet 판정할 베팅의 세 컬럼
 * @returns 수령 상태
 */
export function resolveClaimStatus(bet: ClaimStatusInput): ClaimStatus {
  if (bet.claimedAt !== null) return 'CLAIMED';
  if (bet.payoutAmount === null) return 'PENDING_SETTLEMENT';
  if (bet.payoutAmount === 0n) return 'NOTHING_TO_CLAIM';
  if (bet.claimTxHash !== null) return 'CLAIMING';

  return 'CLAIMABLE';
}
