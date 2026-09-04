/**
 * @file betting-events.service.ts
 * @description 베팅 이벤트 생성 및 조회 비즈니스 로직 서비스.
 * 메타데이터 해시 생성, Pending 저장소 선반영 후 온체인 트랜잭션 발행, 동적 상태 파생 목록 조회 및 장기 잔류 감지를 수행한다.
 */

import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BETTING_EVENT_STATUSES, computeMetadataHash } from '@app/shared';
import type { BettingEventStatus } from '@app/shared';
import {
  ADMIN_TX_PORT,
  AdminTxError,
  type AdminTxFailure,
  type AdminTxPort,
  type SentTx,
} from '../../clients/chain/admin-tx.port';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import type {
  BettingEventItemDto,
  BettingEventsPageDto,
} from './dto/betting-events-page.response.dto';
import type { CreateBettingEventRequestDto } from './dto/create-betting-event.request.dto';
import type { CreateBettingEventResponseDto } from './dto/create-betting-event.response.dto';
import {
  DEFAULT_PAGE,
  DEFAULT_SIZE,
  type ListBettingEventsQueryDto,
} from './dto/list-betting-events.query.dto';
import { DEFAULT_STALE_MINUTES } from './dto/stale-pending-events.query.dto';
import type { StalePendingEventsResponseDto } from './dto/stale-pending-events.response.dto';

const [OPEN, CLOSED] = BETTING_EVENT_STATUSES;

/**
 * 트랜잭션이 블록체인 노드 브로드캐스트 전에 로컬에서 확실히 실패하여 대기 행(Pending)을 안전하게 삭제해야 하는 사유 목록.
 */
const DISCARD_PENDING_ON: ReadonlySet<AdminTxFailure> = new Set([
  'REVERTED',
  'INSUFFICIENT_GAS_FUNDS',
]);

/**
 * 베팅 이벤트 관리 서비스.
 */
@Injectable()
export class BettingEventsService {
  private readonly logger = new Logger(BettingEventsService.name);

