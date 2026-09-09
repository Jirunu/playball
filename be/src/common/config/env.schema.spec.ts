import { envSchema } from './env.schema';

/**
 * `.env` 교차 검증 (S15P21A503-257).
 *
 * ## 왜 이 파일이 필요한가
 *
 * `.env` 검증은 **틀렸을 때 조용히 오작동하는 종류**다. 부팅은 되고 테스트도 통과하는데
 * 운영에서 불변식만 사라진다. 그래서 착수 전에 `refine` 7개를 하나씩 지우고 `be` 유닛
 * 230건을 돌려 봤다.
 *
 * ```
 * rpc → CHAIN_RPC_URL 필수              0건 실패
 * rpc → 두 주소 필수                     1건 실패   (admin-tx.module.spec 이 간접 커버)
 * rpc → CHAIN_ADMIN_PRIVATE_KEY 필수    1건 실패   (같음)
 * rpc → CHAIN_RELAYER_PRIVATE_KEY 필수   0건 실패
 * 두 주소가 서로 달라야 함                0건 실패   ← 정합성 불변식
 * 관리자키 != 릴레이어키                  0건 실패   ← 보안 불변식
 * 챌린지시크릿 != JWT시크릿               0건 실패   ← 보안 불변식
 * ```
 *
 * **간접 커버되던 둘도 여기서 직접 본다.** `admin-tx.module.spec.ts` 의 "부팅이 실패한다"
 * 테스트가 실제로는 refine 메시지를 단정하고 있어서 잡혔던 것인데, 그 파일이 모듈 배선을
 * 바꾸면 커버가 사라진다.
 */

// hardhat 로컬 노드의 0번·1번 계정. 공개된 테스트 키라 커밋해도 무해하다 —
// 절대 테스트넷·운영에 재사용하지 않는다. admin-tx.module.spec.ts 와 같은 값을 쓴다.
const KEY_A =
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const KEY_B =
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';

const ADDRESS_A = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const ADDRESS_B = '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512';

/** 어댑터와 무관하게 항상 필수인 값. 값이 늘면 여기도 늘어난다. */
const BASE = {
  DATABASE_URL: 'postgresql://test:test@localhost:5443/app_test',
  AI_ADAPTER: 'fallback',
  CLOSE_MARGIN_SECONDS: '15',
  CHARGE_REMINT_AFTER_MINUTES: '30',
  WALLET_CHALLENGE_SECRET: 'test-only-wallet-challenge-secret-not-a-real-value',
  JWT_SECRET: 'test-only-jwt-secret-not-a-real-value-do-not-reuse',
};

const MOCK = { ...BASE, CHAIN_ADAPTER: 'mock' };

/** rpc 가 요구하는 것 전부. 여기서 하나씩 빼서 실패를 확인한다. */
const RPC = {
  ...BASE,
  CHAIN_ADAPTER: 'rpc',
  CHAIN_RPC_URL: 'http://127.0.0.1:8545',
  CHAIN_MARKET_ADDRESS: ADDRESS_A,
  CHAIN_POINT_TOKEN_ADDRESS: ADDRESS_B,
  CHAIN_ADMIN_PRIVATE_KEY: KEY_A,
  CHAIN_RELAYER_PRIVATE_KEY: KEY_B,
};

/** 키 하나를 빼고 나머지를 그대로 넘긴다 — 그 하나가 원인임을 분명히 한다. */
function without(env: Record<string, string>, key: string) {
  const rest = { ...env };
  delete rest[key];
  return rest;
}

