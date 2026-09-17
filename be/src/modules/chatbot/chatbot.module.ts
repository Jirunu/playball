/**
 * @file 챗봇 고정 질문 모듈
 * @description 경기 상세 밖 화면의 고정 질문 목록·답변 경로를 묶는다 (S15P21A503-675).
 */

import { Module } from '@nestjs/common';
import { ChatbotController } from './chatbot.controller';
import { ChatbotService } from './chatbot.service';

/**
 * 챗봇 고정 질문 루트 모듈.
 *
 * 🔴 **`imports` 가 비어 있다.** 답이 전부 소스 상수라 `PrismaModule` 도 필요 없다 —
 * `S15P21A503-676` 이 실데이터 질문을 더할 때 그때 추가한다.
 *
 * **AI 클라이언트도 주입하지 않는다.** 자유 질의응답은 `betting-events` 가 맡고 이 모듈은
 * LLM 을 부르지 않는다.
 *
 * `exports` 도 두지 않는다. 다른 모듈이 이 서비스를 부를 일이 없다.
 */
@Module({
  controllers: [ChatbotController],
  providers: [ChatbotService],
})
export class ChatbotModule {}
