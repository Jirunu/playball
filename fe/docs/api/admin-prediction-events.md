# 관리자 예측 이벤트 목록 API 계약 (티켓 57)

> **⟲ 대체 안내 (Superseded Notice)**
>
> 이 문서는 프론트엔드 워킹 스켈레톤 착수 시점(티켓 `S15P21A503-57`)의 **초안(Draft)**이며, 이후 실제 구현과 백엔드 인터페이스 합의를 거치며 **최신 정본으로 전면 대체**되었습니다.
> 현재 화면 구현 및 개발 가이드는 [`fe/docs/admin-betting-events-work-guide.md`](../admin-betting-events-work-guide.md) 및 [`docs/design_priority.md`](../../../docs/design_priority.md)를 따릅니다.
>
> | 구분 | 구 초안 (본 문서) | 최신 정본 (현재 코드베이스) | 근거 티켓 / 문서 |
> |---|---|---|---|
> | **엔드포인트 경로** | `/api/v1/admin/prediction-events` | `/api/v1/admin/betting-events` | [`docs/api_convention.md`](../../../docs/api_convention.md) §1 · S15P21A503-233, -285 |
> | **상태 열거값** | `SCHEDULED`, `OPEN`, `CLOSED`, `SETTLED`, `CANCELED` (L 하나) | `OPEN`, `CLOSED`, `SETTLED`, `CANCELLED` (L 둘, `SCHEDULED` 없음) | [`packages/shared/src/statuses.ts`](../../../packages/shared/src/statuses.ts) · S15P21A503-233 |
> | **이벤트 식별자** | `id: number` (숫자) | `id: string` (UUID / 문자열) | [`fe/docs/admin-betting-events-work-guide.md`](../admin-betting-events-work-guide.md) §3 |
> | **시각 속성명** | `openTime`, `closeTime` | `startsAt`, `closesAt` (`ISO8601`, `@db.Timestamptz(3)`) | [`be/prisma/schema.prisma`](../../../be/prisma/schema.prisma) · S15P21A503-278 |
> | **프론트 기능 폴더** | `src/features/prediction-events/` | `src/features/betting-events/` | [`fe/src/features/betting-events/`](../../src/features/betting-events/) · S15P21A503-233 |
> | **어댑터 환경변수** | `VITE_PREDICTION_EVENTS_ADAPTER` | `VITE_BETTING_EVENTS_ADAPTER` | [`fe/.env.example`](../../.env.example) · S15P21A503-276 |
>
> *아래 본문은 티켓 57 당시의 초안 기록으로 보존합니다.*

---

## 결정 사항

- 관리자 목록 화면은 `/admin/events`, 생성 화면은 `/admin/events/new`를 사용한다.
- 관리자와 사용자의 조회 목적 및 공개 범위가 다르다고 가정해 API를 분리한다.
- 티켓 57은 API 개발 전이므로 `mock` 어댑터를 기본으로 사용한다.
- 컴포넌트는 어댑터 인터페이스만 호출하며 HTTP 응답 검증과 변환은 API 계층이 맡는다.

## 관리자 목록 API 초안

```http
GET /api/v1/admin/prediction-events?page=1&size=20&status=OPEN
```

`status`는 선택 값이며 `SCHEDULED`, `OPEN`, `CLOSED`, `SETTLED`, `CANCELED` 중 하나다.
기본 정렬은 `createdAt` 내림차순으로 가정한다.

```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": 57,
        "title": "한국시리즈 우승팀은 KIA 타이거즈일까요?",
        "options": [
          { "id": 1, "label": "예" },
          { "id": 2, "label": "아니오" }
        ],
        "status": "OPEN",
        "openTime": "2026-08-25T09:00:00+09:00",
        "closeTime": "2026-09-30T18:00:00+09:00",
        "createdAt": "2026-08-25T08:30:00+09:00"
      }
    ],
    "page": 1,
    "size": 20,
    "totalElements": 1,
    "totalPages": 1
  }
}
```

## 어댑터 전환

`fe/.env`에서 데이터 소스를 선택한다.

```dotenv
VITE_PREDICTION_EVENTS_ADAPTER=mock
```

- `mock`: 프런트엔드 내부 목업을 사용한다.
- `http`: 위 관리자 API를 호출한다.

API 경로나 응답 구조가 변경되면 `adminPredictionEventsApi.ts`와 HTTP 어댑터에서 흡수하고,
화면은 `PredictionEventsAdapter` 및 `PredictionEventPage` 계약을 유지한다.

## 결과 확정 목업 (S15P21A503-326)

마감(`CLOSED`) 이벤트 카드에서 승자 하나를 고른 뒤 최종 확인을 거쳐 확정 요청을 보낸다. 목업 어댑터는 이벤트 상태와 선택지 소속을 확인하고 이벤트별 중복 요청을 막는다. 요청이 접수되면 인덱서 반영을 기다리도록 안내하며, 화면에서 곧바로 `SETTLED`로 바꾸지 않는다.

실제 확정 API의 경로·요청 본문이 백엔드에서 확정되지 않았으므로 HTTP 어댑터는 추측 요청을 보내지 않고 준비되지 않았다는 오류를 반환한다. 실제 연동에서도 서버 관리자 지갑이 서명하고, 브라우저 관리자의 ethers 호출은 사용하지 않는다.

## Follow-up: 팀 협의 필요

1. `Admin` 컴포넌트는 관리자 공통 레이아웃과 `<Outlet />` 조립만 담당한다.
   이벤트 목록과 생성 화면은 `features/prediction-events/components/`에 유지한다.
2. 관리자 API의 실제 경로, 인증 방식과 권한 오류 형식을 백엔드와 확정해야 한다.
3. 관리자에게만 보이는 초안 상태가 필요한지, 상태 열거값과 공개 범위를 확정해야 한다.
4. 페이지 번호가 0부터인지 1부터인지, 기본 정렬과 최대 `size`를 확정해야 한다.
5. 이벤트 ID 타입, 옵션 구조, 생성자·참여량·정산 결과 등 추가 필드를 확정해야 한다.
6. 사용자용 조회 API는 별도 계약으로 개발한다. 현재 가정은 `GET /api/v1/prediction-events`이며
   관리자용 API와 응답 모델을 반드시 공유해야 한다는 제약은 두지 않는다.
