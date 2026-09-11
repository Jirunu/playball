import { Wallet } from 'ethers';
import {
  buildChallengeMessage,
  computeChallengeMac,
  issueWalletChallenge,
  verifyWalletChallenge,
} from './wallet-challenge';

// 이 파일이 잠그는 것은 **발급 형식**과 **서명 왕복**이다.
// 형식이 조용히 바뀌면 깨지는 것은 테스트가 아니라 유저의 가입이다.
//
// 서명 검증은 바이트가 하나만 달라도 실패한다. 그래서 아래 verifyWalletChallenge 테스트는
// 실제 개인키로 진짜 서명을 만들어 왕복시킨다 — 목을 쓰면 확인하려는 것이 사라진다.

const SECRET = 'test-wallet-challenge-secret-at-least-32-chars';
const ADDRESS = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
/** 2026-01-01T00:00:00.000Z. 만료는 여기서 5분 뒤다. */
const NOW = new Date('2026-01-01T00:00:00.000Z');

/** 169 가 할 일 — 논스를 조각으로 되돌린다. */
function splitNonce(nonce: string) {
  const [random, exp, mac] = nonce.split('.');
  return { random, exp: Number(exp), mac };
}

describe('issueWalletChallenge', () => {
  it('논스가 <random>.<exp>.<mac> 세 조각이다', () => {
    const { nonce } = issueWalletChallenge(SECRET, ADDRESS, NOW);

    expect(nonce.split('.')).toHaveLength(3);
  });

  it('발급할 때마다 다른 논스가 나온다', () => {
    const nonces = new Set(
      Array.from(
        { length: 100 },
        () => issueWalletChallenge(SECRET, ADDRESS, NOW).nonce,
      ),
    );

    expect(nonces.size).toBe(100);
  });

  it('만료는 5분 뒤다', () => {
    const { expiresAt } = issueWalletChallenge(SECRET, ADDRESS, NOW);

    expect(new Date(expiresAt).getTime() - NOW.getTime()).toBe(300_000);
  });

  // exp 를 초로 내림하기 전에 Date 를 만들면 expiresAt 에 밀리초가 남는다.
  // 169 는 exp 에서 시각을 복원하므로(밀리초 0) 문구가 어긋나 서명 검증이 실패한다.
  it('expiresAt 이 논스 안의 exp 와 정확히 같은 시각이다 — 밀리초가 남지 않는다', () => {
    const withMillis = new Date('2026-01-01T00:00:00.777Z');
    const { nonce, expiresAt } = issueWalletChallenge(
      SECRET,
      ADDRESS,
      withMillis,
    );

    const { exp } = splitNonce(nonce);
    expect(new Date(exp * 1000).toISOString()).toBe(expiresAt);
  });
});

describe('발급한 논스를 169 가 검증할 수 있다', () => {
  it('같은 재료로 다시 계산하면 mac 이 일치한다', () => {
    const { nonce } = issueWalletChallenge(SECRET, ADDRESS, NOW);
    const { random, exp, mac } = splitNonce(nonce);

    expect(computeChallengeMac(SECRET, ADDRESS, exp, random)).toBe(mac);
  });

  // 이게 깨지면 A 에게 발급한 논스를 B 가 그대로 쓸 수 있다.
  it('다른 주소로 계산하면 mac 이 다르다', () => {
    const { nonce } = issueWalletChallenge(SECRET, ADDRESS, NOW);
    const { random, exp, mac } = splitNonce(nonce);
    const other = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';

    expect(computeChallengeMac(SECRET, other, exp, random)).not.toBe(mac);
  });

  // 이게 깨지면 만료를 미래로 바꿔치기해 논스를 무기한 쓸 수 있다.
  it('exp 를 바꾸면 mac 이 깨진다', () => {
    const { nonce } = issueWalletChallenge(SECRET, ADDRESS, NOW);
    const { random, exp, mac } = splitNonce(nonce);

    expect(computeChallengeMac(SECRET, ADDRESS, exp + 3600, random)).not.toBe(
      mac,
    );
  });

  it('시크릿이 다르면 mac 이 다르다', () => {
    const { nonce } = issueWalletChallenge(SECRET, ADDRESS, NOW);
    const { random, exp, mac } = splitNonce(nonce);

    const otherSecret = 'another-secret-at-least-32-characters';
    expect(computeChallengeMac(otherSecret, ADDRESS, exp, random)).not.toBe(
      mac,
    );
  });
});

