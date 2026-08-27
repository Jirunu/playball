# 관리자 예측 이벤트 목록 API 계약 (티켓 57)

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

## Follow-up: 팀 협의 필요

1. `Admin` 컴포넌트는 관리자 공통 레이아웃과 `<Outlet />` 조립만 담당한다.
   이벤트 목록과 생성 화면은 `features/prediction-events/components/`에 유지한다.
2. 관리자 API의 실제 경로, 인증 방식과 권한 오류 형식을 백엔드와 확정해야 한다.
3. 관리자에게만 보이는 초안 상태가 필요한지, 상태 열거값과 공개 범위를 확정해야 한다.
4. 페이지 번호가 0부터인지 1부터인지, 기본 정렬과 최대 `size`를 확정해야 한다.
5. 이벤트 ID 타입, 옵션 구조, 생성자·참여량·정산 결과 등 추가 필드를 확정해야 한다.
6. 사용자용 조회 API는 별도 계약으로 개발한다. 현재 가정은 `GET /api/v1/prediction-events`이며
   관리자용 API와 응답 모델을 반드시 공유해야 한다는 제약은 두지 않는다.
