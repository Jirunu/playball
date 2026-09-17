# S15P21A503-728 링크 없는 전용 베팅 화면 제거 — 계획서

|           |                                                                                  |
| --------- | -------------------------------------------------------------------------------- |
| 티켓      | [S15P21A503-728](https://ssafy.atlassian.net/browse/S15P21A503-728)              |
| 브랜치    | `chore/S15P21A503-728-remove-place-bet-page` (`origin/develop` `bc317217` 기준)  |
| 담당      | 임지영 · SP 2 · Medium                                                           |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521)              |

**완료 기준**

- `/events/:id/bet` 이 더 이상 라우트로 잡히지 않는다
- 이벤트 상세 인라인 베팅이 그대로 동작한다
- `PlaceBetPage` 를 가리키는 참조·주석이 `fe/src` 에 남지 않는다 (과거 문서는 제외)
- `typecheck` · `lint` · `fe:build` 통과

---

## 1. 왜 지우나

**들어가는 링크가 앱 안에 하나도 없다.** `ROUTE_PATHS.eventBet` 을 가리키는 `Link` 가 0개이고,
라우트만 등록돼 있어 주소창에 직접 쳐야만 닿는다. 목록 카드의 선택지 버튼도
`/events/:id?option=N` 으로 **상세를 가리킨다.**

기능도 겹친다. 같은 베팅을 이벤트 상세의 인라인 폼이 처리하고, **배당을 보면서 고를 수 있어
그쪽이 더 낫다.** 전용 화면은 라디오 목록이라 정보가 오히려 적다.

그리고 `-721` 이후 **두 화면이 눈에 띄게 갈라졌다.** 상세는 구단색 패널로 개편됐는데 전용
화면은 구단색 한 줄까지만 받았다. 지우면 그 차이가 사라진다.

## 2. 실제 작업량은 주석이다

파일을 지우는 것은 몇 줄이고, **"두 화면이 같아야 한다" 고 적힌 주석이 열 곳**이다. 안 고치면
없는 파일을 가리키는 주석이 남는다 — `-155` 때 *"packages/shared 가 나오면 이 파일을 지운다"*
주석을 믿고 지울 뻔했던 것과 같은 종류의 함정이다.

```
fe/src/app/routes.tsx:18,71,74            import · Route · 경로 상수 사용
fe/src/app/routePaths.ts:28,78            eventBet · eventBetPath (아무도 안 쓴다)
fe/src/features/bets/index.ts:2           export
fe/src/features/bets/components/BetReceiptCard.tsx:42
fe/src/features/bets/components/PayoutQuoteLine.tsx:13
fe/src/features/bets/hooks/useBetSubmission.ts:122
fe/src/features/bets/lib/betAmount.ts:12
fe/src/features/bets/lib/findMyBetStatus.ts:16
fe/src/features/betting-events/components/PublicEventDetail.tsx:9,585,649,750
fe/src/features/raffle-events/lib/styles.ts:4
```

> 🔎 티켓에 적을 때는 8곳이었는데 세어 보니 **`eventBetPath` 라는 죽은 헬퍼가 하나 더** 있었다
> (`routePaths.ts:78`). 부르는 데가 없다.

## 3. 주석을 어떻게 고치나

**지우지 않고 현재 사실로 바꾼다.** 그 주석들이 설명하는 "왜 이렇게 했나" 는 여전히 유효하다 —
다만 이유가 *"두 화면이 갈라지면 안 되니까"* 에서 *"그때 두 화면이 있었고, 그래서 이 모양이
됐다"* 로 바뀐다.

| 파일 | 바뀌는 뜻 |
|---|---|
| `BetReceiptCard` · `PayoutQuoteLine` | "두 화면이 쓴다" → "상세가 쓴다. 두 화면이던 시절에 뺐고 그대로 둔다" |
| `useBetSubmission` · `findMyBetStatus` | "두 화면이 같은 규칙을 써야 한다" → "화면을 그리지 않는다"는 원래 이유만 남긴다 |
| `PublicEventDetail` ×4 | 순환 import 설명은 근거가 사라지므로 **다시 확인**한다(아래 ⚠️) |
| `betAmount` · `raffle-events/styles` | 예시로 든 이름만 바꾼다 |

⚠️ **`PublicEventDetail:9` 의 순환 import 주석은 근거가 사라진다.** *"`PlaceBetPage` 가
`betting-events` index 를 부르기 때문에 배럴을 못 쓴다"* 가 이유였는데 그 파일이 없어진다.
**배럴로 되돌릴지 말지는 실제로 순환이 생기는지 확인하고 정한다** — 확인 없이 되돌리지 않는다.

## 4. 지우지 않는 것

`BetReceiptCard` · `PayoutQuoteLine` 은 **파일로 남긴다.** 소비자가 하나가 되어도 있는 편이
낫고, 지우면 `-711` 을 되돌리는 셈이다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1 | `pnpm --filter fe typecheck` · `lint` · `fe:build` |
| 2 | `grep -rn "PlaceBetPage\|eventBet" fe/src` 가 0건 |
| 3 | dev 서버에서 **이벤트 상세 인라인 베팅이 그대로** — 팀 선택 → 금액 → 확인 패널 |
| 4 | `/events/58/bet` 이 404(또는 `*` 라우트)로 떨어진다 |

접수까지는 지갑 서명이 필요해 못 본다 — **건드리지 않은 경로**라 위험이 낮다.

## 6. 하지 않을 것

- 인라인 베팅 동작 변경 — 이 티켓은 **제거와 주석 정정**이다
- `BetReceiptCard`·`PayoutQuoteLine` 삭제
- 배럴 import 되돌리기 (순환 확인 없이는)
- 과거 계획서·결과 문서 수정 — 그때의 기록이다

## 7. 열린 질문

**`/events/:id/bet` 으로 들어온 사람을 어디로 보낼까.**

지금은 `*` 라우트가 받는다. 북마크해 둔 사람이 있을 수 있어 **이벤트 상세로 리다이렉트**하는
방법도 있다(`<Navigate to={eventDetailPath(id)} replace />`). 다만 링크가 한 번도 없던 화면이라
북마크가 있을 가능성이 낮고, 리다이렉트를 남기면 "지운 화면" 이 경로로 계속 산다.

**그냥 지우는 쪽을 권한다.** 리다이렉트를 원하면 말해 달라 — 한 줄이다.
