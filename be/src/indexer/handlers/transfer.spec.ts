import { Logger } from '@nestjs/common';
import { getAddress } from 'ethers';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import { handleTransfer } from './transfer';

/**
 * `handleTransfer` 의 **분기와 건너뛰는 경로**를 본다 (S15P21A503-175).
 *
 * 원장이 실제로 움직이는지는 DB 가 있어야 확인되므로
 * `be/test/mint-confirm.integration-spec.ts` 가 맡는다. 여기서 목을 쓰는 이유는
 * **"쓰지 않았다" 는 호출이 없었다는 사실**이라, 실 DB 로는 "값이 안 바뀌었다" 까지만
 * 알 수 있고 update 를 시도했다가 조건에 안 걸린 것과 구분되지 않기 때문이다.
 *
 * 🔴 **이 핸들러는 확정하지 않는다.** 민팅을 충전 줄에 연결하는 데까지만 하고, 상태 전이와
 * 잔액 반영은 `MintFinalityService` 가 최종 확정 판정을 통과한 뒤에 한다. 그래서 아래
 * 대부분의 단정이 *"`userUpdate` 가 불리지 않았다"* 다.
 */

const ZERO = `0x${'0'.repeat(40)}`;
/** 체크섬 표기가 소문자와 실제로 달라지도록 a~f 를 넣는다 (S15P21A503-158 의 교훈). */
const WALLET = `0x${'d'.repeat(40)}`;
const OTHER = `0x${'e'.repeat(40)}`;
/** 마켓 컨트랙트 주소. `users` 에 등록되지 않는다 (S15P21A503-460). */
const MARKET = `0x${'c'.repeat(40)}`;

const USER_ID = 7n;
const CHARGE_ID = 42n;
const SENT_CHARGE_ID = 99n;
const VALUE = 10_000n;
const TX_HASH = `0x${'a'.repeat(64)}`;

