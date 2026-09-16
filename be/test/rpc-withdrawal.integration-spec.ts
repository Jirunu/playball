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
} from 'ethers';
import {
  WITHDRAW_EIP712_TYPES,
  buildEip712Domain,
  issueNonce,
} from '@app/shared';
import { RpcChainAdapter } from '../src/clients/chain/adapters/rpc-chain.adapter';
import { RpcRelayerTxAdapter } from '../src/clients/chain/adapters/rpc-relayer-tx.adapter';
import { RelayerTxError } from '../src/clients/chain/relayer-tx.port';
import { parseWithdrawn } from '../src/indexer/handlers/args';

/**
 * 실제 체인 인출 검증 (S15P21A503-199).
 *
 * ## 왜 필요한가
 *
 * 인출 경로의 자동 테스트는 전부 `CHAIN_ADAPTER=mock` 위에서 돈다. 목 어댑터는 **우리가 넘긴
 * 값을 그대로 기록만** 하므로 다음 다섯을 아무도 확인하지 않았다.
 *
 * 1. `RpcRelayerTxAdapter.withdrawFor` 의 **ABI 인코딩**이 실제 컨트랙트와 맞는가 —
 *    파라미터 순서·타입이 하나만 어긋나도 목에서는 통과하고 체인에서만 되돌아간다
 * 2. 우리가 만든 EIP-712 `Withdraw` 문서를 **컨트랙트가 같은 서명으로 인정하는가** —
 *    타입 문자열이 한 글자만 달라도 도메인 분리자가 달라져 전부 거부된다
 * 3. 🔴 **금액 위조가 실제로 막히는가** — 서명한 금액과 다른 값을 보내면 컨트랙트가
 *    되돌려야 한다. 이것이 릴레이어(= 우리 백엔드)가 남의 잔액을 태우지 못하게 하는 유일한 방어다
 * 4. 한 트랜잭션이 **`Withdrawn` 과 `Transfer(→0x0)` 를 둘 다** 남기는가 —
 *    확정 근거로 `Withdrawn` 만 쓰기로 한 판단(`indexer/handlers/withdraw.ts`)의 전제다
 * 5. 되돌림이 `RelayerTxError('REVERTED')` 로 **분류되고**, 그 뒤의 정상 전송이 살아 있는가 —
 *    S15P21A503-196 이 실제 체인에서만 발견한 논스 매니저 어긋남을 인출 경로에서도 확인한다
 *
 * ## opt-in — 환경변수가 없으면 건너뛴다
 *
 * 실 체인과 배포된 컨트랙트가 필요하다. 없는 사람의 `pnpm test` 를 깨뜨리지 않도록
 * `describe.skip` 으로 넘어간다 (`rpc-claim.integration-spec.ts` 와 같은 규약).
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
 * pnpm --filter be exec jest --config ./test/jest-e2e.json test/rpc-withdrawal
 * ```
 *
 * ## 🔴 개인키를 저장소에 넣지 않는다
 *
 * 하드햇 기본 계정 키는 널리 알려진 공개 상수지만, 저장소에 개인키 모양의 문자열을 심는
 * 습관 자체를 만들지 않는다. 그래서 `CHAIN_E2E_*` 전용 이름으로 **실행 시에만** 받는다.
 *
 * ## DB 가 필요 없다
 *
 * 확인 대상이 전부 체인 쪽이다. 핸들러가 DB 를 어떻게 고치는지는
 * `be/test/withdrawal.e2e-spec.ts` 가 실 DB 로 이미 본다.
 */

const RPC_URL = process.env.CHAIN_E2E_RPC_URL ?? '';
const MARKET_ADDRESS = process.env.CHAIN_E2E_MARKET_ADDRESS ?? '';
const TOKEN_ADDRESS = process.env.CHAIN_E2E_POINT_TOKEN_ADDRESS ?? '';
const ADMIN_KEY = process.env.CHAIN_E2E_ADMIN_PRIVATE_KEY ?? '';
const RELAYER_KEY = process.env.CHAIN_E2E_RELAYER_PRIVATE_KEY ?? '';
const CHAIN_ID = Number(process.env.CHAIN_E2E_CHAIN_ID ?? '31337');

