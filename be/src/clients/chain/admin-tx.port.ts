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
 * 민팅 트랜잭션의 채굴 영수증 (S15P21A503-359).
 *
 * ## `RelayerTxPort.ChainTxReceipt` 와 왜 다른 타입인가
 *
 * 두 칸이 더 있고, **둘 다 없으면 정책 §5-1 ④를 구현할 수 없다.**
 *
 * | 칸 | 왜 필요한가 |
 * |---|---|
 * | `blockHash` | 재조직 판정에 쓴다. 확인 수만으로는 그 높이에 **다른 블록**이 들어온 것을 놓친다 |
 * | `mint` | 정책 §5-1 ④가 확정 실패의 판별로 *"영수증 `status = 0`, **또는 지갑·금액 불일치**"* 를 든다. `status` 만으로는 뒤쪽 절반을 판정할 수 없다 |
 *
 * ## `status = 1` 인데 원장에 연결이 안 된 경우가 셋이고, `mint` 가 그것을 가른다
 *
 * | `mint` | 뜻 | 처방 |
 * |---|---|---|
 * | `to`·`value` 일치 | 민팅은 정상. 인덱서가 아직 못 읽었다 | **보류** |
 * | `to` 불일치 | 남의 지갑으로 발행됐다 | 확정 실패 + 🔴 긴급 경고 |
 * | `value` 불일치 | 신청과 다른 금액이 발행됐다 | 확정 실패 + 🔴 긴급 경고 |
 * | `null` | 이 트랜잭션에 민팅 로그가 없다 | 🔴 있을 수 없다. 경고 |
 *
 * 파싱을 어댑터가 하는 이유는 **어댑터가 이미 `PointToken` ABI 를 알기 때문이다**
 * ({@link AdminTxPort.signMint} 가 그 컨트랙트를 부른다). 원시 로그를 넘기면 서비스가
 * ABI 디코딩을 하게 되고, 그것은 어댑터의 일이다.
 */
export interface MintReceipt {
  /** 채굴된 블록 번호 */
  blockNumber: bigint;
  /** 채굴된 블록의 해시. 재조직 판정의 기준선이다 */
  blockHash: string;
  /** 실행 상태 (1: 성공, 0: Revert) */
  status: number;
  /**
   * 이 트랜잭션이 남긴 `Transfer(0x0 → to, value)` 로그를 파싱한 값.
   *
   * 민팅 로그가 없으면 `null` 이다. `status = 0` 이면 로그 자체가 없으므로 언제나 `null`.
   */
  mint: { to: string; value: bigint } | null;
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

  /**
   * 민팅 트랜잭션의 채굴 영수증을 조회한다 (S15P21A503-359).
   *
   * ## 🔴 `null` 은 "안 갔다" 가 아니다
   *
   * `null` 이 뜻할 수 있는 것이 셋이고 **구분되지 않는다.**
   *
   * 1. 아직 채굴되지 않았다 (멤풀에 있다)
   * 2. 브로드캐스트가 실제로 안 나갔다
   * 3. 🔴 **공개 RPC 가 로드밸런싱돼서 그 트랜잭션을 못 본 노드에 걸렸다**
   *    (`.env.example` 의 Amoy 절 · S15P21A503-336 §2 4번)
   *
   * 그래서 호출자는 `null` 에서 **아무 결론도 내리면 안 된다.** 정책 §5-1 ③ 의
   * *"타임아웃은 실패의 증거가 아니다"* 가 이것이고, `null` 을 *"안 갔다"* 로 읽어
   * 신규 논스로 재민팅하면 **이중 민팅**이 난다.
   *
   * ⚠️ **`null` 이 아닌 응답은 로드밸런싱과 무관하게 신뢰할 수 있다.** 노드가 영수증을
   * 돌려줬다는 것은 그 노드가 그 블록을 갖고 있다는 뜻이고, 영수증을 지어내지 않는다.
   * 그 블록이 나중에 뒤집히는 위험은 `blockHash` 와 확정 판정이 따로 잡는다.
   *
   * ## S15P21A503-336 이 이 조회를 기각했었다 — 전제가 바뀌었다
   *
   * 336 §2 는 *"`txHash` 를 확보해 조회로 판정한다"* 를 기각했고 사유 5개 중 1·5 가
   * *"서명 전에 터지면 `txHash` 가 없다"* 와 *"`send()` 를 분해해야 해서 비용이 크다"*
   * 였다. **S15P21A503-357 이 그 둘을 무효화했다** — 전송이 `signMint`/`broadcast` 로
   * 갈라졌고 모든 전송이 브로드캐스트 **전에** `txHash` 를 영속화한다.
   *
   * 남은 사유 3·4(`null` 의 모호성)는 여전히 맞지만, 위 규칙대로 `null` 에서 결론을
   * 내리지 않으면 무해하다.
   *
   * @param txHash 조회할 트랜잭션 해시. `signMint` 가 확정해 원장에 적어 둔 값이다
   * @returns 채굴됐으면 영수증. **아직 채굴되지 않았거나 노드가 모르면 `null`**
   */
  getMintReceipt(txHash: string): Promise<MintReceipt | null>;
}

/**
 * 관리자 트랜잭션 실패 사유 분류
 */
export type AdminTxFailure =
  | 'REVERTED'
  | 'INSUFFICIENT_GAS_FUNDS'
  | 'CHAIN_UNREACHABLE'
  | 'NONCE_CONFLICT'
  /**
   * 결과를 모른다 (S15P21A503-442). **실패했다는 뜻이 아니다.**
   *
   * 🔴 이 값을 `FAIL_LEDGER_ON`(`charge-mint.worker.ts`)이나
   * `DISCARD_PENDING_ON`(`betting-events.service.ts`) 같은 **파괴 목록에 넣지 마라.**
   * 두 목록은 "체인에 아무것도 안 갔음이 확실한" 사유만 담는다.
   */
  | 'UNKNOWN'

  /**
   * 게이트웨이가 레이트리밋으로 거절했다 (S15P21A503-608). HTTP 429.
   *
   * 🔴 **`UNKNOWN` 과 같은 무게다 — "확실히 안 갔다" 가 아니다.** 어느 파괴 목록에도
   * 넣지 마라. 근거는 `adapters/ethers-error.ts` 의 같은 이름 주석에 있다.
   */
  | 'RATE_LIMITED';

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
