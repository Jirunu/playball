import {
  assessCreation,
  type AssessableGame,
  type CreationBlockReason,
} from './event-creation.rules';

/**
 * 베팅 이벤트 생성 판정 (S15P21A503-862).
 *
 * ## 무엇을 지키나
 *
 * 이 함수는 **목록의 `reason` 과 POST 의 거절 사유를 동시에 만든다.** 사유가 틀리면 QA 는
 * 엉뚱한 곳을 고치러 간다 — 예컨대 어제 경기에 `TOO_EARLY` 가 나오면 *"날짜를 바꿔야 하나"*
 * 로 읽히는데 실제 원인은 마감이다.
 *
 * ⚠️ **워커의 `where` 절과 어긋나지 않는지는 여기서 못 본다.** 그것은 실제 조회가 필요해
 * `be/test/admin-kbo-games.e2e-spec.ts` 의 드리프트 검사가 맡는다.
 */

/** 판정 기준 시각 — KST 2026-09-22 12:00 */
const NOW = new Date('2026-09-22T03:00:00.000Z');

const TODAY = new Date(Date.UTC(2026, 8, 22));
const TOMORROW = new Date(Date.UTC(2026, 8, 23));
const YESTERDAY = new Date(Date.UTC(2026, 8, 21));

/** KST 18:30 시작 — `NOW` 기준 6시간 30분 뒤. 리드타임 밖이라 워커는 아직 안 집는다 */
const TONIGHT = new Date('2026-09-22T09:30:00.000Z');

function game(overrides: Partial<AssessableGame> = {}): AssessableGame {
  return {
    status: 'SCHEDULED',
    gameDate: TODAY,
    startsAt: TONIGHT,
    bettingEventId: null,
    pendingMetadata: [],
    ...overrides,
  };
}

/** 거절 사유를 꺼낸다. 통과했으면 실패시킨다 — `expect` 를 두 줄 쓰지 않으려고 둔다 */
function reasonOf(g: AssessableGame): CreationBlockReason {
  const verdict = assessCreation(g, NOW);
  if (verdict.creatable) throw new Error('막힐 줄 알았는데 통과했다');
  return verdict.reason;
}

describe('assessCreation', () => {
  it('조건을 다 채운 오늘 경기는 만들 수 있다', () => {
    expect(assessCreation(game(), NOW)).toEqual({ creatable: true });
  });

  it('생성 리드타임(6시간)을 보지 않는다 — 면제가 이 티켓의 전부다', () => {
    // KST 22:00 시작 = `NOW` + 10시간. 워커라면 아직 후보가 아니다.
    const farOff = game({ startsAt: new Date('2026-09-22T13:00:00.000Z') });

    expect(assessCreation(farOff, NOW)).toEqual({ creatable: true });
  });

  it.each([
    ['취소된 경기', game({ status: 'CANCELLED' }), 'NOT_SCHEDULED'],
    ['끝난 경기', game({ status: 'FINISHED' }), 'NOT_SCHEDULED'],
    [
      '내일 경기',
      game({
        gameDate: TOMORROW,
        startsAt: new Date('2026-09-23T09:30:00.000Z'),
      }),
      'TOO_EARLY',
    ],
    [
      '마감(시작 30분 전)이 지난 경기',
      game({ startsAt: new Date('2026-09-22T03:20:00.000Z') }),
      'CLOSE_PASSED',
    ],
    ['이미 이벤트가 붙은 경기', game({ bettingEventId: 7n }), 'EVENT_EXISTS'],
    ['대기 줄이 남은 경기', game({ pendingMetadata: [{}] }), 'PENDING_EXISTS'],
  ])('%s 는 %s 로 막힌다', (_label, target, expected) => {
    expect(reasonOf(target)).toBe(expected);
  });

  it('마감까지 딱 맞은 경기도 막는다 — 경계는 닫혀 있다', () => {
    // 마감 = 시작 30분 전. `NOW` 와 같은 순간이면 이미 늦었다.
    const exactly = game({ startsAt: new Date('2026-09-22T03:30:00.000Z') });

    expect(reasonOf(exactly)).toBe('CLOSE_PASSED');
  });

  describe('사유가 겹칠 때', () => {
    it('상태가 먼저다 — 취소된 내일 경기는 NOT_SCHEDULED', () => {
      const cancelledTomorrow = game({
        status: 'CANCELLED',
        gameDate: TOMORROW,
        startsAt: new Date('2026-09-23T09:30:00.000Z'),
      });

      expect(reasonOf(cancelledTomorrow)).toBe('NOT_SCHEDULED');
    });

    it('날짜가 마감보다 먼저다 — 내일 경기는 이벤트가 있어도 TOO_EARLY', () => {
      const tomorrowWithEvent = game({
        gameDate: TOMORROW,
        startsAt: new Date('2026-09-23T09:30:00.000Z'),
        bettingEventId: 7n,
      });

      expect(reasonOf(tomorrowWithEvent)).toBe('TOO_EARLY');
    });

    it('🔴 어제 경기는 TOO_EARLY 가 아니라 CLOSE_PASSED 다', () => {
      // `gameDate !== 오늘` 로 판정하면 여기가 TOO_EARLY 로 나온다. **거짓말이다** —
      // 어제 경기가 막히는 진짜 이유는 마감이 지난 것이고, QA 는 그 답을 봐야 한다.
      const leftover = game({
        gameDate: YESTERDAY,
        startsAt: new Date('2026-09-21T09:30:00.000Z'),
      });

      expect(reasonOf(leftover)).toBe('CLOSE_PASSED');
    });
  });
});
