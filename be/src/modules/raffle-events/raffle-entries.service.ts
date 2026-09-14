/**
 * @file 응모 투입 서비스
 * @description 마일리지를 차감하고 엔트리를 적립하는 비즈니스 로직.
 * 멱등키로 재시도를 흡수하고 차감과 적립을 한 트랜잭션으로 확정한다.
 */

import { HttpStatus, Injectable } from '@nestjs/common';
import { RAFFLE_EVENT_STATUSES } from '@app/shared';
import type { AuthenticatedUser } from '../../common/auth/authenticated-user';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import type { CreateRaffleEntryRequestDto } from './dto/create-raffle-entry.request.dto';
import type { CreateRaffleEntryResponseDto } from './dto/create-raffle-entry.response.dto';
import { DEFAULT_PAGE, DEFAULT_SIZE } from './dto/list-raffle-events.query.dto';
import type { ListMyRaffleEntriesQueryDto } from './dto/list-my-entries.query.dto';
import type {
  MyRaffleEntriesPageDto,
  MyRaffleEntryItemDto,
} from './dto/my-entries.response.dto';
import { deriveStatus } from './raffle-events.service';

const [, , DRAWN] = RAFFLE_EVENT_STATUSES;

/** 투입 대상 이벤트에서 읽어야 하는 것. */
type EventRow = {
  id: bigint;
  status: string;
  opensAt: Date;
  closesAt: Date;
  entryPrice: bigint;
};

/** 멱등 재생과 신규 투입이 공유하는 응답 재료. */
type EntryRow = {
  id: bigint;
  raffleEventId: bigint;
  userId: bigint;
  quantity: number;
  createdAt: Date;
};

/**
 * 응모 투입 서비스.
 * 조회·등록과 달리 잔액을 건드리므로 별도 서비스로 둔다.
 */
