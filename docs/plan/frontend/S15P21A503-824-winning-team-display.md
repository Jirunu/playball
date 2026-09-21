# [S15P21A503-824] 이벤트 목록·상세에 결과 확정 후 승리 팀 표시 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-824](https://ssafy.atlassian.net/browse/S15P21A503-824) |
| **브랜치** | `feature/S15P21A503-824-winning-team-display` (`origin/develop` `60256481` 기준) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |
| **레이블 · 우선순위** | `FE` · Medium |
| **상태** | 티켓이 이미 `진행 중` 이었다 (전환 불필요) |

**완료 기준** (티켓 원문)

1. 정산된 이벤트의 목록 카드와 상세에서 이긴 선택지를 알 수 있다
2. 무승부가 승리 팀으로 잘못 표시되지 않는다
3. 색 없이도(글자만으로도) 어느 쪽이 이겼는지 읽힌다
4. 필드가 없거나 이상해도 목록이 깨지지 않는다

---

## 1. 왜 이 작업이 필요한가

정산이 끝난 경기인데 **누가 이겼는지 화면에 한 글자도 없다.** 지금 정산된 이벤트에서
바뀌는 것은 둘뿐이다.

- 상태 뱃지가 `정산 완료` 가 된다 (`fe/src/features/betting-events/lib/eventStatus.ts:35`)
- 배당 라벨이 `예상 배당` → `확정 배당` 이 된다
  (`fe/src/features/betting-events/components/EventOddsPanel.tsx:101-109`)

비율 바(`BettingEventCard` 의 `OptionSplit`)와 선택지 카드(`EventOddsPanel`)는 **정산 전과
모양이 같다.** 둘 다 "돈이 어디로 몰렸나" 만 말하고 "누가 이겼나" 는 말하지 않는다. 돈이
몰린 쪽과 이긴 쪽은 다른 값이라, 사용자가 비율 바를 보고 승자를 추측하면 틀린다.

로그인한 사용자는 `/my-bets` 에서 적중 여부로 역산할 수 있지만 **비로그인 방문자는 단서가
전혀 없다** — AI 경기 결과 요약 패널은 `SETTLED` 에서 펼쳐지지만 그 호출이 인증을 요구한다
(`resultSummaryApi.ts`).

선행 작업이 둘 다 머지되어 재료는 이미 있다.