describe('주소 정규화', () => {
  const CHECKSUMMED = '0xF39Fd6e51aad88F6F4ce6aB8827279cffFb92266';

  it('체크섬 표기로 발급해도 소문자 주소로 처리한다', () => {
    const { message } = issueWalletChallenge(SECRET, CHECKSUMMED, NOW);

    expect(message).toContain(ADDRESS);
    expect(message).not.toContain(CHECKSUMMED);
  });

  // 169 는 서명에서 체크섬 표기 주소를 복구한다. 양쪽을 소문자로 맞추지 않으면
  // 같은 주소인데 mac 이 달라져 정상 가입이 실패한다.
  it('대소문자가 달라도 같은 mac 이 나온다', () => {
    const { nonce } = issueWalletChallenge(SECRET, CHECKSUMMED, NOW);
    const { random, exp, mac } = splitNonce(nonce);

    expect(
      computeChallengeMac(SECRET, CHECKSUMMED.toLowerCase(), exp, random),
    ).toBe(mac);
  });
});

// 만료 줄의 기대값은 **손으로 박는다.** 응답 필드 expiresAt 을 보간하면 "함수가 만든 값과
// 함수가 만든 값이 같다" 는 동어반복이 되어, 형식이 조용히 바뀌어도 아무도 안 깨진다.
// 애초에 문구의 만료(KST)와 expiresAt(ISO)은 **서로 다른 문자열이다** (S15P21A503-239) —
// 전자는 서명 대상이고 후자는 화면 안내용이라 여기서 둘을 묶어 두면 안 된다.
//
// 서버 TZ 무관은 이 안에서 단언하지 않는다. Jest 는 프로세스 시작 시점의 TZ 로 고정되어
// 테스트에서 process.env.TZ 를 바꿔도 반영되지 않는다. 대신 이 파일 전체를 오프셋이 다른
// 시간대로 여러 번 돌려 확인한다 (계획서 §4-2).
//
//   TZ=UTC / TZ=EST5EDT / TZ=PST8PDT  pnpm --filter be exec jest src/modules/auth/wallet-challenge.spec.ts
//
// ⚠️ Windows 에서는 IANA 이름(`America/New_York`)을 주면 Node 가 조용히 무시하고 시스템
// 시간대를 쓴다. 위처럼 POSIX 형식을 써야 실제로 다른 시간대로 돌아간다.
describe('buildChallengeMessage', () => {
  it('주소·논스·만료를 4줄로 담는다', () => {
    const { nonce, message } = issueWalletChallenge(SECRET, ADDRESS, NOW);

    expect(message.split('\n')).toEqual([
      '예측 서비스 지갑 소유권 확인',
      `주소: ${ADDRESS}`,
      `논스: ${nonce}`,
      // NOW(2026-01-01T00:00:00Z) + TTL 5분 = 00:05Z → KST 09:05
      '만료: 2026-01-01 09:05 (KST)',
    ]);
  });

  // 9시간 시프트에서 유일하게 틀릴 수 있는 지점이다. UTC 로는 1일 22:05,
  // KST 로는 2일 07:05 라 날짜까지 넘어가야 한다.
  it('UTC 밤에 발급하면 KST 로 날짜가 넘어간다', () => {
    const { message } = issueWalletChallenge(
      SECRET,
      ADDRESS,
      new Date('2026-01-01T22:00:00.000Z'),
    );

    expect(message).toContain('만료: 2026-01-02 07:05 (KST)');
  });

  // 169 는 클라이언트가 보낸 주소·논스로 문구를 다시 만들어 서명을 검증한다.
  // 발급 때와 한 바이트라도 다르면 정상 서명이 거부된다.
  it('같은 입력이면 발급 때와 똑같은 문구가 나온다', () => {
    const { nonce, message } = issueWalletChallenge(SECRET, ADDRESS, NOW);
    const { exp } = splitNonce(nonce);

    expect(buildChallengeMessage(ADDRESS, nonce, new Date(exp * 1000))).toBe(
      message,
    );
  });
});

