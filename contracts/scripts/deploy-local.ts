/**
 * 로컬 체인(31337) 슬라이스 컨트랙트 배포 스크립트. (S15P21A503-159)
 *
 *   pnpm chain:node          # 터미널 1 — 노드를 띄워 둔다
 *   pnpm chain:deploy:local  # 터미널 2 — 이 스크립트
 *
 * `PointToken` · `PredictionMarket` 을 배포하고 주소·배포블록·txHash·ABI 를
 * `deployments/<chainId>.json` 에 기록한다. 백엔드는 그 값을 `.env` 로 받아
 * `CHAIN_ADAPTER=rpc` 로 전환한다.
 *
 * ─────────────────────────────────────────────────────────────
 * 권한 연결 — S15P21A503-173 이 채웠다.
 *
 * `-159`(이 스크립트를 만든 티켓)는 권한을 연결할 수 없었다. 두 컨트랙트에
 * constructor 도 setter 도 없어서 값을 넣을 경로가 존재하지 않았다.
 * `-173` 이 그 경로를 만들었으므로 여기서 순서대로 연결한다.
 *
 *   ① PointToken 배포            constructor(minter)                    민터 = 관리자
 *   ② PredictionMarket 배포       constructor(token, admin, relayer)
 *   ③ token.setMarket(마켓주소)    민터만 · 1회만 (이후 되돌릴 수 없다)
 *
 * ③ 이 필요한 이유는 순환 참조다 — 토큰을 배포하는 시점에 마켓이 아직 없다.
 * 반대 방향(마켓 → 토큰)은 ② 시점에 토큰이 이미 있으므로 constructor 로 끝난다.
 * 자세한 근거는 PointToken.sol 상단 주석과 ADR-0005.
 *
 * 연결 후 다섯 값(`market`·`minter`·`token`·`admin`·`relayer`)을 **실제로 읽어**
 * 기대값과 비교하고, 하나라도 다르면 배포를 실패시킨다. `decimals !== 0` 을
 * 실패로 치는 것과 같은 판단이다 — 어긋난 배포를 성공으로 보고하면 그 주소를
 * 백엔드가 `.env` 에 넣는다.
 * ─────────────────────────────────────────────────────────────
 *
 * `deploy-demo.ts` 는 건드리지 않았다. 그쪽은 `DemoEmitter` 전용이고
 * `-178` 이 삭제할 예정이라(S15P21A503-151 결과 문서 §4-4) 얹으면 지울 수 없게 된다.
 * 산출물 형식(`DeploymentFile`)과 병합 동작만 같은 모양으로 맞춘다.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { artifacts, ethers, network } from 'hardhat';

/** 산출물이 쌓이는 폴더. `contracts/deployments/` (커밋 대상) */
const DEPLOYMENTS_DIR = join(__dirname, '..', 'deployments');

/**
 * 배포 산출물 파일 한 개의 모양. `deploy-demo.ts` 와 같은 형식이다 —
 * 같은 파일에 키를 더하므로 어긋나면 안 된다.
 */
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
 * 배포 후 상태를 읽어 보기 위한 최소 표면.
 *
 * TypeChain 산출물(`typechain-types/`)을 쓰지 않는 이유: 그쪽은 gitignore 대상이라
 * 컴파일 순서에 타입이 묶인다. 쓰는 함수가 다섯 개뿐이므로 여기서 좁힌다 —
 * `be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts` 와 같은 판단이다.
 */
interface PointTokenView {
  decimals(): Promise<bigint>;
  market(): Promise<string>;
  minter(): Promise<string>;
}

interface PredictionMarketView {
  isNonceUsed(account: string, nonce: bigint): Promise<boolean>;
  token(): Promise<string>;
  admin(): Promise<string>;
  relayer(): Promise<string>;
}

/**
 * 읽은 값이 기대값과 같은지 본다. 다르면 배포를 실패시킨다.
 *
 * 주소 비교라 대소문자를 눌러서 본다 — ethers 는 체크섬 대문자를 섞어 돌려주지만
 * 인자로 들어온 쪽이 다른 표기일 수 있다.
 */
function assertAddress(label: string, actual: string, expected: string): void {
  if (actual.toLowerCase() !== expected.toLowerCase()) {
    throw new Error(
      `[deploy-local] ${label} 가 ${actual} 입니다. ${expected} 여야 합니다.`,
    );
  }
}

