import {
  buildChallengeMessage,
  computeChallengeMac,
  issueWalletChallenge,
} from './wallet-challenge';

// 이 파일이 잠그는 것은 **169 가 다시 계산할 대상의 형식**이다.
// 형식이 조용히 바뀌면 깨지는 것은 169 의 테스트가 아니라 유저의 가입이다.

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

describe('buildChallengeMessage', () => {
  it('주소·논스·만료를 4줄로 담는다', () => {
    const { nonce, message, expiresAt } = issueWalletChallenge(
      SECRET,
      ADDRESS,
      NOW,
    );

    expect(message.split('\n')).toEqual([
      '예측 서비스 지갑 소유권 확인',
      `주소: ${ADDRESS}`,
      `논스: ${nonce}`,
      `만료: ${expiresAt}`,
    ]);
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