// ─────────────────────────────────────────────────────────────
// verifyWalletChallenge — S15P21A503-169
// ─────────────────────────────────────────────────────────────

/**
 * 가입 시 프론트가 하는 일을 그대로 한다 — 발급받은 문구에 개인키로 서명한다.
 * 이 왕복이 유닛에서 돌아가므로 실서버 없이도 서명 검증을 전부 확인할 수 있다.
 */
async function signChallenge(wallet: Wallet, message: string): Promise<string> {
  return wallet.signMessage(message);
}

/** hardhat 0번 계정. ADDRESS 와 같은 주소다. */
const WALLET = new Wallet(
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
);
/** hardhat 1번 계정. "남의 지갑" 역할이다. */
const OTHER_WALLET = new Wallet(
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d',
);

describe('verifyWalletChallenge', () => {
  it('WALLET 이 ADDRESS 의 개인키를 갖고 있다 — 아래 테스트들의 전제', () => {
    expect(WALLET.address.toLowerCase()).toBe(ADDRESS);
  });

  it('정상 서명은 통과한다', async () => {
    const { nonce, message } = issueWalletChallenge(SECRET, ADDRESS, NOW);
    const signature = await signChallenge(WALLET, message);

    expect(
      verifyWalletChallenge(SECRET, ADDRESS, nonce, signature, NOW),
    ).toEqual({ ok: true });
  });

  // 체크섬 표기로 가입 요청이 와도 발급 때와 같은 문구가 만들어져야 한다.
  it('주장 주소가 체크섬 표기여도 통과한다', async () => {
    const { nonce, message } = issueWalletChallenge(SECRET, ADDRESS, NOW);
    const signature = await signChallenge(WALLET, message);

    expect(
      verifyWalletChallenge(SECRET, WALLET.address, nonce, signature, NOW),
    ).toEqual({ ok: true });
  });

  // 이 테스트가 이 API 의 존재 이유다. 깨지면 아무나 남의 주소로 가입할 수 있다.
  it('다른 지갑이 서명하면 SIGNATURE_INVALID', async () => {
    const { nonce, message } = issueWalletChallenge(SECRET, ADDRESS, NOW);
    const signature = await signChallenge(OTHER_WALLET, message);

    expect(
      verifyWalletChallenge(SECRET, ADDRESS, nonce, signature, NOW),
    ).toEqual({ ok: false, reason: 'SIGNATURE_INVALID' });
  });

  it('다른 문구에 서명하면 SIGNATURE_INVALID', async () => {
    const { nonce } = issueWalletChallenge(SECRET, ADDRESS, NOW);
    const signature = await signChallenge(WALLET, '내가 마음대로 정한 문구');

    expect(
      verifyWalletChallenge(SECRET, ADDRESS, nonce, signature, NOW),
    ).toEqual({ ok: false, reason: 'SIGNATURE_INVALID' });
  });

  it('서명이 hex 형식이 아니면 SIGNATURE_INVALID', () => {
    const { nonce } = issueWalletChallenge(SECRET, ADDRESS, NOW);

    expect(
      verifyWalletChallenge(SECRET, ADDRESS, nonce, 'not-a-signature', NOW),
    ).toEqual({ ok: false, reason: 'SIGNATURE_INVALID' });
  });

  it('만료된 논스는 NONCE_EXPIRED', async () => {
    const { nonce, message } = issueWalletChallenge(SECRET, ADDRESS, NOW);
    const signature = await signChallenge(WALLET, message);

    const sixMinutesLater = new Date(NOW.getTime() + 6 * 60_000);
    expect(
      verifyWalletChallenge(SECRET, ADDRESS, nonce, signature, sixMinutesLater),
    ).toEqual({ ok: false, reason: 'NONCE_EXPIRED' });
  });

  // exp 만 미래로 바꾸면 mac 이 안 맞는다. 만료를 무기한 미룰 수 없다는 뜻이다.
  it('exp 를 미래로 위조하면 NONCE_EXPIRED', async () => {
    const { nonce } = issueWalletChallenge(SECRET, ADDRESS, NOW);
    const { random, exp, mac } = splitNonce(nonce);
    const forged = [random, exp + 3600, mac].join('.');

    // 위조한 논스로 문구를 만들어 정직하게 서명한다 — 서명은 맞고 mac 만 틀린 상황이다.
    const signature = await signChallenge(
      WALLET,
      buildChallengeMessage(ADDRESS, forged, new Date((exp + 3600) * 1000)),
    );

    expect(
      verifyWalletChallenge(SECRET, ADDRESS, forged, signature, NOW),
    ).toEqual({ ok: false, reason: 'NONCE_EXPIRED' });
  });

  it('다른 시크릿으로 만든 논스는 NONCE_EXPIRED', async () => {
    const otherSecret = 'another-secret-at-least-32-characters';
    const { nonce, message } = issueWalletChallenge(otherSecret, ADDRESS, NOW);
    const signature = await signChallenge(WALLET, message);

    expect(
      verifyWalletChallenge(SECRET, ADDRESS, nonce, signature, NOW),
    ).toEqual({ ok: false, reason: 'NONCE_EXPIRED' });
  });

  // A 에게 발급한 논스를 B 가 자기 서명과 함께 보내는 경우다.
  it('다른 주소에게 발급된 논스는 NONCE_EXPIRED', async () => {
    const other = OTHER_WALLET.address.toLowerCase();
    const { nonce } = issueWalletChallenge(SECRET, ADDRESS, NOW);
    const { exp } = splitNonce(nonce);

    const signature = await signChallenge(
      OTHER_WALLET,
      buildChallengeMessage(other, nonce, new Date(exp * 1000)),
    );

    expect(verifyWalletChallenge(SECRET, other, nonce, signature, NOW)).toEqual(
      { ok: false, reason: 'NONCE_EXPIRED' },
    );
  });

  it.each([
    ['조각이 둘', 'aaa.111'],
    ['조각이 넷', 'aaa.111.bbb.ccc'],
    ['빈 문자열', ''],
    ['exp 가 숫자가 아니다', 'aaa.notanumber.bbb'],
    ['exp 가 비어 있다', 'aaa..bbb'],

    // 🔴 S15P21A503-481 (감사 AUTH-01) — 여기서 500 이 났다.
    //
    // `Number.isInteger(1e20)` 은 **true** 라 정수 검사를 통과하고,
    // `new Date(1e20 * 1000).getTime()` 은 `NaN` 이다. `NaN <= now` 가 **false** 라
    // **만료 검사까지 빠져나간 뒤** 문구 조립의 `toISOString()` 이 `RangeError` 를 던졌다.
    //
    // 비인증 엔드포인트(`POST /auth/sign-up`)라 **누구나 서버 오류를 만들 수 있었다.**
    // 잘못된 입력은 400 이어야 한다 — 500 은 서버 잘못이라는 뜻이다.
    ['exp 가 Date 범위를 넘는다', 'aaa.1e20.bbb'],
    ['exp 가 음수로 범위를 넘는다', 'aaa.-1e20.bbb'],
    ['exp 가 지수 표기 정수', 'aaa.9e15.bbb'],
    ['exp 가 안전 정수를 넘는다', 'aaa.99999999999999999999.bbb'],
  ])('형식이 깨진 논스(%s)는 NONCE_EXPIRED', (_label, broken) => {
    expect(verifyWalletChallenge(SECRET, ADDRESS, broken, '0x00', NOW)).toEqual(
      {
        ok: false,
        reason: 'NONCE_EXPIRED',
      },
    );
  });

  it('🔴 어떤 exp 로도 던지지 않는다 (S15P21A503-481)', () => {
    // 판정 함수가 던지면 그 자리가 곧 500 이다. **모든 입력에 판정을 돌려준다.**
    const hostile = [
      '1e309', // Infinity 로 파싱된다
      '-1e309',
      '0x7fffffffffffffff', // Number() 가 16진수를 받는다
      '8640000000000', // Date 상한(8.64e15 ms)에 정확히 걸치는 초 값
      '8640000000001', // 그 한 칸 밖
      '-8640000000001',
    ];

    for (const rawExp of hostile) {
      expect(() =>
        verifyWalletChallenge(
          SECRET,
          ADDRESS,
          `aaa.${rawExp}.bbb`,
          '0x00',
          NOW,
        ),
      ).not.toThrow();
    }
  });
});
