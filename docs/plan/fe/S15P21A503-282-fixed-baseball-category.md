# [S15P21A503-282] 생성 폼 종목 야구 고정 표시 계획

## 1. 티켓 정보

- 티켓: [S15P21A503-282](https://ssafy.atlassian.net/browse/S15P21A503-282)
- 제목: `[FE] 생성 폼의 종목을 야구 고정 표시로 변경`
- 담당: 이현우
- 상위 에픽: [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) `[DEV] 1.1 관리자가 예측 주제를 생성할 수 있다.`
- 상태: `진행 중` (2026-09-04 전환 확인)
- 브랜치: `feature/S15P21A503-282-fixed-baseball-category`
- 기준: `git fetch origin` 후 `origin/develop`의 `a48fe8b85cde9b032a237f72638d6efde7f67588`에서 생성. 로컬 develop이나 다른 기능 브랜치를 기반으로 하지 않았다.
- 작업 지침: `fe/docs/admin-betting-events-work-guide.md` §5 T3

### Jira 설명 원문

Slice 1.1.1 은 종목을 야구로 고정한다. 지금은 항목이 하나뿐인 셀렉트라서 고를 수 있는 것처럼 보인다.

### 완료 기준 원문

- 선택 컨트롤이 없고 고정 표기로 보인다
- 요청 바디의 `category` 는 그대로 `'KBO'` 다
- `EVENT_CATEGORIES` 상수를 지우지 않는다 (종목이 늘면 다시 셀렉트가 된다)

## 2. 왜 이 작업이 필요한가

선택 가능한 종목이 하나뿐인데 셀렉트를 제공하면 사용자가 다른 종목을 고를 수 있다고 오해한다.
생성 폼에는 `종목`과 `야구`를 정적 정보로 표시하고, 서버에 전달하는 식별값 `KBO`는 유지한다.
이는 표시와 상호작용의 변경이며 API 계약이나 종목 확장 작업이 아니다.

## 3. 현재 상태와 분석 근거

- 루트 README·AGENTS, FE AGENTS·README·package.json·Vite/TypeScript 설정, coding·design-system·styling 문서와 T3 지침을 확인했다.
- 실제 도메인 경로는 `fe/src/features/betting-events/`다. FE README의 `prediction-events/` 경로와 토큰 미확정 설명은 오래됐다. 현재 코드와 확정 디자인 시스템을 따른다.
- `components/AdminEventCreate.tsx`는 `카테고리` 라벨과 `event-category` 셀렉트를 렌더링한다. 선택 변경 시 타입 단언으로 `form.category`를 갱신한다.
- `EMPTY_FORM.category`는 이미 `'KBO'`다. 성공 후 새 이벤트 만들기도 `EMPTY_FORM`으로 초기화한다.
- `FIELD_ORDER`에 `category`가 있지만 `validate()`에는 종목 오류를 만드는 규칙이 없다.
- `model/types.ts`의 `EVENT_CATEGORIES`는 `[{ value: 'KBO', label: 'KBO' }] as const`이고 `EventCategory` 타입의 원본이다. feature 진입점에서도 재export한다.
- `api/adminBettingEventsApi.ts`의 `toCreateRequest()`는 `form.category`를 요청에 그대로 넣는다. 생성은 adapter → feature API → 공용 HTTP client를 경유한다.
- S15P21A503-235의 `StalePendingEvent`와 pending 응답 파서는 category를 포함하지 않는다. pending 화면에 종목 표시를 추가하지 않는다.
- 생성 폼은 이미 `text-body-sm`, `border-n-400`, `bg-n-0` 등의 확정 토큰을 사용한다. 새 토큰이나 공용 컴포넌트가 필요하지 않다.
- FE 전용 테스트 스크립트는 없다. 루트 `lint`는 BE와 shared만 대상으로 하므로 추후 FE lint는 별도 명령이 필요하다.

## 4. 파일별 작업 범위

### `fe/src/features/betting-events/components/AdminEventCreate.tsx`

- 종목 셀렉트와 해당 onChange·타입 단언을 제거한다.
- 같은 위치에 `dl`/`dt`/`dd`로 `종목` / `야구`를 표시한다. 입력 요소가 아니므로 `label htmlFor`, select 역할, tabIndex, disabled input을 사용하지 않는다.
- 항목 간격은 기존 `space-y-2`, 항목명은 `text-body-sm font-medium`, 값은 `text-body text-navy`로 표시한다. 입력처럼 보이는 테두리·화살표·포커스 링은 추가하지 않는다.
- `EMPTY_FORM.category: 'KBO'`와 요청 변환 호출은 유지한다. 숨김 input이나 새로운 상태는 만들지 않는다.
- 없어진 입력을 가리키는 `FIELD_ORDER`의 `category`와 사용되지 않게 되는 `EVENT_CATEGORIES` import만 제거한다. 나머지 오류 순서와 검증은 유지한다.

### 변경하지 않고 보존·검증할 파일

- `fe/src/features/betting-events/model/types.ts`: `EVENT_CATEGORIES`, `EventCategory`, 폼·요청 타입을 그대로 보존한다. 상수의 label도 이번에는 변경하지 않는다.
- `fe/src/features/betting-events/index.ts`: 상수의 공개 export 유지.
- `fe/src/features/betting-events/api/adminBettingEventsApi.ts`: `toCreateRequest()`와 모든 응답 파서 유지.
- adapter, pending 화면, 목록·카드, 라우트·권한 가드, `fe/src/index.css`: 변경하지 않는다.

### 문서

- `docs/plan/fe/S15P21A503-282-fixed-baseball-category.md`: 이번 착수의 산출물. 사용자 확인 전에는 소스 코드를 수정하지 않는다.
- 구현 승인 후 결과는 `docs/result/fe/S15P21A503-282-fixed-baseball-category.md`에 실제 변경·검증·남은 위험을 기록한다. 이번 단계에서는 만들지 않는다.

## 5. 단계별 검증 방법

아래 구현·실행 검증은 계획 승인 후에만 수행한다. 이번에는 코드 분석과 브랜치 기준 확인만 수행했다.

| 단계 | 작업 | 확인 방법 |
|---|---|---|
| 1 | 종목 표시 교체 | 생성 화면에서 `종목 / 야구`가 보이고 종목 select·input·combobox가 없는지 DOM과 화면을 확인한다. Tab 이동이 종목에 멈추지 않는지 확인한다. |
| 2 | 요청 불변식 확인 | `EMPTY_FORM` → `toCreateRequest` → adapter 경로를 확인하고, 로컬 mock 또는 요청 가로채기로 생성 요청의 `category`가 정확히 `KBO`인지 검사한다. 운영 환경에 검증용 이벤트를 만들지 않는다. |
| 3 | 생성 흐름 회귀 확인 | 빈 제출의 첫 오류 초점 이동, mock 정상 생성, 새 이벤트 만들기 후 야구 유지, mock 실패 후 입력값·야구 표시 유지, 연속 제출 잠금이 유지되는지 확인한다. |
| 4 | 시각·접근성 확인 | 1280px 이상 데스크톱과 확대 상태에서 텍스트 잘림을 확인한다. 확정 body·navy 토큰을 사용하고 새 모바일 분기·토큰이 없는지 확인한다. |
| 5 | 범위 확인 | diff로 생성 폼의 관련 줄만 바뀌었는지, `EVENT_CATEGORIES` 정의·export와 API·pending·buttonStyles·협업 가이드가 그대로인지 확인한다. |
| 6 | MR 직전 정적 검증 | 루트에서 `pnpm lint`, `pnpm typecheck`를 각각 한 번만 실행한다. 루트 lint에 FE가 포함되지 않으므로 `pnpm --filter fe lint`도 한 번 실행한다. 이번 계획 단계에서는 실행하지 않는다. |

개발 서버는 승인 후 필요할 때 `pnpm fe:dev`로 실행하며 5173 포트를 유지한다.
현재 범위는 라우팅·설정·번들 경계를 바꾸지 않으므로 별도 build는 기본 계획에 포함하지 않는다.
환경 제약으로 수행하지 못한 검증은 통과로 간주하지 않고 결과 문서에 남긴다.

## 6. 하지 않을 것

- S15P21A503-235 pending 화면 변경 또는 category 파싱·표시 추가.
- `buttonStyles` 공용화, 버튼 재설계, 인접 컴포넌트 리팩터링.
- 협업 가이드·README 갱신. 가이드의 pending 미착수 설명은 현재 구현과 다르지만 이번 범위 밖이다.
- `EVENT_CATEGORIES` 삭제·이동, 종목 추가, shared·BE·컨트랙트 계약 변경.
- API·폼 검증·날짜·금액·선택지·성공 요약·재시도 동작 변경.
- 새 의존성, 테스트 프레임워크, 디자인 토큰, 모바일·다크 모드 추가.
- 계획 승인 전 구현·lint·typecheck·build·커밋·push·MR. 이후에도 커밋과 push·MR은 각각 별도 허락을 받는다.

## 7. 열린 질문과 남은 위험

- 구현을 막는 미확정 제품 결정은 없다. `종목 / 야구`를 테두리 없는 정적 정보로 표시하고 기존 상수는 손대지 않는 최소 변경안을 사용자에게 확인받는다.
- 서버 category 값 집합의 공용 계약 부재는 기존 제약이다. 이번에는 현재 `KBO` 계약을 유지하며 종목 확장 시 별도로 논의한다.
- 같은 생성 폼을 다른 티켓도 수정할 수 있으므로 구현 재개 시 작업 트리와 인접 변경을 다시 확인한다.
- 브라우저 동작과 실제 요청은 아직 검증하지 않았다. 현재 상태는 계획 작성 완료·사용자 확인 대기이며 티켓 구현 완료가 아니다.
