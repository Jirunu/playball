import { validate } from 'class-validator';
import { ChatbotService } from './chatbot.service';
import { CHATBOT_QUESTIONS, CHATBOT_QUESTION_IDS } from './chatbot.questions';
import { QuestionIdParamDto } from './dto/question-id.param.dto';

/**
 * 챗봇 고정 질문 서비스 (S15P21A503-675).
 *
 * ## 이 스펙이 보는 것 셋
 *
 * 1. **목록이 답변을 싣지 않는가.** 실으면 `-676` 의 실데이터 답변까지 목록에 딸려 나가는
 *    모양이 되고, 개인 데이터가 질문 목록 응답에 섞인다.
 * 2. **이번 범위가 안내형 둘로 유지되는가.** 데이터형 셋을 먼저 목록에 넣으면 `-676` 이
 *    오기 전까지 **누르면 답이 없는 질문**이 뜬다. 되돌아오기 쉬운 결정이라 못 박는다.
 * 3. **허용 id 목록이 질문 테이블과 갈라지지 않는가.** 갈라지면 *"목록에는 뜨는데 누르면
 *    400"* 인 질문이 생기고, 그 원인을 화면에서 찾을 수 없다.
 */
describe('ChatbotService', () => {
  const service = new ChatbotService();

  describe('listQuestions', () => {
    it('라벨만 준다 — 답변과 링크는 목록에 실리지 않는다', () => {
      const { questions } = service.listQuestions();

      for (const question of questions) {
        expect(Object.keys(question).sort()).toEqual(['id', 'label']);
      }
    });

    it('상수에 적힌 순서 그대로 준다 — 그것이 화면 표시 순서다', () => {
      const { questions } = service.listQuestions();

      expect(questions.map((question) => question.id)).toEqual(
        CHATBOT_QUESTIONS.map((question) => question.id),
      );
    });

    it('이번 범위는 안내형 둘뿐이다 — 실데이터 질문은 -676 이 더한다', () => {
      const { questions } = service.listQuestions();

      expect(questions.map((question) => question.id)).toEqual([
        'charge-howto',
        'mileage-usage',
      ]);
    });
  });

  describe('getAnswer', () => {
    it('완성된 문장과 이동 버튼을 함께 준다', () => {
      expect(service.getAnswer('charge-howto')).toEqual({
        answer:
          '포인트는 충전 화면에서 채울 수 있어요. 충전한 포인트로 경기 예측에 참여할 수 있어요.',
        link: { label: '충전하러 가기', to: '/charge' },
      });
    });

    it('모든 질문이 빈 답변 없이 채워져 있다', () => {
      for (const { id } of CHATBOT_QUESTIONS) {
        expect(service.getAnswer(id).answer).not.toBe('');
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

    it('목록에 없는 id 를 막는다 — 그 응답이 400 이다', async () => {
      expect(await validateId('nope')).toBe(false);
      // -676 이 더할 질문. 아직 목록에 없으므로 지금은 막혀야 한다.
      expect(await validateId('my-bets')).toBe(false);
    });

    it('허용 목록이 질문 테이블에서 파생된다', () => {
      expect(CHATBOT_QUESTION_IDS).toEqual(
        CHATBOT_QUESTIONS.map((question) => question.id),
      );
    });
  });
});
