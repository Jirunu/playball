import { SetMetadata } from '@nestjs/common';

/**
 * @file 타인 자원 접근 허용 데코레이터
 * @description 경로에 `:userId` 가 있어도 전역 `SelfOnlyGuard` 의 소유권 검사를 건너뛰게
 * 표시한다. 소유권 검사가 **기본 적용**이 되면서(S15P21A503-480) 필요해졌다.
 *
 * `@Public()` 이 인증의 예외를 표시하는 것과 같은 자리다 — 기본은 잠겨 있고, 여는 쪽이
 * 자기 이름을 밝힌다.
 *
 * @example
 * ```ts
 * @AllowOtherUsers()
 * @Get('profile')
 * getPublicProfile(@Param('userId') userId: string) { ... }
 * ```
 */

export const ALLOW_OTHER_USERS_KEY = 'allowOtherUsers';

/**
 * 이 라우트는 **남의 `userId`** 로 불려도 된다고 선언한다.
 *
 * ## ⚠️ 오늘 이 데코레이터를 쓰는 프로덕션 라우트는 **하나도 없다**
 *
 * 그래도 만든 이유는, 수단이 없으면 미래의 정당한 라우트(공개 프로필 등)가
 * **전역 가드를 지우거나 우회하는 것 말고 방법이 없어지기 때문**이다. 그 순간 기본값이
 * 통째로 무너진다. 예외를 한 줄로 표현할 수 있어야 기본값이 살아남는다.
 *
 * ## 붙이기 전에
 *
 * 🔴 **소유권 검사만 사라진다. 인증은 그대로다.** 비로그인까지 열려면 `@Public()` 을 함께
 * 붙여야 하고, 그 조합은 *"누구나 아무 `userId` 로 부를 수 있다"* 는 뜻이다 — 그 라우트가
 * 개인 정보를 한 조각도 돌려주지 않는지 확인하고 붙인다.
 *
 * 🔴 **형식 검사(400)도 함께 사라진다.** 가드가 `userId` 정규식을 보던 자리를 건너뛰므로,
 * 이 데코레이터를 붙인 라우트는 `userId` 를 스스로 검증해야 한다.
 */
export const AllowOtherUsers = () => SetMetadata(ALLOW_OTHER_USERS_KEY, true);
