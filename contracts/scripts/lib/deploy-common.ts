/**
 * 배포 스크립트 공통부. (S15P21A503-563)
 *
 * `deploy-local.ts` 와 `deploy-amoy.ts` 는 약 280줄이 같은 코드였고, 그 상태로
 * **이미 갈라져 있었다** — `INDEXER_START_BLOCK` 안내와 admin ≠ relayer 검사가
 * Amoy 쪽에만 있었다(감사 `SCR-01`·`SCR-03`). 한쪽을 고치는 사람이 나머지 한쪽을
 * 고칠 이유를 알 수 없는 상태였으므로, 공통부를 여기로 모으고 두 스크립트에는
 * **네트워크마다 실제로 다른 것만** 남긴다.
 *
 * 설정 객체 하나를 받는 `runDeployment()` 대신 **단계 함수**를 내보낸다.
 * 그래야 두 스크립트의 `main()` 이 위에서 아래로 읽히고, 네트워크별로 순서가
 * 달라지는 지점(Amoy 의 `.env` 점검)을 훅 없이 그대로 표현할 수 있다.
 *
 * ─────────────────────────────────────────────────────────────
 * 권한 연결 — S15P21A503-173 이 채웠다.
 *
 * `-159`(배포 스크립트를 만든 티켓)는 권한을 연결할 수 없었다. 두 컨트랙트에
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
 * ─────────────────────────────────────────────────────────────
 * ④ PlayerCard — S15P21A503-703 이 붙였다.
 *
 *   ④ PlayerCard 배포             constructor(relayer)
 *
 * **앞의 셋과 얽히지 않는다.** 토큰·마켓 어느 쪽도 참조하지 않고, 참조당하지도 않는다.
 * 발행 비용(마일리지) 차감은 백엔드가 DB 에서 끝내므로 온체인 연결이 아예 없다
 * (ADR-0015 결정 7). 그래서 ③ 뒤 아무 자리에나 놓을 수 있는데, **뒤에 둔다** —
 * 앞의 ①②③ 이 굳어 있어야 PointToken·PredictionMarket 주소가 재현된다.
 *
 * 🔴 **인자가 릴레이어 하나뿐인 것이 설계다** (ADR-0015 결정 6). 관리자를 두지 않아
 * 권한을 바꾸는 함수도, 태우는 함수도 없다 — **관리 권한이 유출될 표면 자체가 없다.**
 * 그래서 여기서 주입할 것도 릴레이어 하나뿐이다.
 * ─────────────────────────────────────────────────────────────
 *
 * 연결 후 여섯 값(`market`·`minter`·`token`·`admin`·`relayer`·`card.relayer`)을
 * **실제로 읽어** 기대값과 비교하고, 하나라도 다르면 배포를 실패시킨다. `decimals !== 0` 을
 * 실패로 치는 것과 같은 판단이다 — 어긋난 배포를 성공으로 보고하면 그 주소를
 * 백엔드가 `.env` 에 넣는다.
 * ─────────────────────────────────────────────────────────────
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { artifacts, ethers, network } from 'hardhat';

/**
 * 산출물이 쌓이는 폴더. `contracts/deployments/` (커밋 대상)
 *
 * 이 파일은 `scripts/lib/` 안에 있으므로 두 단계를 올라간다.
 */
const DEPLOYMENTS_DIR = join(__dirname, '..', '..', 'deployments');

/**
 * 배포에 쓰는 서명자.
 *
 * `@nomicfoundation/hardhat-ethers/signers` 를 직접 import 하지 않는 이유: 그 경로는
 * 플러그인 내부 구조라 버전에 묶인다. `getSigners()` 의 반환 타입에서 뽑으면
 * 플러그인이 무엇을 주든 따라간다.
 */
type DeploySigner = Awaited<ReturnType<typeof ethers.getSigners>>[number];

