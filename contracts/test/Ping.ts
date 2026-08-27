import { expect } from 'chai';
import { ethers, network } from 'hardhat';

/**
 * 툴체인 스모크 테스트.
 *
 * 이 파일 하나가 통과하면 아래가 전부 정상이라는 뜻입니다.
 *   solc 컴파일 → TypeChain 타입 생성 → ethers v6 배포 → chai matchers 단언
 *
 * 실제 기능 컨트랙트 작업이 시작되면 `contracts/Ping.sol` 과 함께 삭제해도 됩니다.
 */
describe('Ping (툴체인 스모크 테스트)', () => {
  it('로컬 체인의 chainId 가 31337 이다', async () => {
    // hardhat.config.ts 에 적어 둔 값
    expect(network.config.chainId).to.equal(31337);

    // 실제로 붙은 체인이 응답하는 값 (설정이 먹었는지 확인)
    const { chainId } = await ethers.provider.getNetwork();
    expect(chainId).to.equal(31337n);
  });

  it('배포 직후 count 는 0 이다', async () => {
    const ping = await ethers.deployContract('Ping');

    expect(await ping.count()).to.equal(0n);
  });

  it('ping() 은 count 를 1 올리고 Pinged 이벤트를 낸다', async () => {
    const [caller] = await ethers.getSigners();
    const ping = await ethers.deployContract('Ping');

    await expect(ping.ping()).to.emit(ping, 'Pinged').withArgs(caller.address, 1n);

    expect(await ping.count()).to.equal(1n);
  });
});
