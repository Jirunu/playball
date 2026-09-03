import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { verifyMessage } from 'ethers';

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
 * ## 검증도 이 파일에 있다 — {@link verifyWalletChallenge} (S15P21A503-169)
 *
 * 발급과 검증을 한 파일에 마주 보게 둔다. 논스 형식(`NONCE_SEPARATOR`)과 문구 조립을
 * 아는 곳이 하나여야 하기 때문이다. **서명 검증은 바이트가 하나만 달라도 실패하므로
 * 구현이 두 벌이면 반드시 어긋난다.**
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

/** 한국은 서머타임이 없어 오프셋이 영구히 +09:00 이다. */
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

/**
 * 만료 시각을 `2026-01-01 09:05 (KST)` 로 적는다 (S15P21A503-239).
 *
 * ## `Intl` 도 `toLocaleString` 도 쓰지 않는다
 *
 * 이 문자열은 화면 표시물이 아니라 **서명 대상 바이트**다. 발급한 프로세스와 검증하는
 * 프로세스가 **바이트 단위로 같은 문자열**을 만들어야 하고, 하나만 달라도 정상 서명이
 * 거부된다.
 *
 * - `toLocaleString()` 은 실행 환경의 기본 로케일·`TZ` 를 따라간다. 내 PC 와 CI 컨테이너가
 *   다른 문자열을 만든다.
 * - `Intl.DateTimeFormat` 은 로케일·시간대를 고정할 수 있지만, 실제로 뱉는 글자는 Node 에
 *   번들된 **ICU 데이터**가 정한다. ICU 72 가 AM/PM 앞 공백을 U+0020 에서 U+202F 로 바꾼
 *   전례가 있다 — 눈으로 같고 바이트가 다르다. 인스턴스가 둘이 되는 순간 간헐적 가입 실패다.
 *
 * 그래서 9시간을 더한 뒤 `toISOString()` 으로 읽는다. 명세가 글자를 못박은 함수라
 * 로케일·`TZ`·ICU 가 개입할 자리가 없다.
 *
 * 초는 버린다. 발급·검증이 같은 `exp` 로 같은 함수를 부르므로 잘려도 양쪽이 일치하고,
 * 만료 판정은 표기가 아니라 논스 안의 `exp` 로 한다.
 */
function formatKstExpiry(expiresAt: Date): string {
  // 9시간 민 시각을 UTC 로 읽으면 그 자체가 KST 벽시계다.
  const shifted = new Date(expiresAt.getTime() + KST_OFFSET_MS);
  return `${shifted.toISOString().slice(0, 16).replace('T', ' ')} (KST)`;
}

/**
 * 지갑에 서명을 요청할 문구를 만든다.
 *
 * **이 문자열이 MetaMask 창에 그대로 뜬다.** 유저가 무엇에 동의하는지 읽고 누르는 화면이라
 * 만료 시각까지 KST 로 보여준다 (S15P21A503-239).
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
    `만료: ${formatKstExpiry(expiresAt)}`,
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

/**
 * 검증 결과. 실패는 **프론트가 기다리는 두 코드** 중 하나로 갈린다
 * (`fe/src/features/auth/model/types.ts` 의 `AUTH_ERROR_CODES`).
 *
 * 왜 불리언이 아니라 사유를 돌려주나 — 호출하는 쪽이 화면에 다른 안내를 띄워야 한다.
 * "서명을 다시 해 주세요" 와 "논스가 만료됐으니 처음부터" 는 유저가 할 일이 다르다.
 */
export type ChallengeVerdict =
  { ok: true } | { ok: false; reason: 'NONCE_EXPIRED' | 'SIGNATURE_INVALID' };

const EXPIRED: ChallengeVerdict = { ok: false, reason: 'NONCE_EXPIRED' };
const INVALID: ChallengeVerdict = { ok: false, reason: 'SIGNATURE_INVALID' };

