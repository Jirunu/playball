/**
 * @file EventCreationWorker
 * @description 경기 시작 6시간 전이 지났는데 이벤트가 없는 경기를 찾아 베팅 이벤트를 온체인에 생성하는 처리기.
 */

import { Inject, Injectable, Logger } from '@nestjs/common';
import { computeMetadataHash } from '@app/shared';
import type { KboGameStatus, UserRole } from '@app/shared';
import {
  ADMIN_TX_PORT,
  AdminTxError,
  type AdminTxFailure,
  type AdminTxPort,
  type SentTx,
} from '../../clients/chain/admin-tx.port';
import { PRE_INFO_TYPE } from '../../common/ai-content-types';
import { PrismaService } from '../../common/prisma/prisma.service';
import { Prisma } from '../../generated/prisma/client';
import {
  EVENT_CATEGORY,
  EVENT_CLOSE_LEAD_MS,
  EVENT_CREATION_LEAD_MS,
  EVENT_MAX_BET,
  EVENT_MIN_BET,
} from './kbo-games.constants';
import { PregameCollectWorker } from './pregame-collect.worker';

/** 한 번 실행한 결과. 스케줄러가 로그를 남길지 판단하는 데 쓴다. */
export interface EventCreationResult {
  /** 전송에 성공한 경기 수 */
  created: number;
  /** 전송하지 못한 경기 수 */
  failed: number;
}

/** 이벤트를 만들 이유가 있는 유일한 상태. 취소·종료 경기는 대상이 아니다. */
const SCHEDULED: KboGameStatus = 'SCHEDULED';

/** `users.role` 관리자 값. 타입이 `@app/shared` 의 `USER_ROLES` 에 묶여 오타를 막는다. */
const ADMIN_ROLE: UserRole = 'ADMIN';

/**
 * 대기 줄을 지워도 되는 전송 실패 사유. `betting-events.service.ts` 의 `DISCARD_PENDING_ON`
 * 과 같은 목록이고 같은 이유로 같아야 한다 — **체인에 아무것도 가지 않았음이 확실한** 둘뿐이다.
 *
 * 🔴 `UNKNOWN` 을 넣으면 안 된다. 갔는지 모르는 트랜잭션의 대기 줄을 지우면, 그것이 뒤늦게
 * 채굴됐을 때 인덱서가 결합할 짝을 잃는다 (`admin-tx.port.ts` 의 `UNKNOWN` 주석).
 */
const DISCARD_PENDING_ON: ReadonlySet<AdminTxFailure> = new Set([
  'REVERTED',
  'INSUFFICIENT_GAS_FUNDS',
]);

/**
 * 베팅 이벤트 생성 처리기 (S15P21A503-491).
 *
 * ## 왜 주기 폴링인가
 *
 * 기준이 **경기마다 다른 시각**이다 — 18:30 경기는 12:30, 14:00 경기는 08:00 에 만들어야
 * 한다. 사전 정보 수집(-504)처럼 벽시계 시각 하나로는 못 잡아서 주기적으로 후보를 훑는다.
 *
 * ## 관리자 생성 API 와 절차가 같은데 왜 따로 쓰는가
 *
 * depcruise `no-cross-module-import` 가 `modules/kbo-games` → `modules/betting-events` 를
 * 막는다. 반대로 워커를 `betting-events` 에 두면 이번엔 사전 정보 수집(`kbo-games`)을 못
 * 부른다 — **어느 쪽에 둬도 한쪽은 못 부른다.**
 *
 * 그래서 모듈 바깥에 있는 셋(`computeMetadataHash` · `AdminTxPort` · `PrismaService`)을
 * 직접 부른다. 🔴 **`betting-events.service.ts` 의 `createEvent` 와 같은 해시 규약을
 * 쓴다** — 한쪽의 해시 입력이 바뀌면 다른 쪽도 함께 바꿔야 인덱서가 양쪽을 같은 방식으로
 * 결합한다.
 *
 * 갈라지는 부분도 실제로 있다. 이 워커만 `gameId` 를 적고, HTTP 4xx 매핑이 없으며,
 * 입력 검증(`assertConsistent`)도 없다 — 값을 사람이 아니라 코드가 만든다.
 *
 * ## 경기당 이벤트 하나를 무엇이 지키는가
 *
 * 전송 직후부터 인덱서 결합까지 `kbo_games.bettingEventId` 는 계속 `NULL` 이다. 그 조건만
 * 보면 **5분 뒤 틱이 같은 경기로 이벤트를 하나 더 만든다.** 온체인이라 되돌릴 수 없다.
 *
 * 그래서 후보 조건에 *"대기 줄이 없다"* 를 함께 건다 — **"먼저 붙은 것을 유지"** 정책이다
 * (S15P21A503-488 이 이 티켓으로 미뤄 둔 결정).
 *
 * | 전송 결과 | 대기 줄 | 다음 틱 |
 * |---|---|---|
 * | 성공 | 남는다 → 인덱서가 결합 | 후보 아님 |
 * | `REVERTED` · 가스 부족 | **지운다** (체인에 안 갔음이 확실) | 다시 시도한다 |
 * | `CHAIN_UNREACHABLE` · `UNKNOWN` 등 | 남긴다 (갔는지 모른다) | 후보 아님 — `GET /admin/betting-events/pending` 장기 잔류 목록에 뜬다 |
 */
