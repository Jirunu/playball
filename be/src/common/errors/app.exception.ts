import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * **에러 코드를 실어서 던지는 예외.**
 *
 * 이 클래스가 존재하는 이유는 방향을 뒤집기 위해서다. 예전에는 `AllExceptionsFilter` 가
 * HTTP 상태 코드에서 에러 코드를 *역산*했는데, 상태 400 하나가 수십 가지 사유를
 * 뭉뚱그리므로 역산으로는 사유를 구분할 수 없었다. 그래서 **던지는 쪽이 코드를 명시**한다.
 *
 * @example 도메인 예외
 * ```ts
 * throw new AppException(
 *   'USER_LOGIN_ID_DUPLICATED',
 *   HttpStatus.CONFLICT,
 *   '이미 사용 중인 아이디입니다.',
 * );
 * ```
 *
 * 코드 문자열은 `ERROR_CODES` 에 등록하고 거기서 가져와 쓴다. 타입을 `string` 으로 열어 둔
 * 것은 도메인 코드가 트랙마다 늘어나기 때문이고, 프론트도 같은 이유로 `code` 를
 * `string` 으로 받는다(`fe/src/app/types.ts`).
 *
 * `message` 는 4xx 에서만 클라이언트에게 나간다. 5xx 는 필터가 마스킹한다.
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
