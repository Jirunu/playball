/**
 * @file 챗봇 고정 질문 서비스
 * @description 고정 질문 목록과 그 답변을 돌려준다 (S15P21A503-675).
 */

import { HttpStatus, Injectable } from '@nestjs/common';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';
import { CHATBOT_QUESTIONS } from './chatbot.questions';
import type { ChatbotAnswerDto } from './dto/chatbot-answer.response.dto';
import type { ChatbotQuestionsDto } from './dto/chatbot-questions.response.dto';

/**
 * 챗봇 고정 질문 서비스.
 *
 * 🔴 **DB 를 보지 않는다.** 답이 전부 소스 상수라 `PrismaService` 를 주입받지 않는다 —
 * `S15P21A503-676` 이 실데이터 질문을 더할 때 그때 받는다. 미리 넣으면 *"이 모듈은 DB 를
 * 본다"* 는 잘못된 신호가 된다.
 *
 * 🔴 **다른 모듈의 서비스를 부르지 않는다.** `-676` 이 베팅·이벤트·응모를 조회할 때도
 * `no-cross-module-import`(`be/.dependency-cruiser.cjs`)에 걸리지 않게 **Prisma 로 직접**
 * 읽는다.
 */
@Injectable()
export class ChatbotService {
  /**
   * 고정 질문 목록을 돌려준다.
   *
   * **답변은 싣지 않는다.** 화면이 질문을 눌렀을 때 그 질문의 답만 받아 가면 되고,
   * `-676` 의 답변은 사용자·시각에 따라 달라져 목록에 미리 담을 수 없다.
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
   * @returns 완성된 답변 문장과, 있으면 이동 버튼
   * @throws {AppException} 404 NOT_FOUND — 아래 주석 참고. 실제로는 도달하지 않는다
   */
  getAnswer(id: string): ChatbotAnswerDto {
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

    return { answer: question.answer, link: question.link };
  }
}