@Injectable()
export class RaffleEntriesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * 내 응모 이력을 돌려준다 (S15P21A503-205, 완료 기준 ⑥).
   *
   * ## 여기가 마일리지의 **나간 쪽**이다
   *
   * `mileageSpent` 는 저장된 값이 아니라 `quantity × entryPrice` 역산이다. 차감 원장을 두지
   * 않기로 했고(ADR-0008), 그 역산이 성립하는 것은 **`entryPrice` 가 불변**이기 때문이다 —
   * 응모 이벤트가 만들어진 뒤 단가를 고치는 경로가 없다. 🔴 그 불변성이 깨지면 지난 줄의
   * 금액이 조용히 달라진다.
   *
   * ## 당첨은 3값이다
   *
   * 추첨 전(`OPEN`·`CLOSED`)에는 `false` 가 아니라 `null` 이다. `false` 는 "떨어졌다" 이고,
   * 둘을 같은 값으로 만들면 화면이 추첨 전 응모를 낙첨으로 그린다.
   *
   * 당첨 여부는 `raffle_winners` 조인 한 번으로 끝난다 — 한 이벤트에서 1인 1당첨이다.
   *
   * @param user 조회하는 사용자
   * @param query 페이지 조건
   * @returns 응모 이력 페이지 (최신순)
   */
  async listMyEntries(
    user: AuthenticatedUser,
    query: ListMyRaffleEntriesQueryDto,
  ): Promise<MyRaffleEntriesPageDto> {
    const page = query.page ?? DEFAULT_PAGE;
    const size = query.size ?? DEFAULT_SIZE;
    const userId = BigInt(user.userId);
    const where = { userId };
    // 🔴 판정 기준 시각을 한 번만 잡는다 (S15P21A503-478). 행마다 `new Date()` 를 부르면
    // 한 페이지 안에서 마감 경계가 흔들려, 같은 응답에 모순된 상태가 섞일 수 있다.
    const now = new Date();

    const [rows, totalElements] = await Promise.all([
      this.prisma.raffleEntry.findMany({
        where,
        select: {
          id: true,
          raffleEventId: true,
          quantity: true,
          createdAt: true,
          raffleEvent: {
            select: {
              title: true,
              status: true,
              // 🔴 노출 상태를 파생하는 근거 (S15P21A503-478). `CLOSED` 는 저장되지
              // 않는 값이라 이것 없이는 마감된 응모가 영원히 `OPEN` 으로 나간다.
              closesAt: true,
              // 역산의 근거. 불변이라 지난 줄에도 그대로 쓸 수 있다.
              entryPrice: true,
              // 내 당첨 줄만 뽑는다. 없으면 빈 배열이고, 있으면 1개다(1인 1당첨).
              winners: { where: { userId }, select: { rank: true } },
              prizes: { select: { rank: true, name: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * size,
        take: size,
      }),
      this.prisma.raffleEntry.count({ where }),
    ]);

    return {
      items: rows.map((row) => {
        const drawn = row.raffleEvent.status === DRAWN;
        const winner = row.raffleEvent.winners[0];

        return {
          id: row.id.toString(),
          raffleEventId: row.raffleEventId.toString(),
          raffleEventTitle: row.raffleEvent.title,
          quantity: row.quantity,
          mileageSpent: (
            BigInt(row.quantity) * row.raffleEvent.entryPrice
          ).toString(),
          // 🔴 DB 값을 그대로 내보내면 안 된다 (S15P21A503-478, 감사 TST-03).
          // 응모는 `CLOSED` 를 저장하지 않는다 — 마감 잡이 없어 `status` 는 `OPEN` 에서
          // 곧장 `DRAWN` 으로 간다(`raffle-draw.service.ts` 의 같은 설명). 노출할 때
          // `closesAt` 으로 파생해야 하고, 목록 API 는 이미 그렇게 하고 있었다.
          raffleStatus: deriveStatus(
            row.raffleEvent.status,
            row.raffleEvent.closesAt,
            now,
          ) as MyRaffleEntryItemDto['raffleStatus'],
          // 추첨 전에는 false 가 아니라 null 이다.
          isWinner: drawn ? winner !== undefined : null,
          prizeName:
            winner === undefined
              ? null
              : (row.raffleEvent.prizes.find(
                  (prize) => prize.rank === winner.rank,
                )?.name ?? null),
          createdAt: row.createdAt.toISOString(),
        };
      }),
      page,
      size,
      totalElements,
      // 0건이면 0이다. 1로 두면 화면이 "1페이지 중 1페이지" 라면서 목록은 비게 된다.
      totalPages: Math.ceil(totalElements / size),
    };
  }

  /**
   * 마일리지를 차감하고 응모 엔트리를 적립한다.
   *
   * @param user 투입하는 사용자
   * @param eventId 대상 이벤트 ID
   * @param request 멱등키와 투입 수량
   * @returns 만들어진 엔트리와 차감 직후 잔액·누적 수량
   * @throws {AppException} 404 NOT_FOUND 이벤트가 없을 때
   * @throws {AppException} 409 RAFFLE_NOT_OPENED · RAFFLE_CLOSED · RAFFLE_ALREADY_DRAWN 투입 가능 기간이 아닐 때
   * @throws {AppException} 409 RAFFLE_REQUEST_ID_REUSED 멱등키가 다른 내용의 요청에 쓰였을 때
   * @throws {AppException} 409 RAFFLE_ENTRY_IN_PROGRESS 같은 요청이 동시에 두 번 들어왔을 때
   * @throws {AppException} 422 UNPROCESSABLE_ENTITY 마일리지가 모자랄 때
   */
  async createEntry(
    user: AuthenticatedUser,
    eventId: bigint,
    request: CreateRaffleEntryRequestDto,
  ): Promise<CreateRaffleEntryResponseDto> {
    const userId = BigInt(user.userId);

    const event = await this.prisma.raffleEvent.findUnique({
      where: { id: eventId },
      select: {
        id: true,
        status: true,
        opensAt: true,
        closesAt: true,
        entryPrice: true,
      },
    });

    if (event === null) {
      throw new AppException(
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        '이벤트를 찾을 수 없습니다.',
      );
    }

    assertOpen(event, new Date());

    // 차감보다 **먼저** 멱등키를 본다. 순서를 뒤집으면 앞선 투입으로 잔액이 바닥난
    // 사용자가 재시도했을 때 잔액 부족(422)이 먼저 터진다 — 실제로는 이미 성공한 요청이다.
    const replayed = await this.prisma.raffleEntry.findUnique({
      where: { requestId: request.requestId },
    });
    if (replayed !== null) {
      assertSameRequest(replayed, userId, eventId, request.quantity);
      return this.toResponse(replayed, event.entryPrice, userId);
    }

    const cost = event.entryPrice * BigInt(request.quantity);

    const created = await this.prisma.$transaction(async (tx) => {
      // 잔액 판정과 차감이 한 문장이라 DB 가 직렬화한다. 읽고 비교한 뒤 쓰면
      // 동시 요청 둘이 같은 잔액을 읽어 **둘 다 통과한다.**
      const deducted = await tx.user.updateMany({
        where: { id: userId, mileageBalance: { gte: cost } },
        data: { mileageBalance: { decrement: cost } },
      });

      if (deducted.count === 0) {
        throw new AppException(
          ERROR_CODES.UNPROCESSABLE_ENTITY,
          HttpStatus.UNPROCESSABLE_ENTITY,
          '마일리지가 부족합니다.',
        );
      }

      try {
        return await tx.raffleEntry.create({
          data: {
            requestId: request.requestId,
            raffleEventId: eventId,
            userId,
            quantity: request.quantity,
          },
        });
      } catch (cause) {
        // 선조회를 지나온 뒤에 같은 키가 들어왔다는 뜻이다 — 동시에 두 번 보낸 경우다.
        // 트랜잭션이 되감기므로 차감은 남지 않는다.
        if (
          cause instanceof Prisma.PrismaClientKnownRequestError &&
          cause.code === 'P2002'
        ) {
          throw new AppException(
            ERROR_CODES.RAFFLE_ENTRY_IN_PROGRESS,
            HttpStatus.CONFLICT,
            '이미 처리 중인 요청입니다.',
          );
        }
        throw cause;
      }
    });

    return this.toResponse(created, event.entryPrice, userId);
  }

  /**
   * 엔트리 줄을 응답 규격으로 바꾼다. 잔액과 누적 수량은 현재 값을 읽는다.
   *
   * @param entry 대상 엔트리 줄
   * @param entryPrice 이벤트의 1엔트리당 마일리지
   * @param userId 조회 대상 사용자
   * @returns 투입 응답 DTO
   */
  private async toResponse(
    entry: EntryRow,
    entryPrice: bigint,
    userId: bigint,
  ): Promise<CreateRaffleEntryResponseDto> {
    const [balance, total] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { mileageBalance: true },
      }),
      this.prisma.raffleEntry.aggregate({
        where: { raffleEventId: entry.raffleEventId, userId },
        _sum: { quantity: true },
      }),
    ]);

    return {
      id: entry.id.toString(),
      raffleEventId: entry.raffleEventId.toString(),
      quantity: entry.quantity,
      spentMileage: (entryPrice * BigInt(entry.quantity)).toString(),
      myMileageBalance: balance.mileageBalance.toString(),
      myEntries: total._sum.quantity ?? 0,
      createdAt: entry.createdAt.toISOString(),
    };
  }
}

