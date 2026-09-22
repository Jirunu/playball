import { Logger } from '@nestjs/common';
import { BET_STATUSES } from '@app/shared';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import {
  BETTOR_A,
  betPlaced,
  betRejected,
  reasonNumber,
} from '../../../test/fixtures/chain-events';
import { rawParams } from '../../../test/fixtures/raw-params';
import { handleBetPlaced, handleBetRejected } from './bet';

/**
 * `handleBetPlaced` · `handleBetRejected` 의 **게이트와 건너뛰는 경로**를 본다
 * (S15P21A503-189).
 *
 * 상태·잔액이 실제로 움직이는지는 DB 가 있어야 확인되므로
 * `be/test/bet-confirm-reject.integration-spec.ts` 가 맡는다. 여기서 목을 쓰는 이유는
 * **"쓰지 않았다" 는 호출이 없었다는 사실**이라, 실 DB 로는 "값이 안 바뀌었다" 까지만
 * 알 수 있고 update 를 시도했다가 조건에 안 걸린 것과 구분되지 않기 때문이다.
 *
 * 이 스펙이 특히 중요한 이유가 하나 더 있다. 이 핸들러의 위험은 **쓰면 안 될 때 쓰는
 * 것**이다 — REJECTED 인 건을 확정하면 포인트가 생겨나고, CONFIRMED 인 건을 거절하면
 * 체결된 베팅의 돈이 돌아간다. 둘 다 "안 불렀다" 로만 증명된다.
 */

const QUEUED = BET_STATUSES[0];
const CONFIRMED = BET_STATUSES[1];
const REJECTED = BET_STATUSES[2];

const CHAIN_ID = 31337;
const TX_HASH = `0x${'a'.repeat(64)}`;
const LOG_INDEX = 3;

const BET_ID = 55n;
const USER_ID = 7n;
const CHAIN_EVENT_ID = '42';
const OPTION_INDEX = 1;
const AMOUNT = 300n;
const NONCE = '1001';

/** 픽스처가 만든 args 를 로그 봉투에 담는다. `blockNumber` 는 어댑터가 채우는 자리다. */
function chainEvent(
  fixture: { eventName: string; args: Record<string, unknown> },
  over: Partial<NormalizedChainEvent> = {},
): NormalizedChainEvent {
  return {
    chainId: CHAIN_ID,
    blockNumber: 10n,
    blockHash: '0xb',
    txHash: TX_HASH,
    logIndex: LOG_INDEX,
    address: '0xmarket',
    eventName: fixture.eventName,
    args: fixture.args,
    ...over,
  };
}

const placedFixture = () =>
  betPlaced({
    eventId: CHAIN_EVENT_ID,
    bettor: BETTOR_A,
    optionIndex: OPTION_INDEX,
    amount: AMOUNT,
    nonce: NONCE,
  });

const placedEvent = () => chainEvent(placedFixture());

/**
 * 픽스처가 만든 args 를 **뒤에서** 망가뜨린다.
 *
 * 픽스처 인자로 넣으면 안 된다 — `betPlaced()` 가 `dec()` 로 정규화해서 `'0x3e9'` 도
 * `'1001'` 로 바꿔 준다. 그래서 "깨진 args" 를 만들려면 이 경로여야 한다.
 * (처음에 픽스처 인자로 넣었더니 테스트가 통과해 버려서 알았다.)
 */
const brokenPlacedEvent = (over: Record<string, unknown>) => {
  const fixture = placedFixture();
  return chainEvent({ ...fixture, args: { ...fixture.args, ...over } });
};

const rejectedEvent = (
  reason: Parameters<typeof betRejected>[0]['reason'] = 'INSUFFICIENT_BALANCE',
) => chainEvent(betRejected({ bettor: BETTOR_A, nonce: NONCE, reason }));

