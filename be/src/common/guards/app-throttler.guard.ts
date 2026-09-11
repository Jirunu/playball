/**
 * @file app-throttler.guard.ts
 * @description 레이트리밋 거절을 이 저장소의 표준 오류 봉투로 바꾸는 가드 (S15P21A503-483).
 */

import { HttpStatus, Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import { AppException } from '../errors/app.exception';
import { ERROR_CODES } from '../errors/codes';

/**
 * `ThrottlerGuard` 를 감싸 거절 응답만 바꾼다.
 *
 * ## 왜 기본 예외를 그대로 쓰지 않나
 *
 * `@nestjs/throttler` 의 기본 `ThrottlerException` 은 `{ statusCode, message }` 를 던진다.
 * 이 저장소의 오류 계약은 `{ success, error: { code, message, requestId } }` 봉투이고
 * (`api_convention`), FE 는 **`error.code` 로 분기한다.** 기본 예외를 그대로 두면 이
 * 한 경로만 다른 모양이 되어 화면이 *"알 수 없는 오류"* 로 떨어진다.
 *
 * `AllExceptionsFilter` 가 429 → `TOO_MANY_REQUESTS` 매핑을 이미 들고 있지만, **코드와
 * 문구를 여기서 명시하는 편이 낫다** — 사용자에게 나갈 한국어 문구를 필터의 기본값에
 * 맡기면 그것이 무엇인지 이 파일만 봐서는 알 수 없다.
 *
 * ## 이 가드가 전역 가드 중 **첫 번째**다
 *
 * `JwtAuthGuard` 보다 앞에 등록한다. 뒤에 두면 상한을 넘긴 요청도 **토큰 검증을 먼저
 * 거치고**, 로그인 경로에서는 그 뒤의 scrypt(33ms)까지 돈다 — 막으려던 비용을 그대로
 * 쓰고 나서 막는 셈이다.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  /**
   * 상한을 넘겼을 때 던질 예외를 이 저장소 표준으로 바꾼다.
   *
   * 🔴 **문구가 "다시 시도하라" 여야 한다.** 429 는 다른 4xx 와 달리 **요청 자체는
   * 올바르고 잠시 뒤에는 성공한다** — 사용자를 탓하는 문구를 쓰면 안 된다.
   *
   * @throws {AppException} 429 `TOO_MANY_REQUESTS`
   */
  protected throwThrottlingException(): Promise<void> {
    throw new AppException(
      ERROR_CODES.TOO_MANY_REQUESTS,
      HttpStatus.TOO_MANY_REQUESTS,
      '요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요.',
    );
  }
}
