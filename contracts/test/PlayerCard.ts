import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect } from 'chai';
import { artifacts, ethers } from 'hardhat';
import { Interface, type InterfaceAbi } from 'ethers';

/**
 * PlayerCard 검증 — S15P21A503-700 · -701.
 *
 * `PointToken.ts`·`PredictionMarket.ts` 와 같은 두 층이다.
 *
 *   1. **계약(ABI)** — 함수 셀렉터·`stateMutability`·이벤트 `topic0`·커스텀 에러
 *      셀렉터를 리터럴로 못 박는다. 백엔드는 전체 ABI 를 런타임에 들고 오지 않고
 *      필요한 조각만 문자열로 선언하므로, 컨트랙트가 바뀌었는데 백엔드가 모르는
 *      상태가 가능하다. 여기서 값을 고정해 막는다.
 *   2. **동작** — 발행이 실제로 되는지, 거부 경로들이 실제로 막는지 본다.
 *
 * 거부 경로가 **두 벌**이라는 데 주의한다. 이름이 겹쳐서 헷갈리기 쉽다.
 *
 *   발행 거부 5 (`-700`)  호출자 · 서명 · 만료 · 논스 · CID     → §8
 *   전송 거부 5 (`-701`)  전송 3 · 승인 2                      → §9
 *
 * ✅ **`abi/PlayerCard.json` 대조가 붙었다 (S15P21A503-703).** `-700`·`-701` 시점에는
 *    그 파일이 없었다 — `export-abi` 에 `PlayerCard` 를 넣는 것이 `-703` 의 완료 기준이었고,
 *    `-702`(tokenURI)가 표면을 한 번 더 바꿀 예정이라 먼저 커밋하면 같은 파일이 여러 MR 에
 *    걸쳐 흔들렸을 것이다. 그래서 그 한 겹만 미뤄 두고 계약층이 컴파일 산출물을 읽었다.
 *
 *    셋이 다 들어온 지금 `-703` 이 그 겹을 채운다. 아래 첫 `it` 이 그것이고,
 *    나머지 계약층은 그대로 **컴파일 산출물**을 읽는다 — 두 파일이 같다는 것을
 *    그 `it` 이 이미 보장하므로 읽는 쪽을 바꿀 이유가 없다.
 */
