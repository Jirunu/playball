import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

// PrismaModule 은 @Global 이 아니다(의도적이다 — prisma.module.ts 주석 참고).
// 이 import 가 "auth 모듈이 DB 를 만진다" 는 사실을 코드에 남긴다.
@Module({
  imports: [PrismaModule],
  controllers: [AuthController],
  providers: [AuthService],
})
export class AuthModule {}
