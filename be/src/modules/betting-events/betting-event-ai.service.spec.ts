import { HttpStatus } from '@nestjs/common';
import {
  AiError,
  type AiPort,
  type PregameBrief,
} from '../../clients/ai/ai.port';
import { MAX_BIGINT } from '../../common/bigint-range';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { BettingEventAiService } from './betting-event-ai.service';

/**
 * 경기 사전 정보 · 질의응답 서비스 (S15P21A503-182).
 *
 * ## 이 스펙이 보는 것 셋
 *
 * 1. **사전 정보 경로가 AI 를 안 부르는가.** 부르기 시작하면 화면 여는 사람이 수십 초를
 *    기다리게 되고, 정오 수집 잡(S15P21A503-504)을 둔 이유가 통째로 사라진다.
 * 2. **404 가 두 이유로 갈리는가.** 이벤트 자체가 없으면 화면은 목록으로 돌려보내야 하고,
 *    사전 정보만 없으면 상세는 그대로 두고 그 영역만 접는다.
 * 3. **질의응답이 DB 에 아무것도 안 쓰는가.** 완료 기준이 금지한다.
 * 4. **연결 여부 조회가 싼가** (S15P21A503-814). 무거워지면 상세 조회를 한 번 더 부르는 것과
 *    같아져 그 경로를 연 이유가 사라진다. 그리고 거기서는 *경기 없음* 이 404 가 아니다.
 */

const STORED_TEAM = {
  team: '두산',
  rank: '3',
  wins: '8',
  losses: '7',
  draws: '0',
  winRate: '0.533',
  gamesBehind: '2.0',
  newsSummary: '두산은 최근 5경기 중 3승을 거뒀다.',
  recentForm: '최근 5경기 3승 2패',
  headToHead: '8승 0무 4패',
  recentLineup: [{ order: 1, position: '중견수', player: '두산1번', war: 1.2 }],
  keyPlayers: [
    {
      category: 'win_contribution',
      rank: '1위',
      player: '두산타자',
      value: '+41.0% (07월19일)',
      detail: '4타수 2안타',
    },
  ],
  teamRecord: {
    era: 4.82,
    avg: 0.269,
    avgRunsScored: 4.7,
    avgRunsAllowed: 5.3,
  },
  starterAnalysis: {
    pitcher: {
      player: '두산선발',
      style: '우투우타',
      record: '시즌 3승 9패',
      era: 5.01,
      war: 1.36,
      games: 22,
      avgInnings: 5.1,
      qs: 9,
      whip: 1.51,
    },
    pitches: [{ type: '직구', usageRate: '35.2%', avgSpeed: '145.3km/h' }],
  },
};

/**
 * S15P21A503-597 **이전에** 수집된 줄. 네 칸이 통째로 없다.
 *
 * `ai_contents` 는 경기당 한 줄이 한 번 쓰이고 끝이라 **이 모양이 계속 남는다** — 덮어쓰기도
 * 마이그레이션도 없다. 저장 스키마가 네 칸을 필수로 요구하면 지난 경기 전부가 500 이 된다.
 */
const STORED_TEAM_BEFORE_597 = {
  team: '두산',
  rank: '3',
  wins: '8',
  losses: '7',
  draws: '0',
  winRate: '0.533',
  gamesBehind: '2.0',
  newsSummary: '두산은 최근 5경기 중 3승을 거뒀다.',
  recentForm: '최근 5경기 3승 2패',
  headToHead: '8승 0무 4패',
};

const STORED_BRIEF: PregameBrief = {
  away: STORED_TEAM,
  home: { ...STORED_TEAM, team: '키움', recentForm: null, headToHead: null },
};

const GENERATED_AT = new Date('2026-09-11T03:00:00.000Z');

