import { Test } from '@nestjs/testing';
import { JsonRpcProvider } from 'ethers';
import { testConfigModule } from './fixtures/config';
import { expectInvariantsForAllUsers } from './fixtures/invariants';
import { RpcFinalityAdapter } from '../src/clients/chain/adapters/rpc-finality.adapter';
import { createRpcConnection } from '../src/clients/chain/adapters/rpc-connection';
import { FINALITY_PORT } from '../src/clients/chain/finality.port';
import { PrismaService } from '../src/common/prisma/prisma.service';
import {
  MintFinalityService,
  type MintFinalityResult,
} from '../src/indexer/mint-finality.service';

/**
 * 실 체인 최종 확정 판정 검증 (S15P21A503-369).
 *
 * ## 이 스펙이 답하는 질문
 *
 * 430 이 확정 판정을 `finalized` 블록 태그로 옮기고 509 가 인덱서 `safeHead` 까지 그
 * 태그에 묶었지만, **그 조합이 실 체인에서 측정된 적이 없다.** 430 결과 문서 §5 가 스스로
 * *"Amoy 공개 RPC 가 `finalized` 를 주는지 실측하지 않았다 — 🔴 미확인"* 이라고 적었다.
 * 368 의 Amoy 왕복은 2026-09-09 이고 430·509 는 그 뒤(09-10, 09-11)라, **그 왕복이 검증한
 * 것은 지금의 코드 경로가 아니다.**
 *
 * ## 🔴 개인키가 필요 없다
 *
 * 확정 판정의 입력은 좌표 셋(체인 · 블록 번호 · 블록 해시)뿐이다
 * (`mint-finality.service.ts` 의 `judge`). 그 좌표를 **실 체인에서 읽어 와** DB 에 시드하면
 * 온체인 쓰기 없이 실 체인의 판정을 그대로 받는다. 그래서 이 스펙은 `rpc-chain` 과 달리
 * `CHAIN_E2E_*_PRIVATE_KEY` 를 받지 않는다 — **URL 하나면 돈다.**
 *
 * 온체인 민팅은 368 이 이미 했다(`0x81136b25…02f9a18c`). 티켓도 *"기존 환경 설정·배포
 * 작업은 중복하지 않는다"* 라고 적는다.
 *
 * ## 실행 방법
 *
 * ```powershell
 * $env:CHAIN_E2E_RPC_URL="https://polygon-amoy-bor-rpc.publicnode.com"
 * $env:CHAIN_E2E_CHAIN_ID="80002"
 * pnpm --filter be exec jest --config ./test/jest-e2e.json test/amoy-finality
 * ```
 *
 * ## ⚠️ 확정 경계는 **시각에 따라 수만 블록씩 움직인다.** 그것이 이 스펙의 발견이다
 *
 * 2026-09-15 같은 노드(publicnode)에서 측정한 값이다.
 *
 * | 시각 (KST) | `latest` | `finalized` | 격차 |
 * |---|---|---|---|
 * | 09:20 | 47,610,938 | 47,575,299 | **35,639 블록 = 9.90시간** |
 * | 10:05 | 47,612,198 | 47,575,299 (그대로) | **36,652 블록 = 10.16시간** |
 * | 10:50 | 47,613,046 | 47,613,044 | **2 블록** |
 *
 * 태그가 **한 시간 넘게 같은 블록에 멈춰 있다가 한꺼번에 따라잡았다.** 상시 지연이 아니라
 * 체크포인트 정체이고, 정체 중에는 `safeHead` 도 함께 멈춘다.
 *
 * 그래서 아래 테스트는 **절대 블록 수도, 격차도 단정하지 않는다.** 경계를 그때그때 읽어
 * 그 위아래로 좌표를 잡는다. 어느 제공자에 어느 시각에 붙여도 같은 결론이 나와야 한다.
 *
 * ## 🔴 격차가 좁을 때의 경합을 스킵으로 덮지 않는다
 *
 * 격차가 2 블록이면 *"확정 전 블록"* 은 2초 뒤 확정된다. 시드하고 틱을 도는 사이에 그
 * 일이 일어나면 `PENDING` 이 `FINAL` 로 바뀐다.
 *
 * **그때 테스트를 건너뛰면 완료 기준 1번이 검증되지 않은 채 초록불이 된다.** 그래서
 * 대신 두 가지를 한다.
 *
 * 1. **창을 줄인다** — 좌표를 미리 비워 시드해 두고, 머리를 읽은 **직후 UPDATE 한 번**으로
 *    좌표를 채운 뒤 바로 틱을 돈다 ({@link seedPendingCharge} 의 `pointAtHead`).
 * 2. **져도 다시 한다** — 경합에 지면 상태를 되돌리고 새 머리로 재시도한다. 끝까지 지면
 *    **스킵이 아니라 실패**다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)도 필요하다
 */

