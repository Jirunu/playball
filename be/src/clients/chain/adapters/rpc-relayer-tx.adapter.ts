/**
 * @file RpcRelayerTxAdapter
 * @description JSON-RPC 및 ethers NonceManager를 사용하여 릴레이어 배치 베팅 트랜잭션을 전송하고 채굴 영수증을 조회하는 어댑터
 */

import {
  Contract,
  JsonRpcProvider,
  NonceManager,
  Transaction,
  Wallet,
  type ContractTransactionResponse,
} from 'ethers';
import type { SentTx, SignedTx } from '../admin-tx.port';
import {
  RelayerTxError,
  type ChainTxReceipt,
  type ClaimParam,
  type MintCardParam,
  type PlaceBetParam,
  type RelayerTxPort,
  type WithdrawParam,
} from '../relayer-tx.port';
import { classifyEthersError } from './ethers-error';
import {
  DEFAULT_WRITE_RPC_OPTIONS,
  createRpcConnection,
  type RpcConnectionOptions,
} from './rpc-connection';

/** PredictionMarket 릴레이어 권한 메서드 ABI 시그니처 조각 */
export const RELAYER_FUNCTIONS = [
  'function placeBetBatch((uint256 eventId, address bettor, uint8 optionIndex, uint256 amount, uint256 nonce, uint64 deadline, bytes signature)[] requests)',
  'function claimFor(uint256 eventId, address bettor, uint256 nonce, uint64 deadline, bytes signature)',
  'function withdrawFor(address account, uint256 amount, uint256 nonce, uint64 deadline, bytes signature)',
] as const;

/**
 * PlayerCard 릴레이어 권한 메서드 ABI 시그니처 조각 (S15P21A503-761).
 *
 * **마켓과 다른 컨트랙트라 조각을 따로 둔다.** 인자 순서가 사용자가 서명한 순서와 같아야
 * 한다 — `MintCard(address owner, string cid, uint256 nonce, uint64 deadline)`.
 */
export const PLAYER_CARD_RELAYER_FUNCTIONS = [
  'function mintFor(address owner, string cid, uint256 nonce, uint64 deadline, bytes signature) returns (uint256)',
] as const;

/** ethers PlayerCard 메서드 타입 바인딩 */
interface PlayerCardRelayer {
  mintFor: {
    populateTransaction(
      owner: string,
      cid: string,
      nonce: bigint,
      deadline: bigint,
      signature: string,
    ): Promise<{ to?: string; data?: string }>;
  };
}

/** ethers 릴레이어 컨트랙트 메서드 타입 바인딩 */
interface PredictionMarketRelayer {
  placeBetBatch(
    requests: Array<
      [
        eventId: bigint,
        bettor: string,
        optionIndex: number,
        amount: bigint,
        nonce: bigint,
        deadline: bigint,
        signature: string,
      ]
    >,
  ): Promise<ContractTransactionResponse>;

  claimFor(
    eventId: bigint,
    bettor: string,
    nonce: bigint,
    deadline: bigint,
    signature: string,
  ): Promise<ContractTransactionResponse>;

  withdrawFor(
    account: string,
    amount: bigint,
    nonce: bigint,
    deadline: bigint,
    signature: string,
  ): Promise<ContractTransactionResponse>;
}

/** Date 를 컨트랙트가 받는 unix 초 uint64 로 환산 */
function toUnixSeconds(value: Date): bigint {
  return BigInt(Math.floor(value.getTime() / 1000));
}

/**
 * ethers 예외 객체를 표준 RelayerTxError 도메인 오류로 매핑합니다.
 *
 * 분류 자체는 `classifyEthersError` 가 한다 — 관리자 어댑터와 **같은 구현**이다
 * (S15P21A503-441 이 복제를 합쳤다). 여기는 그 결과에 이 도메인의 오류 클래스를 씌우기만 한다.
 *
 * @param error - 포착된 예외 객체
 * @returns 도메인 표준 RelayerTxError 객체
 */