/**
 * 기존 산출물을 읽는다. 없거나 깨졌으면 빈 골격을 돌려준다.
 *
 * 왜 읽고 시작하나: `DemoEmitter` 가 이미 같은 파일에 들어 있다. 새로 쓰면 날아간다.
 */
function readExisting(
  path: string,
  chainId: number,
  networkName: string,
): DeploymentFile {
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as DeploymentFile;
    return { ...parsed, contracts: parsed.contracts ?? {} };
  } catch {
    return { chainId, network: networkName, deployedAt: '', contracts: {} };
  }
}

/**
 * 컨트랙트 하나를 배포하고 산출물 항목을 만든다.
 *
 * @param args constructor 인자. S15P21A503-173 이 두 컨트랙트에 constructor 를
 *             추가하면서 필요해졌다 (그전에는 둘 다 인자가 없었다).
 */
async function deployOne(
  name: string,
  args: unknown[],
): Promise<DeployedContract> {
  const contract = await ethers.deployContract(name, args);
  await contract.waitForDeployment();

  // deploymentTransaction() 은 아직 채굴 전 정보라 blockNumber 가 null 일 수 있다.
  // 영수증까지 기다려서 확정된 값을 쓴다. (deploy-demo.ts 와 같은 처리)
  const deployTx = contract.deploymentTransaction();
  if (deployTx === null) {
    throw new Error(`[deploy-local] ${name} 배포 트랜잭션을 찾을 수 없습니다.`);
  }

  const receipt = await deployTx.wait();
  if (receipt === null) {
    throw new Error(`[deploy-local] ${name} 배포 영수증을 받지 못했습니다.`);
  }

  // artifacts/ 는 gitignore 대상이므로, 백엔드가 쓸 ABI 는 이렇게 복사해 커밋해야 한다.
  const { abi } = await artifacts.readArtifact(name);

  return {
    address: await contract.getAddress(),
    deploymentBlock: receipt.blockNumber,
    deploymentTxHash: receipt.hash,
    abi,
  };
}

