# S15P21A503-345 — 정산 종류 구분 표시 결과

| | |
|---|---|
| 티켓 | [S15P21A503-345](https://ssafy.atlassian.net/browse/S15P21A503-345) · `[FE] 정산 종류 구분 표시` |
| 상위 에픽 | [S15P21A503-95](https://ssafy.atlassian.net/browse/S15P21A503-95) · `[DEV] 1.6 정산액이 결정된다.` |
| 브랜치 | `feature/S15P21A503-345-settlement-kind-display` |
| 계획서 | [`docs/plan/fe/S15P21A503-345-settlement-kind-display.md`](../../plan/fe/S15P21A503-345-settlement-kind-display.md) |
| 한 줄 요약 | 확정된 베팅의 정산 종류를 일반 배당·미적중·적중자 0명 미지급·취소 환불·미정산으로 구분해 표시한다. |

## 1. 구조

```text
fe/src/features/bets/components/MyBetsPage.tsx
├─ SettlementBreakdown     정산 결과·산정 근거·종류별 표시
└─ MyBetRow                 기존 참가 정보·상태·트랜잭션과 정산 표시 조립
```

정산 데이터 모델과 네 가지 목업 응답은 선행 티켓 S15P21A503-343이 제공한 것을 그대로 사용했다. 선행 티켓 S15P21A503-344의 상세 산정 근거 패널을 유지하면서 이번 티켓의 정산 종류별 문구를 통합했다.

## 2. 코드

### `fe/src/features/bets/components/MyBetsPage.tsx`

- `SettlementBreakdown` 하나의 정산 영역에서 `settlementType`별 문구와 344의 산정 근거를 함께 표시한다.
- `PAYOUT`은 서버가 준 `payoutAmount`를 수령 가능액으로 보여 준다.
- `NO_WINNER`는 `수령액 0 P`와 `적중자가 없어 전원 미지급됩니다.`를 함께 보여 준다.
- `NO_PAYOUT`은 미적중 및 수령액 0으로 표시하며 환불로 표현하지 않는다.
- `CANCELLED_REFUND`에서만 원금 전액 환불 문구를 표시한다.
- `UNSETTLED`는 아직 정산되지 않았다는 안내만 보여 주고, `QUEUED`·`REJECTED` 베팅에는 정산 영역을 표시하지 않는다.
- 총 풀·승자 측 풀·수수료·내 베팅액과 정수 나눗셈 잔여분 안내는 344의 표시를 유지한다.
- 정산 금액·배당·수수료를 프론트에서 계산하지 않고 기존 `formatPoint`로 문자열 금액만 표시한다.

## 3. 검증 결과

| 검증 | 결과 |
|---|---|
| `pnpm install --frozen-lockfile` | 통과. 기존 lockfile 기준 의존성 복원, lockfile 변경 없음 |
| `pnpm build` | 통과. `@app/shared` 산출물 생성 |
| `pnpm --filter fe lint` | 통과 |
| `pnpm --filter fe typecheck` | 통과. shared build 후 재실행 |
| `git diff --check` | 통과 |
| 브라우저 `/me/bets` 목업 확인 | 통과. 일반 배당·적중자 0명·취소 환불·미정산과 기존 대기·거절 상태 확인 |

브라우저 확인은 로컬 개발 서버와 `VITE_BETS_ADAPTER=mock`을 사용했다. 프런트엔드 전용 테스트 스크립트는 저장소에 없어 새 테스트 프레임워크를 추가하지 않았다.

## 4. 아직 안 끝난 것 / 남은 위험

- 실제 BE 정산 조회 API 연동은 선행 티켓 343의 결과 문서에 기록된 것처럼 아직 별도 계약 대상이다. HTTP 모드의 실응답 검증은 수행하지 않았다.
- `S15P21A503-347`의 수령 완료 표시·동작은 이 티켓 범위에 포함하지 않았다.
- 344 머지 이후 동일 컴포넌트의 충돌을 해결하면서 상세 산정 근거와 정산 종류 표시를 하나의 영역으로 통합했다.
