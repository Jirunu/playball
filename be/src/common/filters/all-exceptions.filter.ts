import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Response } from 'express';
import { AppException } from '../errors/app.exception';
import { ERROR_CODES } from '../errors/codes';

// **역산용 표가 아니다 — 폴백이다.**
//
// 코드는 `AppException` 이 실어 온다. 하지만 우리가 던지지 않는 예외가 있다:
// 없는 경로(라우터의 404) · Guard 의 401 · 라이브러리가 던지는 것. 이것들은 코드를
// 실을 수 없으므로 상태 코드로 이름을 붙여 줄 수밖에 없다.
//
// 이 표가 1순위였을 때가 문제였다. 표에 없는 4xx 가 전부 INTERNAL_ERROR 로 떨어져
// 프론트가 서버 장애로 오해했다 (S15P21A503-230).
const STATUS_FALLBACK_CODE: Record<number, string> = {
  400: ERROR_CODES.INVALID_REQUEST,
  401: ERROR_CODES.UNAUTHORIZED,
  403: ERROR_CODES.FORBIDDEN,
  404: ERROR_CODES.NOT_FOUND,
  409: ERROR_CODES.CONFLICT,
  422: ERROR_CODES.UNPROCESSABLE_ENTITY,
  429: ERROR_CODES.TOO_MANY_REQUESTS,
};

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();

    // 이 요청의 식별자(S15P21A503-232). 아래에서 **응답과 로그에 같은 값**을 쓴다 —
    // 사용자가 알려 준 id 로 서버 로그를 찾는 것이 이 값의 유일한 용도다.
    //
    // **왜 미들웨어가 아니라 여기서 만드나.** 처음에는 미들웨어가 req 에 붙이고 필터가
    // 읽는 구조로 만들었다. 그런데 그 등록을 지워 봐도 **테스트가 하나도 깨지지 않았다** —
    // 요청 경로에서 이 값을 쓰는 곳이 여기뿐이라, 필터가 직접 만들어도 완료 기준이 그대로
    // 성립했다. 쓰는 곳이 하나면 만드는 곳도 하나여야 한다(CLAUDE.md 2-2).
    //
    // 부수 이득이 하나 더 있다 — 미들웨어 방식은 Nest 내장 body-parser 가 먼저 던지는
    // 경우(깨진 JSON)에 id 가 없어서 폴백이 필요했는데, 여기서 만들면 그 구멍이 없다.
    //
    // **두 번째 소비자가 생기면 그때 미들웨어로 올린다** — 서비스가 로그를 남기거나
    // AsyncLocalStorage 를 도입할 때다. 이 한 줄이 그 자리로 옮겨갈 뿐 나머지는 안 바뀐다.
    const requestId = randomUUID();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    // 1) 던진 쪽이 코드를 명시했으면 그대로 쓴다  2) 아니면 상태로 폴백
    const code =
      exception instanceof AppException
        ? exception.code
        : (STATUS_FALLBACK_CODE[status] ?? ERROR_CODES.INTERNAL_ERROR);

    // 5xx 의 내부 메시지는 클라이언트에 흘리지 않는다
    const message =
      status >= 500
        ? undefined
        : exception instanceof HttpException
          ? exception.message
          : undefined;

    const details =
      exception instanceof AppException ? exception.details : undefined;

    // 4xx 도 남긴다. 예전에는 5xx 만 남겨서, 400 이 왜 났는지 클라이언트에도
    // 서버 로그에도 아무 데도 안 남았다 (S15P21A503-167 이 실물로 확인).
    //
    // requestId 가 응답과 같은 값이라 사용자가 알려 준 id 로 이 줄을 찾을 수 있다.
    if (status >= 500) {
      // 스택은 2번째 인자로 넘긴다 — 그래야 requestId 를 담은 메시지와 스택이
      // **한 항목**으로 남는다. exception 을 메시지로 넘기면 id 를 실을 자리가 없다.
      this.logger.error(
        { requestId, status, code },
        exception instanceof Error ? exception.stack : undefined,
      );
    } else {
      this.logger.warn({ requestId, status, code, details });
    }

    res
      .status(status)
      .json({ success: false, error: { code, message, details, requestId } });
  }
}