@Injectable()
export class EventCreationWorker {
  private readonly logger = new Logger(EventCreationWorker.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(ADMIN_TX_PORT) private readonly adminTx: AdminTxPort,
    private readonly pregame: PregameCollectWorker,
  ) {}

  /**
   * 한 번 실행한다.
   *
   * **한 경기의 실패가 나머지를 막지 않는다.** 경기마다 따로 잡고 다음으로 넘어간다.
   *
   * @param now 판정 기준 시각. 테스트가 주입한다
   */
  async runOnce(now: Date = new Date()): Promise<EventCreationResult> {
    const games = await this.prisma.kboGame.findMany({
      where: {
        // 완료 기준 — 취소된 경기는 건너뛴다. `FINISHED` 는 아래 시각 조건이 함께 막는다.
        status: SCHEDULED,
        startsAt: {
          // 생성 리드타임(6시간)이 지났다.
          lte: new Date(now.getTime() + EVENT_CREATION_LEAD_MS),
          // 완료 기준 — 마감 시각(시작 30분 전)이 이미 지난 경기는 건너뛴다.
          gt: new Date(now.getTime() + EVENT_CLOSE_LEAD_MS),
        },
        // 인덱서가 결합을 끝낸 경기.
        bettingEventId: null,
        // 완료 기준 — 경기당 하나. 머리말의 "먼저 붙은 것을 유지" 표를 참고한다.
        pendingMetadata: { none: {} },
      },
      orderBy: { startsAt: 'asc' },
      // 사전 정보가 이미 있는지만 본다. 내용은 쓰지 않으므로 한 줄이면 충분하다.
      include: {
        aiContents: {
          where: { type: PRE_INFO_TYPE },
          select: { id: true },
          take: 1,
        },
      },
    });

    if (games.length === 0) return { created: 0, failed: 0 };

    // 대기 줄의 `createdBy` 는 `users` FK 라 실재하는 사용자가 필요한데 워커에는 요청자가
    // 없다. 관리자 중 가장 먼저 만들어진 계정을 쓴다 — 손으로 만든 이벤트와의 구분은
    // `gameId` 유무가 이미 해 준다.
    const admin = await this.prisma.user.findFirst({
      where: { role: ADMIN_ROLE },
      orderBy: { id: 'asc' },
      select: { id: true },
    });

    if (admin === null) {
      // 회차를 통째로 건너뛴다. 경기마다 같은 실패를 반복해 봐야 로그만 늘어난다.
      this.logger.error(
        `관리자 계정이 없어 이벤트를 만들지 못한다 — 대상 ${games.length}경기`,
      );
      return { created: 0, failed: games.length };
    }

    let created = 0;
    let failed = 0;

    // 순차로 보낸다. 같은 관리자 지갑에서 나가는 트랜잭션이라 병렬로 던지면 논스가 충돌한다.
    for (const game of games) {
      const sent = await this.createOne(game, admin.id);
      if (sent) created += 1;
      else failed += 1;
    }

    return { created, failed };
  }

