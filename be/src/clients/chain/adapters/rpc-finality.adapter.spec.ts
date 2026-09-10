import { Logger } from '@nestjs/common';
import type { JsonRpcProvider } from 'ethers';
import { RpcFinalityAdapter } from './rpc-finality.adapter';

/**
 * `finalized` 전환(S15P21A503-430)이 넣은 것은 **전부 런타임 분기**다 — 지원 판정 · 캐시 ·
 * 폴백. 테스트가 없으면 미지원 경로가 실제 미지원 노드를 만나기 전까지 한 번도 실행되지
 * 않고, 그때는 이미 확정 판정이 멈춰 있다.
 *
 * 판정 **규칙** 자체는 여기서 보지 않는다 — `finality.decision.spec.ts` 의 몫이다.
 * 여기서 보는 것은 *"어떤 숫자를 경계로 넘겼는가"* 와 *"노드에 몇 번 물었는가"* 다.
 */

const CHAIN_ID = 80002;
const CONFIRMATIONS = 64;
const REORG_WATCH_BLOCKS = 500;

const RECORDED_HASH = `0x${'a'.repeat(64)}`;
const OTHER_HASH = `0x${'b'.repeat(64)}`;

/** 노드가 준 블록. 어댑터가 보는 두 필드만 담는다. */
function block(number: number, hash: string | null = RECORDED_HASH) {
  return { number, hash };
}

interface FakeNode {
  /** `finalized` 태그 응답. `'unsupported'` 는 노드가 에러로 거절하는 상황 */
  finalized: number | null | 'unsupported';
  /** `getBlockNumber()` 응답. `'down'` 은 노드에 닿지 못하는 상황 */
  latest: number | 'down';
  /** 대상 높이의 블록 */
  target?: ReturnType<typeof block> | null;
}

/**
 * 가짜 provider 를 만든다.
 *
 * @param node - 노드가 어떻게 답할지
 * @returns provider 와 호출을 세는 jest mock 들
 */
function fakeProvider(node: FakeNode) {
  const getBlock = jest.fn((tag: string | bigint) => {
    if (tag === 'finalized') {
      if (node.finalized === 'unsupported') {
        return Promise.reject(
          new Error(
            'the method eth_getBlockByNumber does not support finalized',
          ),
        );
      }
      return Promise.resolve(
        node.finalized === null ? null : block(node.finalized),
      );
    }
    return Promise.resolve(
      node.target === undefined ? block(100) : node.target,
    );
  });

  const getBlockNumber = jest.fn(() =>
    node.latest === 'down'
      ? Promise.reject(new Error('ECONNREFUSED'))
      : Promise.resolve(node.latest),
  );

  const provider = { getBlock, getBlockNumber } as unknown as JsonRpcProvider;
  return { provider, getBlock, getBlockNumber };
}

/**
 * 어댑터를 만든다.
 *
 * @param node - 가짜 노드 설정
 * @returns 어댑터와 mock 들
 */
function makeAdapter(node: FakeNode) {
  const fake = fakeProvider(node);
  const adapter = new RpcFinalityAdapter(
    fake.provider,
    CHAIN_ID,
    CONFIRMATIONS,
    REORG_WATCH_BLOCKS,
  );
  return { adapter, ...fake };
}

/** `finalized` 태그로 물어본 횟수 */
function finalizedCalls(getBlock: jest.Mock): number {
  return getBlock.mock.calls.filter(([tag]) => tag === 'finalized').length;
}

