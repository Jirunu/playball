import { Logger } from '@nestjs/common';
import { computeMetadataHash } from '@app/shared';
import type { NormalizedChainEvent } from '../../clients/chain/chain.port';
import type { Prisma } from '../../generated/prisma/client';
import { handleEventCreated } from './event-created';

/**
 * `handleEventCreated` 의 **건너뛰는 경로**를 본다.
 *
 * 결합이 실제로 되는지는 DB 가 있어야 확인할 수 있어서
 * `be/test/event-created.integration-spec.ts` 가 맡는다. 여기서는 DB 없이 빠르게 볼 수
 * 있는 것만 본다 — **이상 상황에서 쓰지 않고, 던지지 않는가**(완료 기준 ④).
 *
 * 목을 쓰는 이유가 하나 더 있다. "쓰지 않았다" 는 **호출이 없었다** 는 사실이라,
 * 실 DB 로 확인하면 "행이 없다" 까지만 알 수 있고 upsert 를 시도했다가 실패한 것과
 * 구분되지 않는다.
 */

const PENDING_TITLE = '두산 vs LG';
const PENDING_DESCRIPTION = '잠실 홈경기';
const PENDING_LABELS = ['두산 베어스', 'LG 트윈스'];
const PENDING_STARTS_AT = new Date('2026-09-10T09:00:00.000Z');

