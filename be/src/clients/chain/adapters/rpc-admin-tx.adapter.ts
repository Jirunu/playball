/**
 * @file RpcAdminTxAdapter
 * @description JSON-RPC 및 ethers Wallet/NonceManager를 사용한 관리자 권한 온체인 트랜잭션 전송 어댑터
 */

import {
  Contract,
  JsonRpcProvider,
  NonceManager,
  Wallet,
  type ContractTransactionResponse,
} from 'ethers';
import {
  AdminTxError,
  type AdminTxPort,
  type CreateEventParams,
  type SentTx,
} from '../admin-tx.port';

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
] as const;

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

/** ethers 컨트랙트 민터 메서드 타입 바인딩 */
interface PointTokenMinter {
  mint(to: string, amount: bigint): Promise<ContractTransactionResponse>;
}

function pick(error: unknown, key: string): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const value = (error as Record<string, unknown>)[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * ethers 예외 객체를 표준 AdminTxError 도메인 오류로 매핑합니다.
 *
 * @param error - 포착된 예외 객체
 * @returns 도메인 표준 AdminTxError 객체
 */
export function mapEthersError(error: unknown): AdminTxError {
  const detail =
    pick(error, 'reason') ??
    pick(error, 'shortMessage') ??
    pick(error, 'message');
  const code = pick(error, 'code');

  switch (code) {
    case 'INSUFFICIENT_FUNDS':
      return new AdminTxError('INSUFFICIENT_GAS_FUNDS', detail);

    case 'NETWORK_ERROR':
    case 'SERVER_ERROR':
    case 'TIMEOUT':
      return new AdminTxError('CHAIN_UNREACHABLE', detail);

    case 'NONCE_EXPIRED':
    case 'REPLACEMENT_UNDERPRICED':
      return new AdminTxError('NONCE_CONFLICT', detail);

    default:
      return new AdminTxError('REVERTED', detail);
  }
}

/**
 * 관리자 권한 트랜잭션 전송 RPC 어댑터.
 *
 * NonceManager를 통해 동시 요청 시의 논스 충돌을 방지하며, 전송 실패 시 논스 매니저를 리셋합니다.
 */
export class RpcAdminTxAdapter implements AdminTxPort {
  /** 관리자 서명 계정 파생 지갑 주소 */
  readonly adminAddress: string;

  private readonly signer: NonceManager;
  private readonly market: PredictionMarketAdmin;
  private readonly token: PointTokenMinter;

  constructor(
    rpcUrl: string,
    marketAddress: string,
    pointTokenAddress: string,
    privateKey: string,
    private readonly chainId: number,
  ) {
    const provider = new JsonRpcProvider(rpcUrl, chainId, {
      staticNetwork: true,
    });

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
   * 포인트 발행 트랜잭션을 온체인에 브로드캐스트합니다.
   *
   * 대상 컨트랙트는 PointToken 이지만 호출 계정이 관리자 지갑으로 같아 이 어댑터가 함께 맡는다 —
   * 분리하면 NonceManager 가 둘이 되어 같은 계정의 논스를 다툰다.
   *
   * @param to - 발행 대상 지갑 주소 (소문자)
   * @param amount - 발행량. decimals 0 이라 값이 곧 포인트 수다
   * @returns 트랜잭션 브로드캐스트 결과
   */
  mint(to: string, amount: bigint): Promise<SentTx> {
    return this.send(() => this.token.mint(to, amount));
  }

  /**
   * 트랜잭션을 실행하고 SentTx를 반환하며, 실패 시 논스 매니저 상태를 리셋합니다.
   */
  private async send(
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
