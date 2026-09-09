# S15P21A503-399 — 참가 내역을 확장된 me/claims 계약에 맞추기 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-399](https://ssafy.atlassian.net/browse/S15P21A503-399) |
| 유형 · 우선순위 · SP | 작업 · High · 3 |
| 상위 에픽 | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) `[DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다` |
| 담당 · 상태 | 임지영 · `진행 중` |
| 브랜치 | `feature/S15P21A503-399-my-claims-contract` (`develop` `95596d3` 기준) |

**완료 기준 (티켓)**

> `VITE_BETS_ADAPTER=http` 로 목록이 뜬다. 요청 문서를 반영됨으로 닫는다. 목업이 실응답과
> 같은 필드를 낸다.

---

## 1. 왜 이 작업이 필요한가

`-205`(BE)가 `GET /me/claims` 를 확장했다. **프론트가 `fe/docs/api/my-bets.md` 로 요청해 둔
것이 전부 들어왔다** — 상태 필터 개방, `betStatus`·`createdAt`·`betTxHash`·`rejectReason`,
그리고 요청하지 않았던 `chainId`·`isHit` 까지.

지금 프론트는 그 필드들을 **가정으로** 읽고 있고 목업만 값을 낸다. 계약이 맞는지 대조해
남은 차이를 메운다.

### 1-1. 대조 결과 — 세 가지가 어긋난다

BE DTO(`my-claims.response.dto.ts`)와 FE 파서(`parseMyBetResponse`)를 직접 맞춰 보았다.

| | 상태 |
|---|---|
| 필수 14개 (`eventId`·`amount`·`betStatus`·`claimStatus` …) | ✅ 이름·타입 일치. **파서를 고칠 필요 없다** |
| `chainId` · `isHit` | ⚠️ **BE 는 주는데 FE 가 버린다** |
| `hitRate` · `settledBets` · `hitBets` (페이지 수준) | ⚠️ BE 는 주는데 쓸 화면이 없다 |
| `totalPool` · `winnerPool` · `rake` | 🔴 **FE 는 읽는데 BE 가 안 준다** |

### 1-2. 🔴 산정 근거 표가 실서버에서 비게 된다

`-344`(수령 가능 포인트와 산정 근거)가 정산 근거 표에 **총 풀·승자 측 풀·수수료** 세 칸을
그린다. 그 값들이 확장된 응답에 없다.

파서가 `optionalNullableString` 으로 읽어 **죽지는 않지만**, `http` 로 붙이는 순간 세 칸이
전부 `확인할 수 없음` 이 된다. 화면은 멀쩡한데 내용만 빈다 — 눈치채기 어려운 종류다.

### 1-3. 지금 프론트가 유추하는 것을 서버가 준다

- **탐색기 링크의 체인** — `MyBetsPage` 가 `targetChain.chainId`(환경변수)로 가정한다.
  개발 중 체인을 오간 기록이 섞이면 **틀린 탐색기를 가리킨다.** BE 가 줄마다 `chainId` 를
  주기 시작했다
- **적중 여부** — `settlementTypeOf` 가 `payoutAmount === '0'` 과 `winningOptionIndex` 로
  미적중을 유추한다. BE 가 `isHit`(`true`/`false`/`null`)로 판정을 준다.
  `null`(판정 전)과 `false`(틀림)를 서버가 구분한다

---

## 2. 무엇을 할 것인가

| 파일 | 변경 |
|---|---|
| `features/bets/model/types.ts` | `MyBetResponse`·`MyBet` 에 `chainId: number \| null` · `isHit: boolean \| null` |
| `features/bets/api/betsApi.ts` | 두 필드 파싱. `settlementTypeOf` 가 `isHit` 을 우선 쓰도록 |
| `features/bets/components/MyBetsPage.tsx` | 탐색기 링크를 **행의 `chainId`** 로. 없으면 지금처럼 설정된 체인으로 떨어진다 |
| `features/bets/adapters/mockBetsAdapter.ts` | 씨앗에 두 필드 추가 |
| `fe/docs/api/my-bets.md` | **닫는다** — 요청이 반영됐음을 머리말에 적는다 |
| `fe/docs/api/my-bets-settlement-pool.md` (신규) | `totalPool`·`winnerPool`·`rake` 요청 |

### 2-1. `isHit` 은 폴백을 남긴다

