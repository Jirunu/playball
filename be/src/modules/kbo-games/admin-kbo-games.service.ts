/**
 * @file AdminKboGamesService
 * @description 관리자가 경기를 지목해 베팅 이벤트를 만드는 경로 (S15P21A503-862).
 */

import { HttpStatus, Injectable } from '@nestjs/common';
import { AdminTxError } from '../../clients/chain/admin-tx.port';
import { PRE_INFO_TYPE } from '../../common/ai-content-types';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { kstCalendarDate } from '../../common/time/kst';
import { Prisma } from '../../generated/prisma/client';
import {
  AdminKboGameItemDto,
  AdminKboGamesResponseDto,
} from './dto/admin-kbo-games.response.dto';
import { CreateGameBettingEventResponseDto } from './dto/create-game-betting-event.response.dto';
import { ListKboGamesQueryDto } from './dto/list-kbo-games.query.dto';
import {
  assessCreation,
  type CreationBlockReason,
} from './event-creation.rules';
import { EventCreationWorker } from './event-creation.worker';

/** 판정에 필요한 만큼만 싣는 조회 옵션. 목록과 단건이 같은 모양을 써야 판정이 같아진다. */
const ASSESS_INCLUDE = {
  // 개수만 본다 — 한 줄이면 충분하다.
  pendingMetadata: { select: { metadataHash: true }, take: 1 },
} as const;

/** 사유별 안내 문구. 화면 분기는 `details.reason` 으로 하고 이것은 사람이 읽는 줄이다. */
const REASON_MESSAGES: Readonly<Record<CreationBlockReason, string>> = {
  NOT_SCHEDULED: '취소되었거나 이미 끝난 경기입니다.',
  TOO_EARLY: '오늘 경기만 만들 수 있습니다.',
  CLOSE_PASSED: '베팅 마감 시각(경기 시작 30분 전)이 지났습니다.',
  EVENT_EXISTS: '이미 베팅 이벤트가 있는 경기입니다.',
  PENDING_EXISTS: '이미 생성 요청이 전송되어 반영을 기다리는 중입니다.',
};

/**
 * 관리자 경기 조회·이벤트 생성 서비스 (S15P21A503-862).
 *
 * ## 왜 `kbo-games` 모듈에 있는가
 *
 * depcruise `no-cross-module-import` 가 `modules/kbo-games` ↔ `modules/betting-events` 를
 * 양방향으로 막는다. 생성 절차를 쥔 `EventCreationWorker` 가 이 모듈에 있으므로 그것을
 * 부르는 코드도 여기 있어야 한다.
 *
 * ## 이 서비스가 워커와 다르게 하는 일은 셋뿐이다
 *
 * 1. **리드타임(6시간)을 보지 않는다** — 대신 `assessCreation` 의 `TOO_EARLY` 가 상한을 건다
 * 2. **요청한 관리자를 `createdBy` 로 적는다** — 워커는 요청자가 없어 첫 관리자를 쓴다
 * 3. **실패를 HTTP 로 번역한다** — 워커는 삼키고 로그로 끝낸다
 *
 * 생성 절차 자체(해시 규약 · 사전 정보 선수집 · 대기 줄 · 전송)는 `createFor` 하나를 부른다.
 * **그래야 QA 가 확인한 것이 실제 운영 경로와 같은 것이 된다.**
 */
@Injectable()
export class AdminKboGamesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly eventCreation: EventCreationWorker,
  ) {}

  /**
   * 그날 경기를 생성 가능 여부와 함께 돌려준다.
   *
   * **만들 수 없는 경기도 담는다.** `SCHEDULED` 만 담으면 우천 취소된 경기가 목록에서 통째로
   * 사라지고, QA 는 *"경기가 왜 안 보이지"* 로 헤맨다 — 그것이 이 티켓이 없애려는 상황이다.
   *
   * @param query 조회 조건. `date` 를 생략하면 오늘 KST
   * @returns 시작 시각 오름차순 목록
   * @throws {AppException} 400 VALIDATION_FAILED 달력에 없는 날짜
   */
  async listGames(
    query: ListKboGamesQueryDto,
  ): Promise<AdminKboGamesResponseDto> {
    const now = new Date();
    const gameDate =
      query.date === undefined
        ? kstCalendarDate(now)
        : toCalendarDate(query.date);

    const games = await this.prisma.kboGame.findMany({
      where: { gameDate },
      // 워커의 `orderBy` 와 같게 둔다.
      orderBy: { startsAt: 'asc' },
      include: ASSESS_INCLUDE,
    });

    return { games: games.map((game) => toItem(game, now)) };
  }

  /**
   * 경기를 지목해 베팅 이벤트를 만든다 — 워커와 같은 경로를 리드타임만 빼고 태운다.
   *
   * @param rawGameId 경로 파라미터의 경기 ID
   * @param userId 요청한 관리자 (`users.id` 문자열)
   * @returns 온체인 트랜잭션 접수증
   * @throws {AppException} 404 NOT_FOUND 그런 경기가 없다
   * @throws {AppException} 409 GAME_EVENT_NOT_CREATABLE 만들 수 없는 경기 (`details.reason`)
   * @throws {AppException} 422 EVENT_CHAIN_REJECTED 체인이 되돌렸다
   * @throws {AppException} 502 CHAIN_SEND_FAILED 체인에 보내지 못했다
   */
  async createEvent(
    rawGameId: string,
    userId: string,
  ): Promise<CreateGameBettingEventResponseDto> {
    const now = new Date();

    const game = await this.prisma.kboGame.findUnique({
      where: { id: BigInt(rawGameId) },
      include: {
        ...ASSESS_INCLUDE,
        // `createFor` 가 사전 정보 유무로 선수집 여부를 정한다. 워커의 조회와 같은 모양이다.
        aiContents: {
          where: { type: PRE_INFO_TYPE },
          select: { id: true },
          take: 1,
        },
      },
    });

    if (game === null) {
      throw new AppException(
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        '요청한 경기를 찾을 수 없습니다.',
      );
    }

    const verdict = assessCreation(game, now);
    if (!verdict.creatable) throw notCreatable(verdict.reason);

    try {
      const receipt = await this.eventCreation.createFor(game, BigInt(userId));

      return {
        metadataHash: receipt.metadataHash,
        chainId: receipt.sent.chainId,
        txHash: receipt.sent.txHash,
        nonce: String(receipt.sent.nonce),
      };
    } catch (error) {
      throw toHttpError(error);
    }
  }
}

