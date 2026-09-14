# [S15P21A503-276] 관리자 이벤트 화면 디자인 시스템 토큰 교체 결과

- **티켓**: [S15P21A503-276](https://ssafy.atlassian.net/browse/S15P21A503-276)
- **브랜치**: `feature/S15P21A503-276-admin-event-design-tokens`
- **계획서**: [`docs/plan/fe/S15P21A503-276-admin-event-design-tokens.md`](../../plan/fe/S15P21A503-276-admin-event-design-tokens.md)
- **담당**: 이현우
- **상위 에픽**: [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) `[DEV] 1.1 관리자가 예측 주제를 생성할 수 있다.`

**한 줄 결과**: 관리자 이벤트 목록·카드·생성 화면의 `slate`·`indigo` 45곳을 확정된
디자인 시스템 토큰으로 교체하고, 금액·건수를 `metric-sm`과 `tabular-nums`로 표시했다.

## 완료 기준

| 티켓 완료 기준 | 결과 |
|---|---|
| 대상 화면에 `slate`·`indigo` 유틸리티가 남아 있지 않다 | ✅ 네 대상 파일에서 각각 0곳 |
| 각 화면을 브라우저에서 눈으로 확인했다 | ✅ 목록·상태 필터·생성 폼·오류·성공 화면 확인 |
| 금액·건수 표시에 `metric` 계열이 적용되어 있다 | ✅ `metric-sm` 18px/24px·700 + `tabular-nums` 계산값 확인 |

---

## 0. 개념 정리

- **디자인 토큰**: 색이나 글자 크기를 화면마다 직접 정하지 않고 `navy`, `n-400`,
  `metric-sm`처럼 역할이 드러나는 이름으로 사용하는 값이다.
- **`metric-sm`**: 목록 안의 금액·건수처럼 강조할 숫자에 쓰는 18px/24px·굵기 700 타입이다.
- **`tabular-nums`**: 숫자마다 폭이 달라 행과 열이 흔들리지 않도록 모든 숫자 폭을 같게 만드는
  OpenType 설정이다.
- **default elevation**: 기본 카드는 `n-0` 면과 `n-100` 테두리로 구분하며 그림자를 쓰지 않는
  디자인 시스템 층위다.

## 1. 구조

이번 변경은 데이터 흐름과 도메인 모델을 건드리지 않고 표시 컴포넌트 세 곳에만 들어갔다.
`AdminBettingEventCard`는 스타일 없는 위임 래퍼이므로 수정하지 않고 공용 카드 결과를 그대로
사용한다.

```text
docs/
├─ plan/fe/S15P21A503-276-admin-event-design-tokens.md
└─ result/fe/S15P21A503-276-admin-event-design-tokens.md

fe/src/features/betting-events/components/
├─ AdminEventList.tsx          목록 헤더·필터·상태·건수·페이지
├─ AdminEventCreate.tsx        생성 폼·검증 오류·성공 화면·금액 입력
├─ AdminBettingEventCard.tsx   변경 없음 — 아래 카드를 그대로 위임
└─ BettingEventCard.tsx        카드 면·타입·상태 칩·베팅 금액
```

데이터 경로는 전과 같다.

```text
AdminEventList
  └─ AdminBettingEventCard
       └─ BettingEventCard

AdminEventCreate
  └─ adminBettingEventsAdapter
```

## 2. 적용한 디자인 규칙

| 역할 | 적용 |
|---|---|
| 페이지 제목 | `text-h1`, `navy` 상속 — 32px/40px·700 |
| 보조 문구 | `text-body-sm text-n-400` |
| 기본 카드·패널 | `bg-n-0 border-n-100 rounded-lg`, 그림자 없음 |
| 입력·버튼 경계 | 3:1 대비를 넘는 `border-n-400` |
| 주 행동 | 화면당 하나의 `bg-lime text-navy`, `rounded-md` |
| 보조 행동 | `bg-n-0 border-n-400`, hover `n-50` |
| 포커스 | 3px `navy` ring + 2px offset |
| 시스템·검증 오류 | `failed` 및 필요한 곳의 `failed-bg` |
| 상태 칩 | 기존 의미를 유지한 `n-50` 면 + `n-500` 글자 + `rounded-full` |
| 금액·건수 | `text-metric-sm tabular-nums` |

상태별 색상 정책은 새로 만들지 않았다. 기존 카드가 모든 상태를 같은 중립 칩으로 보여주던
동작을 보존하고 팔레트만 토큰으로 옮겼다. 취소를 시스템 오류인 `failed`로 표현하지도 않았다.

## 3. 파일별 구현

### `AdminEventList.tsx`

- 관리자 라벨·제목·안내문을 body/heading 토큰으로 교체했다.
- `이벤트 생성` 링크를 목록 화면의 유일한 라임 accent로 두었다.
- 상태 필터는 `n-400` 경계와 3px navy 포커스 링을 사용한다.
- 로딩·빈 결과·시스템 오류·재시도 버튼을 neutral/failed 의미에 맞춰 교체했다.
- `총 N개`의 숫자와 `현재 / 전체 페이지`를 `metric-sm + tabular-nums`로 표시했다.

### `BettingEventCard.tsx`

- 임의 `shadow-sm`을 제거하고 `n-0 + n-100`의 default elevation으로 바꿨다.
- 카드 radius를 토큰의 24px `rounded-lg`, 내부 여백을 기본 단계인 16px `p-4`로 맞췄다.
- 이벤트 제목은 `h3`, 라벨과 설명은 `body-sm` 및 `n-400`으로 구분했다.
- 최소·최대 베팅 금액을 `metric-sm + tabular-nums`로 바꾸고, 이벤트 번호에는 숫자 폭만
  고정하도록 `tabular-nums`를 적용했다.
- 최소 지원 폭에서 항상 참이던 `sm:grid-cols-2`를 기본 2열로 바꿨다.

### `AdminEventCreate.tsx`

- 기존 로컬 `LABEL`, `FIELD`, `PRIMARY_BUTTON`, `SECONDARY_LINK` 소켓은 유지하고 그 안의
  팔레트·타입·spacing·focus 값만 확정 토큰으로 바꿨다.
- 제출 버튼은 라임 accent, 목록 이동과 생성 후 행동은 중립 secondary로 구분했다.
- 입력 경계를 `n-400`, `aria-invalid` 경계를 `failed`로 바꾸고 폼 검증 동작은 유지했다.
- 최소·최대 금액 입력에 `metric-sm + tabular-nums`를 적용했다.
- 데스크톱 전용 규칙에 따라 `sm:w-auto`, `sm:flex-row`, `sm:grid-cols-2`를 접두사 없는 기본값으로
  바꿨다. API 요청, 날짜 검증, 중복 제출 잠금과 성공 응답 처리는 수정하지 않았다.

### `AdminBettingEventCard.tsx`

별도 스타일과 DOM이 없는 passthrough 컴포넌트다. 불필요한 중복 코드를 만들지 않고
`BettingEventCard`의 변경이 관리자 목록에서 실제로 적용되는지만 확인했다.

## 4. 브라우저 검증

`VITE_BETTING_EVENTS_ADAPTER=mock`, `VITE_AUTH_ADAPTER=mock`, `VITE_CHAIN_ID=31337`인 로컬
세션에서 관리자 계정으로 확인했다. 프로젝트 최소 지원 폭인 1280px로 viewport를 고정했을 때
`window.innerWidth=1280`, 메인 콘텐츠 폭 1200px를 확인했다.

### 목록 `/admin/events`

- 전체 5건이 렌더링됐고 상태 필터 결과는 `OPEN` 2건, `CLOSED` 1건, `SETTLED` 1건,
  `CANCELLED` 1건이었다.
- CTA 계산값: 배경 `rgb(226, 250, 75)`(`lime`), 글자 `rgb(23, 53, 95)`(`navy`), radius 16px.
- 카드 계산값: `n-0` 배경, `n-100` 테두리, radius 24px, `box-shadow: none`.
- 카드 금액과 목록 건수 계산값: 18px/24px·700, `font-variant-numeric: tabular-nums`.
- 페이지 이동의 이전·다음 disabled 상태와 `1 / 1` 건수 표시를 확인했다.

### 생성 `/admin/events/new`

- 1280px에서 메인 폭 1200px, 내부 폼 폭 1168px, 2열 금액 입력은 각각 578px로 배치됐다.
- 금액 입력 계산값: `n-400` 경계, 18px/24px·700, `tabular-nums`.
- 빈 폼 제출 시 오류 9개가 표시되고 첫 오류 `event-title`로 포커스가 이동했다.
- 제목을 `ERROR`로 시작하는 mock 실패 경로에서 failed 색상 오류 문구와 금액 입력값 보존을
  확인했다.
- 정상 제출 후 트랜잭션 해시 카드, 반영 지연 안내, 목록 이동과 새 이벤트 생성 행동을 확인했다.

## 5. 정적 검증

| 검증 | 결과 |
|---|---|
| 대상 네 파일의 `slate` 검색 | 0곳 |
| 대상 네 파일의 `indigo` 검색 | 0곳 |
| 대상 네 파일의 `sm:`·`md:`·`lg:` 검색 | 각각 0곳 |
| `git diff --check` | 통과 |
| `pnpm --filter fe lint` | 통과 |
| `pnpm --filter fe typecheck` | 통과 |
| `pnpm fe:build` | 통과 — 277 modules transformed |

의존성은 저장소 lockfile 그대로 `pnpm install --frozen-lockfile`로 준비했으며 package manifest와
lockfile 변경은 없다.

## 6. 아직 안 끝난 것 / 남은 위험

- 목록의 성공·필터 상태와 생성의 검증·실패·성공 상태는 브라우저에서 확인했지만, mock 목록
  adapter가 오류를 내지 않으므로 **목록 네트워크 오류 블록은 브라우저에서 강제로 재현하지
  못했다.** 동일한 `failed`/`failed-bg` 토큰 적용과 DOM 구조는 정적으로 확인했다.
- 실제 백엔드와 `http` adapter 연동은 이 스타일 티켓 범위가 아니므로 실행하지 않았다.
- 프런트엔드 전용 테스트 스크립트가 없어 자동화된 UI 테스트는 실행하지 않았다.
- `fe/README.md`에는 색상·타이포그래피가 미확정이라는 오래된 설명이 남아 있다. 실제
  `design-system.md`와 `src/index.css`를 기준으로 구현했으며 README 정리는 별도 문서 작업이다.
