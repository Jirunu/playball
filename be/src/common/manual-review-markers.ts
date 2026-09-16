/**
 * @file manual-review-markers.ts
 * @description 자동 처리를 멈추고 **사람을 부르는** 표식 접두사 (S15P21A503-642).
 */

/**
 * `failReason` 컬럼에 붙는 운영자용 표식 접두사.
 *
 * ## 이 값들의 공통점
 *
 * 셋 다 **상태를 바꾸지 않는다.** 자동 재시도·회수를 멈추고 *"여기부터는 사람이 본다"* 를
 * 표시할 뿐이다. 그래서 잔액 판단이 아니고, 사용자에게도 나가지 않는다 — 운영자가 SQL
 * `LIKE 'X:%'` 로 찾는 값이다.
 *
 * ## 왜 `packages/shared` 가 아닌가
 *
 * **FE 가 절대 보지 않는 값**이다. `claims` 가 `REJECTED` 가 아닌 행의 `failReason` 을
 * 내보내지 않으므로 화면에 도달할 경로가 없다. `packages/shared/src/reject-reasons.ts` 가
 * *"여기 넣지 마라 — 이 표는 화면 문구로 번역되는 표다"* 로 직접 거부한다.
 * `common/README.md` 의 기준(*"두 모듈 이상이 공유하는 타입·상수, 백엔드 안에서만"*)에 맞는다.
 *
 * ## 🔴 접두사 문구를 바꾸지 마라
 *
 * 운영자가 SQL 로 찾는 값이고, **이미 저장된 행에 박혀 있다.** 여기서 바꾸면 새 행만 새
 * 문구가 되고 과거 행은 안 잡힌다. 바꿔야 한다면 마이그레이션이 따라와야 한다.
 *
 * ## 어느 컬럼에 붙는지가 서로 다르다
 *
 * | 표식 | 붙는 곳 | 붙이는 코드 |
 * |---|---|---|
 * | `STRANDED` | `bets.failReason` | `relayer/relayer.service.ts` (S15P21A503-450) |
 * | `REORG` | `bets.failReason` · `point_transactions.failReason` | `reorg/reorg.service.ts` (S15P21A503-431) |
 * | `MINT_DELAY` | `point_transactions.failReason` | `modules/point-transactions/charge-recovery.service.ts` (S15P21A503-359) |
 *
 * ⚠️ **이 표가 이 파일의 핵심이다.** 셋을 묶었다고 셋이 같은 곳에 붙는다는 뜻이 아니다 —
 * 운영 질의를 쓸 때도, 문서 문구를 유도할 때도 컬럼별로 갈라서 봐야 한다.
 * `modules/claims/dto/my-claims.response.dto.ts` 가 `bets.failReason` 쪽 **둘만** 나열하는
 * 것이 그 예다.
 *
 * ## 이름은 사용처에 남긴다
 *
 * 세 모듈이 각자 쓰던 이름(`STRANDED_MANUAL_REVIEW` · `REORG_REASON.MANUAL_REVIEW` ·
 * `CHARGE_FAIL_REASON.MINT_DELAY_MANUAL_REVIEW`)은 **그대로 두고 값만 여기서 가져간다.**
 * 그 이름들이 각자 스펙의 검사 대상이기 때문이다 — `reorg-reason.spec.ts` 는
 * `Object.values(REORG_REASON)` 를 훑어 *"분류에 안 들어간 접두사"* 를 잡는다. 키를 없애면
 * 그 그물에서 빠지고, 테스트는 초록으로 통과하며 보호만 사라진다.
 */
export const MANUAL_REVIEW_MARKERS = {
  /** 편성된 배치가 회수되지 않고 남았다 (S15P21A503-450) */
  STRANDED: 'STRANDED_MANUAL_REVIEW:',
  /** 자동 처방을 두지 않은 도메인이 재조직으로 뒤집혔다 (S15P21A503-431) */
  REORG: 'REORG_MANUAL_REVIEW:',
  /** 재전송 상한을 넘겨 민팅 자동 재시도를 멈췄다 (S15P21A503-359) */
  MINT_DELAY: 'MINT_DELAY_MANUAL_REVIEW:',
} as const;
