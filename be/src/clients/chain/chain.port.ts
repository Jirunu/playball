/**
 * @file ChainPort
 * @description 블록체인 노드와의 상호작용(최신 블록 조회, 이벤트 로그 수집)을 추상화하는 포트 인터페이스
 */

/**
 * 인덱서가 소비하는 표준화된 온체인 이벤트 로그 구조체.
 *
 * 이더리움 원시 로그 타입을 추상화하여, 라이브러리(ethers 등) 의존성을 숨기고 일관된 포맷을 제공합니다.
 */
export interface NormalizedChainEvent {
  /** 체인 ID */
  chainId: number;
  /** 이벤트가 발생한 블록 번호 */
  blockNumber: bigint;
  /** 블록 해시 */
  blockHash: string;
  /** 트랜잭션 해시 */
  txHash: string;
  /** 트랜잭션 내 로그 인덱스 */
  logIndex: number;
  /** 이벤트를 발생시킨 컨트랙트 주소 (소문자 hex) */
  address: string;
  /** ABI 상의 이벤트 이름 */
  eventName: string;
  /**
   * 정규화된 이벤트 인자 맵
   * - uint* / int*: 10진수 문자열
   * - bytes32: 0x 접두사 64자리 hex 문자열
   * - address: 0x 접두사 40자리 hex 문자열
   */
  args: Record<string, unknown>;
}

/**
 * 한 선택지의 배당률을 이루는 분자와 분모.
 *
 * 배당률 자체가 아니라 그 재료를 그대로 옮긴다. 나눗셈을 조회 계층에서 끝내면 표시용 내림이
 * 섞여, 정산 금액을 파생할 때 필요한 원래 분수를 되살릴 수 없다.
 */
export interface PreviewOdds {
  /** 산정 가능 여부. `false` 면 아래 두 값은 의미가 없다. */
  available: boolean;
  /** 수수료를 뺀 순풀. 원금을 포함한 배당률의 분자. */
  netPool: bigint;
  /** 그 선택지에 걸린 합계. 배당률의 분모다. */
  optionPool: bigint;
}

/**
 * 묶음 배당률 조회의 한 쌍 (S15P21A503-900).
 *
 * 컨트랙트의 `OddsQuery` 구조체와 칸 이름·순서가 같다(`PredictionMarket.sol`). 두 배열
 * `(uint256[], uint8[])` 이 아니라 구조체 배열인 이유는 **길이가 어긋날 수 없기 때문**이다
 * (ADR-0017 의 기각한 대안).
 */
export interface OddsQuery {
  /** 온체인 이벤트 번호. DB 기본키가 아니다 */
  eventId: bigint;
  /** 0부터 시작하는 선택지 번호 */
  optionIndex: number;
}

/**
 * 논스 조회 시점 (S15P21A503-443).
 *
 * - `'latest'` — **채굴된 것만** 본다. 멤풀에 떠 있는 트랜잭션은 안 보인다
 * - `'pending'` — 노드가 아는 **멤풀까지** 본다
 *
 * ⚠️ `'pending'` 도 확정이 아니다. 공개 RPC 는 노드 여러 대로 로드밸런싱되므로
 * **그 트랜잭션을 못 본 노드에 걸리면 여전히 `false`** 가 온다(`.env.example` 의 같은 경고).
 * 창이 좁아질 뿐 닫히지 않는다 — 확정 신호는 인덱서가 받는 로그다.
 *
 * 블록 번호를 열어 두지 않은 이유: 이 조회에 의미 있는 시점은 둘뿐이고,
 * 열어 두면 호출자가 임의 블록을 넣어 판정이 흔들린다.
 */
export type NonceBlockTag = 'latest' | 'pending';

/**
 * 온체인 데이터 조회를 위한 포트 인터페이스
 */
export interface ChainPort {
  /**
   * 현재 온체인의 최신 확정 블록 번호를 조회합니다.
   *
   * @returns 최신 블록 번호
   */
  getLatestBlockNumber(): Promise<bigint>;

  /**
   * 지정된 블록 범위 및 컨트랙트 주소 목록에 해당하는 이벤트 로그를 수집하여 정규화된 형태로 반환합니다.
   *
   * @param fromBlock - 조회 시작 블록 번호 (포함)
   * @param toBlock - 조회 종료 블록 번호 (포함)
   * @param addresses - 감시 대상 컨트랙트 주소 목록 (빈 배열인 경우 빈 배열 반환)
   * @returns 정규화된 이벤트 목록 (블록 번호 및 로그 인덱스 순 정렬)
   */
  getEvents(
    fromBlock: bigint,
    toBlock: bigint,
    addresses: readonly string[],
  ): Promise<NormalizedChainEvent[]>;

