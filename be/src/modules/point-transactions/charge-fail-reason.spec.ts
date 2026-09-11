import {
  CHARGE_FAIL_REASON,
  MANUAL_ACTION_REQUIRED,
  truncate,
} from './charge-fail-reason';

/**
 * `charge-fail-reason.ts` 는 상수 파일이라 로직이 없다. 그런데 **운영 질의가
 * {@link MANUAL_ACTION_REQUIRED} 에서 파생되므로 목록이 틀리면 조용히 사람을 안 부른다** —
 * 실패한 충전이 아무도 모르는 채로 쌓인다.
 *
 * 그래서 이 스펙이 지키는 것은 값이 아니라 **분류가 빠지지 않았다는 사실**이다
 * (S15P21A503-359).
 */
describe('충전 사유 접두사 — 분류가 빠지면 잡는다', () => {
  /**
   * 사람이 볼 필요가 **없는** 사유들. 시간이 지나면 저절로 수렴한다.
   *
   * 🔴 이 목록을 프로덕션 코드에 두지 않는 이유: 운영 질의는 `MANUAL_ACTION_REQUIRED`
   * 하나만 쓰면 되고, 나머지를 상수로 만들면 *"어느 목록에 넣을까"* 가 아니라
   * *"둘 다 안 넣어도 되나"* 가 되어 가드가 약해진다. **분류의 검문소는 여기다.**
   */
  const AUTO_RESOLVING: readonly string[] = [
    CHARGE_FAIL_REASON.MINT_SEND_UNKNOWN,
    CHARGE_FAIL_REASON.MINT_UNCONFIRMED,
    CHARGE_FAIL_REASON.RECONCILE_INDEXER_LAG,
    CHARGE_FAIL_REASON.REORG_RESTORED,
    // 백오프의 부산물이다 — 사람이 볼 표식이 아니라 큐 순서를 미는 수단 (S15P21A503-453).
    CHARGE_FAIL_REASON.MINT_FINALITY_UNRESOLVED,
  ];

  it('모든 접두사가 두 분류 중 정확히 하나에 든다', () => {
    for (const prefix of Object.values(CHARGE_FAIL_REASON)) {
      const manual = MANUAL_ACTION_REQUIRED.includes(prefix);
      const auto = AUTO_RESOLVING.includes(prefix);

      // 새 접두사를 추가하고 어느 쪽에도 안 넣으면 여기서 걸린다.
      expect({ prefix, classified: Number(manual) + Number(auto) }).toEqual({
        prefix,
        classified: 1,
      });
    }
  });

  it('운영 목록이 정본 밖의 문자열을 들지 않는다', () => {
    const known: readonly string[] = Object.values(CHARGE_FAIL_REASON);
    for (const prefix of MANUAL_ACTION_REQUIRED) {
      expect(known).toContain(prefix);
    }
  });

  it('접두사가 콜론으로 끝난다 — LIKE 질의가 그것에 기댄다', () => {
    for (const prefix of Object.values(CHARGE_FAIL_REASON)) {
      expect(prefix.endsWith(':')).toBe(true);
    }
  });

  it('255자를 넘는 사유를 잘라 UPDATE 가 터지지 않게 한다', () => {
    // 넘치면 사유가 안 남는 것으로 끝나지 않고 **상태 전이가 함께 실패한다.**
    expect(truncate('가'.repeat(300))).toHaveLength(255);
    expect(truncate('짧다')).toBe('짧다');
  });
});
