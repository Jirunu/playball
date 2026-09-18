/**
 * Polygon Amoy(80002) 테스트넷 슬라이스 컨트랙트 배포 스크립트. (S15P21A503-366)
 *
 *   DEPLOY_ENV=dev  pnpm chain:deploy:amoy
 *   DEPLOY_ENV=prod pnpm chain:deploy:amoy
 *
 * `PointToken` · `PredictionMarket` · `PlayerCard` 를 배포하고 주소·배포블록·txHash·ABI 를
 * `deployments/<chainId>.<DEPLOY_ENV>.json` 에 기록한다. 백엔드는 그 값을 `.env` 로 받아
 * `CHAIN_ADAPTER=rpc` 로 전환한다.
 *
 * **배포 절차·검증·기록은 전부 `lib/deploy-common.ts` 에 있다.** 이 파일에 남은 것은
 * 로컬과 실제로 다른 것뿐이다 — 허용 네트워크, `.env` 사전 점검, RPC 주소, 키 안내.
 * 나뉜 경위는 S15P21A503-563 (감사 `SCR-01`).
 *
 * ─────────────────────────────────────────────────────────────
 * `DEPLOY_ENV` 는 S15P21A503-704 가 붙였다. dev·prod 가 **같은 체인(80002)에 서로 다른
 * 컨트랙트**를 올리므로, 이 값이 ① 어느 키 쌍으로 배포할지와 ② 어느 파일에 기록할지를
 * 함께 정한다. 표는 `lib/deploy-env.ts` 에 한 벌만 있다.
 *
 * 🔴 **두 번 돌려야 끝난다.** 한 번의 실행은 한 환경만 올린다.
 * ─────────────────────────────────────────────────────────────
 */
import {
  deployAndWire,
  printBackendEnv,
  printPermissions,
  recordDeployment,
  requireNetwork,
  resolveContext,
} from './lib/deploy-common';
import {
  AMOY_KEY_NAMES,
  DEPLOY_ENVS,
  readDeployEnv,
  type DeployEnv,
} from './lib/deploy-env';

const PREFIX = 'deploy-amoy';

/**
 * `DEPLOY_ENV` 를 확정한다. 없으면 여기서 멈춘다.
 *
 * 값이 없으면 `hardhat.config.ts` 가 계정을 하나도 못 넘겨 `resolveContext()` 가
 * *"배포 계정이 둘 필요합니다"* 로 떨어진다. **원인과 다른 곳을 가리키는 말이다** —
 * 키는 채워져 있는데 고를 환경이 없는 것이므로 여기서 먼저 이름을 붙인다.
 */
function requireDeployEnv(): DeployEnv {
  const deployEnv = readDeployEnv();
  if (deployEnv === undefined) {
    throw new Error(
      `[${PREFIX}] DEPLOY_ENV 를 ${DEPLOY_ENVS.join(' 또는 ')} 로 지정해야 합니다 ` +
        `(현재: ${process.env['DEPLOY_ENV'] ?? '없음'}).\n` +
        '            dev 와 prod 는 같은 Amoy 체인에 서로 다른 컨트랙트를 올립니다.\n' +
        '            어느 쪽을 올리는지 말하지 않으면 키도 기록 파일도 고를 수 없습니다.\n' +
        '              DEPLOY_ENV=dev  pnpm chain:deploy:amoy\n' +
        '              DEPLOY_ENV=prod pnpm chain:deploy:amoy',
    );
  }
  return deployEnv;
}

/**
 * 환경변수를 프로바이더보다 먼저 본다.
 *
 * 비어 있으면 hardhat 이 `HH117: Empty string` 스택 트레이스를 뱉는데, **무엇을 하라는
 * 말이 없다.** `be/prisma/db-sync.mts` 가 DB 포트를 먼저 찔러 보는 것과 같은 이유로
 * 여기서 한 줄을 위해 먼저 확인한다.
 *
 * 보는 키는 **이번 환경 것만**이다. dev 를 올리는 사람에게 prod 키를 채우라고 하면
 * 필요 없는 지갑을 만들게 된다.
 */
function requireAmoyEnv(deployEnv: DeployEnv): void {
  const required = ['AMOY_RPC_URL', ...AMOY_KEY_NAMES[deployEnv]];
  const missing = required.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(
      `[${PREFIX}] contracts/.env 에 값이 없습니다 (DEPLOY_ENV=${deployEnv}): ${missing.join(', ')}\n` +
        '            처음이라면:  Copy-Item contracts\\.env.example contracts\\.env\n' +
        '            채울 값과 주의사항은 그 예시 파일에 적혀 있습니다.\n' +
        '            테스트 코인: https://faucet.quicknode.com/polygon/amoy (두 계정 모두)',
    );
  }
}

async function main(): Promise<void> {
  // 네트워크 검사가 먼저다. `--network localhost` 로 잘못 부른 사람에게
  // `.env` 가 비었다고 말하면 엉뚱한 곳을 고치게 된다.
  requireNetwork(PREFIX, 'amoy', ['Polygon Amoy 전용 배포 스크립트입니다.']);

  const deployEnv = requireDeployEnv();
  requireAmoyEnv(deployEnv);

  console.log(`[${PREFIX}] DEPLOY_ENV=${deployEnv}`);

  const [adminKeyName, relayerKeyName] = AMOY_KEY_NAMES[deployEnv];
  const ctx = await resolveContext(PREFIX, [
    `contracts/.env 의 ${adminKeyName} 와 ${relayerKeyName} 를 모두 채우세요.`,
    '둘 다 faucet 으로 POL 을 받아 두어야 합니다.',
  ]);

  const set = await deployAndWire(ctx);
  recordDeployment(ctx, set, deployEnv);

  printBackendEnv(ctx, set, {
    // 🔴 호스트를 여기 박아 두지 않는다. 그러면 안내가 실물과 어긋나는 순간이 온다 —
    // 실제로 그랬다(S15P21A503-425). 이 배포가 방금 쓴 값을 그대로 찍는다.
    rpcUrl: process.env['AMOY_RPC_URL'] ?? '',
    keyGuidance: (admin, relayer) => [
      `  CHAIN_ADMIN_PRIVATE_KEY    ← ${admin} 의 키`,
      `  CHAIN_RELAYER_PRIVATE_KEY  ← ${relayer} 의 키`,
      '',
      '⚠️  두 키를 바꿔 넣으면 권한이 어긋난다 — 주소로 대조하세요.',
      // 로컬은 `be/.env` 지만 Amoy 는 EC2 의 환경별 파일이다. 위 안내가 `be/.env` 라고
      // 찍으므로(`printBackendEnv`) 여기서 실제 대상을 지목한다.
      `⚠️  넣을 파일은 /etc/pred-block/${deployEnv}.env 다 (be/.env 가 아니다).`,
    ],
  });

  printPermissions(ctx, set);
}

// hardhat run 은 스크립트가 던진 예외를 조용히 삼키지 않지만,
// 종료 코드를 확실히 1로 만들기 위해 직접 잡아 준다.
main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
