# [FE] 내 베팅 목록에 승리 팀 표시 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-844](https://ssafy.atlassian.net/browse/S15P21A503-844) |
| 브랜치 | `feature/S15P21A503-844-my-bets-winner` (`develop` `9d9e5b71` 기준) |
| 계획서 | [`docs/plan/frontend/S15P21A503-844-my-bets-winner.md`](../../plan/frontend/S15P21A503-844-my-bets-winner.md) |
| 결과 | **내 참가 내역 카드가 승리 팀을 그 구단 색 알약으로 말한다.** BE 변경 없음. 파일 1개 · +약 110줄 |

---

## 0. 개념 정리

| 말 | 뜻 |
|---|---|
| **내 참가 내역** | `/account/bets`. 내가 건 베팅을 한 줄씩 보여주는 화면 |
| **결과 알약** | 카드 안의 둥근 라벨. `-824` 가 이벤트 목록 카드에 `롯데 승리`·`무승부` 로 붙였다 |
| **`winningOptionIndex`** | 이긴 선택지 **번호**. `255`(`NO_WINNER_OPTION_INDEX`)는 무승부다 |
| **`mine=placed`** | 공개 이벤트 목록의 필터 (`-634`). 조회자가 건 경기만 남긴다 |
| **`isHit`** | 서버가 내려주는 적중 판정. `null` 은 "아직 판정할 것이 없다" |

## 1. 무엇이 문제였나

같은 경기를 이벤트 목록은 `롯데 승리` 라고 부르는데 **내 참가 내역 카드는 아무 말도 하지
않았다.** `-837` 이 무승부만 붙일 수 있었던 것은, 내 참가 내역 응답에 `winningOptionIndex`
(번호)만 있고 `options[]` 가 없어 **이긴 선택지의 이름을 알 수 없었기** 때문이다.

그 커밋은 *"BE 에 `winningOptionLabel` 을 요청하고 그때 붙인다"* 라고 적었다. **그 판단이
틀렸다** — `-823` 이 `winningOptionIndex` 를 공개 목록 응답에 실었고 그 응답에는 원래
`options[]` 가 있으며, `mine=placed` 로 내 경기만 걸러 받을 수 있다. BE 를 기다릴 이유가 없었다.

## 2. 구조 — 무엇이 어디에 생겼나

**파일 하나만 바뀌었다.**

```
fe/src/features/bets/components/MyBetsPage.tsx
```

데이터가 두 갈래로 들어와 한 줄에서 만난다.

```
                       ┌─ betsAdapter.getMyBets(userId, {page, size})  ── 줄 자체
MyBetsPage             │     (기존. page 가 바뀌면 다시 읽는다)
                       │
                       └─ publicBettingEventsAdapter.getPage(
                              { mine:'placed', status:'SETTLED', size:100 })   ── 승자 이름
                             (새로 추가. userId 가 바뀔 때만 읽는다)
                                    │
                                    ├ settlementResultOf(status, winningOptionIndex, options)
                                    └ teamNameOf(option.label)
                                         │
                                    Map<eventId, 팀 이름>  ─┐
                                                            ├─► MyBetRow
                                    bet.isHit / optionLabel ─┘
```

카드 한 줄이 그리는 것은 셋 중 하나다.

| 조건 | 알약 |
|---|---|
| `settlementType === 'NO_WINNER'` | `무승부` — 회색. `-837` 그대로 |
| 승자 이름을 알고 **내가 맞혔다** | **`{팀} 승리`** — **그 구단 색**으로 채운 면, 흰 글자 |
| 승자 이름을 알고 **빗나갔다** | `{팀} 승리` — 무승부와 같은 중립색 |
| 그 외 (정산 전 · 취소 · 조회 실패) | 아무것도 안 그린다 |

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. 승자 맵을 한 번 읽는다

```ts
const [winners, setWinners] = useState<ReadonlyMap<string, string>>(NO_WINNERS)

useEffect(() => {
  const controller = new AbortController()
  void publicBettingEventsAdapter
    .getPage({ page: 1, size: WINNER_LOOKUP_SIZE, mine: 'placed', status: 'SETTLED' }, controller.signal)
    .then((result) => { /* settlementResultOf → teamNameOf → Map */ }, () => { /* 조용히 */ })
  return () => controller.abort()
}, [userId])
```

