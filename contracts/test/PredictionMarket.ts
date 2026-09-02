import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect } from 'chai';
import { artifacts, ethers } from 'hardhat';
import { Interface, type InterfaceAbi } from 'ethers';

/**
 * PredictionMarket 스텁 검증 (S15P21A503-151).
 *
 * **이 테스트는 기능을 확인하지 않는다.** 확인할 기능이 없다 — 모든 쓰기 함수가
 * `NotImplemented` 로 되돌린다. 이 파일이 지키는 것은 **계약(ABI)** 이다.
 *
 * 왜 그것이 지킬 값어치가 있나: 백엔드는 전체 ABI 를 런타임에 들고 오지 않고
 * 필요한 조각만 문자열로 선언한다(`be/.../rpc-admin-tx.adapter.ts` 의 `ADMIN_FUNCTIONS`,
 * `rpc-chain.adapter.ts` 의 `WATCHED_EVENTS`). 백엔드 이미지에 `contracts/` 가 없기
 * 때문이다. 그 대가로 "컨트랙트가 바뀌었는데 백엔드는 모르는" 상태가 가능해진다.
 * 여기서 값을 리터럴로 못 박아 그 틈을 막는다.
 *
 * 매번 새 인메모리 체인에서 돌기 때문에 `pnpm chain:node` 가 떠 있지 않아도 된다.
 */
