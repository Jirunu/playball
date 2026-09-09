/**
 * @file AdminTxPort
 * @description 관리자 권한 온체인 트랜잭션(베팅 이벤트 생성, 정산, 취소) 전송 포트 인터페이스
 */

/**
 * 트랜잭션 브로드캐스트 결과
 */
export interface SentTx {
  /** 체인 ID */
  chainId: number;
  /** 브로드캐스트된 트랜잭션 해시 */
  txHash: string;
  /** 트랜잭션에 할당된 계정 논스 */
  nonce: number;
}

/**
 * **브로드캐스트하지 않은** 서명 완료 트랜잭션 (S15P21A503-357).
 *
 * ## {@link SentTx} 와 같은 세 칸 + `rawTx` 인데 왜 다른 타입인가
 *
 * **얻는 시점이 다르다.** `SentTx` 는 *"보냈다"* 의 결과이고 이것은 *"보내기 전"* 의 상태다.
 * 서명이 끝나면 해시와 논스가 이미 확정되므로(해시는 서명된 RLP 의 keccak256), **체인에
 * 아무것도 보내지 않은 채로 식별자를 영속화할 수 있다.** 그것이 이 타입의 존재 이유다.
 *
 * 두 타입을 합치면 *"이 값이 브로드캐스트된 트랜잭션의 것인가"* 를 타입이 말해 주지 못한다.
 */
export interface SignedTx {
  /** 체인 ID */
  chainId: number;
  /** 서명으로 이미 확정된 트랜잭션 해시. 브로드캐스트 여부와 무관하다 */
  txHash: string;
  /** 이 트랜잭션에 배정된 계정 논스 (순번) */
  nonce: number;
  /** 직렬화된 서명 트랜잭션 (0x + RLP hex). **재전송은 이 바이트를 그대로 다시 보낸다** */
  rawTx: string;
}

/**
 * 베팅 이벤트 생성 트랜잭션 매개변수
 */
export interface CreateEventParams {
  /** 0x 접두사 64자리 메타데이터 SHA-256 해시 */
  metadataHash: string;
  /** 온체인 베팅 마감 일시 (어댑터에서 unix 초 단위로 변환) */
  closesAt: Date;
  /** 선택지 개수 */
  optionCount: number;
  /** 최소 베팅 금액 (PointToken 단위) */
  minAmount: bigint;
  /** 최대 베팅 금액 (PointToken 단위) */
  maxAmount: bigint;
}

/**
 * 관리자 권한 온체인 트랜잭션 전송 포트
 */
export interface AdminTxPort {
  /**
   * 신규 베팅 이벤트를 온체인 컨트랙트에 생성합니다.
   *
   * @param params - 이벤트 생성 파라미터
   * @returns 트랜잭션 브로드캐스트 결과
   */
  createEvent(params: CreateEventParams): Promise<SentTx>;

  /**
   * 베팅 이벤트를 최종 승리 선택지로 정산합니다.
   *
   * @param eventId - 온체인 이벤트 ID
   * @param winningOption - 승리 선택지 번호
   * @returns 트랜잭션 브로드캐스트 결과
   */
  settle(eventId: bigint, winningOption: number): Promise<SentTx>;

  /**
   * 베팅 이벤트를 취소 처리합니다.
   *
   * @param eventId - 온체인 이벤트 ID
   * @returns 트랜잭션 브로드캐스트 결과
   */
  cancel(eventId: bigint): Promise<SentTx>;

