// 모킹 PG (S15P21A503-174). **실제 PG 를 붙이면 이 파일은 사라진다.**
//
// statuses.ts 에 두지 않았다. 그 파일은 스스로를 "ERD 가 VarChar 로 저장하는 값" 으로
// 규정하고 있고(머리말), 여기 값은 **저장되지 않는다** — 요청 본문에만 실려 와서
// point_transactions.status 를 PAID 로 갈지 FAILED 로 갈지 정하고 사라진다.
// 같은 파일에 두면 "이 값도 어딘가 컬럼에 들어가겠거니" 로 읽힌다.

/**
 * 모킹 결제의 결과. 프론트가 결제 화면에서 정하고 충전 API 에 실어 보낸다
 * (`POST /api/v1/point-transactions/charges`).
 *
 * **서버가 검증할 수 있는 값이 아니다.** 실제 PG 라면 서버가 PG 에 되물어 확인하지만,
 * 모킹이라 클라이언트가 말하는 것이 곧 결과다. 이 프로토타입이 감수하는 범위이고,
 * 중복 충전만 `point_transactions.paymentId` UNIQUE 가 막는다.
 *
 * | 값 | 원장에 남는 것 |
 * |---|---|
 * | `SUCCESS` | `status = PAID` + **Soft 선지급** → (응답 뒤) 민팅 전송 → 최종 확정 판정을 통과하면 `COMPLETED` + Hard 전환 |
 * | `REJECTED` | `status = FAILED` + `failReason`. **포인트는 지급되지 않는다** |
 *
 * `SUCCESS` 인데도 `FAILED` 가 되는 경우가 하나 있다 — **선지급 한도 초과**
 * (S15P21A503-356). 그때 `failReason` 이 `REFUND_REQUIRED:` 로 시작한다: 결제는 승인됐는데
 * 포인트를 주지 못했으므로 **사람이 환불해야 하는 줄**이다.
 */
export const MOCK_PAYMENT_RESULTS = ['SUCCESS', 'REJECTED'] as const;
export type MockPaymentResult = (typeof MOCK_PAYMENT_RESULTS)[number];
