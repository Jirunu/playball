import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  type INestApplication,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';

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
}

// 응답 봉투와 예외 필터는 프론트와의 계약이다.
// 조용히 깨지면 화면 전체가 흔들리므로 HTTP 경계에서 확인한다.
describe('응답 계약 (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [BoomController],
    }).compile();

    app = moduleRef.createNestApplication();
    // main.ts 의 setGlobalPrefix 는 여기 적용되지 않는다. 테스트가 직접 맞춘다.
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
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
