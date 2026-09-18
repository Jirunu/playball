# S15P21A503-549 계획 — 최근 전적을 양 팀 다 못 가져오면 저장하지 않는다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-549](https://ssafy.atlassian.net/browse/S15P21A503-549) [BE] 사전 정보가 비어 있으면 저장하지 않는다 |
| 브랜치 | `bugfix/S15P21A503-549-pregame-skip-empty` (`develop` 기준) |
| 담당 | 조은진 |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) [DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다 |
| 관련 | [-547](https://ssafy.atlassian.net/browse/S15P21A503-547) (relates, 완료). 같은 `collectOne` 을 고친다 |
| 넘겨받은 곳 | [`docs/result/backend/S15P21A503-522-pregame-null-response.md`](../../result/backend/S15P21A503-522-pregame-null-response.md) §5 *"재시도 정책은 이 티켓이 아니다"* |
| 완료 기준 | 전적 두 칸이 양 팀 다 `null` 이면 저장하지 않고 로그를 남기며, 다음 실행이 그 경기를 다시 후보로 집는다 (티켓 원문) |
| 실제 판정 | **`recentForm` 두 칸** — 위 기준의 상위집합이다. 근거는 §1 · §3-1 |

> ℹ️ **-719 는 머지됐다** (`ac39a810`). 계획을 쓸 당시엔 열려 있던 MR 이라 충돌을 걱정했는데,
> `fetchPregameBrief` 호출의 `gameId` 인자로 이미 들어가 있다 (`pregame-collect.worker.ts:155`).
> 충돌 걱정은 사라졌고, 착수할 때 `develop` 을 새로 받으면 된다.
>
> §2 의 "현재 상태" 는 `develop` `743d6ce8` 에서 다시 확인했다 — `collectOne` 반환 타입,
> 스케줄러 로그 조건, 폴백 어댑터의 `null` 두 칸 모두 계획이 쓴 그대로다.

> 브랜치 prefix 를 `bugfix/` 로 잡았다. 티켓이 *"지금은 그대로 저장되고 … 빈 값이 영구히
> 굳는다"* 는 **이미 나가 있는 동작의 결함**을 말하기 때문이다. 같은 워커를 고친 -547 은
> `feature/` 였으니 통일하고 싶으면 지금 말해 달라 — 브랜치를 다시 따면 된다.

---

## 1. 왜 이 작업이 필요한가

AI 사전 정보는 **경기당 한 줄이 한 번 쓰이고 끝난다.** 그래서 "빈 응답을 저장하는 것" 과
"실패해서 저장하지 않는 것" 의 무게가 다르다 — 전자는 되돌아오지 않는다.

```
AI /api/pregame  (_build_pregame_brief)
  ├─ kbo-scraper /teamrank        실패 → 502        rank · wins · … · headToHead
  ├─ kbo-scraper /recent-games    실패 → null 폴백   recentForm      ← 팀마다 따로 호출, 20초
  ├─ kbo-scraper /pregame-preview 실패 → null 폴백   lineup · keyPlayers · teamRecord · starter
  └─ 네이버 뉴스 + LLM                              newsSummary (항상 문자열)

  /recent-games 만 20초 타임아웃
    → recentForm = null, null      ← headToHead 는 멀쩡하다. 출처가 /teamrank 다
    → 나머지는 전부 찬 채로 200 이 나간다

BE PregameCollectWorker.collectOne
  └─ 200 이니 그대로 INSERT      → ai_contents 에 최근 전적 없는 줄이 남는다
                                     다음 회차 후보 조건: aiContents: { none: PRE_INFO } → 제외
                                     🔴 그 경기는 최근 전적 없는 채로 영구히 굳는다
```

지금 코드에서 저장을 막는 것은 **예외뿐**이다(`retryAiCall` 이 끝내 실패 → `catch` →
`'failed'`). 200 으로 온 빈 응답은 그 그물에 걸리지 않는다.

`.recentForm` 은 이벤트 상세의 사전 정보 API(-182)가 그대로 FE 로 흘리는
칸이라(`betting-event-ai.service.ts`), 비면 화면의 "최근 5경기" 가 영구히 빈다.

### 왜 `recentForm` 인가 — 그것만 판정할 수 있다

칸이 열넷인데 이 하나를 고른 게 자의적이 아니다. **`null` 을 보고 "실패" 라고 말할 수 있는
칸이 구조적으로 그것뿐이다.**

| 출처 | `null` 이 오는가 | 실패를 알아볼 수 있나 |
|---|---|---|
| `/teamrank` | **안 온다** — 실패하면 AI 가 502 를 낸다 (`순위는 응답의 핵심 데이터라`) | 판정이 필요 없다. 200 이면 성공이다 |
| `/recent-games` → `recentForm` | 온다 | **된다.** `except HTTPError: return None` · `if not games: return None` — 시즌 중이면 사실상 호출 실패 하나다 |
| `/pregame-preview` 네 칸 | 온다 | **안 된다.** 오늘 경기를 못 찾았거나(`if game is None`) 선발이 아직 안 나온 **정상적인 `null`** 과 크롤링 실패가 똑같이 `null` 이다 |
| `newsSummary` | 안 온다 — `"관련 뉴스 없음"` 문자열 | 해당 없음 |

`headToHead` 도 여기서 빠진다 — `/teamrank` 응답 안에서 그 맞대결만 꺼내는 값이라
(`_head_to_head_line` 의 `if not record: return None`), `null` 은 **기록이 없다는 사실**이지
실패가 아니다. 다음 회차에도 똑같이 `null` 이다.

> **이 티켓이 버는 것은 `/recent-games` 재시도 한 번**이다. 정오에 건너뛰어도 마지막
> 기회(시작 6시간 전)에서는 무조건 저장하기 때문이다(§6 ①). 그 한 번이 값을 하는 건 실패
> 원인이 하필 재시도로 풀리는 종류라서다 — 스크래퍼의 (연,월) 캐시가 비면 Selenium 으로 그
> 달 일정을 실시간으로 긁느라 20초를 넘기고, 캐시가 채워진 뒤 두 번째 호출은 빠르다.

### 왜 재수집(UPDATE)이 아니라 "저장하지 않기" 인가

티켓이 이미 못 박았고, 근거도 코드에 남아 있다. 재수집으로 가면 `ai_contents` 한 줄을
나중에 덮어써야 하는데,

- `UNIQUE(type, eventKey, gameKey)` 와 `generatedAt` 이 **한 줄 = 한 번 생성**을 전제로 서 있다
- -182 의 응답도 그 전제 위에 있다 (`generatedAt` 을 "이 정보가 만들어진 시각" 으로 준다)

세 군데를 건드리는 대신, **INSERT 를 안 하면 후보 조건이 알아서 다시 집는다.** 지금 구조가
이미 갖고 있는 성질을 쓰는 쪽이다.

## 2. 현재 상태

| 있는 것 | 위치 |
|---|---|
| 수집 처리기 `collectOne` — `'stored' \| 'skipped' \| 'failed'` | `be/src/modules/kbo-games/pregame-collect.worker.ts` |
| 회차 결과 `PregameCollectResult { collected, failed }` | 같은 파일 |
| 스케줄러 로그 (`collected>0 \|\| failed>0` 일 때만 한 줄) | `pregame-collect.scheduler.ts` |
| 전적 두 칸이 `string \| null` 인 타입 | `be/src/clients/ai/ai.port.ts` (-522) |
| AI 호출 재시도 (`retryAiCall`) | `collectOne` 안 (-547) |
| 유닛 스펙 · 실 DB 통합 스펙 | `pregame-collect.worker.spec.ts` · `be/test/pregame-collect.integration-spec.ts` |

없는 것: **응답 내용을 보는 판정이 하나도 없다.** `collectOne` 은 받은 것을
`JSON.stringify` 해서 넣을 뿐이다.

### ⚠️ 부르는 쪽이 둘이고, 둘의 성격이 다르다

| 부르는 쪽 | 시점 | 실패했을 때 다음 기회 |
|---|---|---|
| `PregameCollectScheduler` (정오 cron + 부팅 보충) | 매일 12시 | **있다** — 시작 6시간 전까지 후보로 남는다 |
| `EventCreationWorker.createOne` | 시작 6시간 전 | **없다** — 이벤트가 생기면 두 워커 모두 그 경기를 다시 보지 않는다 |

-547 이 이미 정리해 둔 그림이고(워커 클래스 주석), 이번 티켓의 **열린 질문 ①이 여기서 나온다.**

## 3. 무엇을 할 것인가 — 파일 단위

### 3-1. `be/src/modules/kbo-games/pregame-collect.worker.ts` — 본체

1. 파일 최상단에 판정 헬퍼 하나를 더한다.

   ```ts
   /**
    * 최근 전적을 양 팀 다 못 가져왔는가 (S15P21A503-549).
    *
    * `headToHead` 는 보지 않는다 — 그 `null` 은 `/teamrank` 안에 맞대결 기록이 없다는
    * **사실**이라 다음 회차에도 같다. 재시도로 달라질 수 있는 칸만 저장을 미룰 이유가 된다.
    */
   function hasNoRecentForm(brief: PregameBrief): boolean {
     return brief.away.recentForm === null && brief.home.recentForm === null;
   }
   ```

   - **`recentForm` 두 칸만 본다.** 근거는 §1 의 출처 표 — `null` 이 곧 실패인 칸이 이것뿐이다.
   - **티켓 완료 기준(*"전적 두 칸이 양 팀 다 `null`"*)을 어기지 않는다.** 네 칸이 다 `null` 인
     경우는 `recentForm` 두 칸도 `null` 이라 이 규칙에도 걸린다. 조건이 **더 넓어질 뿐**
     좁아지지 않는다. 실제로 동작이 갈리는 경우는 하나 — `recentForm` 둘 다 실패인데
     `headToHead` 는 찬 응답. 시즌 중 `/recent-games` 가 죽으면 **이게 기본 모양**이고,
     티켓 문구 그대로 네 칸 AND 로 막으면 **정작 그 경우를 못 막는다.**
   - **원정만 비고 홈은 찬 응답은 저장한다.** 티켓의 *"양 팀 다"* 다. 팀마다 호출이 따로라
     한쪽만 실패할 수 있는데, 버리면 멀쩡한 나머지까지 잃는다.
   - `starterAnalysis` 등 -597 의 네 칸은 **판정에 넣지 않는다.** §5 에 이유를 적었다.

2. `collectOne` 안, `retryAiCall` 과 `aiContent.create` **사이**에 판정을 넣는다.
   비었으면 `warn` 한 줄 남기고 `'empty'` 를 돌려준다. INSERT 를 타지 않는다.

   **단, 마지막 기회에서는 막지 않는다** (§6 ① = B). 시그니처에 선택 인자를 하나 더한다.

   ```ts
   async collectOne(
     game: { … },
     opts: { storeEmpty?: boolean } = {},
   ): Promise<'stored' | 'skipped' | 'empty' | 'failed'>
   ```

   `storeEmpty` 가 참이면 판정을 건너뛴다 — `warn` 은 그대로 남기고 저장은 한다.
   바꾸는 호출은 `EventCreationWorker.createOne` 하나다 (`event-creation.worker.ts:202`
   → `collectOne(game, { storeEmpty: true })`). 기본값을 "막는다" 로 두는 것은 예외인
   쪽이 한 자리뿐이고, 그 예외를 **부르는 쪽이 눈에 보이게 적게** 하려는 것이다.

3. 반환 타입에 `'empty'` 를 더한다 — `'stored' | 'skipped' | 'empty' | 'failed'`.
   `'failed'` 로 뭉치지 않는다. **호출은 성공했다**(200 을 받았다). 뭉치면 로그의
   `failed=` 가 "AI 가 불통이었다" 와 "AI 는 답했는데 전적이 없더라" 를 같은 숫자로 덮어,
   정오에 무슨 일이 있었는지 로그만 보고는 못 가른다.

### 3-2. 같은 파일 — 회차 결과에 칸 하나

```ts
export interface PregameCollectResult {
  collected: number;
  failed: number;
  /** 전적이 비어 저장하지 않은 경기 수 (S15P21A503-549) */
  empty: number;
}
```

`runOnce` 의 루프에서 센다.

### 3-3. `pregame-collect.scheduler.ts` — 로그 조건과 문구

```ts
if (result.collected > 0 || result.failed > 0 || result.empty > 0) {
  this.logger.log(
    `경기 사전 정보 수집 — collected=${result.collected} failed=${result.failed} empty=${result.empty}`,
  );
}
```

**이 한 줄이 없으면 완료 기준의 "로그를 남기며" 가 반만 지켜진다.** 지금 조건은
`collected>0 || failed>0` 이라, 그날 경기가 전부 빈 응답이면 스케줄러는 **아무 말도 없이**
끝난다 (워커의 `warn` 은 남지만, 회차 요약 줄은 사라진다).

### 3-4. `be/src/clients/ai/adapters/fallback-ai.adapter.ts` — 전적 두 칸을 채운다

**열린 질문 ②와 한 몸이다.** `.env.example` 기본값이 `AI_ADAPTER=fallback` 이고 이 어댑터는
지금 **모든 칸을 `null` 로 준다.** 3-1 을 넣는 순간 로컬에서는 사전 정보가 **한 줄도 안 생긴다**
— 이 어댑터가 존재하는 이유("여기서 던지면 `ai_contents` 에 아무것도 생기지 않아, 그것을 읽는
-182 를 붙여 볼 수 없다", 어댑터 클래스 주석)가 그대로 깨진다. `ai_contents` 를 채우는 시드도
없어서 다른 경로가 없다.

그래서 `emptyTeamBrief` 의 전적 두 칸에만 값을 준다:

```ts
recentForm: '최근 5경기 3승 2패',
headToHead: '4승 0무 2패',
```

판정이 보는 것은 `recentForm` 하나뿐이라 그 칸만 채워도 로컬 저장은 뚫린다. `headToHead` 를
같이 채우는 것은 **화면의 "상대 전적" 을 로컬에서 눈으로 보기 위해서**다 — 한 칸만 원하면
말해 달라, -522 를 덜 되돌리는 쪽이다.

`rank` · `wins` · `keyPlayers` 등 나머지 칸은 **`null` 그대로 둔다** — -522 가 "로컬에서도
`null` 분기를 밟게 한다" 며 고른 값이고, 그 목적은 이 칸들만으로도 달성된다.

> ✅ -522 의 명시적 결정을 한 군데 되돌리는 것이라 물었고, **A 로 정했다** (§6 ②).

### 3-5. 테스트

| 스펙 | 케이스 | 무엇을 지키는가 |
|---|---|---|
| `pregame-collect.worker.spec.ts` | 양 팀 `recentForm` 이 `null` 이면 `create` 를 안 부르고 `empty` 로 센다 | 이 티켓의 본체 |
| 〃 | **`recentForm` 둘 다 `null` + `headToHead` 는 찬 응답도 막는다** | §3-1. 티켓 문구대로 네 칸 AND 면 통과해 버리는 자리다 |
| 〃 | 원정 `recentForm` 만 있으면 저장한다 | 과잉 차단 방지 |
| 〃 | `headToHead` 만 `null` 인 응답은 저장한다 | `headToHead` 가 판정에 없다는 것을 고정 |
| 〃 | 빈 응답을 **재시도하지 않는다** (AI 호출 1회) | §4 의 판단을 고정 |
| `event-creation.worker.spec.ts` | 생성 워커가 `collectOne` 을 `{ storeEmpty: true }` 로 부른다 | §6 ① = B. **이 스펙이 없으면 인자가 조용히 빠져도 아무도 모른다** |
| `be/test/pregame-collect.integration-spec.ts` | 빈 응답 회차 뒤 두 번째 `runOnce` 가 **그 경기를 다시 후보로 집는다** | 완료 기준의 "다음 실행이 다시 집는다" — **DB 가 있어야만 보인다** |
| `fallback-ai.adapter.spec.ts` | 전적 두 칸 기대값 수정 | 3-4 (§6 ② = A) |

유닛/통합 분담은 기존 파일 주석의 기준(조회 조건·호출 여부 = 유닛, 실제 행 = 통합)을 그대로
따른다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 빈 응답을 저장하지 않는다 | `pnpm --filter be exec jest src/modules/kbo-games/pregame-collect.worker.spec.ts` |
| 다음 실행이 다시 집는다 | 실 DB 통합 스펙 (`db-test` 5443 기동 후 `pnpm --filter be exec jest --config test/jest-e2e.json pregame-collect`) |
| 폴백 어댑터 모양 | `pnpm --filter be exec jest src/clients/ai` |
| 회귀 | `pnpm --filter be exec jest src/modules/kbo-games` (생성 워커 스펙 포함) |
| MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

실 DB 가 없으면 통합 스펙은 돌지 않는다. 그때는 결과 문서에 **못 돌렸다고 적는다.**

## 5. 하지 않을 것

- **빈 응답을 `retryAiCall` 안으로 넣어 같은 회차에서 다시 부르지 않는다.** 원인이
  스크래퍼의 20초 타임아웃이라 몇 초 뒤 다시 불러도 같은 답일 가능성이 높은데, 비용은
  `AI_PREGAME_TIMEOUT_MS`(140초) × 재시도 횟수다. 다음 회차(정오 → 시작 6시간 전)로 미루는
  것이 티켓이 고른 방식이다.
- **이미 저장된 빈 행을 마이그레이션하지 않는다.** -522 가 같은 판단을 했다. 필요하면 별도
  티켓이다.
- **후보 조건 · `UNIQUE(type, eventKey, gameKey)` · `generatedAt` 을 건드리지 않는다.**
  티켓이 명시적으로 뺀 범위다.
- **`newsSummary` 를 판정에 넣지 않는다.** 그 칸은 값이 없어도 `null` 이 아니라
  `"관련 뉴스 없음"` 문자열이라(-518) `null` 판정이 통하지 않는다.
- **`headToHead` 를 판정에 넣지 않는다.** §1 · §3-1 참고. 그 `null` 은 사실이라 재시도로
  달라지지 않는다.
- **`/pregame-preview` 네 칸(라인업 · 키플레이어 · 팀 전력비교 · 선발 분석)을 판정에 넣지
  않는다.** 내용량은 이쪽이 더 크지만, BE 에서 **실패와 정상적인 값 없음을 구분할 수 없다**
  (오늘 경기 미발견 · 선발 미발표가 크롤링 실패와 같은 `null` 로 온다). 넣으면 멀쩡한 경우까지
  저장이 막힌다. 놓친 게 아니라 **못 고치는 것**이다.
- **`teamRecord.recentForm` 폴백을 쓰지 않는다.** AI 는 `/pregame-preview` 안에도 최근 5경기
  성적을 담아 주는데, BE 어댑터가 중복이라며 zod 스키마에서 버린다
  (`http-ai.adapter.ts:62`). `/recent-games` 만 죽은 회차라면 **거기에 값이 있어** 재시도
  없이 메울 수 있다. 다만 포맷이 다르고(`"최근 5경기 3승 2패"` ↔ 게임센터 셀 원문) 포트·어댑터
  계약을 건드려야 해서 이 티켓 범위가 아니다. **별도 티켓 후보.**
- **`AI_PREGAME_TIMEOUT_MS` · 스크래퍼 쪽 타임아웃을 손대지 않는다.** -605 가 이미 본
  자리고, 그건 AI 파트 영역이다.
- **FE · `docs/ai_api_contract.md` 를 건드리지 않는다.** 응답 **모양**은 그대로고 "값이
  있을 확률" 만 바뀐다.

## 6. 열린 질문 — 둘 다 답을 받았다 (2026-09-17)

### ① 이벤트 생성 시점(마지막 기회)에서도 저장을 막을 것인가 — **B 로 결정**

최근 전적이 비어도 **나머지는 대개 차 있다** (순위 · 상대 전적 · 뉴스 요약 · 라인업 ·
키플레이어 · 선발 분석). 정오 잡에서 버리는 건 값이 없다 — 6시간 뒤에 다시 부르니까. 그런데 **시작 6시간
전 호출에서 버리면 그 경기는 사전 정보가 통째로 0 이 된다.** 다시 올 사람이 없다.

| | A. 두 경로 다 막는다 | B. 정오 잡에서만 막는다 |
|---|---|---|
| 티켓 완료 기준 | 문자 그대로 | 정오 경로에서 충족. 마지막 기회는 예외 |
| 최악의 결과 | 사전 정보 **0** (순위·뉴스·선발까지 잃는다) | 전적만 빈 줄 (화면에 "-" 두 칸) |
| 코드 | 판정 한 자리 | `collectOne(game, { storeEmpty: true })` 인자 하나 + 생성 워커 한 줄 |
| 읽는 사람 | 규칙이 하나 | "경로마다 다르다" 를 알아야 한다 |

**B 로 정했다.** 목적은 "빈 줄을 굳히지 않기" 이지 "빈 줄을 없애기" 가 아니고, 다시 올
기회가 없는 자리에서는 전자가 성립하지 않는다 — 거기서 막는 건 그냥 정보를 버리는 것이다.
(-547 은 *"경로별로 정책을 나누면 정작 마지막 기회에서 재시도를 빼는 셈"* 이라며 분기를
거부했는데, 그건 마지막 기회를 **약하게** 만드는 분기였다. 이번 분기는 반대 방향이라 그
논거가 그대로 오지 않는다.)

마지막 기회에서는 `recentForm` 이 양 팀 다 비어도 저장한다 (`storeEmpty: true`, §3-1).
**받아들이는 것** — "최근 전적만 빈 줄" 은 이 티켓 뒤에도 DB 에 남을 수 있다. 그날 정오 잡이
못 돌았고 시작 6시간 전 호출에서 처음이자 마지막으로 `/recent-games` 가 죽은 경기가 그렇다.
화면의 "최근 5경기" 는 비지만 순위·상대 전적·뉴스·선발은 찬다. 생성 워커 주석이 이미 같은 값을 적어 두고 있다 —
*"정보가 비는 것보다 베팅 자체가 안 열리는 쪽이 나쁘고"*.

### ② 폴백 어댑터(§3-4)를 고칠 것인가 — **A 로 결정**

| | A. 고친다 (전적 두 칸에 값) | B. 그대로 둔다 |
|---|---|---|
| 로컬(`AI_ADAPTER=fallback`) | 사전 정보가 지금처럼 쌓인다 | **한 줄도 안 쌓인다.** -182 · 이벤트 상세를 로컬에서 못 본다 |
| -522 의 결정 | 전적 두 칸만 되돌린다 (나머지 `null` 유지) | 유지 |
| 시연 | 영향 없음 | `AI_ADAPTER=http` + `ai` 컨테이너가 필수가 된다 |

**결정: A.** 폴백 어댑터의 전적 두 칸에 값을 넣는다. 그 어댑터의 존재 이유가 "AI 없이도 뒤를
붙여 볼 수 있게" 인데 B 는 그걸 정면으로 깬다. -522 가 전적 칸을 `null` 로 둔 목적(로컬에서
`null` 분기 밟기)은 남은 여덟 칸으로도 달성된다. **되돌리는 범위는 전적 두 칸뿐이고, 나머지
칸은 `null` 그대로 둔다.**

---

## 7. 착수 순서

1. `hasNoRecentForm` + `collectOne` 판정 + `'empty'` (3-1, 3-2)
2. 생성 워커 호출에 `{ storeEmpty: true }` (3-1, §6 ①)
3. 스케줄러 로그 (3-3)
4. 폴백 어댑터 전적 두 칸 (3-4, §6 ②)
5. 스펙 (3-5)
6. `pnpm lint` · `pnpm typecheck` 각 1회 → 결과 문서 → 커밋 허락 요청
