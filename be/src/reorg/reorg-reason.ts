/**
 * @file reorg-reason.ts
 * @description 재조직 사유 문자열의 **정본**과 길이 절단 (S15P21A503-431).
 *
 * ## 왜 충전 파일에서 떼어 왔나
 *
 * 359 는 재조직 사유를 `charge-fail-reason.ts` 에 뒀다. 그때는 재조직을 보는 곳이 충전
 * 하나였기 때문이다. 431 이 감지를 도메인 공용으로 올리면서 같은 접두사가 **`bets` 에도**
 * 붙게 됐고, 그러면 충전 전용 파일이 정본일 수 없다.
 *
 * 🔴 **값을 바꾸지 않았다.** `charge-fail-reason.ts` 가 이 파일을 재수출하므로 이미 DB 에
 * 쌓인 줄과 기존 운영 질의가 그대로 산다. 방향은 `charge-fail-reason.ts` → 이 파일 한쪽뿐이다
 * (반대로 참조하면 순환 import 가 된다).
 *
 * ## 접두사가 상태를 표현한다
 *
 * 정책 §7-2 가 원장 상태를 늘리지 않기로 했고, 베팅도 `QUEUED`·`CONFIRMED`·`REJECTED` 셋뿐이다.
 * 그래서 *"같은 상태인데 조치가 다른"* 구분을 `failReason` 접두사가 진다.
 *
 * | 붙는 곳 | 접두사 | 조치 |
 * |---|---|---|
 * | `point_transactions.failReason` | {@link REORG_REASON.RESTORED} | 없다 (재채굴되면 수렴) |
 * | `point_transactions.failReason` | {@link REORG_REASON.UNRECOVERABLE} | 🔴 긴급 |
 * | `point_transactions.failReason` · `bets.failReason` | {@link REORG_REASON.MANUAL_REVIEW} | 사람 |
 */

import { MANUAL_REVIEW_MARKERS } from '../common/manual-review-markers';

/** `point_transactions.failReason` · `bets.failReason` 이 둘 다 `VarChar(255)` 다. */
const FAIL_REASON_MAX = 255;

/**
 * 재조직 사유 접두사 전체.
 *
 * **전부 콜론으로 끝난다.** 운영 질의가 `LIKE '<접두사>%'` 로 찾으므로 뒤에 상세를 붙여도
 * 걸린다. 접두사 없이 쓰면 그 줄은 어느 질의에도 잡히지 않는다.
 */
export const REORG_REASON = {
  /**
   * **되돌렸다** (S15P21A503-359, 정책 §5-1 ⑤).
   *
   * 충전 전용이다 — 자동 되돌림을 두는 도메인이 충전뿐이다(§431 계획서 §1-3). 좌표를
   * 다시 짚었거나, `hard −= V · soft += V · softGranted = V` 를 되돌리고 `COMPLETED → PAID`
   * 로 낮춘 상태다. 그 민팅이 다시 채굴되면 정상적으로 재확정된다.
   */
  RESTORED: 'REORG_RESTORED:',

  /**
   * **뒤집혔는데 되돌리면 잔액이 음수가 된다. 되돌리지 않았다** (S15P21A503-359, 정책 §10-4).
   *
   * 🔴 그 Hard 를 이미 베팅·인출로 소비해 **토큰이 나가 버린 상태**다. 코드가 되돌릴 수
   * 없다. 음수를 만들면 불변식 I2·I7·I8 이 동시에 깨져 이후 모든 잔액 계산이 오염되므로,
   * 되돌리지 않고 사람을 부른다.
   */
  UNRECOVERABLE: 'REORG_UNRECOVERABLE:',

  /**
   * **자동 처방을 두지 않은 도메인이 뒤집혔다** (S15P21A503-431).
   *
   * 베팅·인출·수령·정산이 여기 걸린다. 잔액과 상태를 **한 칸도 건드리지 않고** 표식만
   * 남긴다. 자동 되돌림을 만들지 않은 이유는 431 계획서 §1-3(인덱서가 이미 확인 수 아래에서만
   * 프로젝션하므로 실행될 일이 없다) 과 §3-4(만들어도 안전하지 않다) 에 있다.
   */
  MANUAL_REVIEW: MANUAL_REVIEW_MARKERS.REORG,
} as const;

/**
 * **사람이 개입해야 하는 재조직 사유들.** 운영 질의가 이 목록에서 파생된다.
 *
 * 🔴 **두 테이블을 각각 봐야 한다.** 충전 쪽 `MANUAL_ACTION_REQUIRED` 하나로 끝나지 않는
 * 것은, 431 이후 재조직 표식이 `bets.failReason` 에도 붙기 때문이다 — 베팅에는 원장 줄이
 * 없어서 그 질의로는 영영 안 잡힌다.
 *
 * ```sql
 * SELECT id, "userId", direction, status, "failReason", "updatedAt"
 *   FROM point_transactions
 *  WHERE "failReason" LIKE 'REORG_UNRECOVERABLE:%'
 *     OR "failReason" LIKE 'REORG_MANUAL_REVIEW:%'
 *  ORDER BY "updatedAt";
 *
 * SELECT id, "userId", "eventId", status, "failReason", "updatedAt"
 *   FROM bets
 *  WHERE "failReason" LIKE 'REORG_MANUAL_REVIEW:%'
 *  ORDER BY "updatedAt";
 * ```
 *
 * {@link REORG_REASON.RESTORED} 는 넣지 않는다 — 저절로 수렴하는 사유라 넣으면 운영이 볼
 * 필요 없는 줄이 매일 쌓인다. 접두사를 추가하고 어느 분류에도 안 넣으면
 * `reorg-reason.spec.ts` 가 잡는다.
 */
export const REORG_MANUAL_ACTION_REQUIRED: readonly string[] = [
  REORG_REASON.UNRECOVERABLE,
  REORG_REASON.MANUAL_REVIEW,
];

/**
 * 사유를 컬럼 길이에 맞춘다.
 *
 * 넘치면 사유가 안 남는 것으로 끝나지 않고 **UPDATE 자체가 터진다** — 재조직 표식에서는
 * 그것이 곧 *"뒤집혔다는 사실이 아무 데도 안 남는다"* 가 된다.
 *
 * `charge-fail-reason.ts` 의 `truncate` 와 같은 일을 한다. 거기서 가져오지 않는 이유는
 * 그 파일이 이 파일을 재수출하기 때문이다 — 서로 참조하면 순환 import 다.
 *
 * @param detail 원본 사유 문자열
 * @returns 255자 이내로 잘린 문자열
 */
export function truncateReason(detail: string): string {
  return detail.length <= FAIL_REASON_MAX
    ? detail
    : detail.slice(0, FAIL_REASON_MAX);
}
