import { Test } from '@nestjs/testing';
import { testConfigModule } from './fixtures/config';
import { expectInvariantsForAllUsers } from './fixtures/invariants';
import { RpcChainAdapter } from '../src/clients/chain/adapters/rpc-chain.adapter';
import { CHAIN_PORT } from '../src/clients/chain/chain.port';
import { ADMIN_TX_PORT } from '../src/clients/chain/admin-tx.port';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { ChargeRecoveryService } from '../src/modules/point-transactions/charge-recovery.service';

/**
 * 실 체인 원장·잔액 대사 검증 — 불변식 I7 (S15P21A503-371).
 *
 * ## 이 스펙이 답하는 질문
 *
 * I7 은 `hardBalance = balanceOf(지갑)` 이다. **목 체인 위에서는 아무것도 말해 주지
 * 않는다** — `MockChainAdapter.balanceOf` 가 우리가 넣어 둔 값을 돌려주기 때문이다.
 * 그래서 S15P21A503-363 이 §8-2 에 이렇게 적어 남겼다.
 *
 * > **I7(체인 대사) 미검증** — 공용 검사는 I1~I5 · I8 · I9 만 본다. I7 은 실제 체인
 * > `balanceOf` 가 필요해 **로컬 범위 밖**이다
 *
 * 그리고 371 의 완료 기준이 *"DB 원장과 체인 결과를 대사한다"* 다. **여기가 그 자리다.**
 *
 * ## 대사 루틴은 이미 있다 — 이 스펙은 그것이 실 체인에서 도는지 본다
 *
 * S15P21A503-359 가 `ChargeRecoveryService` §③ `reconcileBalances` 로 만들어 뒀다.
 * 정지 상태 게이트 · 후보 좁히기 · 조회 실패 격리 · 자동 교정 금지까지 들어 있다.
 * 지금까지 목 어댑터로만 돌았다.
 *
 * ## 🔴 개인키가 필요 없다
 *
 * `balanceOf` 는 **view 호출**이고, 어댑터 생성자가 키를 받지 않는다.
 *
 * ```ts
 * // rpc-chain.adapter.ts
 * constructor(rpcUrl: string, chainId: number, connection = DEFAULT_READ_RPC_OPTIONS)
 * ```
 *
 * 온체인 쓰기가 필요한 나머지 인수 항목(선지급 · 베팅 · 인출 …)은 결과 문서의
 * **담당자 실행 플레이북**으로 넘긴다.
 *
 * ## 실행 방법
 *
 * ```powershell
 * $env:CHAIN_E2E_RPC_URL="https://polygon-amoy-bor-rpc.publicnode.com"
 * $env:CHAIN_E2E_CHAIN_ID="80002"
 * # 🔴 재배포로 dev·prod 주소가 갈라졌다 (S15P21A503-704). 검증할 환경의 산출물에서
 * #    가져온다 — contracts/deployments/80002.dev.json 또는 80002.prod.json
 * $env:CHAIN_E2E_POINT_TOKEN_ADDRESS="<그 환경의 PointToken.address>"
 * pnpm --filter be exec jest --config ./test/jest-e2e.json test/amoy-reconcile
 * ```
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)도 필요하다
 */

const RPC_URL = process.env.CHAIN_E2E_RPC_URL ?? '';
const CHAIN_ID = Number(process.env.CHAIN_E2E_CHAIN_ID ?? '80002');
const TOKEN_ADDRESS = process.env.CHAIN_E2E_POINT_TOKEN_ADDRESS ?? '';

const READY = RPC_URL !== '' && TOKEN_ADDRESS !== '';
const maybe = READY ? describe : describe.skip;

/** 이 파일이 만들고 이 파일이 지우는 전용 계정 접두사. */
const LOGIN_PREFIX = 'e2e-amoy-reconcile-';

/**
 * 케이스마다 쓰는 지갑 주소.
 *
 * 🔴 **케이스마다 달라야 한다.** `users.walletAddress` 는 `@unique` 이고 DB 에
 * `users_walletAddress_lowercase` CHECK 가 걸려 있다 — 같은 주소를 재사용하면 판정이
 * 아니라 제약 위반으로 깨지고, 대문자를 섞으면 INSERT 자체가 거부된다.
 *
 * 넷 다 **체인 잔액이 0** 인 주소다. 아래 `beforeAll` 이 실제로 읽어 확인한다 —
 * 0 이라고 가정하지 않는다.
 */
const WALLETS = {
  match: `0x${'a1'.repeat(20)}`,
  mismatch: `0x${'b2'.repeat(20)}`,
  reserved: `0x${'c3'.repeat(20)}`,
  pendingCharge: `0x${'d4'.repeat(20)}`,
} as const;

/** 불일치 케이스가 DB 에만 들고 있을 금액. 체인은 0 이므로 diff 가 이 값이 된다 */
const PHANTOM = 1_000n;