describe('PlayerCard', () => {
  // ───────────────────────────────────────────────────────────
  // 공용 픽스처 — 서명 규약을 테스트 안에 다시 적지 않는다
  //
  // `contracts/README.md` §테스트 픽스처 공유가 금지한 것이다. 리터럴로 적는 순간
  // `packages/shared` 가 혼자 바뀌어도 이 테스트는 초록인 채로 실서비스 서명만 깨진다.
  // ───────────────────────────────────────────────────────────

  function loadVector<T>(...segments: readonly string[]): T {
    return JSON.parse(
      readFileSync(
        join(__dirname, '..', '..', 'packages', 'test-vectors', ...segments),
        'utf8',
      ),
    ) as T;
  }

  const SIGNING_VECTORS = loadVector<{
    domain: { name: string; version: string };
    types: { MintCard: { name: string; type: string }[] };
  }>('eip712', 'player-card-signing.json');

  const DOMAIN_NAME = SIGNING_VECTORS.domain.name;
  const DOMAIN_VERSION = SIGNING_VECTORS.domain.version;
  const MINT_CARD_TYPES = { MintCard: SIGNING_VECTORS.types.MintCard };

  /** 로컬 체인 고정값. `hardhat.config.ts` 의 `LOCAL_CHAIN_ID` 와 같다. */
  const CHAIN_ID = 31337;

  /** Pinata 가 돌려주는 모양의 CIDv1 base32. 형식 검사는 컨트랙트에 없다. */
  const CID_A = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi';
  const CID_B = 'bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku';

  /**
   * 배포 헬퍼.
   *
   * 계정 배정은 `scripts/deploy-local.ts` 와 같은 순서다 —
   * #0 관리자, #1 릴레이어, #2 이후는 일반 사용자.
   *
   * ⚠️ **관리자 계정을 생성자에 넘기지 않는다.** `PlayerCard` 에는 관리자가 없다.
   *    인자가 릴레이어 하나뿐인 것이 ADR-0015 결정 6 이다.
   */
  async function deployCard() {
    const [admin, relayer, userA, userB] = await ethers.getSigners();
    const card = await ethers.deployContract('PlayerCard', [relayer!.address]);

    return {
      card,
      admin: admin!,
      relayer: relayer!,
      userA: userA!,
      userB: userB!,
    };
  }

  /** `deadline` 의 기본값 — 지금부터 1시간. */
  async function anHourFromNow(): Promise<number> {
    const block = await ethers.provider.getBlock('latest');

    return (block?.timestamp ?? Math.floor(Date.now() / 1000)) + 3600;
  }

  /**
   * 사용자 서명을 만든다. **거울 파일의 도메인·타입을 그대로 쓴다.**
   *
   * `verifyingContract` 가 `PlayerCard` 주소인 것이 중요하다 — 마켓 주소를 넣으면
   * 도메인 구분자가 달라져 컨트랙트가 `InvalidSignature` 로 거부한다.
   */
  async function signMint(
    signer: Awaited<ReturnType<typeof ethers.getSigners>>[number],
    verifyingContract: string,
    value: {
      owner: string;
      cid: string;
      nonce: bigint | number;
      deadline: number;
    },
  ): Promise<string> {
    return signer.signTypedData(
      {
        name: DOMAIN_NAME,
        version: DOMAIN_VERSION,
        chainId: CHAIN_ID,
        verifyingContract,
      },
      MINT_CARD_TYPES,
      value,
    );
  }

  /** 서명까지 붙여 한 번에 발행한다. 대부분의 테스트가 성공 경로를 먼저 필요로 한다. */
  async function mint(
    ctx: Awaited<ReturnType<typeof deployCard>>,
    owner: Awaited<ReturnType<typeof ethers.getSigners>>[number],
    cid: string,
    nonce: bigint | number,
    deadline?: number,
  ) {
    const address = await ctx.card.getAddress();
    const dl = deadline ?? (await anHourFromNow());
    const signature = await signMint(owner, address, {
      owner: owner.address,
      cid,
      nonce,
      deadline: dl,
    });

    return ctx.card
      .connect(ctx.relayer)
      .mintFor(owner.address, cid, nonce, dl, signature);
  }

  // ───────────────────────────────────────────────────────────
  // 0. 커밋된 ABI — S15P21A503-703
  //
  // 아래 계약층 전체가 컴파일 산출물을 읽으므로, **커밋된 파일이 그것과 같다**는
  // 것을 여기서 한 번 확인해야 나머지 검증이 커밋본에도 적용된다.
  // `test/PointToken.ts` · `test/PredictionMarket.ts` 와 같은 모양이다.
  // ───────────────────────────────────────────────────────────

  it('abi/PlayerCard.json 이 컴파일 산출물과 같다', async () => {
    const { abi } = await artifacts.readArtifact('PlayerCard');
    const committed = JSON.parse(
      readFileSync(join(__dirname, '..', 'abi', 'PlayerCard.json'), 'utf8'),
    ) as unknown;

    expect(committed).to.deep.equal(
      abi,
      'abi/PlayerCard.json 이 낡았다. pnpm --filter contracts export-abi 를 실행하라.',
    );
  });

  // ───────────────────────────────────────────────────────────
  // 1. 계약(ABI) 층 — 표면
  //
  // 상속받은 ERC-721 표면 9개 + ERC-165 + ERC-5267(`eip712Domain`) + 우리가 더한 셋.
  // 목록을 통째로 고정하는 이유는 **늘어나는 것도 막기 위해서**다. 완료 기준이
  // "관리자 권한을 두지 않는다" 인데, 권한 변경 함수가 하나라도 생기면 여기서 걸린다.
  //
  // `tokenURI` 는 지금 OZ 의 기본 구현(빈 baseURI)이다. `-702` 가 오버라이드한다 —
  // **표면은 그때도 바뀌지 않는다.**
  //
  // 🔴 **승인 계열 넷의 `stateMutability` 가 `pure` 다.** 상속받은 것은 `nonpayable`·`view`
  //    인데 `-701` 이 오버라이드하면서 바뀌었다. 되돌리거나 상수를 읽게 고치면 여기서
  //    걸린다 — 그것이 이 값을 고정하는 목적이다.
  //
  //      approve · setApprovalForAll      되돌리기만 한다       → pure
  //      getApproved · isApprovedForAll   상수를 돌려준다       → pure
  //
  //    백엔드·프론트가 `view` 로 알고 `eth_call` 을 붙일 수 있으므로 ABI 에 드러나는
  //    차이다. `pure` 도 `eth_call` 로 읽히지만, 선언이 다르면 타입 생성기가 다른
  //    시그니처를 만든다.
  // ───────────────────────────────────────────────────────────

  const FUNCTIONS: Record<string, string> = {
    // ERC-721 + ERC-721Metadata (상속)
    'balanceOf(address)': 'view',
    'ownerOf(uint256)': 'view',
    'name()': 'view',
    'symbol()': 'view',
    'tokenURI(uint256)': 'view',
    'transferFrom(address,address,uint256)': 'nonpayable',
    'safeTransferFrom(address,address,uint256)': 'nonpayable',
    'safeTransferFrom(address,address,uint256,bytes)': 'nonpayable',
    // 승인 계열 넷 — `-701` 이 오버라이드해 `pure` 가 됐다 (위 🔴)
    'approve(address,uint256)': 'pure',
    'setApprovalForAll(address,bool)': 'pure',
    'getApproved(uint256)': 'pure',
    'isApprovedForAll(address,address)': 'pure',
    // ERC-165 (상속). `-701` 이 오버라이드했지만 `super` 를 부르므로 `view` 그대로다.
    'supportsInterface(bytes4)': 'view',
    // ERC-5267 — OZ 의 EIP712 가 함께 들여온다. 도메인을 외부에서 읽을 수 있게 한다.
    'eip712Domain()': 'view',
    // 우리가 더한 것 — 셋뿐이다
    'relayer()': 'view',
    'mintFor(address,string,uint256,uint64,bytes)': 'nonpayable',
    'locked(uint256)': 'view', // ERC-5192. `_requireOwned` 를 부르므로 `view` 다
  };

  async function compiledInterface(): Promise<Interface> {
    const { abi } = await artifacts.readArtifact('PlayerCard');

    return new Interface(abi as InterfaceAbi);
  }

  it('external 함수는 계획한 17개뿐이다', async () => {
    const found: string[] = [];
    (await compiledInterface()).forEachFunction((f) =>
      found.push(f.format('sighash')),
    );

    expect(found.sort()).to.deep.equal(Object.keys(FUNCTIONS).sort());
  });

  it('소유자·권한을 바꾸는 함수가 하나도 없다', async () => {
    // 완료 기준 "관리자 권한을 두지 않는다" 를 이름으로도 한 번 더 못 박는다.
    // 위 목록 대조가 이미 잡지만, 목록을 고치는 사람에게 이유를 보여 준다.
    const found: string[] = [];
    (await compiledInterface()).forEachFunction((f) => found.push(f.name));

    for (const forbidden of [
      'owner',
      'transferOwnership',
      'renounceOwnership',
      'grantRole',
      'revokeRole',
      'setRelayer',
      'burn',
    ]) {
      expect(found).to.not.include(forbidden);
    }
  });

  Object.entries(FUNCTIONS).forEach(([sighash, mutability]) => {
    it(`${sighash} 의 stateMutability 가 ${mutability} 다`, async () => {
      expect(
        (await compiledInterface()).getFunction(sighash)?.stateMutability,
      ).to.equal(mutability);
    });
  });

  // ───────────────────────────────────────────────────────────
  // 2. 계약(ABI) 층 — 이벤트
  //
  // 🔴 **`Transfer` 의 topic0 이 ERC-20 과 같다.** 아래 테스트가 그 사실을 저장소에
  //    남긴다. 인덱서가 주소로 거르지 않으면 카드 발행을 포인트 충전으로 읽는다
  //    (ADR-0015 §결과). 해결은 BE 파트 몫이고, 여기서는 **사실을 고정**한다.
  // ───────────────────────────────────────────────────────────

  const EVENT_TOPICS: Record<string, string> = {
    // ERC-721 표준 세 종 (상속). Transfer·Approval 은 ERC-20 과 같은 topic0 다.
    'Transfer(address,address,uint256)':
      '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
    'Approval(address,address,uint256)':
      '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925',
    'ApprovalForAll(address,address,bool)':
      '0x17307eab39ab6107e8899845ad3d59bd9653f200f220920489ca2b5937696c31',
    // ERC-5267 (OZ EIP712 가 들여온다). 이 컨트랙트에서는 방출되지 않는다 —
    // 도메인이 immutable 이라 바뀔 일이 없다.
    'EIP712DomainChanged()':
      '0x0a6387c9ea3628b88a633bb4f3b151770f70085117a15f9bf3787cda53f13d31',
    // ERC-5192 (`IERC5192` 상속). `Locked` 는 발행 때 방출된다.
    'Locked(uint256)':
      '0x032bc66be43dbccb7487781d168eb7bda224628a3b2c3388bdf69b532a3a1611',
    // `Unlocked` 는 EIP 원문을 그대로 옮기느라 선언만 했다 — 잠금이 풀리는 상태 전이가
    // 없어 **영원히 방출되지 않는다.** 위 EIP712DomainChanged 와 같은 종류의 항목이다.
    'Unlocked(uint256)':
      '0xf27b6ce5b2f5e68ddb2fd95a8a909d4ecf1daaac270935fff052feacb24f1842',
    // 우리가 더한 것
    'CardMinted(uint256,address,string)':
      '0xd8734743ed0c1c7547379b55d892e5cea71bc5371832ffa4149a506fbc1aa6d0',
  };

  it('이벤트는 계획한 7종뿐이다', async () => {
    const found: string[] = [];
    (await compiledInterface()).forEachEvent((e) =>
      found.push(e.format('sighash')),
    );

    expect(found.sort()).to.deep.equal(Object.keys(EVENT_TOPICS).sort());
  });

  Object.entries(EVENT_TOPICS).forEach(([sighash, topicHash]) => {
    it(`${sighash} 의 topic0 이 고정값과 같다`, async () => {
      expect((await compiledInterface()).getEvent(sighash)?.topicHash).to.equal(
        topicHash,
      );
    });
  });

  it('🔴 Transfer 의 topic0 이 PointToken 의 것과 완전히 같다', async () => {
    // 인덱서가 주소로 거르지 않으면 카드 발행 로그를 포인트 충전으로 파싱한다.
    // 시그니처가 둘 다 Transfer(address,address,uint256) 이고, 세 번째 인자가
    // indexed 인지 여부는 topic0 에 반영되지 않기 때문이다.
    const pointToken = new Interface(
      JSON.parse(
        readFileSync(join(__dirname, '..', 'abi', 'PointToken.json'), 'utf8'),
      ) as InterfaceAbi,
    );

    expect(
      (await compiledInterface()).getEvent(
        'Transfer(address,address,uint256)',
      )?.topicHash,
    ).to.equal(
      pointToken.getEvent('Transfer(address,address,uint256)')?.topicHash,
      '두 topic0 이 달라졌다면 이 테스트의 전제가 바뀐 것이다. ADR-0015 §결과의 ' +
        '인덱서 충돌 항목을 다시 읽어라.',
    );
  });

  it('CardMinted 의 indexed 배치가 tokenId·owner 둘이다', async () => {
    // cid 가 indexed 면 원문이 아니라 해시가 실려 DB imageCid 와 대조할 수 없다.
    const event = (await compiledInterface()).getEvent(
      'CardMinted(uint256,address,string)',
    );

    expect(event?.inputs.map((i) => [i.name, i.indexed])).to.deep.equal([
      ['tokenId', true],
      ['owner', true],
      ['cid', false],
    ]);
  });

  // ───────────────────────────────────────────────────────────
  // 3. 계약(ABI) 층 — 커스텀 에러
  //
  // ethers 는 ABI 를 모르는 커스텀 에러에 `error.reason` 을 채우지 않는다.
  // 백엔드가 사유를 구분하려면 조각을 손으로 선언해야 하므로 셀렉터를 고정한다.
  // ───────────────────────────────────────────────────────────

  const ERROR_SELECTORS: Record<string, string> = {
    'NotRelayer()': '0xc64891a5',
    'InvalidSignature()': '0x8baa579f',
    'SignatureExpired()': '0x0819bdcd',
    'NonceAlreadyUsed()': '0x1fb09b80',
    'CardAlreadyMinted()': '0xaf6085b8',
    'ZeroAddress()': '0xd92e233d',
    'Soulbound()': '0xa4420a95',
  };

  Object.entries(ERROR_SELECTORS).forEach(([sighash, selector]) => {
    it(`${sighash} 의 셀렉터가 ${selector} 다`, async () => {
      expect((await compiledInterface()).getError(sighash)?.selector).to.equal(
        selector,
      );
    });
  });

  it('우리 커스텀 에러 7종이 전부 ABI 에 있다', async () => {
    // OZ 가 자기 에러(ERC721*·ECDSA*·InvalidShortString 등)를 함께 들여오므로
    // 목록 전체를 고정하지 않는다 — OZ 버전을 올릴 때 이 테스트가 이유 없이
    // 깨지면 고정의 값어치보다 비용이 크다. 우리 것의 존재만 본다.
    const found: string[] = [];
    (await compiledInterface()).forEachError((e) =>
      found.push(e.format('sighash')),
    );

    for (const sighash of Object.keys(ERROR_SELECTORS)) {
      expect(found).to.include(sighash);
    }
  });

  // ───────────────────────────────────────────────────────────
  // 4. 계약(ABI) 층 — EIP-712 도메인
  //
  // 거울 파일과 컨트랙트가 같은 도메인을 말하는지 **직접** 읽어서 본다.
  // ERC-5267 의 `eip712Domain()` 이 그 창구다.
  // ───────────────────────────────────────────────────────────

  it('eip712Domain() 의 name·version 이 거울과 같다', async () => {
    const { card } = await deployCard();
    const [, name, version, chainId, verifyingContract] =
      await card.eip712Domain();

    expect(name).to.equal(DOMAIN_NAME);
    expect(version).to.equal(DOMAIN_VERSION);
    expect(chainId).to.equal(BigInt(CHAIN_ID));
    expect(verifyingContract).to.equal(await card.getAddress());
  });

  it('EIP-712 도메인 이름이 PredictionMarket 과 다르다', async () => {
    // 같아지면 두 컨트랙트가 서로의 서명을 받아들인다.
    const market = loadVector<{ domain: { name: string } }>(
      'eip712',
      'signing.json',
    );

    expect(DOMAIN_NAME).to.not.equal(market.domain.name);
  });

  // ───────────────────────────────────────────────────────────
  // 5. 계약(ABI) 층 — 인터페이스 판정 (ERC-165)
  //
  // ADR-0015 §결정 2 의 ⚠️ 가 요구한 방식이다. 문서에 적힌 ID 를 그대로 베껴 와
  // `supportsInterface` 에 넣어 보면, **실제 ABI 가 다른데 상수만 맞는 상태**를 놓친다.
  // 함수 하나를 빠뜨리거나 시그니처를 틀리게 써도 리터럴 대조는 통과하기 때문이다.
  //
  // 그래서 **컨트랙트의 실제 셀렉터를 XOR** 해서 ID 를 만든 뒤 둘 다 본다.
  //
  //   ① 계산한 ID == 문서의 리터럴      → 우리 ABI 가 표준의 함수 목록과 같다
  //   ② supportsInterface(ID) == true    → 컨트랙트가 그 인터페이스를 신고한다
  //
  // ①만 보면 신고 여부를 모르고, ②만 보면 ID 가 옳은지 모른다.
  // ───────────────────────────────────────────────────────────

  /** ADR-0015 §결정 2 의 표에 적힌 값. **아래 테스트가 셀렉터로 계산해 대조한다.** */
  const INTERFACE_IDS: Record<string, string> = {
    'ERC-165': '0x01ffc9a7',
    'ERC-721': '0x80ac58cd',
    'ERC-721Metadata': '0x5b5e139f',
    'ERC-5192': '0xb45a3c0e',
  };

  /** 각 인터페이스를 이루는 함수들. 컨트랙트 ABI 에서 셀렉터를 꺼내 XOR 한다. */
  const INTERFACE_MEMBERS: Record<string, readonly string[]> = {
    'ERC-165': ['supportsInterface(bytes4)'],
    'ERC-721': [
      'balanceOf(address)',
      'ownerOf(uint256)',
      'safeTransferFrom(address,address,uint256,bytes)',
      'safeTransferFrom(address,address,uint256)',
      'transferFrom(address,address,uint256)',
      'approve(address,uint256)',
      'setApprovalForAll(address,bool)',
      'getApproved(uint256)',
      'isApprovedForAll(address,address)',
    ],
    'ERC-721Metadata': ['name()', 'symbol()', 'tokenURI(uint256)'],
    // 함수가 하나라 셀렉터가 곧 인터페이스 ID 다.
    'ERC-5192': ['locked(uint256)'],
  };

  /**
   * 컨트랙트의 실제 셀렉터를 XOR 해 인터페이스 ID 를 만든다.
   *
   * `getFunction` 은 ABI 에 없는 시그니처에 `null` 을 돌려주므로, 함수가 사라지면
   * 여기서 던진다 — 조용히 0 으로 취급해 ID 가 우연히 맞는 일이 없다.
   */
  async function computeInterfaceId(name: string): Promise<string> {
    const iface = await compiledInterface();
    let acc = 0;

    for (const sighash of INTERFACE_MEMBERS[name]!) {
      const selector = iface.getFunction(sighash)?.selector;

      if (selector === undefined) {
        throw new Error(`${name}: ABI 에 ${sighash} 가 없다`);
      }

      acc ^= Number(BigInt(selector));
    }

    // >>> 0 으로 부호 없는 32비트로 되돌린다. XOR 결과가 음수일 수 있다.
    return `0x${(acc >>> 0).toString(16).padStart(8, '0')}`;
  }

  Object.entries(INTERFACE_IDS).forEach(([name, id]) => {
    it(`${name} 의 ID 를 셀렉터로 계산하면 ${id} 다`, async () => {
      expect(await computeInterfaceId(name)).to.equal(
        id,
        `${name} 의 함수 목록이 표준과 어긋났다. ADR-0015 §결정 2 의 표를 보라.`,
      );
    });

    it(`supportsInterface 가 ${name} 에 true 를 돌려준다`, async () => {
      const { card } = await deployCard();

      expect(await card.supportsInterface(await computeInterfaceId(name))).to.be
        .true;
    });
  });

  it('supportsInterface 가 모르는 ID 에 false 를 돌려준다', async () => {
    // ERC-165 필수 조항이다. `0xffffffff` 는 표준이 명시적으로 false 를 요구한다.
    const { card } = await deployCard();

    expect(await card.supportsInterface('0xffffffff')).to.be.false;
    expect(await card.supportsInterface('0xdeadbeef')).to.be.false;
  });

  it('ERC-721Enumerable 을 신고하지 않는다', async () => {
    // ADR-0015 §결정 2 가 "쓰지 않는 것" 으로 분류했다. 신고하면 지갑이 tokenOfOwnerByIndex
    // 를 부르고 없는 함수라 실패한다.
    const { card } = await deployCard();

    expect(await card.supportsInterface('0x780e9d63')).to.be.false;
  });

  // ───────────────────────────────────────────────────────────
  // 6. 동작 층 — 생성자
  // ───────────────────────────────────────────────────────────

  it('relayer() 가 생성자 인자를 그대로 돌려준다', async () => {
    const { card, relayer } = await deployCard();

    expect(await card.relayer()).to.equal(relayer.address);
  });

  it('name·symbol 이 PlayerCard·CARD 다', async () => {
    const { card } = await deployCard();

    expect(await card.name()).to.equal('PlayerCard');
    expect(await card.symbol()).to.equal('CARD');
  });

  it('생성자에 0 주소를 넘기면 ZeroAddress 로 되돌린다', async () => {
    const factory = await ethers.getContractFactory('PlayerCard');

    await expect(
      factory.deploy(ethers.ZeroAddress),
    ).to.be.revertedWithCustomError(factory, 'ZeroAddress');
  });

  // ───────────────────────────────────────────────────────────
  // 7. 동작 층 — 발행 성공 경로
  // ───────────────────────────────────────────────────────────

  it('릴레이어가 유효한 서명으로 발행하면 소유권이 생긴다', async () => {
    const ctx = await deployCard();

    await mint(ctx, ctx.userA, CID_A, 1n);

    expect(await ctx.card.ownerOf(1n)).to.equal(ctx.userA.address);
    expect(await ctx.card.balanceOf(ctx.userA.address)).to.equal(1n);
  });

  it('발행 시 Transfer(0x0 → 소유자)가 방출된다', async () => {
    const ctx = await deployCard();

    await expect(mint(ctx, ctx.userA, CID_A, 1n))
      .to.emit(ctx.card, 'Transfer')
      .withArgs(ethers.ZeroAddress, ctx.userA.address, 1n);
  });

  it('발행 시 CardMinted(tokenId, owner, cid) 가 방출된다', async () => {
    const ctx = await deployCard();

    await expect(mint(ctx, ctx.userA, CID_A, 1n))
      .to.emit(ctx.card, 'CardMinted')
      .withArgs(1n, ctx.userA.address, CID_A);
  });

  it('tokenId 는 1 부터 순차로 오른다 — 0 을 쓰지 않는다', async () => {
    const ctx = await deployCard();

    await expect(mint(ctx, ctx.userA, CID_A, 1n))
      .to.emit(ctx.card, 'CardMinted')
      .withArgs(1n, ctx.userA.address, CID_A);

    await expect(mint(ctx, ctx.userB, CID_B, 2n))
      .to.emit(ctx.card, 'CardMinted')
      .withArgs(2n, ctx.userB.address, CID_B);

    // 0 번은 존재하지 않는다. 존재 여부 판정이 쉬워지는 것이 0 을 비운 이유다.
    await expect(ctx.card.ownerOf(0n)).to.be.revertedWithCustomError(
      ctx.card,
      'ERC721NonexistentToken',
    );
  });

  it('deadline 그 초까지는 유효하다', async () => {
    // 경계를 `>` 로 잡았다 (`claimFor` 와 같다). `>=` 로 바뀌면 여기서 걸린다.
    const ctx = await deployCard();
    const block = await ethers.provider.getBlock('latest');
    const deadline = (block?.timestamp ?? 0) + 2;

    await expect(mint(ctx, ctx.userA, CID_A, 1n, deadline)).to.emit(
      ctx.card,
      'CardMinted',
    );
  });

  // ───────────────────────────────────────────────────────────
  // 8. 동작 층 — **발행** 거부 경로 다섯
  //
  // 순서가 `PredictionMarket.claimFor` 와 같다 —
  // 호출자 → 서명 → 만료 → 논스 → CID.
  //
  // ⚠️ §9 의 "전송 거부 다섯" 과 다른 벌이다. 이름이 겹치니 주의한다.
  // ───────────────────────────────────────────────────────────

  it('① 릴레이어가 아닌 호출자를 NotRelayer 로 거부한다', async () => {
    const ctx = await deployCard();
    const address = await ctx.card.getAddress();
    const deadline = await anHourFromNow();
    const signature = await signMint(ctx.userA, address, {
      owner: ctx.userA.address,
      cid: CID_A,
      nonce: 1n,
      deadline,
    });

    // 서명은 완전히 유효하다. 막는 것은 호출자 하나다.
    await expect(
      ctx.card
        .connect(ctx.admin)
        .mintFor(ctx.userA.address, CID_A, 1n, deadline, signature),
    ).to.be.revertedWithCustomError(ctx.card, 'NotRelayer');

    // 소유자 본인이 직접 보내도 마찬가지다 — 사용자는 가스를 내지 않는다.
    await expect(
      ctx.card
        .connect(ctx.userA)
        .mintFor(ctx.userA.address, CID_A, 1n, deadline, signature),
    ).to.be.revertedWithCustomError(ctx.card, 'NotRelayer');
  });

  it('② 다른 사람이 서명한 것을 InvalidSignature 로 거부한다', async () => {
    const ctx = await deployCard();
    const address = await ctx.card.getAddress();
    const deadline = await anHourFromNow();

    // userB 가 서명했는데 owner 는 userA 다.
    const signature = await signMint(ctx.userB, address, {
      owner: ctx.userA.address,
      cid: CID_A,
      nonce: 1n,
      deadline,
    });

    await expect(
      ctx.card
        .connect(ctx.relayer)
        .mintFor(ctx.userA.address, CID_A, 1n, deadline, signature),
    ).to.be.revertedWithCustomError(ctx.card, 'InvalidSignature');
  });

  it('② 릴레이어가 cid 를 바꿔 제출하면 InvalidSignature 로 거부한다', async () => {
    // 이것을 막는 것이 cid 를 서명 구조에 넣은 이유다. 빠지면 사용자가 서명하지
    // 않은 이미지가 영구히 박힌다.
    const ctx = await deployCard();
    const address = await ctx.card.getAddress();
    const deadline = await anHourFromNow();
    const signature = await signMint(ctx.userA, address, {
      owner: ctx.userA.address,
      cid: CID_A,
      nonce: 1n,
      deadline,
    });

    await expect(
      ctx.card
        .connect(ctx.relayer)
        .mintFor(ctx.userA.address, CID_B, 1n, deadline, signature),
    ).to.be.revertedWithCustomError(ctx.card, 'InvalidSignature');
  });

  it('② 다른 도메인(PredictionMarket)으로 만든 서명을 거부한다', async () => {
    // 도메인을 나눈 목적이 이것이다. 마켓 서명이 여기서 통하면 분리가 무의미하다.
    const ctx = await deployCard();
    const address = await ctx.card.getAddress();
    const deadline = await anHourFromNow();
    const market = loadVector<{ domain: { name: string; version: string } }>(
      'eip712',
      'signing.json',
    );

    const signature = await ctx.userA.signTypedData(
      {
        name: market.domain.name,
        version: market.domain.version,
        chainId: CHAIN_ID,
        verifyingContract: address,
      },
      MINT_CARD_TYPES,
      {
        owner: ctx.userA.address,
        cid: CID_A,
        nonce: 1n,
        deadline,
      },
    );

    await expect(
      ctx.card
        .connect(ctx.relayer)
        .mintFor(ctx.userA.address, CID_A, 1n, deadline, signature),
    ).to.be.revertedWithCustomError(ctx.card, 'InvalidSignature');
  });

  it('② 길이가 틀린 서명을 InvalidSignature 로 거부한다', async () => {
    // OZ 의 ECDSAInvalidSignatureLength 가 아니라 우리 에러로 나와야 한다.
    // 백엔드가 구분해야 할 에러를 늘리지 않는 것이 이 통일의 목적이다.
    const ctx = await deployCard();
    const deadline = await anHourFromNow();

    await expect(
      ctx.card
        .connect(ctx.relayer)
        .mintFor(ctx.userA.address, CID_A, 1n, deadline, '0xdeadbeef'),
    ).to.be.revertedWithCustomError(ctx.card, 'InvalidSignature');
  });

  it('③ 만료된 서명을 SignatureExpired 로 거부한다', async () => {
    const ctx = await deployCard();
    const address = await ctx.card.getAddress();
    const block = await ethers.provider.getBlock('latest');
    const deadline = (block?.timestamp ?? 0) - 1;

    const signature = await signMint(ctx.userA, address, {
      owner: ctx.userA.address,
      cid: CID_A,
      nonce: 1n,
      deadline,
    });

    await expect(
      ctx.card
        .connect(ctx.relayer)
        .mintFor(ctx.userA.address, CID_A, 1n, deadline, signature),
    ).to.be.revertedWithCustomError(ctx.card, 'SignatureExpired');
  });

  it('④ 같은 논스를 다시 쓰면 NonceAlreadyUsed 로 거부한다', async () => {
    // CID 를 바꿔서 보낸다 — 그래야 CID 가드가 아니라 논스가 막았음이 드러난다.
    const ctx = await deployCard();

    await mint(ctx, ctx.userA, CID_A, 7n);

    await expect(
      mint(ctx, ctx.userA, CID_B, 7n),
    ).to.be.revertedWithCustomError(ctx.card, 'NonceAlreadyUsed');
  });

  it('④ 논스는 계정별이다 — 남이 쓴 값이 나를 막지 않는다', async () => {
    const ctx = await deployCard();

    await mint(ctx, ctx.userA, CID_A, 7n);

    // userB 가 같은 숫자를 뽑아도 통과해야 한다. 난수 uint64 라 실제로 일어난다.
    await expect(mint(ctx, ctx.userB, CID_B, 7n)).to.emit(
      ctx.card,
      'CardMinted',
    );
  });

  it('⑤ 같은 CID 를 다시 발행하면 CardAlreadyMinted 로 거부한다', async () => {
    // 논스는 새 값이다 — 그래야 CID 가드가 막았음이 드러난다.
    const ctx = await deployCard();

    await mint(ctx, ctx.userA, CID_A, 1n);

    await expect(
      mint(ctx, ctx.userA, CID_A, 2n),
    ).to.be.revertedWithCustomError(ctx.card, 'CardAlreadyMinted');
  });

  it('⑤ CID 가드는 소유자가 달라도 막는다 — 주소 기준이 아니다', async () => {
    const ctx = await deployCard();

    await mint(ctx, ctx.userA, CID_A, 1n);

    await expect(
      mint(ctx, ctx.userB, CID_A, 2n),
    ).to.be.revertedWithCustomError(ctx.card, 'CardAlreadyMinted');
  });

  it('⑤ 같은 사람이 다른 CID 로는 또 발행할 수 있다 — 1회 제한은 DB 몫이다', async () => {
    // 컨트랙트는 "사용자당 1회" 를 강제하지 않는다. 그 정본은 DB 의 부분 유니크
    // 인덱스다(ADR-0014). 여기에 박으면 정책 변경이 재배포 사안이 된다.
    const ctx = await deployCard();

    await mint(ctx, ctx.userA, CID_A, 1n);

    await expect(mint(ctx, ctx.userA, CID_B, 2n)).to.emit(
      ctx.card,
      'CardMinted',
    );
    expect(await ctx.card.balanceOf(ctx.userA.address)).to.equal(2n);
  });

  it('거부된 발행은 논스도 CID 도 소비하지 않는다', async () => {
    // 만료로 실패한 뒤 같은 논스·같은 CID 로 다시 서명해서 보낼 수 있어야 한다.
    // ADR-0015 결정 4 가 "서명이 중단되면 같은 cid 로 다시 요청한다" 고 적은 경로다.
    const ctx = await deployCard();
    const address = await ctx.card.getAddress();
    const block = await ethers.provider.getBlock('latest');
    const expired = (block?.timestamp ?? 0) - 1;

    const staleSignature = await signMint(ctx.userA, address, {
      owner: ctx.userA.address,
      cid: CID_A,
      nonce: 9n,
      deadline: expired,
    });

    await expect(
      ctx.card
        .connect(ctx.relayer)
        .mintFor(ctx.userA.address, CID_A, 9n, expired, staleSignature),
    ).to.be.revertedWithCustomError(ctx.card, 'SignatureExpired');

    await expect(mint(ctx, ctx.userA, CID_A, 9n)).to.emit(
      ctx.card,
      'CardMinted',
    );
  });

  // ───────────────────────────────────────────────────────────
  // 9. 동작 층 — **전송·승인** 거부 경로 다섯 (S15P21A503-701)
  //
  // ADR-0015 결정 1. 다섯을 각각 본다 — `_update` 가 앞의 셋을 한 지점에서 닫아도
  // `approve` 계열 둘은 `_update` 를 지나지 않아 따로 막아야 하기 때문이다.
  //
  //   ① transferFrom
  //   ② safeTransferFrom(address,address,uint256)
  //   ③ safeTransferFrom(address,address,uint256,bytes)
  //   ④ approve
  //   ⑤ setApprovalForAll
  //
  // 🔴 **①②③ 은 소유자 본인과 제3자를 나눠서 본다.** 컨트랙트가 검사를
  //    `super._update` **앞**에 둔 이유가 후자다. 뒤에 두면 OZ 의 `_checkAuthorized` 가
  //    먼저 돌아 제3자 호출이 `ERC721InsufficientApproval` 로 실패한다 — 완료 기준은
  //    "나머지 소유권 이동을 `Soulbound()` 로 거부한다" 이므로 그 차이가 기준 미달이다.
  //    아래 제3자 테스트가 그 선택을 붙잡는다.
  // ───────────────────────────────────────────────────────────

  /** 소울바운드 테스트의 공통 준비 — userA 가 1번 토큰을 가진 상태를 만든다. */
  async function mintedCard() {
    const ctx = await deployCard();
    await mint(ctx, ctx.userA, CID_A, 1n);

    return ctx;
  }

  it('① 소유자의 transferFrom 을 Soulbound 로 거부한다', async () => {
    const ctx = await mintedCard();

    await expect(
      ctx.card
        .connect(ctx.userA)
        .transferFrom(ctx.userA.address, ctx.userB.address, 1n),
    ).to.be.revertedWithCustomError(ctx.card, 'Soulbound');
  });

  it('① 제3자의 transferFrom 도 Soulbound 로 거부한다 — OZ 에러가 아니다', async () => {
    // 검사를 super._update 앞에 둔 이유가 이것이다. 뒤에 두면 _checkAuthorized 가
    // 먼저 돌아 ERC721InsufficientApproval 이 나온다.
    const ctx = await mintedCard();

    await expect(
      ctx.card
        .connect(ctx.userB)
        .transferFrom(ctx.userA.address, ctx.userB.address, 1n),
    ).to.be.revertedWithCustomError(ctx.card, 'Soulbound');
  });

  it('② safeTransferFrom(3인자)을 Soulbound 로 거부한다', async () => {
    const ctx = await mintedCard();

    // ethers 는 오버로드를 시그니처로 구분한다.
    await expect(
      ctx.card
        .connect(ctx.userA)
        ['safeTransferFrom(address,address,uint256)'](
          ctx.userA.address,
          ctx.userB.address,
          1n,
        ),
    ).to.be.revertedWithCustomError(ctx.card, 'Soulbound');
  });

  it('② 제3자의 safeTransferFrom(3인자)도 Soulbound 로 거부한다', async () => {
    const ctx = await mintedCard();

    await expect(
      ctx.card
        .connect(ctx.userB)
        ['safeTransferFrom(address,address,uint256)'](
          ctx.userA.address,
          ctx.userB.address,
          1n,
        ),
    ).to.be.revertedWithCustomError(ctx.card, 'Soulbound');
  });

  it('③ safeTransferFrom(4인자)을 Soulbound 로 거부한다', async () => {
    const ctx = await mintedCard();

    await expect(
      ctx.card
        .connect(ctx.userA)
        ['safeTransferFrom(address,address,uint256,bytes)'](
          ctx.userA.address,
          ctx.userB.address,
          1n,
          '0x',
        ),
    ).to.be.revertedWithCustomError(ctx.card, 'Soulbound');
  });

  it('③ 제3자의 safeTransferFrom(4인자)도 Soulbound 로 거부한다', async () => {
    const ctx = await mintedCard();

    await expect(
      ctx.card
        .connect(ctx.userB)
        ['safeTransferFrom(address,address,uint256,bytes)'](
          ctx.userA.address,
          ctx.userB.address,
          1n,
          '0x',
        ),
    ).to.be.revertedWithCustomError(ctx.card, 'Soulbound');
  });

  it('④ approve 를 Soulbound 로 거부한다 — _update 를 지나지 않는 경로다', async () => {
    const ctx = await mintedCard();

    await expect(
      ctx.card.connect(ctx.userA).approve(ctx.userB.address, 1n),
    ).to.be.revertedWithCustomError(ctx.card, 'Soulbound');
  });

  it('⑤ setApprovalForAll 을 Soulbound 로 거부한다 — _update 를 지나지 않는 경로다', async () => {
    const ctx = await mintedCard();

    await expect(
      ctx.card.connect(ctx.userA).setApprovalForAll(ctx.userB.address, true),
    ).to.be.revertedWithCustomError(ctx.card, 'Soulbound');

    // false 로 끄는 것도 막힌다. 켤 수 없으니 끌 것도 없다.
    await expect(
      ctx.card.connect(ctx.userA).setApprovalForAll(ctx.userB.address, false),
    ).to.be.revertedWithCustomError(ctx.card, 'Soulbound');
  });

  it('승인이 막혀도 토큰은 소유자에게 그대로 있다', async () => {
    // 거부된 시도가 상태를 건드리지 않았음을 본다.
    const ctx = await mintedCard();

    await expect(
      ctx.card
        .connect(ctx.userA)
        .transferFrom(ctx.userA.address, ctx.userB.address, 1n),
    ).to.be.reverted;

    expect(await ctx.card.ownerOf(1n)).to.equal(ctx.userA.address);
    expect(await ctx.card.balanceOf(ctx.userA.address)).to.equal(1n);
    expect(await ctx.card.balanceOf(ctx.userB.address)).to.equal(0n);
  });

  // ───────────────────────────────────────────────────────────
  // 10. 동작 층 — 잠금 상태 (ERC-5192)
  // ───────────────────────────────────────────────────────────

  it('발행 시 Locked(tokenId) 가 방출된다', async () => {
    const ctx = await deployCard();

    await expect(mint(ctx, ctx.userA, CID_A, 1n))
      .to.emit(ctx.card, 'Locked')
      .withArgs(1n);
  });

  it('locked(tokenId) 가 true 다', async () => {
    const ctx = await mintedCard();

    expect(await ctx.card.locked(1n)).to.be.true;
  });

  it('없는 토큰의 locked() 는 ERC721NonexistentToken 으로 되돌린다', async () => {
    // EIP-5192 원문이 locked() 에 대해서만 명시적으로 요구한 것이다 —
    // "queries about them do throw". 아래 getApproved 와 의도적으로 방향이 다르다.
    const ctx = await mintedCard();

    await expect(ctx.card.locked(999n)).to.be.revertedWithCustomError(
      ctx.card,
      'ERC721NonexistentToken',
    );
  });

  it('getApproved 는 있는 토큰에도 없는 토큰에도 address(0) 이다', async () => {
    // ⚠️ 없는 토큰에 되돌리지 않는 것은 **ERC-721 원문에서 이탈하는 지점**이다.
    //    완료 기준이 "항상 address(0)" 이고, 승인이 구조적으로 불가능하므로
    //    "승인 없음" 은 없는 토큰에도 참이다. 존재 여부는 ownerOf 가 답한다.
    const ctx = await mintedCard();

    expect(await ctx.card.getApproved(1n)).to.equal(ethers.ZeroAddress);
    expect(await ctx.card.getApproved(999n)).to.equal(ethers.ZeroAddress);
  });

  it('isApprovedForAll 은 어떤 조합에도 false 다', async () => {
    const ctx = await mintedCard();

    expect(await ctx.card.isApprovedForAll(ctx.userA.address, ctx.userB.address))
      .to.be.false;
    // 자기 자신에 대해서도, 릴레이어에 대해서도 false 다.
    expect(await ctx.card.isApprovedForAll(ctx.userA.address, ctx.userA.address))
      .to.be.false;
    expect(
      await ctx.card.isApprovedForAll(ctx.userA.address, ctx.relayer.address),
    ).to.be.false;
  });

  it('소울바운드가 붙어도 발행은 그대로 된다 — 두 번째 카드까지', async () => {
    // _update 오버라이드가 발행까지 막아 버리는 사고를 잡는다. 발행은 _update 를
    // 지나는 경로이므로, 조건을 잘못 쓰면 컨트랙트 전체가 죽는다.
    const ctx = await deployCard();

    await mint(ctx, ctx.userA, CID_A, 1n);
    await mint(ctx, ctx.userB, CID_B, 2n);

    expect(await ctx.card.ownerOf(1n)).to.equal(ctx.userA.address);
    expect(await ctx.card.ownerOf(2n)).to.equal(ctx.userB.address);
    expect(await ctx.card.locked(1n)).to.be.true;
    expect(await ctx.card.locked(2n)).to.be.true;
  });

  // ───────────────────────────────────────────────────────────
  // 11. 동작 층 — 메타데이터 (tokenURI) · S15P21A503-702
  //
  // 컨트랙트는 이미지 CID 만 저장하고(ADR-0014) JSON 은 tokenURI 가 조립한다.
  // **JSON 이 IPFS 에 없으므로 여기가 틀리면 고칠 곳이 재배포뿐이다.**
  //
  // 아래가 무엇을 잡는지 한 줄로: 접두사 · 디코딩 가능성 · **키가 정확히 셋** ·
  // tokenId ↔ CID 짝 · 게이트웨이 주소 유출 · 없는 토큰.
  // ───────────────────────────────────────────────────────────

  const URI_PREFIX = 'data:application/json;base64,';

  /** 컨트랙트의 `_DESCRIPTION` 상수와 같아야 한다. 한글이라 왕복 인코딩까지 본다. */
  const DESCRIPTION = 'KBO 예측 플랫폼에서 발행한 전송 불가 카드입니다.';

  /**
   * data URI 를 풀어 JSON 객체로 돌려준다.
   *
   * ⚠️ `Buffer.from(..., 'base64')` 는 **잘못된 base64 를 조용히 삼킨다.** 그래서
   *    접두사 검사와 `JSON.parse` 를 분리해 두 번 본다 — 파싱이 터지면 조립 중
   *    따옴표나 중괄호가 빠진 것이다.
   */
  function decodeTokenUri(uri: string): Record<string, unknown> {
    expect(uri.startsWith(URI_PREFIX), `접두사가 다르다: ${uri.slice(0, 48)}`).to
      .be.true;

    return JSON.parse(
      Buffer.from(uri.slice(URI_PREFIX.length), 'base64').toString('utf8'),
    ) as Record<string, unknown>;
  }

  it('tokenURI 가 data:application/json;base64, 로 시작한다', async () => {
    const ctx = await mintedCard();

    expect(await ctx.card.tokenURI(1n)).to.match(
      /^data:application\/json;base64,/,
    );
  });

  it('디코딩하면 파싱 가능한 JSON 이다', async () => {
    const ctx = await mintedCard();

    // decodeTokenUri 안의 JSON.parse 가 터지면 이 테스트가 실패한다.
    expect(decodeTokenUri(await ctx.card.tokenURI(1n))).to.be.an('object');
  });

  it('JSON 의 키가 정확히 name·description·image 셋뿐이다', async () => {
    // 🔴 `have.property` 3번으로는 **넷째 키가 늘어난 것을 못 잡는다.**
    //    완료 기준이 "셋만" 이므로 키 목록을 통째로 비교한다. 순서까지 고정된다.
    const ctx = await mintedCard();

    expect(Object.keys(decodeTokenUri(await ctx.card.tokenURI(1n)))).to.deep.equal(
      ['name', 'description', 'image'],
    );
  });

  it('attributes 를 넣지 않는다 — 빈 배열도 넣지 않는다', async () => {
    // 위 테스트와 겹치지만 의도를 이름으로 남긴다. ADR-0015 결정 3 이 명시적으로
    // 금지한 것이라, 실패했을 때 이유가 바로 읽히는 쪽이 낫다.
    const ctx = await mintedCard();
    const json = decodeTokenUri(await ctx.card.tokenURI(1n));

    expect(json).to.not.have.property('attributes');
  });

  it('name 이 PlayerCard #<tokenId> 다', async () => {
    const ctx = await mintedCard();

    expect(decodeTokenUri(await ctx.card.tokenURI(1n)).name).to.equal(
      'PlayerCard #1',
    );
  });

  it('description 이 컨트랙트 상수 그대로다 — 한글이 왕복해도 깨지지 않는다', async () => {
    // data: URI 에 charset 파라미터를 붙이지 않은 것이 맞다 — application/json 에는
    // 그 파라미터가 정의되어 있지 않고(RFC 8259 §11) JSON 은 UTF-8 이 의무다(§8.1).
    // 이 테스트는 우리 쪽 인코딩이 왕복에서 온전한지를 본다.
    const ctx = await mintedCard();

    expect(decodeTokenUri(await ctx.card.tokenURI(1n)).description).to.equal(
      DESCRIPTION,
    );
  });

  it('image 가 ipfs://<발행에 쓴 CID> 다', async () => {
    const ctx = await mintedCard();

    expect(decodeTokenUri(await ctx.card.tokenURI(1n)).image).to.equal(
      `ipfs://${CID_A}`,
    );
  });

  it('🔴 image 에 게이트웨이 주소가 들어 있지 않다', async () => {
    // 온체인 값은 ipfs://<cid> 뿐이다 (pinata_integration.md:153-166).
    // 게이트웨이를 박으면 그것을 바꿀 때 재배포해야 한다.
    const ctx = await mintedCard();
    const image = String(decodeTokenUri(await ctx.card.tokenURI(1n)).image);

    expect(image).to.not.match(/https?:\/\//);
    expect(image.toLowerCase()).to.not.include('gateway');
    expect(image.toLowerCase()).to.not.include('pinata');
  });

  it('토큰마다 자기 tokenId 와 자기 CID 를 담는다', async () => {
    // tokenId ↔ CID 짝이 어긋나는 사고를 잡는다. 한 장만 발행해 보면
    // _cids[tokenId] 대신 마지막 CID 를 읽는 구현도 통과해 버린다.
    const ctx = await deployCard();

    await mint(ctx, ctx.userA, CID_A, 1n);
    await mint(ctx, ctx.userB, CID_B, 2n);

    const first = decodeTokenUri(await ctx.card.tokenURI(1n));
    const second = decodeTokenUri(await ctx.card.tokenURI(2n));

    expect(first.name).to.equal('PlayerCard #1');
    expect(first.image).to.equal(`ipfs://${CID_A}`);
    expect(second.name).to.equal('PlayerCard #2');
    expect(second.image).to.equal(`ipfs://${CID_B}`);
  });

  it('없는 토큰의 tokenURI 는 ERC721NonexistentToken 으로 되돌린다', async () => {
    const ctx = await mintedCard();

    await expect(ctx.card.tokenURI(999n)).to.be.revertedWithCustomError(
      ctx.card,
      'ERC721NonexistentToken',
    );
  });

  it('아직 채번되지 않은 tokenId 1 도 ERC721NonexistentToken 이다', async () => {
    // 경계. 발행 전에는 1번도 없는 토큰이다.
    const ctx = await deployCard();

    await expect(ctx.card.tokenURI(1n)).to.be.revertedWithCustomError(
      ctx.card,
      'ERC721NonexistentToken',
    );
  });

  it('없는 토큰에 대해 tokenURI 와 locked 가 같은 에러로 되돌린다', async () => {
    // 🔴 이 파일에서 "없는 토큰" 의 사유가 **한 종류**임을 고정한다.
    //    ADR-0015 §부수확정과 티켓 원문은 tokenURI 에 커스텀 NonexistentToken() 을
    //    적었지만, locked() 와의 통일을 택해 뒤집었다 (계획서 §7 결정 2).
    //    되돌리면 백엔드가 선언할 에러 조각이 하나 늘어난다.
    const ctx = await mintedCard();
    const iface = await compiledInterface();

    expect(iface.getError('NonexistentToken()')).to.equal(null);

    await expect(ctx.card.tokenURI(999n)).to.be.revertedWithCustomError(
      ctx.card,
      'ERC721NonexistentToken',
    );
    await expect(ctx.card.locked(999n)).to.be.revertedWithCustomError(
      ctx.card,
      'ERC721NonexistentToken',
    );
  });
});
