# S15P21A503-909 · [FE] 베팅 상세에서 내가 건 팀의 선택지 카드를 구단색으로 칠한다 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-909](https://ssafy.atlassian.net/browse/S15P21A503-909) |
| 브랜치 | `feature/S15P21A503-909-my-bet-card-highlight` |
| 계획서 | [`docs/plan/fe/S15P21A503-909-my-bet-card-highlight.md`](../../plan/fe/S15P21A503-909-my-bet-card-highlight.md) |
| 한 줄 요약 | 이미 건 경기(베팅 중·마감·정산)의 상세에서 내가 건 선택지 카드가 구단색으로 채워지고, 상단 안내 상자에 "○○에 베팅했어요." 가 붙는다 |

## 0. 개념 정리

- **선택지 카드** — 상세 화면 "참여 현황" 아래 팀별 카드 두 장. 베팅할 수 있을 때는 라디오로 고르고(고른 카드는 구단색으로 채워짐), 그 밖에는 **표시 전용**이라 테두리만 구단색이다.
- **이미 건 경기** — 내 베팅 목록에 이 경기가 있고 상태가 `REJECTED` 가 아닌 경우. 거절된 베팅은 체인에 안 들어갔고 다시 걸 수 있으므로 "건 것" 으로 치지 않는다.
- **마감 가지** — `resolveBetGate` 가 `BLOCKED`(마감·정산·취소)를 준 경우. 전에는 이 가지에서 내 베팅을 조회하지 않았다.

## 1. 구조 — 무엇이 어디에 바뀌었나

```
fe/src/features/
├─ bets/
│  ├─ lib/findMyBetStatus.ts → findMyBet.ts   찾은 MyBet 을 통째로 반환 + isPlacedBet (REJECTED 제외 규칙의 유일한 자리)
│  └─ hooks/useBetSubmission.ts              alreadyPlaced 가 isPlacedBet 을 쓴다
└─ betting-events/components/
   ├─ EventOddsPanel.tsx                     myOptionIndex prop — 표시 전용 카드를 채움. 채워진 카드 위 "승리" 뱃지 반전
   └─ PublicEventDetail.tsx                  두 가지에서 myOptionIndex 전달 + 안내 한 줄(MyBetLine) + 마감 가지 조회 훅
```

데이터 흐름:

| 가지 | 내 베팅을 어디서 아나 | 카드 | 안내 상자 |
|---|---|---|---|
| 베팅 중 · 이미 건 경기 | `AuthedBetting` 진입 조회(`findMyBet`) → `InlineBetForm` | `OptionsCard myOptionIndex` | "이미 참여한 경기예요…" 아래 한 줄 |
| 마감 · 정산 · 취소 | `useMyPlacedOption` (로그인했을 때만) | `OptionsCard myOptionIndex` | 마감 사유 아래 한 줄 |
| 비로그인 · 못 찾음 · 거절 | — | 지금과 같음 | 지금과 같음 |

BE·API 변경은 없다. 내 베팅 목록 응답(`MyBet`)에 `optionIndex` 가 이미 있었고, `findMyBetStatus` 가 상태만 골라 버리고 있었다.

## 2. 코드

### `bets/lib/findMyBet.ts`

- `findMyBet(userId, eventId, signal) → MyBet | null`. 실패를 삼키고 `null` 을 주는 동작(막지 않는다 · 거부하지 않는다)은 그대로다.
- `isPlacedBet(status)` — `status !== 'REJECTED'`. 베팅 폼 잠금과 카드 칠하기가 **같은 함수**를 부른다. 각자 적으면 거절된 베팅이 한쪽에서만 "건 것" 으로 보인다.
- 파일명도 함수명에 맞춰 `git mv` 했다 (부르는 곳 2곳).

### `bets/hooks/useBetSubmission.ts`

`alreadyPlaced = existingBetStatus !== null && isPlacedBet(existingBetStatus)` 한 줄. 입력 타입(`existingBetStatus`)은 그대로 — 훅은 돈이 움직이는 절차라 표시용 값(`optionIndex`)을 넣지 않았다. 호출부가 `existingBet?.betStatus ?? null` 로 넘긴다.

### `betting-events/components/EventOddsPanel.tsx`

- `myOptionIndex` 는 **표시 전용일 때만** 쓴다(`mine = !selectable && …`). 고를 수 있는 화면에서는 `selected` 가 같은 모양을 그린다.
- `filled = selected || mine` 로 채움·라벨 색을 한 번에 정한다. 채운 카드 모양은 `OPTION_SELECTED` 와 기존 `tone` 계산 그대로 — 새 색을 만들지 않았다. 구단색을 모르면 네이비 면.
- **카드에 뱃지를 붙이지 않았다** (2026-09-23 결정). 대신 아래 안내 한 줄이 글자를 맡는다.
- "승리" 뱃지: 채워진 카드 위에서는 `bg-n-0 text-navy`, 아니면 기존 `bg-navy text-n-0`. 전에는 *"정산된 경기의 카드는 채워질 일이 없다"* 는 가정이었는데 이번 작업이 그걸 깬다 — 네이비 계열 구단 면 위의 네이비 뱃지가 안 보이게 된다. 주석도 고쳤다.

