/**
 * @file all-exceptions.filter.ts
 * @description 전역 예외 처리 필터.
 * 발생한 모든 예외를 포획하여 일관된 에러 응답 봉투(Envelope) 포맷으로 변환하고,
 * 클라이언트에 나가는 문구를 AppException 이 실은 것으로 제한한다.
 */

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

/**
 * 프레임워크 또는 서드파티가 발생시킨 HTTP 예외에 대한 에러 코드 폴백 매핑.
 * AppException이 던져지지 않은 일반 HttpException(404, 가드 401 등)에 기본 코드를 부여한다.
 */
const STATUS_FALLBACK_CODE: Record<number, string> = {
  400: ERROR_CODES.INVALID_REQUEST,
  401: ERROR_CODES.UNAUTHORIZED,
  403: ERROR_CODES.FORBIDDEN,
  404: ERROR_CODES.NOT_FOUND,
  409: ERROR_CODES.CONFLICT,
  422: ERROR_CODES.UNPROCESSABLE_ENTITY,
  429: ERROR_CODES.TOO_MANY_REQUESTS,
};

/**
 * 전역 예외 처리 필터 (Global Exception Filter).
 * 모든 처리되지 않은 예외를 포착하여 표준 에러 응답 봉투 형식으로 변환하고 고유 requestId를 발급한다.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();

    // 요청 추적용 고유 식별자 발급 (응답 봉투 및 서버 에러 로그에 동시 기록)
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

    // 문구는 AppException 이 실은 것만 내보낸다 — 상태가 아니라 예외 종류로 가른다.
    // 프레임워크가 만든 예외(라우터 404 의 "Cannot GET ...")는 영문이라 그대로 내보내면
    // 사용자 화면에 영문이 뜬다. 비워 두면 프론트가 code 로 자기 문구를 고른다.
    // 일반 Error 도 여기서 함께 걸러져 5xx 내부 메시지가 새지 않는다.
    const message =
      exception instanceof AppException ? exception.message : undefined;

    const details =
      exception instanceof AppException ? exception.details : undefined;

    // 서버 5xx 에러는 스택 추적을 포함해 ERROR 레벨로 로깅하고, 4xx 클라이언트 오류는 WARN 레벨로 기록한다.
    if (status >= 500) {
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
