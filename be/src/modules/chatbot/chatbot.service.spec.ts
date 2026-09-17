import { validate } from 'class-validator';
import type { ConfigService } from '@nestjs/config';
import type { Env } from '../../common/config/env.schema';
import type { PrismaService } from '../../common/prisma/prisma.service';
import { ChatbotService } from './chatbot.service';
import { CHATBOT_QUESTIONS, CHATBOT_QUESTION_IDS } from './chatbot.questions';
import { QuestionIdParamDto } from './dto/question-id.param.dto';

/**
 * 챗봇 고정 질문 서비스 (S15P21A503-675 · -676).
 *
 * ## 이 스펙이 보는 것 다섯
 *
 * 1. **목록이 답변을 싣지 않는가.** 실으면 개인 데이터가 질문 목록 응답에 섞인다.
 * 2. **질문 다섯이 순서대로 나오는가.** 배열 순서가 곧 화면 표시 순서라는 계약이다.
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

    it('다섯 질문이 안내형 둘 · 데이터형 셋 순으로 나온다', () => {
      const { questions } = createService().service.listQuestions();

      expect(questions.map((question) => question.id)).toEqual([
        'charge-howto',
        'mileage-usage',
        'my-bets',
        'open-events',
        'open-raffles',
      ]);
    });
  });

  describe('getAnswer — 안내형 (회귀)', () => {
    it('완성된 문장과 이동 버튼을 함께 준다', async () => {
      const { service } = createService();

      await expect(service.getAnswer('charge-howto', USER_ID)).resolves.toEqual(
        {
          answer:
            '포인트는 충전 화면에서 채울 수 있어요. 충전한 포인트로 경기 예측에 참여할 수 있어요.',
          links: [{ label: '충전하러 가기', to: '/charge' }],
        },
      );
    });

    it('DB 를 보지 않는다 — 상수만 읽는다', async () => {
      const { service, rec } = createService();

      await service.getAnswer('mileage-usage', USER_ID);

      expect(rec.transactionCalls).toBe(0);
      expect(rec.betWheres).toEqual([]);
    });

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
        links: [{ label: '내 참가 내역 보기', to: '/account/bets' }],
      });
    });

    it('진행 중이 0 이어도 미수령이 있으면 참가 내역으로 보낸다', async () => {
      const { service } = createService({ betCounts: [0, 3] });

      await expect(service.getAnswer('my-bets', USER_ID)).resolves.toEqual({
        answer: '진행 중인 예측이 0건, 수령하지 않은 정산금이 3건 있어요.',
        links: [{ label: '내 참가 내역 보기', to: '/account/bets' }],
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
        links: [{ label: '경기 보러 가기', to: '/events' }],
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
    it('경기마다 버튼 하나를 상세 경로로 붙인다', async () => {
      const { service } = createService({
        events: { total: 2, rows: rows(2) },
      });

      await expect(service.getAnswer('open-events', USER_ID)).resolves.toEqual({
        answer: '지금 참여할 수 있는 경기가 2개 있어요.',
        links: [
          { label: '두산 베어스 vs LG 트윈스 1', to: '/events/1' },
          { label: '두산 베어스 vs LG 트윈스 2', to: '/events/2' },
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
      expect(links.at(-1)).toEqual({ label: '경기 전체 보기', to: '/events' });
    });

    it('딱 5개면 전체 보기를 붙이지 않는다 — 더 볼 것이 없다', async () => {
      const { service } = createService({
        events: { total: 5, rows: rows(5) },
      });

      const { links } = await service.getAnswer('open-events', USER_ID);

      expect(links).toHaveLength(5);
      expect(links.at(-1)?.to).toBe('/events/5');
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
        links: [{ label: '경기 보러 가기', to: '/events' }],
      });
    });
  });

  describe('getAnswer — open-raffles', () => {
    it('이벤트마다 버튼 하나를 상세 경로로 붙인다', async () => {
      const { service } = createService({
        raffles: { total: 1, rows: [{ id: 42n, title: '9월 KBO 굿즈 응모' }] },
      });

      await expect(service.getAnswer('open-raffles', USER_ID)).resolves.toEqual(
        {
          answer: '지금 응모할 수 있는 이벤트가 1개 있어요.',
          links: [{ label: '9월 KBO 굿즈 응모', to: '/raffles/42' }],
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
        to: '/raffles',
      });
    });

    it('하나도 없으면 개수를 말하지 않고 목록으로 보낸다', async () => {
      const { service } = createService({ raffles: { total: 0, rows: [] } });

      await expect(service.getAnswer('open-raffles', USER_ID)).resolves.toEqual(
        {
          answer: '지금은 응모할 수 있는 이벤트가 없어요.',
          links: [{ label: '응모 이벤트 보러 가기', to: '/raffles' }],
        },
      );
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

    it('데이터형 질문 셋이 이제 통과한다 — -676 이 목록에 넣었다', async () => {
      expect(await validateId('my-bets')).toBe(true);
      expect(await validateId('open-events')).toBe(true);
      expect(await validateId('open-raffles')).toBe(true);
    });

    it('목록에 없는 id 를 막는다 — 그 응답이 400 이다', async () => {
      expect(await validateId('nope')).toBe(false);
    });

    it('허용 목록이 질문 테이블에서 파생된다', () => {
      expect(CHATBOT_QUESTION_IDS).toEqual(
        CHATBOT_QUESTIONS.map((question) => question.id),
      );
    });
  });
});
