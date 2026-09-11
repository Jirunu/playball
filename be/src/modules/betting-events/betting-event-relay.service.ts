/**
 * @file betting-event-relay.service.ts
 * @description 이벤트에 연결된 KBO 경기의 실시간 중계를 조회한다.
 *
 * ## 하는 일은 두 단계뿐이다
 *
 * ```
 * eventId → betting_events.kboGame  (경기일 · 양 팀)   ← 여기까지가 이 서비스
 *         → [KboRelayPort]  네이버 일정 → gameId → 중계 → 정규화
 * ```
 *
 * **네이버 경기 번호는 이 파일에 등장하지 않는다.** 그 값은 네이버 일정 응답 안에만 있어
 * 우리가 조립할 수 없고, 해석은 어댑터가 끝낸다 (`clients/README.md`).
 */

import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { MAX_BIGINT } from '../../common/bigint-range';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  KBO_RELAY_PORT,
  KboRelayError,
  type KboRelayPort,
} from '../../clients/kbo/kbo-relay.port';
import {
  toRelayDto,
  type BettingEventRelayDto,
} from './dto/betting-event-relay.response.dto';

@Injectable()
export class BettingEventRelayService {
  private readonly logger = new Logger(BettingEventRelayService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(KBO_RELAY_PORT) private readonly kboRelay: KboRelayPort,
  ) {}

  /**
   * 이벤트에 붙은 경기의 중계를 돌려준다.
   *
   * @param rawId 경로 파라미터로 받은 이벤트 ID 문자열 (형식은 DTO 가 이미 검증했다)
   * @throws {AppException} 404 NOT_FOUND 그 ID 의 이벤트가 없음
   * @throws {AppException} 404 RELAY_NOT_AVAILABLE 경기 연결이 없거나 네이버 일정에 없음
   * @throws {AppException} 502 RELAY_UPSTREAM_FAILED 네이버 호출 실패
   */
  async getRelay(rawId: string): Promise<BettingEventRelayDto> {
    const id = BigInt(rawId);

    // 컬럼이 담을 수 없는 값은 가리킬 수 있는 경기가 아예 없다. 조회에 그대로 넣으면
    // 드라이버가 던져 500 이 된다 — 상세 조회(`getEvent`)와 같은 판단으로 404 다.
    if (id > MAX_BIGINT) throw this.eventNotFound();

    const event = await this.prisma.bettingEvent.findUnique({
      where: { id },
      select: {
        kboGame: {
          select: { gameDate: true, awayTeam: true, homeTeam: true },
        },
      },
    });

    if (event === null) throw this.eventNotFound();

    // 관리자가 손으로 만든 이벤트에는 경기가 붙어 있지 않다.
    // 정상 화면이라면 상세 응답의 `game` 이 `null` 이라 여기까지 오지 않는다 — 안전망이다.
    if (event.kboGame === null) throw this.relayNotAvailable();

    const snapshot = await this.fetchSnapshot({
      gameDate: toKstDateString(event.kboGame.gameDate),
      awayTeam: event.kboGame.awayTeam,
      homeTeam: event.kboGame.homeTeam,
    });

    // 우리 DB 에는 경기가 있는데 네이버 일정에 없다 — 팀명 표기가 갈렸거나 편성이 바뀌었다.
    if (snapshot === null) throw this.relayNotAvailable();

    return toRelayDto(snapshot);
  }

  /**
   * 포트 호출과 실패 변환.
   *
   * **`KboRelayError` 만 502 로 바꾼다.** 다른 예외는 우리 버그라 그대로 올려보내
   * 전역 필터가 `INTERNAL_ERROR` 로 마스킹하게 둔다 — 네이버 탓으로 돌리면 원인이 가려진다.
   */
  private async fetchSnapshot(params: {
    gameDate: string;
    awayTeam: string;
    homeTeam: string;
  }) {
    try {
      return await this.kboRelay.fetchSnapshot(params);
    } catch (error) {
      if (!(error instanceof KboRelayError)) throw error;

      // 진단은 로그가 갖는다 — 상태 코드·본문 앞부분이 message 에 담겨 있다.
      // 비공식 API 가 무공지로 바뀌었을 때 이 로그만 보고 어디가 깨졌는지 알아야 한다.
      this.logger.error(
        `중계 조회 실패 — ${params.gameDate} ${params.awayTeam}@${params.homeTeam}: ${error.message}`,
      );

      // 네이버 응답 본문을 사용자에게 실어 보내지 않는다 (api_convention §4).
      throw new AppException(
        ERROR_CODES.RELAY_UPSTREAM_FAILED,
        HttpStatus.BAD_GATEWAY,
        '중계 정보를 가져오지 못했습니다. 잠시 후 다시 시도해 주세요.',
      );
    }
  }

  /** 그 ID 의 이벤트가 없다. 범위를 넘은 ID 도 같은 결론이라 같은 응답을 준다. */
  private eventNotFound(): AppException {
    return new AppException(
      ERROR_CODES.NOT_FOUND,
      HttpStatus.NOT_FOUND,
      '경기를 찾을 수 없습니다.',
    );
  }

  /**
   * 이벤트는 있는데 붙일 중계가 없다.
   *
   * 공통 `NOT_FOUND` 와 갈라 두는 이유는 **화면이 할 일이 다르기 때문**이다 — 이벤트가
   * 없으면 목록으로 돌려보내야 하고, 중계만 없으면 상세는 그대로 두고 그 영역만 접는다.
   */
  private relayNotAvailable(): AppException {
    return new AppException(
      ERROR_CODES.RELAY_NOT_AVAILABLE,
      HttpStatus.NOT_FOUND,
      '이 경기의 중계 정보를 제공할 수 없습니다.',
    );
  }
}

/**
 * `@db.Date` 컬럼을 `YYYY-MM-DD` 로 만든다.
 *
 * 🔴 **UTC 게터로 읽는다.** Prisma 는 날짜 전용 컬럼을 **UTC 자정 `Date`** 로 준다.
 * 로컬 게터(`getFullYear` 등)를 쓰면 서버 시간대가 UTC 보다 뒤일 때 하루가 밀린다.
 * 프로토타입의 `todayDate()` 가 로컬 게터라 **그 함수는 이식하지 않았다.**
 */
function toKstDateString(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
