/**
 * @file e2e-sequencer.ts
 * @description e2e 스위트의 실행 순서를 **상수로 고정한다** (S15P21A503-678).
 *
 * ## 왜 필요한가
 *
 * jest 기본 시퀀서는 **이전 실행의 소요시간 캐시**로 정렬해서, 같은 명령이 실행마다 다른
 * 순서를 낸다. [S15P21A503-669](../../docs/result/backend/S15P21A503-669-e2e-suite-flakiness.md)
 * §1-4 가 두 실행의 순서를 나란히 놓고 그 사실을 기록했다.
 *
 * ```text
 * run1:  bet-placement → mint-confirm → bet-confirm-reject → claim → …
 * run2:  bet-confirm-reject → mint-confirm → bet-placement → …
 * ```
 *
 * 🔴 **순서가 상수가 아니면 "이번엔 왜 깨졌지" 를 추적할 수 없고, 무엇을 고쳐도 검증할 수
 * 없다.** 이 스펙들은 공유 표를 통째로 비우므로(669 §1-3) 순서가 결과에 영향을 줄 수 있는
 * 구조인데, 그 순서가 실행마다 바뀌면 비교 기준이 사라진다.
 *
 * ## 기본 시퀀서를 상속하지 않는다
 *
 * `@jest/test-sequencer` 는 jest 의 transitive 의존성이라 pnpm strict 환경의 `be` 에서
 * **resolve 되지 않는다**(`ERR_MODULE_NOT_FOUND`). 선언해서 끌어올 수도 있지만, 필요한 것이
 * 정렬 하나뿐이라 직접 구현한다 — 그러면 import 가 없고 새 의존성도 없다.
 *
 * ⚠️ 시퀀서는 jest 가 **transform 파이프라인 밖에서** 직접 로드한다. ts-jest 를 거치지
 * 않으므로 **import 를 추가하면 그 순간 깨질 수 있다.** Node 22 의 타입 스트리핑이 이 파일을
 * 그대로 실행하는 것에 기대고 있다.
 *
 * ## 왜 알파벳순인가
 *
 * - 사람이 예측할 수 있다 — 파일 이름만 보고 순서를 안다
 * - 편집에 흔들리지 않는다 — 파일 크기 기준은 한 줄만 고쳐도 순서가 바뀐다
 *
 * ## 잃는 것
 *
 * 기본 시퀀서는 **직전에 실패한 스위트를 앞에 배치**한다. 고정 순서는 그 편의를 포기한다.
 * 개별 실행(`jest <패턴>`)으로 대신할 수 있고, 669 의 결론은 **재현성이 그 편의보다
 * 중요하다**는 것이다.
 */

/** jest 가 넘기는 테스트 항목 중 이 시퀀서가 쓰는 부분. */
interface SequencerTest {
  path: string;
}

export default class E2eSequencer {
  /**
   * 경로 알파벳순. `localeCompare` 를 쓰지 않는다 — 로캘에 따라 결과가 달라지면
   * 이 파일이 없애려는 "환경마다 다른 순서" 가 그대로 돌아온다.
   */
  sort(tests: SequencerTest[]): SequencerTest[] {
    return [...tests].sort((a, b) => {
      if (a.path === b.path) return 0;
      return a.path < b.path ? -1 : 1;
    });
  }

  /** 샤딩을 쓰지 않는다. 인터페이스가 요구해서 항등 함수로 둔다. */
  shard(tests: SequencerTest[]): SequencerTest[] {
    return tests;
  }

  /**
   * 🔴 **일부러 아무것도 하지 않는다.**
   *
   * 기본 시퀀서는 여기서 소요시간을 캐시에 적고 다음 실행의 정렬에 쓴다. 그 캐시가 순서를
   * 흔드는 원인이라, 적지 않는 것이 이 파일의 목적이다. 빈 함수가 실수처럼 보이지만
   * **이 줄이 이 티켓의 핵심이다.**
   */
  cacheResults(): void {}
}
