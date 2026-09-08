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
const AMOY_PRIVATE_KEY = process.env.AMOY_PRIVATE_KEY || '';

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
    
    // Polygon Amoy 테스트넷
    amoy: {
      url: AMOY_RPC_URL,
      chainId: AMOY_CHAIN_ID,
      accounts: AMOY_PRIVATE_KEY ? [AMOY_PRIVATE_KEY] : [],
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
