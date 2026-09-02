import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

/**
 * 내 정보 조회 (S15P21A503-172).
 *
 * **`AuthModule` 을 import 하지 않는다.** 인증은 전역 가드가 이미 끝냈고, 이 모듈이 쓰는
 * `AuthenticatedUser` 와 `@CurrentUser()` 는 `common/auth/` 에 있다 — 모듈 간 직접 import 를
 * 금지하는 `no-cross-module-import` 를 피하려고 171 이 거기 둔 것이다.
 *
 * PrismaModule 은 @Global 이 아니다(의도적이다 — prisma.module.ts 주석 참고).
 * 이 import 가 "users 모듈이 DB 를 만진다" 는 사실을 코드에 남긴다.
 */
@Module({
  imports: [PrismaModule],
  controllers: [UsersController],
  providers: [UsersService],
})
export class UsersModule {}
