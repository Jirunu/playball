# S15P21A503-593 결과 — KST 시각 헬퍼를 공용 모듈로 통합

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-593](https://ssafy.atlassian.net/browse/S15P21A503-593) [BE] KST 시각 헬퍼를 공용 모듈로 통합 |
| 브랜치 | `chore/S15P21A503-593-kst-time-module` (base `develop` = `e218c64`) |
| 계획서 | [`docs/plan/backend/S15P21A503-593-kst-time-module.md`](../../plan/backend/S15P21A503-593-kst-time-module.md) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) [DEV-BE] 백엔드 전수 감사 결함 수정 |
| 결과 | **다섯 파일에 복제돼 있던 KST 오프셋과 헬퍼 3종을 `be/src/common/time/kst.ts` 한 자리로 모았다.** 동작 변경 없음. 기존 스펙 한 줄도 고치지 않고 전부 통과. 새 단위 스펙 18개 추가. |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것

### 0-1. 왜 "KST 헬퍼" 라는 게 필요한가

JavaScript `Date` 객체 안에 든 것은 **"1970년부터 몇 밀리초"** 라는 숫자 하나뿐이다. 타임존은 들고 다니지 않는다. 그래서 *"이 시각을 한국 달력으로 읽으면 며칠 몇 시인가"* 를 알려면 요령이 필요하다.

```ts
const at = new Date('2026-09-14T23:30:00Z');   // UTC 로는 9월 14일 밤 11시 반
at.toISOString().slice(0, 10);                 // '2026-09-14'  ← UTC 달력
                                               //   한국은 이미 9월 15일 아침 8시 반인데도
new Date(at.getTime() + 9시간)
  .toISOString().slice(0, 10);                 // '2026-09-15'  ← 이게 한국 달력
```

**9시간을 더한 뒤 UTC 로 읽는다.** 이 요령을 감싼 함수가 이 티켓이 다루는 헬퍼들이다.

### 0-2. 세 헬퍼가 각각 무엇을 내놓나

| 함수 | 내놓는 것 | 쓰는 곳 |
|---|---|---|
| `kstHour(at)` | 한국 기준 시 `0`–`23` | 수집 잡의 **시각 게이트** — "아직 오전이면 돌지 않는다" |
| `kstDateString(at)` | `'2026-09-15'` 문자열 | AI 서버에 넘기는 `date` 파라미터 |
| `kstCalendarDate(at)` | `2026-09-15T00:00:00.000Z` (UTC 자정 `Date`) | Prisma `@db.Date` 컬럼 조회 키 |

뒤의 둘은 **같은 날짜를 두 가지 모양으로** 내놓는 것이다. Prisma 의 `@db.Date` 는 시각 없는 날짜 타입이라 비교할 때 UTC 자정 `Date` 를 요구하고, AI 서버는 문자열을 요구한다.

### 0-3. 🔴 왜 `TZ` 환경변수나 `toLocaleString('ko-KR')` 을 안 쓰나

두 가지 다 **실행 환경에 따라 결과가 달라진다.** 컨테이너의 `TZ` 설정, Node 의 ICU 빌드 종류에 좌우된다.

- `wallet-challenge.ts` 는 이 문자열을 **지갑 서명 원문**에 넣는다. 발급할 때와 검증할 때 바이트 단위로 같아야 서명이 통과한다. 환경이 다르면 로그인이 깨진다.
- 워커는 이 값으로 **DB 조회 키**를 만든다. 어긋나면 엉뚱한 날 경기를 집는다.

그래서 `getTime() + 상수` → `toISOString()` 이라는, 환경을 타지 않는 산술만 쓴다. 이 이유는 지금까지 `wallet-challenge.ts` 에만 적혀 있어 워커 쪽에서는 보이지 않았다 — 공용 모듈 JSDoc 으로 옮겨 한 번만 적었다.

---

## 1. 왜 이 작업을 했나

`KST_OFFSET_MS = 9 * 60 * 60 * 1000` 과 그것을 쓰는 헬퍼가 **다섯 파일에 각각 복제돼 있었다.** `schedule-collect.worker.ts` 에 이런 주석이 남아 있었다.

