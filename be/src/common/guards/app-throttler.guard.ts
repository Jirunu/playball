/**
 * @file app-throttler.guard.ts
 * @description 레이트리밋 거절을 이 저장소의 표준 오류 봉투로 바꾸는 가드 (S15P21A503-483).
 */

import { HttpStatus, Injectable } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { ThrottlerLimitDetail } from '@nestjs/throttler';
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
 *
 * ## 🔴 남은 시간을 실어 보낸다 (S15P21A503-749)
 *
 * *"잠시 후 다시 시도해 주세요"* 만으로는 **"잠시" 가 얼마인지 알 수 없다.** 3초인지
 * 1분인지 모른 채 계속 눌러 보게 되고, 누를 때마다 카운터가 올라가는 구조라 더 나빠진다.
 * 화면이 카운트다운을 띄울 수 있도록 남은 초를 `details` 에 싣는다.
 *
 * ### `Retry-After` 헤더를 쓰지 않는 이유
 *
 * 라이브러리가 헤더를 **이미 내보내고 있다.** 그런데 교차 출처 응답에서 JS 가 읽을 수
 * 있는 헤더는 `Access-Control-Expose-Headers` 에 적힌 것뿐이고, 이 저장소의 CORS 설정
 * (`bootstrap.ts`)에 `Retry-After` 가 없다 — **브라우저가 못 읽는다.**
 *
 * 노출시키는 길도 있지만 봉투에 싣는 쪽이 짧다. FE `ApiError` 가 `details` 를 **이미**
 * 그대로 옮겨 담으므로 프론트 배선이 0 이다.
 */
@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  /**
   * 상한을 넘겼을 때 던질 예외를 이 저장소 표준으로 바꾼다.
   *
   * 🔴 **문구가 "다시 시도하라" 여야 한다.** 429 는 다른 4xx 와 달리 **요청 자체는
   * 올바르고 잠시 뒤에는 성공한다** — 사용자를 탓하는 문구를 쓰면 안 된다.
   *
   * 🔴 **인자를 반드시 받는다.** 부모의 시그니처는 `(context, detail)` 인데 TypeScript 는
   * **더 적게 받는 오버라이드를 허용한다** — 예전에는 인자 없이 선언해서 `detail` 을
   * 통째로 버리고 있었고, 그것이 오류로 드러나지 않았다.
   *
   * @param _context 실행 컨텍스트. 쓰지 않지만 부모 시그니처를 맞추려면 받아야 한다
   * @param detail 상한 정보. `timeToBlockExpire` 가 **막힘이 풀릴 때까지 남은 초**다
   * @throws {AppException} 429 `TOO_MANY_REQUESTS` — `details: { retryAfterSec }`
   */
  protected throwThrottlingException(
    _context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    throw new AppException(
      ERROR_CODES.TOO_MANY_REQUESTS,
      HttpStatus.TOO_MANY_REQUESTS,
      '요청이 너무 잦습니다. 잠시 후 다시 시도해 주세요.',
      { retryAfterSec: retryAfterSecOf(detail) },
    );
  }
}

/**
 * 남은 초를 화면이 쓸 수 있는 값으로 다듬는다.
 *
 * 🔴 **0 이하를 내보내지 않는다.** 저장소 구현상 `timeToBlockExpire` 가 0 이나 음수로
 * 나올 수 있는데, 화면이 그대로 세면 **"0초 남음" 에서 멈춰 보인다.** 최소 1 로 올려
 * 카운트다운이 반드시 한 번은 줄어들게 한다.
 *
 * ⚠️ `detail` 자체가 없는 경우도 막는다. 부모가 넘기지 않는 경로가 생기면 여기서
 * `undefined` 를 읽다 터지는 대신 기본값으로 내려간다 — **상한에 걸린 순간에 500 이
 * 나는 것이 가장 나쁜 결과**다.
 */
function retryAfterSecOf(detail: ThrottlerLimitDetail | undefined): number {
  const raw = detail?.timeToBlockExpire;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 1;
  return Math.max(1, Math.ceil(raw));
}
