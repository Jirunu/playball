import {
  assertChainE2eIfRequired,
  chainE2eReady,
} from './fixtures/chain-e2e-ready';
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
import { MintFinalityService } from '../src/indexer/mint-finality.service';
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

// 🔴 판정을 여기서 조립하지 않는다 (S15P21A503-463). 배너(`jest-e2e.teardown.ts`)가
// 같은 판정을 다시 쓰면 갈라져, 스펙은 건너뛰는데 배너는 안 뜨는 일이 생긴다.
assertChainE2eIfRequired('rpc-chain.integration-spec.ts');
const READY = chainE2eReady();

// 배치 전송은 릴레이어 키까지 있어야 한다. 공용 판정이 그 키를 이미 요구하므로 같은 값이다.
const READY_BATCH = READY;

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

  /**
   * **블록을 하나 찍고 그 시각**을 돌려준다 — 마감·서명 만료의 기준점이다.
   *
   * 🔴 **낡은 머리를 그냥 읽으면 안 된다** (S15P21A503-585). 컨트랙트는 두 자리에서 이 값을
   * 되돌린다.
   *
   * | 검사 | 되돌리는 오류 |
   * |---|---|
   * | `closesAt <= block.timestamp` | `InvalidClosesAt` (`PredictionMarket.sol:532`) |
   * | `deadline < block.timestamp` | `SignatureExpired` |
   *
   * 그런데 **머리의 시각과 다음 블록의 시각은 같지 않다.** 하드햇은 새 블록을
   * `max(벽시계, 직전 + 1)` 로 찍으므로 둘은 양쪽으로 어긋날 수 있다.
   *
   * | 상황 | 머리가 |
   * |---|---|
   * | 노드가 놀고 있었다 | 벽시계보다 **뒤** — 실측 −5시간 |
   * | `hardhat_mine` 을 많이 썼다 | 벽시계보다 **앞** — 실측 +190초 |
   *
   * 뒤처진 쪽이 실제로 스펙을 깼다. 5시간 놀던 노드에서 첫 `createEvent` 가
   * `InvalidClosesAt` 으로 되돌아왔고, 그것이 첫 describe 의 `beforeAll` 을 통째로 터뜨렸다.
   * **갓 띄운 노드에서는 두 시각이 같아 이 결함이 보이지 않는다.**
   *
   * ## 재지 않고 **맞춘다**
   *
   * 두 시각을 견줘 큰 쪽을 고를 수도 있지만, 블록을 하나 찍으면 *"머리 = 방금 찍힌 시각"*
   * 이 되어 **원래 가정이 복원된다.** 그 뒤로는 머리만 보면 되고, 읽는 사람이 시계 두 개를
   * 머릿속에서 굴리지 않아도 된다.
   *
   * ⚠️ 한 번만 찍는다. `hardhat_mine` 은 블록당 1~2초씩 체인 시계를 앞으로 밀고(위 표의
   * +190초가 그 누적이다), 이 파일은 `cleanUp` 이 커서를 지워 **매 실행 블록 1부터 다시
   * 훑는다.** 블록을 늘리는 것에는 값이 붙는다.
   */
  async function chainClockNow(): Promise<number> {
    await mineBlocks(1);

    const head = await provider.getBlock('latest');
    if (head === null) throw new Error('최신 블록을 읽지 못했습니다');

    return head.timestamp;
  }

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
        MintFinalityService,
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
      mintFinality: moduleRef.get(MintFinalityService),
      prisma: moduleRef.get(PrismaService),
    };
  }

  /**
   * 한 틱을 **끝까지** 돌린다 — 인덱서 프로젝션 다음에 민팅 확정 판정까지.
   *
   * 🔴 **두 번째 호출이 빠지면 충전이 `PAID` 에 머문다** (S15P21A503-585).
   * `handleTransfer` 의 `linkMint` 는 일부러 좌표만 채우고 상태를 `PAID` 로 남긴다 —
   * 핸들러는 외부 네트워크 호출이 금지된 순수 프로젝션 함수라 최종 확정을 판정할 수 없다.
   * `COMPLETED` 전이와 Soft→Hard 전환은 {@link MintFinalityService} 가 폴링으로 맡는다
   * (S15P21A503-453). 이 스펙이 그 서비스를 배선하지 않아 판정 틱이 한 번도 돌지 않았고,
   * **`PAID` 는 정상 동작인데 단정만 `COMPLETED` 를 기대하고 있었다.**
   *
   * 목 경로인 `mint-confirm.integration-spec.ts` 는 처음부터 둘을 함께 배선한다. 이 파일이
   * `describe.skip` 이라 그 변경에 끌려오지 않았을 뿐이다.
   *
   * ⚠️ 판정 대상은 `CHAIN_ID` 가 **설정값과 같은** 줄뿐이다(`mint-finality.service.ts` 의
   * `where`). `.env.test` 의 `CHAIN_ID` 와 `CHAIN_E2E_CHAIN_ID` 가 어긋나면 이 틱이
   * 아무것도 집지 않아 다시 `PAID` 로 남는다 — 둘 다 31337 이라 지금은 맞는다.
   */
  async function tickAll(built: {
    indexer: IndexerService;
    mintFinality: MintFinalityService;
  }): Promise<void> {
    await built.indexer.tick();
    await built.mintFinality.tick();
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

      closesAtSeconds = (await chainClockNow()) + 3600;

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
      await tickAll(real);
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
      await tickAll(mock);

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

    /** {@link seedBatchRows} 가 받는 좌표·서명. 실체인과 목이 다른 값을 넣는 자리다. */
    interface BatchSeed {
      closesAt: Date;
      deadline: Date;
      signatureA: string;
      signatureB: string;
      txHash: string;
      eventLogIndex: number;
      blockNumber: bigint;
    }

    /**
     * 접수 API(S15P21A503-185)가 만들었을 상태를 손으로 심는다 — 사용자 둘 · 경기 하나 ·
     * `QUEUED` 베팅 두 건.
     *
     * ## 🔴 시딩이 한 벌인 것이 요점이다 (S15P21A503-585)
     *
     * 원래 이 시딩은 `beforeAll` 과 아래 목 비교 테스트에 **똑같이 두 벌** 있었다. 한쪽만
     * 고치면 실패가 아니라 **조용한 통과**로 끝난다 — 비교 테스트는 *"두 스냅샷이 같다"* 만
     * 보므로 양쪽이 나란히 틀려도 초록불이 켜진다. 한 벌로 모아 그 비대칭을 구조적으로
     * 없앤다.
     *
     * ## 잔액은 **차감이 아니라 예약**이다
     *
     * ADR-0009 · S15P21A503-354·355 가 접수를 차감에서 예약으로 바꿨다.
     *
     * ```text
     * 옛 모델:  접수 → 잔액 −  ⋯ 거절 → 잔액 +
     * 새 모델:  접수 → 예약 +  ⋯ 거절 → 예약 −   (잔액은 안 움직인다)
     * ```
     *
     * 옛 픽스처는 *"이미 깎인 잔액"* 한 값만 넣었다. 그 상태에는 **풀 예약이 없어서**
     * `handleBetRejected` → `releaseReservation` 이 아무것도 하지 않고, B 의 가용액이 700 으로
     * 돌아오지 않는다. 그 함수는 증액하지 않으므로 0 에 머문다 — 이 티켓의 실패 ② 다.
     *
     * 그래서 {@link reserveHard} 로 총액과 잠금을 **같은 금액만큼 함께** 올린다
     * (`bet-confirm-reject.integration-spec.ts` 의 같은 이름 헬퍼와 같은 모양이다).
     * ⚠️ 위 `hardBalance` 리터럴은 그대로 두었지만 **뜻이 바뀌었다** — 이제 *"예약을 뺀
     * 가용액"* 이고, 총액은 `reserveHard` 가 얹은 뒤의 값이다.
     *
     * ## User B 의 `hardBalance` 700 이 온체인 0 과 어긋나는 것은 의도다
     *
     * 체인이 `INSUFFICIENT_BALANCE` 로 거절했다는 사실 자체가 *DB 미러가 체인과 어긋나
     * 있었다*는 뜻이다(정책 I7 이 깨진 상태). 그리고 릴레이어는 `reservedSoft > 0` 인 건을
     * 배치에 싣지 않으므로(`ledger.ts` 의 `consumeReservation` 주석), **B 가 체인까지 갔다는
     * 사실이 그 예약이 Hard 였음을 함의한다.** Soft 로 심으면 그 경로가 재현되지 않는다.
     */
    async function seedBatchRows(seed: BatchSeed): Promise<{
      userAId: bigint;
      userBId: bigint;
    }> {
      const uA = await prisma.user.create({
        data: {
          loginId: LOGIN_ID_BETTOR_A,
          passwordHash: 'dummy',
          walletAddress: userAWallet.address.toLowerCase(),
          nickname: '배치베터A',
          // 🔴 **예약을 뺀 가용액**이다. 아래 `reserveHard` 가 총액과 잠금을 함께 300 올려
          // `hardBalance` 10,000 · `hardReserved` 300 으로 만든다 — 총액이 온체인 민팅액
          // 10,000 과 맞고(정책 I7), 가용액은 이 값 그대로다.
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
          // 마찬가지로 가용액 0 이다 — 700 을 전부 예약에 넣었다. `reserveHard` 뒤에
          // `hardBalance` 700 · `hardReserved` 700 이 되고, 거절이 잠금을 풀면 700 이 뜬다.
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
          closesAt: seed.closesAt,
          metadataHash: METADATA_HASH,
          minBet: MIN_BET,
          maxBet: MAX_BET,
          status: 'OPEN',
          createdBy: uA.id,
          chainId: CHAIN_ID,
          txHash: seed.txHash,
          logIndex: seed.eventLogIndex,
          blockNumber: seed.blockNumber,
          options: {
            create: LABELS.map((label, idx) => ({
              optionIndex: idx,
              label,
              chainId: CHAIN_ID,
              txHash: seed.txHash,
              logIndex: idx,
              blockNumber: seed.blockNumber,
            })),
          },
        },
        select: { id: true },
      });

      const betA = await prisma.bet.create({
        data: {
          eventId: evRow.id,
          userId: uA.id,
          walletAddress: userAWallet.address.toLowerCase(),
          optionIndex: 0,
          amount: AMOUNT_A,
          nonce: NONCE_A,
          deadline: seed.deadline,
          signature: seed.signatureA,
          status: 'QUEUED',
        },
        select: { id: true },
      });
      await reserveHard(betA.id, uA.id, AMOUNT_A);

      const betB = await prisma.bet.create({
        data: {
          eventId: evRow.id,
          userId: uB.id,
          walletAddress: userBWallet.address.toLowerCase(),
          optionIndex: 1,
          amount: AMOUNT_B,
          nonce: NONCE_B,
          deadline: seed.deadline,
          signature: seed.signatureB,
          status: 'QUEUED',
        },
        select: { id: true },
      });
      await reserveHard(betB.id, uB.id, AMOUNT_B);

      return { userAId: uA.id, userBId: uB.id };
    }

    /**
     * 접수가 만들었을 예약 상태를 심는다.
     *
     * 총액과 잠금을 **같은 금액만큼 함께** 올린다. 그래야 가용액이 예약 전 그대로이고,
     * 거절이 잠금만 풀었을 때 정확히 그 금액만큼 는다.
     *
     * ```text
     * 가용 = (hardBalance + amount) − (hardReserved + amount) = 예약 전 가용액
     * ```
     */
    async function reserveHard(
      betId: bigint,
      owner: bigint,
      amount: bigint,
    ): Promise<void> {
      await prisma.bet.update({
        where: { id: betId },
        data: { reservedHard: amount },
      });
      await prisma.user.update({
        where: { id: owner },
        data: {
          hardBalance: { increment: amount },
          hardReserved: { increment: amount },
        },
      });
    }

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
      // 마감과 아래 서명 만료(`deadline`)가 같은 기준점을 쓴다. 낡은 머리를 그냥 읽으면
      // 놀고 있던 노드에서 둘 다 이미 지난 값이 된다 — `chainClockNow` 주석 참고.
      const now = BigInt(await chainClockNow());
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

      // 접수 API(S15P21A503-185)가 만들 서명과 마감을 먼저 만든다 — 시딩이 그 값을 받는다.
      const deadline = now + 1800n;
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

      // 실체인 좌표로 심는다. 목 비교 테스트가 **같은 함수**를 가짜 좌표로 부른다.
      const seeded = await seedBatchRows({
        closesAt: new Date(closesAt * 1000),
        deadline: new Date(Number(deadline) * 1000),
        signatureA: sigA,
        signatureB: sigB,
        txHash: receipt.hash,
        eventLogIndex,
        blockNumber: BigInt(receipt.blockNumber),
      });
      userAId = seeded.userAId;
      userBId = seeded.userBId;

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

    /**
     * 🔴 **묶음 ABI 를 잡는 유일한 그물이다** (S15P21A503-900).
     *
     * `PREVIEW_ODDS_MANY_ABI` 는 튜플 배열 표기(`(uint256,uint8)[]`)와 세 반환 배열의 이름·
     * 순서를 한꺼번에 선언한다. 어느 하나가 틀려도 **목 어댑터는 ABI 를 타지 않아 단위
     * 테스트가 전부 초록이고**, 배포에서만 디코딩이 깨진다. 그 증상이 조회 실패와 똑같은
     * `oddsBlockNumber: null` 이라 운영에서도 원인이 드러나지 않는다.
     *
     * 판정 본문이 단건과 같으므로(`_previewOdds` 공유) **단건과 값이 다르면 그 자체가 버그**다.
     * 그래서 지어낸 기댓값이 아니라 **단건 결과와 대조**한다 — 컨트랙트 수수료 산식이 바뀌어도
     * 이 비교는 계속 옳다.
     *
     * 질의를 **뒤섞어** 보낸다. 순서대로 보내면 인덱스가 밀려도 우연히 맞을 수 있다.
     */
    it('실제 컨트랙트의 previewOddsMany 가 단건과 같은 값을 질의 순서대로 준다', async () => {
      const adapter = new RpcChainAdapter(RPC_URL, CHAIN_ID);
      const eventId = BigInt(batchEventId);

      try {
        const blockNumber = await adapter.getLatestBlockNumber();

        // 풀이 있는 선택지 0, 빈 선택지 1, 없는 선택지 — 세 성질을 한 묶음에 섞는다.
        const queries = [
          { eventId, optionIndex: 1 },
          { eventId, optionIndex: LABELS.length },
          { eventId, optionIndex: 0 },
        ];

        const singles = [];
        for (const query of queries) {
          singles.push(
            await adapter.previewOdds(
              MARKET_ADDRESS,
              query.eventId,
              query.optionIndex,
              blockNumber,
            ),
          );
        }

        const batched = await adapter.previewOddsMany(
          MARKET_ADDRESS,
          queries,
          blockNumber,
        );

        expect(batched).toEqual(singles);
        // 값이 전부 산정 불가면 위 비교가 공허하게 통과한다. 하나는 실제 풀이어야 한다.
        expect(batched[2]).toEqual({
          available: true,
          netPool: 285n,
          optionPool: AMOUNT_A,
        });
      } finally {
        adapter.close();
      }
    }, 60_000);

    it('빈 질의는 체인에 묻지 않고 빈 배열로 답한다', async () => {
      const adapter = new RpcChainAdapter(RPC_URL, CHAIN_ID);

      try {
        await expect(
          adapter.previewOddsMany(MARKET_ADDRESS, [], 0n),
        ).resolves.toEqual([]);
      } finally {
        adapter.close();
      }
    }, 60_000);

    it('동일 시나리오를 목 어댑터(MockChainAdapter)로 돌리면 비즈니스 프로젝션이 일치한다 (완료 기준 ⑤)', async () => {
      await cleanUp(batchEventId);

      // 🔴 **실체인 쪽과 같은 함수로 심는다** (S15P21A503-585). 시딩이 두 벌이던 시절에는
      // 한쪽만 고쳐도 이 비교가 조용히 통과했다 — 양쪽이 나란히 틀려도 "같다" 는 성립한다.
      // 좌표·서명만 가짜로 바꾼다. 그 셋은 어차피 비교 대상이 아니다.
      const seeded = await seedBatchRows({
        closesAt: new Date(Date.now() + 3600_000),
        deadline: new Date(Date.now() + 1800_000),
        signatureA: '0xdummy',
        signatureB: '0xdummy',
        txHash: `0x${'7'.repeat(64)}`,
        eventLogIndex: 0,
        blockNumber: 1n,
      });
      const uA = { id: seeded.userAId };
      const uB = { id: seeded.userBId };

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
