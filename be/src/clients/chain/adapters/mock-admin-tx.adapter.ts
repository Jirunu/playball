import { keccak256, toUtf8Bytes } from 'ethers';
import {
  AdminTxError,
  type AdminTxFailure,
  type AdminTxPort,
  type CreateEventParams,
  type SentTx,
} from '../admin-tx.port';

/** 목이 받은 호출 한 건. 테스트가 "무엇을 어떤 인자로 보냈나" 를 단정하는 데 쓴다. */
type AdminCall =
  | { method: 'createEvent'; params: CreateEventParams }
  | { method: 'settle'; eventId: bigint; winningOption: number }
  | { method: 'cancel'; eventId: bigint }
  | { method: 'mint'; to: string; amount: bigint };

export type RecordedAdminCall = AdminCall & { txHash: string };

const BYTES32 = /^0x[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;

// bigint 는 JSON.stringify 가 던진다. 해시 시드를 만들 뿐이므로 10진 문자열로 눌러 둔다.
function stringify(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'bigint' ? v.toString() : v,
  );
}

// "결정적 호출 기록기" 이상이 되면 안 된다.
// eventId 를 배정하지 않고 이벤트도 방출하지 않는다 — 목이 체인처럼 굴면
// 목에서 통과한 코드가 실제 체인에서 깨진다. 인덱서용 이벤트 픽스처는 S15P21A503-158.
export class MockAdminTxAdapter implements AdminTxPort {
  readonly calls: RecordedAdminCall[] = [];

  private seq = 0;
  private nextFailure: AdminTxFailure | null = null;

  constructor(private readonly chainId: number = 31337) {}

  /** 다음 한 번의 전송만 실패시킨다. 호출자의 에러 경로를 시험하는 자리다. */
  failNext(failure: AdminTxFailure): void {
    this.nextFailure = failure;
  }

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

  settle(eventId: bigint, winningOption: number): Promise<SentTx> {
    return this.record({ method: 'settle', eventId, winningOption });
  }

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
    // 결정적이면서 호출마다 다른 값. 단순 카운터(0x00…01)로 하면 0 에 가까운 값을
    // 센티널로 다루는 코드를 우연히 통과한다.
    const txHash = keccak256(
      toUtf8Bytes(`${this.chainId}:${nonce}:${stringify(call)}`),
    );

    this.calls.push({ ...call, txHash });

    return Promise.resolve({ chainId: this.chainId, txHash, nonce });
  }
}
