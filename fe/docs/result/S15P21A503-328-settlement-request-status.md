# S15P21A503-328 확정 요청 처리 상태와 반영 대기 표시 결과

- 티켓: [S15P21A503-328](https://ssafy.atlassian.net/browse/S15P21A503-328)
- 계획서: [S15P21A503-328-settlement-request-status.md](../../../docs/plan/frontend/S15P21A503-328-settlement-request-status.md)
- 결과: 확정 요청의 전송 중·성공·실패 상태를 표시하고, 접수 성공 뒤 `SETTLED` 반영 대기를 안내하도록 구현했다.

## 구조

```text
betting-events/
├─ model/types.ts                         확정 요청·접수증 모델
├─ api/adminBettingEventsApi.ts           정산 endpoint와 응답 검증
├─ adapters/mockBettingEventsAdapter.ts   목업 해시·중복 요청 검증
├─ adapters/httpBettingEventsAdapter.ts   실제 정산 API 호출
└─ components/AdminBettingEventCard.tsx   전송 상태·해시·대기 안내
```

`CLOSED` 카드의 기존 승자 선택과 최종 확인 흐름은 유지한다. 요청 중에는 ref 잠금과 disabled 상태가 함께 적용되고, 성공하면 카드는 확정 접수 결과를 보여주며 목록 상태를 임의로 `SETTLED`로 바꾸지 않는다.

## 구현 내용

- 정산 요청 본문을 백엔드 계약인 `{ winningOptionIndex }`로 정렬했다.
- `POST /api/v1/admin/betting-events/:id/settlement` 응답 `{ chainId, txHash, nonce }`를 런타임 검증한다.
- 목업 어댑터가 접수증 해시를 반환하고 같은 이벤트의 중복 정산 요청을 거절한다.
- 성공 화면에 트랜잭션 해시와 체인 ID를 표시하고, 인덱서가 로그를 반영할 때까지 `SETTLED`가 되지 않는다는 안내를 추가했다.
- HTTP 어댑터가 준비되지 않은 오류를 반환하던 상태에서 실제 정산 endpoint 호출로 전환했다.

## 검증 결과

- `pnpm --filter fe lint`: 통과
- `pnpm --filter fe typecheck`: 통과 (`@app/shared`를 먼저 빌드)
- `pnpm fe:build`: 통과 (TypeScript build 및 Vite production build)

## 남은 위험

- 현재 이벤트 목록 응답에는 325번의 확정 요청 해시 필드가 아직 포함되지 않아, 새로고침 뒤 대기 상태 복원은 백엔드 목록 계약 반영 후 연결해야 한다.
- 실제 브라우저에서의 성공·실패·키보드 조작 검증은 별도 수동 확인이 필요하다.
