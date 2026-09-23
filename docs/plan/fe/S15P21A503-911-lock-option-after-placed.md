# S15P21A503-911 · [FE] 베팅 상세에서 접수를 마친 뒤에는 선택지를 바꿀 수 없게 막는다

| | |
|---|---|
| 티켓 | [S15P21A503-911](https://ssafy.atlassian.net/browse/S15P21A503-911) |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) · [DESIGN] 서비스 UX 흐름 및 UI 디자인 개선 |
| 브랜치 | `bugfix/S15P21A503-911-lock-option-after-placed` (base `origin/develop` @ `300fba81`, -909 머지 후) |
| 담당 | 임지영 (FE) |
| 선행 | [S15P21A503-909](https://ssafy.atlassian.net/browse/S15P21A503-909) (blocks) — 읽기 전용 카드의 `myOptionIndex` |
| 완료 기준 | 접수 완료·진행 중·터미널 실패에서 선택지를 누를 수 없고, 고른 팀 카드는 구단색으로 채워진 채 남는다. 접수 전·재시도 가능 실패는 지금 그대로 |

## 1. 왜 이 작업이 필요한가

베팅 상세(`/events/:id`)에서 접수를 마치면 버튼은 `접수 완료` 로 잠기고 금액 칸도 잠기는데, **선택지 카드는 계속 눌린다.** 삼성에 걸고 한화를 누르면 오른쪽 "베팅 내용 확인" 이 "한화 5,000 P" 로 바뀌고 주소창 `?option=` 도 바뀐다.

서버로 다시 가는 요청은 없다 — `handleSubmit` 이 `placed` 에서 빠져나간다. 그래도 **화면이 실제로 건 팀과 다른 팀을 말한다.** 돈이 걸린 화면에서 가장 나쁜 종류의 표시 오류다.

## 2. 현재 상태

| 자리 | 지금 |
|---|---|
| `useBetSubmission.ts:231` `canEditAmount` | 이미 참여·진행 중·터미널 실패·**접수 완료** 넷을 다 본다. 금액 입력칸에만 쓰인다 |
| `useBetSubmission.ts:340` `setSelected` | 잠금 여부를 보지 않는다 |
| `PublicEventDetail.tsx:767` `OptionsCard` | `onSelect={selectAndSync}` 를 **조건 없이** 넘긴다 → `EventOddsPanel` 이 라디오로 그린다 |
| `PublicEventDetail.tsx:692` `alreadyPlaced` 분기 | *진입 시* 이미 건 경기만 읽기 전용으로 바꾼다. **이번 세션에 방금 건** 경우는 이 분기를 타지 않는다 (689–690행 주석이 그 사실을 적어 뒀다) |
| `EventOddsPanel` 읽기 전용 분기 | develop 에는 항상 `OPTION_IDLE`. **-909(진행 중, 미커밋)** 가 `myOptionIndex` 를 넣어 내가 건 칸을 `OPTION_SELECTED` + 구단색으로 채운다 |

`useBetSubmission` 을 쓰는 화면은 이제 상세 하나뿐이다 (`/events/:id/bet` 페이지는 없다). 고칠 곳도 하나다.

## 3. 무엇을 할 것인가

**-909 가 develop 에 머지된 뒤, 이 브랜치를 그 위로 올려서** 한다. 그 전에 코드를 쓰면 `EventOddsPanel` 의 같은 줄을 두 브랜치가 따로 고쳐 충돌한다.

1. `fe/src/features/betting-events/components/PublicEventDetail.tsx` — `InlineBetForm` 의 `OptionsCard`
   ```tsx
   <OptionsCard
     event={event}
     fetchedAt={fetchedAt}
     onSelect={canEditAmount ? selectAndSync : undefined}
     selected={selected}
     myOptionIndex={canEditAmount ? null : selected}
   />
   ```
   - 열려 있을 때: 지금과 같다 (`selected` 가 채운다)
   - 잠겼을 때: 라디오가 사라지고 `myOptionIndex` 가 고른 칸을 채운다 — 진입 시 이미 건 경기와 **같은 모양**
2. `fe/src/features/bets/hooks/useBetSubmission.ts` — 반환하는 `setSelected` 가 `!canEditAmount` 면 아무것도 하지 않는다. 화면이 `onSelect` 를 빼는 것에만 기대지 않는다 (다음 화면이 이 훅을 쓸 때 같은 구멍이 다시 안 생기게).
3. 689–690행 주석을 고친다 — "방금 건 경우는 폼에서 영수증이 뜨고, 선택지는 `canEditAmount` 로 잠긴다".

잠금 조건을 새로 적지 않는다. **`canEditAmount` 하나로** 금액 칸·선택지·`setSelected` 를 함께 막는다.

## 4. 검증

1. 접수 전 선택 변경 → 확인: 지금처럼 바뀌고 주소창 `?option=` 도 따라간다
2. 접수 완료 후 반대 팀 클릭 → 확인: 반응 없음, 라디오 없음, 건 팀 카드가 구단색으로 채워져 있음, "베팅 내용 확인" 이 건 팀 그대로
3. 서명 창이 열린 동안(진행 중) 클릭 → 확인: 반응 없음
4. 서명 취소(→ `idle`) 뒤 → 확인: 다시 고를 수 있다
5. 새로고침 → 확인: 진입 시 `alreadyPlaced` 분기로 가며 -909 모양 그대로
6. MR 직전 `pnpm --filter fe lint` · `pnpm --filter fe typecheck` 각 한 번

2·3 은 실제 지갑 서명이 필요하다. 헤드리스로 못 하면 목업 어댑터로 `placed` 까지 가서 확인하고, 못 한 것은 결과 문서에 적는다.

## 5. 하지 않을 것

- `EventOddsPanel` 스타일·새 prop 추가 (-909 의 `myOptionIndex` 를 그대로 쓴다)
- 한화 카드의 `예상 배당 —` 표시 (스크린샷에 보이지만 별개 문제)
- BE·API 변경
- 잠긴 선택지에 "변경할 수 없어요" 같은 새 문구 — 버튼의 `접수 완료` 와 영수증이 이미 말한다

## 6. 열린 질문

- **-909 머지를 기다린다 vs -909 브랜치 위에서 먼저 시작한다.** 기다리는 쪽을 권한다 — -909 는 미커밋이라 그 위에 얹으면 그쪽 변경이 이 MR 에 섞인다.