- 🔴 **키가 `[userId]` 다 — `page` 가 없다.** 쪽을 넘길 때마다 다시 읽지 않는다. 정산된
  경기의 승자는 바뀌지 않고, 한 사람이 한 경기에 한 번만 걸 수 있어 이 맵은 쪽과 무관하다.
- 🔴 **실패를 화면에 올리지 않는다.** 알약만 빠지고 목록은 그대로다. 헤더 자산 칩이 같은
  판단을 해 두었다 (`-661`, *"못 불러왔다고 칩째로 비우지 않는다"*).
- **판정을 여기서 다시 하지 않는다.** `settlementResultOf` 는 이벤트 목록·상세가 쓰는 그
  함수다. 번호를 직접 해석하면 같은 경기를 두 화면이 다르게 부를 수 있다.
- **이름까지 깎아서(`teamNameOf`) 담는다.** `한화 이글스 승` 을 그냥 두면 화면에
  `한화 이글스 승 승리` 가 된다.
- **무승부는 맵에 담지 않는다.** 그건 `settlementType` 이 이미 말한다 (`-837`).

### 3-2. 적중한 줄은 맵을 보지 않는다 — 계획에 없던 한 줄

```ts
const winnerName = bet.isHit === true ? teamNameOf(bet.optionLabel) : winner
```

적중이란 곧 *내가 고른 쪽이 이겼다* 는 뜻이라 승자 이름이 이미 그 줄 안에 있다. 이 줄의
`isHit` 과 그 이름이 **같은 응답에서 온다**는 것이 이유다 — 맵은 다른 응답이라, 둘이 어긋나면
카드가 "적중" 이라 말하면서 다른 팀을 승자로 부르는 자기모순이 된다.

목업에서 실제로 그렇게 나왔다. 참가 내역 목업과 이벤트 목업이 각자 승자를 만들기 때문이고
(`mockEventSeeds.ts` 의 `mockWinningOptionIndex` 주석이 적어 둔 알려진 괴리), 맞추려면 다른
feature 의 목업 둘을 건드려야 하는데 그쪽은 적중률·공 개수 같은 다른 계약을 떠받치고 있다.

### 3-3. 구단색은 "내가 맞혔다" 는 강조다

```tsx
{bet.isHit === true ? (
  <span className={HIT_WINNER_PILL} style={{ backgroundColor: teamColorOf(winnerName) ?? WINNER_FALLBACK_COLOR }}>
    {winnerName} 승리
  </span>
) : (
  <span className={MISSED_WINNER_PILL}>{winnerName} 승리</span>
)}
```

두 알약의 **글자는 똑같다**. 다른 것은 색뿐이고, 그 색이 뜻을 하나 더 나른다 — 카드를 훑을
때 **색이 있는 줄이 곧 내가 맞힌 줄**이라 경기 결과와 내 성적을 한 번에 읽는다
(2026-09-21 결정). 빗나간 줄까지 칠하면 색이 그 뜻을 잃는다.

- 빗나간 줄의 차림은 **무승부 알약과 같다**(`NO_WINNER_PILL` + `truncate`). 둘 다 *내가 받을
  것이 없는 결과*를 사실로만 전하는 자리라 같은 무게로 둔다.
- **구단색은 디자인 토큰이 아니라 데이터**라 클래스가 아니라 인라인 `style` 이다
  (`lib/teamColor.ts` 머리말). 같은 파일의 적중/빗나감 공이 이미 그렇게 칠한다.
- 적중 줄의 글자는 흰색이다. 대비는 `teamColor.ts` 가 실측해 적어 두었고 **한화만 AA
  미달(3.37)**, 원색 유지가 2026-09-16 팀 결정이다. 알약 안에 팀 이름이 글자로 같이 있어
  색이 유일한 전달 수단이 아니라는 근거가 여기에도 그대로 적용된다.
- **네이비 폴백은 정상 경로로는 안 탄다.** 관리자 폼이 `KBO_TEAMS` 축약명 드롭다운이고
  (`-694`) 경기 수집 워커도 축약명이라, 라벨은 색표의 열쇠와 같은 문자열이다. 그래도 두는
  이유는 둘이다 — `teamColorOf` 의 `undefined` 를 그대로 넘기면 **배경이 투명해져 흰 글자가
  사라지고**, BE 의 `labels` 검증이 `@IsString` + `@Length(1,100)` 뿐이라
  (`create-betting-event.request.dto.ts`) API 를 직접 부르면 아무 문자열이나 들어온다.

