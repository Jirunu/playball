/**
 * @file 챗봇 고정 질문 서비스
 * @description 고정 질문 목록과 그 답변을 돌려준다 (S15P21A503-675 · -676 · -733 · -804).
 */

import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BET_STATUSES,
  BETTING_EVENT_STATUSES,
  RAFFLE_EVENT_STATUSES,
} from '@app/shared';
import type { Env } from '../../common/config/env.schema';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { PrismaService } from '../../common/prisma/prisma.service';
import {
  CHATBOT_QUESTIONS,
  ITEM_LINK_LIMIT,
  LIST_LINKS,
  toItemLinks,
  type DataQuestionId,
} from './chatbot.questions';
import type { ChatbotAnswerDto } from './dto/chatbot-answer.response.dto';
import type { ChatbotQuestionsDto } from './dto/chatbot-questions.response.dto';

const [QUEUED, CONFIRMED] = BET_STATUSES;
const [EVENT_OPEN] = BETTING_EVENT_STATUSES;
const [RAFFLE_OPEN, , RAFFLE_DRAWN] = RAFFLE_EVENT_STATUSES;

/** 진행 중으로 세는 베팅 상태. `REJECTED` 는 안 들어간 베팅이라 진행 중이 아니다. */
const LIVE_BET_STATUSES = [QUEUED, CONFIRMED];

/** 이벤트 목록 조회가 가져오는 칸. 풀·배당률·마감시각을 읽지 않는다. */
const ITEM_SELECT = { id: true, title: true } as const;

/**
 * 챗봇 고정 질문 서비스.
 *
 * 🔴 **다른 모듈의 서비스를 부르지 않는다.** 베팅·이벤트·응모를 전부 **Prisma 로 직접**
 * 읽는다 — `no-cross-module-import`(`be/.dependency-cruiser.cjs`)가 모듈 간 import 를
 * error 로 막고, 티켓 본문도 그렇게 하라고 적었다.
 *
 * ⚠️ **그래서 판정 규칙이 두 벌이 된다.** `betting-events` 의 `buildStatusFilter`,
 * `raffle-events` 의 `assertOpen`, `claims` 의 `resolveClaimStatus` 를 쓸 수 없어 조건을
 * 여기에 다시 적는다. 대신 **조건을 최대한 단순하게** 잡아 갈라져도 티가 나게 했다.
 *
 * **AI 를 부르지 않는다.** 이름이 챗봇이지만 LLM 도 RAG 도 관여하지 않는다.
 */
@Injectable()
export class ChatbotService {
  /** 화면 마감 임계 여유 시간 (초). `betting-events` 가 목록에 쓰는 바로 그 값이다. */
  private readonly closeMarginSeconds: number;

  /**
   * DB 로 답을 만드는 질문의 답변 생성기.
   *
   * 🔴 **`Record` 인 것이 장치다.** `DataQuestionId` 에 id 를 더하면서 여기를 안 채우면
   * **컴파일이 깨진다.** `switch` 로 썼다면 case 를 빠뜨려도 통과해 *"목록에는 뜨는데
   * 누르면 터지는"* 질문이 생긴다 — `CHATBOT_QUESTION_IDS` 를 손으로 안 적고 테이블에서
   * 파생시킨 것과 같은 판단이다.
   */
  private readonly answerers: Record<
    DataQuestionId,
    (userId: bigint) => Promise<ChatbotAnswerDto>
  >;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.closeMarginSeconds = config.get('CLOSE_MARGIN_SECONDS', {
      infer: true,
    });

