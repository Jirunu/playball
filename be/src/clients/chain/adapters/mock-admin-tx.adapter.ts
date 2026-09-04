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
  type SentTx,
} from '../admin-tx.port';

/** 모의 어댑터 호출 기록 정보 */
type AdminCall =
  | { method: 'createEvent'; params: CreateEventParams }
  | { method: 'settle'; eventId: bigint; winningOption: number }
  | { method: 'cancel'; eventId: bigint }
  | { method: 'mint'; to: string; amount: bigint };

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

  private seq = 0;
  private nextFailure: AdminTxFailure | null = null;

  constructor(private readonly chainId: number = 31337) {}

  /**
   * 다음 트랜잭션 전송 호출 1회에 대해 인위적인 실패를 발생시키도록 설정합니다.
   *
   * @param failure - 발생시킬 실패 유형
   */
  failNext(failure: AdminTxFailure): void {
    this.nextFailure = failure;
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

  mint(to: string, amount: bigint): Promise<SentTx> {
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

    return this.record({ method: 'mint', to, amount });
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
