/**
 * @file MockAdminTxAdapter
 * @description 테스트 및 로컬 개발용 AdminTxPort 목 어댑터. 관리자 트랜잭션 전송 호출 기록 및 모의 실패 주입 지원.
 */

import { keccak256, toUtf8Bytes } from 'ethers';
import {
  AdminTxError,
  type AdminTxFailure,
  type AdminTxPort,
  type CreateEventParams,
  type MintReceipt,
  type SentTx,
  type SignedTx,
} from '../admin-tx.port';

/** 모의 어댑터 호출 기록 정보 */
type AdminCall =
  | { method: 'createEvent'; params: CreateEventParams }
  | { method: 'settle'; eventId: bigint; winningOption: number }
  | { method: 'cancel'; eventId: bigint }
  | { method: 'signMint'; to: string; amount: bigint };

/** 트랜잭션 해시가 부여된 기록된 관리자 호출 객체 */
export type RecordedAdminCall = AdminCall & { txHash: string };

const BYTES32 = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;

/** BigInt 직렬화를 지원하는 JSON 문자열 변환 유틸리티 */
function stringify(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'bigint' ? v.toString() : v,
  );
}

/**
 * 인메모리 관리자 트랜잭션 전송 목 어댑터.
 *
 * 관리자 작업 호출을 기록하고 결정론적인 트랜잭션 해시를 생성하며,
 * `failNext()`를 통해 예외 발생 시나리오를 테스트할 수 있습니다.
 */
export class MockAdminTxAdapter implements AdminTxPort {
  readonly calls: RecordedAdminCall[] = [];

  /**
   * 브로드캐스트된 서명 원본 바이트. **같은 값이 두 번 들어올 수 있다** —
   * 재브로드캐스트가 정상 동작이라 그것을 스펙이 관찰해야 한다 (S15P21A503-357).
   */
  readonly broadcasts: string[] = [];

  /**
   * 조회된 영수증의 트랜잭션 해시. **같은 값이 두 번 들어올 수 있다** —
   * *"같은 사람을 반복해서 묻지 않는다"* 를 스펙이 이것으로 관찰한다 (S15P21A503-359).
   */
  readonly receiptQueries: string[] = [];

  private seq = 0;
  private nextFailure: AdminTxFailure | null = null;
  private nextBroadcastFailure: AdminTxFailure | null = null;
  /** 이미 채굴된 것으로 취급할 서명 원본 바이트 */
  private readonly mined = new Set<string>();
  /** {@link setReceipt} 로 심은 영수증. 없으면 조회가 `null` 을 준다 */
  private readonly receipts = new Map<string, MintReceipt>();

  constructor(private readonly chainId: number = 31337) {}

  /**
   * 다음 서명 호출 1회에 대해 인위적인 실패를 발생시키도록 설정합니다.
   *
   * ⚠️ **브로드캐스트가 아니라 서명이다.** 실제 어댑터에서 `REVERTED` ·
   * `INSUFFICIENT_GAS_FUNDS` 는 `estimateGas` 단계에서 터지므로 서명 전에 드러난다.
   * 브로드캐스트 실패는 {@link failNextBroadcast} 로 따로 건다 — 둘의 결말이 다르기
   * 때문이다(서명 실패는 체인에 아무것도 안 갔지만, 브로드캐스트 실패는 갔는지 모른다).
   *
   * @param failure - 발생시킬 실패 유형
   */
  failNext(failure: AdminTxFailure): void {
    this.nextFailure = failure;
  }

  /**
   * 다음 {@link broadcast} 호출 1회를 실패시킵니다 (S15P21A503-357).
   *
   * @param failure - 발생시킬 실패 유형
   */
  failNextBroadcast(failure: AdminTxFailure): void {
    this.nextBroadcastFailure = failure;
  }

  /**
   * 해당 서명본이 **이미 채굴된 것으로** 취급되게 합니다 (S15P21A503-357).
   *
   * 재브로드캐스트가 그 상황을 성공으로 흡수하는지 보려면 실제 어댑터의
   * `isAlreadyBroadcast` 에 해당하는 경로가 목에도 있어야 한다.
   *
   * @param rawTx - 채굴된 것으로 볼 서명 원본 바이트
   */
  markMined(rawTx: string): void {
    this.mined.add(rawTx);
  }

  /**
   * 베팅 이벤트 생성 호출을 모의 처리하고 기록합니다.
   *
   * @param params - 이벤트 생성 매개변수
   * @returns 모의 브로드캐스트 결과
   */
  createEvent(params: CreateEventParams): Promise<SentTx> {
    if (!BYTES32.test(params.metadataHash)) {
      // 실제 체인은 ABI 인코딩 단계에서 거절한다. 목이 받아주면 잘못된 해시로
      // 초록불이 뜨고, 실체인 전환에서야 터진다. 목은 최소한 체인만큼 엄격해야 한다.
      return Promise.reject(
        new TypeError(
          `metadataHash 는 0x + 64자 hex 여야 합니다: ${params.metadataHash}`,
        ),
      );
    }

    return this.record({ method: 'createEvent', params });
  }

