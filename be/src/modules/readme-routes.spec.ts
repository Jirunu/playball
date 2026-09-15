import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * `modules/README.md` 에 적힌 엔드포인트가 **실제 라우트와 같은지** 지키는 검사
 * (S15P21A503-465).
 *
 * ## 🔴 왜 필요한가 — 문서가 세 번 뒤처졌다
 *
 * | 절 | 무엇이 틀렸나 | 언제 틀어졌나 |
 * |---|---|---|
 * | `auth` | 경로 7개 중 **0개 일치**. `POST /login` → 실제 `POST /log-in` 등 | 감사(AUTH-05)가 찾을 때까지 |
 * | `claims` | `GET /me/claims` → 실제 `GET /users/:userId/claims` | S15P21A503-409 이후 |
 * | `users` | `GET /me` → 실제 `GET /users/:userId` 외 2개 | S15P21A503-409 이후 |
 *
 * 셋 다 **사람이 손으로 옮겨 적었기** 때문에 생겼다. 라우트가 바뀔 때 README 를 함께
 * 고쳐야 한다는 것을 아무것도 강제하지 않았다.
 *
 * ## 무엇을 지키나 — "문서에 적힌 것은 실재해야 한다"
 *
 * **한 방향만 본다.** 문서에 적힌 경로가 실제 라우트에 없으면 실패한다. 반대(실제에 있는데
 * 문서에 없는 것)는 **보지 않는다** — README 는 *"주요 엔드포인트"* 를 적는 곳이지 전수
 * 목록이 아니고, 그것까지 강제하면 라우트를 하나 늘릴 때마다 문서를 고쳐야 한다.
 *
 * 🔴 **틀린 경로를 적는 것이 안 적는 것보다 나쁘다.** 없는 경로를 보고 구현하면 404 를
 * 만나고, 그 404 의 원인을 문서에서 찾을 수 없다.
 *
 * ## 왜 Nest 를 띄우지 않나
 *
 * `NestFactory.create(AppModule)` 은 `PrismaService` 를 함께 띄워 **DB 를 요구한다.**
 * CI 의 `be` 단위 테스트에는 DB 가 없다(`run-ci.sh` 가 `test:e2e` 를 부르지 않는다).
 * 그래서 데코레이터를 소스에서 읽는다 — 라우팅 규칙이 단순해(접두사 + 경로) 파싱으로 충분하다.
 */

/** 전역 접두사. `main.ts` 의 `setGlobalPrefix` 와 같아야 한다 */
const GLOBAL_PREFIX = '/api/v1';

/** `@Controller('...')` 에서 기본 경로를 뽑는다 */
const CONTROLLER_RE = /@Controller\(\s*'([^']*)'\s*\)/;

/** `@Get('...')` · `@Post()` 등에서 하위 경로를 뽑는다. 인자가 없으면 빈 문자열 */
const METHOD_RE = /@(Get|Post|Put|Patch|Delete)\(\s*(?:'([^']*)')?\s*\)/g;

/** README 의 인라인 코드에서 `GET /api/v1/...` 꼴을 뽑는다 */
const DOC_ROUTE_RE = /`(GET|POST|PUT|PATCH|DELETE) (\/api\/v1\/[^`]*)`/g;

/**
 * 경로 조각을 하나로 잇는다. 빈 조각과 중복 슬래시를 정리한다.
 *
 * @param parts 이을 조각들
 * @returns `/api/v1/...` 꼴 경로
 */
function joinPath(...parts: string[]): string {
  const joined = parts
    .map((p) => p.replace(/^\/+|\/+$/g, ''))
    .filter((p) => p !== '')
    .join('/');
  return `/${joined}`;
}

/**
 * `src/modules` 아래의 모든 컨트롤러 파일을 모은다.
 *
 * @param dir 훑을 디렉터리
 * @returns 파일 경로 목록
 */
function collectControllers(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      out.push(...collectControllers(full));
      continue;
    }
    if (name.endsWith('.controller.ts')) out.push(full);
  }
  return out;
}

/**
 * 컨트롤러 데코레이터에서 실제 라우트를 뽑는다.
 *
 * @param modulesRoot `src/modules` 경로
 * @returns `"GET /api/v1/..."` 집합
 */
function actualRoutes(modulesRoot: string): Set<string> {
  const routes = new Set<string>();

  for (const file of collectControllers(modulesRoot)) {
    const src = readFileSync(file, 'utf8');
    const base = CONTROLLER_RE.exec(src)?.[1];
    if (base === undefined) continue;

    // `exec` 를 반복하므로 lastIndex 를 초기화한다 — 전역 정규식은 상태를 들고 있다.
    METHOD_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = METHOD_RE.exec(src)) !== null) {
      routes.add(
        `${m[1]?.toUpperCase() ?? ''} ${joinPath(GLOBAL_PREFIX, base, m[2] ?? '')}`,
      );
    }
  }

  return routes;
}

describe('modules README 의 엔드포인트 목록', () => {
  const modulesRoot = __dirname;
  const readme = readFileSync(join(modulesRoot, 'README.md'), 'utf8');

  it('문서에 적힌 경로가 모두 실제 라우트에 있다', () => {
    const actual = actualRoutes(modulesRoot);

    const documented: string[] = [];
    DOC_ROUTE_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = DOC_ROUTE_RE.exec(readme)) !== null) {
      documented.push(`${m[1] ?? ''} ${m[2] ?? ''}`);
    }

    // 🔴 0건이면 통과가 아니라 실패다. 정규식이 안 맞으면 조용히 아무것도 검사하지 않는다.
    expect(documented.length).toBeGreaterThan(0);

    const missing = documented.filter((d) => !actual.has(d));

    // 실패 메시지에 **어느 경로인지**를 담는다 — 개수만으로는 고칠 곳을 못 찾는다.
    expect(missing).toEqual([]);
  });

  it('문서가 컨트롤러를 하나도 못 찾는 상태가 아니다', () => {
    // 위 테스트의 전제다. 컨트롤러 수집이 깨지면 `actual` 이 비고, 그러면 문서의
    // 모든 경로가 "없다" 로 잡혀 원인을 오해하게 된다.
    expect(actualRoutes(modulesRoot).size).toBeGreaterThan(10);
  });
});
