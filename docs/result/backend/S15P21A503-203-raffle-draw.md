# [S15P21A503-203] 가중 추첨 알고리즘과 감사 로그 구현 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-203](https://ssafy.atlassian.net/browse/S15P21A503-203) — `[BE] 가중 추첨 알고리즘과 감사 로그 구현` |
| **상위 에픽** | [S15P21A503-102](https://ssafy.atlassian.net/browse/S15P21A503-102) `[DEV] 2.4 추첨이 실행된다.` |
| **구현 스토리** | `implements` [S15P21A503-147](https://ssafy.atlassian.net/browse/S15P21A503-147) `Slice 2.4.1 관리자가 추첨을 실행한다` |
| **선행 / 후속** | `is blocked by` [S15P21A503-202](https://ssafy.atlassian.net/browse/S15P21A503-202) (투입) → `blocks` [S15P21A503-204](https://ssafy.atlassian.net/browse/S15P21A503-204) (결과 조회) |
| **브랜치** | `feature/S15P21A503-203-raffle-draw` |
| **계획서** | [S15P21A503-203-raffle-draw.md](../../plan/backend/S15P21A503-203-raffle-draw.md) |
| **결과** | `POST /api/v1/admin/raffle-events/:id/draw` 신설. 마감된 이벤트에 대해 가중 확률 및 1인 1당첨 규칙으로 당첨자를 선발하고, 재현 가능한 감사 로그와 함께 단일 트랜잭션으로 커밋한다. |

---

## 0. 개념 정리

### ① 명단 고정 판정은 `status` 가 아니라 `closesAt` 이다
마감 잡(배치 스케줄러)을 두지 않기로 합의하여 `CLOSED` 는 DB 에 저장되지 않는 **파생 전용 값**이다.
따라서 `status === 'CLOSED'` 로 판정하면 영원히 거짓이 되며, 서버 시각 `now` 와 `closesAt` 을 직접 비교(`closesAt <= now`)해야만 마감 여부를 판정할 수 있다.

### ② 오프체인 추첨의 신뢰성 보장 (사후 재현 가능한 감사 로그)
응모 도메인은 전면 오프체인이므로 스마트 컨트랙트가 아닌 백엔드 서버가 추첨을 주관한다.
조작 의혹을 원천 차단하기 위해:
1. **명단 고정 이후에만 난수 채번**: 마감 시각(`closesAt <= now`)이 지난 뒤에만 `crypto.randomBytes(32)` 로 66자 hex 시드(`randomValue`)를 생성한다.
2. **결정론적 해시 체인(Deterministic PRNG)**: 각 라운드 난수를 `SHA-256(seed:round)` 로 생성하여 시드가 같으면 항상 동일한 난수 순열이 생성된다.
3. **후보 정렬 불변식**: DB `groupBy` 순서에 의존하지 않고 메모리에서 `userId` 오름차순으로 정렬하여 비결정성을 제거한다.
4. **시드·공식·일시 영구 저장**: `randomValue`, `formula`, `drawnAt` 을 DB `raffle_events` 행에 기록하여 누구나 동일한 엔트리 데이터와 시드로 결과를 100% 재현·검증할 수 있다.

### ③ 가중 추첨과 1인 1당첨 (Sampling Without Replacement)
투입한 엔트리 수(`quantity`)에 정비례하는 당첨 확률을 부여한다. 단, 한 사람이 복수의 당첨 자리를 독점할 수 없도록 **당첨된 사용자는 즉시 다음 라운드 후보 풀에서 잔여 엔트리를 전부 제외**한다.

---

## 1. 무엇이 어디에 생겼나 (구조)

```
be/
├── src/modules/raffle-events/
│   ├── admin-raffle-events.controller.ts    [MODIFY] POST :id/draw 엔드포인트 추가
│   ├── raffle-draw.service.ts               [NEW]    가중 추첨 알고리즘, 난수 채번, 단일 트랜잭션
│   ├── raffle-draw.service.spec.ts          [NEW]    단위 테스트 13건 (알고리즘·재현성·예외)
│   ├── raffle-events.module.ts              [MODIFY] RaffleDrawService 등록 및 export
│   └── dto/
│       └── draw-raffle-event.response.dto.ts [NEW]    추첨 결과 및 당첨자 명단, 감사 로그 응답 규격
├── prisma/
│   └── seed.ts                              [MODIFY] 마감된 이벤트 (CLOSED / 추첨 직전) 1건 추가
└── test/
    └── raffle-draw.e2e-spec.ts              [NEW]    e2e 테스트 8건 (관리자 인가·상태 전이·감사로그)
```

### 엔드포인트 규격

```http
POST /api/v1/admin/raffle-events/12/draw
Authorization: Bearer <ADMIN_TOKEN>
```

**응답 (200 OK):**
```json
{
  "success": true,
  "data": {
    "id": "12",
    "title": "7월 올스타전 유니폼 응모",
    "status": "DRAWN",
    "opensAt": "2026-08-20T00:00:00.000Z",
    "closesAt": "2026-09-05T00:00:00.000Z",
    "randomValue": "0x3a1f9b...",
    "formula": "가중 추첨: SHA-256(seed:round) mod W(잔여 엔트리 합), 후보 userId 오름차순 구간 탐색, 1인 1당첨(당첨자 제외)",
    "drawnAt": "2026-09-07T02:00:00.000Z",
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
      { "userId": "1", "nickname": "야구왕", "rank": 1 },
      { "userId": "2", "nickname": "홈런타자", "rank": 1 }
    ]
  }
}
```

---

## 2. 파일별 상세 구현 (코드)

### 2-1. `raffle-draw.service.ts`
- **책임 분리**: 생성·조회(`raffle-events.service.ts`), 투입(`raffle-entries.service.ts`)과 분리하여 추첨 도메인의 고유 책임(알고리즘, 난수, 감사 로그, 원자적 상태 전이)을 전담한다.
- **순수 함수 `selectWinnersWithSeed` 분리**:
  - 외부 의존성 없이 입력(`candidates`, `targetCount`, `seed`)에 의해서만 결과가 결정되는 순수 함수로 추출하여 단위 테스트에서 수학적 재현성을 독립적으로 검증할 수 있도록 했다.
  - 라운드마다 현재 풀의 잔여 가중치 합 $W = \sum \text{weight}$ 를 계산하고, $T = \text{BigInt}(\text{hash}) \pmod W$ 로 반열린 구간 $[0, W)$ 을 탐색한다.
  - 당첨자는 `pool.splice(selectedIndex, 1)` 로 즉시 제거되어 1인 1당첨이 보장된다.
- **원자적 상태 전이 및 CAS 동시성 방어**:
  ```typescript
  const updated = await tx.raffleEvent.updateMany({
    where: { id: eventId, status: OPEN },
    data: {
      status: DRAWN,
      randomValue: seed,
      formula,
      drawnAt: now,
    },
  });
  if (updated.count === 0) {
    throw new AppException(ERROR_CODES.CONFLICT, HttpStatus.CONFLICT, '이미 추첨이 완료되었거나 진행 중입니다.');
  }
  ```
  동시에 두 관리자가 추첨을 요청하거나 더블 클릭이 발생하더라도, 단 1개의 요청만 `count: 1` 로 통과하고 나머지는 409 `CONFLICT` 로 롤백된다.

### 2-2. `admin-raffle-events.controller.ts`
- `AdminGuard` 로 인가된 관리자 전용 컨트롤러에 `POST :id/draw` 엔드포인트를 추가했다.
- `@HttpCode(HttpStatus.OK)` 를 명시하여 생성(201)이 아닌 액션 성공(200) 규격을 맞췄다.
- 경로 파라미터는 프로젝트 공통 규격인 `@Param() params: RaffleEventIdParamDto` 를 사용하여 악의적인 입력(`0`, `007`, `abc`)을 정규식 단계에서 400 `VALIDATION_FAILED` 로 조기 차단한다.

### 2-3. `seed.ts`
- 기존 `seed.ts` 는 `OPEN` 과 `DRAWN` 2종류만 존재하여 마감 후 추첨 직전인 이벤트가 없었다.
- `key: 'closed'`, `status: OPEN`, `closesAt: now - 2 * DAY` 인 마감 이벤트를 추가하여 로컬 개발 환경 및 E2E 테스트에서 즉시 추첨 기능을 테스트할 수 있도록 시드를 보강했다.

---

## 3. 검증 결과

### 3-1. 단위 테스트 (`raffle-draw.service.spec.ts`)
```bash
pnpm --filter be test -- src/modules/raffle-events/raffle-draw.service.spec.ts
```
```text
PASS src/modules/raffle-events/raffle-draw.service.spec.ts
  RaffleDrawService
    selectWinnersWithSeed (결정론적 가중 추첨 알고리즘)
      √ 참여자가 없으면 빈 배열을 반환한다 (5 ms)
      √ 당첨 정원이 0 이하이면 빈 배열을 반환한다 (1 ms)
      √ 참여자 수가 당첨 정원 이하이면 후보 전원을 1인 1당첨으로 반환한다 (1 ms)
      √ 1인 1당첨 규칙: 한 사용자가 아무리 많은 엔트리를 넣어도 1번만 당첨된다 (1 ms)
      √ 사후 재현성(Determinism): 동일한 시드와 후보 목록이면 결과가 100% 일치한다 (1 ms)
      √ 가중치 비례성: 가중치가 높은 후보가 통계적으로 더 자주 당첨된다 (1 ms)
    draw (추첨 실행 서비스)
      √ 존재하지 않는 이벤트이면 404 NOT_FOUND 를 던진다 (16 ms)
      √ 이미 추첨이 끝난(DRAWN) 이벤트이면 409 CONFLICT 를 던진다 (1 ms)
      √ 아직 마감되지 않은(now < closesAt) 이벤트이면 409 CONFLICT 를 던진다 (1 ms)
      √ 참여자가 0명인 마감 이벤트는 당첨자 0명으로 정상 DRAWN 완료된다 (2 ms)
      √ 참여자가 당첨 정원보다 적으면 참여자 전원이 당첨된다 (1 ms)
      √ 정상 추첨: 가중치에 따라 당첨자를 선발하고 단일 트랜잭션으로 확정한다 (2 ms)
      √ 동시 추첨 경합으로 updateMany count 가 0 이면 409 CONFLICT 를 던진다

Test Suites: 1 passed, 1 total
Tests:       13 passed, 13 total
Snapshots:   0 total
Time:        1.197 s
```

### 3-2. E2E 테스트 (`raffle-draw.e2e-spec.ts`)
```bash
pnpm --filter be test:e2e -- test/raffle-draw.e2e-spec.ts
```
```text
PASS test/raffle-draw.e2e-spec.ts
  응모 추첨 실행 (e2e)
    인가 및 검증
      √ 인증 토큰이 없으면 401 UNAUTHORIZED 를 반환한다 (8 ms)
      √ 일반 사용자 토큰이면 403 FORBIDDEN 을 반환한다 (8 ms)
      √ 이벤트 ID 형식이 숫자가 아니면 400 VALIDATION_FAILED 를 반환한다 (8 ms)
      √ 존재하지 않는 이벤트 ID 이면 404 NOT_FOUND 를 반환한다 (12 ms)
      √ 아직 마감되지 않은 이벤트는 409 CONFLICT 를 반환한다 (9 ms)
    정상 추첨 실행 및 감사 로그
      √ 마감된 이벤트를 정상 추첨하고 감사 로그와 당첨자를 저장한다 (32 ms)
      √ 이미 추첨이 끝난 이벤트에 다시 추첨을 시도하면 409 CONFLICT 를 반환한다 (9 ms)
      √ 참여자가 0명인 마감 이벤트는 당첨자 0명으로 정상 DRAWN 처리된다 (17 ms)

Test Suites: 1 passed, 1 total
Tests:       8 passed, 8 total
Snapshots:   0 total
Time:        2.822 s
```

### 3-3. 정적 분석 및 컴파일 검사
- `pnpm lint`: 0 error, 0 warning 통과
- `pnpm typecheck`: 워크스페이스 전 프로젝트 타입체크 통과

---

## 4. 아직 안 끝난 것 / 남은 위험

- **후속 티켓**:
  - [S15P21A503-204](https://ssafy.atlassian.net/browse/S15P21A503-204) `[BE] 추첨 결과 조회 API 구현`: 일반 사용자가 종료된 이벤트의 당첨자 명단(닉네임 마스킹)과 본인 당첨 여부를 확인하는 API 구현이 이어져야 한다.
- **제약 사항**:
  - 프로토타입 범위에 맞춰 단일 상품(`rank = 1`)으로 고정되어 있다. 다단 상품(1·2·3등) 확장이 필요한 경우 추후 스키마 및 추첨 라운드 그룹화가 필요하다.
