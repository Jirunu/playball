# S15P21A503-593 계획 — KST 시각 헬퍼를 공용 모듈로 통합

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-593](https://ssafy.atlassian.net/browse/S15P21A503-593) |
| 제목 | [BE] KST 시각 헬퍼를 공용 모듈로 통합 |
| 브랜치 | `chore/S15P21A503-593-kst-time-module` (base `develop` = `e218c64`) |
| 담당 | 조은진 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) [DEV-BE] 백엔드 전수 감사 결함 수정 |
| SP · 우선순위 | 미지정 · Low |
| 링크 | relates [583](https://ssafy.atlassian.net/browse/S15P21A503-583) (다섯 번째 복사본을 추가한 티켓, 완료) |

**완료 기준 (티켓 원문)**
> - `be/src/common/time/kst.ts` 에 `KST_OFFSET_MS` · `kstHour` · `kstDateString` · `kstCalendarDate` 를 둔다
> - 다섯 파일이 모두 그 모듈을 쓰고 지역 복사본이 남지 않는다
> - 공용 헬퍼 단위 스펙이 있다 (달력 경계 · 낮 경기 시각)
> - 기존 워커 스펙이 수정 없이 그대로 통과한다
> - `schedule-collect.worker.ts:205` 의 "세 번째 잡이 생기면 그때 뺀다" 주석을 지운다
>
> **범위 밖**: `@app/shared` 패키지로 빼지 않는다 — FE·컨트랙트가 쓰지 않는다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 이 상수가 무엇인가

JS `Date` 안에 든 것은 "1970년부터 몇 밀리초" 하나뿐이고 타임존은 들고 다니지 않는다. 그래서 *"이 시각을 한국 달력으로 읽으면 며칠 몇 시인가"* 를 알려면 **9시간을 더한 뒤 UTC 로 읽는** 요령을 쓴다.

```ts
const at = new Date('2026-09-14T23:30:00Z');   // UTC 로는 9월 14일 밤
at.toISOString().slice(0, 10);                 // '2026-09-14'  ← 한국은 이미 9월 15일인데
new Date(at.getTime() + KST_OFFSET_MS)
  .toISOString().slice(0, 10);                 // '2026-09-15'  ← 이게 KST 달력
```

이 요령을 감싼 것이 `kstHour` · `kstDateString` · `kstCalendarDate` 다. `process.env.TZ` 나 `toLocaleString('ko-KR')` 을 쓰지 않는 이유는 **실행 환경(컨테이너 TZ, Node ICU 빌드)에 결과가 달라지면 안 되기 때문**이다 — `wallet-challenge.ts` 는 이 문자열을 지갑 서명 원문에 넣으므로 바이트 단위로 재현돼야 하고, 워커는 `@db.Date` 조회 키를 만든다.

### 1-2. 왜 지금인가

`KST_OFFSET_MS` 와 그 헬퍼가 **다섯 파일에 각각 복제돼 있다.** `schedule-collect.worker.ts` 에 이런 주석이 남아 있다.

```ts
 * ⚠️ 위 `kstHour` 는 `pregame-collect.worker.ts` 에도 같은 모양으로 있다. 공용 모듈로 빼지
 * 않은 것은 남의 티켓 파일을 건드리게 되기 때문이다 — 세 번째 잡이 생기면 그때 뺀다.
```

**그 조건은 이미 두 번 충족됐다.** 세 번째 잡(`result-summary-collect.worker.ts`, -494)이 생겼고, [-583](https://ssafy.atlassian.net/browse/S15P21A503-583) 이 목록 날짜 필터를 만들며 다섯 번째(`betting-events.service.ts`)를 추가했다. -583 도 자기 파일에 *"저장소에서 다섯 번째 복사본이다 … 공용화는 별건으로 남겼다"* 는 주석을 달아 두었다.

**당장의 버그는 없다.** 다섯 본문은 아직 한 글자도 갈라지지 않았고, 한국에는 서머타임이 없어 오프셋이 바뀔 일도 없다. 이 티켓은 **여섯 번째가 생기는 것을 막고, 두 파일에 쌓인 "나중에 빼자" 주석을 실제로 닫는** 정리다.

## 2. 현재 상태 — 다섯 복사본이 정확히 무엇인가

| 파일 | 지역 `KST_OFFSET_MS` | 지역 헬퍼 | 그 헬퍼를 쓰는 곳 |
|---|---|---|---|
| `modules/auth/wallet-challenge.ts` | L19 | `formatKstExpiry` (L62) | L86 서명 원문 조립 |
| `modules/kbo-games/pregame-collect.worker.ts` | L28 | `kstHour` (L198) · `kstCalendarDate` (L203) | L95 시각 게이트 · L102 조회 키 |
| `modules/kbo-games/schedule-collect.worker.ts` | L27 | `kstHour` (L235) · `kstDateString` (L245) | L90 시각 게이트 · L94 AI `date` 파라미터 |
| `modules/kbo-games/result-summary-collect.worker.ts` | L34 | `kstCalendarDate` (L321) · `kstDateString` (L333) | L132 조회 키 · L152 AI `date` 파라미터 |
| `modules/betting-events/betting-events.service.ts` | L93 | `kstMidnightUtc` (L1923) | L1872-1873 목록 날짜 필터 |

**본문 비교** — 이름이 같은 것끼리는 공백까지 동일하다.

```ts
// pregame L198  ≡  schedule L235
function kstHour(now: Date): number {
  return new Date(now.getTime() + KST_OFFSET_MS).getUTCHours();
}

// schedule L245  ≡  result-summary L333
function kstDateString(now: Date): string {
  return new Date(now.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

// pregame L203  ≡  result-summary L321   (인자 이름만 now / at 로 다르다)
function kstCalendarDate(now: Date): Date {
  const shifted = new Date(now.getTime() + KST_OFFSET_MS);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()));
}
```

`formatKstExpiry` 와 `kstMidnightUtc` 는 **이름도 본문도 겹치는 짝이 없다** — 각각 한 곳에서만 쓰는 고유 함수이고, 공유되는 것은 `KST_OFFSET_MS` 뿐이다.

**둘 자리가 `common/` 인 근거** — `be/src/common/README.md` 의 기준은 *"두 모듈 이상이 공유하는 타입·상수·스키마"* 는 되고 *"판정·계산·상태 전이"* 는 안 된다는 것이다. 이 헬퍼들은 **도메인 판정이 아니라 달력 좌표 변환**이고, `modules/auth` · `modules/kbo-games` · `modules/betting-events` 세 모듈이 공유한다. `be/.dependency-cruiser.cjs` 의 `no-cross-module-import` 가 모듈 간 직접 import 를 막으므로 여기 말고는 둘 곳도 없다.

## 3. 무엇을 할 것인가

### 3-1. 새 파일 — `be/src/common/time/kst.ts`

티켓이 지정한 네 개만 export 한다. 본문은 위 세 함수를 **그대로** 옮긴다(동작 변경 없음). JSDoc 에 1-1 의 "왜 `TZ`·`toLocaleString` 이 아닌가" 를 한 번만 적어 둔다 — 지금은 그 이유가 `wallet-challenge.ts` 에만 적혀 있어 워커 쪽에서는 보이지 않는다.

```ts
export const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
export function kstHour(at: Date): number;          // KST 기준 시(0-23)
export function kstDateString(at: Date): string;    // KST 달력 날짜 'YYYY-MM-DD'
export function kstCalendarDate(at: Date): Date;    // KST 달력 날짜 → @db.Date 비교용 UTC 자정
```

인자 이름은 `now` / `at` 중 **`at` 으로 통일**한다. `kstCalendarDate` 는 과거 시각(`result-summary` 의 `yesterday`)에도 쓰므로 `now` 가 맞지 않는다.

### 3-2. 새 파일 — `be/src/common/time/kst.spec.ts`

완료 기준이 요구하는 "달력 경계 · 낮 경기 시각" 을 포함해 아래를 덮는다.

| 대상 | 케이스 |
|---|---|
| `kstHour` | 낮 경기 `2026-09-15T05:00:00Z` → 14시 / UTC 자정 직전 `…T14:59:59Z` → 23시 / 경계 넘김 `…T15:00:00Z` → 0시 |
| `kstDateString` | `2026-09-14T23:30:00Z` → `'2026-09-15'` (UTC 달력과 하루 어긋나는 자리) / `…T15:00:00Z` → 날짜가 넘어감 |
| `kstCalendarDate` | 반환값이 UTC 자정이고 시·분·초가 0 / 위 경계 시각에서 옳은 날짜 |
| 월·연 경계 | `2026-08-31T15:00:00Z` → `'2026-09-01'` · `2026-12-31T15:00:00Z` → `'2027-01-01'` |

### 3-3. 다섯 파일 정리

| 파일 | 지우는 것 | 넣는 것 |
|---|---|---|
| `wallet-challenge.ts` | 지역 `KST_OFFSET_MS` (L18-19, JSDoc 포함) | `import { KST_OFFSET_MS } from '../../common/time/kst'` |
| `pregame-collect.worker.ts` | 지역 `KST_OFFSET_MS` · `kstHour` · `kstCalendarDate` | `import { kstCalendarDate, kstHour } from '../../common/time/kst'` |
| `schedule-collect.worker.ts` | 지역 `KST_OFFSET_MS` · `kstHour` · `kstDateString` (**"세 번째 잡이 생기면 그때 뺀다" 주석 포함**) | `import { kstDateString, kstHour } from '../../common/time/kst'` |
| `result-summary-collect.worker.ts` | 지역 `KST_OFFSET_MS` · `kstCalendarDate` · `kstDateString` | `import { kstCalendarDate, kstDateString } from '../../common/time/kst'` |
| `betting-events.service.ts` | 지역 `KST_OFFSET_MS` 와 **"저장소에서 다섯 번째 복사본이다" ⚠️ JSDoc 블록 (L85-93)** | `import { KST_OFFSET_MS } from '../../common/time/kst'` |

`formatKstExpiry`(wallet-challenge) 와 `kstMidnightUtc`(betting-events) 는 **각자 자리에 그대로 둔다.** 근거는 4-1.
`ONE_DAY_MS`(result-summary · betting-events) 도 그대로 둔다. 근거는 4-2.

### 3-4. 낡아지는 주석 두 곳

헬퍼가 옮겨지면 **다른 파일의 주석이 거짓이 된다.** 같은 커밋에서 고친다.

| 위치 | 현재 | 고칠 내용 |
|---|---|---|
| `result-summary-collect.worker.ts:46` | *"…다시 받지 않는다(`schedule-collect.worker.ts` 의 `kstDateString(now)`)"* | 그 파일에 더는 `kstDateString` 정의가 없다 → `schedule-collect.worker.ts` 가 **호출하는** 지점을 가리키도록 문구만 조정 |
| `be/src/common/README.md` 첫 문단 | `common/` 하위 목록을 일일이 나열하고 있다 | `KST 시각 헬퍼(time/)` 를 목록에 한 항목 추가 |

`result-summary-collect.scheduler.ts:30` 의 표에도 `kstHour(now) < 기준시` 가 나오지만 **동작 서술이라 여전히 참이다 — 건드리지 않는다.**

## 4. 판단한 것 (조용히 고르지 않고 적어 둠)

### 4-1. `formatKstExpiry` · `kstMidnightUtc` 는 옮기지 않는다

옮기지 **않기로** 판단했다. 근거 세 가지.

1. **티켓이 export 목록을 네 개로 명시**했고 이 둘은 거기 없다.
2. **둘 다 호출자가 하나뿐이다** — 복제가 아니라서 통합할 대상이 없다. 한 번 쓰는 코드를 공용 모듈로 올리는 것은 루트 `CLAUDE.md` 2-2(한 번 쓰는 코드에 추상화를 만들지 않는다)에 어긋난다.
3. **둘 다 도메인 판정을 품고 있다.** `formatKstExpiry` 는 *지갑 서명 원문의 포맷*(16자 slice, `(KST)` 접미)이고, `kstMidnightUtc` 는 *DTO 가 넘긴 날짜 문자열의 존재 여부 검증*(`2026-02-31` 왕복 비교 → `null`)을 한다. `common/README.md` 가 "판정은 여기 두면 안 된다" 고 못박은 쪽이다.

완료 기준의 *"다섯 파일이 모두 그 모듈을 쓰고 지역 복사본이 남지 않는다"* 는 이 판단으로도 충족된다 — 두 파일은 `KST_OFFSET_MS` 를 공용 모듈에서 import 하게 되고, **복제된 것(= 상수)은 남지 않는다.**

### 4-2. `ONE_DAY_MS` 는 이번에 손대지 않는다

`const ONE_DAY_MS = 24 * 60 * 60 * 1000` 이 `result-summary-collect.worker.ts:35` 와 `betting-events.service.ts:96` **두 곳에 복제**돼 있다. 티켓에 없고, **KST 와 무관한 상수**라 `common/time/kst.ts` 는 그 자리가 아니다. 보고만 하고 두겠다 — 필요하면 별건 티켓으로 낸다.

### 4-3. 브랜치 prefix 는 `chore/`

동작이 바뀌지 않는 구조 정리다. `git-convention` 표의 `feature`(신규 기능) · `bugfix`(버그 수정) 어느 쪽도 아니고 `chore`(유지보수)가 맞다. 저장소에 `chore/S15P21A503-605-pregame-timeout-review` 선례가 있다. 커밋 type 은 `refactor:` 를 쓴다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 공용 모듈 신설 | `pnpm --filter be test -- kst.spec` — 새 스펙이 통과 |
| 2. 다섯 파일 전환 | `grep -rn "KST_OFFSET_MS" be/src` 결과가 **`common/time/kst.ts` 의 정의 1줄 + import·사용 뿐**이고 `= 9 * 60 * 60 * 1000` 이 한 곳에만 남는다 |
| 3. 기존 스펙 무수정 통과 | `pnpm test` — 워커 스펙 4개(`pregame` · `schedule` · `result-summary` · `event-creation`)와 `wallet-challenge.spec` · `betting-events.service.spec` 가 **한 줄도 고치지 않고** 통과. 고쳐야 한다면 동작이 바뀐 것이므로 멈추고 보고한다 |
| 4. 주석 정리 | `grep -rn "세 번째 잡이 생기면\|다섯 번째 복사본" be/src` 가 **0건** |
| 5. 모듈 경계 | `pnpm depcruise` 통과 (`common/` 은 어떤 규칙에도 안 걸리지만 import 방향이 뒤집히지 않았는지 확인) |
| 6. MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

## 6. 하지 않을 것

- `@app/shared`(`packages/shared`)로 빼지 않는다 — 티켓 명시. FE·컨트랙트가 쓰지 않는다.
- `formatKstExpiry` · `kstMidnightUtc` 를 옮기지 않는다 (4-1).
- `ONE_DAY_MS` 를 통합하지 않는다 (4-2).
- **기존 스펙을 고치지 않는다.** 고쳐야 할 상황이 오면 리팩터링이 아닌 것이므로 멈춘다.
- 헬퍼 본문의 동작을 바꾸지 않는다 — `Date` 라이브러리(`date-fns` · `luxon`) 도입 검토는 이 티켓 밖이다.
- 옮기는 김에 주변 코드·포맷을 정리하지 않는다. 3-4 의 두 곳만 고친다.

## 7. 열린 질문

1. **`chore/` prefix 와 `refactor:` 커밋 type 으로 진행해도 되는지** (4-3). 티켓 에픽이 `[DEV-BE] 백엔드 전수 감사 결함 수정` 이라 `fix:` 로 읽을 여지도 있으나, 고쳐지는 버그가 없어 `refactor:` 로 잡았다.
> **해소됨 — 547 conflict 우려.** 초안은 `feature/S15P21A503-547-pregame-retry` 가 머지 전이라 `pregame-collect.worker.ts` 의 import 블록에서 conflict 를 예상했다. 547 이 `e218c64` 로 머지돼 이 브랜치를 그 위로 rebase 했다. 머지된 diff 를 다시 훑어 **547 이 KST·시각 관련 코드를 새로 넣지 않았음**을 확인했고, 2절 표의 줄 번호도 전부 그대로다. 남은 충돌 위험 없음.
