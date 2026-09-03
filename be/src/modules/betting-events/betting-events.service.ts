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
 * 전송이 **브로드캐스트 전에** 실패한 것이 확실한 사유들.
 *
 * ethers 는 보내기 전에 `eth_estimateGas` 를 부르고, revert 할 트랜잭션이면 거기서 던진다
 * (`rpc-admin-tx.adapter.ts`). 가스비 부족도 마찬가지로 서명 전에 걸린다.
 * 이 둘은 체인에 아무것도 남지 않았으므로 **대기 줄을 지워야 한다** — 안 지우면 관리자가
 * 같은 내용으로 다시 시도할 때 UNIQUE 에 걸려 409 로 막힌다.
 *
 * 나머지 둘(`NONCE_CONFLICT` · `CHAIN_UNREACHABLE`)은 **갔는지 알 수 없다.** 노드에 닿지
 * 못한 경우 트랜잭션이 이미 전파됐을 수 있어서, 지웠는데 실제로 갔으면 제목·라벨이
 * 영영 사라진다. 그래서 남긴다 — 짝 없는 대기 줄은 장기 잔류 목록에 드러난다.
 */
const DISCARD_PENDING_ON: ReadonlySet<AdminTxFailure> = new Set([
  'REVERTED',
  'INSUFFICIENT_GAS_FUNDS',
]);

@Injectable()
export class BettingEventsService {
  private readonly logger = new Logger(BettingEventsService.name);

  /** 화면 마감 = `closesAt` − 이 값(초). 기본값이 없는 필수 환경변수다. */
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
   * 관리자 이벤트 생성 (Slice 1.1.1 · 1.1.3).
   *
   * ## 순서가 설계다 — 대기 줄이 **전송보다 먼저**다
   *
   * ```
   * ① 해시 계산 → ② 대기 줄 INSERT → ③ 트랜잭션 전송 → ④ 즉시 응답
   *                                     ⋯ 채굴 ⋯
   *                        ⑤ 인덱서가 로그의 metadataHash 로 ②를 찾아 결합
   * ```
   *
   * 반대 순서(전송 후 INSERT)면 **전송 성공 직후 서버가 죽었을 때 제목·라벨이 사라진다** —
   * 그 시점에 메모리에만 있기 때문이다. 체인에는 이벤트가 남는데 DB 에는 흔적이 없어서
   * 장기 잔류 목록에조차 안 뜨고, 해시가 맞아야 결합되므로 손으로 복구하기도 어렵다.
   *
   * 지금 순서면 최악이 "짝 없는 대기 줄 한 줄" 이고, 그것은 화면에 드러난다.
   *
   * ## 응답에 이벤트 번호가 없다
   *
   * 번호는 채굴 시점에 정해지고(`eventId = ++_eventCount`) 전송 클라이언트는 `tx.wait()` 를
   * 부르지 않는다(S15P21A503-153). 기다리면 관리자가 그만큼 멈춰 있게 된다.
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

    // 해시는 **공유 패키지 하나로만** 계산한다. 인덱서가 같은 함수로 재계산해 온체인
    // 커밋값과 대조하므로(S15P21A503-178), 구현이 둘이 되면 그 대조가 성립하지 않는다.
    const metadataHash = computeMetadataHash({
      title: request.title,
      // 생성 폼에 입력칸이 없다. 해시 함수가 null 을 빈 문자열로 정규화한다.
      description: null,
      labels: request.labels,
      startsAt,
    });

    await this.savePending(userId, request, metadataHash, startsAt);

