# [S15P21A503-298] 사용자 이벤트 목록 화면 구현 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-298](https://ssafy.atlassian.net/browse/S15P21A503-298) `[FE] 사용자 이벤트 목록 화면 구현` |
| 상위 에픽 | [S15P21A503-84](https://ssafy.atlassian.net/browse/S15P21A503-84) `[DEV] 1.2 사용자가 배팅 목록을 조회한다.` |
| 브랜치 | `feature/S15P21A503-298-public-event-list` (`origin/develop` `6448540` 기준) |
| 담당 | 이현우 (FE) |
| 우선순위 · 포인트 | High · 3 |
| Jira 상태 | 진행 중 |

## 완료 기준 (티켓 원문)

- 공개 API `GET /api/v1/betting-events` 로 전 상태 이벤트가 최신순·중복 없이 표시된다.
- 카드에 제목·두 선택지·마감 시각·상태가 표시된다.
- 로그아웃 상태에서 API 조회가 200 으로 동작한다.
- 로딩·빈 목록·조회 실패가 서로 다른 문구로 구분된다.
- 검색·필터·정렬 UI 는 넣지 않는다.
- 기존 `BettingEventCard`(S15P21A503-58)를 재사용한다.
- 관리자 API(`/admin/betting-events`)와 분리된 공개 API 어댑터를 사용하되 `VITE_BETTING_EVENTS_ADAPTER` 스위치는 그대로 사용한다.
- 레이아웃은 `fe/docs/conventions/design-system.md`의 `n-25`, `n-0`, `shadow-raised`, `container-content` 토큰을 따른다. 1280px 미만 분기와 임의값은 추가하지 않는다.
- `ROUTE_PATHS`에 공개 목록 경로를 추가하고 홈에서 진입할 수 있다.

## 1. 왜 이 작업이 필요한가

현재 홈에는 관리자 화면으로 가는 진입만 있고, 로그인·지갑 연결 없이 사용자가 진행 중인
이벤트를 둘러볼 수 있는 공개 목록 화면이 없다. 사용자가 예측에 참여하기 전에 어떤 이벤트가
열려 있는지 확인할 수 있도록 공개 API를 사용하는 목록 화면을 제공한다.

관리자 목록은 권한이 필요한 `/api/v1/admin/betting-events`를 사용하므로 공개 화면에서 재사용할
수 없다. 도메인 모델과 카드 표현은 공유하되, API 경로와 어댑터를 공개 목적에 맞게 분리해야
관리자 권한 경계가 화면 구조에 섞이지 않는다.

## 2. 현재 상태

- `src/features/betting-events/model/types.ts`에 `BettingEvent`와 페이지 응답 타입이 있다.
- `src/features/betting-events/components/BettingEventCard.tsx`가 이미 존재하며 선택지, 마감 시각,
  상태를 표시할 수 있다.
- 관리자 전용 API인 `src/features/betting-events/api/adminBettingEventsApi.ts`와 관리자 어댑터가
  `GET /api/v1/admin/betting-events`를 사용한다.
- `MockBettingEventsAdapter`에는 OPEN·CLOSED·SETTLED·CANCELLED 상태의 이벤트가 있어 공개 목록의
  성공·전체 상태 표시를 확인할 수 있다.
- 공개 목록 전용 화면, 공개 API 함수, 공개 어댑터, 공개 라우트와 홈 진입 링크는 없다.
- `src/app/api/client.ts`는 공개 조회에 사용할 공통 응답 봉투·오류 처리를 이미 제공한다.

## 3. 무엇을 할 것인가

### 3-1. 파일 단위 작업 범위

**새로 만드는 것**

| 파일 | 작업 |
|---|---|
| `fe/src/features/betting-events/api/publicBettingEventsApi.ts` | `GET /api/v1/betting-events` 호출, 첫 페이지 쿼리 구성, 응답의 `BettingEventPage` 런타임 검증 및 도메인 타입 변환 |
| `fe/src/features/betting-events/adapters/publicBettingEventsAdapter.ts` | 공개 목록 조회 포트와 HTTP·mock 구현 선택. 관리자 API 경로와 분리하고 기존 `VITE_BETTING_EVENTS_ADAPTER` 값을 그대로 사용 |
| `fe/src/features/betting-events/components/PublicEventList.tsx` | 비로그인 공개 목록 화면. 로딩·성공·빈 목록·조회 실패 상태, 최신순 첫 페이지 목록과 수동 재시도를 구현 |

**고치는 것**

| 파일 | 작업 |
|---|---|
| `fe/src/app/routePaths.ts` | 공개 이벤트 목록 경로 상수 추가 |
| `fe/src/app/routes.tsx` | 인증 가드가 없는 공개 목록 라우트 추가 |
| `fe/src/app/components/Home.tsx` | 공개 이벤트 목록으로 이동하는 홈 진입 링크 추가 |
| `fe/src/features/betting-events/index.ts` | 공개 목록 화면과 필요한 공개 타입·어댑터 export 추가 |
| `fe/src/features/betting-events/model/types.ts` | 공개 API에서 관리자 전용 필드에 의존하지 않는 타입이 필요할 때만 최소 보완 |

관리자 화면의 조회·생성·대기 동작과 공용 `BettingEventCard`의 기존 동작은 변경하지 않는다.

### 3-2. 화면 정책

- API는 상태 필터 없이 `page=1`로 호출하여 첫 페이지의 전 상태를 받는다. 서버가 제공하는
  최신순을 유지하고 화면에서 임의로 재정렬하거나 중복을 추가하지 않는다.
- 카드에는 제목, 두 선택지, 화면 마감 시각(`displayClosesAt`), 상태 텍스트를 표시한다.
- 조회 중에는 로딩 문구, 결과가 없으면 정상적인 빈 목록 문구, 요청 실패 시 오류 문구와 재시도
  버튼을 표시한다. 색상만으로 상태를 구분하지 않는다.
- 로그인 여부나 지갑 연결 여부를 요구하지 않으며, 공개 라우트에는 `AuthRouteGuard`와
  `AdminRouteGuard`를 연결하지 않는다.
- 검색·필터·정렬 컨트롤과 이벤트 상세·베팅 참여 동작은 추가하지 않는다.

## 4. 검증 방법

| 단계 | 확인 방법 |
|---|---|
| 타입 | 구현 완료 후 `pnpm --filter fe typecheck` 실행 |
| 린트 | MR 직전 `pnpm --filter fe lint` 실행 |
| 빌드 | 라우트·API 경계를 변경하므로 `pnpm fe:build` 실행 |
| 공개 접근 | 로그아웃 상태에서 공개 경로로 직접 진입하여 인증 리다이렉트 없이 목록이 표시되는지 확인 |
| API 성공 | mock/http 각각에서 전 상태 이벤트가 최신순·중복 없이 카드로 표시되는지 확인 |
| 상태 화면 | 로딩·빈 배열·API 오류를 각각 재현하여 서로 다른 안내 문구와 재시도 동작을 확인 |
| 카드 정보 | 제목·두 선택지·마감 시각·상태가 기존 `BettingEventCard`로 표시되는지 확인 |
| 홈 진입 | 홈의 공개 목록 링크가 추가된 경로로 이동하는지 확인 |
| 접근성·레이아웃 | 시맨틱 heading/link/button, 키보드 focus, 긴 제목·오류 문구, `container-content` 및 1280px 기준 레이아웃을 확인 |

프런트엔드 전용 테스트 스크립트가 현재 없으므로 팀 합의 없이 테스트 프레임워크를 추가하지
않고, 기존 mock과 직접 화면 검증을 사용한다.

## 5. 하지 않을 것

- 관리자 API와 관리자 route guard의 동작 변경
- `BettingEventCard`의 공용 규격을 새로 확정하거나 전면 리팩터링
- 검색·필터·정렬·상세 화면·베팅 참여 기능
- 모바일 breakpoint, 다크 모드, 새 디자인 토큰 또는 새 UI 라이브러리
- API 응답에 없는 확률·추천·승패 예측 정보의 표시
- 관리자 API와 공개 API를 하나의 URL 상수나 권한 흐름으로 억지로 합치기
- 새 의존성 또는 테스트 프레임워크 도입

## 6. 열린 질문

1. 공개 목록 경로는 `/events`로 확정한다.
2. 페이지네이션 응답을 사용하되 이번 티켓에서는 `page=1` 첫 페이지 조회만 구현한다. 페이지
   이동 UI와 추가 페이지 조회는 다음 티켓 범위로 남긴다.

사용자 확인 전에는 위 계획 범위를 벗어난 코드 수정을 시작하지 않는다.
