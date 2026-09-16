// 거절 사유 표 — **합의 가이드 §4-5.** A(컨트랙트) · B(인덱서·릴레이어) · C(API·화면)가
// 같은 표를 본다. 세 곳이 각자 적으면 번호와 문구가 갈라지므로 여기 한 벌만 둔다.
//
// 번호(reason)가 온체인 값이다. 컨트랙트는 uint8 로 방출한다.
//   · 배치 베팅 — 한 건이 실패해도 되돌리지 않고 BetRejected(bettor, nonce, reason) 로그를
//     남긴 뒤 다음 항목으로 넘어간다. 인덱서가 그 로그를 받아 failReason 을 기록한다.
//   · 개별 전송(claimFor·withdrawFor) — 실패는 revert 다. 컨트랙트가 revert 사유를 같은
//     번호에 사상하고, 백엔드가 그것을 failReason 에 적는다.
//
// 그래서 이 표는 베팅 전용이 아니다 — 1~3 은 서명 공통, 4~7 은 베팅, 8~9 는 수령이다.
//
// 🔴 **{@link REJECT_REASONS} 에는 거울이 하나 있다** (S15P21A503-558).
//    `packages/test-vectors/eip712/reject-reasons.json` 이 번호와 코드만 옮겨 적은 JSON 이고,
//    컨트랙트 테스트가 `BetRejected` 의 uint8 을 그 표로 집는다 — contracts 는
//    `@app/shared` 를 import 할 수 없어 파일이 둘을 잇는다.
//    **번호를 고치면 그 JSON 도 같이 고쳐야 한다** — 이 파일의 spec 이 둘을 대조한다.
//    문구(message)는 거울에 없다. 화면의 것이고 컨트랙트 쪽 소비자가 쓰지 않는다.

/** 온체인 uint8 사유 번호와 코드·문구의 대응 한 벌. */
export const REJECT_REASONS = [
  {
    reason: 1,
    code: 'SIGNATURE_INVALID',
    message: '서명을 확인할 수 없습니다',
  },
  {
    reason: 2,
    code: 'DEADLINE_EXPIRED',
    message: '요청이 만료되었습니다. 다시 시도해 주세요',
  },
  { reason: 3, code: 'NONCE_ALREADY_USED', message: '이미 처리된 요청입니다' },
  { reason: 4, code: 'EVENT_NOT_OPEN', message: '마감된 이벤트입니다' },
  {
    reason: 5,
    code: 'ALREADY_PARTICIPATED',
    message: '이미 참여한 이벤트입니다',
  },
  {
    reason: 6,
    code: 'AMOUNT_OUT_OF_RANGE',
    message: '베팅 가능 범위를 벗어났습니다',
  },
  { reason: 7, code: 'INSUFFICIENT_BALANCE', message: '포인트가 부족합니다' },
  { reason: 8, code: 'ALREADY_CLAIMED', message: '이미 수령했습니다' },
  { reason: 9, code: 'NOTHING_TO_CLAIM', message: '수령할 금액이 없습니다' },
] as const;

/** 온체인 사유 번호. */
export type RejectReasonNumber = (typeof REJECT_REASONS)[number]['reason'];

/**
 * 사유 코드. **`bets.failReason` 에는 이 문자열을 저장한다** — 번호가 아니라 코드다.
 *
 * 번호는 컨트랙트 구현이 바뀌면 재배치될 수 있지만 코드는 뜻을 담고 있어 그대로다.
 * DB 를 열어 본 사람이 `7` 보다 `INSUFFICIENT_BALANCE` 를 알아보기도 쉽다.
 */
export type RejectReasonCode = (typeof REJECT_REASONS)[number]['code'];

