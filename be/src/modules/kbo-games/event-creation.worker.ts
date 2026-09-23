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

/**
 * `createFor` 가 돌려주는 것 — 접수증에 **대기 줄의 키를 더한 것** (S15P21A503-862).
 *
 * `SentTx` 만으로는 부족하다. 이 경로는 제목·라벨을 코드가 만들어서 부르는 쪽이 해시를 미리
 * 알 수 없는데, 인덱서 결합이 안 됐을 때 `GET /admin/betting-events/pending` 에서 그 값으로
 * 찾아야 한다.
 */
export interface CreatedEventReceipt {
  /** 대기 줄의 키. 인덱서가 이 값으로 온체인 로그와 결합한다 */
  metadataHash: string;
  /** 전송한 트랜잭션 */
  sent: SentTx;
}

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
    // 🔴 **아래 네 조건은 `event-creation.rules.ts` 의 `assessCreation` 과 같은 규칙이다**
    //    (S15P21A503-862). 여기는 필터(SQL)로, 저기는 경기별 판정(사유를 말해야 해서)으로
    //    적혀 있을 뿐이다. **한쪽만 고치면 둘이 어긋난다** — 로봇은 만드는데 관리자 API 는
    //    거절하는(또는 그 반대) 상태가 된다.
    //
    //    ⚠️ 상수(`EVENT_CLOSE_LEAD_MS` 등) 값만 바꾸는 것은 안전하다. 양쪽이 같은 상수를
    //    쓴다. **위험한 것은 조건을 더하거나 빼거나 성격을 바꾸는 것**이다.
    //
    //    생성 리드타임(`EVENT_CREATION_LEAD_MS`)만은 **여기에만 있는 것이 맞다** —
    //    관리자 경로가 그것을 면제하는 것이 862 의 전부다.
    //
    //    어긋남은 `be/test/admin-kbo-games.e2e-spec.ts` 의 드리프트 검사가 잡는데,
    //    **CI 는 e2e 를 돌리지 않는다**(`run-ci.sh` 는 단위 테스트만 부른다). 즉 이 주석이
    //    실질적인 첫 방어선이다.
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
    // 없다. 관리자 중 가장 먼저 만들어진 계정을 쓴다.
    //
    // ⚠️ **이 값으로 "워커가 만들었다" 를 판별할 수는 없다** (S15P21A503-862). 예전에는
    // `gameId` 유무가 워커 생성분과 손으로 만든 이벤트를 갈라 줬지만, 관리자 생성 API 도
    // `gameId` 를 적는다. 그쪽은 요청한 관리자 본인을 적으므로 **그 관리자가 하필 여기서
    // 고르는 계정과 같으면 둘은 구분되지 않는다.** 구분이 필요해지면 대기 줄에 출처 칸을
    // 따로 둬야 한다.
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
   * ## 왜 `public` 이고 왜 던지는가 (S15P21A503-862)
   *
   * 부르는 곳이 둘로 늘었다 — 이 워커와 관리자 생성 API(`admin-kbo-games.service.ts`).
   * **실패를 다루는 방식이 둘에서 정반대다.** 워커는 경기 여러 건을 도는 루프라 한 건의
   * 예외가 나머지를 막으면 안 되고, API 는 사유에 따라 422 인지 502 인지 갈라 답해야 한다.
   *
   * 그래서 **여기는 던지기만 하고** 바깥 둘이 각자 받는다 — 아래 `createOne` 은 삼켜 로그로,
   * API 는 `AppException` 으로 바꾼다. 해시 규약 · 사전 정보 선수집 · 대기 줄 · 전송이
   * 한 벌로 유지되는 것이 요점이다.
   *
   * 던지기 전에 **대기 줄 정리까지는 해 둔다**(`discardPendingIfSafe`). 그 판단은 부르는
   * 쪽이 누구든 같고, 놓치면 다시 시도할 길이 막힌다.
   *
   * @param game 대상 경기. `aiContents` 는 사전 정보 유무만 본다
   * @param createdBy 대기 줄에 적을 `users.id`
   * @returns 대기 줄 키와 트랜잭션 접수증
   * @throws 대기 줄 UNIQUE 위반(P2002) · `AdminTxError` · 그 밖의 원본 에러
   */
  async createFor(
    game: {
      id: bigint;
      startsAt: Date;
      awayTeam: string;
      homeTeam: string;
      aiContents: { id: bigint }[];
    },
    createdBy: bigint,
  ): Promise<CreatedEventReceipt> {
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

      return { metadataHash, sent };
    } catch (error) {
      await this.discardPendingIfSafe(error, metadataHash);
      throw error;
    }
  }

  /**
   * 한 경기를 만들되 **실패를 삼킨다.** 루프가 다음 경기로 넘어가게 하는 것이 목적이다.
   *
   * @returns 전송에 성공했으면 `true`
   */
  private async createOne(
    game: {
      id: bigint;
      startsAt: Date;
      awayTeam: string;
      homeTeam: string;
      aiContents: { id: bigint }[];
    },
    createdBy: bigint,
  ): Promise<boolean> {
    try {
      await this.createFor(game, createdBy);
      return true;
    } catch (error) {
      this.logFailure(error, game.id, buildTitle(game));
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

  /**
   * 되돌려진 전송의 대기 줄을 지운다. **부르는 쪽이 누구든 같은 판단**이라 `createFor` 안에 둔다.
   *
   * P2002 는 예외다 — 그 줄은 **이 호출이 만든 것이 아니라 이미 있던 것**이라 지우면 남의
   * 진행 중인 전송을 망가뜨린다.
   */
  private async discardPendingIfSafe(
    error: unknown,
    metadataHash: string,
  ): Promise<void> {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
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
  }

  /** 한 경기의 실패를 로그로 남긴다. 나머지 경기를 위해 던지지 않는다. */
  private logFailure(error: unknown, gameId: bigint, title: string): void {
    // 같은 제목·라벨·시작시각의 이벤트가 이미 등록돼 있다.
    //
    // ⚠️ **이 경로가 뜻하는 바가 S15P21A503-862 로 늘었다.** 예전에는 관리자가 손으로 만든
    // 이벤트(`POST /admin/betting-events`)가 유일한 원인이었고 그것들은 `gameId` 가 없어
    // 사람이 정리해야 했다. 지금은 **관리자 생성 API(`POST /admin/kbo-games/:id/betting-event`)가
    // 같은 경기를 먼저 만든 경우**도 여기로 오는데, 그쪽은 `gameId` 가 붙은 정상 이벤트라
    // 아무것도 할 일이 없다. 둘을 로그만으로 가르려면 `pending_event_metadata.gameId` 를 봐야 한다.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      this.logger.warn(
        `같은 메타데이터의 이벤트가 이미 있다 — gameId=${gameId.toString()} "${title}". ` +
          '관리자 생성 API 가 먼저 만들었거나, 손으로 만든 이벤트와 겹쳤다',
      );
      return;
    }

    this.logger.warn(
      `이벤트 생성 실패 — gameId=${gameId.toString()} "${title}" ` +
        (error instanceof AdminTxError ? error.message : String(error)),
    );
  }
}

/**
 * 이벤트 제목을 만든다 — `{원정} vs {홈}`.
 *
 * 🔴 **`metadataHash` 대상이라 생성 후 수정할 수 없다**(상태머신 규칙 6). 형식을 바꾸면
 * 그 뒤 경기부터 다른 해시가 나오고, 이미 만들어진 이벤트의 제목은 고칠 방법이 없다.
 *
 * **날짜를 넣지 않는다** (S15P21A503-751). 예전에는 `M/D` 로 시작했는데, 화면이
 * 제목 아래에 경기 일시를 따로 찍어 같은 날짜가 두 번 나왔다. 그전에 만들어진 이벤트는
 * 위 규칙대로 `M/D ...` 로 남는다 — 두 형식의 공존을 감수한 결정이다 (ADR-0013).
 *
 * 팀명은 스크래퍼 값 그대로 쓴다. BE 는 형식을 바꾸지 않는다 (`kbo_games` 머리말).
 */
function buildTitle(game: { awayTeam: string; homeTeam: string }): string {
  return `${game.awayTeam} vs ${game.homeTeam}`;
}
