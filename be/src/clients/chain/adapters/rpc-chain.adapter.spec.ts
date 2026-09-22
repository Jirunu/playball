import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Interface,
  getAddress,
  type FetchRequest,
  type InterfaceAbi,
} from 'ethers';
import { DEFAULT_READ_RPC_OPTIONS } from './rpc-connection';
import {
  MARKET_EVENT_FRAGMENTS,
  PLAYER_CARD_EVENT_FRAGMENTS,
  TOKEN_EVENT_FRAGMENTS,
  WATCHED_EVENT_NAMES,
} from '../watched-events';
import { RpcChainAdapter, WATCHED_EVENTS } from './rpc-chain.adapter';

// 어댑터는 전체 ABI 를 들고 오지 않고 필요한 이벤트만 문자열로 선언한다.
// 그 대가로 "컨트랙트가 바뀌었는데 백엔드는 모르는" 상태가 가능해진다.
//
// 두 겹으로 막는다.
//   1. topic0 고정값        — 선언이 조용히 바뀌는 것을 막는다 (아래 첫 describe)
//   2. 커밋된 ABI 와 대조   — 선언이 컨트랙트와 갈라지는 것을 막는다 (파일 끝 describe)
//
// 2번은 S15P21A503-151 이 contracts/abi/*.json 을 커밋하면서 가능해졌다. 그전에는
// 대조 대상 자체가 없어서 1번뿐이었다. 1번만으로는 부족하다 — 컨트랙트를 고치고
// 컨트랙트 쪽 테스트만 갱신한 커밋이 여기를 그대로 통과한다.
//
// 실제 **배포된** 컨트랙트와의 대조(주소·배포블록 포함)는 여전히
// S15P21A503-160(실체인 전환 검증)이 맡는다. 여기서 보는 것은 배포가 아니라 계약 정의다.
describe('감시 이벤트 선언', () => {
  const iface = new Interface(WATCHED_EVENTS);

  function declaredNames(): string[] {
    const names: string[] = [];
    iface.forEachEvent((e) => names.push(e.name));
    return names;
  }

  // topic0 은 keccak256(시그니처) 다. 인자 타입이 하나만 달라도 값이 바뀐다.
  // 출처: Phase 0 합의 가이드 D1.
  const FROZEN_TOPIC0: Record<string, string> = {
    EventCreated:
      '0xe14b7e8329ada7dd8d79ef7726e5a4c080af9c4c0f1ffa2dbf0909f8cb0375a8',
    BetPlaced:
      '0xbfcd8f4e47cc529f86cdc7eab8fb80e015a298e021fcaee72df1f76dd57cf487',
    BetRejected:
      '0x53c50020be48a1e8238c11cc7cdf97dc9cd401b6f35f0136abd8d93f9669e5b4',
    EventSettled:
      '0x6b978324d7d0c11d42767c875544ad834f704d4f86a36a659424b71f66dbaaad',
    EventCancelled:
      '0xdc3cb569b066460f4a22dffa05317bdcce5d3826382ed49a21f13e5fa2063d39',
    Claimed:
      '0x4ec90e965519d92681267467f775ada5bd214aa92c0dc93d90a5e880ce9ed026',
    Refunded:
      '0x7ca5472b7ea78c2c0141c5a12ee6d170cf4ce8ed06be3d22c8252ddfc7a6a2c4',
    Withdrawn:
      '0x92ccf450a286a957af52509bc1c9939d1a6a481783e142e41e2499f0bb66ebc6',
    Transfer:
      '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
    CardMinted:
      '0xd8734743ed0c1c7547379b55d892e5cea71bc5371832ffa4149a506fbc1aa6d0',
  };

  it('CardMinted 의 topic0 이 Transfer 와 다르다 (S15P21A503-757)', () => {
    // 🔴 이 이벤트를 쓰는 이유 자체가 **ERC-721 Transfer 와 topic0 가 겹치기 때문**이다
    // (ADR-0015 §결정 5). 값이 같아지면 겹침을 피하려던 설계가 무너지고, 카드 발행이
    // 다시 충전 연결 경로로 흘러든다.
    expect(FROZEN_TOPIC0.CardMinted).not.toBe(FROZEN_TOPIC0.Transfer);
  });

  it.each(Object.keys(FROZEN_TOPIC0))(
    '%s 의 topic0 이 고정값과 같다',
    (name) => {
      const event = iface.getEvent(name);

      expect(event).not.toBeNull();
      expect(event?.topicHash).toBe(FROZEN_TOPIC0[name]);
    },
  );

  it('감시 이름 10종에 조각이 모두 있다', () => {
    // 조각이 없는 이벤트는 로그가 와도 조용히 버려진다.
    // 어댑터가 부팅 경고를 내지만, 경고는 막는 장치가 아니라 알리는 장치다.
    const declared = new Set(declaredNames());
    const missing = WATCHED_EVENT_NAMES.filter((n) => !declared.has(n));

    expect(missing).toEqual([]);
  });

  it('선언한 조각의 이름이 모두 감시 목록에 있다', () => {
    // 목록에 없는 이름을 조각으로 선언하면, 그 이벤트는 원장에 들어가지만
    // 아무도 그것을 기다리지 않는다 — 오탈자가 이렇게 숨는다.
    for (const name of declaredNames()) {
      expect(WATCHED_EVENT_NAMES).toContain(name);
    }
  });

  it('조각 개수와 선언 개수가 같다 — 중복 선언이 없다', () => {
    expect(declaredNames()).toHaveLength(
      MARKET_EVENT_FRAGMENTS.length +
        TOKEN_EVENT_FRAGMENTS.length +
        PLAYER_CARD_EVENT_FRAGMENTS.length,
    );
  });

  describe('indexed 배치', () => {
    // indexed 필드는 로그의 topics 로, 나머지는 data 로 간다.
    // 이 배치가 틀리면 **topic0 은 맞는데 디코딩 값이 어긋난다** —
    // 조각이 아예 없는 것보다 찾기 어려운 실패다.
    function shape(name: string): string[] | undefined {
      return iface
        .getEvent(name)
        ?.inputs.map((x) => `${x.name}:${String(Boolean(x.indexed))}`);
    }

    it('eventId 로 특정 이벤트의 로그만 골라 받을 수 있다', () => {
      // 이벤트 상세 화면이 이 필터에 기댄다.
      expect(shape('EventCreated')?.[0]).toBe('eventId:true');
      expect(shape('BetPlaced')?.[0]).toBe('eventId:true');
      expect(shape('EventSettled')?.[0]).toBe('eventId:true');
      expect(shape('EventCancelled')?.[0]).toBe('eventId:true');
    });

    it('지갑 주소로 내 이력만 골라 받을 수 있다', () => {
      expect(shape('BetPlaced')?.[1]).toBe('bettor:true');
      expect(shape('BetRejected')?.[0]).toBe('bettor:true');
      expect(shape('Claimed')?.[1]).toBe('user:true');
      expect(shape('Refunded')?.[1]).toBe('user:true');
      expect(shape('Withdrawn')?.[0]).toBe('user:true');
    });

    it('민팅·소각을 가려내려면 Transfer 의 from·to 가 indexed 여야 한다', () => {
      // 민팅은 from = 0x0, 소각은 to = 0x0 이다(S15P21A503-173).
      expect(shape('Transfer')).toEqual([
        'from:true',
        'to:true',
        'value:false',
      ]);
    });

    it('BetRejected 에는 eventId 가 없다 — 배치 거절은 이벤트 단위가 아니다', () => {
      // 거절은 (bettor, nonce) 로 접수 건을 되짚는다. txHash 로 매칭하지 않는다 —
      // 트랜잭션이 교체되면 해시가 바뀌지만 nonce 는 안 바뀐다.
      expect(shape('BetRejected')).toEqual([
        'bettor:true',
        'nonce:false',
        'reason:false',
      ]);
    });
  });
});

