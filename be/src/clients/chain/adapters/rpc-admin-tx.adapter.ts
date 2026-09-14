/**
 * @file RpcAdminTxAdapter
 * @description JSON-RPC 및 ethers Wallet/NonceManager를 사용한 관리자 권한 온체인 트랜잭션 전송 어댑터
 */

import { Logger } from '@nestjs/common';
import {
  Contract,
  Interface,
  JsonRpcProvider,
  NonceManager,
  Transaction,
  Wallet,
  type ContractTransactionResponse,
  type ContractTransaction,
  type TransactionReceipt,
} from 'ethers';
import {
  AdminTxError,
  type AdminTxPort,
  type CreateEventParams,
  type MintReceipt,
  type SentTx,
  type SignedTx,
} from '../admin-tx.port';
// `pick` 으로 별칭한다 — `isAlreadyKnown` 의 본문을 건드리지 않기 위해서다.
// 이 티켓의 diff 는 "분류 로직이 한 파일로 이동" 하나여야 한다 (S15P21A503-441).
import { classifyEthersError, pickErrorString as pick } from './ethers-error';
import {
  DEFAULT_WRITE_RPC_OPTIONS,
  createRpcConnection,
  type RpcConnectionOptions,
} from './rpc-connection';

/** PredictionMarket 관리자 메서드 ABI 인터페이스 조각 */
export const ADMIN_FUNCTIONS = [
  'function createEvent(bytes32 metadataHash, uint64 closesAt, uint8 optionCount, uint256 minAmount, uint256 maxAmount) returns (uint256)',
  'function settle(uint256 eventId, uint8 winningOption)',
  'function cancel(uint256 eventId)',
] as const;

/**
 * PointToken 민터 메서드 ABI 인터페이스 조각 (S15P21A503-174).
 * ADMIN_FUNCTIONS 와 합치지 않는다 — 컨트랙트 주소가 달라 Contract 인스턴스가 따로여야 하고,
 * 한 배열로 두면 어느 조각이 어느 주소의 것인지가 코드에서 사라진다.
 */
export const TOKEN_FUNCTIONS = [
  'function mint(address to, uint256 amount)',
  // 영수증의 민팅 로그를 파싱하는 데 쓴다 (S15P21A503-359). 호출하지 않고 디코딩만 한다 —
  // `mint` 는 이 이벤트를 `from = 0x0` 으로 남기고, 그 `to`·`value` 가 지갑·금액 대조의
  // 유일한 근거다(정책 §5-1 ④). `watched-events.ts` 의 인덱서용 조각과 같은 시그니처다.
  'event Transfer(address indexed from, address indexed to, uint256 value)',
] as const;

/** `Transfer` 의 `from` 이 이 값이면 발행이다. 전송과 발행을 이것으로 가른다. */
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

/** ethers 컨트랙트 관리자 메서드 타입 바인딩 */
interface PredictionMarketAdmin {
  createEvent(
    metadataHash: string,
    closesAt: bigint,
    optionCount: number,
    minAmount: bigint,
    maxAmount: bigint,
  ): Promise<ContractTransactionResponse>;
  settle(
    eventId: bigint,
    winningOption: number,
  ): Promise<ContractTransactionResponse>;
  cancel(eventId: bigint): Promise<ContractTransactionResponse>;
}

/**
 * ethers 컨트랙트 민터 메서드 타입 바인딩.
 *
 * **호출이 아니라 `populateTransaction` 을 선언한다** — 민팅은 서명과 브로드캐스트를
 * 갈라야 해서(S15P21A503-357) 보내지 않는 트랜잭션 요청만 필요하다.
 */
interface PointTokenMinter {
  mint: {
    populateTransaction(
      to: string,
      amount: bigint,
    ): Promise<ContractTransaction>;
  };
}

/**
 * ethers 예외 객체를 표준 AdminTxError 도메인 오류로 매핑합니다.
 *
 * 분류 자체는 `classifyEthersError` 가 한다 — 릴레이어 어댑터와 **같은 구현**이다
 * (S15P21A503-441 이 복제를 합쳤다). 여기는 그 결과에 이 도메인의 오류 클래스를 씌우기만 한다.
 *
 * @param error - 포착된 예외 객체
 * @returns 도메인 표준 AdminTxError 객체
 */
