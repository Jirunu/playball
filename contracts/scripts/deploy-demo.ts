/**
 * DemoEmitter 배포 스크립트.
 *
 *   pnpm --filter contracts deploy:demo
 *   (= hardhat run scripts/deploy-demo.ts --network localhost)
 *
 * 배포한 뒤 주소·ABI·배포 블록을 `deployments/<chainId>.json` 에 기록한다.
 * 백엔드는 이 파일에서 CHAIN_CONTRACT_ADDRESS 를 읽는다.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { artifacts, ethers, network } from 'hardhat';

/** 배포할 컨트랙트 이름. artifact 이름과 같아야 한다. */
const CONTRACT_NAME = 'DemoEmitter';

/** 산출물이 쌓이는 폴더. `contracts/deployments/` (커밋 대상) */
const DEPLOYMENTS_DIR = join(__dirname, '..', 'deployments');

/** 배포 산출물 파일 한 개의 모양. 백엔드가 이 타입을 그대로 읽는다. */
interface DeploymentFile {
  chainId: number;
  network: string;
  deployedAt: string;
  contracts: Record<string, DeployedContract>;
}

interface DeployedContract {
  address: string;
  /** 인덱서가 과거 로그를 훑을 때 스캔 시작점으로 쓴다. */
  deploymentBlock: number;
  deploymentTxHash: string;
  abi: unknown[];
}

/**
 * 기존 산출물을 읽는다. 없거나 깨졌으면 빈 골격을 돌려준다.
 *
 * 왜 읽고 시작하나: 나중에 컨트랙트가 늘어나면 같은 파일에 키만 추가해야 하는데,
 * 매번 새로 쓰면 먼저 배포한 컨트랙트 정보가 날아간다.
 */
function readExisting(path: string, chainId: number, networkName: string): DeploymentFile {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as DeploymentFile;
    return { ...parsed, contracts: parsed.contracts ?? {} };
  } catch {
    return { chainId, network: networkName, deployedAt: '', contracts: {} };
  }
}

async function main(): Promise<void> {
  const { chainId } = await ethers.provider.getNetwork();
  const chainIdNumber = Number(chainId);

  console.log(`[deploy-demo] network=${network.name} chainId=${chainIdNumber}`);

  // 1) 배포
  const contract = await ethers.deployContract(CONTRACT_NAME);
  await contract.waitForDeployment();

  const address = await contract.getAddress();

  // 2) 배포 트랜잭션에서 블록 번호와 해시를 꺼낸다.
  //    deploymentTransaction() 은 아직 채굴 전 정보라 blockNumber 가 null 일 수 있으므로
  //    영수증(receipt)까지 기다려서 확정된 값을 쓴다.
  const deployTx = contract.deploymentTransaction();
  if (deployTx === null) {
    throw new Error('[deploy-demo] 배포 트랜잭션을 찾을 수 없습니다.');
  }

  const receipt = await deployTx.wait();
  if (receipt === null) {
    throw new Error('[deploy-demo] 배포 트랜잭션 영수증을 받지 못했습니다.');
  }

  // 3) 컴파일 산출물에서 ABI 를 읽는다.
  //    artifacts/ 는 gitignore 대상이므로, 백엔드가 쓸 ABI 는 이렇게 복사해 커밋해야 한다.
  const { abi } = await artifacts.readArtifact(CONTRACT_NAME);

  // 4) 파일 기록
  const outPath = join(DEPLOYMENTS_DIR, `${chainIdNumber}.json`);
  mkdirSync(dirname(outPath), { recursive: true });

  const file = readExisting(outPath, chainIdNumber, network.name);
  file.chainId = chainIdNumber;
  file.network = network.name;
  file.deployedAt = new Date().toISOString();
  file.contracts[CONTRACT_NAME] = {
    address,
    deploymentBlock: receipt.blockNumber,
    deploymentTxHash: receipt.hash,
    abi,
  };

  writeFileSync(outPath, `${JSON.stringify(file, null, 2)}\n`, 'utf8');

  console.log(`[deploy-demo] ${CONTRACT_NAME} 배포 완료`);
  console.log(`[deploy-demo]   address         = ${address}`);
  console.log(`[deploy-demo]   deploymentBlock = ${receipt.blockNumber}`);
  console.log(`[deploy-demo]   기록 위치        = ${outPath}`);
  console.log('');
  console.log('[deploy-demo] 백엔드 .env 에 아래를 넣으면 실제 체인에 붙습니다.');
  console.log('[deploy-demo]   CHAIN_ADAPTER=rpc');
  console.log('[deploy-demo]   CHAIN_RPC_URL=http://127.0.0.1:8545');
  console.log(`[deploy-demo]   CHAIN_CONTRACT_ADDRESS=${address}`);
}

// hardhat run 은 스크립트가 던진 예외를 조용히 삼키지 않지만,
// 종료 코드를 확실히 1로 만들기 위해 직접 잡아 준다.
main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
