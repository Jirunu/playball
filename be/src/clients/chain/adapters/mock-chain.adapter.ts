/**
 * @file MockChainAdapter
 * @description 테스트 및 로컬 개발용 인메모리 체인 포트 어댑터. 결정적 블록 전진 및 이벤트 방출 지원.
 */

import {
  ChainPort,
  NormalizedChainEvent,
  PreviewOdds,
  type OddsQuery,
} from '../chain.port';

/** 산정 불가 응답. 컨트랙트가 사유를 구분하지 않으므로 모든 불가 조건이 이 값이다. */
const UNAVAILABLE: PreviewOdds = {
  available: false,
  netPool: 0n,
  optionPool: 0n,
};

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
  /** 배당률 조회에 돌려줄 값 (`eventId:optionIndex`). 테스트가 직접 채운다. */
  private readonly previewOddsResults = new Map<string, PreviewOdds>();
  /** 온체인 잔액 (소문자 지갑 주소). 대사 스펙이 직접 채운다. */
  private readonly balances = new Map<string, bigint>();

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
   * 테스트용: 한 선택지의 배당률 조회 결과를 심습니다.
   *
   * **수수료 산식을 여기서 재현하지 않는다.** 반환할 세 값을 그대로 받는다 — 정답은
   * `packages/test-vectors/payout/preview.json` 한 곳에만 있어야 하고, 목이 자기 산식을
   * 가지면 컨트랙트가 바뀌어도 목 위의 테스트는 계속 통과한다.
   *
   * @param eventId - 온체인 이벤트 번호
   * @param optionIndex - 0부터 시작하는 선택지 번호
   * @param result - 그 조합에 돌려줄 값
   */
  setPreviewOdds(
    eventId: bigint,
    optionIndex: number,
    result: PreviewOdds,
  ): void {
    this.previewOddsResults.set(`${eventId}:${optionIndex}`, result);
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
   * ## 🔴 `blockTag` 를 아예 선언하지 않는다 (S15P21A503-443)
   *
   * 포트는 `blockTag: NonceBlockTag` 를 받지만 여기서는 매개변수 자리를 비운다 —
   * 구조적 타이핑이 **인자가 적은 구현**을 허용한다.
   *
   * **mock 에는 멤풀이 없기 때문이다.** `latest` 와 `pending` 을 흉내 내면 *없는 개념을
   * 있는 척* 하게 되고, 그 위에서 통과한 테스트가 실제 노드의 거동을 보증하지 못한다.
   * 받아 놓고 무시하는 것보다 **선언하지 않는 편이 그 사실을 더 분명히 말한다.**
   *
   * 시점에 따라 답이 갈리는 시나리오는 **스펙의 스텁**이 직접 만든다
   * (`withdrawals.service.spec.ts` 의 `FakeChain.markPendingOnly`).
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

  /**
   * 심어 둔 배당률만 돌려줍니다.
   *
   * **기본이 산정 불가인 것이 mock 에서 옳다.** 온체인 풀이 없으므로 배당을 나눌 근거도 없고,
   * 심지 않은 조합에 그럴듯한 값을 지어내면 화면에 가짜 배당이 뜬다.
   *
   * **`blockTag` 인자는 받지 않는다.** mock 은 블록별 과거 상태를 보관하지 않아 답이 같고,
   * 쓰지 않는 인자를 선언하면 "블록을 지켰다" 는 인상만 남는다. 같은 블록을 썼는지는
   * 서비스 스펙이 호출 인자를 직접 검사한다.
   *
   * @param _marketAddress - 사용하지 않는다. mock 에는 컨트랙트가 하나뿐이다
   * @param eventId - 온체인 이벤트 번호
   * @param optionIndex - 0부터 시작하는 선택지 번호
   * @returns {@link setPreviewOdds} 로 심은 값, 없으면 산정 불가
   */
  previewOdds(
    _marketAddress: string,
    eventId: bigint,
    optionIndex: number,
  ): Promise<PreviewOdds> {
    return Promise.resolve(
      this.previewOddsResults.get(`${eventId}:${optionIndex}`) ?? UNAVAILABLE,
    );
  }

  /**
   * 심어 둔 배당률을 **질의 순서 그대로** 돌려줍니다 (S15P21A503-900).
   *
   * 단건과 **같은 맵을 읽는다.** 묶음용 저장소를 따로 두면 같은 조합에 다른 답을 심을 수 있고,
   * 그러면 목 위에서만 목록과 상세가 갈린다 — 실제 컨트랙트는 `_previewOdds` 하나를 공유해
   * 그럴 수 없다.
   *
   * **`blockTag` 인자를 받지 않는 이유는 단건과 같다** — mock 은 블록별 과거 상태를 보관하지
   * 않아 답이 같고, 쓰지 않는 인자를 선언하면 "블록을 지켰다" 는 인상만 남는다.
   *
   * @param _marketAddress - 사용하지 않는다. mock 에는 컨트랙트가 하나뿐이다
   * @param queries - 조회할 (이벤트 번호, 선택지) 쌍들
   * @returns `queries` 와 같은 길이·같은 순서. 심지 않은 조합은 산정 불가
   */
  previewOddsMany(
    _marketAddress: string,
    queries: readonly OddsQuery[],
  ): Promise<PreviewOdds[]> {
    return Promise.resolve(
      queries.map(
        (query) =>
          this.previewOddsResults.get(
            `${query.eventId}:${query.optionIndex}`,
          ) ?? UNAVAILABLE,
      ),
    );
  }

  /**
   * 심어 둔 온체인 잔액을 돌려줍니다 (S15P21A503-359).
   *
   * ## 기본값이 `hardBalance` 가 아니라 **0 이 아닌 이유**
   *
   * 둘 다 틀렸다. mock 은 원장을 모르므로 `hardBalance` 를 흉내 낼 수 없고, 0 을 주면
   * 심지 않은 모든 사용자가 **대사 불일치로 잡힌다** — 대사를 쓰지 않는 다른 스펙까지
   * 경보를 만들게 된다.
   *
   * 그래서 심지 않았으면 {@link setBalance} 로 심으라고 **던진다.** 대사는 값이 정확해야
   * 의미가 있는 기능이라, 목이 지어낸 값으로 초록불이 뜨는 쪽이 더 나쁘다.
   *
   * @param _pointTokenAddress - 사용하지 않는다. mock 에는 컨트랙트가 하나뿐이다
   * @param account - 조회할 지갑 주소
   * @returns {@link setBalance} 로 심은 잔액
   */
  balanceOf(_pointTokenAddress: string, account: string): Promise<bigint> {
    const key = account.toLowerCase();
    const balance = this.balances.get(key);

    if (balance === undefined) {
      return Promise.reject(
        new Error(
          `mock 에 온체인 잔액이 심어져 있지 않습니다: ${key} — setBalance() 로 심는다`,
        ),
      );
    }

    return Promise.resolve(balance);
  }

  /**
   * 테스트용: 지갑의 온체인 잔액을 심습니다 (S15P21A503-359).
   *
   * @param account - 지갑 주소
   * @param balance - 조회 시 돌려줄 온체인 잔액
   */
  setBalance(account: string, balance: bigint): void {
    this.balances.set(account.toLowerCase(), balance);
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
