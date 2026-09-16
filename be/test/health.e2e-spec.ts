import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import type { Env } from '../src/common/config/env.schema';
import { CHAIN_PORT } from '../src/clients/chain/chain.port';
import type { MockChainAdapter } from '../src/clients/chain/adapters/mock-chain.adapter';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { IndexerService } from '../src/indexer/indexer.service';

/**
 * 헬스체크의 인덱서 지연 노출 (S15P21A503-457).
 *
 * ## 왜 e2e 여야 하나
 *
 * 이 티켓이 잇는 것은 **세 조각이 한 프로세스 안에서 같은 인스턴스를 공유하는가**다 —
 * 인덱서 틱이 쓰고, 메모리 스토어가 들고, health 컨트롤러가 읽는다. 셋 중 어느 하나라도
 * 다른 인스턴스를 잡으면 **health 는 영영 `null` 만 답한다.** 유닛 목으로는 그 배선을
 * 확인할 수 없다 — 목은 언제나 같은 객체를 돌려주기 때문이다.
 *
 * 커서를 인위적으로 뒤로 돌리는 것도 실 DB 가 있어야 한다.
 *
 * ## ⚠️ 실 DB(`db-test`, 5443)가 필요하다
 *
 * ```powershell
 * $env:DATABASE_URL="postgresql://test:test@localhost:5443/app_test"
 * pnpm --filter be exec prisma migrate deploy
 * ```
 */

type HealthBody = {
  success: true;
  data: {
    db: 'ok';
    indexer: {
      lastProcessedBlock: string | null;
      chainHead: string | null;
      safeHead: string | null;
      finalityLag: number | null;
      lag: number | null;
      lastTickAt: string | null;
      consecutiveFailures: number;
    };
  };
};

