# S15P21A503-283 — 같은 팀명 입력 차단 결과

## CI 통합 오류 보완 (2026-09-05)

develop 병합 후 공개 목록 파서가 필수 `BettingEvent.aiSummary` 필드를 반환하지 않아 TS2322가 발생했다. 사용자 승인으로 `publicBettingEventsApi.ts`의 반환 객체에 문자열이면 원문, 그 외에는 null을 전달하는 매핑을 추가했다. 기존 관리자 API 파서와 동일한 처리다.

- 수정 후 `pnpm --filter fe lint`: 통과 (exit 0).
- 수정 후 `pnpm --filter fe typecheck`: 통과 (exit 0).
- 아래 초기 검증 기록과 달리 현재 FE 정적 검사는 통과했다. 브라우저 수동 검증은 추가로 실행하지 않았다.

## 1. 작업 정보

- 티켓: [S15P21A503-283](https://ssafy.atlassian.net/browse/S15P21A503-283) — [FE] 같은 팀명 입력 차단
- 브랜치: `feature/S15P21A503-283-block-duplicate-team-names`
- 계획서: [`docs/plan/fe/S15P21A503-283-block-duplicate-team-names.md`](../../plan/fe/S15P21A503-283-block-duplicate-team-names.md)
- 결과: 팀 A·B의 공백 정규화 결과가 같으면 팀 B 오류를 보이고 생성 제출을 중단한다.

## 2. 변경 구조

```text
AdminEventCreate.tsx
├─ normalizeTeamName()        팀명 비교 전 공백 정규화
├─ validate()                 같은 팀명을 teamB 오류로 등록
├─ FIELD_ORDER                teamB를 초점 이동 순서에 추가
├─ updateTeam()               팀 수정 시 teamB 오류를 해제
└─ 팀 B input / 오류 문구     id, aria-invalid, aria-describedby, role="alert" 연결
```

`teamA`와 `teamB`는 계속 폼 입력 편의값으로만 남는다. `toCreateRequest()`의 명시적 요청 변환은 수정하지 않았으므로 서버 payload에는 포함되지 않는다.

## 3. 파일별 변경

### `fe/src/features/betting-events/components/AdminEventCreate.tsx`

- `normalizeTeamName()`이 앞뒤 공백을 제거하고 연속 공백(탭·줄바꿈 포함)을 한 칸으로 축소한다. 입력값·자동 생성 선택지·API payload는 바꾸지 않는다.
- 정규화한 두 팀명이 모두 존재하고 같으면 팀 B에 `두 팀명을 다르게 입력하세요.` 오류를 설정한다. 팀명을 필수값으로 변경하지 않았다.
- `FIELD_ORDER`에 `teamB`를 추가해 제목·카테고리 다음의 첫 오류로 초점이 이동한다.
- 팀 B 입력에 안정적 ID 및 오류 접근성 속성을 추가하고, 오류 문구는 `role="alert"`로 알린다.
- 어느 팀이든 수정하면 중복 팀 오류만 해제한다. 다음 제출에서는 다시 검증하며, 수동으로 수정한 선택지를 보존하는 기존 로직을 유지한다.

## 4. 검증 결과

| 확인 | 결과 |
| --- | --- |
| `git diff --check` | 통과 — 공백 오류 없음 |
| 변경 범위 검토 | 통과 — 생성 폼 컴포넌트와 계획/결과 문서만 변경 |
| 요청 경계 검토 | 통과 — 요청 매퍼·adapter·모델 타입 변경 없음. 따라서 팀 입력이 payload에 추가되지 않음 |
| 브라우저 수동 검증 | 미실행 — 개발 서버를 시작하지 않음 |
| `pnpm --filter fe lint` | 미실행 — 규칙에 따라 MR 직전에 한 번 실행 |
| `pnpm typecheck` | 미실행 — 규칙에 따라 MR 직전에 한 번 실행 |

## 5. 남은 위험

- 정적 검사와 브라우저 수동 확인이 아직 남아 있어, 실제 렌더링·키보드 초점 이동은 MR 전 검증에서 확인해야 한다.
- 비교 기준은 앞뒤 제거와 연속 공백 축소다. 모든 공백을 제거하거나 대소문자·유니코드까지 동일시하지 않으며, 이는 티켓 범위 밖 의미 변경을 피하기 위한 선택이다.
