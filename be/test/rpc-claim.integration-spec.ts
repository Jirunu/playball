import {
  assertChainE2eIfRequired,
  chainE2eReady,
} from './fixtures/chain-e2e-ready';
import {
  Contract,
  JsonRpcProvider,
  Wallet,
  type ContractTransactionResponse,
  type HDNodeWallet,
  type Log,
} from 'ethers';
import {
  BET_EIP712_TYPES,
  CLAIM_EIP712_TYPES,
  buildEip712Domain,
  computeMetadataHash,
  issueNonce,
} from '@app/shared';
import { RpcChainAdapter } from '../src/clients/chain/adapters/rpc-chain.adapter';
import { RpcRelayerTxAdapter } from '../src/clients/chain/adapters/rpc-relayer-tx.adapter';
import { RelayerTxError } from '../src/clients/chain/relayer-tx.port';
import { parseClaimed, parseRefunded } from '../src/indexer/handlers/args';

/**
 * 실제 체인 수령 검증 (S15P21A503-196).
 *
 * ## 왜 필요한가
 *
 * 수령 경로의 자동 테스트는 전부 `CHAIN_ADAPTER=mock` 위에서 돈다. 목 어댑터는 **우리가 넘긴
 * 값을 그대로 기록만** 하므로 다음 넷을 아무도 확인하지 않았다.
 *
 * 1. `RpcRelayerTxAdapter.claimFor` 의 **ABI 인코딩**이 실제 컨트랙트와 맞는가 —
 *    파라미터 순서·타입이 하나만 어긋나도 목에서는 통과하고 체인에서만 되돌아간다
 * 2. 컨트랙트가 계산한 **지급액이 인덱서 산식과 1포인트도 다르지 않은가**
 *    (S15P21A503-194 가 약속한 정합성. 어긋나면 화면 금액과 지갑 금액이 달라진다)
 * 3. 되돌림이 `RelayerTxError('REVERTED')` 로 **분류되는가** — `mapEthersError` 는
 *    ethers 예외 모양에 의존하므로 진짜 revert 를 한 번은 통과시켜야 한다
 * 4. 실제 로그를 정규화한 결과를 `parseClaimed` · `parseRefunded` 가 **읽어내는가**
 *
 * ## opt-in — 환경변수가 없으면 건너뛴다
 *
 * 실 체인과 배포된 컨트랙트가 필요하다. 없는 사람의 `pnpm test` 를 깨뜨리지 않도록
 * `describe.skip` 으로 넘어간다 (`rpc-chain.integration-spec.ts` 와 같은 규약).
 *
 * ```powershell
 * # 터미널 1 — 노드
 * pnpm chain:node
 *
 * # 터미널 2 — 배포하고 출력된 주소를 아래 변수에 넣는다
 * pnpm chain:deploy:local
 *
 * $env:CHAIN_E2E_RPC_URL="http://127.0.0.1:8545"
 * $env:CHAIN_E2E_CHAIN_ID="31337"
 * $env:CHAIN_E2E_MARKET_ADDRESS="0x..."
 * $env:CHAIN_E2E_POINT_TOKEN_ADDRESS="0x..."
 * $env:CHAIN_E2E_ADMIN_PRIVATE_KEY="0x..."     # chain:node 출력의 Account #0
 * $env:CHAIN_E2E_RELAYER_PRIVATE_KEY="0x..."   # Account #1
 * pnpm --filter be exec jest --config ./test/jest-e2e.json test/rpc-claim
 * ```
 *
 * ## 🔴 개인키를 저장소에 넣지 않는다
 *
 * 하드햇 기본 계정 키는 널리 알려진 공개 상수지만, 저장소에 개인키 모양의 문자열을 심는
 * 습관 자체를 만들지 않는다. 그래서 `CHAIN_E2E_*` 전용 이름으로 **실행 시에만** 받는다.
 * 런타임 설정(`env.schema` 의 `CHAIN_*`)과 이름을 겹치지 않게 둔 이유도 같다.
 *
 * ## DB 가 필요 없다
 *
 * 확인 대상이 전부 체인 쪽이다. 핸들러가 DB 를 어떻게 고치는지는
 * `be/test/claim.e2e-spec.ts` 가 실 DB 로 이미 본다.
 */

