/**
 * @file chain-read-breaker.ts
 * @description 체인 **조회** 서킷 브레이커 (S15P21A503-901).
 */

import { Injectable, Logger, Optional } from '@nestjs/common';

/**
 * 차단을 여는 연속 실패 횟수.
 *
 * 일시적 흔들림 한두 번에 배당을 끄지 않는다. 읽기는 `CHAIN_RPC_MAX_ATTEMPTS`(기본 3) 만큼
 * 재시도하므로 **3회 연속 실패는 사다리를 세 번 탄 것**이고, 그쯤이면 지속 장애다.
 */
const FAILURE_THRESHOLD = 3;

/**
 * 한 번 열린 차단을 유지하는 시간 (ms).
 *
 * **FE 목록 폴링 주기와 같은 값이다** (`fe/src/features/betting-events/lib/eventPolling.ts` 의
 * `LIST_INTERVAL_MS`). 화면이 다음 폴을 보낼 때 정확히 한 번 탐침이 나가므로, 회복을 감지하는
 * 데 사용자당 추가 요청이 들지 않는다.
 *
 * 환경변수로 빼지 않는다 — 환경마다 달라야 할 이유가 없고 요청받지 않은 설정 옵션을 만들지
 * 않는다(CLAUDE.md §2-2). 같은 판단의 선례가 `bets.service.ts` 의 `BLOCK_NUMBER_TTL_MS` 와
 * `rpc-connection.ts` 의 `DEFAULT_BACKOFF_BASE_MS` 다.
 */
const OPEN_DURATION_MS = 30_000;

/**
 * 체인 **조회**가 연속 실패하면 일정 시간 조회를 건너뛰게 하는 서킷 브레이커.
 *
 * ## 왜 필요한가
 *
 * RPC 가 429 로 막히면 읽기 재시도가 요청마다 백오프(1초 → 2초)를 **끝까지 기다린 뒤** 실패한다.
 * 사용자가 겪는 목록 API 의 2~3초가 전부 이 대기 시간이고, 그렇게 기다려서 얻는 것은 **빈
 * 배당**이다. 게다가 재시도가 429 를 더 키워 막힘을 연장한다.
 *
 * 차단 중에는 RPC 요청이 **한 건도 나가지 않는다.** 응답이 즉시 나가고 CU 도 아낀다.
 *
 * ## 🔴 아무 조회에나 걸면 안 된다
 *
 * *"읽기라서 안전하다"* 는 **틀렸다.** 이 브레이커를 붙여도 되는 곳은 **"못 읽으면 빈칸"
 * 이라는 폴백이 이미 있는 조회**뿐이다.
 *
 * | 조회 | 붙여도 되나 | 막으면 |
 * |---|---|---|
 * | 배당 (`previewOdds`·`previewOddsMany`) | ✅ | 배당 칸이 빈다. 화면이 이미 그릴 줄 안다 |
 * | 견적 (`bets` 예상 수령액) | ✅ | 예상 수령액이 빈다. 폴백이 있다 |
 * | `isNonceUsed` (인출·릴레이어 복구) | 🔴 **절대 금지** | *"소각이 실제로 일어났는가"* 의 **유일한 답**이다. 못 얻으면 Hard 예약을 풀 수도 유지할 수도 없어 **원장 줄이 미결로 남는다** |
 * | `balanceOf` (충전 복구 대사) | ❌ | 복구 판정이 막혀 낙오한 줄이 그대로 남는다 |
 * | 체인 머리 (인덱서) | ❌ | **온체인 이벤트가 DB 에 안 들어온다.** 배당이 비는 것과 차원이 다르다 |
 *
 * 그래서 이 브레이커는 포트나 HTTP 계층이 아니라 **호출자 쪽에서 명시적으로** 쓴다. 어댑터에
 * 심으면 위 표의 아래 세 줄이 함께 막힌다.
 *
 * ## 왜 메모리인가
 *
 * *"지금 계속 실패 중인가"* 는 본질적으로 런타임 값이다. 프로세스를 다시 띄우면 닫힌 상태가
 * 맞다. `IndexerStatusStore` 의 `consecutiveFailures` 와 같은 성질이다.
 *
 * ⚠️ **{@link ChainModule} 을 통해서만 주입받아라.** 여러 모듈에 따로 `providers` 로 넣으면
 * 인스턴스가 갈라져 **서로의 실패를 못 본다** — 오류도 나지 않고 조용히 안 듣는다.
 */