describe('RpcFinalityAdapter', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('finalized 태그를 주는 노드', () => {
    it('경계 이하의 블록은 FINAL — 확인 수를 채우지 않아도 된다', async () => {
      // 깊이는 1 뿐이라 옛 규칙(64)이었다면 PENDING 이다.
      const { adapter } = makeAdapter({ finalized: 100, latest: 101 });

      await expect(adapter.check(CHAIN_ID, 100n, RECORDED_HASH)).resolves.toBe(
        'FINAL',
      );
    });

    it('경계를 넘은 블록은 PENDING', async () => {
      const { adapter } = makeAdapter({
        finalized: 99,
        latest: 200,
        target: block(100),
      });

      await expect(adapter.check(CHAIN_ID, 100n, RECORDED_HASH)).resolves.toBe(
        'PENDING',
      );
    });

    /** 🔴 요구사항 4 — 경계가 결정적이어도 우리가 기록한 해시가 맞는지는 봐야 한다. */
    it('경계 이하라도 해시가 다르면 REORGED', async () => {
      const { adapter } = makeAdapter({
        finalized: 200,
        latest: 200,
        target: block(100, OTHER_HASH),
      });

      await expect(adapter.check(CHAIN_ID, 100n, RECORDED_HASH)).resolves.toBe(
        'REORGED',
      );
    });

    it('최신 블록 번호를 묻지 않는다 — 경계를 태그가 직접 준다', async () => {
      const { adapter, getBlockNumber } = makeAdapter({
        finalized: 100,
        latest: 101,
      });

      await adapter.check(CHAIN_ID, 100n, RECORDED_HASH);
      await adapter.check(CHAIN_ID, 100n, RECORDED_HASH);

      // 첫 호출의 지원 판정에서 한 번 함께 던지고, 그 뒤로는 부르지 않는다.
      expect(getBlockNumber).toHaveBeenCalledTimes(1);
    });
  });

  describe('finalized 태그를 주지 않는 노드 — 확인 수로 폴백한다', () => {
    it('경계가 최신 − CHAIN_CONFIRMATIONS 로 잡힌다', async () => {
      // 최신 164 − 확인 수 64 = 경계 100. 블록 100 은 딱 채운다.
      const { adapter } = makeAdapter({
        finalized: 'unsupported',
        latest: 164,
        target: block(100),
      });

      await expect(adapter.check(CHAIN_ID, 100n, RECORDED_HASH)).resolves.toBe(
        'FINAL',
      );
    });

    it('한 블록 모자라면 PENDING', async () => {
      const { adapter } = makeAdapter({
        finalized: 'unsupported',
        latest: 163,
        target: block(100),
      });

      await expect(adapter.check(CHAIN_ID, 100n, RECORDED_HASH)).resolves.toBe(
        'PENDING',
      );
    });

    it('태그가 null 로 와도 미지원으로 본다', async () => {
      const { adapter } = makeAdapter({
        finalized: null,
        latest: 164,
        target: block(100),
      });

      await expect(adapter.check(CHAIN_ID, 100n, RECORDED_HASH)).resolves.toBe(
        'FINAL',
      );
    });

    /** 요구사항 2 — 매 판정마다 시도하면 미지원 노드의 RPC 가 두 배가 된다. */
    it('지원 여부를 한 번만 묻는다', async () => {
      const { adapter, getBlock } = makeAdapter({
        finalized: 'unsupported',
        latest: 164,
        target: block(100),
      });

      await adapter.check(CHAIN_ID, 100n, RECORDED_HASH);
      await adapter.check(CHAIN_ID, 100n, RECORDED_HASH);
      await adapter.check(CHAIN_ID, 100n, RECORDED_HASH);

      expect(finalizedCalls(getBlock)).toBe(1);
    });

    /** 요구사항 3 */
    it('warn 을 한 번만 남긴다', async () => {
      const { adapter } = makeAdapter({
        finalized: 'unsupported',
        latest: 164,
        target: block(100),
      });

      await adapter.check(CHAIN_ID, 100n, RECORDED_HASH);
      await adapter.check(CHAIN_ID, 100n, RECORDED_HASH);

      const unsupported = warn.mock.calls.filter(([message]) =>
        String(message).includes('finalized 블록 태그를 지원하지 않는'),
      );
      expect(unsupported).toHaveLength(1);
    });
  });

  describe('노드에 닿지 못하면 아무 결론도 내리지 않는다', () => {
    it('둘 다 실패하면 UNKNOWN', async () => {
      const { adapter } = makeAdapter({
        finalized: 'unsupported',
        latest: 'down',
      });

      await expect(adapter.check(CHAIN_ID, 100n, RECORDED_HASH)).resolves.toBe(
        'UNKNOWN',
      );
    });

    /**
     * 🔴 **일시적 장애를 "미지원" 으로 굳히지 않는다.** 굳혀 버리면 첫 틱의 네트워크 오류
     * 하나가 재시작 전까지 결정적 최종성을 영구히 끈다.
     */
    it('둘 다 실패한 뒤 노드가 살아나면 finalized 로 판정한다', async () => {
      const node: FakeNode = {
        finalized: 'unsupported',
        latest: 'down',
        target: block(100),
      };
      const fake = fakeProvider(node);
      const adapter = new RpcFinalityAdapter(
        fake.provider,
        CHAIN_ID,
        CONFIRMATIONS,
        REORG_WATCH_BLOCKS,
      );

      await expect(adapter.check(CHAIN_ID, 100n, RECORDED_HASH)).resolves.toBe(
        'UNKNOWN',
      );

      node.finalized = 100;
      node.latest = 101;

      await expect(adapter.check(CHAIN_ID, 100n, RECORDED_HASH)).resolves.toBe(
        'FINAL',
      );
    });

    it('대상 높이의 블록이 없으면 UNKNOWN', async () => {
      const { adapter } = makeAdapter({
        finalized: 200,
        latest: 200,
        target: null,
      });

      await expect(adapter.check(CHAIN_ID, 100n, RECORDED_HASH)).resolves.toBe(
        'UNKNOWN',
      );
    });

    it('다른 체인의 관측값은 UNKNOWN', async () => {
      const { adapter, getBlock } = makeAdapter({
        finalized: 200,
        latest: 200,
      });

      await expect(adapter.check(31337, 100n, RECORDED_HASH)).resolves.toBe(
        'UNKNOWN',
      );
      expect(getBlock).not.toHaveBeenCalled();
    });
  });

  describe('getReorgWatchFloor', () => {
    it('지원 노드에서는 finalized 번호가 그대로 하한이다', async () => {
      const { adapter } = makeAdapter({ finalized: 1_000, latest: 1_005 });

      await expect(adapter.getReorgWatchFloor(CHAIN_ID)).resolves.toBe(1_000n);
    });

    /**
     * 🔴 폴백에서는 **확정 경계보다 깊어야 한다.** 확인 수 규칙은 확률적이라 이미 `FINAL`
     * 로 찍은 블록도 다시 봐야 하는데, 하한을 경계(최신 − 64)에 맞추면 그 블록이 재검사
     * 대상에서 빠져 재조직을 영영 못 잡는다.
     */
    it('미지원 노드에서는 최신 − REORG_WATCH_BLOCKS 로 폴백한다', async () => {
      const { adapter } = makeAdapter({
        finalized: 'unsupported',
        latest: 1_000,
      });

      await expect(adapter.getReorgWatchFloor(CHAIN_ID)).resolves.toBe(500n);
    });

    it('감시 창보다 체인이 짧으면 0 — 음수로 내려가지 않는다', async () => {
      const { adapter } = makeAdapter({
        finalized: 'unsupported',
        latest: 300,
      });

      await expect(adapter.getReorgWatchFloor(CHAIN_ID)).resolves.toBe(0n);
    });

    /** `0n` 이 아니라 `null` 이다 — `0n` 은 *"전부 감시 대상"* 이라는 뜻이다. */
    it('노드에 닿지 못하면 null', async () => {
      const { adapter } = makeAdapter({
        finalized: 'unsupported',
        latest: 'down',
      });

      await expect(adapter.getReorgWatchFloor(CHAIN_ID)).resolves.toBeNull();
    });

    it('다른 체인이면 null', async () => {
      const { adapter } = makeAdapter({ finalized: 1_000, latest: 1_005 });

      await expect(adapter.getReorgWatchFloor(31337)).resolves.toBeNull();
    });
  });
});