### 3-4. 경계

`MyBetsPage` 는 전부터 **배럴이 아니라 파일을 직접** 가리킨다 (`-735`, `bets ↔ betting-events`
순환 회피). 여기에 셋이 늘었다 — `publicBettingEventsAdapter` · `settlementResult` ·
`optionLabel`. 셋 다 `features/bets` 를 import 하지 않아 파일 수준 순환이 없다.
*"소비처가 둘이 되면 재수출 파일로 모은다"* 는 주석은 **`features/bets` 안에서 그 feature 를
쓰는 파일이 둘이 되면**으로 읽었고, 지금도 이 파일 하나뿐이라 재수출 파일은 만들지 않았다.

## 4. 검증 결과

목업(`VITE_BETTING_EVENTS_ADAPTER=mock`)으로 dev 서버(5175)에서 확인했다.

| 확인 | 결과 |
|---|---|
| 적중한 줄 | ✅ `KIA 승리`(#EA0029) · `KT 승리`(#000000) · `삼성 승리`(#074CA1) 등 내 선택과 일치하고 **구단색 + 흰 글자** |
| **빗나간 줄** | ✅ 삼성을 고르고 빗나간 줄에 **`LG 승리`** — 이 티켓의 핵심. 면색은 중립(`#EDF1F5`)이고 글자는 `#3B4757` |
| 색의 뜻 | ✅ 색이 있는 줄 = 내가 맞힌 줄. 빗나감·무승부는 같은 중립색 |
| 무승부 | ✅ 회색 `무승부` 그대로, 승리 알약과 겹치지 않음 |
| 미정산 · 거절 · 취소 | ✅ 알약 없음 |
| 구단색 | ✅ 실측 배경색이 `TEAM_COLORS` 값과 일치 |
| 색표에 없는 라벨 | ✅ 목업 라벨을 `KT 베어스` 식으로 일시 변경 → `rgb(23,53,95)`(#17355F) 네이비 폴백 (원복함). **정상 경로로는 안 나오는 경우**라 방어선 확인이다 |
| 조회 실패 | ✅ 일시로 reject → 빗나간 줄의 알약만 빠지고 20줄·무승부·오류 없음 그대로 (원복함) |
| 쪽 이동 | ✅ 2쪽으로 가도 이벤트 조회가 추가로 나가지 않음 (마운트 시 2회는 dev StrictMode 이중 호출) |
| 2쪽 알약 | ✅ 맵이 100건을 덮어 2쪽 줄에도 붙음 |
| 375px | ✅ 가로 스크롤 없음, 알약 잘림 없음 |
| 콘솔 | ✅ 오류 없음 |

```
pnpm --filter fe lint        → 통과 (exit 0)
pnpm --filter fe typecheck   → 통과 (exit 0)
```

**돌리지 않은 것**: `pnpm fe:build`(라우팅·Vite 설정·환경 변수를 안 건드렸다), 실서버 연동
확인(`mine=placed` 응답은 목업으로만 봤다).

## 5. 남은 위험

1. **`size` 상한 100.** 정산된 내 경기가 100건을 넘기면 오래된 줄에 알약이 안 붙는다
   (알약만 빠지고 화면은 정상). 줄마다 상세를 부르는 대안은 한 쪽에 최대 20요청이라 더 나쁘다.
2. **조회가 한 번 늘었다.** 화면 진입마다 이벤트 목록을 한 번 더 읽는다. 실패해도 화면은
   멀쩡하고, 쪽 이동에는 다시 나가지 않는다.
3. **이벤트 목록 카드의 알약은 아직 네이비다.** 구단색 적용을 그쪽에도 하기로 했지만
   **별도 티켓**이다 (사용자 결정). 그때까지 두 화면의 같은 알약 색이 다르다 — 의도된 상태다.
4. **목업에서 적중 줄과 이벤트 목업의 승자가 여전히 어긋난다.** 화면에는 안 드러난다
   (§3-2 가 적중 줄을 claims 기준으로 말하게 했다). 실서버는 두 응답이 같은 DB 칼럼에서
   나오므로 갈라지지 않는다.
5. 완료 기준은 **전부 채웠다.**