    try {
      const sent = await this.adminTx.createEvent({
        metadataHash,
        closesAt,
        // 로그에 실려 인덱서가 betting_options 를 그만큼 만든다. 대기 줄의 라벨 개수와
        // 같아야 하며, 다르면 인덱서가 그 이벤트를 건너뛴다.
        optionCount: request.labels.length,
        minAmount: minBet,
        maxAmount: maxBet,
      });

      // 전송이 성공한 시점에 이벤트 생성은 이미 성사됐다. 해시 기록은 그 뒤에 붙는
      // 추적 정보라 응답을 막지 않는다 — {@link recordSentTx} 가 실패를 삼킨다.
      await this.recordSentTx(metadataHash, sent);

      return {
        chainId: sent.chainId,
        txHash: sent.txHash,
        // 프론트 파서가 문자열로 검증한다. 인터셉터에 기대지 않고 여기서 바꾼다 —
        // 기대면 Swagger 문서(DTO 타입)와 실제 응답이 갈라진다.
        nonce: sent.nonce.toString(),
      };
    } catch (cause) {
      throw await this.toSendError(cause, metadataHash);
    }
  }

  /**
   * 이벤트 목록 (Slice 1.1.3 · S15P21A503-285).
   *
   * ## 상태를 저장값 그대로 내보내지 않는다
   *
   * `OPEN → CLOSED` 전이의 주인은 마감 잡(`relayer.service.ts` 의 `closeExpiredEvents`)인데,
   * 그 잡은 `RELAYER_POLL_MS` 주기로만 돈다. 화면 마감이 지나고 다음 틱까지 DB 는 여전히
   * `OPEN` 이라, 그 창에 목록을 부르면 **이미 참가할 수 없는 이벤트가 "참가 가능" 으로 보인다.**
   * 사용자는 베팅을 걸고 그 베팅은 거절된다.
   *
   * 읽는 시점에 한 번 더 판정해 그 창을 닫는다. **DB 는 쓰지 않는다** — 잡은 상태 변경 외에
   * 잔여 베팅 강제 제출까지 하므로 주인 자리를 뺏으면 안 된다. 여기서는 같은 결론을 앞당길 뿐이다.
   *
   * ## 필터도 같은 판정으로 건다
   *
   * 필터를 저장된 `status` 로만 걸면 `?status=OPEN` 으로 조회했는데 응답 항목이 `CLOSED` 로
   * 나오는 모순이 생긴다. 하필 마감 직전이 사람이 가장 많이 새로고침하는 구간이다.
   */
  async listEvents(
    query: ListBettingEventsQueryDto,
  ): Promise<BettingEventsPageDto> {
    const page = query.page ?? DEFAULT_PAGE;
    const size = query.size ?? DEFAULT_SIZE;

    // 마감 잡과 **같은 식**으로 임계를 잡는다(`closesAt <= now + margin`). 다르게 쓰면
    // 두 곳의 판정이 갈려서, 목록은 CLOSED 라는데 잡은 아직 안 닫는 상태가 생긴다.
    const closingThreshold = new Date(
      Date.now() + this.closeMarginSeconds * 1000,
    );
    const where = buildStatusFilter(query.status, closingThreshold);

    const [totalElements, rows] = await Promise.all([
      this.prisma.bettingEvent.count({ where }),
      this.prisma.bettingEvent.findMany({
        where,
        // 정렬은 최신순 고정이다(`api_convention.md` §7). `@@index([createdAt])` 가 받친다.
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
      // 0건이면 0이다. 1로 두면 화면이 "1페이지 중 1페이지" 라면서 목록은 비어 있게 된다.
      totalPages: Math.ceil(totalElements / size),
    };
  }

  /**
   * 목록 행 하나를 응답 항목으로 바꾼다.
   *
   * `id` · `minBet` · `maxBet` 을 **여기서** 문자열로 바꾼다. `ResponseInterceptor` 의 bigint
   * 변환에 기대면 Swagger 문서(DTO 타입)와 실제 응답이 갈라진다 — `createEvent` 의 `nonce` 가
   * 같은 이유로 이미 그렇게 돼 있다.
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
   * 장기 잔류 대기 건 — 결합되지 못한 대기 줄.
   *
   * ```
   * 장기 잔류 = 대기 줄은 있는데 betting_events 에 짝이 없다  (+ createdAt 임계)
   * ```
   *
   * `consumedAt` 같은 컬럼이 필요 없다. 인덱서가 **결합 후에도 대기 줄을 지우지 않기**
   * 때문에 이 판정이 파생으로 나온다(S15P21A503-178).
   *
   * ## 왜 조인이 아니라 쿼리 두 번인가
   *
   * `pending_event_metadata` 와 `betting_events` 사이에 FK 관계가 없어서 Prisma 의
   * `none:` 필터를 쓸 수 없다. raw SQL 로 LEFT JOIN 을 쓰면 타입이 사라지고, 이 목록은
   * **정상 운영이면 비어 있어야 하는 목록**이라 규모를 걱정할 자리가 아니다.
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

    // 빈 배열이면 `in: []` 가 빈 결과를 내므로 분기가 필요 없다.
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
          // null 을 생략하지 않는다 — "기록되지 않음" 과 "필드가 없음" 은 화면에서
          // 다르게 보여야 한다.
          chainId: row.chainId,
          txHash: row.txHash,
        })),
    };
  }

  /**
   * 대기 줄을 넣는다. 중복 판정은 **DB UNIQUE 가 한다** — 미리 조회하면 그 사이에 같은
   * 요청이 또 들어올 수 있어 경합을 막지 못하고, 정상 경로에 쿼리만 하나 는다.
   *
   * `chainEventId` 를 채우지 않는다. 이 시점에 온체인 번호를 알 방법이 없어서 결합 키를
   * `metadataHash` 로 옮겼고, 그 컬럼은 S15P21A503-264 가 지울 때까지만 남아 있다.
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
          // **JSON 배열 문자열**로 저장한다. 읽는 쪽이 이 형식을 고정했다
          // (S15P21A503-178). 다른 형식이면 예외가 아니라 조용히 결합이 안 되고,
          // 대기 줄이 장기 잔류로 남는 것이 유일한 신호다.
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
        // 해시가 제목+설명+라벨+startsAt 를 덮으므로 "완전히 같은 이벤트" 라는 뜻이다.
        // 이미 만들어졌거나, 앞선 시도가 결합되지 못한 채 남아 있다(장기 잔류 목록).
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
   * 전송한 트랜잭션의 해시를 대기 줄에 남긴다 (S15P21A503-271).
   *
   * 결합되지 못한 대기 줄을 보고 **원인을 가르려면** 체인에 물어봐야 하는데, 그러려면
   * 해시가 있어야 한다. 응답으로만 내려주면 관리자가 화면을 새로고침하는 순간 사라진다.
   *
   * ## 실패를 삼킨다
   *
   * 이것은 DB 쿼리이고, 여기서 실패한다는 것은 커넥션·타임아웃 같은 **DB 사정**이라는
   * 뜻이다(체인과 무관하다). 그런데 이 시점에 트랜잭션은 **이미 체인에 나갔다.**
   *
   * - 에러로 응답하면 **실제로 만들어진 이벤트를 실패로 보고**하게 되어 관리자가 다시 만든다
   * - 트랜잭션으로 묶어 되돌리면 되돌아가는 것은 DB 뿐이라 대기 줄까지 사라진다. 체인에는
   *   이벤트가 있는데 DB 에 흔적이 없는 상태가 가장 나쁘다(S15P21A503-177 의 "크래시 창")
   *
   * 삼켰을 때 남는 것은 **해시가 빈 대기 줄 한 줄**이고, 그것은 이 티켓 이전과 같은 상태다.
   * 기능에는 영향이 없다 — 인덱서는 `metadataHash` 로 결합하고, 제목·라벨은 이미 저장돼 있다.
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
   * 전송 실패를 응답으로 옮긴다. 사유에 따라 대기 줄을 지울지도 여기서 정한다
   * ({@link DISCARD_PENDING_ON}).
   */
  private async toSendError(
    cause: unknown,
    metadataHash: string,
  ): Promise<unknown> {
    if (!(cause instanceof AdminTxError)) return cause;

    if (DISCARD_PENDING_ON.has(cause.failure)) {
      // 삭제 실패가 원래 오류를 덮지 않게 한다. 못 지워도 장기 잔류로 드러날 뿐이다.
      await this.prisma.pendingEventMetadata
        .delete({ where: { metadataHash } })
        .catch((error: unknown) => {
          this.logger.warn(
            `대기 줄 정리 실패 — metadataHash=${metadataHash} ${String(error)}`,
          );
        });
    }

    // revert 는 대부분 우리 검증이 놓친 입력 오류다. 4xx 로 내려야 예외 필터가 message 를
    // 지우지 않아(5xx 는 내부 정보 보호로 마스킹한다) 관리자가 사유를 볼 수 있다.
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
 * 저장된 상태 + 시각 → 표시 상태.
 *
 * `SETTLED` · `CANCELLED` 는 손대지 않는다. 그 둘은 시각이 아니라 **체인 로그**가 정하는 값이라
 * 마감이 아무리 지나도 뒤집히지 않는다. `CLOSED` 도 이미 결론이라 다시 볼 필요가 없다.
 */
function deriveStatus(
  stored: string,
  closesAt: Date,
  closingThreshold: Date,
): BettingEventStatus {
  if (stored === OPEN && closesAt.getTime() <= closingThreshold.getTime()) {
    return CLOSED;
  }
  // DB 는 VarChar 라 CHECK 제약이 없다. 인덱서와 마감 잡만 이 컬럼을 쓰고 둘 다 공유 상수를
  // 거치므로, 여기서 다시 검사하지 않고 그대로 통과시킨다.
  return stored as BettingEventStatus;
}

/**
 * 상태 필터를 **파생 기준**으로 만든다.
 *
 * 저장된 `status` 로만 걸면 `?status=OPEN` 의 결과에 `CLOSED` 항목이 섞인다 — 화면 마감은
 * 지났는데 마감 잡이 아직 안 돈 행이다. 표시와 필터가 어긋나면 사용자는 목록을 믿지 못한다.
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
 * 필드 **사이의** 규칙. DTO 가 아니라 여기 있는 이유는 `create-betting-event.request.dto.ts`
 * 머리말에 적었다 — 날짜 비교 데코레이터는 기준 시각이 클래스 로드 시점에 굳는다.
 *
 * 실패 모양을 `ValidationPipe` 와 맞춘다(`bootstrap.ts` 의 `exceptionFactory`). 클라이언트가
 * 두 종류의 검증 실패를 다르게 다룰 이유가 없다.
 */
function assertConsistent(values: {
  startsAt: Date;
  closesAt: Date;
  minBet: bigint;
  maxBet: bigint;
}): void {
  const details: { field: string; reasons: string[] }[] = [];

  // 컨트랙트가 `closesAt <= block.timestamp` 를 revert 한다. 여기서 막으면 가스를 쓰지
  // 않고, 관리자가 사유를 필드 단위로 본다.
  if (values.closesAt.getTime() <= Date.now()) {
    details.push({
      field: 'closesAt',
      reasons: ['closesAt must be in the future'],
    });
  }

  // 마감이 경기 시작보다 **앞**이어야 한다. 반대로 넣으면 경기가 시작된 뒤에도 베팅이
  // 열려 있는데, 컨트랙트는 startsAt 을 모르고 DB 도 두 timestamp 로만 보므로
  // **아무 데서도 에러가 나지 않는다.** 게다가 startsAt 은 해시에 들어가 나중에 못 고친다.
  if (values.closesAt.getTime() >= values.startsAt.getTime()) {
    details.push({
      field: 'startsAt',
      reasons: ['startsAt must be later than closesAt'],
    });
  }

  // 컨트랙트의 `maxAmount < minAmount` revert 와 같은 규칙이다.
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
