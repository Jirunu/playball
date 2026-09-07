# [S15P21A503-203] 가중 추첨 알고리즘과 감사 로그 구현 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-203](https://ssafy.atlassian.net/browse/S15P21A503-203) — `[BE] 가중 추첨 알고리즘과 감사 로그 구현` |
| **상위 에픽** | [S15P21A503-102](https://ssafy.atlassian.net/browse/S15P21A503-102) `[DEV] 2.4 추첨이 실행된다.` |
| **구현 스토리** | `implements` [S15P21A503-147](https://ssafy.atlassian.net/browse/S15P21A503-147) `Slice 2.4.1 관리자가 추첨을 실행한다` |
| **선행 / 후속** | `is blocked by` [S15P21A503-202](https://ssafy.atlassian.net/browse/S15P21A503-202) (투입, 완료됨) → `blocks` [S15P21A503-204](https://ssafy.atlassian.net/browse/S15P21A503-204) (결과 조회) |
| **브랜치** | `feature/S15P21A503-203-raffle-draw` |
| **담당자** | 이예준 |

---

## 1. 왜 이 작업이 필요한가 (배경)

- **응모 라이프사이클의 완결**: 앞선 작업들(생성 `-200`, 조회 `-201`, 투입 `-202`)을 통해 사용자들이 마일리지를 소진하여 래플에 참여하는 흐름이 마련되었다. 이제 마감된 이벤트에 대해 관리자가 추첨을 트리거하여 당첨자를 공정하게 선발하고 이벤트를 종료 상태(`DRAWN`)로 전환해야 한다.
- **오프체인 추첨의 신뢰성 보장 (감사 로그)**: 래플은 전면 오프체인 도메인이다. 스마트 컨트랙트가 아닌 백엔드가 추첨을 주관하므로, *"운영자가 임의로 조작하지 않았는가"*, *"특정인에게 유리하게 뽑히지 않았는가"*에 대한 의구심을 해소해야 한다.
  - 마감 시점 이후에만 암호학적 난수 시드를 채번한다.
  - 시드값(`randomValue`)과 추첨 계산식(`formula`), 추첨 일시(`drawnAt`)를 DB에 영구 기록하여, 동일한 엔트리 집합과 시드로 누구나 결과를 수학적으로 100% 재현·검증할 수 있도록 보장한다.
- **1인 1당첨 및 가중 확률 규칙 준수**: 많은 엔트리를 투입한 사용자에게 정비례하는 당첨 확률을 부여하되, 복수 인원 선발 시 한 사람이 2개 이상의 당첨 자리를 독점하지 못하도록 기당첨자의 잔여 엔트리를 다음 선발 풀에서 제외해야 한다.

---

## 2. 현재 상태 (지금 무엇이 있고 무엇이 없는가)

### 있는 것
1. **DB 스키마 (`prisma/schema.prisma`)**:
   - `RaffleEvent`: `status` (`OPEN`, `DRAWN`), `randomValue` (`VarChar(66)`), `formula` (`String?`), `drawnAt` (`Timestamptz(3)?`).
   - `RafflePrize`: `rank` (`Int`, 프로토타입은 1 고정), `quantity` (`Int`, 당첨 정원).
   - `RaffleEntry`: `userId`, `quantity` (투입 엔트리 수).
   - `RaffleWinner`: `raffleEventId`, `userId`, `rank`, `@@unique([raffleEventId, userId])` (1인 1당첨 제약 이미 존재).
2. **기존 래플 컨트롤러 및 서비스**:
   - `AdminRaffleEventsController`: `POST /api/v1/admin/raffle-events` (생성).
   - `RaffleEventsService`: 생성, 목록 조회, 상세 조회 (`status === OPEN && closesAt <= now` → `CLOSED` 조회 시점 파생).
   - `RaffleEntriesService`: 엔트리 투입 및 잔액 차감.
3. **공용 상태 상수 (`@app/shared`)**:
   - `RAFFLE_EVENT_STATUSES = ['OPEN', 'CLOSED', 'DRAWN']`.

### 없는 것
1. **관리자 추첨 실행 API**: `POST /api/v1/admin/raffle-events/:id/draw` 엔드포인트 부재.
2. **가중 추첨 및 감사 로그 서비스**:
   - `closesAt <= now` 마감 검증.
   - 투입 엔트리 집계 및 가중 추첨 알고리즘 (Sampling Without Replacement).
   - SHA-256 해시 기반 결정론적 난수 생성 및 재현성 검증 로직.
   - 단일 트랜잭션 원자적 상태 전이 (`OPEN` → `DRAWN`) 및 `raffle_winners` INSERT.
3. **응답 DTO**: 추첨 결과 및 감사 로그를 내려줄 DTO 부재.
4. **테스트**: 추첨 알고리즘 단위 테스트(`spec`) 및 E2E 테스트 부재.
5. **시드 데이터**: `seed.ts`에 마감 상태(추첨 직전)의 래플 이벤트 부재.

---

## 3. 완료 기준과 핵심 불변식

Jira 티켓 `S15P21A503-203`의 명시적 완료 기준:

1. **명단 고정 판정은 `status`가 아니라 `closesAt`이다**:
   - 마감 잡을 두지 않으므로 `CLOSED`는 DB에 저장되지 않는 파생 전용 값이다.
   - `status === 'CLOSED'`로 판정하면 영원히 거짓이 되므로 `closesAt <= now`를 직접 비교해야 한다.
   - 아직 마감되지 않았으면(`now < closesAt`) 409 `CONFLICT` (`아직 응모가 마감되지 않았습니다.`).
2. **상태 전이**:
   - `OPEN` → `DRAWN` 단일 트랜잭션으로 커밋. 중간 상태나 저장값은 없다.
   - 이미 `DRAWN` 상태이면 409 `CONFLICT` (`이미 추첨이 끝난 이벤트입니다.`).
   - 동시 실행 방지: 조건부 update (`status = OPEN`)로 1개의 요청만 성공.
3. **가중 추첨 알고리즘 (1인 1당첨 & 잔여 엔트리 제외)**:
   - 사용자가 투입한 `quantity` 누적합에 정비례하는 가중 확률.
   - 한 번 당첨된 사용자는 잔여 엔트리를 전부 제외하여 다음 당첨자 선발 풀에서 빠진다.
   - 참여자 수 < 당첨 정원(`quantity`)인 경우: 참여 인원만큼만 당첨자로 기록하고 정상 `DRAWN`으로 종료. (참여자 0명이면 당첨자 0명 기록 후 정상 `DRAWN` 종료).
4. **난수 생성 및 감사 로그**:
   - 명단 고정 확인 후 `crypto.randomBytes(32)`로 66자 hex 시드(`0x...`) 생성.
   - 감사 로그 필드 기록:
     - `randomValue`: 채번된 시드 hex 문자열.
     - `formula`: `'가중 추첨: SHA-256(seed:round) mod 잔여 엔트리 누적합 구간 탐색, 1인 1당첨(당첨자 잔여 엔트리 제외)'`.
     - `drawnAt`: 추첨 확정 시각 (`new Date()`).
5. **단일 상품 (`rank = 1`)**:
   - 프로토타입은 상품 다단(1·2·3등)이 없으므로 `rank = 1` 고정으로 당첨자를 일괄 선발.
   - 모든 당첨자의 `raffle_winners.rank`는 상수 1.
6. **인가**:
   - 관리자 전용 (`AdminGuard`, `AdminBearerAuth`).

---

## 4. 무엇을 할 것인가 (파일 단위)

```
be/
├── src/modules/raffle-events/
│   ├── admin-raffle-events.controller.ts    [MODIFY] POST :id/draw 엔드포인트 추가
│   ├── raffle-draw.service.ts               [NEW]    가중 추첨 알고리즘 및 트랜잭션
│   ├── raffle-draw.service.spec.ts          [NEW]    추첨 알고리즘·재현성·예외 단위 테스트
│   ├── raffle-events.module.ts              [MODIFY] RaffleDrawService 등록 및 export
│   └── dto/
│       └── draw-raffle-event.response.dto.ts [NEW]    추첨 결과 및 감사 로그 응답 DTO
├── prisma/
│   └── seed.ts                              [MODIFY] 마감 상태(추첨 대상) 이벤트 1건 추가
└── test/
    └── raffle-draw.e2e-spec.ts              [NEW]    추첨 API 관리자 인가 및 E2E 테스트
```

### 4-1. `raffle-draw.service.ts` [NEW]
- **서비스 분리 사유**: `raffle-events.service.ts`는 생성/조회, `raffle-entries.service.ts`는 투입을 담당한다. 추첨은 알고리즘, 난수, 감사 로그, 트랜잭션 등 고유한 책임이 명확하므로 `RaffleDrawService`로 분리하여 모듈 복잡도와 파일 크기(400줄 미만)를 관리한다.
- **메서드**: `draw(adminUserId: string, eventId: bigint): Promise<DrawRaffleEventResponseDto>`
- **알고리즘 상세 (Sampling Without Replacement with Seed)**:
  1. **이벤트 조회**: `id = eventId`, include `prizes`. 없으면 404 `NOT_FOUND`.
  2. **사전 검증**:
     - `event.status === DRAWN`이면 409 `CONFLICT` (`이미 추첨이 끝난 이벤트입니다.`).
     - `now < event.closesAt`이면 409 `CONFLICT` (`아직 응모가 마감되지 않았습니다.`).
  3. **참여자 엔트리 집계 및 결정론적 정렬**:
     - `raffleEntry.groupBy({ by: ['userId'], where: { raffleEventId: eventId }, _sum: { quantity: true } })`.
     - `candidates = [{ userId, weight: quantity }]` (weight > 0인 사용자만 대상).
     - **결정론성(Determinism) 보장**: DB 반환 순서에 의존하지 않도록 메모리 상에서 반드시 `userId` 오름차순으로 정렬한다.
       `candidates.sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0))`
  4. **당첨 정원 산출**:
     - `targetCount = event.prizes[0].quantity` (상품은 rank=1 1건 확정).
  5. **시드 채번**:
     - 마감 판정 확인 직후 `seed = '0x' + crypto.randomBytes(32).toString('hex')` (총 66자).
  6. **당첨자 선발 루프 (1인 1당첨 & 가중 추첨)**:
     - 만약 `candidates.length === 0`:
       - 당첨자 0명 (`winners = []`).
     - 만약 `candidates.length <= targetCount`:
       - 참여자 전원 당첨 (`winners = candidates.map(c => ({ userId: c.userId, rank: 1 }))`).
     - 만약 `candidates.length > targetCount`:
       - 후보 풀 `pool = [...candidates]` 복사.
       - $r = 0, \dots, \text{targetCount} - 1$ 반복:
         - 현재 잔여 후보들의 총 가중치 합 $W = \sum_{c \in pool} c.weight$.
         - 라운드 해시: `hash = crypto.createHash('sha256').update(`${seed}:${r}`).digest()`.
         - 티켓 번호: $T = \text{BigInt}('0x' + hash.toString('hex')) \pmod{\text{BigInt}(W)}$ ($0 \le T < W$).
         - 누적 구간 탐색:
           ```typescript
           let accumulated = 0n;
           let selectedIndex = -1;
           for (let i = 0; i < pool.length; i++) {
             accumulated += BigInt(pool[i].weight);
             if (T < accumulated) {
               selectedIndex = i;
               break;
             }
           }
           ```
         - `winners.push({ userId: pool[selectedIndex].userId, rank: 1 })`.
         - `pool.splice(selectedIndex, 1)`로 후보 풀에서 제거 (1인 1당첨, 잔여 엔트리 제외).
  7. **단일 트랜잭션 원자적 커밋 (CAS 경합 방어)**:
     - `tx.raffleEvent.updateMany`:
       ```typescript
       where: { id: eventId, status: OPEN }
       data: {
         status: 'DRAWN',
         randomValue: seed,
         formula: '가중 추첨: SHA-256(seed:round) mod W(잔여 엔트리 합), 후보 userId 오름차순 구간 탐색, 1인 1당첨(당첨자 제외)',
         drawnAt: now,
       }
       ```
       - `count === 0`이면 이미 다른 관리자 요청이 추첨을 마쳤거나 처리 중이므로 409 `CONFLICT` (`이미 추첨이 완료되었거나 진행 중입니다.`).
     - `tx.raffleWinner.createMany`:
       - `winners.length > 0`인 경우 일괄 INSERT.
  8. **당첨자 닉네임 조회 및 DTO 반환**:
     - `winners`의 `userId`들로 `User` 테이블의 `nickname`을 조회하여 관리자 응답에 함께 제공.

### 4-2. `draw-raffle-event.response.dto.ts` [NEW]
- 봉투 패턴에 실릴 `data` 규격:
  ```typescript
  export class RaffleWinnerItemDto {
    @ApiProperty({ description: '사용자 ID (문자열)', example: '3' })
    userId!: string;

    @ApiProperty({ description: '사용자 닉네임', example: '홈런왕' })
    nickname!: string;

    @ApiProperty({ description: '상품 등급 (항상 1)', example: 1 })
    rank!: number;
  }

  export class DrawRaffleEventResponseDto {
    @ApiProperty({ description: '이벤트 ID', example: '12' })
    id!: string;

    @ApiProperty({ description: '이벤트 제목', example: '9월 KBO 굿즈 응모' })
    title!: string;

    @ApiProperty({ description: '추첨 완료 상태', example: 'DRAWN' })
    status!: 'DRAWN';

    @ApiProperty({ description: '응모 시작 시각 (ISO 8601)' })
    opensAt!: string;

    @ApiProperty({ description: '응모 마감 시각 (ISO 8601)' })
    closesAt!: string;

    @ApiProperty({ description: '추첨 난수 시드 (66자 hex)', example: '0x3a1f...' })
    randomValue!: string;

    @ApiProperty({ description: '추첨 계산식 및 알고리즘 설명' })
    formula!: string;

    @ApiProperty({ description: '추첨 확정 시각 (ISO 8601)' })
    drawnAt!: string;

    @ApiProperty({ type: RafflePrizeResponseDto, description: '상품 정보' })
    prize!: RafflePrizeResponseDto;

    @ApiProperty({ description: '고유 참여자 수', example: 45 })
    totalParticipants!: number;

    @ApiProperty({ description: '총 투입 엔트리 수', example: 120 })
    totalEntries!: number;

    @ApiProperty({ description: '실제 당첨자 수', example: 3 })
    totalWinners!: number;

    @ApiProperty({ type: [RaffleWinnerItemDto], description: '당첨자 명단' })
    winners!: RaffleWinnerItemDto[];
  }
  ```

### 4-3. `admin-raffle-events.controller.ts` [MODIFY]
- **엔드포인트**: `POST /api/v1/admin/raffle-events/:id/draw`
- **인가**: `AdminGuard` (컨트롤러 레벨 적용됨).
- **파라미터**: `@Param() params: RaffleEventIdParamDto`
  - 프로젝트 공용 DTO 규격 준수: `ParseBigIntPipe` 대신 정규식(`/^[1-9]\d*$/`) 검증이 내장된 `RaffleEventIdParamDto`를 사용해 문자열로 받고, 서비스 호출 시 `BigInt(params.id)`로 변환.
- **Swagger**:
  - `@ApiEnvelope(DrawRaffleEventResponseDto, { status: 200, description: '추첨 성공' })`
  - `@ApiErrorEnvelope(400, '이벤트 ID 형식이 올바르지 않다(VALIDATION_FAILED)')`
  - `@ApiErrorEnvelope(401, '토큰이 없거나 만료됐다')`
  - `@ApiErrorEnvelope(403, '관리자가 아니다(FORBIDDEN)')`
  - `@ApiErrorEnvelope(404, '이벤트를 찾을 수 없다(NOT_FOUND)')`
  - `@ApiErrorEnvelope(409, '마감 전이거나 이미 추첨 완료됐다(CONFLICT)')`

### 4-4. `seed.ts` [MODIFY]
- 기존 `open`, `drawn` 외에 `closed`(마감되었으나 미추첨) 이벤트 1건 추가:
  - `key: 'closed'`, `status: OPEN`, `opensAt: now - 5 * DAY`, `closesAt: now - 1 * DAY`
  - 엔트리 투입 데이터 포함
  - 로컬 개발 및 E2E 테스트에서 즉시 추첨 가능한 데이터 제공.

---

## 5. 검증 계획

### 5-1. 단위 테스트 (`raffle-draw.service.spec.ts`)
| 번호 | 시나리오 | 기대 결과 |
|---|---|---|
| 1 | 존재하지 않는 이벤트 ID로 추첨 시도 | 404 `NOT_FOUND` |
| 2 | 마감되지 않은(`now < closesAt`) 이벤트 추첨 시도 | 409 `CONFLICT` (`아직 응모가 마감되지 않았습니다.`) |
| 3 | 이미 추첨 완료된(`status === DRAWN`) 이벤트 추첨 시도 | 409 `CONFLICT` (`이미 추첨이 끝난 이벤트입니다.`) |
| 4 | 참여자 0명인 마감 이벤트 추첨 | 당첨자 0명, 정상 `DRAWN` 전이 및 감사 로그 기록 |
| 5 | 참여자 수 < 당첨 정원(`quantity`)인 이벤트 추첨 | 참여자 전원(1인 1당첨) 당첨, 정상 `DRAWN` 전이 |
| 6 | 가중치 비례 당첨 및 1인 1당첨 검증 | 동일 유저 중복 당첨 없음, 당첨 정원만큼 선발 |
| 7 | **재현성 검증**: 동일 시드와 동일 엔트리 목록으로 추첨 로직 재실행 시 | 100% 동일한 당첨자 목록과 순서가 도출됨을 검증 |

### 5-2. E2E 테스트 (`raffle-draw.e2e-spec.ts`)
| 번호 | 시나리오 | 기대 결과 |
|---|---|---|
| 1 | 비로그인 사용자의 추첨 API 호출 | 401 `UNAUTHORIZED` |
| 2 | 일반 회원(`USER` 역할)의 추첨 API 호출 | 403 `FORBIDDEN` |
| 3 | 관리자(`ADMIN` 역할)의 정상 마감 이벤트 추첨 호출 | 200 OK, `DRAWN` 전이, `raffle_winners` 레코드 생성 확인 |
| 4 | 동일 이벤트에 대한 2차 추첨 호출 | 409 `CONFLICT` |

### 5-3. 전체 정합성 검사
- `pnpm lint`
- `pnpm typecheck`

---

## 6. 하지 않을 것

1. **블록체인 스마트 컨트랙트 연동**: 응모 및 추첨 도메인은 전면 오프체인이다. 체인 트랜잭션을 발생시키지 않는다.
2. **다단 상품(1·2·3등) 지원**: 프로토타입은 단일 상품(`rank = 1`)으로 확정되어 있으므로 등급별 복수 추첨 루프를 만들지 않는다.
3. **스키마 마이그레이션**: `schema.prisma`에 이미 `randomValue`, `formula`, `drawnAt`, `RaffleWinner` 테이블이 완비되어 있으므로 스키마를 수정하지 않는다.
4. **마감 배치/스케줄러 작업**: 마감은 조회 시점 판정이며 배치 작업이 없으므로 스케줄러를 도입하지 않는다.

---

## 7. 열린 질문 및 설계 결정

1. **가중 추첨 알고리즘의 재현성 (Auditable PRNG)**:
   - 각 라운드 난수를 `crypto.createHash('sha256').update(`${seed}:${round}`).digest()`로 생성하여, 시드 하나만 DB에 남기면 누구나 동일한 엔트리 순서로 당첨 결과를 완벽히 재현할 수 있도록 설계했습니다.
2. **참여자 정렬 기준**:
   - 재현성을 위해 엔트리 집계 시 사용자 ID 정렬(`orderBy: { userId: 'asc' }`)을 적용하여 실행 환경이나 DB 조회 순서에 따른 비결정성을 배제합니다.
