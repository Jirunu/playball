import type { ConfigService } from '@nestjs/config';
import {
  AdminTxError,
  type AdminTxFailure,
  type AdminTxPort,
  type SentTx,
  type SignedTx,
} from '../../clients/chain/admin-tx.port';
import type { Env } from '../../common/config/env.schema';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ChargeMintWorker } from './charge-mint.worker';

/**
 * 충전 민팅 전송 처리기 (S15P21A503-357).
 *
 * ## 이 스펙이 지키는 것은 **순서**다
 *
 * 티켓의 완료 기준은 전부 *"어느 시점에 무엇이 DB 에 있었나"* 로 환원된다. 그래서 목이
 * `signMint` · `broadcast` · `update` 를 **불린 순서대로** 기록하고, 스펙은 그 순서를
 * 단정한다. 실 DB 로는 오히려 관찰하기 어려운 것들이다 — 컬럼·인덱스·실제 경과 시간은
 * `be/test/charge-mint.integration-spec.ts` 가 본다.
 */

const WALLET = `0x${'1c'.repeat(20)}`;
const TX_HASH = `0x${'a'.repeat(64)}`;
const RAW_TX = `0x02${'b'.repeat(64)}`;

/** 목이 관찰한 한 걸음. 순서 단정에 쓴다. */
type Step =
  | { step: 'signMint'; to: string; amount: bigint }
  | { step: 'broadcast'; rawTx: string }
  | { step: 'update'; id: bigint; data: Record<string, unknown> };

/**
 * 전송 포트의 테스트 더블.
 *
 * `MockAdminTxAdapter` 를 가져다 쓰지 않는다 — `.dependency-cruiser.cjs` 의
 * `ports-only-no-adapter-import` 가 `modules/` 에서 어댑터 구현체를 import 하는 것을 막는다.
 */
class FakeAdminTx implements AdminTxPort {
  /** 서명·브로드캐스트를 한 목록에 기록한다. 둘의 **순서**가 이 티켓의 본체다 */
  constructor(private readonly steps: Step[]) {}

  private signFailure: AdminTxFailure | null = null;
  private broadcastFailure: AdminTxFailure | null = null;
  private nonce = 0;

  failNextSign(failure: AdminTxFailure): void {
    this.signFailure = failure;
  }

  /** 이후 모든 브로드캐스트를 실패시킨다. 한 번만이 아니다 — 차단 전파를 봐야 한다 */
  failBroadcast(failure: AdminTxFailure): void {
    this.broadcastFailure = failure;
  }

  signMint(to: string, amount: bigint): Promise<SignedTx> {
    this.steps.push({ step: 'signMint', to, amount });

    const failure = this.signFailure;
    this.signFailure = null;
    if (failure !== null) return Promise.reject(new AdminTxError(failure));

    const nonce = this.nonce++;
    return Promise.resolve({
      chainId: 31337,
      txHash: `${TX_HASH.slice(0, 64)}${nonce.toString().padStart(2, '0')}`,
      nonce,
      rawTx: `${RAW_TX.slice(0, 64)}${nonce.toString().padStart(2, '0')}`,
    });
  }

  broadcast(rawTx: string): Promise<void> {
    this.steps.push({ step: 'broadcast', rawTx });

    return this.broadcastFailure === null
      ? Promise.resolve()
      : Promise.reject(new AdminTxError(this.broadcastFailure));
  }

  /** 이 스펙은 복구 판별을 돌리지 않는다. 포트를 만족시키기 위한 최소 구현이다. */
  getMintReceipt(): Promise<null> {
    return Promise.resolve(null);
  }

  createEvent(): Promise<SentTx> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  settle(): Promise<SentTx> {
    throw new Error('이 스펙은 부르지 않는다');
  }

  cancel(): Promise<SentTx> {
    throw new Error('이 스펙은 부르지 않는다');
  }
}

/** 최초 전송 후보 한 줄 (아직 서명 안 함). */
function unsigned(id: bigint, amount = 10_000n) {
  return { id, amount, user: { walletAddress: WALLET } };
}

/** 재브로드캐스트 후보 한 줄 (서명은 됐고 갔는지 모른다). */
function signedRow(id: bigint, nonce = 0) {
  return {
    id,
    mintRawTx: `${RAW_TX.slice(0, 64)}${String(nonce)}`,
    mintNonce: nonce,
  };
}