/**
 * **서버가 발행하는** 거절 사유 (S15P21A503-458).
 *
 * ## 위 표와 나눈 이유는 번호가 없기 때문이다
 *
 * {@link REJECT_REASONS} 는 컨트랙트가 `uint8` 로 방출하는 값의 대응표라 **번호가 정체성**
 * 이다. 이쪽은 체인이 관여하지 않은 일이라 붙일 번호가 없다. 억지로 번호를 주면
 * `rejectReasonFromNumber` 가 **없는 온체인 사유를 있는 것처럼** 돌려주고, 컨트랙트가
 * 나중에 그 번호를 쓰기 시작하면 조용히 틀린다.
 *
 * 🔴 **여기 들어갈 자격은 "사용자에게 보여 줄 거절 사유" 하나다.**
 *
 * `bets.failReason` 에는 **운영자용 표식**도 들어간다 —
 * `STRANDED_MANUAL_REVIEW:`(S15P21A503-450) · `REORG_MANUAL_REVIEW:`(S15P21A503-431).
 * 그것들은 `REJECTED` 가 **아닌** 행에 붙고 사람이 SQL 로 찾는 값이며, 배치 id 같은 내부
 * 식별자를 달고 있다. **여기 넣지 마라** — 이 표는 화면 문구로 번역되는 표다.
 *
 * 그 셋의 자리는 **`be/src/common/manual-review-markers.ts`** 다 (S15P21A503-642). FE 가
 * 보지 않는 값이라 백엔드 안에 둔다 — 금지만 하고 대안을 안 적으면 다음 사람이 또 여기를
 * 후보로 올린다.
 */
export const SERVER_REJECT_REASONS = [
  {
    /**
     * 충전이 실패해 미확정(Soft) 포인트를 회수하면서 그 포인트로 잡아 둔 참가를 취소했다
     * (`balance/ledger.ts` 의 `clawbackSoft`, S15P21A503-355).
     *
     * ⚠️ 문구가 *"충전"* 을 지목하는 근거는 **호출자가 둘 다 충전 실패 경로**이기 때문이다
     * (`charge-mint.worker.ts` · `charge-recovery.service.ts`). 세 번째 호출자가 생기면
     * 이 문구가 좁아지므로 함께 확인하라.
     */
    code: 'SOFT_CLAWBACK',
    message: '충전이 완료되지 않아 참가가 취소되었습니다',
  },
] as const;

/** 서버 발행 사유 코드. `bets.failReason` 에 이 문자열이 그대로 저장된다. */
export type ServerRejectReasonCode =
  (typeof SERVER_REJECT_REASONS)[number]['code'];

/**
 * 화면 문구. 사용자에게 "왜 내 요청이 안 들어갔는지" 를 알려주는 문장이다.
 *
 * 표에서 파생하므로 문구를 빼먹는 일이 구조적으로 불가능하다.
 *
 * 🔴 **표는 둘인데 맵은 하나다** (S15P21A503-458). 화면은 *"왜 거절됐나"* 하나만 물으므로
 * 조회처를 나누면 소비자가 두 번 찾아야 하고 한쪽을 빠뜨리기 쉽다. **번호표의 순수성은
 * 표 쪽에서 지키고, 합치는 것은 여기서만 한다.**
 */
export const REJECT_REASON_MESSAGES = Object.fromEntries([
  ...REJECT_REASONS.map((r) => [r.code, r.message]),
  ...SERVER_REJECT_REASONS.map((r) => [r.code, r.message]),
]) as Record<RejectReasonCode | ServerRejectReasonCode, string>;

const BY_NUMBER = new Map<number, RejectReasonCode>(
  REJECT_REASONS.map((r) => [r.reason, r.code]),
);

/**
 * 온체인 uint8 을 코드로 옮긴다. 인덱서가 `BetRejected` 로그를 받아 쓰는 자리다.
 *
 * 모르는 번호면 `undefined` 다 — **던지지 않는다.** 컨트랙트가 먼저 사유를 늘리고 백엔드가
 * 나중에 따라가는 것이 정상 순서인데, 그때 인덱서가 멈추면 원장 적재가 통째로 막힌다.
 * 호출자는 원본 번호를 failReason 에 남기는 식으로 넘어가면 된다.
 */
export function rejectReasonFromNumber(
  reason: number,
): RejectReasonCode | undefined {
  return BY_NUMBER.get(reason);
}
