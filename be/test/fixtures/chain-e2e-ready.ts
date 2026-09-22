/**
 * @file chain-e2e-ready.ts
 * @description 실어댑터 검증 스펙(`rpc-*.integration-spec.ts`)의 실행 가능 여부 판정 (S15P21A503-463).
 *
 * ## 왜 한 곳에 모으나
 *
 * 세 스펙이 각자 `CHAIN_E2E_*` 를 읽어 `READY` 를 조립하고 있었다. 거기에 **배너가 같은
 * 판정을 네 번째로 다시 쓰면 갈라진다** — 스펙은 건너뛰는데 배너는 안 뜨거나, 그 반대가
 * 되면 배너가 거짓말을 한다.
 *
 * ## 🔴 이 파일이 존재하는 이유는 초록불이 거짓이기 때문이다
 *
 * 이 세 스펙 29건은 `mapEthersError` 실분류 · `isNonceUsed` · 실제 revert 동작을 보는
 * **유일한** 자리다(감사 TST-06). CI 에 체인이 없어 전량 건너뛰는데, Jest 요약의
 * *"44 skipped"* 는 다른 의도된 스킵과 섞여 **구분되지 않는다.**
 */

/**
 * 실어댑터 스펙이 요구하는 환경변수. 하나라도 비면 그 스펙은 돌 수 없다.
 *
 * ⚠️ **스펙이 실제로 읽는 이름과 글자 단위로 같아야 한다.** 이 목록은 판정에만 쓰이고
 * 값을 넘겨주지 않으므로, 이름이 어긋나면 **준비됐다고 판정해 놓고 스펙은 빈 문자열로
 * 돈다.** 그러면 `describe.skip` 도 아니고 배너도 안 뜬 채 29건이 전부
 * `UNCONFIGURED_NAME` 으로 깨진다 — 원인이 설정인데 코드 문제처럼 보인다.
 *
 * 실제로 그렇게 어긋나 있었다. `-463` 이 이 목록을 만들 때 토큰 주소를
 * `CHAIN_E2E_TOKEN_ADDRESS` 로 적었는데, 스펙 다섯(`rpc-chain`·`rpc-claim`·
 * `rpc-withdrawal`·`amoy-reconcile`·`amoy-finality`)과 `docs/SETUP.md` 는 전부
 * `CHAIN_E2E_POINT_TOKEN_ADDRESS` 다. S15P21A503-713 이 실어댑터 검증을 돌리다 발견해
 * 다수 쪽으로 맞췄다.
 */
const REQUIRED_ENV = [
  'CHAIN_E2E_RPC_URL',
  'CHAIN_E2E_MARKET_ADDRESS',
  'CHAIN_E2E_POINT_TOKEN_ADDRESS',
  'CHAIN_E2E_ADMIN_PRIVATE_KEY',
  'CHAIN_E2E_RELAYER_PRIVATE_KEY',
] as const;

/**
 * 스킵을 **실패로 승격**시키는 스위치 (S15P21A503-463).
 *
 * 🔴 **기본값은 꺼짐이다.** 지금 CI 를 빨갛게 만들면 **BE 혼자 고칠 수 없는 이유로 모두의
 * 파이프라인이 막힌다** — 체인 컨테이너를 붙이는 것은 인프라 작업이다. 티켓이 요구한 것은
 * *"보인다"* 이지 *"막는다"* 가 아니다.
 *
 * 인프라가 나중에 Hardhat 노드를 붙일 때 **BE 코드를 고치지 않고** 이 변수 하나로
 * *"이제 스킵은 실패다"* 로 승격할 수 있다.
 */
const REQUIRED_SWITCH = 'CHAIN_E2E_REQUIRED';

/** 채워지지 않은 `CHAIN_E2E_*` 변수 이름. 비어 있으면 실어댑터 검증을 돌릴 수 있다. */
export function missingChainE2eEnv(): string[] {
  return REQUIRED_ENV.filter((name) => (process.env[name] ?? '') === '');
}

/**
 * 실어댑터 검증을 돌릴 수 있나.
 *
 * ⚠️ 이 값이 거짓이면 세 스펙이 `describe.skip` 이 되고, 실행 끝에
 * `jest-e2e.teardown.ts` 가 그 사실을 배너로 찍는다.
 */
export function chainE2eReady(): boolean {
  return missingChainE2eEnv().length === 0;
}

/** {@link REQUIRED_SWITCH} 가 켜져 있나. 켜져 있고 준비가 안 됐으면 **실패시킨다**. */
export function chainE2eRequired(): boolean {
  return process.env[REQUIRED_SWITCH] === '1';
}

/**
 * 준비가 안 됐는데 필수로 설정됐으면 던진다.
 *
 * 각 스펙 파일 상단에서 부른다 — `describe.skip` 은 조용하므로, 필수 모드에서는 **모듈
 * 적재 시점에** 터뜨려 어느 파일이 못 돌았는지 바로 보이게 한다.
 */
export function assertChainE2eIfRequired(specName: string): void {
  if (!chainE2eRequired() || chainE2eReady()) return;

  throw new Error(
    `${REQUIRED_SWITCH}=1 인데 ${specName} 을 돌릴 수 없습니다 — ` +
      `빠진 환경변수: ${missingChainE2eEnv().join(', ')}`,
  );
}
