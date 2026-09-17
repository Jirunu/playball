/**
 * @file jest-e2e.teardown.ts
 * @description 실어댑터 검증이 건너뛰어졌으면 실행 끝에 그 사실을 배너로 찍는다 (S15P21A503-463).
 *
 * ## 왜 Jest 요약으로는 부족한가
 *
 * Jest 는 `Tests: 44 skipped, 856 passed` 를 찍는다. **스킵됐다는 것은 보이지만 무엇이
 * 스킵됐는지는 안 보인다** — 다른 의도된 스킵과 섞이고, 초록불 옆의 회색 숫자는 읽히지
 * 않는다. 감사 TST-06 이 *"스킵이 성공과 구분되지 않는다"* 고 적은 것이 이것이다.
 *
 * ## 🔴 CI 감지에 걸지 않는다
 *
 * 감사는 `process.env.CI` 로 CI 에서만 터뜨리자고 제안했는데, **Jenkins 는 `CI` 를 자동으로
 * 설정하지 않는다** — 그건 GitHub Actions·GitLab CI 의 관례다. `Jenkinsfile.be.ci` 의
 * `environment` 블록에도 없다. 그대로 넣으면 **조건이 영원히 거짓**이라 아무 일도 일어나지
 * 않고, *"고쳤다"* 고 믿는 것이 지금보다 나쁘다.
 *
 * 그리고 로컬에서도 같은 착각이 일어난다 — *"내 컴퓨터에서 다 초록인데"* 가 정확히 이 스킵
 * 위에서 나온다. **그래서 조건 없이 항상 찍는다.**
 */

import {
  chainE2eReady,
  chainE2eRequired,
  missingChainE2eEnv,
} from './fixtures/chain-e2e-ready';
import { releaseE2eLock } from './fixtures/e2e-lock';

/** 배너가 가리키는 스펙. 파일이 늘면 여기에 더한다. */
const GUARDED_SPECS = [
  'rpc-chain.integration-spec.ts',
  'rpc-claim.integration-spec.ts',
  'rpc-withdrawal.integration-spec.ts',
];

export default async function teardown(): Promise<void> {
  // 🔴 **배너보다 먼저 푼다.** 아래는 `CHAIN_E2E_REQUIRED=1` 일 때 throw 하므로, 순서가
  // 반대면 그 경로에서 락이 해제 없이 남는다. (프로세스가 죽으며 커넥션이 닫혀 결국은
  // 풀리지만, 의도한 해제가 건너뛰어지는 것은 그 자체로 읽기 어려운 코드다.)
  await releaseE2eLock();

  if (chainE2eReady()) return;

  const lines = [
    '',
    '='.repeat(78),
    '🔴 CHAIN_E2E 미설정 — 실어댑터 검증을 건너뛰었습니다.',
    '',
    `   건너뛴 스펙: ${GUARDED_SPECS.join(' · ')}`,
    `   빠진 환경변수: ${missingChainE2eEnv().join(', ')}`,
    '',
    '   이 초록불은 체인 경계를 검증하지 않았습니다 —',
    '   mapEthersError 실분류 · isNonceUsed · 실제 revert 동작은 확인되지 않았습니다.',
    '',
    '   실행하려면 위 변수를 채우고, 스킵을 실패로 만들려면 CHAIN_E2E_REQUIRED=1 을 주세요.',
    '='.repeat(78),
    '',
  ];

  // 리포터 출력이 목적인 파일이라 `console` 을 쓴다. Nest 로거를 쓰면 접두사가 붙고
  // 테스트 요약과 섞여 오히려 안 보인다.
  console.warn(lines.join('\n'));

  // 스위치가 켜져 있으면 배너로 끝내지 않는다. 종료 코드가 0 이면 파이프라인은 여전히 초록이다.
  if (chainE2eRequired()) {
    throw new Error(
      'CHAIN_E2E_REQUIRED=1 인데 실어댑터 검증이 건너뛰어졌습니다 — 위 배너 참조.',
    );
  }
}
