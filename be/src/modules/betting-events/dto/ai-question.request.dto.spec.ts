import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AiQuestionRequestDto } from './ai-question.request.dto';

/**
 * 질문 길이 상한 (S15P21A503-860).
 *
 * ## 왜 e2e 가 아니라 DTO 를 직접 때리는가
 *
 * `POST :id/ai-questions` 는 로그인 · 이벤트 존재 · 그 이벤트에 경기 연결까지 갖춰야
 * 400 에 닿는다(아니면 401 · 404 · 409 로 먼저 떨어진다). **상한 숫자 하나를 지키자고
 * 그 준비를 세우는 것은 과하다.**
 *
 * 400 을 만드는 것은 결국 `@Length` 하나고, 전역 `ValidationPipe` 가 하는 일이
 * `plainToInstance` → `validate` 다. 그 둘을 직접 부르면 HTTP 없이 같은 판정을 본다.
 */
describe('AiQuestionRequestDto', () => {
  const validateQuestion = (question: unknown) =>
    validate(plainToInstance(AiQuestionRequestDto, { question }));

  it('50자는 통과한다 — AI 가드레일 · 화면 입력칸과 같은 값이다', async () => {
    expect(await validateQuestion('가'.repeat(50))).toHaveLength(0);
  });

  it('51자는 거절한다 — 프로덕션에서 400 VALIDATION_FAILED 가 된다', async () => {
    const errors = await validateQuestion('가'.repeat(51));

    expect(errors).toHaveLength(1);
    expect(errors[0]?.constraints).toMatchObject({
      isLength: 'question 은 1~50자여야 합니다.',
    });
  });

  it('빈 문자열은 거절한다 — 부를 이유가 없다', async () => {
    expect(await validateQuestion('')).toHaveLength(1);
  });
});
