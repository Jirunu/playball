/**
 * 기동 전 DB 스키마 동기화 (S15P21A503-272).
 *
 * `pnpm dev` 와 `pnpm --filter be test:e2e` 앞에 붙어서, 저장소의 마이그레이션과 생성
 * 클라이언트를 내 로컬 DB 에 맞춘다. 스키마가 바뀐 브랜치를 받은 사람이 아무것도 치지
 * 않아도 되게 하는 것이 목적이다.
 *
 * ```
 * node prisma/db-sync.mts            → be/.env      (개발 DB 5442)
 * node prisma/db-sync.mts .env.test  → be/.env.test (테스트 DB 5443)
 * ```
 *
 * ## 왜 `migrate deploy` 인가
 *
 * `migrate dev` 와 달리 대화형 프롬프트가 없고 DB 를 리셋하지 않는다. `prisma/migrations/`
 * 에 있는데 아직 적용되지 않은 것만 순서대로 적용한다. 그래서 팀원 전원의 기동 훅에 넣어도
 * 남의 로컬 데이터가 날아가지 않는다. 새 마이그레이션 생성은 계속 사람이 `pnpm migrate` 로 한다.
 *
 * ## 왜 `.mts` 인가
 *
 * Node 22.18+ 는 타입 표기만 지워서 `.ts` 를 그대로 실행한다(ts-node 부팅 700ms 를 아낀다).
 * 다만 확장자가 `.ts` 면 모듈 종류가 불분명해서 매 기동마다 `MODULE_TYPELESS_PACKAGE_JSON`
 * 경고가 뜨는데, 그 경고가 권하는 해결책(`"type": "module"`)을 따르면 NestJS 앱이 통째로
 * 깨진다. `.mts` 는 ESM 임을 확장자로 못 박아 그 경고를 없앤다.
 *
 * ## 전제
 *
 * - **cwd 는 `be/`** 다. package.json 스크립트는 패키지 루트에서 돌고, 인자로 넘기는
 *   `prisma/db-sync.mts` 자체가 그 기준의 상대 경로다. prisma 실행 파일도 같은 기준으로
 *   찾으므로 PATH 에 기대지 않는다 — 셸에서 `node prisma/db-sync.mts` 로 직접 불러도 된다.
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createConnection } from 'node:net';
import { config } from 'dotenv';

/** 컨테이너가 꺼져 있으면 즉시 거절당하므로, 이 시간은 사실상 방화벽·행 상태 대비다. */
const PROBE_TIMEOUT_MS = 1500;
const DEFAULT_POSTGRES_PORT = 5432;

const envFile = process.argv[2] ?? '.env';

/**
 * cwd(= `be/`) 기준 상대 경로다. PATH 에 기대면 pnpm 스크립트 밖에서 부를 때
 * cmd 의 "'prisma' is not recognized" 로 끝나서 원인을 알기 어렵다.
 * 상대 경로라 저장소 경로에 공백이 있어도 따옴표 문제가 생기지 않는다.
 */
const PRISMA_BIN =
  process.platform === 'win32'
    ? 'node_modules\\.bin\\prisma.CMD'
    : 'node_modules/.bin/prisma';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** 열려 있는 TCP 포트인지만 본다. 인증도 쿼리도 하지 않는다 — 컨테이너 생사만 가린다. */
function probe(host: string, port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = createConnection({ host, port });
    const finish = (reachable: boolean): void => {
      socket.destroy();
      done(reachable);
    };
    socket.setTimeout(PROBE_TIMEOUT_MS);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

/** stdio 를 물려줘서 Prisma 출력이 그대로 보이게 한다. 실패하면 그 종료 코드로 끝낸다. */
function runPrisma(args: string[], databaseUrl: string): void {
  const result = spawnSync(PRISMA_BIN, args, {
    stdio: 'inherit',
    shell: true, // Windows 에서 .CMD 를 실행하려면 셸이 필요하다
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });

  if (result.error) {
    fail(`✖ prisma 를 실행할 수 없다: ${result.error.message}`);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

async function main(): Promise<void> {
  if (!existsSync(PRISMA_BIN)) {
    fail('✖ prisma 를 찾을 수 없다 — be/ 에서 pnpm i 를 먼저 실행해라.');
  }

  // ── ① env 로드 ──────────────────────────────────────────────────────────
  // dotenv 는 이미 설정된 값을 덮지 않는다. CI 가 주입한 DATABASE_URL 이 항상 이긴다 —
  // Jenkins 는 5432 를 쓰므로 여기서 .env.test 의 5443 으로 덮으면 CI 가 통째로 깨진다.
  config({ path: envFile, quiet: true });

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    fail(
      `✖ DATABASE_URL 이 없다 — be/${envFile} 를 확인해라.\n` +
        `  처음 세팅이라면: Copy-Item be\\.env.example be\\.env`,
    );
  }

  let target: URL;
  try {
    target = new URL(databaseUrl);
  } catch {
    fail(
      `✖ DATABASE_URL 을 주소로 읽을 수 없다 — be/${envFile} 의 값을 확인해라.`,
    );
  }
  const host = target.hostname;
  const port = Number(target.port) || DEFAULT_POSTGRES_PORT;

  // ── ② 연결 확인 ─────────────────────────────────────────────────────────
  // Prisma 도 P1001 로 알려 주지만, 무엇을 하라는 말이 없다. 그 한 줄을 위해 먼저 본다.
  if (!(await probe(host, port))) {
    fail(
      `✖ DB 에 연결할 수 없다 — ${host}:${port} (be/${envFile} 의 DATABASE_URL)\n` +
        `  컨테이너가 꺼져 있을 가능성이 높다. 먼저 실행:\n\n` +
        `      pnpm infra:up\n`,
    );
  }

  // ── ③ 동기화 ────────────────────────────────────────────────────────────
  // deploy 는 DB 를, generate 는 생성 클라이언트를 맞춘다. 둘은 대상이 다르므로 어느 하나로
  // 갈음할 수 없다. generate 는 스키마만 읽으므로 캐시 없이 매번 돌린다 — mtime 캐시가
  // 틀리는 순간 이 스크립트가 없애려는 사고가 그대로 돌아온다.
  runPrisma(['migrate', 'deploy'], databaseUrl);
  runPrisma(['generate'], databaseUrl);
}

// top-level await 은 tsconfig 의 `module: "commonjs"` 아래에서 막힌다(TS1378).
// 예상 못 한 예외도 `&&` 가 알아볼 수 있도록 종료 코드 1 로 떨군다.
main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