  /**
   * 한 경기의 베팅 이벤트를 만든다 — 대기 줄을 넣고 온체인에 보낸다.
   *
   * @returns 전송에 성공했으면 `true`
   */
  private async createOne(
    game: {
      id: bigint;
      gameDate: Date;
      startsAt: Date;
      awayTeam: string;
      homeTeam: string;
      aiContents: { id: bigint }[];
    },
    createdBy: bigint,
  ): Promise<boolean> {
    const labels = [game.awayTeam, game.homeTeam];
    const title = buildTitle(game);
    const metadataHash = computeMetadataHash({
      title,
      description: null,
      labels,
      startsAt: game.startsAt,
    });

    try {
      // 티켓의 "사전 정보가 아직 없으면 먼저 수집한 뒤 만든다".
      //
      // 이벤트보다 **먼저** 부른다. 수집은 경기당 한 번뿐이라, 이벤트만 먼저 만들고 넘어가면
      // 정오 수집을 놓친 경기는 사전 정보를 영영 못 받는다.
      //
      // **반환값을 보지 않는다.** `collectOne` 은 실패를 스스로 삼키고 `'failed'` 를
      // 돌려준다 — 즉 AI 가 불통이어도 여기서 던지지 않고 이벤트 생성이 이어진다. 그게
      // 맞는 동작이다. 정보가 비는 것보다 **베팅 자체가 안 열리는 쪽이 나쁘고**, 여기서
      // 멈추면 다음 틱에 다시 시도하다 마감(시작 30분 전)을 넘겨 영영 안 만들어진다.
      //
      // **`storeEmpty` 를 켜는 유일한 자리다** (S15P21A503-549). 정오 잡은 최근 전적이
      // 양 팀 다 비면 저장을 미루고 다음 회차를 노리는데, 여기는 그 "다음 회차" 가
      // 없다 — 이벤트가 생기면 두 워커 모두 이 경기를 다시 보지 않는다. 여기서 막으면
      // 최근 전적 두 칸을 아끼려다 순위·상대 전적·뉴스·선발까지 통째로 잃는다.
      if (game.aiContents.length === 0) {
        await this.pregame.collectOne(game, { storeEmpty: true });
      }

      await this.prisma.pendingEventMetadata.create({
        data: {
          metadataHash,
          category: EVENT_CATEGORY,
          title,
          description: null,
          // JSON 배열 문자열이다. 읽는 쪽(인덱서)이 형식을 고정했다 (S15P21A503-178).
          labels: JSON.stringify(labels),
          startsAt: game.startsAt,
          createdBy,
          // ★ 이 워커가 존재하는 이유. 인덱서가 이 값을 따라가 경기 줄에 이벤트를 연결한다
          //   (S15P21A503-488, `indexer/handlers/event-created.ts`).
          gameId: game.id,
        },
      });

      const sent = await this.adminTx.createEvent({
        metadataHash,
        closesAt: new Date(game.startsAt.getTime() - EVENT_CLOSE_LEAD_MS),
        optionCount: labels.length,
        minAmount: EVENT_MIN_BET,
        maxAmount: EVENT_MAX_BET,
      });

      await this.recordSentTx(metadataHash, sent);

      return true;
    } catch (error) {
      await this.onFailure(error, game.id, title, metadataHash);
      return false;
    }
  }

  /**
   * 전송된 트랜잭션 정보를 대기 줄에 기록한다.
   *
   * 전송은 이미 끝났으므로 기록 실패로 던지지 않는다 — 잃는 것은 추적 정보뿐이고,
   * 던지면 성공한 전송이 실패로 세어진다 (`betting-events.service.ts` 와 같은 판단).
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

  /** 한 경기의 실패를 처리한다. 나머지 경기를 위해 던지지 않는다. */
  private async onFailure(
    error: unknown,
    gameId: bigint,
    title: string,
    metadataHash: string,
  ): Promise<void> {
    // 같은 제목·라벨·시작시각의 이벤트가 이미 등록돼 있다. 관리자가 손으로 만든 경우가
    // 유일한 경로다 — 그 이벤트에는 `gameId` 가 없어 AI 기능이 붙지 않으므로, 사람이
    // 보고 정리해야 한다. 다음 틱이 같은 실패를 반복하므로 로그가 그 신호다.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      this.logger.warn(
        `같은 메타데이터의 이벤트가 이미 있다 — gameId=${gameId.toString()} "${title}". ` +
          '관리자가 손으로 만든 이벤트로 보인다',
      );
      return;
    }

    if (
      error instanceof AdminTxError &&
      DISCARD_PENDING_ON.has(error.failure)
    ) {
      // 체인에 아무것도 가지 않았음이 확실하다. 대기 줄을 지워 다음 틱이 다시 시도하게 한다.
      await this.prisma.pendingEventMetadata
        .delete({ where: { metadataHash } })
        .catch((cause: unknown) => {
          this.logger.warn(
            `대기 줄 정리 실패 — metadataHash=${metadataHash} ${String(cause)}`,
          );
        });
    }

    this.logger.warn(
      `이벤트 생성 실패 — gameId=${gameId.toString()} "${title}" ` +
        (error instanceof AdminTxError ? error.message : String(error)),
    );
  }
}

/**
 * 이벤트 제목을 만든다 — `M/D {원정} vs {홈}`.
 *
 * 🔴 **`metadataHash` 대상이라 생성 후 수정할 수 없다**(상태머신 규칙 6). 형식을 바꾸면
 * 그 뒤 경기부터 다른 해시가 나오고, 이미 만들어진 이벤트의 제목은 고칠 방법이 없다.
 *
 * `gameDate` 는 KST 달력 `DATE` 라 UTC 자정으로 저장된다 — 그래서 `getUTC*` 로 읽어야
 * 시간대 보정 없이 그 날짜가 나온다. `startsAt` 을 쓰면 UTC 변환에서 날짜가 하루 밀린다.
 *
 * 팀명은 스크래퍼 값 그대로 쓴다. BE 는 형식을 바꾸지 않는다 (`kbo_games` 머리말).
 */
function buildTitle(game: {
  gameDate: Date;
  awayTeam: string;
  homeTeam: string;
}): string {
  const month = game.gameDate.getUTCMonth() + 1;
  const day = game.gameDate.getUTCDate();

  return `${month}/${day} ${game.awayTeam} vs ${game.homeTeam}`;
}
