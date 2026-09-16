# S15P21A503-678 · e2e 스위트 실행 순서를 시퀀서로 고정

| | |
|---|---|
| **티켓** | [S15P21A503-678](https://ssafy.atlassian.net/browse/S15P21A503-678) |
| **제목** | [BE] e2e 스위트 실행 순서를 시퀀서로 고정 |
| **브랜치** | `chore/S15P21A503-678-e2e-sequencer` (base `develop` = `785aac36`) |
| **담당** | 이예준 · SP 1 · Medium · 레이블 `BE` |
| **상위 에픽** | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) [DEV-BE] 백엔드 전수 감사 결함 수정 |
| **완료 기준** | ① 같은 명령을 두 번 돌리면 스위트 실행 순서가 동일하다 ② 시퀀서가 `test/jest-e2e.json` 에 설정으로 들어가 CI 와 로컬이 같은 순서를 쓴다 ③ 기존 스펙을 고치지 않고 통과한다 |

---

## 1. 왜 이 작업이 필요한가

[S15P21A503-669](https://ssafy.atlassian.net/browse/S15P21A503-669) 가 확인한 것이다 —
**같은 명령이 실행마다 다른 스위트 순서를 낸다.**

```text
run1:  bet-placement → mint-confirm → bet-confirm-reject → claim → …
run2:  bet-confirm-reject → mint-confirm → bet-placement → …   (charge-consistency 가 앞으로)
```

jest 기본 시퀀서가 **이전 실행의 소요시간 캐시**로 정렬하기 때문이다.

지금 당장 실패를 만드는 원인은 아니다(단독 실행 3회는 모두 통과했다). 문제는 다른 데 있다.

> **순서가 상수가 아니면 "이번엔 왜 깨졌지" 를 추적할 수 없고, 무엇을 고쳐도 검증할 수 없다.**

669 가 지목한 전역 `deleteMany({})` 정리(14개 파일)를 언젠가 손보려면, 그 전후를 비교할
기준선이 있어야 한다. 이 티켓이 그 기준선을 만든다.

## 2. 현재 상태

### 2-1. 677 이 동시 실행을 막았고, 남은 것이 순서다

| | 상태 |
|---|---|
| 동시 실행 | ✅ [677](https://ssafy.atlassian.net/browse/S15P21A503-677) 이 자문 락으로 차단 |
| **실행 순서** | ❌ 실행마다 바뀐다 ← **이 티켓** |
| 전역 `deleteMany({})` | 그대로 (669 §4 의 D, 별도 판단) |

### 2-2. `test/jest-e2e.json` 에 `testSequencer` 가 없다

```json
{
  "rootDir": ".",          // be/test
  "maxWorkers": 1,
  "globalSetup": "<rootDir>/jest-e2e.setup.ts",
  "globalTeardown": "<rootDir>/jest-e2e.teardown.ts"
}
```

### 2-3. ✅ 확인함 — 새 의존성이 필요 없다

시퀀서는 jest 가 **transform 파이프라인 밖에서** 직접 로드한다. 그래서 `.ts` 로 쓸 수 있는지,
쓸 수 있다면 무엇을 import 할 수 있는지가 구현을 결정한다. 실제로 확인했다.

| 시도 | 결과 |
|---|---|
| `.ts` + `import Sequencer from '@jest/test-sequencer'` | ❌ `ERR_MODULE_NOT_FOUND` — pnpm strict 라 transitive 의존성을 못 쓴다 |
| **`.ts` + import 없음** | ✅ **로드됨** — `[probe] .ts 시퀀서 로드됨 — 51개` |

**기본 시퀀서를 상속하지 않고 직접 구현하면 import 가 필요 없다.** Node 22 의 타입 스트리핑이
`.ts` 를 그대로 실행한다. `package.json` 을 건드리지 않는다 (CLAUDE.md §3).

⚠️ CLI 의 `--testSequencer` 는 `<rootDir>` 토큰을 확장하지 않아 절대 경로가 필요했다.
**설정 파일에서는 `<rootDir>/…` 가 정상 동작한다** — 구현은 설정 파일 쪽이다.

## 3. 무엇을 할 것인가

```text
be/test/
├── e2e-sequencer.ts    (신규) 경로 알파벳순으로 고정. import 없는 클래스
└── jest-e2e.json       (수정) testSequencer 등록
```

```ts
export default class E2eSequencer {
  sort(tests) { return [...tests].sort(경로 비교); }
  shard(tests) { return tests; }   // 샤딩을 안 쓰지만 인터페이스가 요구한다
  cacheResults() {}                // 🔴 소요시간 캐시를 **일부러 안 쓴다**
}
```

`cacheResults()` 를 빈 함수로 두는 것이 이 티켓의 핵심이다 — 기본 시퀀서가 순서를 흔드는
원인이 그 캐시다.

### 왜 알파벳순인가

- **사람이 예측할 수 있다.** 파일 이름만 보고 순서를 안다
- **편집에 흔들리지 않는다.** 파일 크기 기준은 한 줄만 고쳐도 순서가 바뀐다
- **이미 한 번 통과했다** — 669 조사에서 알파벳순으로 돌려 46 suites · 887 passed

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | **두 실행의 순서가 같다** | `--json` 으로 두 번 돌려 `startTime` 순 스위트 목록을 비교 → 완전 일치 (완료 기준 ①) |
| 2 | 그 순서가 알파벳순이다 | 목록이 경로 정렬과 일치 |
| 3 | 기존 스펙이 그대로 통과한다 | 46 suites · 887 passed (완료 기준 ③) |
| 4 | CLI 없이 설정만으로 동작한다 | `pnpm --filter be test:e2e` 로 확인 (완료 기준 ②) |
| 5 | 677 의 락이 그대로 동작한다 | 두 번째 실행이 여전히 배너 + `exit 1` |
| 6 | 경계 검사 | `pnpm lint` · `pnpm typecheck` **각각 1회** |

## 5. 함정과 대응

### 5-1. 🔴 순서를 바꾸면 잠재된 순서 의존이 드러날 수 있다

지금 통과하는 것은 **지금의 순서에서** 통과한다는 뜻이다. 알파벳순으로 바꿨을 때 어떤 스펙이
깨질 가능성이 있다.

**대응**: 669 조사에서 이미 알파벳순으로 한 번 돌려 46 suites · 887 passed 를 확인했다.
그래도 검증 #3 으로 다시 본다. **만약 깨지면 그것은 이 티켓이 만든 버그가 아니라 드러낸
버그다** — 그때는 순서를 되돌리지 말고 별도 티켓으로 기록한다(감추면 원점이다).

### 5-2. 🟡 "실패한 스펙 먼저" DX 를 잃는다

jest 기본 시퀀서는 직전에 실패한 스위트를 앞에 배치한다. 고정 순서는 그것을 포기한다.
`jest <패턴>` 으로 개별 실행하면 되고, **재현성이 그 편의보다 중요하다**는 것이 669 의 결론이다.

### 5-3. 🟡 단위 테스트 설정은 안 건드린다

`be/package.json` 의 jest 설정(단위)은 DB 를 쓰지 않아 순서 의존이 없다. 범위를 넓히지 않는다.

## 6. 열린 질문

없다. §2-3 에서 구현 형태가 확정됐고, 순서 기준도 §3 에서 근거와 함께 정했다.
