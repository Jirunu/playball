# S15P21A503-344 수령 가능 포인트와 산정 근거 표시

- 티켓: https://ssafy.atlassian.net/browse/S15P21A503-344
- 브랜치: `feature/S15P21A503-344-settlement-payout-breakdown`
- 계획서: [`docs/plan/fe/S15P21A503-344-settlement-payout-breakdown.md`](../../plan/fe/S15P21A503-344-settlement-payout-breakdown.md)
- 한 줄 결과: 내 참가 내역에 서버가 제공한 수령 가능 포인트와 정산 풀·수수료·베팅액 근거를 표시하도록 확장했다.

## 구조

```text
fe/src/features/bets/
├─ model/types.ts                정산 근거 필드 타입
├─ api/betsApi.ts                정산 근거 필드 파싱·매핑
├─ adapters/mockBetsAdapter.ts   네 가지 정산 시나리오의 근거 값
└─ components/MyBetsPage.tsx     정산 결과·근거 표시 UI

fe/docs/api/my-bets.md           응답 필드와 표시 계약 문서화
```

기존 `/me/bets` 흐름은 그대로 유지한다.

```text
GET /api/v1/me/claims
  └─ parseMyBetResponse
       └─ mapMyBet
            └─ MyBetsPage
                 └─ SettlementBreakdown
```

## 변경 내용

### `src/features/bets/model/types.ts`

`MyBetResponse`와 화면 타입에 `totalPool`, `winnerPool`, `rake`를 추가했다. 세 값은 모두 정수 문자열이며, 미정산 또는 기존 응답에 필드가 없는 경우 `null`이다. `payoutAmount`에서 풀이나 수수료를 역산하지 않는다.

### `src/features/bets/api/betsApi.ts`

정산 근거 필드를 문자열 또는 `null`로 파싱하고 화면 모델로 전달한다. 기존 BE 응답과의 호환을 위해 필드가 빠진 응답은 `null`로 매핑하며, 문자열이 아닌 값은 형식 오류로 처리한다.

### `src/features/bets/components/MyBetsPage.tsx`

정산된 항목에 다음 정보를 표시한다.

- 수령 가능 포인트
- 정산 종류
- 총 풀
- 승자 측 풀
- 수수료 (5%)
- 내 베팅액
- 정수 나눗셈 잔여분 미분배 안내

미정산 항목은 결과 확정 전임을 표시한다. 적중자 0명·미적중·취소 환불은 343번의 `settlementType`을 기준으로 서로 다른 문구를 보여준다.

### `src/features/bets/adapters/mockBetsAdapter.ts`

목업 정산 시나리오에 서버가 내려주는 근거 값을 추가했다.

- 일반 배당: 총 풀 10,000P / 승자 측 풀 4,000P / 수수료 500P / 수령 2,375P
- 적중자 0명: 총 풀 5,000P / 승자 측 풀 0P / 수수료 5,000P / 수령 0P
- 이벤트 취소: 총 풀 8,000P / 승자 측 풀 0P / 수수료 0P / 원금 환불
- 미정산: 정산 근거 필드 모두 `null`

### `docs/api/my-bets.md`

`totalPool`, `winnerPool`, `rake` 필드와 FE의 null 처리·비계산 원칙을 API 문서에 반영했다.

## 검증 결과

| 검증 | 결과 |
|---|---|
| `pnpm install --frozen-lockfile` | 통과. 기존 lockfile 변경 없음 |
| `pnpm --filter fe lint` | 통과 |
| `pnpm --filter fe typecheck` | 통과 |
| `pnpm fe:build` | 통과. shared build와 FE production build 포함 |
| `git diff --check` | 통과 |

## 아직 안 끝난 것 / 남은 위험

- 현재 BE의 `MyClaimItemDto`에는 `totalPool`, `winnerPool`, `rake`가 아직 없으므로 HTTP 응답에 값이 없으면 화면은 해당 칸을 `확인할 수 없음`으로 표시한다. 실제 숫자 표시를 위해서는 BE가 세 필드를 응답에 추가해야 한다.
- 정산 공식과 수령 실행은 구현하지 않았다. FE는 서버·온체인이 산정한 값을 표시만 한다.
- 브라우저에서 실제 로그인·HTTP 응답을 연결한 수동 확인은 수행하지 않았다. 목업 어댑터와 production build로 화면 타입·번들 검증을 대신했다.