/** Prisma 두 모델과 포트를 얇게 목으로 세운다. */
function makeService(options: {
  event?:
    | { kboGame: { id: bigint } | null }
    | {
        id: bigint;
        kboGame?: { id: bigint; awayTeam: string; homeTeam: string } | null;
      }
    | null;
  stored?: { content: string; createdAt: Date } | null;
  askQuestion?: AiPort['askQuestion'];
}): {
  service: BettingEventAiService;
  findUnique: jest.Mock;
  findFirst: jest.Mock;
  aiContentCreate: jest.Mock;
  fetchPregameBrief: jest.Mock;
  askQuestion: jest.Mock;
} {
  const findUnique = jest.fn().mockResolvedValue(options.event ?? null);
  const findFirst = jest.fn().mockResolvedValue(options.stored ?? null);
  const aiContentCreate = jest.fn();

  const prisma = {
    bettingEvent: { findUnique },
    aiContent: { findFirst, create: aiContentCreate },
  } as unknown as PrismaService;

  const fetchPregameBrief = jest.fn();
  const askQuestion = jest.fn(
    options.askQuestion ??
      (() =>
        Promise.resolve({
          answer: '벤자민입니다.',
          isGuardrailTriggered: false,
        })),
  );
  const port = { fetchPregameBrief, askQuestion } as unknown as AiPort;

  return {
    service: new BettingEventAiService(prisma, port),
    findUnique,
    findFirst,
    aiContentCreate,
    fetchPregameBrief,
    askQuestion,
  };
}

function storedRow(brief: unknown = STORED_BRIEF): {
  content: string;
  createdAt: Date;
} {
  return { content: JSON.stringify(brief), createdAt: GENERATED_AT };
}

/** 던져진 `AppException` 의 코드·상태를 한 번에 본다. */
async function expectAppException(
  run: Promise<unknown>,
  code: string,
  status: HttpStatus,
): Promise<void> {
  await expect(run).rejects.toMatchObject({ code, status });
  await expect(run).rejects.toBeInstanceOf(AppException);
}

describe('경기 연결 여부 조회 (S15P21A503-814)', () => {
  it('경기가 붙어 있으면 hasGame 이 true 다', async () => {
    const { service } = makeService({ event: { kboGame: { id: 7n } } });

    await expect(service.getAiAvailability('12')).resolves.toEqual({
      hasGame: true,
    });
  });

  it('🔴 경기가 안 붙어 있어도 200 이고 hasGame 이 false 다', async () => {
    const { service } = makeService({ event: { kboGame: null } });

    // 관리자가 손으로 만든 이벤트다(-488). 그것이 이 경로가 답하려는 질문 자체라
    // 404 로 합치지 않는다 — 같은 경우를 404 로 만드는 사전 정보 조회와 다르다.
    await expect(service.getAiAvailability('12')).resolves.toEqual({
      hasGame: false,
    });
  });

  it('🔴 풀 집계도 AI 도 부르지 않는다', async () => {
    const { service, findFirst, fetchPregameBrief, askQuestion } = makeService({
      event: { kboGame: { id: 7n } },
    });

    await service.getAiAvailability('12');

    // 이 경로가 따로 있는 이유가 비용이다. 무거워지면 상세 조회를 한 번 더 부르는 것과
    // 같아져 존재 이유가 사라진다.
    expect(findFirst).not.toHaveBeenCalled();
    expect(fetchPregameBrief).not.toHaveBeenCalled();
    expect(askQuestion).not.toHaveBeenCalled();
  });

  it('그 ID 의 이벤트가 없으면 NOT_FOUND 다', async () => {
    const { service } = makeService({ event: null });

    await expectAppException(
      service.getAiAvailability('999'),
      ERROR_CODES.NOT_FOUND,
      HttpStatus.NOT_FOUND,
    );
  });

  it('BIGINT 범위를 넘는 ID 는 조회하지 않고 NOT_FOUND 다', async () => {
    const { service, findUnique } = makeService({ event: null });

    await expectAppException(
      service.getAiAvailability((MAX_BIGINT + 1n).toString()),
      ERROR_CODES.NOT_FOUND,
      HttpStatus.NOT_FOUND,
    );
    expect(findUnique).not.toHaveBeenCalled();
  });
});

