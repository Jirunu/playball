import { validate } from 'class-validator';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { ChatbotService } from './chatbot.service';
import { CHATBOT_QUESTIONS, CHATBOT_QUESTION_IDS } from './chatbot.questions';
import { QuestionIdParamDto } from './dto/question-id.param.dto';

/**
 * 챗봇 고정 질문 서비스 (S15P21A503-675 · -676 · -733 · -804).
 *
 * ## 이 스펙이 보는 것 다섯
 *
 * 1. **목록이 답변을 싣지 않는가.** 실으면 개인 데이터가 질문 목록 응답에 섞인다.
 * 2. **질문 넷이 순서대로 나오는가.** 배열 순서가 곧 화면 표시 순서라는 계약이다.
 * 3. **조건식이 맞는 것을 세는가.** 마감 여유(`open-events`)와 `opensAt`(`open-raffles`)은
 *    빼먹어도 응답이 그럴듯해서 **눈으로는 안 보인다.**
 * 4. **항목 버튼이 계약대로 나오는가** — 개수·상한·전체 보기·제목 절단.
 * 5. **허용 id 목록이 질문 테이블과 갈라지지 않는가.** 갈라지면 *"목록에는 뜨는데 누르면
 *    400"* 인 질문이 생기고, 그 원인을 화면에서 찾을 수 없다.
 *
 * 🔴 **DB 는 목이다.** *"조건식이 실제로 맞는 행을 고르는가"* 는 여기서 확인되지 않는다 —
 * 그 실증은 결과 문서의 실서버 호출이 한다.
 */

const USER_ID = 7n;
const CLOSE_MARGIN_SECONDS = 15;

type Where = Record<string, unknown>;

interface FindManyArgs {
  where: Where;
  orderBy: unknown;
  take: number;
}

interface Row {
  id: bigint;
  title: string;
}

interface Recorder {
  betWheres: Where[];
  eventArgs: FindManyArgs[];
  raffleArgs: FindManyArgs[];
  eventWheres: Where[];
  raffleWheres: Where[];
  transactionCalls: number;
}

interface StubOptions {
  /** `[진행 중, 미수령]` 순서. `bet.count` 가 불리는 순서와 같다. */
  betCounts?: [number, number];
  events?: { total: number; rows: Row[] };
  raffles?: { total: number; rows: Row[] };
  /**
   * `my-raffles` 의 `[응모한 이벤트, 그중 추첨 끝난 것]`.
   *
   * ⚠️ **`raffles` 와 같은 `raffleEvent.count` 를 쓴다.** 그래서 이 값을 주면 그쪽 `total` 이
   * 아니라 **호출 순서대로** 두 숫자를 돌려준다 — 한 테스트가 두 질문을 함께 묻지 않으므로
   * 섞이지 않는다.
   */
  myRaffles?: [number, number];
}

/**
 * 서비스와 그 서비스가 실제로 만든 쿼리 기록을 함께 돌려준다.
 *
 * `jest.fn()` 대신 직접 기록하는 것은 **`mock.calls` 가 `any` 라서**다 — 이 저장소 eslint 가
 * `recommendedTypeChecked` 라 `any` 멤버 접근이 걸린다.
 */