/**
 * 투입할 수 있는 기간인지 검사한다.
 *
 * 저장된 `status` 를 보지 않는다 — 마감 잡을 두지 않기로 해서 `CLOSED` 는 저장되지 않는
 * 파생 전용 값이다. `status === 'CLOSED'` 로 판정하면 영원히 거짓이 된다.
 *
 * @param event 대상 이벤트
 * @param now 판정 기준 시각
 * @throws {AppException} 409 RAFFLE_NOT_OPENED 시작 전 · RAFFLE_CLOSED 마감 후 · RAFFLE_ALREADY_DRAWN 추첨 완료
 */
function assertOpen(event: EventRow, now: Date): void {
  if (event.status === DRAWN) {
    throw new AppException(
      ERROR_CODES.RAFFLE_ALREADY_DRAWN,
      HttpStatus.CONFLICT,
      '이미 추첨이 끝난 이벤트입니다.',
    );
  }

  if (now.getTime() < event.opensAt.getTime()) {
    throw new AppException(
      ERROR_CODES.RAFFLE_NOT_OPENED,
      HttpStatus.CONFLICT,
      '아직 응모가 시작되지 않았습니다.',
    );
  }

  if (now.getTime() >= event.closesAt.getTime()) {
    throw new AppException(
      ERROR_CODES.RAFFLE_CLOSED,
      HttpStatus.CONFLICT,
      '응모가 마감된 이벤트입니다.',
    );
  }
}

/**
 * 멱등키로 찾은 엔트리가 이번 요청과 같은 것인지 검사한다.
 *
 * 같은 키로 **다른 내용**이 오면 재시도가 아니다 — 남의 키를 쓰거나 수량을 바꿔 보낸
 * 것이므로 앞선 결과를 돌려주면 안 된다.
 *
 * @param entry 멱등키로 찾은 엔트리
 * @param userId 요청자
 * @param eventId 요청 대상 이벤트
 * @param quantity 요청 수량
 * @throws {AppException} 409 RAFFLE_REQUEST_ID_REUSED 하나라도 어긋날 때
 */
function assertSameRequest(
  entry: EntryRow,
  userId: bigint,
  eventId: bigint,
  quantity: number,
): void {
  const same =
    entry.userId === userId &&
    entry.raffleEventId === eventId &&
    entry.quantity === quantity;

  if (!same) {
    throw new AppException(
      ERROR_CODES.RAFFLE_REQUEST_ID_REUSED,
      HttpStatus.CONFLICT,
      '이미 사용된 요청 식별자입니다.',
    );
  }
}
