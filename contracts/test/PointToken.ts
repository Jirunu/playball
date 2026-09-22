import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect } from 'chai';
import { artifacts, ethers } from 'hardhat';
import { Interface, type InterfaceAbi } from 'ethers';

/**
 * PointToken 검증.
 *
 * 두 층으로 나뉜다.
 *
 *   1. **계약(ABI)** — S15P21A503-151 이 확정한 표면을 지킨다. 백엔드는 전체 ABI 를
 *      런타임에 들고 오지 않고 필요한 조각만 문자열로 선언하므로(`watched-events.ts`),
 *      컨트랙트가 바뀌었는데 백엔드가 모르는 상태가 가능하다. 여기서 값을 못 박아 막는다.
 *   2. **동작** — S15P21A503-173 이 채운 본문. 잔액이 실제로 움직이는지,
 *      권한이 실제로 막는지 본다.
 *
 * 매번 새 인메모리 체인에서 돌기 때문에 `pnpm chain:node` 가 떠 있지 않아도 된다.
 */
describe('PointToken', () => {
  const ABI_PATH = join(__dirname, '..', 'abi', 'PointToken.json');

  function committedInterface(): Interface {
    return new Interface(
      JSON.parse(readFileSync(ABI_PATH, 'utf8')) as InterfaceAbi,
    );
  }

  /**
   * 배포 헬퍼.
   *
   * 계정 배정은 `scripts/deploy-local.ts` 와 같은 순서다 —
   * #0 관리자(= 민터), #1 릴레이어, #2 이후는 일반 사용자.
   */
  async function deployToken() {
    const [admin, relayer, userA, userB] = await ethers.getSigners();
    const token = await ethers.deployContract('PointToken', [admin!.address]);

    return { token, admin: admin!, relayer: relayer!, userA: userA!, userB: userB! };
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
  // 표면 — ERC20 표준 9개 + 표준 밖 5개
  //
  // 지갑·탐색기가 ERC20 으로 인식하려면 표준 9개가 빠짐없이 있어야 한다.
  // stateMutability 를 함께 고정하는 이유는 PredictionMarket.ts 3번 주석과 같다 —
  // 그 값은 JSON ABI 의 일부이고, ethers 는 view/pure 를 트랜잭션이 아니라
  // eth_call 로 보낸다. 조회 함수를 pure 로 좁히면 커밋된 ABI 가 거짓이 된다.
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
    // 권한 설정 — S15P21A503-173 이 추가했다. 배포 후 1회만 부른다.
    'setMarket(address)': 'nonpayable',
  };

  it('external 함수는 계획한 14개뿐이다', () => {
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
  // 표시값 — decimals 가 틀리면 네 계층이 동시에 어긋난다
  // ───────────────────────────────────────────────────────────

  it('decimals() 가 0 이다 — 화면·DB·컨트랙트 값이 같아야 한다', async () => {
    const { token } = await deployToken();

    // 이 값이 0 이 아니면 be/prisma/schema.prisma 의 BIGINT 금액 전제가 무너지고,
    // 프론트가 10 ** decimals 로 나누기 시작한다.
    expect(await token.decimals()).to.equal(0n);
  });

  it('name·symbol 이 Point·PNT 다', async () => {
    const { token } = await deployToken();

    expect(await token.name()).to.equal('Point');
    expect(await token.symbol()).to.equal('PNT');
  });

  // ───────────────────────────────────────────────────────────
  // 권한 저장 — S15P21A503-159 에서 이관된 항목 1·2
  // ───────────────────────────────────────────────────────────

  describe('권한 저장', () => {
    it('constructor 가 민터를 저장하고, market 은 아직 비어 있다', async () => {
      const { token, admin } = await deployToken();

      expect(await token.minter()).to.equal(admin.address);
      expect(await token.market()).to.equal(ethers.ZeroAddress);
    });

    it('민터가 0 주소면 배포를 거부한다', async () => {
      const factory = await ethers.getContractFactory('PointToken');

      // immutable 이라 배포 후에는 고칠 수 없다. 그래서 배포 시점에 막는다.
      await expect(
        factory.deploy(ethers.ZeroAddress),
      ).to.be.revertedWithCustomError(factory, 'ZeroAddress');
    });

    it('민터만 setMarket 을 부를 수 있다', async () => {
      const { token, relayer, userA } = await deployToken();

      await expect(
        token.connect(userA).setMarket(relayer.address),
      ).to.be.revertedWithCustomError(token, 'NotMinter');
    });

    it('setMarket 은 0 주소를 거부한다', async () => {
      const { token } = await deployToken();

      await expect(
        token.setMarket(ethers.ZeroAddress),
      ).to.be.revertedWithCustomError(token, 'ZeroAddress');
    });

    it('setMarket 은 한 번만 통과한다 — 이후 영구 잠금', async () => {
      const { token, userA, userB } = await deployToken();

      await token.setMarket(userA.address);
      expect(await token.market()).to.equal(userA.address);

      await expect(
        token.setMarket(userB.address),
      ).to.be.revertedWithCustomError(token, 'MarketAlreadySet');

      // 실패한 트랜잭션이 값을 흔들지 않았다는 것까지 본다.
      expect(await token.market()).to.equal(userA.address);
    });
  });

  // ───────────────────────────────────────────────────────────
  // 발행 — 충전 경로 (S15P21A503-174)
  // ───────────────────────────────────────────────────────────

  describe('mint', () => {
    it('민터가 발행하면 잔액·총발행량이 늘고 Transfer(0x0 → to) 가 난다', async () => {
      const { token, userA } = await deployToken();

      await expect(token.mint(userA.address, 1_000n))
        .to.emit(token, 'Transfer')
        .withArgs(ethers.ZeroAddress, userA.address, 1_000n);

      expect(await token.balanceOf(userA.address)).to.equal(1_000n);
      expect(await token.totalSupply()).to.equal(1_000n);
    });

    it('민터가 아니면 발행할 수 없다', async () => {
      const { token, userA } = await deployToken();

      // 이것이 뚫리면 누구나 포인트를 무한히 찍을 수 있다.
      await expect(
        token.connect(userA).mint(userA.address, 1n),
      ).to.be.revertedWithCustomError(token, 'NotMinter');
    });

    it('0 주소로는 발행할 수 없다', async () => {
      const { token } = await deployToken();

      // S15P21A503-713 전에는 ZeroAddress() 였다. OZ ERC20 상속으로 바꾸면서
      // 발행·전송 경로의 수신자 검사가 OZ `_mint`/`_transfer` 안으로 들어갔다.
      // 되돌아가는 조건은 같고 사유 셀렉터만 달라졌다.
      await expect(
        token.mint(ethers.ZeroAddress, 1n),
      ).to.be.revertedWithCustomError(token, 'ERC20InvalidReceiver');
    });
  });

  // ───────────────────────────────────────────────────────────
  // 사용자 간 전송 차단
  //
  // 세 함수를 함께 막지 않으면 우회로가 남는다 — transfer 만 막아도
  // approve → 제3자 transferFrom 으로 같은 이전이 성립한다. 그래서 셋을 다 본다.
  // 이 절이 뚫리면 클로즈드 포인트("서비스 밖으로 나가지 않는다")가 깨진다.
  // ───────────────────────────────────────────────────────────

  describe('사용자 간 전송 차단', () => {
    it('사용자는 transfer 로 남에게 보낼 수 없다', async () => {
      const { token, userA, userB } = await deployToken();
      await token.mint(userA.address, 1_000n);

      await expect(
        token.connect(userA).transfer(userB.address, 1n),
      ).to.be.revertedWithCustomError(token, 'NotMarket');

      expect(await token.balanceOf(userA.address)).to.equal(1_000n);
      expect(await token.balanceOf(userB.address)).to.equal(0n);
    });

    it('관리자(민터)도 transfer 로 옮길 수 없다', async () => {
      const { token, admin, userB } = await deployToken();
      await token.mint(admin.address, 1_000n);

      await expect(
        token.connect(admin).transfer(userB.address, 1n),
      ).to.be.revertedWithCustomError(token, 'NotMarket');
    });

    it('approve 는 항상 거부된다 — 우회로를 만들지 않는다', async () => {
      const { token, userA, userB } = await deployToken();
      await token.mint(userA.address, 1_000n);

      await expect(
        token.connect(userA).approve(userB.address, 400n),
      ).to.be.revertedWithCustomError(token, 'TransfersDisabled');

      // 승인이 저장되지 않으므로 allowance 는 계속 0 이다.
      expect(await token.allowance(userA.address, userB.address)).to.equal(0n);
    });

    it('승인이 없으니 제3자 transferFrom 도 막힌다', async () => {
      const { token, userA, userB } = await deployToken();
      await token.mint(userA.address, 1_000n);

      await expect(
        token.connect(userB).transferFrom(userA.address, userB.address, 1n),
      ).to.be.revertedWithCustomError(token, 'NotMarket');
    });
  });

  // ───────────────────────────────────────────────────────────
  // 고정 operator — 이탈 2의 본체 (ADR-0005 결정 2)
  //
  // 잔액을 움직일 수 있는 것은 마켓뿐이다. 이 절이 깨지면 베팅·수령·인출이
  // 전부 성립하지 않는다 — 사용자는 가스를 낼 수 없어 스스로 옮길 수 없고,
  // approve 트랜잭션은 대납할 수도 없기 때문이다.
  // ───────────────────────────────────────────────────────────

  describe('고정 operator', () => {
    it('마켓은 approve 없이 사용자 잔액을 걷어 간다 (베팅 예치)', async () => {
      const { token, relayer, userA, userB } = await deployToken();
      await token.mint(userA.address, 1_000n);
      // 실제 마켓 컨트랙트 대신 계정 하나를 operator 로 세운다 —
      // 토큰이 보는 것은 msg.sender 뿐이므로 계약상 같은 상황이다.
      await token.setMarket(relayer.address);

      expect(await token.allowance(userA.address, relayer.address)).to.equal(0n);

      await expect(
        token.connect(relayer).transferFrom(userA.address, userB.address, 600n),
      )
        .to.emit(token, 'Transfer')
        .withArgs(userA.address, userB.address, 600n);

      expect(await token.balanceOf(userA.address)).to.equal(400n);
      // 승인을 쓰지 않았으므로 allowance 는 여전히 0 이다.
      expect(await token.allowance(userA.address, relayer.address)).to.equal(0n);
    });

    it('마켓은 transfer 로 지급할 수 있다 (배당·환불)', async () => {
      const { token, relayer, userA } = await deployToken();
      await token.setMarket(relayer.address);
      // 마켓 잔액은 베팅 예치로 쌓이지만, 여기서는 발행으로 대신 채운다.
      await token.mint(relayer.address, 500n);

      await expect(token.connect(relayer).transfer(userA.address, 500n))
        .to.emit(token, 'Transfer')
        .withArgs(relayer.address, userA.address, 500n);

      expect(await token.balanceOf(userA.address)).to.equal(500n);
      expect(await token.totalSupply()).to.equal(500n);
    });

    it('마켓이어도 잔액보다 많이 옮길 수는 없다', async () => {
      const { token, relayer, userA, userB } = await deployToken();
      await token.mint(userA.address, 10n);
      await token.setMarket(relayer.address);

      await expect(
        token.connect(relayer).transferFrom(userA.address, userB.address, 11n),
      ).to.be.revertedWithCustomError(token, 'ERC20InsufficientBalance');
    });

    it('마켓이어도 0 주소로는 보낼 수 없다 — 소각은 burnFrom 하나로 좁힌다', async () => {
      const { token, relayer, userA } = await deployToken();
      await token.mint(userA.address, 10n);
      await token.setMarket(relayer.address);

      await expect(
        token
          .connect(relayer)
          .transferFrom(userA.address, ethers.ZeroAddress, 1n),
      ).to.be.revertedWithCustomError(token, 'ERC20InvalidReceiver');
    });
  });

  // ───────────────────────────────────────────────────────────
  // 소각 — 인출 경로 (S15P21A503-198). 완료 기준 "마켓이 소각 권한자"
  // ───────────────────────────────────────────────────────────

  describe('burnFrom', () => {
    it('마켓이 소각하면 잔액·총발행량이 줄고 Transfer(from → 0x0) 가 난다', async () => {
      const { token, relayer, userA } = await deployToken();
      await token.mint(userA.address, 1_000n);
      await token.setMarket(relayer.address);

      await expect(token.connect(relayer).burnFrom(userA.address, 250n))
        .to.emit(token, 'Transfer')
        .withArgs(userA.address, ethers.ZeroAddress, 250n);

      expect(await token.balanceOf(userA.address)).to.equal(750n);
      expect(await token.totalSupply()).to.equal(750n);
    });

    it('마켓이 아니면 소각할 수 없다 — 민터도 못 한다', async () => {
      const { token, admin, relayer, userA } = await deployToken();
      await token.mint(userA.address, 1_000n);
      await token.setMarket(relayer.address);

      // 관리자(= 민터)에게도 소각 권한을 주지 않았다. 인출은 마켓 경유로만 일어난다.
      await expect(
        token.connect(admin).burnFrom(userA.address, 1n),
      ).to.be.revertedWithCustomError(token, 'NotMarket');
      await expect(
        token.connect(userA).burnFrom(userA.address, 1n),
      ).to.be.revertedWithCustomError(token, 'NotMarket');
    });

    it('market 이 설정되기 전에는 아무도 소각할 수 없다', async () => {
      const { token, admin, userA } = await deployToken();
      await token.mint(userA.address, 1_000n);

      await expect(
        token.connect(admin).burnFrom(userA.address, 1n),
      ).to.be.revertedWithCustomError(token, 'NotMarket');
    });

    it('잔액보다 많이 소각할 수 없다', async () => {
      const { token, relayer, userA } = await deployToken();
      await token.mint(userA.address, 10n);
      await token.setMarket(relayer.address);

      await expect(
        token.connect(relayer).burnFrom(userA.address, 11n),
      ).to.be.revertedWithCustomError(token, 'ERC20InsufficientBalance');
    });
  });
});