  /**
   * EIP-712 비트맵 논스가 이미 소비됐는지 조회합니다 (S15P21A503-199).
   *
   * @see NonceBlockTag — 조회 시점을 왜 인자로 받는지는 아래 `blockTag` 설명에 있다.
   *
   * ## 왜 조회가 필요한가
   *
   * 인출 전송이 `CHAIN_UNREACHABLE` 처럼 **성패를 알 수 없는 사유**로 실패하면, 원장 줄이
   * `REQUESTED` + Hard 예약이 걸린 상태로 남는다. 그 예약을 풀어도 되는지는 *"소각이 실제로
   * 일어났는가"* 에 달려 있고, **그 답을 아는 곳은 체인뿐이다.**
   *
   * 논스는 `withdrawFor` 가 성공했을 때만 소비된다(실패하면 트랜잭션 전체가 되돌아가
   * 비트도 함께 풀린다). 그래서 이 조회 하나로 판정이 끝난다 — 충전 복구가 *"얼마나 오래
   * 기다렸나"* 로 추측할 수밖에 없었던 것과 다르다(S15P21A503-303).
   *
   * ⚠️ **컨트랙트 주소를 인자로 받는다.** 이 포트는 특정 컨트랙트에 묶이지 않은 조회
   * 계층이고(`getEvents` 도 주소를 받는다), 어댑터가 마켓 주소를 알 이유가 없다.
   *
   * ## 🔴 `blockTag` 를 기본값 없이 받는다 (S15P21A503-443)
   *
   * 예전에는 인자가 없어 노드 기본값인 `latest` 로 물었다. 그러면 **멤풀에 떠 있는
   * 트랜잭션을 "안 나갔다" 로 답한다**(감사 `CHN-04`). 복구 루틴이 그 답을 믿고 예약을
   * 풀면, 뒤늦게 착지한 소각과 원장이 어긋난다(`WD-03`).
   *
   * 기본값을 두지 않는 이유는 {@link ChainPort.previewOdds} 와 같다 — **빠뜨려도 아무
   * 신호가 없기 때문**이다. 시점을 고르는 것이 이 조회의 절반이므로 호출자가 밝히게 한다.
   *
   * @param marketAddress - PredictionMarket 컨트랙트 주소
   * @param account - 서명자 지갑 주소
   * @param nonce - 10진수 문자열 uint256 논스
   * @param blockTag - 조회 시점. 되돌리기 전 판정에는 `'pending'` 을 쓴다
   * @returns 이미 쓰인 논스면 true
   */
  isNonceUsed(
    marketAddress: string,
    account: string,
    nonce: string,
    blockTag: NonceBlockTag,
  ): Promise<boolean>;

  /**
   * 현재 온체인 풀을 기준으로 한 선택지의 배당률 재료를 조회합니다.
   *
   * ## `blockTag` 를 기본값 없이 받는 이유
   *
   * 한 이벤트의 배당률을 보여주려면 **선택지마다 한 번씩** 호출해야 한다. 호출 사이에 베팅이
   * 체결되면 분자는 새 풀, 분모는 옛 풀이 되어 *어느 시점에도 존재한 적 없는 배당률*이 나온다.
   * 기본값을 두면 호출자가 빠뜨려도 아무 신호가 없으므로 인자로 강제한다.
   *
   * ⚠️ **`available === false` 의 사유는 알 수 없다.** 컨트랙트는 없는 이벤트·선택지, 취소,
   * 정산 후 패배 선택지, 빈 풀, 순풀 0 을 모두 같은 값으로 답한다. 되돌림도 아니다.
   *
   * @param marketAddress - PredictionMarket 컨트랙트 주소
   * @param eventId - 온체인 이벤트 번호
   * @param optionIndex - 0부터 시작하는 선택지 번호
   * @param blockTag - 조회 기준 블록. 한 응답의 모든 호출이 같은 값을 써야 한다
   * @returns 산정 가능 여부와 배당률의 분자·분모
   */
  previewOdds(
    marketAddress: string,
    eventId: bigint,
    optionIndex: number,
    blockTag: bigint,
  ): Promise<PreviewOdds>;

