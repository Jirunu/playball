import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { Response } from 'express';
import { ERROR_CODES } from '../errors/codes';

// ⚠️ **이 표는 아직 완결이 아니다.** 409·422·429 처럼 여기 없는 4xx 는 아래에서
// INTERNAL_ERROR 로 떨어진다 — 프론트가 서버 장애로 오해하고, 로그도 남지 않는다
// (logger.error 는 5xx 에서만 부른다). 중복 참여 거절(409)은 곧 나올 기본 흐름이다.
//
// 여기에 코드를 하나씩 더하지 않는다. 카탈로그 확장 · 상태코드 역산 제거 · requestId 는
// **"에러 체계 정비" 티켓이 한 덩어리로** 처리한다 (S15P21A503-221 결과 문서 §4).
const STATUS_TO_CODE: Record<number, string> = {
  400: ERROR_CODES.INVALID_REQUEST,
  401: ERROR_CODES.UNAUTHORIZED,
  403: ERROR_CODES.FORBIDDEN,
  404: ERROR_CODES.NOT_FOUND,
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

    const code = STATUS_TO_CODE[status] ?? ERROR_CODES.INTERNAL_ERROR;

    // 5xx 의 내부 메시지는 클라이언트에 흘리지 않는다
    const message =
      status >= 500
        ? undefined
        : exception instanceof HttpException
          ? exception.message
          : undefined;

    if (status >= 500) this.logger.error(exception);

    res.status(status).json({ success: false, error: { code, message } });
  }
}