async function main(): Promise<void> {
  // `hardhat run` 은 --network 를 안 주면 인메모리 체인(name='hardhat')에 배포한다.
  // chainId 가 똑같이 31337 이라 chainId 검사로는 못 걸러진다. 그대로 두면
  // 스크립트가 끝나는 순간 사라지는 체인의 주소를 산출물에 적게 된다.
  if (network.name !== 'localhost') {
    throw new Error(
      `[deploy-local] --network localhost 로 실행해야 합니다 (현재: ${network.name}).\n` +
        '            인메모리 체인에 배포하면 주소가 즉시 사라집니다.\n' +
        '            먼저 `pnpm chain:node` 로 노드를 띄우고 `pnpm chain:deploy:local` 을 쓰세요.',
    );
  }

  const { chainId } = await ethers.provider.getNetwork();
  const chainIdNumber = Number(chainId);

  console.log(
    `[deploy-local] network=${network.name} chainId=${chainIdNumber}`,
  );

  // ── 계정 배정 ──────────────────────────────────────────────
  // `env.schema.ts` 가 admin 과 relayer 를 서로 다른 계정으로 요구한다. 키는 그 둘뿐이고,
  // **민터는 관리자와 같은 계정**이다 (ADR-0005 §근거 4). 그래서 계정 2개면 충분하다.
  // (`-159` 는 Account #2 를 "minter 예정" 으로 예약했는데, ADR이 민터 = 관리자로
  //  확정했으므로 `-173` 이 그 줄을 지웠다.)
  const signers = await ethers.getSigners();
  const [admin, relayer] = signers;
  if (admin === undefined || relayer === undefined) {
    throw new Error(
      '[deploy-local] 계정이 2개 미만입니다. `pnpm chain:node` 로 띄운 노드인지 확인하세요.',
    );
  }

  // ── 배포 ───────────────────────────────────────────────────
  // 순서가 중요하다. 마켓이 토큰 주소를 constructor 로 받으므로 토큰이 먼저다.
  // 반대 방향은 배포 후 setMarket 으로 잇는다 (파일 상단 주석 ①②③).
  const token = await deployOne('PointToken', [admin.address]);
  const market = await deployOne('PredictionMarket', [
    token.address,
    admin.address,
    relayer.address,
  ]);

  const deployed: Record<string, DeployedContract> = {
    PointToken: token,
    PredictionMarket: market,
  };

  for (const [name, entry] of Object.entries(deployed)) {
    console.log(
      `[deploy-local] ${name.padEnd(16)} ${entry.address}  (block ${entry.deploymentBlock})`,
    );
  }

  // ── 배포된 바이트코드를 실제로 읽어 확인한다 ────────────────
  // 커밋된 ABI 로 배포물을 호출해 보는 것 자체가 검증이다.
  // 조회 함수가 응답하면 "선언한 ABI 와 배포한 코드가 같다" 는 뜻이다.
  const tokenView = (await ethers.getContractAt(
    'PointToken',
    token.address,
  )) as unknown as PointTokenView;

  const marketView = (await ethers.getContractAt(
    'PredictionMarket',
    market.address,
  )) as unknown as PredictionMarketView;

  const decimals = Number(await tokenView.decimals());
  if (decimals !== 0) {
    // FE·BE·DB 가 동시에 기대는 값이다. 틀리면 배포를 성공으로 치면 안 된다.
    throw new Error(
      `[deploy-local] PointToken.decimals() 가 ${decimals} 입니다. 0 이어야 합니다.`,
    );
  }

  // ── 권한 연결 ③ — 고정 operator 지정 ───────────────────────
  // 민터(= 관리자)만 부를 수 있고 한 번만 통과한다. 두 번째 호출은 MarketAlreadySet 이다.
  // 노드를 리셋하지 않고 이 스크립트를 다시 돌리면 토큰도 새로 배포되므로 충돌하지 않는다.
  const tokenAsMinter = await ethers.getContractAt(
    'PointToken',
    token.address,
    admin,
  );
  const setMarketTx = await tokenAsMinter.setMarket(market.address);
  await setMarketTx.wait();
  console.log(`[deploy-local] setMarket 완료 (tx ${setMarketTx.hash})`);

  const marketOperator = await tokenView.market();
  const tokenMinter = await tokenView.minter();

  // 연결 결과를 실제로 읽어 대조한다. 하나라도 다르면 배포를 실패로 본다 —
  // 어긋난 주소를 성공으로 보고하면 백엔드가 그것을 `.env` 에 넣는다.
  assertAddress('PointToken.market()', marketOperator, market.address);
  assertAddress('PointToken.minter()', tokenMinter, admin.address);
  assertAddress('PredictionMarket.token()', await marketView.token(), token.address);
  assertAddress('PredictionMarket.admin()', await marketView.admin(), admin.address);
  assertAddress(
    'PredictionMarket.relayer()',
    await marketView.relayer(),
    relayer.address,
  );

  // 논스 비트맵 조회. 배포 직후이므로 반드시 false 여야 한다.
  const nonceUsed = await marketView.isNonceUsed(admin.address, 0n);
  if (nonceUsed) {
    throw new Error(
      '[deploy-local] 배포 직후인데 isNonceUsed(admin, 0) 가 true 입니다.',
    );
  }

  console.log('[deploy-local] 조회 함수 응답 확인 — 커밋된 ABI 와 배포 코드가 일치합니다.');

  // ── 산출물 기록 ────────────────────────────────────────────
  const outPath = join(DEPLOYMENTS_DIR, `${chainIdNumber}.json`);
  mkdirSync(dirname(outPath), { recursive: true });

  const file = readExisting(outPath, chainIdNumber, network.name);
  file.chainId = chainIdNumber;
  file.network = network.name;
  file.deployedAt = new Date().toISOString();
  for (const [name, entry] of Object.entries(deployed)) {
    file.contracts[name] = entry;
  }

  writeFileSync(outPath, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
  console.log(`[deploy-local] 기록 위치 = ${outPath}`);

  // 로컬 체인은 노드를 다시 띄우면 초기화되고, 주소는 배포 순서로만 정해진다.
  // 그래서 **다른 노드 세션에서 기록된 항목은 주소가 겹칠 수 있다** —
  // 예컨대 이전 세션의 첫 배포가 DemoEmitter 였고 이번 세션의 첫 배포가 PointToken 이면
  // 둘이 같은 주소를 들고 있게 된다. 한 주소에 두 컨트랙트가 있을 수는 없으므로
  // 그중 하나는 거짓이다. 조용히 두면 그 파일을 읽는 쪽이 잘못된 주소를 믿는다.
  const justDeployed = new Set(Object.keys(deployed));
  const collisions = Object.entries(file.contracts).filter(
    ([name, entry]) =>
      !justDeployed.has(name) &&
      Object.values(deployed).some((fresh) => fresh.address === entry.address),
  );

  if (collisions.length > 0) {
    console.log('');
    console.log('[deploy-local] ⚠️  주소가 겹치는 낡은 항목이 있습니다 — 이 노드에서는 거짓입니다.');
    for (const [name, entry] of collisions) {
      console.log(`[deploy-local]   ${name} = ${entry.address}  (다른 노드 세션의 기록)`);
    }
    console.log('[deploy-local]   같은 노드에서 `pnpm chain:deploy:demo` 도 돌리면 정리됩니다.');
    console.log('[deploy-local]   지우지는 않습니다 — 다른 스크립트의 기록이라 판단을 사람에게 남깁니다.');
  }

  // ── 백엔드 연결 안내 ───────────────────────────────────────
  console.log('');
  console.log('[deploy-local] ── 백엔드 be/.env 에 넣을 값 ──');
  console.log('[deploy-local]   CHAIN_ADAPTER=rpc');
  console.log('[deploy-local]   CHAIN_RPC_URL=http://127.0.0.1:8545');
  console.log(`[deploy-local]   CHAIN_ID=${chainIdNumber}`);
  console.log(`[deploy-local]   CHAIN_POINT_TOKEN_ADDRESS=${token.address}`);
  console.log(`[deploy-local]   CHAIN_MARKET_ADDRESS=${market.address}`);
  console.log('');
  console.log('[deploy-local] 개인키 2개는 `pnpm chain:node` 출력에서 복사한다.');
  console.log('[deploy-local] 이 스크립트는 개인키를 출력하지 않는다 —');
  console.log('[deploy-local] 출력된 값을 테스트넷에 그대로 쓰는 사고를 막기 위해서다.');
  console.log('');
  console.log(`[deploy-local]   CHAIN_ADMIN_PRIVATE_KEY    ← Account #0  ${admin.address}`);
  console.log(`[deploy-local]   CHAIN_RELAYER_PRIVATE_KEY  ← Account #1  ${relayer.address}`);
  console.log('[deploy-local]   민터는 별도 계정이 아니다 — 관리자 키로 mint 를 보낸다 (ADR-0005).');

  // ── 연결된 권한을 눈에 보이게 남긴다 ───────────────────────
  console.log('');
  console.log('[deploy-local] ── 온체인 권한 (읽어서 대조 완료) ──');
  console.log(`[deploy-local]   PointToken.market()        = ${marketOperator}`);
  console.log(`[deploy-local]   PointToken.minter()        = ${tokenMinter}`);
  console.log(`[deploy-local]   PredictionMarket.token()   = ${token.address}`);
  console.log(`[deploy-local]   PredictionMarket.admin()   = ${admin.address}`);
  console.log(`[deploy-local]   PredictionMarket.relayer() = ${relayer.address}`);
  console.log('[deploy-local]   → 잔액을 옮기고 소각할 수 있는 것은 market 뿐이고, 다시 바꿀 수 없습니다.');
  console.log('[deploy-local]   → 사용자 간 전송은 막혀 있습니다 (transfer·transferFrom·approve).');

  console.log('');
  console.log('[deploy-local] PointToken 은 동작합니다 (mint·transfer·burnFrom, S15P21A503-173).');
  console.log('[deploy-local] PredictionMarket 의 쓰기 함수 6개가 모두 동작합니다 —');
  console.log('[deploy-local]   관리자: createEvent(-176) · settle·cancel(-190)');
  console.log('[deploy-local]   릴레이어: placeBetBatch(-184) · claimFor(-195) · withdrawFor(-198)');
  console.log('[deploy-local] 스텁은 남아 있지 않습니다 (NotImplemented() 제거, S15P21A503-198).');
}

// hardhat run 은 스크립트가 던진 예외를 조용히 삼키지 않지만,
// 종료 코드를 확실히 1로 만들기 위해 직접 잡아 준다. (deploy-demo.ts 와 같은 처리)
main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