@Injectable()
export class ChainReadBreaker {
  private readonly logger = new Logger(ChainReadBreaker.name);

  private consecutiveFailures = 0;
  /** 차단이 풀리는 시각(ms). `null` 이면 닫혀 있다 */
  private openUntil: number | null = null;

  /**
   * @param now 현재 시각(ms)을 주는 함수.
   *
   *   🔴 **기본값을 두고도 인자로 받는 이유는 테스트다.** 서비스 스펙들이
   *   `jest.useFakeTimers().setSystemTime(...)` 으로 시간을 고정하는데, 그 아래서
   *   `Date.now()` 는 **얼어 있어 쿨다운이 영원히 풀리지 않는다.** 스펙이 시계를 직접 밀 수
   *   있어야 회복 경로를 검증할 수 있다.
   *
   *   🔴 **`@Optional()` 이 없으면 애플리케이션이 부팅하지 못한다.** 기본값을 줘도 Nest 는
   *   생성자 인자를 주입 대상으로 보고 `Function` 을 찾다가 실패한다 — TypeScript 의 기본값은
   *   런타임 DI 에 보이지 않는다. `chain.module.spec.ts` 가 이것을 잡는다.
   */
  constructor(@Optional() private readonly now: () => number = Date.now) {}

  /**
   * 지금 조회를 건너뛰어야 하는가.
   *
   * `true` 면 호출자는 **체인을 부르지 않고** 자기 폴백을 반환한다.
   *
   * 쿨다운이 지났으면 여기서 닫아 준다 — 다음 호출이 정상 경로로 가서 탐침 역할을 한다.
   * 그 탐침이 실패하면 {@link recordFailure} 가 **즉시 다시 연다**(연속 실패 횟수가 임계를
   * 이미 넘긴 채로 남아 있기 때문이다). 동시 탐침을 하나로 제한하는 엄밀한 반열림은 두지
   * 않는다 — 최악이 쿨다운마다 한 묶음이고, 그 묶음의 조회도 묶음 배당(S15P21A503-900)
   * 덕분에 `eth_call` 1건이다.
   */
  isOpen(): boolean {
    if (this.openUntil === null) return false;
    if (this.now() < this.openUntil) return true;

    this.openUntil = null;
    return false;
  }

  /** 조회가 성공했다. 실패 연쇄를 끊는다. */
  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.openUntil = null;
  }

  /**
   * 조회가 실패했다. 임계를 넘으면 차단을 연다.
   *
   * ⚠️ **조회를 실제로 시도했을 때만 부른다.** 상한 초과처럼 *"물어보지 않기로 한"* 경로에서
   * 부르면 **멀쩡한 체인에 대해 차단이 열린다.**
   *
   * 로그는 **여는 순간 한 번만** 남긴다. 차단 중 폴백마다 찍으면 30초 동안 수십 줄이 쌓여
   * 정작 원인인 첫 실패가 묻힌다.
   */
  recordFailure(): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures < FAILURE_THRESHOLD) return;

    const wasOpen = this.openUntil !== null && this.now() < this.openUntil;
    this.openUntil = this.now() + OPEN_DURATION_MS;

    if (!wasOpen) {
      this.logger.warn(
        `체인 조회 차단 — 연속 ${String(this.consecutiveFailures)}회 실패로 ` +
          `${String(OPEN_DURATION_MS / 1000)}초간 조회를 건너뛴다`,
      );
    }
  }
}