  /**
   * 포인트 발행 트랜잭션에 **서명만 한다. 보내지 않는다** (S15P21A503-174 · 357).
   *
   * ## 대상 컨트랙트가 다른데 왜 같은 포트인가
   *
   * 위 셋은 `PredictionMarket`, 이것은 `PointToken` 이다. 그래도 나누지 않는 이유는
   * **부르는 계정이 같기 때문이다** — `PointToken._minter` 는 관리자 주소이고
   * (`env.schema.ts` 의 `CHAIN_ADMIN_PRIVATE_KEY` 주석), rpc 어댑터는 그 지갑을
   * `NonceManager` 로 감싸 논스를 순차 배정한다.
   *
   * 포트를 새로 만들면 그 `NonceManager` 가 **인스턴스 둘**이 되어 같은 계정의 pending
   * 논스를 각자 조회하게 된다. 한쪽이 다른 쪽을 대체하는(replacement transaction
   * underpriced) 사고가 나는데, 그것이 `NonceManager` 를 쓴 이유 자체다.
   *
   * ## 왜 서명과 전송이 갈라져 있나 (S15P21A503-357)
   *
   * 둘이 한 덩어리면 **식별자를 브로드캐스트 전에 저장할 방법이 없다.** 그러면
   * *"보냈는데 DB 기록이 실패한"* 줄과 *"안 보낸"* 줄이 DB 에서 똑같이 보이고, 복구가
   * 신규 논스로 재민팅해 **이중 민팅**이 난다. 서명을 떼어내면 순서가
   * `서명 → 영속화 → 브로드캐스트` 가 되어, DB 가 실패할 수 있는 시점에는 체인에 아무것도
   * 없고 체인에 뭔가 있는 시점에는 식별자가 이미 DB 에 있다.
   *
   * ⚠️ **논스를 소비한다.** 서명한 트랜잭션을 브로드캐스트하지 않으면 그 논스가 비어
   * 후속 관리자 트랜잭션(`createEvent`·`settle`·`cancel` 포함)이 체인에서 막힌다.
   * 호출자는 서명 후 반드시 {@link broadcast} 까지 책임진다 —
   * [`charge-mint.worker.ts`](../../modules/point-transactions/charge-mint.worker.ts) 가
   * 재브로드캐스트를 신규 서명보다 먼저 처리하는 이유다.
   *
   * @param to 받을 지갑. **소문자 주소**를 넘긴다 (`users.walletAddress` 규칙).
   * @param amount 발행량. `decimals = 0` 이라 값이 곧 포인트 수다 (1:1 고정 환율).
   * @returns 브로드캐스트 전에 이미 확정된 식별 정보와 서명 원본 바이트
   */
  signMint(to: string, amount: bigint): Promise<SignedTx>;

  /**
   * 서명된 트랜잭션 원본 바이트를 브로드캐스트한다 (S15P21A503-357).
   *
   * ## **여러 번 불러도 안전하다**
   *
   * 같은 바이트는 같은 트랜잭션이므로 두 번 채굴될 수 없다. 그래서 결과가 불명한 전송의
   * 처방이 *"같은 것을 다시 보낸다"* 가 된다 (정책 §5-1 ③).
   *
   * **이미 처리된 것을 뜻하는 노드 응답은 성공으로 흡수한다** — `already known`(멤풀에 있다)
   * 과 `nonce too low`(채굴됐다)다. 오류로 올리면 호출자가 *"전송 실패"* 로 기록해 실제로
   * 성사된 민팅을 실패로 뒤집는다.
   *
   * ⚠️ `nonce too low` 는 **다른 트랜잭션이 그 논스를 가져간 경우**에도 나온다. 그때 이
   * 민팅은 영영 채굴되지 않지만, 흡수해도 이중 민팅은 아니다 — 확정 판정(S15P21A503-358)이
   * 통과하지 않으므로 줄은 `PAID` 로 남고 S15P21A503-359 의 판별 대상이 된다.
   *
   * @param rawTx {@link signMint} 가 돌려준 서명 원본 바이트
   */
  broadcast(rawTx: string): Promise<void>;
}

/**
 * 관리자 트랜잭션 실패 사유 분류
 */
export type AdminTxFailure =
  | 'REVERTED'
  | 'INSUFFICIENT_GAS_FUNDS'
  | 'CHAIN_UNREACHABLE'
  | 'NONCE_CONFLICT';

/**
 * 관리자 온체인 트랜잭션 오류 예외
 */
export class AdminTxError extends Error {
  constructor(
    readonly failure: AdminTxFailure,
    readonly detail?: string,
  ) {
    super(detail ? `${failure}: ${detail}` : failure);
    this.name = 'AdminTxError';
  }
}

/** AdminTxPort DI 토큰 */
export const ADMIN_TX_PORT = Symbol('ADMIN_TX_PORT');
