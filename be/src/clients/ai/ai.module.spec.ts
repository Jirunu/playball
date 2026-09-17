import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { envSchema } from '../../common/config/env.schema';
import { FallbackAiAdapter } from './adapters/fallback-ai.adapter';
import { HttpAiAdapter } from './adapters/http-ai.adapter';
import { AiModule } from './ai.module';
import { AI_PORT, type AiPort } from './ai.port';

/**
 * `AiModule` 배선 (S15P21A503-504).
 *
 * ## 왜 스위치를 테스트하나
 *
 * `AI_ADAPTER` 를 잘못 잡으면 **조용히 잘못 돈다.** `fallback` 으로 운영에 올라가면
 * `"정보 없음"` 만 담긴 사전 정보가 경기마다 한 번씩 저장되고 — 완료 기준이 "경기당 한 번"
 * 이라 — 그 상태가 굳는다. 에러는 하나도 안 난다. `chain.module.spec.ts` 가 같은 성질의
 * 함정을 두고 쓰인 파일이다.
 */

/** envSchema 의 무조건 필수 항목. chain.module.spec.ts 와 같은 값을 쓴다. */
const BASE = {
  DATABASE_URL: 'postgresql://test:test@localhost:5443/app_test',
  CHAIN_ADAPTER: 'mock',
  CLOSE_MARGIN_SECONDS: '15',
  CHARGE_REMINT_AFTER_MINUTES: '30',
  WALLET_CHALLENGE_SECRET: 'test-only-wallet-challenge-secret-not-a-real-value',
  JWT_SECRET: 'test-only-jwt-secret-not-a-real-value-do-not-reuse',
};

// validate 로 주입하면 ConfigService 에서 가장 높은 우선순위를 갖는다.
async function resolve(env: Record<string, string>): Promise<AiPort> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        validate: () => envSchema.parse(env),
      }),
      AiModule,
    ],
  }).compile();

  return moduleRef.get<AiPort>(AI_PORT);
}

describe('AiModule 배선', () => {
  it('AI_ADAPTER=fallback 이면 폴백 어댑터를 주입한다', async () => {
    const port = await resolve({ ...BASE, AI_ADAPTER: 'fallback' });

    expect(port).toBeInstanceOf(FallbackAiAdapter);
  });

  it('AI_ADAPTER=http 면 HTTP 어댑터를 주입한다', async () => {
    const port = await resolve({
      ...BASE,
      AI_ADAPTER: 'http',
      AI_BASE_URL: 'http://ai:8000',
    });

    expect(port).toBeInstanceOf(HttpAiAdapter);
  });

  /**
   * 주소 없이 뜨면 **첫 수집에서야 터진다 — 그때는 정오라 아무도 안 보고 있다.**
   * `CHAIN_ADAPTER=rpc` 의 필수값들과 같은 처리다.
   */
  it('AI_ADAPTER=http 인데 AI_BASE_URL 이 없으면 부팅이 실패한다', async () => {
    await expect(resolve({ ...BASE, AI_ADAPTER: 'http' })).rejects.toThrow(
      'AI_ADAPTER=http이면 AI_BASE_URL이 필수',
    );
  });

  it('AI_ADAPTER=fallback 이면 AI_BASE_URL 없이도 뜬다 — 커밋되는 .env.test 가 이 경로다', async () => {
    await expect(
      resolve({ ...BASE, AI_ADAPTER: 'fallback' }),
    ).resolves.toBeDefined();
  });

  /**
   * 타임아웃 둘이 **뒤바뀌어도 에러가 안 난다** — 챗봇이 조용히 60초짜리 요청이 되고
   * 수집 잡은 15초에 끊겨 사전 정보가 영영 안 채워진다. 둘 다 화면에서 한참 뒤에야 보인다.
   * 그래서 배선을 값으로 확인한다 (S15P21A503-182).
   */
  it('AI_ADAPTER=http 면 두 타임아웃이 각자의 호출에 붙는다', async () => {
    const port = await resolve({
      ...BASE,
      AI_ADAPTER: 'http',
      AI_BASE_URL: 'http://ai:8000',
      AI_TIMEOUT_MS: '500',
      AI_PREGAME_TIMEOUT_MS: '7000',
    });

    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('연결 실패'));

    await expect(
      port.askQuestion({ question: '두산 선발 누구야?', sessionId: '42:abc' }),
    ).rejects.toThrow('timeout 500ms');

    await expect(
      port.fetchPregameBrief({
        awayTeam: '두산',
        homeTeam: 'LG',
        gameId: '42',
      }),
    ).rejects.toThrow('timeout 7000ms');

    jest.restoreAllMocks();
  });
});