// S15P21A503-151 이 커밋한 확정 ABI 와 대조한다.
//
// 위 FROZEN_TOPIC0 은 "백엔드 선언이 안 바뀌었나" 만 본다. 컨트랙트가 바뀌어도
// watched-events.ts 를 안 건드리면 그대로 통과한다 — 그러면 인덱서가 로그를
// **에러 없이** 한 건도 못 받는 상태가 된다. 여기서 그 틈을 막는다.
//
// 런타임이 아니라 테스트 시점 import 다. 어댑터는 여전히 조각만 들고 돌고,
// 백엔드 이미지에 contracts/ 는 없다.
//
// ⚠️ **컨트랙트만 바뀐 커밋에서는 이 검사가 CI 에서 돌지 않는다** (S15P21A503-267).
// GitLab CI 시절에는 `.gitlab-ci.yml` 의 changes: 에 contracts/**/* 가 있어 돌았지만
// (S15P21A503-261), Jenkins 로 이관하면서 infra/jenkins/has-changes.sh 의 be 패턴에
// contracts/ 가 없어 be-ci 가 깨어나지 않는다. 그 커밋은 contracts-ci 만 돈다.
// 인계: S15P21A503-245 코멘트의 구멍 E.
describe('감시 이벤트가 커밋된 컨트랙트 ABI 와 일치한다', () => {
  function committed(
    name: 'PredictionMarket' | 'PointToken' | 'PlayerCard',
  ): Interface {
    const path = join(__dirname, `../../../../../contracts/abi/${name}.json`);
    return new Interface(
      JSON.parse(readFileSync(path, 'utf8')) as InterfaceAbi,
    );
  }

  const market = committed('PredictionMarket');
  const token = committed('PointToken');
  const playerCard = committed('PlayerCard');
  const declared = new Interface([
    ...MARKET_EVENT_FRAGMENTS,
    ...TOKEN_EVENT_FRAGMENTS,
    ...PLAYER_CARD_EVENT_FRAGMENTS,
  ]);

  const declaredIn = (fragments: readonly string[], name: string): boolean =>
    fragments.some((f) => f.includes(`event ${name}(`));

  /**
   * 이벤트가 어느 컨트랙트 것인지는 카탈로그가 이미 나눠 놓았다.
   *
   * ⚠️ **`Transfer` 는 토큰 쪽으로 간다.** PlayerCard 에도 같은 이름이 있지만(ERC-721) 우리가
   * 선언한 모양은 ERC-20 것이고, 카드 쪽 `Transfer` 는 어댑터가 topic 개수로 가려내
   * 건너뛴다(S15P21A503-714). 그래서 대조 상대도 `PointToken` 이 맞다.
   */
  const sourceOf = (name: string): Interface => {
    if (declaredIn(TOKEN_EVENT_FRAGMENTS, name)) return token;
    if (declaredIn(PLAYER_CARD_EVENT_FRAGMENTS, name)) return playerCard;
    return market;
  };

  it.each([...WATCHED_EVENT_NAMES])(
    '%s 의 topic0 이 컨트랙트와 같다',
    (name) => {
      const mine = declared.getEvent(name);
      const theirs = sourceOf(name).getEvent(name);

      expect(mine).not.toBeNull();
      expect(theirs).not.toBeNull();
      // 실패했을 때 무엇이 달라졌는지 보이도록 사람이 읽는 형태를 먼저 비교한다.
      expect(mine?.format('sighash')).toBe(theirs?.format('sighash'));
      expect(mine?.topicHash).toBe(theirs?.topicHash);
    },
  );

  it.each([...WATCHED_EVENT_NAMES])(
    '%s 의 indexed 배치가 컨트랙트와 같다',
    (name) => {
      // topic0 은 indexed 를 반영하지 않는다. 배치가 어긋나면 topic0 이 맞는데도
      // 값이 topics/data 사이에서 뒤바뀐 채 디코딩된다 — 예외 없이 틀린 값이 나온다.
      //
      // 사람이 읽는 ABI 는 비-indexed 를 null 로, JSON ABI 는 false 로 적는다.
      // 같은 뜻이므로 boolean 으로 눌러서 비교한다 (위 shape() 와 같은 처리).
      const shape = (i: Interface) =>
        i
          .getEvent(name)
          ?.inputs.map((x) => `${x.name}:${String(Boolean(x.indexed))}`);

      expect(shape(declared)).toEqual(shape(sourceOf(name)));
    },
  );

  /**
   * 의도적으로 감시하지 않는 이벤트와 그 이유.
   *
   * **빠뜨린 것과 안 보기로 한 것은 다르다.** 이름만 빼면 다음 사람은 어느 쪽인지
   * 알 수 없으므로 여기에 이유를 적는다. 적히지 않은 이벤트는 아래 테스트가 잡는다.
   */
  const UNWATCHED_BY_DESIGN: Record<string, string> = {
    Approval:
      'PointToken 은 고정 operator 설계라 승인 흐름을 쓰지 않는다. ' +
      'approve 가 항상 revert 해서 방출될 수 없다 (S15P21A503-173). ' +
      'PlayerCard 도 같다 — 전송이 막혀 승인 장부가 죽은 코드다 (S15P21A503-701)',
    ApprovalForAll:
      'PlayerCard 가 ERC721 을 상속하며 따라 들어온 선언이다. 전송이 막혀 있어 ' +
      '승인을 받아도 할 수 있는 일이 없다 (S15P21A503-701)',
    Locked:
      'EIP-5192 소울바운드 표식. 발행 시점에 한 번 나가고 풀리지 않으므로 ' +
      '반영할 상태 변화가 없다 — 같은 트랜잭션의 CardMinted 가 발행을 알린다 (S15P21A503-757)',
    Unlocked:
      'EIP-5192 인터페이스가 요구해 선언만 있다. PlayerCard 는 잠금을 푸는 경로가 ' +
      '없어 방출되지 않는다 (S15P21A503-701)',
    RakeSwept:
      '수수료 회수는 사용자 잔액도 베팅 상태도 바꾸지 않아 반영할 프로젝션이 없다. ' +
      '회수액은 EventSettled 의 rake 를 합해 되짚을 수 있다 (S15P21A503-557)',
    EIP712DomainChanged:
      'PredictionMarket·PlayerCard 가 OpenZeppelin EIP712 를 상속하면서 IERC5267 의 ' +
      '선언이 따라 들어온 것이다. 우리 도메인 이벤트가 아니고 OZ 가 한 번도 emit 하지 ' +
      '않는다 — 도메인을 이루는 값이 전부 immutable 이라 바뀔 일이 없다 (S15P21A503-713)',
  };

  it('컨트랙트의 이벤트를 빠짐없이 감시한다', () => {
    // 컨트랙트에만 있고 카탈로그에 없는 이벤트가 생기면 인덱서가 조용히 놓친다.
    //
    // ⚠️ **이 검사는 이름만 본다.** PlayerCard 의 `Transfer` 는 이름이 감시 목록에 있어
    // 그냥 통과하지만, 실제로는 어댑터가 건너뛴다(S15P21A503-714). 그 동작을 지키는 것은
    // 아래 `ERC-721 Transfer 로그 분기` describe 다.
    const onChain: string[] = [];
    market.forEachEvent((e) => onChain.push(e.name));
    token.forEachEvent((e) => onChain.push(e.name));
    playerCard.forEachEvent((e) => onChain.push(e.name));

    const watched = new Set<string>(WATCHED_EVENT_NAMES);
    const missed = onChain.filter(
      (n) => !watched.has(n) && !(n in UNWATCHED_BY_DESIGN),
    );

    expect(missed).toEqual([]);
  });

  it('감시 제외 목록에 사라진 이벤트가 남아 있지 않다', () => {
    // 컨트랙트에서 지워진 이벤트의 제외 사유가 남으면, 나중에 같은 이름이 다른 뜻으로
    // 생겼을 때 조용히 면제된다.
    const onChain = new Set<string>();
    market.forEachEvent((e) => onChain.add(e.name));
    token.forEachEvent((e) => onChain.add(e.name));
    playerCard.forEachEvent((e) => onChain.add(e.name));

    const gone = Object.keys(UNWATCHED_BY_DESIGN).filter(
      (n) => !onChain.has(n),
    );

    expect(gone).toEqual([]);
  });
});

