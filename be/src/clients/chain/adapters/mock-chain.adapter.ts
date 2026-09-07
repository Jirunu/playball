/**
 * @file MockChainAdapter
 * @description 테스트 및 로컬 개발용 인메모리 체인 포트 어댑터. 결정적 블록 전진 및 이벤트 방출 지원.
 */

import { ChainPort, NormalizedChainEvent } from '../chain.port';

/**
 * 인메모리 이벤트 배열 기반 ChainPort 목 어댑터.
 *
 * 블록 높이를 수동으로 전진시키고 이벤트를 큐에 직접 주입하여 인덱서 동작을 결정론적으로 검증할 수 있습니다.
 */
export class MockChainAdapter implements ChainPort {
  private height = 0n;
  private readonly events: NormalizedChainEvent[] = [];
  /** 소비된 것으로 간주할 논스 (`account:nonce`). 테스트가 직접 채운다. */
  private readonly usedNonces = new Set<string>();

  /**
   * 테스트용: 논스를 소비된 것으로 표시합니다 (S15P21A503-199).
   *
   * @param account - 서명자 지갑 주소
   * @param nonce - 10진수 문자열 논스
   */
  markNonceUsed(account: string, nonce: string): void {
    this.usedNonces.add(`${account.toLowerCase()}:${nonce}`);
  }

  /**
   * 테스트용: 현재 블록 번호를 지정된 수만큼 전진시킵니다.
   *
   * @param n - 전진시킬 블록 수
   */
  advanceBlocks(n: number): void {
    this.height += BigInt(n);
  }

  /**
   * 테스트용: 현재 블록 높이로 모의 이벤트를 큐에 추가합니다.
   *
   * @param event - 블록 번호가 제외된 이벤트 객체
   */
  emit(event: Omit<NormalizedChainEvent, 'blockNumber'>): void {
    this.events.push({ ...event, blockNumber: this.height });
  }

  /**
   * 현재 가상 블록 높이를 반환합니다.
   *
   * @returns 최신 블록 번호
   */
  getLatestBlockNumber(): Promise<bigint> {
    return Promise.resolve(this.height);
  }

  /**
   * 블록 범위 및 주소 필터에 일치하는 모의 이벤트를 반환합니다.
   *
   * @param fromBlock - 조회 시작 블록 번호 (포함)
   * @param toBlock - 조회 종료 블록 번호 (포함)
   * @param addresses - 감시 대상 주소 목록 (소문자 정규화 비교)
   * @returns 필터링된 이벤트 목록
   */
  /**
   * 표시해 둔 논스만 소비된 것으로 답합니다.
   *
   * **기본이 `false` 인 것이 mock 에서 옳다.** 실제 체인이 없으므로 소각이 일어났을 수
   * 없고, 그래서 미전송 인출 복구가 표시 잔액을 되돌리는 것이 정확한 결과다.
   *
   * @param _marketAddress - 사용하지 않는다. mock 에는 컨트랙트가 하나뿐이다
   * @param account - 서명자 지갑 주소
   * @param nonce - 10진수 문자열 논스
   * @returns {@link markNonceUsed} 로 표시한 논스면 true
   */
  isNonceUsed(
    _marketAddress: string,
    account: string,
    nonce: string,
  ): Promise<boolean> {
    return Promise.resolve(
      this.usedNonces.has(`${account.toLowerCase()}:${nonce}`),
    );
  }

  getEvents(
    fromBlock: bigint,
    toBlock: bigint,
    addresses: readonly string[],
  ): Promise<NormalizedChainEvent[]> {
    const wanted = new Set(addresses.map((a) => a.toLowerCase()));

    return Promise.resolve(
      this.events.filter(
        (e) =>
          e.blockNumber >= fromBlock &&
          e.blockNumber <= toBlock &&
          wanted.has(e.address.toLowerCase()),
      ),
    );
  }
}
