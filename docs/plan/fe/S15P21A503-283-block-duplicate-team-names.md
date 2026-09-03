# S15P21A503-283 — 같은 팀명 입력 차단 계획

## 1. 티켓 정보

- 티켓: [S15P21A503-283](https://ssafy.atlassian.net/browse/S15P21A503-283)
- 제목: [FE] 같은 팀명 입력 차단
- 담당: 이현우 / 우선순위: Medium / Story Points: 1
- 상위 에픽: [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) — [DEV] 1.1 관리자가 예측 주제를 생성할 수 있다.
- 상태: 진행 중 (Jira 전환 완료)
- 브랜치: `feature/S15P21A503-283-block-duplicate-team-names`
- 기준: 2026-09-04 `git fetch origin` 후 `origin/develop`의 `a48fe8b85cde9b032a237f72638d6efde7f67588`에서 생성
- 단계: 계획 검토 대기. 사용자 확인 전 구현하지 않는다.

### 티켓 설명 원문

Slice 1.1.1 의 완료 조건인 "같은 팀명 차단"이 선택지 문구 비교로만 걸린다. 팀 A·B 칸에 같은 이름을 넣은 것 자체는 오류로 알려주지 않는다.

작업 지침: `fe/docs/admin-betting-events-work-guide.md` (§5 T4)

### 완료 기준 원문

- 공백 정규화 후 두 팀명이 같으면 오류 문구가 보이고 제출되지 않는다
- 첫 오류 필드로 초점이 이동한다
- 팀 칸을 서버로 보내지 않는 기존 동작이 유지된다

## 2. 왜 필요한가

팀 입력은 선택지 자동 채움용이다. 현재 선택지만 비교하므로 팀명이 같아도 선택지를 서로 다르게 수정하면 제출할 수 있다. 선택지의 의미를 해석하거나 서버 계약을 늘리지 않고 팀 입력 자체에서 이 누락을 막는다.

## 3. 현재 상태와 분석 근거

- `fe/src/features/betting-events/components/AdminEventCreate.tsx`의 `validate()`는 제목·선택지·일시·금액을 검사하지만 팀명을 비교하지 않는다.
- `FormErrors`는 `keyof BettingEventForm`을 포함하므로 `teamA`, `teamB`를 이미 허용한다. 타입 확장이나 중복 키 선언은 필요 없다.
- `FIELD_ORDER`에는 팀 키가 없다. `handleSubmit()`은 이 배열의 첫 오류를 찾아 초점 이동 후 반환하므로 새 오류 키를 배열에 넣지 않으면 제출 차단도 누락될 수 있다.
- 팀 입력은 `aria-label`만 있으며 초점 이동용 `id`, `aria-invalid`, 오류 설명 연결이 없다.
- `updateTeam()`은 수동 수정한 선택지를 보존하고 자동 제안값만 갱신한다. 이 동작을 유지한다.
- `model/types.ts`의 팀 필드는 입력 편의용이고, `api/adminBettingEventsApi.ts`의 `toCreateRequest()`는 명시적으로 요청 필드를 구성해 팀 필드를 제외한다.
- S15P21A503-235는 사용자 전달 사항대로 `AdminEventCreate.tsx`를 변경하지 않았으므로 직접 영향이 없다. 최신 기준에 있는 pending 관련 타입·API는 수정하지 않는다.
- 루트/FE AGENTS, README, package.json, Vite/TypeScript 설정, coding/design-system/styling 및 작업 안내 §5 T4를 참고했다.
- 문서 불일치: FE README에는 디자인 미확정·이전 prediction-events 구조가 남아 있다. 실제 betting-events 구조와 확정된 design-system을 따른다. 작업 안내의 과거 pending 미착수 설명도 현재 코드와 다르며 이번에 정리하지 않는다.

## 4. 파일별 작업 범위

| 파일 | 계획 |
| --- | --- |
| `fe/src/features/betting-events/components/AdminEventCreate.tsx` | 팀명 비교, 팀 B 오류, 화면 순서에 맞춘 `FIELD_ORDER`, 팀 입력 ID·접근성·오류 표시 및 팀 수정 시 관련 오류 해제만 추가 |
| `docs/plan/fe/S15P21A503-283-block-duplicate-team-names.md` | 본 계획 및 사용자 확인 사항 기록 |
| `docs/result/fe/S15P21A503-283-block-duplicate-team-names.md` | 구현 승인 후 실제 변경·검증·남은 위험 기록. 이번 단계에서는 만들지 않음 |

### 최소 구현안 — 확인 후 적용

1. 비교할 때만 `trim().replace(/\s+/g, ' ')`로 앞뒤 공백 제거 및 연속 공백을 한 칸으로 정규화한다. 입력 원문·자동 생성 선택지·요청 매핑은 바꾸지 않는다.
2. 정규화한 두 값이 모두 비어 있지 않고 같으면 `errors.teamB = '두 팀명을 다르게 입력하세요.'`를 설정한다. 빈 팀 입력을 필수로 바꾸지 않는다.
3. `FIELD_ORDER`의 category 다음, labels0 이전에 팀 B 키를 추가한다. 오류는 중복 입력을 수정할 두 번째 칸에 하나만 둔다. 제목 오류가 있으면 제목이 먼저다.
4. 팀 입력에 `event-teamA`, `event-teamB` ID를 부여하고 팀 B의 오류를 `aria-invalid`, `aria-describedby`와 연결한다. 오류 문구는 기존 작업 안내의 `text-body-sm text-failed` + `role="alert"` 패턴을 따른다.
5. 어느 팀을 수정하든 팀 B 중복 오류를 해제하고 다음 제출에서 재검증한다. 기존 선택지 오류 해제와 수동 입력 보존을 유지한다.

기존 FIELD의 토큰·navy 3px 포커스 링, 2열 배치와 spacing을 재사용한다. 새 색·크기·컴포넌트·전역 토큰은 도입하지 않는다.

## 5. 단계별 검증 계획

아래는 구현 승인 이후의 검증 계획이며 이번 단계에서 실행하지 않는다.

| 단계 | 확인 방법 |
| --- | --- |
| 동일 팀 차단 | 다른 입력을 유효하게 두고 팀 A/B를 동일하게 입력, 선택지는 서로 다르게 수동 수정 후 제출 → 팀 오류 표시, 생성 호출 없음, 팀 B 초점 |
| 공백 정규화 | ` 두산  베어스 ` / `두산 베어스` 및 탭·연속 공백 조합 → 동일하게 차단 |
| 첫 오류 우선순위 | 빈 제목 + 같은 팀명 → 제목 초점. 제목 유효 + 팀 중복 + 선택지 오류 → 팀 B 초점 |
| 수정 후 회복 | 팀 A 또는 B를 다르게 변경 → 중복 오류 해제, 다시 제출 시 정상 흐름. 수동 수정 선택지 보존 |
| 기존 선택 입력 유지 | 두 팀 모두 빈 값·공백만 입력하거나 한 팀만 입력하고 선택지는 유효 → 팀 중복 오류 없음 |
| 기존 선택지 검증 | 서로 다른 팀 + 동일 선택지 → 기존 선택지 오류와 초점 동작 유지 |
| 요청 경계 | mock adapter 입력 또는 허용된 테스트 HTTP 요청 payload 확인 → teamA/teamB 없음, 기존 title/category/labels/시각/금액 구성 유지. 실제 온체인 생성은 별도 승인 없는 검증 수단으로 사용하지 않음 |
| 접근성·시각 | 키보드 제출 후 초점, 오류 설명 연결 및 문구 확인. 1280px 이상·확대·긴 오류에서도 레이아웃 확인 |
| 정적 검증 | MR 직전에 루트 `pnpm lint`, `pnpm typecheck` 각각 한 번. 루트 lint는 FE를 포함하지 않으므로 `pnpm --filter fe lint`도 한 번. 루트 typecheck는 재귀 실행으로 FE를 포함하므로 FE typecheck 중복 실행 없음 |

프런트 테스트 스크립트가 없으므로 새 테스트 프레임워크를 추가하지 않는다. 라우팅·빌드 설정·번들 경계 변경이 없어 production build는 기본 필수 대상이 아니며 필요성이 생기면 별도로 기록한다.

## 6. 하지 않을 것

- 오류 재시도 처리, 종목 고정 표시, pending 화면, 생성 성공 요약 변경
- buttonStyles 공용화, 공용 Input 추출, 기존 폼 전체 접근성·스타일 재작업
- API·adapter·요청 타입·백엔드·컨트랙트 변경
- 팀명 필수화, 구단 목록 도입, 영문 대소문자/유니코드 정규화, 모든 내부 공백 삭제
- 선택지 정규화·자동 채움 방식 변경, 인접 코드 리팩터링 및 낡은 문서 일괄 정리
- 이번 단계의 구현·lint·typecheck·build·커밋·push·MR

## 7. 열린 질문과 위험

- 공백 정규화는 앞뒤 제거 + 연속 공백 한 칸 치환을 제안한다. `두산베어스`와 `두산 베어스`까지 같은 이름으로 보는 모든 공백 제거 방식은 별도 의미 변경이므로 적용하지 않는다. 이 기준을 계획 승인 시 확인한다.
- 오류는 기존 선택지 중복 처리처럼 팀 B 한 칸에 두는 안이다. 두 팀 모두 오류로 표시하는 요구가 있으면 구현 전에 계획을 수정한다.
- 아직 구현·동작 검증을 하지 않았으므로 완료 기준 충족은 미확인이다. 사용자 계획 확인을 받은 뒤 구현한다.
