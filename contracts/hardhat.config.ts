import type { HardhatUserConfig } from 'hardhat/config';
import * as dotenv from 'dotenv';

// dotenv config for contracts (.env)
dotenv.config();

// hardhat-toolbox 하나로 ethers v6 · chai matchers · TypeChain · network-helpers ·
// verify · gas-reporter · solidity-coverage · ignition 이 한 번에 등록된다.
import '@nomicfoundation/hardhat-toolbox';

/** 로컬 체인 고정값. 여러 곳에서 참조하므로 상수로 뽑아 둔다. */
const LOCAL_CHAIN_ID = 31337;
const LOCAL_RPC_URL = 'http://127.0.0.1:8545';

const AMOY_CHAIN_ID = 80002;
const AMOY_RPC_URL = process.env.AMOY_RPC_URL || '';

/**
 * Amoy 배포 계정 둘 — 관리자와 릴레이어다 (S15P21A503-366).
 *
 * 🔴 **한 계정으로 겸할 수 없다.** 백엔드의 `env.schema.ts` 가 두 키가 서로 달라야
 * 한다고 검증하므로, 같은 계정으로 배포하면 그 주소를 `.env` 에 넣는 순간 부팅이 실패한다.
 *
 * 검증이 있는 이유는 **논스 경합**이다. `AdminTxPort`(민팅·정산·취소)와
 * `RelayerTxPort`(배치 베팅 전송)는 서로를 모른 채 각자 트랜잭션을 보낸다. 같은 계정을
 * 쓰면 둘이 같은 논스를 집어 한쪽이 `NONCE_CONFLICT` 로 떨어진다.
 *
 * 둘 다 가스(POL)가 있어야 한다 — 릴레이어는 사용자 베팅을 대납하므로 오히려 더 자주 쓴다.
 */
const AMOY_PRIVATE_KEY = process.env.AMOY_PRIVATE_KEY || '';
const AMOY_RELAYER_PRIVATE_KEY = process.env.AMOY_RELAYER_PRIVATE_KEY || '';

/**
 * 채워진 키만 순서대로 넘긴다. 빈 문자열을 그대로 주면 ethers 가 부팅 시점에 던져,
 * Amoy 를 쓰지 않는 로컬 작업까지 막힌다.
 */
const amoyAccounts = [AMOY_PRIVATE_KEY, AMOY_RELAYER_PRIVATE_KEY].filter(
  (key) => key.length > 0,
);

const config: HardhatUserConfig = {
  solidity: {
    version: '0.8.28',
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },

  networks: {
    // `hardhat test` 가 매번 새로 띄우는 인메모리 체인.
    // chainId 는 기본값(31337)에 기대지 않고 명시한다 — 티켓 요구사항.
    hardhat: {
      chainId: LOCAL_CHAIN_ID,
    },

    // `pnpm chain:node` 로 띄워 둔 노드에 붙을 때 쓰는 설정.
    // (예: `hardhat run scripts/deploy.ts --network localhost`)
    localhost: {
      url: LOCAL_RPC_URL,
      chainId: LOCAL_CHAIN_ID,
    },
    
    // Polygon Amoy 테스트넷.
    // 계정 순서가 곧 역할이다 — [0] 관리자, [1] 릴레이어. `deploy-amoy.ts` 가 그대로 읽는다.
    amoy: {
      url: AMOY_RPC_URL,
      chainId: AMOY_CHAIN_ID,
      accounts: amoyAccounts,
    },
  },

  // 전부 Hardhat 기본값과 같은 값이지만 명시해 둔다.
  // `contracts/contracts/` 라는 중첩 구조가 실수가 아니라 의도된 것임을
  // 이 파일만 보고도 알 수 있게 하기 위해서다.
  paths: {
    sources: './contracts',
    tests: './test',
    cache: './cache',
    artifacts: './artifacts',
  },

  // 출력 경로는 루트 .gitignore 의 `contracts/typechain-types/` 와 맞춘 값이다.
  typechain: {
    outDir: 'typechain-types',
    target: 'ethers-v6',
  },
};

export default config;
