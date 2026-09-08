import { Logger } from '@nestjs/common';
import { getAddress } from 'ethers';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import { rawParams } from '../../../test/fixtures/raw-params';
import { handleTransfer } from './transfer';

/**
 * `handleTransfer` 의 **분기와 건너뛰는 경로**를 본다 (S15P21A503-175).
 *
 * 원장·잔액이 실제로 움직이는지는 DB 가 있어야 확인되므로
 * `be/test/mint-confirm.integration-spec.ts` 가 맡는다. 여기서 목을 쓰는 이유는
 * **"쓰지 않았다" 는 호출이 없었다는 사실**이라, 실 DB 로는 "값이 안 바뀌었다" 까지만
 * 알 수 있고 update 를 시도했다가 조건에 안 걸린 것과 구분되지 않기 때문이다.
 */

const ZERO = `0x${'0'.repeat(40)}`;
/** 체크섬 표기가 소문자와 실제로 달라지도록 a~f 를 넣는다 (S15P21A503-158 의 교훈). */
const WALLET = `0x${'d'.repeat(40)}`;
const OTHER = `0x${'e'.repeat(40)}`;

const USER_ID = 7n;
const CHARGE_ID = 42n;
const VALUE = 10_000n;

function chainEvent(args: Record<string, unknown>): NormalizedChainEvent {
  return {
    chainId: 31337,
    blockNumber: 10n,
    blockHash: '0xb',
    txHash: `0x${'a'.repeat(64)}`,
    logIndex: 3,
    address: '0xtoken',
    eventName: 'Transfer',
    args,
  };
}

/** 체인은 체크섬 표기로 준다. 파서가 소문자로 낮추는지까지 보려면 이 모양이어야 한다. */
function mintArgs(over: Record<string, unknown> = {}) {
  return {
    from: getAddress(ZERO),
    to: getAddress(WALLET),
    value: VALUE.toString(),
    ...over,
  };
}

type Mocks = {
  tx: Prisma.TransactionClient;
  ptFindUnique: jest.Mock;
  ptFindFirst: jest.Mock;
  ptUpdate: jest.Mock;
  userFindUnique: jest.Mock;
  userUpdate: jest.Mock;
  execRaw: jest.Mock;
};

/**
 * 핸들러가 부르는 메서드만 세운다.
 *
 * `alreadyApplied` — 멱등 가드가 찾는 줄이 있는지
 * `charge`         — 짝이 되는 PAID 줄 (null 이면 없음)
 * `user`           — 지갑 주소로 찾은 사용자 (null 이면 없음)
 *
 * Soft→Hard 전환은 `balance/ledger` 의 `confirmToHard` 가 **한 문장의 raw SQL** 로 한다
 * (Prisma 의 `where` 가 컬럼끼리 비교하지 못해서다). 그래서 여기서는 `user.update` 가 아니라
 * `$executeRaw` 에 실린 값을 본다. **문장 자체가 맞는지는 이 스펙이 볼 수 없다** —
 * 그것은 실 DB 를 쓰는 `test/balance-ledger.integration-spec.ts` 의 몫이다.
 */
function setUp(
  found: {
    alreadyApplied?: boolean;
    charge?: { id: bigint } | null;
    user?: { id: bigint } | null;
  } = {},
): Mocks {
  const ptFindUnique = jest
    .fn()
    .mockResolvedValue(found.alreadyApplied === true ? { id: 1n } : null);
  const ptFindFirst = jest
    .fn()
    .mockResolvedValue(
      found.charge === undefined ? { id: CHARGE_ID } : found.charge,
    );
  const ptUpdate = jest.fn().mockResolvedValue({});
  const userFindUnique = jest
    .fn()
    .mockResolvedValue(found.user === undefined ? { id: USER_ID } : found.user);
  const userUpdate = jest.fn().mockResolvedValue({});
  const execRaw = jest.fn().mockResolvedValue(1);

  const tx = {
    $executeRaw: execRaw,
    pointTransaction: {
      findUnique: ptFindUnique,
      findFirst: ptFindFirst,
      update: ptUpdate,
    },
    user: {
      findUnique: userFindUnique,
      update: userUpdate,
      // 전환 뒤에 부르는 재배정이 읽는다. 셋이 0 이면 옮길 것이 없어 즉시 돌아온다.
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        softReserved: 0n,
        hardBalance: 0n,
        hardReserved: 0n,
      }),
    },
  } as unknown as Prisma.TransactionClient;

  return {
    tx,
    ptFindUnique,
    ptFindFirst,
    ptUpdate,
    userFindUnique,
    userUpdate,
    execRaw,
  };
}