    this.answerers = {
      'my-bets': (userId) => this.answerMyBets(userId),
      'open-events': () => this.answerOpenEvents(),
      'open-raffles': () => this.answerOpenRaffles(),
      'my-raffles': (userId) => this.answerMyRaffles(userId),
    };
  }

  /**
   * 고정 질문 목록을 돌려준다.
   *
   * **답변은 싣지 않는다.** 화면이 질문을 눌렀을 때 그 질문의 답만 받아 가면 되고,
   * 답변은 사용자·시각에 따라 달라져 목록에 미리 담을 수 없다. 담으면 목록 한 번에 쿼리가
   * 질문 수만큼 나가고 개인 데이터가 목록 응답으로 샌다.
   *
   * @returns 표시 순서대로 정렬된 질문 목록
   */
  listQuestions(): ChatbotQuestionsDto {
    return {
      questions: CHATBOT_QUESTIONS.map(({ id, label }) => ({ id, label })),
    };
  }

  /**
   * 질문 하나의 답변을 돌려준다.
   *
   * @param id 질문 ID. 목록에 있는 값만 들어온다 (`QuestionIdParamDto` 의 `@IsIn`)
   * @param userId 물어본 사용자. 개인 데이터 답변이 이 값으로 갈린다
   * @returns 완성된 답변 문장과 이동 버튼들
   * @throws {AppException} 404 NOT_FOUND — 아래 주석 참고. 실제로는 도달하지 않는다
   */
  async getAnswer(id: string, userId: bigint): Promise<ChatbotAnswerDto> {
    const question = CHATBOT_QUESTIONS.find((item) => item.id === id);

    /*
      🔴 **방어가 아니라 타입 좁히기다.** `@IsIn` 이 목록 밖의 값을 이미 400 으로 돌려보내
      이 분기는 실행되지 않는다. 그런데 `find` 의 반환이 `Question | undefined` 라 이것 없이는
      컴파일되지 않는다 — *"일어날 수 없는 상황에 예외 처리를 넣지 않는다"*(루트 `CLAUDE.md`
      §2-2)에 걸리는 것처럼 보이지만, 문법이 요구하는 좁히기라 성격이 다르다.
    */
    if (question === undefined) {
      throw new AppException(
        ERROR_CODES.NOT_FOUND,
        HttpStatus.NOT_FOUND,
        '고정 질문을 찾을 수 없습니다.',
      );
    }

    return this.answerers[question.id](userId);
  }

  /**
   * *"내가 건 베팅 어떻게 됐어?"* — 진행 중과 미수령을 **숫자 둘로** 요약한다.
   *
   * ## 왜 수령 상태 5종을 세지 않나
   *
   * `claims/claim-status.ts` 의 `resolveClaimStatus` 는 `CLAIMABLE` · `ACCEPTED` ·
   * `CLAIMING` 을 `claim_requests` 조인까지 해서 가른다. 여기서 필요한 것은 *"아직 안 받은
   * 게 있나"* 뿐이고 셋 다 그렇다 — **조인 하나와 규칙 한 벌을 아낀다.** 다섯 개를 문장에
   * 담으면 근거 문서 §4-2 가 기각한 목록형 응답이 되기도 한다.
   *
   * ⚠️ 그래서 **수령 트랜잭션이 나가 있는 동안(`CLAIMING`)에도 미수령으로 잡힌다.** 확정까지
   * 몇 초짜리 구간이고 *"아직 수령하지 않았다"* 는 그 구간에도 참이다.
   *
   * 🔴 **"당첨금" 이라고 쓰지 않는다.** `payoutAmount > 0` 은 적중이 아닐 수 있다 — 취소된
   * 경기는 원금이 환불되어 수령액이 양수다(`claims.service.ts` 의 `resolveIsHit`).
   *
   * @param userId 물어본 사용자
   * @returns 요약 문장과 참가 내역 버튼
   */
  private async answerMyBets(userId: bigint): Promise<ChatbotAnswerDto> {
    /*
      두 `count` 를 트랜잭션으로 묶지 않는다. 다른 스냅샷에서 나와도 **문장이 모순되지
      않는다** — 서로 배타적인 집합이고 합계를 말하지도 않는다. 목록 쪽을 묶는 것과 갈리는
      이유는 그쪽이 "개수"와 "나열"이 어긋나면 한 말풍선 안에서 보이기 때문이다.
    */
    const [live, unclaimed] = await Promise.all([
      this.prisma.bet.count({
        where: {
          userId,
          status: { in: LIVE_BET_STATUSES },
          // NULL = 정산 전 (`schema.prisma` 의 Bet 판정표).
          payoutAmount: null,
        },
      }),
      this.prisma.bet.count({
        where: { userId, payoutAmount: { gt: 0n }, claimedAt: null },
      }),
    ]);

    /*
      **둘 다 0 일 때 "참여한 예측이 없어요" 라고 쓰지 않는다.** 과거 베팅을 전부 수령한
      사람에게 거짓이 된다. 그 문장을 쓰려면 전체 건수를 세는 쿼리가 하나 더 필요한데,
      "진행 중도 수령할 것도 없다" 는 세지 않고도 참이다.
    */
    if (live === 0 && unclaimed === 0) {
      return {
        answer: '진행 중인 예측도, 수령하지 않은 정산금도 없어요.',
        links: [LIST_LINKS.events],
      };
    }

    return {
      answer: `진행 중인 예측이 ${live}건, 수령하지 않은 정산금이 ${unclaimed}건 있어요.`,
      links: [LIST_LINKS.myBets],
    };
  }

  /**
   * *"지금 열린 경기 뭐 있어?"* — 개수와 **경기마다 버튼 하나**.
   *
   * 🔴 **`CLOSE_MARGIN_SECONDS` 를 반영한다.** `betting_events.status` 는 저장값이지만 화면
   * 마감은 `closesAt − 여유 상수` 로 조회 시점에 파생된다. 저장된 `OPEN` 만 세면 화면에서
   * 이미 `CLOSED` 로 그려진 경기를 *"참여할 수 있는"* 쪽에 넣게 되고, **챗봇이 3개라 하고
   * 목록에 2개가 보이는** 상태가 된다.
   *
   * @returns 개수 문장과 경기별 이동 버튼
   */
  private async answerOpenEvents(): Promise<ChatbotAnswerDto> {
    const closingThreshold = new Date(
      Date.now() + this.closeMarginSeconds * 1000,
    );
    const where = {
      status: EVENT_OPEN,
      closesAt: { gt: closingThreshold },
    };

    /*
      🔴 **개수와 나열을 한 스냅샷에서 읽는다.** 문장은 "3개 있어요" 라는데 버튼이 2개면
      같은 말풍선 안에서 앞뒤가 안 맞는다 — 두 조회 사이에 마감 시각이 지나가면 실제로
      그렇게 된다. `betting-events.service.ts` 가 목록 페이지에서 같은 이유로 묶어 두었다.
    */
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.bettingEvent.count({ where }),
      this.prisma.bettingEvent.findMany({
        where,
        // 공개 목록의 기본 정렬과 같다 (S15P21A503-584). 챗봇이 화면과 다른 순서로 말하면
        // 어느 쪽이 맞는지 알 수 없게 된다.
        orderBy: { closesAt: 'asc' },
        take: ITEM_LINK_LIMIT,
        select: ITEM_SELECT,
      }),
    ]);

    if (total === 0) {
      return {
        answer: '지금은 참여할 수 있는 경기가 없어요.',
        links: [LIST_LINKS.events],
      };
    }

    return {
      answer: `지금 참여할 수 있는 경기가 ${total}개 있어요.`,
      links: toItemLinks(rows, total, 'eventDetail', LIST_LINKS.allEvents),
    };
  }

  /**
   * *"응모할 수 있는 거 있어?"* — 개수와 **이벤트마다 버튼 하나**.
   *
   * 🔴 **목록 필터가 아니라 투입 검사 기준을 쓴다.** 응모는 둘이 다르다.
   *
   * | | 조건 | 어디 |
   * |---|---|---|
   * | 목록 `?status=OPEN` | `status='OPEN' AND closesAt > now` | `raffle-events.service.ts` |
   * | 실제 투입 가능 | 위 + `opensAt <= now` | `raffle-entries.service.ts` 의 `assertOpen` |
   *
   * 질문이 *"응모할 **수 있는** 거"* 라 후자를 쓴다 — 시작 전 이벤트를 세면 눌러 들어간
   * 사람이 409 `RAFFLE_NOT_OPENED` 를 만난다.
   *
   * ⚠️ **그 결과 이 숫자가 응모 목록 화면의 개수보다 적을 수 있다.** 목록이 시작 전
   * 이벤트도 `OPEN` 으로 보여 주기 때문이다. 챗봇이 말하는 것은 *"지금 할 수 있는 일"* 이라
   * 감수한다.
   *
   * @returns 개수 문장과 응모 이벤트별 이동 버튼
   */
  private async answerOpenRaffles(): Promise<ChatbotAnswerDto> {
    const now = new Date();
    const where = {
      status: RAFFLE_OPEN,
      opensAt: { lte: now },
      closesAt: { gt: now },
    };

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.raffleEvent.count({ where }),
      this.prisma.raffleEvent.findMany({
        where,
        orderBy: { closesAt: 'asc' },
        take: ITEM_LINK_LIMIT,
        select: ITEM_SELECT,
      }),
    ]);

    if (total === 0) {
      return {
        answer: '지금은 응모할 수 있는 이벤트가 없어요.',
        links: [LIST_LINKS.raffles],
      };
    }

    return {
      answer: `지금 응모할 수 있는 이벤트가 ${total}개 있어요.`,
      links: toItemLinks(rows, total, 'raffleDetail', LIST_LINKS.allRaffles),
    };
  }

  /**
   * *"내가 응모한 거 어떻게 됐어?"* — 응모한 이벤트 수와 **그중 결과가 나온 수**.
   *
   * ## 응모 줄이 아니라 이벤트를 센다
   *
   * `raffle_entries` 에는 `UNIQUE(raffleEventId, userId)` 가 **의도적으로 없다** — 같은
   * 이벤트에 나눠 넣을 수 있다. 줄을 세면 *"3개 응모했어요"* 라고 해 놓고 실제 이벤트는
   * 하나인 상태가 된다. `entries: { some: … }` 는 `EXISTS` 로 풀려 **이벤트당 한 번만 센다** —
   * 중복 제거를 코드가 아니라 **쿼리 모양이** 한다.
   *
   * ## 결과는 `DRAWN` 하나로 갈린다
   *
   * 다른 경로들은 노출 상태를 `closesAt` 으로 파생하지만(S15P21A503-478) 여기서는 필요 없다.
   * 묻는 것이 *"결과가 나왔는가"* 뿐이고, 그것은 저장된 `DRAWN` 과 정확히 같다.
   *
   * ## 항목 버튼을 붙이지 않는다 (S15P21A503-804)
   *
   * 다른 두 목록형 질문과 갈린다. 이 답을 들은 사람이 확인하려는 것은 **결과**이고, 응모
   * 목록 화면이 그것을 한 번에 보여준다 — 카드마다 *"내 응모권 N장이 들어있어요"* 가 있고
   * 추첨이 끝난 카드는 상세를 건너뛰고 **결과 페이지로** 간다(`-718`). 상세로 흩어 보내면
   * 결과까지 두 번 눌러야 한다.
   *
   * 🔴 **당락은 말하지 않는다.** `raffle_winners` 를 조인하면 *"n개 당첨됐어요"* 까지 갈 수
   * 있지만, 조인이 하나 늘고 근거 문서 §4-2 가 기각한 목록형 응답 쪽으로 한 걸음 간다.
   *
   * @param userId 물어본 사용자
   * @returns 요약 문장과 응모 목록 버튼 하나
   */
  private async answerMyRaffles(userId: bigint): Promise<ChatbotAnswerDto> {
    /** 내가 한 번이라도 응모한 이벤트. 두 조회가 **같은 것을** 보게 한 곳에 둔다. */
    const mine = { entries: { some: { userId } } };

    /*
      🔴 **두 count 를 한 스냅샷에서 읽는다.** `my-bets` 는 안 묶는데, 그쪽 두 집합은 서로
      배타적이라 따로 읽어도 문장이 모순되지 않는다. 여기는 **결과가 나온 쪽이 응모한 쪽의
      부분집합**이라 두 조회 사이에 추첨이 돌면 *"4개 중 5개"* 가 나간다.
    */
    const [entered, drawn] = await this.prisma.$transaction([
      this.prisma.raffleEvent.count({ where: mine }),
      this.prisma.raffleEvent.count({
        where: { ...mine, status: RAFFLE_DRAWN },
      }),
    ]);

    /*
      **0 을 문장에 넣지 않는다.** *"응모한 이벤트 0개 중 결과가 나온 건 0개"* 는 읽는 사람에게
      아무 뜻이 없다. 이 갈래만 `myRaffles` 대신 `raffles` 로 보낸다 — 응모가 없는 사람에게
      *"내 응모 보러 가기"* 는 빈 화면을 약속하는 말이다.
    */
    if (entered === 0) {
      return {
        answer: '아직 응모한 이벤트가 없어요.',
        links: [LIST_LINKS.raffles],
      };
    }

    /*
      **`결과가 나온 건 0개예요` 로 끝내지 않는다.** 숫자로는 맞지만 *"다 떨어졌다"* 로 읽힌다 —
      추첨 전과 낙첨은 다른 말이고, 이 답변은 당락을 알지 못한다.
    */
    const answer =
      drawn === 0
        ? `응모한 이벤트가 ${entered}개 있어요. 아직 결과가 나온 건 없어요.`
        : `응모한 이벤트 ${entered}개 중 결과가 나온 건 ${drawn}개예요.`;

    return { answer, links: [LIST_LINKS.myRaffles] };
  }
}
