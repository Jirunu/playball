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
}

/** ChainPort DI 토큰 */
export const CHAIN_PORT = Symbol('CHAIN_PORT');

/**
 * 인덱서 감시 대상 컨트랙트 주소 정의
 */
export interface WatchedAddress {
  /** 커서 식별 및 로깅에 사용되는 레이블 ('market' | 'token') */
  label: 'market' | 'token';
  /** 컨트랙트 주소 */
  address: string;
}

/** WatchedAddress 목록 DI 토큰 */
export const WATCHED_ADDRESSES = Symbol('WATCHED_ADDRESSES');