```
isHit === true  → 적중        isHit === false → 미적중
isHit === null  → 지금까지의 유추(payoutAmount·winningOptionIndex)로 떨어진다
```

서버가 판정을 주면 그걸 쓰고, 없으면 기존 규칙이 그대로 돈다. **프론트가 도메인 규칙을 다시
구현하지 않는다**(`CLAUDE.md` 규칙 1)는 방향으로 한 칸 움직이는 것이고, 목업·구버전 응답에서
화면이 깨지지 않는다.

### 2-2. `hitRate`·`settledBets`·`hitBets` 는 받지 않는다

**티켓 설명에는 "타입만 받아 둔다" 고 적었으나 계획하며 바꿨다.** 쓰는 화면이 없는 타입을
미리 만드는 것도 미리 만들기다(`CLAUDE.md` §2-2). 파서가 그냥 무시하면 나중에 표시 티켓이
생길 때 한 줄 더하면 된다 — 지금 넣어 두면 "왜 있는데 안 쓰지" 를 다음 사람이 묻는다.

**적중률을 어디에 보여줄지는 별도 티켓**으로 남긴다. 내 정보 요약에 넣을지, 참가 내역 상단에
둘지, 아예 안 보여줄지는 화면 판단이다.

---

## 3. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 탐색기 링크 | 목업 씨앗에 서로 다른 `chainId` 를 넣고, 행마다 다른 링크가 만들어지는지 |
| 2 | `chainId` 가 `null` 인 행 | 링크 없이 해시만 보이는지 (지금 동작 유지) |
| 3 | `isHit` 우선 | `isHit: false` 인 행이 미적중으로, `null` 인 행이 기존 유추대로 그려지는지 |
| 4 | 산정 근거 표 | `totalPool` 등이 없을 때 `확인할 수 없음` 으로 뜨고 목록이 죽지 않는지 |
| 5 | 정적 검사 | MR 직전 `typecheck` · `lint` · `fe:build` 각 1회 |

⚠️ **`http` 어댑터 실연동은 이번에도 못 한다.** BE·DB·체인을 띄워야 하고 정산된 데이터가
필요하다. 계약은 BE DTO 를 직접 읽어 맞췄고, 그 사실을 결과 문서에 적는다. **완료 기준 1번
(`VITE_BETS_ADAPTER=http` 로 목록이 뜬다)은 채우지 못한 채로 남긴다.**

---

## 4. 하지 않을 것

- **적중률 표시** — 화면 판단이 필요하다. 별도 티켓
- **`totalPool` 세 칸을 프론트가 계산** — 파리뮤추얼 공식을 다시 구현하면 온체인 값과 한 자리라도
  어긋날 때 사용자에게 받지 못할 금액을 보여준다(`-344` 가 같은 경고를 적었다). BE 에 요청한다
- **마일리지** — `-400`
- **지갑 내역** — `-401`
- 상태 필터 UI — 목록은 전체를 받아 한 화면에 보여주는 것이 `-335` 의 판단이었다

---

## 5. 열린 질문

1. **`totalPool`·`winnerPool`·`rake` 를 BE 에 요청하는 게 맞는지.** 대안은 `-344` 의 산정 근거
   표를 걷어내는 것이다. 사용자에게 "이 금액이 어떻게 나왔는지" 를 보여주는 유일한 자리라
   요청하는 쪽으로 잡았다. → **사용자 확인: 요청으로 간다 (2026-09-08).**

   ⚠️ **구현 중 알게 된 것 — 생각보다 큰 요청이다.** 세 값은 `EventSettled` 로그로 들어와
   `settle.ts` 가 배당 계산에만 쓰고 **버린다.** `betting_events` 에 대응 컬럼이 없다.
   DTO 에 필드를 더하는 일이 아니라 **컬럼 3개 추가 + 마이그레이션**이거나, 이미 저장된
   `chain_events.args` JSON 에서 다시 꺼내는 일이다. 요청 문서에 두 방법을 나란히 적고
   판단을 BE 에 맡겼다. 거절되면 `-344` 의 표를 걷어낸다.
2. 요청 문서를 새로 쓸지, `my-bets.md` 에 이어 붙일지. **새 파일로 잡았다** — 앞 문서는 반영이
   끝나 닫히므로, 열린 요청과 닫힌 요청이 한 파일에 섞이지 않게 한다.
