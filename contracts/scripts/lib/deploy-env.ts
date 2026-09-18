/**
 * 배포 대상 환경(`dev` · `prod`)과 그 환경이 쓰는 키 이름. (S15P21A503-704)
 *
 * **왜 이 파일이 따로 있나.** 같은 표를 `hardhat.config.ts`(계정을 고르는 쪽)와
 * `deploy-amoy.ts`(비었는지 검사하는 쪽)가 **둘 다** 읽어야 한다. 양쪽에 베껴 두면
 * 한쪽만 고쳐지는 순간 *"검사에는 통과했는데 계정이 안 들어간다"* 가 된다 —
 * 이 저장소가 이미 겪은 실패다(감사 `SCR-01`, → `deploy-common.ts` 상단).
 *
 * 🔴 **여기서 `hardhat` 을 import 하지 않는다.** `hardhat.config.ts` 가 이 파일을
 * 읽으므로, hardhat 런타임을 끌어오면 설정이 자기 자신을 기다리게 된다.
 *
 * ─────────────────────────────────────────────────────────────
 * dev 와 prod 는 **같은 체인(Amoy 80002)** 에 **서로 다른 컨트랙트**를 올리고,
 * **서로 다른 계정**으로 운영한다.
 *
 * 계정까지 나누는 이유는 논스 경합이다. 두 백엔드가 같은 관리자·릴레이어 키를 쓰면
 * 서로를 모른 채 같은 논스를 집어 한쪽이 `NONCE_CONFLICT` 로 떨어진다. 그래서 지금까지
 * dev 는 `CHAIN_ADAPTER=mock` 으로 묶여 있었다(`infra/CI-CD.md` §11-1·§11-2).
 * **키를 나누는 것이 그 제약을 푸는 일이다.**
 *
 * 🔴 **키 이름을 환경별로 나눈 것 자체가 안전장치다.** 이름이 하나뿐이면 배포 사이에
 * `.env` 를 손으로 바꿔야 하는데, prod 를 dev 키로 배포해도 **아무도 알아채지 못한다** —
 * 배포 기록에 남는 것은 컨트랙트 주소뿐이고 어느 계정이 admin 인지는 적히지 않는다.
 * ─────────────────────────────────────────────────────────────
 */

/** 배포 대상 환경. 순서가 곧 안내 문구에 찍히는 순서다. */
export const DEPLOY_ENVS = ['dev', 'prod'] as const;

export type DeployEnv = (typeof DEPLOY_ENVS)[number];

/**
 * 환경별 개인키 환경변수 이름. **순서가 곧 역할이다** — [0] 관리자(= 민터), [1] 릴레이어.
 * `hardhat.config.ts` 의 `accounts` 배열이 이 순서 그대로 들어가고
 * `deploy-common.ts` 의 `resolveContext()` 가 그 순서로 꺼내 쓴다.
 */
export const AMOY_KEY_NAMES: Record<DeployEnv, readonly [string, string]> = {
  dev: ['AMOY_DEV_PRIVATE_KEY', 'AMOY_DEV_RELAYER_PRIVATE_KEY'],
  prod: ['AMOY_PROD_PRIVATE_KEY', 'AMOY_PROD_RELAYER_PRIVATE_KEY'],
};

/**
 * `DEPLOY_ENV` 를 읽는다. 없거나 모르는 값이면 `undefined` 다.
 *
 * **여기서 던지지 않는다.** `hardhat.config.ts` 가 이 함수를 부르므로, 던지면
 * Amoy 와 무관한 로컬 작업(`hardhat test` · `deploy:local`)까지 전부 막힌다.
 * 값이 필요한 쪽(`deploy-amoy.ts`)이 자기 자리에서 확인한다.
 */
export function readDeployEnv(): DeployEnv | undefined {
  const raw = process.env['DEPLOY_ENV'];
  return DEPLOY_ENVS.find((name) => name === raw);
}
