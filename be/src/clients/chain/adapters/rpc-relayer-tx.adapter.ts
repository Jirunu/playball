import {
  Contract,
  JsonRpcProvider,
  NonceManager,
  Wallet,
  type ContractTransactionResponse,
} from 'ethers';
import type { SentTx } from '../admin-tx.port';
import {
  RelayerTxError,
  type ChainTxReceipt,
  type PlaceBetParam,
  type RelayerTxPort,
} from '../relayer-tx.port';

export const RELAYER_FUNCTIONS = [
  'function placeBetBatch((uint256 eventId, address bettor, uint8 optionIndex, uint256 amount, uint256 nonce, uint64 deadline, bytes signature)[] requests)',
] as const;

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
}

function pick(error: unknown, key: string): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const value = (error as Record<string, unknown>)[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function mapEthersError(error: unknown): RelayerTxError {
  const detail =
    pick(error, 'reason') ??
    pick(error, 'shortMessage') ??
    pick(error, 'message');
  const code = pick(error, 'code');

  switch (code) {
    case 'INSUFFICIENT_FUNDS':
      return new RelayerTxError('INSUFFICIENT_GAS_FUNDS', detail);

    case 'NETWORK_ERROR':
    case 'SERVER_ERROR':
    case 'TIMEOUT':
      return new RelayerTxError('CHAIN_UNREACHABLE', detail);

    case 'NONCE_EXPIRED':
    case 'REPLACEMENT_UNDERPRICED':
      return new RelayerTxError('NONCE_CONFLICT', detail);

    default:
      return new RelayerTxError('REVERTED', detail);
  }
}

export class RpcRelayerTxAdapter implements RelayerTxPort {
  readonly relayerAddress: string;
  private readonly provider: JsonRpcProvider;
  private readonly contract: PredictionMarketRelayer;
  private readonly signer: NonceManager;

  constructor(
    rpcUrl: string,
    marketAddress: string,
    privateKey: string,
    readonly chainId: number = 31337,
  ) {
    this.provider = new JsonRpcProvider(rpcUrl, chainId, {
      staticNetwork: true,
      cacheTimeout: -1,
    });
    const wallet = new Wallet(privateKey, this.provider);
    this.relayerAddress = wallet.address;
    this.signer = new NonceManager(wallet);
    this.contract = new Contract(
      marketAddress,
      RELAYER_FUNCTIONS,
      this.signer,
    ) as unknown as PredictionMarketRelayer;
  }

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
      BigInt(Math.floor(r.deadline.getTime() / 1000)),
      r.signature,
    ]);

    try {
      const tx = await this.contract.placeBetBatch(tuples);
      return {
        chainId: this.chainId,
        txHash: tx.hash,
        nonce: tx.nonce,
      };
    } catch (error) {
      throw mapEthersError(error);
    }
  }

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
