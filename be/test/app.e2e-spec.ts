import {
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Logger,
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
import { Public } from '../src/common/auth/public.decorator';
import { AppException } from '../src/common/errors/app.exception';

class EchoQueryDto {
  @IsString()
  field!: string;
}

// 5xx 에서 내부 메시지를 지우는지 확인하려면 실제로 던지는 경로가 필요하다.
// 운영 코드에 그런 라우트를 두지 않고 테스트에서만 붙인다.
// S15P21A503-171 이 전역 인증 가드를 붙이면서 **기본이 잠금**이 됐다.
// 이 컨트롤러는 응답 계약을 보려고 테스트에서만 붙이는 것이라 인증과 무관하다 —
// 열어 두지 않으면 아래 검사들이 전부 401 을 받는다.
@Public()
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

  // 서비스가 코드를 실어 던지는 경로. 운영 코드에는 아직 이런 예외가 없어서
  // (169 회원가입이 첫 사례가 된다) 테스트에서만 붙인다.
  // 코드 문자열을 ERROR_CODES 에서 가져오지 않는 것은 의도적이다 — 169 가 더할 코드이며,
  // 이 테스트가 확인하는 것은 "등록된 코드인가" 가 아니라 "던진 것이 그대로 나가는가" 다.
  @Get('domain')
  domain(): never {
    throw new AppException(
      'USER_LOGIN_ID_DUPLICATED',
      HttpStatus.CONFLICT,
      '이미 사용 중인 아이디입니다.',
    );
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

    it('ValidationPipe 가 DTO 에 없는 필드를 400 으로 막고, 어느 필드가 왜 틀렸는지 알린다', async () => {
      // forbidNonWhitelisted 의 동작이다 — 오타를 조용히 삼키지 않는다.
      // S15P21A503-221 이 확인하지 못하고 남긴 검증이 이것이다.
      //
      // 코드가 INVALID_REQUEST 에서 VALIDATION_FAILED 로 바뀌었다 (S15P21A503-230).
      // 이 코드는 "details 에 필드별 사유가 들어 있다" 는 신호이고, 프론트는 그것으로
      // 인라인 필드 오류를 그릴지 정한다.
      const res = await request(app.getHttpServer())
        .get('/api/v1/boom/validated?field=값&오타필드=1')
        .expect(400);

      const body = res.body as {
        success: boolean;
        error: {
          code: string;
          details?: { field: string; reasons: string[] }[];
        };
      };
      expect(body.success).toBe(false);
      expect(body.error.code).toBe('VALIDATION_FAILED');

      // 예전에는 'Bad Request Exception' 한 줄뿐이라 원인을 아무도 몰랐다
      expect(body.error.details).toHaveLength(1);
      expect(body.error.details?.[0]?.field).toBe('오타필드');
      // 문구 자체는 class-validator 가 정하므로 존재만 확인한다
      expect(body.error.details?.[0]?.reasons.length).toBeGreaterThan(0);
    });
  });

  describe('성공 응답', () => {
    it('health 는 DB 까지 확인하고 봉투에 담겨 나온다', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/health')
        .expect(200);

      // 보는 것은 **봉투**다 — `data` 안에 무엇이 더 실리는지는 이 파일의 관심이 아니다.
      // (S15P21A503-457 이 `data.indexer` 를 더했다. 그쪽 계약은 `test/health.e2e-spec.ts`.)
      expect(res.body).toMatchObject({ success: true, data: { db: 'ok' } });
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

    it('프레임워크가 던진 4xx 는 문구를 내보내지 않는다', async () => {
      // /boom/client 는 문구를 실은 순수 HttpException 을 던진다. AppException 이 아니므로
      // 그 문구는 응답에 실리지 않는다 — message 키 자체가 없어야 한다.
      const res = await request(app.getHttpServer())
        .get('/api/v1/boom/client')
        .expect(400);

      // requestId 는 요청마다 달라 고정할 수 없다. 존재만 보고 봉투는 따로 맞춘다
      // (값 자체는 아래 requestId describe 가 검증한다).
      expect(res.body).toMatchObject({
        success: false,
        error: { code: 'INVALID_REQUEST' },
      });
      expect(Object.keys((res.body as { error: object }).error).sort()).toEqual(
        ['code', 'requestId'],
      );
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

  // 이 티켓의 본체. 예전에는 필터가 HTTP 상태에서 코드를 역산해서, 서비스가 어떤 사유로
  // 던졌든 상태가 같으면 같은 코드가 나갔다.
  describe('던진 코드가 그대로 나간다', () => {
    it('AppException 의 코드가 응답에 그대로 실린다', async () => {
      const res = await request(app.getHttpServer())
        .get('/api/v1/boom/domain')
        .expect(409);

      expect(res.body).toMatchObject({
        success: false,
        error: {
          code: 'USER_LOGIN_ID_DUPLICATED',
          message: '이미 사용 중인 아이디입니다.',
        },
      });
    });

    it('409 가 INTERNAL_ERROR 로 떨어지지 않는다', async () => {
      // 회귀 테스트다. STATUS_TO_CODE 에 409 가 없어 INTERNAL_ERROR 로 떨어지던 것이
      // S15P21A503-169(회원가입)를 막고 있었다.
      const res = await request(app.getHttpServer())
        .get('/api/v1/boom/domain')
        .expect(409);

      const body = res.body as { error: { code: string } };
      expect(body.error.code).not.toBe('INTERNAL_ERROR');
    });
  });

  // 예전에는 logger.error 를 5xx 에서만 불러서, 400 이 왜 났는지 클라이언트에도
  // 서버 로그에도 남지 않았다 (S15P21A503-167 이 실물로 확인한 문제의 나머지 절반).
  describe('서버 로그', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('4xx 를 code·details 와 함께 warn 으로 남긴다', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      await request(app.getHttpServer())
        .get('/api/v1/boom/validated?field=값&오타필드=1')
        .expect(400);

      expect(warn).toHaveBeenCalledTimes(1);

      const logged = warn.mock.calls[0]?.[0] as {
        status: number;
        code: string;
        details: { field: string; reasons: string[] }[];
      };
      expect(logged.status).toBe(400);
      expect(logged.code).toBe('VALIDATION_FAILED');
      expect(logged.details[0]?.field).toBe('오타필드');
    });

    it('5xx 는 error 로 남긴다', async () => {
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation();

      await request(app.getHttpServer()).get('/api/v1/boom/server').expect(500);

      expect(error).toHaveBeenCalledTimes(1);
    });
  });
});

// 사용자가 본 화면과 서버 로그를 잇는 끈이다(S15P21A503-232).
// 문의가 들어오면 이 값으로 로그를 찾는다.
describe('requestId (e2e)', () => {
  let app: NestExpressApplication;

  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  /** 에러 봉투에서 requestId 를 꺼낸다. */
  function requestIdOf(body: unknown): string {
    const parsed = body as { error?: { requestId?: string } };
    return parsed.error?.requestId ?? '';
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [BoomController],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    // **동시 요청 테스트 때문에 여기서 한 번 열어 둔다.** 없으면 CI 에서 ECONNRESET 이
    // 난다 (동시 요청을 20 → 5 로 줄여도 났다).
    //
    // supertest 소스(`lib/test.js`)에 이유가 있다.
    //
    //     if (!addr) this._server = app.listen(0);          // serverAddress()
    //     if (server && server._handle) server.close(...)   // end()
    //
    // **자기가 연 서버는 응답을 받고 나서 닫는다.** 순차 요청이면 무해하다 — 다음
    // 요청이 다시 연다. 그런데 동시에 띄우면 먼저 끝난 하나가 **나머지가 아직 쓰고 있는
    // 같은 서버**를 닫아 버린다. 느린 CI 컨테이너에서만 드러난 이유가 이것이다.
    //
    // 미리 열어 두면 `addr` 이 있으므로 supertest 가 `_server` 를 잡지 않고, 따라서
    // 닫지도 않는다. 종료는 afterAll 의 `app.close()` 가 맡는다.
    await new Promise<void>((resolve) => {
      app.getHttpServer().listen(0, resolve);
    });
  });

  afterAll(async () => {
    await app.close();
  });

  // 스파이 복원을 테스트 본문에 두면 **실패한 테스트가 스파이를 남긴다.**
  // 그러면 다음 테스트가 남의 mock.calls 를 보게 되는데, CI 에서 실제로 그렇게 깨졌다.
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('4xx 응답에 실린다', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/boom/client')
      .expect(400);

    expect(requestIdOf(res.body)).toMatch(UUID);
  });

  it('5xx 응답에도 실린다 — 메시지는 없어도 추적은 돼야 한다', async () => {
    // 5xx 야말로 추적이 필요한데, 내부 메시지를 가리므로 단서가 이것뿐이다.
    jest.spyOn(Logger.prototype, 'error').mockImplementation();

    const res = await request(app.getHttpServer())
      .get('/api/v1/boom/server')
      .expect(500);

    const body = res.body as { error: { message?: string } };
    expect(body.error.message).toBeUndefined();
    expect(requestIdOf(res.body)).toMatch(UUID);
  });

  it('프레임워크가 던지는 404 에도 실린다', async () => {
    // AppException 이 아니라 라우터가 던지는 경우다. 폴백 경로도 id 를 받아야 한다.
    const res = await request(app.getHttpServer())
      .get('/api/v1/이런경로없음')
      .expect(404);

    expect(requestIdOf(res.body)).toMatch(UUID);
  });

  it('요청마다 새로 생긴다', async () => {
    const [a, b] = await Promise.all([
      request(app.getHttpServer()).get('/api/v1/boom/client').expect(400),
      request(app.getHttpServer()).get('/api/v1/boom/client').expect(400),
    ]);

    expect(requestIdOf(a.body)).not.toBe(requestIdOf(b.body));
  });

  it('동시 요청이 서로 섞이지 않는다', async () => {
    // id 가 catch() 안의 지역 상수라 공유 저장소가 없다 — 구조적으로 어긋날 수 없다.
    // 이 단언은 그 성질이 실제로 지켜지는지 확인한다.
    //
    // 이 테스트만 beforeAll 의 listen 을 필요로 한다 (이유는 그쪽 주석).
    // 개수가 5인 것은 공유 상태가 없다는 성질이 동시성 2 이상이면 드러나기 때문이다.
    // 규모는 아래 순차 단언이 본다.
    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app.getHttpServer()).get('/api/v1/boom/client').expect(400),
      ),
    );

    const ids = responses.map((r) => requestIdOf(r.body));

    for (const id of ids) expect(id).toMatch(UUID);
    expect(new Set(ids).size).toBe(5);
  });

  it('20건을 연달아 불러도 값이 겹치지 않는다', async () => {
    const ids: string[] = [];

    for (let i = 0; i < 20; i += 1) {
      const res = await request(app.getHttpServer())
        .get('/api/v1/boom/client')
        .expect(400);
      ids.push(requestIdOf(res.body));
    }

    expect(new Set(ids).size).toBe(20);
  });

  it('응답의 값이 로그에도 있다 — 이 티켓의 완료 기준', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    const res = await request(app.getHttpServer())
      .get('/api/v1/boom/client')
      .expect(400);

    // calls[0] 을 집지 않는다. 앞선 테스트의 요청이 아직 처리 중이면 그 호출이 0번을
    // 차지해서 엉뚱한 값과 비교하게 된다 (CI 에서 실제로 그렇게 깨졌다).
    //
    // **"로그를 검색해 찾을 수 있다" 가 완료 기준이므로 검색으로 단언하는 것이 맞다.**
    const loggedIds = warn.mock.calls.map(
      (call) => (call[0] as { requestId?: string }).requestId,
    );

    expect(loggedIds).toContain(requestIdOf(res.body));
  });

  it('성공 응답은 모양이 바뀌지 않는다', async () => {
    // 봉투를 넓히지 않았다. 성공 경로에 requestId 를 싣는 것은 범위 밖이다.
    const res = await request(app.getHttpServer())
      .get('/api/v1/health')
      .expect(200);

    // 🔴 단정 대상은 **봉투의 최상위 키**다. 통째 비교로 두면 어느 엔드포인트든 응답
    // 본문을 넓힐 때마다 여기가 깨지는데, 그것은 이 테스트가 보려는 것이 아니다
    // (S15P21A503-457 이 `data.indexer` 를 더하며 실제로 걸렸다).
    expect(Object.keys(res.body as object).sort()).toEqual(['data', 'success']);
    expect(res.body).toMatchObject({ success: true, data: { db: 'ok' } });
  });
});
