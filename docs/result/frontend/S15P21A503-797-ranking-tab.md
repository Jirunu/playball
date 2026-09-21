# S15P21A503-797 — 랭킹 탭 화면 구현

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-797](https://ssafy.atlassian.net/browse/S15P21A503-797) |
| 브랜치 | `feature/S15P21A503-795-ranking-api` (BE 와 같은 브랜치에서 함께 작업) |
| 계획서 | [S15P21A503-797-ranking-tab.md](../../plan/frontend/S15P21A503-797-ranking-tab.md) |
| 짝 티켓 | [S15P21A503-795](https://ssafy.atlassian.net/browse/S15P21A503-795) (BE) |

헤더에 `랭킹` 메뉴를 붙이고 `/rankings` 화면을 만들었다. 비로그인도 볼 수 있고, 로그인하면 내 자리가 함께 보인다.

---

## 0. 개념 정리

| 말 | 뜻 |
|---|---|
| **지표 탭** | 적중률 · 수익률 · 순수익 · 연속 적중 · 구단. 앞의 셋만 서버의 `metric` 이고 뒤의 둘은 **각자 다른 경로**다 |
| **기간 탭** | 일간 · 주간 · 시즌. 연속 적중 탭에서는 감춘다 (서버가 기간을 받지 않는다) |
| **`asOf`** | 서버 스냅샷 시각. 응답이 최대 60초 묵으므로 `periodEnd` 가 아니라 이 값을 "N시 N분 기준" 으로 적는다 |

## 1. 구조

```text
fe/src/features/rankings/
  api/rankingsApi.ts            요청 + 🔴 런타임 파서 (응답을 믿지 않는다)
  adapters/rankingsAdapterPort.ts · rankingsAdapter.ts
  model/types.ts                화면 모델
  lib/teamInfo.ts               구단 코드 → 로고 · 색 · 정식명
  components/RankingsPage.tsx   탭 · 상태 분기 · 시상대 · 내 순위 카드
  components/RankingTable.tsx   지표별 열 구성 표

fe/src/app/routePaths.ts        rankings: '/rankings'
fe/src/app/routes.tsx           가드 없이 등록 (비로그인 200)
fe/src/app/components/AppHeader.tsx   nav 4번째 항목
fe/src/features/betting-events/index.ts  teamColorOf · KBO_TEAMS 공개 (아래 §2-4)
```

## 2. 그다음 코드

### 2-1. 🔴 API 경계에서 응답을 검사한다

`fe/AGENTS.md` 가 *"서버 응답을 무조건 신뢰하지 말라"* 고 요구하고, 저장소의 다른 feature 도 전부 `apiRequest<unknown>` → 파서 순서로 쓴다. 랭킹 응답은 **`null` 이 될 수 있는 칸이 일곱**이고(`hitRate` · `roi` · `me` · `me.rank` · `me.percentile` · `poolHitRate` · `supportedTeam`) 그중 둘은 `null` 과 `0` 의 뜻이 다르다.

`parseRankingsBoard` · `parseTeamRankingsBoard` 가 칸마다 타입을 확인하고 **`null` 을 살려서** 넘긴다. 폴백으로 `0` 이나 빈 문자열을 만들지 않는다 — 만들면 신규 회원에게 "적중률 0%" 를 보여주게 된다.

### 2-2. 🔴 `me` 세 갈래를 화면이 그대로 나눠 그린다

| 서버 | 화면 |
|---|---|
| `me === null` + 비로그인 | 로그인 유도 |
| `me === null` + 로그인 | "이 기간 정산된 참여가 없습니다" |
| `me.rank === null` | **"2/5건 참여했습니다. 3건 더 참여하면 순위에 들어갑니다"** |
| `me.rank` 숫자 | 순위 · 상위 N% · "N위 ○○○님까지 …차" |

**그리고 순위표가 비어도 이 카드를 그린다.** 최소 참여 건수 때문에 `items` 가 비는 일은 흔한데(하한을 넘은 사람이 아직 없을 때), 여기서 빈 상태만 그리고 끝내면 위 세 번째 줄 — **이 화면에서 재방문 동기를 만드는 유일한 문구** — 가 영영 보이지 않는다.

### 2-3. 빈 상태를 두 가지로 가른다

`items` 가 빈 이유는 둘이고 뜻이 전혀 다르다.

- 참여자가 아예 없다 → "아직 정산 완료된 예측 참여가 없습니다"
- 참여자는 있는데 **아무도 하한을 못 넘었다** → "12명이 참여했지만 아직 정산 5건을 채운 회원이 없습니다"

서버가 `summary.totalParticipants` 를 **필터 전** 수로 내려주는 이유가 이것이다. 같은 문구로 묶으면 참여는 활발한데 하한이 높아 비어 있는 상태를 "아무도 안 한다" 로 잘못 읽게 된다.

### 2-4. 다른 feature 는 공개 경계로만 부른다

`teamInfo.ts` 가 구단 로고·색을 쓰는데, 처음엔 `@/features/betting-events/lib/teamColor` 처럼 남의 feature 안쪽을 직접 import 했다. 그 index.ts 가 *"다른 feature 가 부르는 유일한 경계"* 라고 적어 둔 것이 무의미해진다. → `teamColorOf` · `KboTeamCode` · `KBO_TEAMS` 를 그 index 에 내보내고 거기서 가져온다. `formatBalance` 도 `@/features/auth` 로 통일했다.

### 2-5. 탭이 바뀔 때 옛 데이터를 그리지 않는다

구단 탭은 사람이 아니라 팀이 한 행이라 `userId` 가 없다. 옛 탭 데이터가 한 프레임이라도 남으면 없는 칸을 읽는다.

**조회 결과에 `"<지표>|<기간>"` 열쇠를 함께 담고 렌더 때 비교한다.** 상태를 비우는 방식(렌더 중 `setState` 또는 effect 안 `setState`)은 렌더를 한 번 더 돌리고 린터(`react(set-state-in-effect)`)에도 걸린다. 응답이 늦게 도착했는데 사용자가 이미 다른 탭으로 옮겨 간 경우도 같은 비교 한 줄로 걸러진다.

### 2-6. 접근성

- 순위표는 진짜 `<table>` 이고, 지표마다 열이 통째로 바뀌므로 **`<caption>`** 에 "주간 적중률 순위" 를 넣는다 (시각적으로는 감춤). 순위 칸은 `<th scope="row">`.
- **최근 폼 점은 색만으로 전달하지 않는다.** 점을 `aria-hidden` 으로 감추고 "최근 5경기 3적중 2미적중" 을 `sr-only` 로 함께 둔다 — `title` 은 마우스를 올려야 보이고 스크린리더가 읽는다는 보장도 없다.
- 숫자 열은 `tabular-nums`. 순수익 음수는 색과 함께 부호(`−`)를 쓴다.

## 3. 검증 결과

| 검사 | 결과 |
|---|---|
| `pnpm lint` | ✅ 통과 (경고 0) |
| `pnpm typecheck` | ✅ 통과 |
| `pnpm fe:build` | ✅ 통과 |

**`fe` 에는 테스트 러너가 없다** (`fe/package.json` 에 `test` 스크립트가 없고 테스트 파일이 0개). 그래서 아래는 정적 분석으로 확보한 것이고, 화면 동작은 **아직 눈으로 확인하지 않았다** (§4).

타입을 고치면서 드러난 실제 결함들 — `roi` · `poolHitRate` · `memberAvgHitRate` 를 `number` 로 선언해 두어 `null * 100 === 0` 이 되던 자리 4곳이 컴파일 오류로 잡혔다.

## 4. 아직 안 끝난 것 / 남은 위험

- 🔴 **화면을 띄워서 확인하지 않았다.** 계획서 §5 의 수동 검증표(탭 전환, 내 순위 고정, 세 갈래 문구, 빈 상태, 키보드 조작)가 통째로 미실행이다. `pnpm fe:dev` + `pnpm dev` 로 돌려 봐야 한다.
- 🔴 **시상대(`OlympicPodium` · `PodiumCard`)가 디자인 시스템을 따르지 않는다.** 하드코딩된 hex(`#142642` · `#f5ede5` 등), Tailwind 기본 팔레트(`amber-400` · `slate-50`), `sm:`/`md:` 브레이크포인트, 임의값(`min-h-[250px]` · `text-[11px]` · `shadow-[0_12px_…rgba()]`)이 섞여 있다. `fe/AGENTS.md` 는 *"문서에 없는 색·크기·간격을 새로 만들지 않는다"* 와 *"데스크톱 전용이라 `sm:`·`md:` 를 새로 쓸 이유가 없다"* 를 명시한다.
  **토큰으로만 고치면 금색 시상대의 인상이 사라지므로 디자인 결정이 먼저다** — ① 시상대를 빼고 표만 남긴다 ② 토큰 범위로 낮춘다 ③ `design-system.md` 에 필요한 토큰을 먼저 추가한다. 임의로 고르지 않고 남겨 뒀다.
- **페이지네이션 UI 가 없다.** 서버는 `page`·`size`·`totalElements`·`totalPages` 를 주고 어댑터도 받을 수 있게 열어 뒀지만 화면은 1페이지만 그린다. 계획서 §7-3 의 열린 질문(상위 20명 + 내 순위로 충분한가)이 미정이라 그대로 뒀다.
- 구단 탭의 적중률 열 제목이 "적중률 (금액 가중)" / "적중률 (1인1표)" 인데, 서버가 두 값을 주는 이유(§BE 2-6)를 화면에서 더 설명할지는 정하지 않았다.