describe('사전 정보 조회', () => {
  it('저장된 값에 gameId 와 생성 시각을 얹어 돌려준다', async () => {
    const { service } = makeService({
      event: { kboGame: { id: 7n } },
      stored: storedRow(),
    });

    const result = await service.getPregameBrief('12');

    expect(result.gameId).toBe('7');
    // 요청 시각이 아니라 **정보를 만든 시각**이다 — 화면이 "N시간 전 기준"으로 쓴다.
    expect(result.generatedAt).toBe('2026-09-11T03:00:00.000Z');
    expect(result.away.team).toBe('두산');
    expect(result.away.headToHead).toBe('8승 0무 4패');
    // 값이 없는 칸은 지어내지 않고 null 그대로 흘린다 (S15P21A503-518 · -522).
    expect(result.home.recentForm).toBeNull();
    expect(result.home.headToHead).toBeNull();
  });

  it('🔴 AI 서버를 부르지 않는다', async () => {
    const { service, fetchPregameBrief } = makeService({
      event: { kboGame: { id: 7n } },
      stored: storedRow(),
    });

    await service.getPregameBrief('12');

    // 여기서 부르기 시작하면 화면 여는 사람이 수십 초를 기다린다.
    expect(fetchPregameBrief).not.toHaveBeenCalled();
  });

  it('저장된 PRE_INFO 줄만 찾는다', async () => {
    const { service, findFirst } = makeService({
      event: { kboGame: { id: 7n } },
      stored: storedRow(),
    });

    await service.getPregameBrief('12');

    // 타입을 안 걸면 같은 경기의 다른 AI 산출물을 사전 정보라고 내보낸다.
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { gameId: 7n, type: 'PRE_INFO' },
      }),
    );
  });
});

