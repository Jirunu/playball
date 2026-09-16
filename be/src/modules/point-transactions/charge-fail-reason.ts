/**
 * @file charge-fail-reason.ts
 * @description 충전 실패·보류 사유 문자열의 **정본**과 길이 절단. 상태값을 늘리지 않기로
 * 한 결과 이 접두사들이 2차 상태 머신 역할을 하므로 한 곳에 모은다
 * (S15P21A503-356 · 357 · 359).
 *
 * ## 왜 접두사가 상태를 표현하나
 *
 * 정책 §7-2 가 원장 상태를 `PAID` · `COMPLETED` · `FAILED` 셋으로 고정했다. FE·인덱서·
 * 테스트가 모두 아는 유니온(`@app/shared`)을 늘리지 않기 위해서다. 그 결과 *"같은 `PAID`
 * 인데 조치가 다른"* 상황을 `failReason` 이 구분하게 됐다.
 *
 * | 원장 상태 | 접두사 | 조치 |
 * |---|---|---|
 * | `PAID` | 없음 | 정상 진행 중 |
 * | `PAID` | `MINT_SEND_UNKNOWN:` · `MINT_UNCONFIRMED:` | 없다 (자동 재시도 중) |
 * | `PAID` | `MINT_DELAY_MANUAL_REVIEW:` · `RECONCILE_*` · `REORG_RESTORED:` | **사람** |
 * | `FAILED` | `REFUND_REQUIRED:` | **결제 환불** |
 * | `COMPLETED` | `REORG_UNRECOVERABLE:` | 🔴 **긴급** |
 *
 * 🔴 **문자열을 이 파일 밖에서 만들지 않는다.** 여러 파일이 각자 리터럴을 들면 한쪽만
 * 고쳐져 운영 질의가 절반을 놓친다. {@link MANUAL_ACTION_REQUIRED} 가 그 질의의 정의이고,
 * 접두사를 추가하고 어느 분류에도 안 넣으면 `charge-fail-reason.spec.ts` 가 잡는다.
 */

import { MANUAL_REVIEW_MARKERS } from '../../common/manual-review-markers';
import { REORG_REASON } from '../../reorg/reorg-reason';

/** `point_transactions.failReason` 이 VarChar(255) 다. */
const FAIL_REASON_MAX = 255;

/**
 * 충전 원장 줄에 붙는 사유 접두사 전체.
 *
 * **전부 콜론으로 끝난다.** 운영 질의가 `LIKE '<접두사>%'` 로 찾으므로 뒤에 상세를 붙여도
 * 걸린다. 접두사 없이 쓰면 그 줄은 어느 질의에도 잡히지 않는다.
 */
