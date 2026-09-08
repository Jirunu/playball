# [S15P21A503-204] 추첨 결과 조회 API 구현 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-204](https://ssafy.atlassian.net/browse/S15P21A503-204) — `[BE] 추첨 결과 조회 API 구현` |
| **상위 에픽** | [S15P21A503-103](https://ssafy.atlassian.net/browse/S15P21A503-103) `[DEV] 2.5 사용자가 추첨 결과를 확인한다.` |
| **구현 스토리** | `implements` [S15P21A503-148](https://ssafy.atlassian.net/browse/S15P21A503-148) `Slice 2.5.1 추첨 결과를 확인한다` |
| **선행 / 후속** | `is blocked by` [S15P21A503-203](https://ssafy.atlassian.net/browse/S15P21A503-203) (추첨 실행) → 후속 FE 결과 화면 연동 |
| **브랜치** | `feature/S15P21A503-204-raffle-result` |
| **계획서** | [S15P21A503-204-raffle-result.md](../../plan/backend/S15P21A503-204-raffle-result.md) |
| **결과** | `GET /api/v1/raffle-events/:id/result` 신설. 추첨 완료(`DRAWN`)된 이벤트에 대해 공개 당첨자 닉네임 목록, 감사 로그, 그리고 로그인 사용자의 개인별 당첨/응모 현황(`myResult`)을 안전하게 제공한다. |

---

## 0. 개념 정리

### ① 추첨 전 결과 제공 금지 (엄격한 상태 검증)
이벤트가 아직 추첨되지 않은 상태(`status !== 'DRAWN'`, 즉 `OPEN` 또는 마감 후 추첨 대기 중)에서 결과 조회를 요청하면 409 `CONFLICT`(`아직 추첨이 진행되지 않은 이벤트입니다.`)를 반환한다.
존재하지 않는 이벤트는 404 `NOT_FOUND`로 정확히 구분한다.

### ② 공개 당첨자 명단과 개인 식별자 은닉
누구나 전체 당첨자 명단을 확인할 수 있지만, 개인정보 보호를 위해 내부 식별자(`userId`, 지갑 주소, 생성일 등)는 공개 목록에서 완전히 제외하고 오직 등수(`rank`)와 닉네임(`nickname`)만 제공한다.

### ③ 낙첨자·미참여자 당첨 확정 정보 은닉 (`myResult`)
사용자 인증 상태 및 참여/당첨 여부에 따라 응답이 차등화된다:
- **비로그인 사용자 (`user === null`)**:
  - `myResult: null`
- **미참여 사용자 (`entriesCount === 0`)**:
  - `isEntered: false`, `myEntries: 0`, `isWinner: false`, `prize: null`
- **낙첨자 (`entriesCount > 0 && winnerRecord === null`)**:
  - `isEntered: true`, `myEntries: N`, `isWinner: false`, `prize: null`
- **당첨자 (`entriesCount > 0 && winnerRecord !== null`)**:
  - `isEntered: true`, `myEntries: N`, `isWinner: true`, `prize: { rank: 1, name: '...' }`

낙첨자 및 미참여자에게는 `prize` 객체 자체를 `null`로 제공하여, 타인의 당첨 확정 정보를 조회할 수 없도록 완벽히 은닉한다.

### ④ 사후 재현 검증을 위한 감사 로그 공개
오프체인 추첨의 신뢰성을 증명하기 위해, 추첨 당시 저장된 감사 로그 필드(`randomValue`, `formula`, `drawnAt`)를 응답에 포함하여 누구든지 동일한 시드와 엔트리 데이터로 결과를 사후 재현·검증할 수 있도록 지원한다.

---

## 1. 무엇이 어디에 생겼나 (구조)

```
be/
├── src/modules/raffle-events/
│   ├── raffle-events.controller.ts          [MODIFY] GET :id/result 엔드포인트 추가 (@OptionalAuth)
│   ├── raffle-events.service.ts             [MODIFY] getEventResult 메서드 추가 (병렬 쿼리 및 DTO 조립)
│   ├── raffle-events.service.spec.ts        [MODIFY] getEventResult 단위 테스트 6건 추가
│   └── dto/
│       └── raffle-event-result.response.dto.ts [NEW] 추첨 결과, 당첨자 목록, 내 결과, 감사 로그 응답 규격
└── test/
    └── raffle-result.e2e-spec.ts            [NEW]    E2E 통합 테스트 9건 (권한·상태·당첨/낙첨/비로그인 시나리오)
```

### 엔드포인트 규격

```http
GET /api/v1/raffle-events/12/result
Authorization: Bearer <OPTIONAL_USER_TOKEN>
```

**응답 예시 (200 OK — 당첨자 로그인 시):**
```json
{
  "success": true,
  "data": {
    "id": "12",
    "title": "7월 올스타전 유니폼 응모",
    "status": "DRAWN",
    "drawnAt": "2026-09-07T02:00:00.000Z",
    "randomValue": "0x3a1f9b...",
    "formula": "가중 추첨: SHA-256(seed:round) mod W(잔여 엔트리 합), 후보 userId 오름차순 구간 탐색, 1인 1당첨(당첨자 제외)",
    "prize": {
      "id": "3",
      "rank": 1,
      "name": "올스타전 사인 유니폼",
      "quantity": 2,
      "description": null,
      "imageUrl": null
    },
    "totalParticipants": 3,
    "totalEntries": 45,
    "totalWinners": 2,
    "winners": [
      { "rank": 1, "nickname": "야구왕" },
      { "rank": 1, "nickname": "홈런타자" }
    ],
    "myResult": {
      "isEntered": true,
      "myEntries": 15,
      "isWinner": true,
      "prize": {
        "rank": 1,
        "name": "올스타전 사인 유니폼"
      }
    }
  }
}
```

---

## 2. 파일별 상세 구현 (코드)

### 2-1. `raffle-event-result.response.dto.ts`
- Swagger/OpenAPI 명세를 위한 DTO 클래스들을 구성했다:
  - `RaffleWinnerPublicDto`: `rank`, `nickname` (식별자 은닉)
  - `RaffleMyResultPrizeDto`: `rank`, `name`
  - `RaffleMyResultDto`: `isEntered`, `myEntries`, `isWinner`, `prize` (`null` 허용)
  - `RaffleEventResultResponseDto`: 감사 로그(`randomValue`, `formula`, `drawnAt`), 상품 정보(`prize`), 집계 수치, 당첨자 명단, `myResult`

### 2-2. `raffle-events.service.ts` (`getEventResult`)
- **이벤트 조회 및 상태 검증**:
  - `raffleEvent.findUnique`로 이벤트 및 상품 정보 조회
  - 이벤트 미존재 시 404 `NOT_FOUND`
  - `status !== 'DRAWN'`인 경우 409 `CONFLICT` (`아직 추첨이 진행되지 않은 이벤트입니다.`)
- **병렬 쿼리 최적화 (`Promise.all`)**:
  - 당첨자 목록 조회 (`findMany` with User include, rank asc, nickname asc)
  - 전체 엔트리 집계 (`_sum: { quantity }`)
  - 로그인 시 내 엔트리 집계 (`_sum: { quantity }`)
  - 로그인 시 내 당첨 여부 조회 (`findUnique` on `raffleEventId_userId`)
- **`myResult` 조립**:
  - 비로그인(`userId === null`): `myResult = null`
  - 로그인: `myEntries` 계산 후 `isWinner` 판정, 당첨자일 때만 `prize: { rank, name }` 세팅하고 낙첨/미참여자는 `prize: null` 세팅.

### 2-3. `raffle-events.controller.ts`
- 클래스 레벨의 `@OptionalAuth()` 가드를 활용하여 동일 엔드포인트에서 비로그인과 로그인을 자연스럽게 수용.
- `@CurrentUser() user: AuthenticatedUser | null`을 파라미터로 주입받아 서비스에 `userId`를 전달.
- 위조되었거나 만료된 토큰이 넘어온 경우 가드 계층에서 즉시 401 `UNAUTHORIZED`로 거절.

---

## 3. 검증 결과

### 3-1. 단위 테스트 (`raffle-events.service.spec.ts`)
```bash
pnpm --filter be test -- src/modules/raffle-events/raffle-events.service.spec.ts
```
```text
PASS src/modules/raffle-events/raffle-events.service.spec.ts
  RaffleEventsService
    createEvent
      ... (기존 테스트 통과)
    getEventResult
      √ 존재하지 않는 이벤트 ID이면 404 NOT_FOUND를 던진다 (1 ms)
      √ 아직 추첨되지 않은(status !== DRAWN) 이벤트이면 409 CONFLICT를 던진다 (1 ms)
      √ 비로그인 사용자가 조회하면 myResult가 null이다 (2 ms)
      √ 미참여 로그인 사용자가 조회하면 isEntered=false, isWinner=false, prize=null이다 (2 ms)
      √ 낙첨된 로그인 사용자가 조회하면 isEntered=true, isWinner=false, prize=null이다 (2 ms)
      √ 당첨된 로그인 사용자가 조회하면 isEntered=true, isWinner=true, prize 정보가 포함된다 (2 ms)

Test Suites: 1 passed, 1 total
Tests:       33 passed, 33 total
Snapshots:   0 total
Time:        1.393 s
```

### 3-2. E2E 테스트 (`raffle-result.e2e-spec.ts`)
```bash
pnpm --filter be test:e2e -- test/raffle-result.e2e-spec.ts
```
```text
PASS test/raffle-result.e2e-spec.ts
  응모 추첨 결과 조회 (e2e)
    검증 및 예외 케이스
      √ 잘못된 형식의 이벤트 ID이면 400 VALIDATION_FAILED를 반환한다 (9 ms)
      √ 존재하지 않는 이벤트 ID이면 404 NOT_FOUND를 반환한다 (12 ms)
      √ 아직 추첨되지 않은(OPEN) 이벤트이면 409 CONFLICT를 반환한다 (13 ms)
      √ 위조된 토큰으로 요청하면 401 UNAUTHORIZED를 반환한다 (8 ms)
    추첨 완료(DRAWN) 이벤트 결과 조회 케이스
      √ 비로그인 상태로 조회하면 공개 정보와 감사 로그가 제공되고 myResult는 null이다 (14 ms)
      √ 미참여 사용자가 조회하면 isEntered=false, isWinner=false, prize=null이다 (12 ms)
      √ 낙첨된 사용자가 조회하면 myEntries는 표시되나 isWinner=false, prize=null이다 (13 ms)
      √ 당첨된 사용자가 조회하면 isWinner=true와 함께 당첨 상품 정보가 반환된다 (15 ms)
      √ 공개 당첨자 목록에서 userId나 지갑주소 등 개인 식별자가 노출되지 않는다 (11 ms)

Test Suites: 1 passed, 1 total
Tests:       9 passed, 9 total
Snapshots:   0 total
Time:        2.839 s
```

### 3-3. 정적 분석 및 컴파일 검사
- `pnpm lint`: 0 error, 0 warning 통과
- `pnpm typecheck`: 워크스페이스 전 프로젝트 타입체크 통과

---

## 4. 아직 안 끝난 것 / 남은 위험

- **후속 작업**:
  - 프론트엔드 응모 상세/결과 페이지 연동: 추첨 전 상태(남은 시간 표시) vs 추첨 완료 상태(`GET /result` 호출하여 당첨자 명단 및 내 결과 모달/배너 렌더링).
- **특이사항**:
  - 당첨자 닉네임은 현재 마스킹 없이 원본 그대로 노출되며(요구사항: "당첨자 닉네임 공개"), 향후 사용자 프라이버시 정책에 따라 부분 마스킹(예: `야*왕`)이 필요할 경우 공통 헬퍼를 추가할 수 있다.
