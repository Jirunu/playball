/**
 * @file e2e-lock.ts
 * @description e2e 실행이 테스트 DB 를 **독점**하게 만드는 자문 락 (S15P21A503-677).
 *
 * ## 왜 필요한가
 *
 * e2e 를 두 개 동시에 돌리면 **양쪽 다 깨진다.** `be/test` 의 14개 파일이 필터 없는
 * `deleteMany({})` 로 공유 표를 비우는데, 단독 실행에서는 옳은 정리인 그것이 다른
 * 프로세스가 돌고 있으면 그쪽 픽스처를 통째로 날린다.
 *
 * 워크트리나 터미널이 둘이면 그냥 일어난다. 재현 기록은
 * [`S15P21A503-669` 결과 문서](../../../docs/result/backend/S15P21A503-669-e2e-suite-flakiness.md) §1-2.
 *
 * 🔴 **문제는 "동시에 돌리면 깨진다" 가 아니라 "조용히 깨진다" 다.** 실패한 사람은 자기
 * 코드를 의심하고, 따로 돌려 보면 통과하니 원인을 못 찾는다. 이 파일이 그것을 **시끄럽게**
 * 바꾼다.
 *
 * ## 왜 `db-sync.mts` 가 아니라 여기인가
 *
 * 자문 락은 **세션(커넥션) 단위**다. `db-sync` 는 마이그레이션만 하고 끝나므로 그 프로세스가
 * 죽는 순간 락이 풀린다 — 정작 보호해야 할 jest 구간에는 락이 없다. `globalSetup` 은 jest
 * 메인 프로세스에서 돌아서 여기서 연 커넥션이 실행 내내 산다.
 *
 * ## 안전망은 코드가 아니라 커넥션 수명이다
 *
 * 커넥션이 닫히면 PostgreSQL 이 자문 락을 **자동으로** 푼다. 프로세스 강제 종료·크래시·
 * 네트워크 단절이 전부 여기 해당한다. {@link releaseE2eLock} 은 정상 경로의 정리일 뿐이고,
 * *"락이 영원히 안 풀려 아무도 테스트를 못 돌리는"* 상태는 구조적으로 생기지 않는다.
 */

import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client';

/**
 * 이 저장소의 e2e 실행을 가리키는 키. 프로젝트 번호에서 땄다.
 *
 * 자문 락은 **DB 단위**라 개발 DB(5442)를 쓰는 다른 작업과는 애초에 겹치지 않는다.
 * 같은 테스트 DB 안에서 다른 용도의 자문 락을 쓰게 되면 그때 이 값과 겹치지 않게 한다.
 */
const LOCK_KEY = 51_521_503_677n;

/** {@link acquireE2eLock} 이 연 클라이언트. 해제까지 살아 있어야 한다. */
let holder: PrismaClient | null = null;

function createHolder(connectionString: string): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString,
      // 🔴 **튜닝이 아니라 정확성 조건이다.**
      //
      // `max: 1`          락을 잡은 커넥션과 이후 질의가 같은 세션이어야 한다.
      // `idleTimeoutMillis: 0`  유휴 회수를 끈다. 기본값(10초)이면 실행 중간에 커넥션이
      //                   회수되면서 **락이 조용히 풀린다** — 이 파일이 없애려는 것과
      //                   정확히 같은 종류의 사고다.
      //
      // 성능 설정처럼 보이지만 바꾸면 보호가 사라지고, 사라졌다는 신호가 없다.
      max: 1,
      idleTimeoutMillis: 0,
    }),
  });
}

/**
 * 테스트 DB 를 독점한다. 이미 다른 e2e 가 돌고 있으면 **테스트를 시작하지 않고** 끝낸다.
 *
 * @param connectionString 테스트 DB 주소 (`.env.test` 의 `DATABASE_URL`)
 */
export async function acquireE2eLock(connectionString: string): Promise<void> {
  const client = createHolder(connectionString);

  // `pg_try_advisory_lock` 은 **즉시 반환**한다. 대기형(`pg_advisory_lock`)을 쓰면 두 번째
  // 실행이 아무 말 없이 멈춰 있어, 지금의 "조용한 실패" 를 "조용한 멈춤" 으로 바꿀 뿐이다.
  const rows = await client.$queryRaw<
    { ok: boolean }[]
  >`SELECT pg_try_advisory_lock(${LOCK_KEY}) AS ok`;

  if (rows[0]?.ok === true) {
    holder = client;
    return;
  }

  await client.$disconnect();
  refuse(connectionString);
}

/**
 * 락을 풀고 커넥션을 닫는다. 잡은 적이 없으면 아무 일도 하지 않는다.
 *
 * 명시적 해제 없이 `$disconnect()` 만 해도 커넥션이 닫히며 풀리지만, **의도를 남기려고**
 * 먼저 푼다 — 이 줄이 없으면 다음 사람이 *"언제 풀리는 거지"* 를 코드에서 읽을 수 없다.
 */
export async function releaseE2eLock(): Promise<void> {
  if (holder === null) return;

  const client = holder;
  holder = null;

  try {
    await client.$queryRaw`SELECT pg_advisory_unlock(${LOCK_KEY})`;
  } finally {
    await client.$disconnect();
  }
}

/**
 * 거절 배너를 찍고 프로세스를 끝낸다.
 *
 * **throw 하지 않는다.** jest 가 스택 트레이스를 길게 찍어 배너가 묻히는데, 사람이 읽어야
 * 하는 것은 배너다. 락을 못 잡은 경로라 정리할 것도 없다.
 */
function refuse(connectionString: string): never {
  // 비밀값이 섞일 수 있어 호스트·DB 이름만 보여준다.
  let where = connectionString;
  try {
    const url = new URL(connectionString);
    where = `${url.hostname}:${url.port || '5432'}${url.pathname}`;
  } catch {
    where = '(DATABASE_URL 을 주소로 읽지 못했다)';
  }

  // 리포터 출력이 목적이라 `console` 을 쓴다 — `jest-e2e.teardown.ts` 와 같은 판단이다.
  console.error(
    [
      '',
      '='.repeat(78),
      '🔴 다른 e2e 실행이 이미 테스트 DB 를 쓰고 있습니다 — 시작하지 않았습니다.',
      '',
      `   대상 DB: ${where}`,
      '',
      '   e2e 는 이 DB 를 독점해야 합니다. 두 개가 동시에 돌면 서로의 픽스처를 지워',
      '   **양쪽 다** 엉뚱한 곳에서 실패합니다 (S15P21A503-669).',
      '',
      '   확인할 것:',
      '     · 다른 터미널이나 워크트리에서 e2e 가 돌고 있지 않은지',
      '     · 앞선 실행이 멈춘 채 남아 있지 않은지 (남은 node 프로세스를 끄면 락도 풀립니다)',
      '='.repeat(78),
      '',
    ].join('\n'),
  );

  process.exit(1);
}