/** 접수 한 줄. 시험마다 한 칸씩 갈아 끼운다. */
function betRow(over: Record<string, unknown> = {}) {
  return {
    id: BET_ID,
    userId: USER_ID,
    status: QUEUED,
    optionIndex: OPTION_INDEX,
    amount: AMOUNT,
    chainId: null,
    txHash: null,
    logIndex: null,
    event: { chainEventId: CHAIN_EVENT_ID },
    ...over,
  };
}

type Mocks = {
  tx: Prisma.TransactionClient;
  findMany: jest.Mock;
  betUpdate: jest.Mock;
  userUpdate: jest.Mock;
  execRaw: jest.Mock;
  /** 거절 알림 적재 (S15P21A503-871). 게이트 밖에서 불리면 재처리 때 줄이 늘어난다. */
  notificationCreateMany: jest.Mock;
  warn: jest.SpyInstance;
};

/**
 * 목이 받은 첫 인자를 타입 있는 값으로 꺼낸다.
 *
 * `jest.Mock.mock.calls` 가 `any[]` 라서 그대로 인덱싱하면 `no-unsafe-member-access` 에
 * 걸린다. 억제 주석을 붙이는 대신 꺼내는 자리를 한 곳으로 모은다.
 */
function firstCall<T>(mock: jest.Mock): T {
  const calls = mock.mock.calls as unknown[][];
  const [call] = calls;
  if (call === undefined) throw new Error('호출되지 않았다');
  return call[0] as T;
}

/**
 * 핸들러가 부르는 메서드만 세운다.
 *
 * `rows` 가 배열인 것이 중요하다 — 핸들러는 `findMany({ take: 2 })` 로 **개수를 본다.**
 * 빈 배열이 "없음", 두 줄이 "논스 중복" 이다.
 *
 * 확정·거절 뒤에 부르는 `balance/ledger` 함수들이 예약 두 칸을 **한 문장의 raw SQL** 로
 * 옮기므로 `$executeRaw` 도 세운다. **그 문장이 맞는지는 이 스펙이 볼 수 없다** —
 * 실 DB 를 쓰는 `test/balance-ledger.integration-spec.ts` 가 본다. 여기서는 핸들러가
 * 예약을 소비/해제하러 갔는지만 본다.
 */
