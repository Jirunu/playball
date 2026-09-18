/**
 * @file RelayerTxPort
 * @description 릴레이어 온체인 트랜잭션(사용자 가스 대납 베팅 일괄 전송) 및 채굴 영수증 조회 포트 인터페이스
 */

import type { SentTx, SignedTx } from './admin-tx.port';

/**
 * 릴레이어 일괄 베팅 트랜잭션 단건 매개변수
 */
export interface PlaceBetParam {
  /** 온체인 이벤트 ID */
  eventId: bigint;
  /** 베팅 참여자 지갑 주소 (0x 접두사 40자리 hex) */
  bettor: string;
  /** 선택지 인덱스 (0-based) */
  optionIndex: number;
  /** 베팅 금액 (PointToken 단위) */
  amount: bigint;
  /** 순서 없는 EIP-712 비트맵 논스 (10진수 문자열 uint256) */
  nonce: string;
  /** 서명 만료 일시 (어댑터에서 unix 초 단위로 변환) */
  deadline: Date;
  /** 사용자가 서명한 EIP-712 서명 값 */
  signature: string;
}

/**
 * 정산 수령(배당·환불) 개별 전송 매개변수 (S15P21A503-196)
 */
export interface ClaimParam {
  /** 온체인 이벤트 ID */
  eventId: bigint;
  /** 수령자 지갑 주소 (0x 접두사 40자리 hex) */
  bettor: string;
  /**
   * 순서 없는 EIP-712 비트맵 논스 (10진수 문자열 uint256).
   *
   * ⚠️ 트랜잭션 순번을 뜻하는 **계정 논스(`SentTx.nonce`)와 다른 것이다.** 이쪽은 서명
   * 재사용을 막는 값이고 순서가 없다. 계정 논스는 어댑터의 `NonceManager` 가 관리한다.
   */
  nonce: string;
  /** 서명 만료 일시 (어댑터에서 unix 초 단위로 변환) */
  deadline: Date;
  /** 사용자가 서명한 EIP-712 `Claim` 서명 값 */
  signature: string;
}

/**
 * 포인트 인출(소각) 개별 전송 매개변수 (S15P21A503-199)
 */
export interface WithdrawParam {
  /**
   * 인출하는 지갑 주소 (0x 접두사 40자리 hex).
   *
   * **`bettor` 가 아니라 `account` 다.** 컨트랙트 `withdrawFor` 의 파라미터 이름이 그것이고,
   * 서명 타입 문자열에도 그 이름이 들어간다 — 다르게 쓰면 서명이 전부 거부된다.
   */
  account: string;
  /**
   * 소각할 포인트.
   *
   * 🔴 **서명 안에 들어 있는 값이라 릴레이어가 고칠 수 없다.** 여기에 다른 값을 실으면
   * 컨트랙트의 서명 검증이 깨져 `InvalidSignature` 로 되돌아온다. 그 방어가 없으면
   * 릴레이어(= 우리 백엔드)가 금액을 바꿔 남의 잔액을 통째로 태울 수 있다.
   */
  amount: bigint;
  /**
   * 순서 없는 EIP-712 비트맵 논스 (10진수 문자열 uint256).
   *
   * ⚠️ **인출마다 새 값이어야 한다.** 수령은 이벤트당 한 번이라 컨트랙트가 `_claimed`
   * 표식을 따로 들고 있지만, 인출에는 그런 상한이 없다 — 잔액이 남으면 몇 번이든 빼는 것이
   * 정상이다. 재사용을 막는 것이 이 논스 하나뿐이다.
   */
  nonce: string;
  /** 서명 만료 일시 (어댑터에서 unix 초 단위로 변환) */
  deadline: Date;
  /** 사용자가 서명한 EIP-712 `Withdraw` 서명 값 */
  signature: string;
}

/**
 * 카드 NFT 발행 전송 매개변수 (S15P21A503-761).
 *
 * 🔴 **`signature` 를 뺀 네 칸이 사용자가 서명한 값 그대로다.** 릴레이어가 하나라도 바꿔
 * 보내면 컨트랙트가 복원한 서명자가 달라져 `InvalidSignature` 로 되돌아온다. 특히 `cid` 를
 * 바꿀 수 없다는 것이 **사용자가 서명하지 않은 이미지가 영구히 박히는 것**을 막는 장치다.
 */