describe('handleTransfer', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('민팅 확정 (from = 0x0)', () => {
    it('원장을 COMPLETED 로 바꾸고 그만큼 Hard 로 옮긴다', async () => {
      const m = setUp();

      await handleTransfer(m.tx, chainEvent(mintArgs()));

      expect(m.ptUpdate).toHaveBeenCalledWith({
        where: { id: CHARGE_ID },
        data: {
          status: 'COMPLETED',
          chainId: 31337,
          txHash: `0x${'a'.repeat(64)}`,
          logIndex: 3,
          blockNumber: 10n,
        },
      });
      // 전환은 이동이라 잔액 증감이 한 문장에 함께 실린다 — 그 문장에 로그 금액과
      // 대상(충전 줄·사용자)이 정확히 실렸는지를 본다.
      expect(rawParams(m.execRaw)).toEqual([VALUE, CHARGE_ID, USER_ID]);
      // 옮기고 나면 그 충전 줄의 Soft 몫은 0 이다 (같은 돈을 두 번 옮기지 않는다).
      expect(m.ptUpdate).toHaveBeenCalledWith({
        where: { id: CHARGE_ID },
        data: { softGranted: 0n },
      });
    });

    /**
     * 체인은 체크섬 표기(`0xDDdD…`)로 주고 `users.walletAddress` 는 소문자다.
     * 안 맞추면 **조회가 0건이 되는데 에러는 안 난다** — 충전이 조용히 반영되지 않는다.
     */
    it('체크섬 주소로 와도 소문자로 사용자를 조회한다', async () => {
      const m = setUp();

      await handleTransfer(m.tx, chainEvent(mintArgs()));

      expect(m.userFindUnique).toHaveBeenCalledWith({
        where: { walletAddress: WALLET },
        select: { id: true },
      });
    });

    // 결정 A-1. REQUESTED 줄에 민팅이 붙으면 "결제 없이 충전" 을 정상 처리해 버린다.
    it('PAID 줄만 찾는다 — 상태와 방향과 금액으로 좁힌다', async () => {
      const m = setUp();

      await handleTransfer(m.tx, chainEvent(mintArgs()));

      expect(m.ptFindFirst).toHaveBeenCalledWith({
        where: {
          userId: USER_ID,
          direction: 'CHARGE',
          status: 'PAID',
          amount: VALUE,
        },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
    });

    it('금액이 큰 값이어도 정밀도를 잃지 않는다', async () => {
      const huge = 10n ** 30n;
      const m = setUp();

      await handleTransfer(
        m.tx,
        chainEvent(mintArgs({ value: huge.toString() })),
      );

      expect(rawParams(m.execRaw)).toEqual([huge, CHARGE_ID, USER_ID]);
    });
  });

  /**
   * 완료 기준 ④ — 재처리해도 중복 증가하지 않는다.
   *
   * 잔액은 누적값이라 본질적으로 멱등하지 않다. 체인 좌표가 이미 기록된 줄이 있으면
   * 이 로그는 반영된 것이므로 아무것도 하지 않는다.
   */
  describe('이미 반영된 로그', () => {
    it('잔액도 원장도 건드리지 않는다', async () => {
      const m = setUp({ alreadyApplied: true });

      await handleTransfer(m.tx, chainEvent(mintArgs()));

      expect(m.ptUpdate).not.toHaveBeenCalled();
      expect(m.userUpdate).not.toHaveBeenCalled();
      // 짝을 찾으러 가지도 않는다 — 가드가 가장 앞에 있어야 하는 이유다.
      expect(m.ptFindFirst).not.toHaveBeenCalled();
    });

    // replay 는 매번 이 경로로 온다. 경고를 남기면 로그가 의미 없이 쌓인다.
    it('정상 경로이므로 경고를 남기지 않는다', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const m = setUp({ alreadyApplied: true });

      await handleTransfer(m.tx, chainEvent(mintArgs()));

      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe('소각 (to = 0x0)', () => {
    // 인출 확정은 S15P21A503-199 의 몫이다. 이 티켓은 자리만 비워 뒀다.
    it('아무것도 하지 않는다', async () => {
      const m = setUp();

      await handleTransfer(
        m.tx,
        chainEvent({
          from: getAddress(WALLET),
          to: getAddress(ZERO),
          value: VALUE.toString(),
        }),
      );

      expect(m.ptUpdate).not.toHaveBeenCalled();
      expect(m.userUpdate).not.toHaveBeenCalled();
    });

    // 아직 담당 티켓이 안 왔을 뿐 이상 상황이 아니다.
    it('경고를 남기지 않는다', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const m = setUp();

      await handleTransfer(
        m.tx,
        chainEvent({
          from: getAddress(WALLET),
          to: getAddress(ZERO),
          value: VALUE.toString(),
        }),
      );

      expect(warn).not.toHaveBeenCalled();
    });
  });

  /**
   * **마켓 ↔ 사용자 전송은 정상 트래픽이다.**
   *
   * S15P21A503-173 이 머지한 컨트랙트에서 `transferFrom`(베팅 예치, `-184`)과
   * `transfer`(배당 지급, `-195`)가 마켓 전용으로 열려 있다. 베팅 한 건마다, 배당 한
   * 건마다 이 경로로 오므로 **경고를 두면 정상 트래픽에 쏟아진다.**
   *
   * 잔액도 건드리면 안 된다 — 예치는 접수 시 이미 차감되고, 배당은 `Claimed` 가
   * 처리하므로 양쪽 다 이중 반영이 된다.
   */
  describe('마켓 전송 (from · to 둘 다 non-zero)', () => {
    const marketTransfer = () =>
      chainEvent({
        from: getAddress(WALLET),
        to: getAddress(OTHER),
        value: VALUE.toString(),
      });

    it('원장도 잔액도 건드리지 않는다', async () => {
      const m = setUp();

      await expect(
        handleTransfer(m.tx, marketTransfer()),
      ).resolves.toBeUndefined();

      expect(m.ptUpdate).not.toHaveBeenCalled();
      expect(m.userUpdate).not.toHaveBeenCalled();
    });

    it('경고를 남기지 않는다 — 이상 상황이 아니다', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const m = setUp();

      await handleTransfer(m.tx, marketTransfer());

      expect(warn).not.toHaveBeenCalled();
    });
  });

  // 이 블록 전체가 "던지지 않고 쓰지 않는다" 다.
  describe('건너뛰는 경로', () => {
    const cases: [
      name: string,
      build: () => Mocks,
      args: Record<string, unknown>,
    ][] = [
      ['args 에 필드가 빠져 있으면', () => setUp(), { from: ZERO }],
      [
        'value 가 10진수 문자열이 아니면',
        () => setUp(),
        mintArgs({ value: '0x2710' }),
      ],
      [
        'to 가 주소가 아니면',
        () => setUp(),
        mintArgs({ to: '0xnot-an-address' }),
      ],
      ['민팅 대상 사용자가 없으면', () => setUp({ user: null }), mintArgs()],
      ['짝이 되는 PAID 줄이 없으면', () => setUp({ charge: null }), mintArgs()],
    ];

    it.each(cases)(
      '%s 던지지 않고 잔액을 건드리지 않는다',
      async (_name, build, args) => {
        const m = build();

        await expect(
          handleTransfer(m.tx, chainEvent(args)),
        ).resolves.toBeUndefined();

        expect(m.ptUpdate).not.toHaveBeenCalled();
        expect(m.userUpdate).not.toHaveBeenCalled();
      },
    );

    it.each(cases)('%s 경고를 남긴다', async (_name, build, args) => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const m = build();

      await handleTransfer(m.tx, chainEvent(args));

      expect(warn).toHaveBeenCalled();
    });
  });
});
