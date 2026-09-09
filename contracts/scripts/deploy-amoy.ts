/**
 * Polygon Amoy(80002) 테스트넷 슬라이스 컨트랙트 배포 스크립트. (S15P21A503-366)
 *
 *   npx hardhat run scripts/deploy-amoy.ts --network amoy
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
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { artifacts, ethers, network } from 'hardhat';

/** 산출물이 쌓이는 폴더. `contracts/deployments/` (커밋 대상) */
const DEPLOYMENTS_DIR = join(__dirname, '..', 'deployments');

/**
 * 배포 산출물 파일 한 개의 모양. 한 파일에 컨트랙트 여러 개가 키로 들어가므로
 * 항목끼리 모양이 어긋나면 안 된다.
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
      `[deploy-amoy] ${label} 가 ${actual} 입니다. ${expected} 여야 합니다.`,
    );
  }
}

/**
 * 기존 산출물을 읽는다. 없거나 깨졌으면 빈 골격을 돌려준다.
 *
 * 왜 읽고 시작하나: 이 스크립트가 배포하지 않는 항목이 같은 파일에 들어 있을 수 있다.
 * 새로 쓰면 날아간다.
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
  // 영수증까지 기다려서 확정된 값을 쓴다.
  const deployTx = contract.deploymentTransaction();
  if (deployTx === null) {
    throw new Error(`[deploy-amoy] ${name} 배포 트랜잭션을 찾을 수 없습니다.`);
  }

  const receipt = await deployTx.wait();
  if (receipt === null) {
    throw new Error(`[deploy-amoy] ${name} 배포 영수증을 받지 못했습니다.`);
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
  if (network.name !== 'amoy') {
    throw new Error(
      `[deploy-amoy] --network amoy 로 실행해야 합니다 (현재: ${network.name}).\n` +
        '            Polygon Amoy 전용 배포 스크립트입니다.',
    );
  }

  // ── 환경변수를 프로바이더보다 먼저 본다 ────────────────────
  // 비어 있으면 hardhat 이 `HH117: Empty string` 스택 트레이스를 뱉는데, **무엇을 하라는
  // 말이 없다.** `be/prisma/db-sync.mts` 가 DB 포트를 먼저 찔러 보는 것과 같은 이유로
  // 여기서 한 줄을 위해 먼저 확인한다.
  const missing = (
    ['AMOY_RPC_URL', 'AMOY_PRIVATE_KEY', 'AMOY_RELAYER_PRIVATE_KEY'] as const
  ).filter((key) => !process.env[key]);

  if (missing.length > 0) {
    throw new Error(
      `[deploy-amoy] contracts/.env 에 값이 없습니다: ${missing.join(', ')}\n` +
        '            처음이라면:  Copy-Item contracts\\.env.example contracts\\.env\n' +
        '            채울 값과 주의사항은 그 예시 파일에 적혀 있습니다.\n' +
        '            테스트 코인: https://faucet.quicknode.com/polygon/amoy (두 계정 모두)',
    );
  }

  const { chainId } = await ethers.provider.getNetwork();
  const chainIdNumber = Number(chainId);

  console.log(
    `[deploy-amoy] network=${network.name} chainId=${chainIdNumber}`,
  );

  // 🔴 **관리자와 릴레이어는 서로 다른 계정이어야 한다** (S15P21A503-366).
  //
  // 편의로 한 계정을 겸하게 두면 배포는 성공하지만 **백엔드가 뜨지 않는다** —
  // `env.schema.ts` 가 두 키가 달라야 한다고 검증한다. 그 검증이 있는 이유는 논스 경합이다:
  // `AdminTxPort`(민팅·정산)와 `RelayerTxPort`(배치 베팅)가 서로를 모른 채 각자 보내므로,
  // 같은 계정이면 둘이 같은 논스를 집어 한쪽이 `NONCE_CONFLICT` 로 떨어진다.
  //
  // 그래서 여기서 막는다. 쓸 수 없는 배포를 성공으로 보고하는 것보다 낫다.
  const signers = await ethers.getSigners();
  const [admin, relayer] = signers;

  if (admin === undefined || relayer === undefined) {
    throw new Error(
      '[deploy-amoy] 배포 계정이 둘 필요합니다 (관리자·릴레이어).\n' +
        `            지금 ${signers.length} 개입니다. contracts/.env 의\n` +
        '            AMOY_PRIVATE_KEY 와 AMOY_RELAYER_PRIVATE_KEY 를 모두 채우세요.\n' +
        '            둘 다 faucet 으로 POL 을 받아 두어야 합니다.',
    );
  }

  if (admin.address.toLowerCase() === relayer.address.toLowerCase()) {
    throw new Error(
      '[deploy-amoy] 관리자와 릴레이어가 같은 계정입니다.\n' +
        '            서로 다른 지갑을 쓰세요 — 백엔드가 같은 키를 거부합니다.',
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
      `[deploy-amoy] ${name.padEnd(16)} ${entry.address}  (block ${entry.deploymentBlock})`,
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
      `[deploy-amoy] PointToken.decimals() 가 ${decimals} 입니다. 0 이어야 합니다.`,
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
  console.log(`[deploy-amoy] setMarket 완료 (tx ${setMarketTx.hash})`);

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
      '[deploy-amoy] 배포 직후인데 isNonceUsed(admin, 0) 가 true 입니다.',
    );
  }

  console.log('[deploy-amoy] 조회 함수 응답 확인 — 커밋된 ABI 와 배포 코드가 일치합니다.');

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
  console.log(`[deploy-amoy] 기록 위치 = ${outPath}`);

  // 로컬 체인은 노드를 다시 띄우면 초기화되고, 주소는 배포 순서로만 정해진다.
  // 그래서 **다른 노드 세션에서 기록된 항목은 주소가 겹칠 수 있다** —
  // 예컨대 지금은 배포하지 않는 컨트랙트가 이전 세션에서 첫 번째로 배포됐다면,
  // 이번 세션의 첫 배포인 PointToken 과 같은 주소를 들고 있게 된다.
  // 한 주소에 두 컨트랙트가 있을 수는 없으므로
  // 그중 하나는 거짓이다. 조용히 두면 그 파일을 읽는 쪽이 잘못된 주소를 믿는다.
  const justDeployed = new Set(Object.keys(deployed));
  const collisions = Object.entries(file.contracts).filter(
    ([name, entry]) =>
      !justDeployed.has(name) &&
      Object.values(deployed).some((fresh) => fresh.address === entry.address),
  );

  if (collisions.length > 0) {
    console.log('');
    console.log('[deploy-amoy] ⚠️  주소가 겹치는 낡은 항목이 있습니다 — 이전 배포 기록입니다.');
    for (const [name, entry] of collisions) {
      console.log(`[deploy-amoy]   ${name} = ${entry.address}  (이전 배포 기록)`);
    }
    console.log('[deploy-amoy]   이 스크립트가 배포하지 않는 컨트랙트의 기록입니다 — 직접 지우세요.');
    console.log('[deploy-amoy]   자동으로 지우지는 않습니다. 판단을 사람에게 남깁니다.');
  }

  // ── 백엔드 연결 안내 ───────────────────────────────────────
  console.log('');
  console.log('[deploy-amoy] ── 백엔드 be/.env 에 넣을 값 ──');
  console.log('[deploy-amoy]   CHAIN_ADAPTER=rpc');
  // 🔴 호스트를 여기 박아 두지 않는다. 그러면 안내가 실물과 어긋나는 순간이 온다 —
  // 실제로 그랬다(S15P21A503-425). 이 배포가 방금 통과한 주소를 그대로 찍는다.
  console.log(`[deploy-amoy]   CHAIN_RPC_URL=${process.env['AMOY_RPC_URL'] ?? ''}`);
  console.log(`[deploy-amoy]   CHAIN_ID=${chainIdNumber}`);
  console.log(`[deploy-amoy]   CHAIN_POINT_TOKEN_ADDRESS=${token.address}`);
  console.log(`[deploy-amoy]   CHAIN_MARKET_ADDRESS=${market.address}`);
  // 인덱서 시작 블록. 빠뜨리면 블록 1 부터 훑어 약 78시간을 헛돌고 공개 RPC 가
  // 차단한다 — 그런데 에러도 로그도 안 난다 (S15P21A503-368).
  console.log(
    `[deploy-amoy]   INDEXER_START_BLOCK=${Math.min(token.deploymentBlock, market.deploymentBlock)}`,
  );
  console.log(`[deploy-amoy]   CHAIN_ADMIN_PRIVATE_KEY    ← ${admin.address} 의 키`);
  console.log(
    `[deploy-amoy]   CHAIN_RELAYER_PRIVATE_KEY  ← ${relayer.address} 의 키`,
  );
  console.log('');
  console.log('[deploy-amoy] ⚠️  두 키를 바꿔 넣으면 권한이 어긋난다 — 주소로 대조하세요.');

  // ── 연결된 권한을 눈에 보이게 남긴다 ───────────────────────
  console.log('');
  console.log('[deploy-amoy] ── 온체인 권한 (읽어서 대조 완료) ──');
  console.log(`[deploy-amoy]   PointToken.market()        = ${marketOperator}`);
  console.log(`[deploy-amoy]   PointToken.minter()        = ${tokenMinter}`);
  console.log(`[deploy-amoy]   PredictionMarket.token()   = ${token.address}`);
  console.log(`[deploy-amoy]   PredictionMarket.admin()   = ${admin.address}`);
  console.log(`[deploy-amoy]   PredictionMarket.relayer() = ${relayer.address}`);
}

// hardhat run 은 스크립트가 던진 예외를 조용히 삼키지 않지만,
// 종료 코드를 확실히 1로 만들기 위해 직접 잡아 준다.
main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
