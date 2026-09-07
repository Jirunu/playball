# S15P21A503-320 이벤트 상세 화면 구현 결과

## 1. 작업 정보

- 티켓: [S15P21A503-320 — [FE] 이벤트 상세 화면 구현](https://ssafy.atlassian.net/browse/S15P21A503-320)
- 브랜치: `feature/S15P21A503-320-event-detail`
- 담당: 이현우
- 상위 에픽: [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93)
- 계획서: [구현 계획](../../plan/frontend/S15P21A503-320-event-detail.md)
- 결과: 공개 이벤트 상세 라우트와 조회 어댑터를 추가하고 목록 제목 링크로 연결했다.
- 사용자 지시에 따라 Jira 상태는 변경하지 않았다. 커밋·push·MR은 수행하지 않았다.

## 2. 구조

`목록 제목 링크 → /events/:id → PublicEventDetail → 공개 어댑터 → mock 또는 HTTP → 공통 상세 파서`

| 위치 | 책임 |
|---|---|
| `fe/src/app/routePaths.ts`, `routes.tsx` | 상세 URL 생성과 인증 가드 없는 라우트 등록 |
| `fe/src/features/betting-events/components/PublicEventDetail.tsx` | 제목·두 선택지·상태·한국 시간 기준 화면 마감, 로딩·오류·재시도 |
| `components/BettingEventStatusChip.tsx`, `BettingEventCard.tsx` | 기존 카드 상태 표현 공용화와 상세 링크 |
| `adapters/publicBettingEventsAdapter.ts`, `mockBettingEventsAdapter.ts` | 단건 조회 port 및 동일 원본 목업 조회 |
| `api/publicBettingEventsApi.ts` | 공개 상세 요청, ID 검증, mock/http 공통 상세 파서 |
| `model/types.ts`, `index.ts` | 화면 소비 타입과 상세 컴포넌트 공개 export |

## 3. 구현 판단

- 목록에서 넘기는 메모리 데이터 없이 URL ID로 조회한다. 새로고침과 직접 진입에서도 동일한 요청 경로를 사용한다.
- ID는 앞자리 0 없는 양의 정수 문자열로 검증하고 숫자로 변환하지 않는다.
- 상세 파서는 소비하는 필드만 검증한다. 두 선택지는 BE의 번호 오름차순 계약에 따라 0·1인지 확인하고 잘못된 상태·날짜·응답 구조를 거절한다.
- 마감은 서버의 displayClosesAt을 표시한다. FE에서 온체인 마감 여유 시간을 재계산하지 않는다.
- 상태 칩은 기존 카드 라벨과 토큰을 그대로 분리했다. 참가 버튼과 배당 표시를 추가하지 않았다.
- ID가 바뀌면 key로 내부 화면 상태를 새로 만들고 기존 요청을 abort한다. 응답 처리에서도 취소 여부를 검사해 이전 요청의 상태 반영을 막는다.
- 400과 404는 구체적인 안내와 목록 복귀 링크를 제공한다. 나머지 조회 오류에는 재시도를 제공한다.
- 새 의존성 없이 기존 pnpm lockfile로 FE와 shared 의존성을 설치했다. package.json·lockfile 변경은 없다.

## 4. 검증 결과

| 검증 | 결과 |
|---|---|
| Node / pnpm | Node 22.23.2, 설치 로그 기준 pnpm 10.34.5 |
| `pnpm --filter fe lint` | 1회 실행, 통과 |
| `pnpm --filter fe typecheck` | 1회 실행, 실패: 초기 shared 생성물 부재로 @app/shared 타입 해석 실패 및 연쇄 implicit-any 오류 |
| `pnpm fe:build` | 통과: shared 생성 후 FE의 tsc -b와 Vite 빌드 모두 성공. 별도 typecheck 명령은 반복하지 않았다. |
| Vite SSR 모듈을 통한 Node assert 검증 | 정상 상세, 안전 정수 범위를 넘는 ID 보존, 잘못된 필드·선택지·상태·시각 거절, 400/404, 요청 취소, 4종 상태 확인 |
| HTTP transport 대체 검증 | 실제 API 함수를 실행하고 fetch 응답을 대체하여 URL·비인증 헤더·응답 매핑·404·500·네트워크 오류·후속 재요청 확인 |
| 브라우저 목업 확인 | 목록 제목 클릭 → 상세, 로그아웃 후 상세 URL 직접 진입 및 새로고침, 제목·두 선택지·마감·상태 표시 확인 |
| 브라우저 오류 확인 | /events/01 주소 오류, /events/999 없는 이벤트 안내와 목록 복귀 링크 확인 |
| 시각 확인 | 1280×720 상세 화면의 제목·카드·선택지·마감 배치 확인 |
| `git diff --check` | 통과 |

검증용 Node 스크립트는 표준 입력으로 실행했으며 임시 파일이나 새 테스트 프레임워크를 남기지 않았다.
브라우저 조회에서 지갑 연결을 요청하는 흐름은 없었다.

## 5. 남은 검증과 위험

- 실제 BE·DB 연동은 미검증이다. 로컬 3000 포트에 실행 중인 BE가 없었다. HTTP 대체 검증은 실서버 통합 검증을 대신하지 않는다.
- 네트워크 실패 후 화면 재시도 버튼, 빠른 ID 변경의 지연 응답 경합, 긴 문자열·확대·키보드 focus 시나리오는 브라우저에서 직접 재현하지 않았다. 오류 처리와 요청 취소 코드는 점검했고 어댑터 수준 오류·취소·후속 요청을 검증했다.
- 상태는 조회 시점 응답이다. 상세를 오래 열어 둔 동안 자동 갱신하지 않는다(계획 범위).
- BE의 일부 풀 설명과 실제 CONFIRMED 합산 구현이 다르지만 이번 화면은 풀·배당을 표시하지 않는다.
- Jira 상태는 사용자 요청대로 유지한다.