const RPC_URL = process.env.CHAIN_E2E_RPC_URL ?? '';
const CHAIN_ID = Number(process.env.CHAIN_E2E_CHAIN_ID ?? '80002');

const READY = RPC_URL !== '';
const maybe = READY ? describe : describe.skip;

/** 이 파일이 만들고 이 파일이 지우는 전용 계정. 시드·다른 스펙과 겹치지 않게 둔다. */
const LOGIN_ID = 'e2e-amoy-finality-user';
const WALLET = `0x${'f'.repeat(40)}`;

const AMOUNT = 10_000n;

/** 관측 원장에 적을 토큰 주소. 판정은 주소를 보지 않으므로 좌표만 맞으면 된다. */
const TOKEN_ADDRESS = `0x${'e'.repeat(40)}`;

/** 경합에 질 수 있는 검증의 재시도 상한. 한 번이 약 1초다 */
const RACE_ATTEMPTS = 5;

/** 블록 하나의 좌표 */
interface BlockRef {
  number: bigint;
  hash: string;
}

/** 한 시점에 함께 읽은 체인 머리와 확정 경계 */
interface Head {
  latest: BlockRef;
  /** `finalized` 태그를 주지 않으면 null */
  finalized: BlockRef | null;
  /** `latest − finalized`. 태그가 없으면 null */
  gap: bigint | null;
}

