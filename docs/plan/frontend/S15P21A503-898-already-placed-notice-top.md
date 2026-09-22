# S15P21A503-898 · 베팅 상세에서 이미 참여한 경기임을 화면 맨 위에서 알린다

| | |
|---|---|
| 티켓 | [S15P21A503-898](https://ssafy.atlassian.net/browse/S15P21A503-898) · 작업 · `FE` · Medium · SP 1 |
| 브랜치 | `feature/S15P21A503-898-already-placed-notice-top` (`develop` @ `79214232`, 2026-09-22) |
| 담당 | 임지영 |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) `[DESIGN] 서비스 UX 흐름 및 UI 디자인 개선` |
| 관련 | [-647](https://ssafy.atlassian.net/browse/S15P21A503-647) (이미 참여 판정을 넣은 티켓) · [-742](https://ssafy.atlassian.net/browse/S15P21A503-742) (마감 안내를 카드 위로 올린 티켓) |

**완료 기준**

1. 이미 참여한 경기 상세에 들어가면 **스크롤 없이** 경기 제목 바로 아래에서 안내가 보인다
2. 안내 · AI 정보 길잡이 · 선택지·배당 카드 순서가 **마감 분기와 같다** (길잡이가 두 번 그려지지 않는다)
3. 참여하지 않은 경기 · 마감된 경기 · 비로그인 화면은 그대로다
4. `pnpm --filter fe lint` · `pnpm --filter fe typecheck` 통과

---

## 1. 왜 이 작업이 필요한가

담당자가 유저테스트 중 지적했다.

> 상세 페이지 **아래 카드(베팅 금액 입력란)에만** 참여했다고 뜬다. 바로 들어갔을 때 참여한
> 거구나 잘 보이게 맨 위에 안내 문구를 달자.

지금 이미 참여한 경기의 상세는 이 순서로 그려진다.

```text
경기 제목 · 마감/시작 시각
  └ 선택지·배당 카드   ← 상태 뱃지 + 풀/인원 + 배당 패널. 화면 한 판을 다 쓴다
  └ AI 정보 길잡이
  └ "이미 참여한 경기예요" 안내   ← 여기까지 내려와야 보인다
```

**문제는 문구가 아니라 자리다.** 문구(`이미 참여한 경기예요. 한 경기에 한 번만 걸 수 있어요.`)와
모양은 이미 있다 — 배당 패널 하나가 화면 높이를 다 먹어서 그 아래로 밀려나 있을 뿐이다.

같은 화면의 **마감 안내는 이미 카드 위에 있다.** [-742](https://ssafy.atlassian.net/browse/S15P21A503-742)
가 *"배당을 다 내려 읽은 뒤에야 못 건다는 것을 알았다"* 는 이유로 올렸고, 그때 쓴 주석이 지금
`PublicEventDetail.tsx:449` 에 이렇게 남아 있다.

> ⚠️ **빨간 경고 면을 쓰지 않는다.** (…) 아래 "이미 참여" 안내와 같은 모양으로 둬서 *못 거는
> 이유*가 한 종류로 읽히게 한다.

**모양은 맞췄는데 자리는 안 맞췄다.** 둘 다 "지금 이 경기에 걸 수 없다"는 같은 종류의 사실인데,
한쪽은 제목 밑에서 바로 읽히고 다른 한쪽은 스크롤해야 나온다. 이 티켓은 그 어긋남을 없앤다.

## 2. 현재 상태

문제가 되는 곳은 파일 하나, 분기 하나다.

`fe/src/features/betting-events/components/PublicEventDetail.tsx`

| 위치 | 분기 | 지금 순서 |
|---|---|---|
| `BettingSection` `:437` | `gate.kind === 'BLOCKED'` (마감·정산·취소) | 안내 → `AiInfoLinkSlot` → `OptionsCard showAiLink={false}` |
| `InlineBetForm` `:692` | `alreadyPlaced` | `OptionsCard`(길잡이 포함) → 안내 |

두 분기가 **정반대 순서**로 같은 종류의 사실을 말하고 있다.

- 판정은 `useBetSubmission` 의 `alreadyPlaced`(`existingBetStatus !== null && !== 'REJECTED'`)다.
  진입 시 `findMyBetStatus` 가 채운다 — **이 티켓은 판정을 건드리지 않는다.**
- `OptionsCard` 는 `showAiLink` prop 을 이미 갖고 있다 (`:391`, 기본값 `true`). 마감 분기가
  길잡이를 자기가 그리면서 카드 쪽을 끄는 데 쓴다. **새로 만들 것이 없다.**

## 3. 무엇을 할 것인가 — 파일 하나, JSX 순서 하나

```text
fe/src/features/betting-events/components/PublicEventDetail.tsx   (alreadyPlaced 분기만)
```

`InlineBetForm` 의 `alreadyPlaced` early return 을 마감 분기와 같은 순서로 맞춘다.

```text
안내 상자 (그대로)
  ↓
<AiInfoLinkSlot event={event} />
  ↓
<div className="mt-4"><OptionsCard … showAiLink={false} /></div>
```

- 안내 상자의 **문구 · 클래스 · `role="status"` · 내 참가 내역 링크는 손대지 않는다.**
  서버 409 문구(`app/api/client.ts` 의 `BET_ALREADY_PLACED`)와 짝을 맞춰 둔 것이라
  ([-417](https://ssafy.atlassian.net/browse/S15P21A503-417)) 여기서 바꾸면 경로에 따라 말이 달라진다.
- 맨 위로 올라가면서 `mt-4` 가 필요 없어진다 — 마감 분기의 안내와 같이 여백 없이 시작한다.
  대신 뒤따르는 `OptionsCard` 가 `mt-4` 를 받는다 (마감 분기와 동일).
- `showAiLink={false}` 를 빠뜨리면 **길잡이가 두 번 그려진다.** 완료 기준 2에 넣어 둔 이유다.
- 왜 길잡이까지 올리는가 — 담당자 결정(2026-09-22). 마감 분기와 **완전히 같은 순서**로 둬서
  "못 거는 이유 → 다음에 할 일 → 참고 숫자" 라는 한 가지 읽는 순서만 남긴다.

## 4. 검증

목업 어댑터로 확인한다. `.env` 의 `VITE_BETS_ADAPTER` / `VITE_BETTING_EVENTS_ADAPTER` 값에 따라
`mockBetsAdapter` 가 내 베팅 목록을 주므로, 이미 건 이벤트를 골라 상세로 들어간다.

| 단계 | 확인 방법 |
|---|---|
| 1. 이미 참여한 `OPEN` 경기 상세 진입 | 첫 화면(스크롤 0)에 안내 상자가 보인다 |
| 2. 같은 화면 | 안내 → 길잡이 → 배당 카드 순서. 길잡이가 하나뿐이다 |
| 3. 참여하지 않은 `OPEN` 경기 | 베팅 폼이 그대로 열린다 (변화 없음) |
| 4. 마감된 경기 | 마감 안내 화면이 그대로다 (변화 없음) |
| 5. 좁은 화면(375px) | 안내 상자가 접히지 않고 읽힌다 |
| 6. MR 직전 1회 | `pnpm --filter fe lint` · `pnpm --filter fe typecheck` |

## 5. 하지 않을 것

- **안내에 "무엇에 얼마를 걸었는지" 를 넣지 않는다.** 진입 조회(`findMyBetStatus`)는 `BetStatus`
  하나만 주고 선택지·금액을 안 준다. 넣으려면 조회를 늘려야 하는데 그건 다른 티켓이다.
  지금도 `내 참가 내역 보기` 링크가 그 화면으로 보낸다.
- **문구를 고치지 않는다.** 서버 409 문구와 짝이다 (§3).
- **`alreadyPlaced` 판정 · `useBetSubmission` · `findMyBetStatus` 를 건드리지 않는다.**
- **마감 분기를 건드리지 않는다.** 이 티켓은 참여 분기를 그쪽에 맞추는 일이다.
- BE · 컨트랙트 · 다른 화면은 범위 밖이다.

## 6. 열린 질문

**이미 참여했는데 경기가 마감된 경우 안내가 "마감" 하나만 뜬다.** `BettingSection` 이 `BLOCKED` 를
먼저 걸러 `AuthedBetting` 까지 내려가지 않기 때문이다 — 참여 여부를 아예 조회하지 않는다.
이 티켓 **전부터 그랬고 이 변경으로 달라지지 않는다.** 정산 전 "내가 걸었나" 를 상세에서 바로
확인하고 싶다는 요구가 있으면 별도 티켓으로 잡는다 (조회를 한 겹 더 태워야 해서 SP 가 다르다).