### `betting-events/components/PublicEventDetail.tsx`

- `MyBetLine` — `${teamNameOf(label)}에 베팅했어요.` 결과 줄과 같은 `teamNameOf` 를 쓴다. 모르는 번호면 안 그린다.
  - **색만으로 전달하지 않는다** (`fe/docs/conventions/coding.md:63`). 카드 채움과 같은 사실을 글자로 적는 자리다. 안내가 카드보다 먼저 읽히므로 카드 안에 화면 낭독기용 글자를 따로 두지 않았다.
  - 베팅 중 가지의 첫 줄 *"이미 참여한 경기예요…"* 는 서버 409 문구와 맞춘 것이라 건드리지 않고 그 아래에 붙였다.
- `useMyPlacedOption(userId | null, eventId)` — 마감 가지 전용. `userId === null` 이면 요청하지 않는다. `AbortController` 로 정리하고, 답에 `userId`·`eventId` 를 함께 적어 로그아웃·경기 이동 뒤에 이전 값이 비치지 않게 했다. 기다리는 동안은 `null` 이라 카드가 지금처럼 그려진다.
  - 훅은 `BettingSection` 의 조기 반환보다 위에서 부르고, 인자로 `gate.kind === 'BLOCKED' && user !== null` 일 때만 id 를 준다.
- 마감 가지의 안내는 `<p>` 하나에서 같은 클래스의 `<div>` 안 `<p>` + `MyBetLine` 으로 바꿨다. 내 베팅이 없으면 모양이 전과 같다.

## 3. 검증 결과

`fe-epic2`(5175) dev 서버 + 목업 어댑터(`user_001` 목업 세션)로 확인했다.

| # | 경우 | 결과 |
|---|---|---|
| 1 | 베팅 중 · 이미 건 경기 (`57` QUEUED, `56` CONFIRMED) | 건 카드만 채워짐, "두산에 베팅했어요." / "KIA에 베팅했어요." ✅ |
| 2 | 마감 · 정산된 경기 (`51`~`38`) | 건 카드 채워짐 + 마감 사유 아래 한 줄 ✅ |
| 3 | 정산 · 내가 진 경우 | 내 카드 채워짐, "승리" 는 상대 카드에 네이비 뱃지 ✅ |
| 3' | 정산 · 내가 이긴 경우 | 목업이 전부 진 경우라 **목업 승자를 잠시 뒤집어** 확인 — 채워진 삼성 카드(`rgb(7,76,161)`) 위 "승리" 뱃지 흰 바탕 ✅. 뒤집은 목업은 `git checkout` 으로 되돌렸다 |
| 4 | 거절된 베팅 (`55`·`54`) | 칠하지 않음, 안내 줄 없음 ✅ |
| 5 | 비로그인으로 `51` | 안내 줄 없음, 두 카드 모두 idle ✅ |
| 6 | 375px (`57`) | 안내 상자 세 줄이 깨지지 않음 ✅ |
| — | 콘솔 오류 | 없음 |

CI 재현 (저장소 루트, 각 한 번):

```
pnpm --filter @app/shared build    ✅
pnpm --filter fe lint              ✅ (oxlint 출력 없음)
pnpm --filter fe typecheck         ✅ (tsc -b)
fe.build.args(http) 로 pnpm --filter fe build   ✅ (500kB 청크 경고는 기존)
grep -rqF '/api/v1' fe/dist/assets              ✅ 번들 표지 있음 (assets js 812K)
```

## 4. 아직 안 끝난 것 / 남은 위험

- ⚠️ **취소된 경기에도 칠해진다** (`53`·`52` — "취소된 경기예요. / 키움에 베팅했어요."). 사실로는 맞다(걸었고 환불된다). 계획서에 따로 적지 않았던 경우라 기록해 둔다. 빼고 싶으면 `useMyPlacedOption` 호출 조건에 `event.status !== 'CANCELED'` 류를 더하면 된다.
- **"내가 이긴" 경우는 목업 데이터에 없다.** 위 3' 처럼 임시로 뒤집어 확인했다. 목업을 고치는 것은 이 티켓 범위 밖이라 두었다.
- **HTTP 어댑터로는 확인하지 못했다.** 목업은 네트워크 요청을 만들지 않아 "비로그인일 때 조회가 안 나간다" 는 코드(`userId === null` 조기 반환)로만 확인했다. 실제 BE 에서는 마감된 경기 상세에 들어갈 때마다 `GET /users/{id}/bets?page=1&size=100` 이 한 번 더 나간다.
- 101번째보다 오래된 베팅은 못 찾아 칠하지 않는다 (`LOOKUP_SIZE = 100`, 기존 한계 그대로).
- 이번 세션에 방금 건 경우는 손대지 않았다 — 고른 카드가 이미 채워져 있고 접수 영수증이 뜬다.