- **[S15P21A503-823](https://ssafy.atlassian.net/browse/S15P21A503-823)** (BE) — 공개
  목록·상세 응답에 `winningOptionIndex` 가 실린다. 정산 전·취소는 `null`, **무승부는
  `255` 를 번역 없이 그대로** 싣는다
  (`be/src/modules/betting-events/dto/betting-events-page.response.dto.ts:121-141`,
  `.../betting-event-detail.response.dto.ts:302-324`)
- **[S15P21A503-659](https://ssafy.atlassian.net/browse/S15P21A503-659)** (FE) —
  `NO_WINNER_OPTION_INDEX` 를 `@app/shared` 에서 FE 로 들여왔다. 내 참가 내역·수령·관리자
  확정 화면이 이미 그 상수로 무승부를 가른다

## 2. 지금 상태

### 2-1. 타입과 파서 — 그 칸이 아예 없다

| 파일 | 지금 |
|---|---|
| `fe/src/features/betting-events/model/types.ts:227-315` | `BettingEvent` 에 `winningOptionIndex` 칸이 없다 |
| `fe/src/features/betting-events/api/publicBettingEventsApi.ts:118-190` | `parseBettingEvent` 가 그 칸을 읽지 않고 버린다 (목록·상세 공용 파서) |
| 같은 파일 `:232-241` | `parseBettingEventDetail` 은 `pool`·`totalPool` 만 덧붙인다 |

🔴 `model/types.ts:259-268`·`:277-286` 과 파서의 `participantCount`·`commentCount`·
`myBetPlaced` 처리가 **"칸 하나가 어긋났다고 목록 전체를 죽이지 않는다"** 는 관례를 적어
두었다. 새 칸도 같은 규칙을 따른다 — 옵셔널로 받고 조용히 폴백한다.

### 2-2. 화면 — 넣을 자리

| 자리 | 지금 |
|---|---|
| `BettingEventCard` 의 `OptionSplit` (`:325-505`) | 구단색 비율 바 두 칸. 정산 전과 같다 |
| `BettingEventCard` 의 `MinorityBubble` (`:506-563`) | 비율 바 **바로 아래 `h-9` 슬롯**. `OPEN` 일 때만 말풍선이 뜨고, 정산된 카드에서는 **빈 자리로 남아 있다** (카드 높이를 맞추려고 자리는 늘 차지한다) |
| `EventOddsPanel` 선택지 카드 (`:326-406`) | 구단색 테두리 + 팀 이름 + 배당. 정산 전과 같다 |
| `EventOddsPanel` 제목 (`:226-228`) | 고를 수 있으면 `어느 팀에 베팅하실건가요?`, 아니면 `참여 현황` |
| `PublicEventDetail` (`:436-466`) | 정산된 경기는 `resolveBetGate` 가 `BLOCKED` 라 맨 위에 `정산이 끝난 경기예요.` 한 줄이 뜬다 (`bets/lib/betAmount.ts:126`) |

### 2-3. 이미 쓰이고 있는 무승부 표현 (`S15P21A503-659` 가 정한 말)

| 자리 | 문구 |
|---|---|
| `AdminBettingEventCard.tsx:52` | 확인 화면의 결과 이름 — `무승부` |
| `AdminBettingEventCard.tsx:198` | 확정 라디오 — `무승부 (적중자 0명 · 판돈 전액 회수)` |
| `MyBetsPage.tsx:214` | 정산 종류 라벨 — `적중자 0명 · 미지급` |
| `MyBetsPage.tsx:269` | `수령액 0 P · 무승부처럼 적중자가 없는 정산이라 판돈 전액이 회수돼요.` |
| `ClaimPage.tsx:602` | `무승부로 끝난 경기예요. 적중자가 없어 판돈 전액이 회수되고 아무에게도 지급되지 않아요.` |
| `PublicEventDetail.tsx:856` (정산 **전** 고지) | `무승부로 확정되면 건 포인트를 전액 잃어요. 전액 환불은 경기가 취소될 때만이에요.` |

**공통 어휘는 `무승부` + `적중자 0명` + `판돈 전액 회수`** 다. 이 티켓의 문구도 여기에 붙인다.

### 2-4. 목업

- `adapters/mockBettingEventsAdapter.ts` 의 씨앗 중 `54`(`8/14 NC vs KT`)와
  `pastEvents()` 가 만드는 `51`~`18` 이 `SETTLED` 다. **승리 선택지를 아무도 안 들고 있다.**
- `adapters/mockEventSeeds.ts` 가 목업들의 공용 씨앗이다 (제목·라벨·풀).
- ⚠️ **무승부 씨앗이 없다.** 지금 목업으로는 `255` 경로를 눈으로 볼 방법이 없다.

## 3. 무엇을 할 것인가

### 3-1. 판단 네 가지 — 여기서 확정한다

#### ① 무승부(255)를 어떻게 보일지 → **`무승부`**, 그리고 상세에서만 한 줄 더

승리 팀 자리에 `무승부` 라고 쓴다. `S15P21A503-659` 가 관리자 확정 화면과 수령 화면에서
이미 쓰는 말이고(§2-3), 같은 경기를 화면마다 다른 이름으로 부르지 않기 위해서다.

- **목록 카드**: `무승부` 한 마디. 카드가 좁다.
- **상세**: `결과 — 무승부 · 적중자가 없어 판돈 전액이 회수돼요.`
  돈이 어디로 갔는지까지 말하는 것은 `MyBetsPage:269`·`ClaimPage:602`·관리자 라디오가
  전부 그렇게 하기 때문이다 — **무승부는 취소(전액 환불)와 헷갈리기 쉬운 상태**라 그
  구별이 말에 들어가 있어야 한다.

`적중자 0명` 만 쓰고 `무승부` 를 빼는 안은 고르지 않았다. 공개 화면에서 사용자가 먼저 알고
싶은 것은 *경기 결과*이고, `적중자 0명` 은 그 결과가 참여자에게 미친 효과다.

#### ② 목록 카드와 상세의 모양 → **카드는 비율 바 아래 알약, 상세는 결과 줄 + 선택지 카드 뱃지**

**목록 카드** — 비율 바 바로 아래 `MinorityBubble` 이 쓰는 `h-9` 슬롯에 넣는다.

- 그 슬롯은 `OPEN` 일 때만 말풍선이 차고 **정산된 카드에서는 빈 채로 남아 있다.** 거기에
  넣으면 **카드 높이가 1px 도 안 변한다** (목록이 들쭉날쭉해지지 않는다).
- 말풍선과 같은 규칙으로 **이긴 쪽에 붙인다** — 왼쪽 선택지가 이겼으면 왼쪽, 오른쪽이
  이겼으면 오른쪽. `MinorityBubble` 주석이 *"어느 쪽을 말하는지 화살표 없이도 자리로
  드러난다"* 고 적어 둔 그 방식이다. 무승부는 어느 쪽도 아니므로 가운데.
- 모양은 네이비 알약 + 흰 글씨(`두산 승리`). 같은 슬롯의 말풍선과 같은 색이라 새 시각
  규칙이 늘지 않는다. 무승부만 중립 회색(`bg-n-50 text-n-500`)이다 — 디자인 시스템이
  `n-400`·`n-500` 을 *미적중·마감* 에 배정했고, 무승부는 승리가 아니다.

**상세** — 넓으므로 두 군데가 각자 다른 질문에 답한다.

1. `EventOddsPanel` 제목 바로 아래 **결과 줄** — `결과 — 두산 승리` / 무승부 문장.
   `결과 —` 로 끊는 것은 관리자 확인 화면이 쓰는 방식이다(`AdminBettingEventCard.tsx:117-119`)
   — `무승부로` / `두산 승으로` 처럼 **조사가 갈리는 것을 피한다.**
2. 이긴 **선택지 카드에 `승리` 뱃지** — 두 카드가 나란히 있는데 결과 줄만 있으면 이름을
   글자로 맞춰 읽어야 한다. 뱃지가 그 대조를 없앤다.

#### ③ 색만으로 전달하지 않는다 → **모든 표시가 글자다**

알약·뱃지·결과 줄 셋 다 `승리`·`무승부` 라는 **글자**를 담는다. 이긴 칸을 색으로 칠하거나
진 칸을 흐리게 하는 방식은 쓰지 않는다. `failed`(빨강)는 `design-system.md` §2 가 **시스템
오류 전용**으로 못 박았으므로 어디에도 쓰지 않는다 — 진 쪽은 오류가 아니다.

#### ④ `winningOptionIndex` 가 `options` 에 없는 값일 때 → **아무것도 그리지 않는다**

`255` 는 무승부로 알아본다. 그 밖에 `options` 에 없는 번호(`7`, `-1`, …)가 오면 **정산 전과
똑같이 아무것도 그리지 않는다.**

- `255번 선택지 승리` 같은 것을 내보내지 않는다 (티켓 본문이 경계한 그림).
- 모르는 값을 무승부로 **뭉개지도 않는다.** 무승부는 `NO_WINNER_OPTION_INDEX` 하나로만
  판정한다 — 뭉개면 데이터 사고가 "무승부였다" 는 거짓 사실로 사용자에게 전달된다.
- 상태도 함께 본다. `status !== 'SETTLED'` 면 값이 있어도 그리지 않는다 — `취소` 뱃지 옆에
  `승리` 가 붙는 모순을 막는다. (BE 계약상 값이 있으면 `SETTLED` 다.)

### 3-2. 파일별 작업

| 파일 | 무엇을 |
|---|---|
| `model/types.ts` | `BettingEvent` 에 `winningOptionIndex?: number \| null` 추가. 옵셔널인 이유·`255`·`null` 의 뜻을 주석에 적는다 |
| `api/publicBettingEventsApi.ts` | `parseBettingEvent` 에서 **`number` 또는 `null` 일 때만** 싣는다. 형식이 아니면 조용히 버린다 (목록·상세 공용) |
| `lib/settlementResult.ts` (**신규**) | `settlementResultOf(status, winningOptionIndex, options)` → `none` / `noWinner` / `winner`. 판정을 **한 곳**에 둔다 — 카드와 상세가 각자 판정하면 같은 경기가 두 화면에서 갈린다 |
| `lib/eventChanged.ts` | 지문에 `winningOptionIndex` 추가. 이제 화면에 보이는 값이다 |
| `components/BettingEventCard.tsx` | `MinorityBubble` 슬롯을 결과 알약과 **둘 중 하나**로 그린다 (`SETTLED` → 알약, 그 밖 → 말풍선) |
| `components/EventOddsPanel.tsx` | `winningOptionIndex` prop 추가 · 결과 줄 · 이긴 선택지 카드의 `승리` 뱃지 |
| `components/PublicEventDetail.tsx` | `EventOddsPanel` 에 `winningOptionIndex={event.winningOptionIndex}` 전달 |
| `adapters/mockEventSeeds.ts` | `MOCK_NO_WINNER_EVENT_ID = '54'` · `mockWinningOptionIndex(eventId)` |
| `adapters/mockBettingEventsAdapter.ts` | 씨앗에 `winningOptionIndex` 를 얹는다 — `SETTLED` 만 값, 나머지는 `null`. `54` 를 무승부 씨앗으로 문서화 |

### 3-3. 목업에서 무승부를 어느 경기로 둘지

**`54`(`8/14 NC vs KT`)를 무승부로 둔다.** 이미 `SETTLED` 인 씨앗이고, **다른 목업이 이
경기의 정산 결과를 주장하지 않는 유일한 정산 이벤트**다 — `mockBetsAdapter` 의 `54` 행은
`betStatus: 'REJECTED'`(정산 칸 없음)이고 수령 목업은 `54` 를 404 로 둔다. 새 번호를 만들면
목업 세계가 하나 늘고, `51`~`18` 을 쓰면 참가 내역 목업이 그 경기에 이미 배정한 적중/미적중과
어긋난다.

`53` 은 건드리지 않는다. 참가·수령 목업이 `53` 을 무승부로 쓰고 있어 얼핏 맞춰야 할 것 같지만,
이벤트 목업의 `53` 은 **`CANCELED` 오탈자 회귀 씨앗**이고 사전 정보 목업
(`game-info/adapters/mockGameInfoAdapter.ts:503-551`)이 `53` 을 *취소된 경기* 규칙 확인용으로
쓴다. 바꾸면 내 범위 밖 기능의 확인 경로가 깨진다. → **§6 에 남은 위험으로 적는다.**

나머지 정산 씨앗의 승자는 `Number(eventId) % 2` 로 가른다 — 원정 승(`0`)과 홈 승(`1`)이
목록에 **둘 다** 나와야 좌·우 배치를 눈으로 확인할 수 있다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 타입·파서 | `pnpm --filter fe typecheck` (MR 직전 1회) |
| 2. 린트 | `pnpm --filter fe lint` (MR 직전 1회) |
| 3. 배포 인자 빌드 | `infra/compose/fe.build.args` 를 export 한 뒤 `pnpm --filter fe build` — 인자 없이 빌드하면 죽은 번들이 성공으로 끝난다 |
| 4. 파서 표 | node 로 `parseBettingEvent`·`settlementResultOf` 를 직접 불러 `null` / `0` / `1` / `255` / 칸 없음 / `options` 에 없는 번호 여섯 경우의 **파서 결과와 화면 판정**을 표로 만든다 |
| 5. 목업 | 무승부 씨앗(`54`)과 승자 씨앗이 파서를 통과해 목록·상세에 실리는지 4번 표에 포함 |

## 5. 하지 않을 것

- **`features/betting-events/` 밖을 건드리지 않는다.** `be/` 는 읽기만 했다.
- 숫자 `255` 를 손으로 적지 않는다. `NO_WINNER_OPTION_INDEX` 만 쓴다.
- 오류 번호를 다시 그리지 않는다 (`S15P21A503-821` 이 방금 지웠다).
- `pnpm --filter fe format` 을 돌리지 않는다.
- 진 선택지를 흐리게 하거나 비율 바 색을 바꾸지 않는다 — 승자 표시에 필요한 최소를 넘는다.
- 관리자 카드에 결과 표시를 새로 넣지 않는다. 관리자 목록 응답에는 이 칸이 없고
  (`BettingEventCard` 를 공유하므로 값이 없으면 저절로 안 그려진다), 관리자에게 필요한
  것은 *확정 요청* 이지 결과 열람이 아니다.
- 커밋·push·MR 을 하지 않는다.

## 6. 열린 질문 / 남은 위험

1. **목업 세계의 `53` 불일치는 그대로 둔다** (§3-3). 이벤트 목업은 `53` 을 취소, 참가·수령
   목업은 같은 번호를 무승부로 쓴다. 고치려면 `features/bets`·`features/claims`·
   `features/game-info` 를 함께 손대야 해서 이 티켓의 범위를 넘는다. **별도 티켓 후보**다.
2. **브라우저 눈 확인은 못 한다.** 이 작업은 개발 서버를 띄우지 않고 진행한다 — 알약이
   `h-9` 슬롯 안에 들어가는지, 긴 팀 이름(`한화 이글스 승리`)이 좁은 카드에서 어떻게
   잘리는지는 `truncate` 로 방어만 하고 실제 렌더는 확인하지 못한다.
