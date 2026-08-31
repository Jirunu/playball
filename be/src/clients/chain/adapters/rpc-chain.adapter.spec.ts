import { Interface } from 'ethers';
import {
  MARKET_EVENT_FRAGMENTS,
  TOKEN_EVENT_FRAGMENTS,
  WATCHED_EVENT_NAMES,
} from '../watched-events';
import { WATCHED_EVENTS } from './rpc-chain.adapter';

// 어댑터는 전체 ABI 를 들고 오지 않고 필요한 이벤트만 문자열로 선언한다.
// 그 대가로 "컨트랙트가 바뀌었는데 백엔드는 모르는" 상태가 가능해진다.
//
// 배포 산출물이 아직 없어서(컨트랙트 미배포) 대조 대상이 없다. 대신 **topic0 을 고정값으로
// 잠근다** — S15P21A503-153 이 관리자 함수 셀렉터를 잠근 것과 같은 방식이다.
// 실제 배포 ABI 와의 대조는 S15P21A503-160(실체인 전환 검증)이 맡는다.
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
  };

  it.each(Object.keys(FROZEN_TOPIC0))(
    '%s 의 topic0 이 고정값과 같다',
    (name) => {
      const event = iface.getEvent(name);

      expect(event).not.toBeNull();
      expect(event?.topicHash).toBe(FROZEN_TOPIC0[name]);
    },
  );

  it('감시 이름 9종에 조각이 모두 있다', () => {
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
      MARKET_EVENT_FRAGMENTS.length + TOKEN_EVENT_FRAGMENTS.length,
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