export interface MintCardParam {
  /**
   * 카드를 받을 주소. **서명자와 같아야 한다.**
   *
   * 컨트랙트 `mintFor` 의 파라미터 이름이 `owner` 이고 서명 타입 문자열에도 그 이름이
   * 들어간다 — `Withdraw` 가 `bettor` 가 아니라 `account` 인 것과 같은 이유다.
   */
  owner: string;
  /** Pinata 에 핀된 이미지의 CID. **`ipfs://` 접두사 없이** 넘긴다. */
  cid: string;
  /**
   * 순서 없는 EIP-712 논스 (10진수 문자열 uint256).
   *
   * ⚠️ 계정 논스(`SignedTx.nonce`)와 **다른 것이다.** 이쪽은 서명 재사용을 막는 값이고,
   * `PlayerCard` 는 계정별 매핑으로 사용 여부만 본다 — 베팅·수령·인출의 비트맵과도
   * **다른 저장소**다(컨트랙트가 다르다).
   */
  nonce: string;
  /** 서명 만료 일시 (어댑터에서 unix 초 단위로 변환) */
  deadline: Date;
  /** 사용자가 서명한 EIP-712 `MintCard` 서명 값 */
  signature: string;
}

/**
 * 온체인 트랜잭션 채굴 영수증 요약 정보
 */
export interface ChainTxReceipt {
  /** 채굴된 블록 번호 */
  blockNumber: bigint;
  /** 실행 상태 (1: 성공, 0: Revert) */
  status: number;
}

/**
 * 릴레이어 트랜잭션 전송 및 영수증 조회 포트
 */
export interface RelayerTxPort {
  /**
   * 사용자들의 베팅 서명들을 묶어 온체인에 배치 트랜잭션으로 전송합니다.
   *
   * @param requests - 일괄 처리할 베팅 요청 매개변수 목록
   * @returns 트랜잭션 브로드캐스트 결과
   */
  placeBetBatch(requests: PlaceBetParam[]): Promise<SentTx>;

  /**
   * 사용자의 수령 서명 한 건을 온체인에 **개별** 트랜잭션으로 전송합니다 (S15P21A503-196).
   *
   * ## 왜 배치가 아닌가
   *
   * 베팅은 접수 시점에 이미 포인트를 예약해서, 한 건이 실패해도 배치 전체를 되돌릴 수 없었다
   * (되돌리면 거절 로그가 안 남아 예약을 풀 자리가 사라진다). 수령에는 그 예약이 없다 —
   * **실패하면 아무 일도 없었던 것이 정확한 결과**이고 같은 서명으로 다시 부르면 된다.
   * 그리고 수령은 정산 후 며칠에 걸쳐 띄엄띄엄 오므로 묶을 배치가 애초에 차지 않는다.
   *
   * ## 왜 이 포트인가
   *
   * 컨트랙트의 `claimFor` 가 `msg.sender != _relayer` 를 `NotRelayer` 로 되돌린다. 관리자
   * 지갑으로는 보낼 수 없다. 그리고 릴레이어 계정의 `NonceManager` 는 **하나여야 한다** —
   * 포트를 새로 만들면 인스턴스가 둘이 되어 같은 계정 논스를 각자 배정하고, 한 트랜잭션이
   * 다른 것을 밀어낸다 (`AdminTxPort.mint` 주석과 같은 판단).
   *
   * @param request - 수령 전송 매개변수
   * @returns 트랜잭션 브로드캐스트 결과
   */
  claimFor(request: ClaimParam): Promise<SentTx>;

  /**
   * 사용자의 인출 서명 한 건을 온체인에 **개별** 트랜잭션으로 전송합니다 (S15P21A503-199).
   *
   * ## 수령과 같은 포트, 다른 성질
   *
   * 배치를 안 쓰는 이유와 이 포트에 두는 이유는 {@link claimFor} 와 같다 — `withdrawFor` 도
   * `msg.sender != _relayer` 를 `NotRelayer` 로 되돌리고, 릴레이어 계정의 `NonceManager` 는
   * 하나여야 한다.
   *
   * 🔴 **다른 점은 실패의 무게다.** 수령은 실패하면 아무 일도 없었던 것이 정확한 결과지만,
   * 인출은 **접수 시점에 이미 Hard 를 예약해 두었다.** 그래서 호출부는 실패 분류를 보고
   * *"체인에 안 갔음이 확실한가"* 를 판정해 예약을 풀지 정해야 한다
   * (`withdrawals.service.ts` 의 `RESTORE_ON`). 풀지 말지를 이 포트가 정하지 않는다.
   *
   * @param request - 인출 전송 매개변수
   * @returns 트랜잭션 브로드캐스트 결과
   */
  withdrawFor(request: WithdrawParam): Promise<SentTx>;

