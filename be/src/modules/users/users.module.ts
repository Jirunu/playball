/**
 * @file users.module.ts
 * @description 사용자 프로필 및 계정 관련 비즈니스 모듈.
 * 마이페이지 사용자 프로필 조회 컨트롤러 및 서비스를 제공한다.
 */

import { Module } from '@nestjs/common';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

/**
 * 사용자 도메인 모듈.
 */
@Module({
  imports: [PrismaModule],
  controllers: [UsersController],
  providers: [UsersService],
})
export class UsersModule {}