  /**
   * 여러 선택지의 배당률 재료를 **한 번의 `eth_call`** 로 조회합니다 (S15P21A503-900).
   *
   * ## 🔴 반환 순서가 계약이다
   *
   * **`queries[i]` 의 답이 반환 배열의 `i` 번째다.** 컨트랙트가 입력 순서를 그대로 유지한다
   * (`PredictionMarket.sol` 의 `previewOddsMany`). 부르는 쪽은 이 순서로만 짝을 맞춰야 하고,
   * 반환값 안의 무엇으로도 어느 질의의 답인지 되짚을 수 없다 — 세 값에 이벤트 번호가 없다.
   *
   * 짝이 밀리면 **다른 경기의 배당이 표시된다.** 숫자가 그럴듯해서 화면으로는 잡히지 않으므로
   * 구현체는 길이가 다르면 던진다.
   *
   * ## 왜 단건을 N번 부르지 않나
   *
   * 목록 한 쪽이 이벤트 × 선택지만큼 `eth_call` 을 만들었다(공개 목록 8×2 = 16건). 묶음은
   * 페이지 크기·선택지 개수와 무관하게 1건이다 — [ADR-0017](../../../docs/adr/0017-odds-batch-read.md).
   *
   * 한 `eth_call` 은 원자적이라 **조회 중간에 베팅이 끼어들 수 없다.** 단건 N회가 `blockTag`
   * 로 수동으로 지키던 성질을 구조적으로 얻는다. 그래도 `blockTag` 를 계속 받는 것은 응답의
   * `oddsBlockNumber` 가 *"언제의 판인가"* 를 가리켜야 하기 때문이다.
   *
   * ⚠️ **길이 상한은 이 포트가 정하지 않는다.** 실제 한계는 노드의 `eth_call` 가스 상한이고
   * 노드마다 다르다. 몇 개씩 끊어 부를지는 호출자가 정한다.
   *
   * ⚠️ `available === false` 의 사유를 알 수 없는 것은 단건과 같다.
   *
   * @param marketAddress - PredictionMarket 컨트랙트 주소
   * @param queries - 조회할 (이벤트 번호, 선택지) 쌍들. 비어 있으면 빈 배열이 나온다
   * @param blockTag - 조회 기준 블록
   * @returns `queries` 와 **같은 길이·같은 순서**의 결과
   */
  previewOddsMany(
    marketAddress: string,
    queries: readonly OddsQuery[],
    blockTag: bigint,
  ): Promise<PreviewOdds[]>;

  /**
   * 지갑이 실제로 들고 있는 포인트 토큰 잔액을 조회합니다 (S15P21A503-359).
   *
   * ## 왜 필요한가 — 원장·체인 대사의 유일한 기준
   *
   * `hardBalance` 는 *"체인 `balanceOf` 의 DB 투영"* 으로 정의돼 있다(정책 I7,
   * `ledger.ts` 머리말). 그 정의가 실제로 지켜지는지 확인할 방법이 지금까지 없었다.
   * 원장 안쪽 신호만으로는 **원장에 줄조차 없는 불일치**를 탐지할 수 없다.
   *
   * ## 🔴 정지 상태에서만 같다
   *
   * 진행 중인 흐름이 있으면 **달라도 정상이다.**
   *
   * | 진행 중인 일 | 방향 |
   * |---|---|
   * | 민팅이 채굴됐는데 확정 판정 전 | `balanceOf` > `hardBalance` |
   * | 베팅이 온체인에 나갔는데 인덱싱 전 | `balanceOf` < `hardBalance` |
   * | 인출 소각이 나갔는데 인덱싱 전 | `balanceOf` < `hardBalance` |
   * | 상금 수령이 채굴됐는데 인덱싱 전 | `balanceOf` > `hardBalance` |
   *
   * **그래서 호출자는 정지 상태를 먼저 판정해야 한다.** 그러지 않고 비교하면 정상 운영
   * 중에도 매번 경보가 울리고, 돈을 다루는 시스템에서 **오경보는 무경보만큼 나쁘다.**
   * 판정 조건은 `charge-recovery.service.ts` 의 대사 단계에 있다.
   *
   * ⚠️ **컨트랙트 주소를 인자로 받는다** — `getEvents` · `isNonceUsed` · `previewOdds` 와
   * 같은 규칙이다. 이 포트는 특정 컨트랙트에 묶이지 않은 조회 계층이다.
   *
   * @param pointTokenAddress - PointToken 컨트랙트 주소
   * @param account - 조회할 지갑 주소
   * @returns 온체인 잔액. `decimals = 0` 이라 값이 곧 포인트 수다
   */
  balanceOf(pointTokenAddress: string, account: string): Promise<bigint>;
}

/** ChainPort DI 토큰 */
export const CHAIN_PORT = Symbol('CHAIN_PORT');

/**
 * 인덱서 감시 대상 컨트랙트 주소 정의
 */
export interface WatchedAddress {
  /**
   * 커서 식별 및 로깅에 사용되는 레이블 ('market' | 'token' | 'playerCard').
   *
   * `playerCard` 는 S15P21A503-756 에서 더해진 세 번째 감시 대상(카드 NFT)이다.
   */
  label: 'market' | 'token' | 'playerCard';
  /** 컨트랙트 주소 */
  address: string;
}

/** WatchedAddress 목록 DI 토큰 */
export const WATCHED_ADDRESSES = Symbol('WATCHED_ADDRESSES');