export function mapEthersError(error: unknown): RelayerTxError {
  const { failure, detail } = classifyEthersError(error);

  return new RelayerTxError(failure, detail);
}

/**
 * 릴레이어 권한 트랜잭션 전송 RPC 어댑터.
 */
export class RpcRelayerTxAdapter implements RelayerTxPort {
  /** 릴레이어 서명 계정 파생 지갑 주소 */
  readonly relayerAddress: string;
  private readonly provider: JsonRpcProvider;
  private readonly contract: PredictionMarketRelayer;
  private readonly signer: NonceManager;

  /**
   * 전송 직렬화 체인 (S15P21A503-479, 감사 CHN-07).
   *
   * ## 왜 한 줄로 세우나
   *
   * 이 어댑터는 싱글턴이고 안의 `NonceManager` 도 하나인데, 부르는 곳이 셋이다 —
   * 배치 워커(`relayer.service.ts`) · 수령 API(`claims.service.ts`) ·
   * 인출 API(`withdrawals.service.ts`). **뒤 둘은 HTTP 요청 경로라 동시 실행이 정상이다.**
   *
   * ethers `NonceManager.reset()` 은 `#delta` 와 `#noncePromise` 를 **전역으로** 지운다.
   * 누가 예약해 뒀는지 보지 않는다.
   *
   * ```text
   * A(수령)  delta 0 → 1 예약, in-flight
   * B(인출)  delta 1 → 2 예약, in-flight
   * A 실패   reset() → delta = 0, noncePromise = null
   * C(배치)  체인의 pending 논스를 새로 읽는다
   *          ⚠️ B 는 아직 브로드캐스트 전이라 그 값에 반영돼 있지 않다
   *          → C 와 B 가 같은 논스를 받는다
   * ```
   *
   * 결과는 하나가 다른 하나를 밀어내거나(`replacement transaction underpriced`)
   * `NONCE_CONFLICT` 다.
   *
   * ## 대가는 처리량이다 — 그리고 잃을 것이 없다
   *
   * 릴레이어 계정이 하나뿐이라 **논스는 어차피 직렬**이고, 병렬로 보내 봐야 체인이
   * 순서대로만 처리한다. 수령·인출 요청이 앞 건의 브로드캐스트를 기다리게 되지만,
   * 배치 주기가 3초(`RELAYER_POLL_MS`)라 병목이 아니다.
   */
  private chain: Promise<unknown> = Promise.resolve();

  /**
   * 카드 NFT 컨트랙트. **마켓과 다른 주소다.**
   *
   * `undefined` 인 경우가 있다 — 배선되지 않은 환경(로컬 목 등)에서는 `signMintCard` 가
   * 즉시 거절한다. `CHAIN_ADAPTER=rpc` 에서는 env 검증이 부팅에서 막으므로 실제로 비어
   * 있는 채로 운영에 올라가지 않는다.
   */
  private readonly playerCard?: PlayerCardRelayer;

