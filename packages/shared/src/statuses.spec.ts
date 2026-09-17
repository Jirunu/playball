import { CONSENT_TYPES, CONSENT_VERSIONS } from './consents';
import {
  BETTING_EVENT_STATUSES,
  BET_STATUSES,
  CHARGE_STATUSES,
  KBO_GAME_STATUSES,
  POINT_DIRECTIONS,
  POINT_TRANSACTION_STATUSES,
  RAFFLE_EVENT_STATUSES,
  TX_BATCH_STATUSES,
  USER_ROLES,
  WITHDRAW_STATUSES,
} from './statuses';
import { KBO_TEAMS } from './teams';

// 이 파일이 지키는 것은 "DB 가 못 지켜주는 것" 이다.
// ERD v4.3 은 상태를 VarChar 로 두고 CHECK 제약을 걸지 않으므로,
// 값이 컬럼 폭을 넘거나 오타가 나도 저장 시점에는 아무 일도 일어나지 않는다.

describe('상수가 ERD v4.3 컬럼 폭에 들어간다', () => {
  it.each<[string, readonly string[], number]>([
    ['betting_events.status', BETTING_EVENT_STATUSES, 20],
    ['bets.status', BET_STATUSES, 20],
    ['point_transactions.status', POINT_TRANSACTION_STATUSES, 30],
    ['point_transactions.direction', POINT_DIRECTIONS, 20],
    ['tx_batches.status', TX_BATCH_STATUSES, 20],
    ['raffle_events.status', RAFFLE_EVENT_STATUSES, 20],
    ['kbo_games.status', KBO_GAME_STATUSES, 20],
    ['users.role', USER_ROLES, 20],
    ['users.supportedTeam', KBO_TEAMS.map((team) => team.code), 20],
    ['user_consents.type', CONSENT_TYPES, 30],
    ['user_consents.version', Object.values(CONSENT_VERSIONS), 20],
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
    ['KBO_GAME_STATUSES', KBO_GAME_STATUSES],
    ['CONSENT_TYPES', CONSENT_TYPES],
  ])('%s', (_name, values) => {
    expect(new Set(values).size).toBe(values.length);
  });
});

describe('동의 항목마다 현재 버전이 있다', () => {
  // 키 누락 자체는 `consents.ts` 의 `satisfies Record<ConsentType, string>` 이 컴파일
  // 시점에 막는다. 여기서 보는 것은 타입이 `string` 까지만 보장하는 **값의 모양**이다.
  it.each(CONSENT_TYPES)('%s — YYYY-MM-DD 형식이다', (type) => {
    // 버전은 사전순 정렬이 곧 시간순이라는 전제로 쓴다. 'v1' · '2026-9-17' 이 섞이면
    // 그 전제가 조용히 깨진다 — DB 는 VarChar 라 무엇이든 받는다.
    expect(CONSENT_VERSIONS[type]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('베팅 상태는 화면이 아는 3종뿐이다', () => {
  it('QUEUED · CONFIRMED · REJECTED 셋이다', () => {
    // 합의 가이드 §9 FE 인계표가 "FE는 3종만 안다" 로 못 박았다.
    // 여기가 늘면 FE 가 모르는 상태가 화면에 도달한다.
    expect(BET_STATUSES).toEqual(['QUEUED', 'CONFIRMED', 'REJECTED']);
  });

  it('만료를 별도 상태로 두지 않는다', () => {
    // deadline 경과는 릴레이어가 REJECTED + failReason 으로 적는다(가이드 D5).
    // 온체인 거절과 근거는 다르지만 사용자에게는 똑같이 "안 들어갔다" 이다.
    expect(BET_STATUSES).not.toContain('EXPIRED');
  });

  it('베팅 건에 운송 중간 상태가 없다', () => {
    // 편성·제출은 tx_batches 의 상태다. bets 는 batchId 조인으로 파생한다.
    //
    // `FAILED` 만 건너뛴다 — 운송 실패와 베팅 거절은 뜻이 다르지만 두 목록에 같은 이름이
    // 있어도 무방하다. `CONFIRMED` 예외는 S15P21A503-423 이 그 값을 운송 목록에서
    // 빼면서 필요 없어졌다(쓰는 코드가 없었다).
    for (const transport of TX_BATCH_STATUSES) {
      if (transport === 'FAILED') continue;
      expect(BET_STATUSES).not.toContain(transport);
    }
  });
});

describe('tx_batches 상태는 릴레이어가 실제로 다루는 3종뿐이다', () => {
  it('BUILDING · SUBMITTED · FAILED 셋이다', () => {
    // 도달 불가 상태 방어 — 성공 경로의 종착은 SUBMITTED 다 (S15P21A503-423).
    // 예전 목록에는 쓰는 코드 없이 MINED·CONFIRMED 가 선언돼 있었고,
    // 368 검증에서 도달 불가능한 조건을 기다리는 사고로 이어졌다.
    expect(TX_BATCH_STATUSES).toEqual(['BUILDING', 'SUBMITTED', 'FAILED']);
  });
});