function createService(options: StubOptions = {}): {
  service: ChatbotService;
  rec: Recorder;
} {
  const rec: Recorder = {
    betWheres: [],
    eventArgs: [],
    raffleArgs: [],
    eventWheres: [],
    raffleWheres: [],
    transactionCalls: 0,
  };

  const [live = 0, unclaimed = 0] = options.betCounts ?? [0, 0];
  const betCounts = [live, unclaimed];
  const events = options.events ?? { total: 0, rows: [] };
  const raffles = options.raffles ?? { total: 0, rows: [] };

  const prisma = {
    bet: {
      count: (args: { where: Where }): Promise<number> => {
        rec.betWheres.push(args.where);
        return Promise.resolve(betCounts[rec.betWheres.length - 1] ?? 0);
      },
    },
    bettingEvent: {
      count: (args: { where: Where }): Promise<number> => {
        rec.eventWheres.push(args.where);
        return Promise.resolve(events.total);
      },
      findMany: (args: FindManyArgs): Promise<Row[]> => {
        rec.eventArgs.push(args);
        return Promise.resolve(events.rows);
      },
    },
    raffleEvent: {
      count: (args: { where: Where }): Promise<number> => {
        rec.raffleWheres.push(args.where);

        if (options.myRaffles !== undefined) {
          return Promise.resolve(
            options.myRaffles[rec.raffleWheres.length - 1] ?? 0,
          );
        }

        return Promise.resolve(raffles.total);
      },
      findMany: (args: FindManyArgs): Promise<Row[]> => {
        rec.raffleArgs.push(args);
        return Promise.resolve(raffles.rows);
      },
    },
    $transaction: (operations: Promise<unknown>[]): Promise<unknown[]> => {
      rec.transactionCalls += 1;
      return Promise.all(operations);
    },
  } as unknown as PrismaService;

  const config = {
    get: (): number => CLOSE_MARGIN_SECONDS,
  } as unknown as ConfigService<Env, true>;

  return { service: new ChatbotService(prisma, config), rec };
}

/** `id` 만 다른 행 n 개. 제목은 실제 값과 같은 모양으로 둔다. */
function rows(count: number): Row[] {
  return Array.from({ length: count }, (_, index) => ({
    id: BigInt(index + 1),
    title: `두산 베어스 vs LG 트윈스 ${index + 1}`,
  }));
}

