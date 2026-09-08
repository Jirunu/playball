/**
 * @file MockFinalityAdapter
 * @description 테스트 및 로컬 개발용 최종 확정 판정 목 어댑터. 돌려줄 판정값을 테스트가 직접 심는다.
 */

import type { Finality, FinalityPort } from '../finality.port';

/**
 * 인메모리 판정값 기반 FinalityPort 목 어댑터.
 *
 * **판정 규칙을 재현하지 않는다.** 확인 수와 해시를 여기서 다시 계산하면 규칙이 두 곳에
 * 생기고, 규칙이 틀려도 목 위의 테스트는 계속 통과한다. 돌려줄 값을 그대로 받는다.
 */
export class MockFinalityAdapter implements FinalityPort {
  /**
   * 심지 않았을 때의 판정값.
   *
   * **기본이 `FINAL` 인 것이 mock 에서 옳다.** 목 체인에는 재조직도 조회 실패도 없으므로
   * 관측된 블록이 뒤집힐 수 없다. 기본을 `PENDING` 으로 두면 로컬 개발에서 충전이 영원히
   * 확정되지 않는다.
   */
  private verdict: Finality = 'FINAL';

  /**
   * 테스트용: 이후 모든 판정이 돌려줄 값을 지정합니다.
   *
   * @param verdict - 돌려줄 판정값
   */
  setVerdict(verdict: Finality): void {
    this.verdict = verdict;
  }

  /**
   * 심어 둔 판정값을 그대로 돌려줍니다.
   *
   * **인자를 선언하지 않는다.** 셋 다 보지 않으므로 이름만 남기면 *"판정에 쓰이는 값"* 처럼
   * 읽힌다. 인자가 없는 시그니처가 포트를 그대로 만족하고, 이 목이 판정 규칙을 갖지 않는다는
   * 사실을 시그니처가 직접 말해 준다.
   *
   * @returns 심어 둔 판정값
   */
  check(): Promise<Finality> {
    return Promise.resolve(this.verdict);
  }
}
