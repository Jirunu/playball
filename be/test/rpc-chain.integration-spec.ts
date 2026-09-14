import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import {
  Contract,
  JsonRpcProvider,
  Wallet,
  type ContractTransactionReceipt,
  type ContractTransactionResponse,
  type HDNodeWallet,
  type Log,
  type TypedDataField,
} from 'ethers';
import {
  BET_EIP712_TYPES,
  buildEip712Domain,
  computeMetadataHash,
  rejectReasonFromNumber,
} from '@app/shared';
import { BALANCE_SELECT, availableForBet } from '../src/balance/ledger';
import { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import { MockFinalityAdapter } from '../src/clients/chain/adapters/mock-finality.adapter';
import { RpcChainAdapter } from '../src/clients/chain/adapters/rpc-chain.adapter';
import {
  CHAIN_PORT,
  WATCHED_ADDRESSES,
  type ChainPort,
  type WatchedAddress,
} from '../src/clients/chain/chain.port';
import { FINALITY_PORT } from '../src/clients/chain/finality.port';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { IndexerService } from '../src/indexer/indexer.service';
import {
  betPlaced,
  betRejected,
  eventCreated,
  minted,
} from './fixtures/chain-events';

interface TypedTokenContract {
  mint(to: string, amount: bigint): Promise<ContractTransactionResponse>;
}

interface TypedMarketContract {
  createEvent(
    metadataHash: string,
    closesAt: number,
    optionCount: number,
    minBet: bigint,
    maxBet: bigint,
  ): Promise<ContractTransactionResponse>;
  placeBetBatch(
    requests: Array<{
      eventId: bigint;
      bettor: string;
      optionIndex: number;
      amount: bigint;
      nonce: bigint;
      deadline: bigint;
      signature: string;
    }>,
  ): Promise<ContractTransactionResponse>;
  interface: Contract['interface'];
}

/**
 * 실제 체인에 붙인 `RpcChainAdapter` 검증 (S15P21A503-160).
 *
 * ## 이 파일이 잇는 마지막 고리
 *
 * ```
 * 실제 체인 로그 ↔ 픽스처        S15P21A503-158 (왕복 인코딩으로 증명)
 * 픽스처 ↔ 파서                  args.spec.ts
 * 파서 ↔ 프로젝션                핸들러 통합 스펙
 * 실제 체인 → 프로젝션           ← 여기
 * ```
 *
 * 앞의 셋은 목 어댑터 위에서 성립한다. **로그를 진짜 체인에서 받아도 같은 프로젝션이
 * 나오는지**는 아무도 확인하지 않았다.
 *
 * ## opt-in — 환경변수가 없으면 건너뛴다
 *
 * 실 DB 에 더해 **실 체인과 배포된 컨트랙트**까지 필요하다. 없는 사람의 `pnpm test` 를
 * 깨뜨리지 않도록 `describe.skip` 으로 넘어간다.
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
 * $env:CHAIN_E2E_ADMIN_PRIVATE_KEY="0x..."   # chain:node 출력의 Account #0
 * pnpm --filter be exec jest --config ./test/jest-e2e.json test/rpc-chain
 * ```
 *
 * ## 🔴 개인키를 저장소에 넣지 않는다
 *
 * `be/.env.test` 는 **커밋 대상**이다(`.gitignore` 의 `!.env.test`). 하드햇 기본 계정
 * 키는 널리 알려진 공개 상수지만, 저장소에 개인키 모양의 문자열을 심는 습관 자체를
 * 만들지 않는다. 그래서 `CHAIN_E2E_*` 전용 이름으로 **실행 시에만** 받는다.
 *
 * 이름을 `CHAIN_*` 과 겹치지 않게 둔 이유가 하나 더 있다 — 런타임 설정(`env.schema`)과
 * 섞이면 이 스펙용 값이 서버 설정으로 새어 들어갈 수 있다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)도 필요하다
 */

const RPC_URL = process.env.CHAIN_E2E_RPC_URL ?? '';
const MARKET_ADDRESS = process.env.CHAIN_E2E_MARKET_ADDRESS ?? '';
const TOKEN_ADDRESS = process.env.CHAIN_E2E_POINT_TOKEN_ADDRESS ?? '';
const ADMIN_KEY = process.env.CHAIN_E2E_ADMIN_PRIVATE_KEY ?? '';
const RELAYER_KEY = process.env.CHAIN_E2E_RELAYER_PRIVATE_KEY ?? '';
const CHAIN_ID = Number(process.env.CHAIN_E2E_CHAIN_ID ?? '31337');

const READY =
  RPC_URL !== '' &&
  MARKET_ADDRESS !== '' &&
  TOKEN_ADDRESS !== '' &&
  ADMIN_KEY !== '';

const READY_BATCH = READY && RELAYER_KEY !== '';

/** 최소 ABI 만 들고 온다 — `contracts/` 산출물에 이 스펙을 묶지 않는다. */
const TOKEN_ABI = ['function mint(address to, uint256 amount) external'];
const MARKET_ABI = [
  'function createEvent(bytes32 metadataHash, uint64 closesAt, uint8 optionCount, uint256 minAmount, uint256 maxAmount) external returns (uint256)',
  'function placeBetBatch(tuple(uint256 eventId, address bettor, uint8 optionIndex, uint256 amount, uint256 nonce, uint64 deadline, bytes signature)[] requests) external',
  'event EventCreated(uint256 indexed eventId, bytes32 metadataHash, uint64 closesAt, uint8 optionCount, uint256 minBet, uint256 maxBet)',
  'event BetPlaced(uint256 indexed eventId, address indexed bettor, uint8 optionIndex, uint256 amount, uint256 nonce)',
  'event BetRejected(address indexed bettor, uint256 nonce, uint8 reason)',
];

/** 이 파일이 만들고 이 파일이 지우는 전용 계정. */
const LOGIN_ID = 'e2e-rpc-chain-user';
const LOGIN_ID_BETTOR_A = 'e2e-rpc-bettor-a';
const LOGIN_ID_BETTOR_B = 'e2e-rpc-bettor-b';

const TITLE = '두산 vs LG';
const DESCRIPTION = '잠실 홈경기';
const LABELS = ['두산 베어스', 'LG 트윈스'];
const STARTS_AT = new Date('2026-09-10T09:00:00.000Z');
const MINT_AMOUNT = 10_000n;
const MIN_BET = 100n;
const MAX_BET = 1_000n;

const METADATA_HASH = computeMetadataHash({
  title: TITLE,
  description: DESCRIPTION,
  labels: LABELS,
  startsAt: STARTS_AT,
});

/**
 * 좌표를 뺀 프로젝션 스냅샷. **비교 대상을 여기서 정의한다.**
 *
 * 실제 체인의 `txHash`·`blockNumber` 는 목 픽스처의 값과 같을 수 없다. 그래서
 * "목 환경과 결과가 일치한다" 를 **내용의 일치**로 읽는다 — 좌표·자동증가 id·타임스탬프는
 * 비교하지 않는다.
 */
type Snapshot = {
  event: {
    chainEventId: string;
    category: string;
    title: string;
    status: string;
    minBet: string;
    maxBet: string;
    closesAt: string;
  };
  options: { optionIndex: number; label: string }[];
  charge: { status: string; amount: string };
  balance: string;
};

const maybe = READY ? describe : describe.skip;

maybe('실제 체인 어댑터 (통합)', () => {
  /** 첫 모듈이 만들고 나머지 모듈이 공유한다. `buildModule` 주석 참고. */
  let prisma!: PrismaService;
  let prismaReady = false;
  let provider: JsonRpcProvider;
  let admin: Wallet;
  let userAddress: string;
  let userId: bigint;

  beforeAll(async () => {
    provider = new JsonRpcProvider(RPC_URL, CHAIN_ID, {
      staticNetwork: true,
      // 🔴 캐시를 끈다. ethers v6 은 `eth_getTransactionCount` 를 포함한 일부 호출을
      // 기본 250ms 캐시하는데, 트랜잭션 두 개를 연달아 보내면 **두 번째가 같은 논스를
      // 받아** `nonce has already been used` 로 되돌아온다. 실제로 그렇게 실패했다.
      cacheTimeout: -1,
    });
    admin = new Wallet(ADMIN_KEY, provider);
    // 민팅 대상은 아무 주소여도 된다. 새로 만들면 다른 테스트와 겹치지 않는다.
    userAddress = Wallet.createRandom().address;

    // prisma 를 여기서 잡는다. 아래 describe 의 beforeAll 에서 잡으면 그쪽이 던졌을 때
    // afterAll 이 undefined 를 만진다 (실제로 그렇게 두 번째 오류가 났다).
    const bootstrap = await buildModule(new MockChainAdapter(), []);
    prisma = bootstrap.prisma;
    prismaReady = true;
  }, 60_000);

  afterAll(async () => {
    // beforeAll 이 던졌으면 둘 다 없을 수 있다. 정리에서 다시 던지지 않는다.
    if (prismaReady) await prisma.$disconnect();
    provider?.destroy();
  });

  /** 확정 대기(`CHAIN_CONFIRMATIONS`)를 넘기려면 블록을 더 쌓아야 한다. */
  async function mineBlocks(count: number): Promise<void> {
    // `hardhat_mine` 은 하드햇 노드 전용이다. 테스트넷에서는 기다려야 한다.
    await provider.send('hardhat_mine', [`0x${count.toString(16)}`]);
  }

  /**
   * 이 스펙은 모듈을 여러 번 만든다 (실체인 어댑터 · 목 어댑터 · 빈 주소 3회).
   *
   * ⚠️ **`PrismaService` 를 매번 새로 만들면 커넥션이 샌다** — 하나만 `$disconnect()`
   * 하므로 나머지 풀이 남아 프로세스가 끝나지 않는다
   * (`Jest did not exit…`). 그래서 첫 모듈이 만든 인스턴스를 이후 모듈에 주입해
   * **하나를 공유**한다.
   */
  async function buildModule(chain: ChainPort, watched: WatchedAddress[]) {
    const moduleRef = await Test.createTestingModule({
      imports: [
        // `.env.test` 를 그대로 검증한다 — 어댑터는 주입으로 갈아끼우므로
        // CHAIN_ADAPTER 를 rpc 로 바꿀 필요가 없다.
        testConfigModule(),
      ],
      providers: [
        IndexerService,
        prismaReady
          ? { provide: PrismaService, useValue: prisma }
          : PrismaService,
        { provide: CHAIN_PORT, useValue: chain },
        { provide: WATCHED_ADDRESSES, useValue: watched },
        { provide: FINALITY_PORT, useValue: new MockFinalityAdapter() },
      ],
    }).compile();

    return {
      indexer: moduleRef.get(IndexerService),
      prisma: moduleRef.get(PrismaService),
    };
  }

  async function cleanUp(chainEventId: string): Promise<void> {
    if (!prismaReady) return;
    await prisma.mileageGrant.deleteMany({
      where: {
        user: {
          loginId: { in: [LOGIN_ID, LOGIN_ID_BETTOR_A, LOGIN_ID_BETTOR_B] },
        },
      },
    });
    await prisma.bet.deleteMany({
      where: {
        user: {
          loginId: { in: [LOGIN_ID, LOGIN_ID_BETTOR_A, LOGIN_ID_BETTOR_B] },
        },
      },
    });
    await prisma.pointTransaction.deleteMany({
      where: {
        user: {
          loginId: { in: [LOGIN_ID, LOGIN_ID_BETTOR_A, LOGIN_ID_BETTOR_B] },
        },
      },
    });
    await prisma.bettingOption.deleteMany({
      where: {
        event: {
          OR: [
            { chainEventId },
            {
              creator: {
                loginId: {
                  in: [LOGIN_ID, LOGIN_ID_BETTOR_A, LOGIN_ID_BETTOR_B],
                },
              },
            },
          ],
        },
      },
    });
    await prisma.bettingEvent.deleteMany({
      where: {
        OR: [
          { chainEventId },
          {
            creator: {
              loginId: {
                in: [LOGIN_ID, LOGIN_ID_BETTOR_A, LOGIN_ID_BETTOR_B],
              },
            },
          },
        ],
      },
    });
    await prisma.pendingEventMetadata.deleteMany({
      where: { metadataHash: METADATA_HASH },
    });
    await prisma.chainEvent.deleteMany({});
    await prisma.indexerCursor.deleteMany({});
    await prisma.user.deleteMany({
      where: {
        loginId: { in: [LOGIN_ID, LOGIN_ID_BETTOR_A, LOGIN_ID_BETTOR_B] },
      },
    });
  }

  /**
   * 충전 API(`-174`)와 관리자 이벤트 생성 API(`-177`)가 만들 행을 손으로 넣는다.
   * 둘 다 미착수라 이 파일이 그 계약을 표현한다.
   */
  async function seedDbRows(): Promise<void> {
    const user = await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: 'not-used-here',
        walletAddress: userAddress.toLowerCase(),
        nickname: 'e2e체인유저',
        address: '서울특별시 강남구 테헤란로 1',
        email: 'e2e-160@example.com',
        phone: '010-0000-0160',
      },
      select: { id: true },
    });
    userId = user.id;

    await prisma.pointTransaction.create({
      data: {
        userId,
        direction: 'CHARGE',
        status: 'PAID',
        amount: MINT_AMOUNT,
      },
    });

    await prisma.pendingEventMetadata.create({
      data: {
        metadataHash: METADATA_HASH,
        category: 'KBO',
        title: TITLE,
        description: DESCRIPTION,
        labels: JSON.stringify(LABELS),
        startsAt: STARTS_AT,
        createdBy: userId,
      },
    });
  }

  async function snapshot(chainEventId: string): Promise<Snapshot> {
    const event = await prisma.bettingEvent.findUniqueOrThrow({
      where: { chainEventId },
    });
    const options = await prisma.bettingOption.findMany({
      where: { eventId: event.id },
      orderBy: { optionIndex: 'asc' },
      select: { optionIndex: true, label: true },
    });
    const charge = await prisma.pointTransaction.findFirstOrThrow({
      where: { userId },
      select: { status: true, amount: true },
    });
    const user = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: BALANCE_SELECT,
    });

    return {
      event: {
        chainEventId: event.chainEventId,
        category: event.category,
        title: event.title,
        status: event.status,
        minBet: event.minBet.toString(),
        maxBet: event.maxBet.toString(),
        closesAt: event.closesAt.toISOString(),
      },
      options,
      charge: { status: charge.status, amount: charge.amount.toString() },
      balance: availableForBet(user).toString(),
    };
  }

  // ─────────────────────────────────────────────────────────────
  // 실제 체인
  // ─────────────────────────────────────────────────────────────
  describe('실제 컨트랙트가 낸 로그로 프로젝션이 만들어진다', () => {
    let realSnapshot: Snapshot;
    let chainEventId: string;
    let closesAtSeconds: number;
    let mintBlock: number;
    let cursorAfter: bigint;
    let latestAfter: bigint;

    beforeAll(async () => {
      const token = new Contract(
        TOKEN_ADDRESS,
        TOKEN_ABI,
        admin,
      ) as unknown as TypedTokenContract;
      const market = new Contract(
        MARKET_ADDRESS,
        MARKET_ABI,
        admin,
      ) as unknown as TypedMarketContract;

      // 컨트랙트가 `closesAt <= block.timestamp` 를 되돌린다. 체인 시각 기준으로 잡는다.
      const head = await provider.getBlock('latest');
      if (head === null) throw new Error('최신 블록을 읽지 못했습니다');
      closesAtSeconds = head.timestamp + 3600;

      // ── ① 실제 트랜잭션 두 개 ────────────────────────────
      const mintTx = await token.mint(userAddress, MINT_AMOUNT);
      const mintReceipt: ContractTransactionReceipt | null =
        await mintTx.wait();
      if (mintReceipt === null) throw new Error('민팅 영수증 없음');
      mintBlock = mintReceipt.blockNumber;

      const createTx = await market.createEvent(
        METADATA_HASH,
        closesAtSeconds,
        LABELS.length,
        MIN_BET,
        MAX_BET,
      );
      const createReceipt: ContractTransactionReceipt | null =
        await createTx.wait();
      if (createReceipt === null) throw new Error('생성 영수증 없음');

      // eventId 는 컨트랙트가 정한다(`++_eventCount`). **영수증 로그에서 읽는다** —
      // 1부터 시작한다고 가정하면 노드를 재사용할 때 틀린다.
      const iface = market.interface;
      const created = (createReceipt.logs as readonly Log[])
        .map((log) => {
          try {
            return iface.parseLog({ topics: [...log.topics], data: log.data });
          } catch {
            return null;
          }
        })
        .find((parsed) => parsed?.name === 'EventCreated');
      if (created == null) {
        throw new Error('EventCreated 로그를 찾지 못했습니다');
      }
      chainEventId = (created.args[0] as bigint).toString();

      // ── ② DB 원본 행 ─────────────────────────────────────
      await cleanUp(chainEventId);
      await seedDbRows();

      // ── ③ 확정 대기를 넘긴 뒤 실제 어댑터로 틱 ────────────
      await mineBlocks(10);

      const adapter = new RpcChainAdapter(RPC_URL, CHAIN_ID);
      const real = await buildModule(adapter, [
        { label: 'market', address: MARKET_ADDRESS },
        { label: 'token', address: TOKEN_ADDRESS },
      ]);
      await real.indexer.tick();
      adapter.close();

      realSnapshot = await snapshot(chainEventId);
      latestAfter = BigInt(await provider.getBlockNumber());
      cursorAfter = (
        await prisma.indexerCursor.findFirstOrThrow({
          where: { id: { endsWith: MARKET_ADDRESS.toLowerCase() } },
        })
      ).lastProcessedBlock;
    }, 120_000);

    afterAll(async () => {
      // chainEventId 가 안 잡혔으면(트랜잭션이 실패했으면) 지울 것도 없다.
      if (chainEventId !== undefined) await cleanUp(chainEventId);
    });

    it('원장에 실제 로그가 적재된다', async () => {
      const rows = await prisma.chainEvent.findMany({
        orderBy: [{ blockNumber: 'asc' }, { logIndex: 'asc' }],
        select: { eventName: true, txHash: true, blockNumber: true },
      });

      const names = rows.map((r) => r.eventName);
      expect(names).toContain('Transfer');
      expect(names).toContain('EventCreated');
      // 목 픽스처의 `0xaaa…` 가 아니라 실제 트랜잭션 해시다.
      for (const row of rows) {
        expect(row.txHash).toMatch(/^0x[0-9a-f]{64}$/);
        expect(row.blockNumber).toBeGreaterThan(0n);
      }
    });

    /**
     * ⚠️ **로컬 체인은 영속이다.** 앞선 실행이 남긴 민팅 로그가 원장에 함께 들어온다 —
     * 인덱서는 커서를 지우면 블록 1부터 다시 훑기 때문이다. 그래서 "첫 Transfer" 로
     * 단정하면 안 된다(처음에 그렇게 썼다가 앞 실행의 블록 65 로그를 집어 실패했다).
     *
     * **이번 실행의 민팅을 수신 주소로 골라낸다.** 대상 주소를 매 실행 새로 만드는 이유가
     * 이것이다.
     */
    it('이번 실행의 민팅 블록이 원장에 그대로 담긴다', async () => {
      const rows = await prisma.chainEvent.findMany({
        where: { eventName: 'Transfer' },
        select: { blockNumber: true, args: true },
      });

      const ours = rows.filter(
        (row) =>
          (row.args as { to?: string } | null)?.to?.toLowerCase() ===
          userAddress.toLowerCase(),
      );

      expect(ours).toHaveLength(1);
      expect(ours[0]?.blockNumber).toBe(BigInt(mintBlock));
    });

    it('커서가 확정 머리 뒤를 따라간다', () => {
      // `.env.test` 가 CHAIN_CONFIRMATIONS 를 정하지 않아 기본값 5 다.
      expect(cursorAfter).toBe(latestAfter - 5n);
    });

    it('이벤트 프로젝션이 로그 값으로 만들어진다', () => {
      expect(realSnapshot.event.chainEventId).toBe(chainEventId);
      expect(realSnapshot.event.title).toBe(TITLE);
      expect(realSnapshot.event.status).toBe('OPEN');
      expect(realSnapshot.event.minBet).toBe(MIN_BET.toString());
      expect(realSnapshot.event.maxBet).toBe(MAX_BET.toString());
      expect(realSnapshot.event.closesAt).toBe(
        new Date(closesAtSeconds * 1000).toISOString(),
      );
    });

    it('선택지가 라벨 순서대로 만들어진다', () => {
      expect(realSnapshot.options).toEqual([
        { optionIndex: 0, label: LABELS[0] },
        { optionIndex: 1, label: LABELS[1] },
      ]);
    });

    it('민팅이 원장 줄을 완료 처리하고 잔액을 늘린다', () => {
      expect(realSnapshot.charge.status).toBe('COMPLETED');
      expect(realSnapshot.balance).toBe(MINT_AMOUNT.toString());
    });

    // ─────────────────────────────────────────────────────────
    // 🔴 목 환경과의 일치 — 이 티켓의 핵심 단정
    // ─────────────────────────────────────────────────────────
    it('같은 시나리오를 목 어댑터로 돌리면 프로젝션이 같다', async () => {
      await cleanUp(chainEventId);
      await seedDbRows();

      const chain = new MockChainAdapter();
      const mock = await buildModule(chain, [
        { label: 'market', address: MARKET_ADDRESS },
        { label: 'token', address: TOKEN_ADDRESS },
      ]);

      // 픽스처를 실제 체인이 낸 값과 같은 인자로 만든다. 주소만 감시 대상으로 맞춘다.
      chain.advanceBlocks(1);
      chain.emit({
        ...minted({ to: userAddress, value: MINT_AMOUNT }),
        address: TOKEN_ADDRESS,
      });
      chain.emit({
        ...eventCreated({
          eventId: chainEventId,
          metadataHash: METADATA_HASH,
          closesAt: closesAtSeconds,
          optionCount: LABELS.length,
          minBet: MIN_BET,
          maxBet: MAX_BET,
        }),
        address: MARKET_ADDRESS,
      });
      chain.advanceBlocks(10);
      await mock.indexer.tick();

      // 좌표·id·타임스탬프는 비교하지 않는다 — 같을 수 없다. 내용만 본다.
      await expect(snapshot(chainEventId)).resolves.toEqual(realSnapshot);
    }, 120_000);
  });

  // ─────────────────────────────────────────────────────────────
  // 5. 배치 베팅 제출·거절 실체인 검증 — S15P21A503-268
  // ─────────────────────────────────────────────────────────────
  const maybeBatch = READY_BATCH ? describe : describe.skip;

  maybeBatch('배치 베팅 제출·거절 실체인 검증 (S15P21A503-268)', () => {
    let relayer: Wallet;
    let tokenAsAdmin: TypedTokenContract;
    let marketAsRelayer: TypedMarketContract;
    let batchEventId: string;
    let batchEventRowId: bigint;

    let userAWallet: HDNodeWallet;
    let userBWallet: HDNodeWallet;
    let userAId: bigint;
    let userBId: bigint;

    const NONCE_A = '2001';
    const NONCE_B = '2002';
    const AMOUNT_A = 300n;
    const AMOUNT_B = 700n;

    // 목과 비교할 스냅샷 구조
    type BatchSnapshot = {
      betA: { status: string; optionIndex: number; amount: string };
      betB: {
        status: string;
        optionIndex: number;
        amount: string;
        failReason: string | null;
      };
      userBBalance: string;
    };

    let realBatchSnapshot: BatchSnapshot;

    beforeAll(async () => {
      relayer = new Wallet(RELAYER_KEY, provider);
      tokenAsAdmin = new Contract(
        TOKEN_ADDRESS,
        TOKEN_ABI,
        admin,
      ) as unknown as TypedTokenContract;
      marketAsRelayer = new Contract(
        MARKET_ADDRESS,
        MARKET_ABI,
        relayer,
      ) as unknown as TypedMarketContract;

      userAWallet = Wallet.createRandom().connect(provider);
      userBWallet = Wallet.createRandom().connect(provider);

      // 온체인 이벤트 생성: 마감 1시간 뒤
      const block = await provider.getBlock('latest');
      const now = BigInt(block?.timestamp ?? Math.floor(Date.now() / 1000));
      const closesAt = Number(now + 3600n);

      const marketAsAdmin = new Contract(
        MARKET_ADDRESS,
        MARKET_ABI,
        admin,
      ) as unknown as TypedMarketContract;

      const tx = await marketAsAdmin.createEvent(
        METADATA_HASH,
        closesAt,
        LABELS.length,
        MIN_BET,
        MAX_BET,
      );
      const receipt = await tx.wait();
      if (!receipt) throw new Error('이벤트 생성 영수증 없음');

      const rawEvLog = (receipt.logs as readonly Log[]).find((l) => {
        if (l.address.toLowerCase() !== MARKET_ADDRESS.toLowerCase()) {
          return false;
        }
        const parsed = marketAsAdmin.interface.parseLog({
          topics: [...l.topics],
          data: l.data,
        });
        return parsed?.name === 'EventCreated';
      });
      if (!rawEvLog) throw new Error('EventCreated 로그를 찾을 수 없음');
      const evLog = marketAsAdmin.interface.parseLog({
        topics: [...rawEvLog.topics],
        data: rawEvLog.data,
      });
      if (!evLog) throw new Error('EventCreated 로그 파싱 실패');
      batchEventId = (evLog.args[0] as bigint).toString();
      const eventLogIndex = rawEvLog.index;

      // DB 및 온체인 초기 상태 구성
      await cleanUp(batchEventId);

      // User A 온체인 토큰 민팅 (10,000 PNT) — User B는 민팅하지 않음 (잔액 0)
      const mintTx = await tokenAsAdmin.mint(userAWallet.address, 10_000n);
      await mintTx.wait();

      // DB 유저 생성: User A(잔액 9,700), User B(잔액 0) — 접수 시점에 300, 700이 이미 차감된 상태 표현
      const uA = await prisma.user.create({
        data: {
          loginId: LOGIN_ID_BETTOR_A,
          passwordHash: 'dummy',
          walletAddress: userAWallet.address.toLowerCase(),
          nickname: '배치베터A',
          hardBalance: 9700n,
          address: '서울시 강남구',
          email: 'bettor-a@example.com',
          phone: '010-1111-2001',
        },
        select: { id: true },
      });
      userAId = uA.id;

      const uB = await prisma.user.create({
        data: {
          loginId: LOGIN_ID_BETTOR_B,
          passwordHash: 'dummy',
          walletAddress: userBWallet.address.toLowerCase(),
          nickname: '배치베터B',
          hardBalance: 0n,
          address: '서울시 서초구',
          email: 'bettor-b@example.com',
          phone: '010-2222-2002',
        },
        select: { id: true },
      });
      userBId = uB.id;

      // DB 이벤트 생성
      const evRow = await prisma.bettingEvent.create({
        data: {
          chainEventId: batchEventId,
          category: 'KBO',
          title: '배치 실체인 검증 경기',
          startsAt: STARTS_AT,
          closesAt: new Date(closesAt * 1000),
          metadataHash: METADATA_HASH,
          minBet: MIN_BET,
          maxBet: MAX_BET,
          status: 'OPEN',
          createdBy: userAId,
          chainId: CHAIN_ID,
          txHash: receipt.hash,
          logIndex: eventLogIndex,
          blockNumber: BigInt(receipt.blockNumber),
          options: {
            create: LABELS.map((label, idx) => ({
              optionIndex: idx,
              label,
              chainId: CHAIN_ID,
              txHash: receipt.hash,
              logIndex: idx,
              blockNumber: BigInt(receipt.blockNumber),
            })),
          },
        },
        select: { id: true },
      });
      batchEventRowId = evRow.id;

      // 접수 API가 만든 QUEUED 상태의 베팅 2건 생성
      const deadline = now + 1800n;

      // EIP-712 서명 생성
      const domain = buildEip712Domain(CHAIN_ID, MARKET_ADDRESS);
      const eip712Types = BET_EIP712_TYPES as unknown as Record<
        string,
        TypedDataField[]
      >;
      const sigA = await userAWallet.signTypedData(domain, eip712Types, {
        eventId: batchEventId,
        bettor: userAWallet.address,
        optionIndex: 0,
        amount: AMOUNT_A.toString(),
        nonce: NONCE_A,
        deadline: Number(deadline),
      });

      const sigB = await userBWallet.signTypedData(domain, eip712Types, {
        eventId: batchEventId,
        bettor: userBWallet.address,
        optionIndex: 1,
        amount: AMOUNT_B.toString(),
        nonce: NONCE_B,
        deadline: Number(deadline),
      });

      await prisma.bet.create({
        data: {
          eventId: batchEventRowId,
          userId: userAId,
          walletAddress: userAWallet.address.toLowerCase(),
          optionIndex: 0,
          amount: AMOUNT_A,
          nonce: NONCE_A,
          deadline: new Date(Number(deadline) * 1000),
          signature: sigA,
          status: 'QUEUED',
        },
      });

      await prisma.bet.create({
        data: {
          eventId: batchEventRowId,
          userId: userBId,
          walletAddress: userBWallet.address.toLowerCase(),
          optionIndex: 1,
          amount: AMOUNT_B,
          nonce: NONCE_B,
          deadline: new Date(Number(deadline) * 1000),
          signature: sigB,
          status: 'QUEUED',
        },
      });

      // ── 실제 체인에 릴레이어가 placeBetBatch 전송 ──
      const batchTx = await marketAsRelayer.placeBetBatch([
        {
          eventId: BigInt(batchEventId),
          bettor: userAWallet.address,
          optionIndex: 0,
          amount: AMOUNT_A,
          nonce: BigInt(NONCE_A),
          deadline,
          signature: sigA,
        },
        {
          eventId: BigInt(batchEventId),
          bettor: userBWallet.address,
          optionIndex: 1,
          amount: AMOUNT_B,
          nonce: BigInt(NONCE_B),
          deadline,
          signature: sigB,
        },
      ]);
      const batchReceipt = await batchTx.wait();
      if (!batchReceipt) throw new Error('배치 영수증 없음');

      // 온체인 이벤트 방출 검증: 동일 트랜잭션 내 BetPlaced 및 BetRejected 방출 확인
      const marketInterface = marketAsRelayer.interface;
      const batchParsedLogs = (batchReceipt.logs as readonly Log[])
        .filter((l) => l.address.toLowerCase() === MARKET_ADDRESS.toLowerCase())
        .map((l) =>
          marketInterface.parseLog({
            topics: [...l.topics],
            data: l.data,
          }),
        )
        .filter((p): p is NonNullable<typeof p> => p !== null);

      const placedLog = batchParsedLogs.find((p) => p.name === 'BetPlaced');
      const rejectedLog = batchParsedLogs.find((p) => p.name === 'BetRejected');

      expect(placedLog).toBeDefined();
      expect(rejectedLog).toBeDefined();

      // 거절 사유 번호 대조: uint8 = 7 -> INSUFFICIENT_BALANCE
      const rejectedReason = Number(rejectedLog?.args[2] as bigint);
      expect(rejectedReason).toBe(7);
      expect(rejectReasonFromNumber(7)).toBe('INSUFFICIENT_BALANCE');

      // 확정 대기 블록 채굴 후 인덱서 tick 실행
      await mineBlocks(10);

      const rpcAdapter = new RpcChainAdapter(RPC_URL, CHAIN_ID);
      const { indexer } = await buildModule(rpcAdapter, [
        { label: 'market', address: MARKET_ADDRESS },
        { label: 'token', address: TOKEN_ADDRESS },
      ]);
      await indexer.tick();
      rpcAdapter.close();

      // 스냅샷 캡처
      const betA = await prisma.bet.findFirstOrThrow({
        where: { userId: userAId, nonce: NONCE_A },
      });
      const betB = await prisma.bet.findFirstOrThrow({
        where: { userId: userBId, nonce: NONCE_B },
      });
      const userB = await prisma.user.findUniqueOrThrow({
        where: { id: userBId },
      });

      realBatchSnapshot = {
        betA: {
          status: betA.status,
          optionIndex: betA.optionIndex,
          amount: betA.amount.toString(),
        },
        betB: {
          status: betB.status,
          optionIndex: betB.optionIndex,
          amount: betB.amount.toString(),
          failReason: betB.failReason,
        },
        userBBalance: availableForBet(userB).toString(),
      };
    }, 120_000);

    afterAll(async () => {
      await cleanUp(batchEventId);
    });

    it('실제 체인에서 통과 건은 CONFIRMED + 좌표가 채워진다 (완료 기준 ①)', async () => {
      const betA = await prisma.bet.findFirstOrThrow({
        where: { userId: userAId, nonce: NONCE_A },
      });

      expect(betA.status).toBe('CONFIRMED');
      expect(betA.chainId).toBe(CHAIN_ID);
      expect(betA.txHash).toMatch(/^0x[0-9a-fA-F]{64}$/);
      expect(betA.logIndex).toBeGreaterThanOrEqual(0);
      expect(betA.blockNumber).toBeGreaterThan(0n);
    });

    it('실제 체인에서 거절 건은 REJECTED + failReason 이 채워지고 잔액이 복구된다 (완료 기준 ②)', async () => {
      const betB = await prisma.bet.findFirstOrThrow({
        where: { userId: userBId, nonce: NONCE_B },
      });
      const userB = await prisma.user.findUniqueOrThrow({
        where: { id: userBId },
      });

      expect(betB.status).toBe('REJECTED');
      expect(betB.failReason).toBe('INSUFFICIENT_BALANCE');
      // 접수 시 잠겼던 예약이 풀려 가용액이 700 으로 돌아온다
      expect(availableForBet(userB)).toBe(700n);
    });

    /**
     * 배당률 조회의 호출 계약 (S15P21A503-317).
     *
     * ## 목으로는 볼 수 없는 것
     *
     * 목은 우리가 정한 순서대로 답하므로 **반환 순서가 뒤바뀌어도 통과한다.** 여기서는
     * 통과 건 300 이 걸린 선택지를 물어, `optionPool` 자리에 300 이 오는지를 본다 —
     * 두 값이 서로 바뀌면 `netPool` 285 가 그 자리에 와서 실패한다.
     *
     * 거절된 700 이 풀에 없다는 것도 같은 값이 증명한다. 섞였다면 순풀이 950 이 된다.
     */
    it('실제 컨트랙트의 previewOdds 가 확정분만으로 분자·분모를 돌려준다', async () => {
      const adapter = new RpcChainAdapter(RPC_URL, CHAIN_ID);
      const eventId = BigInt(batchEventId);

      try {
        const blockNumber = await adapter.getLatestBlockNumber();

        // 통과 건 300 만 풀에 있다. 수수료 15 를 뗀 285 가 순풀이다.
        await expect(
          adapter.previewOdds(MARKET_ADDRESS, eventId, 0, blockNumber),
        ).resolves.toEqual({
          available: true,
          netPool: 285n,
          optionPool: AMOUNT_A,
        });

        // 거절된 700 이 걸렸어야 할 선택지. 빈 풀이라 산정할 수 없다.
        await expect(
          adapter.previewOdds(MARKET_ADDRESS, eventId, 1, blockNumber),
        ).resolves.toEqual({
          available: false,
          netPool: 0n,
          optionPool: 0n,
        });

        // 없는 선택지는 되돌리지 않고 같은 산정 불가로 답한다.
        await expect(
          adapter.previewOdds(
            MARKET_ADDRESS,
            eventId,
            LABELS.length,
            blockNumber,
          ),
        ).resolves.toMatchObject({ available: false });
      } finally {
        adapter.close();
      }
    }, 60_000);

    it('없는 이벤트도 되돌리지 않고 산정 불가로 답한다', async () => {
      const adapter = new RpcChainAdapter(RPC_URL, CHAIN_ID);

      try {
        const blockNumber = await adapter.getLatestBlockNumber();

        await expect(
          adapter.previewOdds(MARKET_ADDRESS, 0n, 0, blockNumber),
        ).resolves.toMatchObject({ available: false });
      } finally {
        adapter.close();
      }
    }, 60_000);

    it('동일 시나리오를 목 어댑터(MockChainAdapter)로 돌리면 비즈니스 프로젝션이 일치한다 (완료 기준 ⑤)', async () => {
      await cleanUp(batchEventId);

      // 동일한 DB 상태 재시딩
      const uA = await prisma.user.create({
        data: {
          loginId: LOGIN_ID_BETTOR_A,
          passwordHash: 'dummy',
          walletAddress: userAWallet.address.toLowerCase(),
          nickname: '배치베터A',
          hardBalance: 9700n,
          address: '서울시 강남구',
          email: 'bettor-a@example.com',
          phone: '010-1111-2001',
        },
        select: { id: true },
      });
      const uB = await prisma.user.create({
        data: {
          loginId: LOGIN_ID_BETTOR_B,
          passwordHash: 'dummy',
          walletAddress: userBWallet.address.toLowerCase(),
          nickname: '배치베터B',
          hardBalance: 0n,
          address: '서울시 서초구',
          email: 'bettor-b@example.com',
          phone: '010-2222-2002',
        },
        select: { id: true },
      });

      const evRow = await prisma.bettingEvent.create({
        data: {
          chainEventId: batchEventId,
          category: 'KBO',
          title: '배치 실체인 검증 경기',
          startsAt: STARTS_AT,
          closesAt: new Date(Date.now() + 3600_000),
          metadataHash: METADATA_HASH,
          minBet: MIN_BET,
          maxBet: MAX_BET,
          status: 'OPEN',
          createdBy: uA.id,
          chainId: CHAIN_ID,
          txHash: `0x${'7'.repeat(64)}`,
          logIndex: 0,
          blockNumber: 1n,
          options: {
            create: LABELS.map((label, idx) => ({
              optionIndex: idx,
              label,
              chainId: CHAIN_ID,
              txHash: `0x${'7'.repeat(64)}`,
              logIndex: idx,
              blockNumber: 1n,
            })),
          },
        },
        select: { id: true },
      });

      await prisma.bet.create({
        data: {
          eventId: evRow.id,
          userId: uA.id,
          walletAddress: userAWallet.address.toLowerCase(),
          optionIndex: 0,
          amount: AMOUNT_A,
          nonce: NONCE_A,
          deadline: new Date(Date.now() + 1800_000),
          signature: '0xdummy',
          status: 'QUEUED',
        },
      });

      await prisma.bet.create({
        data: {
          eventId: evRow.id,
          userId: uB.id,
          walletAddress: userBWallet.address.toLowerCase(),
          optionIndex: 1,
          amount: AMOUNT_B,
          nonce: NONCE_B,
          deadline: new Date(Date.now() + 1800_000),
          signature: '0xdummy',
          status: 'QUEUED',
        },
      });

      // 목 어댑터 설정
      const mockChain = new MockChainAdapter();
      const mockModule = await buildModule(mockChain, [
        { label: 'market', address: MARKET_ADDRESS },
        { label: 'token', address: TOKEN_ADDRESS },
      ]);

      const mockBatchTxHash = `0x${'b'.repeat(64)}`;
      mockChain.advanceBlocks(1);
      mockChain.emit({
        ...betPlaced(
          {
            eventId: BigInt(batchEventId),
            bettor: userAWallet.address,
            optionIndex: 0,
            amount: AMOUNT_A,
            nonce: Number(NONCE_A),
          },
          { txHash: mockBatchTxHash, logIndex: 0 },
        ),
        address: MARKET_ADDRESS,
      });
      mockChain.emit({
        ...betRejected(
          {
            bettor: userBWallet.address,
            nonce: Number(NONCE_B),
            reason: 'INSUFFICIENT_BALANCE',
          },
          { txHash: mockBatchTxHash, logIndex: 1 },
        ),
        address: MARKET_ADDRESS,
      });

      mockChain.advanceBlocks(10);
      await mockModule.indexer.tick();

      const mockBetA = await prisma.bet.findFirstOrThrow({
        where: { userId: uA.id, nonce: NONCE_A },
      });
      const mockBetB = await prisma.bet.findFirstOrThrow({
        where: { userId: uB.id, nonce: NONCE_B },
      });
      const mockUserB = await prisma.user.findUniqueOrThrow({
        where: { id: uB.id },
      });

      const mockSnapshot: BatchSnapshot = {
        betA: {
          status: mockBetA.status,
          optionIndex: mockBetA.optionIndex,
          amount: mockBetA.amount.toString(),
        },
        betB: {
          status: mockBetB.status,
          optionIndex: mockBetB.optionIndex,
          amount: mockBetB.amount.toString(),
          failReason: mockBetB.failReason,
        },
        userBBalance: availableForBet(mockUserB).toString(),
      };

      expect(mockSnapshot).toEqual(realBatchSnapshot);
    }, 120_000);
  });

  // ─────────────────────────────────────────────────────────────
  // 🔴 코드 없는 주소 — 조용히 넘어가지 않는다
  // ─────────────────────────────────────────────────────────────
  describe('감시 주소에 컨트랙트가 없으면 던진다', () => {
    // `WatchedAddress.label` 이 'market' | 'token' 유니온이다 — 임의 라벨을 쓸 수 없다.
    // 라벨은 로그 표시용이므로 빈 주소에도 'market' 을 붙인다.
    /**
     * `-160` 착수 때 실물로 만난 상황이다. 커밋된 `deployments/31337.json` 의 주소에
     * 코드가 없었고, `eth_getLogs` 는 그것을 **에러로 알려주지 않는다.**
     */
    const EMPTY_ADDRESS = `0x${'1'.repeat(40)}`;

    it('빈 주소를 감시하면 tick 이 실패한다', async () => {
      const adapter = new RpcChainAdapter(RPC_URL, CHAIN_ID);
      const { indexer } = await buildModule(adapter, [
        { label: 'market', address: EMPTY_ADDRESS },
      ]);

      await expect(indexer.tick()).rejects.toThrow('컨트랙트 코드가 없습니다');
      adapter.close();
    }, 60_000);

    it('실패 메시지가 무엇을 해야 하는지 알려준다', async () => {
      const adapter = new RpcChainAdapter(RPC_URL, CHAIN_ID);
      const { indexer } = await buildModule(adapter, [
        { label: 'market', address: EMPTY_ADDRESS },
      ]);

      await expect(indexer.tick()).rejects.toThrow('chain:deploy:local');
      adapter.close();
    }, 60_000);

    it('여러 주소 중 하나만 비어 있어도 잡는다 — 주소별로 확인한다', async () => {
      const adapter = new RpcChainAdapter(RPC_URL, CHAIN_ID);
      const { indexer } = await buildModule(adapter, [
        { label: 'token', address: TOKEN_ADDRESS },
        { label: 'market', address: EMPTY_ADDRESS },
      ]);

      // 폴러는 주소를 하나씩 넘긴다. 단일 캐시였다면 먼저 온 정상 주소만 확인하고
      // 빈 주소를 놓쳤다.
      await expect(indexer.tick()).rejects.toThrow(EMPTY_ADDRESS);
      adapter.close();
    }, 60_000);
  });
});

// 건너뛴 이유를 보이게 남긴다 — 초록불만 보고 "검증됐다" 고 읽지 않게.
if (!READY) {
  console.log(
    '[rpc-chain] CHAIN_E2E_* 환경변수가 없어 실제 체인 검증을 건너뜁니다 ' +
      '(파일 머리말의 실행 방법 참고).',
  );
} else if (!READY_BATCH) {
  console.log(
    '[rpc-chain] CHAIN_E2E_RELAYER_PRIVATE_KEY 환경변수가 없어 배치 베팅 실체인 검증 블록을 건너뜁니다.',
  );
}