/** 대기소 한 줄. `labels` 와 `gameId` 를 시험마다 갈아 끼운다. */
function pendingRow(
  labels = JSON.stringify(PENDING_LABELS),
  gameId: bigint | null = null,
) {
  return {
    id: 1n,
    // 온체인 커밋 해시이자 결합 키 (S15P21A503-264).
    metadataHash: MATCHING_HASH,
    category: 'KBO',
    title: PENDING_TITLE,
    description: PENDING_DESCRIPTION,
    labels,
    startsAt: PENDING_STARTS_AT,
    createdBy: 7n,
    // 자동 생성 이벤트에만 채워진다 (S15P21A503-488). 기본값은 관리자 수동 생성.
    gameId,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

/** 대기소 메타로 실제 계산한 해시. 정상 경로는 이 값이 로그에 실려 온다. */
const MATCHING_HASH = computeMetadataHash({
  title: PENDING_TITLE,
  description: PENDING_DESCRIPTION,
  labels: PENDING_LABELS,
  startsAt: PENDING_STARTS_AT,
});

function chainEvent(args: Record<string, unknown>): NormalizedChainEvent {
  return {
    chainId: 31337,
    blockNumber: 10n,
    blockHash: '0xb',
    txHash: '0xt',
    logIndex: 0,
    address: '0xmarket',
    eventName: 'EventCreated',
    args,
  };
}

/** 정상 args. 시험마다 한 칸씩 망가뜨린다. */
function validArgs(overrides: Record<string, unknown> = {}) {
  return {
    eventId: '1',
    metadataHash: MATCHING_HASH,
    closesAt: '1757500000',
    optionCount: '2',
    minBet: '1000',
    maxBet: '100000',
    ...overrides,
  };
}

type Mocks = {
  tx: Prisma.TransactionClient;
  findUnique: jest.Mock;
  eventUpsert: jest.Mock;
  optionUpsert: jest.Mock;
  gameUpdateMany: jest.Mock;
};

/**
 * 핸들러가 실제로 부르는 네 메서드만 세운다.
 *
 * `Prisma.TransactionClient` 전체를 흉내내지 않는다 — 나머지를 채워도 이 테스트가
 * 보는 것이 늘지 않고, 스키마가 바뀔 때마다 목을 고쳐야 한다.
 */
function setUp(pending: ReturnType<typeof pendingRow> | null): Mocks {
  const findUnique = jest.fn().mockResolvedValue(pending);
  const eventUpsert = jest.fn().mockResolvedValue({ id: 42n });
  const optionUpsert = jest.fn().mockResolvedValue({});
  const gameUpdateMany = jest.fn().mockResolvedValue({ count: 1 });

  const tx = {
    pendingEventMetadata: { findUnique },
    bettingEvent: { upsert: eventUpsert },
    bettingOption: { upsert: optionUpsert },
    kboGame: { updateMany: gameUpdateMany },
  } as unknown as Prisma.TransactionClient;

  return { tx, findUnique, eventUpsert, optionUpsert, gameUpdateMany };
}

describe('handleEventCreated', () => {
  beforeEach(() => {
    // 이상 상황마다 warn 이 나간다. 테스트 출력을 더럽히지 않으려고 막되,
    // "경고를 남겼는가" 자체가 완료 기준이라 호출은 확인한다.
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('정상 결합', () => {
    it('metadataHash 로 대기 줄을 조회한다', async () => {
      const m = setUp(pendingRow());

      await handleEventCreated(m.tx, chainEvent(validArgs()));

      expect(m.findUnique).toHaveBeenCalledWith({
        where: { metadataHash: MATCHING_HASH },
      });
    });

    it('betting_events 를 한 번, betting_options 를 optionCount 만큼 upsert 한다', async () => {
      const m = setUp(pendingRow());

      await handleEventCreated(m.tx, chainEvent(validArgs()));

      expect(m.eventUpsert).toHaveBeenCalledTimes(1);
      expect(m.optionUpsert).toHaveBeenCalledTimes(2);
    });

    it('대기소의 표시 메타와 로그의 숫자를 함께 싣는다', async () => {
      const m = setUp(pendingRow());

      await handleEventCreated(m.tx, chainEvent(validArgs()));

      expect(m.eventUpsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { chainEventId: '1' },
          create: expect.objectContaining({
            // 대기소에서
            title: PENDING_TITLE,
            description: PENDING_DESCRIPTION,
            startsAt: PENDING_STARTS_AT,
            createdBy: 7n,
            // 로그에서 — 문자열이 BigInt·Date 로 흡수됐는지까지 본다
            minBet: 1000n,
            maxBet: 100000n,
            closesAt: new Date(1757500000 * 1000),
            status: 'OPEN',
          }) as unknown,
        }),
      );
    });

    it('선택지 라벨이 배열 순서대로 들어간다', async () => {
      const m = setUp(pendingRow());

      await handleEventCreated(m.tx, chainEvent(validArgs()));

      // jest.Mock 의 mock.calls 는 any[][] 다. 여기서 한 번만 좁힌다 —
      // 원소마다 캐스트하면 no-unsafe-member-access 가 매번 걸린다.
      const calls = m.optionUpsert.mock.calls as [
        { create: { optionIndex: number; label: string } },
      ][];
      const labels = calls.map(([arg]) => [
        arg.create.optionIndex,
        arg.create.label,
      ]);
      expect(labels).toEqual([
        [0, '두산 베어스'],
        [1, 'LG 트윈스'],
      ]);
    });

    // 완료 기준 후반부(S15P21A503-488). 실제로 행이 바뀌는지는 DB 가 있어야 보이므로
    // `be/test/event-created.integration-spec.ts` 가 맡고, 여기서는 **경로 선택**을 본다 —
    // 대기 줄의 gameId 를 따라가는가, 없으면 아예 부르지 않는가.
    describe('경기 줄 연결', () => {
      it('대기 줄에 경기가 적혀 있으면 그 경기에 이벤트를 연결한다', async () => {
        const m = setUp(pendingRow(undefined, 7n));

        await handleEventCreated(m.tx, chainEvent(validArgs()));

        expect(m.gameUpdateMany).toHaveBeenCalledWith({
          where: { id: 7n },
          data: { bettingEventId: 42n },
        });
      });

      // 관리자가 손으로 만든 이벤트. 이쪽이 지금까지의 유일한 생성 경로다.
      it('경기가 적혀 있지 않으면 경기 테이블을 건드리지 않는다', async () => {
        const m = setUp(pendingRow());

        await handleEventCreated(m.tx, chainEvent(validArgs()));

        expect(m.eventUpsert).toHaveBeenCalledTimes(1);
        expect(m.gameUpdateMany).not.toHaveBeenCalled();
      });
    });

    // 대기 줄은 DB 원본이고, 지우면 replay 가 결합할 메타를 잃는다.
    it('대기 줄을 지우지 않는다', async () => {
      const m = setUp(pendingRow());
      // delete 를 세우지 않았으므로, 부르면 TypeError 로 이 테스트가 깨진다.

      await expect(
        handleEventCreated(m.tx, chainEvent(validArgs())),
      ).resolves.toBeUndefined();
    });
  });

  // 이 블록 전체가 완료 기준 ④ 이다 — **어느 경우에도 던지지 않고, 쓰지 않는다.**
  describe('건너뛰는 경로', () => {
    const cases: [
      name: string,
      build: () => Mocks,
      event: NormalizedChainEvent,
    ][] = [
      [
        'args 가 파싱되지 않으면',
        () => setUp(pendingRow()),
        // optionCount 가 uint8 상한을 넘는다
        chainEvent(validArgs({ optionCount: '256' })),
      ],
      [
        'args 에 필드가 빠져 있으면',
        () => setUp(pendingRow()),
        chainEvent({ eventId: '1' }),
      ],
      ['대기 줄이 없으면', () => setUp(null), chainEvent(validArgs())],
      [
        'labels 가 JSON 이 아니면',
        () => setUp(pendingRow('두산 베어스|LG 트윈스')),
        chainEvent(validArgs()),
      ],
      [
        'labels 가 배열이 아니면',
        () => setUp(pendingRow('"두산 베어스"')),
        chainEvent(validArgs()),
      ],
      [
        'labels 원소가 문자열이 아니면',
        () => setUp(pendingRow('[1,2]')),
        chainEvent(validArgs()),
      ],
      [
        '메타 해시가 다르면',
        () => setUp(pendingRow()),
        chainEvent(validArgs({ metadataHash: `0x${'1'.repeat(64)}` })),
      ],
      [
        '선택지 개수가 로그와 다르면',
        () => setUp(pendingRow()),
        chainEvent(validArgs({ optionCount: '3' })),
      ],
    ];

    it.each(cases)(
      '%s 던지지 않고 아무것도 쓰지 않는다',
      async (_name, build, event) => {
        const m = build();

        await expect(handleEventCreated(m.tx, event)).resolves.toBeUndefined();

        expect(m.eventUpsert).not.toHaveBeenCalled();
        expect(m.optionUpsert).not.toHaveBeenCalled();
        expect(m.gameUpdateMany).not.toHaveBeenCalled();
      },
    );

    it.each(cases)('%s 경고를 남긴다', async (_name, build, event) => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const m = build();

      await handleEventCreated(m.tx, event);

      expect(warn).toHaveBeenCalled();
    });
  });

  // 대기소의 메타가 바뀌면 해시가 달라져 결합이 막힌다 — 이것이 바꿔치기 검출이다.
  describe('메타 바꿔치기 검출', () => {
    it.each([
      ['제목', { title: '조작된 제목' }],
      ['설명', { description: '조작된 설명' }],
      ['라벨 내용', { labels: JSON.stringify(['두산 베어스', '한화 이글스']) }],
      // 순서가 해시에 들어간다 (metadata-hash.ts)
      ['라벨 순서', { labels: JSON.stringify(['LG 트윈스', '두산 베어스']) }],
      ['시작 시각', { startsAt: new Date('2026-09-11T09:00:00.000Z') }],
    ])('%s 이 바뀌면 결합하지 않는다', async (_what, tampered) => {
      const m = setUp({ ...pendingRow(), ...tampered });

      await handleEventCreated(m.tx, chainEvent(validArgs()));

      expect(m.eventUpsert).not.toHaveBeenCalled();
    });
  });
});