  /** 화면 마감 임계 여유 시간 (초 단위: closesAt - closeMarginSeconds). */
  private readonly closeMarginSeconds: number;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ADMIN_TX_PORT) private readonly adminTx: AdminTxPort,
    config: ConfigService<Env, true>,
  ) {
    this.closeMarginSeconds = config.get('CLOSE_MARGIN_SECONDS', {
      infer: true,
    });
  }

  /**
   * 관리자 베팅 이벤트를 생성한다.
   * 메타데이터를 pendingEventMetadata에 먼저 기록한 후 관리자 트랜잭션을 전송한다.
   *
   * @param userId 생성 요청한 관리자 사용자 ID
   * @param request 이벤트 생성 요청 DTO
   * @returns 온체인 트랜잭션 전송 결과 (체인 ID, 트랜잭션 해시, 논스)
   * @throws {AppException} 400 입력값 불일치 (시각/베팅액 제약 위반)
   * @throws {AppException} 409 동일 메타데이터 해시 중복
   * @throws {AppException} 422 온체인 Revert 거절
   * @throws {AppException} 502 체인 전송 실패
   */
  async createEvent(
    userId: string,
    request: CreateBettingEventRequestDto,
  ): Promise<CreateBettingEventResponseDto> {
    const startsAt = new Date(request.startsAt);
    const closesAt = new Date(request.closesAt);
    const minBet = BigInt(request.minBet);
    const maxBet = BigInt(request.maxBet);

    assertConsistent({ startsAt, closesAt, minBet, maxBet });

    const metadataHash = computeMetadataHash({
      title: request.title,
      description: null,
      labels: request.labels,
      startsAt,
    });

    await this.savePending(userId, request, metadataHash, startsAt);

    try {
      const sent = await this.adminTx.createEvent({
        metadataHash,
        closesAt,
        optionCount: request.labels.length,
        minAmount: minBet,
        maxAmount: maxBet,
      });

      await this.recordSentTx(metadataHash, sent);

      return {
        chainId: sent.chainId,
        txHash: sent.txHash,
        nonce: sent.nonce.toString(),
      };
    } catch (cause) {
      throw await this.toSendError(cause, metadataHash);
    }
  }

  /**
   * 이벤트 목록을 페이지네이션 및 상태 필터링하여 조회한다.
   * 마감 임계 시각(closesAt - closeMarginSeconds)을 기준으로 조회 시점에 OPEN/CLOSED 상태를 동적 파생한다.
   *
   * @param query 페이지네이션 및 필터 조건 DTO
   * @returns 이벤트 목록 및 페이지 메타데이터
   */
  async listEvents(
    query: ListBettingEventsQueryDto,
  ): Promise<BettingEventsPageDto> {
    const page = query.page ?? DEFAULT_PAGE;
    const size = query.size ?? DEFAULT_SIZE;

    const closingThreshold = new Date(
      Date.now() + this.closeMarginSeconds * 1000,
    );
    const where = buildStatusFilter(query.status, closingThreshold);

    const [totalElements, rows] = await Promise.all([
      this.prisma.bettingEvent.count({ where }),
      this.prisma.bettingEvent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * size,
        take: size,
        select: {
          id: true,
          title: true,
          description: true,
          category: true,
          status: true,
          startsAt: true,
          closesAt: true,
          minBet: true,
          maxBet: true,
          createdAt: true,
          options: {
            select: { optionIndex: true, label: true },
            orderBy: { optionIndex: 'asc' },
          },
        },
      }),
    ]);

    return {
      items: rows.map((row) => this.toItem(row, closingThreshold)),
      page,
      size,
      totalElements,
      totalPages: Math.ceil(totalElements / size),
    };
  }

  /**
   * DB 조회 행 객체를 API 응답 DTO 규격으로 변환한다.
   *
   * @param row DB 이벤트 레코드
   * @param closingThreshold 마감 판정 기준 시각
   * @returns 변환된 단일 이벤트 항목 DTO
   */
  private toItem(
    row: {
      id: bigint;
      title: string;
      description: string | null;
      category: string;
      status: string;
      startsAt: Date;
      closesAt: Date;
      minBet: bigint;
      maxBet: bigint;
      createdAt: Date;
      options: { optionIndex: number; label: string }[];
    },
    closingThreshold: Date,
  ): BettingEventItemDto {
    const displayClosesAt = new Date(
      row.closesAt.getTime() - this.closeMarginSeconds * 1000,
    );

    return {
      id: row.id.toString(),
      title: row.title,
      description: row.description,
      category: row.category,
      options: row.options.map((option) => ({
        optionIndex: option.optionIndex,
        label: option.label,
      })),
      status: deriveStatus(row.status, row.closesAt, closingThreshold),
      startsAt: row.startsAt.toISOString(),
      closesAt: row.closesAt.toISOString(),
      displayClosesAt: displayClosesAt.toISOString(),
      minBet: row.minBet.toString(),
      maxBet: row.maxBet.toString(),
      createdAt: row.createdAt.toISOString(),
    };
  }

  /**
   * 온체인 인덱서와 결합되지 못한 채 장기 잔류 중인 대기 이벤트 목록을 조회한다.
   *
   * @param staleMinutes 지연 판단 기준 시간 (분)
   * @returns 미체결 잔류 대기 이벤트 목록
   */
  async listStalePending(
    staleMinutes: number = DEFAULT_STALE_MINUTES,
  ): Promise<StalePendingEventsResponseDto> {
    const threshold = new Date(Date.now() - staleMinutes * 60_000);

    const pendings = await this.prisma.pendingEventMetadata.findMany({
      where: { createdAt: { lt: threshold } },
      orderBy: { createdAt: 'asc' },
      select: {
        metadataHash: true,
        title: true,
        category: true,
        startsAt: true,
        createdAt: true,
        chainId: true,
        txHash: true,
      },
    });

    const joined = await this.prisma.bettingEvent.findMany({
      where: { metadataHash: { in: pendings.map((row) => row.metadataHash) } },
      select: { metadataHash: true },
    });
    const joinedHashes = new Set(joined.map((row) => row.metadataHash));

    return {
      items: pendings
        .filter((row) => !joinedHashes.has(row.metadataHash))
        .map((row) => ({
          metadataHash: row.metadataHash,
          title: row.title,
          category: row.category,
          startsAt: row.startsAt.toISOString(),
          createdAt: row.createdAt.toISOString(),
          chainId: row.chainId,
          txHash: row.txHash,
        })),
    };
  }

  /**
   * 메타데이터를 pendingEventMetadata 테이블에 사전 저장한다.
   *
   * @param userId 생성자 사용자 ID
   * @param request 이벤트 생성 요청 DTO
   * @param metadataHash 계산된 메타데이터 해시
   * @param startsAt 경기 시작 일시
   */
  private async savePending(
    userId: string,
    request: CreateBettingEventRequestDto,
    metadataHash: string,
    startsAt: Date,
  ): Promise<void> {
    try {
      await this.prisma.pendingEventMetadata.create({
        data: {
          metadataHash,
          category: request.category,
          title: request.title,
          description: null,
          labels: JSON.stringify(request.labels),
          startsAt,
          createdBy: BigInt(userId),
        },
      });
    } catch (cause) {
      if (
        cause instanceof Prisma.PrismaClientKnownRequestError &&
        cause.code === 'P2002'
      ) {
        throw new AppException(
          ERROR_CODES.EVENT_METADATA_DUPLICATED,
          HttpStatus.CONFLICT,
          '같은 내용의 이벤트가 이미 등록돼 있습니다.',
        );
      }
      throw cause;
    }
  }

  /**
   * 전송된 트랜잭션 정보(chainId, txHash)를 대기 행에 기록한다.
   * 전송 자체는 이미 완료된 상태이므로 DB 기록 실패는 예외를 던지지 않고 경고 로그만 남긴다.
   *
   * @param metadataHash 대상 이벤트의 메타데이터 해시
   * @param sent 전송 완료된 트랜잭션 정보
   */
  private async recordSentTx(
    metadataHash: string,
    sent: SentTx,
  ): Promise<void> {
    await this.prisma.pendingEventMetadata
      .update({
        where: { metadataHash },
        data: { chainId: sent.chainId, txHash: sent.txHash },
      })
      .catch((error: unknown) => {
        this.logger.warn(
          `트랜잭션 해시 기록 실패 — metadataHash=${metadataHash} ` +
            `txHash=${sent.txHash} ${String(error)}`,
        );
      });
  }

  /**
   * 트랜잭션 전송 에러를 분석하여 적절한 비즈니스 예외로 변환한다.
   *
   * @param cause 원본 발생 에러
   * @param metadataHash 대상 이벤트의 메타데이터 해시
   * @returns 변환된 AppException 또는 원본 에러
   */
  private async toSendError(
    cause: unknown,
    metadataHash: string,
  ): Promise<unknown> {
    if (!(cause instanceof AdminTxError)) return cause;

    if (DISCARD_PENDING_ON.has(cause.failure)) {
      await this.prisma.pendingEventMetadata
        .delete({ where: { metadataHash } })
        .catch((error: unknown) => {
          this.logger.warn(
            `대기 줄 정리 실패 — metadataHash=${metadataHash} ${String(error)}`,
          );
        });
    }

    if (cause.failure === 'REVERTED') {
      return new AppException(
        ERROR_CODES.EVENT_CHAIN_REJECTED,
        HttpStatus.UNPROCESSABLE_ENTITY,
        '체인이 생성 요청을 거절했습니다. 마감 시각과 베팅 범위를 확인해 주세요.',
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
}

/**
 * 저장된 상태와 마감 시각을 비교하여 노출용 파생 상태를 계산한다.
 *
 * @param stored DB에 저장된 상태 문자열
 * @param closesAt 온체인 마감 일시
 * @param closingThreshold 마감 임계 기준 일시
 * @returns 최종 결정된 베팅 이벤트 상태
 */
function deriveStatus(
  stored: string,
  closesAt: Date,
  closingThreshold: Date,
): BettingEventStatus {
  if (stored === OPEN && closesAt.getTime() <= closingThreshold.getTime()) {
    return CLOSED;
  }
  return stored as BettingEventStatus;
}

/**
 * 동적 상태 파생 기준에 부합하도록 Prisma Where 조건을 구성한다.
 *
 * @param status 필터링할 이벤트 상태
 * @param closingThreshold 마감 임계 기준 일시
 * @returns Prisma BettingEventWhereInput 필터 객체
 */
function buildStatusFilter(
  status: BettingEventStatus | undefined,
  closingThreshold: Date,
): Prisma.BettingEventWhereInput {
  if (status === undefined) return {};

  if (status === OPEN) {
    return { status: OPEN, closesAt: { gt: closingThreshold } };
  }

  if (status === CLOSED) {
    return {
      OR: [
        { status: CLOSED },
        { status: OPEN, closesAt: { lte: closingThreshold } },
      ],
    };
  }

  return { status };
}

/**
 * 이벤트 생성 입력값 간의 시간 및 금액 정합성을 검증한다.
 *
 * @param values 검증할 시각 및 베팅 금액 객체
 * @throws {AppException} 400 정합성 검증 실패 시 상세 오류 내역 포함
 */
function assertConsistent(values: {
  startsAt: Date;
  closesAt: Date;
  minBet: bigint;
  maxBet: bigint;
}): void {
  const details: { field: string; reasons: string[] }[] = [];

  if (values.closesAt.getTime() <= Date.now()) {
    details.push({
      field: 'closesAt',
      reasons: ['closesAt must be in the future'],
    });
  }

  if (values.closesAt.getTime() >= values.startsAt.getTime()) {
    details.push({
      field: 'startsAt',
      reasons: ['startsAt must be later than closesAt'],
    });
  }

  if (values.maxBet < values.minBet) {
    details.push({
      field: 'maxBet',
      reasons: ['maxBet must be greater than or equal to minBet'],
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
