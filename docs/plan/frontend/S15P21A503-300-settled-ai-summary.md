# S15P21A503-300 정산 완료 이벤트 AI 요약 표시 계획

## 티켓 정보

- 티켓: [S15P21A503-300](https://ssafy.atlassian.net/browse/S15P21A503-300)
- 제목: `[FE] 정산 완료 이벤트 AI 요약 표시`
- 브랜치: `feature/S15P21A503-300-settled-ai-summary`
- 담당: 이현우
- 상위 에픽: [S15P21A503-84 `[DEV] 1.2 사용자가 배팅 목록을 조회한다.`](https://ssafy.atlassian.net/browse/S15P21A503-84)
- 상태: 진행 중

### 완료 기준

1. `SETTLED` 이벤트에만 AI 경기 요약 문장이 표시된다.
2. 요약이 없거나 요약 로드에 실패해도 카드의 기본 정보는 그대로 표시된다.
3. 화면에 승패 예측 또는 참여 추천 문구가 노출되지 않는다.
4. 요약은 heading이 아닌 본문 계열(`body-sm`)로 표시한다.

## 배경

정산이 끝난 이벤트를 확인하는 사용자는 경기 결과를 이해할 수 있는 사실 기반 요약을 함께 볼 수 있어야 한다. 현재 이벤트 카드에는 상태와 기본 정보만 있고, `SETTLED` 상태를 위한 AI 결과 요약 표시 경로가 없다.

현재 서버에 요약을 제공하는 확정 API가 없다. 스키마에는 `AiContent.RESULT_SUMMARY`가 있으나 이벤트 목록 응답 DTO에는 요약 필드가 없으며, 생성 티켓 S15P21A503-180도 아직 착수 전이다. 따라서 이번 FE 작업은 가정한 어댑터 계약과 목업으로 화면 동작을 먼저 연결하고, 실제 계약이 확정되면 어댑터 경계만 교체하는 범위로 계획한다.

## 현재 상태

- 이벤트 도메인은 `src/features/betting-events/`에 있다.
- `BettingEvent`에는 `status`와 기본 이벤트 정보가 있으나 AI 요약 필드가 없다.
- `BettingEventCard`가 관리자 이벤트 목록 카드의 공통 표시를 담당하고, `AdminBettingEventCard`는 이를 그대로 사용한다.
- `MockBettingEventsAdapter`에는 `SETTLED` 목업 이벤트가 하나 있으나 요약 데이터는 없다.
- `adminBettingEventsApi.ts`의 이벤트 응답 파서는 현재 기본 이벤트 필드만 검증한다.
- HTTP API에는 요약 제공 계약이 아직 없으므로 실제 API 연동 검증은 계약 확정 후 수행해야 한다.

## 작업 범위

### `src/features/betting-events/model/types.ts`

- 화면이 소비할 AI 결과 요약 타입 또는 선택적 요약 필드를 정의한다.
- 요약이 없는 상태를 표현할 수 있도록 `null`/`undefined` 처리 계약을 명확히 한다.

### `src/features/betting-events/api/adminBettingEventsApi.ts`

- 가정한 응답 계약에 맞춰 요약 필드를 API 경계에서 검증하고 화면 타입으로 변환한다.
- 요약 누락을 전체 이벤트 응답 실패로 만들지 않도록 선택적 필드로 처리한다.

### `src/features/betting-events/adapters/bettingEventsAdapter.ts`

- 현재 목록 어댑터 경계를 유지하면서 요약 데이터가 전달되도록 필요한 최소 계약만 반영한다.
- 확정 API가 없는 동안 목업과 HTTP 구현이 같은 화면 타입을 제공하도록 한다.

### `src/features/betting-events/adapters/mockBettingEventsAdapter.ts`

- `SETTLED` 목업 이벤트에 사실 기반 결과 요약을 추가한다.
- `OPEN`, `CLOSED`, `CANCELLED` 이벤트에는 요약을 제공하지 않아 상태별 표시 조건을 검증할 수 있게 한다.
- 요약 누락 또는 실패에 해당하는 목업 경로가 필요할 경우 기본 카드 표시가 유지되는 최소 시나리오를 구성한다.

### `src/features/betting-events/components/BettingEventCard.tsx`

- `event.status === 'SETTLED'`이고 요약이 있을 때만 본문 계열 텍스트로 표시한다.
- 요약이 없거나 로드 실패한 경우 요약 영역을 숨기고 기존 카드 정보와 레이아웃을 유지한다.
- 예측·추천으로 해석될 수 있는 표현을 추가하지 않고, 접근 가능한 의미 구조를 유지한다.

### `src/features/betting-events/components/AdminBettingEventCard.tsx`

- 공통 카드 변경으로 관리자 카드에 의도치 않은 동작 변화가 없는지 확인한다. 별도 로직 추가는 필요할 때만 한다.

## 검증 방법

1. 타입·API 경계 → 요약이 있는 `SETTLED` 이벤트와 요약이 없는 이벤트가 각각 정상적으로 파싱되는지 확인한다.
2. 목업 목록 → `SETTLED` 카드에만 요약이 보이고 다른 상태 카드에는 보이지 않는지 확인한다.
3. 누락·실패 시나리오 → 요약 데이터가 없거나 요약 로드가 실패해도 카드 제목·상태·선택지·일정·금액이 유지되는지 확인한다.
4. 문구 검토 → 승패 예측, 확률 단정, 참여 추천 문구가 추가되지 않았는지 확인한다.
5. 스타일 검토 → 요약이 `body-sm`과 확정된 토큰을 사용하고 heading이나 임의 색·간격을 사용하지 않는지 확인한다.
6. 정적 검증 → 구현 완료 후 MR 직전에 `pnpm --filter fe lint`, `pnpm --filter fe typecheck`, 필요 시 `pnpm fe:build`를 각각 확인한다.

## 하지 않을 것

- 이번 티켓에서 AI 요약 생성 모델이나 백엔드 API를 구현하지 않는다.
- 확정되지 않은 응답 DTO를 임의로 백엔드·공유 스키마에 반영하지 않는다.
- `OPEN`, `CLOSED`, `CANCELLED` 카드에 요약을 표시하지 않는다.
- AI 문구가 승패 예측, 확률, 베팅 또는 참여 추천을 하도록 만들지 않는다.
- 새 상태 관리 도구, UI 라이브러리 또는 의존성을 추가하지 않는다.
- 이벤트 카드와 무관한 화면·라우팅·지갑 연동을 수정하지 않는다.

## 열린 질문

- S15P21A503-180 완료 후 확정될 요약 제공 방식이 이벤트 목록 응답의 선택 필드인지, 별도 이벤트별 조회인지 확인이 필요하다. 확정 전까지는 현재 티켓 설명의 가정 어댑터 계약을 사용한다.
- 실제 요약 필드명과 응답 오류 형태가 확정되면 이 계획의 API 경계 범위를 그 계약에 맞춰 조정한다.

## 사용자 확인 대기

이 계획서를 기준으로 사용자 확인을 받은 뒤에만 코드 구현을 시작한다.
