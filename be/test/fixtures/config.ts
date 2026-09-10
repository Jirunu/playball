import type { DynamicModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { envSchema } from '../../src/common/config/env.schema';

/**
 * 통합 테스트용 전역 `ConfigModule`.
 *
 * ## 왜 헬퍼가 필요한가 (S15P21A503-424)
 *
 * `ConfigModule.forRoot()` 를 옵션 없이 부르면 `@nestjs/config` 가 **cwd 의 `.env`**
 * (= `be/.env`)를 읽는다. 병합 결과는 `{ ...be/.env, ...process.env }` 라서,
 * `.env.test` 에 **없는** 키만 `be/.env` 가 조용히 채운다.
 *
 * 그래서 개발자의 로컬 설정이 테스트 결과를 바꿨다. 368 에서 `be/.env` 를 Amoy 로 두자
 * 인덱서 통합 스펙이 14건 중 12건 실패했다 — `.env.test` 에 `CHAIN_ID` 와
 * `INDEXER_START_BLOCK` 이 없어서 Amoy 값(80002 · 47108374)이 새어 들어왔다.
 * **증상은 "테스트가 깨졌다" 로만 보여서 코드 회귀로 오진하기 쉽다.**
 *
 * CI 는 이 함정에 걸리지 않는다 — `.env` 가 커밋되지 않고 Jenkins 가 환경변수를
 * 프로세스에 직접 주입한다. 즉 **로컬에서만 재현되는 함정**이라 더 오래 숨는다.
 *
 * ## 어떻게 막나
 *
 * `ignoreEnvFile: true` 로 파일을 아예 읽지 않는다. 값은 jest `setupFiles` 가 돌리는
 * `test/setup-env.ts` 가 `.env.test` 를 `process.env` 에 넣어 채운다. dotenv 는 기존
 * 값을 덮지 않으므로 **CI 가 주입한 값이 여전히 우선한다.**
 *
 * 규칙은 한 문장이다 — *테스트는 파일이 아니라 프로세스 환경만 본다.*
 *
 * `src/clients/chain/*.module.spec.ts` 세 곳이 이미 같은 방식을 쓰고 있었다.
 * 이 헬퍼는 그 패턴을 통합 테스트로 넓히면서 한곳에 모은 것이다.
 *
 * @param overrides 이 스펙만 다르게 둘 환경변수. `envSchema` 검증은 **우회하지 않는다** —
 *   덮은 값도 스키마를 통과해야 한다. 검증을 건너뛰면 운영과 다른 설정으로 도는
 *   테스트가 된다.
 */
export function testConfigModule(
  overrides?: Record<string, string>,
): Promise<DynamicModule> {
  return ConfigModule.forRoot({
    isGlobal: true,
    ignoreEnvFile: true,
    validate: (config: Record<string, unknown>) =>
      envSchema.parse({ ...config, ...overrides }),
  });
}