maybe('실 체인 원장·잔액 대사 (통합)', () => {
  let prisma: PrismaService;
  let recovery: ChargeRecoveryService;
  let chain: RpcChainAdapter;

  /** 경고 로그를 세는 스파이. 집계만으로는 *"무엇에 대한 경고인가"* 를 못 본다 */
  let errorSpy: jest.SpyInstance;

  beforeAll(async () => {
    chain = new RpcChainAdapter(RPC_URL, CHAIN_ID, {
      timeoutMs: 15_000,
      maxAttempts: 2,
    });

    // 🔴 **전제를 읽어서 확인한다.** 네 주소의 체인 잔액이 0 이라는 것이 이 스펙의
    // 기준선이다. 누군가 그 주소로 토큰을 보내면 기준선이 무너지는데, 그때 조용히
    // 실패하면 원인을 찾는 데 오래 걸린다.
    const balances = await Promise.all(
      Object.values(WALLETS).map((w) => chain.balanceOf(TOKEN_ADDRESS, w)),
    );
    console.log(
      `[amoy-reconcile] rpc=${RPC_URL} chainId=${CHAIN_ID} token=${TOKEN_ADDRESS}\n` +
        Object.keys(WALLETS)
          .map((k, i) => `  ${k.padEnd(14)} balanceOf = ${balances[i]}`)
          .join('\n'),
    );
    for (const [i, b] of balances.entries()) {
      if (b !== 0n) {
        throw new Error(
          `기준선이 무너졌다 — ${Object.values(WALLETS)[i]} 의 잔액이 ${b} 다. ` +
            `이 스펙은 잔액 0 인 주소를 전제한다`,
        );
      }
    }
  }, 60_000);

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        testConfigModule({
          CHAIN_ID: String(CHAIN_ID),
          CHAIN_POINT_TOKEN_ADDRESS: TOKEN_ADDRESS,
        }),
      ],
      providers: [
        ChargeRecoveryService,
        PrismaService,
        { provide: CHAIN_PORT, useValue: chain },
        {
          // 🔴 **부르면 터지게 둔다.** 이 스펙은 대사만 보므로 관리자 전송 경로가
          // 닿으면 시드가 잘못된 것이다. 목으로 조용히 넘기면 그것을 못 본다.
          provide: ADMIN_TX_PORT,
          useValue: new Proxy(
            {},
            {
              get: (_t, prop) => {
                // 🔴 `then` 은 함수를 돌려주면 안 된다. Nest 가 provider 값을 `await`
                // 하는데, `then` 이 있으면 **thenable 로 보고 호출한다** — 그러면
                // 모듈 생성 자체가 이 오류로 실패해 진짜 원인이 가려진다.
                if (prop === 'then' || typeof prop === 'symbol') {
                  return undefined;
                }
                return () => {
                  throw new Error(
                    `대사 검증이 관리자 전송(${String(prop)})을 불렀다 — 시드가 잘못됐다`,
                  );
                };
              },
            },
          ),
        },
      ],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    recovery = moduleRef.get(ChargeRecoveryService);

    errorSpy = jest
      .spyOn(
        (recovery as unknown as { logger: { error: (m: string) => void } })
          .logger,
        'error',
      )
      .mockImplementation(() => undefined);

    await cleanUp();
  });

  // 셋업이 실패하면 아래 두 훅이 `undefined` 를 만진다. 그 TypeError 가 **진짜 원인을
  // 가려서** 리포트 맨 아래에 남으므로, 여기서는 조용히 넘기고 원인만 보이게 둔다.
  afterEach(async () => {
    errorSpy?.mockRestore();
    if (prisma !== undefined) await cleanUp();
  });

  afterAll(async () => {
    if (prisma !== undefined) await prisma.$disconnect();
  });

  /** 이 스펙이 만든 것만 지운다. */
  async function cleanUp(): Promise<void> {
    const users = await prisma.user.findMany({
      where: { loginId: { startsWith: LOGIN_PREFIX } },
      select: { id: true },
    });
    const ids = users.map((u) => u.id);
    if (ids.length > 0) {
      await prisma.pointTransaction.deleteMany({
        where: { userId: { in: ids } },
      });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
  }

  /**
   * 대사 후보 한 명을 만든다.
   *
   * @param key 지갑·계정을 가르는 이름
   * @param hardBalance DB 가 들고 있다고 주장할 Hard 잔액
   * @returns 만들어진 사용자 id
   */
  async function seedUser(
    key: keyof typeof WALLETS,
    hardBalance: bigint,
  ): Promise<bigint> {
    const user = await prisma.user.create({
      data: {
        loginId: `${LOGIN_PREFIX}${key}`,
        passwordHash: 'not-used-here',
        nickname: `e2e대사${key}`,
        walletAddress: WALLETS[key],
        address: '서울특별시 강남구 테헤란로 1',
        email: `e2e-371-${key}@example.com`,
        phone: `010-0371-${String(Object.keys(WALLETS).indexOf(key)).padStart(4, '0')}`,
        hardBalance,
      },
      select: { id: true },
    });
    return user.id;
  }

  /** 경고 로그 중 대사 불일치만 고른다. */
  function reconcileAlerts(): string[] {
    // `SpyInstance` 의 `mock.calls` 는 `any[][]` 라 그대로 인덱싱하면 lint 가 막는다.
    const calls = errorSpy.mock.calls as unknown as unknown[][];
    return calls
      .map((c) => String(c[0]))
      .filter((m) => m.includes('원장·체인 대사 불일치'));
  }

  it('A. 정지 상태에서 DB 와 체인이 같으면 대사하고 경고하지 않는다', async () => {
    const userId = await seedUser('match', 0n);

    const result = await recovery.runOnce();

    expect(result.reconciled).toBe(1);
    expect(reconcileAlerts()).toHaveLength(0);

    // 🔴 **대사했다는 표식이 남아야 한다.** 남지 않으면 매 틱 같은 사람을 다시 묻는다.
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { reconciledAt: true },
    });
    expect(after.reconciledAt).not.toBeNull();
  }, 60_000);

  it('B. 정지 상태에서 DB 가 체인과 다르면 경고를 남긴다 — 고치지는 않는다', async () => {
    const userId = await seedUser('mismatch', PHANTOM);

    const result = await recovery.runOnce();

    expect(result.reconciled).toBe(1);
    expect(result.alerts).toBe(1);

    const alerts = reconcileAlerts();
    expect(alerts).toHaveLength(1);
    // 진단에 필요한 세 값이 다 들어 있는지 — 로그만 남기는 설계라 이 문자열이 유일한 증거다.
    expect(alerts[0]).toContain(`hardBalance=${PHANTOM}`);
    expect(alerts[0]).toContain('balanceOf=0');
    expect(alerts[0]).toContain(`diff=${-PHANTOM}`);

    // 🔴 **자동으로 고치지 않는다** (359 의 결정). 원인을 모르는 채 체인에 맞추면
    // 인덱서가 놓친 이벤트가 나중에 도착해 두 번 반영된다.
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { hardBalance: true, reconciledAt: true },
    });
    expect(after.hardBalance).toBe(PHANTOM);
    expect(after.reconciledAt).not.toBeNull();
  }, 60_000);

  it('C. 예약이 남아 있으면 대사하지 않는다 — 진행 중은 어긋나는 것이 정상이다', async () => {
    const userId = await seedUser('reserved', PHANTOM);
    // 예약이 있다 = 전송했지만 아직 인덱싱되지 않은 베팅·인출이 있다.
    // I1·I2 를 지키려면 예약은 잔액 이하여야 하므로 PHANTOM 그대로 잠근다.
    await prisma.user.update({
      where: { id: userId },
      data: { hardReserved: PHANTOM },
    });

    const result = await recovery.runOnce();

    expect(result.reconciled).toBe(0);
    expect(reconcileAlerts()).toHaveLength(0);

    // 후보가 아니었으므로 표식도 남지 않는다.
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { reconciledAt: true },
    });
    expect(after.reconciledAt).toBeNull();
  }, 60_000);

  it('D. 미확정 충전이 있으면 대사하지 않는다 — 채굴됐는데 확정 전일 수 있다', async () => {
    const userId = await seedUser('pendingCharge', 0n);
    // 예약 두 칸은 0 이라 1차 질의는 통과한다. `isQuiescent` 가 여기서 막아야 한다.
    await prisma.pointTransaction.create({
      data: {
        userId,
        direction: 'CHARGE',
        status: 'PAID',
        amount: PHANTOM,
        softGranted: PHANTOM,
        paymentId: 'e2e-371-pending',
      },
    });
    await prisma.user.update({
      where: { id: userId },
      data: { softBalance: PHANTOM },
    });

    const result = await recovery.runOnce();

    expect(result.reconciled).toBe(0);
    expect(reconcileAlerts()).toHaveLength(0);

    const after = await prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { reconciledAt: true },
    });
    expect(after.reconciledAt).toBeNull();
  }, 60_000);

  it('E. 공용 불변식 그물이 실 체인 I7 까지 본다', async () => {
    await seedUser('match', 0n);

    // 🔴 이 호출이 이 티켓에서 새로 가능해진 것이다. 세 번째 인자가 없으면 I7 은
    // 검사되지 않는다 — 363 이 "로컬 범위 밖" 이라고 적은 그 상태다.
    await expectInvariantsForAllUsers(prisma, [`${LOGIN_PREFIX}match`], {
      port: chain,
      tokenAddress: TOKEN_ADDRESS,
    });
  }, 60_000);
});

// 건너뛴 이유를 보이게 남긴다 — 초록불만 보고 "검증됐다" 고 읽지 않게.
if (!READY) {
  console.log(
    '[amoy-reconcile] CHAIN_E2E_RPC_URL · CHAIN_E2E_POINT_TOKEN_ADDRESS 가 없어 ' +
      '실 체인 대사 검증을 건너뜁니다 (파일 머리말의 실행 방법 참고). 개인키는 필요 없습니다.',
  );
}