// 🔴 판정을 여기서 조립하지 않는다 (S15P21A503-463). 근거는 공용 모듈 주석에 있다.
assertChainE2eIfRequired('rpc-withdrawal.integration-spec.ts');
const READY = chainE2eReady();

/** 최소 ABI 만 들고 온다 — `contracts/` 산출물에 이 스펙을 묶지 않는다. */
const TOKEN_ABI = [
  'function mint(address to, uint256 amount) external',
  'function balanceOf(address account) external view returns (uint256)',
];
const MARKET_ABI = [
  'function isNonceUsed(address account, uint256 nonce) external view returns (bool)',
];

interface TypedToken {
  mint(to: string, amount: bigint): Promise<ContractTransactionResponse>;
  balanceOf(account: string): Promise<bigint>;
}

interface TypedMarket {
  isNonceUsed(account: string, nonce: bigint): Promise<boolean>;
}

const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;
const MINT_AMOUNT = 100_000n;
const WITHDRAW_AMOUNT = 5_000n;

const maybe = READY ? describe : describe.skip;

maybe('실제 체인 인출 (통합)', () => {
  let provider: JsonRpcProvider;
  let admin: Wallet;
  let tokenAsAdmin: TypedToken;
  let market: TypedMarket;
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

    tokenAsAdmin = new Contract(
      TOKEN_ADDRESS,
      TOKEN_ABI,
      admin,
    ) as unknown as TypedToken;
    market = new Contract(
      MARKET_ADDRESS,
      MARKET_ABI,
      provider,
    ) as unknown as TypedMarket;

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

  /** 포인트를 가진 새 지갑을 만든다. */
  async function fundedWallet(
    amount: bigint = MINT_AMOUNT,
  ): Promise<HDNodeWallet> {
    const wallet = Wallet.createRandom().connect(provider);
    await (await tokenAsAdmin.mint(wallet.address, amount)).wait();
    return wallet;
  }

  /** 지금부터 1시간 뒤. **체인 시각 기준이다** — 하드햇은 벽시계와 어긋날 수 있다. */
  async function futureDeadline(): Promise<number> {
    const block = await provider.getBlock('latest');
    return Number(BigInt(block?.timestamp ?? 0) + 3600n);
  }

  /**
   * 인출 서명을 만든다. **서비스가 쓰는 것과 같은 타입 정의(`@app/shared`)를 쓴다** —
   * 여기서 따로 적으면 서비스가 틀려도 이 스펙은 통과한다.
   */
  async function signWithdraw(
    wallet: HDNodeWallet,
    over: { amount?: bigint; nonce?: string; deadline?: number } = {},
  ): Promise<{
    account: string;
    amount: bigint;
    nonce: string;
    deadline: Date;
    signature: string;
  }> {
    const amount = over.amount ?? WITHDRAW_AMOUNT;
    const nonce = over.nonce ?? issueNonce();
    const deadline = over.deadline ?? (await futureDeadline());

    const signature = await wallet.signTypedData(
      domain,
      { Withdraw: [...WITHDRAW_EIP712_TYPES.Withdraw] },
      {
        account: wallet.address.toLowerCase(),
        amount: amount.toString(),
        nonce,
        deadline,
      },
    );

    return {
      account: wallet.address.toLowerCase(),
      amount,
      nonce,
      // 어댑터가 unix 초로 되돌린다. 서비스가 넘기는 모양과 같게 Date 로 싼다.
      deadline: new Date(deadline * 1000),
      signature,
    };
  }

  /**
   * 인덱서가 실제로 보게 될 모양으로 로그를 읽는다.
   *
   * 컨트랙트가 발행한 raw log 를 직접 읽지 않고 어댑터를 거치는 이유는, 그 사이에 이벤트
   * 이름 매칭·주소 필터·10진 문자열 변환 같은 규약이 끼어 있기 때문이다.
   *
   * ⚠️ **범위를 영수증의 블록 하나로 좁힌다.** `getLatestBlockNumber()` 로 상한을 잡으면
   * 안 된다 — ethers 의 `getBlockNumber()` 는 폴링 간격만큼 값을 캐시해서, 방금 채굴된
   * 블록을 아직 모른다고 답하는 순간이 있다. 그러면 로그가 없다고 나온다.
   */
  async function fetchNormalized(
    eventName: string,
    blockNumber: number,
    addresses: string[] = [MARKET_ADDRESS],
  ): Promise<Record<string, unknown>> {
    const at = BigInt(blockNumber);
    const events = await chainAdapter.getEvents(at, at, addresses);

    const found = events.filter((event) => event.eventName === eventName);
    if (found.length === 0) throw new Error(`${eventName} 로그 없음`);

    return found[found.length - 1].args;
  }

  /** 전송하고 채굴을 기다린 뒤 그 블록 번호를 돌려준다. */
  async function sendAndMine(request: {
    account: string;
    amount: bigint;
    nonce: string;
    deadline: Date;
    signature: string;
  }): Promise<number> {
    const sent = await relayerAdapter.withdrawFor(request);
    const receipt = await provider.waitForTransaction(sent.txHash);
    if (receipt === null) throw new Error('인출 영수증 없음');

    expect(receipt.status).toBe(1);
    return receipt.blockNumber;
  }

  it('서명한 인출이 체인에서 성사되고 잔액이 그만큼 줄어든다', async () => {
    const wallet = await fundedWallet();
    const before = await tokenAsAdmin.balanceOf(wallet.address);
    const request = await signWithdraw(wallet);

    await sendAndMine(request);

    // 온체인 잔액이 실제로 줄었다. 우리 DB 의 표시 잔액이 아니라 원본이다.
    expect(await tokenAsAdmin.balanceOf(wallet.address)).toBe(
      before - WITHDRAW_AMOUNT,
    );
    // 논스가 소비됐다 — 같은 서명을 다시 못 쓴다.
    expect(
      await market.isNonceUsed(wallet.address, BigInt(request.nonce)),
    ).toBe(true);
  }, 60_000);

  it('Withdrawn 로그를 parseWithdrawn 이 그대로 읽어낸다', async () => {
    const wallet = await fundedWallet();
    const request = await signWithdraw(wallet);

    const args = await fetchNormalized('Withdrawn', await sendAndMine(request));
    const parsed = parseWithdrawn(args);

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.user).toBe(wallet.address.toLowerCase());
    expect(parsed.value.amount).toBe(WITHDRAW_AMOUNT);
    // 확정 핸들러가 원장 줄을 찾는 열쇠다. 정규형 10진 문자열이어야 한다.
    expect(parsed.value.nonce).toBe(request.nonce);
  }, 60_000);

  it('한 트랜잭션이 Withdrawn 과 소각 Transfer 를 둘 다 남긴다', async () => {
    const wallet = await fundedWallet();
    const block = await sendAndMine(await signWithdraw(wallet));

    // 이 사실이 `indexer/handlers/withdraw.ts` 판단의 전제다 — 로그가 둘이라서
    // **한쪽만 골라야** 이중 반영이 안 난다.
    const transferArgs = await fetchNormalized('Transfer', block, [
      TOKEN_ADDRESS,
    ]);
    expect(String(transferArgs.to).toLowerCase()).toBe(ZERO_ADDRESS);
    expect(String(transferArgs.from).toLowerCase()).toBe(
      wallet.address.toLowerCase(),
    );

    const withdrawnArgs = await fetchNormalized('Withdrawn', block);
    // Transfer 에는 없고 Withdrawn 에만 있는 것 — 요청 식별자.
    expect(withdrawnArgs).toHaveProperty('nonce');
    expect(transferArgs).not.toHaveProperty('nonce');
  }, 60_000);

  it('🔴 서명한 금액과 다른 금액을 보내면 컨트랙트가 되돌린다', async () => {
    const wallet = await fundedWallet();
    const request = await signWithdraw(wallet);
    const before = await tokenAsAdmin.balanceOf(wallet.address);

    // 릴레이어가 금액을 부풀려 제출하는 상황이다. 서명 대상이 달라져 서명자 복원이 깨진다.
    await expect(
      relayerAdapter.withdrawFor({ ...request, amount: request.amount * 10n }),
    ).rejects.toBeInstanceOf(RelayerTxError);

    expect(await tokenAsAdmin.balanceOf(wallet.address)).toBe(before);
    // 되돌아갔으므로 논스도 풀린 채다 — 같은 서명으로 다시 시도할 수 있다.
    expect(
      await market.isNonceUsed(wallet.address, BigInt(request.nonce)),
    ).toBe(false);
  }, 60_000);

  it('같은 서명을 두 번 보내면 두 번째가 되돌아간다', async () => {
    const wallet = await fundedWallet();
    const request = await signWithdraw(wallet);

    await sendAndMine(request);
    const afterFirst = await tokenAsAdmin.balanceOf(wallet.address);

    await expect(relayerAdapter.withdrawFor(request)).rejects.toMatchObject({
      failure: 'REVERTED',
    });

    // 두 번 깎이지 않는다. 서비스가 이 `REVERTED` 를 받아 차감을 되돌린다.
    expect(await tokenAsAdmin.balanceOf(wallet.address)).toBe(afterFirst);
  }, 60_000);

  it('만료된 서명과 잔액을 넘는 금액은 REVERTED 로 분류된다', async () => {
    const wallet = await fundedWallet(1_000n);
    const block = await provider.getBlock('latest');

    await expect(
      relayerAdapter.withdrawFor(
        await signWithdraw(wallet, {
          deadline: Number(BigInt(block?.timestamp ?? 0) - 10n),
        }),
      ),
    ).rejects.toMatchObject({ failure: 'REVERTED' });

    await expect(
      relayerAdapter.withdrawFor(
        await signWithdraw(wallet, { amount: 9_999n }),
      ),
    ).rejects.toMatchObject({ failure: 'REVERTED' });
  }, 60_000);

  it('ChainPort.isNonceUsed 가 컨트랙트 상태를 그대로 답한다', async () => {
    const wallet = await fundedWallet();
    const request = await signWithdraw(wallet);

    // 미전송 인출 복구(`recoverStrandedWithdrawals`)의 판정이 이 조회 하나에 달려 있다.
    // **틀리면 이미 소각된 포인트를 되살리거나, 멀쩡한 인출을 취소한다.**
    //
    // 여기서는 `'latest'` 로 본다 — 채굴 전후를 가르는 것이 이 스펙의 목적이라
    // 멤풀이 섞이면 경계가 흐려진다. 복구 루틴이 실제로 쓰는 값은 `'pending'` 이고
    // (S15P21A503-443), 그 전달은 `withdrawals.service.spec.ts` 가 단정한다.
    expect(
      await chainAdapter.isNonceUsed(
        MARKET_ADDRESS,
        wallet.address,
        request.nonce,
        'latest',
      ),
    ).toBe(false);

    await sendAndMine(request);

    expect(
      await chainAdapter.isNonceUsed(
        MARKET_ADDRESS,
        wallet.address,
        request.nonce,
        'latest',
      ),
    ).toBe(true);
  }, 60_000);

  // 🔴 여기에 있어야 할 것이 하나 비어 있다 (S15P21A503-443).
  //
  // *"브로드캐스트만 하고 채굴하지 않은 소각을 `pending` 은 보고 `latest` 는 못 본다"* —
  // 이 티켓의 핵심을 실체인으로 보는 단정인데 넣지 못했다. 자동 채굴을 전역으로 끄는
  // (`evm_setAutomine`) 조작이 필요해 같은 파일의 다른 스펙에 영향을 주고, 이 파일 자체가
  // `CHAIN_E2E` 없이는 스킵돼(감사 TST-06) **작성자가 돌려 볼 수 없는 상태로 들어간다.**
  //
  // 지금 보증하는 것은 `withdrawals.service.spec.ts` 가 *"복구가 `'pending'` 을 넘긴다"* 를,
  // 위 스펙이 *"채굴 전후로 답이 갈린다"* 를 각각 보는 데까지다. 두 시점의 차이를 실제
  // 노드에서 확인하는 것은 남는다.

  it('되돌림 뒤에도 다음 인출이 정상 전송된다 (논스 매니저 어긋남 회귀)', async () => {
    const wallet = await fundedWallet();

    // 일부러 실패시킨다 — S15P21A503-196 에서 이 자리가 계정 논스를 1 올린 채 남겨
    // **그 뒤의 모든 전송을 막았다.** 어댑터의 `send()` 가 리셋한다.
    await expect(
      relayerAdapter.withdrawFor({
        ...(await signWithdraw(wallet)),
        amount: MINT_AMOUNT * 100n,
      }),
    ).rejects.toBeInstanceOf(RelayerTxError);

    await sendAndMine(await signWithdraw(wallet));
  }, 60_000);
});
