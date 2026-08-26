import { expect } from 'chai';
import { ethers } from 'hardhat';

/**
 * DemoEmitter 검증.
 *
 * 이 테스트가 지키려는 것은 컨트랙트의 "기능"이 아니라 **이벤트 명세**다.
 * 백엔드 인덱서가 이 명세(필드명·타입·indexed 여부·topic 배치)에 맞춰 파서를 짜므로,
 * 명세가 흔들리면 인덱서가 조용히 깨진다.
 *
 * 매번 새 인메모리 체인에서 돌기 때문에 `pnpm chain:node` 가 떠 있지 않아도 된다.
 */
describe('DemoEmitter (인덱서 검증용 더미 컨트랙트)', () => {
  /** 테스트에서 반복해 쓰는 32바이트 식별자 */
  const ITEM_A = ethers.id('item-a'); // keccak256("item-a") → bytes32
  const ITEM_B = ethers.id('item-b');

  /** 배포된 컨트랙트를 돌려주는 헬퍼. 각 테스트가 깨끗한 상태에서 시작한다. */
  async function deploy() {
    return ethers.deployContract('DemoEmitter');
  }

  it('commit() 은 DemoCommitted 를 정확한 인자로 낸다', async () => {
    const demo = await deploy();

    await expect(demo.commit(ITEM_A, 1_000n))
      .to.emit(demo, 'DemoCommitted')
      .withArgs(ITEM_A, 1_000n);
  });

  it('commitMany() 는 한 트랜잭션에서 배열 길이만큼 로그를 낸다', async () => {
    const demo = await deploy();

    const tx = await demo.commitMany([ITEM_A, ITEM_B], [1n, 2n]);
    const receipt = await tx.wait();

    // 인덱서가 "한 트랜잭션 = 로그 1개"를 가정하면 여기서 깨진다.
    expect(receipt?.logs.length).to.equal(2);
  });

  it('commitMany() 는 배열 길이가 다르면 되돌린다', async () => {
    const demo = await deploy();

    await expect(demo.commitMany([ITEM_A, ITEM_B], [1n])).to.be.revertedWith(
      'DemoEmitter: length mismatch',
    );
  });

  it('itemId 가 indexed 이므로 특정 아이템만 필터링할 수 있다', async () => {
    const demo = await deploy();

    await (await demo.commit(ITEM_A, 10n)).wait();
    await (await demo.commit(ITEM_B, 20n)).wait();
    await (await demo.commit(ITEM_A, 30n)).wait();

    // 백엔드 인덱서가 쓰게 될 것과 같은 topic 필터
    const onlyItemA = await demo.queryFilter(demo.filters.DemoCommitted(ITEM_A));

    expect(onlyItemA.length).to.equal(2);
    expect(onlyItemA.map((log) => log.args.amount)).to.deep.equal([10n, 30n]);
  });

  it('로그의 topics·data 배치가 명세와 일치한다', async () => {
    const demo = await deploy();

    const receipt = await (await demo.commit(ITEM_A, 777n)).wait();
    const log = receipt!.logs[0];

    // topics[0] = 이벤트 시그니처 해시, topics[1] = indexed 인 itemId
    expect(log.topics.length).to.equal(2);
    expect(log.topics[0]).to.equal(ethers.id('DemoCommitted(bytes32,uint256)'));
    expect(log.topics[1]).to.equal(ITEM_A);

    // indexed 가 아닌 amount 는 data 에 uint256 으로 인코딩된다 (32바이트 = 66자)
    expect(log.data).to.equal(ethers.zeroPadValue(ethers.toBeHex(777n), 32));
  });

  it('emit 만 하므로 컨트랙트에 남는 상태가 없다', async () => {
    const demo = await deploy();

    await (await demo.commit(ITEM_A, 1n)).wait();

    // 스토리지 0번 슬롯이 그대로 0 — 더미 컨트랙트라는 뜻
    const slot0 = await ethers.provider.getStorage(await demo.getAddress(), 0);
    expect(BigInt(slot0)).to.equal(0n);
  });
});
