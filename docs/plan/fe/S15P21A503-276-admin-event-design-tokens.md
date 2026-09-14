# [S15P21A503-276] 관리자 이벤트 화면 디자인 시스템 토큰 교체 계획

- **티켓**: [S15P21A503-276](https://ssafy.atlassian.net/browse/S15P21A503-276)
- **제목**: `[FE] 관리자 이벤트 화면을 디자인 시스템 토큰으로 교체`
- **브랜치**: `feature/S15P21A503-276-admin-event-design-tokens`
- **담당**: 이현우
- **상위 에픽**: [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) `[DEV] 1.1 관리자가 예측 주제를 생성할 수 있다.`
- **Story Points / 우선순위 / 레이블**: `3` / `Medium` / `FE`

**완료 기준**

1. 대상 화면에 `slate`·`indigo` 유틸리티가 남아 있지 않다.
2. 각 화면을 브라우저에서 눈으로 확인한다.
3. 금액·건수 표시에 디자인 시스템의 `metric` 계열과 `tabular-nums`를 적용한다.

## 1. 왜 이 작업이 필요한가

관리자 이벤트 화면은 아직 Tailwind 기본 `slate`·`indigo` 팔레트를 사용한다. 공통 껍데기와
회원가입·로그인·내 정보 화면은 S15P21A503-275에서 확정된 네이비·라임·중립·상태 토큰으로
교체됐기 때문에, 관리자 영역을 그대로 두면 같은 애플리케이션 안에서 화면마다 색과 타입
위계가 달라 보인다.

관리자 목록과 생성 폼에는 이벤트 건수, 페이지 번호, 최소·최대 베팅 금액처럼 숫자 정보가
반복된다. 이번 작업은 단순 팔레트 치환에 그치지 않고, `design-system.md`가 숫자 강조 전용으로
정한 `metric` 타입과 고정폭 숫자 `tabular-nums`를 실제 업무 화면에 적용해 숫자의 의미와 정렬을
일관되게 만드는 첫 관리자 화면 마이그레이션이다.

## 2. 현재 상태

### 2-1. 기반과 경계

- `fe/src/index.css`에 S15P21A503-274에서 확정된 색상, 타입, 컨테이너, radius, elevation
  토큰이 이미 구현되어 있다.
- `fe/src/app/App.tsx`가 페이지 캔버스를 `bg-n-25`, 기본 글자를 `text-navy`, 콘텐츠 폭을
  `max-w-content`로 제공하므로 관리자 화면에서 이 공통 기반을 다시 만들 필요가 없다.
- 관리자 목록과 생성 화면은 각각 `/admin/events`, `/admin/events/new`에 연결되어 있고,
  API·검증·상태 로직은 이미 동작한다. 이번 티켓은 표시 클래스만 최소 변경한다.
- 공용 버튼 variant와 상태 뱃지 규격은 아직 확정되지 않았다. 새 공용 컴포넌트나 variant API를
  만들지 않고 각 표시 컴포넌트의 기존 스타일 소켓 안에서 확정 토큰만 적용한다.

### 2-2. 대상별 현황

| 파일 | 현재 상태 | 계획에 영향을 주는 숫자 |
|---|---|---|
| `fe/src/features/betting-events/components/AdminEventList.tsx` | `slate` 11곳, `indigo` 5곳, `red` 7곳 | 총 이벤트 건수, 현재/전체 페이지 |
| `fe/src/features/betting-events/components/AdminEventCreate.tsx` | `slate` 17곳, `indigo` 2곳, `red` 12곳, 데스크톱에서 항상 참인 `sm:` 6곳 | 최소·최대 베팅 금액 입력 |
| `fe/src/features/betting-events/components/AdminBettingEventCard.tsx` | 스타일 없이 `BettingEventCard`에 이벤트를 전달하는 위임 래퍼 | 하위 카드의 숫자 표현을 그대로 사용 |
| `fe/src/features/betting-events/components/BettingEventCard.tsx` | `slate` 10곳, 데스크톱에서 항상 참인 `sm:` 1곳 | 이벤트 번호, 최소·최대 베팅 금액 |
| **합계** | **`slate` 38곳, `indigo` 7곳** | 티켓과 선행 결과 문서가 기록한 관리자 화면 45곳과 일치 |

`fe/README.md`의 “색상·타이포그래피가 아직 결정되지 않았다”는 설명은 현재
`fe/docs/conventions/design-system.md`와 `fe/src/index.css`의 확정 상태보다 오래된 내용이다.
실제 문서와 설정을 기준으로 작업하며, README 갱신은 이 티켓 범위에 포함하지 않는다.

## 3. 파일별 작업 범위

### `fe/src/features/betting-events/components/AdminEventList.tsx`

- 관리자 라벨, 제목, 안내문을 `body-sm`, `h1`, `n-400` 등 확정된 타입·색상 토큰으로 바꾼다.
- 이벤트 생성 링크는 화면의 유일한 주 행동이므로 `lime` 면과 `navy` 글자 조합을 적용하고,
  포커스는 3px `navy` 링으로 통일한다.
- 필터 패널, 상태 선택, 빈 결과, 페이지 이동 버튼을 `n-0`·`n-50`·`n-100`·`n-400`과
  `radius-md`·`radius-lg` 규칙에 맞춘다. 입력 경계는 3:1 대비를 충족하는 `n-400`을 쓴다.
- 목록 오류는 시스템 오류이므로 `failed-bg`·`failed` 조합으로 바꾸고 텍스트 기반 오류 표시와
  재시도 동작은 유지한다.
- `총 N개`와 `현재 / 전체 페이지`의 숫자에는 `metric-sm`과 `tabular-nums`를 적용한다.
  문구와 숫자의 의미 위계를 유지하도록 필요한 경우 숫자 부분만 별도 요소로 감싼다.

### `fe/src/features/betting-events/components/AdminEventCreate.tsx`

- `FIELD`, `PRIMARY_BUTTON`, `SECONDARY_LINK`의 기존 로컬 스타일 소켓을 유지하면서 입력 경계,
  배경, 글자, hover, focus, disabled 상태를 확정 토큰으로 교체한다.
- 제출 버튼은 화면의 유일한 accent로 `lime` 면과 `navy` 글자를 사용한다. 목록 이동과 생성 후
  보조 행동은 `n-0`·`navy`·`n-400` 조합의 secondary 표현을 유지한다.
- 제목, 라벨, 도움말, 성공 카드, 트랜잭션 해시, 폼 오류와 서버 오류를 각각 heading/body,
  neutral, `failed` 의미에 맞춰 교체한다. 폼 검증과 서버 요청 동작은 바꾸지 않는다.
- 최소·최대 베팅 금액 입력은 숫자 강조가 드러나도록 `metric-sm`과 `tabular-nums`를 적용한다.
- 최소 지원 폭이 1280px인 규칙에서 항상 참인 `sm:w-auto`, `sm:flex-row`, `sm:grid-cols-2`는
  접두사 없는 기본 레이아웃으로 정리한다. 레이아웃 자체를 새로 설계하지 않는다.

### `fe/src/features/betting-events/components/AdminBettingEventCard.tsx`

- 현재는 별도 DOM이나 스타일 없이 `BettingEventCard`를 그대로 렌더링한다. 관리자 전용 표현이
  새로 필요하지 않으므로 코드 변경을 예상하지 않는다.
- 불필요한 passthrough 변경 대신 목록 화면에서 `BettingEventCard`의 토큰, 상태, 금액 표현이
  동일하게 적용되는지 브라우저로 확인한다.

### `fe/src/features/betting-events/components/BettingEventCard.tsx`

- 카드 면을 `n-0`, 장식 경계를 `n-100`, 카드 radius를 `radius-lg`로 바꾸고 임의 `shadow-sm`은
  제거한다. 기본 카드는 디자인 시스템의 `default` elevation이므로 새 그림자를 만들지 않는다.
- 이벤트 라벨, 제목, 선택지, 설명 목록을 `body-sm`, `h3`, `navy`, `n-400` 계열로 교체한다.
- 현재 모든 상태에 같은 중립 칩을 쓰는 동작은 유지하고 `n-50`·`n-500`·`rounded-full`로만
  마이그레이션한다. 티켓 범위를 넘어 상태별 신규 색상 정책을 도입하지 않는다.
- 최소·최대 베팅 금액은 `metric-sm`과 `tabular-nums`로 표시한다. 이벤트 번호는 금액·건수가
  아닌 식별자이므로 보조 타입을 유지하되 숫자 폭만 `tabular-nums`로 안정화한다.
- 데스크톱에서 항상 참인 `sm:grid-cols-2`를 기본 2열로 바꾼다.

### `docs/plan/fe/S15P21A503-276-admin-event-design-tokens.md`

- 티켓 정보, 분석 근거, 파일별 범위와 검증 계획을 남긴다. 사용자가 계획을 확인하기 전에는
  위 컴포넌트 구현을 시작하지 않는다.

## 4. 단계별 작업과 검증 방법

| 단계 | 작업 | 확인 방법 |
|---|---|---|
| 1 | `AdminEventList`의 헤더·필터·비동기 상태·페이지 이동을 토큰으로 교체 | `/admin/events`에서 전체 및 `OPEN`·`CLOSED`·`SETTLED`·`CANCELLED` 필터를 한 번씩 보고, 생성 CTA가 화면의 유일한 라임 면인지 확인한다 |
| 2 | `BettingEventCard`를 교체하고 `AdminBettingEventCard` 경유 결과 확인 | 목록의 카드 면·테두리·제목·중립 상태 칩을 눈으로 확인하고, 금액에 `metric-sm`과 `tabular-nums`의 계산 스타일이 적용됐는지 확인한다 |
| 3 | `AdminEventCreate` 입력·도움말·오류·버튼·성공 화면을 토큰으로 교체 | `/admin/events/new`에서 빈 제출 검증 오류, `ERROR` 제목의 mock 서버 오류, 정상 생성 성공 화면을 순서대로 확인한다. 최소·최대 금액 입력의 metric과 고정폭 숫자도 확인한다 |
| 4 | 대상 클래스와 데스크톱 전용 규칙을 정적 확인 | 네 대상 파일에서 `rg`로 `slate`·`indigo`가 0곳인지, `sm:`·`md:`·`lg:`가 남지 않았는지 확인한다 |
| 5 | 구현 완료 후 정적 검증 | 저장소 루트에서 `pnpm --filter fe lint`, `pnpm --filter fe typecheck`, UI 변경의 production 회귀 확인을 위해 `pnpm fe:build`를 각각 한 번 실행한다 |

브라우저 검증은 문서만 보고 일괄 치환하지 않도록 1~3단계를 한 화면씩 진행한다. 로딩처럼 mock이
즉시 끝나 육안으로 고정하기 어려운 상태는 DOM과 클래스 회귀를 확인하고, 확인하지 못한 상태가
있으면 결과 문서에 명시한다.

## 5. 하지 않을 것

- API, adapter, 도메인 타입, 폼 검증, 라우팅과 권한 가드의 동작을 바꾸지 않는다.
- `AdminBettingEventCard`에 관리자 전용 기능이나 중복 마크업을 추가하지 않는다.
- 공용 Button/Input/Card/Badge 컴포넌트나 새로운 variant API를 확정하지 않는다.
- 새로운 색상·간격·radius·그림자 토큰, 애니메이션, 아이콘 세트, 반응형 분기를 만들지 않는다.
- 이벤트 상태별 색상 정책을 새로 설계하거나 `failed`를 취소·미적중 의미에 사용하지 않는다.
- `fe/README.md`를 포함한 기존 문서의 별도 정리나 인접 코드 리팩터링을 하지 않는다.
- 새 의존성을 추가하지 않는다.
- 사용자 확인 전 코드 구현, lint, typecheck, build, 커밋, push, MR 생성을 하지 않는다.

## 6. 열린 질문

현재 구현을 시작하기 위해 필요한 제품 결정은 없다.

- 상태 칩은 기존처럼 모든 상태를 동일한 중립 표현으로 유지한다. 상태별 색상 체계는 컴포넌트
  규격이 확정될 때 별도 티켓에서 다루는 편이 이 티켓의 최소 변경 원칙에 맞다.
- 계획서 경로는 요청에 명시된 `docs/plan/fe/`를 사용했다. 기존 FE 계획서가 모여 있는
  `docs/plan/frontend/`로 이동해야 한다면 구현 전에 경로만 조정한다.
