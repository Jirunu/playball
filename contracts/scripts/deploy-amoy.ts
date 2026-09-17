/**
 * Polygon Amoy(80002) 테스트넷 슬라이스 컨트랙트 배포 스크립트. (S15P21A503-366)
 *
 *   pnpm chain:deploy:amoy
 *
 * `PointToken` · `PredictionMarket` · `PlayerCard` 를 배포하고 주소·배포블록·txHash·ABI 를
 * `deployments/<chainId>.json` 에 기록한다. 백엔드는 그 값을 `.env` 로 받아
 * `CHAIN_ADAPTER=rpc` 로 전환한다.
 *
 * **배포 절차·검증·기록은 전부 `lib/deploy-common.ts` 에 있다.** 이 파일에 남은 것은
 * 로컬과 실제로 다른 것뿐이다 — 허용 네트워크, `.env` 사전 점검, RPC 주소, 키 안내.
 * 나뉜 경위는 S15P21A503-563 (감사 `SCR-01`).
 */
import {
  deployAndWire,
  printBackendEnv,
  printPermissions,
  recordDeployment,
  requireNetwork,
  resolveContext,
} from './lib/deploy-common';

const PREFIX = 'deploy-amoy';

/** `hardhat.config.ts` 의 `amoy` 네트워크가 읽는 것과 같은 값들. */
const REQUIRED_ENV = [
  'AMOY_RPC_URL',
  'AMOY_PRIVATE_KEY',
  'AMOY_RELAYER_PRIVATE_KEY',
] as const;

/**
 * 환경변수를 프로바이더보다 먼저 본다.
 *
 * 비어 있으면 hardhat 이 `HH117: Empty string` 스택 트레이스를 뱉는데, **무엇을 하라는
 * 말이 없다.** `be/prisma/db-sync.mts` 가 DB 포트를 먼저 찔러 보는 것과 같은 이유로
 * 여기서 한 줄을 위해 먼저 확인한다.
 */
function requireAmoyEnv(): void {
  const missing = REQUIRED_ENV.filter((key) => !process.env[key]);
  if (missing.length > 0) {
    throw new Error(
      `[${PREFIX}] contracts/.env 에 값이 없습니다: ${missing.join(', ')}\n` +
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
  requireAmoyEnv();

  const ctx = await resolveContext(PREFIX, [
    'contracts/.env 의 AMOY_PRIVATE_KEY 와 AMOY_RELAYER_PRIVATE_KEY 를 모두 채우세요.',
    '둘 다 faucet 으로 POL 을 받아 두어야 합니다.',
  ]);

  const set = await deployAndWire(ctx);
  recordDeployment(ctx, set);

  printBackendEnv(ctx, set, {
    // 🔴 호스트를 여기 박아 두지 않는다. 그러면 안내가 실물과 어긋나는 순간이 온다 —
    // 실제로 그랬다(S15P21A503-425). 이 배포가 방금 쓴 값을 그대로 찍는다.
    rpcUrl: process.env['AMOY_RPC_URL'] ?? '',
    keyGuidance: (admin, relayer) => [
      `  CHAIN_ADMIN_PRIVATE_KEY    ← ${admin} 의 키`,
      `  CHAIN_RELAYER_PRIVATE_KEY  ← ${relayer} 의 키`,
      '',
      '⚠️  두 키를 바꿔 넣으면 권한이 어긋난다 — 주소로 대조하세요.',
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
