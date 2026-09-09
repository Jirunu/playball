/**
 * @file charge-fail-reason.ts
 * @description 충전 실패 사유 문자열의 접두사 규약과 길이 절단. 충전 서비스와 민팅 전송
 * 처리기가 같은 규약을 써야 하므로 한 곳에 둔다 (S15P21A503-357).
 */

/** `point_transactions.failReason` 이 VarChar(255) 다. */
const FAIL_REASON_MAX = 255;

/**
 * 결제 환불이 필요한 실패에 붙이는 접두사 (S15P21A503-356, 정책 §5-2).
 *
 * **환불이 필요한 상황은 정확히 하나다 — "돈은 받았는데 포인트가 안 남았다."** 그 줄을
 * 운영이 찾는 질의가 `fail_reason LIKE 'REFUND_REQUIRED:%'` 라서 **접두사여야 한다.**
 * 어느 사유였는지는 뒤에 붙인다.
 *
 * 상태값을 새로 만들지 않는 것이 정책의 결정이다(§1-3) — `@app/shared` 의 상태 유니온을
 * 늘리면 FE·인덱서·테스트가 모두 그 값을 알아야 한다.
 *
 * ⚠️ **모킹 PG 에는 환불을 요청할 상대가 없다.** 이 접두사는 *"사람이 처리할 대상"* 표시이고,
 * 실제 PG 를 붙이면 그 자리에 환불 호출이 들어간다.
 *
 * ## 붙이는 곳이 둘이다
 *
 * | 어디서 | 언제 |
 * |---|---|
 * | `point-transactions.service.ts` | 선지급 한도 초과 |
 * | `charge-mint.worker.ts` | 민팅 전송의 **확실한** 실패 (`REVERTED` · `INSUFFICIENT_GAS_FUNDS`) |
 *
 * 두 파일이 각자 문자열을 들면 한쪽만 고쳐져 운영 질의가 절반을 놓친다. 그래서 여기 있다.
 */
export const REFUND_REQUIRED = 'REFUND_REQUIRED:';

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
