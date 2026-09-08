# [S15P21A503-298] 사용자 이벤트 목록 화면 구현 — 작업 결과

- **티켓**: [S15P21A503-298](https://ssafy.atlassian.net/browse/S15P21A503-298) — `[FE] 사용자 이벤트 목록 화면 구현`
- **브랜치**: `feature/S15P21A503-298-public-event-list`
- **계획서**: [`docs/plan/frontend/S15P21A503-298-public-event-list.md`](../../plan/frontend/S15P21A503-298-public-event-list.md)

**한 줄 결과**: 비로그인 사용자가 `/events`에서 공개 API의 최신 이벤트 첫 페이지를 조회하고,
기존 `BettingEventCard`로 이벤트 정보를 확인할 수 있게 했다.

## 1. 완료 기준

| 기준 | 결과 |
|---|---|
| 공개 API `GET /api/v1/betting-events` 조회 | ✅ 첫 페이지 `page=1`, `size=20`으로 구현 |
| 전 상태 이벤트를 최신순·중복 없이 표시 | ✅ 서버 정렬을 유지하고 카드 목록으로 표시 |
| 제목·두 선택지·마감 시각·상태 표시 | ✅ 기존 `BettingEventCard` 재사용 |
| 로그아웃 상태 조회 | ✅ 공개 라우트 및 토큰 선택적 공통 client 사용 |
| 로딩·빈 목록·조회 실패 구분 | ✅ 각 상태별 문구와 오류 재시도 제공 |
| 검색·필터·정렬 UI 제외 | ✅ 미추가 |
| `/events` 라우트와 홈 진입 링크 | ✅ 반영 |

## 2. 구조

```text
fe/src/
├─ app/
│  ├─ components/Home.tsx                         [수정] 공개 목록 링크
│  ├─ routePaths.ts                                [수정] /events
│  └─ routes.tsx                                   [수정] 공개 라우트
└─ features/betting-events/
   ├─ api/publicBettingEventsApi.ts                [신규] 공개 API·응답 검증
   ├─ adapters/publicBettingEventsAdapter.ts      [신규] 공개 HTTP/mock 선택
   ├─ components/PublicEventList.tsx               [신규] 첫 페이지 목록 화면
   └─ index.ts                                     [수정] 화면 export
```

## 3. 파일별 구현 내용

### 공개 API와 어댑터

`publicBettingEventsApi.ts`는 관리자 endpoint와 분리된 `/api/v1/betting-events`를 호출한다.
페이지 응답과 이벤트·선택지·상태의 런타임 형식을 확인하며, 공개 화면 정책에 맞춰 첫 페이지
`page=1`, `size=20`만 요청한다.

`publicBettingEventsAdapter.ts`는 기존 `VITE_BETTING_EVENTS_ADAPTER` 값으로 HTTP 또는 mock을
선택한다. mock은 기존 이벤트 데이터와 동일한 페이지 조회 포트를 사용하므로 화면 상태를
로컬에서 확인할 수 있다.

### 공개 목록 화면

`PublicEventList.tsx`는 인증 가드 없이 접근한다. AbortController로 요청을 정리하고, 로딩·빈
목록·오류·성공 상태를 구분한다. 오류에는 기존 `toErrorView`를 사용하고 다시 시도 버튼을
제공한다. 성공한 첫 페이지의 각 이벤트는 공용 `BettingEventCard`로 렌더링한다.

### 라우팅과 진입점

`ROUTE_PATHS.events`를 `/events`로 추가하고 공개 라우트를 등록했다. 홈에는 공개 이벤트 목록
카드를 추가했다. 관리자 라우트와 기존 관리자 API·화면은 수정하지 않았다.

## 4. 검증 결과

| 검증 | 결과 |
|---|---|
| `git diff --check` | ✅ 통과 |
| `pnpm --filter fe typecheck` | ⚠️ 실패 — worktree에 `node_modules`가 없어 `tsc`를 찾지 못함 |
| `pnpm --filter fe lint` | ⚠️ 실패 — worktree에 `node_modules`가 없어 `oxlint`를 찾지 못함 |
| `pnpm fe:build` | ⚠️ 실패 — 동일한 의존성 부재로 shared 패키지의 `tsc` 실행 불가 |

새 의존성은 추가하지 않았다. 의존성 설치는 사용자 승인 없이 진행하지 않았다.

## 5. 아직 안 끝난 것 / 남은 위험

- 로컬 의존성이 없어 타입체크·린트·production build의 실제 통과 여부를 확인하지 못했다.
  `pnpm install` 이후 세 검증을 다시 실행해야 한다.
- 백엔드가 제공하는 실제 응답과 브라우저 화면의 통합 확인은 아직 하지 못했다.
- 이번 티켓에서는 페이지 이동 UI와 두 번째 이후 페이지 조회를 구현하지 않았다. 서버의
  페이지네이션 응답은 사용하지만 첫 페이지 조회만 범위로 확정했다.