type Mocks = {
  worker: ChargeMintWorker;
  adminTx: FakeAdminTx;
  steps: Step[];
  findMany: jest.Mock;
  update: jest.Mock;
  executeRaw: jest.Mock;
  notificationCreateMany: jest.Mock;
};

function createWorker(remintAfterMinutes = 30, maxAttempts = 3): Mocks {
  const steps: Step[] = [];

  // 후보 조회가 두 번 불린다 — 1차(재브로드캐스트) · 2차(최초 전송). `where` 로 갈라
  // 각 통과가 자기 후보만 받게 한다. 그래야 한 스펙이 한 통과만 볼 수 있다.
  const findMany = jest.fn(
    (args: { where: { mintRawTx: unknown } }): Promise<unknown[]> =>
      Promise.resolve(args.where.mintRawTx === null ? [] : []),
  );

  const update = jest.fn((args: { where: { id: bigint }; data: unknown }) => {
    steps.push({
      step: 'update',
      id: args.where.id,
      data: args.data as Record<string, unknown>,
    });
    return Promise.resolve({ id: args.where.id, userId: 7n });
  });

  const executeRaw = jest.fn().mockResolvedValue(1);

  // S15P21A503-872 — 알림 적재. **목이어야 하는 이유는 "안 불렀다" 를 단정하기 위해서다.**
  // 결과 불명 경로는 `PAID` 로 남아 다음 틱이 다시 보내는 정상 동작이라, 거기에 알림이
  // 새면 성공할 충전에 실패 알림이 간다. 그것은 호출 유무로만 관찰된다.
  const notificationCreateMany = jest.fn().mockResolvedValue({ count: 1 });

  const prisma = {
    pointTransaction: { findMany, update },
    notification: { createMany: notificationCreateMany },
    // `clawbackSoft` 가 회수 뒤 초과분을 확인할 때 읽는다. 예약이 없는 상태를 기본으로 둔다.
    user: {
      findUniqueOrThrow: jest
        .fn()
        .mockResolvedValue({ softBalance: 0n, softReserved: 0n }),
    },
    bet: { findFirst: jest.fn().mockResolvedValue(null), update: jest.fn() },
    $executeRaw: executeRaw,
    // 실제 트랜잭션 경계는 실 DB 스펙이 본다. 여기서는 같은 클라이언트로 콜백을 실행한다.
    $transaction: (run: (tx: unknown) => unknown) => run(prisma),
  } as unknown as PrismaService;

  const adminTx = new FakeAdminTx(steps);

  const config = {
    get: (key: string) => {
      if (key === 'CHARGE_REMINT_AFTER_MINUTES') return remintAfterMinutes;
      if (key === 'CHARGE_REMINT_MAX_ATTEMPTS') return maxAttempts;
      return undefined;
    },
  } as unknown as ConfigService<Env, true>;

  return {
    worker: new ChargeMintWorker(prisma, adminTx, config),
    adminTx,
    steps,
    findMany,
    update,
    executeRaw,
    notificationCreateMany,
  };
}

/** 1차 통과(재브로드캐스트 후보)에만 줄을 준다. */
function onlySigned(findMany: jest.Mock, rows: unknown[]): void {
  findMany.mockImplementation((args: { where: { mintRawTx: unknown } }) =>
    Promise.resolve(args.where.mintRawTx === null ? [] : rows),
  );
}

/** 2차 통과(최초 전송 후보)에만 줄을 준다. */
function onlyUnsigned(findMany: jest.Mock, rows: unknown[]): void {
  findMany.mockImplementation((args: { where: { mintRawTx: unknown } }) =>
    Promise.resolve(args.where.mintRawTx === null ? rows : []),
  );
}

/** 목이 받은 `findMany` 호출 중 최초 전송 후보를 찾는 쪽. */
function unsignedQuery(findMany: jest.Mock): {
  where: Record<string, unknown>;
} {
  const calls = findMany.mock.calls as [{ where: Record<string, unknown> }][];
  const found = calls.find((call) => call[0].where.mintRawTx === null);
  if (found === undefined) throw new Error('최초 전송 후보 조회가 없었다');
  return found[0];
}

