# S15P21A503-597 계획 — AI 사전 요약의 라인업·키플레이어·전력분석 필드 반영

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-597](https://ssafy.atlassian.net/browse/S15P21A503-597) |
| 제목 | [BE] AI 사전 요약 응답에 추가된 라인업·키플레이어·전력분석 필드 반영 검토 |
| 브랜치 | `feature/S15P21A503-597-pregame-extra-fields` (base `develop` = `c4f494b`) |
| 담당 | 조은진 |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) [DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다 |
| SP · 우선순위 | 3 · Medium |
| 링크 | relates [595](https://ssafy.atlassian.net/browse/S15P21A503-595) (AI, 완료) · [605](https://ssafy.atlassian.net/browse/S15P21A503-605) (BE 타임아웃, 해야 할 일) |
| 근거 문서 | AI 파트 공유 **「AI → BE 추가 요청: `/api/pregame`에 라인업·키플레이어·전력분석 필드 추가」** (박진우, 2026-09-15) · 저장소 안 [`ai/kbo-scraper/docs/pregame-preview-data-source.md`](../../../ai/kbo-scraper/docs/pregame-preview-data-source.md) |

**완료 기준 (티켓 원문)**
> FE 노출 여부를 결정한다. 노출하기로 하면 BE 어댑터에 필드를 추가하고 기존 `docs/ai_api_contract.md` §4-1 대응표를 갱신한다. 노출하지 않기로 해도(무시) 결정 자체를 남긴다.

---

## 1. 왜 이 작업이 필요한가

[S15P21A503-595](https://ssafy.atlassian.net/browse/S15P21A503-595)(AI, 완료 · `aeae4bc`)가 `GET /api/pregame` 응답에 필드 8개를 더했다. **이 저장소에 이미 머지돼 있다** — `ai/server/src/kbo_ai_server/models/pregame.py` 의 `PregameBriefResponse` 에 여덟 칸이 선언돼 있다.

그런데 **BE 는 그 여덟 칸을 지금 조용히 버리고 있다.** `http-ai.adapter.ts` 의 `pregameResponseSchema` 가 `z.object(...)` 이고, zod 는 스키마에 없는 키를 기본값으로 **말없이 잘라낸다.** 오류도 경고도 없다. 즉 지금 상태는 "아직 결정하지 않음" 이 아니라 **"버리기로 결정한 것과 똑같이 동작하는 상태"** 이고, 아무도 그 사실을 모른다.

그 상태를 끝내는 것이 이 티켓이다. **여덟 칸을 받아 저장하고 응답에 싣는다.**

덧붙여, 버려도 비용은 이미 나가고 있다. AI 는 이 여덟 칸을 만들려고 `/pregame-preview`(Playwright 크롤링)를 **오늘 그 매치업이 있으면 실제로 돌린다**(`routers/pregame.py` 의 `_fetch_pregame_preview` → `_find_todays_game`, httpx 타임아웃 30초). BE 가 파싱하든 버리든 그 시간은 그대로 든다 — 공유 문서 §2 는 **코드상 명시적 대기만 6초**, 브라우저 기동·페이지 로드까지 **체감 8~12초**로 적고 있다(코드 기반 추정치, 실측 벤치마크 없음). 다만 이 호출자는 **정오에 도는 백그라운드 수집 잡**이라 사용자가 기다리는 시간은 아니다 — 걸리는 것은 `AI_PREGAME_TIMEOUT_MS`(60초) 여유뿐이고 그건 [-605](https://ssafy.atlassian.net/browse/S15P21A503-605) 가 볼 자리다.

## 2. 현재 상태 — 값이 어디서 끊기나

```
AI /api/pregame            여덟 칸을 보낸다                       ← 이미 구현됨 (-595)
   ↓
HttpAiAdapter              pregameResponseSchema 가 잘라낸다      🔴 여기서 끊긴다
   ↓
AiPort.PregameBrief        타입에 자리가 없다
   ↓
PregameCollectWorker       JSON.stringify(brief) → ai_contents    ← 경기당 한 번, 덮어쓰기 없음
   ↓
BettingEventAiService      storedBriefSchema 로 다시 검증
   ↓
PregameBriefDto            Swagger 필드 표
   ↓
FE parsePregameBrief       모르는 키는 무시한다 (명시 칸만 조립)
```

| 파일 | 지금 | 비고 |
|---|---|---|
| `be/src/clients/ai/adapters/http-ai.adapter.ts` | 여덟 칸 없음 → zod 가 버림 | `pregameResponseSchema` · `toBrief` · `toTeamBrief` |
| `be/src/clients/ai/ai.port.ts` | `PregameTeamBrief` 에 자리 없음 | |
| `be/src/clients/ai/adapters/fallback-ai.adapter.ts` | `emptyTeamBrief` 가 열 칸만 만든다 | 포트 타입이 늘면 같이 늘어야 한다 |
| `be/src/modules/betting-events/betting-event-ai.service.ts` | `storedBriefSchema` 가 열 칸을 **필수**로 요구 | 🔴 아래 §3-1 |
| `be/src/modules/betting-events/dto/pregame-brief.response.dto.ts` | 열 칸 | |
| `docs/ai_api_contract.md` §2-1 · §4-1 | 열 칸 | 정본 대응표 |
| `fe/src/features/game-info/api/pregameBriefApi.ts` | 명시한 열 칸만 조립 | **모르는 키가 와도 안 깨진다** |
| `fe/src/features/game-info/lib/pregameRows.ts` | 6개 대칭 행 표 | 리스트·객체 데이터를 담을 자리가 없다 |

**소비자 확인** — Jira 에 이 여덟 칸을 화면에 그리겠다는 FE 티켓은 **지금 없다**(`라인업`·`키플레이어`·`전력분석` 으로 검색, [-521](https://ssafy.atlassian.net/browse/S15P21A503-521) 디자인 개선 티켓만 열려 있다). 그래서 **이 티켓은 BE 응답까지가 끝**이고, 화면에 그리는 일은 FE 담당자가 자기 티켓으로 가져간다(§6 · §7).

## 3. 어떻게 실을 것인가 — 먼저 잡고 갈 전제 둘

싣는 것 자체는 정해져 있다. 여기서는 **모양을 정하기 전에 확정해야 할 전제 둘**을 잡는다. 둘 다 밟으면 늦게 터지고 크게 터지는 자리다.

> **부수 효과 하나** — 지금 FE 를 안 건드려도 된다. `parsePregameBrief` 는 명시한 칸만 골라 조립하므로 **모르는 키가 늘어도 안 깨진다.** BE 응답을 먼저 늘려 두고 FE 는 자기 일정에 맞춰 붙이면 된다(§6).

### 3-1. 🔴 저장 스키마는 관용적으로 — 안 그러면 기존 경기가 전부 500

`BettingEventAiService.storedBriefSchema` 는 현재 열 칸을 **전부 필수**로 요구하고, 어긋나면 404 가 아니라 **던져서 500** 을 낸다(의도된 설계 — 우리 버그를 "준비 안 됨" 으로 위장하지 않기 위해).

여기에 새 네 칸을 **필수로** 더하면, 이 배포 **이전에 수집된 모든 경기의 사전 정보가 그 순간 500 이 된다.** 그 줄들에는 새 키가 없고 다시 쓰이지 않기 때문이다. 서비스 코드 주석이 이미 그 함정을 예고해 두었다 — *"앞으로 필드가 늘면 옛 줄에는 그 키가 없다."*

→ 새 네 칸은 `storedBriefSchema` 에서 **`.nullish()` 로 받아 `null` 로 눕힌다.** 옛 줄은 네 칸이 전부 `null` 인 새 줄과 같은 모양이 되고, 응답 계약("값이 없으면 `null`")과도 일치한다.

어댑터 쪽 `pregameResponseSchema` 도 같은 이유로 `.nullish()` 다. 근거는 `stadium`([-555](https://ssafy.atlassian.net/browse/S15P21A503-555))과 같다 — 배포 healthcheck 실패 시 롤백(`old_ai_image`)이나 옛 로컬 `ai` 컨테이너에서는 **키가 통째로 없는 응답**이 온다. `.nullable()` 로 막으면 그 경기의 사전 정보가 통째로 버려진다.

### 3-2. 🔴 "여덟 칸이 한꺼번에 `null`" 은 사실이 아니다

티켓 설명과 공유 문서 §1 은 *"8개 필드가 한꺼번에 `null` 로 온다 (부분 성공 없음 — 라인업만 되고 나머지만 실패하는 경우는 없다)"* 라고 말한다. **스크래퍼 코드를 직접 읽으니 다르다.**

`ai/kbo-scraper/pregame_preview_service.py` 의 `scrape_pregame_preview()` 는 게임센터 페이지의 XHR 응답 다섯 개(`GetLineUpAnalysis`·`GetTeamKeyPlayer`·`GetTeamRecord`·`GetPitcherRecordAnalysis`·`GetPitKindAnalysis`)를 **각각 다른 변수에 따로 담고**, 탭 전환은 응답을 기다리지 않는 **고정 sleep**(2000 → 1000 → 1500 → 1500ms)이다. 게다가 라인업 탭은 **마지막에 클릭**한다. 느린 날에는 라인업만 비고 나머지 넷은 찬 채로 200 이 나간다 — `handle_response` 의 `except Exception: pass` 가 실패도 조용히 삼킨다.

즉 **부분 성공이 실재하는 정상 경로**다. 이 판단이 코드에 미치는 영향 둘:

- 네 칸을 묶어 판정하는 코드(`hasExtras` 같은 것)를 **만들지 않는다.** 각각 독립으로 `null` 이다.
- 전부 `null` 인지 세는 로직도 만들지 않는다. "비어 있으면 저장하지 않는다" 판정은 [-549](https://ssafy.atlassian.net/browse/S15P21A503-549) 의 몫이다(§6).

공유 문서 안에 반증이 같이 들어 있다 — §2 가 *"탭 3개를 순서대로 클릭"* 이라고 적었고, 그 마지막이 라인업이다. **한 요청 안에서 탭마다 성공 여부가 갈린다.** 정정 요청은 §8 에 남겼다.

## 4. 무엇을 할 것인가

### 4-1. 필드 대응 (표기만 바꾼다 — 구조는 AI 것 그대로)

`away`/`home` 팀 객체 **안에** 넣는다. a/b → 원정/홈 되돌리기는 어댑터가 이미 하는 일이고, DTO 주석의 *"AI 응답 구조를 그대로 쓴다"* 와도 같은 방향이다.

| AI | BE (`away`/`home` 안) | 타입 |
|---|---|---|
| `recent_lineup_a/b` | `recentLineup` | `LineupEntry[] \| null` |
| `key_players_a/b` | `keyPlayers` | `KeyPlayer[] \| null` |
| `team_record_a/b` | `teamRecord` | `TeamRecord \| null` |
| `starter_analysis_a/b` | `starterAnalysis` | `StarterAnalysis \| null` |

중첩 타입 (snake → camel 만 바꾼다)

| 타입 | 칸 |
|---|---|
| `LineupEntry` | `order`(number) · `position` · `player` · `war`(number \| null) |
| `KeyPlayer` | `category` · `rank` · `player` · `value`(string \| null) · `detail`(string \| null) |
| `TeamRecord` | **AI 의 일곱 칸 중 넷만 싣는다 (§4-2 ①)** — `era` · `avg` · `avgRunsScored` · `avgRunsAllowed`. 전부 `number \| null` |
| `StarterAnalysis` | `pitcher`(`PitcherRecord`) · `pitches`(`PitchKind[]`) |
| `PitcherRecord` | `player` · `style` · `record` · `era` · `war` · `games` · `avgInnings` · `qs` · `whip` — 전부 nullable |
| `PitchKind` | `type` · `usageRate` · `avgSpeed` — 전부 `string` 필수 |

**⚠️ 형 변환을 하지 않는다 — AI 가 보낸 타입 그대로 받는다.**

| AI 가 보내는 것 | BE 타입 | 예 | 하지 않을 것 |
|---|---|---|---|
| JSON number | `number \| null` | `war: 1.20` · `era: 5.01` · `avg: 0.269` · `avgRunsScored` · `avgRunsAllowed` · `games` · `avgInnings` · `qs` · `whip` | 문자열로 바꾸기 |
| 단위·접미사가 붙은 문자열 | `string` | `usageRate: "35.2%"` · `avgSpeed: "145.3km/h"` · `rank: "1위"` | 숫자만 뜯어내기 |

**헷갈릴 수 있는 자리라 적어 둔다.** 기존 `PregameTeamBriefDto` 의 순위 칸들(`rank`·`wins`·`losses`·`draws`·`winRate`·`gamesBehind`)은 전부 `string` 이고 주석도 *"BE 가 숫자로 파싱하지 않는다"* 라고 말한다. 이것을 **"이 API 에서 BE 는 숫자 타입을 쓰지 않는다"** 는 규칙으로 읽으면 안 된다. 그 칸들이 문자열인 이유는 단순히 **AI 가 그 칸을 문자열로 주기 때문**이다.

규칙은 하나뿐이다 — **AI 가 준 표기를 바꾸지 않는다.** `1.20` 을 `"1.20"` 으로 만드는 것도, `"35.2%"` 에서 `35.2` 를 꺼내는 것도 **BE 가 표기를 지어내는 것**이라 양쪽 다 안 한다.

**⚠️ `keyPlayers.category` 는 영문 세 값이다 — 한글로 바꾸지 않는다.** 스크래퍼 `_KEY_PLAYER_CATEGORY_MAP` 이 `승리기여 → win_contribution` · `타율 → avg` · `OPS → ops` 로 이미 정규화했다. 공유 문서 §3 은 *"BE 또는 FE 에서 한글 라벨로 매핑하는 편이 자연스럽다"* 고 제안했는데, **둘 중 FE 로 정한다.** BE 가 표시 문구를 지어내지 않는 것이 [-522](https://ssafy.atlassian.net/browse/S15P21A503-522)에서 세운 선이다 — `recentForm` 이 `null` 일 때 "정보 없음" 으로 쓸지 "-" 로 둘지를 화면에 넘긴 것과 같은 판단이고, 여기서 BE 가 한글로 바꾸면 그 문구를 바꿀 때마다 BE 배포가 필요해진다.

**⚠️ `rank` 는 `"1위"` 다 — `"1"` 이 아니다.** 최상위 `away.rank`(팀 순위, `"3"`)와 표기가 다르다. 둘 다 AI 가 준 문자열 그대로 흘리므로 **맞추지 않는다.** 맞추려면 한쪽을 BE 가 고쳐 써야 한다.

### 4-2. 어댑터가 더 하는 일 — 그대로 통과시키지 않는 세 곳

나머지는 표기 변환뿐이지만 아래 셋은 판단이 들어간다. **`clients/README.md` 의 "정규화는 어댑터 안에서 끝낸다" 에 따라 전부 어댑터가 한다.**

#### ① `TeamRecord` 의 `team` · `seasonRecord` · `recentForm` 은 버린다

셋 다 **이미 최상위에 같은 사실이 있는 칸**이다. AI 담당이 준 예시 응답도 이 셋을 뺀 네 칸만 로컬 대시보드에 그리고 있다.

| 버리는 칸 | 겹치는 곳 | 이유 |
|---|---|---|
| `team` | `away.team` | 정보량은 같은데 **신뢰도가 낮다.** `away.team` 은 `/teamrank` 조회로 나온 보장된 값이고, 이쪽은 팀 카드 HTML 을 정규식(`_TEAM_NAME_RE`)으로 긁은 결과라 표가 바뀌면 `null` 이 된다. 둘이 어긋나면 화면이 어느 쪽을 믿을지 판단할 근거가 없다 |
| `seasonRecord` | `away.wins`/`losses`/`draws` | `"53승 69패 2무"` 는 세 칸을 이어 붙인 것이다. FE `pregameRows.ts` 의 `record()` 가 이미 같은 문자열을 조립한다 |
| `recentForm` | `away.recentForm` | 같은 "최근 5경기" 다. 출처(게임센터 표 ↔ 스크래퍼 `/recent-games`)와 형식만 다르다는 것이 공유 문서 §1-1 의 판단이고, 실으면 한 화면에 최근 5경기가 두 줄 나간다 |

→ `TeamRecord` 는 **네 칸**(`era` · `avg` · `avgRunsScored` · `avgRunsAllowed`)이고, 전부 숫자다. 버리는 판단이 **어댑터 한 곳**에 있어야 DTO·계약·FE 가 그 칸의 존재를 모른다.

> 📝 **`recentForm` 은 알고도 버리는 것이다.** 포맷이 문서로 확인된다 — 공유 문서 §1-1 과 [`pregame-preview-data-source.md:120`](../../../ai/kbo-scraper/docs/pregame-preview-data-source.md) 둘 다 `"승패패승패"` 로 적는다. **집계가 아니라 순서**라서, 최상위 `recentForm`(`"최근 5경기 3승 2패"`)에 없는 정보가 하나 있다 — 연승·연패는 순서에서만 읽힌다.
>
> 그래도 버린다. 화면에 최근 5경기를 두 줄 그릴 이유가 없고, 방향(왼쪽이 최신인지)이 어디에도 적혀 있지 않아 **BE 가 실으면 FE 가 읽는 방향을 추측하게 된다.** 나중에 화면이 연승·연패를 원하면 그때 칸 하나를 더하면 되고(사전 정보는 그 뒤 수집분부터 채워진다), 그 편이 지금 실어 두고 FE 가 매번 두 줄 중 하나를 고르는 것보다 싸다.

#### ② 키플레이어는 양 팀 개수가 어긋나면 양쪽 다 `null` 로 눕힌다

`_parse_key_players()` 는 한 행에서 원정·홈 셀을 **따로** 처리하고, 파싱 실패한 쪽만 건너뛴다.

```python
for target, html in ((away_players, away_html), (home_players, home_html)):
    cell = _parse_key_player_cell(html)
    if cell is None:
        continue          # ← 한쪽만 빠진다
```

즉 **원정 9개 / 홈 8개**가 정상 응답으로 나갈 수 있다. 그대로 흘리면 `ai/CLAUDE.md` 의 절대 원칙 — *"양 팀에 동일한 카테고리로 균형 있게"* — 를 화면이 어기게 된다. FE `pregameRows.ts` 가 구조로 막아 둔 방어는 **기존 6개 범주에만** 걸려 있고 키플레이어는 그 밖이다.

공유 문서의 필드 표도 키플레이어를 *"카테고리 3개 × 순위 3개 = **9개 고정**"* 이라고 적는다. **고정이 맞다면 개수가 어긋난 응답은 정상이 아니다** — 어느 쪽 말이 맞든 양쪽 다 `null` 이 옳은 대응이 된다.

→ 어댑터에서 `away.keyPlayers.length !== home.keyPlayers.length` 면 **양쪽 다 `null`** 이다. 비대칭을 화면까지 흘려보내지 않는다. 이 판정이 이 티켓에서 유일하게 "그대로 통과" 가 아닌 자리라 테스트를 붙인다(§5-3).

**라인업에는 같은 검사를 걸지 않는다.** 공유 문서가 라인업은 *"9개 고정이 아니라 크롤링된 만큼(보통 9)"* 이라고 명시한다 — 개수 차이가 **정상값**이다. 성질도 다르다. 키플레이어는 "고른 선수" 라 한쪽만 적으면 선별 편향이 되지만, 타순은 **위치 목록**이라 한 칸 빠진 것이 한 팀에 유리한 서술이 되지 않는다.

#### ③ `pitches: []` 는 `null` 로 바꾸지 않는다

구종 XHR(`GetPitKindAnalysis`) 만 놓치면 `pitcher` 는 차 있고 `pitches` 만 빈 배열로 온다(`data.get("pitches") or []`). **"구종 정보 없음" 과 "선발투수 정보 자체가 없음" 은 다른 상태**이고, 화면이 접을 범위가 다르다. 빈 배열을 `null` 로 눕히면 그 구분이 사라진다.

### 4-3. 파일별 작업

| 파일 | 할 일 |
|---|---|
| `be/src/clients/ai/ai.port.ts` | `LineupEntry`·`KeyPlayer`·`TeamRecord`·`PitcherRecord`·`PitchKind`·`StarterAnalysis` 타입 추가, `PregameTeamBrief` 에 네 칸 추가 |
| `be/src/clients/ai/adapters/http-ai.adapter.ts` | `pregameResponseSchema` 에 여덟 칸(`.nullish()`) 추가, `toBrief`/`toTeamBrief` 가 a/b → away/home 으로 실어 보내도록 인자 정리, **§4-2 의 세 판단**(`team`·`seasonRecord` 버리기 · 키플레이어 대칭 보정 · `pitches: []` 유지) |
| `be/src/clients/ai/adapters/fallback-ai.adapter.ts` | `emptyTeamBrief` 에 네 칸 `null` 추가 |
| `be/src/modules/betting-events/betting-event-ai.service.ts` | `teamBriefSchema` 에 네 칸 `.nullish()` 추가 (§3-1) |
| `be/src/modules/betting-events/dto/pregame-brief.response.dto.ts` | 중첩 DTO 클래스 + `@ApiProperty`, `PregameTeamBriefDto` 에 네 칸 |
| `docs/ai_api_contract.md` | §2-1 예시·필드 표에 네 칸, §4-1 대응표에 여덟 줄, `recentForm` 중복 경고 |

`toTeamDto` 는 `{ ...team }` 이라 그대로 둔다 — 포트 타입과 1:1 이 유지된다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 어댑터가 여덟 칸을 away/home 으로 옮긴다 | `http-ai.adapter.spec.ts` — `team_a`=원정 응답을 주고 `away.recentLineup` 등 네 칸이 a 쪽 값인지 단언 |
| 2. 키가 없는 옛 AI 응답이 버려지지 않는다 | 같은 spec — 여덟 칸이 빠진 응답 → 네 칸 전부 `null`, 나머지 열 칸은 정상 |
| 3. **키플레이어 비대칭이 화면까지 안 간다** (§4-2 ②) | 같은 spec — 원정 9개 / 홈 8개 응답 → **양쪽 다 `null`**. 개수가 같으면 그대로 통과 |
| 4. **부분 성공이 버려지지 않는다** (§3-2) | 같은 spec — `recent_lineup_a/b` 만 `null` 이고 나머지 여섯 칸은 찬 응답 → 라인업만 `null`, 나머지 세 칸은 값 유지 |
| 5. 버린 세 칸이 응답에 없다 (§4-2 ①) | 같은 spec — `team`·`seasonRecord`·`recentForm` 이 찬 `team_record_a` 를 주고 `away.teamRecord` 에 그 세 키가 없는지 단언 |
| 6. `pitches: []` 가 `null` 이 되지 않는다 (§4-2 ③) | 같은 spec — `pitcher` 는 있고 `pitches: []` 인 응답 → `starterAnalysis.pitches` 가 `[]` |
| 7. 옛 `ai_contents` 줄이 500 을 내지 않는다 | `betting-event-ai.service.spec.ts` — 새 키가 없는 저장 JSON 으로 `getPregameBrief` 호출 → 200, 네 칸 `null` |
| 8. 새 줄이 그대로 되돌아온다 | 같은 spec — 네 칸이 찬 저장 JSON → 응답에 구조 그대로 |
| 9. 수집 잡이 네 칸을 저장한다 | `be/test/pregame-collect.integration-spec.ts` — 저장된 `content` JSON 에 네 칸 포함 |
| 10. fallback 어댑터가 포트 계약을 만족한다 | `fallback-ai.adapter.spec.ts` + `pnpm typecheck` |
| 11. 전체 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm test` **각각 한 번** |

**실행하지 못할 검증** — 실제 AI 서버로 끝단 확인은 `ai` 컨테이너 + kbo-scraper + Playwright + 오늘 실제 경기가 모두 있어야 성립한다. 로컬에서 재현이 어려우면 **결과 문서에 "미검증" 으로 명시**하고 스키마 단언(1·2)으로 대체한다.

## 6. 하지 않을 것

- **타임아웃 조정.** 8~12초 증가와 `AI_PREGAME_TIMEOUT_MS`(60초) 여유는 [-605](https://ssafy.atlassian.net/browse/S15P21A503-605) 가 볼 자리다. 이 티켓은 저 60초를 건드리지 않는다.
- **FE 구현과 후속 FE 티켓 생성.** 라인업·키플레이어를 어떤 UI 로 그릴지는 FE·디자인이 정한다. `pregameRows.ts` · `model/types.ts` · `PregameBriefPanel.tsx` 전부 다른 파트다. **티켓도 만들지 않는다** — 컨벤션상 작업 티켓은 담당자 본인이 만든다. BE 응답에 칸이 느는 것은 FE 를 깨지 않으므로 기다릴 것도 없다.
- **`newsSummary` 정리.** 선발투수가 그 문장 안에 녹아 있어 `starterAnalysis` 와 주제가 겹치지만, 이 칸의 성질([-518](https://ssafy.atlassian.net/browse/S15P21A503-518)이 범위에서 뺀 이유)은 이 티켓의 문제가 아니다.
- **수집 잡의 재시도·빈 값 판정.** [-547](https://ssafy.atlassian.net/browse/S15P21A503-547) · [-549](https://ssafy.atlassian.net/browse/S15P21A503-549) 의 영역이다. 특히 -549 의 "비어 있으면 저장하지 않는다" 판정 기준에 새 네 칸을 넣을지는 **그 티켓이 정한다.**
- **AI 쪽 변경.** `/pregame-preview` 생략 플래그, 크롤링 최적화 전부 AI 파트다.
- **`ai_contents` 스키마 변경.** `content` 는 텍스트 칸이라 몇 KB 가 늘어도 그대로 담긴다.

## 7. 결정된 것

완료 기준이 요구하는 기록이다.

| 질문 | 답 |
|---|---|
| **FE 노출 여부** (완료 기준의 결정 항목) | **노출한다.** 애초에 이 값을 버리는 선택지는 팀에서 합의된 적이 없다. §1 의 "조용히 버리고 있다" 는 **의도된 상태가 아니라 아무도 모르던 누락**이고, 이 티켓이 그것을 끝낸다 |
| 네 칸을 `away`/`home` 안에 넣나 | **예.** 최상위에 `lineups`·`keyPlayers` 블록을 따로 두는 대안은 기각 — 팀별 객체 안이 기존 구조와 일관되고 FE 의 대칭 표 구조와도 맞는다 |
| `TeamRecord` 를 몇 칸으로 줄이나 | **네 칸.** `team`·`seasonRecord`·`recentForm` 을 버린다 (§4-2 ①) |
| 후속 FE 티켓을 만드나 | **아니오.** 담당자 본인이 만든다 (§6) |

## 8. 미결 — 구현을 막지는 않는다

| 항목 | 상태 |
|---|---|
| 공유 문서 §1 의 *"부분 성공 없음"* 서술 | 코드와 다르다(§3-2). **BE 구현은 코드 쪽을 따르므로 막히지 않는다.** AI 담당에게 정정 요청 미발송 |
