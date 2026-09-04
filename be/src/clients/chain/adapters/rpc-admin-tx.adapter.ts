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

// 어댑터가 아는 것은 "관리자가 부르는 함수" 조각뿐이다.
// 전체 ABI 를 들고 오면 contracts/ 산출물에 빌드가 묶인다 —
// 백엔드 이미지에는 contracts/ 가 없다. (rpc-chain.adapter.ts 와 같은 판단)
//
// S15P21A503-151 이 확정 ABI 를 커밋하기 전이라 **인자 타입 폭은 추정이다.**
// 그 대가로 "컨트랙트가 바뀌었는데 백엔드는 모르는" 상태가 가능해진다.
// 셀렉터를 리터럴로 박은 테스트가 무심한 변경을 잡고,
// -151 PR 이 배포 산출물과 대조해 추정이 맞았는지 확정한다.
export const ADMIN_FUNCTIONS = [
  'function createEvent(bytes32 metadataHash, uint64 closesAt, uint8 optionCount, uint256 minAmount, uint256 maxAmount) returns (uint256)',
  'function settle(uint256 eventId, uint8 winningOption)',
  'function cancel(uint256 eventId)',
] as const;

/**
 * `PointToken` 쪽 조각 (S15P21A503-174). **위 목록과 합치지 않는다** — 주소가 다르므로
 * `Contract` 인스턴스가 따로여야 하고, 한 배열로 두면 어느 조각이 어느 주소의 것인지가
 * 코드에서 사라진다.
 *
 * 여기는 추정이 아니다. `contracts/contracts/PointToken.sol` 의 `mint(address,uint256)` 가
 * 이미 머지·배포됐다 (S15P21A503-173).
 */
export const TOKEN_FUNCTIONS = [
  'function mint(address to, uint256 amount)',
] as const;

// ethers 의 Contract 는 동적 ABI 라 메서드가 any 로 온다.
// TypeChain 을 백엔드까지 끌어오는 대신 쓰는 함수만 여기서 좁힌다.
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

interface PointTokenMinter {
  mint(to: string, amount: bigint): Promise<ContractTransactionResponse>;
}

function pick(error: unknown, key: string): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const value = (error as Record<string, unknown>)[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/**
 * ethers 에러를 도메인 실패로 좁힌다.
 *
 * 순수 함수로 떼어 둔 이유: 이 어댑터에서 체인 없이 시험할 수 있는 부분이 여기뿐이다.
 * 실제 전송 검증은 컨트랙트가 배포된 뒤(S15P21A503-159·-160)에야 가능하다.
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

    // 노드에 닿지 못한 경우. 트랜잭션이 갔는지 알 수 없으므로 재시도는 호출자 판단이다.
    case 'NETWORK_ERROR':
    case 'SERVER_ERROR':
    case 'TIMEOUT':
      return new AdminTxError('CHAIN_UNREACHABLE', detail);

    case 'NONCE_EXPIRED':
    case 'REPLACEMENT_UNDERPRICED':
      return new AdminTxError('NONCE_CONFLICT', detail);

    // CALL_EXCEPTION 을 포함한 나머지. 권한 실패도 여기로 온다 —
    // 구분은 -151 이 revert 사유를 정한 뒤에 한다.
    default:
      return new AdminTxError('REVERTED', detail);
  }
}

export class RpcAdminTxAdapter implements AdminTxPort {
  /** 파생 주소. 개인키는 어디에도 로그하지 않는다. */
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
    // staticNetwork: 체인 ID 가 바뀌지 않는다고 알려주면 매 요청마다 eth_chainId 를 묻지 않는다.
    const provider = new JsonRpcProvider(rpcUrl, chainId, {
      staticNetwork: true,
    });

    const wallet = new Wallet(privateKey, provider);
    this.adminAddress = wallet.address;

    // 관리자 지갑은 하나다. 두 요청이 동시에 pending 논스를 조회하면 같은 값을 받아
    // 한쪽이 다른 쪽을 대체한다(replacement transaction underpriced).
    // NonceManager 가 로컬 카운터로 순차 배정해 그 경합을 없앤다.
    // 인스턴스가 하나라는 가정에 기댄다 — ADR-0002 가 인덱서에 대해 이미 같은 가정을 둔다.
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

  createEvent(params: CreateEventParams): Promise<SentTx> {
    return this.send(() =>
      this.market.createEvent(
        params.metadataHash,
        // 온체인은 초 단위다. 밀리초/초 혼동을 이 한 줄에서 끝낸다.
        BigInt(Math.floor(params.closesAt.getTime() / 1000)),
        params.optionCount,
        params.minAmount,
        params.maxAmount,
      ),
    );
  }

  settle(eventId: bigint, winningOption: number): Promise<SentTx> {
    return this.send(() => this.market.settle(eventId, winningOption));
  }

  cancel(eventId: bigint): Promise<SentTx> {
    return this.send(() => this.market.cancel(eventId));
  }

  mint(to: string, amount: bigint): Promise<SentTx> {
    return this.send(() => this.token.mint(to, amount));
  }

  private async send(
    call: () => Promise<ContractTransactionResponse>,
  ): Promise<SentTx> {
    try {
      // 가스 추정을 끄지 않는다. ethers 는 전송 전에 eth_estimateGas 를 부르고,
      // revert 할 트랜잭션이면 **브로드캐스트 전에** 던진다.
      // 왕복 한 번을 더 쓰는 대신 "조용히 실패한 트랜잭션" 이 사라진다.
      //
      // wait() 는 부르지 않는다. 브로드캐스트된 시점에 돌려주고 체결 확인은
      // 인덱서가 로그로 한다 — 관리자 API 는 즉시 응답해야 한다(S15P21A503-191).
      const tx = await call();
      return { chainId: this.chainId, txHash: tx.hash, nonce: tx.nonce };
    } catch (error) {
      // 전송이 실패하면 배정만 되고 쓰이지 않은 논스가 남아, 뒤이은 트랜잭션이
      // pending 에 갇힌다. 로컬 카운터를 되돌려 다음 요청이 그 논스를 다시 쓰게 한다.
      this.signer.reset();
      throw mapEthersError(error);
    }
  }
}