describe('ChargeMintWorker — 브로드캐스트 전에 식별자를 저장한다', () => {
  // 🔴 완료 기준 "전송 직후 DB 실패에도 중복 민팅 방지" 가 이 순서 하나로 성립한다.
  it('서명 → UPDATE → 브로드캐스트 순으로 진행한다', async () => {
    const { worker, steps, findMany } = createWorker();
    onlyUnsigned(findMany, [unsigned(1n)]);

    await worker.runOnce();

    expect(steps.map((s) => s.step)).toEqual([
      'signMint',
      'update',
      'broadcast',
    ]);
  });

  it('식별 정보 네 칸을 한 UPDATE 로 넣는다', async () => {
    const { worker, steps, findMany } = createWorker();
    onlyUnsigned(findMany, [unsigned(1n)]);

    await worker.runOnce();

    const persisted = steps.find((s) => s.step === 'update');
    // 갈라지면 "해시는 있는데 서명본이 없는" 줄이 생긴다 — 재브로드캐스트할 바이트가 없어
    // 영원히 전송되지 않고, 확정 판정은 오지 않을 로그를 기다린다.
    expect(persisted).toEqual({
      step: 'update',
      id: 1n,
      data: {
        chainId: 31337,
        txHash: `${TX_HASH.slice(0, 64)}00`,
        mintNonce: 0,
        mintRawTx: `${RAW_TX.slice(0, 64)}00`,
        // 최초 전송도 한 번의 시도다 (S15P21A503-359). 같은 UPDATE 에 함께 들어간다.
        mintAttempts: 1,
      },
    });
  });

  // 🔴 W2 — 이전에는 이 창에서 이중 민팅이 났다. 브로드캐스트가 먼저였기 때문이다.
  it('식별자 저장이 실패하면 브로드캐스트하지 않는다', async () => {
    const { worker, steps, findMany, update } = createWorker();
    onlyUnsigned(findMany, [unsigned(1n)]);
    update.mockRejectedValue(new Error('DB 커넥션 끊김'));

    const result = await worker.runOnce();

    // 서명은 했지만 체인에는 아무것도 가지 않았다 — 유실이 아니고, 다음 틱이 다시 서명한다.
    expect(steps.map((s) => s.step)).toEqual(['signMint']);
    expect(result.sent).toBe(0);
    expect(result.blocked).toBe(true);
  });

  it('보낸 뒤에는 그 줄을 다시 서명하지 않는다 — 후보 조건이 mintRawTx NULL 이다', async () => {
    const { worker, findMany } = createWorker();
    onlyUnsigned(findMany, [unsigned(1n)]);

    await worker.runOnce();

    // 이 조건이 넓어지면(예: txHash NULL) 저장 성공 후 브로드캐스트만 실패한 줄이
    // 다시 서명 대상이 되어 논스가 둘 배정된다.
    expect(unsignedQuery(findMany).where).toMatchObject({
      direction: 'CHARGE',
      status: 'PAID',
      mintRawTx: null,
    });
  });

  // 🔴 이관 경계 방어 — S15P21A503-356 은 브로드캐스트 **후에** chainId·txHash 만 적었고
  // `mintRawTx` 칸은 없었다. 그런 줄을 `mintRawTx` NULL 만 보고 집으면 이미 나간 민팅을
  // 새 논스로 다시 보낸다.
  it('txHash 가 있는 줄은 최초 전송 후보가 아니다', async () => {
    const { worker, findMany } = createWorker();

    await worker.runOnce();

    expect(unsignedQuery(findMany).where).toMatchObject({ txHash: null });
  });
});

