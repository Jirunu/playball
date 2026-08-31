import {
  BETTING_EVENT_STATUSES,
  BET_STATUSES,
  CHARGE_STATUSES,
  POINT_DIRECTIONS,
  POINT_TRANSACTION_STATUSES,
  RAFFLE_EVENT_STATUSES,
  TX_BATCH_STATUSES,
  WITHDRAW_STATUSES,
} from './statuses';

// 이 파일이 지키는 것은 "DB 가 못 지켜주는 것" 이다.
// ERD v4.3 은 상태를 VarChar 로 두고 CHECK 제약을 걸지 않으므로,
// 값이 컬럼 폭을 넘거나 오타가 나도 저장 시점에는 아무 일도 일어나지 않는다.

describe('상태값이 ERD v4.3 컬럼 폭에 들어간다', () => {
  it.each<[string, readonly string[], number]>([
    ['betting_events.status', BETTING_EVENT_STATUSES, 20],
    ['bets.status', BET_STATUSES, 20],
    ['point_transactions.status', POINT_TRANSACTION_STATUSES, 30],
    ['point_transactions.direction', POINT_DIRECTIONS, 20],
    ['tx_batches.status', TX_BATCH_STATUSES, 20],
    ['raffle_events.status', RAFFLE_EVENT_STATUSES, 20],
  ])('%s — VarChar(%s)', (_column, values, width) => {
    for (const value of values) {
      expect(value.length).toBeLessThanOrEqual(width);
    }
  });
});

describe('포인트 원장의 방향별 상태', () => {
  it('방향별 목록이 전체 집합의 부분집합이다', () => {
    const all = new Set<string>(POINT_TRANSACTION_STATUSES);

    for (const status of [...CHARGE_STATUSES, ...WITHDRAW_STATUSES]) {
      expect(all.has(status)).toBe(true);
    }
  });

  it('두 방향을 합치면 전체 집합이 된다', () => {
    // 어느 방향에서도 못 쓰는 값이 전체 목록에 남아 있으면 그건 죽은 값이다.
    const union = new Set<string>([...CHARGE_STATUSES, ...WITHDRAW_STATUSES]);

    expect(union).toEqual(new Set<string>(POINT_TRANSACTION_STATUSES));
  });

  it('PAID 는 충전에만, BURNED 는 인출에만 있다', () => {
    // 충전은 결제 → mint, 인출은 burn → 지급으로 순서가 반대다.
    // 이 비대칭이 무너지면 CHARGE + BURNED 같은 조합이 통과한다.
    expect(CHARGE_STATUSES).toContain('PAID');
    expect(CHARGE_STATUSES).not.toContain('BURNED');

    expect(WITHDRAW_STATUSES).toContain('BURNED');
    expect(WITHDRAW_STATUSES).not.toContain('PAID');
  });
});

describe('값 목록에 중복이 없다', () => {
  it.each<[string, readonly string[]]>([
    ['BETTING_EVENT_STATUSES', BETTING_EVENT_STATUSES],
    ['BET_STATUSES', BET_STATUSES],
    ['POINT_TRANSACTION_STATUSES', POINT_TRANSACTION_STATUSES],
    ['TX_BATCH_STATUSES', TX_BATCH_STATUSES],
    ['RAFFLE_EVENT_STATUSES', RAFFLE_EVENT_STATUSES],
  ])('%s', (_name, values) => {
    expect(new Set(values).size).toBe(values.length);
  });
});

describe('근거가 다른 상태를 합치지 않았다', () => {
  it('베팅 건에 REJECTED 와 EXPIRED 가 모두 있다', () => {
    // REJECTED 는 온체인 거절 로그가 근거이고, EXPIRED 는 체인에 도달조차 못한 건이다.
    // 하나로 합치면 "거절 로그 수 = 거절 건수" 가 성립하지 않는다.
    expect(BET_STATUSES).toContain('REJECTED');
    expect(BET_STATUSES).toContain('EXPIRED');
  });

  it('베팅 건에 운송 중간 상태가 없다', () => {
    // 편성·제출·채굴은 tx_batches 의 상태다. bets 는 batchId 조인으로 파생한다.
    for (const transport of TX_BATCH_STATUSES) {
      if (transport === 'CONFIRMED' || transport === 'FAILED') continue;
      expect(BET_STATUSES).not.toContain(transport);
    }
  });
});
