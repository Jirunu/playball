import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  BET_EIP712_TYPES,
  CLAIM_EIP712_TYPES,
  EIP712_DOMAIN_NAME,
  EIP712_DOMAIN_VERSION,
  MINT_CARD_EIP712_TYPES,
  PLAYER_CARD_EIP712_DOMAIN_NAME,
  PLAYER_CARD_EIP712_DOMAIN_VERSION,
  WITHDRAW_EIP712_TYPES,
  buildEip712Domain,
  buildPlayerCardEip712Domain,
} from './eip712';

// 공용 거울 대조 — S15P21A503-558 (감사 XPT-01)
//
// **이 파일이 막는 사고.** EIP-712 서명이 성립하려면 도메인(name·version)과 타입 정의가
// 서명하는 쪽과 검증하는 쪽에서 글자 하나까지 같아야 한다. 어긋나면 typehash 가 달라지고
// **서명은 정상적으로 만들어지는데 컨트랙트만 거부한다** — 화면에는 "서명이 틀렸다" 만
// 보여 원인을 찾기 어렵다.
//
// 규약은 세 곳에 있다.
//
//   ① contracts/contracts/PredictionMarket.sol  _BET_TYPEHASH 등
//   ② packages/shared/src/eip712.ts             ← 원천. BE 가 import 해서 쓴다
//   ③ contracts/test/PredictionMarket.ts        ← 거울을 읽어 서명한다
//
// ③ 은 ① 만 검증한다 — 자기가 서명한 것을 ① 에 넣어 보기 때문이다. 그래서 **② 가 혼자
// 바뀌면 컨트랙트 테스트는 전부 초록인 채로 실서비스 서명만 깨진다.** 그 틈을 막는 것이
// 아래 단언이다. ③ 이 읽는 거울과 ② 가 같은지 여기서 본다.
//
// ⚠️ 거울은 **사본이 아니다.** 값을 고칠 곳은 `eip712.ts` 하나이고, 거울은 그것을 따라
//    적은 뒤 이 spec 에게 검사받는다. 거울만 고치면 여기서 깨지고, 원천만 고쳐도 여기서
//    깨진다. 둘을 맞춰 고치면 이번엔 컨트랙트 테스트가 `.sol` 과 대조해 깨진다.
describe('EIP-712 서명 규약 거울 대조 (S15P21A503-558)', () => {
  interface SigningVectors {
    domain: { name: string; version: string };
    types: Record<string, ReadonlyArray<{ name: string; type: string }>>;
  }

  // contracts/test/PredictionMarket.ts 의 `loadVector()` 와 **같은 파일**을 읽는다.
  // import 가 아니라 readFileSync 인 이유는 두 가지다 — tsconfig 에 resolveJsonModule 이
  // 없고, 스펙은 빌드 대상이 아니라(tsconfig.build.json 이 제외) 산출물 경로가 어긋난다.
  const MIRROR = JSON.parse(
    readFileSync(
      join(__dirname, '..', '..', 'test-vectors', 'eip712', 'signing.json'),
      'utf8',
    ),
  ) as SigningVectors;

  describe('도메인', () => {
    it('거울의 name 이 EIP712_DOMAIN_NAME 과 같다', () => {
      expect(MIRROR.domain.name).toBe(EIP712_DOMAIN_NAME);
    });

    it('거울의 version 이 EIP712_DOMAIN_VERSION 과 같다', () => {
      expect(MIRROR.domain.version).toBe(EIP712_DOMAIN_VERSION);
    });

    it('buildEip712Domain 이 거울과 같은 name·version 을 싣는다', () => {
      // 호출부가 문자열을 직접 적지 않게 하는 것이 이 함수의 목적이다.
      // 함수만 따로 어긋나면 BE 가 만든 서명이 전부 거부된다.
      const domain = buildEip712Domain(
        31337,
        '0x0000000000000000000000000000000000000001',
      );

      expect(domain.name).toBe(MIRROR.domain.name);
      expect(domain.version).toBe(MIRROR.domain.version);
    });
  });

  describe('타입 정의', () => {
    // 순서까지 보는 toEqual 이다. typehash 는 이 순서로 만든 문자열의 keccak256 이라
    // 필드 순서만 바뀌어도 다른 해시가 나오고 컨트랙트가 모든 서명을 거절한다.
    const CASES: ReadonlyArray<
      readonly [string, ReadonlyArray<{ name: string; type: string }>]
    > = [
      ['Bet', BET_EIP712_TYPES.Bet],
      ['Claim', CLAIM_EIP712_TYPES.Claim],
      ['Withdraw', WITHDRAW_EIP712_TYPES.Withdraw],
    ];

    it.each(CASES)('%s 가 거울과 필드·타입·순서까지 같다', (key, expected) => {
      expect(MIRROR.types[key]).toEqual(expected);
    });

    it('거울이 담은 타입이 정확히 세 종류다', () => {
      // 한쪽에만 타입이 추가되는 것을 막는다. 거울에만 생기면 아무도 안 쓰는 값이 남고,
      // TS 에만 생기면 컨트랙트 테스트가 그 흐름을 검증하지 못한 채 지나간다.
      expect(Object.keys(MIRROR.types).sort()).toEqual([
        'Bet',
        'Claim',
        'Withdraw',
      ]);
    });

    it('어느 타입에도 signature 필드가 없다', () => {
      // 서명 대상에 서명을 담을 수 없다. 들어가면 서명 생성 자체가 불가능해진다.
      for (const fields of Object.values(MIRROR.types)) {
        expect(fields.map((f) => f.name)).not.toContain('signature');
      }
    });
  });
});

