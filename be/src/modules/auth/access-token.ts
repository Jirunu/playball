/**
 * 액세스 토큰의 **모양을 정하는 단 하나의 파일** (S15P21A503-170).
 *
 * 서명·검증 자체는 `@nestjs/jwt` 의 `JwtService` 가 한다. 여기 있는 것은 그 토큰에
 * *무엇이 들어가는가* 뿐이다.
 *
 * ## 왜 타입을 따로 뽑았나
 *
 * JWT 페이로드는 결국 그냥 JSON 이다. 발급하는 쪽(이 티켓)과 읽는 쪽(인증 가드,
 * S15P21A503-171)이 키 이름을 각자 문자열로 적으면 **한쪽 오타가 컴파일을 통과한다.**
 *
 * ```ts
 * // 발급
 * jwt.sign({ sub: userId, tokenVersion: user.tokenVersion })
 * // 검증 — 몇 주 뒤, 다른 사람이
 * if (claims.tokenVer !== user.tokenVersion) ...   // undefined !== 0 → 전부 거부
 * ```
 *
 * 타입 에러가 나지 않고, 양쪽 테스트도 각자 통과하고, **실제 요청에서만 조용히 깨진다.**
 * 이름의 정의를 한 곳에 두면 그 순간 컴파일이 막는다.
 *
 * 168·169 가 `buildChallengeMessage` 를 공유한 것과 같은 이유다 — 문자열이 한 글자만
 * 달라도 조용히 어긋나는 자리는 정의가 하나여야 한다.
 */

/**
 * 만료. **환경변수로 빼지 않는다** — 환경마다 다를 값이 아니고, `.env` 를 늘리면
 * 팀원 전원이 자기 파일을 고쳐야 한다. 운영에서 짧게 잡을 필요가 생기면 그때 뺀다.
 *
 * 7일인 근거는 프론트에 있다. 리프레시 토큰을 두지 않기로 해서 이 토큰 하나로 버텨야 하고,
 * S15P21A503-127 이 그 전제로 localStorage 보관을 정했다.
 */
export const ACCESS_TOKEN_TTL = '7d';

/**
 * 토큰에 싣는 것.
 *
 * `exp` 는 여기 없다 — `JwtService` 가 `signOptions.expiresIn` 으로 직접 넣고 검증 때도
 * 직접 본다. 우리가 손댈 필드가 아니다.
 *
 * **닉네임·지갑 주소·역할은 담지 않는다.** 171 의 인증 컨텍스트가 그 넷을 요구하지만,
 * 토큰에 박으면 닉네임을 바꿔도 만료까지 옛 값이 따라다닌다. 어차피 `tokenVersion` 대조
 * 때문에 가드가 요청마다 유저 행을 읽으므로, 같은 조회에서 최신값을 가져오는 편이
 * 정확하고 비용도 같다.
 */
export type AccessTokenClaims = {
  /** `users.id`. **문자열이다** — BIGINT 라 JSON number 로 담으면 정밀도를 잃는다. */
  sub: string;
  /** 발급 시점의 `users.tokenVersion`. 로그아웃이 올린 값과 다르면 가드가 거부한다. */
  tokenVersion: number;
};

/**
 * 검증을 통과한 페이로드가 우리가 아는 모양인지 본다.
 *
 * 서명이 맞았다는 것은 "우리가 발급했다" 까지만 알려 준다. **클레임 구성이 바뀐 뒤에도
 * 옛 토큰은 만료(7일)까지 살아 있다.** 그런 토큰에서 `tokenVersion` 은 `undefined` 이고,
 * 타입 단언으로 넘기면 `undefined !== 0` 이 되어 판정이 조용히 뒤집힌다.
 *
 * 모양이 다르면 `null` 이다. 부르는 쪽이 "인증되지 않음" 으로 처리한다.
 */
export function parseAccessTokenClaims(
  payload: unknown,
): AccessTokenClaims | null {
  if (typeof payload !== 'object' || payload === null) return null;

  const { sub, tokenVersion } = payload as Record<string, unknown>;

  // `users.id` 는 BIGINT 라 항상 숫자 문자열이다. 여기서 잠가 두면 부르는 쪽이
  // BigInt(sub) 를 안심하고 쓸 수 있다 — 아니면 그 자리에서 던져 500 이 된다.
  if (typeof sub !== 'string' || !/^\d+$/.test(sub)) return null;
  if (typeof tokenVersion !== 'number' || !Number.isInteger(tokenVersion)) {
    return null;
  }

  return { sub, tokenVersion };
}
