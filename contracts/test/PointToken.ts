import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect } from 'chai';
import { artifacts, ethers } from 'hardhat';
import { Interface, type InterfaceAbi } from 'ethers';

/**
 * PointToken 스텁 검증 (S15P21A503-151).
 *
 * `PredictionMarket.ts` 와 같은 이유로 기능이 아니라 **계약(ABI)** 을 지킨다.
 * 다른 점 하나: `decimals()` 는 스텁에서도 실제 값을 돌려주므로 여기서 값을 확인한다.
 * 그 값이 틀리면 FE·BE·DB 가 동시에 어긋나기 때문이다 (`PointToken.sol` 상단 주석 1번).
 */
describe('PointToken 스텁 — ABI 계약', () => {
  const ABI_PATH = join(__dirname, '..', 'abi', 'PointToken.json');

  function committedInterface(): Interface {
    return new Interface(
      JSON.parse(readFileSync(ABI_PATH, 'utf8')) as InterfaceAbi,
    );
  }

  it('abi/PointToken.json 이 컴파일 산출물과 같다', async () => {
    const { abi } = await artifacts.readArtifact('PointToken');
    const committed = JSON.parse(readFileSync(ABI_PATH, 'utf8')) as unknown;

    expect(committed).to.deep.equal(
      abi,
      'abi/PointToken.json 이 낡았다. pnpm --filter contracts export-abi 를 실행하라.',
    );
  });

  // ───────────────────────────────────────────────────────────
  // 표면 — ERC20 표준 9개 + 표준 밖 4개
  //
  // 지갑·탐색기가 ERC20 으로 인식하려면 표준 9개가 빠짐없이 있어야 한다.
  // stateMutability 를 함께 고정하는 이유는 PredictionMarket.ts 3번 주석과 같다.
  // ───────────────────────────────────────────────────────────

  const FUNCTIONS: Record<string, string> = {
    // ERC20 표준
    'name()': 'view',
    'symbol()': 'view',
    'decimals()': 'view',
    'totalSupply()': 'view',
    'balanceOf(address)': 'view',
    'allowance(address,address)': 'view',
    'transfer(address,uint256)': 'nonpayable',
    'approve(address,uint256)': 'nonpayable',
    'transferFrom(address,address,uint256)': 'nonpayable',
    // 표준 밖 — 관례를 비트는 지점 (PointToken.sol 상단 2·3번)
    'market()': 'view',
    'minter()': 'view',
    'mint(address,uint256)': 'nonpayable',
    'burnFrom(address,uint256)': 'nonpayable',
  };

  it('external 함수는 계획한 13개뿐이다', () => {
    const found: string[] = [];
    committedInterface().forEachFunction((f) => found.push(f.format('sighash')));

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
  // 이벤트 — 표준 두 종뿐
  //
  // 충전·인출 전용 이벤트를 만들지 않았다는 사실을 고정한다.
  // 하나라도 늘면 "표준 전송 이벤트만 사용한다"(S15P21A503-173 완료 기준)가 깨진다.
  // 표준 topic0 은 널리 알려진 값이라 리터럴로 박아도 안전하다.
  // ───────────────────────────────────────────────────────────

  const EVENT_TOPICS: Record<string, string> = {
    'Transfer(address,address,uint256)':
      '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
    'Approval(address,address,uint256)':
      '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925',
  };

  it('이벤트는 ERC20 표준 두 종뿐이다', () => {
    const found: string[] = [];
    committedInterface().forEachEvent((e) => found.push(e.format('sighash')));

    expect(found.sort()).to.deep.equal(Object.keys(EVENT_TOPICS).sort());
  });

  Object.entries(EVENT_TOPICS).forEach(([sighash, topicHash]) => {
    it(`${sighash} 의 topic0 이 표준값과 같다`, () => {
      expect(committedInterface().getEvent(sighash)?.topicHash).to.equal(
        topicHash,
      );
    });
  });

  // ───────────────────────────────────────────────────────────
  // decimals — 스텁에서도 실제 값
  // ───────────────────────────────────────────────────────────

  it('decimals() 가 0 이다 — 화면·DB·컨트랙트 값이 같아야 한다', async () => {
    const token = await ethers.deployContract('PointToken');

    // 이 값이 0 이 아니면 be/prisma/schema.prisma 의 BIGINT 금액 전제가 무너지고,
    // 프론트가 10 ** decimals 로 나누기 시작한다.
    expect(await token.decimals()).to.equal(0n);
  });

  it('쓰기 함수는 NotImplemented 로 되돌린다', async () => {
    const token = await ethers.deployContract('PointToken');

    await expect(
      token.mint(ethers.ZeroAddress, 1n),
    ).to.be.revertedWithCustomError(token, 'NotImplemented');
  });
});
