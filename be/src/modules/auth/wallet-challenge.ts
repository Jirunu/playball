import { createHmac, randomBytes } from 'node:crypto';

/**
 * 지갑 소유권 챌린지 — **저장소 없는(stateless) 논스**.
 *
 * 가입 시 유저가 "이 지갑은 내 것" 이라고 주장한다. 그 말을 믿으려면 그 주소의 개인키로만
 * 만들 수 있는 서명을 받아야 하고, 서명 대상 문구는 **서버가 정해서** 내려줘야 한다.
 * 아무 문구나 받으면 다른 곳에서 만들어진 서명을 주워다 재사용할 수 있다.
 *
 * 보통은 발급한 논스를 DB·Redis 에 넣고 검증 때 조회한다. 여기는 **저장소를 쓰지 않는다**
 * (S15P21A503-168). 그래서 "이건 내가 발급한 게 맞다" 를 증명할 근거를 논스 자신이 들고
 * 다녀야 하고, 그 근거가 HMAC 이다.
 *
 * ```
 * nonce = <random>.<exp>.<mac>
 *
 *   random  발급마다 다른 값
 *   exp     만료 시각 (Unix epoch 초)
 *   mac     HMAC-SHA256(WALLET_CHALLENGE_SECRET, `주소|exp|random`)
 * ```
 *
 * **주소를 재료에 넣는 것이 핵심이다.** 넣지 않으면 A 에게 발급한 논스를 B 가 그대로 쓴다.
 * **만료를 넣는 것도 마찬가지다** — 저장소가 없으니 서버가 기억할 수 없고, `exp` 만
 * 바꿔치기하면 `mac` 이 맞지 않는다.
 *
 * ## 검증하는 쪽(S15P21A503-169)이 할 일
 *
 * 1. `nonce` 를 `.` 으로 쪼개 `random`·`exp`·`mac` 을 얻는다
 * 2. **서명에서 복구한 주소**로 {@link computeChallengeMac} 을 다시 계산해 `mac` 과 대조한다
 *    (클라이언트가 주장한 주소가 아니다 — 그래야 "서명한 사람 = 논스를 받은 사람" 이 증명된다)
 * 3. `exp` 가 지났는지 본다
 * 4. {@link buildChallengeMessage} 로 문구를 **똑같이 다시 만들어** 서명을 검증한다
 *
 * 4번 때문에 문구 조립을 여기 한 곳에만 둔다. 서명 검증은 바이트가 하나만 달라도 실패하므로
 * 구현이 두 벌이면 반드시 어긋난다.
 *
 * ## 감수하는 한계 — 일회용을 강제하지 못한다
 *
 * "이미 쓴 논스인가" 는 저장소가 있어야 안다. 만료 전에 같은 논스로 두 번 시도하는 것을
 * 막지 못한다. 다만 가입은 `users.walletAddress` 가 UNIQUE 라 두 번째가 DB 제약에 걸린다.
 * 프론트도 이 성질을 알고 있다(`fe/src/features/auth/model/types.ts`).
 *
 * ## ⚠️ `@app/shared` 의 `issueNonce()` 와 다른 물건이다
 *
 * 그쪽은 응모·수령의 **EIP-712 온체인 비트맵 논스**이고 컨트랙트가 `isNonceUsed` 로 검증한다.
 * 용도·검증 주체·수명이 전부 다르다. 재사용하지 않는다.
 */

/** 챌린지 유효 기간. 프론트가 5분으로 문서화해 두었다(`types.ts`). */
const TTL_SECONDS = 300;

/** 논스 조각 구분자. base64url 알파벳에 없는 문자여야 쪼갤 때 모호해지지 않는다. */
const NONCE_SEPARATOR = '.';

export type WalletChallenge = {
  /** `<random>.<exp>.<mac>`. 그대로 돌려받아 검증한다. */
  nonce: string;
  /** 지갑에 서명을 요청할 문구. 서버가 완성한다 — 프론트가 조립하지 않는다. */
  message: string;
  /** ISO 8601. 논스 안의 `exp` 와 같은 시각이다. */
  expiresAt: string;
};

/**
 * 논스의 위조 방지 태그를 계산한다.
 *
 * 발급과 검증이 **같은 함수**를 써야 한다. 169 가 이것을 그대로 import 한다.
 *
 * @param secret `WALLET_CHALLENGE_SECRET`
 * @param walletAddress **소문자** 주소. 대소문자가 섞이면 같은 주소인데 태그가 달라진다
 * @param exp 만료 시각 (Unix epoch 초)
 * @param random 발급 때 뽑은 무작위 조각
 */
export function computeChallengeMac(
  secret: string,
  walletAddress: string,
  exp: number,
  random: string,
): string {
  return createHmac('sha256', secret)
    .update(`${walletAddress}|${exp}|${random}`)
    .digest('base64url');
}

/**
 * 지갑에 서명을 요청할 문구를 만든다.
 *
 * **이 문자열이 MetaMask 창에 그대로 뜬다.** 유저가 무엇에 동의하는지 읽고 누르는 화면이라
 * 만료 시각까지 보여준다.
 *
 * 169 가 서명을 검증할 때 이 함수를 **그대로** 불러 같은 문자열을 다시 만든다.
 * 한 글자라도 다르면 서명 검증이 실패한다.
 *
 * @param walletAddress **소문자** 주소
 * @param nonce {@link issueWalletChallenge} 가 발급한 논스
 * @param expiresAt 논스 안의 `exp` 로 만든 시각 (`new Date(exp * 1000)`)
 */
export function buildChallengeMessage(
  walletAddress: string,
  nonce: string,
  expiresAt: Date,
): string {
  return [
    '예측 서비스 지갑 소유권 확인',
    `주소: ${walletAddress}`,
    `논스: ${nonce}`,
    `만료: ${expiresAt.toISOString()}`,
  ].join('\n');
}

/**
 * 챌린지를 발급한다. 저장하는 것은 아무것도 없다.
 *
 * @param secret `WALLET_CHALLENGE_SECRET`
 * @param walletAddress 대소문자가 섞여 있어도 된다 — 여기서 소문자로 맞춘다
 * @param now 테스트에서 시각을 고정하기 위한 주입점
 */
export function issueWalletChallenge(
  secret: string,
  walletAddress: string,
  now: Date = new Date(),
): WalletChallenge {
  // 이더리움 주소의 EIP-55 대소문자는 체크섬일 뿐 주소의 정체성이 아니다. 169 가 서명에서
  // 복구하는 주소는 체크섬 표기라, 양쪽을 소문자로 맞춰야 대조가 성립한다.
  const address = walletAddress.toLowerCase();

  // **초로 먼저 내림한 뒤 Date 를 만든다.** 반대로 하면 expiresAt 에 밀리초가 남아,
  // 169 가 exp 로 복원한 시각(밀리초 0)과 문구가 어긋나 서명 검증이 실패한다.
  const exp = Math.floor(now.getTime() / 1000) + TTL_SECONDS;
  const expiresAt = new Date(exp * 1000);

  const random = randomBytes(16).toString('base64url');
  const mac = computeChallengeMac(secret, address, exp, random);
  const nonce = [random, exp, mac].join(NONCE_SEPARATOR);

  return {
    nonce,
    message: buildChallengeMessage(address, nonce, expiresAt),
    expiresAt: expiresAt.toISOString(),
  };
}