describe('ChargeMintWorker — 재전송은 같은 서명본이다', () => {
  // 🔴 완료 기준 "결과 불명 시 신규 nonce 로 무조건 재민팅하지 않는다"
  it('서명된 줄은 다시 서명하지 않고 같은 바이트를 브로드캐스트한다', async () => {
    const { worker, steps, findMany } = createWorker();
    onlySigned(findMany, [signedRow(1n, 7)]);

    const result = await worker.runOnce();

    // 앞의 `update` 는 전송 시도 횟수다 (S15P21A503-359). 보내기 전에 센다.
    expect(steps).toEqual([
      { step: 'update', id: 1n, data: { mintAttempts: { increment: 1 } } },
      { step: 'broadcast', rawTx: `${RAW_TX.slice(0, 64)}7` },
    ]);
    // `signMint` 가 한 번도 없다. 있으면 새 논스를 배정해 이중 민팅이 된다.
    expect(steps.some((s) => s.step === 'signMint')).toBe(false);
    expect(result.rebroadcast).toBe(1);
  });

  // 🔴 W1 — 재시작. 서명본이 DB 에 있으므로 프로세스가 죽었어도 판정이 남아 있다.
  it('재시작해도 서명본이 있으면 재브로드캐스트로 이어받는다', async () => {
    const { worker, steps, findMany } = createWorker();
    onlySigned(findMany, [signedRow(1n, 3)]);

    // 새 워커 인스턴스다 — 인메모리 상태가 전혀 없다.
    await worker.runOnce();

    expect(steps).toEqual([
      { step: 'update', id: 1n, data: { mintAttempts: { increment: 1 } } },
      { step: 'broadcast', rawTx: `${RAW_TX.slice(0, 64)}3` },
    ]);
  });

  it('임계 시간을 분 단위로 읽어 후보를 거른다', async () => {
    const { worker, findMany } = createWorker(45);
    const now = new Date('2026-09-09T12:00:00.000Z');

    await worker.runOnce(now);

    const calls = findMany.mock.calls as [
      { where: { updatedAt?: { lte: Date } } },
    ][];
    const staleQuery = calls.find((call) => call[0].where.updatedAt);
    expect(staleQuery?.[0].where.updatedAt?.lte).toEqual(
      new Date('2026-09-09T11:15:00.000Z'),
    );
  });

  it('논스 오름차순으로 처리한다 — 앞의 논스를 먼저 뚫어야 뒤가 채굴된다', async () => {
    const { worker, findMany } = createWorker();

    await worker.runOnce();

    const calls = findMany.mock.calls as [
      { where: { mintRawTx: unknown }; orderBy: unknown },
    ][];
    const staleQuery = calls.find((call) => call[0].where.mintRawTx !== null);
    expect(staleQuery?.[0].orderBy).toEqual({ mintNonce: 'asc' });
  });
});

describe('ChargeMintWorker — 막힌 논스 뒤에 새 서명을 쌓지 않는다', () => {
  // 🔴 관리자 논스는 순차 자원이다. N 이 안 나가면 N+1 도 채굴되지 않는다.
  it('재브로드캐스트가 결과 불명이면 그 틱의 신규 서명을 멈춘다', async () => {
    const { worker, steps, adminTx, findMany } = createWorker();
    findMany.mockImplementation((args: { where: { mintRawTx: unknown } }) =>
      Promise.resolve(
        args.where.mintRawTx === null ? [unsigned(2n)] : [signedRow(1n, 0)],
      ),
    );
    adminTx.failBroadcast('CHAIN_UNREACHABLE');

    const result = await worker.runOnce();

    // 재브로드캐스트만 시도했고, 새 줄은 서명조차 하지 않았다.
    expect(steps.filter((s) => s.step === 'signMint')).toHaveLength(0);
    expect(result.blocked).toBe(true);
  });

  it('막히지 않았으면 두 통과를 모두 돈다', async () => {
    const { worker, steps, findMany } = createWorker();
    findMany.mockImplementation((args: { where: { mintRawTx: unknown } }) =>
      Promise.resolve(
        args.where.mintRawTx === null ? [unsigned(2n)] : [signedRow(1n, 0)],
      ),
    );

    const result = await worker.runOnce();

    // 1차(재브로드캐스트)가 2차(신규 서명)보다 먼저다.
    // 맨 앞 update 는 재브로드캐스트의 시도 횟수 증가다 (S15P21A503-359).
    expect(steps.map((s) => s.step)).toEqual([
      'update',
      'broadcast',
      'signMint',
      'update',
      'broadcast',
    ]);
    expect(result).toMatchObject({ rebroadcast: 1, sent: 1, blocked: false });
  });

  it('신규 전송이 결과 불명이면 다음 줄을 서명하지 않는다', async () => {
    const { worker, steps, adminTx, findMany } = createWorker();
    onlyUnsigned(findMany, [unsigned(1n), unsigned(2n)]);
    adminTx.failBroadcast('CHAIN_UNREACHABLE');

    const result = await worker.runOnce();

    // 첫 줄만 서명·저장·전송 시도. 둘째 줄은 손대지 않는다.
    expect(steps.filter((s) => s.step === 'signMint')).toHaveLength(1);
    expect(result.blocked).toBe(true);
  });

  // 확실한 실패는 논스를 소비하지 않으므로(서명 전에 터진다) 다음 줄로 넘어가도 된다.
  it('서명이 확실히 실패하면 그 줄만 접고 다음 줄을 계속 처리한다', async () => {
    const { worker, steps, adminTx, findMany } = createWorker();
    onlyUnsigned(findMany, [unsigned(1n), unsigned(2n)]);
    adminTx.failNextSign('REVERTED');

    const result = await worker.runOnce();

    expect(steps.filter((s) => s.step === 'signMint')).toHaveLength(2);
    expect(result).toMatchObject({ sent: 1, failed: 1, blocked: false });
  });
});