function chainEvent(args: Record<string, unknown>): NormalizedChainEvent {
  return {
    chainId: 31337,
    blockNumber: 10n,
    blockHash: '0xb',
    txHash: TX_HASH,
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
  /** 대사 경고가 쓰는 조회 (S15P21A503-460) */
  userFindMany: jest.Mock;
  userUpdate: jest.Mock;
};

/**
 * 핸들러가 부르는 다섯 메서드만 세운다.
 *
 * `alreadyLinked` — 멱등 가드가 찾는 줄이 있는지
 * `byTxHash`      — 이 트랜잭션 해시가 기록된 미연결 PAID 줄 (기본 없음)
 * `byAmount`      — 금액 FIFO 폴백이 찾는 줄 (null 이면 없음)
 * `user`          — 지갑 주소로 찾은 사용자 (null 이면 없음)
 *
 * 두 조회가 같은 `findFirst` 를 쓰므로 **호출 순서가 아니라 `where` 로 구분한다.**
 * 순서에 기대면 조회 순서를 바꾸는 리팩터링에 스펙이 조용히 따라오지 않는다.
 */
function setUp(
  found: {
    alreadyLinked?: boolean;
    byTxHash?: { id: bigint; amount: bigint } | null;
    byAmount?: { id: bigint } | null;
    user?: { id: bigint } | null;
    /** 대사 경고용 — `users` 에서 매칭된 지갑들 (S15P21A503-460) */
    wallets?: Array<{ walletAddress: string }>;
  } = {},
): Mocks {
  const ptFindUnique = jest
    .fn()
    .mockResolvedValue(found.alreadyLinked === true ? { id: 1n } : null);

  const ptFindFirst = jest
    .fn()
    .mockImplementation((args: { where: Record<string, unknown> }) => {
      if (args.where.txHash !== undefined) {
        return Promise.resolve(found.byTxHash ?? null);
      }
      return Promise.resolve(
        found.byAmount === undefined ? { id: CHARGE_ID } : found.byAmount,
      );
    });

  const ptUpdate = jest.fn().mockResolvedValue({});
  const userFindUnique = jest
    .fn()
    .mockResolvedValue(found.user === undefined ? { id: USER_ID } : found.user);
  const userUpdate = jest.fn().mockResolvedValue({});
  /**
   * 대사 경고가 쓰는 조회 (S15P21A503-460). 기본값은 **매칭 0건** 이다 —
   * 민팅·소각 경로는 이 조회에 닿지 않으므로 기존 테스트가 영향받지 않는다.
   */
  const userFindMany = jest.fn().mockResolvedValue(found.wallets ?? []);

  const tx = {
    pointTransaction: {
      findUnique: ptFindUnique,
      findFirst: ptFindFirst,
      update: ptUpdate,
    },
    user: {
      findUnique: userFindUnique,
      findMany: userFindMany,
      update: userUpdate,
    },
  } as unknown as Prisma.TransactionClient;

  return {
    tx,
    ptFindUnique,
    ptFindFirst,
    ptUpdate,
    userFindUnique,
    userFindMany,
    userUpdate,
  };
}

describe('handleTransfer', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('민팅 관측 (from = 0x0)', () => {
    it('좌표만 채운다 — 상태를 바꾸지 않고 잔액도 늘리지 않는다', async () => {
      const m = setUp();

      await handleTransfer(m.tx, chainEvent(mintArgs()));

      expect(m.ptUpdate).toHaveBeenCalledWith({
        where: { id: CHARGE_ID },
        data: {
          chainId: 31337,
          txHash: TX_HASH,
          logIndex: 3,
          blockNumber: 10n,
        },
      });
      expect(m.userUpdate).not.toHaveBeenCalled();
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

    it('금액이 큰 값이어도 정밀도를 잃지 않는다', async () => {
      const huge = 10n ** 30n;
      const m = setUp();

      await handleTransfer(
        m.tx,
        chainEvent(mintArgs({ value: huge.toString() })),
      );

      expect(m.ptFindFirst).toHaveBeenLastCalledWith({
        where: {
          userId: USER_ID,
          direction: 'CHARGE',
          status: 'PAID',
          amount: huge,
          logIndex: null,
        },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
    });
  });

  /**
   * 같은 금액의 충전이 둘 떠 있으면 금액 FIFO 로는 어느 줄인지 가릴 수 없다.
   * 전송 직후 기록된 `txHash` 가 그 모호함을 없앤다.
   */
  describe('충전 줄 매칭 — txHash 가 우선이다', () => {
    it('해시가 기록된 줄이 있으면 그 줄에 연결하고 FIFO 를 보지 않는다', async () => {
      const m = setUp({ byTxHash: { id: SENT_CHARGE_ID, amount: VALUE } });

      await handleTransfer(m.tx, chainEvent(mintArgs()));

      expect(m.ptUpdate).toHaveBeenCalledWith({
        where: { id: SENT_CHARGE_ID },
        data: {
          chainId: 31337,
          txHash: TX_HASH,
          logIndex: 3,
          blockNumber: 10n,
        },
      });
      expect(m.ptFindFirst).toHaveBeenCalledTimes(1);
    });

    it('아직 연결되지 않은 줄만 해시로 짚는다', async () => {
      const m = setUp({ byTxHash: { id: SENT_CHARGE_ID, amount: VALUE } });

      await handleTransfer(m.tx, chainEvent(mintArgs()));

      expect(m.ptFindFirst).toHaveBeenCalledWith({
        where: {
          userId: USER_ID,
          direction: 'CHARGE',
          status: 'PAID',
          chainId: 31337,
          txHash: TX_HASH,
          logIndex: null,
        },
        select: { id: true, amount: true },
      });
    });

    /**
     * 🔴 **금액이 어긋나면 FIFO 로 물러서지 않는다.** 물러서면 값이 다른 민팅을 엉뚱한 줄에
     * 붙여 확정해 버린다. 금액 대조는 민팅이 신청대로 나갔음을 확인하는 유일한 지점이다.
     */
    it('해시로 짚은 줄의 금액이 다르면 연결하지 않는다', async () => {
      const m = setUp({
        byTxHash: { id: SENT_CHARGE_ID, amount: VALUE + 1n },
      });

      await handleTransfer(m.tx, chainEvent(mintArgs()));

      expect(m.ptUpdate).not.toHaveBeenCalled();
      expect(m.ptFindFirst).toHaveBeenCalledTimes(1);
    });

    /**
     * 🔴 **폴백도 미연결 줄만 봐야 한다.** 확정이 판정 뒤로 밀려 연결된 줄도 한동안 `PAID`
     * 로 남는다. 이 조건이 없으면 뒤 로그가 앞 민팅의 좌표를 덮어쓴다.
     */
    it('FIFO 폴백은 상태·방향·금액에 미연결 조건을 더해 좁힌다', async () => {
      const m = setUp();

      await handleTransfer(m.tx, chainEvent(mintArgs()));

      expect(m.ptFindFirst).toHaveBeenLastCalledWith({
        where: {
          userId: USER_ID,
          direction: 'CHARGE',
          status: 'PAID',
          amount: VALUE,
          logIndex: null,
        },
        orderBy: { createdAt: 'asc' },
        select: { id: true },
      });
    });
  });

  /**
   * 완료 기준 ④ — 재처리해도 중복 반영하지 않는다.
   *
   * 체인 좌표가 이미 기록된 줄이 있으면 이 로그는 연결이 끝난 것이므로 아무것도 하지 않는다.
   */
  describe('이미 연결된 로그', () => {
    it('원장도 잔액도 건드리지 않는다', async () => {
      const m = setUp({ alreadyLinked: true });

      await handleTransfer(m.tx, chainEvent(mintArgs()));

      expect(m.ptUpdate).not.toHaveBeenCalled();
      expect(m.userUpdate).not.toHaveBeenCalled();
      // 짝을 찾으러 가지도 않는다 — 가드가 가장 앞에 있어야 하는 이유다.
      expect(m.ptFindFirst).not.toHaveBeenCalled();
    });

    // replay 는 매번 이 경로로 온다. 경고를 남기면 로그가 의미 없이 쌓인다.
    it('정상 경로이므로 경고를 남기지 않는다', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const m = setUp({ alreadyLinked: true });

      await handleTransfer(m.tx, chainEvent(mintArgs()));

      expect(warn).not.toHaveBeenCalled();
    });
  });

  describe('소각 (to = 0x0)', () => {
    // 인출 확정은 S15P21A503-199 의 몫이다. 이 핸들러는 자리만 비워 뒀다.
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
   * 원장도 건드리면 안 된다 — 예치와 배당은 각자의 핸들러가 처리하므로 이중 반영이 된다.
   *
   * ⚠️ **예전 이 블록의 픽스처가 틀려 있었다** (S15P21A503-460, 감사 TST-05).
   * 이름은 *"마켓 전송"* 인데 `WALLET → OTHER` 로 **양쪽 다 사용자 지갑**이었고, 그
   * 상태로 *"경고 없음"* 을 정답으로 고정하고 있었다 — 역방향 잠금이다. 산문 근거는
   * 맞았고 픽스처가 그 경우가 아니었다. 아래에서 마켓을 한쪽에 두어 바로잡는다.
   */
  describe('마켓 ↔ 사용자 전송 (정상 트래픽)', () => {
    /** 마켓은 `users` 에 등록되지 않는다 — 그래서 매칭이 한 건뿐이다. */
    const oneSideIsUser = () => setUp({ wallets: [{ walletAddress: WALLET }] });

    const deposit = () =>
      chainEvent({
        from: getAddress(WALLET),
        to: getAddress(MARKET),
        value: VALUE.toString(),
      });

    const payout = () =>
      chainEvent({
        from: getAddress(MARKET),
        to: getAddress(WALLET),
        value: VALUE.toString(),
      });

    it('원장도 잔액도 건드리지 않는다', async () => {
      const m = oneSideIsUser();

      await expect(handleTransfer(m.tx, deposit())).resolves.toBeUndefined();

      expect(m.ptUpdate).not.toHaveBeenCalled();
      expect(m.userUpdate).not.toHaveBeenCalled();
    });

    /**
     * 🔴 **이 단정이 이 티켓의 진짜 위험을 막는다.** 판정이 조금이라도 틀리면 베팅마다
     * 경고가 떠서, 457 이 만든 운영 관측까지 같이 죽는다.
     */
    it('🔴 예치에 경고를 남기지 않는다', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const m = oneSideIsUser();

      await handleTransfer(m.tx, deposit());

      expect(warn).not.toHaveBeenCalled();
    });

    it('🔴 배당 지급에도 경고를 남기지 않는다', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const m = oneSideIsUser();

      await handleTransfer(m.tx, payout());

      expect(warn).not.toHaveBeenCalled();
    });
  });

  /**
   * 🔴 **대사 경고** (S15P21A503-460, 감사 HND-10 · ADR-0009).
   *
   * `PointToken` 이 `transfer`·`transferFrom` 을 마켓 전용으로 막고 `approve` 를 항상
   * 되돌리므로 **사용자끼리 주고받는 일은 정상 호출로는 일어날 수 없다.** 그런데도 그런
   * 로그를 봤다면 셋 중 하나다 — 설정한 마켓 주소가 실제와 다르거나, 토큰의 `_market` 이
   * 우리가 아는 주소가 아니거나(`setMarket` 은 한 번만 되고 되돌릴 수 없다), 컨트랙트가
   * 바뀌었다. 셋 다 **베팅·배당이 우리가 모르는 곳으로 흐른다**는 뜻이다.
   *
   * ADR-0009 가 *"인덱서 대사 경고로 탐지할 뿐 차단하지 못한다"* 로 약속한 것이 이것이고,
   * 지금까지 구현되지 않은 채 위 블록이 그 부재를 정답으로 고정하고 있었다.
   */
  describe('🔴 대사 경고 — 양쪽 다 사용자인 전송', () => {
    const bothAreUsers = () =>
      setUp({
        wallets: [{ walletAddress: WALLET }, { walletAddress: OTHER }],
      });

    const peerTransfer = () =>
      chainEvent({
        from: getAddress(WALLET),
        to: getAddress(OTHER),
        value: VALUE.toString(),
      });

    it('🔴 경고를 남긴다', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const m = bothAreUsers();

      await handleTransfer(m.tx, peerTransfer());

      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('RECONCILIATION_WARNING'),
      );
    });

    /**
     * 🔴 **소문자로 조회해야 한다.** 체인은 체크섬 표기로 주는데
     * `users.walletAddress` 는 소문자다(S15P21A503-445 가 CHECK 로 못 박았다) — 어긋나면
     * 매칭이 0 건이라 **경고가 조용히 사라진다.**
     *
     * 낮추는 곳은 이 핸들러가 아니라 `parseTransfer` 다(`args.ts:58` 의
     * `getAddress(value).toLowerCase()`). 여기서 또 낮추면 지워도 아무 테스트가 안 깨지는
     * 죽은 방어가 되어, 정작 파서가 바뀌었을 때 알아채지 못한다. **그래서 이 단정은
     * 핸들러가 아니라 "조회에 들어가는 값" 을 본다.**
     */
    it('🔴 체크섬 주소로 와도 소문자로 조회한다', async () => {
      const m = bothAreUsers();

      await handleTransfer(m.tx, peerTransfer());

      expect(m.userFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            walletAddress: { in: [WALLET.toLowerCase(), OTHER.toLowerCase()] },
          },
        }),
      );
    });

    /** 경고는 경고일 뿐이다 — 예치·배당은 각자의 핸들러 몫이라 여기서 만지면 이중 반영이다. */
    it('경고를 남겨도 원장·잔액은 건드리지 않는다', async () => {
      const m = bothAreUsers();

      await expect(
        handleTransfer(m.tx, peerTransfer()),
      ).resolves.toBeUndefined();

      expect(m.ptUpdate).not.toHaveBeenCalled();
      expect(m.userUpdate).not.toHaveBeenCalled();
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
      [
        '짝이 되는 PAID 줄이 없으면',
        () => setUp({ byAmount: null }),
        mintArgs(),
      ],
      [
        '해시로 짚은 줄의 금액이 어긋나면',
        () => setUp({ byTxHash: { id: SENT_CHARGE_ID, amount: VALUE + 1n } }),
        mintArgs(),
      ],
    ];

    it.each(cases)(
      '%s 던지지 않고 원장을 건드리지 않는다',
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
