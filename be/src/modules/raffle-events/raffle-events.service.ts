/**
 * @file 응모 이벤트 서비스
 * @description 관리자 응모 이벤트 등록 비즈니스 로직.
 * 시각 정합성을 검증하고 이벤트와 상품을 한 트랜잭션으로 생성한다.
 */

import { HttpStatus, Injectable } from '@nestjs/common';
import { RAFFLE_EVENT_STATUSES } from '@app/shared';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import type {
  CreateRaffleEventResponseDto,
  RafflePrizeResponseDto,
} from './dto/create-raffle-event.response.dto';
import type { CreateRaffleEventRequestDto } from './dto/create-raffle-event.request.dto';

const [OPEN] = RAFFLE_EVENT_STATUSES;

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
   * @throws {AppException} 400 VALIDATION_FAILED 시각 정합성 위반
   */
  async createEvent(
    userId: string,
    request: CreateRaffleEventRequestDto,
  ): Promise<CreateRaffleEventResponseDto> {
    const opensAt = new Date(request.opensAt);
    const closesAt = new Date(request.closesAt);

    assertConsistent({ opensAt, closesAt });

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
 * 이벤트 시각 간의 정합성을 검증한다.
 *
 * @param values 검증할 시작·마감 시각
 * @throws {AppException} 400 VALIDATION_FAILED 필드별 사유를 details 에 싣는다
 */
function assertConsistent(values: { opensAt: Date; closesAt: Date }): void {
  const details: { field: string; reasons: string[] }[] = [];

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