const RPC_URL = process.env.CHAIN_E2E_RPC_URL ?? '';
const MARKET_ADDRESS = process.env.CHAIN_E2E_MARKET_ADDRESS ?? '';
const TOKEN_ADDRESS = process.env.CHAIN_E2E_POINT_TOKEN_ADDRESS ?? '';
const ADMIN_KEY = process.env.CHAIN_E2E_ADMIN_PRIVATE_KEY ?? '';
const RELAYER_KEY = process.env.CHAIN_E2E_RELAYER_PRIVATE_KEY ?? '';
const CHAIN_ID = Number(process.env.CHAIN_E2E_CHAIN_ID ?? '31337');

// 🔴 판정을 여기서 조립하지 않는다 (S15P21A503-463). 근거는 공용 모듈 주석에 있다.
assertChainE2eIfRequired('rpc-claim.integration-spec.ts');
const READY = chainE2eReady();

/** 최소 ABI 만 들고 온다 — `contracts/` 산출물에 이 스펙을 묶지 않는다. */
const TOKEN_ABI = [
  'function mint(address to, uint256 amount) external',
  'function balanceOf(address account) external view returns (uint256)',
];
const MARKET_ABI = [
  'function createEvent(bytes32 metadataHash, uint64 closesAt, uint8 optionCount, uint256 minAmount, uint256 maxAmount) external returns (uint256)',
  'function settle(uint256 eventId, uint8 winningOptionIndex) external',
  'function cancel(uint256 eventId) external',
  'event EventCreated(uint256 indexed eventId, bytes32 metadataHash, uint64 closesAt, uint8 optionCount, uint256 minBet, uint256 maxBet)',
  'event EventSettled(uint256 indexed eventId, uint8 winningOptionIndex, uint256 totalPool, uint256 winnerPool, uint256 rake)',
];

interface TypedToken {
  mint(to: string, amount: bigint): Promise<ContractTransactionResponse>;
  balanceOf(account: string): Promise<bigint>;
}

interface TypedMarket {
  createEvent(
    metadataHash: string,
    closesAt: number,
    optionCount: number,
    minAmount: bigint,
    maxAmount: bigint,
  ): Promise<ContractTransactionResponse>;
  settle(
    eventId: bigint,
    winningOptionIndex: number,
  ): Promise<ContractTransactionResponse>;
  cancel(eventId: bigint): Promise<ContractTransactionResponse>;
  interface: Contract['interface'];
}

const LABELS = ['두산 베어스', 'LG 트윈스'];
const MIN_BET = 100n;
const MAX_BET = 10_000n;
/** 적중자·미적중자 베팅액. dust 가 남는 조합을 일부러 고른다 (아래 산식 검증). */
const WINNER_BET = 1_000n;
const LOSER_BET = 2_000n;
const MINT_AMOUNT = 100_000n;

/**
 * 인덱서가 쓰는 배당 산식 (`indexer/handlers/settle.ts` 와 **같은 식이어야 한다**).
 *
 * 이 스펙의 핵심 주장이 *"컨트랙트가 보낸 금액과 이 값이 같다"* 이므로, 핸들러를 부르지 않고
 * 식을 여기 다시 적는다 — 핸들러를 부르면 DB 가 필요하고, 같은 코드를 돌려 비교하면
 * **틀린 식이 양쪽에서 똑같이 틀려도 통과한다.**
 */
function expectedPayout(
  amount: bigint,
  totalPool: bigint,
  winnerPool: bigint,
  rake: bigint,
): bigint {
  const netPool = totalPool >= rake ? totalPool - rake : 0n;
  return (amount * netPool) / winnerPool;
}

