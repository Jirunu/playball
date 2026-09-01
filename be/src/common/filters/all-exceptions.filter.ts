import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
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
    if (status >= 500) {
      this.logger.error(exception);
    } else {
      this.logger.warn({ status, code, details });
    }

    res
      .status(status)
      .json({ success: false, error: { code, message, details } });
  }
}
