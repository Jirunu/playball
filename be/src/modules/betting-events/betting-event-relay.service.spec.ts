import { HttpStatus } from '@nestjs/common';
import {
  KboRelayError,
  type KboRelayPort,
  type RelaySnapshot,
} from '../../clients/kbo/kbo-relay.port';
import { MAX_BIGINT } from '../../common/bigint-range';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { BettingEventRelayService } from './betting-event-relay.service';

/**
 * 실시간 중계 조회 서비스 (S15P21A503-496).
 *
 * 포트와 Prisma 는 목이다. 여기서 보려는 것은 **네 갈래가 각자 맞는 응답으로 나가는가**다 —
 * 404 가 두 이유로 갈리고(`NOT_FOUND` · `RELAY_NOT_AVAILABLE`) 화면이 할 일이 다르기
 * 때문에, 이 분기가 뭉개지면 중계 없는 경기를 열 때마다 사용자가 목록으로 튕긴다.
 *
 * 네이버 응답 해석은 어댑터 스펙이 본다.
 */

const GAME = {
  // Prisma 는 `@db.Date` 를 **UTC 자정 Date** 로 준다.
  gameDate: new Date('2026-09-11T00:00:00.000Z'),
  awayTeam: 'NC',
  homeTeam: '한화',
};

function snapshot(overrides: Partial<RelaySnapshot> = {}): RelaySnapshot {
  return {
    gameId: '20260911NCHH02026',
    status: 'STARTED',
    fetchedAt: new Date('2026-09-11T09:12:03.000Z'),
    awayTeamName: 'NC',
    homeTeamName: '한화',
    awayScore: 3,
    homeScore: 2,
    inning: 7,
    topBottom: 'top',
    ball: 2,
    strike: 1,
    out: 1,
    bases: { first: true, second: false, third: false },
    batterStats: null,
    pitcherStats: null,
    currentBatterPcode: null,
    recentPlays: [],
    inningPlays: [],
    inningLine: { home: [], away: [] },
    currentAtBatPitches: [],
    lineups: null,
    winRate: null,
    gameDateTime: '2026-09-11T18:30:00',
    stadium: '대전',
    weather: null,
    broadChannel: null,
    homeTeamEmblemUrl: null,
    awayTeamEmblemUrl: null,
    winner: null,
    homeStarter: null,
    awayStarter: null,
    winPitcher: null,
    losePitcher: null,
    homeRheb: null,
    awayRheb: null,
    ...overrides,
  };
}

/** `findUnique` 가 돌려줄 값만 정해 주면 되는 얇은 목. */
function makeService(options: {
  event?: { kboGame: typeof GAME | null } | null;
  fetchSnapshot?: KboRelayPort['fetchSnapshot'];
}): { service: BettingEventRelayService; findUnique: jest.Mock } {
  const findUnique = jest.fn().mockResolvedValue(options.event ?? null);
  const prisma = { bettingEvent: { findUnique } } as unknown as PrismaService;
  const port: KboRelayPort = {
    fetchSnapshot:
      options.fetchSnapshot ?? jest.fn().mockResolvedValue(snapshot()),
  };
  return { service: new BettingEventRelayService(prisma, port), findUnique };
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

describe('성공', () => {
  it('스냅샷을 DTO 로 옮기고 fetchedAt 만 ISO 8601 UTC 로 바꾼다', async () => {
    const { service } = makeService({ event: { kboGame: GAME } });

    const result = await service.getRelay('12');

    expect(result.fetchedAt).toBe('2026-09-11T09:12:03.000Z');
    // 나머지는 손대지 않는다 — gameDateTime 은 오프셋 없는 네이버 원본 그대로다.
    expect(result.gameDateTime).toBe('2026-09-11T18:30:00');
    expect(result.gameId).toBe('20260911NCHH02026');
    expect(result.awayScore).toBe(3);
  });

  it('🔴 경기일을 UTC 게터로 읽는다 — 서버 시간대가 밀려도 날짜가 안 바뀐다', async () => {
    const fetchSnapshot = jest.fn().mockResolvedValue(snapshot());
    const { service } = makeService({
      event: { kboGame: GAME },
      fetchSnapshot,
    });

    await service.getRelay('12');

    // 로컬 게터였다면 UTC 보다 뒤진 시간대에서 2026-09-10 이 됐을 자리다.
    expect(fetchSnapshot).toHaveBeenCalledWith({
      gameDate: '2026-09-11',
      awayTeam: 'NC',
      homeTeam: '한화',
    });
  });
});

describe('404 — 두 이유를 가른다', () => {
  it('그 ID 의 이벤트가 없으면 NOT_FOUND 다', async () => {
    const { service } = makeService({ event: null });

    await expectAppException(
      service.getRelay('999'),
      ERROR_CODES.NOT_FOUND,
      HttpStatus.NOT_FOUND,
    );
  });

  it('BIGINT 범위를 넘는 ID 는 조회하지 않고 NOT_FOUND 다', async () => {
    const { service, findUnique } = makeService({ event: null });
    const tooLarge = (MAX_BIGINT + 1n).toString();

    await expectAppException(
      service.getRelay(tooLarge),
      ERROR_CODES.NOT_FOUND,
      HttpStatus.NOT_FOUND,
    );
    // 그대로 넣으면 드라이버가 던져 500 이 된다.
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('이벤트에 경기가 붙어 있지 않으면 RELAY_NOT_AVAILABLE 이다', async () => {
    // 관리자가 손으로 만든 이벤트.
    const { service } = makeService({ event: { kboGame: null } });

    await expectAppException(
      service.getRelay('12'),
      ERROR_CODES.RELAY_NOT_AVAILABLE,
      HttpStatus.NOT_FOUND,
    );
  });

  it('네이버 일정에서 경기를 못 찾아도 RELAY_NOT_AVAILABLE 이다', async () => {
    const { service } = makeService({
      event: { kboGame: GAME },
      fetchSnapshot: jest.fn().mockResolvedValue(null),
    });

    await expectAppException(
      service.getRelay('12'),
      ERROR_CODES.RELAY_NOT_AVAILABLE,
      HttpStatus.NOT_FOUND,
    );
  });
});

describe('502', () => {
  it('포트가 KboRelayError 를 던지면 RELAY_UPSTREAM_FAILED 다', async () => {
    const { service } = makeService({
      event: { kboGame: GAME },
      fetchSnapshot: jest
        .fn()
        .mockRejectedValue(new KboRelayError('HTTP 503 /schedule/games')),
    });

    await expectAppException(
      service.getRelay('12'),
      ERROR_CODES.RELAY_UPSTREAM_FAILED,
      HttpStatus.BAD_GATEWAY,
    );
  });

  it('네이버 응답 본문을 사용자 메시지에 싣지 않는다', async () => {
    const { service } = makeService({
      event: { kboGame: GAME },
      fetchSnapshot: jest
        .fn()
        .mockRejectedValue(new KboRelayError('HTTP 503 <html>naver internal')),
    });

    await expect(service.getRelay('12')).rejects.toThrow(
      '중계 정보를 가져오지 못했습니다. 잠시 후 다시 시도해 주세요.',
    );
  });

  it('우리 버그는 502 로 가리지 않는다', async () => {
    const { service } = makeService({
      event: { kboGame: GAME },
      fetchSnapshot: jest.fn().mockRejectedValue(new TypeError('버그')),
    });

    // 네이버 탓으로 돌리면 원인이 가려진다 — 전역 필터가 INTERNAL_ERROR 로 마스킹한다.
    await expect(service.getRelay('12')).rejects.toBeInstanceOf(TypeError);
  });
});
