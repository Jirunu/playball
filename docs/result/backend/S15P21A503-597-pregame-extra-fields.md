# S15P21A503-597 결과 — AI 사전 요약의 라인업·키플레이어·전력분석 필드 반영

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-597](https://ssafy.atlassian.net/browse/S15P21A503-597) [BE] AI 사전 요약 응답에 추가된 라인업·키플레이어·전력분석 필드 반영 검토 |
| 브랜치 | `feature/S15P21A503-597-pregame-extra-fields` (base `develop` = `c4f494b`) |
| 계획서 | [`docs/plan/backend/S15P21A503-597-pregame-extra-fields.md`](../../plan/backend/S15P21A503-597-pregame-extra-fields.md) |
| 담당 · SP | 조은진 · 3 |

**한 줄 결과** — AI 가 이미 보내고 있으나 BE 가 조용히 버리던 여덟 칸을 받아 `ai_contents` 에 저장하고 `pregame-brief` 응답에 실었다. 그중 **세 칸은 중복이라 일부러 버렸고**, 키플레이어는 양 팀 균형이 깨지면 양쪽 다 `null` 로 눕힌다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것

| 말 | 뜻 |
|---|---|
| **사전 정보** | 경기 전 양 팀 정보. AI 의 `GET /api/pregame` 이 만들고, BE 의 정오 수집 잡이 받아 `ai_contents` 에 한 줄로 저장한다 |
| **`ai_contents`** | AI 산출물을 담는 테이블. 내용은 `content` **한 칸(`TEXT`)에 JSON 문자열**로 들어간다 — 칸별 컬럼이 없다 |
| **경기당 한 번** | `UNIQUE(type, eventKey, gameKey)` + 수집 잡의 "이미 있으면 건너뛴다" 때문에 **한 경기의 사전 정보는 한 번 쓰이고 끝난다.** 덮어쓰기도 마이그레이션도 없다 |
| **어댑터** | `HttpAiAdapter`. AI 의 snake_case 응답을 도메인 모양(camelCase · 원정/홈)으로 바꾸는 유일한 자리 |
| **a/b ↔ 원정/홈** | AI 는 `team_a`/`team_b` 로 주고받는다. BE 가 보낼 때 `awayTeam → team_a` 로 맞추고 받을 때 되돌린다 |

**왜 이 티켓이 필요했나** — [S15P21A503-595](https://ssafy.atlassian.net/browse/S15P21A503-595)(AI, 완료)가 `/api/pregame` 에 여덟 칸을 더했는데, BE 의 zod 스키마가 **모르는 키를 경고 없이 잘라내고 있었다.** "아직 결정 안 함" 이 아니라 이미 버리는 상태였고 아무도 몰랐다.

## 1. 구조 — 무엇이 어디에 생겼나

### 1-1. 값이 흐르는 길

```
AI /api/pregame              여덟 칸(snake_case)
   ↓
HttpAiAdapter                ① zod 로 검증 → ② 세 칸 버림 → ③ 키플레이어 균형 보정 → ④ camelCase·원정/홈
   ↓
AiPort.PregameBrief          팀 객체 안에 네 칸이 생겼다
   ↓
PregameCollectWorker         JSON.stringify → ai_contents.content   (경기당 한 번)
   ↓
BettingEventAiService        저장된 JSON 을 다시 검증 — 🔴 옛 줄에는 네 칸이 없다
   ↓
PregameBriefDto              Swagger 필드 표
```

**AI 가 여덟 칸인데 BE 가 네 칸인 이유**는 a/b 가 원정/홈으로 접히기 때문이다 — `recent_lineup_a`·`recent_lineup_b` 가 `away.recentLineup`·`home.recentLineup` 이 된다.

### 1-2. 새로 생긴 타입

| 타입 | 담는 것 |
|---|---|
| `LineupEntry` | 타순 한 줄 — `order` · `position` · `player` · `war` |
| `KeyPlayer` | 키플레이어 한 명 — `category` · `rank` · `player` · `value` · `detail` |
| `TeamRecord` | 팀 전력비교 — `era` · `avg` · `avgRunsScored` · `avgRunsAllowed` |
| `PitcherRecord` · `PitchKind` · `StarterAnalysis` | 선발투수 기록과 구종 목록 |

`PregameTeamBrief` 에 붙은 칸은 넷이다 — `recentLineup` · `keyPlayers` · `teamRecord` · `starterAnalysis`. **전부 `| null`** 이고, DTO 에도 같은 이름으로 그대로 나간다.

### 1-3. 바뀐 파일

| 파일 | 한 일 |
|---|---|
| `be/src/clients/ai/ai.port.ts` | 타입 여섯 개 추가 · `PregameTeamBrief` 에 네 칸 |
| `be/src/clients/ai/adapters/http-ai.adapter.ts` | zod 스키마 · a/b→원정/홈 매핑 · **판단 세 가지**(§2-2) |
| `be/src/clients/ai/adapters/fallback-ai.adapter.ts` | `emptyTeamBrief` 에 네 칸 `null` |
| `be/src/modules/betting-events/betting-event-ai.service.ts` | 저장 스키마에 네 칸 **`.nullish()`** (§2-3) |
| `be/src/modules/betting-events/dto/pregame-brief.response.dto.ts` | DTO 클래스 여섯 개 · 팀 DTO 에 네 칸 |
| `docs/ai_api_contract.md` | §2-1 필드 표·주의 넷 · §4-1 대응표(버린 세 칸 포함) |
| 스펙 5개 | 아래 §3 |

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. 받는 쪽은 관대하게 (`.nullish()`)

```ts
recent_lineup_a: z.array(lineupEntrySchema).nullish(),
```

전적 네 칸은 `.nullable()` 인데 이 여덟 칸만 `.nullish()` 다. **키가 통째로 없는 응답이 실제로 도는 경로가 둘 남아 있어서**다 — 배포 healthcheck 실패 시 롤백되는 옛 이미지와, 옛 로컬 `ai` 컨테이너. `.nullable()` 로 막으면 **라인업 키 하나 때문에 그 경기의 사전 정보가 통째로 버려지고**, 수집은 경기당 한 번뿐이라 다시 채울 기회가 없다. `stadium`([-555](https://ssafy.atlassian.net/browse/S15P21A503-555))과 같은 판단이다.

### 2-2. 어댑터가 그대로 통과시키지 않는 세 곳

**① 팀명·시즌성적·최근5경기를 버린다.** 셋 다 같은 응답에 이미 같은 사실이 있다.

| 버린 칸 | 겹치는 곳 |
|---|---|
| `team` | `away.team` — 이쪽은 팀 카드 HTML 정규식 결과라 신뢰도가 낮다 |
| `season_record` | `wins`/`losses`/`draws` — `"53승 69패 2무"` 가 그 셋이다 |
| `recent_form` | `recentForm` — 같은 최근 5경기다 |

**버리는 코드를 따로 쓰지 않았다.** zod 가 스키마에 없는 키를 잘라내므로 `teamRecordSchema` 에 네 칸만 적는 것이 곧 버리는 것이다.

> 📝 `recent_form` 은 **알고도 버렸다.** 포맷이 `"승패패승패"`(순서)라 `recentForm`(`"최근 5경기 3승 2패"`, 집계)에 없는 정보 — 연승·연패 — 가 하나 있다. 그래도 뺀 이유는 ① 한 화면에 최근 5경기를 두 줄 그릴 이유가 없고 ② **어느 쪽이 최신인지가 어디에도 적혀 있지 않아** 실으면 FE 가 읽는 방향을 추측하게 되기 때문이다. 화면이 연승·연패를 원하면 그때 칸 하나를 더하면 된다.

**② 키플레이어는 양 팀 개수가 어긋나면 양쪽 다 `null`.**

```ts
function toBalancedKeyPlayers(a, b): [KeyPlayer[] | null, KeyPlayer[] | null] {
  if (!a || !b || a.length !== b.length) return [null, null];
  return [a.map(toKeyPlayer), b.map(toKeyPlayer)];
}
```

스크래퍼(`_parse_key_players`)가 한 행에서 원정·홈 셀을 따로 처리하고 **파싱 실패한 쪽만 건너뛴다** — 원정 9명 / 홈 8명이 정상 200 으로 나올 수 있다. 그대로 흘리면 한 팀 선수만 더 보여서 `ai/CLAUDE.md` 의 *"양 팀에 동일한 카테고리로 균형 있게"* 를 화면이 어긴다. FE `pregameRows.ts` 가 구조로 막아 둔 방어는 기존 6개 범주에만 걸려 있어 여기까지 닿지 않는다.

**라인업에는 같은 검사를 걸지 않았다.** 개수가 "크롤링된 만큼" 이라 차이가 정상이고, 타순은 고른 선수가 아니라 위치 목록이라 한 칸 빠진 것이 한 팀에 유리한 서술이 되지 않는다.

**③ `pitches: []` 를 `null` 로 바꾸지 않는다.** 구종 조회만 실패하면 투수 기록은 찬 채로 배열만 빈다. "구종 정보 없음" 과 "선발투수 정보 자체가 없음" 은 화면이 접을 범위가 다르다.

### 2-3. 🔴 읽는 쪽이 더 관대해야 했다 — 옛 줄 문제

`BettingEventAiService` 는 저장된 JSON 을 다시 zod 로 검증하고, **어긋나면 404 가 아니라 던져서 500** 을 낸다(우리 버그를 "준비 안 됨" 으로 위장하지 않으려는 기존 설계).

여기에 네 칸을 필수로 더했다면 **이 배포 이전에 수집된 모든 경기의 사전 정보가 그 순간 500 이 됐다.** 그 줄들에는 새 키가 없고, 경기당 한 번 규칙 때문에 채워질 일도 없다. 서비스 주석이 이미 예고해 둔 함정이다 — *"앞으로 필드가 늘면 옛 줄에는 그 키가 없다."*

```ts
recentLineup: z.array(...).nullish().transform((value) => value ?? null),
```

`.transform` 이 붙은 것은 타입 때문이다. `undefined` 인 채로 통과하면 DTO 에 `undefined` 가 실려 나가 응답 계약("값이 없으면 `null`")과 어긋난다.

### 2-4. 표기를 바꾸지 않았다

| AI 가 보내는 것 | BE | 예 |
|---|---|---|
| JSON number | `number \| null` 그대로 | `war` · `era` · `avg` · `games` · `qs` · `whip` |
| 단위 붙은 문자열 | `string` 그대로 | `usageRate`(`"35.2%"`) · `avgSpeed`(`"145.3km/h"`) · `rank`(`"1위"`) |

기존 순위 칸이 전부 문자열인 것은 *AI 가 문자열로 주기 때문*이지 "BE 는 숫자를 안 쓴다" 는 규칙이 아니다. 숫자를 문자열로 바꾸는 것도, 단위에서 숫자를 뜯어내는 것도 BE 가 표기를 지어내는 것이라 양쪽 다 안 했다.

`keyPlayers.category` 도 `win_contribution`·`avg`·`ops` **영문 그대로** 둔다. AI 담당은 *"BE 또는 FE 에서 한글 라벨 매핑"* 을 제안했지만 FE 로 정했다 — BE 가 한글로 바꾸면 문구를 고칠 때마다 BE 배포가 필요하고, 표시 문구를 화면에 넘기는 것이 [-522](https://ssafy.atlassian.net/browse/S15P21A503-522)에서 세운 선이다.

## 3. 검증 결과

### 3-1. 실행한 명령

| 명령 | 결과 |
|---|---|
| `pnpm typecheck` | ✅ 통과 (be · fe · contracts · shared) |
| `pnpm lint` | ✅ 통과 — 처음엔 prettier 포맷 8건이 났고 해당 파일만 `eslint --fix` 로 정리 |
| `pnpm test` | ✅ **844 passed** · 44 suites · 실패 0 |
| `jest -t "저장한 내용이 그대로 다시 읽힌다"` | ✅ 실 DB(5443) 통합 스펙이 **실제로 돌았다** — 전체 실행의 skip 4건에 포함되지 않음을 따로 확인 |
| 실제 AI 서버로 끝단 수동 확인 | ✅ 아래 §3-3 |

### 3-2. 붙인 테스트

| 스펙 | 무엇을 막는가 |
|---|---|
| `http-ai.adapter.spec.ts` — 여덟 칸이 통째로 빠진 응답 | 옛 AI 이미지에서 사전 정보가 통째로 버려지는 것 |
| 〃 — 라인업만 `null` 인 부분 성공 | 넷을 묶어 판정해 나머지 셋까지 버리는 것 |
| 〃 — 키플레이어 2명 / 1명 | 비대칭이 화면까지 흘러가는 것 |
| 〃 — 라인업 2명 / 1명 | **반대로** 정상인 개수 차이를 잘못 눕히는 것 |
| 〃 — `team`·`season_record`·`recent_form` 이 찬 응답 | 버리기로 한 칸이 슬그머니 실리는 것 (`toEqual` 로 잡는다) |
| 〃 — `pitches: []` | 빈 배열을 `null` 로 눕혀 두 상태를 뭉개는 것 |
| 〃 — a/b 매핑 | 두 팀 라인업이 서로 바뀐 채 굳는 것 |
| `betting-event-ai.service.spec.ts` — 597 이전 모양의 저장 줄 | **지난 경기 전부가 500 이 되는 것** |
| 〃 — 597 이후 모양 | 중첩 구조가 응답까지 그대로 가는지 |
| `pregame-collect.integration-spec.ts` | 실제 DB 에 JSON 으로 저장됐다가 같은 모양으로 읽히는지 |
| `fallback-ai.adapter.spec.ts` | 로컬 fallback 이 포트 계약을 만족하는지 |

### 3-3. 실제 AI 서버로 끝단 확인 (2026-09-15 수동)

**진짜 AI 스택을 띄워서 돌렸다** — kbo-scraper(8020, Playwright) + AI 서버(8000) + BE(별도 인스턴스 3100, `AI_ADAPTER=http`). 오늘 실제 경기인 롯데 vs 삼성으로 확인했다.

| 확인 | 결과 |
|---|---|
| AI `GET /api/pregame` 실호출 | **33.9초**, 여덟 칸 전부 실데이터 (라인업 9/9 · 키플레이어 9/9 · 전력비교·선발분석 객체) |
| 응답 ↔ `pregameResponseSchema` | **형식 불일치 0건.** 실제 타입이 스펙 픽스처와 같았다 |
| 수집 잡 | `경기 사전 정보 수집 — collected=1 failed=0` · `ai_contents` 에 4118바이트 |
| 버린 세 칸 (§2-2 ①) | 실제 응답에 `team`·`season_record`·`recent_form` 이 왔고 **API 응답의 `teamRecord` 키는 넷뿐**이었다 |
| 팀 정합성 | `away` 쪽에 그 팀의 선발·1번타자가 들어갔다. 양 팀 값이 섞이지 않았다 |
| 구종 | 직구 38.4% · 체인지업 23.6% · 슬라이더 16.5% · 커터 10.0% — **투수마다 개수가 다른 것**도 실물로 확인 |
| 597 이전 저장 줄 | 옛 줄이 남아 있는 이벤트 셋(1·14·20)을 실제로 조회 → **200, 네 칸 `null`** |
| fallback 경로 | `AI_ADAPTER=fallback` 인스턴스가 쓴 줄에도 네 칸이 `null` 로 들어갔다 |
| Swagger | 배열은 `nullable` + `items.$ref`, 객체는 `nullable` + `allOf.$ref`. 새 DTO 여섯 개가 `components.schemas` 에 등록됐다 |

`recent_form` 은 실제로 `"승패패승패"` 였다 — 계획서가 순서 정보로 본 판단이 맞았고, 그래도 싣지 않는 결정은 그대로다(§2-2 ① 📝).

> **AI 파트 환경에 아무것도 남기지 않았다.** kbo-scraper 를 돌리려고 만든 파이썬 venv 는 저장소 밖(스크래치패드)에 뒀고 `ai/` 폴더에서 패키지 설치를 하지 않았다. 확인용으로 만든 경기·이벤트 줄과 `PRE_INFO` 줄은 끝난 뒤 지웠다.

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 🔴 [-605](https://ssafy.atlassian.net/browse/S15P21A503-605)에 넘길 실측치 — 타임아웃 여유가 26초다

§3-3 에서 실제 호출이 **33.9초** 걸렸다. `AI_PREGAME_TIMEOUT_MS` 는 60초이므로 여유가 **26초뿐**이다.

AI 담당 문서는 *"이번 추가로 8~12초가 더 붙는다"* 고 추정했는데, 문제는 증가분이 아니라 **총합**이다 — 뉴스 검색·LLM 추출 2회가 느린 날이면 60초를 넘길 수 있고, 넘기면 그 경기는 그날 사전 정보를 못 받는다(수집은 경기당 한 번, 재시도 없음). **이 티켓은 그 값을 건드리지 않았다.** -605 가 이 수치를 근거로 쓰면 된다.

### 4-2. 아직 화면에 안 나온다

FE 는 건드리지 않았다. `parsePregameBrief` 가 명시한 칸만 조립해서 **응답에 칸이 늘어도 깨지지 않지만, 그리지도 않는다.** 화면에 붙이는 일은 FE 담당자 티켓이다(컨벤션상 작업 티켓은 담당자 본인이 만든다).

### 4-3. AI 담당에게 전할 것 (미발송)

공유 문서 §1 이 *"8개 필드가 한꺼번에 `null` 로 온다 (부분 성공 없음)"* 라고 적었는데 **코드는 다르다.** 스크래퍼가 게임센터 탭을 순서대로 클릭하며 XHR 다섯 개를 각각 다른 변수에 담고, 탭 전환이 고정 sleep 이라 느린 날에는 마지막에 클릭하는 **라인업만 비고 나머지는 찬** 응답이 나간다. `handle_response` 의 `except Exception: pass` 도 실패를 조용히 삼킨다.

BE 는 코드 쪽을 따라 구현했으므로 막히지 않지만, **문서를 그대로 믿는 다음 사람이 넷을 묶어 판정할 위험**이 남는다. 정정 요청은 아직 보내지 않았다.

### 4-4. 남은 미확인 하나

`teamRecord.recent_form` 의 **방향** — 값이 `"승패패승패"` 라는 것은 §3-3 에서 실물로 확인했지만, **왼쪽이 최신인지 오른쪽이 최신인지는 여전히 어디에도 없다.** 이번에 그 칸을 싣지 않기로 해서 지금은 문제가 되지 않는다. 나중에 연승·연패를 화면에 쓰기로 하면 **먼저 확인해야 할 값**이다.