export function mapEthersError(error: unknown): AdminTxError {
  const { failure, detail } = classifyEthersError(error);

  return new AdminTxError(failure, detail);
}

/**
 * 노드 응답이 *"이 트랜잭션은 이미 처리됐다"* 는 뜻인지 판별합니다 (S15P21A503-357).
 *
 * 두 경우가 있고 둘 다 **재브로드캐스트의 정상 결말**이다.
 *
 * | 응답 | 뜻 |
 * |---|---|
 * | `already known` · `already exists` | 같은 트랜잭션이 이미 멤풀에 있다 |
 * | `nonce too low` (`NONCE_EXPIRED`) | 그 논스는 이미 채굴됐다 |
 *
 * 🔴 **문자열까지 보는 이유**: 노드 구현마다 이것을 오류 코드로 분류하는 방식이 다르다.
 * Hardhat 은 `already known` 을 일반 서버 오류로 올리고, ethers 는 `nonce too low` 만
 * `NONCE_EXPIRED` 로 매핑한다. 코드만 보면 Hardhat 에서 재브로드캐스트가 실패로 기록된다.
 *
 * ⚠️ `nonce too low` 는 **다른 트랜잭션이 그 논스를 차지한** 경우에도 나온다. 그때 이 민팅은
 * 채굴되지 않지만 흡수해도 이중 민팅은 아니다 — 확정 판정(S15P21A503-358)이 통과하지 않아
 * 줄이 `PAID` 로 남고 S15P21A503-359 가 판별한다.
 */
function isAlreadyBroadcast(error: unknown): boolean {
  if (pick(error, 'code') === 'NONCE_EXPIRED') return true;

  const message = `${pick(error, 'shortMessage') ?? ''} ${
    pick(error, 'message') ?? ''
  }`.toLowerCase();

  return (
    message.includes('already known') ||
    message.includes('already exists') ||
    message.includes('nonce too low')
  );
}

/**
 * 관리자 권한 트랜잭션 전송 RPC 어댑터.
 *
 * NonceManager를 통해 동시 요청 시의 논스 충돌을 방지하며, 전송 실패 시 논스 매니저를 리셋합니다.
 */
export class RpcAdminTxAdapter implements AdminTxPort {
  private readonly logger = new Logger(RpcAdminTxAdapter.name);

  /** 관리자 서명 계정 파생 지갑 주소 */
  readonly adminAddress: string;

  private readonly signer: NonceManager;

  /**
   * 논스 소비 직렬화 체인 (S15P21A503-479, 감사 CHN-07).
   *
   * ## 이 어댑터도 동시에 불린다
   *
   * 감사는 *"소비자가 워커 하나뿐이라 노출이 작다"* 고 적었지만 **지금은 넷이다.**
   *
   * | 호출자 | 성격 |
   * |---|---|
   * | `betting-events.service.ts` | 🔴 **HTTP 요청 경로** (관리자 이벤트 생성·정산·취소) |
   * | `event-creation.worker.ts` | 자체 스케줄러 |
   * | `charge-mint.worker.ts` | 자체 스케줄러 |
   * | `charge-recovery.service.ts` | 자체 스케줄러 |
   *
   * 관리자가 이벤트를 만드는 순간과 세 스케줄러의 틱이 겹칠 수 있다.
   *
   * ## 무엇을 세우나 — 논스를 **소비하는** 두 경로
   *
   * `signMint`(서명 시 예약)와 `send`(전송)가 모두 `this.signer` 의 카운터를 건드린다.
   * `broadcast` 는 이미 서명된 바이트를 보내기만 하므로 줄에 서지 않는다.
   *
   * 자세한 실패 시나리오는 `rpc-relayer-tx.adapter.ts` 의 같은 필드 주석에 있다 —
   * `reset()` 이 남의 예약까지 지운다는 것이 핵심이다.
   */
  private chain: Promise<unknown> = Promise.resolve();

  /**
   * 논스를 소비하는 작업을 한 줄로 세운다.
   *
   * 🔴 앞 건이 실패해도 뒤 건이 돌아야 한다. 그것을 아래 `catch` 가 보장한다.
   */
  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.chain.then(task);