describe('404 — 두 이유를 가른다', () => {
  it('그 ID 의 이벤트가 없으면 NOT_FOUND 다', async () => {
    const { service } = makeService({ event: null });

    await expectAppException(
      service.getPregameBrief('999'),
      ERROR_CODES.NOT_FOUND,
      HttpStatus.NOT_FOUND,
    );
  });

  it('BIGINT 범위를 넘는 ID 는 조회하지 않고 NOT_FOUND 다', async () => {
    const { service, findUnique } = makeService({ event: null });

    await expectAppException(
      service.getPregameBrief((MAX_BIGINT + 1n).toString()),
      ERROR_CODES.NOT_FOUND,
      HttpStatus.NOT_FOUND,
    );
    // 그대로 넣으면 드라이버가 던져 500 이 된다.
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('경기가 안 붙어 있으면 PREGAME_BRIEF_NOT_READY 다', async () => {
    const { service, findFirst } = makeService({ event: { kboGame: null } });

    await expectAppException(
      service.getPregameBrief('12'),
      ERROR_CODES.PREGAME_BRIEF_NOT_READY,
      HttpStatus.NOT_FOUND,
    );
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('아직 수집되지 않았어도 같은 코드다 — 화면이 할 일이 같다', async () => {
    const { service } = makeService({
      event: { kboGame: { id: 7n } },
      stored: null,
    });

    await expectAppException(
      service.getPregameBrief('12'),
      ERROR_CODES.PREGAME_BRIEF_NOT_READY,
      HttpStatus.NOT_FOUND,
    );
  });

  it('비어 있어도 만들지 않는다', async () => {
    const { service, fetchPregameBrief, aiContentCreate } = makeService({
      event: { kboGame: { id: 7n } },
      stored: null,
    });

    await expect(service.getPregameBrief('12')).rejects.toThrow();

    // 생성은 -504 와 -491 의 몫이다. 여기서 채우면 첫 조회자가 수십 초를 기다린다.
    expect(fetchPregameBrief).not.toHaveBeenCalled();
    expect(aiContentCreate).not.toHaveBeenCalled();
  });
});

describe('저장된 JSON 이 깨졌을 때 — 404 로 감추지 않는다', () => {
  /**
   * 404 로 돌려주면 **우리 버그가 "아직 준비 안 됨" 으로 위장된다.** 그 줄은 한 번 쓰이고
   * 덮어쓰이지 않아서, 위장된 채로 그 경기에서 영원히 안 고쳐진다.
   */
  it.each([
    ['JSON 이 아니면', '{망가진'],
    ['필드가 빠졌으면', JSON.stringify({ away: STORED_TEAM })],
  ])('%s AppException 이 아니라 그대로 던진다', async (_, content) => {
    const { service } = makeService({
      event: { kboGame: { id: 7n } },
      stored: { content, createdAt: GENERATED_AT },
    });

    await expect(service.getPregameBrief('12')).rejects.not.toBeInstanceOf(
      AppException,
    );
  });

  it('쓰이지 않게 된 키가 남아 있으면 버리고 넘어간다', async () => {
    // 필드가 없어지는 변경(S15P21A503-474 가 부상자·특이사항을 뺀 것)은 옛 줄에 남은 키를
    // 만드는데, 그걸로 깨지면 지난 수집분이 통째로 못 쓰게 된다.
    const { service } = makeService({
      event: { kboGame: { id: 7n } },
      stored: storedRow({
        away: { ...STORED_TEAM, notableFacts: '옛 필드' },
        home: { ...STORED_BRIEF.home, keyAbsence: '옛 필드' },
      }),
    });

    await expect(service.getPregameBrief('12')).resolves.toMatchObject({
      away: { team: '두산' },
    });
  });

  /**
   * S15P21A503-597 이 네 칸을 더하면서 생긴 자리.
   *
   * 위 "쓰이지 않게 된 키" 와 **방향이 반대다** — 저쪽은 옛 줄에 키가 남는 경우고 이쪽은
   * 옛 줄에 키가 **없는** 경우다. 저쪽은 zod 가 알아서 버리지만 이쪽은 막지 않으면 던진다.
   */
  it('597 이전에 저장된 줄도 500 이 아니라 정상 응답이다', async () => {
    const { service } = makeService({
      event: { kboGame: { id: 7n } },
      stored: storedRow({
        away: STORED_TEAM_BEFORE_597,
        home: { ...STORED_TEAM_BEFORE_597, team: '키움' },
      }),
    });

    const result = await service.getPregameBrief('12');

    // 네 칸이 `undefined` 가 아니라 `null` 이어야 한다 — 응답 계약이 "값이 없으면 null" 이다.
    expect(result.away.recentLineup).toBeNull();
    expect(result.away.keyPlayers).toBeNull();
    expect(result.away.teamRecord).toBeNull();
    expect(result.away.starterAnalysis).toBeNull();
    // 기존 칸은 그대로 나간다.
    expect(result.away.headToHead).toBe('8승 0무 4패');
  });

  it('597 이후에 저장된 줄은 네 칸을 그대로 돌려준다', async () => {
    const { service } = makeService({
      event: { kboGame: { id: 7n } },
      stored: storedRow(),
    });

    const result = await service.getPregameBrief('12');

    expect(result.away.recentLineup).toEqual([
      { order: 1, position: '중견수', player: '두산1번', war: 1.2 },
    ]);
    expect(result.away.teamRecord?.era).toBe(4.82);
    expect(result.away.starterAnalysis?.pitches).toEqual([
      { type: '직구', usageRate: '35.2%', avgSpeed: '145.3km/h' },
    ]);
  });
});

describe('사후 요약 조회', () => {
  const SUMMARY =
    '잠실에서 열린 두산과 SSG 의 경기에서 SSG 는 1점을 기록하며 승리하였다.';

  /** 저장된 RESULT_SUMMARY 한 줄. `content` 는 AI 응답을 그대로 직렬화한 JSON 이다. */
  function summaryRow(content: unknown = { summary: SUMMARY }): {
    content: string;
    createdAt: Date;
  } {
    return { content: JSON.stringify(content), createdAt: GENERATED_AT };
  }

  it('저장된 문단에 eventId 와 생성 시각을 얹어 돌려준다', async () => {
    const { service } = makeService({
      event: { id: 12n },
      stored: summaryRow(),
    });

    const result = await service.getResultSummary('12');

    // ⚠️ 사전 정보가 gameId 를 싣는 것과 **키가 다르다** — 요약은 이벤트마다 하나다.
    expect(result.eventId).toBe('12');
    expect(result.generatedAt).toBe('2026-09-11T03:00:00.000Z');
    expect(result.summary).toBe(SUMMARY);
  });

  it('🔴 AI 서버를 부르지 않는다', async () => {
    const { service, fetchPregameBrief, askQuestion } = makeService({
      event: { id: 12n },
      stored: summaryRow(),
    });

    await service.getResultSummary('12');

    // 생성은 워커(S15P21A503-494)의 몫이다. 여기서 부르면 화면 여는 사람이 수 초를 기다린다.
    expect(fetchPregameBrief).not.toHaveBeenCalled();
    expect(askQuestion).not.toHaveBeenCalled();
  });

  it('eventId 로 매달린 RESULT_SUMMARY 줄만 찾는다', async () => {
    const { service, findFirst } = makeService({
      event: { id: 12n },
      stored: summaryRow(),
    });

    await service.getResultSummary('12');

    // gameId 로 찾으면 한 줄도 안 나온다 — 워커가 gameId 를 NULL 로 넣는다.
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { eventId: 12n, type: 'RESULT_SUMMARY' },
      }),
    );
  });

  describe('404 — 두 이유를 가른다', () => {
    it('그 ID 의 이벤트가 없으면 NOT_FOUND 다', async () => {
      const { service } = makeService({ event: null });

      await expectAppException(
        service.getResultSummary('999'),
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
    });

    it('BIGINT 범위를 넘는 ID 는 조회하지 않고 NOT_FOUND 다', async () => {
      const { service, findUnique } = makeService({ event: null });

      await expectAppException(
        service.getResultSummary((MAX_BIGINT + 1n).toString()),
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
      );
      expect(findUnique).not.toHaveBeenCalled();
    });

    // S15P21A503-492 완료 기준: "정산 전에 요약을 조회하면 404 가 난다"
    //
    // ⚠️ 그 티켓 시점의 근거("워커가 SETTLED 인 이벤트에만 줄을 넣는다")는 -494 의 트리거
    // 변경으로 사라졌다. 요약은 **경기 다음 날 자정**에 정산 여부와 무관하게 만들어진다.
    // 검증하는 동작은 그대로다 — 서비스는 정산 상태를 보지 않고 **줄의 유무만** 본다.
    it('저장된 줄이 없으면 RESULT_SUMMARY_NOT_READY 다', async () => {
      const { service } = makeService({ event: { id: 12n }, stored: null });

      await expectAppException(
        service.getResultSummary('12'),
        ERROR_CODES.RESULT_SUMMARY_NOT_READY,
        HttpStatus.NOT_FOUND,
      );
    });

    it('비어 있어도 만들지 않는다', async () => {
      const { service, aiContentCreate } = makeService({
        event: { id: 12n },
        stored: null,
      });

      await expect(service.getResultSummary('12')).rejects.toThrow();

      expect(aiContentCreate).not.toHaveBeenCalled();
    });
  });

  // 사전 정보와 같은 판단이다 — 형식 불일치를 404 로 감추면 우리 버그가
  // "아직 준비 안 됨" 으로 위장되고, 그 줄은 덮어쓰이지 않아 영원히 안 고쳐진다.
  describe('저장된 JSON 이 깨졌을 때 — 404 로 감추지 않는다', () => {
    it.each([
      ['JSON 이 아니면', '{망가진'],
      ['summary 가 없으면', JSON.stringify({ recap: '엉뚱한 키' })],
      ['summary 가 문자열이 아니면', JSON.stringify({ summary: 42 })],
    ])('%s AppException 이 아니라 그대로 던진다', async (_, content) => {
      const { service } = makeService({
        event: { id: 12n },
        stored: { content, createdAt: GENERATED_AT },
      });

      await expect(service.getResultSummary('12')).rejects.not.toBeInstanceOf(
        AppException,
      );
    });
  });
});

describe('질의응답', () => {
  const body = { question: '두산 선발 누구야?' };

  /**
   * **이제 경기가 붙어 있어야 답한다** (S15P21A503-800). 그래서 이 묶음의 기본 픽스처에
   * 경기를 달아 둔다 — 안 달면 아래 테스트들이 거절 갈래로 빠져 원래 보려던 것을 못 본다.
   *
   * ⚠️ 이벤트 번호(12)와 **일부러 다른 번호**를 쓴다. 같은 숫자로 두면 `eventId` 를 `game`
   * 자리에 넣는 버그가 통과한다 — 그 실수는 예외를 내지 않고 AI 쪽 사전요약 캐시만 영영
   * 안 맞게 만든다 (S15P21A503-719).
   */
  const LINKED_GAME = { id: 777n, awayTeam: '두산', homeTeam: 'LG' };

  it('세션 키를 사용자 번호와 이벤트 번호로 만들어 넘긴다', async () => {
    const { service, askQuestion } = makeService({
      event: { id: 12n, kboGame: LINKED_GAME },
    });

    await service.askQuestion('12', '42', body);

    // 🔴 AI 의 세션 저장소는 키 문자열만 보고 맥락을 꺼내 준다. 이 키를 클라이언트가
    // 정하게 두면 남의 키를 찍어 그 사람의 대화 맥락을 볼 수 있다 (S15P21A503-674).
    //
    // 키가 (사용자, 이벤트)만으로 정해지므로 **같은 화면에서 이어 물으면 자동으로 같은
    // 키**가 되고, 그래야 AI 가 최근 6턴을 맥락으로 꺼내 준다.
    expect(askQuestion).toHaveBeenCalledWith({
      question: '두산 선발 누구야?',
      sessionId: '42:12',
      game: LINKED_GAME,
    });
  });

  it('사용자가 다르거나 경기가 다르면 키가 다르다', async () => {
    const { service, askQuestion } = makeService({
      event: { id: 12n, kboGame: LINKED_GAME },
    });

    await service.askQuestion('12', '43', body);
    await service.askQuestion('99', '42', body);

    // 사용자로 가르지 않으면 남의 대화가 보이고, 이벤트로 가르지 않으면 경기 A 의 맥락이
    // 경기 B 질문에 딸려 온다 (S15P21A503-682 가 FE 쪽에서 겪던 것).
    expect(askQuestion).toHaveBeenNthCalledWith(1, {
      question: '두산 선발 누구야?',
      sessionId: '43:12',
      game: LINKED_GAME,
    });
    expect(askQuestion).toHaveBeenNthCalledWith(2, {
      question: '두산 선발 누구야?',
      sessionId: '42:99',
      game: LINKED_GAME,
    });
  });

  it('답을 그대로 옮긴다', async () => {
    const { service } = makeService({
      event: { id: 12n, kboGame: LINKED_GAME },
      askQuestion: () =>
        Promise.resolve({
          answer: '예측은 하지 않아요.',
          isGuardrailTriggered: true,
        }),
    });

    await expect(service.askQuestion('12', '42', body)).resolves.toEqual({
      answer: '예측은 하지 않아요.',
      isGuardrailTriggered: true,
    });
  });

  it('🔴 DB 에 아무것도 쓰지 않는다', async () => {
    const { service, aiContentCreate } = makeService({
      event: { id: 12n, kboGame: LINKED_GAME },
    });

    await service.askQuestion('12', '42', body);

    // 완료 기준이 금지한다 — 대화 이력을 서버에 저장하지 않는다.
    expect(aiContentCreate).not.toHaveBeenCalled();
  });

  it('경기가 붙어 있으면 그 경기를 같이 넘긴다', async () => {
    const { service, askQuestion } = makeService({
      event: { id: 12n, kboGame: LINKED_GAME },
    });

    await service.askQuestion('12', '42', body);

    expect(askQuestion).toHaveBeenCalledWith({
      question: '두산 선발 누구야?',
      sessionId: '42:12',
      game: { id: 777n, awayTeam: '두산', homeTeam: 'LG' },
    });
  });

  /**
   * S15P21A503-800. 이 묶음 이전에는 *"경기가 안 붙은 이벤트에서도 답한다"* 가 테스트로
   * 박혀 있었다 — 그 판단을 뒤집은 자리다.
   */
  describe('경기가 안 붙은 이벤트 — 거절한다', () => {
    it('409 AI_QUESTION_NOT_AVAILABLE 이다', async () => {
      const { service } = makeService({ event: { id: 12n, kboGame: null } });

      await expectAppException(
        service.askQuestion('12', '42', body),
        ERROR_CODES.AI_QUESTION_NOT_AVAILABLE,
        HttpStatus.CONFLICT,
      );
    });

    it('🔴 AI 를 부르지 않는다', async () => {
      const { service, askQuestion } = makeService({
        event: { id: 12n, kboGame: null },
      });

      // 한 번 부르면 답의 근거가 다른 경기여도 LLM 요금은 그대로 나간다.
      await expect(service.askQuestion('12', '42', body)).rejects.toBeDefined();
      expect(askQuestion).not.toHaveBeenCalled();
    });
  });

  it('그 ID 의 이벤트가 없으면 NOT_FOUND 다', async () => {
    const { service, askQuestion } = makeService({ event: null });

    await expectAppException(
      service.askQuestion('999', '42', body),
      ERROR_CODES.NOT_FOUND,
      HttpStatus.NOT_FOUND,
    );
    expect(askQuestion).not.toHaveBeenCalled();
  });

  it('AiError 를 502 AI_UNAVAILABLE 로 바꾼다', async () => {
    const { service } = makeService({
      event: { id: 12n, kboGame: LINKED_GAME },
      askQuestion: () => Promise.reject(new AiError('HTTP 503 서버 점검')),
    });

    await expectAppException(
      service.askQuestion('12', '42', body),
      ERROR_CODES.AI_UNAVAILABLE,
      HttpStatus.BAD_GATEWAY,
    );
  });

  it('AI 응답 본문을 사용자 메시지에 싣지 않는다', async () => {
    const { service } = makeService({
      event: { id: 12n, kboGame: LINKED_GAME },
      askQuestion: () =>
        Promise.reject(new AiError('HTTP 500 GMS_API_KEY 인증 실패: sk-xxxx')),
    });

    // api_convention §4 — 5xx 에 내부 정보를 담지 않는 것은 던지는 쪽 책임이다.
    await expect(service.askQuestion('12', '42', body)).rejects.not.toThrow(
      /sk-xxxx/,
    );
  });

  it('AiError 가 아닌 예외는 그대로 올려보낸다', async () => {
    const { service } = makeService({
      event: { id: 12n, kboGame: LINKED_GAME },
      askQuestion: () => Promise.reject(new TypeError('우리 버그')),
    });

    // AI 탓으로 돌리면 원인이 가려진다. 전역 필터가 INTERNAL_ERROR 로 마스킹하게 둔다.
    await expect(service.askQuestion('12', '42', body)).rejects.toBeInstanceOf(
      TypeError,
    );
  });
});
