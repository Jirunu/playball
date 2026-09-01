import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import type { Env } from '../../common/config/env.schema';
import { PrismaModule } from '../../common/prisma/prisma.module';
import { ACCESS_TOKEN_TTL } from './access-token';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';

// PrismaModule 은 @Global 이 아니다(의도적이다 — prisma.module.ts 주석 참고).
// 이 import 가 "auth 모듈이 DB 를 만진다" 는 사실을 코드에 남긴다.
@Module({
  imports: [
    PrismaModule,
    // 시크릿과 만료를 **여기 한 곳에서만** 넣는다 (S15P21A503-170).
    // 서비스가 ConfigService 로 직접 읽게 두면 발급과 검증이 서로 다른 설정을 볼 수 있다.
    //
    // registerAsync 인 것은 ConfigService 가 필요해서다 — register 는 동기라
    // 검증된 env 를 주입받을 수 없다.
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        // env.schema.ts 가 32자 이상이고 WALLET_CHALLENGE_SECRET 과 다른 값임을
        // 부팅 시 이미 강제했다. 여기서 다시 검사하지 않는다.
        secret: config.get('JWT_SECRET', { infer: true }),
        signOptions: { expiresIn: ACCESS_TOKEN_TTL },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService],
  // 인증 가드(S15P21A503-171)가 verifyAccessToken 을 쓴다. 가드가 토큰 검증을 따로
  // 구현하면 발급과 검증이 두 벌이 되므로, 같은 함수를 부르게 하려고 내보낸다.
  exports: [AuthService],
})
export class AuthModule {}