// ───────────────────────────────────────────────────────────
// 배포 검증 캐시 — S15P21A503-452 (감사 CHN-05)
//
// 위 describe 들이 보는 것은 ABI **선언**이고, 여기서 보는 것은 어댑터의 **동작**이다.
// ───────────────────────────────────────────────────────────
describe('배포 검증 캐시 (S15P21A503-452)', () => {
  const ADDRESS = '0x5FbDB2315678afecb367f032d93F642f64180aa3';

  /** `getCode`·`getLogs` 만 있는 최소 프로바이더. */
  type FakeProvider = {
    getCode: jest.Mock;
    getLogs: jest.Mock;
    /** `isNonceUsed` 같은 view 호출이 여기로 온다 (S15P21A503-443). */
    call: jest.Mock;
  };

  /**
   * 프로바이더를 갈아 끼운 어댑터를 만든다.
   *
   * 🔴 `RpcChainAdapter` 는 생성자 안에서 `new JsonRpcProvider(rpcUrl, ...)` 를 직접
   * 만든다. 주입 지점이 없어 캐스팅으로 교체하는 것 말고는 방법이 없다.
   *
   * 프로바이더를 주입 가능하게 바꾸는 리팩터도 가능하지만, **1 SP 짜리 버그 수정에
   * 프로덕션 구조를 바꾸지 않기로 했다**(계획서 §4-2, CLAUDE.md §2-2·§2-3).
   * 어댑터에 주입이 필요해지는 다른 이유가 생기면 그때 함께 정리한다.
   */
  function createAdapter(): {
    adapter: RpcChainAdapter;
    provider: FakeProvider;
  } {
    const provider: FakeProvider = {
      getCode: jest.fn(),
      getLogs: jest.fn().mockResolvedValue([]),
      call: jest.fn(),
    };

    const adapter = new RpcChainAdapter('http://127.0.0.1:8545', 31337);
    (adapter as unknown as { provider: FakeProvider }).provider = provider;

    return { adapter, provider };
  }

  const read = (adapter: RpcChainAdapter) =>
    adapter.getEvents(1n, 2n, [ADDRESS]);

  /**
   * 🔴 **어댑터가 만든 provider 에 실제로 타임아웃이 걸려 있는가** (S15P21A503-455).
   *
   * `createRpcConnection` 이 옳게 동작하는 것과 **어댑터가 그것을 쓰는 것**은 다른 문제다.
   * URL 문자열을 넘기던 시절로 되돌아가도 컴파일도 테스트도 통과하는데, 그 순간 ethers
   * 기본값 300초가 조용히 정책으로 복귀한다.
   */
  it('🔴 provider 연결에 읽기 타임아웃이 걸려 있다 (S15P21A503-455)', () => {
    // 진짜 provider 를 봐야 한다 — `createAdapter` 는 그것을 가짜로 덮어쓴다.
    const adapter = new RpcChainAdapter('http://127.0.0.1:8545', 31337);
    const provider = (
      adapter as unknown as { provider: { _getConnection(): FetchRequest } }
    ).provider;

    const connection = provider._getConnection();

    expect(connection.timeout).toBe(DEFAULT_READ_RPC_OPTIONS.timeoutMs);
    // 요점은 이쪽이다 — ethers 기본값 300초가 아니다.
    expect(connection.timeout).not.toBe(300_000);
  });

  it('🔴 getCode 가 한 번 실패해도 다음 호출에서 복구된다', async () => {
    // 이것이 이 티켓의 전부다. 고치기 전에는 캐시된 거부가 계속 돌아와
    // RPC 가 되살아나도 인덱서가 영원히 다시 돌지 못했다.
    const { adapter, provider } = createAdapter();
    provider.getCode
      .mockRejectedValueOnce(new Error('ECONNREFUSED'))
      .mockResolvedValue('0x60806040');

    await expect(read(adapter)).rejects.toThrow('ECONNREFUSED');

    await expect(read(adapter)).resolves.toEqual([]);
    expect(provider.getCode).toHaveBeenCalledTimes(2);
  });

  it('성공한 검증은 캐시된다 — 매 틱 getCode 를 부르지 않는다', async () => {
    // 캐시를 통째로 없애는 것이 아니다. 목적(틱마다 eth_getCode 를 부르지 않기)은
    // 그대로 두고 거부만 빼는 것이 이 수정이다.
    const { adapter, provider } = createAdapter();
    provider.getCode.mockResolvedValue('0x60806040');

    await read(adapter);
    await read(adapter);
    await read(adapter);

    expect(provider.getCode).toHaveBeenCalledTimes(1);
  });

  it('🔴 isNonceUsed 가 blockTag 를 eth_call 에 실어 보낸다 (S15P21A503-443)', async () => {
    // 포트가 시점을 받아도 어댑터가 안 넘기면 노드 기본값(`latest`)으로 물어진다 —
    // 조용히 예전 동작으로 돌아가고 아무 신호가 없다.
    const { adapter, provider } = createAdapter();

    // isNonceUsed(bool) 반환값 인코딩: 32바이트 중 마지막 1
    provider.call.mockResolvedValue(`0x${'0'.repeat(63)}1`);

    await expect(
      adapter.isNonceUsed(ADDRESS, ADDRESS, '7', 'pending'),
    ).resolves.toBe(true);

    const calls = provider.call.mock.calls as unknown[][];
    const tx = (calls[0]?.[0] ?? {}) as { blockTag?: unknown };
    expect(tx.blockTag).toBe('pending');
  });

  it('미배포 주소는 재시도해도 통과하지 않는다', async () => {
    // 거부를 캐시에서 지우는 것이 "봐준다"는 뜻이 아니다. 원인이 그대로면
    // 다음 틱에도 같은 결론이 나야 한다.
    const { adapter, provider } = createAdapter();
    provider.getCode.mockResolvedValue('0x');

    await expect(read(adapter)).rejects.toThrow('컨트랙트 코드가 없습니다');
    await expect(read(adapter)).rejects.toThrow('컨트랙트 코드가 없습니다');

    expect(provider.getLogs).not.toHaveBeenCalled();
  });

  /**
   * 🔴 **상한 거절이 영구 정지가 되던 자리다** (S15P21A503-456, 감사 CHN-09).
   *
   * 공개 RPC 는 `eth_getLogs` 에 상한을 둔다. 거절되면 `getEvents` 가 던지고 → `tick()` 이
   * 던지고 → **커서가 전진하지 않으므로 다음 틱이 같은 범위를 다시 묻는다.** 스스로
   * 빠져나올 길이 없다.
   *
   * 여기서는 **어댑터 배선**을 본다 — 반분 규칙 자체는 `getlogs-range.spec.ts` 가 맡는다.
   */
  it('🔴 상한 거절을 만나면 범위를 반분해 다시 묻는다 (S15P21A503-456)', async () => {
    const { adapter, provider } = createAdapter();
    provider.getCode.mockResolvedValue('0x60806040');

    // 1~10 은 거절, 나눈 뒤에는 통과한다.
    provider.getLogs.mockImplementation(
      (filter: { fromBlock: number; toBlock: number }) => {
        if (filter.fromBlock === 1 && filter.toBlock === 10) {
          return Promise.reject(
            Object.assign(new Error('query returned more than 10000 results'), {
              code: 'SERVER_ERROR',
            }),
          );
        }
        return Promise.resolve([]);
      },
    );

    await expect(adapter.getEvents(1n, 10n, [ADDRESS])).resolves.toEqual([]);

    // 거절당한 1회 + 반으로 나뉜 2회
    expect(provider.getLogs).toHaveBeenCalledTimes(3);
    const ranges = (
      provider.getLogs.mock.calls as [{ fromBlock: number; toBlock: number }][]
    ).map(([f]) => [f.fromBlock, f.toBlock]);
    expect(ranges).toEqual([
      [1, 10],
      [1, 5],
      [6, 10],
    ]);
  });
});

