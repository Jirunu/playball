# S15P21A503-911 · [FE] 베팅 상세에서 접수를 마친 뒤에는 선택지를 바꿀 수 없게 막는다 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-911](https://ssafy.atlassian.net/browse/S15P21A503-911) |
| 브랜치 | `bugfix/S15P21A503-911-lock-option-after-placed` (base `origin/develop` @ `300fba81`) |
| 계획서 | [`docs/plan/fe/S15P21A503-911-lock-option-after-placed.md`](../../plan/fe/S15P21A503-911-lock-option-after-placed.md) |
| 한 줄 요약 | 금액 칸을 잠그던 `canEditAmount` 로 선택지 카드와 `setSelected` 도 함께 잠갔다. 잠긴 동안 고른 칸은 -909 의 `myOptionIndex` 로 채운 채 남는다 |

## 0. 개념 정리

| 용어 | 뜻 |
|---|---|
| `canEditAmount` | `useBetSubmission` 이 주는 "지금 값을 고칠 수 있는가". 이미 참여·진행 중(발급·서명·접수)·다시 해도 소용없는 실패·접수 완료 넷 중 하나라도 해당하면 `false` |
| `onSelect` | `EventOddsPanel` 에 넘기면 라디오로 고를 수 있게 그리고, 안 넘기면 표시 전용으로 그린다 |
| `myOptionIndex` | -909 에서 생긴 prop. 표시 전용일 때 그 칸을 고른 칸처럼 구단색으로 채운다 |

## 1. 구조

```
InlineBetForm (PublicEventDetail.tsx)
 ├─ useBetSubmission()  ── canEditAmount ─┬─ 금액 입력칸 disabled   (전부터)
 │                                        ├─ setSelected 무시        (이번)
 └─ OptionsCard                           └─ onSelect / myOptionIndex (이번)
      └─ EventOddsPanel   onSelect 있음 → 라디오 / 없음 → 표시 전용 + myOptionIndex 채움
```

잠금 조건은 새로 만들지 않았다. **`canEditAmount` 하나**가 금액 칸·선택지·선택 setter 를 함께 잠근다.

## 2. 코드

### `fe/src/features/betting-events/components/PublicEventDetail.tsx`

```tsx
<OptionsCard
  myOptionIndex={canEditAmount ? null : selected}
  onSelect={canEditAmount ? selectAndSync : undefined}
  selected={selected}
  …
/>
```

- 열려 있을 때: 지금과 같다. `selected` 가 채우고 라디오로 고른다.
- 잠겼을 때: `onSelect` 가 빠져 표시 전용이 되고, 고른 칸을 `myOptionIndex` 로 넘겨 채운 채 둔다. 새로고침해서 `alreadyPlaced` 분기로 들어왔을 때(-909)와 **같은 모양**이다.
- 진행 중·터미널 실패에서도 같은 칸이 채워진다. 그 칸은 아직 "건" 칸은 아니지만, 전에도 고른 칸은 같은 색으로 채워져 있었으니 사용자가 보는 것은 달라지지 않는다.
- `alreadyPlaced` 분기 위 주석(“방금 건 경우는 여기 걸리지 않는다”)에 이번 잠금을 한 줄 덧붙였다.

### `fe/src/features/bets/hooks/useBetSubmission.ts`

반환하는 `setSelected` 가 `!canEditAmount` 면 바로 돌아온다. 화면이 `onSelect` 를 빼는 것에만 기대지 않으려는 것이다 — 다음에 이 훅을 쓰는 화면이 `onSelect` 를 늘 넘기더라도 같은 구멍이 다시 생기지 않는다.

## 3. 검증

| 항목 | 결과 |
|---|---|
| `pnpm --filter fe lint` (oxlint) | 통과, 경고 0 |
| `pnpm --filter fe typecheck` (`tsc -b`) | 통과 |
| 브라우저 확인 | 담당자가 실제 MetaMask 로 확인 (목업 어댑터, `wallet` 계정, `/events/59`) |

브라우저 확인은 Claude 가 하지 못했다. `접수 완료` 상태에 가려면 실제 지갑으로 서명해야 하고, 서명한 뒤 서명자를 다시 확인하는 단계(`recoverTypedDataSigner`)가 있어서 가짜 지갑으로는 통과하지 못한다. 그래서 담당자가 아래 항목을 직접 확인했다.

1. 접수 전에 선택을 바꾸면 지금처럼 바뀌고, 주소창 `?option=` 도 따라간다
2. 접수를 마친 뒤 반대 팀을 누르면 반응이 없다. 라디오가 없고, 건 팀 카드가 채워진 채 남고, "베팅 내용 확인" 도 건 팀 그대로다
3. 서명 창이 열려 있는 동안에는 선택지를 누를 수 없다
4. 서명을 취소하면 다시 고를 수 있다

## 4. 아직 안 끝난 것 / 남은 위험

- 범위 밖: 스크린샷에서 한화 카드의 `예상 배당 —` 표시는 이 티켓에서 다루지 않았다.