> ⚠️ 위 `kstHour` 는 `pregame-collect.worker.ts` 에도 같은 모양으로 있다. 공용 모듈로 빼지 않은 것은 남의 티켓 파일을 건드리게 되기 때문이다 — **세 번째 잡이 생기면 그때 뺀다.**

그 조건은 이미 **두 번** 충족돼 있었다. 세 번째 잡(`result-summary-collect.worker.ts`, -494)이 생겼고, [-583](https://ssafy.atlassian.net/browse/S15P21A503-583) 이 목록 날짜 필터를 만들며 다섯 번째(`betting-events.service.ts`)를 추가하면서 *"저장소에서 다섯 번째 복사본이다 … 공용화는 별건으로 남겼다"* 는 주석을 또 달았다.

**버그를 고친 것이 아니다.** 다섯 본문은 한 글자도 갈라지지 않았고, 한국에는 서머타임이 없어 오프셋이 바뀔 일도 없다. **여섯 번째가 생기는 것을 막고, 두 파일에 쌓인 "나중에 빼자" 약속을 실제로 닫은** 정리다.

## 2. 구조 — 무엇이 어디로 갔나

### 2-1. 파일 트리

```
be/src/
├── common/
│   ├── README.md                      ← 목록에 time/ 한 줄 추가
│   └── time/                          🆕 새 폴더
│       ├── kst.ts                     🆕 KST_OFFSET_MS · kstHour · kstDateString · kstCalendarDate
│       └── kst.spec.ts                🆕 단위 스펙 18개
└── modules/
    ├── auth/wallet-challenge.ts             ← 지역 상수 삭제, import 로 교체
    ├── betting-events/betting-events.service.ts  ← 지역 상수 + ⚠️ 주석 블록 삭제
    └── kbo-games/
        ├── pregame-collect.worker.ts        ← 상수 + 헬퍼 2개 삭제
        ├── schedule-collect.worker.ts       ← 상수 + 헬퍼 2개 삭제 ("세 번째 잡" 주석 포함)
        └── result-summary-collect.worker.ts ← 상수 + 헬퍼 2개 삭제, 낡은 주석 1줄 정정
```

### 2-2. 전 / 후

**전** — 같은 상수가 5벌, 같은 함수 본문이 2벌씩.

```
wallet-challenge.ts          KST_OFFSET_MS  +  formatKstExpiry
pregame-collect.worker.ts    KST_OFFSET_MS  +  kstHour · kstCalendarDate
schedule-collect.worker.ts   KST_OFFSET_MS  +  kstHour · kstDateString
result-summary-...worker.ts  KST_OFFSET_MS  +  kstCalendarDate · kstDateString
betting-events.service.ts    KST_OFFSET_MS  +  kstMidnightUtc
```

**후** — 정의는 한 자리, 나머지는 전부 import.

```
                    common/time/kst.ts
        KST_OFFSET_MS · kstHour · kstDateString · kstCalendarDate
                            ▲
      ┌─────────┬───────────┼───────────┬─────────────┐
      │         │           │           │             │
 wallet-     pregame-   schedule-  result-summary-  betting-
 challenge   collect    collect    collect          events
      │                                               │
 formatKstExpiry                              kstMidnightUtc
 (여기 남음)                                   (여기 남음)
```

### 2-3. 옮기지 **않은** 두 함수와 그 이유

`formatKstExpiry`(wallet-challenge)와 `kstMidnightUtc`(betting-events)는 **각자 자리에 그대로 뒀다.** 공용 모듈에서 `KST_OFFSET_MS` 만 가져다 쓴다. 근거 셋:

| 근거 | 내용 |
|---|---|
| 티켓 명시 | 완료 기준의 export 목록이 네 개이고 이 둘은 거기 없다 |
| 복제가 아니다 | 둘 다 **호출자가 하나뿐**이다. 한 번 쓰는 코드를 공용 모듈로 올리는 것은 루트 `CLAUDE.md` 2-2 위반 |
| 판정을 품고 있다 | `formatKstExpiry` = *서명 원문 포맷*(16자 slice + `(KST)` 접미) · `kstMidnightUtc` = *날짜 존재 검증*(`2026-02-31` 왕복 비교 → `null`). `common/README.md` 가 "판정은 두면 안 된다" 고 못박은 쪽 |

완료 기준의 *"다섯 파일이 모두 그 모듈을 쓰고 지역 복사본이 남지 않는다"* 는 충족된다 — 두 파일도 공용 모듈을 import 하고, **복제돼 있던 것(= 상수)은 저장소에 한 벌만 남았다.**

### 2-4. `common/` 에 둔 것이 규칙에 맞나

`be/src/common/README.md` 의 기준은 *"두 모듈 이상이 공유하는 타입·상수·스키마"* 는 되고 *"판정·계산·상태 전이"* 는 안 된다는 것이다.

- 이 헬퍼들은 **도메인 판정이 아니라 달력 좌표 변환**이다. "이 경기를 수집할 것인가" 를 정하지 않고, 시각을 다른 표현으로 바꿔 줄 뿐이다.
- `modules/auth` · `modules/kbo-games` · `modules/betting-events` **세 모듈**이 공유한다.
- `be/.dependency-cruiser.cjs` 의 `no-cross-module-import` 가 모듈 간 직접 import 를 막으므로 **여기 말고는 둘 곳도 없다.**

## 3. 코드 — 파일별로 무엇을 썼나

### 3-1. `be/src/common/time/kst.ts` 🆕

함수 본문은 기존 복사본을 **한 글자도 바꾸지 않고** 옮겼다. 바꾼 것은 두 가지뿐이다.

**① 인자 이름을 `at` 으로 통일했다.** 기존에는 `now` 와 `at` 이 섞여 있었는데, `kstCalendarDate` 는 과거 시각에도 쓴다 — `result-summary-collect.worker.ts` 가 `yesterday` 를 넘긴다. `now` 라는 이름이 거짓이었다.

**② 0-3 의 "왜 `TZ` 를 안 쓰나" 를 JSDoc 에 한 번 적었다.**

```ts
export const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function kstHour(at: Date): number {
  return new Date(at.getTime() + KST_OFFSET_MS).getUTCHours();
}

export function kstDateString(at: Date): string {
  return new Date(at.getTime() + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export function kstCalendarDate(at: Date): Date {
  const shifted = new Date(at.getTime() + KST_OFFSET_MS);
  return new Date(
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()),
  );
}
```

`KST_OFFSET_MS` 가 고정 상수여도 되는 이유(한국에 서머타임이 없다)를 JSDoc 에 적어 뒀다. 이 전제가 깨지면 이 모듈 전체를 다시 봐야 한다.

### 3-2. `be/src/common/time/kst.spec.ts` 🆕 — 18개

**이 헬퍼들에는 지금까지 단위 스펙이 없었다.** 워커 스펙이 간접적으로만 덮고 있었다.

경계는 전부 **`15:00Z`** 다 — KST 자정이 UTC 로 전날 15:00 이라서, `…T14:59:59Z` 와 `…T15:00:00Z` 사이에서 한국 달력 날짜가 하루 넘어간다. 여기서 어긋나면 수집 잡이 엉뚱한 날 경기를 집는다.

| 대상 | 케이스 |
|---|---|
| `KST_OFFSET_MS` | `32_400_000` 인지 |
| `kstHour` | 낮 경기 `05:00Z`→14시 · 게이트 기준 `03:00Z`→12시 · `14:59:59Z`→23시 · `15:00:00Z`→**0시** |
| `kstDateString` | UTC 와 하루 어긋나는 `2026-09-14T23:30Z`→`'2026-09-15'` · 자정 경계 · **월** 경계 · **연** 경계 · **윤년** `2028-02-28T15:00Z`→`'2028-02-29'` |
| `kstCalendarDate` | 시·분·초·밀리초가 전부 0 인지 · 위 경계들 전부 |
| 교차 확인 | `kstCalendarDate` 와 `kstDateString` 이 **같은 날짜**를 가리키는지 |

입력은 전부 `Z` 가 붙은 UTC 리터럴이다 — 테스트가 실행 환경 `TZ` 에 흔들리면 안 된다(0-3).

### 3-3. 다섯 파일에서 지운 것

| 파일 | 지운 것 | 넣은 것 |
|---|---|---|
| `wallet-challenge.ts` | 지역 `KST_OFFSET_MS` + JSDoc | `import { KST_OFFSET_MS }` |
| `pregame-collect.worker.ts` | 상수 · `kstHour` · `kstCalendarDate` | `import { kstCalendarDate, kstHour }` |
| `schedule-collect.worker.ts` | 상수 · `kstHour` · `kstDateString` **+ "세 번째 잡이 생기면 그때 뺀다" 주석** | `import { kstDateString, kstHour }` |
| `result-summary-collect.worker.ts` | 상수 · `kstCalendarDate` · `kstDateString` | `import { kstCalendarDate, kstDateString }` |
| `betting-events.service.ts` | 상수 **+ "저장소에서 다섯 번째 복사본이다" ⚠️ JSDoc 블록 12줄** | `import { KST_OFFSET_MS }` |

호출부는 **한 곳도 고치지 않았다.** 함수 이름과 시그니처가 같아서 import 만 바뀌면 그대로 돈다.

### 3-4. 옮기니 거짓이 된 주석 하나

`result-summary-collect.worker.ts` 머리말이 다른 파일의 **정의**를 가리키고 있었는데, 그 정의가 사라졌다. **호출 지점**을 가리키도록 문구만 고쳤다.

```diff
- * 날짜를 다시 받지 않는다(`schedule-collect.worker.ts` 의 `kstDateString(now)`). 그래서 저녁에
- * 경기가 끝나도 그 줄은 `SCHEDULED` 로 남고, 아무도 `FINISHED` 로 갱신하지 않는다.
+ * 날짜를 다시 받지 않는다(`schedule-collect.worker.ts` 가 `kstDateString(now)` 로 오늘만
+ * 조회한다). 그래서 저녁에 경기가 끝나도 그 줄은 `SCHEDULED` 로 남고, 아무도 `FINISHED` 로
+ * 갱신하지 않는다.
```

`result-summary-collect.scheduler.ts:30` 의 표에도 `kstHour(now) < 기준시` 가 나오지만 **동작 서술이라 여전히 참이라 건드리지 않았다.**

### 3-5. `be/src/common/README.md`

첫 문단이 `common/` 하위를 일일이 나열하고 있어 새 폴더가 빠지면 목록이 낡는다. 한 항목 추가했다.

```diff
- … BigInt 범위 상수(`bigint-range.ts`).
+ … BigInt 범위 상수(`bigint-range.ts`),
+ KST 달력 좌표 헬퍼(`time/`).
```

## 4. 검증 결과

전부 Node 22.23.2(`.nvmrc` 고정 버전)에서 실행했다.

| 검증 | 명령 | 결과 |
|---|---|---|
| 새 스펙 | `pnpm --filter be test -- kst.spec` | ✅ **18 passed** |
| 상수가 한 자리인가 | `grep -rn "9 \* 60 \* 60 \* 1000" be/src` | ✅ **`common/time/kst.ts:12` 단 1건** |
| 낡은 주석 | `grep -rn "세 번째 잡이 생기면\|다섯 번째 복사본" be/src` | ✅ **0건** |
| 기존 스펙 무수정 통과 | `pnpm test` | ✅ **45 suites / 856 passed** (5 suite · 44 test skipped — DB 필요한 **기존** 스킵, 이번 변경과 무관) |
| 기존 스펙을 고쳤나 | `git diff --name-only \| grep spec.ts` | ✅ **0건** — 새로 만든 `kst.spec.ts` 외에 손댄 스펙 없음 |
| 관련 스펙 재확인 | `jest "kst.spec\|schedule-collect\|pregame-collect\|result-summary\|wallet-challenge\|betting-events.service"` | ✅ **6 suites / 258 passed** |
| 모듈 경계 | `pnpm depcruise` | ✅ **no dependency violations** (345 modules, 1458 deps) |
| 린트 | `pnpm lint` | ✅ 통과 (아래 참고) |
| 타입체크 | `pnpm typecheck` | ✅ 통과 (be · fe · shared · contracts) |

**린트는 한 번 실패하고 고쳤다.** 첫 실행에서 prettier 포맷 오류 15건이 났다 — 새 스펙의 줄바꿈 위치와, 상수를 지운 자리에 남은 빈 줄 2개. 변경한 3개 파일에만 `npx eslint --fix` 를 적용하고 재실행해 통과시켰다. **로직 변경은 없다.**

### 4-1. "동작이 안 바뀌었다" 를 무엇으로 보증하나

리팩터링이므로 **기존 스펙이 수정 없이 통과하는 것**이 핵심 증거다. 계획서에 *"고쳐야 한다면 동작이 바뀐 것이므로 멈추고 보고한다"* 고 적었고, **고칠 일이 없었다.** 함수 본문은 복사-붙여넣기 수준으로 동일하고, 시그니처(`(Date) => number | string | Date`)도 같다.

## 5. 아직 안 끝난 것 / 남은 위험

### 5-1. 완료 기준 대비

| 완료 기준 | 상태 |
|---|---|
| `be/src/common/time/kst.ts` 에 4개를 둔다 | ✅ |
| 다섯 파일이 모두 그 모듈을 쓰고 지역 복사본이 남지 않는다 | ✅ (2-3 의 판단 포함) |
| 공용 헬퍼 단위 스펙 (달력 경계 · 낮 경기 시각) | ✅ 18개 |
| 기존 워커 스펙이 수정 없이 통과 | ✅ |
| "세 번째 잡이 생기면 그때 뺀다" 주석 삭제 | ✅ |
| **범위 밖**: `@app/shared` 로 빼지 않는다 | ✅ 지켰다 |

**못 채운 기준 없음.**

### 5-2. 🟡 `ONE_DAY_MS` 가 아직 두 곳에 복제돼 있다 — 티켓 밖

```
be/src/modules/kbo-games/result-summary-collect.worker.ts:35   const ONE_DAY_MS = 24 * 60 * 60 * 1000;
be/src/modules/betting-events/betting-events.service.ts:82     const ONE_DAY_MS = 24 * 60 * 60 * 1000;
```

이 티켓에 없고, **KST 와 무관한 상수**라 `common/time/kst.ts` 는 그 자리가 아니다. 계획서 4-2 에 적고 손대지 않았다. **KST 정리와 같은 종류의 빚이므로, 세 번째 복사본이 생기면 별건 티켓으로 내는 것을 권한다.**

### 5-3. 🟡 다음에 KST 가 필요한 사람이 이 모듈을 찾을까

이번 정리의 목적은 "여섯 번째 복사본 방지" 인데, **그걸 강제하는 장치는 없다.** `common/README.md` 목록과 기존 파일의 import 가 유일한 안내다. 새 워커를 쓰는 사람이 `common/time/kst.ts` 의 존재를 모르면 여섯 번째를 만들 수 있다.

lint 규칙으로 막을 수는 있으나(예: `9 * 60 * 60 * 1000` 리터럴 금지) **지금 도입할 만큼의 빈도는 아니라고 판단**해 넣지 않았다.

### 5-4. 남은 위험 없음 — 동작·데이터 측면

- 마이그레이션 없음. 스키마·API 계약·환경변수 변화 없음.
- FE·AI·컨트랙트 영향 없음 (`be/src` 내부 정리).
- 롤백은 이 커밋 revert 로 끝난다.

### 5-5. 실행하지 못한 검증

- **e2e 스펙 5개는 스킵됐다** — DB 가 필요해서 로컬 단위 테스트 환경에서 돌지 않는다. **이번 변경 때문에 생긴 스킵이 아니라 기존 상태**이고, CI 에서 돌아간다.
- 워커를 **실제로 기동해 정오 게이트를 확인하지는 않았다.** 단위 스펙이 `kstHour` 경계를 덮고 워커 스펙이 게이트 분기를 덮으므로 충분하다고 봤다.
