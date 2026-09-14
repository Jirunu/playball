/**
 * @file AuthModule
 * @description 사용자 가입, 로그인, 로그아웃 및 지갑 서명 검증, JWT 발급/검증을 총괄하는 인증 모듈
 */

import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { Env } from '../../common/config/env.schema';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { ACCESS_TOKEN_TTL } from './access-token';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

/**
 * 인증 모듈.
 *
 * JWT 모듈 설정 및 AuthService 제공.
 * JwtAuthGuard가 전역 토큰 검증 시 AuthService를 호출하므로 AuthService를 외부에 export합니다.
 */
@Module({
  imports: [
    PrismaModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('JWT_SECRET', { infer: true }),
        signOptions: { expiresIn: ACCESS_TOKEN_TTL },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService],
  exports: [AuthService],
})
export class AuthModule {}
