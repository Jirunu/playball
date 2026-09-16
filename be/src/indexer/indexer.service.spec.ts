import type { ConfigService } from '@nestjs/config';
import type { ChainPort } from '../clients/chain/chain.port';
import type {
  FinalityPort,
  FinalizedHead,
} from '../clients/chain/finality.port';
import type { Env } from '../common/config/env.schema';
import { IndexerStatusStore } from '../common/observability/indexer-status.store';
import type { PrismaService } from '../common/prisma/prisma.service';
import { IndexerService } from './indexer.service';

/**
 * 🔴 **틱이 체인 머리를 언제 기록하는가** (S15P21A503-596).
 *
 * ## 이 파일이 생긴 이유
 *
 * 509 이후 `safeHead` 는 `finalized` 태그다. 태그가 멈추면 인덱싱 전체가 멈추는데, 커서가
 * 그 멈춘 경계를 따라잡아 `/health` 의 `lag` 은 **0** 이 된다 — 가장 건강한 숫자와 완전한
 * 정지가 같은 값으로 보인다. 그 구분을 만들려면 **머리를 따로 기록**해야 한다.
 *
 * ## 🔴 기록 시점이 이 티켓의 핵심이다
 *
 * 태그가 `UNKNOWN` 인 틱은 `recordSuccess` 까지 못 간다.
 *
 * ```ts
 * if (finalizedHead.kind === 'UNKNOWN') return;   // ← 여기서 나간다
 * …
 * this.status?.recordSuccess(safeHead);           // 여기까지 못 온다
 * ```
 *
 * 스케줄러도 **예외일 때만** 실패를 세는데 `UNKNOWN` 은 정상 반환이다. 그래서 고치기
 * 전에는 그 틱이 **아무 흔적도 남기지 않았다.** 태그가 못 읽히는 구간이 곧 격차가 가장
 * 벌어지는 구간인데, 정작 그때 숫자가 없었다.
 */
describe('IndexerService — 체인 머리 기록 (S15P21A503-596)', () => {
  const CHAIN_ID = 31337;
  const CONFIRMATIONS = 5;

  function build(finalized: FinalizedHead, latest = 3850n) {
    const chain = {
      getLatestBlockNumber: jest.fn().mockResolvedValue(latest),
    } as unknown as ChainPort;

    const finality = {
      getFinalizedHead: jest.fn().mockResolvedValue(finalized),
    } as unknown as FinalityPort;

    // 커서 조회까지 가면 그 자체로 "UNKNOWN 에서 안 빠져나왔다" 는 뜻이라 던지게 둔다.
    const prisma = {
      indexerCursor: {
        findMany: jest.fn().mockResolvedValue([]),
      },
    } as unknown as PrismaService;

    const config = {
      get: (key: string) =>
        key === 'CHAIN_CONFIRMATIONS'
          ? CONFIRMATIONS
          : key === 'CHAIN_ID'
            ? CHAIN_ID
            : 0,
    } as unknown as ConfigService<Env, true>;

    const status = new IndexerStatusStore();

    return {
      service: new IndexerService(chain, [], finality, prisma, config, status),
      status,
    };
  }

  /**
   * 🔴 **이 단정이 §3 사각지대의 회귀 그물이다.**
   *
   * 기록을 `UNKNOWN` 검사 **아래**로 내리면 이 테스트가 깨진다 — 태그가 멈춘 바로 그
   * 구간에서 격차가 안 보이게 되는 것을 값으로 잡는다.
   */
  it('🔴 태그가 UNKNOWN 이어도 머리를 기록한다', async () => {
    const { service, status } = build({ kind: 'UNKNOWN' });

    await service.tick();

    expect(status.snapshot().lastChainHead).toBe(3850n);
  });

  /**
   * `lastTickAt` 의 정의가 *"성공·실패를 가리지 않고 틱이 돈 시각"* 이다. 머리를 정상
   * 조회했다면 폴링 루프는 살아 있다 — 갱신하지 않으면 태그만 멈춘 상황이 *"루프 자체가
   * 죽었다"* 로 읽힌다(DTO 설명이 그렇게 말한다).
   */
  it('🔴 UNKNOWN 틱도 lastTickAt 을 갱신한다 — 루프는 살아 있다', async () => {
    const { service, status } = build({ kind: 'UNKNOWN' });

    await service.tick();

    expect(status.snapshot().lastTickAt).toBeInstanceOf(Date);
  });

  /**
   * 🔴 **머리를 읽은 것은 틱의 성공이 아니다.**
   *
   * `recordSuccess` 로 기록했다면 여기가 깨진다 — 그 함수가 실패 연쇄를 끊고 `safeHead`
   * 까지 덮는다.
   */
  it('🔴 UNKNOWN 틱을 성공으로 세지 않는다', async () => {
    const { service, status } = build({ kind: 'UNKNOWN' });
    status.recordFailure();
    status.recordSuccess(1250n);
    status.recordFailure();
    status.recordFailure();

    await service.tick();

    const snapshot = status.snapshot();
    expect(snapshot.consecutiveFailures).toBe(2);
    // 멈춘 경계가 지워지면 격차가 계속 0 으로 보인다.
    expect(snapshot.lastSafeHead).toBe(1250n);
  });

  it('태그를 주는 틱도 머리를 기록한다', async () => {
    const { service, status } = build({
      kind: 'FINALIZED',
      blockNumber: 3840n,
    });

    await service.tick();

    const snapshot = status.snapshot();
    expect(snapshot.lastChainHead).toBe(3850n);
    expect(snapshot.lastSafeHead).toBe(3840n);
  });
});