maybe('실 체인 최종 확정 판정 (통합)', () => {
  let prisma: PrismaService;
  let mintFinality: MintFinalityService;
  let adapter: RpcFinalityAdapter;
  let provider: JsonRpcProvider;
  let userId: bigint;

  /**
   * 체인 머리와 확정 경계를 **한 번의 왕복으로 함께** 읽는다.
   *
   * 둘을 따로 읽으면 그 사이에 경계가 전진해 *"머리가 경계보다 아래"* 라는 모순된 쌍을
   * 얻는다. 격차가 2 블록까지 좁아지는 노드에서 실제로 일어난다.
   *
   * @returns 같은 시점의 머리 · 경계 · 격차
   */
  async function readHead(): Promise<Head> {
    const [latest, finalized] = await Promise.all([
      provider.getBlock('latest'),
      provider.getBlock('finalized').catch(() => null),
    ]);

    if (latest === null || latest.hash === null) {
      throw new Error(`노드가 latest 블록을 주지 않는다 — ${RPC_URL}`);
    }

    const finalizedRef =
      finalized !== null && finalized.hash !== null
        ? { number: BigInt(finalized.number), hash: finalized.hash }
        : null;

    return {
      latest: { number: BigInt(latest.number), hash: latest.hash },
      finalized: finalizedRef,
      gap:
        finalizedRef === null
          ? null
          : BigInt(latest.number) - finalizedRef.number,
    };
  }

  beforeAll(async () => {
    provider = new JsonRpcProvider(
      createRpcConnection(RPC_URL, { timeoutMs: 15_000, maxAttempts: 2 }),
      CHAIN_ID,
      { staticNetwork: true },
    );

    const head = await readHead();

    // 🔴 관측값을 반드시 남긴다. 완료 기준이 *"사용 RPC 와 판정 근거를 기록한다"* 이고,
    // 초록불만으로는 **어느 규모의 격차에서 통과했는지**를 알 수 없다.
    console.log(
      `[amoy-finality] rpc=${RPC_URL} chainId=${CHAIN_ID}\n` +
        `  latest    #${head.latest.number} ${head.latest.hash}\n` +
        `  finalized ${
          head.finalized === null
            ? '(태그 미지원 또는 조회 실패)'
            : `#${head.finalized.number} ${head.finalized.hash}`
        }\n` +
        `  gap       ${head.gap === null ? '-' : `${head.gap} 블록`}`,
    );
  }, 60_000);

  afterAll(async () => {
    // 열린 소켓·커넥션을 남기면 jest 가 종료되지 않는다.
    provider.destroy();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    const moduleRef = await Test.createTestingModule({
      // 🔴 `CHAIN_ID` 를 덮는다. `MintFinalityService` 가 이 값으로 후보를 거르므로
      // (`where: { chainId }`), 기본 31337 이면 아래 시드한 줄이 후보에 들지 않는다.
      // 424 의 `ignoreEnvFile` 덕분에 `be/.env` 는 애초에 새어 들어오지 않는다.
      imports: [testConfigModule({ CHAIN_ID: String(CHAIN_ID) })],
      providers: [
        MintFinalityService,
        PrismaService,
        {
          // 🔴 provider 는 재사용하고 **어댑터만 새로 만든다.** 어댑터가 `finalized` 지원
          // 판정을 인스턴스에 캐시하므로(`finalizedSupported`) 테스트마다 새 인스턴스라야
          // 앞 테스트가 굳힌 판정이 넘어오지 않는다. provider 까지 새로 만들면 소켓이
          // 테스트 수만큼 쌓인다.
          provide: FINALITY_PORT,
          useFactory: () => new RpcFinalityAdapter(provider, CHAIN_ID, 5, 500),
        },
      ],
    }).compile();

    prisma = moduleRef.get(PrismaService);
    mintFinality = moduleRef.get(MintFinalityService);
    adapter = moduleRef.get(FINALITY_PORT);

    await resetUser();
  });

  /**
   * 🔴 **회계 불변식 그물** (S15P21A503-461). 정리보다 **위**에 둔다 — 아래 두면 행이
   * 지워진 뒤에 돌아 아무것도 검사하지 않는다.
   */
  afterEach(async () => {
    await expectInvariantsForAllUsers(prisma, [LOGIN_ID]);
    await cleanUp();
  });

  /**
   * 이 스펙이 만든 것만 지운다. 다른 스펙의 줄은 `chainId` 가 달라 애초에 섞이지 않는다.
   */
  async function cleanUp(): Promise<void> {
    await prisma.pointTransaction.deleteMany({ where: { chainId: CHAIN_ID } });
    await prisma.chainEvent.deleteMany({ where: { chainId: CHAIN_ID } });
    await prisma.user.deleteMany({ where: { loginId: LOGIN_ID } });
  }

  /**
   * 정리하고 계정을 새로 만든다. 재시도가 잔액을 물려받지 않게 하는 것이 목적이다.
   */
  async function resetUser(): Promise<void> {
    await cleanUp();

    const user = await prisma.user.create({
      data: {
        loginId: LOGIN_ID,
        passwordHash: 'not-used-here',
        nickname: 'e2e확정유저',
        walletAddress: WALLET,
        address: '서울특별시 강남구 테헤란로 1',
        email: 'e2e-369@example.com',
        phone: '010-0000-0369',
        // 🔴 Soft 는 0 에서 시작한다. 선지급분은 `seedPendingCharge` 가 줄을 만들면서
        // 함께 올린다 — I3(`softBalance = Σ CHARGE.softGranted`)를 시드 단계에서 깨면
        // `afterEach` 의 불변식 그물이 **판정 결과와 무관하게** 빨간불을 낸다.
      },
      select: { id: true },
    });
    userId = user.id;
  }

  /**
   * 대기 중인 충전 줄 하나를 관측 원장과 함께 시드한다.
   *
   * 온체인 쓰기 없이 *"그 블록에서 민팅을 봤다"* 는 상태를 만드는 것이 전부다. 판정이
   * 읽는 것은 `chain_events` 의 `blockNumber`·`blockHash` 뿐이다.
   *
   * @param seq 한 테스트에서 둘 이상을 시드할 때 좌표를 갈라 주는 순번
   * @returns 만들어진 충전 줄의 id 와, 관측 좌표를 나중에 채우는 함수
   */
  async function seedPendingCharge(
    seq = 0,
  ): Promise<{ chargeId: bigint; pointAt: (ref: BlockRef) => Promise<void> }> {
    const txHash = `0x${seq.toString(16).padStart(64, '0')}`;

    const event = await prisma.chainEvent.create({
      data: {
        chainId: CHAIN_ID,
        // 좌표는 뒤에서 채운다. 0 은 어떤 실 블록과도 겹치지 않는다.
        blockNumber: 0n,
        blockHash: `0x${'0'.repeat(64)}`,
        txHash,
        logIndex: 0,
        address: TOKEN_ADDRESS,
        eventName: 'Transfer',
        args: { to: WALLET, value: AMOUNT.toString() },
      },
      select: { id: true },
    });

    const charge = await prisma.pointTransaction.create({
      data: {
        userId,
        direction: 'CHARGE',
        status: 'PAID',
        amount: AMOUNT,
        softGranted: AMOUNT,
        paymentId: `e2e-369-${seq}`,
        chainId: CHAIN_ID,
        txHash,
        logIndex: 0,
      },
      select: { id: true },
    });

    // 선지급된 Soft 를 같은 만큼 올린다 (I3).
    await prisma.user.update({
      where: { id: userId },
      data: { softBalance: { increment: AMOUNT } },
    });

    return {
      chargeId: charge.id,
      // 🔴 **경합 창이 이 한 문장이다.** 머리를 읽은 직후 이것만 돌리고 바로 틱을 돈다.
      pointAt: async (ref: BlockRef) => {
        await prisma.chainEvent.update({
          where: { id: event.id },
          data: { blockNumber: ref.number, blockHash: ref.hash },
        });
      },
    };
  }

  /**
   * 사용자의 잔액 두 칸을 읽는다.
   *
   * @returns Soft · Hard 총액
   */
  async function balances(): Promise<{
    softBalance: bigint;
    hardBalance: bigint;
  }> {
    return prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { softBalance: true, hardBalance: true },
    });
  }

  /**
   * 경합에 질 수 있는 검증을 이긴 판정이 나올 때까지 되풀이한다.
   *
   * 🔴 **끝까지 지면 스킵이 아니라 실패다.** 완료 기준이 걸린 검증을 조용히 건너뛰면
   * 초록불이 *"확인했다"* 로 읽힌다.
   *
   * @param label 실패 메시지에 넣을 이름
   * @param attempt 한 번의 시도. 이겼으면 true 를 돌려준다
   */
  async function untilWon(
    label: string,
    attempt: (head: Head) => Promise<{ won: boolean; note: string }>,
  ): Promise<void> {
    const notes: string[] = [];

    for (let i = 0; i < RACE_ATTEMPTS; i += 1) {
      await resetUser();
      const head = await readHead();
      const { won, note } = await attempt(head);
      notes.push(`#${i + 1} gap=${head.gap ?? '-'} ${note}`);
      if (won) return;
    }

    throw new Error(
      `${label}: ${RACE_ATTEMPTS}번 모두 경합에 졌다 — ${notes.join(' | ')}`,
    );
  }

  describe('A. 노드가 확정 경계를 어떻게 주는가', () => {
    it('finalized 태그 지원 여부와 그때의 블록 번호를 기록한다', async () => {
      const result = await adapter.getFinalizedHead(CHAIN_ID);

      // 🔴 **어느 쪽이든 통과다.** 이 테스트는 판정이 아니라 관측이다 — 지원 여부를
      // 단정하면 제공자를 바꾼 순간 빨간불이 뜨고, 그것은 코드 회귀가 아니다.
      expect(['FINALIZED', 'UNSUPPORTED']).toContain(result.kind);

      if (result.kind === 'FINALIZED') {
        expect(result.blockNumber).toBeGreaterThan(0n);
        // 확정 경계는 체인 머리를 넘을 수 없다. 사이에 블록이 더 쌓일 수 있으므로
        // 비교 대상은 **나중에 읽은** 머리다.
        const after = await readHead();
        expect(result.blockNumber).toBeLessThanOrEqual(after.latest.number);
        console.log(
          `[amoy-finality] A: kind=FINALIZED #${result.blockNumber} ` +
            `(그 시점 gap=${after.gap ?? '-'})`,
        );
      } else {
        console.log(
          '[amoy-finality] A: kind=UNSUPPORTED — 확인 수 폴백 경로다',
        );
      }
    }, 60_000);
  });

  describe('B~F. 판정 규칙이 실 체인에서 어떻게 나오는가', () => {
    it('확정 경계 위의 블록은 PENDING 이다 — 아직 Hard 로 올리지 않는다', async () => {
      await untilWon('확정 경계 위 블록의 PENDING 판정', async (head) => {
        if (head.gap !== null && head.gap <= 0n) {
          return { won: false, note: '격차 0 — 확정 전 블록이 없다' };
        }

        const verdict = await adapter.check(
          CHAIN_ID,
          head.latest.number,
          head.latest.hash,
        );

        if (verdict === 'PENDING') {
          expect(verdict).toBe('PENDING');
          return { won: true, note: `#${head.latest.number} -> PENDING` };
        }
        return { won: false, note: `#${head.latest.number} -> ${verdict}` };
      });
    }, 120_000);

    it('확정 경계 이하의 블록은 FINAL 이다', async () => {
      const head = await readHead();
      if (head.finalized === null) {
        console.log('[amoy-finality] 태그 미지원 노드라 C 를 건너뛴다');
        return;
      }

      // 경계는 **올라가기만** 하므로, 지금 경계 이하인 블록은 판정이 도는 사이에도
      // 계속 경계 이하다. B 와 달리 경합이 없다.
      const verdict = await adapter.check(
        CHAIN_ID,
        head.finalized.number,
        head.finalized.hash,
      );

      expect(verdict).toBe('FINAL');
    }, 60_000);

    it('해시가 다르면 경계와 무관하게 REORGED 다', async () => {
      const head = await readHead();
      const ref = head.finalized ?? head.latest;

      const verdict = await adapter.check(
        CHAIN_ID,
        ref.number,
        `0x${'9'.repeat(64)}`,
      );

      expect(verdict).toBe('REORGED');
    }, 60_000);

    it('다른 체인의 관측값은 UNKNOWN 이다', async () => {
      const head = await readHead();
      const ref = head.finalized ?? head.latest;

      const verdict = await adapter.check(CHAIN_ID + 1, ref.number, ref.hash);

      expect(verdict).toBe('UNKNOWN');
    }, 60_000);

    it('노드에 닿지 못하면 UNKNOWN 이다 — 확정으로 넘어가지 않는다', async () => {
      // 🔴 **별도 어댑터다.** 지원 판정이 인스턴스에 캐시되므로(`finalizedSupported`)
      // 위 어댑터를 재사용하면 굳은 판정이 이 경로를 가린다.
      const deadProvider = new JsonRpcProvider(
        createRpcConnection('http://127.0.0.1:1/', {
          timeoutMs: 2_000,
          maxAttempts: 1,
        }),
        CHAIN_ID,
        { staticNetwork: true },
      );
      const dead = new RpcFinalityAdapter(deadProvider, CHAIN_ID, 5, 500);

      try {
        const head = await readHead();
        const ref = head.finalized ?? head.latest;

        await expect(dead.check(CHAIN_ID, ref.number, ref.hash)).resolves.toBe(
          'UNKNOWN',
        );
        await expect(dead.getFinalizedHead(CHAIN_ID)).resolves.toEqual({
          kind: 'UNKNOWN',
        });
        await expect(dead.getReorgWatchFloor(CHAIN_ID)).resolves.toBeNull();
      } finally {
        deadProvider.destroy();
      }
    }, 60_000);
  });

  describe('G·H. Soft→Hard 전환이 확정에만 일어나는가', () => {
    it('확정 전에는 전환하지 않는다 — PAID 와 Soft 가 그대로다', async () => {
      let result: MintFinalityResult | null = null;
      let chargeId = 0n;

      await untilWon('확정 전 Hard 전환 차단', async (head) => {
        if (head.gap !== null && head.gap <= 0n) {
          return { won: false, note: '격차 0 — 확정 전 블록이 없다' };
        }

        const seeded = await seedPendingCharge();
        await seeded.pointAt(head.latest);
        const ticked = await mintFinality.tick();

        if (ticked.pending === 1) {
          result = ticked;
          chargeId = seeded.chargeId;
          return { won: true, note: `#${head.latest.number} -> pending` };
        }
        return {
          won: false,
          note:
            `#${head.latest.number} -> confirmed=${ticked.confirmed} ` +
            `pending=${ticked.pending}`,
        };
      });

      const ticked = result as MintFinalityResult | null;
      expect(ticked).not.toBeNull();
      expect(ticked?.scanned).toBe(1);
      expect(ticked?.confirmed).toBe(0);

      const charge = await prisma.pointTransaction.findUniqueOrThrow({
        where: { id: chargeId },
        select: { status: true, softGranted: true },
      });
      expect(charge.status).toBe('PAID');
      expect(charge.softGranted).toBe(AMOUNT);

      const after = await balances();
      expect(after.hardBalance).toBe(0n);
      expect(after.softBalance).toBe(AMOUNT);
    }, 180_000);

    it('확정된 뒤에는 전환하고, 다시 돌려도 한 번만 전환한다', async () => {
      const head = await readHead();
      if (head.finalized === null) {
        console.log('[amoy-finality] 태그 미지원 노드라 G 를 건너뛴다');
        return;
      }

      const seeded = await seedPendingCharge();
      await seeded.pointAt(head.finalized);

      const first = await mintFinality.tick();
      expect(first.confirmed).toBe(1);

      const afterFirst = await balances();
      expect(afterFirst.hardBalance).toBe(AMOUNT);
      expect(afterFirst.softBalance).toBe(0n);

      const charge = await prisma.pointTransaction.findUniqueOrThrow({
        where: { id: seeded.chargeId },
        select: { status: true, softGranted: true },
      });
      expect(charge.status).toBe('COMPLETED');
      expect(charge.softGranted).toBe(0n);

      // 🔴 두 번째 틱이 **후보로도 집지 않아야** 한다. 상태가 COMPLETED 라 `where` 에
      // 걸리지 않는다 — 조건부 갱신(`complete` 의 `status: PAID`)은 그 뒤의 이중 안전망이다.
      const second = await mintFinality.tick();
      expect(second.scanned).toBe(0);
      expect(second.confirmed).toBe(0);

      const afterSecond = await balances();
      expect(afterSecond.hardBalance).toBe(AMOUNT);
      expect(afterSecond.softBalance).toBe(0n);
    }, 120_000);

    it('틱이 겹쳐도 한 번만 전환한다 — 조건부 갱신이 막는다', async () => {
      const head = await readHead();
      if (head.finalized === null) {
        console.log('[amoy-finality] 태그 미지원 노드라 겹침 검증을 건너뛴다');
        return;
      }

      const seeded = await seedPendingCharge();
      await seeded.pointAt(head.finalized);

      // 🔴 **위 G 로는 이 경로를 못 본다.** 두 번째 틱이 순차로 돌면 그 줄은 이미
      // `COMPLETED` 라 `findMany` 후보에서 빠진다 — `complete()` 의
      // `where: { status: PAID }` 까지 도달하지 않는다.
      //
      // 겹쳐 돌려야 **둘 다 PAID 를 보고 후보로 집은 뒤** 조건부 갱신에서 갈린다.
      // 스케줄러의 `isRunning` 이 평소에는 막지만, 재시작 직후나 인스턴스가 둘일 때
      // 실제로 생기는 상황이고 358 이 기대는 안전망이 여기다.
      const [a, b] = await Promise.all([
        mintFinality.tick(),
        mintFinality.tick(),
      ]);

      // 어느 쪽이 이겼는지는 정하지 않는다. **합이 1** 이면 된다.
      expect(a.confirmed + b.confirmed).toBe(1);

      const after = await balances();
      expect(after.hardBalance).toBe(AMOUNT);
      expect(after.softBalance).toBe(0n);

      const charge = await prisma.pointTransaction.findUniqueOrThrow({
        where: { id: seeded.chargeId },
        select: { status: true, softGranted: true },
      });
      expect(charge.status).toBe('COMPLETED');
      expect(charge.softGranted).toBe(0n);
    }, 120_000);

    it('확정 줄과 미확정 줄이 섞여 있어도 확정된 것만 전환한다', async () => {
      let finalId = 0n;
      let pendingId = 0n;

      await untilWon('확정·미확정 혼합 판정', async (head) => {
        if (head.finalized === null) {
          return { won: false, note: '태그 미지원' };
        }
        if (head.gap !== null && head.gap <= 0n) {
          return { won: false, note: '격차 0 — 확정 전 블록이 없다' };
        }

        const confirmed = await seedPendingCharge(0);
        const pending = await seedPendingCharge(1);
        await confirmed.pointAt(head.finalized);
        await pending.pointAt(head.latest);

        const ticked = await mintFinality.tick();

        if (ticked.confirmed === 1 && ticked.pending === 1) {
          finalId = confirmed.chargeId;
          pendingId = pending.chargeId;
          return { won: true, note: 'confirmed=1 pending=1' };
        }
        return {
          won: false,
          note: `confirmed=${ticked.confirmed} pending=${ticked.pending}`,
        };
      });

      const rows = await prisma.pointTransaction.findMany({
        where: { id: { in: [finalId, pendingId] } },
        select: { id: true, status: true },
      });
      const byId = new Map(rows.map((r) => [r.id, r.status]));
      expect(byId.get(finalId)).toBe('COMPLETED');
      expect(byId.get(pendingId)).toBe('PAID');

      // 확정된 한 줄만큼만 늘었다.
      const after = await balances();
      expect(after.hardBalance).toBe(AMOUNT);
      expect(after.softBalance).toBe(AMOUNT);
    }, 180_000);
  });
});

// 건너뛴 이유를 보이게 남긴다 — 초록불만 보고 "검증됐다" 고 읽지 않게.
if (!READY) {
  console.log(
    '[amoy-finality] CHAIN_E2E_RPC_URL 이 없어 실 체인 확정 판정 검증을 건너뜁니다 ' +
      '(파일 머리말의 실행 방법 참고). 개인키는 필요 없습니다.',
  );
}
