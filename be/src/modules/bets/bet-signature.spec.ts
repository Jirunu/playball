import { Wallet } from 'ethers';
import { EIP712_DOMAIN_NAME, EIP712_DOMAIN_VERSION } from '@app/shared';
import {
  BET_SIGNING_TYPES,
  MOCK_VERIFYING_CONTRACT,
  buildBetDomain,
  buildSigningPayload,
  recoverBetSigner,
} from './bet-signature';

/**
 * 베팅 EIP-712 서명 유틸 (S15P21A503-185).
 *
 * e2e 는 서버가 준 도메인으로 서명해 왕복을 본다. 여기서는 **e2e 가 볼 수 없는 두 가지**를
 * 고정한다 — mock 폴백이 실제로 메워지는지, 그리고 깨진 서명이 던지지 않고 `null` 이 되는지.
 * 후자는 놓치면 잘못된 입력이 500 으로 나간다.
 */

const CHAIN_ID = 31337;
const wallet = new Wallet(
  // 하드햇 0번 계정. 공개된 테스트 키다.
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80',
);

const message = {
  eventId: '7',
  bettor: wallet.address.toLowerCase(),
  optionIndex: 0,
  amount: '10000',
  nonce: '17320508075688772935',
  deadline: 1767225600,
};

describe('buildBetDomain', () => {
  it('컨트랙트와 같은 name·version 을 쓴다', () => {
    const domain = buildBetDomain(CHAIN_ID, `0x${'a'.repeat(40)}`);

    // 한 글자만 달라도 도메인 분리자가 달라져 컨트랙트가 모든 서명을 거절한다.
    expect(domain.name).toBe(EIP712_DOMAIN_NAME);
    expect(domain.version).toBe(EIP712_DOMAIN_VERSION);
    expect(domain.verifyingContract).toBe(`0x${'a'.repeat(40)}`);
  });

  it('주소가 없으면 mock 자리표시자로 메운다', () => {
    // rpc 모드에서는 env.schema 의 refine 이 실제 주소를 강제하므로 여기에 닿지 않는다.
    // mock 에는 대조할 체인이 없고, FE 는 이 값을 서버에게 받으므로 항상 일치한다.
    expect(buildBetDomain(CHAIN_ID, undefined).verifyingContract).toBe(
      MOCK_VERIFYING_CONTRACT,
    );
  });
});

describe('buildSigningPayload', () => {
  it('EIP712Domain 을 포함한다 — 지갑이 요구한다', () => {
    const payload = buildSigningPayload(
      buildBetDomain(CHAIN_ID, undefined),
      message,
    );

    // eth_signTypedData_v4 의 규격이다. 빠지면 지갑이 서명 창을 띄우지 않는다.
    expect(payload.types.EIP712Domain).toHaveLength(4);
    expect(payload.primaryType).toBe('Bet');
  });

  it('Bet 타입의 필드 순서가 컨트랙트와 같다', () => {
    const payload = buildSigningPayload(
      buildBetDomain(CHAIN_ID, undefined),
      message,
    );

    // 순서만 바뀌어도 typehash 가 달라져 컨트랙트가 SIGNATURE_INVALID 로 거절한다.
    expect(payload.types.Bet?.map((field) => field.name)).toEqual([
      'eventId',
      'bettor',
      'optionIndex',
      'amount',
      'nonce',
      'deadline',
    ]);
  });
});

describe('recoverBetSigner', () => {
  const domain = buildBetDomain(CHAIN_ID, undefined);

  it('서명자를 소문자로 되뽑는다', async () => {
    const signature = await wallet.signTypedData(
      domain,
      BET_SIGNING_TYPES,
      message,
    );

    expect(recoverBetSigner(domain, message, signature)).toBe(
      wallet.address.toLowerCase(),
    );
  });

  it('값이 하나라도 다르면 다른 주소가 나온다', async () => {
    const signature = await wallet.signTypedData(
      domain,
      BET_SIGNING_TYPES,
      message,
    );

    // 금액을 고쳐 보내는 것이 이 경로로 걸린다. 예외가 아니라 **다른 주소**가 나온다는
    // 점이 중요하다 — 그래서 호출부가 주소를 대조해야 한다.
    const recovered = recoverBetSigner(
      domain,
      { ...message, amount: '20000' },
      signature,
    );

    expect(recovered).not.toBe(wallet.address.toLowerCase());
  });

  it('형식이 깨진 서명은 던지지 않고 null 이다', () => {
    // 던지게 두면 잘못된 입력이 500 으로 나간다. 호출부가 400 으로 답할 수 있어야 한다.
    expect(recoverBetSigner(domain, message, '0xdeadbeef')).toBeNull();
  });
});
