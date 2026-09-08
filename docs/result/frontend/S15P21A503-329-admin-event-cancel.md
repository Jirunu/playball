# [S15P21A503-329] 관리자 이벤트 취소 화면 구현 결과

- **티켓**: [S15P21A503-329](https://ssafy.atlassian.net/browse/S15P21A503-329) — `[FE] 관리자 이벤트 취소 화면 구현`
- **브랜치**: `feature/S15P21A503-329-admin-event-cancel`
- **계획서**: [`docs/plan/frontend/S15P21A503-329-admin-event-cancel.md`](../../plan/frontend/S15P21A503-329-admin-event-cancel.md)
- **한 줄 결과**: 관리자 이벤트 카드에 전액 환불·수수료 없음 확인을 거치는 취소 요청과 반영 대기 상태를 추가했다.

## 1. 구조

```text
src/features/betting-events/
├─ model/types.ts                         취소 요청·응답 타입과 상태 판정
├─ api/adminBettingEventsApi.ts           cancellation endpoint와 응답 파서
├─ adapters/bettingEventsAdapter.ts       취소 포트
├─ adapters/httpBettingEventsAdapter.ts   관리자 API 구현
├─ adapters/mockBettingEventsAdapter.ts   목업 구현·중복 요청·종료 상태 차단
├─ components/AdminBettingEventCard.tsx   취소 확인·요청·반영 대기 UI
└─ index.ts                               공개 타입·함수 export
```

취소 요청 흐름은 다음과 같다.

```text
OPEN / CLOSED 이벤트
  → 이벤트 취소
  → 전액 환불·수수료 없음 안내
  → 확인
  → POST /api/v1/admin/betting-events/:id/cancellation
  → txHash·체인 표시 + CANCELLED 반영 대기
```

`SETTLED`와 `CANCELLED`는 화면 버튼을 만들지 않으며, 모델과 목업 어댑터에서도 취소를 거부한다.

## 2. 코드 변경

### 모델·API·어댑터

`CancelBettingEventRequest`와 `CancelBettingEventResponse`를 확정 응답과 같은 접수증 형태로 추가했다. 취소 가능 상태는 서버 계약에 맞춰 `OPEN` 또는 `CLOSED`로 판정하고, 취소 API는 본문 없는 `POST .../cancellation`으로 호출한다.

HTTP 어댑터는 API 함수를 통해서만 요청하며, 목업은 이벤트를 찾지 못한 경우·이미 종결된 경우·중복 요청을 각각 오류로 반환한다. 목업 응답도 HTTP 응답과 같은 파서를 통과시켰다.

### 관리자 카드

`AdminBettingEventCard`는 기존 결과 확정 흐름을 유지하면서 취소 흐름을 별도로 관리한다. 취소 확인 전에는 원금 전액 환불, 수수료(rake) 없음, 되돌릴 수 없다는 내용을 보여준다. 확인 뒤에는 중복 제출 잠금, 요청 중 상태, txHash·체인 정보와 인덱서 반영 대기를 표시한다.

## 3. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe lint` | 통과 |
| `pnpm --filter fe typecheck` | 통과 |
| `pnpm fe:build` | 통과 — 공유 패키지 빌드와 Vite production build 포함 |
| `git diff --check` | 통과 |

의존성은 저장소 lockfile 기준으로 설치했으며 `package.json`과 lockfile에는 변경이 없다.

## 4. 남은 위험

- 실제 백엔드의 `EVENT_ALREADY_FINALIZED` 등 오류 코드는 화면의 서버 메시지를 우선 사용한다. 백엔드가 메시지를 생략하면 공용 오류 코드별 문구를 추가로 정리해야 한다.
- 요청 직후 목록의 상태가 자동 갱신되지는 않는다. 기존 확정 흐름과 동일하게 txHash와 인덱서 반영 대기를 보여주며, 목록 새로고침 시 최종 상태를 확인한다.
- 브라우저 수동 검증은 이 환경에서 관리자 인증과 개발 서버를 연결하지 않아 실행하지 못했다. 정적 검사와 production build는 완료했다.
