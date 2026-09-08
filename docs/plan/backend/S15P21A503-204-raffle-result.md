# [S15P21A503-204] 추첨 결과 조회 API 구현 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-204](https://ssafy.atlassian.net/browse/S15P21A503-204) — `[BE] 추첨 결과 조회 API 구현` |
| **상위 에픽** | [S15P21A503-103](https://ssafy.atlassian.net/browse/S15P21A503-103) `[DEV] 2.5 사용자가 추첨 결과를 확인한다.` |
| **구현 스토리** | `implements` [S15P21A503-148](https://ssafy.atlassian.net/browse/S15P21A503-148) `Slice 2.5.1 추첨 결과를 확인한다` |
| **선행 / 후속** | `is blocked by` [S15P21A503-203](https://ssafy.atlassian.net/browse/S15P21A503-203) (추첨 완료, 머지됨) |
| **브랜치** | `feature/S15P21A503-204-raffle-result` |
| **담당자** | 이예준 |

---

## 1. 왜 이 작업이 필요한가 (배경)

- **추첨 결과의 투명한 공개**: 앞선 티켓(`-203`)에서 관리자가 마감된 응모 이벤트에 대해 가중 추첨을 실행하여 당첨자를 선발하고 감사 로그(`randomValue`, `formula`, `drawnAt`)를 DB에 확정했다. 이제 일반 사용자가 종료된 이벤트의 추첨 결과를 조회할 수 있는 엔드포인트가 필요하다.
- **당첨자 명단 및 개인 당첨 여부 확인**:
  - 누구나 공정하게 선발된 당첨자의 닉네임 목록과 감사 로그를 확인하여 오프체인 추첨의 신뢰성을 검증할 수 있어야 한다.
  - 동시에, 로그인한 사용자는 본인이 해당 이벤트에 참여했는지(`isEntered`), 몇 장을 투입했는지(`myEntries`), 실제로 당첨되었는지(`isWinner`)를 명확하게 알 수 있어야 한다.
- **정보 보호 및 부정 노출 차단**:
  - 당첨자의 `userId`, 지갑 주소, 전화번호 등 민감정보는 공개하지 않고 **닉네임**만 공개한다.
  - 낙첨자나 미참여자에게는 불필요한 당첨 확정 상세(상품 수령 등)를 노출하지 않는다.
  - 추첨이 아직 끝나지 않은 이벤트(`OPEN` 또는 마감 전/추첨 전)에 대해서는 결과를 제공하지 않고 명확한 에러(409 CONFLICT)를 반환해야 한다.

---

## 2. 현재 상태 (지금 무엇이 있고 무엇이 없는가)

### 있는 것
1. **추첨 완료 데이터 및 스키마**:
   - `RaffleEvent`: `status` (`DRAWN`), `randomValue`, `formula`, `drawnAt`.
   - `RaffleWinner`: `raffleEventId`, `userId`, `rank` (1인 1당첨).
   - `User`: `nickname`.
   - `seed.ts`: `drawn` 이벤트 1건이 이미 시딩되어 있어 즉시 조회 테스트 가능.
2. **기존 컨트롤러 및 서비스**:
   - `RaffleEventsController`: `@OptionalAuth()`를 사용한 공개 조회 컨트롤러 (`GET /raffle-events`, `GET /raffle-events/:id`).
   - `RaffleEventsService`: 비로그인/로그인 사용자 분기 처리 및 엔트리 집계 기능 보유.

### 없는 것
1. **결과 조회 엔드포인트**: `GET /api/v1/raffle-events/:id/result` 부재.
2. **결과 조회 비즈니스 로직**:
   - 추첨 전 상태(`status !== 'DRAWN'`) 차단 검증.
   - 당첨자 명단(닉네임, 등급) 조회.
   - 조회자 본인의 투입 내역 및 당첨 여부 판정 로직.
3. **응답 DTO**: 공개 당첨자 목록과 개인 당첨 결과를 담을 DTO 부재.
4. **테스트**: 결과 조회 단위 테스트 및 E2E 테스트 부재.

---

## 3. 완료 기준과 핵심 불변식

Jira 티켓 `S15P21A503-204`의 명시적 완료 기준:

1. **추첨 전에는 결과를 제공하지 않는다**:
   - 이벤트의 저장된 `status !== 'DRAWN'`인 경우 409 `CONFLICT` (`아직 추첨이 진행되지 않은 이벤트입니다.`)를 반환한다.
   - 존재하지 않는 이벤트 ID인 경우 404 `NOT_FOUND` (`이벤트를 찾을 수 없습니다.`)를 반환한다.
2. **당첨자는 닉네임으로 공개한다**:
   - 공개 당첨자 목록(`winners`)에는 민감한 식별자(`userId`, 지갑 주소 등)를 제외하고 상품 등급(`rank = 1`)과 `nickname`만 제공한다.
3. **낙첨자와 미참여자에게는 당첨 확정 정보를 노출하지 않는다**:
   - 조회자 개인 결과(`myResult`):
     - **비로그인 사용자**: `myResult = null`
     - **미참여 사용자**: `isEntered: false, myEntries: 0, isWinner: false, rank: null`
     - **낙첨 사용자**: `isEntered: true, myEntries: N, isWinner: false, rank: null`
     - **당첨 사용자**: `isEntered: true, myEntries: N, isWinner: true, rank: 1`
4. **감사 로그 제공**:
   - 추첨 일시(`drawnAt`), 난수 시드(`randomValue`), 계산식(`formula`)을 제공하여 사후 재현 검증이 가능하도록 한다.
5. **인가**:
   - `@OptionalAuth()`: 비로그인 사용자도 결과 조회 가능 (토큰 위조/만료 시 401 `UNAUTHORIZED`).

---

## 4. 무엇을 할 것인가 (파일 단위)

```
be/
├── src/modules/raffle-events/
│   ├── raffle-events.controller.ts          [MODIFY] GET :id/result 엔드포인트 추가
│   ├── raffle-events.service.ts             [MODIFY] getEventResult() 메서드 구현
│   ├── raffle-events.service.spec.ts        [MODIFY] getEventResult 단위 테스트 추가
│   └── dto/
│       └── raffle-event-result.response.dto.ts [NEW] 추첨 결과 응답 DTO 정의
└── test/
    └── raffle-result.e2e-spec.ts            [NEW]    결과 조회 E2E 테스트 (비로그인, 당첨, 낙첨, 미참여, 미추첨)
```

### 4-1. `raffle-event-result.response.dto.ts` [NEW]
- **DTO 설계**:
  ```typescript
  export class RaffleWinnerPublicDto {
    @ApiProperty({ description: '상품 등급 (프로토타입은 1)', example: 1 })
    rank!: number;

    @ApiProperty({ description: '당첨자 닉네임', example: '잠실홈런왕' })
    nickname!: string;
  }

  /**
   * 당첨자에게만 노출되는 당첨 확정 상품 정보.
   * 낙첨자 및 미참여자에게는 null 로 숨긴다.
   */
  export class MyRafflePrizeDto {
    @ApiProperty({ description: '당첨 등급', example: 1 })
    rank!: number;

    @ApiProperty({ description: '당첨 상품명', example: '잠실 야구장 시즌권' })
    name!: string;
  }

  export class MyRaffleResultDto {
    @ApiProperty({ description: '응모 참여 여부', example: true })
    isEntered!: boolean;

    @ApiProperty({ description: '내가 투입한 총 엔트리 수', example: 5 })
    myEntries!: number;

    @ApiProperty({ description: '당첨 여부', example: true })
    isWinner!: boolean;

    @ApiProperty({
      type: MyRafflePrizeDto,
      nullable: true,
      description:
        '당첨 확정 정보. 당첨자에게만 제공되며, 낙첨자 및 미참여자에게는 null 이다.',
    })
    prize!: MyRafflePrizeDto | null;
  }

  export class RaffleEventResultResponseDto {
    @ApiProperty({ description: '이벤트 ID', example: '12' })
    id!: string;

    @ApiProperty({ description: '이벤트 제목', example: '8월 잠실 시즌권 응모' })
    title!: string;

    @ApiProperty({ description: '이벤트 상태 (`DRAWN`)', example: 'DRAWN' })
    status!: 'DRAWN';

    @ApiProperty({ description: '응모 시작 시각 (ISO 8601)' })
    opensAt!: string;

    @ApiProperty({ description: '응모 마감 시각 (ISO 8601)' })
    closesAt!: string;

    @ApiProperty({ description: '추첨 확정 일시 (ISO 8601)' })
    drawnAt!: string;

    @ApiProperty({ description: '추첨 난수 시드 (66자 hex)' })
    randomValue!: string;

    @ApiProperty({ description: '추첨 계산식' })
    formula!: string;

    @ApiProperty({ type: RafflePrizeResponseDto, description: '전체 상품 정보' })
    prize!: RafflePrizeResponseDto;

    @ApiProperty({ description: '총 투입 엔트리 수', example: 45 })
    totalEntries!: number;

    @ApiProperty({ description: '총 당첨자 수', example: 2 })
    totalWinners!: number;

    @ApiProperty({
      type: [RaffleWinnerPublicDto],
      description: '당첨자 명단 (닉네임만 공개, 식별자 비공개)',
    })
    winners!: RaffleWinnerPublicDto[];

    @ApiProperty({
      type: MyRaffleResultDto,
      nullable: true,
      description: '조회자의 당첨 결과. 로그인 시 제공, 비로그인 시 null',
    })
    myResult!: MyRaffleResultDto | null;
  }
  ```

### 4-2. `raffle-events.service.ts` [MODIFY]
- 메서드: `getEventResult(user: AuthenticatedUser | null, id: bigint): Promise<RaffleEventResultResponseDto>`
- 로직 흐름:
  1. **이벤트 단건 조회**:
     - `id = id`, include `prizes`. 없으면 404 `NOT_FOUND` (`이벤트를 찾을 수 없습니다.`).
  2. **추첨 완료 상태 검증**:
     - `event.status !== DRAWN`이면 409 `CONFLICT` (`아직 추첨이 진행되지 않은 이벤트입니다.`).
       (시각과 무관하게 실제 추첨 트랜잭션이 완료되어 `DRAWN` 상태여야만 결과를 제공)
  3. **병렬 데이터 조회 (`Promise.all`)**:
     - 당첨자 명단: `raffleWinner.findMany({ where: { raffleEventId: id }, include: { user: { select: { nickname: true } } }, orderBy: { id: 'asc' } })`
     - 총 엔트리 수: `raffleEntry.aggregate({ where: { raffleEventId: id }, _sum: { quantity: true } })`
     - 내 투입 엔트리: `user ? raffleEntry.aggregate({ where: { raffleEventId: id, userId: BigInt(user.userId) }, _sum: { quantity: true } }) : null`
     - 내 당첨 정보: `user ? raffleWinner.findUnique({ where: { raffleEventId_userId: { raffleEventId: id, userId: BigInt(user.userId) } } }) : null`
  4. **내 결과(`myResult`) 조립**:
     - `user === null`: `myResult = null`
     - `user !== null`:
       - `myEntries = myEntryAggregate?._sum.quantity ?? 0`
       - `isEntered = myEntries > 0`
       - `isWinner = myWinner !== null`
       - `prize = isWinner ? { rank: myWinner.rank, name: event.prizes[0].name } : null`
       - `myResult = { isEntered, myEntries, isWinner, prize }`
  5. **DTO 조립 및 반환**.

### 4-3. `raffle-events.controller.ts` [MODIFY]
- 엔드포인트: `GET :id/result`
- 파라미터: `@MaybeCurrentUser() user: AuthenticatedUser | null`, `@Param() params: RaffleEventIdParamDto`
- Swagger 데코레이터:
  - `@ApiEnvelope(RaffleEventResultResponseDto, { description: '추첨 결과 조회 성공' })`
  - `@ApiErrorEnvelope(400, '이벤트 ID 형식 오류(VALIDATION_FAILED) — 앞자리 0 없는 양의 정수')`
  - `@ApiErrorEnvelope(401, '토큰 만료 또는 위조')`
  - `@ApiErrorEnvelope(404, '이벤트를 찾을 수 없다(NOT_FOUND)')`
  - `@ApiErrorEnvelope(409, '아직 추첨이 진행되지 않았다(CONFLICT)')`

---

## 5. 검증 계획

### 5-1. 단위 테스트 (`raffle-events.service.spec.ts`)
| 번호 | 시나리오 | 기대 결과 |
|---|---|---|
| 1 | 존재하지 않는 이벤트 ID 조회 | 404 `NOT_FOUND` |
| 2 | 추첨 전인 이벤트(`OPEN` 등) 조회 | 409 `CONFLICT` (`아직 추첨이 진행되지 않은 이벤트입니다.`) |
| 3 | 비로그인 사용자의 결과 조회 | 200 OK, `myResult: null`, 당첨자 닉네임 명단 정상 반환 |
| 4 | 미참여 로그인 사용자의 결과 조회 | 200 OK, `myResult: { isEntered: false, myEntries: 0, isWinner: false, rank: null }` |
| 5 | 낙첨자 로그인 사용자의 결과 조회 | 200 OK, `myResult: { isEntered: true, myEntries: 5, isWinner: false, rank: null }` |
| 6 | 당첨자 로그인 사용자의 결과 조회 | 200 OK, `myResult: { isEntered: true, myEntries: 10, isWinner: true, rank: 1 }` |

### 5-2. E2E 테스트 (`raffle-result.e2e-spec.ts`)
| 번호 | 시나리오 | 기대 결과 |
|---|---|---|
| 1 | 마감 전 이벤트 결과 조회 시도 | 409 `CONFLICT` |
| 2 | 비로그인 사용자의 추첨 완료 이벤트 결과 조회 | 200 OK, `myResult === null` |
| 3 | 당첨자 토큰으로 결과 조회 | 200 OK, `myResult.isWinner === true`, `myResult.rank === 1` |
| 4 | 낙첨자 토큰으로 결과 조회 | 200 OK, `myResult.isWinner === false`, `myResult.rank === null` |
| 5 | 미참여자 토큰으로 결과 조회 | 200 OK, `myResult.isEntered === false`, `myResult.isWinner === false` |

### 5-3. 전체 정합성 검사
- `pnpm lint`
- `pnpm typecheck`

---

## 6. 하지 않을 것

1. **당첨자 민감정보 노출**: 당첨자의 `userId`, `walletAddress` 등은 외부에 노출하지 않고 닉네임만 제공한다.
2. **상품 수령/배송지 입력 API**: 프로토타입 범위 밖(Slice 2.5 범위는 결과 조회까지)이므로 배송지 등록 등은 구현하지 않는다.
3. **추첨 전 상태에서 빈 당첨자 반환**: 추첨 전에는 결과를 제공하지 않는다는 완료 기준에 따라 200 빈 배열이 아닌 409 `CONFLICT`로 거절한다.

---

## 7. 열린 질문 및 설계 결정

1. **비로그인 조회 허용 여부**:
   - 당첨자 명단은 공개 정보이므로 비로그인 사용자에게도 조회를 허용하며, 개인화 필드인 `myResult`만 `null`로 내려주는 방식을 채택했습니다 (`RaffleEventsController`의 기존 패턴과 일치).
2. **낙첨자와 미참여자의 구분**:
   - `isEntered` 필드를 통해 참여했으나 떨어진 사람(`isEntered: true, isWinner: false`)과 아예 참여하지 않은 사람(`isEntered: false, isWinner: false`)을 프론트엔드가 자연스럽게 구분하여 다른 UI 문구를 보여줄 수 있도록 설계했습니다.
