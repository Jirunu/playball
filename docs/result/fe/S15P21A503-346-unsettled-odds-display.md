# S15P21A503-346 — 미정산 이벤트의 예상 배당 표시 구분 결과

## 1. 작업 정보

- 티켓: [S15P21A503-346](https://ssafy.atlassian.net/browse/S15P21A503-346)
- 브랜치: `feature/S15P21A503-346-unsettled-odds-display`
- 기준: 최신 `origin/develop` `4be108274d030c2488ae55b9642ea20f77ca24ab`
- 계획서: [`docs/plan/fe/S15P21A503-346-unsettled-odds-display.md`](../../plan/fe/S15P21A503-346-unsettled-odds-display.md)
- 결과: 정산 전 배당은 `예상 배당`, 정산 완료 배당은 `확정 배당`으로 텍스트와 상태색을 함께 표시한다.

## 2. 변경 구조

```text
PublicEventDetail
└─ EventOddsPanel
   ├─ status 전달
   ├─ SETTLED      → 확정 배당 + 정산 결과 안내
   └─ 그 외 상태   → 예상 배당 + 정산 전 변동 안내
```

변경 파일은 이벤트 상세 조립부와 배당 패널 두 곳이다. API 응답, 배당 계산, 공용 타입, 어댑터는 변경하지 않았다.

## 3. 파일별 변경

### `fe/src/features/betting-events/components/PublicEventDetail.tsx`

- 상세 이벤트의 `status`를 `EventOddsPanel`에 전달한다.
- 기존 상태 칩, 로딩, 오류, 재시도 및 마감 시각 표시 흐름은 유지한다.

### `fe/src/features/betting-events/components/EventOddsPanel.tsx`

- `SETTLED`일 때 `확정 배당` 배지와 `정산 결과가 반영된 확정 배당입니다.` 안내를 표시한다.
- `OPEN`, `CLOSED`, `CANCELLED`일 때 `예상 배당` 배지와 `현재 참여 현황 기준 예상값이며 정산 전까지 변동될 수 있습니다.` 안내를 표시한다.
- 기존 배당 숫자, 배당 없음 `—`, 읽을 수 없는 값 `확인 필요`, 풀·지분·주의 문구는 유지한다.
- 상태 의미는 배지의 텍스트와 색을 함께 사용해 색상만으로 전달하지 않는다. `수령 가능` 문구나 수령 동작은 추가하지 않았다.

## 4. 검증 결과

| 확인 | 결과 |
|---|---|
| 최신 기준 반영 | 통과 — `git fetch origin develop` 후 브랜치를 `origin/develop` `4be1082`에 fast-forward 반영 |
| `git diff --check` | 통과 |
| `pnpm install --frozen-lockfile` | 통과 — lockfile 변경 없이 기존 의존성 설치 |
| `pnpm --filter fe lint` | 통과 |
| `pnpm --filter @app/shared build` | 통과 — FE 타입체크 선행 조건인 공유 타입 선언 생성 |
| `pnpm --filter fe typecheck` | 통과 |
| 변경 범위 | 통과 — FE 컴포넌트 2개와 계획·결과 문서만 변경 |
| 브라우저 수동 확인 | 미실행 |
| `pnpm fe:build` | 미실행 — 라우팅·빌드 설정 변경이 없어 이번 검증에서는 생략 |

## 5. 남은 위험

- 브라우저에서 `OPEN`·`CLOSED`·`SETTLED` 상세를 직접 열어 배지와 안내 문구의 실제 줄바꿈·시각 대비를 확인하지 않았다.
- 테스트 프레임워크가 없는 기존 FE 구조를 유지했으므로 별도 자동 UI 테스트는 추가하지 않았다.
- `CANCELLED`는 티켓 완료 기준에는 없지만 `SETTLED`가 아니므로 예상 배당으로 분류했다. 취소 이벤트의 배당 표시 정책이 별도로 정해지면 후속 티켓에서 조정해야 한다.