/**
 * 배포 산출물 파일 한 개의 모양. 한 파일에 컨트랙트 여러 개가 키로 들어가므로
 * 항목끼리 모양이 어긋나면 안 된다.
 */
export interface DeploymentFile {
  chainId: number;
  network: string;
  deployedAt: string;
  contracts: Record<string, DeployedContract>;
}

export interface DeployedContract {
  address: string;
  /** 인덱서가 과거 로그를 훑을 때 스캔 시작점으로 쓴다. */
  deploymentBlock: number;
  deploymentTxHash: string;
  abi: unknown[];
}

/** 단계 함수들이 주고받는 값. 네트워크를 확인한 뒤에 만들어진다. */
export interface DeployContext {
  /** 로그·에러 접두어. `deploy-local` · `deploy-amoy` */
  readonly prefix: string;
  readonly chainId: number;
  readonly admin: DeploySigner;
  readonly relayer: DeploySigner;
}

/**
 * 이번 실행이 배포한 세 컨트랙트.
 *
 * `-703` 이전에는 `DeployedPair` 였다. 항목이 셋이 되면서 이름을 바꿨다 —
 * `Pair` 가 세 개를 담으면 읽는 사람이 틀린다.
 */
export interface DeployedSet {
  readonly token: DeployedContract;
  readonly market: DeployedContract;
  readonly card: DeployedContract;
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

/** 조회 함수가 하나뿐이다 — 관리자가 없으므로 읽어 볼 권한도 이것 하나다. */
interface PlayerCardView {
  relayer(): Promise<string>;
}

/** 여러 줄짜리 에러 본문에서 둘째 줄부터 붙이는 들여쓰기. */
const HINT_INDENT = '            ';

/**
 * 읽은 값이 기대값과 같은지 본다. 다르면 배포를 실패시킨다.
 *
 * 주소 비교라 대소문자를 눌러서 본다 — ethers 는 체크섬 대문자를 섞어 돌려주지만
 * 인자로 들어온 쪽이 다른 표기일 수 있다.
 */
function assertAddress(
  prefix: string,
  label: string,
  actual: string,
  expected: string,
): void {
  if (actual.toLowerCase() !== expected.toLowerCase()) {
    throw new Error(
      `[${prefix}] ${label} 가 ${actual} 입니다. ${expected} 여야 합니다.`,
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
  prefix: string,
  name: string,
  args: unknown[],
): Promise<DeployedContract> {
  const contract = await ethers.deployContract(name, args);
  await contract.waitForDeployment();

  // deploymentTransaction() 은 아직 채굴 전 정보라 blockNumber 가 null 일 수 있다.
  // 영수증까지 기다려서 확정된 값을 쓴다.
  const deployTx = contract.deploymentTransaction();
  if (deployTx === null) {
    throw new Error(`[${prefix}] ${name} 배포 트랜잭션을 찾을 수 없습니다.`);
  }

  const receipt = await deployTx.wait();
  if (receipt === null) {
    throw new Error(`[${prefix}] ${name} 배포 영수증을 받지 못했습니다.`);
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

/**
 * 이 스크립트가 맞는 네트워크에서 도는지 본다.
 *
 * `hardhat run` 은 `--network` 를 안 주면 인메모리 체인(name='hardhat')에 배포한다.
 * chainId 가 로컬과 똑같이 31337 이라 **chainId 검사로는 못 걸러진다.** 그대로 두면
 * 스크립트가 끝나는 순간 사라지는 체인의 주소를 산출물에 적게 된다.
 *
 * @param hint 네트워크가 틀렸을 때 덧붙일 설명. 줄 단위로 넘긴다.
 */
export function requireNetwork(
  prefix: string,
  expected: string,
  hint: string[],
): void {
  if (network.name !== expected) {
    throw new Error(
      `[${prefix}] --network ${expected} 로 실행해야 합니다 (현재: ${network.name}).\n` +
        hint.map((line) => `${HINT_INDENT}${line}`).join('\n'),
    );
  }
}

/**
 * chainId 를 읽고 배포 계정 둘을 확보한다.
 *
 * 🔴 **관리자와 릴레이어는 서로 다른 계정이어야 한다** (S15P21A503-366).
 *
 * 편의로 한 계정을 겸하게 두면 배포는 성공하지만 **백엔드가 뜨지 않는다** —
 * `env.schema.ts` 가 두 키가 달라야 한다고 검증한다. 그 검증이 있는 이유는 논스 경합이다:
 * `AdminTxPort`(민팅·정산)와 `RelayerTxPort`(배치 베팅)가 서로를 모른 채 각자 보내므로,
 * 같은 계정이면 둘이 같은 논스를 집어 한쪽이 `NONCE_CONFLICT` 로 떨어진다.
 *
 * 하드햇 노드의 계정 20개는 항상 서로 다르므로 로컬에서 이 검사가 걸릴 일은 없다.
 * 그래도 여기서 함께 본다 — **한쪽에만 있는 검사가 `SCR-01` 을 만들었다.**
 *
 * 민터는 관리자와 같은 계정이다 (ADR-0005 §근거 4). 그래서 계정 2개면 충분하다.
 *
 * @param accountsHint 계정이 모자랄 때 덧붙일 설명. 줄 단위로 넘긴다.
 */
export async function resolveContext(
  prefix: string,
  accountsHint: string[],
): Promise<DeployContext> {
  const { chainId } = await ethers.provider.getNetwork();
  const chainIdNumber = Number(chainId);

  console.log(`[${prefix}] network=${network.name} chainId=${chainIdNumber}`);

  const signers = await ethers.getSigners();
  const [admin, relayer] = signers;

  if (admin === undefined || relayer === undefined) {
    throw new Error(
      `[${prefix}] 배포 계정이 둘 필요합니다 (관리자·릴레이어). 지금 ${signers.length} 개입니다.\n` +
        accountsHint.map((line) => `${HINT_INDENT}${line}`).join('\n'),
    );
  }

  if (admin.address.toLowerCase() === relayer.address.toLowerCase()) {
    throw new Error(
      `[${prefix}] 관리자와 릴레이어가 같은 계정입니다.\n` +
        `${HINT_INDENT}서로 다른 지갑을 쓰세요 — 백엔드가 같은 키를 거부합니다.`,
    );
  }

  return { prefix, chainId: chainIdNumber, admin, relayer };
}

/**
 * 세 컨트랙트를 배포하고(①②④) 권한을 연결한 뒤(③) 결과를 읽어 대조한다.
 *
 * 하나라도 어긋나면 던진다. 어긋난 배포를 성공으로 보고하면 그 주소를 백엔드가
 * `.env` 에 넣는다.
 */
export async function deployAndWire(
  ctx: DeployContext,
): Promise<DeployedSet> {
  const { prefix, admin, relayer } = ctx;

  // 순서가 중요하다. 마켓이 토큰 주소를 constructor 로 받으므로 토큰이 먼저다.
  // 반대 방향은 배포 후 setMarket 으로 잇는다 (파일 상단 주석 ①②③).
  const token = await deployOne(prefix, 'PointToken', [admin.address]);
  const market = await deployOne(prefix, 'PredictionMarket', [
    token.address,
    admin.address,
    relayer.address,
  ]);

  for (const [name, entry] of Object.entries({
    PointToken: token,
    PredictionMarket: market,
  })) {
    console.log(
      `[${prefix}] ${name.padEnd(16)} ${entry.address}  (block ${entry.deploymentBlock})`,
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
      `[${prefix}] PointToken.decimals() 가 ${decimals} 입니다. 0 이어야 합니다.`,
    );
  }

  // ── 권한 연결 ③ — 고정 operator 지정 ───────────────────────
  // 민터(= 관리자)만 부를 수 있고 한 번만 통과한다. 두 번째 호출은 MarketAlreadySet 이다.
  // 이 스크립트를 다시 돌리면 토큰도 새로 배포되므로 충돌하지 않는다.
  const tokenAsMinter = await ethers.getContractAt(
    'PointToken',
    token.address,
    admin,
  );
  const setMarketTx = await tokenAsMinter.setMarket(market.address);
  await setMarketTx.wait();
  console.log(`[${prefix}] setMarket 완료 (tx ${setMarketTx.hash})`);

  // 연결 결과를 실제로 읽어 대조한다. 하나라도 다르면 배포를 실패로 본다.
  assertAddress(prefix, 'PointToken.market()', await tokenView.market(), market.address);
  assertAddress(prefix, 'PointToken.minter()', await tokenView.minter(), admin.address);
  assertAddress(prefix, 'PredictionMarket.token()', await marketView.token(), token.address);
  assertAddress(prefix, 'PredictionMarket.admin()', await marketView.admin(), admin.address);
  assertAddress(
    prefix,
    'PredictionMarket.relayer()',
    await marketView.relayer(),
    relayer.address,
  );

  // 논스 비트맵 조회. 배포 직후이므로 반드시 false 여야 한다.
  const nonceUsed = await marketView.isNonceUsed(admin.address, 0n);
  if (nonceUsed) {
    throw new Error(
      `[${prefix}] 배포 직후인데 isNonceUsed(admin, 0) 가 true 입니다.`,
    );
  }

  // ── ④ PlayerCard ──────────────────────────────────────────
  // 앞의 셋과 얽히지 않으므로 연결 단계가 없다. 배포하고 릴레이어만 대조한다.
  // 생성자가 address(0) 을 ZeroAddress 로 거부하므로 빈 주소는 여기 도달하지 못한다.
  const card = await deployOne(prefix, 'PlayerCard', [relayer.address]);
  console.log(
    `[${prefix}] ${'PlayerCard'.padEnd(16)} ${card.address}  (block ${card.deploymentBlock})`,
  );

  const cardView = (await ethers.getContractAt(
    'PlayerCard',
    card.address,
  )) as unknown as PlayerCardView;

  assertAddress(prefix, 'PlayerCard.relayer()', await cardView.relayer(), relayer.address);

  console.log(`[${prefix}] 조회 함수 응답 확인 — 커밋된 ABI 와 배포 코드가 일치합니다.`);

  return { token, market, card };
}

/**
 * `deployments/<chainId>.json` 에 기록하고, 주소가 겹치는 낡은 항목을 경고한다.
 *
 * @param label 있으면 파일명이 `<chainId>.<label>.json` 이 된다 (S15P21A503-704).
 *
 * **왜 필요한가.** dev 와 prod 는 같은 Amoy 체인(80002)에 **서로 다른 컨트랙트**를
 * 올린다. chainId 하나만 키로 쓰면 두 번째 배포가 첫 번째 기록을 말없이 덮어쓰고,
 * 덮어쓴 뒤에는 **어느 주소가 어느 환경 것인지 파일만 봐서 복구할 수 없다.**
 *
 * 로컬(`deploy-local.ts`)은 환경이 하나뿐이라 label 을 주지 않는다 — `31337.json` 그대로다.
 */
export function recordDeployment(
  ctx: DeployContext,
  set: DeployedSet,
  label?: string,
): void {
  const { prefix, chainId } = ctx;
  const deployed: Record<string, DeployedContract> = {
    PointToken: set.token,
    PredictionMarket: set.market,
    PlayerCard: set.card,
  };

  const fileName =
    label === undefined ? `${chainId}.json` : `${chainId}.${label}.json`;
  const outPath = join(DEPLOYMENTS_DIR, fileName);
  mkdirSync(dirname(outPath), { recursive: true });

  const file = readExisting(outPath, chainId, network.name);
  file.chainId = chainId;
  file.network = network.name;
  file.deployedAt = new Date().toISOString();
  for (const [name, entry] of Object.entries(deployed)) {
    file.contracts[name] = entry;
  }

  writeFileSync(outPath, `${JSON.stringify(file, null, 2)}\n`, 'utf8');
  console.log(`[${prefix}] 기록 위치 = ${outPath}`);

  // 이 스크립트가 배포하지 않는 항목이 같은 파일에 남아 있을 수 있다. 그 주소가 방금
  // 배포한 주소와 겹치면 **그중 하나는 거짓이다** — 한 주소에 두 컨트랙트는 있을 수 없다.
  //
  // 겹치는 이유는 네트워크마다 다르다. 로컬 체인은 노드를 다시 띄우면 초기화되고 주소가
  // 배포 순서로만 정해지므로 다른 노드 세션의 기록과 겹치고, 테스트넷은 이전 배포 기록이
  // 그대로 남아 겹친다. **원인은 달라도 결과는 같다** — 조용히 두면 그 파일을 읽는 쪽이
  // 잘못된 주소를 믿는다.
  const justDeployed = new Set(Object.keys(deployed));
  const collisions = Object.entries(file.contracts).filter(
    ([name, entry]) =>
      !justDeployed.has(name) &&
      Object.values(deployed).some((fresh) => fresh.address === entry.address),
  );

  if (collisions.length > 0) {
    console.log('');
    console.log(`[${prefix}] ⚠️  주소가 겹치는 낡은 항목이 있습니다 — 지금 이 체인에서는 거짓입니다.`);
    for (const [name, entry] of collisions) {
      console.log(`[${prefix}]   ${name} = ${entry.address}  (이전 기록)`);
    }
    console.log(`[${prefix}]   이 스크립트가 배포하지 않는 컨트랙트의 기록입니다 — 직접 지우세요.`);
    console.log(`[${prefix}]   자동으로 지우지는 않습니다. 판단을 사람에게 남깁니다.`);
  }
}

/** 백엔드 안내에서 네트워크마다 달라지는 두 조각. */
export interface BackendEnvGuidance {
  /** `CHAIN_RPC_URL` 에 찍을 값. */
  readonly rpcUrl: string;
  /**
   * 개인키를 어디서 얻는지. 빈 문자열은 빈 줄로 나간다.
   * 키 자체는 어느 네트워크에서도 출력하지 않는다.
   */
  readonly keyGuidance: (admin: string, relayer: string) => string[];
}

/**
 * 백엔드 `be/.env` 에 넣을 값을 찍는다.
 *
 * `INDEXER_START_BLOCK` 은 **네트워크와 무관하게** 찍는다. 빠뜨리면 인덱서가 블록 1부터
 * 훑으며 조용히 헛돌고(테스트넷에서는 약 78시간 + 공개 RPC 차단), 그런데 **에러도 로그도
 * 나지 않는다** (S15P21A503-368). 이 안내가 Amoy 쪽에만 있던 것이 감사 `SCR-03` 이다.
 */
export function printBackendEnv(
  ctx: DeployContext,
  set: DeployedSet,
  guidance: BackendEnvGuidance,
): void {
  const { prefix, chainId, admin, relayer } = ctx;

  console.log('');
  console.log(`[${prefix}] ── 백엔드 be/.env 에 넣을 값 ──`);
  console.log(`[${prefix}]   CHAIN_ADAPTER=rpc`);
  console.log(`[${prefix}]   CHAIN_RPC_URL=${guidance.rpcUrl}`);
  console.log(`[${prefix}]   CHAIN_ID=${chainId}`);
  console.log(`[${prefix}]   CHAIN_POINT_TOKEN_ADDRESS=${set.token.address}`);
  console.log(`[${prefix}]   CHAIN_MARKET_ADDRESS=${set.market.address}`);
  console.log(`[${prefix}]   CHAIN_PLAYER_CARD_ADDRESS=${set.card.address}`);
  console.log(
    `[${prefix}]   INDEXER_START_BLOCK=${Math.min(set.token.deploymentBlock, set.market.deploymentBlock, set.card.deploymentBlock)}`,
  );

  // 🔴 이 한 줄은 안내가 실물보다 앞서 있다는 사실이다. 지우지 말 것.
  // **키 이름은 확정됐다.** 그런데 `env.schema.ts` 에는 아직 없어서 지금 `be/.env` 에
  // 넣으면 조용히 무시된다. 경고가 없으면 "넣었는데 왜 안 되지" 가 그대로 나온다.
  //
  // `-714`(머지 완료)가 한 일은 인덱서가 ERC-721 `Transfer` 를 **가려내게** 한 것까지다 —
  // ERC-20 과 topic0 가 같아 디코딩이 터지면 커서가 멈추기 때문이다.
  //
  // `-704`(재배포)는 이 값을 각 환경의 `.env` 에 **넣는 데까지**다. `env.schema.ts` 에
  // 키를 만들고 감시 주소에 올리는 것은 `-756` 이다 — 그 전까지 이 줄은 무동작이다.
  console.log(
    `[${prefix}]   ⚠️  CHAIN_PLAYER_CARD_ADDRESS 는 백엔드가 아직 읽지 않습니다 (S15P21A503-756 에서 사용).`,
  );

  for (const line of guidance.keyGuidance(admin.address, relayer.address)) {
    console.log(line === '' ? '' : `[${prefix}] ${line}`);
  }
}

/**
 * 연결된 권한을 눈에 보이게 남긴다. 여섯 값은 `deployAndWire` 가 이미 읽어 대조했다.
 *
 * 뒤의 "무엇이 동작하는가" 안내는 네트워크와 무관한 사실이라 양쪽 모두에서 찍는다.
 * (`-563` 이전에는 로컬에만 있었다.)
 */
export function printPermissions(
  ctx: DeployContext,
  set: DeployedSet,
): void {
  const { prefix, admin, relayer } = ctx;

  console.log('');
  console.log(`[${prefix}] ── 온체인 권한 (읽어서 대조 완료) ──`);
  console.log(`[${prefix}]   PointToken.market()        = ${set.market.address}`);
  console.log(`[${prefix}]   PointToken.minter()        = ${admin.address}`);
  console.log(`[${prefix}]   PredictionMarket.token()   = ${set.token.address}`);
  console.log(`[${prefix}]   PredictionMarket.admin()   = ${admin.address}`);
  console.log(`[${prefix}]   PredictionMarket.relayer() = ${relayer.address}`);
  console.log(`[${prefix}]   PlayerCard.relayer()       = ${relayer.address}`);
  console.log(`[${prefix}]   → 잔액을 옮기고 소각할 수 있는 것은 market 뿐이고, 다시 바꿀 수 없습니다.`);
  console.log(`[${prefix}]   → 사용자 간 전송은 막혀 있습니다 (transfer·transferFrom·approve).`);
  console.log(`[${prefix}]   → PlayerCard 에는 관리자가 없습니다 — 권한을 바꾸거나 태우는 함수가 없습니다.`);

  console.log('');
  console.log(`[${prefix}] PointToken 은 동작합니다 (mint·transfer·burnFrom, S15P21A503-173).`);
  console.log(`[${prefix}] PredictionMarket 의 쓰기 함수 6개가 모두 동작합니다 —`);
  console.log(`[${prefix}]   관리자: createEvent(-176) · settle·cancel(-190)`);
  console.log(`[${prefix}]   릴레이어: placeBetBatch(-184) · claimFor(-195) · withdrawFor(-198)`);
  console.log(`[${prefix}] 스텁은 남아 있지 않습니다 (NotImplemented() 제거, S15P21A503-198).`);
  console.log(`[${prefix}] PlayerCard 의 쓰기 함수는 하나입니다 — 릴레이어: mintFor(-700).`);
  console.log(`[${prefix}]   발행된 카드는 넘길 수 없습니다 (ERC-5192, -701).`);
}