describe('envSchema', () => {
  describe('mock — 커밋되는 .env.test 가 이 경로다', () => {
    it('비밀값과 체인 값 없이도 통과한다', () => {
      expect(() => envSchema.parse(MOCK)).not.toThrow();
    });

    it('기본값이 채워진다', () => {
      const env = envSchema.parse(MOCK);

      expect(env).toMatchObject({
        NODE_ENV: 'development',
        PORT: 3000,
        CHAIN_ID: 31337,
        // 이 셋이 인덱서의 동작을 좌우한다. 기본값이 바뀌면 여기서 드러난다.
        CHAIN_CONFIRMATIONS: 5,
        INDEXER_POLL_MS: 3000,
        INDEXER_BATCH_BLOCKS: 500,
      });
    });
  });

  describe('rpc 조건부 필수', () => {
    it('값이 다 있으면 통과한다', () => {
      expect(() => envSchema.parse(RPC)).not.toThrow();
    });

    // 각 메시지가 "무엇이 빠졌는지" 를 가리켜야 한다. 뭉뚱그리면 원인을 못 찾는다.
    it.each([
      ['CHAIN_RPC_URL', /CHAIN_RPC_URL/],
      ['CHAIN_ADMIN_PRIVATE_KEY', /CHAIN_ADMIN_PRIVATE_KEY/],
      ['CHAIN_RELAYER_PRIVATE_KEY', /CHAIN_RELAYER_PRIVATE_KEY/],
    ])('%s 가 없으면 거부한다', (key, pattern) => {
      expect(() => envSchema.parse(without(RPC, key))).toThrow(pattern);
    });

    /**
     * 주소 둘은 함께 요구한다. 하나만 있으면 그쪽 로그만 들어와 **반쪽짜리 화면**이 된다
     * (S15P21A503-157 이 커서를 주소마다 나눴다).
     */
    it.each([['CHAIN_MARKET_ADDRESS'], ['CHAIN_POINT_TOKEN_ADDRESS']])(
      '%s 만 빠져도 거부한다',
      (key) => {
        expect(() => envSchema.parse(without(RPC, key))).toThrow(
          /CHAIN_MARKET_ADDRESS와 CHAIN_POINT_TOKEN_ADDRESS/,
        );
      },
    );

    it('mock 이면 체인 값이 없어도 요구하지 않는다', () => {
      expect(() => envSchema.parse(MOCK)).not.toThrow();
    });
  });

  /**
   * **이 블록이 이 파일의 핵심이다.** 셋 다 지워도 기존 230건이 전부 통과했다.
   */
  describe('서로 달라야 하는 것', () => {
    it('두 주소가 같으면 거부한다 — 커서 두 행이 서로를 덮어쓴다', () => {
      expect(() =>
        envSchema.parse({ ...RPC, CHAIN_POINT_TOKEN_ADDRESS: ADDRESS_A }),
      ).toThrow(/서로 달라야 합니다/);
    });

    /**
     * 체크섬 표기로 우회할 수 없어야 한다. refine 이 `toLowerCase()` 로 비교하는 이유가
     * 이것이다 — 같은 주소를 대소문자만 바꿔 넣으면 검증을 통과하는데 **커서 id 는
     * 소문자로 정규화되어 여전히 충돌한다**(`indexer.service.ts` 의 `cursorKey`).
     */
    it('두 주소가 대소문자만 다르면 거부한다', () => {
      expect(() =>
        envSchema.parse({
          ...RPC,
          CHAIN_POINT_TOKEN_ADDRESS: ADDRESS_A.toLowerCase(),
        }),
      ).toThrow(/서로 달라야 합니다/);
    });

    it('관리자키와 릴레이어키가 같으면 거부한다', () => {
      expect(() =>
        envSchema.parse({ ...RPC, CHAIN_RELAYER_PRIVATE_KEY: KEY_A }),
      ).toThrow(
        /CHAIN_ADMIN_PRIVATE_KEY와 CHAIN_RELAYER_PRIVATE_KEY는 서로 달라야 합니다/,
      );
    });

    it('두 키가 대소문자만 다르면 거부한다', () => {
      expect(() =>
        envSchema.parse({
          ...RPC,
          CHAIN_RELAYER_PRIVATE_KEY: KEY_A.toUpperCase().replace('0X', '0x'),
        }),
      ).toThrow(/CHAIN_ADMIN_PRIVATE_KEY와 CHAIN_RELAYER_PRIVATE_KEY/);
    });

    it('챌린지 시크릿과 JWT 시크릿이 같으면 거부한다', () => {
      expect(() =>
        envSchema.parse({
          ...BASE,
          CHAIN_ADAPTER: 'mock',
          JWT_SECRET: BASE.WALLET_CHALLENGE_SECRET,
        }),
      ).toThrow(/WALLET_CHALLENGE_SECRET과 JWT_SECRET은 서로 달라야 합니다/);
    });

    // 시크릿 규칙은 어댑터와 무관하다. mock 에서도 걸려야 한다 —
    // 위 테스트가 mock 으로 확인하므로 rpc 쪽도 함께 본다.
    it('시크릿 규칙은 rpc 에서도 적용된다', () => {
      expect(() =>
        envSchema.parse({ ...RPC, JWT_SECRET: RPC.WALLET_CHALLENGE_SECRET }),
      ).toThrow(/WALLET_CHALLENGE_SECRET과 JWT_SECRET/);
    });
  });

  describe('값의 모양', () => {
    it.each([
      ['CHAIN_MARKET_ADDRESS', '0xdeadbeef'],
      ['CHAIN_POINT_TOKEN_ADDRESS', 'not-an-address'],
    ])('%s 가 주소 모양이 아니면 거부한다', (key, bad) => {
      expect(() => envSchema.parse({ ...RPC, [key]: bad })).toThrow(
        /주소는 0x \+ 40자 hex/,
      );
    });

    it.each([
      ['CHAIN_ADMIN_PRIVATE_KEY', '0xdeadbeef'],
      ['CHAIN_RELAYER_PRIVATE_KEY', KEY_A.slice(0, 40)],
    ])('%s 가 개인키 모양이 아니면 거부한다', (key, bad) => {
      expect(() => envSchema.parse({ ...RPC, [key]: bad })).toThrow(
        /개인키는 0x \+ 64자 hex/,
      );
    });

    it.each([['WALLET_CHALLENGE_SECRET'], ['JWT_SECRET']])(
      '%s 가 32자 미만이면 거부한다',
      (key) => {
        expect(() => envSchema.parse({ ...MOCK, [key]: 'too-short' })).toThrow(
          /시크릿은 32자 이상/,
        );
      },
    );
  });

  /**
   * `CLOSE_MARGIN_SECONDS` 는 **의도적으로 기본값이 없다.** 환경마다 맞는 값이 다르고
   * (로컬 15초 / Sepolia 60초) 틀려도 아무 에러 없이 조용히 오작동한다. 한 번은 의식적으로
   * 정하게 하려고 필수로 뒀다 — 그 결정이 실수로 뒤집히지 않게 잠근다.
   */
  describe('CLOSE_MARGIN_SECONDS — 기본값을 두지 않은 결정', () => {
    it('없으면 거부하고, 무엇을 넣어야 하는지 알려준다', () => {
      expect(() =>
        envSchema.parse(without(MOCK, 'CLOSE_MARGIN_SECONDS')),
      ).toThrow(/CLOSE_MARGIN_SECONDS 는 필수입니다/);
    });

    it('음수는 거부한다', () => {
      expect(() =>
        envSchema.parse({ ...MOCK, CLOSE_MARGIN_SECONDS: '-1' }),
      ).toThrow();
    });

    it('0 은 허용한다 — 여유 없이 마감하는 설정이 유효하다', () => {
      expect(
        envSchema.parse({ ...MOCK, CLOSE_MARGIN_SECONDS: '0' }),
      ).toMatchObject({ CLOSE_MARGIN_SECONDS: 0 });
    });
  });

  /**
   * `CHARGE_REMINT_AFTER_MINUTES` 도 같은 이유로 기본값이 없다. 짧으면 아직 채굴 중인
   * 트랜잭션을 재전송해 **이중 지급**이 나고, 길면 사용자가 그만큼 포인트 없이 기다린다.
   * 기본값이 생기면 그 판단이 조용히 넘어가므로 여기서 잠근다.
   */
  describe('CHARGE_REMINT_AFTER_MINUTES — 기본값을 두지 않은 결정', () => {
    it('없으면 거부하고, 무엇을 넣어야 하는지 알려준다', () => {
      expect(() =>
        envSchema.parse(without(MOCK, 'CHARGE_REMINT_AFTER_MINUTES')),
      ).toThrow(/CHARGE_REMINT_AFTER_MINUTES 는 필수입니다/);
    });

    // 0 이면 임계값이 사라져 방금 실패한 줄까지 즉시 재전송한다 — 이 티켓이 막으려는 것이다.
    it.each([['0'], ['-1'], ['1.5']])('%s 는 거부한다', (bad) => {
      expect(() =>
        envSchema.parse({ ...MOCK, CHARGE_REMINT_AFTER_MINUTES: bad }),
      ).toThrow();
    });

    it('분 단위 정수로 강제 변환한다', () => {
      expect(
        envSchema.parse({ ...MOCK, CHARGE_REMINT_AFTER_MINUTES: '30' }),
      ).toMatchObject({ CHARGE_REMINT_AFTER_MINUTES: 30 });
    });
  });

  // S15P21A503-357: 이 주기가 선지급과 민팅 전송 사이의 지연이다 — 전송이 요청 경로에서
  // 워커로 옮겨졌으므로 첫 전송도 이 폴링을 기다린다.
  describe('CHARGE_MINT_POLL_MS', () => {
    it('생략하면 3초다', () => {
      expect(envSchema.parse(MOCK)).toMatchObject({
        CHARGE_MINT_POLL_MS: 3000,
      });
    });

    // 1초 미만이면 한 틱이 끝나기 전에 다음 틱이 밀려든다.
    it('1000 미만은 거부한다', () => {
      expect(() =>
        envSchema.parse({ ...MOCK, CHARGE_MINT_POLL_MS: '999' }),
      ).toThrow();
    });
  });
});