    // 🔴 **체인은 언제나 resolve 로 이어 둔다.** 근거는 릴레이어 어댑터의 같은 자리에
    // 적어 두었다 — 앞 건의 실패가 뒤 건을 막지 않게 하는 것과 unhandled rejection 을
    // 막는 것, 둘을 이 한 줄이 함께 한다.
    this.chain = next.catch(() => undefined);

    return next;
  }
  private readonly market: PredictionMarketAdmin;
  private readonly token: PointTokenMinter;
  /** {@link broadcast} 가 서명본을 직접 보낸다 — 컨트랙트 래퍼를 거치지 않는다 */
  private readonly provider: JsonRpcProvider;
  /** {@link getMintReceipt} 의 로그 디코딩용. 소문자로 정규화해 둔다 */
  private readonly tokenAddress: string;
  private readonly tokenInterface: Interface;

  constructor(
    rpcUrl: string,
    marketAddress: string,
    pointTokenAddress: string,
    privateKey: string,
    private readonly chainId: number,
    /**
     * **쓰기** 기본값이다 (S15P21A503-455). 읽기보다 관대하고 **재시도하지 않는다** —
     * 근거는 `rpc-connection.ts` 의 `DEFAULT_WRITE_RPC_OPTIONS`.
     */
    connection: RpcConnectionOptions = DEFAULT_WRITE_RPC_OPTIONS,
  ) {
    const provider = new JsonRpcProvider(
      createRpcConnection(rpcUrl, connection),
      chainId,
      { staticNetwork: true },
    );
    this.provider = provider;

    const wallet = new Wallet(privateKey, provider);
    this.adminAddress = wallet.address;
    this.signer = new NonceManager(wallet);

    this.market = new Contract(
      marketAddress,
      ADMIN_FUNCTIONS,
      this.signer,
    ) as unknown as PredictionMarketAdmin;

    // **같은 signer 를 넘긴다.** 새로 만들면 NonceManager 가 둘이 되어 같은 계정의
    // 논스를 각자 배정한다 (admin-tx.port.ts 의 `mint` 주석).
    this.token = new Contract(
      pointTokenAddress,
      TOKEN_FUNCTIONS,
      this.signer,
    ) as unknown as PointTokenMinter;

    this.tokenAddress = pointTokenAddress.toLowerCase();
    this.tokenInterface = new Interface(TOKEN_FUNCTIONS);
  }

  /**
   * 베팅 이벤트 생성 트랜잭션을 온체인에 브로드캐스트합니다.
   *
   * @param params - 이벤트 생성 매개변수
   * @returns 트랜잭션 브로드캐스트 결과
   */
  createEvent(params: CreateEventParams): Promise<SentTx> {
    return this.send(() =>
      this.market.createEvent(
        params.metadataHash,
        BigInt(Math.floor(params.closesAt.getTime() / 1000)),
        params.optionCount,
        params.minAmount,
        params.maxAmount,
      ),
    );
  }

  /**
   * 베팅 이벤트 정산 트랜잭션을 온체인에 브로드캐스트합니다.
   *
   * @param eventId - 온체인 이벤트 ID
   * @param winningOption - 승리 선택지 번호
   * @returns 트랜잭션 브로드캐스트 결과
   */
  settle(eventId: bigint, winningOption: number): Promise<SentTx> {
    return this.send(() => this.market.settle(eventId, winningOption));
  }

  /**
   * 베팅 이벤트 취소 트랜잭션을 온체인에 브로드캐스트합니다.
   *
   * @param eventId - 온체인 이벤트 ID
   * @returns 트랜잭션 브로드캐스트 결과
   */
  cancel(eventId: bigint): Promise<SentTx> {
    return this.send(() => this.market.cancel(eventId));
  }

  /**
   * 포인트 발행 트랜잭션에 서명만 하고 **보내지 않습니다** (S15P21A503-357).
   *
   * 대상 컨트랙트는 PointToken 이지만 호출 계정이 관리자 지갑으로 같아 이 어댑터가 함께 맡는다 —
   * 분리하면 NonceManager 가 둘이 되어 같은 계정의 논스를 다툰다.
   *
   * ## `NonceManager.signTransaction` 은 논스를 배정하지 않는다
   *
   * ethers 6 의 그 메서드는 감싼 지갑에 **그냥 위임**한다. 논스를 배정하는 것은
   * `sendTransaction` 뿐이다. 그래서 아래가 `sendTransaction` 의 순서를 그대로 옮겨 쓴다.
   *
   * 🔴 **`increment()` 를 `await` 보다 먼저 한다.** `sendTransaction` 이 그렇게 하는 이유가
   * 있다 — 순번을 예약한 뒤에 기다리면 동시 호출이 서로 다른 논스를 받는다. 반대로 하면
   * 관리자 지갑의 다른 전송(`createEvent`·`settle`·`cancel`)과 겹칠 때 **둘이 같은 논스를
   * 받아** 하나가 다른 하나를 밀어낸다. 이 어댑터가 `NonceManager` 를 쓰는 이유 자체다.
   *
   * ## 확실한 실패가 여기서 드러난다
   *
   * `populateTransaction` 이 `estimateGas` 를 부르므로 되돌림(`REVERTED`)과 가스비 부족
   * (`INSUFFICIENT_GAS_FUNDS`)은 **서명 전에** 터진다. 즉 그 둘은 체인에 아무것도 가지
   * 않았음이 확실하고, 호출자가 Soft 를 회수해도 안전하다.
   *
   * @param to - 발행 대상 지갑 주소 (소문자)
   * @param amount - 발행량. decimals 0 이라 값이 곧 포인트 수다
   * @returns 브로드캐스트 전에 확정된 식별 정보와 서명 원본 바이트
   */
  signMint(to: string, amount: bigint): Promise<SignedTx> {
    return this.enqueue(() => this.signMintNow(to, amount));
  }

  /** 실제 서명. **직렬화된 뒤에만 불린다** — 위 {@link signMint} 참고. */
  private async signMintNow(to: string, amount: bigint): Promise<SignedTx> {
    try {
      const noncePromise = this.signer.getNonce('pending');
      this.signer.increment();

      const populated = await this.token.mint.populateTransaction(to, amount);
      const request = await this.signer.populateTransaction({
        ...populated,
        nonce: await noncePromise,
      });
      const rawTx = await this.signer.signTransaction(request);

      // 해시는 서명된 RLP 의 keccak256 이라 **보내기 전에 이미 확정**돼 있다.
      // 서명본을 다시 파싱해 읽는 것은 우리가 계산하지 않고 ethers 가 계산하게 하려는 것이다.
      const signed = Transaction.from(rawTx);
      if (signed.hash === null) {
        // 서명된 트랜잭션에는 해시가 있다. 없다면 위 서명이 실제로는 서명이 아니었다는
        // 뜻이라 계속 진행하면 식별자 없는 줄이 만들어진다 — 그것이 이 티켓이 막는 것이다.
        throw new AdminTxError('REVERTED', '서명된 트랜잭션에 해시가 없습니다');
      }

      return {
        chainId: this.chainId,
        txHash: signed.hash,
        nonce: signed.nonce,
        rawTx,
      };
    } catch (error) {
      // 예약한 논스를 되돌린다. 서명이 안 됐으므로 그 순번은 아무도 쓰지 않았고,
      // 다음 호출은 체인의 pending 논스를 다시 읽어야 한다.
      this.signer.reset();
      throw error instanceof AdminTxError ? error : mapEthersError(error);
    }
  }

  /**
   * 서명된 트랜잭션 원본 바이트를 브로드캐스트합니다 (S15P21A503-357).
   *
   * **이미 처리됐음을 뜻하는 응답은 성공으로 흡수한다** — 같은 바이트를 다시 보내는 것이
   * 결과 불명의 처방이므로(정책 §5-1 ③), 두 번째 호출이 오류를 내면 호출자가 성사된 민팅을
   * 실패로 뒤집는다.
   *
   * ⚠️ **논스 매니저를 리셋하지 않는다.** 이 시점에 트랜잭션은 멤풀에 들어갔을 수 있고,
   * 리셋하면 다음 서명이 같은 논스를 다시 받아 방금 보낸 것을 밀어낸다.
   *
   * @param rawTx - 서명 원본 바이트
   */
  async broadcast(rawTx: string): Promise<void> {
    try {
      await this.provider.broadcastTransaction(rawTx);
    } catch (error) {
      if (isAlreadyBroadcast(error)) return;
      throw mapEthersError(error);
    }
  }

  /**
   * 민팅 트랜잭션의 채굴 영수증을 조회하고 민팅 로그를 파싱합니다 (S15P21A503-359).
   *
   * ## 조회 실패도 `null` 이다 — 예외를 던지지 않는다
   *
   * 노드에 못 닿은 것과 아직 안 채굴된 것을 **호출자가 똑같이 다뤄야 하기 때문이다.**
   * 둘 다 *"모른다"* 이고 처방이 *"보류"* 로 같다. 예외를 던지면 호출자가 한 건의 체인
   * 오류로 나머지 후보까지 놓친다.
   *
   * ## 로그를 왜 여기서 파싱하나
   *
   * 이 어댑터가 `PointToken` 의 ABI 를 이미 들고 있다({@link TOKEN_FUNCTIONS}). 원시 로그를
   * 서비스로 넘기면 서비스가 `topics[0]` 해시를 비교하고 `data` 를 디코딩하게 되는데,
   * 그것은 어댑터의 일이다.
   *
   * **주소로 한 번 더 거른다.** 한 트랜잭션에 다른 컨트랙트의 `Transfer` 가 섞여 있어도
   * (시그니처가 같은 ERC-20 이면 파싱은 성공한다) 우리 토큰의 것만 본다.
   *
   * @param txHash - 조회할 트랜잭션 해시
   * @returns 채굴됐으면 영수증, 아직이거나 노드가 모르면 `null`
   */
  async getMintReceipt(txHash: string): Promise<MintReceipt | null> {
    let receipt: TransactionReceipt | null;
    try {
      receipt = await this.provider.getTransactionReceipt(txHash);
    } catch (error) {
      this.logger.warn(
        `민팅 영수증 조회 실패 — txHash=${txHash} ${String(error)}`,
      );
      return null;
    }

    if (receipt === null) return null;

    return {
      blockNumber: BigInt(receipt.blockNumber),
      blockHash: receipt.blockHash,
      status: receipt.status ?? 0,
      mint: this.parseMintLog(receipt),
    };
  }

  /**
   * 영수증에서 발행(`Transfer` from `0x0`) 로그 하나를 찾아 디코딩합니다.
   *
   * `mint` 는 발행 로그를 **정확히 하나** 남기므로 첫 번째를 쓴다. 하나도 없으면 `null` —
   * revert 된 트랜잭션(`status = 0`)이 그렇고, 그때는 호출자가 `status` 로 이미 판정한다.
   */
  private parseMintLog(
    receipt: TransactionReceipt,
  ): { to: string; value: bigint } | null {
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== this.tokenAddress) continue;

      // 다른 이벤트이거나 조각이 없으면 null 이다. 던지지 않는다.
      const parsed = this.tokenInterface.parseLog({
        topics: [...log.topics],
        data: log.data,
      });
      if (parsed === null || parsed.name !== 'Transfer') continue;

      const from = String(parsed.args[0]);
      if (from.toLowerCase() !== ZERO_ADDRESS) continue;

      return {
        // 원장의 `walletAddress` 가 소문자 규칙이라 대조 전에 맞춰 둔다.
        to: String(parsed.args[1]).toLowerCase(),
        value: BigInt(parsed.args[2] as bigint),
      };
    }

    return null;
  }

  /**
   * 트랜잭션을 실행하고 SentTx를 반환하며, 실패 시 논스 매니저 상태를 리셋합니다.
   */
  private send(
    call: () => Promise<ContractTransactionResponse>,
  ): Promise<SentTx> {
    return this.enqueue(() => this.sendNow(call));
  }

  /**
   * 실제 전송. **직렬화된 뒤에만 불린다** — 위 {@link send} 참고.
   *
   * `reset()` 이 여기 남아 있는 것이 안전한 이유가 직렬화다. 리셋하는 시점에
   * **in-flight 인 다른 작업이 없으므로** 남의 예약을 지울 일이 없다.
   */
  private async sendNow(
    call: () => Promise<ContractTransactionResponse>,
  ): Promise<SentTx> {
    try {
      const tx = await call();
      return { chainId: this.chainId, txHash: tx.hash, nonce: tx.nonce };
    } catch (error) {
      this.signer.reset();
      throw mapEthersError(error);
    }
  }
}