  /**
   * 베팅 이벤트 정산 호출을 모의 처리하고 기록합니다.
   *
   * @param eventId - 온체인 이벤트 ID
   * @param winningOption - 승리 선택지 번호
   * @returns 모의 브로드캐스트 결과
   */
  settle(eventId: bigint, winningOption: number): Promise<SentTx> {
    return this.record({ method: 'settle', eventId, winningOption });
  }

  /**
   * 베팅 이벤트 취소 호출을 모의 처리하고 기록합니다.
   *
   * @param eventId - 온체인 이벤트 ID
   * @returns 모의 브로드캐스트 결과
   */
  cancel(eventId: bigint): Promise<SentTx> {
    return this.record({ method: 'cancel', eventId });
  }

  /**
   * 민팅 서명을 모의 처리합니다. **브로드캐스트하지 않는다** (S15P21A503-357).
   *
   * 실제 어댑터처럼 **해시와 논스가 서명 시점에 확정**되고 `rawTx` 가 함께 나온다.
   * 그래야 호출자가 *"보내기 전에 식별자를 저장한다"* 를 스펙으로 확인할 수 있다.
   */
  signMint(to: string, amount: bigint): Promise<SignedTx> {
    if (!ADDRESS.test(to)) {
      // 실제 체인은 ABI 인코딩에서 거절한다. 목이 받아주면 잘못된 주소로 초록불이 뜬다
      // (createEvent 의 metadataHash 검사와 같은 이유).
      return Promise.reject(
        new TypeError(`to 는 0x + 40자 hex 여야 합니다: ${to}`),
      );
    }

    // 컨트랙트의 `if (to == address(0)) revert ZeroAddress()` 와 같은 규칙이다.
    if (to.toLowerCase() === ZERO_ADDRESS) {
      return Promise.reject(new TypeError('to 는 영주소일 수 없습니다'));
    }

    return this.record({ method: 'signMint', to, amount }).then((sent) => ({
      ...sent,
      // 실제 서명본은 RLP 지만 목은 파싱되지 않는다. 필요한 성질은 두 개뿐이다 —
      // **호출마다 다르고, 같은 서명에서는 같다.** 해시를 실으면 둘이 함께 만족된다.
      rawTx: `0x02${sent.txHash.slice(2)}`,
    }));
  }

  /**
   * 브로드캐스트를 모의 처리합니다 (S15P21A503-357).
   *
   * {@link markMined} 로 표시된 서명본은 실제 노드의 `nonce too low` 에 해당하므로
   * **성공으로 흡수**한다 — 실제 어댑터의 `isAlreadyBroadcast` 와 같은 결말이다.
   * 흡수한 호출도 {@link broadcasts} 에 기록해 두어야 스펙이 *"다시 보내기는 했다"* 를
   * 관찰할 수 있다.
   */
  broadcast(rawTx: string): Promise<void> {
    this.broadcasts.push(rawTx);

    if (this.mined.has(rawTx)) return Promise.resolve();

    const failure = this.nextBroadcastFailure;
    this.nextBroadcastFailure = null;
    if (failure !== null) return Promise.reject(new AdminTxError(failure));

    return Promise.resolve();
  }

  /**
   * 민팅 영수증 조회를 모의 처리합니다 (S15P21A503-359).
   *
   * **기본값이 `null` 이다.** 심지 않은 트랜잭션은 *"아직 모른다"* 로 답한다 — 실제
   * 노드에서 가장 흔한 응답이고, 스펙이 *"보류한다"* 를 먼저 관찰하게 된다.
   * {@link setReceipt} 로 심는다.
   *
   * ⚠️ **조회 실패도 `null` 이다.** 실제 어댑터가 예외를 삼키고 `null` 을 주므로 목도
   * 던지지 않는다 — 목이 던지면 호출자의 오류 경로가 실제와 다르게 검증된다.
   */
  getMintReceipt(txHash: string): Promise<MintReceipt | null> {
    this.receiptQueries.push(txHash);
    return Promise.resolve(this.receipts.get(txHash) ?? null);
  }

  /**
   * 해당 트랜잭션의 영수증을 심습니다 (S15P21A503-359).
   *
   * @param txHash - 영수증을 붙일 트랜잭션 해시
   * @param receipt - 조회 시 돌려줄 영수증. `status`·`mint` 로 판별 분기를 고른다
   */
  setReceipt(txHash: string, receipt: MintReceipt): void {
    this.receipts.set(txHash, receipt);
  }

  private record(call: AdminCall): Promise<SentTx> {
    const failure = this.nextFailure;
    this.nextFailure = null;
    if (failure !== null) return Promise.reject(new AdminTxError(failure));

    const nonce = this.seq++;
    // 결정적이면서 호출마다 고유한 모의 트랜잭션 해시 생성
    const txHash = keccak256(
      toUtf8Bytes(`${this.chainId}:${nonce}:${stringify(call)}`),
    );

    this.calls.push({ ...call, txHash });

    return Promise.resolve({ chainId: this.chainId, txHash, nonce });
  }
}
