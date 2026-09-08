# S15P21A503-347 · [FE] 수령 완료 상태 표시

| | |
|---|---|
| 티켓 | [S15P21A503-347](https://ssafy.atlassian.net/browse/S15P21A503-347) |
| 상위 에픽 | [S15P21A503-95](https://ssafy.atlassian.net/browse/S15P21A503-95) · [DEV] 1.6 정산액이 결정된다 |
| 브랜치 | `feature/S15P21A503-347-received-status` (base `origin/develop` @ `83dbc5d`) |
| 담당 | 이현우 (FE) |
| 상태 | 진행 중 |
| 완료 기준 | 수령 완료 건에 수령 가능액이 남아 있는 것처럼 보이지 않는다 |

## 1. 왜 이 작업이 필요한가

정산이 끝난 베팅은 `payoutAmount`가 정해져도 실제 수령 전·수령 중·수령 완료가 서로 다른 상태다. 현재 FE의 내역 파서는 수령 관련 필드를 무시하므로 사용자는 받을 금액과 이미 받은 금액을 구분할 수 없고, 수령 완료 시각도 확인할 수 없다.

이 티켓에서는 수령 실행을 추가하지 않고, 서버가 계산한 `claimStatus`와 수령 금액·시각을 읽기 전용으로 표시해 상태를 오해하지 않게 한다.

## 2. 현재 상태

- 343 머지로 `MyBet`에 `payoutAmount`·`claimStatus`·`claimedAt`·`claimTxHash`가 추가되었고, API 응답 파서가 해당 필드를 검증·보존한다.
- `fe/src/features/bets/components/MyBetsPage.tsx`는 여전히 베팅 처리 상태(`QUEUED`·`CONFIRMED`·`REJECTED`)와 베팅 트랜잭션만 표시하고 수령 상태는 표시하지 않는다.
- 목업은 정산 전·수령 가능·미지급·취소 환불 시나리오를 제공하지만, `CLAIMING`·`CLAIMED` 상태와 수령 완료 시각을 재현하지 않는다.
- 실제 BE `GET /api/v1/me/claims` 응답은 서버가 계산한 `claimStatus`와 `payoutAmount`, `claimedAt`, `claimTxHash`를 제공한다. `payoutAmount: null`(아직 정산 전)과 `"0"`(받을 금액 없음)은 다른 의미다.

## 3. 무엇을 할 것인가

| 파일 | 변경 내용 |
|---|---|
| `fe/src/features/bets/adapters/mockBetsAdapter.ts` | 기존 정산 목업을 유지하면서 `CLAIMING`·`CLAIMED` 행과 `claimedAt`·수령 트랜잭션 해시를 추가한다. 목업은 기존처럼 동일한 파서를 통과시킨다. |
| `fe/src/features/bets/components/MyBetsPage.tsx` | 서버의 `claimStatus`를 기준으로 수령 상태 텍스트·금액·시각을 표시한다. 수령 완료 상태에는 수령 완료 문구와 `claimedAt`을, 수령 가능 상태에는 아직 받지 않은 `payoutAmount`를 표시한다. 수령 완료 건에는 수령 가능액을 함께 표시하지 않는다. |

343에서 이미 완료한 `fe/src/features/bets/model/types.ts`와 `fe/src/features/bets/api/betsApi.ts`는 이번 변경에서 다시 수정하지 않는다.

표시 규칙은 다음과 같이 둔다.

```text
PENDING_SETTLEMENT → 결과 대기 중
CLAIMABLE          → 수령 가능액 {payoutAmount} P
CLAIMING           → 수령 처리 중
CLAIMED            → 수령 완료 · {claimedAt} · 수령액 {payoutAmount} P
NOTHING_TO_CLAIM   → 미적중 / 수령할 금액 없음
```

상태 텍스트를 색상만으로 전달하지 않고 기존 디자인 토큰과 의미 있는 문구를 함께 사용한다. 수령 버튼, 지갑 서명, 트랜잭션 제출·폴링은 추가하지 않는다.

## 4. 검증

1. 목업 목록 → 다섯 수령 상태가 각각 준비되고 기존 파서를 통과한다.
2. 수령 완료 화면 → `수령 완료`, 수령 시각, 수령액이 보이고 `수령 가능액` 문구는 나타나지 않는다.
3. 수령 가능 화면 → `payoutAmount`가 아직 받지 않은 금액으로 표시되고 수령 실행 버튼은 없다.
4. 수령 처리 중·미적중·정산 전 → 각 상태의 사실 기반 문구가 표시되고 금액 의미가 섞이지 않는다.
5. 빈 목록·오류·로그인 가드·페이지 이동 → 기존 화면 동작을 유지한다.
6. 정적 검사 → MR 직전에 `pnpm --filter fe lint`, `pnpm --filter fe typecheck`, 필요 시 `pnpm fe:build`를 각각 한 번 실행한다.

## 5. 하지 않을 것

- 수령 버튼, 지갑 서명, `POST /claims` 호출을 구현하지 않는다. 이는 상위 에픽 1.7 소관이다.
- BE API, DB, 컨트랙트, 인덱서와 다른 파트의 파일을 수정하지 않는다.
- `claimStatus`를 `payoutAmount`·`claimedAt` 조합으로 FE에서 다시 판정하지 않는다.
- 수령 완료를 낙관적으로 표시하거나 자동 폴링을 추가하지 않는다.
- 새로운 패키지나 상태 관리 계층을 추가하지 않는다.

## 6. 열린 질문

없음. Jira 완료 기준과 BE 응답 계약을 기준으로 읽기 전용 표시를 구현한다.
