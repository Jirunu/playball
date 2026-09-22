/**
 * @file health.controller.ts
 * @description 서버 프로세스·DB 연결 상태와 인덱서 지연 지표·워커 실행 상태를 확인하는 헬스체크 컨트롤러.
 */

import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/public.decorator';
import { IndexerStatusStore } from '../observability/indexer-status.store';
import type { WorkerStatusSnapshot } from '../observability/worker-status.store';
import { WorkerStatusStore } from '../observability/worker-status.store';
import { PrismaService } from '../prisma/prisma.service';
import { ApiEnvelope, ApiErrorEnvelope } from '../swagger/envelope';
import {
  HealthResponseDto,
  WorkerHealthDto,
  WorkersHealthDto,
} from './health.response.dto';

/** 보관소의 스냅샷을 응답 모양으로 옮긴다. 바뀌는 것은 `Date` → ISO 문자열뿐이다. */
function toWorkerDto(snapshot: WorkerStatusSnapshot): WorkerHealthDto {
  return {
    lastRunAt: snapshot.lastRunAt?.toISOString() ?? null,
    successCount: snapshot.successCount,
    failureCount: snapshot.failureCount,
    consecutiveFailures: snapshot.consecutiveFailures,
    lastRunFailedItems: snapshot.lastRunFailedItems,
  };
}

/**
 * 헬스체크 컨트롤러.
 *
 * 서버 프로세스·데이터베이스 연결 상태와 **인덱서가 체인을 얼마나 따라가고 있는지**,
 * **경기 정보 워커 4종이 실제로 돌고 있는지**를 비인증으로 확인할 수 있게 한다.
 */
@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly status: IndexerStatusStore,
    private readonly workers: WorkerStatusStore,
  ) {}

  /**
   * 서버·DB 헬스체크와 인덱서 지연 조회.
   *
   * 모니터링 및 로드밸런서가 비인증으로 호출할 수 있도록 `@Public()`을 적용한다.
   *
   * ## 🔴 인덱서가 밀려도 200 이다 (S15P21A503-457)
   *
   * 지연을 5xx 로 바꾸면 **API 는 멀쩡한데 인스턴스가 로테이션에서 빠진다** — 인덱서 문제
   * 하나로 사용자 요청까지 못 받게 된다. 숫자를 싣는 것까지가 여기의 몫이고, 임계 판단은
   * 그 숫자를 보는 쪽이 한다. (임계 경보가 필요해지면 `/health/live` 와 `/health/ready` 를
   * 가르는 것이 정석이고, 그건 별도 티켓이다.)
   *
   * **경기 정보 워커도 같은 규칙이다** (S15P21A503-614). 여기서는 대가가 더 직접적이다 —
   * 컨테이너 헬스체크가 이 경로의 성공 여부만 보므로(`infra/compose/compose.yml`), AI 서버
   * 하나가 죽었다고 5xx 를 내면 **API 컨테이너가 롤백된다.**
   *
   * @returns DB 연결 확인 결과 · 인덱서 지연 지표 · 워커 4종의 실행 상태
   */
  @Public()
  // 🔴 **상한을 걸지 않는다** (S15P21A503-483). 모니터링·로드밸런서가 주기적으로 부르는
  // 자리라, 여기에 상한이 걸리면 **457 이 만든 관측 수단이 막힌다** — 인덱서가 멈춘 것을
  // 확인할 길이 사라진다. 비용도 DB 질의 한 번이라 남용 가치가 없다.
  @SkipThrottle()
  @Get()
  @ApiOperation({ summary: '서버·DB 연결과 인덱서 지연 · 워커 실행 상태 확인' })
  @ApiEnvelope(HealthResponseDto, { description: 'DB 질의까지 성공했다' })
  @ApiErrorEnvelope(500, 'DB 에 연결하지 못했다')
  async check(): Promise<HealthResponseDto> {
    // 🔴 **가장 뒤처진 커서를 본다.** 감시 주소마다 커서가 따로 있어, 평균이나 아무 하나를
    // 고르면 한쪽만 멈춘 상황이 가려진다. 이 조회가 DB 연결 확인도 겸한다 —
    // 예전의 `SELECT 1` 이 하던 일을 실제로 쓰는 질의가 대신한다.
    const slowest = await this.prisma.indexerCursor.findFirst({
      orderBy: { lastProcessedBlock: 'asc' },
      select: { lastProcessedBlock: true },
    });

    const snapshot = this.status.snapshot();

    // 🔴 **모르면 null 이다.** 둘 중 하나라도 없으면 격차를 계산할 수 없고, 그때 0 을 쓰면
    // *"모른다"* 와 *"따라잡았다"* 가 같은 값이 되어 정지를 건강으로 읽는다.
    const lag =
      snapshot.lastSafeHead !== null && slowest !== null
        ? // 커서가 머리보다 앞설 수 있다(체인을 바꿔 되감은 경우). 음수 지연은 뜻이 없어 0 으로 눕힌다.
          Math.max(
            0,
            Number(snapshot.lastSafeHead - slowest.lastProcessedBlock),
          )
        : null;

    // 🔴 **`lag` 과 다른 격차다** (S15P21A503-596).
    //
    //   chainHead ──finalityLag──> safeHead ──lag──> lastProcessedBlock
    //     (latest)   태그가 뒤진 만큼   (finalized)   인덱서가 뒤진 만큼
    //
    // `lag` 만으로는 태그 정체가 안 보인다 — 커서가 멈춘 경계를 따라잡아 **0 이 되기**
    // 때문이다. 509 이후 `safeHead` 가 `finalized` 태그라, 태그가 멈추면 인덱싱 전체가
    // 멈추는데도 가장 건강한 숫자가 나온다(S15P21A503-369 가 10시간 격차를 실측했다).
    //
    // 음수를 0 으로 눕히는 이유는 `lag` 과 같다 — 둘을 **다른 시점에** 기록하므로
    // (머리는 매 틱, safeHead 는 성공한 틱만) 순간적으로 역전이 보일 수 있다.
    const finalityLag =
      snapshot.lastChainHead !== null && snapshot.lastSafeHead !== null
        ? Math.max(0, Number(snapshot.lastChainHead - snapshot.lastSafeHead))
        : null;

    // 🔴 **DB 를 한 번 더 부르지 않는다** (S15P21A503-614). 워커 상태는 스케줄러가 회차를
    // 끝낼 때 메모리에 적어 둔 것을 그대로 꺼낸다 — 이 경로는 `@SkipThrottle` 이라 모니터가
    // 주기적으로 두드리므로, 여기에 질의를 더하면 그 빈도만큼 DB 로 간다.
    const workers = this.workers.snapshot();

    return {
      db: 'ok',
      startedAt: this.workers.startedAt.toISOString(),
      workers: {
        scheduleCollect: toWorkerDto(workers.scheduleCollect),
        pregameCollect: toWorkerDto(workers.pregameCollect),
        eventCreation: toWorkerDto(workers.eventCreation),
        resultSummaryCollect: toWorkerDto(workers.resultSummaryCollect),
      } satisfies WorkersHealthDto,
      indexer: {
        lastProcessedBlock: slowest?.lastProcessedBlock.toString() ?? null,
        chainHead: snapshot.lastChainHead?.toString() ?? null,
        safeHead: snapshot.lastSafeHead?.toString() ?? null,
        finalityLag,
        lag,
        lastTickAt: snapshot.lastTickAt?.toISOString() ?? null,
        consecutiveFailures: snapshot.consecutiveFailures,
      },
    };
  }
}