function setUp(rows: ReturnType<typeof betRow>[] = [betRow()]): Mocks {
  const findMany = jest.fn().mockResolvedValue(rows);
  const betUpdate = jest.fn().mockResolvedValue({});
  const userUpdate = jest.fn().mockResolvedValue({});
  const execRaw = jest.fn().mockResolvedValue(1);
  const notificationCreateMany = jest.fn().mockResolvedValue({ count: 1 });

  const tx = {
    $executeRaw: execRaw,
    notification: { createMany: notificationCreateMany },
    bet: {
      findMany,
      update: betUpdate,
      findUniqueOrThrow: jest.fn().mockResolvedValue({ userId: USER_ID }),
    },
    user: {
      update: userUpdate,
      // 해제 뒤의 재배정이 읽는다. 셋이 0 이면 옮길 것이 없어 즉시 돌아온다.
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        softReserved: 0n,
        hardBalance: 0n,
        hardReserved: 0n,
      }),
    },
  } as unknown as Prisma.TransactionClient;

  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

  return {
    tx,
    findMany,
    betUpdate,
    userUpdate,
    execRaw,
    notificationCreateMany,
    warn,
  };
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('handleBetPlaced', () => {
  it('대기 건을 확정하고 프로젝션 4종을 채운다', async () => {
    const m = setUp();

    await handleBetPlaced(m.tx, placedEvent());

    expect(m.betUpdate).toHaveBeenCalledWith({
      where: { id: BET_ID },
      data: {
        status: CONFIRMED,
        chainId: CHAIN_ID,
        txHash: TX_HASH,
        logIndex: LOG_INDEX,
        blockNumber: 10n,
      },
    });
  });

  // 🔴 **이 자리의 의미가 뒤집혔다** (S15P21A503-355). 옛 모델은 접수가 이미 차감해서
  // 확정 핸들러가 잔액에 손대지 않았지만, 새 모델은 접수가 **예약만** 하므로 실제 차감이
  // 여기로 옮겨왔다. 빠뜨리면 예약이 영영 풀리지 않아 같은 돈을 두 번 쓴다.
  it('예약을 소비한다 — 잔액이 실제로 줄어드는 자리다', async () => {
    const m = setUp();

    await handleBetPlaced(m.tx, placedEvent());

    // 잔액과 잠금이 한 문장에서 같은 값만큼 함께 준다. 대상은 이 베팅 행이다.
    expect(m.execRaw).toHaveBeenCalledTimes(1);
    expect(rawParams(m.execRaw)).toEqual([BET_ID]);
    // 소비한 뒤 그 행의 예약 두 칸은 0 이다 (두 번 불려도 0 을 빼게 되어 멱등하다).
    expect(m.betUpdate).toHaveBeenCalledWith({
      where: { id: BET_ID },
      data: { reservedSoft: 0n, reservedHard: 0n },
    });
  });

  it('체크섬 주소로 와도 소문자로 조회한다', async () => {
    const m = setUp();

    await handleBetPlaced(m.tx, placedEvent());

    expect(m.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { walletAddress: BETTOR_A.toLowerCase(), nonce: NONCE },
      }),
    );
  });

  it('개수를 세려고 두 줄을 가져온다 — 유니크 제약이 없다', async () => {
    const m = setUp();

    await handleBetPlaced(m.tx, placedEvent());

    expect(m.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ take: 2 }),
    );
  });

  describe('멱등 — replay 가 매번 지나간다', () => {
    it('같은 로그로 이미 확정된 건은 다시 쓰지 않는다', async () => {
      const m = setUp([
        betRow({
          status: CONFIRMED,
          chainId: CHAIN_ID,
          txHash: TX_HASH,
          logIndex: LOG_INDEX,
        }),
      ]);

      await handleBetPlaced(m.tx, placedEvent());

      expect(m.betUpdate).not.toHaveBeenCalled();
    });

    it('그 경로는 정상이므로 경고를 남기지 않는다', async () => {
      const m = setUp([
        betRow({
          status: CONFIRMED,
          chainId: CHAIN_ID,
          txHash: TX_HASH,
          logIndex: LOG_INDEX,
        }),
      ]);

      await handleBetPlaced(m.tx, placedEvent());

      expect(m.warn).not.toHaveBeenCalled();
    });

    it('다른 로그가 같은 건을 확정했다고 주장하면 경고하고 건너뛴다', async () => {
      const m = setUp([
        betRow({
          status: CONFIRMED,
          chainId: CHAIN_ID,
          txHash: `0x${'b'.repeat(64)}`,
          logIndex: 0,
        }),
      ]);

      await handleBetPlaced(m.tx, placedEvent());

      expect(m.betUpdate).not.toHaveBeenCalled();
      expect(m.warn).toHaveBeenCalled();
    });
  });

  describe('🔴 위험한 경로 — 쓰면 포인트가 생겨난다', () => {
    it('이미 거절된 건에 확정 로그가 오면 쓰지 않는다', async () => {
      const m = setUp([betRow({ status: REJECTED })]);

      await handleBetPlaced(m.tx, placedEvent());

      // 예약은 이미 풀렸다. 여기서 확정하면 해제와 온체인 차감이 동시에 성립한다
      // (ADR-0006 §결과 3).
      expect(m.betUpdate).not.toHaveBeenCalled();
      expect(m.warn).toHaveBeenCalled();
    });

    it('상태값이 아예 낯설어도 쓰지 않는다', async () => {
      const m = setUp([betRow({ status: 'SOMETHING_ELSE' })]);

      await handleBetPlaced(m.tx, placedEvent());

      expect(m.betUpdate).not.toHaveBeenCalled();
    });
  });

  describe('로그와 접수 내용이 다르면 쓰지 않는다', () => {
    it('eventId 가 다르면 건너뛴다', async () => {
      const m = setUp([betRow({ event: { chainEventId: '999' } })]);

      await handleBetPlaced(m.tx, placedEvent());

      expect(m.betUpdate).not.toHaveBeenCalled();
      expect(m.warn).toHaveBeenCalled();
    });

    it('optionIndex 가 다르면 건너뛴다 — 덮어쓰면 접수 원본이 사라진다', async () => {
      const m = setUp([betRow({ optionIndex: 0 })]);

      await handleBetPlaced(m.tx, placedEvent());

      expect(m.betUpdate).not.toHaveBeenCalled();
    });

    it('amount 가 다르면 건너뛴다 — 덮어쓰면 예약한 금액과 어긋난다', async () => {
      const m = setUp([betRow({ amount: 999n })]);

      await handleBetPlaced(m.tx, placedEvent());

      expect(m.betUpdate).not.toHaveBeenCalled();
    });

    it('어긋난 항목을 경고에 모두 담는다', async () => {
      const m = setUp([betRow({ optionIndex: 0, amount: 999n })]);

      await handleBetPlaced(m.tx, placedEvent());

      const message = firstCall<string>(m.warn as unknown as jest.Mock);
      expect(message).toContain('optionIndex');
      expect(message).toContain('amount');
    });
  });

  describe('조회 실패', () => {
    it('접수 건이 없으면 경고하고 건너뛴다', async () => {
      const m = setUp([]);

      await handleBetPlaced(m.tx, placedEvent());

      expect(m.betUpdate).not.toHaveBeenCalled();
      expect(m.warn).toHaveBeenCalled();
    });

    it('같은 논스가 둘이면 첫 줄에 쓰지 않는다', async () => {
      const m = setUp([betRow(), betRow({ id: 56n })]);

      await handleBetPlaced(m.tx, placedEvent());

      expect(m.betUpdate).not.toHaveBeenCalled();
      expect(firstCall<string>(m.warn as unknown as jest.Mock)).toContain(
        '둘 이상',
      );
    });

    it('args 가 깨져 있으면 조회조차 하지 않는다', async () => {
      const m = setUp();

      await handleBetPlaced(m.tx, brokenPlacedEvent({ nonce: '0x3e9' }));

      expect(m.findMany).not.toHaveBeenCalled();
      expect(m.betUpdate).not.toHaveBeenCalled();
    });
  });
});