  /**
   * 카드 NFT 발행 트랜잭션을 **서명만** 합니다 (S15P21A503-761). 체인에는 아무것도 가지 않습니다.
   *
   * ## 왜 이것만 서명과 전송이 갈라져 있나
   *
   * 수령·인출은 실패하면 **같은 사용자 서명으로 다시 부르면 되고**, 그래서 어댑터가
   * populate·서명·브로드캐스트를 한 번에 한다. 발행은 그럴 수 없다.
   *
   * ```text
   * ① 전송 → 타임아웃 (갔는지 모른다)
   * ② 다음 틱이 같은 사용자 서명으로 재호출
   * ③ 그런데 ① 이 실제로는 채굴돼 있었다
   * ④ → revert NonceAlreadyUsed → REVERTED 로 분류
   * ⑤ 🔴 그 분류가 곧 환불 조건이라 성공한 민팅을 되돌린다
   * ```
   *
   * 서명 바이트를 저장해 **같은 바이트를 다시 브로드캐스트**하면 계정 논스가 같아 두 번
   * 채굴될 수 없고, 위 ②가 새 트랜잭션이 아니게 되어 경로 자체가 사라진다
   * (ADR-0015 §결정 6 · `charge-mint.worker.ts` 와 같은 패턴).
   *
   * 🔴 **논스를 소비하므로 직렬화 큐에 선다.** 수령·인출·배치와 같은 릴레이어 계정이다.
   *
   * @param param - 발행 전송 매개변수
   * @returns 서명된 트랜잭션. 해시는 서명된 RLP 의 keccak256 이라 **보내기 전에 확정**돼 있다
   */
  signMintCard(param: MintCardParam): Promise<SignedTx>;

  /**
   * 이미 서명된 트랜잭션 바이트를 브로드캐스트합니다 (S15P21A503-761).
   *
   * 같은 바이트를 몇 번 보내도 **계정 논스가 같아 두 번 채굴되지 않는다.** 그래서
   * 재전송이 안전하다.
   *
   * ⚠️ **논스를 소비하지 않으므로 직렬화 큐에 서지 않는다** — 서명이 이미 끝난 바이트다.
   *
   * @param rawTx - `signMintCard` 가 돌려준 서명본
   */
  broadcast(rawTx: string): Promise<void>;

  /**
   * 전송된 트랜잭션의 채굴 영수증을 조회합니다.
   *
   * @param txHash - 조회할 트랜잭션 해시
   * @returns 채굴 완료 시 영수증 객체, 아직 채굴되지 않았거나 대기 중인 경우 null
   */
  getTransactionReceipt(txHash: string): Promise<ChainTxReceipt | null>;
}

/**
 * 릴레이어 트랜잭션 실패 사유 분류
 */
export type RelayerTxFailure =
  | 'REVERTED'
  | 'INSUFFICIENT_GAS_FUNDS'
  | 'CHAIN_UNREACHABLE'
  | 'NONCE_CONFLICT'
  /**
   * 결과를 모른다 (S15P21A503-442). **실패했다는 뜻이 아니다.**
   *
   * 🔴 이 값을 `RESTORE_ON`(`withdrawals.service.ts`) 같은 **되돌림 목록에 넣지 마라.**
   * 인출은 접수 시점에 이미 Hard 를 예약해 두었고, 갔는지 모르는 채 풀면
   * 뒤늦게 착지한 소각과 원장이 어긋난다.
   *
   * ✅ 배치 릴레이어도 같은 판단을 한다 (S15P21A503-477, 감사 RLY-02 해소). 확정 실패만
   * 편성을 풀고(`UNBIND_ON`), 이 값을 포함한 불확실 실패는 **배치를 보류한다** —
   * `relayer.service.ts` 의 `holdBatch`.
   */
  | 'UNKNOWN'

  /**
   * 게이트웨이가 레이트리밋으로 거절했다 (S15P21A503-608). HTTP 429.
   *
   * 🔴 **`UNKNOWN` 과 같은 무게다 — "확실히 안 갔다" 가 아니다.** `RESTORE_ON` ·
   * `UNBIND_ON` 어디에도 넣지 마라. 근거는 `adapters/ethers-error.ts` 의 같은 이름
   * 주석에 있다.
   */
  | 'RATE_LIMITED';

/**
 * 릴레이어 온체인 트랜잭션 오류 예외
 */
export class RelayerTxError extends Error {
  constructor(
    readonly failure: RelayerTxFailure,
    readonly detail?: string,
  ) {
    super(detail ? `${failure}: ${detail}` : failure);
    this.name = 'RelayerTxError';
  }
}

/** RelayerTxPort DI 토큰 */
export const RELAYER_TX_PORT = Symbol('RELAYER_TX_PORT');
