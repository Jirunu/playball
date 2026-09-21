/**
 * @file 수령 상태 판정 (Claim Status)
 * @description bets 의 세 컬럼 조합을 화면이 쓰는 단일 상태값으로 환산하는 순수 함수.
 */

/**
 * 수령 상태 6종 (S15P21A503-196 · `ACCEPTED` 는 S15P21A503-693 이 더했다).
 *
 * `@app/shared` 에 올리지 않는다. **DB 에 저장되는 값이 아니라 응답 시점에 계산되는 파생값**
 * 이고, 저장되는 상태(`BET_STATUSES` 등)와 성질이 다르다. 공유 패키지는 *"도메인 enum"*
 * (양쪽이 같은 값을 저장·대조하는 것)만 담는다는 규칙을 따른다.
 */
export const CLAIM_STATUSES = [
  'PENDING_SETTLEMENT',
  'CLAIMABLE',
  /**
   * 접수됐지만 아직 안 보냈다 (S15P21A503-693).
   *
   * 큐 전환 전에는 이 구간이 **존재하지 않았다** — 요청 안에서 즉시 보냈으므로
   * `CLAIMABLE` 다음이 곧 `CLAIMING` 이었다.
   */
  'ACCEPTED',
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
  /**
   * 그 (이벤트, 지갑) 의 **미결** 수령 접수가 있으면 그 상태 (S15P21A503-693).
   *
   * 없으면 `null`. 부분 유니크가 `ACCEPTED` 에만 걸려 있어 미결은 최대 하나다.
   */
  activeClaimRequestStatus?: string | null;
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
 * 🔴 **`ACCEPTED` 는 `CLAIMING` 보다 뒤다** (S15P21A503-693). 배출이 끝나 해시가 붙은
 * 뒤에도 접수 행이 잠깐 남아 있을 수 있는데, 먼저 보면 **이미 보낸 건이 "대기 중" 으로
 * 되돌아간다.** `CLAIMED` 를 맨 앞에 둔 것과 같은 성질의 순서다.
 *
 * ⚠️ 접수가 **만료(FAILED)** 되면 `activeClaimRequestStatus` 가 `ACCEPTED` 가 아니게 되어
 * 자동으로 `CLAIMABLE` 로 돌아온다 — 사용자가 새로 서명해 다시 시도할 수 있다는 뜻이다.
 *
 * @param bet 판정할 베팅의 세 컬럼
 * @returns 수령 상태
 */
export function resolveClaimStatus(bet: ClaimStatusInput): ClaimStatus {
  if (bet.claimedAt !== null) return 'CLAIMED';
  if (bet.payoutAmount === null) return 'PENDING_SETTLEMENT';
  if (bet.payoutAmount === 0n) return 'NOTHING_TO_CLAIM';
  if (bet.claimTxHash !== null) return 'CLAIMING';
  // 🔴 `CLAIMING` 보다 **뒤**다. 배출이 끝나 해시가 붙은 뒤에도 접수 행은 잠깐 남아
  // 있을 수 있는데, 그때 이 값을 먼저 보면 이미 보낸 건이 "대기 중" 으로 되돌아간다.
  if (bet.activeClaimRequestStatus === 'ACCEPTED') return 'ACCEPTED';

  return 'CLAIMABLE';
}
