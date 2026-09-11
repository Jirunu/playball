# S15P21A503-457 계획 — health 에 인덱서 커서 지연과 실패 카운터 노출

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-457](https://ssafy.atlassian.net/browse/S15P21A503-457) |
| 제목 | [BE] health 에 인덱서 커서 지연과 실패 카운터 노출 |
| 브랜치 | `feature/S15P21A503-457-health-indexer-lag` (base `develop` = `ba75afd`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 2 · **High** (오늘 Medium 에서 올렸다) |
| 해소 | `IDX-04` |

**완료 기준 (티켓 원문)**
> health 응답에 인덱서 커서와 체인 머리의 격차, 연속 실패 횟수가 담긴다. 커서를 인위적으로 뒤로 돌린 뒤 health 가 그 격차를 보고하는지 e2e 로 확인한다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 오늘 고친 446 이 이 티켓의 근거다

446 은 **인출 버튼 더블클릭으로 인덱서 커서가 영구 정지**하는 결함이었다. 그런데 그것이 실제로 터졌다면 **아무도 몰랐을 것이다.**

- `tick()` 은 예외를 던지고 `IndexerScheduler.safeTick` 이 잡아 `logger.error` 만 남긴다 ([indexer.scheduler.ts:58-67](../../../be/src/indexer/indexer.scheduler.ts#L58-L67))
- 그 로그는 **어딘가에 쌓일 뿐 아무도 보지 않는다**
- `GET /health` 는 `{ db: 'ok' }` 만 답한다 ([health.controller.ts:33-36](../../../be/src/common/health/health.controller.ts#L33-L36)) — **인덱서가 죽어도 200 이다**

즉 커서가 서면 충전 확정·베팅 확정·정산·수령이 전부 멈추는데, **밖에서는 서버가 건강해 보인다.**

### 1-2. 이번 감사의 🔴 여러 건이 같은 모양이다

```text
446 ✅ 인출 논스 중복 → P2002 → 커서 정지        (오늘 고침)
456    getLogs 상한 거절 → 매 틱 같은 범위 재시도 → 정지
455    타임아웃 없음 → 노드 하나가 틱을 5분 점유
475    payoutAmount 오버플로 → 롤백 → 정지        (조건부)
```

**하나하나 막는 것과 별개로, 막지 못한 것이 생겼을 때 보이게 만드는 층이 없다.** 이 티켓이 그 층이다. 성격이 다르다 — 위 넷은 각각의 원인을 없애고, 이것은 **원인을 모르는 정지도 드러낸다.**

## 2. 현재 상태

**있는 것**

| 자산 | 위치 | 이 티켓이 쓰는 방식 |
|---|---|---|
| 커서 값 | `indexer_cursors.lastProcessedBlock` (주소별 행) | 지연 계산의 한 항 |
| 커서 갱신 시각 | 같은 테이블 `updatedAt` (`@updatedAt`) | *"마지막으로 전진한 때"* |
| 안전 블록 산출 | `IndexerService.tick()` 의 `safeHead` — 지역 변수 | **밖에서 볼 수 없다** |
| 실패 포착 지점 | `IndexerScheduler.safeTick` 의 `catch` | **세지 않는다. 로그만 남긴다** |
| 공개 health | `common/health/` — `@Public()` | 여기에 담는다 |
| 목 체인 어댑터 | `.env.test` 의 `CHAIN_ADAPTER=mock` | e2e 에서 **진짜 틱을 돌릴 수 있다** |

**없는 것**

- 관측된 `safeHead` 를 틱 밖에서 읽을 방법
- 연속 실패 카운터
- health 응답의 인덱서 항목

## 3. 무엇을 할 것인가

### 3-1. `be/src/common/observability/` — 메모리 스토어 및 모듈 신규

인덱서가 **쓰고** health 가 **읽는** 작은 상태 보관소. 프로세스 메모리에 둔다.

#### `indexer-status.store.ts`

```ts
export type IndexerStatusSnapshot = {
  lastSafeHead: bigint | null;
  lastTickAt: Date | null;
  consecutiveFailures: number;
};

@Injectable()
export class IndexerStatusStore {
  private lastSafeHead: bigint | null = null;   // 마지막 틱이 관측한 체인 머리
  private lastTickAt: Date | null = null;       // 성공·실패 무관, 마지막으로 틱이 돈 시각
  private consecutiveFailures = 0;

  recordSuccess(safeHead: bigint): void {
    this.lastSafeHead = safeHead;
    this.lastTickAt = new Date();
    this.consecutiveFailures = 0;
  }

  recordFailure(): void {
    this.lastTickAt = new Date();
    this.consecutiveFailures += 1;
    // safeHead 는 건드리지 않는다 — 마지막으로 알았던 정상 머리를 유지한다
  }

  snapshot(): IndexerStatusSnapshot {
    return {
      lastSafeHead: this.lastSafeHead,
      lastTickAt: this.lastTickAt,
      consecutiveFailures: this.consecutiveFailures,
    };
  }
}
```

#### 🔴 `observability.module.ts` — 싱글톤 인스턴스 공유 필수

```ts
@Module({
  providers: [IndexerStatusStore],
  exports: [IndexerStatusStore],
})
export class ObservabilityModule {}
```

**NestJS 모듈 캐싱을 통한 싱글톤 보장**:
`IndexerModule` 과 `AppModule` 이 각각 `ObservabilityModule` 을 import 하여, 양쪽이 동일한 `IndexerStatusStore` 메모리 인스턴스를 공유한다. (별도 모듈 없이 양쪽에 개별 provide 하면 서로 다른 인스턴스가 주입되어 health 에서 인덱서 기록이 영영 보이지 않는 참사가 발생한다. `PrismaModule` 과 동일한 패턴이다.)

**왜 `common/` 인가 — §6 Q1 의 결론이다.** 여기 두면 `indexer/ → common/`(이미 `prisma`·`config` 로 그렇게 한다)과 `common/health → common/observability`(같은 층) 둘 다 정상 방향이다.

**왜 메모리인가.** *"연속 실패 횟수"* 는 본질적으로 런타임 값이다. 프로세스를 다시 띄우면 0 이 맞다 — 재시작 전의 실패를 이어 세면 *"지금 계속 실패 중인가"* 를 답하지 못한다.

---

### 3-2. 기록 주체 분리 — `IndexerService` vs `IndexerScheduler`

스케줄러와 서비스의 역할을 명확히 분리한다.

#### ① `IndexerService.tick()` — 성공 및 `safeHead` 관측 기록

`safeHead` 는 `tick()` 내부의 지역 변수이며, `NODE_ENV=test` 환경에서는 스케줄러가 돌지 않아 E2E 테스트(`health.e2e-spec.ts`)에서 `indexer.tick()` 을 직접 호출한다. 따라서 **성공 기록은 `IndexerService.tick()` 이 담당**한다.

```ts
// be/src/indexer/indexer.service.ts
constructor(
  private readonly prisma: PrismaService,
  @Inject(CHAIN_PORT) private readonly chain: ChainPort,
  @Inject(FINALITY_PORT) private readonly finality: FinalityPort,
  private readonly config: ConfigService<Env, true>,
  // 🔴 @Optional() 로 주입: 기존 수많은 통합 테스트(settle, indexer 등)가
  // Test.createTestingModule 에서 statusStore 를 넘기지 않아도 전혀 깨지지 않는다!
  @Optional() private readonly statusStore?: IndexerStatusStore,
) {}

// tick() 내부:
// 🔴 유휴 체인 방어: 처리할 새 이벤트가 없어 조기 리턴할 때도 safeHead 는 갱신되어야 한다!
if (pending.length === 0) {
  this.statusStore?.recordSuccess(safeHead);
  return;
}

// 이벤트 처리 및 $transaction 커밋 완료 후:
this.statusStore?.recordSuccess(safeHead);
```

**틱을 건너뛴 경우**(`UNKNOWN`, `safeHead <= 0`)는 성공도 실패도 아니다 — 카운터를 건드리지 않는다. *"판정하지 못한 것은 실패가 아니다"* 는 이 저장소가 여러 곳에서 지켜 온 규칙이다(`MintFinalityService` 의 세 판정).

#### ② `IndexerScheduler.safeTick()` — 예외 실패 시 실패 카운터 누적

스케줄러는 주기적 폴링 루프에서 예외가 잡혔을 때만 실패를 기록한다.

```ts
// be/src/indexer/indexer.scheduler.ts
private async safeTick(): Promise<void> {
  try {
    await this.indexer.tick();
  } catch (error) {
    this.statusStore.recordFailure();
    this.logger.error(
      '틱 실패 — 커서는 전진하지 않았습니다.',
      error instanceof Error ? error.stack : String(error),
    );
  }
}
```

---

### 3-3. `health.response.dto.ts` · `health.controller.ts` — 항목 추가

#### DTO 스키마

```ts
export class IndexerHealthDto {
  @ApiProperty({
    description: '가장 뒤처진 커서의 마지막 처리 블록 번호. 아직 커서가 없으면 null.',
    nullable: true,
    example: '1234',
  })
  lastProcessedBlock!: string | null;

  @ApiProperty({
    description: '인덱서가 마지막으로 관측한 안전 블록 번호(safeHead). 아직 틱이 돌지 않았으면 null.',
    nullable: true,
    example: '1250',
  })
  safeHead!: string | null;

  @ApiProperty({
    description: '체인 머리와 커서의 격차 (safeHead − lastProcessedBlock). 어느 한쪽이라도 null 이면 null.',
    nullable: true,
    example: 16,
  })
  lag!: number | null;

  @ApiProperty({
    description: '마지막 틱 실행 시각(ISO 8601). 아직 틱이 돌지 않았으면 null.',
    nullable: true,
    example: '2026-09-11T03:00:00.000Z',
  })
  lastTickAt!: string | null;

  @ApiProperty({
    description: '연속 틱 실패 횟수. 성공 시 0으로 초기화된다.',
    example: 0,
  })
  consecutiveFailures!: number;
}

export class HealthResponseDto {
  @ApiProperty({ description: 'DB 연결 확인 결과', example: 'ok' })
  db!: 'ok';

  @ApiProperty({ description: '인덱서 지연 및 상태 지표', type: IndexerHealthDto })
  indexer!: IndexerHealthDto;
}
```

#### 컨트롤러 구현

```ts
@Public()
@Get()
@ApiOperation({ summary: '서버와 DB 연결 확인 및 인덱서 지연 상태 조회' })
@ApiEnvelope(HealthResponseDto, { description: '헬스체크 성공' })
@ApiErrorEnvelope(500, 'DB 에 연결하지 못했다')
async check(): Promise<HealthResponseDto> {
  // DB 상태 검증 겸 가장 뒤처진 커서 행 조회 (병목 커서 기준)
  const minCursor = await this.prisma.indexerCursor.findFirst({
    orderBy: { lastProcessedBlock: 'asc' },
    select: { lastProcessedBlock: true },
  });

  const snapshot = this.statusStore.snapshot();

  const lastProcessedBlock = minCursor !== null ? minCursor.lastProcessedBlock.toString() : null;
  const safeHead = snapshot.lastSafeHead !== null ? snapshot.lastSafeHead.toString() : null;

  // 🔴 safeHead 나 lastProcessedBlock 중 하나라도 모르면 lag 은 null 이다.
  // 0 으로 채우면 "모른다" 와 "따라잡았다" 가 섞여 정지를 정상으로 오판한다.
  const lag =
    snapshot.lastSafeHead !== null && minCursor !== null
      ? Math.max(0, Number(snapshot.lastSafeHead - minCursor.lastProcessedBlock))
      : null;

  return {
    db: 'ok',
    indexer: {
      lastProcessedBlock,
      safeHead,
      lag,
      lastTickAt: snapshot.lastTickAt ? snapshot.lastTickAt.toISOString() : null,
      consecutiveFailures: snapshot.consecutiveFailures,
    },
  };
}
```

---

### 3-4. 테스트

| 어디 | 구분 | 세부 검증 내용 |
|---|---|---|
| `indexer-status.store.spec.ts` | 신규 단위 | • `recordSuccess` 호출 시 `safeHead` 갱신, `lastTickAt` 설정, `consecutiveFailures = 0` 리셋 단정<br>• `recordFailure` 호출 시 실패 카운터 1씩 누적, `safeHead` 값 보존 단정<br>• 초기 상태에서 모든 필드가 기본값(null / 0)인지 단정 |
| `indexer.scheduler.spec.ts` | 기존 수정 | • 틱 예외 발생 시 `statusStore.recordFailure()` 가 1회 호출되는지 단정<br>• 기존 에러 로깅 및 스케줄러 생존 불변식 유지 검증 |
| `health.controller.spec.ts` | 기존 수정 | • `snapshot()` 과 DB 커서 조회 결과가 DTO 규격대로 매핑되는지 단정<br>• 커서 행이 없거나 `safeHead` 가 null 일 때 `lag === null` 인지 단정<br>• DB 오류 시 500 예외가 전파되는지 단정 |
| `be/test/health.e2e-spec.ts` | 신규 E2E | 🔴 **완료 기준 검증**:<br>1. 초기 상태: `GET /health` 호출 시 `safeHead: null`, `lag: null`<br>2. 틱 1회 실행 (`indexer.tick()`): `safeHead: "100"`, `lastProcessedBlock: "100"`, `lag: 0`<br>3. 커서 인위적 롤백: `indexerCursor.updateMany({ data: { lastProcessedBlock: 90n } })`<br>4. 격차 확인: `GET /health` 재호출 시 **`lag === 10`** 단정 |

---

### 3-5. 파일 목록 및 커밋 계획

| 파일 | 구분 | 변경 내용 |
|---|---|---|
| `be/src/common/observability/indexer-status.store.ts` | NEW | 인덱서 메모리 상태 보관소 구현 |
| `be/src/common/observability/observability.module.ts` | NEW | 스토어 싱글톤 export 모듈 |
| `be/src/common/observability/indexer-status.store.spec.ts` | NEW | 스토어 단위 테스트 |
| `be/src/common/health/health.response.dto.ts` | MODIFY | `IndexerHealthDto` 추가 및 응답 확장 |
| `be/src/common/health/health.controller.ts` | MODIFY | 커서 조회 및 스토어 스냅샷 반영 |
| `be/src/common/health/health.controller.spec.ts` | MODIFY | 확장된 응답 스펙 단위 테스트 |
| `be/src/indexer/indexer.service.ts` | MODIFY | `@Optional()` 스토어 주입 및 `tick()` 성공 시 `recordSuccess` 호출 |
| `be/src/indexer/indexer.scheduler.ts` | MODIFY | `safeTick` 예외 catch 시 `recordFailure` 호출 |
| `be/src/indexer/indexer.scheduler.spec.ts` | MODIFY | 실패 카운터 호출 단정 추가 |
| `be/src/indexer/indexer.module.ts` | MODIFY | `ObservabilityModule` import |
| `be/src/app.module.ts` | MODIFY | `ObservabilityModule` import |
| `be/test/health.e2e-spec.ts` | NEW | 커서 롤백 후 지연 노출 E2E 테스트 |
| `docs/plan\|result/backend/S15P21A503-457-*.md` | NEW | 계획서 및 결과 문서 |

**커밋 메시지**
```text
feat: [S15P21A503-457] health 에 인덱서 커서 지연과 실패 카운터 노출
```

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 결함을 먼저 드러낸다 | 지금 `GET /health` 가 `{ db: 'ok' }` 뿐임을 e2e 로 고정 (실패하는 테스트) |
| 2 | 완료 기준 | 틱 실행 후 커서를 뒤로 돌린 뒤 `lag` 이 그 차이와 일치하는지 e2e 확인 |
| 3 | 변이 A | `recordFailure` 호출 제거 → 카운터 테스트만 실패 |
| 4 | 변이 B | `lag` 을 `?? 0` 으로 바꿈 → *"모르면 null"* 테스트만 실패 |
| 5 | 변이 C | `pending.length === 0` 리턴 직전 `recordSuccess` 제거 → 유휴 체인 틱 후 `safeHead` 갱신 실패 확인 |
| 6 | 회귀 | `pnpm test` 전체 (기존 통합 테스트 깨짐 0건 확인) |
| 7 | 정적 | `pnpm lint` · `pnpm typecheck` · **`pnpm depcruise`** 각 1회 |

**`depcruise` 를 반드시 돌린다.** 새 폴더(`common/observability/`)와 `indexer → common` 의존을 추가하므로 모듈 경계 규칙(`modules-cannot-touch-indexer`, `no-cross-module-import` 등) 준수를 검증한다.

---

## 5. 하지 않을 것

- **health 를 5xx 로 만들지 않는다.** → §6 Q2.
- **릴레이어·민팅 확정 스케줄러의 카운터를 만들지 않는다.** 티켓은 인덱서다. 같은 스토어를 나중에 확장할 수는 있지만, 지금 넣으면 쓰는 코드 없는 값이 생긴다.
- **지연 임계값·알림을 만들지 않는다.** 숫자를 노출하는 것까지가 이 티켓이다. 임계 판단은 외부 모니터링 도구의 몫이고, 지금 정하면 근거 없는 상수가 된다.
- **`indexer_cursors` 에 컬럼을 추가하지 않는다.** → §6 Q1.
- **`tick()` 의 반환 타입을 바꾸지 않는다.** 통합 스펙 여럿이 `await indexer.tick()` 을 그대로 쓴다.

---

## 6. 열린 질문

**Q1. 상태를 어디에 두나 — 메모리 스토어 vs DB 컬럼 vs 인덱서 직접 주입?**

| 안 | 방법 | 문제 |
|---|---|---|
| A | `indexer_cursors` 에 `safeHead`·`failures` 컬럼 추가 | 마이그레이션이 필요해 SP 2 를 넘는다. 그리고 **실패 카운터를 DB 에 쓰면 DB 가 죽었을 때 못 센다** — 정작 세야 할 상황이다 |
| B | health 가 `IndexerScheduler` 를 직접 주입 | `common/health → indexer/` 다. depcruise 규칙에는 안 걸리지만(`modules-cannot-touch-indexer` 는 `src/modules/` 기준) **층이 뒤집힌다** — `common` 은 모두가 쓰는 바닥인데 그것이 `indexer` 를 알게 된다 |
| **C** | `common/observability/` 의 작은 스토어를 양쪽이 공유 (`ObservabilityModule`) | 새 파일. `indexer → common`(정방향), `health → common`(같은 층). NestJS 모듈로 싱글톤 보장 |

→ **권고: C.** 마이그레이션 없이 SP 2 에 맞고, 의존 방향이 전부 정방향이다.

**Q2. 지연이 크면 health 가 503 을 내야 하나?**

낼 수 있지만 **하지 않기를 권한다.** `GET /health` 는 로드밸런서·모니터링이 부르는 자리다(컨트롤러 주석이 그렇게 밝히고 있다). 인덱서 지연으로 5xx 를 내면 **API 는 멀쩡한데 인스턴스가 로테이션에서 빠진다** — 인덱서 문제 하나로 사용자 요청까지 못 받게 된다.

→ **권고: 항상 200 으로 숫자만 싣는다.** 판단은 그 숫자를 보는 쪽이 한다. 임계 기반 경보가 필요하면 별도 티켓이 맞다(그때는 `/health/ready` 와 `/health/live` 를 가르는 쪽이 정석이다).

**Q3. 공개 엔드포인트에 내부 블록 번호를 노출해도 되나?**

`@Public()` 이라 인증 없이 누구나 본다. 다만 담기는 것은 **공개 체인의 블록 번호**와 정수 카운터뿐이라 비밀이 아니다 — Amoy 블록 번호는 누구나 익스플로러에서 본다.

→ **권고: 그대로 공개한다.** 굳이 가리려면 `/health` 를 얕게 두고 상세를 인증 뒤로 옮기는 설계가 되는데, 그러면 외부 모니터링이 못 읽어 **이 티켓의 목적이 사라진다.**

---

> ⛔ 여기서 멈춘다. 확인해 주시면 §3 부터 진행한다.