/** 길이가 다르면 timingSafeEqual 이 던진다. 길이를 먼저 보고 같을 때만 비교한다. */
function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);

  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * 가입 요청에 실려 온 논스와 서명을 검증한다 (S15P21A503-169).
 *
 * `walletAddress` 는 **클라이언트가 주장한** 주소다. 이 함수가 하는 일은 결국
 * "그 주장이 맞는가" 를 판정하는 것이다.
 *
 * ## 순서에 이유가 있다
 *
 * ```
 * 1. 논스를 random·exp·mac 으로 쪼갠다        형식이 깨졌으면      → NONCE_EXPIRED
 * 2. exp 가 지났는지 본다                                        → NONCE_EXPIRED
 * 3. buildChallengeMessage 로 문구를 다시 만든다
 * 4. verifyMessage 로 서명자 주소를 복구한다   복구 실패          → SIGNATURE_INVALID
 * 5. 복구 주소 ≠ 주장 주소                                       → SIGNATURE_INVALID
 * 6. 복구한 주소로 mac 을 재계산해 대조        불일치            → NONCE_EXPIRED
 * ```
 *
 * **3번이 4번보다 앞인 것은 피할 수 없다.** `verifyMessage` 는 *문구 + 서명* 에서 주소를
 * 복구하므로 문구를 모르면 복구 자체가 불가능하다. 그래서 문구 조립에는 주장한 주소를 쓴다.
 *
 * **그래서 5번이 이 함수의 존재 이유다.** 5번을 빼면 "이 서명을 누가 만들었는가" 를 아무도
 * 묻지 않게 되고, 6번의 mac 대조도 클라이언트가 부른 값끼리 맞춰 보는 셈이 되어 무의미해진다.
 * 5번을 통과한 뒤의 복구 주소는 주장 주소와 같은 값이므로, 6번은 실질적으로
 * **서명에서 복구한 주소**에 대한 대조다.
 *
 * ## 1·2·6 이 한 코드로 뭉치는 이유
 *
 * 만료·형식 오류·위조·다른 주소에게 발급된 논스를 각각 다른 코드로 알려 주면
 * **공격자에게 어디까지 맞았는지 알려주는 셈**이다. 프론트도 이 코드에
 * *"논스가 만료되었거나 올바르지 않습니다"* 를 붙여 두었다.
 *
 * ## 막지 못하는 것 — 재사용
 *
 * 저장소가 없어 "이미 쓴 논스인가" 를 알 수 없다. 만료 전에 같은 논스로 두 번 가입을
 * 시도하면 둘 다 이 함수를 통과한다. 두 번째는 `users.walletAddress` UNIQUE 가 막는다.
 *
 * @param secret `WALLET_CHALLENGE_SECRET`. 발급 때와 같은 값이어야 한다
 * @param walletAddress 클라이언트가 주장한 주소. 대소문자는 상관없다
 * @param nonce 발급받은 논스를 그대로
 * @param signature `message` 에 대한 개인 서명 (`0x` + 130자)
 * @param now 테스트에서 시각을 고정하기 위한 주입점
 */
export function verifyWalletChallenge(
  secret: string,
  walletAddress: string,
  nonce: string,
  signature: string,
  now: Date = new Date(),
): ChallengeVerdict {
  const [random, rawExp, mac, extra] = nonce.split(NONCE_SEPARATOR);

  // 조각이 정확히 셋이어야 한다. extra 가 잡히면 구분자가 더 들어간 것이다.
  if (
    random === undefined ||
    rawExp === undefined ||
    mac === undefined ||
    extra !== undefined
  ) {
    return EXPIRED;
  }

  // Number('') 은 0 이고 Number('12abc') 는 NaN 이다. 둘 다 걸러야 한다.
  const exp = Number(rawExp);
  if (rawExp.length === 0 || !Number.isInteger(exp)) return EXPIRED;

  const expiresAt = new Date(exp * 1000);
  if (expiresAt.getTime() <= now.getTime()) return EXPIRED;

  // 발급 때 소문자로 만들었으므로 문구도 소문자 주소로 조립해야 같은 문자열이 된다.
  const claimed = walletAddress.toLowerCase();
  const message = buildChallengeMessage(claimed, nonce, expiresAt);

  let recovered: string;
  try {
    recovered = verifyMessage(message, signature).toLowerCase();
  } catch {
    // 서명이 hex 가 아니거나 길이가 틀리면 던진다. 형식 오류도 "서명이 틀렸다" 로 본다.
    return INVALID;
  }

  if (recovered !== claimed) return INVALID;

  return constantTimeEquals(
    computeChallengeMac(secret, recovered, exp, random),
    mac,
  )
    ? { ok: true }
    : EXPIRED;
}
