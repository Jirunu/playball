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
  // 🔴 S15P21A503-761 부터 rpc 모드의 필수 값이다. 없으면 env 검증에서 막힌다.
  CHAIN_PLAYER_CARD_ADDRESS: '0x0000000000000000000000000000000000000761',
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

    /**
     * 🔴 **이 기본값이 곧 동작이다.**
     *
     * 운영 env 에 키를 넣지 않은 환경 — 즉 기본값으로 도는 모든 환경 — 의 이미지 주소가
     * 이 값이다. 바뀌면 **조용히** 달라지므로 숫자가 아니라 **문자열 자체가 계약**이다.
     * `nft-images.controller.ts` 의 리다이렉트 대상이 여기다.
     *
     * ## 값이 왜 전용 게이트웨이인가 (S15P21A503-912)
     *
     * S15P21A503-854 는 통제권만 화면에서 서버로 옮기고 동작은 그대로 두려고 공용
     * `gateway.pinata.cloud` 를 기본값으로 뒀다. 그 공용 게이트웨이가 **첫 바이트까지
     * 3.4~7.0초**였다 — HEAD 요청도 5.6초였고 CDN 이 `CF-Cache-Status: HIT` 를 주면서도
     * 그랬다. 전용으로 바꾸니 **0.48초**다.
     *
     * 전용이라야 `?img-width=` 축소가 동작하는 것도 크다 — 공용은 파라미터를 무시하고
     * 원본(949KB)을 그대로 준다.
     *
     * ⚠️ 이 값은 **공개 호스트명이지 비밀값이 아니다.** 브라우저가 그대로 물고 가는 주소다.
     */
    it('IPFS 게이트웨이 기본값이 전용 게이트웨이다', () => {
      expect(envSchema.parse(MOCK).IPFS_GATEWAY_BASE_URL).toBe(
        'https://tomato-broad-finch-952.mypinata.cloud',
      );
    });

    it('IPFS 게이트웨이가 URL 이 아니면 거부한다', () => {
      expect(() =>
        envSchema.parse({
          ...MOCK,
          IPFS_GATEWAY_BASE_URL: 'gateway.pinata.cloud',
        }),
      ).toThrow();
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

    /**
     * 🔴 없으면 부팅은 되고 **NFT 전송 워커의 첫 틱에서야 터진다.** 그때는 이미 사용자가
     * 마일리지를 내고 이미지를 IPFS 에 올린 뒤다 — 부팅에서 막는 편이 훨씬 싸다.
     */
    it('CHAIN_PLAYER_CARD_ADDRESS 가 없으면 거부한다', () => {
      expect(() =>
        envSchema.parse(without(RPC, 'CHAIN_PLAYER_CARD_ADDRESS')),
      ).toThrow(/CHAIN_PLAYER_CARD_ADDRESS/);
    });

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

    /**
     * 🔴 겹치면 `mintFor` 가 엉뚱한 컨트랙트로 나가고, 사용자 서명의 EIP-712 도메인
     * `verifyingContract` 도 어긋나 **모든 서명이 거부된다.**
     */
    it.each([['CHAIN_MARKET_ADDRESS'], ['CHAIN_POINT_TOKEN_ADDRESS']])(
      'PlayerCard 주소가 %s 와 같으면 거부한다',
      (key) => {
        expect(() =>
          envSchema.parse({
            ...RPC,
            CHAIN_PLAYER_CARD_ADDRESS: (RPC as Record<string, string>)[key],
          }),
        ).toThrow(/CHAIN_PLAYER_CARD_ADDRESS/);
      },
    );

    it('PlayerCard 주소가 대소문자만 다른 경우도 거부한다', () => {
      expect(() =>
        envSchema.parse({
          ...RPC,
          CHAIN_PLAYER_CARD_ADDRESS: ADDRESS_A.toLowerCase(),
        }),
      ).toThrow(/CHAIN_PLAYER_CARD_ADDRESS/);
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
   * (로컬 15초 / Amoy 45초) 틀려도 아무 에러 없이 조용히 오작동한다. 한 번은 의식적으로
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

    it('0 은 이제 거부된다 — 단독으로는 유효하지만 교차 검증에 걸린다', () => {
      // S15P21A503-370 이 대소관계 refine 을 넣기 전까지 이 값은 통과했고,
      // 그때의 단정은 "여유 없이 마감하는 설정이 유효하다" 였다.
      //
      // 그 판단은 온체인 경로를 보지 않은 것이었다. 여유가 0 이면 화면 마감과
      // 온체인 마감이 같은 순간이고, 그 시점에 도는 강제 플러시(`drainClosedEventsBatches`)가
      // 만드는 트랜잭션은 **언제나 closesAt 이후 블록에 실린다.** 컨트랙트가 전부 거절한다.
      //
      // 필드 자체의 `min(0)` 은 그대로 두고 교차 검증이 막는다 — 값 하나만 보면
      // 0 이 틀렸다고 말할 수 없기 때문이다. 틀린 것은 조합이다.
      expect(() =>
        envSchema.parse({ ...MOCK, CLOSE_MARGIN_SECONDS: '0' }),
      ).toThrow(/보다 커야 합니다/);
    });
  });

  /**
   * 두 마진의 대소관계 (S15P21A503-370 §4 C2).
   *
   * 릴레이어 한 틱은 ① 만료 거절 → ② 화면 마감 전이 → ③ 강제 플러시 순서로 돈다.
   * `CLOSE_MARGIN_SECONDS ≤ RELAYER_EXPIRY_MARGIN_SECONDS` 이면 ③이 밀어낼 건을 ①이
   * 먼저 거절한다 — **마감 직전 베팅이 통째로 사라지는데 로그에는 "정상 만료" 로만 남는다.**
   *
   * 이 조합은 각 값을 따로 보면 전부 정상이라 부팅 시점 말고는 잡을 곳이 없다.
   */
  describe('두 마진의 대소관계 — CLOSE > EXPIRY', () => {
    /** 두 값을 함께 주는 조합. 기본값(10)에 가려지지 않게 명시한다. */
    const withMargins = (close: string, expiry: string) => ({
      ...MOCK,
      CLOSE_MARGIN_SECONDS: close,
      RELAYER_EXPIRY_MARGIN_SECONDS: expiry,
    });

    it('로컬 조합(15 / 10)을 통과시킨다', () => {
      expect(envSchema.parse(withMargins('15', '10'))).toMatchObject({
        CLOSE_MARGIN_SECONDS: 15,
        RELAYER_EXPIRY_MARGIN_SECONDS: 10,
      });
    });

    it('Amoy 조합(45 / 20)을 통과시킨다', () => {
      expect(envSchema.parse(withMargins('45', '20'))).toMatchObject({
        CLOSE_MARGIN_SECONDS: 45,
        RELAYER_EXPIRY_MARGIN_SECONDS: 20,
      });
    });

    it('1초 차이도 통과한다 — 하한은 등호 바로 위다', () => {
      expect(envSchema.parse(withMargins('21', '20'))).toMatchObject({
        CLOSE_MARGIN_SECONDS: 21,
      });
    });

    it('같으면 거부한다 — 경계에서 갈리는 방향이 정해지지 않는다', () => {
      expect(() => envSchema.parse(withMargins('20', '20'))).toThrow(
        /보다 커야 합니다/,
      );
    });

    it('뒤집히면 거부한다', () => {
      expect(() => envSchema.parse(withMargins('20', '45'))).toThrow(
        /보다 커야 합니다/,
      );
    });

    it('거부 메시지가 두 변수를 모두 이름으로 부른다 — 어느 쪽을 고칠지 보이게', () => {
      // 값을 메시지에 끼워 넣지 않는다. 이 파일의 다른 refine 7개가 전부 정적
      // 메시지이고, zod 4 에서 값 보간을 하려면 error 맵 함수를 써야 해서
      // 한 곳만 형태가 달라진다. 운영자는 자기 `.env` 를 볼 수 있다.
      expect(() => envSchema.parse(withMargins('20', '45'))).toThrow(
        /CLOSE_MARGIN_SECONDS 는 RELAYER_EXPIRY_MARGIN_SECONDS 보다 커야 합니다/,
      );
    });

    it('기본값(10)에도 적용된다 — EXPIRY 를 생략해도 교차 검증이 돈다', () => {
      expect(() =>
        envSchema.parse({ ...MOCK, CLOSE_MARGIN_SECONDS: '5' }),
      ).toThrow(/보다 커야 합니다/);
    });
  });

  /**
   * 퍼블릭 체인 + 인덱서 시작 블록 (S15P21A503-454).
   *
   * `INDEXER_START_BLOCK=1` 은 필드 하나만 보면 정상이다 — 로컬 hardhat 의 올바른 값이다.
   * **틀린 것은 조합**이라 값 단위 검증으로는 잡을 수 없고, 틀렸을 때 나는 소리도 없다.
   * 인덱서가 9만 틱을 공회전하는 동안 서버는 정상으로 보인다.
   */
  describe('퍼블릭 체인의 INDEXER_START_BLOCK — CHAIN_ID 와의 조합', () => {
    /** Amoy(80002) + rpc 어댑터. 여기서 INDEXER_START_BLOCK 만 바꿔 가며 본다. */
    const amoy = (overrides: Record<string, string> = {}) => ({
      ...RPC,
      CHAIN_ID: '80002',
      ...overrides,
    });

    it('🔴 퍼블릭 체인인데 시작 블록을 안 주면 부팅을 막는다', () => {
      expect(() => envSchema.parse(amoy())).toThrow(
        /INDEXER_START_BLOCK 을 1 로 둘 수 없습니다/,
      );
    });

    it('1 을 명시해도 막는다 — 기본값이든 명시든 결과가 같다', () => {
      expect(() => envSchema.parse(amoy({ INDEXER_START_BLOCK: '1' }))).toThrow(
        /INDEXER_START_BLOCK 을 1 로 둘 수 없습니다/,
      );
    });

    it('무엇을 넣어야 하는지 메시지가 알려 준다', () => {
      // 부팅이 막히는 것만으로는 부족하다. 배포 블록을 어디서 찾는지 모르면
      // 다음 사람이 아무 숫자나 넣는다.
      //
      // 🔴 **디렉터리만 고정한다** (S15P21A503-793). 재배포로 산출물이 환경별로 갈라져
      // (`80002.dev.json` · `80002.prod.json`) 파일명 모양이 바뀌었다. 파일명까지 고정하면
      // 다음 분기 때 이 테스트가 또 깨지는데, 정작 지켜야 할 것은 **경로를 알려 준다**는
      // 사실이다.
      expect(() => envSchema.parse(amoy())).toThrow(/contracts\/deployments\//);
    });

    it('배포 블록을 주면 통과한다', () => {
      expect(
        envSchema.parse(amoy({ INDEXER_START_BLOCK: '47108374' })),
      ).toMatchObject({ CHAIN_ID: 80002, INDEXER_START_BLOCK: 47108374 });
    });

    it('로컬 체인(31337)은 시작 블록 1 로 그대로 통과한다', () => {
      // 이 검증이 로컬 개발을 건드리면 안 된다. 지금 쓰는 조합이 그대로 살아야 한다.
      expect(envSchema.parse(RPC)).toMatchObject({
        CHAIN_ID: 31337,
        INDEXER_START_BLOCK: 1,
      });
    });

    it('ganache(1337)도 로컬로 본다', () => {
      expect(envSchema.parse({ ...RPC, CHAIN_ID: '1337' })).toMatchObject({
        CHAIN_ID: 1337,
      });
    });

    it('mock 어댑터는 체인 ID 와 무관하게 통과한다', () => {
      // mock 은 체인을 읽지 않는다. 시작 블록이 무의미하므로 막을 이유가 없다.
      expect(envSchema.parse({ ...MOCK, CHAIN_ID: '80002' })).toMatchObject({
        CHAIN_ID: 80002,
      });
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
