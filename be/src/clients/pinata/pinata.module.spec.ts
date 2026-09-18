import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { envSchema } from '../../common/config/env.schema';
import { HttpPinataAdapter } from './adapters/http-pinata.adapter';
import { PinataModule } from './pinata.module';
import { PINATA_PORT, type PinataPort } from './pinata.port';

/**
 * `PinataModule` 배선 (S15P21A503-716).
 *
 * ## 왜 배선을 테스트하나
 *
 * `PINATA_JWT` 가 `.optional()` 이라 **없어도 부팅은 통과한다.** 그 대가로 "토큰 없이
 * 조립됐는데 첫 업로드에서야 터지는" 상태가 가능해지는데, 그것을 막는 것이 팩토리의 단언이다.
 * 단언이 사라지면 아무 테스트도 안 깨지므로 여기서 못 박는다.
 */

/** envSchema 의 무조건 필수 항목. `ai.module.spec.ts` 와 같은 값을 쓴다. */
const BASE = {
  DATABASE_URL: 'postgresql://test:test@localhost:5443/app_test',
  CHAIN_ADAPTER: 'mock',
  AI_ADAPTER: 'fallback',
  CLOSE_MARGIN_SECONDS: '15',
  CHARGE_REMINT_AFTER_MINUTES: '30',
  WALLET_CHALLENGE_SECRET: 'test-only-wallet-challenge-secret-not-a-real-value',
  JWT_SECRET: 'test-only-jwt-secret-not-a-real-value-do-not-reuse',
};

async function resolve(env: Record<string, string>): Promise<PinataPort> {
  const moduleRef = await Test.createTestingModule({
    imports: [
      ConfigModule.forRoot({
        isGlobal: true,
        ignoreEnvFile: true,
        validate: () => envSchema.parse(env),
      }),
      PinataModule,
    ],
  }).compile();

  return moduleRef.get<PinataPort>(PINATA_PORT);
}

describe('PinataModule 배선', () => {
  /**
   * 🔴 **`ConfigModule` 이 검증한 값을 `process.env` 에 심는다.**
   *
   * 그래서 앞 테스트가 넣은 `PINATA_JWT` 가 뒤 테스트의 `ConfigService.get` 으로 흘러들어,
   * *"토큰이 없으면 실패한다"* 가 **앞 테스트 덕분에 통과해 버린다.** 실제로 이 파일을 처음
   * 돌렸을 때 그 모양으로 깨졌다. 순서에 기대지 않도록 매번 지운다.
   */
  beforeEach(() => {
    delete process.env.PINATA_JWT;
  });

  afterAll(() => {
    delete process.env.PINATA_JWT;
  });

  it('PINATA_JWT 가 있으면 HTTP 어댑터를 주입한다', async () => {
    const port = await resolve({ ...BASE, PINATA_JWT: 'test-only-token' });

    expect(port).toBeInstanceOf(HttpPinataAdapter);
  });

  /**
   * 🔴 토큰 없이 조용히 조립되면 **첫 업로드에서야** 터진다. 그때는 이미 사용자가 민팅을
   * 누른 뒤다 — 조립 시점에 끊는다.
   */
  it('🔴 PINATA_JWT 가 없으면 조립에서 실패한다', async () => {
    await expect(resolve(BASE)).rejects.toThrow(/PINATA_JWT/);
  });

  it('env 스키마가 PINATA_JWT 를 알고 있다', () => {
    const parsed = envSchema.parse({ ...BASE, PINATA_JWT: 'test-only-token' });

    expect(parsed.PINATA_JWT).toBe('test-only-token');
    // 기본값이 실수로 사라지면 타임아웃이 `undefined` 가 되어 AbortSignal 이 즉시 발화한다.
    expect(parsed.PINATA_TIMEOUT_MS).toBe(30000);
  });
});
