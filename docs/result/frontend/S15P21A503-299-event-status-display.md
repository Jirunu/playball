# [S15P21A503-299] 이벤트 목록 카드 상태 구분 표시 — 결과 문서

- **티켓**: [S15P21A503-299](https://ssafy.atlassian.net/browse/S15P21A503-299) — `[FE] 이벤트 목록 카드 상태 구분 표시`
- **브랜치**: `feature/S15P21A503-299-event-status-display`
- **계획 문서**: [plan/frontend/S15P21A503-299-event-status-display.md](../../plan/frontend/S15P21A503-299-event-status-display.md)
- **결과**: 카드 상태 칩과 참가 가능 표시를 구현하고 상태 토큰 의미 배정을 문서화했다.

## §1. 구조 — 무엇이 바뀌었나

```text
fe/src/features/betting-events/components/BettingEventCard.tsx  [수정] 상태별 칩·참가 가능 표시
fe/docs/conventions/design-system.md                             [수정] OPEN·CANCELLED 의미 배정
```

카드의 서버 상태를 먼저 확인한 뒤, `OPEN`인 경우에만 `displayClosesAt`을 비교한다.

```text
BettingEvent.status
        │
        ├─ CLOSED / SETTLED / CANCELLED → 상태 칩만 표시
        └─ OPEN → displayClosesAt이 미래일 때만 "참가 가능" 표시
```

## §2. 코드 — 파일별 변경 내용

### 2-1. `BettingEventCard.tsx`

- `OPEN`, `CLOSED`, `SETTLED`, `CANCELLED`에 각각 다른 칩 색상을 적용했다.
- 모든 상태명을 텍스트로 유지해 색상만으로 상태를 전달하지 않는다.
- `OPEN`이면서 `displayClosesAt`이 미래인 경우에만 `참가 가능` 문구를 표시한다.
- 마감 시각이 잘못되었거나 이미 지난 경우에는 참가 가능으로 표시하지 않는다.
- `CLOSED`·`SETTLED`·`CANCELLED`에는 참가 가능 문구를 표시하지 않는다.

### 2-2. `design-system.md`

- `info`를 진행 중인 이벤트에 사용할 수 있도록 의미를 확장했다.
- `pending`을 취소된 이벤트의 주의 상태에도 사용할 수 있도록 기록했다.
- `failed`는 기존대로 시스템 오류 전용으로 유지했다.

## §3. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | 실행 불가 — `node_modules`가 없어 `tsc`를 찾지 못함 |
| `pnpm --filter fe lint` | 실행 불가 — `node_modules`가 없어 `oxlint`를 찾지 못함 |
| `pnpm fe:build` | 실행 불가 — `packages/shared` 빌드에서 `tsc`를 찾지 못함 |
| 코드·문서 diff 확인 | 완료 — 요청 범위의 2개 파일과 계획서만 변경됨 |

FE 의존성이 설치되지 않은 환경이라 정적 검증 명령은 모두 도구 탐색 단계에서 중단됐다. 새 의존성이나 테스트 프레임워크는 추가하지 않았다.

## §4. 아직 안 끝난 것 / 남은 위험

- 의존성 설치 후 `typecheck`, `lint`, `build`를 다시 실행해야 한다.
- 브라우저에서 네 상태와 `displayClosesAt` 과거·미래 경계를 직접 확인하는 수동 검증은 의존성 및 개발 서버가 준비된 뒤 수행해야 한다.
- `CANCELLED`를 `pending` 계열로 표현하는 것은 기존 팔레트에서 `failed`를 배제하고 별도 상태로 구분하기 위한 결정이다. 디자인 리뷰에서 별도 취소 토큰이 필요하다고 판단되면 후속 디자인 시스템 티켓으로 분리한다.
