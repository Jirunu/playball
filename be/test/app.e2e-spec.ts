import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Query,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { IsString } from 'class-validator';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';

class EchoQueryDto {
  @IsString()
  field!: string;
}

// 5xx 에서 내부 메시지를 지우는지 확인하려면 실제로 던지는 경로가 필요하다.
// 운영 코드에 그런 라우트를 두지 않고 테스트에서만 붙인다.
@Controller('boom')
class BoomController {
  @Get('server')
  server(): never {
    throw new Error('DB 접속 문자열: postgresql://dev:dev@localhost:5442/app');
  }

  @Get('client')
  client(): never {
    throw new HttpException('제목은 필수입니다', HttpStatus.BAD_REQUEST);
  }

  // ValidationPipe 가 실제로 도는지 보려면 검증할 DTO 를 받는 경로가 필요하다.
  // 운영 코드에는 아직 그런 엔드포인트가 없어서(S15P21A503-221 이 "확인하지 못한 검증"
  // 으로 남긴 이유다) 테스트에서만 붙인다.
  @Get('validated')
  validated(@Query() query: EchoQueryDto): EchoQueryDto {
    return query;
  }
}

// 응답 봉투와 예외 필터는 프론트와의 계약이다.
// 조용히 깨지면 화면 전체가 흔들리므로 HTTP 경계에서 확인한다.
describe('응답 계약 (e2e)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [BoomController],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    // main.ts 와 **같은 함수**로 설정한다. 예전에는 setGlobalPrefix 한 줄만 손으로
    // 복제했는데, 그래서 S15P21A503-221 이 ValidationPipe 를 넣었을 때 e2e 는 받지 못했다.
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  // e2e 는 main.ts 를 실행하지 않으므로, 부트스트랩 설정이 테스트에도 걸렸는지를
  // 별도로 확인해야 한다. 여기가 통과하지 않으면 아래 계약 테스트들은
  // **운영과 다른 앱**을 검사하고 있는 것이다.
  describe('부트스트랩 설정', () => {
    it('x-powered-by 헤더를 노출하지 않는다', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/health')
        .expect(200);

      expect(res.headers['x-powered-by']).toBeUndefined();
    });

    it('ValidationPipe 가 올바른 요청을 통과시킨다', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/boom/validated?field=값')
        .expect(200);

      expect(res.body).toEqual({ success: true, data: { field: '값' } });
    });

    it('ValidationPipe 가 DTO 에 없는 필드를 400 으로 막는다', async () => {
      // forbidNonWhitelisted 의 동작이다 — 오타를 조용히 삼키지 않는다.
      // S15P21A503-221 이 확인하지 못하고 남긴 검증이 이것이다.
      const res = await request(app.getHttpServer())
        .get('/api/v1/boom/validated?field=값&오타필드=1')
        .expect(400);

      const body = res.body as { success: boolean; error: { code: string } };
      expect(body.success).toBe(false);
      expect(body.error.code).toBe('INVALID_REQUEST');
    });
  });

  describe('성공 응답', () => {
    it('health 는 DB 까지 확인하고 봉투에 담겨 나온다', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/health')
        .expect(200);

      expect(res.body).toEqual({ success: true, data: { db: 'ok' } });
    });
  });

  describe('실패 응답', () => {
    it('없는 경로는 NOT_FOUND 코드로 온다', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/이런경로없음')
        .expect(404);

      const body = res.body as {
        success: boolean;
        error: { code: string; message?: string };
      };
      expect(body.success).toBe(false);
      expect(body.error.code).toBe('NOT_FOUND');
    });

    it('4xx 는 메시지를 그대로 전달한다', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/boom/client')
        .expect(400);

      expect(res.body).toEqual({
        success: false,
        error: { code: 'INVALID_REQUEST', message: '제목은 필수입니다' },
      });
    });

    it('5xx 는 내부 메시지를 흘리지 않는다', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/boom/server')
        .expect(500);

      const body = res.body as {
        success: boolean;
        error: { code: string; message?: string };
      };
      expect(body.success).toBe(false);
      expect(body.error.code).toBe('INTERNAL_ERROR');
      // 접속 문자열 같은 것이 새어 나가면 안 된다
      expect(body.error.message).toBeUndefined();
      expect(JSON.stringify(res.body)).not.toContain('postgresql');
    });
  });
});
