# S15P21A503-343 · [FE] 정산 결과 조회 어댑터 확장 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-343](https://ssafy.atlassian.net/browse/S15P21A503-343) |
| 상위 에픽 | [S15P21A503-95](https://ssafy.atlassian.net/browse/S15P21A503-95) · [DEV] 1.6 정산액이 결정된다. |
| 브랜치 | `feature/S15P21A503-343-settlement-adapter` |
| 계획서 | [`docs/plan/fe/S15P21A503-343-settlement-adapter.md`](../../plan/fe/S15P21A503-343-settlement-adapter.md) |
| 한 줄 요약 | 베팅 목록 어댑터가 정산 금액·수령 상태를 문자열로 보존하고, 네 가지 정산 목업을 별도 매퍼를 통해 화면 타입으로 변환하도록 확장했다. |

## 1. 구조

```text
fe/src/features/bets/
├─ model/types.ts                 API 응답 타입 · 화면 타입 · 정산 상태 집합
├─ api/betsApi.ts                 외부 응답 검증 → 화면 모델 매핑
├─ adapters/mockBetsAdapter.ts    네 가지 정산 시나리오 목업
└─ index.ts                       정산 타입·상수 공개

fe/docs/api/my-bets.md            응답 계약과 정산 종류 문서화
```

응답은 `MyBetResponse`로 검증한 뒤 `mapMyBet` 한 곳에서 `MyBet` 화면 타입으로 변환한다.
`payoutAmount`는 `string | null`로 끝까지 유지한다.

## 2. 코드

### 2-1. 응답·화면 타입 분리

`MyBetResponse`와 `MyBetsPageResponse`를 추가해 API 응답 필드를 화면 모델과 분리했다.
응답에는 `payoutAmount`, `claimStatus`, `winningOptionIndex`, `eventStatus` 등 정산 근거가
들어오며, 화면 타입에는 매퍼가 파생한 `settlementType`과 표시용 정산 값이 들어간다.

수령 상태는 BE DTO의 `PENDING_SETTLEMENT`, `CLAIMABLE`, `CLAIMING`, `CLAIMED`,
`NOTHING_TO_CLAIM`을 사용한다.

### 2-2. 파서와 매퍼

`parseMyBetResponse`가 외부 응답의 타입과 nullable 필드를 검증한다. `claimStatus`는 서버가
계산한 값을 그대로 보존하며, FE에서 금액·수령 상태를 재판정하지 않는다.

`mapMyBet`은 다음 정산 종류를 파생한다.

- `UNSETTLED`: 정산 금액이 `null`인 경우
- `PAYOUT`: 양수 수령액
- `NO_WINNER`: `SETTLED` 이벤트에 승리 선택지가 없는 경우
- `NO_PAYOUT`: 일반 정산에서 수령액이 `"0"`인 경우
- `CANCELLED_REFUND`: `CANCELLED` 이벤트의 원금 환불

### 2-3. 목업

목업 어댑터에 일반 배당, 적중자 0명 미지급, 이벤트 취소 환불, 미정산 행을 추가했다.
기존 `QUEUED`·`CONFIRMED`·`REJECTED` 참가 상태와 페이징용 21건 구성은 유지했으며, 목업도
HTTP 응답과 동일하게 파서와 매퍼를 거친다.

## 3. 검증 결과

| 검증 | 결과 |
|---|---|
| `pnpm install --frozen-lockfile` | 기존 잠금 파일 기준 의존성 복원 완료. lockfile 변경 없음 |
| `pnpm build` | `@app/shared` 타입 산출물 생성 완료 |
| `pnpm --filter fe lint` | 통과 |
| `pnpm --filter fe typecheck` | 통과 |
| `git diff --check` | 통과 |

초기 typecheck는 workspace의 `@app/shared` 산출물이 없어 실패했으며, 기존 의존성 복원과
공용 패키지 빌드 후 통과했다. 별도 테스트 스크립트는 저장소에 없어 추가하지 않았다.

## 4. 아직 안 끝난 것 / 남은 위험

1. 실제 BE 수령 가능액 조회 API가 아직 없어 HTTP 연동의 실응답 검증은 수행하지 못했다.
   계약이 바뀌면 `parseMyBetResponse`와 `mapMyBet`을 조정해야 한다.
2. 정산 표시 UI와 수령 동작은 연결된 후속 티켓 범위라 이번 변경에서 추가하지 않았다.
3. `pnpm fe:build`와 브라우저 확인은 라우팅·화면 변경이 없어 실행하지 않았다.