describe('ChargeMintWorker — 실패를 원장에 남기는 방식', () => {
  it('확실한 실패는 FAILED · REFUND_REQUIRED: · Soft 회수다', async () => {
    const { worker, steps, adminTx, findMany, executeRaw } = createWorker();
    onlyUnsigned(findMany, [unsigned(1n)]);
    adminTx.failNextSign('REVERTED');

    const result = await worker.runOnce();

    const failing = steps.find((s) => s.step === 'update');
    expect(failing?.step === 'update' && failing.data.status).toBe('FAILED');
    // 운영이 환불 대상을 찾는 질의가 `LIKE 'REFUND_REQUIRED:%'` 다(정책 §5-2).
    expect(
      failing?.step === 'update' && String(failing.data.failReason),
    ).toMatch(/^REFUND_REQUIRED: /);
    // 회수하지 않으면 FAILED 인데 Soft 가 남아 불변식 I3 이 깨진다.
    expect(executeRaw).toHaveBeenCalled();
    expect(result.failed).toBe(1);
  });

  // 🔴 정책 §5-1 ③ — 타임아웃은 실패의 증거가 아니다. 걷으면 늦게 성공한 충전이
  // 잔액 없이 확정된다.
  it('결과 불명은 상태를 바꾸지 않고 Soft 도 걷지 않는다', async () => {
    const { worker, steps, adminTx, findMany, executeRaw } = createWorker();
    onlyUnsigned(findMany, [unsigned(1n)]);
    adminTx.failBroadcast('CHAIN_UNREACHABLE');

    await worker.runOnce();

    const failing = steps.filter((s) => s.step === 'update').at(-1);
    expect(failing?.step === 'update' && failing.data.status).toBeUndefined();
    expect(
      failing?.step === 'update' && String(failing.data.failReason),
    ).toMatch(/^MINT_SEND_UNKNOWN: /);
    expect(executeRaw).not.toHaveBeenCalled();
  });

  // 🔴 S15P21A503-442 — 이 케이스가 이 티켓의 핵심 결과다.
  //
  // 예전에는 노드 다운·공개 RPC 레이트리밋이 `REVERTED` 로 분류돼 `FAIL_LEDGER_ON` 에
  // 걸렸고, 그러면 충전 줄이 `FAILED` 로 확정돼 **재전송 후보에서 영구 제외**됐다
  // (감사 PT-01). 결제는 됐는데 포인트가 없는 상태로 굳는다.
  //
  // 이제 그 실패들이 `UNKNOWN` 으로 오고, 허용목록에 없으므로 위 케이스와 같은
  // 안전 경로로 간다 — 상태를 바꾸지 않고 Soft 도 걷지 않는다.
  it('UNKNOWN 도 상태를 바꾸지 않고 Soft 도 걷지 않는다', async () => {
    const { worker, steps, adminTx, findMany, executeRaw } = createWorker();
    onlyUnsigned(findMany, [unsigned(1n)]);
    adminTx.failBroadcast('UNKNOWN');

    await worker.runOnce();

    const failing = steps.filter((s) => s.step === 'update').at(-1);
    expect(failing?.step === 'update' && failing.data.status).toBeUndefined();
    expect(executeRaw).not.toHaveBeenCalled();
  });

  // NONCE_CONFLICT 는 "안 갔다" 가 확정이지만, 같은 서명본을 다시 보내면 성공할 수 있어
  // FAILED 로 접지 않는다.
  it('NONCE_CONFLICT 도 PAID 로 남긴다', async () => {
    const { worker, adminTx, findMany, executeRaw } = createWorker();
    onlySigned(findMany, [signedRow(1n, 0)]);
    adminTx.failBroadcast('NONCE_CONFLICT');

    const result = await worker.runOnce();

    expect(result).toMatchObject({ failed: 0, blocked: true });
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it('긴 실패 사유를 255자로 자른다', async () => {
    const { worker, steps, adminTx, findMany } = createWorker();
    onlyUnsigned(findMany, [unsigned(1n)]);
    adminTx.failNextSign('REVERTED');
    // AdminTxError 의 message 가 `failure: detail` 로 합쳐져 길어진다.
    jest
      .spyOn(adminTx, 'signMint')
      .mockRejectedValue(new AdminTxError('REVERTED', 'x'.repeat(400)));

    await worker.runOnce();

    const failing = steps.find((s) => s.step === 'update');
    const reason =
      failing?.step === 'update' ? String(failing.data.failReason) : '';
    // 넘치면 UPDATE 자체가 터져 상태 전이까지 함께 실패한다.
    expect(reason.length).toBe(255);
  });

  it('후보가 없으면 체인을 부르지 않는다', async () => {
    const { worker, steps, findMany } = createWorker();

    const result = await worker.runOnce();

    expect(findMany).toHaveBeenCalledTimes(2);
    expect(steps).toHaveLength(0);
    expect(result).toEqual({
      rebroadcast: 0,
      sent: 0,
      failed: 0,
      blocked: false,
    });
  });
});

/**
 * 충전 실패 알림 적재 (S15P21A503-872).
 *
 * 충전 실패는 **사용자가 알 길이 없는 유일한 실패**다 — 결제까지 끝난 뒤 이 워커가
 * 백그라운드에서 뒤늦게 접는다. 사용자는 "결제 완료" 를 보고 나갔는데 포인트가 영영
 * 들어오지 않고, `failReason` 은 `REFUND_REQUIRED:` 로 시작한다(= 사람이 환불해야 한다).
 *
 * 🔴 **이 describe 의 핵심은 "부른다" 가 아니라 "안 부른다" 다.** 결과 불명 경로는 `PAID`
 * 로 남아 다음 틱이 다시 보내는 **정상 동작**이라, 거기에 알림이 새면 결국 성공할 충전에
 * 실패 알림이 간다. 목이 아니면 그것을 증명할 수 없다.
 */
describe('ChargeMintWorker — 충전 실패 알림 (S15P21A503-872)', () => {
  it('확실한 실패에 CHARGE_FAILED 를 그 줄 앞으로 한 번 남긴다', async () => {
    const { worker, adminTx, findMany, notificationCreateMany } =
      createWorker();
    onlyUnsigned(findMany, [unsigned(1n)]);
    adminTx.failNextSign('REVERTED');

    await worker.runOnce();

    expect(notificationCreateMany).toHaveBeenCalledTimes(1);
    // `targetId` 는 `point_transactions.id` 다 — 읽는 쪽(-876)이 `type` 으로 조인할 표를
    // 고른다. `userId` 는 상태 전이 UPDATE 가 돌려준 값이라 조회를 늘리지 않는다.
    expect(notificationCreateMany).toHaveBeenCalledWith({
      data: [
        { userId: 7n, type: 'CHARGE_FAILED', targetId: 1n, dedupeKey: '' },
      ],
      skipDuplicates: true,
    });
  });

  // 🔴 정책 §5-1 ③ — 타임아웃은 실패의 증거가 아니다. 이 줄은 `PAID` 로 남아 다음 틱이
  // 같은 서명본을 다시 보내고, 늦게 채굴되면 그대로 `COMPLETED` 가 된다.
  it('결과 불명에는 남기지 않는다 — 아직 실패가 아니다', async () => {
    const { worker, adminTx, findMany, notificationCreateMany } =
      createWorker();
    onlyUnsigned(findMany, [unsigned(1n)]);
    adminTx.failBroadcast('CHAIN_UNREACHABLE');

    await worker.runOnce();

    expect(notificationCreateMany).not.toHaveBeenCalled();
  });

  // S15P21A503-442 — 노드 다운·레이트리밋이 여기로 온다. `FAIL_LEDGER_ON` 밖이라
  // 상태가 그대로이고, 상태가 안 바뀌었으면 알릴 실패도 없다.
  it('UNKNOWN 에도 남기지 않는다 — 허용목록 밖은 전부 안전 경로다', async () => {
    const { worker, adminTx, findMany, notificationCreateMany } =
      createWorker();
    onlyUnsigned(findMany, [unsigned(1n)]);
    adminTx.failBroadcast('UNKNOWN');

    await worker.runOnce();

    expect(notificationCreateMany).not.toHaveBeenCalled();
  });

  it('정상 전송에는 남기지 않는다', async () => {
    const { worker, findMany, notificationCreateMany } = createWorker();
    onlyUnsigned(findMany, [unsigned(1n)]);

    const result = await worker.runOnce();

    expect(result.sent).toBe(1);
    expect(notificationCreateMany).not.toHaveBeenCalled();
  });

  // 한 틱이 여러 줄을 돈다. 실패한 줄에만 붙는지를 본다 — `failNextSign` 은 한 번만
  // 터지므로 둘째 줄은 정상 전송된다.
  it('한 틱에 실패와 성공이 섞이면 실패한 줄에만 남는다', async () => {
    const { worker, adminTx, findMany, notificationCreateMany } =
      createWorker();
    onlyUnsigned(findMany, [unsigned(1n), unsigned(2n)]);
    adminTx.failNextSign('REVERTED');

    const result = await worker.runOnce();

    expect(result).toMatchObject({ sent: 1, failed: 1 });
    expect(notificationCreateMany).toHaveBeenCalledTimes(1);
    expect(notificationCreateMany).toHaveBeenCalledWith({
      data: [
        { userId: 7n, type: 'CHARGE_FAILED', targetId: 1n, dedupeKey: '' },
      ],
      skipDuplicates: true,
    });
  });
});

/**
 * 전송 시도 횟수 (S15P21A503-359).
 *
 * 상한이 없으면 체인이 오래 죽었을 때 같은 서명본을 **영원히** 다시 보낸다. 그리고 복구
 * 서비스가 `MINT_DELAY_MANUAL_REVIEW:` 를 붙여도 다음 틱이 또 보내면 사람이 볼 목록이
 * 계속 흔들린다 — 그래서 세는 곳과 멈추는 곳이 **둘 다 워커**여야 한다.
 */
describe('ChargeMintWorker — 전송 시도 횟수 (S15P21A503-359)', () => {
  it('최초 전송이 식별자와 같은 UPDATE 에서 시도 1 을 기록한다', async () => {
    const { worker, steps, findMany } = createWorker();
    onlyUnsigned(findMany, [unsigned(1n)]);

    await worker.runOnce();

    // 갈라지면 식별자는 저장됐는데 횟수는 0 인 줄이 생긴다.
    const persisted = steps.find((s) => s.step === 'update');
    expect(persisted?.step === 'update' && persisted.data).toMatchObject({
      chainId: expect.any(Number) as number,
      txHash: expect.any(String) as string,
      mintNonce: expect.any(Number) as number,
      mintRawTx: expect.any(String) as string,
      mintAttempts: 1,
    });
  });

  it('재브로드캐스트가 보내기 **전에** 횟수를 올린다', async () => {
    const { worker, steps, findMany } = createWorker();
    onlySigned(findMany, [signedRow(1n)]);

    await worker.runOnce();

    // 🔴 보낸 뒤에 세면 그 사이 프로세스가 죽었을 때 횟수가 안 늘어 상한이 영원히 안 찬다.
    const order = steps.map((s) => s.step);
    expect(order).toEqual(['update', 'broadcast']);

    const counted = steps[0];
    expect(counted?.step === 'update' && counted.data).toEqual({
      mintAttempts: { increment: 1 },
    });
  });

  it('상한을 넘긴 줄은 재브로드캐스트 후보에서 빠진다', async () => {
    const { worker, findMany } = createWorker(30, 3);

    await worker.runOnce();

    const calls = findMany.mock.calls as [{ where: Record<string, unknown> }][];
    const rebroadcast = calls.find((c) => c[0].where.mintRawTx !== null);

    // 이 조건이 없으면 상한이 아무 일도 하지 않는다.
    expect(rebroadcast?.[0].where).toMatchObject({
      mintAttempts: { lt: 3 },
    });
  });

  it('상한은 설정값을 그대로 쓴다', async () => {
    const { worker, findMany } = createWorker(30, 7);

    await worker.runOnce();

    const calls = findMany.mock.calls as [{ where: Record<string, unknown> }][];
    const rebroadcast = calls.find((c) => c[0].where.mintRawTx !== null);

    expect(rebroadcast?.[0].where).toMatchObject({ mintAttempts: { lt: 7 } });
  });

  it('최초 전송 후보는 상한으로 거르지 않는다', async () => {
    const { worker, findMany } = createWorker();

    await worker.runOnce();

    // 아직 한 번도 안 보낸 줄이라 상한과 무관하다. 조건을 넣으면 뜻만 흐려진다.
    expect(unsignedQuery(findMany).where).not.toHaveProperty('mintAttempts');
  });
});
