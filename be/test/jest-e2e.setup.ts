/**
 * @file jest-e2e.setup.ts
 * @description e2e 실행 전에 테스트 DB 를 독점한다 (S15P21A503-677).
 *
 * 이유와 구조는 [`fixtures/e2e-lock.ts`](./fixtures/e2e-lock.ts) 에 있다.
 *
 * ## `setupFiles` 가 아니라 `globalSetup` 이다
 *
 * `setup-env.ts`(`setupFiles`)는 **스펙 파일마다** 각 워커에서 다시 돈다. 락은 실행 전체에
 * 하나여야 하고 커넥션이 실행 내내 살아 있어야 하므로, jest 메인 프로세스에서 한 번만 도는
 * `globalSetup` 이어야 한다.
 *
 * 그래서 env 로드도 여기서 다시 한다 — `setupFiles` 는 아직 돌기 전이다.
 */

import { resolve } from 'node:path';
import { config } from 'dotenv';
import { acquireE2eLock } from './fixtures/e2e-lock';

export default async function setup(): Promise<void> {
  // `setup-env.ts` 와 같은 파일을 같은 규칙으로 읽는다 — dotenv 는 이미 설정된 값을 덮지
  // 않으므로 CI 가 주입한 DATABASE_URL 이 언제나 이긴다.
  config({ path: resolve(__dirname, '..', '.env.test') });

  const connectionString = process.env.DATABASE_URL;
  if (connectionString === undefined || connectionString === '') {
    // 여기서 막지 않으면 스펙마다 제각각의 연결 오류로 흩어져 원인이 안 보인다.
    throw new Error(
      'DATABASE_URL 이 없습니다 — be/.env.test 를 확인하세요 (e2e 락을 잡을 수 없습니다).',
    );
  }

  await acquireE2eLock(connectionString);
}