describe('handleBetRejected', () => {
  it('대기 건을 무효로 바꾸고 사유 코드를 적는다', async () => {
    const m = setUp();

    await handleBetRejected(m.tx, rejectedEvent('INSUFFICIENT_BALANCE'));

    expect(m.betUpdate).toHaveBeenCalledWith({
      where: { id: BET_ID },
      data: { status: REJECTED, failReason: 'INSUFFICIENT_BALANCE' },
    });
  });

  // 증액이 아니라 **해제**다 — 전송이 거절됐으므로 토큰이 나간 적이 없다. 이 차이가
  // 이중 지급을 구조적으로 막는다: 옛 환불은 두 번 실행되면 잔액이 두 번 늘었지만,
  // 해제는 두 번 실행돼도 예약이 이미 0 이면 아무 일도 일어나지 않는다.
  it('잔액을 늘리지 않고 예약만 푼다', async () => {
    const m = setUp();

    await handleBetRejected(m.tx, rejectedEvent());

    expect(rawParams(m.execRaw)).toEqual([BET_ID]);
    expect(m.betUpdate).toHaveBeenCalledWith({
      where: { id: BET_ID },
      data: { reservedSoft: 0n, reservedHard: 0n },
    });
    // 옛 모델의 `pointBalance += amount` 에 해당하는 증액이 없어야 한다.
    expect(m.userUpdate).not.toHaveBeenCalled();
  });

  it('사유 번호가 아니라 코드 문자열을 저장한다', async () => {
    const m = setUp();

    await handleBetRejected(m.tx, rejectedEvent('EVENT_NOT_OPEN'));

    const { data } = firstCall<{ data: { failReason: string } }>(m.betUpdate);
    // 번호(4)가 아니라 코드다 — DB 를 열어 본 사람이 알아볼 수 있어야 한다.
    expect(data.failReason).toBe('EVENT_NOT_OPEN');
    expect(data.failReason).not.toBe(String(reasonNumber('EVENT_NOT_OPEN')));
  });

  describe('표에 없는 사유 번호', () => {
    /** 픽스처는 코드만 받으므로(표 한 벌 원칙) 여기서만 번호를 직접 넣는다. */
    const unknownNumberEvent = () =>
      chainEvent({
        eventName: 'BetRejected',
        args: {
          bettor: BETTOR_A,
          nonce: NONCE,
          reason: '250',
        },
      });

    it('던지지 않는다 — 컨트랙트가 먼저 늘리는 것이 정상 순서다', async () => {
      const m = setUp();

      await expect(
        handleBetRejected(m.tx, unknownNumberEvent()),
      ).resolves.toBeUndefined();
    });

    it('번호를 남긴다 — 빈 값이면 이유가 영구히 사라진다', async () => {
      const m = setUp();

      await handleBetRejected(m.tx, unknownNumberEvent());

      const { data } = firstCall<{ data: { failReason: string } }>(m.betUpdate);
      expect(data.failReason).toBe('UNKNOWN_REASON_250');
    });

    it('그래도 예약은 푼다 — 거절된 것은 사실이다', async () => {
      const m = setUp();

      await handleBetRejected(m.tx, unknownNumberEvent());

      expect(m.execRaw).toHaveBeenCalled();
    });
  });

  describe('멱등 — 잔액이 두 번 늘지 않는다', () => {
    it('이미 거절된 건에는 아무것도 하지 않는다', async () => {
      const m = setUp([betRow({ status: REJECTED })]);

      await handleBetRejected(m.tx, rejectedEvent());

      expect(m.betUpdate).not.toHaveBeenCalled();
      expect(m.userUpdate).not.toHaveBeenCalled();
    });

    it('그 경로는 정상이므로 경고를 남기지 않는다', async () => {
      const m = setUp([betRow({ status: REJECTED })]);

      await handleBetRejected(m.tx, rejectedEvent());

      expect(m.warn).not.toHaveBeenCalled();
    });
  });

  /**
   * 거절 알림 적재 (S15P21A503-871).
   *
   * 알림 줄이 실제로 남는지는 실 DB 가 봐야 하므로
   * `test/bet-confirm-reject.integration-spec.ts` 가 맡는다. 여기서 보는 것은 **가드 밖으로
   * 새지 않았는가** 하나다 — `appendNotification` 은 중복을 스스로 막지 않아서, 이 핸들러의
   * 상태 게이트가 유일한 방어선이다. 그리고 *"안 불렀다"* 는 목으로만 증명된다.
   */
  describe('거절 알림 적재', () => {
    it('거절한 사용자 앞으로 BET_REJECTED 를 남긴다', async () => {
      const m = setUp();

      await handleBetRejected(m.tx, rejectedEvent());

      expect(m.notificationCreateMany).toHaveBeenCalledWith({
        data: [
          {
            userId: USER_ID,
            type: 'BET_REJECTED',
            targetId: BET_ID,
            // 🔴 재활용(S15P21A503-315)이 같은 `bets.id` 를 되살리므로, 논스가 빠지면
            // 재거절 알림이 유니크에 걸려 사라진다 (S15P21A503-902).
            dedupeKey: NONCE,
          },
        ],
        skipDuplicates: true,
      });
    });

    it('🔴 이미 거절된 건을 재처리해도 줄이 늘지 않는다', async () => {
      const m = setUp([betRow({ status: REJECTED })]);

      await handleBetRejected(m.tx, rejectedEvent());

      expect(m.notificationCreateMany).not.toHaveBeenCalled();
    });

    it('🔴 확정된 건에 거절 로그가 와도 남기지 않는다', async () => {
      const m = setUp([betRow({ status: CONFIRMED, chainId: CHAIN_ID })]);

      await handleBetRejected(m.tx, rejectedEvent());

      expect(m.notificationCreateMany).not.toHaveBeenCalled();
    });
  });

  describe('🔴 위험한 경로 — 쓰면 체결된 돈이 돌아간다', () => {
    it('이미 확정된 건에 거절 로그가 오면 잔액을 건드리지 않는다', async () => {
      const m = setUp([betRow({ status: CONFIRMED, chainId: CHAIN_ID })]);

      await handleBetRejected(m.tx, rejectedEvent());

      expect(m.userUpdate).not.toHaveBeenCalled();
      expect(m.betUpdate).not.toHaveBeenCalled();
      expect(m.warn).toHaveBeenCalled();
    });
  });

  describe('조회 실패', () => {
    it('접수 건이 없으면 잔액을 건드리지 않는다', async () => {
      const m = setUp([]);

      await handleBetRejected(m.tx, rejectedEvent());

      expect(m.userUpdate).not.toHaveBeenCalled();
      expect(m.warn).toHaveBeenCalled();
    });

    it('같은 논스가 둘이면 건너뛴다', async () => {
      const m = setUp([betRow(), betRow({ id: 56n })]);

      await handleBetRejected(m.tx, rejectedEvent());

      expect(m.userUpdate).not.toHaveBeenCalled();
    });

    it('args 가 깨져 있으면 조회조차 하지 않는다', async () => {
      const m = setUp();

      await handleBetRejected(
        m.tx,
        chainEvent({
          eventName: 'BetRejected',
          args: { bettor: BETTOR_A, nonce: NONCE },
        }),
      );

      expect(m.findMany).not.toHaveBeenCalled();
    });
  });
});

