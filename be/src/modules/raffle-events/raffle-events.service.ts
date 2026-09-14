/**
 * @file 응모 이벤트 서비스
 * @description 응모 이벤트 등록·조회 비즈니스 로직.
 * 마감 상태를 조회 시점에 파생하고 엔트리 합계를 집계한다.
 */

import { HttpStatus, Injectable } from '@nestjs/common';
import { RAFFLE_EVENT_STATUSES, type RaffleEventStatus } from '@app/shared';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { MAX_BIGINT } from '../../common/bigint-range';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import type {
  CreateRaffleEventResponseDto,
  RafflePrizeResponseDto,
} from './dto/create-raffle-event.response.dto';
import type { CreateRaffleEventRequestDto } from './dto/create-raffle-event.request.dto';
import {
  DEFAULT_PAGE,
  DEFAULT_SIZE,
  type ListRaffleEventsQueryDto,
} from './dto/list-raffle-events.query.dto';
import type { RaffleEventDetailDto } from './dto/raffle-event-detail.response.dto';
import type { RaffleEventsPageDto } from './dto/raffle-events-page.response.dto';
import type {
  MyRaffleResultDto,
  RaffleEventResultResponseDto,
} from './dto/raffle-event-result.response.dto';

const [OPEN, CLOSED, DRAWN] = RAFFLE_EVENT_STATUSES;

/**
 * 상품 등급. 프로토타입은 이벤트당 한 줄만 두고 `quantity` 로 당첨 인원을 표현한다.
 * 스키마는 다단(1등·2등)을 지원하지만 지금은 쓰지 않는다.
 */
const PRIZE_RANK = 1;

/**
 * 응모 이벤트 관리 서비스.
 * 전면 오프체인이라 체인 포트를 주입받지 않는다.
 */
