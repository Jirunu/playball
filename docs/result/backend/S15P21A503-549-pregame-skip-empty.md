# S15P21A503-549 결과 — 최근 전적을 양 팀 다 못 가져오면 저장하지 않는다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-549](https://ssafy.atlassian.net/browse/S15P21A503-549) `[BE] 사전 정보가 비어 있으면 저장하지 않는다` |
| 브랜치 | `bugfix/S15P21A503-549-pregame-skip-empty` (`develop` `743d6ce8` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-549-pregame-skip-empty.md`](../../plan/backend/S15P21A503-549-pregame-skip-empty.md) |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) `[DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다` |
| 결과 | 정오 수집에서 양 팀 `recentForm` 이 비면 저장을 미루고 다음 회차가 다시 집는다. 마지막 기회(이벤트 생성)에서는 그대로 저장한다 |

> **작업 중 티켓 설명을 고쳤다.** 원래 설명은 *"`/recent-games` 가 타임아웃에 걸리면
> `recentForm` · `headToHead` 만 `null` 인 응답이 온다"* 였는데 **사실이 아니다**(§0-3).
> 판정 범위가 거기서 갈리므로 티켓 본문과 완료 기준을 함께 갱신했다.

---

## 0. 개념 정리

이 문서에 계속 나오는 말부터 잡는다.

### 0-1. 사전 정보 (`PRE_INFO`)

경기 시작 전에 AI 서버에서 받아 두는 정보다. 순위 · 최근 전적 · 상대 전적 · 뉴스 요약 ·
라인업 · 선발투수 분석 등 **팀당 14칸 × 양 팀**이고, 경기 상세 화면이 이것을 읽는다.

**경기당 한 줄이 한 번 쓰이고 끝난다.** `ai_contents` 테이블에
`UNIQUE(type, eventKey, gameKey)` 가 걸려 있고, 이미 한 줄이 있는 경기는 수집 후보에서
빠진다. 그래서 **빈 값으로 저장하면 그 경기는 영영 그 상태로 남는다.** 이 티켓의 출발점이다.

### 0-2. 수집하는 경로가 둘이다

| 부르는 쪽 | 시점 | 실패했을 때 다음 기회 |
|---|---|---|
| `PregameCollectScheduler` (정오 cron) | 매일 KST 12시 | **있다** — 시작 6시간 전까지 후보로 남는다 |
| `EventCreationWorker` | 경기 시작 6시간 전 | **없다** — 이벤트가 생기면 두 워커 모두 이 경기를 다시 보지 않는다 |

둘 다 같은 함수 `PregameCollectWorker.collectOne` 을 부른다.

### 0-3. `recentForm` 과 `headToHead` 는 출처가 다르다 — 이 티켓의 핵심

이름이 둘 다 "전적" 이라 한 묶음처럼 보이지만, AI 서버(`routers/pregame.py`) 안에서
**서로 다른 호출이 채운다.**

| 칸 | 어디서 오나 | `null` 이 뜻하는 것 |
|---|---|---|
| `recentForm`<br>("최근 5경기 3승 2패") | `kbo-scraper /recent-games` — **팀마다 따로** 호출, 20초 타임아웃, 실패하면 `None` 폴백 | **못 가져왔다.** 일시적 실패라 다시 부르면 값이 올 수 있다 |
| `headToHead`<br>("4승 0무 2패") | `kbo-scraper /teamrank` 응답 안에서 그 맞대결만 꺼냄 | **기록이 없다.** 사실이라 다시 불러도 `null` 이다 |

`/teamrank` 가 죽으면 AI 는 **502** 를 낸다 — 200 을 받았다는 것은 그 데이터가 살아
있었다는 뜻이다. 그래서 실제로 일어나는 실패 모양은 이렇다.

```
/recent-games 만 타임아웃
  → recentForm = null, null
  → headToHead 는 "4승 0무 2패"  ← 멀쩡하다
  → 나머지 열두 칸도 전부 찬 채로 200
```

**티켓 문구대로 "전적 두 칸이 양 팀 다 `null`"(= 네 칸 AND)로 막으면 이 응답은 통과한다.**
가장 흔한 실패 모양인데 정작 못 막는다. 그래서 판정을 `recentForm` 두 칸으로 좁혔다.
티켓 완료 기준의 **상위집합**이라 기준을 어기지 않는다 — 네 칸이 다 `null` 이면
`recentForm` 두 칸도 `null` 이므로 이 규칙에도 걸린다.

---

## 1. 구조 — 무엇이 어디에 생겼나

```
be/src/
├── clients/ai/adapters/
│   └── fallback-ai.adapter.ts        전적 두 칸에 값을 준다 (로컬에서 저장이 막히지 않게)
└── modules/kbo-games/
    ├── pregame-collect.worker.ts     ★ hasNoRecentForm 판정 · 'empty' 결과 · storeEmpty 인자
    ├── pregame-collect.scheduler.ts  회차 로그에 empty= 추가
    └── event-creation.worker.ts      collectOne(game, { storeEmpty: true })
```

흐름은 이렇게 바뀌었다.

```
collectOne(game, opts)
  │
  ├─ retryAiCall(fetchPregameBrief)      ← 예외는 여기서 잡혀 'failed'
  │
  ├─ ★ hasNoRecentForm(brief) ?          ← 새로 생긴 자리. 200 으로 온 빈 값은
  │     │                                   예외 그물에 안 걸리므로 따로 본다
  │     ├─ opts.storeEmpty 아님 → warn 남기고 return 'empty'   (INSERT 안 함)
  │     └─ opts.storeEmpty 임   → warn 남기고 계속             (마지막 기회)
  │
  └─ aiContent.create(...)  → 'stored'
```

반환값이 넷이 됐다.

| 반환 | 뜻 | 회차 집계 |
|---|---|---|
| `stored` | 저장함 | `collected` |
| `skipped` | 사이에 낀 실행이 이미 넣음 | (세지 않음) |
| **`empty`** | **최근 전적이 비어 저장하지 않음** | **`empty`** |
| `failed` | AI 호출이 끝내 실패 | `failed` |

`empty` 를 `failed` 로 뭉치지 않은 이유 — **호출은 성공했다(200 을 받았다).** 뭉치면 로그의
`failed=` 가 "AI 가 불통이었다" 와 "AI 는 답했는데 최근 전적이 없더라" 를 같은 숫자로 덮어,
정오에 무슨 일이 있었는지 로그만 보고 가를 수 없다.

---

## 2. 코드 — 파일별로

### 2-1. `pregame-collect.worker.ts` — 판정 본체

파일 최상단에 헬퍼를 하나 더했다.

```ts
function hasNoRecentForm(brief: PregameBrief): boolean {
  return brief.away.recentForm === null && brief.home.recentForm === null;
}
```

주석에 **보지 않는 칸과 그 이유**를 남겼다. 나중에 "전적인데 왜 `headToHead` 는 빠졌지"
로 되돌리는 것을 막는 자리다.

- `headToHead` — §0-3. 그 `null` 은 사실이라 재시도로 달라지지 않는다.
- -597 의 네 칸(라인업 · 키플레이어 · 팀 전력비교 · 선발 분석) — 크롤링 실패와
  "오늘 경기 미발견 · 선발 미발표" 가 **같은 `null` 로 와서 구분되지 않는다.** 넣으면
  멀쩡한 경우까지 저장이 막힌다.
- **한 팀만 비면 저장한다** — 팀마다 호출이 따로라 한쪽만 실패할 수 있고, 버리면 멀쩡한
  나머지 열세 칸까지 잃는다.

`collectOne` 은 선택 인자를 받게 됐다.

```ts
async collectOne(
  game: { id: bigint; awayTeam: string; homeTeam: string },
  opts: { storeEmpty?: boolean } = {},
): Promise<'stored' | 'skipped' | 'empty' | 'failed'>
```

기본값을 "막는다" 로 둔 것은 예외인 자리가 하나뿐이라, 그 예외를 **부르는 쪽이 눈에 보이게
적게** 하려는 것이다.

### 2-2. `event-creation.worker.ts` — 마지막 기회는 막지 않는다

```ts
await this.pregame.collectOne(game, { storeEmpty: true });
```

여기에는 "다음 회차" 가 없다(§0-2). 최근 전적 두 칸을 아끼려고 저장을 막으면 그 경기는
**순위 · 상대 전적 · 뉴스 · 선발까지 통째로 0** 이 된다. 이 워커에 원래 있던 주석
*"정보가 비는 것보다 베팅 자체가 안 열리는 쪽이 나쁘다"* 와 같은 판단이다.

### 2-3. `pregame-collect.scheduler.ts` — 회차 로그

```ts
if (result.collected > 0 || result.failed > 0 || result.empty > 0) {
```

`empty` 를 조건에 넣지 않으면 **그날 경기가 전부 빈 응답인 회차에 스케줄러가 아무 말 없이
끝난다.** 워커의 `warn` 은 남지만 회차 요약 줄이 사라져, 완료 기준의 "로그를 남기며" 가
반만 지켜진다.

### 2-4. `fallback-ai.adapter.ts` — 로컬에서 저장이 막히지 않게

`AI_ADAPTER=fallback`(`.env.example` 기본값)은 AI 서버 없이 로컬을 띄우기 위한 어댑터인데,
**모든 칸을 `null`** 로 준다. 판정을 넣는 순간 로컬에서는 `ai_contents` 가 **한 줄도 안 쌓이고**,
이 어댑터의 존재 이유(AI 없이도 그것을 읽는 -182 를 붙여 본다)가 그대로 깨진다.

그래서 전적 두 칸에만 값을 줬다.

```ts
recentForm: '최근 5경기 3승 2패',
headToHead: '4승 0무 2패',
```

`recentForm` 만으로도 저장은 뚫리지만, 화면의 "상대 전적" 을 로컬에서 눈으로 보려고
`headToHead` 도 같이 채웠다. **나머지 여덟 칸은 `null` 그대로**라, -522 가 노린
"로컬에서도 `null` 분기를 밟는다" 는 유지된다.

---

## 3. 검증 결과

| 단계 | 명령 | 결과 |
|---|---|---|
| 유닛 — 판정·저장·재시도 | `pnpm --filter be exec jest src/modules/kbo-games src/clients/ai` | ✅ 8 suites / **137 tests** 통과 |
| 통합 — 실 DB | `pnpm --filter be exec jest --config test/jest-e2e.json pregame-collect` | ✅ **6 tests** 통과 (`infra-db-test-1`, 5443 기동 상태) |
| 린트 | `pnpm lint` | ✅ 통과 (1회) |
| 타입체크 | `pnpm typecheck` | ✅ 통과 (1회) |

### 새로 넣은 스펙

`pregame-collect.worker.spec.ts` — `describe('최근 전적이 빈 응답 (S15P21A503-549)')`

| 케이스 | 무엇을 지키는가 |
|---|---|
| 양 팀 `recentForm` 이 비면 — `headToHead` 가 차 있어도 — 저장하지 않고 `empty` 로 센다 | **판정 범위를 고정한다.** 네 칸 AND 로 되돌리면 이 테스트가 바로 깨진다 |
| 원정 `recentForm` 만 비면 저장한다 | 과잉 차단 방지 |
| `headToHead` 만 양 팀 다 비면 저장한다 | `headToHead` 가 판정에 없다는 것을 고정 |
| 빈 응답을 재시도하지 않는다 (AI 호출 1회) | 비용 판단을 고정 |
| `storeEmpty` 면 비어도 저장한다 | 마지막 기회 예외 |

`event-creation.worker.spec.ts` — `collectOne` 이 `{ storeEmpty: true }` 로 불리는지 본다.
**인자가 조용히 빠지면 여기가 유일하게 잡는 자리다.**

`pregame-collect.integration-spec.ts` — 빈 회차 뒤 두 번째 `runOnce` 가 그 경기를 다시 집는지.
**DB 가 있어야만 보인다** — 유닛 스펙은 `create` 를 안 부르는 것까지만 보고, 행이 없어서
후보 조건(`aiContents: { none: PRE_INFO }`)이 그 경기를 다시 집는다는 것은 실제 행을 세야
확인된다.

기존 스펙 중 `runOnce` 결과를 `toEqual` 로 보던 14곳은 `empty: 0` 을 더해 갱신했다
(칸이 늘어 정확 비교가 깨진 것으로, 동작 변경이 아니다).

---

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 완료 기준 중 못 채운 것 — 없다

정오 수집에서 양 팀 `recentForm` 이 비면 저장하지 않고(`empty`), `warn` 과 회차 요약 로그를
남기며, 다음 실행이 그 경기를 다시 후보로 집는다. 통합 스펙이 실제 행으로 확인했다.

### 4-2. "최근 전적만 빈 줄" 은 여전히 생길 수 있다

의도한 결과다. 정오 잡이 못 돌았고 **시작 6시간 전 호출에서 처음이자 마지막으로**
`/recent-games` 가 죽은 경기는 그대로 저장된다(§2-2). 화면의 "최근 5경기" 는 비지만
순위 · 상대 전적 · 뉴스 · 선발은 찬다.

### 4-3. `/pregame-preview` 네 칸은 같은 보호를 못 받는다

라인업 · 키플레이어 · 팀 전력비교 · 선발 분석은 크롤링이 실패해도 빈 채로 저장된다.
**놓친 게 아니라 못 고치는 것이다** — BE 에서 실패와 정상적인 값 없음이 구분되지 않는다
(§2-1). 구분할 신호가 생기면(예: AI 가 실패를 별도 칸으로 알려주면) 그때 같은 판정을 넣을
수 있다.

### 4-4. 쓰지 않은 폴백 출처 — 별도 티켓 후보

AI 는 `/pregame-preview` 응답 안에도 최근 5경기 성적을 담아 준다(`teamRecord.recentForm`).
BE 어댑터가 중복이라며 zod 스키마에서 버리는데(`http-ai.adapter.ts:62`), 출처가 갈린다는 걸
모르고 내린 판단으로 보인다. **`/recent-games` 만 죽은 회차라면 거기에 값이 있어** 재시도
없이 메울 수 있다.

이 티켓에서 하지 않은 이유 — 포맷이 다르고(`"최근 5경기 3승 2패"` ↔ 게임센터 셀 원문)
포트·어댑터 계약을 건드려야 한다. 넣는다면 549 를 대체하는 게 아니라 **보완**이다
(`/pregame-preview` 도 같이 죽는 회차가 있으므로 판정은 남아야 한다).

### 4-5. 이미 저장된 빈 행은 손대지 않았다

-522 가 같은 판단을 했다. 필요하면 별도 티켓이다.