describe('두 핸들러 공통 — 던지지 않는다 (완료 기준: 인덱서를 세우지 않는다)', () => {
  const broken: [string, NormalizedChainEvent][] = [
    ['args 가 비어 있다', chainEvent({ eventName: 'BetPlaced', args: {} })],
    ['nonce 가 16진수다', brokenPlacedEvent({ nonce: '0x3e9' })],
    ['amount 가 number 다', brokenPlacedEvent({ amount: 300 })],
    ['bettor 가 주소가 아니다', brokenPlacedEvent({ bettor: 'nope' })],
    ['eventId 가 빈 문자열이다', brokenPlacedEvent({ eventId: '' })],
    [
      'optionIndex 가 uint8 을 넘는다',
      brokenPlacedEvent({ optionIndex: '256' }),
    ],
  ];

  it.each(broken)('BetPlaced — %s', async (_label, event) => {
    const m = setUp([]);

    await expect(handleBetPlaced(m.tx, event)).resolves.toBeUndefined();
  });

  it('BetRejected — args 가 비어 있어도 던지지 않는다', async () => {
    const m = setUp([]);

    await expect(
      handleBetRejected(
        m.tx,
        chainEvent({ eventName: 'BetRejected', args: {} }),
      ),
    ).resolves.toBeUndefined();
  });

  it('조회가 던지면 그것은 그대로 올라간다 — DB 오류는 삼키지 않는다', async () => {
    const m = setUp();
    m.findMany.mockRejectedValue(new Error('db down'));

    // 인덱서 트랜잭션이 롤백되어야 하는 종류다. 파싱 실패와 구분한다.
    await expect(handleBetPlaced(m.tx, placedEvent())).rejects.toThrow(
      'db down',
    );
  });
});