const maybe = READY ? describe : describe.skip;

maybe('실제 체인 수령 (통합)', () => {
  let provider: JsonRpcProvider;
  let admin: Wallet;
  let marketAsAdmin: TypedMarket;
  let tokenAsAdmin: TypedToken;
  let relayerAdapter: RpcRelayerTxAdapter;
  let chainAdapter: RpcChainAdapter;

  /** 배포마다 달라지므로 서명 도메인도 실행 시에 만든다. */
  let domain: ReturnType<typeof buildEip712Domain>;

  beforeAll(() => {
    provider = new JsonRpcProvider(RPC_URL, CHAIN_ID, {
      staticNetwork: true,
      cacheTimeout: -1,
    });
    admin = new Wallet(ADMIN_KEY, provider);

    marketAsAdmin = new Contract(
      MARKET_ADDRESS,
      MARKET_ABI,
      admin,
    ) as unknown as TypedMarket;
    tokenAsAdmin = new Contract(
      TOKEN_ADDRESS,
      TOKEN_ABI,
      admin,
    ) as unknown as TypedToken;

    // 서비스가 실제로 쓰는 어댑터 그대로다. 이 스펙이 검증하려는 대상이 이것이다.
    relayerAdapter = new RpcRelayerTxAdapter(
      RPC_URL,
      MARKET_ADDRESS,
      RELAYER_KEY,
      CHAIN_ID,
    );
    chainAdapter = new RpcChainAdapter(RPC_URL, CHAIN_ID);
    domain = buildEip712Domain(CHAIN_ID, MARKET_ADDRESS);
  });

  /** 온체인 이벤트를 하나 만들고 그 번호를 돌려준다. */
  async function createEvent(title: string): Promise<bigint> {
    const block = await provider.getBlock('latest');
    const now = BigInt(block?.timestamp ?? Math.floor(Date.now() / 1000));

    const tx = await marketAsAdmin.createEvent(
      computeMetadataHash({
        title,
        description: null,
        labels: LABELS,
        startsAt: new Date(),
      }),
      Number(now + 3600n),
      LABELS.length,
      MIN_BET,
      MAX_BET,
    );
    const receipt = await tx.wait();
    if (!receipt) throw new Error('이벤트 생성 영수증 없음');

    for (const log of receipt.logs as readonly Log[]) {
      if (log.address.toLowerCase() !== MARKET_ADDRESS.toLowerCase()) continue;
      const parsed = marketAsAdmin.interface.parseLog({
        topics: [...log.topics],
        data: log.data,
      });
      if (parsed?.name === 'EventCreated') return parsed.args[0] as bigint;
    }
    throw new Error('EventCreated 로그를 찾을 수 없음');
  }

  /** 새 지갑에 포인트를 민팅하고 그 이벤트에 베팅시킨다. */
  async function placeBet(
    eventId: bigint,
    optionIndex: number,
    amount: bigint,
  ): Promise<HDNodeWallet> {
    const bettor = Wallet.createRandom().connect(provider);
    await (await tokenAsAdmin.mint(bettor.address, MINT_AMOUNT)).wait();

    const block = await provider.getBlock('latest');
    const deadline = BigInt(block?.timestamp ?? 0) + 3600n;
    const nonce = BigInt(issueNonce());

    const signature = await bettor.signTypedData(
      domain,
      { Bet: [...BET_EIP712_TYPES.Bet] },
      {
        eventId: eventId.toString(),
        bettor: bettor.address,
        optionIndex,
        amount: amount.toString(),
        nonce: nonce.toString(),
        deadline: Number(deadline),
      },
    );

    // ⚠️ **릴레이어 키로 서명자를 따로 만들지 않는다.** 어댑터가 그 계정을
    // `NonceManager` 로 감싸고 있어서, 별도 `Wallet` 을 두면 같은 계정 논스를 둘이 각자
    // 배정해 `NONCE_CONFLICT` 가 난다 — `relayer-tx.port.ts` 가 경고한 그대로다
    // (이 스펙을 쓰면서 실제로 밟았다). 배치도 같은 어댑터로 보낸다.
    const sent = await relayerAdapter.placeBetBatch([
      {
        eventId,
        bettor: bettor.address,
        optionIndex,
        amount,
        nonce: nonce.toString(),
        deadline: new Date(Number(deadline) * 1000),
        signature,
      },
    ]);
    await provider.waitForTransaction(sent.txHash);

    return bettor;
  }

  /** 수령 서명을 만든다. 서비스의 `claim-signature.ts` 와 같은 도메인·타입을 쓴다. */
  async function signClaim(
    eventId: bigint,
    bettor: HDNodeWallet,
  ): Promise<{ nonce: string; deadline: Date; signature: string }> {
    const block = await provider.getBlock('latest');
    const deadlineSeconds = (block?.timestamp ?? 0) + 3600;
    const nonce = issueNonce();

    const signature = await bettor.signTypedData(
      domain,
      { Claim: [...CLAIM_EIP712_TYPES.Claim] },
      {
        eventId: eventId.toString(),
        bettor: bettor.address,
        nonce,
        deadline: deadlineSeconds,
      },
    );

    return {
      nonce,
      deadline: new Date(deadlineSeconds * 1000),
      signature,
    };
  }

  /**
   * 체인 시각을 온체인 마감 뒤로 옮긴다.
   *
   * 컨트랙트의 `settle` 이 `block.timestamp <= closesAt` 을 `EventNotClosed` 로 되돌린다.
   * 실제 운영에서는 시간이 알아서 흐르지만 테스트는 기다릴 수 없으므로 하드햇에 직접 시킨다.
   * **취소(`cancel`)에는 이 제약이 없다** — 그래서 취소 시나리오는 이 함수를 부르지 않는다.
   */
  async function advancePastClosing(): Promise<void> {
    await provider.send('evm_increaseTime', [3700]);
    await provider.send('evm_mine', []);
  }

  /** `EventSettled` 로그에서 정산 3값을 뽑는다. 인덱서가 받는 것과 같은 값이다. */
  async function settle(
    eventId: bigint,
    winningOptionIndex: number,
  ): Promise<{ totalPool: bigint; winnerPool: bigint; rake: bigint }> {
    const receipt = await (
      await marketAsAdmin.settle(eventId, winningOptionIndex)
    ).wait();
    if (!receipt) throw new Error('정산 영수증 없음');

    for (const log of receipt.logs as readonly Log[]) {
      if (log.address.toLowerCase() !== MARKET_ADDRESS.toLowerCase()) continue;
      const parsed = marketAsAdmin.interface.parseLog({
        topics: [...log.topics],
        data: log.data,
      });
      if (parsed?.name === 'EventSettled') {
        return {
          totalPool: parsed.args[2] as bigint,
          winnerPool: parsed.args[3] as bigint,
          rake: parsed.args[4] as bigint,
        };
      }
    }
    throw new Error('EventSettled 로그를 찾을 수 없음');
  }

  /**
   * 인덱서가 실제로 보는 모양으로 로그를 읽어 온다.
   *
   * 컨트랙트 인터페이스로 직접 파싱하지 않는 것이 중요하다 — 우리가 검증하려는 것은
   * **`RpcChainAdapter` 의 정규화 결과를 파서가 읽어내는가**이고, 그 사이에 `uint256` →
   * 10진 문자열 변환 같은 규약이 끼어 있다.
   */
  async function fetchNormalized(
    eventName: string,
    fromBlock: bigint,
  ): Promise<Record<string, unknown>> {
    const head = await chainAdapter.getLatestBlockNumber();
    const events = await chainAdapter.getEvents(fromBlock, head, [
      MARKET_ADDRESS,
    ]);

    const found = events.filter((event) => event.eventName === eventName);
    if (found.length === 0) throw new Error(`${eventName} 로그 없음`);

    return found[found.length - 1].args;
  }

  it('적중 배당을 수령하면 컨트랙트가 인덱서 산식과 같은 금액을 보낸다', async () => {
    const eventId = await createEvent('실체인 수령 — 배당');
    const winner = await placeBet(eventId, 0, WINNER_BET);
    await placeBet(eventId, 1, LOSER_BET);

    await advancePastClosing();
    const pools = await settle(eventId, 0);
    const before = await tokenAsAdmin.balanceOf(winner.address);
    const fromBlock = BigInt(await provider.getBlockNumber());

    // 서비스가 부르는 것과 똑같은 경로다.
    const sent = await relayerAdapter.claimFor({
      eventId,
      bettor: winner.address,
      ...(await signClaim(eventId, winner)),
    });

    expect(sent.chainId).toBe(CHAIN_ID);
    expect(sent.txHash).toMatch(/^0x[0-9a-f]{64}$/);

    const receipt = await relayerAdapter.getTransactionReceipt(sent.txHash);
    expect(receipt?.status).toBe(1);

    // ① 지급액이 인덱서 산식과 **1포인트도 다르지 않다** (S15P21A503-194 의 약속)
    const expected = expectedPayout(
      WINNER_BET,
      pools.totalPool,
      pools.winnerPool,
      pools.rake,
    );
    const after = await tokenAsAdmin.balanceOf(winner.address);
    expect(after - before).toBe(expected);

    // ② 실제 로그를 정규화한 결과를 파서가 읽는다
    const args = await fetchNormalized('Claimed', fromBlock);
    const parsed = parseClaimed(args);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.value.eventId).toBe(eventId.toString());
    expect(parsed.value.user).toBe(winner.address.toLowerCase());
    // ③ 로그의 amount 가 곧 잔액 증가분이다 — 핸들러가 이 값으로 잔액을 올린다
    expect(parsed.value.amount).toBe(expected);
  }, 120_000);

  it('두 번째 수령은 AlreadyClaimed 로 되돌아가고 REVERTED 로 분류된다', async () => {
    const eventId = await createEvent('실체인 수령 — 중복');
    const winner = await placeBet(eventId, 0, WINNER_BET);
    await placeBet(eventId, 1, LOSER_BET);
    await advancePastClosing();
    await settle(eventId, 0);

    await relayerAdapter.claimFor({
      eventId,
      bettor: winner.address,
      ...(await signClaim(eventId, winner)),
    });

    const before = await tokenAsAdmin.balanceOf(winner.address);

    // 새 논스로 다시 서명해도 컨트랙트의 `_claimed` 표식이 막는다.
    await expect(
      relayerAdapter.claimFor({
        eventId,
        bettor: winner.address,
        ...(await signClaim(eventId, winner)),
      }),
    ).rejects.toBeInstanceOf(RelayerTxError);

    // 돈이 두 번 나가지 않는다 — 이 방어가 서버의 유일한 중복 차단이다.
    expect(await tokenAsAdmin.balanceOf(winner.address)).toBe(before);
  }, 120_000);

  it('미적중자의 수령은 NothingToClaim 으로 되돌아간다', async () => {
    const eventId = await createEvent('실체인 수령 — 미적중');
    await placeBet(eventId, 0, WINNER_BET);
    const loser = await placeBet(eventId, 1, LOSER_BET);
    await advancePastClosing();
    await settle(eventId, 0);

    await expect(
      relayerAdapter.claimFor({
        eventId,
        bettor: loser.address,
        ...(await signClaim(eventId, loser)),
      }),
    ).rejects.toMatchObject({ failure: 'REVERTED' });
  }, 120_000);

  it('취소된 경기는 원금이 Refunded 로 그대로 돌아온다', async () => {
    const eventId = await createEvent('실체인 수령 — 취소');
    const bettor = await placeBet(eventId, 0, WINNER_BET);
    await (await marketAsAdmin.cancel(eventId)).wait();

    const before = await tokenAsAdmin.balanceOf(bettor.address);
    const fromBlock = BigInt(await provider.getBlockNumber());

    await relayerAdapter.claimFor({
      eventId,
      bettor: bettor.address,
      ...(await signClaim(eventId, bettor)),
    });

    // 수수료를 떼지 않는다 (`-190` 완료 기준 "수수료 없이 전액 환불").
    expect((await tokenAsAdmin.balanceOf(bettor.address)) - before).toBe(
      WINNER_BET,
    );

    const parsed = parseRefunded(await fetchNormalized('Refunded', fromBlock));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw new Error(parsed.reason);
    expect(parsed.value.amount).toBe(WINNER_BET);
    expect(parsed.value.user).toBe(bettor.address.toLowerCase());
  }, 120_000);

  // 🔴 이 스펙을 쓰다가 실제로 밟은 결함이다 (S15P21A503-196).
  //
  // `NonceManager` 는 로컬 카운터를 먼저 올린 뒤 가스를 추정한다. 추정에서 되돌아가면
  // 트랜잭션은 나가지 않았는데 카운터만 올라간 채로 남아, **그 뒤의 모든 릴레이어 전송이
  // 막힌다.** 수령은 되돌림이 정상 결과(중복·미적중)라 이 경로를 자주 밟는다.
  //
  // 목 어댑터로는 절대 드러나지 않는다 — 계정 논스라는 개념 자체가 없다.
  it('되돌아간 전송 뒤에도 다음 전송이 정상 동작한다 (논스 드리프트 회귀)', async () => {
    const eventId = await createEvent('실체인 수령 — 논스 드리프트');
    const winner = await placeBet(eventId, 0, WINNER_BET);
    await placeBet(eventId, 1, LOSER_BET);
    await advancePastClosing();
    await settle(eventId, 0);

    // 미적중자의 수령으로 일부러 되돌린다.
    const loser = Wallet.createRandom().connect(provider);
    await expect(
      relayerAdapter.claimFor({
        eventId,
        bettor: loser.address,
        ...(await signClaim(eventId, loser)),
      }),
    ).rejects.toBeInstanceOf(RelayerTxError);

    // 리셋이 없으면 여기서 논스가 하나 앞서 나가 실패한다.
    const sent = await relayerAdapter.claimFor({
      eventId,
      bettor: winner.address,
      ...(await signClaim(eventId, winner)),
    });
    const receipt = await relayerAdapter.getTransactionReceipt(sent.txHash);
    expect(receipt?.status).toBe(1);
  }, 120_000);

  it('만료된 서명은 되돌아간다 — 서버 선검사가 뚫려도 체인이 막는다', async () => {
    const eventId = await createEvent('실체인 수령 — 만료');
    const winner = await placeBet(eventId, 0, WINNER_BET);
    await placeBet(eventId, 1, LOSER_BET);
    await advancePastClosing();
    await settle(eventId, 0);

    const signed = await signClaim(eventId, winner);
    const block = await provider.getBlock('latest');
    const expired = new Date(((block?.timestamp ?? 0) - 10) * 1000);

    // 서명 대상의 deadline 과 넘기는 deadline 이 달라지므로 서명 검증(③)에서 먼저 걸린다.
    // 어느 쪽이든 **되돌아간다는 것**이 여기서 볼 것이다.
    await expect(
      relayerAdapter.claimFor({
        eventId,
        bettor: winner.address,
        nonce: signed.nonce,
        deadline: expired,
        signature: signed.signature,
      }),
    ).rejects.toMatchObject({ failure: 'REVERTED' });
  }, 120_000);
});
