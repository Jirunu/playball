import { HttpStatus, ValidationPipe } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Env } from './common/config/env.schema';
import { AppException } from './common/errors/app.exception';
import { ERROR_CODES } from './common/errors/codes';

/**
 * `main.ts` 와 e2e 가 공유하는 **요청 경계 설정**.
 *
 * 왜 뽑았나 — e2e 는 `Test.createTestingModule().createNestApplication()` 으로 앱을 만든다.
 * 이 경로는 `main.ts` 를 아예 실행하지 않으므로, 거기 있는 설정이 테스트에 하나도 반영되지
 * 않는다. 예전에는 `setGlobalPrefix` 한 줄만 테스트가 손으로 복제하고 있었고, 그래서
 * S15P21A503-221 이 `ValidationPipe` 를 넣었을 때 e2e 는 그것을 받지 못했다.
 * 손으로 복제하는 한 이 어긋남은 설정이 늘 때마다 다시 생긴다.
 *
 * **여기 있는 것 = 테스트가 지켜야 할 요청·응답 계약.** 아래 셋은 일부러 두고 왔다.
 *
 * | 남긴 것 | 이유 |
 * |---|---|
 * | Swagger `setup` | 요청 동작이 아니라 문서 산출물이다. 테스트마다 문서를 만들 이유가 없다 |
 * | `enableShutdownHooks()` | 프로세스 시그널 리스너를 붙인다. Jest 에서 앱마다 붙으면 리스너가 쌓인다 |
 * | `listen(PORT)` | 실제로 포트를 연다. e2e 는 supertest 가 인메모리로 부른다 |
 */
export function configureApp(
  app: NestExpressApplication,
  config: ConfigService<Env, true>,
): void {
  // Express 가 기본으로 붙이는 X-Powered-By 헤더를 끈다.
  // 서버 종류를 굳이 알려줄 이유가 없다.
  app.disable('x-powered-by');

  app.setGlobalPrefix('api/v1');

  // DTO 클래스 하나가 검증과 문서를 동시에 만든다 (ADR-0004).
  //   whitelist          — DTO 에 없는 필드는 버린다
  //   forbidNonWhitelisted — 버리는 대신 400 으로 알린다. 오타를 조용히 삼키지 않는다
  //   transform          — 쿼리스트링은 전부 문자열이라 DTO 타입으로 변환이 필요하다
  //   exceptionFactory   — 아래 참조
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,

      // 기본 동작은 class-validator 가 만든 상세를 버리고 'Bad Request Exception'
      // 한 줄만 남긴다. 그래서 어느 필드가 왜 틀렸는지 클라이언트도 서버 로그도 몰랐다
      // (S15P21A503-167 이 실물로 확인). 상세를 details 에 실어 보낸다.
      //
      // 중첩 DTO 의 children 은 펼치지 않는다 — 지금 중첩 DTO 가 없다. 생기면 그때 편다.
      exceptionFactory: (errors) =>
        new AppException(
          ERROR_CODES.VALIDATION_FAILED,
          HttpStatus.BAD_REQUEST,
          '입력값이 올바르지 않습니다.',
          errors.map((e) => ({
            field: e.property,
            reasons: Object.values(e.constraints ?? {}),
          })),
        ),
    }),
  );

  app.enableCors({
    origin: config.get('CORS_ORIGIN', { infer: true }),
    credentials: true,
  });
}