describe('ChatbotService', () => {
  describe('listQuestions', () => {
    it('라벨만 준다 — 답변과 링크는 목록에 실리지 않는다', () => {
      const { questions } = createService().service.listQuestions();

      for (const question of questions) {
        expect(Object.keys(question).sort()).toEqual(['id', 'label']);
      }
    });

    it('상수에 적힌 순서 그대로 준다 — 그것이 화면 표시 순서다', () => {
      const { questions } = createService().service.listQuestions();

      expect(questions.map((question) => question.id)).toEqual(
        CHATBOT_QUESTIONS.map((question) => question.id),
      );
    });

    /*
      `-740` 이 앞에 있던 이용 안내 둘(`charge-howto` · `mileage-usage`)을 지웠다. 위 케이스가
      상수에서 파생한 순서를 보는 것과 달리, 여기는 **id 를 손으로 적어** 목록이 조용히
      바뀌는 것을 잡는다.
    */
    it('데이터형 넷만 순서대로 나온다 — 새 질문이 맨 뒤다', () => {
      const { questions } = createService().service.listQuestions();

      expect(questions.map((question) => question.id)).toEqual([
        'my-bets',
        'open-events',
        'open-raffles',
        'my-raffles',
      ]);
    });
  });

  describe('getAnswer — 공통', () => {
    it('모든 질문이 빈 답변과 빈 버튼 없이 채워져 있다', async () => {
      const { service } = createService({
        events: { total: 1, rows: rows(1) },
        raffles: { total: 1, rows: rows(1) },
      });

      for (const { id } of CHATBOT_QUESTIONS) {
        const answer = await service.getAnswer(id, USER_ID);

        expect(answer.answer).not.toBe('');
        expect(answer.links.length).toBeGreaterThan(0);
      }
    });
  });

  describe('getAnswer — my-bets', () => {
    it('두 숫자를 한 문장에 담고 참가 내역으로 보낸다', async () => {
      const { service } = createService({ betCounts: [2, 1] });

      await expect(service.getAnswer('my-bets', USER_ID)).resolves.toEqual({
        answer: '진행 중인 예측이 2건, 수령하지 않은 정산금이 1건 있어요.',
        links: [{ label: '내 참가 내역 보기', kind: 'myBets' }],
      });
    });

    it('진행 중이 0 이어도 미수령이 있으면 참가 내역으로 보낸다', async () => {
      const { service } = createService({ betCounts: [0, 3] });

      await expect(service.getAnswer('my-bets', USER_ID)).resolves.toEqual({
        answer: '진행 중인 예측이 0건, 수령하지 않은 정산금이 3건 있어요.',
        links: [{ label: '내 참가 내역 보기', kind: 'myBets' }],
      });
    });

    /*
      "참여한 예측이 없어요" 라고 쓰지 않는다 — 과거 베팅을 전부 수령한 사람에게 거짓이다.
      이 문장은 전체 건수를 세지 않고도 참이라는 것이 고른 이유이므로 문구를 못 박는다.
    */
    it('둘 다 0 이면 이력을 단정하지 않고 경기 목록으로 보낸다', async () => {
      const { service } = createService({ betCounts: [0, 0] });

      await expect(service.getAnswer('my-bets', USER_ID)).resolves.toEqual({
        answer: '진행 중인 예측도, 수령하지 않은 정산금도 없어요.',
        links: [{ label: '경기 보러 가기', kind: 'events' }],
      });
    });

    it('남의 베팅을 세지 않는다 — 두 조회 모두 호출자 id 로 좁힌다', async () => {
      const { service, rec } = createService({ betCounts: [1, 1] });

      await service.getAnswer('my-bets', USER_ID);

      expect(rec.betWheres).toHaveLength(2);
      for (const where of rec.betWheres) {
        expect(where.userId).toBe(USER_ID);
      }
    });

    it('진행 중은 정산 전(payoutAmount NULL)만, 미수령은 미수령만 센다', async () => {
      const { service, rec } = createService({ betCounts: [1, 1] });

      await service.getAnswer('my-bets', USER_ID);

      const [live, unclaimed] = rec.betWheres;
      expect(live).toMatchObject({
        status: { in: ['QUEUED', 'CONFIRMED'] },
        payoutAmount: null,
      });
      expect(unclaimed).toMatchObject({
        payoutAmount: { gt: 0n },
        claimedAt: null,
      });
    });
  });

  describe('getAnswer — open-events', () => {
    it('경기마다 버튼 하나를 상세 대상으로 붙인다', async () => {
      const { service } = createService({
        events: { total: 2, rows: rows(2) },
      });

      await expect(service.getAnswer('open-events', USER_ID)).resolves.toEqual({
        answer: '지금 참여할 수 있는 경기가 2개 있어요.',
        links: [
          { label: '두산 베어스 vs LG 트윈스 1', kind: 'eventDetail', id: '1' },
          { label: '두산 베어스 vs LG 트윈스 2', kind: 'eventDetail', id: '2' },
        ],
      });
    });

    /*
      🔴 마감 여유를 빼먹어도 응답은 그럴듯하다. 화면에서 이미 CLOSED 로 그려진 경기가
      "참여할 수 있는" 쪽에 섞여 **챗봇이 3개라 하고 목록에 2개가 보이는** 상태가 된다.
    */
    it('마감 여유를 반영해 센다 — 저장된 OPEN 을 그대로 세지 않는다', async () => {
      const before = Date.now();
      const { service, rec } = createService({
        events: { total: 1, rows: rows(1) },
      });

      await service.getAnswer('open-events', USER_ID);

      const where = rec.eventWheres[0];
      expect(where?.status).toBe('OPEN');
      const threshold = (where?.closesAt as { gt: Date }).gt;
      expect(threshold.getTime()).toBeGreaterThanOrEqual(
        before + CLOSE_MARGIN_SECONDS * 1000,
      );
    });

    it('개수와 나열을 한 트랜잭션에서 읽는다 — 문장과 버튼이 어긋나지 않게', async () => {
      const { service, rec } = createService({
        events: { total: 1, rows: rows(1) },
      });

      await service.getAnswer('open-events', USER_ID);

      expect(rec.transactionCalls).toBe(1);
      expect(rec.eventArgs[0]?.where).toEqual(rec.eventWheres[0]);
    });

    it('마감 임박순으로 5개까지만 가져온다 — 목록 화면과 같은 정렬', async () => {
      const { service, rec } = createService({
        events: { total: 9, rows: rows(5) },
      });

      await service.getAnswer('open-events', USER_ID);

      expect(rec.eventArgs[0]?.orderBy).toEqual({ closesAt: 'asc' });
      expect(rec.eventArgs[0]?.take).toBe(5);
    });

    it('상한을 넘으면 전체 보기 버튼이 하나 더 붙는다', async () => {
      const { service } = createService({
        events: { total: 7, rows: rows(5) },
      });

      const { answer, links } = await service.getAnswer('open-events', USER_ID);

      expect(answer).toBe('지금 참여할 수 있는 경기가 7개 있어요.');
      expect(links).toHaveLength(6);
      expect(links.at(-1)).toEqual({ label: '경기 전체 보기', kind: 'events' });
    });

    it('딱 5개면 전체 보기를 붙이지 않는다 — 더 볼 것이 없다', async () => {
      const { service } = createService({
        events: { total: 5, rows: rows(5) },
      });

      const { links } = await service.getAnswer('open-events', USER_ID);

      expect(links).toHaveLength(5);
      expect(links.at(-1)).toEqual({
        label: '두산 베어스 vs LG 트윈스 5',
        kind: 'eventDetail',
        id: '5',
      });
    });

    /*
      `betting_events.title` 은 VarChar(200) 짜리 운영자 자유 입력이다. 안 자르면 제목 하나가
      말풍선을 통째로 먹는다.
    */
    it('긴 제목을 30자에서 자르고 말줄임표로 끝낸다', async () => {
      const { service } = createService({
        events: { total: 1, rows: [{ id: 1n, title: '가'.repeat(200) }] },
      });

      const { links } = await service.getAnswer('open-events', USER_ID);

      expect(links[0]?.label).toBe(`${'가'.repeat(29)}…`);
    });

    it('하나도 없으면 개수를 말하지 않고 목록으로 보낸다', async () => {
      const { service } = createService({ events: { total: 0, rows: [] } });

      await expect(service.getAnswer('open-events', USER_ID)).resolves.toEqual({
        answer: '지금은 참여할 수 있는 경기가 없어요.',
        links: [{ label: '경기 보러 가기', kind: 'events' }],
      });
    });
  });

  describe('getAnswer — open-raffles', () => {
    it('이벤트마다 버튼 하나를 상세 대상으로 붙인다', async () => {
      const { service } = createService({
        raffles: { total: 1, rows: [{ id: 42n, title: '9월 KBO 굿즈 응모' }] },
      });

      await expect(service.getAnswer('open-raffles', USER_ID)).resolves.toEqual(
        {
          answer: '지금 응모할 수 있는 이벤트가 1개 있어요.',
          links: [
            { label: '9월 KBO 굿즈 응모', kind: 'raffleDetail', id: '42' },
          ],
        },
      );
    });

    /*
      🔴 목록 필터(`closesAt` 만 본다)를 그대로 쓰면 시작 전 이벤트가 섞이고, 눌러 들어간
      사람이 409 RAFFLE_NOT_OPENED 를 만난다. 투입 검사(`assertOpen`) 쪽 기준을 쓴다.
    */
    it('시작 전 이벤트를 세지 않는다 — opensAt 을 본다', async () => {
      const { service, rec } = createService({
        raffles: { total: 1, rows: rows(1) },
      });

      await service.getAnswer('open-raffles', USER_ID);

      const where = rec.raffleWheres[0];
      expect(where?.status).toBe('OPEN');
      expect(where?.opensAt).toHaveProperty('lte');
      expect(where?.closesAt).toHaveProperty('gt');
    });

    it('상한을 넘으면 전체 보기 버튼이 하나 더 붙는다', async () => {
      const { service } = createService({
        raffles: { total: 6, rows: rows(5) },
      });

      const { links } = await service.getAnswer('open-raffles', USER_ID);

      expect(links).toHaveLength(6);
      expect(links.at(-1)).toEqual({
        label: '응모 이벤트 전체 보기',
        kind: 'raffles',
      });
    });

    it('하나도 없으면 개수를 말하지 않고 목록으로 보낸다', async () => {
      const { service } = createService({ raffles: { total: 0, rows: [] } });

      await expect(service.getAnswer('open-raffles', USER_ID)).resolves.toEqual(
        {
          answer: '지금은 응모할 수 있는 이벤트가 없어요.',
          links: [{ label: '응모 이벤트 보러 가기', kind: 'raffles' }],
        },
      );
    });
  });

  describe('getAnswer — my-raffles', () => {
    it('두 숫자를 한 문장에 담고 내 응모 내역으로 보낸다', async () => {
      const { service } = createService({ myRaffles: [4, 2] });

      await expect(service.getAnswer('my-raffles', USER_ID)).resolves.toEqual({
        answer: '응모한 이벤트 4개 중 결과가 나온 건 2개예요.',
        links: [{ label: '내 응모 보러 가기', kind: 'myRaffles' }],
      });
    });

    /*
      🔴 **`결과가 나온 건 0개예요` 를 막는다.** 숫자로는 맞지만 *"다 떨어졌다"* 로 읽힌다 —
      추첨 전과 낙첨은 다른 말이고 이 답변은 당락을 알지 못한다.
    */
    it('결과가 하나도 없으면 문장을 나눠 쓴다', async () => {
      const { service } = createService({ myRaffles: [3, 0] });

      await expect(service.getAnswer('my-raffles', USER_ID)).resolves.toEqual({
        answer: '응모한 이벤트가 3개 있어요. 아직 결과가 나온 건 없어요.',
        links: [{ label: '내 응모 보러 가기', kind: 'myRaffles' }],
      });
    });

    /*
      0건만 행선지와 라벨이 다르다. 응모가 없는 사람에게 *"내 응모 보러 가기"* 는 빈 화면을
      약속하는 말이라, 내 응모 내역 대신 공개 목록으로 보내면서 하는 말도 바꾼다.
    */
    it('이력이 0건이면 개수를 말하지 않고 공개 응모 목록으로 보낸다', async () => {
      const { service } = createService({ myRaffles: [0, 0] });

      await expect(service.getAnswer('my-raffles', USER_ID)).resolves.toEqual({
        answer: '아직 응모한 이벤트가 없어요.',
        links: [{ label: '응모 이벤트 보러 가기', kind: 'raffles' }],
      });
    });

    /*
      🔴 **이벤트 단위로 센다.** 응모 줄(`raffle_entries`)을 세면 같은 이벤트에 나눠 넣은
      사람이 여러 개로 잡힌다 — `UNIQUE(raffleEventId, userId)` 가 의도적으로 없다.
      `entries: { some }` 는 `EXISTS` 라 이벤트당 한 번만 센다.
    */
    it('나눠 넣어도 1개로 세고, 남의 응모를 세지 않는다', async () => {
      const { rec, service } = createService({ myRaffles: [2, 1] });

      await service.getAnswer('my-raffles', USER_ID);

      /*
        한 조건이 둘을 동시에 지킨다 — `some` 이라서 이벤트당 한 번만 세고(줄 수와 무관),
        `userId` 라서 호출자 것만 센다. **두 조회에 모두** 걸려 있어야 한다.
      */
      expect(rec.raffleWheres).toHaveLength(2);
      for (const where of rec.raffleWheres) {
        expect(where.entries).toEqual({ some: { userId: USER_ID } });
      }
    });

    /*
      **추첨이 끝난 것만 결과로 센다.** 응모는 `CLOSED` 를 저장하지 않아(S15P21A503-478)
      `closesAt` 으로 파생할 일이 없다 — 저장된 `DRAWN` 이 곧 "결과가 나왔다" 이다.
    */
    it('결과 쪽 조회만 DRAWN 으로 좁힌다', async () => {
      const { rec, service } = createService({ myRaffles: [2, 1] });

      await service.getAnswer('my-raffles', USER_ID);

      expect(rec.raffleWheres[0]?.status).toBeUndefined();
      expect(rec.raffleWheres[1]?.status).toBe('DRAWN');
    });

    /*
      🔴 **두 숫자를 한 스냅샷에서 읽는다.** 결과가 나온 쪽이 응모한 쪽의 **부분집합**이라,
      두 조회 사이에 추첨이 돌면 *"4개 중 5개"* 라는 문장이 나갈 수 있다. `my-bets` 가 묶지
      않는 것과 갈리는 지점이다 — 그쪽 두 집합은 서로 배타적이다.
    */
    it('개수 둘을 한 트랜잭션에서 읽는다', async () => {
      const { rec, service } = createService({ myRaffles: [2, 1] });

      await service.getAnswer('my-raffles', USER_ID);

      expect(rec.transactionCalls).toBe(1);
    });

    /*
      **항목 버튼을 붙이지 않는다** (S15P21A503-804). 다른 두 목록형 질문과 갈린다 — 결과
      확인은 응모 목록 화면이 카드 단위로 한다(`-718`). 버튼이 늘어나면 그 결정이 조용히
      뒤집힌 것이다.
    */
    it('이벤트별 버튼을 붙이지 않는다 — 버튼은 항상 하나다', async () => {
      for (const counts of [
        [0, 0],
        [3, 0],
        [9, 5],
      ] as [number, number][]) {
        const { service } = createService({ myRaffles: counts });
        const { links } = await service.getAnswer('my-raffles', USER_ID);

        expect(links).toHaveLength(1);
        // 0건만 공개 목록으로 간다. 정확한 링크는 위 세 테스트가 고정한다.
        expect(links[0]?.kind).toBe(counts[0] === 0 ? 'raffles' : 'myRaffles');
      }
    });
  });

  /*
    서비스가 아니라 **경로 파라미터 DTO** 를 본다. 목록 밖의 id 를 걸러내는 것은 서비스가
    아니라 전역 `ValidationPipe` 이고, 사용자가 실제로 받는 것도 그쪽이 만드는 400 이다.
    서비스의 `undefined` 분기는 타입 좁히기라 도달하지 않는다 — 그래서 여기서 보지 않는다.
  */
  describe('QuestionIdParamDto', () => {
    const validateId = async (id: string): Promise<boolean> => {
      const dto = new QuestionIdParamDto();
      dto.id = id;
      return (await validate(dto)).length === 0;
    };

    it('목록에 있는 id 를 통과시킨다', async () => {
      for (const { id } of CHATBOT_QUESTIONS) {
        expect(await validateId(id)).toBe(true);
      }
    });

    it('데이터형 질문 넷이 통과한다 — -676 셋에 -804 가 하나를 더했다', async () => {
      expect(await validateId('my-bets')).toBe(true);
      expect(await validateId('open-events')).toBe(true);
      expect(await validateId('open-raffles')).toBe(true);
      expect(await validateId('my-raffles')).toBe(true);
    });

    it('목록에 없는 id 를 막는다 — 그 응답이 400 이다', async () => {
      expect(await validateId('nope')).toBe(false);
    });

    /*
      **지웠던 id 를 되살리지 않는다** (`-740`). 상수에서 한 줄만 되돌아와도 화면에 답할 수
      없는 질문이 다시 뜨므로, 실제로 있었던 두 값을 이름으로 박아 둔다.
    */
    it('-740 이 지운 안내형 id 둘을 막는다', async () => {
      expect(await validateId('charge-howto')).toBe(false);
      expect(await validateId('mileage-usage')).toBe(false);
    });

    it('허용 목록이 질문 테이블에서 파생된다', () => {
      expect(CHATBOT_QUESTION_IDS).toEqual(
        CHATBOT_QUESTIONS.map((question) => question.id),
      );
    });
  });
});