// PlayerCard 거울 대조 — S15P21A503-700
//
// 위 블록과 **같은 사고를 막는데 파일이 다르다.** 도메인이 둘로 늘면서 거울도 둘이
// 됐다(`signing.json` / `player-card-signing.json`). 합치지 않은 이유는 거울 파일의
// `notes.whySeparateFile` 에 적혀 있다.
//
//   ① contracts/contracts/PlayerCard.sol    _MINT_CARD_TYPEHASH · EIP712('PlayerCard','1')
//   ② packages/shared/src/eip712.ts         ← 원천. BE 가 import 해서 쓸 곳
//   ③ contracts/test/PlayerCard.ts          ← 거울을 읽어 서명한다
//
// ③ 이 ① 을 검증하므로, ② 가 혼자 바뀌면 컨트랙트 테스트는 초록인 채로 실서비스
// 서명만 깨진다. 그 틈을 아래가 막는다.
describe('PlayerCard EIP-712 서명 규약 거울 대조 (S15P21A503-700)', () => {
  interface PlayerCardSigningVectors {
    domain: { name: string; version: string };
    types: Record<string, ReadonlyArray<{ name: string; type: string }>>;
  }

  // contracts/test/PlayerCard.ts 의 `loadVector()` 와 **같은 파일**을 읽는다.
  const MIRROR = JSON.parse(
    readFileSync(
      join(
        __dirname,
        '..',
        '..',
        'test-vectors',
        'eip712',
        'player-card-signing.json',
      ),
      'utf8',
    ),
  ) as PlayerCardSigningVectors;

  describe('도메인', () => {
    it('거울의 name 이 PLAYER_CARD_EIP712_DOMAIN_NAME 과 같다', () => {
      expect(MIRROR.domain.name).toBe(PLAYER_CARD_EIP712_DOMAIN_NAME);
    });

    it('거울의 version 이 PLAYER_CARD_EIP712_DOMAIN_VERSION 과 같다', () => {
      expect(MIRROR.domain.version).toBe(PLAYER_CARD_EIP712_DOMAIN_VERSION);
    });

    it('buildPlayerCardEip712Domain 이 거울과 같은 name·version 을 싣는다', () => {
      const domain = buildPlayerCardEip712Domain(
        31337,
        '0x0000000000000000000000000000000000000002',
      );

      expect(domain.name).toBe(MIRROR.domain.name);
      expect(domain.version).toBe(MIRROR.domain.version);
    });

    it('PredictionMarket 도메인과 name 이 다르다', () => {
      // 같아지면 두 컨트랙트가 서로의 서명을 받아들인다. 카드 발행 서명으로
      // 인출이 통과하는 식의 교차 사용이 생긴다.
      expect(PLAYER_CARD_EIP712_DOMAIN_NAME).not.toBe(EIP712_DOMAIN_NAME);
    });
  });

  describe('타입 정의', () => {
    it('MintCard 가 거울과 필드·타입·순서까지 같다', () => {
      // 순서까지 보는 toEqual 이다. typehash 는 이 순서로 만든 문자열의 keccak256 이라
      // 필드 순서만 바뀌어도 다른 해시가 나오고 컨트랙트가 모든 서명을 거절한다.
      expect(MIRROR.types.MintCard).toEqual(MINT_CARD_EIP712_TYPES.MintCard);
    });

    it('거울이 담은 타입이 MintCard 하나뿐이다', () => {
      // PredictionMarket 의 세 타입이 이 파일로 새어 들어오는 것을 막는다.
      expect(Object.keys(MIRROR.types)).toEqual(['MintCard']);
    });

    it('어느 타입에도 signature 필드가 없다', () => {
      // 서명 대상에 서명을 담을 수 없다.
      for (const fields of Object.values(MIRROR.types)) {
        expect(fields.map((f) => f.name)).not.toContain('signature');
      }
    });

    it('cid 가 string 이고 owner 가 첫 필드다', () => {
      // .sol 의 abi.encode 순서와 맞물린 자리다. cid 를 bytes32 로 바꾸면 사용자가
      // 지갑에서 읽을 수 없는 값에 서명하게 된다.
      expect(MINT_CARD_EIP712_TYPES.MintCard[0]).toEqual({
        name: 'owner',
        type: 'address',
      });
      expect(MINT_CARD_EIP712_TYPES.MintCard[1]).toEqual({
        name: 'cid',
        type: 'string',
      });
    });
  });
});