export const CHARGE_FAIL_REASON = {
  /**
   * `FAILED` — **결제는 받았는데 포인트를 못 줬다.** 운영이 결제를 환불해야 한다
   * (S15P21A503-356, 정책 §5-2).
   *
   * 환불이 필요한 상황은 정확히 하나다. 붙는 곳이 셋이다.
   *
   * | 어디서 | 언제 |
   * |---|---|
   * | `point-transactions.service.ts` | 선지급 한도 초과 |
   * | `charge-mint.worker.ts` | 민팅 전송의 **확실한** 실패 (`REVERTED` · `INSUFFICIENT_GAS_FUNDS`) |
   * | `charge-recovery.service.ts` | 영수증 `status = 0` · 지갑·금액 불일치 |
   *
   * ⚠️ **모킹 PG 에는 환불을 요청할 상대가 없다.** 이 접두사는 *"사람이 처리할 대상"*
   * 표시이고, 실제 PG 를 붙이면 그 자리에 환불 호출이 들어간다.
   */
  REFUND_REQUIRED: 'REFUND_REQUIRED:',

  /**
   * `PAID` — **노드가 전송을 받지 않았다** (S15P21A503-357).
   *
   * `CHAIN_UNREACHABLE` · `NONCE_CONFLICT` 로 브로드캐스트가 실패한 상태다. 갔는지
   * 모르므로 Soft 를 유지하고 워커의 1차 통과가 **같은 바이트**로 다시 보낸다.
   *
   * 🔴 {@link MINT_UNCONFIRMED} 와 다르다 — 이쪽은 **노드가 받지 않았고** 저쪽은
   * **받았는데 결과를 모른다.** 조치 판단이 갈리므로 합치지 않는다.
   */
  MINT_SEND_UNKNOWN: 'MINT_SEND_UNKNOWN:',

  /**
   * `PAID` — **전송은 됐고 채굴 여부를 추적 중이다** (S15P21A503-359).
   *
   * 영수증 조회가 `null` 을 준 상태다. 정책 §5-1 ③ *"타임아웃은 실패의 증거가 아니다"* —
   * Soft·예약을 그대로 두고 다음 틱에 다시 묻는다.
   *
   * ⚠️ **`null` 을 *"안 갔다"* 로 읽으면 안 된다.** 공개 RPC 는 로드밸런싱돼서 그 트랜잭션을
   * 못 본 노드에 걸리면 `null` 이 온다 (S15P21A503-336 §2 4번 · `.env.example` Amoy 절).
   */
  MINT_UNCONFIRMED: 'MINT_UNCONFIRMED:',

  /**
   * `PAID` — **재전송 상한을 넘겨 자동 재시도를 멈췄다.** 사람이 판단한다
   * (S15P21A503-359, 정책 §5-3).
   *
   * 🔴 **Soft 를 회수하지 않는다.** 지연은 실패의 증거가 아니다 — 걷으면 늦게 채굴된
   * 민팅이 잔액 없이 확정된다. 상한의 역할은 *"노드를 무의미하게 두드리는 것을 멈추고
   * 사람을 부르는 것"* 이지 잔액 판단이 아니다.
   */
  MINT_DELAY_MANUAL_REVIEW: MANUAL_REVIEW_MARKERS.MINT_DELAY,

  /**
   * `PAID` — **체인은 민팅에 성공했는데 원장에 연결되지 않았다** (S15P21A503-359).
   *
   * 영수증이 `status = 1` 이고 지갑·금액도 맞는데 그 좌표를 아무 원장 줄도 갖고 있지
   * 않다. 인덱서가 그 블록을 아직 못 읽었거나 놓쳤다는 뜻이다.
   *
   * 상태를 바꾸지 않는다 — 인덱서가 따라잡으면 저절로 연결되고 확정된다.
   */
  RECONCILE_INDEXER_LAG: 'RECONCILE_INDEXER_LAG:',

  /**
   * `PAID` — **이 민팅의 크레딧을 다른 원장 줄이 가져갔다** (S15P21A503-359).
   *
   * `transfer.ts` 의 FIFO 폴백이 같은 사용자·같은 금액의 다른 줄에 로그를 붙인 경우다.
   * S15P21A503-357 이후 `txHash` 조회가 항상 먼저 맞으므로 **이관 이전 줄에서만** 생긴다.
   *
   * ⚠️ **자동으로 교정하지 않는다.** 크레딧을 줄 사이에서 옮기는 일이라 판단이 틀리면
   * 없던 손실을 만든다. 교정 절차는 결과 문서에 SQL 로 적혀 있다.
   */
  RECONCILE_MISATTRIBUTED: 'RECONCILE_MISATTRIBUTED:',

  /**
   * `PAID` — **온체인 `balanceOf` 와 `hardBalance` 가 설명 불가하게 어긋났다**
   * (S15P21A503-359).
   *
   * 정지 상태(진행 중인 충전·예약·수령이 없음)에서만 대사하므로 **오경보가 아니다.**
   *
   * 🔴 **자동으로 잔액을 고치지 않는다.** 원인을 모르는 채로 체인에 맞추면, 인덱서가
   * 놓친 이벤트가 나중에 도착해 두 번 반영된다. 그 사용자의 신규 선지급만 막는다.
   */
  RECONCILE_BALANCE_MISMATCH: 'RECONCILE_BALANCE_MISMATCH:',

  /**
   * `PAID` — **확정이 재조직으로 뒤집혀 되돌렸다** (S15P21A503-359, 정책 §5-1 ⑤).
   *
   * `hard −= V` · `soft += V` · `softGranted = V` 를 되돌리고 `COMPLETED` → `PAID` 로
   * 낮춘 상태다. 그 민팅이 다시 채굴되면 정상적으로 재확정된다.
   *
   * 🔴 **정본이 여기가 아니다** — 쓰는 곳이 `src/reorg/` 로 옮겨 갔고 같은 접두사가
   * `bets` 에도 붙게 되어, 충전 전용 파일이 정본일 수 없다 (S15P21A503-431). **값은
   * 그대로**라 이미 쌓인 줄과 운영 질의가 산다. 이 항목은 아래 두 목록의 분류를 유지하기
   * 위해 남긴다.
   */
  REORG_RESTORED: REORG_REASON.RESTORED,

  /**
   * `COMPLETED` — **뒤집혔는데 되돌리면 잔액이 음수가 된다. 되돌리지 않았다**
   * (S15P21A503-359, 정책 §10-4).
   *
   * 🔴 그 Hard 를 이미 베팅·인출로 소비해 **토큰이 나가 버린 상태**다. 코드가 되돌릴 수
   * 없다. 음수를 만들면 불변식 I2·I7·I8 이 동시에 깨져 이후 모든 잔액 계산이 오염되므로,
   * 되돌리지 않고 사람을 부른다.
   *
   * 정본은 `REORG_RESTORED` 와 같은 이유로 `reorg-reason.ts` 다.
   */
  REORG_UNRECOVERABLE: REORG_REASON.UNRECOVERABLE,

  /**
   * `PAID` — **최종 확정을 판정하지 못했다** (S15P21A503-453).
   *
   * 셋 중 하나다 — 재조직이 감지됐거나, 관측 원장 줄이 없거나, 체인이 그 블록을 모른다.
   * 전부 *"아직 모른다"* 이고 **자동으로 다시 본다.** 잔액도 상태도 건드리지 않는다.
   *
   * ## 🔴 이 값을 쓰는 진짜 목적은 `updatedAt` 을 미는 것이다
   *
   * `MintFinalityService` 는 후보를 `updatedAt asc` 로 집는다. 판정 불가 줄에 아무것도
   * 쓰지 않으면 그 줄이 **대기열 선두를 영구히 막아 다른 사용자의 충전이 하나도
   * 확정되지 않는다**(감사 FIN-02). 여기에 사유를 적으면 `@updatedAt` 이 밀려 그 줄이
   * 뒤로 가고, 큐가 다시 흐른다.
   *
   * 그래서 이 접두사는 **사람을 부르는 표식이 아니라 백오프의 부산물**이다. 원인은 뒤에
   * 문장으로 붙는다.
   */
  MINT_FINALITY_UNRESOLVED: 'MINT_FINALITY_UNRESOLVED:',
} as const;