describe('헬스체크 — 인덱서 지연 노출 (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let indexer: IndexerService;
  let chain: MockChainAdapter;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication<NestExpressApplication>();
    configureApp(app, app.get<ConfigService<Env, true>>(ConfigService));
    await app.init();

    prisma = app.get(PrismaService);
    indexer = app.get(IndexerService);
    // `.env.test` 의 `CHAIN_ADAPTER=mock` 이라 이 토큰에 목이 들어 있다.
    chain = app.get<MockChainAdapter>(CHAIN_PORT);
  });

  afterAll(async () => {
    await prisma.indexerCursor.deleteMany({});
    await prisma.chainEvent.deleteMany({});
    await app.close();
  });

  beforeEach(async () => {
    await prisma.indexerCursor.deleteMany({});
    await prisma.chainEvent.deleteMany({});
  });

  async function readHealth() {
    const response = await request(app.getHttpServer()).get('/api/v1/health');
    expect(response.status).toBe(200);
    return (response.body as HealthBody).data;
  }

  /**
   * 🔴 **이것이 이 티켓의 존재 이유다** (S15P21A503-457).
   *
   * 446 은 인출 버튼 더블클릭으로 인덱서 커서가 영구 정지하는 결함이었다. 그것이 실제로
   * 터졌다면 **아무도 몰랐을 것이다** — `tick()` 의 예외는 스케줄러가 삼켜 로그만 남기고,
   * `GET /health` 는 `{ db: 'ok' }` 만 답해 **인덱서가 죽어도 200** 이었다.
   *
   * 커서가 서면 충전 확정·베팅 확정·정산·수령이 전부 멈추는데 밖에서는 서버가 건강해 보인다.
   *
   * ## 🔴 모르는 것을 0 으로 답하지 않는다
   *
   * 아직 틱이 한 번도 돌지 않았으면 체인 머리를 모른다. 그때 `lag: 0` 을 주면 *"모른다"* 와
   * *"따라잡았다"* 가 같은 값이 되어 **정지를 건강으로 읽는다.** 부팅 직후가 정확히 그
   * 상태이고, 그 순간 지연을 0 이라 답하면 모니터링이 첫 경보를 놓친다.
   *
   * ⚠️ **이 테스트는 아래 틱 테스트보다 먼저 돌아야 한다.** 스토어가 프로세스 메모리라
   * 한 번 틱이 돌면 `safeHead` 가 남는다 — Jest 는 선언 순서대로 돌므로 순서를 바꾸지 마라.
   */
  it('🔴 인덱서 지표를 응답에 싣고, 틱 전에는 전부 null 이다 (S15P21A503-457)', async () => {
    const health = await readHealth();

    expect(health.db).toBe('ok');
    expect(health.indexer).toEqual({
      lastProcessedBlock: null,
      chainHead: null,
      safeHead: null,
      finalityLag: null,
      lag: null,
      lastTickAt: null,
      consecutiveFailures: 0,
    });
  });

  /**
   * 🔴 **완료 기준** — *"커서를 인위적으로 뒤로 돌린 뒤 health 가 그 격차를 보고하는지"*.
   *
   * 커서를 되돌리는 것은 **인덱서가 뒤처진 상태를 만드는 가장 정확한 방법**이다. 실제
   * 정지에서는 체인 머리가 앞서 나가지만, 목 체인은 우리가 블록을 올려야 움직인다 —
   * 상대적인 격차는 어느 쪽을 옮기든 같다.
   */
  it('🔴 커서를 뒤로 돌리면 그 격차를 보고한다 (S15P21A503-457)', async () => {
    // 목 체인은 0 블록에서 시작한다. `CHAIN_CONFIRMATIONS=5` 라 그대로 두면
    // `safeHead = 0 − 5` 이 되어 틱이 아무것도 하지 않고 돌아간다.
    chain.advanceBlocks(100);
    await indexer.tick();

    const afterTick = await readHealth();
    // 틱이 돌았으므로 이제 체인 머리를 안다.
    expect(afterTick.indexer.safeHead).not.toBeNull();
    expect(afterTick.indexer.lastTickAt).not.toBeNull();
    expect(afterTick.indexer.consecutiveFailures).toBe(0);

    const head = BigInt(afterTick.indexer.safeHead ?? '0');

    // 커서를 10 블록 뒤로 돌린다.
    await prisma.indexerCursor.updateMany({
      data: { lastProcessedBlock: head - 10n },
    });

    const behind = await readHealth();
    expect(behind.indexer.lastProcessedBlock).toBe((head - 10n).toString());
    // 🔴 여기가 요점이다 — 격차가 숫자로 보인다.
    expect(behind.indexer.lag).toBe(10);
  });

  /**
   * 🔴 **조용한 체인에서도 틱이 돌았다는 사실이 보여야 한다** (S15P21A503-457).
   *
   * 커서가 머리를 따라잡으면 `tick()` 은 할 일이 없어 일찍 돌아간다. 그 경로에서 기록을
   * 빠뜨리면 **`lastTickAt` 이 얼어붙는다** — 폴링 루프는 멀쩡히 도는데 밖에서는 *"마지막
   * 틱이 한참 전"* 으로 보여 **없는 장애를 만든다.** 조용한 체인일수록 그 오해가 오래간다.
   *
   * ⚠️ 이 경로에서 `safeHead` 자체는 바뀌지 않는다 — 유휴란 곧 `커서 ≥ safeHead` 이고,
   * 머리가 앞서 나갔다면 유휴가 아니기 때문이다. 그래서 여기서 보는 것은 **시각**이다.
   */
  it('🔴 할 일이 없는 틱도 마지막 틱 시각을 갱신한다 (S15P21A503-457)', async () => {
    chain.advanceBlocks(100);
    await indexer.tick(); // 커서가 머리를 따라잡는다

    const first = await readHealth();
    expect(first.indexer.lastTickAt).not.toBeNull();

    // 같은 높이에서 한 번 더. 이번에는 처리할 범위가 없어 일찍 돌아간다.
    await new Promise((resolve) => setTimeout(resolve, 5));
    await indexer.tick();

    const second = await readHealth();
    expect(second.indexer.lastTickAt).not.toBeNull();
    expect(new Date(second.indexer.lastTickAt ?? 0).getTime()).toBeGreaterThan(
      new Date(first.indexer.lastTickAt ?? 0).getTime(),
    );
  });
});
