# S15P21A503-320 이벤트 상세 화면 구현 계획서

## 1. 작업 정보

- 티켓: [S15P21A503-320](https://ssafy.atlassian.net/browse/S15P21A503-320)
- 제목: [FE] 이벤트 상세 화면 구현
- 브랜치: `feature/S15P21A503-320-event-detail`
- 담당: 이현우
- 상위 에픽: [S15P21A503-93 — [DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.](https://ssafy.atlassian.net/browse/S15P21A503-93)
- 기준 HEAD: `c37f103132eea395a24914ea4d76fe02d99f7612`
- 작성일: 2026-09-07
- 단계: 계획 검토 대기. 코드 구현 전이며 Jira 상태는 사용자 요청 범위에 따라 ‘해야 할 일’로 유지한다.
- 티켓 완료 기준 원문: “목록에서 이동해도 URL 로 직접 들어와도 같은 정보가 나오고, 로그인·지갑 연결 없이 조회된다.”

## 2. 왜 필요한가

공개 이벤트 목록은 있지만 이벤트 한 건의 정보를 볼 상세 경로와 이동 링크가 없다.
사용자가 목록에서 선택하거나 상세 URL을 공유받아 들어왔을 때 제목·두 선택지·화면 마감·현재 상태를 확인할 수 있어야 한다.
Slice 1.3.1은 정보 조회를 완성하는 작업이며, 참가 동작은 Slice 1.4에서 다룬다.

## 3. 현재 상태와 확인한 계약

- `fe/src/app/routePaths.ts`와 `routes.tsx`에는 공개 목록 `/events`만 있고 상세 경로는 없다.
- `PublicEventList.tsx`는 공개 어댑터의 `getFirstPage`로 조회하며, `BettingEventCard.tsx`에는 상세 이동 링크가 없다.
- `publicBettingEventsAdapter.ts`에 mock/http 선택 구조가 있다. 도메인 API는 `features/betting-events/api/`에 두고 공용 `app/api/client.ts`를 경유하는 현재 FE 구조를 따른다.
- 카드 내부에 상태 라벨·색상과 마감 표시가 있다. 현 기준 커밋에는 독립된 상태 칩 컴포넌트가 없다.
- BE 181은 기준 develop에 병합되어 있다. Jira 설명의 “BE 진행 중 / 목업 가정 계약”은 현재 코드와 다르므로 실제 DTO·서비스·테스트를 기준으로 한다.
- 공개 API: `GET /api/v1/betting-events/:id`. 인증 가드가 필요 없고, 없는 ID는 404 `NOT_FOUND`, 잘못된 ID 형식은 400 `VALIDATION_FAILED`이다.
- ID는 DB 식별자 문자열이다. 앞자리 0 없는 양의 정수 형식을 사용하며 `Number()`로 변환하지 않는다. BIGINT 범위 초과는 BE가 404로 처리한다.
- `displayClosesAt`은 서버가 계산한 화면 마감이다. `closesAt`에서 FE가 여유 시간을 다시 빼지 않는다.
- `status`는 조회 시점 판정값이다. 화면 마감이 지난 OPEN은 BE에서 CLOSED로 반환한다.
- 상세 응답에는 목록 공통 필드 외에 `totalPool`, 선택지별 `pool`, `poolShareBp`, `oddsBp`가 있다. 이번 화면에는 배당·풀 표시를 추가하지 않는다.
- BE 설명 일부는 QUEUED 포함이라고 적혀 있지만 서비스와 E2E 테스트는 CONFIRMED만 합산한다. 해당 BE 문서는 이번 FE 작업에서 수정하지 않는다.

참조: `be/src/modules/betting-events/betting-events.controller.ts`,
`betting-events.service.ts`, `dto/betting-event-detail.response.dto.ts`,
`dto/betting-event-id.param.dto.ts`, `be/test/betting-event-detail.e2e-spec.ts`.

## 4. 파일 단위 구현 계획

경로는 저장소 루트 기준이며 신규 파일명은 아래를 사용한다.

| 파일 | 변경 및 이유 |
|---|---|
| `fe/src/app/routePaths.ts` | `/events/:id` 경로 상수와 ID로 상세 URL을 만드는 함수를 둔다. 링크와 라우트에 경로 문자열을 중복하지 않는다. |
| `fe/src/app/routes.tsx` | 인증·지갑 가드 없이 상세 라우트를 등록한다. feature 공개 진입점에서 화면을 가져온다. |
| `fe/src/features/betting-events/index.ts` | 상세 화면을 export한다. |
| `fe/src/features/betting-events/model/types.ts` | 화면에서 소비하는 상세 모델을 정의한다. 제목·두 선택지·상태·화면 마감·ID를 포함하며, 사용하지 않는 배당 필드를 선행 모델링하지 않는다. |
| `fe/src/features/betting-events/api/publicBettingEventsApi.ts` | 상세 GET 함수와 상세 응답 공통 파서/매퍼를 추가한다. `unknown` 응답의 소비 필드, 상태, 유효 시각, 두 선택지의 번호·라벨을 검증한다. 공용 HTTP 계층은 변경하지 않는다. |
| `fe/src/features/betting-events/adapters/publicBettingEventsAdapter.ts` | `getById(id, signal?)`를 공개 port와 mock/http에 추가한다. 두 구현 모두 동일한 상세 파서/매퍼를 거친다. |
| `fe/src/features/betting-events/adapters/mockBettingEventsAdapter.ts` | 기존 목업 원본에서 ID로 한 건을 조회하는 최소 기능을 추가한다. 첫 페이지 결과를 검색하는 방식이나 별도의 중복 fixture를 만들지 않는다. 없는 ID·잘못된 ID는 HTTP와 같은 의미로 처리한다. |
| `fe/src/features/betting-events/components/BettingEventStatusChip.tsx` (신규) | 카드 내부 상태 표시를 분리해 목록·상세에서 재사용한다. 299 규격의 진행 중·마감·정산 완료·취소 라벨과 토큰 표현을 유지한다. |
| `fe/src/features/betting-events/components/BettingEventCard.tsx` | 상태 칩을 재사용하고, 제목에 명시적인 상세 링크를 연결한다. 기존 목록 표시와 참가 가능 안내는 유지한다. |
| `fe/src/features/betting-events/components/PublicEventDetail.tsx` (신규) | URL ID로 독립 조회하고 제목·두 선택지·화면 마감·상태를 표시한다. 목록으로 돌아가는 링크, 로딩, 400/404 안내, 네트워크·서버·응답 형식 오류 및 재시도를 제공한다. |

### 화면과 비동기 처리

- 목록 이동 시 전달한 state나 메모리 캐시에 의존하지 않는다. 직접 진입·새로고침에서도 ID로 조회한다.
- ID 변경 시 이전 결과·오류를 초기화하고 요청을 취소한다. 늦게 도착한 이전 응답이 새 이벤트를 덮지 않도록 처리한다.
- 현재 상태는 조회 응답을 사용한다. 자동 폴링이나 마감 타이머는 이번 범위에 추가하지 않는다.
- 상세 실패와 “이벤트가 없음”을 구분한다. 400/404에는 목록 복귀를 제공하고 일시적인 조회 실패에는 재시도를 제공한다.
- 두 선택지는 참여 입력이 아닌 정보로 표시한다. ID·금액 문자열은 정밀도 손실 없이 유지한다.
- 확정된 디자인 토큰과 1200px 데스크톱 레이아웃을 따른다. heading, 링크 이름, 키보드 focus와 상태 텍스트를 제공한다.

## 5. 검증 계획

| 단계 | 확인 방법 |
|---|---|
| 상세 계약 확인 → 공통 매퍼 검증 | mock/http가 같은 매퍼를 통과하는지 확인한다. 정상 응답, 선택지 누락·중복 번호, 잘못된 상태·시각, 문자열 ID 보존을 확인한다. |
| 기본 조회 → 화면 확인 | mock과 실제 HTTP에서 제목·두 선택지·displayClosesAt·상태가 원본 응답과 일치하는지 확인한다. |
| 진입 경로 → 탐색 확인 | 목록 제목 링크, 상세 URL 직접 입력, 새로고침, 다른 ID로 이동에서 같은 이벤트 정보가 보이는지 확인한다. |
| 공개 접근 → 세션 없이 확인 | 로그아웃·지갑 미연결 상태에서 목록 이동과 직접 진입이 모두 조회되며 로그인 페이지로 보내지 않는지 확인한다. |
| 실패 상태 → 오류 응답 확인 | 잘못된 ID, 존재하지 않는 ID, BIGINT 범위 초과, 네트워크 실패, 5xx, 잘못된 응답 형식과 재시도 성공을 확인한다. |
| 요청 경합 → 지연 응답 확인 | 빠르게 ID를 바꾸거나 화면을 나갔을 때 취소·이전 응답 무시가 동작하는지 확인한다. |
| 상태와 표시 → 회귀 확인 | 4종 상태 칩이 목록·상세에서 동일한지, 마감 경계의 BE CLOSED 응답을 그대로 표시하는지 확인한다. 긴 제목·선택지, 확대, 키보드 링크 이동도 확인한다. |
| MR 직전 → 정적 검사 | 저장소 루트에서 `pnpm --filter fe lint`, `pnpm --filter fe typecheck`를 각각 한 번 실행한다. 라우팅 변경이므로 `pnpm fe:build`도 실행한다. |
| 결과 정리 → diff 확인 | 범위 밖 코드·의존성·생성물 변경 여부를 확인하고 실제 검증 결과와 실행하지 못한 항목을 결과 문서에 기록한다. |

현재 FE 전용 테스트 스크립트는 없다. 새 테스트 프레임워크는 추가하지 않는다.
BE E2E 파일은 계약 확인 근거이며 이번 준비 단계에서 실행한 테스트가 아니다.
실제 HTTP 검증은 BE·DB 실행 환경이 필요하며, 사용할 수 없으면 목업 검증과 구분하여 미실행으로 기록한다.

## 6. 하지 않을 것

- 참가 버튼·선택 제출·지갑 연결·서명·온체인 거래
- 배당·풀 비율·예상 수령액 UI, AI 요약 확장
- 자동 갱신·실시간 구독·마감 카운트다운
- 목록 페이지네이션 개선, 관리자 화면 변경, 전반적인 API 파서 리팩터링
- BE·컨트랙트·다른 worktree 변경, 새 의존성 및 테스트 프레임워크 추가
- 계획 확인 전 코드 구현, 별도 허락 없는 커밋·push·MR

## 7. 열린 질문과 착수 전 확인

- 현재 제품 범위에서 별도 사용자 결정이 필요한 기능 분기는 없다. 상세 조회만 구현하는 위 범위로 계획 확인을 받는다.
- 299 작업이 착수 전에 병합되어 상태 칩이 생겼다면 그 공개 컴포넌트를 우선 재사용하고 중복 생성하지 않는다. 현재 기준에서는 카드에서 최소 분리하는 계획이다.
- 상세의 세부 배치는 확정 토큰과 기존 화면 규칙으로 구성한다. 별도 디자인 요구가 추가되면 구현 전에 계획을 갱신한다.
- 이번 요청은 계획서 작성만이므로 Jira 상태 변경은 보류했다. 구현 착수 시 진행 중으로 전환한다.

계획 확인 후 구현을 시작한다.

