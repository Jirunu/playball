# S15P21A503-347 · [FE] 수령 완료 상태 표시 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-347](https://ssafy.atlassian.net/browse/S15P21A503-347) |
| 상위 에픽 | [S15P21A503-95](https://ssafy.atlassian.net/browse/S15P21A503-95) · [DEV] 1.6 정산액이 결정된다 |
| 브랜치 | `feature/S15P21A503-347-received-status` (base `origin/develop` @ `83dbc5d`) |
| 계획서 | [`docs/plan/fe/S15P21A503-347-claim-completed-status.md`](../../plan/fe/S15P21A503-347-claim-completed-status.md) |
| 결과 | 내 참가 내역에서 서버가 계산한 수령 상태를 읽기 전용으로 표시하고, 수령 완료 건을 수령 가능액과 구분한다. |

## 1. 구조

```text
fe/src/features/bets/
├─ components/MyBetsPage.tsx       수령 상태·금액·시각 표시
└─ adapters/mockBetsAdapter.ts     CLAIMING·CLAIMED 목업 추가
```

343에서 추가된 `ClaimStatus`·`payoutAmount`·`claimedAt`·`claimTxHash` 모델과 파서는 그대로 사용했다. 이번 티켓에서는 화면과 검증용 목업만 확장했다.

## 2. 코드

### 2-1. 수령 상태 표시

`MyBetsPage`에 `ClaimStatusSummary`를 추가해 서버의 `claimStatus`를 기준으로 다음 정보를 표시한다.

| 상태 | 표시 |
|---|---|
| `PENDING_SETTLEMENT` | 결과 대기 중 및 정산 전 안내 |
| `CLAIMABLE` | 수령 가능액 |
| `CLAIMING` | 온체인 반영 대기 안내 |
| `CLAIMED` | 수령 완료, 수령 시각, 수령 완료액 |
| `NOTHING_TO_CLAIM` | 미적중 또는 수령할 금액 없음 |

`CLAIMED` 상태에서는 `수령 가능액`을 렌더링하지 않고 `수령 완료액`만 표시한다. `claimedAt`이 실제로 존재하면 한국 시간 형식으로 표시하고, 금액은 기존 포인트 포맷터를 사용해 문자열 정밀도를 유지한다.

상태는 텍스트와 기존 의미 기반 색상 토큰을 함께 사용한다. 수령 버튼, 지갑 서명, 수령 요청, 폴링은 추가하지 않았다.

### 2-2. 목업 보강

기존 정산 목업의 일반 배당·미지급·취소 환불·미정산 사례는 유지하고, 페이징 목록에 `CLAIMED`와 `CLAIMING` 행을 추가했다. `CLAIMED` 행에는 `claimedAt`과 수령 트랜잭션 해시를, `CLAIMING` 행에는 수령 접수 트랜잭션 해시를 넣어 상태별 화면을 확인할 수 있게 했다.

목업은 기존과 동일하게 API 응답 파서·화면 매퍼를 통과한다.

## 3. 검증 결과

| 검증 | 결과 |
|---|---|
| `pnpm --filter fe lint` | 통과 |
| `pnpm --filter fe typecheck` | 통과 (`pnpm build`로 기존 `@app/shared` 산출물 생성 후 실행) |
| `pnpm fe:build` | 통과 · Vite production build 완료 |
| `git diff --check` | 통과 |
| 브라우저 `/me/bets` | `수령 가능`·`수령 처리 중`·`수령 완료`·`수령 시각`·`수령 완료액` 표시 확인 |
| 완료 건의 가능액 오표시 | `CLAIMED` 행에서 `수령 가능액` 미표시 확인 |
| 기존 화면 상태 | 베팅 상태 배지·거절 사유·페이지 이동이 유지됨 |

## 4. 아직 안 끝난 것 / 남은 위험

1. 수령 실행과 실제 상태 전이는 후속 1.7 범위이므로 이 화면은 읽기 전용이다.
2. 브라우저 검증은 `VITE_BETS_ADAPTER=mock`으로 수행했다. 실제 BE와의 HTTP end-to-end 호출은 이 작업에서 실행하지 않았다.
3. `claimStatus`의 정산 전이·수령 완료 반영은 서버와 인덱서가 담당하며, FE는 전달받은 상태를 표시한다.
