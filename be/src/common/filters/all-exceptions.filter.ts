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