@Injectable()
export class RaffleEventsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 관리자 응모 이벤트를 상품과 함께 생성한다.
   *
   * @param userId 생성 요청한 관리자 사용자 ID (BigInt 문자열)
   * @param request 이벤트 생성 요청 DTO
   * @returns 생성된 이벤트와 상품
   * @throws {AppException} 400 VALIDATION_FAILED 시각 정합성 위반 · `entryPrice` 범위 초과
   */
  async createEvent(
    userId: string,
    request: CreateRaffleEventRequestDto,
  ): Promise<CreateRaffleEventResponseDto> {
    const opensAt = new Date(request.opensAt);
    const closesAt = new Date(request.closesAt);

    assertConsistent({ opensAt, closesAt, entryPrice: request.entryPrice });

    // 관계 중첩 생성이라 이벤트와 상품이 하나의 트랜잭션으로 커밋된다.
    // 상품 없는 이벤트가 남으면 추첨이 뽑을 대상을 찾지 못한다.
    const created = await this.prisma.raffleEvent.create({
      data: {
        title: request.title,
        opensAt,
        closesAt,
        entryPrice: BigInt(request.entryPrice),
        status: OPEN,
        createdBy: BigInt(userId),
        prizes: {
          create: {
            rank: PRIZE_RANK,
            name: request.prize.name,
            quantity: request.prize.quantity,
            description: request.prize.description,
            imageUrl: request.prize.imageUrl,
          },
        },
      },
      include: { prizes: true },
    });

    return {
      id: created.id.toString(),
      title: created.title,
      status: created.status,
      opensAt: created.opensAt.toISOString(),
      closesAt: created.closesAt.toISOString(),
      entryPrice: created.entryPrice.toString(),
      prize: toPrize(created.prizes[0]),
      createdAt: created.createdAt.toISOString(),
    };
  }

  /**
   * 응모 이벤트 목록을 페이지네이션·상태 필터링하여 조회한다.
   *
   * @param user 조회자. 비로그인이면 null 이고 개인 필드가 채워지지 않는다
   * @param query 페이지네이션 및 필터 조건
   * @returns 이벤트 목록과 페이지 메타데이터, 조회자의 마일리지 잔액
   */
  async listEvents(
    user: AuthenticatedUser | null,
    query: ListRaffleEventsQueryDto,
  ): Promise<RaffleEventsPageDto> {
    const page = query.page ?? DEFAULT_PAGE;
    const size = query.size ?? DEFAULT_SIZE;

    // 시각을 한 번만 읽어 필터와 매핑에 같은 값을 넘긴다. 각자 읽으면 수 ms 차이로
    // 경계에 걸친 이벤트가 필터에는 OPEN 인데 응답에는 CLOSED 로 나갈 수 있다.
    const now = new Date();
    const where = buildStatusFilter(query.status, now);

    const [totalElements, rows] = await Promise.all([
      this.prisma.raffleEvent.count({ where }),
      this.prisma.raffleEvent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * size,
        take: size,
        include: { prizes: true },
      }),
    ]);

    const eventIds = rows.map((row) => row.id);
    const [totalEntries, myEntries, myMileageBalance] = await Promise.all([
      this.sumEntries(eventIds),
      user === null ? null : this.sumEntries(eventIds, user.userId),
      user === null ? null : this.findMileageBalance(user.userId),
    ]);

    return {
      items: rows.map((row) =>
        toItem(row, now, {
          total: totalEntries.get(row.id.toString()) ?? 0,
          // 로그인했는데 안 넣은 경우가 0 이고, 비로그인은 null 이다.
          mine:
            myEntries === null ? null : (myEntries.get(row.id.toString()) ?? 0),
        }),
      ),
      page,
      size,
      totalElements,
      totalPages: totalElements === 0 ? 0 : Math.ceil(totalElements / size),
      myMileageBalance,
    };
  }

  /**
   * 응모 이벤트 단건을 조회한다.
   *
   * @param user 조회자. 비로그인이면 null
   * @param id 이벤트 ID
   * @returns 이벤트 상세
   * @throws {AppException} 404 NOT_FOUND 해당 이벤트가 없을 때
   */
  async getEvent(
    user: AuthenticatedUser | null,
    id: bigint,
  ): Promise<RaffleEventDetailDto> {
    const now = new Date();

    const row = await this.prisma.raffleEvent.findUnique({
      where: { id },
      include: { prizes: true },
    });

    if (row === null) {
      throw new AppException(
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        '이벤트를 찾을 수 없습니다.',
      );
    }

    const [totalEntries, myEntries] = await Promise.all([
      this.sumEntries([id]),
      user === null ? null : this.sumEntries([id], user.userId),
    ]);

    return toItem(row, now, {
      total: totalEntries.get(id.toString()) ?? 0,
      mine: myEntries === null ? null : (myEntries.get(id.toString()) ?? 0),
    });
  }

  /**
   * 종료된 응모 이벤트의 추첨 결과(공개 당첨자 명단, 감사 로그, 개인 당첨 결과)를 조회한다.
   *
   * @param user 조회자. 비로그인이면 null 이며 개인 필드는 null 로 나간다
   * @param id 이벤트 ID
   * @returns 추첨 결과 DTO
   * @throws {AppException} 404 NOT_FOUND 이벤트가 없을 때
   * @throws {AppException} 409 RAFFLE_NOT_DRAWN 아직 추첨이 진행되지 않았을 때
   */
  async getEventResult(
    user: AuthenticatedUser | null,
    id: bigint,
  ): Promise<RaffleEventResultResponseDto> {
    const row = await this.prisma.raffleEvent.findUnique({
      where: { id },
      include: { prizes: true },
    });

    if (row === null) {
      throw new AppException(
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        '이벤트를 찾을 수 없습니다.',
      );
    }

    if (row.status !== DRAWN) {
      throw new AppException(
        ERROR_CODES.RAFFLE_NOT_DRAWN,
        HttpStatus.CONFLICT,
        '아직 추첨이 진행되지 않은 이벤트입니다.',
      );
    }

    const userId = user === null ? null : BigInt(user.userId);

    const [winners, totalSum, myEntrySum, myWinner] = await Promise.all([
      this.prisma.raffleWinner.findMany({
        where: { raffleEventId: id },
        include: {
          user: {
            select: { nickname: true },
          },
        },
        orderBy: { id: 'asc' },
      }),
      this.prisma.raffleEntry.aggregate({
        where: { raffleEventId: id },
        _sum: { quantity: true },
      }),
      userId === null
        ? null
        : this.prisma.raffleEntry.aggregate({
            where: { raffleEventId: id, userId },
            _sum: { quantity: true },
          }),
      userId === null
        ? null
        : this.prisma.raffleWinner.findUnique({
            where: {
              raffleEventId_userId: {
                raffleEventId: id,
                userId,
              },
            },
          }),
    ]);

    const prizeRow = row.prizes[0];
    const prize =
      prizeRow !== undefined
        ? toPrize(prizeRow)
        : {
            id: '',
            rank: 1,
            name: '',
            quantity: 0,
            description: null,
            imageUrl: null,
          };

    const myEntries = myEntrySum?._sum.quantity ?? 0;
    const isWinner = myWinner !== null;

    const myResult: MyRaffleResultDto | null =
      user === null
        ? null
        : {
            isEntered: myEntries > 0,
            myEntries,
            isWinner,
            prize: isWinner ? { rank: myWinner.rank, name: prize.name } : null,
          };

    return {
      id: row.id.toString(),
      title: row.title,
      status: 'DRAWN',
      opensAt: row.opensAt.toISOString(),
      closesAt: row.closesAt.toISOString(),
      drawnAt: row.drawnAt?.toISOString() ?? '',
      randomValue: row.randomValue ?? '',
      formula: row.formula ?? '',
      prize,
      totalEntries: totalSum._sum.quantity ?? 0,
      totalWinners: winners.length,
      winners: winners.map((w) => ({
        rank: w.rank,
        nickname: w.user.nickname,
      })),
      myResult,
    };
  }

  /**
   * 이벤트별 엔트리 합계를 구한다.
   *
   * 줄 수가 아니라 `quantity` 의 합이다 — 한 줄이 여러 엔트리를 담고 같은 사람이 여러 번
   * 투입할 수 있어서 `count` 를 쓰면 틀린 숫자가 나간다.
   *
   * @param eventIds 집계할 이벤트 ID 목록. 현재 페이지로 범위를 좁힌다
   * @param userId 주면 그 사용자의 엔트리만 센다
   * @returns 이벤트 ID 문자열 → 엔트리 합계
   */
  private async sumEntries(
    eventIds: bigint[],
    userId?: string,
  ): Promise<Map<string, number>> {
    if (eventIds.length === 0) return new Map();

    const grouped = await this.prisma.raffleEntry.groupBy({
      by: ['raffleEventId'],
      where: {
        raffleEventId: { in: eventIds },
        ...(userId === undefined ? {} : { userId: BigInt(userId) }),
      },
      _sum: { quantity: true },
    });

    // 키를 문자열로 바꾼다. BigInt 를 그대로 Map 키로 쓰면 조회가 늘 빗나간다.
    return new Map(
      grouped.map((row) => [
        row.raffleEventId.toString(),
        row._sum.quantity ?? 0,
      ]),
    );
  }

  /**
   * 조회자의 마일리지 잔액을 문자열로 읽는다.
   *
   * @param userId 사용자 ID (BigInt 문자열)
   * @returns 마일리지 잔액 문자열
   */
  private async findMileageBalance(userId: string): Promise<string> {
    const found = await this.prisma.user.findUniqueOrThrow({
      where: { id: BigInt(userId) },
      select: { mileageBalance: true },
    });

    return found.mileageBalance.toString();
  }
}

