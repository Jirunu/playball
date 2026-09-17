/**
 * @file 챗봇 고정 질문 모듈
 * @description 경기 상세 밖 화면의 고정 질문 목록·답변 경로를 묶는다 (S15P21A503-675).
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { ChatbotController } from './chatbot.controller';
import { ChatbotService } from './chatbot.service';

/**
 * 챗봇 고정 질문 루트 모듈.
 *
 * 🔴 **`imports` 에 `PrismaModule` 하나뿐이다** (S15P21A503-676). 다른 **모듈**은 하나도 안
 * 받는다 — 베팅·이벤트·응모를 전부 Prisma 로 직접 읽기 때문이다
 * (`no-cross-module-import`, `be/.dependency-cruiser.cjs`). `PrismaModule` 은
 * `common/` 이라 그 규칙 밖이다.
 *
 * `ConfigService` 는 import 가 필요 없다 — `ConfigModule` 이 `isGlobal: true` 다.
 *
 * **AI 클라이언트도 주입하지 않는다.** 자유 질의응답은 `betting-events` 가 맡고 이 모듈은
 * LLM 을 부르지 않는다.
 *
 * `exports` 도 두지 않는다. 다른 모듈이 이 서비스를 부를 일이 없다.
 */
@Module({
  imports: [PrismaModule],
  controllers: [ChatbotController],
  providers: [ChatbotService],
})
export class ChatbotModule {}
