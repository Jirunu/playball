# S15P21A503-343 · [FE] 정산 결과 조회 어댑터 확장

| | |
|---|---|
| 티켓 | [S15P21A503-343](https://ssafy.atlassian.net/browse/S15P21A503-343) |
| 상위 에픽 | [S15P21A503-95](https://ssafy.atlassian.net/browse/S15P21A503-95) · [DEV] 1.6 정산액이 결정된다. |
| 관련 작업 | `blocks` [S15P21A503-344](https://ssafy.atlassian.net/browse/S15P21A503-344), [S15P21A503-345](https://ssafy.atlassian.net/browse/S15P21A503-345), [S15P21A503-347](https://ssafy.atlassian.net/browse/S15P21A503-347) |
| 브랜치 | `feature/S15P21A503-343-settlement-adapter` (base `origin/develop` @ `405a63c`) |
| 담당 | 이현우 (FE) |
| 상태 | 진행 중 |
| 완료 기준 | 목업 어댑터가 일반 배당·적중자 0명·취소 환불·미정산 네 가지 응답을 내고, 응답 타입과 화면 타입이 분리되어 변환이 매퍼에서만 일어난다. 금액은 문자열로 유지한다. |

## 1. 왜 이 작업이 필요한가

내 참가 내역 화면은 현재 참가 경기·선택지·금액·처리 상태만 표시한다. 정산이 끝난 뒤 사용자가 받을 금액과 수령 상태를 확인하려면 어댑터가 정산 응답을 안전하게 전달해야 한다.

BE의 수령 가능액 조회 API는 아직 실제 연동 대상이 아니므로, API 계약이 확정되기 전까지는 목업으로 네 가지 정산 상태를 재현한다. 온체인 정산 계산은 FE에서 다시 하지 않고 서버가 제공한 문자열을 그대로 전달한다.

## 2. 현재 상태

- `src/features/bets/model/types.ts`의 `MyBet`에는 참가 정보와 베팅 처리 상태만 있다.
- `src/features/bets/api/betsApi.ts`의 `parseMyBet`은 수령 관련 필드를 검증하지 않고 버린다.
- `src/features/bets/adapters/mockBetsAdapter.ts`는 `QUEUED`·`CONFIRMED`·`REJECTED` 참가 목업만 제공한다.
- BE DTO에는 `payoutAmount: string | null`, `claimStatus`, `eventStatus`, `winningOptionIndex`, `settledAt`, `claimedAt`, `claimTxHash`가 정의되어 있다. `claimStatus`는 서버가 계산한 값을 그대로 사용한다.
- 실제 수령 API가 없으므로 HTTP 어댑터를 실서비스 계약에 맞춰 전환하지 않는다.

## 3. 무엇을 할 것인가

| 파일 | 내용 |
|---|---|
| `fe/src/features/bets/model/types.ts` | API 응답 타입과 화면 표시 타입을 분리한다. 정산 금액은 `string | null`로 유지하고, 수령 상태와 네 가지 정산 결과를 화면 모델에서 표현할 타입을 정의한다. |
| `fe/src/features/bets/api/betsApi.ts` | 정산 필드를 포함한 외부 응답 파서를 추가한다. 응답 필드 검증과 화면 모델 변환을 분리하고, 숫자 변환·정산 계산을 하지 않는다. |
| `fe/src/features/bets/adapters/mockBetsAdapter.ts` | 일반 배당, 적중자 0명 미지급, 이벤트 취소 환불, 미정산을 각각 확인할 수 있는 목업 행을 추가한다. 목업도 HTTP 응답과 동일한 파서·매퍼를 거친다. |
| `fe/src/features/bets/adapters/httpBetsAdapter.ts` | 기존 `getMyBets` 호출 경계를 유지한다. 실제 BE API 계약이 확정되기 전까지 endpoint나 별도 요청 로직은 확장하지 않는다. |
| `fe/docs/api/my-bets.md` | 이번에 확정한 정산 필드와 네 가지 목업 시나리오를 현재 FE 가정과 일치하도록 보완한다. |

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 응답 파싱 | 정산 필드가 문자열·nullable·서버 상태값으로 검증되고, 잘못된 타입은 파서 오류로 거절되는지 확인 |
| 매핑 경계 | API 응답 타입에서 화면 타입으로의 변환이 매퍼 한 곳에서만 일어나는지 코드 검토 |
| 네 가지 목업 | `VITE_BETS_ADAPTER=mock`에서 일반 배당·적중자 0명·취소 환불·미정산 행을 각각 조회하고 금액·정산 종류·수령 상태를 확인 |
| 금액 보존 | 큰 금액도 `number` 또는 `BigInt`로 변환되지 않고 문자열로 유지되는지 확인 |
| 정적 검사 | 구현 완료 후 `pnpm --filter fe lint`, `pnpm --filter fe typecheck`, 필요 시 `pnpm fe:build`를 각각 1회 실행 |

## 5. 하지 않을 것

- 프론트에서 배당 공식, 수수료 또는 환불액을 계산하지 않는다.
- `MyBetsPage.tsx`에 정산 UI를 추가하지 않는다. 표시 작업은 연결된 후속 FE 티켓 범위다.
- BE 수령 API, 컨트랙트, 백엔드 DTO를 수정하지 않는다.
- 실제 HTTP 응답을 임의로 확정하거나 새 의존성을 추가하지 않는다.
- `claimStatus`를 FE에서 `payoutAmount`·`claimedAt` 조합으로 재판정하지 않는다.

## 6. 열린 질문

없음. 현재 BE DTO에 정의된 `claimStatus` 값 집합을 목업·파서의 기준으로 사용하고, API 계약이 바뀌면 파서와 매퍼만 조정한다.