// ───────────────────────────────────────────────────────────
// ERC-721 Transfer 분기 (S15P21A503-714)
//
// ERC-20 과 ERC-721 의 `Transfer` 는 시그니처 문자열이 글자 그대로 같아 **topic0 가 같은
// 값**이다. 다른 것은 `indexed` 배치뿐이고, 그래서 `getLogs` 의 주소 필터도 `Interface` 의
// topic0 조회도 둘을 구분하지 못한다.
//
//   ERC-20  Transfer(address indexed, address indexed, uint256)         → topics 3개 · data 32바이트
//   ERC-721 Transfer(address indexed, address indexed, uint256 indexed) → topics 4개 · data 비어 있음
//
// 🔴 고치기 전에는 `parseLog` 가 topic0 로 ERC-20 조각을 **찾아낸 뒤** 빈 data 에서
// `uint256 value` 를 꺼내려다 `BUFFER_OVERRUN` 으로 던졌다. 그러면 `getEvents` 가 던지고
// → `tick()` 이 던지고 → **커서가 전진하지 않으므로 다음 틱이 같은 범위를 다시 묻는다.**
// 위 `상한 거절` 테스트와 정확히 같은 모양의 영구 정지다.
// ───────────────────────────────────────────────────────────
describe('ERC-721 Transfer 로그 분기 (S15P21A503-714)', () => {
  const TOKEN = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
  /** 세 번째 감시 주소가 될 자리. 아직 배포도 설정도 없어 **합성 로그로만** 재현한다. */
  const PLAYER_CARD = '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512';

  /** 선언에서 가져온다 — 리터럴로 박으면 선언이 바뀌어도 이 테스트가 눈치채지 못한다. */
  const TRANSFER_TOPIC0 = (() => {
    const fragment = new Interface(WATCHED_EVENTS).getEvent('Transfer');
    if (fragment === null) throw new Error('Transfer 조각이 선언에 없다');
    return fragment.topicHash;
  })();

  const word = (hex: string): string => `0x${hex.padStart(64, '0')}`;

  // 같은 주소가 두 모양으로 나타난다 — **로그 topic 은 32바이트 워드**이고,
  // **디코딩 결과는 20바이트 체크섬 주소**다. 워드를 주소에서 유도해 둘을 묶어 둔다.
  const ZERO_ADDRESS = `0x${'0'.repeat(40)}`;
  const USER_ADDRESS = getAddress('0x0000000000000000000000000000000000000abc');
  const ZERO = word('0');
  const USER = word(USER_ADDRESS.slice(2));

  type FakeLog = {
    topics: string[];
    data: string;
    blockNumber: number;
    blockHash: string;
    transactionHash: string;
    index: number;
    address: string;
  };

  const baseLog = (
    index: number,
    address: string,
  ): Omit<FakeLog, 'topics' | 'data'> => ({
    blockNumber: 7,
    blockHash: '0xbb',
    transactionHash: `0xtx${index}`,
    index,
    address,
  });

  /** PointToken 민팅 — topics 3개 · data 에 금액 */
  const erc20Transfer = (index: number): FakeLog => ({
    ...baseLog(index, TOKEN),
    topics: [TRANSFER_TOPIC0, ZERO, USER],
    data: word('64'), // 100
  });

  /** PlayerCard 발행 — topics 4개(tokenId 가 indexed) · data 비어 있음 */
  const erc721Transfer = (index: number): FakeLog => ({
    ...baseLog(index, PLAYER_CARD),
    topics: [TRANSFER_TOPIC0, ZERO, USER, word('1')],
    data: '0x',
  });

  type FakeProvider = {
    getCode: jest.Mock;
    getLogs: jest.Mock;
    call: jest.Mock;
  };

  function createAdapter(logs: FakeLog[]): RpcChainAdapter {
    const provider: FakeProvider = {
      getCode: jest.fn().mockResolvedValue('0x60806040'),
      getLogs: jest.fn().mockResolvedValue(logs),
      call: jest.fn(),
    };
    const adapter = new RpcChainAdapter('http://127.0.0.1:8545', 31337);
    (adapter as unknown as { provider: FakeProvider }).provider = provider;
    return adapter;
  }

  const read = (logs: FakeLog[]) =>
    createAdapter(logs).getEvents(1n, 2n, [TOKEN, PLAYER_CARD]);

  it('🔴 ERC-721 Transfer 로그를 만나도 던지지 않는다 — 틱이 죽지 않는다', async () => {
    await expect(read([erc721Transfer(0)])).resolves.toEqual([]);
  });

  it('🔴 ERC-721 Transfer 는 이벤트로 나오지 않는다 — 충전 연결 경로에 도달할 수 없다', async () => {
    const events = await read([erc721Transfer(0)]);

    // 이벤트가 만들어지지 않으면 `chain_events` 적재도, `HANDLERS['Transfer']`(=
    // `handleTransfer`) 호출도 일어나지 않는다. 핸들러는 `event.address` 를 보지 않으므로
    // (`transfer.ts`) **여기서 끊는 것이 유일한 방어선**이다.
    expect(events).toHaveLength(0);
  });

  it('같은 배치에 섞여 와도 PointToken Transfer 는 그대로 디코드된다', async () => {
    const events = await read([
      erc721Transfer(0),
      erc20Transfer(1),
      erc721Transfer(2),
    ]);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventName: 'Transfer',
      address: TOKEN,
      logIndex: 1,
      args: { from: ZERO_ADDRESS, to: USER_ADDRESS, value: '100' },
    });
  });

  it('ERC-721 이 아닌 디코드 실패도 던지지 않고 건너뛴다', async () => {
    // topic0 는 Transfer 인데 topics 가 3개이고 data 가 비어 있다 — ERC-721 도 아니고
    // 정상 ERC-20 도 아니다. 알아보지 못하는 실패는 **경고로 남기고** 넘어가야 한다.
    const broken: FakeLog = {
      ...baseLog(0, TOKEN),
      topics: [TRANSFER_TOPIC0, ZERO, USER],
      data: '0x',
    };

    await expect(read([broken, erc20Transfer(1)])).resolves.toHaveLength(1);
  });
});