/**
 * **사람이 개입해야 하는 사유들.** 운영 질의가 이 목록에서 파생된다.
 *
 * ```sql
 * SELECT id, "userId", amount, status, "failReason", "mintAttempts", "updatedAt"
 *   FROM point_transactions
 *  WHERE direction = 'CHARGE'
 *    AND (<이 목록의 접두사들> 중 하나로 시작)
 *  ORDER BY "updatedAt";
 * ```
 *
 * 🔴 **접두사를 추가하면 여기 넣을지 판단해야 한다.** 자동으로 수렴하는 사유
 * (`MINT_SEND_UNKNOWN` · `MINT_UNCONFIRMED` · `RECONCILE_INDEXER_LAG` ·
 * `REORG_RESTORED` · `MINT_FINALITY_UNRESOLVED`)는 넣지 않는다 — 넣으면 운영이 볼 필요
 * 없는 줄까지 매일 쌓인다.
 *
 * ⚠️ **이 목록이 재조직 전체를 덮지 않는다** (S15P21A503-431). 자동 처방이 없는 도메인은
 * `REORG_MANUAL_REVIEW:` 를 받는데, 그것이 `bets.failReason` 에도 붙어 원장 질의로는 안
 * 잡힌다. 재조직 쪽 운영 질의는 `reorg-reason.ts` 의 `REORG_MANUAL_ACTION_REQUIRED` 가
 * 정의한다 — 두 테이블을 각각 봐야 한다.
 */
export const MANUAL_ACTION_REQUIRED: readonly string[] = [
  CHARGE_FAIL_REASON.REFUND_REQUIRED,
  CHARGE_FAIL_REASON.MINT_DELAY_MANUAL_REVIEW,
  CHARGE_FAIL_REASON.RECONCILE_MISATTRIBUTED,
  CHARGE_FAIL_REASON.RECONCILE_BALANCE_MISMATCH,
  CHARGE_FAIL_REASON.REORG_UNRECOVERABLE,
];

/**
 * 실패 사유를 컬럼 길이에 맞춘다.
 *
 * 체인 오류 문자열은 스택이 섞여 길어질 수 있고, 넘치면 UPDATE 자체가 터진다 — 그러면
 * 사유가 안 남는 것으로 끝나지 않고 **상태 전이가 함께 실패한다.**
 *
 * @param detail 원본 사유 문자열
 * @returns 255자 이내로 잘린 문자열
 */
export function truncate(detail: string): string {
  return detail.length <= FAIL_REASON_MAX
    ? detail
    : detail.slice(0, FAIL_REASON_MAX);
}
