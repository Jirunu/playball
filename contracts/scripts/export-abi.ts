/**
 * ABI 내보내기 스크립트.
 *
 *   pnpm --filter contracts export-abi
 *   (= hardhat run scripts/export-abi.ts)
 *
 * 컴파일 산출물에서 ABI 만 뽑아 `contracts/abi/<Contract>.json` 에 쓴다.
 * 백엔드 테스트가 이 파일을 읽어 자기 선언과 대조한다 (S15P21A503-151).
 *
 * ─────────────────────────────────────────────────────────────
 * `deployments/<chainId>.json` 과 무엇이 다른가
 *
 *   abi/<Contract>.json        계약 정의.  주소 없음. **노드가 필요 없다**
 *   deployments/<chainId>.json 배포 결과.  주소·배포블록·배포txHash 포함
 *
 * 왜 나눴나: 이 스크립트는 `hardhat compile` 산출물만 읽으므로 로컬 노드를 띄우지
 * 않아도 돌고, CI 에서 그대로 재현된다. ABI 대조는 "무엇을 배포했나" 와 무관한
 * "무엇이라고 선언했나" 의 문제이므로 배포에 묶일 이유가 없다.
 *
 * 스텁 단계(S15P21A503-151)에서는 특히 그렇다 — 모든 함수가 revert 하므로
 * 배포해 봐야 얻는 것이 없다. 실제 배포는 S15P21A503-159·-160 이 한다.
 *
 * `deploy-demo.ts` 는 건드리지 않았다. 그쪽은 지금도 자기 ABI 를 함께 기록한다.
 * ─────────────────────────────────────────────────────────────
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { artifacts } from 'hardhat';

/**
 * 내보낼 컨트랙트. artifact 이름과 같아야 한다.
 *
 * 여기에 없는 컨트랙트는 내보내지 않는다. `DemoEmitter`·`Ping` 을 넣지 않은 이유는
 * 백엔드가 대조할 대상이 아니기 때문이다 (DemoEmitter 는 이미
 * `deployments/31337.json` 을 통해 대조되고 있다).
 */
const CONTRACTS = ['PointToken', 'PredictionMarket'] as const;

/** 산출물이 쌓이는 폴더. `contracts/abi/` (커밋 대상) */
const ABI_DIR = join(__dirname, '..', 'abi');

async function main(): Promise<void> {
  mkdirSync(ABI_DIR, { recursive: true });

  for (const name of CONTRACTS) {
    // readArtifact 는 컴파일이 안 되어 있으면 던진다.
    // hardhat run 이 실행 전에 compile 을 돌려 주므로 별도 처리가 필요 없다.
    const { abi } = await artifacts.readArtifact(name);

    const outPath = join(ABI_DIR, `${name}.json`);

    // 들여쓰기 2 + 끝 개행. `deployments/*.json` 과 같은 모양으로 맞춘다 —
    // 다르면 diff 에 포맷 변경이 섞인다.
    writeFileSync(outPath, `${JSON.stringify(abi, null, 2)}\n`, 'utf8');

    console.log(`[export-abi] ${name} → ${outPath}`);
  }

  console.log('');
  console.log('[export-abi] 컨트랙트를 고쳤으면 이 스크립트를 다시 돌려야 한다.');
  console.log('[export-abi] 잊으면 contracts/test 의 "ABI 가 최신이다" 테스트가 잡는다.');
}

// hardhat run 은 스크립트가 던진 예외를 조용히 삼키지 않지만,
// 종료 코드를 확실히 1로 만들기 위해 직접 잡아 준다. (deploy-demo.ts 와 같은 처리)
main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
