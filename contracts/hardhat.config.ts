import type { HardhatUserConfig } from 'hardhat/config';
import * as dotenv from 'dotenv';

// dotenv config for contracts (.env)
dotenv.config();

// hardhat-toolbox 하나로 ethers v6 · chai matchers · TypeChain · network-helpers ·
// verify · gas-reporter · solidity-coverage · ignition 이 한 번에 등록된다.
import '@nomicfoundation/hardhat-toolbox';

import { AMOY_KEY_NAMES, readDeployEnv } from './scripts/lib/deploy-env';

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
 *
 * ─────────────────────────────────────────────────────────────
 * 🔴 **그 둘이 환경마다 또 따로다** (S15P21A503-704). dev·prod 는 같은 Amoy 체인에
 * 서로 다른 컨트랙트를 올리고 서로 다른 계정으로 운영하므로, 키가 넷이다.
 *
 * 어느 쌍을 쓸지는 `DEPLOY_ENV` 가 고른다. 이름표와 매핑은 `scripts/lib/deploy-env.ts`
 * 에 한 벌만 두고 `deploy-amoy.ts` 의 사전 검사가 같은 표를 읽는다.
 * ─────────────────────────────────────────────────────────────
 */
const deployEnv = readDeployEnv();

/**
 * 채워진 키만 순서대로 넘긴다. 빈 문자열을 그대로 주면 ethers 가 부팅 시점에 던져,
 * Amoy 를 쓰지 않는 로컬 작업까지 막힌다.
 *
 * `DEPLOY_ENV` 가 없으면 빈 배열이다 — 여기서 던지지 않는 이유는 같다. `--network amoy`
 * 로 실제로 배포할 때만 문제가 되고, 그 자리에서 `deploy-amoy.ts` 가 무엇을 채우라고 말한다.
 */
const amoyAccounts = (deployEnv === undefined ? [] : AMOY_KEY_NAMES[deployEnv])
  .map((name) => process.env[name] || '')
  .filter((key) => key.length > 0);

const config: HardhatUserConfig = {
  solidity: {
    version: '0.8.28',
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },

      // ─────────────────────────────────────────────────────────────
      // evmVersion 을 Cancun 으로 올린다 (S15P21A503-700)
      //
      // **왜 필요한가.** OpenZeppelin 5.6.1 의 `utils/Bytes.sol` 이 `mcopy`(EIP-5656)를
      // 쓴다. 그것은 Cancun 명령이고, Hardhat 이 solc 에 넘기는 기본값은 보수적으로
      // `paris` 다. 그대로 두면 `PlayerCard` 가 컴파일조차 되지 않는다.
      //
      //   TypeError: The "mcopy" instruction is only available for Cancun-compatible VMs
      //
      // **실행 환경은 막고 있지 않다.** 테스트용 인메모리 체인의 기본 하드포크는
      // `osaka` 이고, Polygon Amoy 는 Napoli 업그레이드(2024)로 `mcopy`·`tstore` 를
      // 이미 지원한다. 막고 있던 것은 **컴파일 타깃 설정 하나**다.
      //
      // **왜 PlayerCard 만 따로 올리지 못하는가.** `overrides` 는 파일 단위인데,
      // Hardhat 2 는 의존 파일마다 그 파일의 설정으로 컴파일 작업을 따로 만든다.
      // `PlayerCard.sol` 만 지정하면 `@openzeppelin/**` 은 여전히 기본값(paris) 작업에
      // 들어가 같은 에러가 난다. OZ 파일 전부를 열거하는 것은 현실적이지 않다.
      //
      // ⚠️ **감수하는 것: 기존 두 컨트랙트의 산출 바이트코드가 달라진다.**
      //    `paris` 는 `push0` 조차 쓰지 않으므로 같은 소스라도 결과가 바뀐다.
      //    `PointToken`·`PredictionMarket` 은 **이미 Amoy 에 배포돼 있어**, 지금
      //    소스에서 다시 컴파일해도 배포분이 재현되지 않는다.
      //
      //    - **ABI 는 바뀌지 않는다** — `abi/*.json` 과 `deployments/*.json` 대조
      //      테스트는 영향을 받지 않는다. 함수 표면·동작도 그대로다.
      //    - 영향이 가는 곳은 **탐색기 소스 검증**(S15P21A503-565) 하나다. 아직
      //      배포된 그 둘을 검증하려면 `evmVersion: 'paris'` 를 명시해야 한다.
      //    - S15P21A503-704 가 세 컨트랙트를 한 번에 재배포하면 그 차이도 사라진다.
      // ─────────────────────────────────────────────────────────────
      evmVersion: 'cancun',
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