describe('PredictionMarket 스텁 — ABI 계약', () => {
  const ABI_PATH = join(__dirname, '..', 'abi', 'PredictionMarket.json');

  /** 커밋된 ABI 파일. 백엔드가 대조하는 바로 그 파일이다. */
  function committedInterface(): Interface {
    return new Interface(
      JSON.parse(readFileSync(ABI_PATH, 'utf8')) as InterfaceAbi,
    );
  }

  /**
   * 배포 헬퍼. constructor 인자 3개가 S15P21A503-173 에서 생겼다.
   *
   * 토큰 주소 자리에 임의 주소를 넣는다 — 이 컨트랙트는 아직 토큰을 **호출하지 않는다**
   * (저장만 한다). 실제 토큰과 이어지는 것은 `scripts/deploy-local.ts` 이고,
   * 호출은 `-184`·`-195`·`-198` 이 구현한다.
   */
  async function deployMarket() {
    const [admin, relayer, token] = await ethers.getSigners();

    return ethers.deployContract('PredictionMarket', [
      token!.address,
      admin!.address,
      relayer!.address,
    ]);
  }

  // ───────────────────────────────────────────────────────────
  // 1. 커밋된 ABI 가 최신인가
  //
  // 이걸 먼저 두는 이유: 이 테스트가 깨진 상태에서 아래 테스트들이 통과해도
  // 의미가 없다. `.sol` 만 고치고 `export-abi` 를 잊은 커밋을 잡는다.
  // ───────────────────────────────────────────────────────────

  it('abi/PredictionMarket.json 이 컴파일 산출물과 같다', async () => {
    const { abi } = await artifacts.readArtifact('PredictionMarket');
    const committed = JSON.parse(readFileSync(ABI_PATH, 'utf8')) as unknown;

    // 깨졌다면 `pnpm --filter contracts export-abi` 를 돌리면 된다.
    expect(committed).to.deep.equal(
      abi,
      'abi/PredictionMarket.json 이 낡았다. pnpm --filter contracts export-abi 를 실행하라.',
    );
  });

  // ───────────────────────────────────────────────────────────
  // 2. 관리자 함수 셀렉터 — S15P21A503-153 이 백엔드에 박아 둔 값과 같아야 한다
  //
  // -153 은 이 티켓을 기다리면 -177·-191 까지 밀리는 상황이라 시그니처를
  // **추정해서** 선언하고 먼저 진행했다(MR !67, 머지 완료).
  // 아래 세 값은 그 추정치이고, `rpc-admin-tx.adapter.spec.ts` 에도 같은 값이 있다.
  //
  // 셀렉터는 keccak256(시그니처) 의 앞 4바이트다. 인자 타입이 하나만 달라도 값이 바뀐다.
  // ───────────────────────────────────────────────────────────

  const ADMIN_SELECTORS: Record<string, string> = {
    'createEvent(bytes32,uint64,uint8,uint256,uint256)': '0xb1dadca5',
    'settle(uint256,uint8)': '0xf0d82e27',
    'cancel(uint256)': '0x40e58ee5',
  };

  Object.entries(ADMIN_SELECTORS).forEach(([sighash, selector]) => {
    it(`${sighash} 의 셀렉터가 ${selector} 다`, () => {
      const fragment = committedInterface().getFunction(sighash);

      expect(fragment).to.not.equal(null);
      expect(fragment?.selector).to.equal(selector);
    });
  });

  // ───────────────────────────────────────────────────────────
  // 3. 함수 표면 — 이름·시그니처·stateMutability 전체 고정
  //
  // stateMutability 를 함께 고정하는 이유가 중요하다. 그것은 **JSON ABI 의 일부**이고,
  // ethers 는 `view`/`pure` 로 선언된 함수를 트랜잭션이 아니라 `eth_call` 로 보낸다.
  // 즉 셀렉터가 맞아도 mutability 가 틀리면 목 어댑터가 조용히 다르게 동작한다.
  // 스텁의 본문이 전부 revert 라서 컴파일러가 "pure 로 좁혀라" 고 권하는데,
  // 그 권유를 따르면 여기서 깨진다. (컨트랙트의 `_stub()` 주석 참조)
  // ───────────────────────────────────────────────────────────

  const FUNCTIONS: Record<string, string> = {
    'createEvent(bytes32,uint64,uint8,uint256,uint256)': 'nonpayable',
    'settle(uint256,uint8)': 'nonpayable',
    'cancel(uint256)': 'nonpayable',
    'placeBetBatch((uint256,address,uint8,uint256,uint256,uint64,bytes)[])':
      'nonpayable',
    'claimFor(uint256,address,uint256,uint64,bytes)': 'nonpayable',
    'withdrawFor(address,uint256,uint256,uint64,bytes)': 'nonpayable',
    'isNonceUsed(address,uint256)': 'view',
    // 권한·의존 주소 조회 — S15P21A503-173 이 추가했다 (`-159` 에서 이관된 항목).
    // 배포 스크립트가 권한 연결을 검증하려면 읽을 수단이 있어야 한다.
    'token()': 'view',
    'admin()': 'view',
    'relayer()': 'view',
  };

  it('external 함수는 계획한 10개뿐이다', () => {
    const found: string[] = [];
    committedInterface().forEachFunction((f) => found.push(f.format('sighash')));

    // 초과도 실패시킨다. 조회용 헬퍼가 슬쩍 늘면 백엔드가 그것에 기대기 시작한다.
    expect(found.sort()).to.deep.equal(Object.keys(FUNCTIONS).sort());
  });

  Object.entries(FUNCTIONS).forEach(([sighash, mutability]) => {
    it(`${sighash} 의 stateMutability 가 ${mutability} 다`, () => {
      expect(
        committedInterface().getFunction(sighash)?.stateMutability,
      ).to.equal(mutability);
    });
  });

  // ───────────────────────────────────────────────────────────
  // 4. 이벤트 8종 — topicHash 고정
  //
  // 인덱서는 topic0 으로 로그를 골라 받는다. 이벤트 시그니처가 바뀌면 topic0 이
  // 바뀌고, 인덱서는 **에러 없이** 아무 로그도 받지 못한다. 조용한 실패라서
  // 리터럴로 못 박는 값어치가 가장 큰 곳이다.
  //
  // indexed 여부는 시그니처에 들어가지 않으므로 topicHash 로는 잡히지 않는다.
  // 그래서 아래 5번에서 따로 본다.
  // ───────────────────────────────────────────────────────────

  // 이 값들은 develop 의 be/src/clients/chain/watched-events.ts 와 같은 원천
  // (Phase 0 합의 가이드 D1)에서 나왔다. rpc-chain.adapter.spec.ts 의 FROZEN_TOPIC0 과
  // 대조해 전부 일치하는 것을 확인했다 — 어느 한쪽이 바뀌면 그쪽 테스트가 먼저 깨진다.
  const EVENT_TOPICS: Record<string, string> = {
    'EventCreated(uint256,bytes32,uint64,uint8,uint256,uint256)':
      '0xe14b7e8329ada7dd8d79ef7726e5a4c080af9c4c0f1ffa2dbf0909f8cb0375a8',
    'BetPlaced(uint256,address,uint8,uint256,uint256)':
      '0xbfcd8f4e47cc529f86cdc7eab8fb80e015a298e021fcaee72df1f76dd57cf487',
    'BetRejected(address,uint256,uint8)':
      '0x53c50020be48a1e8238c11cc7cdf97dc9cd401b6f35f0136abd8d93f9669e5b4',
    'EventSettled(uint256,uint8,uint256,uint256,uint256)':
      '0x6b978324d7d0c11d42767c875544ad834f704d4f86a36a659424b71f66dbaaad',
    'EventCancelled(uint256)':
      '0xdc3cb569b066460f4a22dffa05317bdcce5d3826382ed49a21f13e5fa2063d39',
    'Claimed(uint256,address,uint256)':
      '0x4ec90e965519d92681267467f775ada5bd214aa92c0dc93d90a5e880ce9ed026',
    'Refunded(uint256,address,uint256)':
      '0x7ca5472b7ea78c2c0141c5a12ee6d170cf4ce8ed06be3d22c8252ddfc7a6a2c4',
    'Withdrawn(address,uint256,uint256)':
      '0x92ccf450a286a957af52509bc1c9939d1a6a481783e142e41e2499f0bb66ebc6',
  };

  it('도메인 이벤트는 8종뿐이다', () => {
    const found: string[] = [];
    committedInterface().forEachEvent((e) => found.push(e.format('sighash')));

    expect(found.sort()).to.deep.equal(Object.keys(EVENT_TOPICS).sort());
  });

  Object.entries(EVENT_TOPICS).forEach(([sighash, topicHash]) => {
    it(`${sighash} 의 topic0 이 고정값과 같다`, () => {
      expect(committedInterface().getEvent(sighash)?.topicHash).to.equal(
        topicHash,
      );
    });
  });

  // ───────────────────────────────────────────────────────────
  // 5. indexed 배치
  //
  // indexed 는 topicHash 에 반영되지 않는다. 그런데 틀리면 디코딩이 조용히 어긋난다 —
  // 값이 topics 로 갈지 data 로 갈지가 달라지기 때문이다.
  // (`rpc-chain.adapter.spec.ts` 가 DemoCommitted 에 대해 같은 이유로 같은 검사를 한다)
  // ───────────────────────────────────────────────────────────

  const INDEXED: Record<string, string[]> = {
    EventCreated: ['eventId'],
    BetPlaced: ['eventId', 'bettor'],
    // eventId 가 없다 — 서명 검증 전에 거절되는 항목은 대상 이벤트를 신뢰할 수 없다.
    BetRejected: ['bettor'],
    EventSettled: ['eventId'],
    EventCancelled: ['eventId'],
    Claimed: ['eventId', 'user'],
    Refunded: ['eventId', 'user'],
    Withdrawn: ['user'],
  };

  Object.entries(INDEXED).forEach(([name, indexedNames]) => {
    it(`${name} 의 indexed 인자가 [${indexedNames.join(', ')}] 다`, () => {
      const actual = committedInterface()
        .getEvent(name)
        ?.inputs.filter((input) => input.indexed)
        .map((input) => input.name);

      expect(actual).to.deep.equal(indexedNames);
    });
  });

  // ───────────────────────────────────────────────────────────
  // 6. 커스텀 에러 — S15P21A503-153 코멘트 2번이 요청한 항목
  //
  // "관리자 권한 실패를 지금은 REVERTED 하나로 뭉쳐서 detail 에 사유 문자열만 담고
  // 있습니다. 사유 문자열이나 커스텀 에러가 확정되면 AdminTxFailure 에 NOT_ADMIN 을
  // 쪼개겠습니다." → 커스텀 에러로 확정했고, 그 셀렉터를 여기서 고정한다.
  //
  // 전체 목록을 고정하지 않는다. 후속 티켓이 구현하면서 에러를 **추가**하는 것은
  // 정상이고, 그때마다 이 테스트를 고치게 만들면 테스트가 방해물이 된다.
  // 백엔드가 실제로 분기할 값만 못 박는다.
  // ───────────────────────────────────────────────────────────

  const ERROR_SELECTORS: Record<string, string> = {
    'NotAdmin()': '0x7bfa4b9f',
    'NotRelayer()': '0xc64891a5',
    'NonceAlreadyUsed()': '0x1fb09b80',
    'SignatureExpired()': '0x0819bdcd',
    'AlreadyClaimed()': '0x646cf558',
  };

  Object.entries(ERROR_SELECTORS).forEach(([sighash, selector]) => {
    it(`error ${sighash} 의 셀렉터가 ${selector} 다`, () => {
      expect(committedInterface().getError(sighash)?.selector).to.equal(
        selector,
      );
    });
  });

  // ───────────────────────────────────────────────────────────
  // 7. 완료 기준 — "B가 ABI만으로 목 어댑터를 만들 수 있다"
  // ───────────────────────────────────────────────────────────

  it('커밋된 ABI 만으로 인코딩·디코딩이 성립한다', () => {
    const iface = committedInterface();

    // 관리자 경로: 인자를 실어 calldata 를 만들 수 있어야 한다.
    const calldata = iface.encodeFunctionData('settle', [1n, 2]);
    expect(calldata.slice(0, 10)).to.equal('0xf0d82e27');
    expect(iface.decodeFunctionData('settle', calldata)[0]).to.equal(1n);

    // 릴레이어 경로: 구조체 배열이 인코딩돼야 목 릴레이어를 만들 수 있다.
    // 이 한 줄이 통과하지 않으면 -186(배치 릴레이어)이 시작할 수 없다.
    expect(
      iface.encodeFunctionData('placeBetBatch', [
        [
          {
            eventId: 1n,
            bettor: ethers.ZeroAddress,
            optionIndex: 0,
            amount: 1_000n,
            nonce: 7n,
            deadline: 1_800_000_000n,
            signature: '0x00',
          },
        ],
      ]),
    ).to.be.a('string');

    // 인덱서 경로: 로그를 디코딩할 수 있어야 한다.
    const created = iface.getEvent('EventCreated');
    expect(created).to.not.equal(null);
    const encodedLog = iface.encodeEventLog(created!, [
      1n,
      ethers.id('meta'),
      1_800_000_000n,
      2,
      1_000n,
      10_000n,
    ]);
    const decoded = iface.decodeEventLog(
      created!,
      encodedLog.data,
      encodedLog.topics,
    );
    expect(decoded.optionCount).to.equal(2n);

    // 정산 로그: 인덱서가 산식에 쓸 값 셋을 다 꺼낼 수 있어야 한다.
    const settled = iface.getEvent('EventSettled');
    expect(settled).to.not.equal(null);
    const settledLog = iface.encodeEventLog(settled!, [
      1n,
      1,
      100_000n,
      40_000n,
      5_000n,
    ]);
    const settledArgs = iface.decodeEventLog(
      settled!,
      settledLog.data,
      settledLog.topics,
    );
    expect(settledArgs.totalPool).to.equal(100_000n);
    expect(settledArgs.winnerPool).to.equal(40_000n);
    expect(settledArgs.rake).to.equal(5_000n);
  });

  // ───────────────────────────────────────────────────────────
  // 8. 스텁이라는 사실
  // ───────────────────────────────────────────────────────────

  it('쓰기 함수는 NotImplemented 로 되돌린다', async () => {
    const market = await deployMarket();

    await expect(market.cancel(1n)).to.be.revertedWithCustomError(
      market,
      'NotImplemented',
    );
  });

  it('isNonceUsed 는 스텁에서도 답한다 — 쓰인 논스가 없으므로 전부 false', async () => {
    const market = await deployMarket();
    const [signer] = await ethers.getSigners();

    // 비트맵은 순서를 요구하지 않는다. 큰 값·작은 값 모두 조회만은 성립해야 한다.
    expect(await market.isNonceUsed(signer!.address, 0n)).to.equal(false);
    expect(await market.isNonceUsed(signer!.address, 255n)).to.equal(false);
    expect(await market.isNonceUsed(signer!.address, 2n ** 255n)).to.equal(
      false,
    );
  });

  // ───────────────────────────────────────────────────────────
  // 9. 권한·의존 주소 — S15P21A503-173 (`-159` 에서 이관된 항목 3)
  //
  // 저장만 확인한다. 이 주소들로 **판정하는** 코드는 아직 없다 —
  // `onlyAdmin`·`onlyRelayer` 와 토큰 호출은 후속 티켓의 몫이다.
  // ───────────────────────────────────────────────────────────

  it('constructor 가 token·admin·relayer 를 저장한다', async () => {
    const [admin, relayer, token] = await ethers.getSigners();
    const market = await deployMarket();

    expect(await market.token()).to.equal(token!.address);
    expect(await market.admin()).to.equal(admin!.address);
    expect(await market.relayer()).to.equal(relayer!.address);
  });

  it('세 인자 중 하나라도 0 주소면 배포를 거부한다', async () => {
    const [admin, relayer, token] = await ethers.getSigners();
    const factory = await ethers.getContractFactory('PredictionMarket');

    // 0 주소가 들어가면 그 경로는 영구히 죽는다 — immutable 이라 고칠 수 없고,
    // 컨트랙트를 다시 배포해야 한다. 그래서 배포 시점에 막는다.
    for (const args of [
      [ethers.ZeroAddress, admin!.address, relayer!.address],
      [token!.address, ethers.ZeroAddress, relayer!.address],
      [token!.address, admin!.address, ethers.ZeroAddress],
    ]) {
      await expect(
        factory.deploy(args[0]!, args[1]!, args[2]!),
      ).to.be.revertedWithCustomError(factory, 'ZeroAddress');
    }
  });
});
