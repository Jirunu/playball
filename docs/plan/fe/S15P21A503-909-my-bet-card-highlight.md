# S15P21A503-909 · [FE] 베팅 상세에서 내가 건 팀의 선택지 카드를 구단색으로 칠한다

| | |
|---|---|
| 티켓 | [S15P21A503-909](https://ssafy.atlassian.net/browse/S15P21A503-909) (relates to [S15P21A503-898](https://ssafy.atlassian.net/browse/S15P21A503-898)) |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) · [DESIGN] 서비스 UX 흐름 및 UI 디자인 개선 |
| 브랜치 | `feature/S15P21A503-909-my-bet-card-highlight` (base `origin/develop` @ `53fe4b27`) |
| 담당 | 임지영 (FE) |
| 상태 | 진행 중 |
| 완료 기준 | 베팅 중·마감·정산된 경기 상세에서, 로그인한 사용자가 건 선택지 카드가 구단색으로 채워지고 상단 안내 상자에 "○○에 베팅했어요." 한 줄이 붙는다. 거절된 베팅·조회 실패·비로그인이면 지금처럼 그린다 |

## 1. 왜 이 작업이 필요한가

`-898` 로 "이미 참여한 경기예요" 안내가 화면 맨 위로 올라왔다. 그런데 **어느 팀에 걸었는지는 여전히 안 보인다.** 이미 건 경기에서 선택지 카드는 표시 전용 모드라 두 카드가 똑같이 테두리만 구단색이다. 확인하려면 "내 참가 내역"으로 나가야 한다.

마감·정산된 경기는 더하다. 정산이 끝난 경기를 연 사람이 가장 궁금한 것은 *"내가 뭘 걸었고, 맞혔나"* 인데, 지금은 "승리" 뱃지만 있고 내 선택은 없다.

## 2. 현재 상태

| | 베팅 중 · 이미 건 경기 | 마감 · 정산된 경기 |
|---|---|---|
| 분기 | `InlineBetForm` 의 `alreadyPlaced` 가지 ([PublicEventDetail.tsx:698](../../../fe/src/features/betting-events/components/PublicEventDetail.tsx)) | `BettingSection` 의 `gate.kind === 'BLOCKED'` 가지 ([PublicEventDetail.tsx:437](../../../fe/src/features/betting-events/components/PublicEventDetail.tsx)) |
| 내 베팅 조회 | **한다** — `AuthedBetting` 이 `findMyBetStatus` 를 부른다 | **안 한다** — 이 가지는 로그인 여부도 보지 않는다 |
| 조회가 돌려주는 것 | `BetStatus \| null` — **`optionIndex` 를 버린다** | — |
| 카드 모양 | `OPTION_IDLE` (테두리만 구단색) | `OPTION_IDLE` |

알게 된 것:

- 내 베팅 목록(`MyBet`, [bets/model/types.ts:295](../../../fe/src/features/bets/model/types.ts))에 **`optionIndex` 가 이미 있다.** `findMyBetStatus` 가 `betStatus` 만 골라 내보낼 뿐이다 → **BE 변경 없이 FE 만으로 된다.**
- "이미 걸었다" 의 판정 규칙(`REJECTED` 는 제외)은 지금 [useBetSubmission.ts:223](../../../fe/src/features/bets/hooks/useBetSubmission.ts) 한 줄에만 있다. 마감 가지에서도 같은 판정이 필요해지므로 **이 규칙을 한 곳으로 옮겨야** 두 화면이 거절된 베팅을 다르게 세지 않는다.
- `EventOddsPanel` 의 "승리" 뱃지는 `bg-navy` 다. 주석이 *"정산된 경기는 표시 전용이라 뱃지가 구단색으로 꽉 찬 카드 위에 올라갈 일이 없다"* 고 가정한다 ([EventOddsPanel.tsx](../../../fe/src/features/betting-events/components/EventOddsPanel.tsx) `isWinner` 주석). **이번 작업이 그 가정을 깬다** — 내가 건 팀이 이기면 네이비 뱃지가 구단색 면 위에 올라간다 (롯데처럼 네이비 계열 팀이면 안 보인다).

## 3. 무엇을 할 것인가

### 3-1. `fe/src/features/bets/lib/findMyBetStatus.ts` → `findMyBet.ts` — 찾은 줄을 통째로 돌려준다

- `findMyBetStatus(...) → BetStatus | null` 를 `findMyBet(...) → MyBet | null` 로 바꾼다. 실패를 삼키고 막지 않는 동작은 그대로다.
- 같은 파일에 순수 함수 `isPlacedBet(status: BetStatus): boolean` 을 둔다 — `REJECTED` 제외 규칙의 **유일한 자리**.
- 파일 이름도 `findMyBet.ts` 로 맞춘다 (`git mv`, 열린 질문 1 에서 결정).

### 3-2. `fe/src/features/bets/hooks/useBetSubmission.ts` — 규칙을 가져다 쓴다

- `alreadyPlaced = existingBetStatus !== null && isPlacedBet(existingBetStatus)` 로 한 줄만 바꾼다. 입력 타입(`existingBetStatus`)은 **그대로 둔다** — 훅은 돈이 움직이는 절차라 표시용 값을 넣지 않는다.

### 3-3. `fe/src/features/betting-events/components/EventOddsPanel.tsx` — 표시 전용 카드를 채운다

- prop `myOptionIndex?: number | null` 추가. 표시 전용(`onSelect` 없음)일 때만 쓴다.
- 해당 카드는 **고른 카드와 같은 모양**으로 채운다 — 구단색 면 + 흰 글씨, 구단색을 모르면 `bg-navy`. 새 색을 만들지 않고 `OPTION_SELECTED` 와 기존 `tone` 계산을 그대로 쓴다.
- **카드에 뱃지는 붙이지 않는다** (2026-09-23 결정). 글자는 3-4 의 상단 안내가 맡는다 — 아래 "색만으로 전달하지 않는다" 참고.
- "승리" 뱃지는 **채워진 카드 위에서는** `bg-n-0 text-navy` 로 뒤집는다. 비어 있는 카드에서는 지금처럼 `bg-navy text-n-0`. 위 `isWinner` 주석의 가정을 고쳐 쓴다.

> **색만으로 전달하지 않는다** (`fe/docs/conventions/coding.md:63` · `fe/AGENTS.md:61`).
> 카드 채움은 색이므로, 같은 사실을 **이미 있는 안내 상자에 글자로** 적는다 (3-4). 카드 안에
> 화면 낭독기 전용 글자를 따로 넣지 않는다 — 안내 상자가 `role="status"` 이고 카드보다 먼저
> 읽혀서 같은 말이 두 번 나온다.

### 3-4. `fe/src/features/betting-events/components/PublicEventDetail.tsx` — 두 가지에서 넘긴다

- `OptionsCard` 에 `myOptionIndex` prop 을 추가해 패널로 흘린다.
- **베팅 중 · 이미 건 경기**: `AuthedBetting` 이 받은 `MyBet` 에서 `betStatus` 는 지금처럼 훅으로, `optionIndex` 는 `InlineBetForm` → `alreadyPlaced` 가지의 `OptionsCard` 로 넘긴다.
- **마감 · 정산된 경기**: `BLOCKED` 가지에서 `useAuth()` 의 `user` 가 있을 때만 `findMyBet` 을 부른다. 같은 파일 안의 작은 훅(`useMyPlacedOption(userId | null, eventId)`, `AbortController` 로 정리)으로 둔다. 비로그인·로딩 중에는 요청을 보내지 않는다.
  - 조회 결과를 기다리는 동안 카드는 **지금처럼 그린다.** 답이 오면 그 카드만 채워진다. 마감 화면을 이 조회 때문에 늦추지 않는다.
- **상단 안내 상자에 한 줄**: 두 가지 모두 안내 상자(`border-navy bg-n-50`) 안에 `${teamNameOf(label)}에 베팅했어요.` 를 붙인다.
  - 베팅 중 가지: 첫 줄 *"이미 참여한 경기예요. 한 경기에 한 번만 걸 수 있어요."* 는 **그대로 둔다** — 서버 409 문구(`BET_ALREADY_PLACED`)와 맞춘 것이다 (`-417`). 그 아래 줄로 붙이고, "내 참가 내역 보기" 링크는 맨 아래.
  - 마감 가지: 지금은 `<p>{gate.reason}</p>` 하나다. 같은 상자 안에 둘째 줄로 붙인다. 내 베팅이 없거나 못 찾으면 둘째 줄 없이 지금과 같다.
  - 팀 이름은 결과 줄과 같은 `teamNameOf` 로 만든다 — 같은 선택지를 두 줄이 다르게 부르지 않게.

## 4. 검증

`pnpm fe:dev` + 목업 어댑터로 확인한다.

1. 베팅 중 경기에 이미 건 상태로 상세 진입 → 건 카드만 구단색으로 채워지고, 안내 상자에 "○○에 베팅했어요." 가 있다
2. 마감된 경기(로그인) → 같은 모양 + 마감 사유 아래 같은 줄. 비로그인으로 보면 지금과 같고, 네트워크 탭에 내 베팅 조회가 **안 나간다**
3. 정산된 경기에서 내가 건 팀이 이긴 경우 → 채워진 카드 위 "승리" 뱃지가 흰 바탕으로 읽힌다. 진 경우 → 내 카드는 채워지고 "승리" 는 다른 카드에 네이비 뱃지
4. 거절(`REJECTED`)된 베팅이 있는 경기 → 칠하지 않고 안내 줄도 없이 베팅 폼이 열린다 (지금 동작 유지)
5. 구단색 표에 없는 팀 라벨 → 네이비 면
6. 375px 폭에서 안내 상자 줄바꿈이 깨지지 않는다
7. MR 직전 `pnpm lint` · `pnpm typecheck` 각 한 번 + CI 재현 절차(`fe.build.args` 로 빌드 후 `/api/v1` 번들 grep)

## 5. 하지 않을 것

- **이번 세션에 방금 건 경우**는 건드리지 않는다. 그때는 고른 카드가 이미 채워져 있고 접수 영수증이 뜬다 — 지금 동작 그대로
- 카드에 "내 베팅" 같은 뱃지를 붙이지 않는다 (2026-09-23 결정)
- 목록 카드(`BettingEventCard`)·내 참가 내역 화면에는 적용하지 않는다
- BE·API 변경 없음. 101번째보다 오래된 베팅을 못 찾는 한계(`LOOKUP_SIZE = 100`)도 그대로 둔다 — 못 찾으면 지금처럼 그릴 뿐이다
- 진 쪽 카드를 흐리게 하는 등 명암으로 결과를 말하는 표현은 넣지 않는다

## 6. 열린 질문

1. ~~파일명~~ → `findMyBet.ts` 로 함께 바꾼다 (2026-09-23 결정).
2. ~~뱃지 문구~~ → 뱃지 없음. 상단 안내 한 줄로 결정 (2026-09-23).
