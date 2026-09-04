# S15P21A503-300 정산 완료 이벤트 AI 요약 표시 결과

- 티켓: [S15P21A503-300](https://ssafy.atlassian.net/browse/S15P21A503-300)
- 브랜치: `feature/S15P21A503-300-settled-ai-summary`
- 계획서: [S15P21A503-300-settled-ai-summary.md](../../plan/frontend/S15P21A503-300-settled-ai-summary.md)
- 결과: `SETTLED` 카드에만 선택적 AI 경기 요약을 표시하도록 구현

## 개념 정리

AI 요약은 정산 완료 경기의 결과를 설명하는 사실 정보다. 예측, 확률 단정 또는 참여 추천을 제공하지 않으며, 요약 데이터가 없으면 기존 이벤트 카드만 표시한다.

## 구조

```text
이벤트 목록 응답
  └─ API 파서: 선택적 aiSummary를 문자열만 수용하고 그 외에는 null로 정규화
       └─ BettingEvent
            └─ BettingEventCard: SETTLED + 요약 존재 시에만 경기 요약 표시
```

## 변경 내용

### `src/features/betting-events/model/types.ts`

`BettingEvent`에 `aiSummary: string | null`을 추가해 요약 부재를 명시적으로 표현했다.

### `src/features/betting-events/api/adminBettingEventsApi.ts`

목록 이벤트 파서에서 `aiSummary`를 선택 필드로 읽는다. 문자열이 아니거나 누락된 값은 `null`로 바꾸므로 요약 데이터가 기본 이벤트 표시를 깨뜨리지 않는다.

### `src/features/betting-events/adapters/mockBettingEventsAdapter.ts`

정산 완료 목업 이벤트에 사실 기반 경기 요약을 넣고, 나머지 상태에는 `null`을 넣어 상태 조건을 확인할 수 있게 했다.

### `src/features/betting-events/components/BettingEventCard.tsx`

`SETTLED` 상태이면서 요약이 있는 경우에만 `body-sm` 본문으로 `경기 요약`을 표시한다. 다른 상태, 누락된 요약에서는 기존 카드 정보만 유지한다.

## 검증 결과

- `git diff --check` → 통과
- `pnpm --filter fe lint` → 실행 불가: 저장소에 `node_modules`가 없어 `oxlint`를 찾지 못함
- `pnpm --filter fe typecheck` → 실행 불가: 저장소에 `node_modules`가 없어 `tsc`를 찾지 못함
- 새 의존성 설치는 하지 않음

## 아직 안 끝난 것 / 남은 위험

- 실제 AI 요약 API와 응답 DTO는 S15P21A503-180에서 확정되어야 한다. 확정 후 현재 API 경계의 가정 필드명과 연결 방식을 실제 계약에 맞춰 조정해야 한다.
- 현재 저장소 의존성 미설치로 lint/typecheck의 실행 결과를 확인하지 못했다.
