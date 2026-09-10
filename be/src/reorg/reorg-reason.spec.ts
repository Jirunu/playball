import { CHARGE_FAIL_REASON } from '../modules/point-transactions/charge-fail-reason';
import {
  REORG_MANUAL_ACTION_REQUIRED,
  REORG_REASON,
  truncateReason,
} from './reorg-reason';

/**
 * `reorg-reason.ts` 는 상수 파일이라 로직이 없다. 그런데 **운영 질의가
 * {@link REORG_MANUAL_ACTION_REQUIRED} 에서 파생되므로 목록이 틀리면 조용히 사람을 안
 * 부른다** — 뒤집힌 블록이 아무도 모르는 채로 남는다 (S15P21A503-431).
 *
 * `charge-fail-reason.spec.ts` 와 같은 형태의 가드이고, 여기에 하나가 더 있다:
 * **359 가 쓰던 두 접두사의 값이 바뀌지 않았다는 것**을 못 박는다. 값이 바뀌면 이미 DB 에
 * 쌓인 줄이 운영 질의에서 사라진다.
 */
describe('재조직 사유 접두사 — 분류가 빠지면 잡는다', () => {
  /**
   * 사람이 볼 필요가 **없는** 사유들. 시간이 지나면 저절로 수렴한다.
   *
   * 🔴 이 목록을 프로덕션 코드에 두지 않는 이유는 충전 쪽과 같다 — 운영 질의는
   * `REORG_MANUAL_ACTION_REQUIRED` 하나만 쓰면 되고, 나머지를 상수로 만들면
   * *"둘 다 안 넣어도 되나"* 가 되어 가드가 약해진다.
   */
  const AUTO_RESOLVING: readonly string[] = [REORG_REASON.RESTORED];

  it('모든 접두사가 두 분류 중 정확히 하나에 든다', () => {
    for (const prefix of Object.values(REORG_REASON)) {
      const manual = REORG_MANUAL_ACTION_REQUIRED.includes(prefix);
      const auto = AUTO_RESOLVING.includes(prefix);

      expect({ prefix, classified: Number(manual) + Number(auto) }).toEqual({
        prefix,
        classified: 1,
      });
    }
  });

  it('운영 목록이 정본 밖의 문자열을 들지 않는다', () => {
    const known: readonly string[] = Object.values(REORG_REASON);
    for (const prefix of REORG_MANUAL_ACTION_REQUIRED) {
      expect(known).toContain(prefix);
    }
  });

  it('접두사가 콜론으로 끝난다 — LIKE 질의가 그것에 기댄다', () => {
    for (const prefix of Object.values(REORG_REASON)) {
      expect(prefix.endsWith(':')).toBe(true);
    }
  });

  /**
   * 🔴 **359 가 쓰던 값을 그대로 유지한다.**
   *
   * 431 이 정본을 이 파일로 옮겼을 뿐이다. 값이 바뀌면 이미 `point_transactions` 에 쌓인
   * 줄과 운영 질의(`LIKE 'REORG_%'`)가 어긋난다.
   */
  it('충전 파일이 같은 값을 재수출한다 — 359 이전 줄이 살아 있다', () => {
    expect(CHARGE_FAIL_REASON.REORG_RESTORED).toBe('REORG_RESTORED:');
    expect(CHARGE_FAIL_REASON.REORG_UNRECOVERABLE).toBe('REORG_UNRECOVERABLE:');
    expect(CHARGE_FAIL_REASON.REORG_RESTORED).toBe(REORG_REASON.RESTORED);
    expect(CHARGE_FAIL_REASON.REORG_UNRECOVERABLE).toBe(
      REORG_REASON.UNRECOVERABLE,
    );
  });

  it('255자를 넘는 사유를 잘라 UPDATE 가 터지지 않게 한다', () => {
    expect(truncateReason('가'.repeat(300))).toHaveLength(255);
    expect(truncateReason('짧다')).toBe('짧다');
  });
});
