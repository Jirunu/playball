/**
 * 로컬 체인(31337) 슬라이스 컨트랙트 배포 스크립트. (S15P21A503-159)
 *
 *   pnpm chain:node          # 터미널 1 — 노드를 띄워 둔다
 *   pnpm chain:deploy:local  # 터미널 2 — 이 스크립트
 *
 * `PointToken` · `PredictionMarket` · `PlayerCard` 를 배포하고 주소·배포블록·txHash·ABI 를
 * `deployments/<chainId>.json` 에 기록한다. 백엔드는 그 값을 `.env` 로 받아
 * `CHAIN_ADAPTER=rpc` 로 전환한다.
 *
 * **배포 절차·검증·기록은 전부 `lib/deploy-common.ts` 에 있다.** 이 파일에 남은 것은
 * Amoy 와 실제로 다른 것뿐이다 — 허용 네트워크, RPC 주소, 개인키를 어디서 얻는지.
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

const PREFIX = 'deploy-local';

/** `pnpm chain:node` 가 띄우는 노드의 주소. `hardhat.config.ts` 와 같은 값이다. */
const LOCAL_RPC_URL = 'http://127.0.0.1:8545';

async function main(): Promise<void> {
  requireNetwork(PREFIX, 'localhost', [
    '인메모리 체인에 배포하면 주소가 즉시 사라집니다.',
    '먼저 `pnpm chain:node` 로 노드를 띄우고 `pnpm chain:deploy:local` 을 쓰세요.',
  ]);

  const ctx = await resolveContext(PREFIX, [
    '`pnpm chain:node` 로 띄운 노드인지 확인하세요.',
  ]);

  const set = await deployAndWire(ctx);
  recordDeployment(ctx, set);

  printBackendEnv(ctx, set, {
    rpcUrl: LOCAL_RPC_URL,
    // 하드햇 개인키는 **전 세계가 아는 고정값**이다. 여기서 찍으면 그 값을 테스트넷에
    // 그대로 붙이는 사고가 쉬워지므로, 어디서 복사할지만 알려 준다.
    keyGuidance: (admin, relayer) => [
      '',
      '개인키 2개는 `pnpm chain:node` 출력에서 복사한다.',
      '이 스크립트는 개인키를 출력하지 않는다 —',
      '출력된 값을 테스트넷에 그대로 쓰는 사고를 막기 위해서다.',
      '',
      `  CHAIN_ADMIN_PRIVATE_KEY    ← Account #0  ${admin}`,
      `  CHAIN_RELAYER_PRIVATE_KEY  ← Account #1  ${relayer}`,
      '  민터는 별도 계정이 아니다 — 관리자 키로 mint 를 보낸다 (ADR-0005).',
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