/**
 * `YYYY-MM-DD` 를 `@db.Date` 비교용 UTC 자정 값으로.
 *
 * 🔴 **실존 여부를 여기서 본다.** `new Date('2026-02-31T...')` 은 던지지 않고 3월 3일로
 * 굴러가므로, 검사가 없으면 **엉뚱한 날의 목록이 아무 오류 없이 나간다.**
 */
function toCalendarDate(date: string): Date {
  const parsed = new Date(`${date}T00:00:00.000Z`);

  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date
  ) {
    throw new AppException(
      ERROR_CODES.VALIDATION_FAILED,
      HttpStatus.BAD_REQUEST,
      '달력에 없는 날짜입니다.',
      [{ field: 'date', reasons: ['실제로 존재하는 날짜여야 합니다.'] }],
    );
  }

  return parsed;
}

/** 목록 한 줄로 바꾼다. 판정은 `assessCreation` 하나가 한다. */
function toItem(
  game: {
    id: bigint;
    gameDate: Date;
    startsAt: Date;
    awayTeam: string;
    homeTeam: string;
    stadium: string | null;
    status: string;
    bettingEventId: bigint | null;
    pendingMetadata: { metadataHash: string }[];
  },
  now: Date,
): AdminKboGameItemDto {
  const verdict = assessCreation(game, now);

  return {
    gameId: game.id.toString(),
    gameDate: game.gameDate.toISOString().slice(0, 10),
    startsAt: game.startsAt.toISOString(),
    awayTeam: game.awayTeam,
    homeTeam: game.homeTeam,
    stadium: game.stadium,
    status: game.status,
    bettingEventId: game.bettingEventId?.toString() ?? null,
    creatable: verdict.creatable,
    // `creatable: true` 면 칸 자체가 없다 — `-883` 의 `available`/`reason` 과 같은 계약이다.
    ...(verdict.creatable ? {} : { reason: verdict.reason }),
  };
}

/** 생성 불가 판정을 409 로. **사유는 코드가 아니라 `details.reason` 이 싣는다.** */
function notCreatable(reason: CreationBlockReason): AppException {
  return new AppException(
    ERROR_CODES.GAME_EVENT_NOT_CREATABLE,
    HttpStatus.CONFLICT,
    REASON_MESSAGES[reason],
    { reason },
  );
}

/**
 * `createFor` 가 던진 것을 HTTP 로 번역한다.
 *
 * 🔴 **P2002 를 반드시 잡는다.** 판정과 생성 사이가 트랜잭션이 아니라 그 틈에 워커 틱이
 * 같은 경기를 먼저 만들 수 있는데, 놓치면 **500 으로 나간다.** 결과적으로 사용자가 보는
 * 것은 판정이 `PENDING_EXISTS` 로 막았을 때와 똑같은 상황이라 같은 답을 돌려준다.
 *
 * 되돌림이 **422 인 것은 생성 경로이기 때문**이다 — 확정·취소의 409 와 다르다
 * (`betting-events.service.ts` 의 `toChainError` 표).
 */
function toHttpError(cause: unknown): unknown {
  if (
    cause instanceof Prisma.PrismaClientKnownRequestError &&
    cause.code === 'P2002'
  ) {
    return notCreatable('PENDING_EXISTS');
  }

  if (!(cause instanceof AdminTxError)) return cause;

  if (cause.failure === 'REVERTED') {
    return new AppException(
      ERROR_CODES.EVENT_CHAIN_REJECTED,
      HttpStatus.UNPROCESSABLE_ENTITY,
      '체인이 이벤트 생성 요청을 거절했습니다.',
      { failure: cause.failure, detail: cause.detail },
    );
  }

  return new AppException(
    ERROR_CODES.CHAIN_SEND_FAILED,
    HttpStatus.BAD_GATEWAY,
    '체인에 요청을 보내지 못했습니다.',
    { failure: cause.failure },
  );
}
