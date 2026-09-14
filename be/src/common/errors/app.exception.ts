import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * @file 애플리케이션 표준 비즈니스 예외 클래스
 * @description HTTP 상태 코드와 함께 도메인 에러 코드를 실어 던지는 표준 예외.
 * AllExceptionsFilter를 통해 표준 에러 봉투({ success: false, error: { code, message, details, requestId } })로 변환된다.
 *
 * @example
 * ```ts
 * throw new AppException(
 *   ERROR_CODES.USER_LOGIN_ID_DUPLICATED,
 *   HttpStatus.CONFLICT,
 *   '이미 사용 중인 아이디입니다.',
 * );
 * ```
 */
export class AppException extends HttpException {
  constructor(
    readonly code: string,
    status: HttpStatus,
    message?: string,
    /** 필드 단위 검증 오류 등, 화면이 자세히 안내할 때 쓰는 부가 정보. */
    readonly details?: unknown,
  ) {
    super(message ?? code, status);
  }
}
