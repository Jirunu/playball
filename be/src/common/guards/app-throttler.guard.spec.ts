import { HttpStatus } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { ThrottlerLimitDetail } from '@nestjs/throttler';
import { AppException } from '../errors/app.exception';
import { ERROR_CODES } from '../errors/codes';
import { AppThrottlerGuard } from './app-throttler.guard';

/**
 * 레이트리밋 거절 응답 (S15P21A503-483 · 749).
 *
 * ## 🔴 이 파일이 있는 이유 — 시그니처가 **조용히** 어긋날 수 있다
 *
 * 부모(`ThrottlerGuard`)의 `throwThrottlingException` 은 `(context, detail)` 을 받는데,
 * TypeScript 는 **더 적게 받는 오버라이드를 허용한다.** 실제로 749 이전에는 인자 없이
 * 선언해서 `detail` 을 통째로 버리고 있었고 **컴파일도 린트도 통과했다.**
 *
 * 같은 일이 다시 일어나면 화면의 카운트다운이 조용히 멈춘다 — 오류가 안 난다. 그래서
 * 가드를 **직접 호출해** 실리는 값을 본다.
 *
 * ⚠️ **e2e 로는 이걸 볼 수 없다.** `.env.test` 가 `THROTTLE_DEFAULT_LIMIT=100000` 으로
 * 상한을 꺼 두기 때문이다(그래야 e2e 전체가 429 로 안 깨진다 — `app.module.ts` 주석).
 */

/** 가드는 상속 구조라 `protected` 를 부르려면 좁혀야 한다. */
type Callable = {
  throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void>;
};

function detailWith(timeToBlockExpire: number): ThrottlerLimitDetail {
  return {
    limit: 20,
    ttl: 60_000,
    key: 'key',
    tracker: '127.0.0.1',
    totalHits: 21,
    timeToExpire: 30,
    isBlocked: true,
    timeToBlockExpire,
  };
}

/**
 * 가드를 호출해 던져진 예외를 돌려준다.
 *
 * `Object.create` 로 만드는 이유: 이 메서드는 `this` 를 쓰지 않으므로 의존성(스토리지·
 * 옵션)을 채우지 않아도 된다. 생성자를 통하면 필요 없는 목을 잔뜩 만들어야 한다.
 */
function callGuard(detail: ThrottlerLimitDetail | undefined): AppException {
  const guard = Object.create(AppThrottlerGuard.prototype) as Callable;
  try {
    void guard.throwThrottlingException(
      {} as ExecutionContext,
      detail as ThrottlerLimitDetail,
    );
  } catch (thrown) {
    return thrown as AppException;
  }
  throw new Error('예외가 던져지지 않았다 — 거절 경로가 아니다.');
}

describe('AppThrottlerGuard', () => {
  describe('봉투 — 기존 계약을 깨지 않는다', () => {
    it('AppException 으로 던진다 (Nest 기본 예외가 아니다)', () => {
      expect(callGuard(detailWith(37))).toBeInstanceOf(AppException);
    });

    it('code 와 status 가 그대로다', () => {
      const error = callGuard(detailWith(37));
      expect(error.code).toBe(ERROR_CODES.TOO_MANY_REQUESTS);
      expect(error.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
    });

    /*
      🔴 429 는 다른 4xx 와 달리 **요청 자체는 올바르고 잠시 뒤에는 성공한다.**
      사용자를 탓하는 문구를 쓰면 안 된다.
    */
    it('문구가 "다시 시도하라" 다', () => {
      expect(callGuard(detailWith(37)).message).toContain('다시 시도');
    });
  });

  describe('🔴 details.retryAfterSec — 화면 카운트다운의 근거 (749)', () => {
    it('남은 초를 싣는다', () => {
      expect(callGuard(detailWith(37)).details).toEqual({ retryAfterSec: 37 });
    });

    /*
      0 을 그대로 내보내면 화면이 **"0초 남음" 에서 멈춰 보인다.** 최소 1 로 올려
      카운트다운이 반드시 한 번은 줄어들게 한다.
    */
    it('0 이하는 1 로 올린다', () => {
      expect(callGuard(detailWith(0)).details).toEqual({ retryAfterSec: 1 });
      expect(callGuard(detailWith(-5)).details).toEqual({ retryAfterSec: 1 });
    });

    it('소수는 올림한다 — 3.2초 남았으면 4 다', () => {
      expect(callGuard(detailWith(3.2)).details).toEqual({ retryAfterSec: 4 });
    });

    /*
      ⚠️ 상한에 걸린 순간에 500 이 나는 것이 가장 나쁜 결과다. 부모가 detail 을 안 넘기는
      경로가 생겨도 기본값으로 내려간다.
    */
    it('detail 이 없어도 터지지 않는다', () => {
      expect(callGuard(undefined).details).toEqual({ retryAfterSec: 1 });
    });
  });
});
