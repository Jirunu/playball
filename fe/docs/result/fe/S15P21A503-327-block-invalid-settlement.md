# S15P21A503-327 확정 불가 상태 이벤트의 요청 차단

- 티켓: https://ssafy.atlassian.net/browse/S15P21A503-327
- 기준 커밋: 326번 `85949c1` 관리자 결과 확정 화면
- 계획서: [S15P21A503-327 계획서](../../plan/fe/S15P21A503-327-block-invalid-settlement.md)
- 결과: 서버 status가 `CLOSED`인 이벤트만 확정 UI와 요청 경로를 사용할 수 있다.

## 구조

관리자 `/admin/events` 라우트가 326번의 `betting-events` 목록과 카드로 연결된다. 카드의 상태 판정은 모델 함수 하나를 사용하며, 목업 adapter도 같은 규칙으로 재검증한다.

```text
AdminEventList
  └─ AdminBettingEventCard
       ├─ status !== CLOSED → BettingEventCard만 표시
       └─ status === CLOSED → 선택 → 확인 → adapter.settle()
```

## 변경 내용

- `model/types.ts`에 `canSettleBettingEvent`와 사용자용 차단 문구를 추가했다. `closeTime` 계산으로 서버 status를 덮지 않는다.
- `AdminBettingEventCard`는 `CLOSED`가 아니면 결과 확정 버튼을 렌더링하지 않는다. 제출 직전에도 같은 판정을 수행한다.
- `MockBettingEventsAdapter.settle`은 이벤트 상태를 다시 확인하고, 불가 상태에는 동일한 `ApiError` 사유를 반환한다.
- 관리자 라우트를 병합된 `betting-events` 화면으로 연결하고, `routePaths`·오류 표시 변환 모듈을 반영했다.
- 최신 develop 기준의 `VITE_BETTING_EVENTS_ADAPTER` 설정을 그대로 사용한다.

## 검증 결과

- `git diff --check`: 통과
- `pnpm --filter fe lint`: 통과
- `pnpm fe:build`: 통과. shared 타입 빌드, FE typecheck, Vite production build를 포함한다.
- 리베이스 후 기준 HEAD는 `e0ae57b50af9189ef4418b84a712caa13d97d6d1`이며, 변경은 detached worktree에 남아 있다.

## 남은 위험

HTTP adapter의 확정 API는 326번 범위에서 `NOT_IMPLEMENTED`를 반환한다. 백엔드 확정 endpoint가 준비되면 같은 상태 오류와 서버 거절 사유가 유지되는지 연동 검증이 필요하다. FE 판정은 서버와 컨트랙트의 권한 검증을 대체하지 않는다.