  constructor(
    rpcUrl: string,
    marketAddress: string,
    privateKey: string,
    readonly chainId: number = 31337,
    /**
     * **쓰기** 기본값이다 (S15P21A503-455). 읽기보다 관대하고 **재시도하지 않는다** —
     * 근거는 `rpc-connection.ts` 의 `DEFAULT_WRITE_RPC_OPTIONS`.
     */
    connection: RpcConnectionOptions = DEFAULT_WRITE_RPC_OPTIONS,
    /**
     * PlayerCard 주소 (S15P21A503-761).
     *
     * **마지막 인자다.** 주소끼리 모으는 편이 읽기는 좋지만, 중간에 끼우면 기존 호출부와
     * 스펙의 위치 인자가 전부 밀린다 — 이 티켓의 관심사가 아닌 파일을 건드리게 된다.
     */
    playerCardAddress?: string,
  ) {
    // `cacheTimeout: -1` 은 그대로 둔다 — 이쪽 관심사(응답 캐시 금지)와 다른 축이다.
    this.provider = new JsonRpcProvider(
      createRpcConnection(rpcUrl, connection),
      chainId,
      {
        staticNetwork: true,
        cacheTimeout: -1,
      },
    );
    const wallet = new Wallet(privateKey, this.provider);
    this.relayerAddress = wallet.address;
    this.signer = new NonceManager(wallet);
    this.contract = new Contract(
      marketAddress,
      RELAYER_FUNCTIONS,
      this.signer,
    ) as unknown as PredictionMarketRelayer;

    // 🔴 **같은 `signer` 를 넘긴다.** 새로 만들면 `NonceManager` 가 둘이 되어 같은 계정에
    //    논스를 각자 배정하고, 한 트랜잭션이 다른 것을 밀어낸다.
    this.playerCard =
      playerCardAddress === undefined
        ? undefined
        : (new Contract(
            playerCardAddress,
            PLAYER_CARD_RELAYER_FUNCTIONS,
            this.signer,
          ) as unknown as PlayerCardRelayer);
  }

  /**
   * 사용자 베팅 요청들을 튜플 배열로 변환하여 온체인 배치 베팅 함수로 전송합니다.
   *
   * @param requests - 일괄 처리할 베팅 요청 목록
   * @returns 트랜잭션 브로드캐스트 결과
   */
  async placeBetBatch(requests: PlaceBetParam[]): Promise<SentTx> {
    const tuples: Array<
      [
        eventId: bigint,
        bettor: string,
        optionIndex: number,
        amount: bigint,
        nonce: bigint,
        deadline: bigint,
        signature: string,
      ]
    > = requests.map((r) => [
      r.eventId,
      r.bettor,
      r.optionIndex,
      r.amount,
      BigInt(r.nonce),
      toUnixSeconds(r.deadline),
      r.signature,
    ]);

    return this.send(() => this.contract.placeBetBatch(tuples));
  }

  /**
   * 수령 서명 한 건을 온체인 `claimFor` 로 개별 전송합니다.
   *
   * 실패 분류는 배치와 같은 `mapEthersError` 를 쓴다 — 컨트랙트의 `NothingToClaim` ·
   * `AlreadyClaimed` 같은 revert 는 전부 `REVERTED` 로 모인다. 어느 쪽이었는지는 호출부가
   * 알 필요가 없다. **접수 전 판정에서 이미 걸러졌어야 할 것들**이고, 그래도 도달했다면
   * 사용자가 할 일은 목록 새로고침 하나다.
   *
   * @param request - 수령 전송 매개변수
   * @returns 트랜잭션 브로드캐스트 결과
   */
  async claimFor(request: ClaimParam): Promise<SentTx> {
    return this.send(() =>
      this.contract.claimFor(
        request.eventId,
        request.bettor,
        BigInt(request.nonce),
        toUnixSeconds(request.deadline),
        request.signature,
      ),
    );
  }

  /**
   * 인출 서명 한 건을 온체인 `withdrawFor` 로 개별 전송합니다 (S15P21A503-199).
   *
   * 인자 순서가 **서명한 순서와 같아야 한다** — `Withdraw(account, amount, nonce, deadline)`.
   * `amount` 를 다른 값으로 바꿔 보내면 컨트랙트가 복원한 서명자가 달라져
   * `InvalidSignature` 로 되돌아온다. 그것이 릴레이어가 금액을 조작하지 못하게 막는 장치다.
   *
   * 실패 분류는 배치·수령과 같은 `mapEthersError` 를 쓴다. 다만 **호출부의 처리는 다르다** —
   * 인출은 접수 때 이미 Hard 를 예약했으므로, `REVERTED` 처럼 *체인에 안 갔음이 확실한*
   * 경우에만 그 예약을 푼다(`withdrawals.service.ts`).
   *
   * @param request - 인출 전송 매개변수
   * @returns 트랜잭션 브로드캐스트 결과
   */
  async withdrawFor(request: WithdrawParam): Promise<SentTx> {
    return this.send(() =>
      this.contract.withdrawFor(
        request.account,
        request.amount,
        BigInt(request.nonce),
        toUnixSeconds(request.deadline),
        request.signature,
      ),
    );
  }

