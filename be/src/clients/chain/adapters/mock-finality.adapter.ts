/**
 * @file MockFinalityAdapter
 * @description 테스트 및 로컬 개발용 최종 확정 판정 목 어댑터. 돌려줄 판정값을 테스트가 직접 심는다.
 */

import type { Finality, FinalityPort, FinalizedHead } from '../finality.port';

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
   * 심지 않았을 때의 재조직 감시 하한 (S15P21A503-430).
   *
   * **기본이 `0n` 인 것이 mock 에서 옳다.** *"관측한 블록 전부가 감시 대상"* 이라는 뜻인데,
   * 목 체인에는 블록이 몇 개뿐이라 비용이 없고 감지 경로가 항상 밟힌다. 실체인에서 이 값을
   * 쓰면 확정이 쌓일수록 RPC 가 선형으로 늘지만 여기에는 RPC 가 없다.
   */
  private watchFloor: bigint | null = 0n;

  /**
   * 심지 않았을 때의 `finalized` 태그 조회 결과 (S15P21A503-509).
   *
   * **기본이 `UNSUPPORTED` 인 것이 mock 에서 옳다.** 그 뜻이 *"이 노드는 `finalized` 태그를
   * 주지 않는다"* 이고, 목 체인에는 그 태그가 실제로 없다. 규칙을 재현하지 않으면서 정직한
   * 값이다.
   *
   * 🔴 `UNKNOWN` 이 기본이면 **인덱서가 한 틱도 돌지 않는다** — 그쪽은 *"줄 수 있는
   * 노드인데 이번에 못 받았다"* 라서 호출자가 폴백 없이 멈추는 값이다. 로컬이 그대로
   * 동작하는 것은 이 기본값 때문이다.
   *
   * 폴백값(`최신 − 확인 수`)을 여기서 계산할 수는 **없다** — 이 목에는 provider 가 없어
   * `latest` 를 알 방법이 아예 없다. 그래서 포트가 폴백을 호출자에게 맡긴다
   * ({@link FinalityPort.getFinalizedHead} 참고). 인덱서는 `UNSUPPORTED` 를 받아 전환
   * 이전과 똑같이 `최신 − CHAIN_CONFIRMATIONS` 로 따라간다 — 로컬과 통합 테스트가 그
   * 경로다.
   */
  private finalizedHead: FinalizedHead = { kind: 'UNSUPPORTED' };

  /**
   * 테스트용: 이후 모든 판정이 돌려줄 값을 지정합니다.
   *
   * @param verdict - 돌려줄 판정값
   */
  setVerdict(verdict: Finality): void {
    this.verdict = verdict;
  }

  /**
   * 테스트용: 이후 모든 조회가 돌려줄 재조직 감시 하한을 지정합니다.
   *
   * @param floor - 돌려줄 하한. `null` 은 조회 실패를 흉내 냅니다
   */
  setReorgWatchFloor(floor: bigint | null): void {
    this.watchFloor = floor;
  }

  /**
   * 테스트용: 이후 모든 조회가 돌려줄 `finalized` 태그 결과를 지정합니다
   * (S15P21A503-509).
   *
   * @param head - 돌려줄 결과. `UNSUPPORTED` 는 태그 미지원 노드, `UNKNOWN` 은 줄 수 있는
   *               노드의 일시적 조회 실패를 흉내 냅니다
   */
  setFinalizedHead(head: FinalizedHead): void {
    this.finalizedHead = head;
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

  /**
   * 심어 둔 재조직 감시 하한을 그대로 돌려줍니다.
   *
   * @returns 심어 둔 하한
   */
  getReorgWatchFloor(): Promise<bigint | null> {
    return Promise.resolve(this.watchFloor);
  }

  /**
   * 심어 둔 `finalized` 태그 결과를 그대로 돌려줍니다 (S15P21A503-509).
   *
   * @returns 심어 둔 결과. 심지 않았으면 `UNSUPPORTED`
   */
  getFinalizedHead(): Promise<FinalizedHead> {
    return Promise.resolve(this.finalizedHead);
  }
}
