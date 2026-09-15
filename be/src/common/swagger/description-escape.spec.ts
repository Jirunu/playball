import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Swagger 설명 문자열의 **이스케이프 누출**을 막는 정적 검사 (S15P21A503-594).
 *
 * ## 무엇을 잡나
 *
 * TypeScript 문자열에서 `'…\\n'` 는 줄바꿈이 아니라 **글자 그대로 백슬래시와 n** 이다.
 * Swagger 화면에 `\n` 이 그대로 보인다.
 *
 * ## 🔴 왜 테스트가 필요한가 — 다른 어떤 검사도 이것을 못 잡는다
 *
 * 이 실수는 **문법적으로 완전히 올바르다.** `tsc` 도 `eslint` 도 통과하고, 런타임도 멀쩡히
 * 돈다 — 화면에 이상한 글자가 보일 뿐이다. 그래서 **렌더해서 눈으로 보거나, 여기처럼
 * 소스를 세지 않으면 알 수 없다.**
 *
 * 실제로 두 번 놓쳤다.
 *
 * | 언제 | 어떻게 발견됐나 |
 * |---|---|
 * | S15P21A503-467 | 렌더된 description 786개를 **기계 대조하다** 우연히 |
 * | S15P21A503-594 | 위에서 보고된 것을 뒤늦게 고침 |
 *
 * 두 번 다 **임시 스크립트를 그때그때 짰다.** 이 파일이 그것을 상설로 만든다.
 *
 * ## 왜 Nest 를 띄우지 않고 소스를 읽나
 *
 * 렌더해서 세는 쪽이 더 정확하지만 `NestFactory.create(AppModule)` 은 `PrismaService` 를
 * 함께 띄워 **DB 를 요구한다.** CI 의 `be` 단위 테스트에는 DB 가 없다(`run-ci.sh` 가
 * `test:e2e` 를 부르지 않는다). DB 가 필요한 검사로 만들면 **CI 에서 안 돌아 의미가 없다.**
 *
 * 그래서 **원인**을 잡는다 — 사람이 `\\n` 을 적는 순간을 막으면 렌더 결과는 따라온다.
 */

/** 역슬래시 한 글자. 이 파일이 **스스로를 잡지 않도록** 문자 코드로 만든다 */
const BACKSLASH = String.fromCharCode(92);

/**
 * 찾는 것: 소스에 역슬래시가 **두 개** 연달아 오고 그다음이 `n` 인 자리.
 *
 * 문자열 리터럴 안에서 그것은 *"백슬래시 + n"* 을 뜻하고, 화면에 그대로 찍힌다.
 */
const LEAKED_NEWLINE = BACKSLASH + BACKSLASH + 'n';

/** 검사에서 뺄 디렉터리. 생성물은 우리가 쓰는 글이 아니다 */
const SKIP_DIRS = new Set(['generated', 'node_modules']);

/**
 * `src` 아래의 모든 `.ts` 를 모은다.
 *
 * @param dir 훑을 디렉터리
 * @returns 파일 경로 목록
 */
function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (SKIP_DIRS.has(name)) continue;
      out.push(...collectTsFiles(full));
      continue;
    }
    if (name.endsWith('.ts')) out.push(full);
  }
  return out;
}

describe('Swagger 설명 문자열의 이스케이프', () => {
  it('🔴 소스 어디에도 리터럴 백슬래시-n 이 없다', () => {
    // `__dirname` 은 `src/common/swagger` 다. 거기서 `src` 로 두 단계 올라간다 —
    // 실행 위치(루트 / be)에 따라 달라지지 않게 하려는 것이다.
    const srcRoot = join(__dirname, '..', '..');

    const offenders: string[] = [];
    for (const file of collectTsFiles(srcRoot)) {
      // 이 파일 자신은 검사 대상에서 뺀다 — 위 상수가 그 문자열을 만들어 낸다.
      if (file.endsWith('description-escape.spec.ts')) continue;

      const lines = readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (line.includes(LEAKED_NEWLINE)) {
          offenders.push(`${file.replace(srcRoot, 'src')}:${i + 1}`);
        }
      });
    }

    // 실패 메시지에 **어디인지**를 담는다. `toHaveLength(0)` 만 쓰면 개수만 보인다.
    expect(offenders).toEqual([]);
  });
});