  /**
   * 발행 트랜잭션을 **서명만** 한다 (S15P21A503-761).
   *
   * 논스를 소비하므로 {@link send} 와 **같은 줄에 선다** — 둘이 섞이면 같은 계정 논스를
   * 각자 배정해 하나가 다른 것을 밀어낸다.
   */
  signMintCard(param: MintCardParam): Promise<SignedTx> {
    const next = this.chain.then(() => this.signMintCardNow(param));

    // 근거는 {@link send} 의 같은 줄에 적어 두었다.
    this.chain = next.catch(() => undefined);

    return next;
  }

  /**
   * 실제 서명. **직렬화된 뒤에만 불린다.**
   *
   * 순서가 `rpc-admin-tx.adapter.ts` 의 `signMintNow` 와 같다 — 논스를 먼저 예약하고
   * populate 한 뒤 서명한다. 해시는 서명된 RLP 의 keccak256 이라 **보내기 전에 확정**된다.
   */
  private async signMintCardNow(param: MintCardParam): Promise<SignedTx> {
    if (this.playerCard === undefined) {
      throw new RelayerTxError(
        'REVERTED',
        'CHAIN_PLAYER_CARD_ADDRESS 가 배선되지 않았습니다',
      );
    }

    try {
      const noncePromise = this.signer.getNonce('pending');
      this.signer.increment();

      const populated = await this.playerCard.mintFor.populateTransaction(
        param.owner,
        param.cid,
        BigInt(param.nonce),
        toUnixSeconds(param.deadline),
        param.signature,
      );
      const request = await this.signer.populateTransaction({
        ...populated,
        nonce: await noncePromise,
      });
      const rawTx = await this.signer.signTransaction(request);

      // 서명본을 다시 파싱해 해시를 읽는다 — 우리가 계산하지 않고 ethers 가 계산하게 한다.
      const signed = Transaction.from(rawTx);
      if (signed.hash === null) {
        // 서명된 트랜잭션에는 해시가 있다. 없다면 위 서명이 실제로는 서명이 아니었다는
        // 뜻이라, 계속 진행하면 식별자 없는 줄이 만들어진다.
        throw new RelayerTxError(
          'REVERTED',
          '서명된 트랜잭션에 해시가 없습니다',
        );
      }

      return {
        chainId: this.chainId,
        txHash: signed.hash,
        nonce: request.nonce ?? 0,
        rawTx,
      };
    } catch (error) {
      // 서명 단계에서 터졌으면 논스 예약만 남는다. 리셋하지 않으면 그 뒤 전송이 전부
      // 체인이 기대하는 번호보다 큰 값을 달고 나간다 — {@link sendNow} 와 같은 이유다.
      this.signer.reset();
      throw error instanceof RelayerTxError ? error : mapEthersError(error);
    }
  }

  /**
   * 이미 서명된 바이트를 브로드캐스트한다 (S15P21A503-761).
   *
   * ⚠️ **직렬화 큐에 서지 않는다.** 논스를 소비하지 않으므로 줄을 세울 이유가 없고,
   * 세우면 재전송이 신규 서명 뒤에서 기다리게 되어 막힌 논스를 뚫는 일이 늦어진다.
   */
  async broadcast(rawTx: string): Promise<void> {
    try {
      await this.provider.broadcastTransaction(rawTx);
    } catch (error) {
      // 🔴 **`reset()` 을 부르지 않는다.** 이 경로는 논스를 예약하지 않았다. 여기서
      //    리셋하면 in-flight 인 남의 예약을 지운다.
      throw mapEthersError(error);
    }
  }

