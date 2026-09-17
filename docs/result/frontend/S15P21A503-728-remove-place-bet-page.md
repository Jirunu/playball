# S15P21A503-728 링크 없는 전용 베팅 화면 제거 — 결과

|           |                                                                                 |
| --------- | ------------------------------------------------------------------------------- |
| 티켓      | [S15P21A503-728](https://ssafy.atlassian.net/browse/S15P21A503-728)             |
| 브랜치    | `chore/S15P21A503-728-remove-place-bet-page` (`origin/develop` `bc317217` 기준) |
| 계획서    | [`docs/plan/frontend/S15P21A503-728-remove-place-bet-page.md`](../../plan/frontend/S15P21A503-728-remove-place-bet-page.md) |

**결과 한 줄** — 아무도 들어갈 수 없던 `/events/:id/bet` 화면을 지우고, 그 화면을 전제로 적혀
있던 주석 열 곳을 현재 사실로 고쳤다. **`-465` 줄.**

---

## 0. 이 문서에 계속 나오는 것

| 말 | 뜻 |
|---|---|
| **전용 베팅 화면** | `/events/:id/bet` (`PlaceBetPage`). 라디오로 선택지를 고르고 금액을 넣던 단독 페이지 |
| **인라인 베팅** | 이벤트 상세(`/events/:id`) 안에서 배당을 보며 바로 거는 폼. 실제로 쓰이는 경로 |
| **배럴** | `features/<이름>/index.ts`. feature 밖에서 쓸 것만 모아 export 하는 파일 |

## 1. 왜 지웠나

**들어가는 링크가 앱 안에 하나도 없었다.** `ROUTE_PATHS.eventBet` 을 가리키는 `Link` 가 0개이고
라우트만 등록돼 있어, 주소창에 직접 쳐야만 닿았다. 목록 카드의 선택지 버튼도
`/events/:id?option=N` 으로 **상세를 가리킨다.**

기능도 겹쳤다. 같은 베팅을 인라인 폼이 처리하고, **배당을 보면서 고를 수 있어 그쪽이 낫다.**
그리고 `-721` 이후 두 화면이 눈에 띄게 갈라졌다 — 상세는 구단색 패널로 개편됐는데 전용 화면은
구단색 한 줄까지만 받았다.

## 2. 구조 — 무엇을 지웠나

```
삭제
└ fe/src/features/bets/components/PlaceBetPage.tsx        (465줄)

참조 제거
├ fe/src/app/routes.tsx           import · <Route path={ROUTE_PATHS.eventBet}>
├ fe/src/app/routePaths.ts        eventBet · eventBetPath()
└ fe/src/features/bets/index.ts   export

주석 정정 (열 곳)
├ bets/components/BetReceiptCard.tsx
├ bets/components/PayoutQuoteLine.tsx
├ bets/hooks/useBetSubmission.ts
├ bets/lib/betAmount.ts
├ bets/lib/findMyBetStatus.ts
├ betting-events/components/PublicEventDetail.tsx   x4
└ raffle-events/lib/styles.ts
```

### 죽은 헬퍼가 하나 더 있었다

티켓에는 주석 8곳이라 적었는데, 작업하며 세어 보니 **`eventBetPath()` 라는 헬퍼가 더 있었다**
(`routePaths.ts:78`). 부르는 데가 0곳이었다. 경로 상수만 지우면 **없는 라우트를 만드는 함수**가
남으므로 함께 지웠다.

## 3. 코드 — 주석을 어떻게 고쳤나

**지우지 않고 현재 사실로 바꿨다.** 그 주석들이 설명하는 "왜 이렇게 했나" 는 여전히 유효하다 —
이유가 *"두 화면이 갈라지면 안 되니까"* 에서 *"그때 두 화면이 있었고, 그래서 이 모양이 됐다"*
로 바뀔 뿐이다.

| 파일 | 어떻게 |
|---|---|
| `BetReceiptCard` · `PayoutQuoteLine` | "두 화면이 쓴다" → "화면이 둘이던 시절의 결정이고, 파일은 그대로 둔다" |
| `useBetSubmission` · `findMyBetStatus` | "두 화면이 같은 규칙" → 원래 이유(잠금 조건이 넷·화면을 그리지 않는다)만 남김 |
| `betAmount` · `raffle-events/styles` | 예시로 든 이름만 교체 |

### 🔴 순환 import 주석 — 근거가 바뀌었지만 **결론은 그대로였다**

`PublicEventDetail` 이 `@/features/bets` 배럴 대신 파일을 직접 가리키는 이유가 이렇게 적혀
있었다.

> index 를 거치면 순환이 생긴다 — **`PlaceBetPage` 가 이 feature 의 index 를 부른다.**

그 화면을 지웠으니 배럴로 되돌려도 될 것처럼 보인다. **확인해 보니 고리는 그대로 남아 있었다.**

```
betting-events/index → PublicEventDetail → bets/index
                                            └ readMockMileageGrants
                                               └ mockBetsAdapter.ts:34
                                                  └ @/features/betting-events  ← 다시 처음으로
```

`bets/index` 가 `mockBetsAdapter` 를 export 하고 그 파일이 `betting-events` 배럴을 부른다.
**화면이 사라졌다고 되돌렸으면 고리가 생겼다.** 주석을 새 근거로 다시 썼다.

계획서 3절에 *"확인 없이 되돌리지 않는다"* 고 적어 둔 것이 실제로 값을 했다.

### `PlaceBetPage` 라는 이름이 코드에 한 번 남는다

위 순환 주석 안에 **"전에는 `PlaceBetPage` 때문이라고 적혀 있었는데 그 화면을 지웠다"** 는
문장을 남겼다. 티켓의 완료 기준(*"참조·주석이 남지 않는다"*)과 글자 그대로는 어긋나지만,
**이 한 줄이 없으면 다음 사람이 같은 확인을 처음부터 다시 한다.** 의도적으로 남긴다.

## 4. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | 통과 |
| `pnpm --filter fe lint` | 통과 (oxlint) |
| `pnpm fe:build` | 통과 (`✓ built in 448ms`) |
| `grep -rn "PlaceBetPage\|eventBet" fe/src` | 위 3절의 의도적인 한 줄만 남음 |

### 브라우저

| 확인 | 결과 |
|---|---|
| `/events/58/bet` | **404 페이지** — "주소가 바뀌었거나 없는 경로입니다" |
| 이벤트 상세 인라인 베팅 | 그대로 동작 — 팀 선택 → 금액 입력 → 확인 패널(SSG `rgb(206,14,45)`) → `이대로 베팅하기` |

### ⚠️ 검증 중 만난 무관한 오류

처음 `typecheck` 가 이렇게 깨졌다.

```
SignupSubmitStep.tsx(4,10): error TS2305:
Module '"@app/shared"' has no exported member 'CONSENT_VERSIONS'
```

**이 작업과 무관하다.** `@app/shared` 는 `dist/*.d.ts` 를 참조하므로 **패키지를 빌드해야 타입이
잡힌다**(루트 `CLAUDE.md` 에 적혀 있는 함정). `develop` 을 당겨온 뒤 빌드를 안 돌린 상태였다.

```bash
pnpm --filter @app/shared build
```

한 번 돌리니 통과했다. `dist/` 는 gitignore 라 커밋에 들어가지 않는다.

## 5. 아직 안 끝난 것 / 남은 위험

- **접수까지 가는 경로는 못 봤다.** 지갑 서명이 필요하다. 다만 이 티켓은 **건드리지 않은
  경로**라 위험이 낮다 — 훅·어댑터·검증은 그대로다
- `BetReceiptCard`·`PayoutQuoteLine`·`findMyBetStatus` 는 **소비자가 하나**가 됐다. 지우지
  않았고(=`-711` 을 되돌리지 않는다), 주석에 "왜 파일로 있나" 를 다시 적어 뒀다
- 과거 계획서·결과 문서(`docs/plan|result/frontend/S15P21A503-332|333|334|411|417|647…`)에는
  `PlaceBetPage` 가 그대로 남아 있다. **그때의 기록이라 고치지 않았다**
