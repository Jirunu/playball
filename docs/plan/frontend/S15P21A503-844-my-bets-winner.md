# [FE] 내 베팅 목록에 승리 팀 표시 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-844](https://ssafy.atlassian.net/browse/S15P21A503-844) |
| 제목 | [FE] 내 베팅 목록에 승리 팀 표시 |
| 브랜치 | `feature/S15P21A503-844-my-bets-winner` (`develop` `9d9e5b71` 기준) |
| 담당 | 임지영 (FE) |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) [DESIGN] 서비스 UX 흐름 및 UI 디자인 개선 |
| 관련 | `relates to` [-837](https://ssafy.atlassian.net/browse/S15P21A503-837) (무승부 알약) · [-824](https://ssafy.atlassian.net/browse/S15P21A503-824) (이벤트 카드 결과 알약) |

**완료 기준** (티켓 원문 요약)

- 정산된 내 베팅 카드에 `{팀 이름} 승리` 알약. 자리·모양은 `-837` 무승부 알약과 같다
- 판정은 `settlementResultOf`, 이름은 `teamNameOf` — 규칙을 두 벌 만들지 않는다
- `bets → betting-events` **배럴** import 를 열지 않는다
- 조회 실패는 조용히 넘어간다 (알약만 빠진다)
- `AbortSignal` 을 넘긴다
- 목업으로 승리 · 무승부 · 미정산 · 취소 네 경우를 본다

---

## 1. 왜 이 작업이 필요한가

`-824` 가 이벤트 목록·상세에 결과 알약을 붙였고 `-837` 이 내 참가 내역 카드에 `무승부` 를
붙였다. **승리 팀만 빠져 있다.** 같은 경기를 이벤트 목록은 `롯데 승리` 라고 부르는데 내
참가 내역 카드는 아무 말도 하지 않는다.

`-837` 이 못 붙인 이유는 내 참가 내역 응답(`GET /users/{userId}/claims`)에
`winningOptionIndex`(번호)만 있고 `options[]` 가 없어서였다. 그 커밋 메시지는 *"BE 에
`winningOptionLabel` 을 요청하고 그때 붙인다"* 라고 적었는데 — **그 판단이 틀렸다.**

`-823` 이 `winningOptionIndex` 를 공개 목록 응답에 실었고, 그 응답에는 원래 `options[]`
(라벨)가 있다. 게다가 `-634` 가 만든 `mine=placed` 필터가 있다. 즉 **BE 변경 없이** 내가 건
정산 완료 이벤트를 선택지 라벨째로 받을 수 있다.

## 2. 현재 상태

| | 위치 |
|---|---|
| 무승부 알약 | `MyBetsPage.tsx` — `NO_WINNER_PILL`, `settlementType === 'NO_WINNER'` 일 때 시각 줄 다음 |
| 결과 판정 | `features/betting-events/lib/settlementResult.ts` — `settlementResultOf(status, winningOptionIndex, options)` → `winner` / `noWinner` / `none` |
| 팀 이름 | `features/betting-events/lib/optionLabel.ts` — `teamNameOf('한화 이글스 승')` → `한화 이글스` |
| 이벤트 목록 조회 | `publicBettingEventsAdapter.getPage(query, signal)` — `query.mine`·`status`·`size` 를 그대로 받는다 |
| 목업 | `MockBettingEventsAdapter` 가 `mine` 필터를 실제로 건다 (`mockBettingEventsAdapter.ts:496`) |
| 내 베팅 조회 | `MyBetsPage` 의 `useEffect` 하나 — `betsAdapter.getMyBets(userId, {page, size}, signal)` |

**없는 것**: 내 베팅 화면에서 이벤트 선택지 라벨을 아는 수단.

## 3. 무엇을 할 것인가

**파일 하나만 고친다** — `fe/src/features/bets/components/MyBetsPage.tsx`.

### 3-1. 승자 맵을 한 번 읽는다

```ts
// 기존 목록 effect 와 별개. page 가 바뀌어도 다시 읽지 않는다.
const [winners, setWinners] = useState<ReadonlyMap<string, string>>(EMPTY)

useEffect(() => {
  const controller = new AbortController()
  void publicBettingEventsAdapter
    .getPage({ page: 1, size: 100, mine: 'placed', status: 'SETTLED' }, controller.signal)
    .then(
      (page) => { /* eventId → 승리 팀 이름 으로 접어 setWinners */ },
      () => { /* 조용히 둔다 — 알약만 안 뜬다 */ },
    )
  return () => controller.abort()
}, [userId])
```

- **키는 `[userId]` 다.** 내 베팅 목록의 쪽을 넘길 때마다 다시 읽지 않는다. 승자는 쪽과
  무관하고, 한 번 정산된 경기의 결과는 바뀌지 않는다.
- **맵에는 `winner` 만 담는다.** 무승부는 `-837` 이 이미 `settlementType` 으로 그리고 있어
  두 경로가 같은 말을 두 번 하면 안 된다.
- 값은 `teamNameOf(result.option.label)` 까지 접어서 넣는다. 화면이 라벨을 다시 깎지 않는다.
- **실패·중단은 빈 맵.** 알약만 빠지고 카드는 지금 그대로다.

### 3-2. 카드에 알약을 그린다

`MyBetRow` 의 무승부 알약 자리(시각 줄 다음)에서 갈래를 하나 늘린다.

| 조건 | 화면 |
|---|---|
| `settlementType === 'NO_WINNER'` | `무승부` (지금 그대로) |
| `winners.get(bet.eventId)` 가 있다 | **`{팀 이름} 승리`** — 네이비 채움 |
| 그 외 | 아무것도 안 그린다 |

알약 모양은 `-837` 과 같은 규칙으로 **값만 맞춘다**. 팀 이름은 길이가 데이터에 달렸으므로
`BettingEventCard` 처럼 `max-w-full truncate` 를 **가져온다** — `무승부` 세 글자 고정이라
뺐던 것이 `-837` 의 판단이었다.

**🔴 면색은 네이비가 아니라 구단 대표색이다. 단 적중한 줄만 그렇다** (2026-09-21 사용자
결정, 구현 중 한 번 좁혔다). 이벤트 카드의 `RESULT_PILL` 은 네이비지만 여기서는 **내가 맞힌
경기만** 승리 팀 색으로 채우고, 빗나간 경기의 승자는 무승부와 같은 중립색으로 둔다.

**색이 곧 "내가 맞혔다" 는 뜻이 된다.** 카드를 훑을 때 색이 있는 줄이 내가 맞힌 줄이라,
경기 결과와 내 성적을 한 번에 읽는다. 빗나간 줄까지 칠하면 색이 그 뜻을 잃는다.

- 색은 `teamColorOf(팀 이름)` — **이 화면이 이미 import 하고 있는 함수다**(적중/빗나감 공이
  쓴다). 새 의존성이 없다
- 구단색은 디자인 토큰이 아니라 **데이터**라 클래스가 아니라 인라인 `style` 로 채운다. 같은
  파일의 공 색이 이미 그렇게 한다
- **모르는 팀이면 네이비로 떨어진다.** ⚠️ **정상 경로로는 여기 오지 않는다** — 관리자 폼이
  `KBO_TEAMS` 축약명 드롭다운이고(`-694`) 워커도 축약명이라 라벨이 색표 열쇠와 같다.
  그래도 두는 것은 `teamColorOf` 가 `undefined` 를 주면 **배경이 투명해져 흰 글자가
  사라지고**, BE 의 `labels` 검증이 길이만 보므로 API 직접 호출에는 아무 문자열이나 들어오기
  때문이다
- 글자는 흰색이다. 대비는 `teamColor.ts` 가 실측해 적어 두었다 — **한화만 AA 미달(3.37)** 이고
  원색 유지가 2026-09-16 팀 결정이다. 알약 안에 팀 이름이 글자로 같이 있어 색이 유일한 전달
  수단이 아니라는 근거도 그대로 적용된다

⚠️ **이벤트 목록 카드(`BettingEventCard`)의 알약은 이 티켓에서 건드리지 않는다.** 같은 색
변경을 그쪽에도 하기로 했지만 **별도 티켓**이다(사용자 결정). 그래서 두 화면의 알약 색이 잠시
다르다 — 의도된 상태다.

### 3-2-1. 적중한 줄은 맵을 보지 않는다 (구현 중 추가)

**계획에 없던 갈래를 하나 넣었다.** 적중(`isHit === true`)이란 곧 *내가 고른 쪽이 이겼다* 는
뜻이라 승자 이름이 이미 그 줄 안(`optionLabel`)에 있다. 맵은 **다른 응답**이라, 두 응답이
어긋나면 카드가 "적중" 이라 말하면서 다른 팀을 승자로 부르는 자기모순이 된다.

목업에서 실제로 그렇게 나왔다 — 참가 내역 목업과 이벤트 목업이 각자 승자를 만들기 때문이고
(`mockWinningOptionIndex` 주석이 적어 둔 알려진 괴리), 고치려면 다른 feature 의 목업 두 개를
건드려야 하는데 그쪽은 적중률·공 개수 같은 다른 계약을 떠받치고 있다.

`const winnerName = bet.isHit === true ? teamNameOf(bet.optionLabel) : winner` 한 줄이고,
**실서버에서도 이쪽이 더 옳다** — 적중 판정과 이름이 같은 응답에서 오므로 어긋날 수 없다.

### 3-3. 경계는 기존 방식 그대로

`MyBetsPage` 는 이미 **배럴이 아니라 파일을 직접** 가리키고 있다 (`teamColor.ts`,
`-735` 주석). 여기에 세 개가 는다 — `publicBettingEventsAdapter` · `settlementResult` ·
`optionLabel`. 셋 다 `features/bets` 를 import 하지 않아 **파일 수준 순환이 없다**(확인함).

그 주석의 *"소비처가 둘이 되면 재수출 파일로 모은다"* 는 **`features/bets` 안에서
`betting-events` 를 쓰는 파일이 둘이 되면**으로 읽는다. 지금도 `MyBetsPage` 하나뿐이라
재수출 파일(`game-info/lib/teamAccent.ts` 방식)은 만들지 않는다. 주석에 이 판단을 적는다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 승리 | 목업으로 `/account/bets` — 정산되고 승자가 있는 내 베팅 줄에 `{팀} 승리` |
| 2. 적중/미적중 양쪽 | 내가 맞힌 줄과 빗나간 줄 **둘 다** 같은 승자 이름이 뜨는지 (빗나간 줄이 이 티켓의 핵심) |
| 3. 무승부 | `-837` 알약이 그대로 뜨고 `승리` 가 겹쳐 뜨지 않는지 |
| 4. 미정산·취소 | 아무것도 안 그리는지 |
| 5. 조회 실패 | `publicBettingEventsAdapter.getPage` 를 일시로 reject → 알약만 빠지고 목록은 정상 (원복) |
| 6. 쪽 이동 | 2쪽으로 갔다 와도 이벤트 조회가 다시 나가지 않는지 (네트워크 탭) |
| 7. 구단색 | 승리 팀 색으로 채워지는지 · 색표에 없는 라벨(관리자 수동 생성)은 네이비로 떨어지는지 |
| 8. 375px | 긴 팀 이름이 카드를 밀지 않는지 (`truncate`) |
| 9. 정적 검사 | MR 직전 `pnpm --filter fe lint` · `typecheck` 각 한 번 |

## 5. 하지 않을 것

- **BE 응답 변경** (`winningOptionLabel`) — 필요 없어졌다
- 이벤트 목록·상세 화면 (`-824` 가 이미 함). **그쪽 알약의 구단색 적용도 별도 티켓이다**
- 적중/빗나감 표시·적중률 원그래프 — 이미 있다
- `features/bets` 안에 `betting-events` 재수출 파일 만들기 (위 3-3)
- `settlementResultOf`·`teamNameOf` 를 공용 폴더로 옮기기 — 소유는 `betting-events` 다
- 쪽마다 이벤트를 다시 읽거나 줄마다 상세를 조회하는 것 (N+1)

## 6. 열린 질문 · 위험

1. **`size` 상한 100.** 정산된 내 이벤트가 100건을 넘기면 오래된 줄에 알약이 안 붙는다.
   티켓에 적어 둔 대로 상한 쪽을 택한다 — 줄마다 상세 조회는 페이지당 최대 20요청이다.
2. **목업에 "빗나간 정산 베팅" 씨앗이 있는지 확인이 필요하다.** 없으면 검증 2번을 채울 수
   없어 `mockEventSeeds`/`mockBetsAdapter` 에 씨앗을 **한 줄 추가**해야 할 수 있다
   (`-824` 가 무승부 씨앗을 같은 이유로 넣었다). 구현 첫 단계에서 확인하고, 추가가 필요하면
   알린다.