  /**
   * 트랜잭션을 보내고, **실패하면 논스 매니저를 리셋한다.**
   *
   * ## 리셋이 없으면 계정 논스가 영구히 어긋난다
   *
   * `NonceManager.sendTransaction` 은 로컬 카운터를 **먼저 올린 뒤** 가스를 추정한다.
   * 추정 단계에서 되돌아가면 트랜잭션은 나가지 않았는데 카운터만 1 올라간 채로 남고,
   * 그 뒤의 모든 전송이 체인이 기대하는 번호보다 큰 값을 달고 나간다 — 하드햇은 즉시
   * 거절하고, 실제 노드에서는 **빈 번호가 채워질 때까지 대기열에 갇힌다.**
   * ethers 소스에도 이 한계가 `@TODO` 로 적혀 있다(`signer-noncemanager.js`).
   *
   * 🔴 **수령에서는 되돌림이 정상 결과다.** 두 번 누르면 `AlreadyClaimed`, 미적중이면
   * `NothingToClaim` 이다(S15P21A503-196). 베팅 배치는 개별 건을 `BetRejected` 로그로
   * 흘려보내 revert 가 드물었지만, 수령은 그렇지 않다. 리셋이 없으면 **한 사람의 실패한
   * 수령이 그 뒤의 모든 베팅 배치까지 멈춘다.**
   *
   * 관리자 어댑터(`rpc-admin-tx.adapter.ts`)는 처음부터 이렇게 하고 있었다. 릴레이어
   * 어댑터에만 빠져 있던 것을 맞춘다.
   *
   * @param call - 실행할 컨트랙트 호출
   * @returns 트랜잭션 브로드캐스트 결과
   */
  private send(
    call: () => Promise<ContractTransactionResponse>,
  ): Promise<SentTx> {
    const next = this.chain.then(() => this.sendNow(call));

    // 🔴 **체인은 언제나 resolve 로 이어 둔다.** 이 한 줄이 두 가지를 동시에 한다.
    //
    // ① 앞 건의 실패가 뒤 건을 막지 않는다 — 체인이 reject 로 남으면 다음 `then` 의
    //    이행 핸들러가 실행되지 않아 **그 뒤의 모든 전송이 조용히 건너뛰어진다.**
    //    수령 되돌림(`AlreadyClaimed`)은 정상 결과라 흔하다.
    // ② unhandled rejection 이 나지 않는다 — 실패 뒤에 다음 전송이 오지 않으면
    //    `next` 의 거부를 아무도 받지 않는다.
    //
    // `next` 자체는 호출자에게 그대로 돌려주므로 실패는 정상적으로 전파된다.
    this.chain = next.catch(() => undefined);

    return next;
  }

  /**
   * 실제 전송. **직렬화된 뒤에만 불린다** — 위 {@link send} 참고.
   *
   * `reset()` 이 여기 남아 있는 것이 안전한 이유가 직렬화다. 리셋하는 시점에
   * **in-flight 인 다른 전송이 없으므로**, 남의 예약을 지울 일이 없다.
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

  /**
   * 전송된 트랜잭션 해시의 온체인 채굴 영수증을 조회합니다.
   *
   * @param txHash - 조회할 트랜잭션 해시
   * @returns 채굴 완료 시 영수증 객체, 대기 중인 경우 null
   */
  async getTransactionReceipt(txHash: string): Promise<ChainTxReceipt | null> {
    try {
      const receipt = await this.provider.getTransactionReceipt(txHash);
      if (!receipt) return null;

      return {
        blockNumber: BigInt(receipt.blockNumber),
        status: receipt.status ?? 0,
      };
    } catch (error) {
      throw mapEthersError(error);
    }
  }
}