/**
 * DB 조회 행을 이벤트 표현으로 변환한다.
 *
 * @param row 이벤트 레코드와 상품
 * @param now 상태 판정 기준 시각
 * @param entries 집계된 엔트리 합계. `mine` 이 null 이면 비로그인이다
 * @returns 변환된 이벤트 DTO
 */
function toItem(
  row: {
    id: bigint;
    title: string;
    status: string;
    opensAt: Date;
    closesAt: Date;
    entryPrice: bigint;
    createdAt: Date;
    prizes: {
      id: bigint;
      rank: number;
      name: string;
      quantity: number;
      description: string | null;
      imageUrl: string | null;
    }[];
  },
  now: Date,
  entries: { total: number; mine: number | null },
): RaffleEventDetailDto {
  return {
    id: row.id.toString(),
    title: row.title,
    status: deriveStatus(row.status, row.closesAt, now),
    opensAt: row.opensAt.toISOString(),
    closesAt: row.closesAt.toISOString(),
    entryPrice: row.entryPrice.toString(),
    prize: toPrize(row.prizes[0]),
    totalEntries: entries.total,
    myEntries: entries.mine,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * 저장된 상태와 마감 시각을 비교해 노출용 파생 상태를 계산한다.
 *
 * 🔴 **`export` 인 이유** (S15P21A503-478): 내 응모 목록(`raffle-entries.service.ts`)도
 * 같은 판정을 해야 한다. 예전에는 그쪽이 DB `status` 를 그대로 내보내, **같은 도메인의
 * 두 API 가 마감된 응모에 서로 다른 답을 주고 있었다.** 로직을 복제하면 두 벌이 되어
 * 다시 갈라진다.
 *
 * @param stored DB 에 저장된 상태 문자열
 * @param closesAt 응모 마감 시각
 * @param now 판정 기준 시각
 * @returns 최종 결정된 상태
 */
export function deriveStatus(
  stored: string,
  closesAt: Date,
  now: Date,
): string {
  if (stored === OPEN && closesAt.getTime() <= now.getTime()) return CLOSED;
  return stored;
}

/**
 * 파생 상태 기준에 부합하도록 Prisma Where 조건을 구성한다.
 *
 * 베팅 이벤트와 달리 `CLOSED` 분기에 OR 이 없다 — 저장되는 값이 `OPEN` 과 `DRAWN` 뿐이라
 * 마감은 오직 조회 시점에만 판정된다.
 *
 * @param status 필터링할 상태
 * @param now 판정 기준 시각
 * @returns Prisma Where 조건
 */
function buildStatusFilter(
  status: RaffleEventStatus | undefined,
  now: Date,
): Prisma.RaffleEventWhereInput {
  if (status === undefined) return {};

  if (status === OPEN) return { status: OPEN, closesAt: { gt: now } };
  if (status === CLOSED) return { status: OPEN, closesAt: { lte: now } };

  return { status };
}

/**
 * 상품 레코드를 응답 DTO 규격으로 변환한다.
 *
 * @param prize DB 상품 레코드
 * @returns 변환된 상품 DTO
 */
function toPrize(prize: {
  id: bigint;
  rank: number;
  name: string;
  quantity: number;
  description: string | null;
  imageUrl: string | null;
}): RafflePrizeResponseDto {
  return {
    id: prize.id.toString(),
    rank: prize.rank,
    name: prize.name,
    quantity: prize.quantity,
    description: prize.description,
    imageUrl: prize.imageUrl,
  };
}

/**
 * 이벤트 입력의 정합성을 검증한다 — 시각 선후와 단가 범위.
 *
 * ## 🔴 `entryPrice` 를 DTO 가 아니라 여기서 보는 이유 (S15P21A503-469, 감사 RAF-01)
 *
 * DTO 의 `@Matches(/^[1-9][0-9]*$/)` 는 **형식만** 본다. 25자리 문자열도 통과하고
 * `BigInt` 변환도 성공하는데, `raffle_events.entryPrice` 는 `BIGINT` 라 그대로 INSERT 하면
 * **드라이버가 던져 500 이 나간다.** `class-validator` 에 이 비교를 해 주는 규칙이 없어서
 * 값 비교를 호출부에서 한다 — `common/bigint-range.ts` 가 적어 둔 그대로다.
 *
 * **자릿수로는 막을 수 없다.** 19자리 `9223372036854775808` 도 넘친다.
 *
 * `id` 와 달리 **400 이다.** 저쪽은 *"그런 줄이 없다"* 라 조회 실패와 결론이 같지만,
 * 이쪽은 담을 수 없는 값을 보낸 **입력 오류**다. `betting-events.service.ts` 의
 * `minBet`·`maxBet` 가드(S15P21A503-311)와 같은 판단·같은 `details` 모양이다.
 *
 * @param values 검증할 시작·마감 시각과 단가 문자열
 * @throws {AppException} 400 VALIDATION_FAILED 필드별 사유를 details 에 싣는다
 */
function assertConsistent(values: {
  opensAt: Date;
  closesAt: Date;
  entryPrice: string;
}): void {
  const details: { field: string; reasons: string[] }[] = [];

  if (BigInt(values.entryPrice) > MAX_BIGINT) {
    details.push({
      field: 'entryPrice',
      reasons: [`entryPrice must not exceed ${MAX_BIGINT.toString()}`],
    });
  }

  if (values.closesAt.getTime() <= Date.now()) {
    details.push({
      field: 'closesAt',
      reasons: ['closesAt must be in the future'],
    });
  }

  if (values.opensAt.getTime() >= values.closesAt.getTime()) {
    details.push({
      field: 'opensAt',
      reasons: ['opensAt must be earlier than closesAt'],
    });
  }

  if (details.length > 0) {
    throw new AppException(
      ERROR_CODES.VALIDATION_FAILED,
      HttpStatus.BAD_REQUEST,
      '입력값이 올바르지 않습니다.',
      details,
    );
  }
}
