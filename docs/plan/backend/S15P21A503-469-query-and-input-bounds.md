# S15P21A503-469 계획 — 무제한 조회와 미검증 입력에 상한 추가

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-469](https://ssafy.atlassian.net/browse/S15P21A503-469) |
| 제목 | [BE] 무제한 조회와 미검증 입력에 상한 추가 |
| 브랜치 | `bugfix/S15P21A503-469-query-and-input-bounds` (base `develop` = `b31f675`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) [DEV-BE] 백엔드 전수 감사 결함 수정 |
| SP · 우선순위 | 3 · Medium |
| 해소 | `DB-12` · `RAF-01` · `RAF-04` |

**완료 기준 (티켓 원문)**
> 각 조회에 take 상한이, 각 입력에 범위 검증이 붙는다. 경계값(BIGINT 초과 포함)으로 422/400 이 나오는지 테스트한다. RAF-14 의 도달 불가 방어 3곳은 감사 권고대로 손대지 않는다.

---

## 1. 왜 이 작업이 필요한가

두 부류가 섞여 있다. **입력 쪽**은 잘못된 요청이 5xx 로 나가는 문제이고, **조회 쪽**은 데이터가 쌓일수록 한 요청이 테이블 전체를 끌어오는 문제다.

### 1-1. 형식은 맞는데 컬럼에 안 들어가는 값이 드라이버까지 내려간다

이 저장소는 **정확히 이 구멍을 위해** 공용 상수를 만들어 두었다 ([`bigint-range.ts:8-20`](../../../be/src/common/bigint-range.ts#L8-L20)).

> `99999999999999999999` 는 형식이 멀쩡해서 통과하고 `BigInt` 변환도 성공하는데, 그대로 쿼리에 넣으면 **PostgreSQL `BIGINT` 범위를 벗어나 드라이버가 던지고 500 이 나간다.**

선례가 넷 있다 — `betting-events.service.ts:473` · `bets.service.ts:681` · `claims.service.ts:374` · `withdrawals.service.ts:354`. **응모 모듈만 `MAX_BIGINT` 를 한 번도 import 하지 않는다** (grep 0건, 실측).

잘못된 입력에 5xx 를 주면 [`fe/src/app/api/client.ts`](../../../fe/src/app/api/client.ts) 가 `INTERNAL_ERROR` 를 공용 문구로 바꿔 **화면이 무엇을 고쳐야 할지 알 수 없다.**

### 1-2. 상한 없는 조회가 단조 증가하는 테이블을 통째로 읽는다

`pending_event_metadata` 는 *"결합 후에도 이 줄은 남는다"* 가 설계라 **줄지 않는다.** [`listStalePending`](../../../be/src/modules/betting-events/betting-events.service.ts#L1039) 은 임계 시간을 넘긴 줄을 **전부** 읽고, 그 `metadataHash` 를 전부 `IN` 절에 넣어 두 번째 조회를 한다.

---

## 2. 조사한 것 — 함정과 대응

### 2-1. 🔴 고칠 자리는 넷이 아니라 **다섯**이다

티켓 본문은 *"장기 잔류 조회(DB-12), 응모 수량(RAF-04), 응모 단가와 경로 id 의 BIGINT 가드(RAF-01)"* 라고 적었다. 감사 원본([`RAF-raffle-events.md`](../../result/backend/raw/RAF-raffle-events.md) RAF-04)은 **`prize.quantity` 도 같은 모양**이라고 짚는다.

| # | 결함 | 위치 | 증상 |
|---|---|---|---|
| **A** | DB-12 | `betting-events.service.ts:1039` `listStalePending` | 테이블 전량 로드 + 거대 `IN` 절 |
| **B** | RAF-01 | `raffle-event-id.param.dto.ts` → 컨트롤러 **4곳** | 20자리 id → **500** |
| **C** | RAF-01 | `create-raffle-event.request.dto.ts:105` `entryPrice` | 25자리 단가 → INSERT 에서 **500** |
| **D** | RAF-04 | `create-raffle-entry.request.dto.ts:31` `quantity` | `Int`(int32) 초과 → **500** |
| **E** | RAF-04 | `create-raffle-event.request.dto.ts:44` `prize.quantity` | 같음 (**티켓 본문에 없다**) |

B 의 4곳: `GET /raffle-events/{id}` · `GET /raffle-events/{id}/result` · `POST /raffle-events/{id}/entries` · `POST /admin/raffle-events/{id}/draw`.

### 2-2. 🔴 티켓의 *"422/400"* 은 이 저장소 규약과 어긋난다 — **id 는 404 다**

완료 기준이 *"경계값(BIGINT 초과 포함)으로 422/400 이 나오는지 테스트한다"* 라고 적었다. 그런데 [`bigint-range.ts`](../../../be/src/common/bigint-range.ts) §*"쓰는 곳과 응답 코드가 서로 다른 이유"* 표가 이미 정해 두었다.

| 대상 | 응답 | 이유 |
|---|---|---|
| **경로·조회 `id`** | **404** | *"그런 줄이 존재할 수 없다"* — 조회 실패와 **결론이 같다** |
| **금액·수량 입력** | **400** | 담을 수 없는 값을 보낸 **입력 오류**다 |

선례 넷이 전부 `id → 404` 다. 감사 RAF-01 의 수정 방향도 *"`id` 4곳은 404 `NOT_FOUND` 로, `entryPrice` 는 400 `VALIDATION_FAILED` 로"* 다.

→ **규약을 따른다.** B 는 404, C·D·E 는 400. 티켓 문구는 결과 문서에서 정정 사유와 함께 기록한다.

### 2-3. 🔴 DB-12 에 `take` 만 붙이면 **기능이 조용히 망가진다**

이것이 이 티켓에서 가장 중요한 함정이다. 현재 흐름은 이렇다.

```text
① pendings = 임계 시간을 넘긴 pending 줄 전부        ← take 없음
② joined   = ①의 metadataHash 로 찾은 betting_events  ← 거대 IN 절
③ 응답     = ① 중 ②에 없는 것만 (JS 필터)
```

**필터가 ③(JS)에 있다.** ①에 `take: N` 을 붙이면 *"가장 오래된 N 건"* 을 가져오는데, `pending_event_metadata` 는 **결합 후에도 줄이 남는** 설계라 **가장 오래된 N 건은 거의 전부 이미 결합된 정상 건**이다. 그것들이 ③에서 전부 걸러져 **응답이 빈 배열이 된다.**

> 이 화면의 목적은 *"체인에 못 올라간 건이 있는가"* 를 보는 것이다. 잔류 건이 실제로 있는데 빈 목록을 보여주면 **"문제 없음" 으로 오해하게 된다** — 느린 것보다 나쁘다.

즉 **`take` 를 붙이려면 필터가 SQL 안으로 들어가야 한다.** (§6 Q1)

### 2-4. D 의 500 이 실제로 열리는 조건 — 도달 난도를 정직하게 적는다

`quantity` 는 `@IsInt() @Min(1)` 뿐이라 `3_000_000_000` 이 통과한다. 그런데 서비스 순서가 이렇다 ([`raffle-entries.service.ts:207-224`](../../../be/src/modules/raffle-events/raffle-entries.service.ts#L207-L224)).

```text
cost = entryPrice × BigInt(quantity)        ← BigInt 라 안 넘친다
updateMany where mileageBalance >= cost     ← 대부분 0건 → 422 로 안전하게 끝난다
raffleEntry.create({ quantity })            ← 여기가 Int(int32) 컬럼이다 → 500
```

**잔액 검사를 통과해야만 500 에 닿는다.** `entryPrice = 1` 이고 잔액이 30억이면 통과한다. 마일리지는 베팅액의 10% 라 시드 규모에서는 도달하기 어렵다 — 다만 **시드·테스트 환경에서는 쉽게 닿고**, 고치는 비용이 데코레이터 한 줄이다.

> 도달 난도가 낮다는 사실을 **범위를 줄이는 근거로 쓰지 않는다.** 응답 코드가 틀린 것(500 이어야 할 이유가 없다) 자체가 결함이다.

### 2-5. 손대지 않을 것 — RAF-14

감사 RAF-14 가 짚은 **도달 불가 방어 3곳**(`raffle-draw.service.ts:92-94, 96-97` · `raffle-events.service.ts:259-270, 291-293`)은 티켓이 명시적으로 제외했다. 루트 `CLAUDE.md` §2-2 *"일어날 수 없는 상황에 예외 처리를 넣지 않는다"* 와 같은 방향이라 **그대로 둔다.**

### 2-6. 인덱스는 이번 범위가 아니다

감사 DB-12 는 `@@index([createdAt])` · `@@index([metadataHash])` 도 없다고 짚지만 *"지금 당장은 `take` 만으로 충분해 보인다"* 로 끝난다. **마이그레이션은 이번에 만들지 않는다** — 상한이 붙으면 스캔량이 유계가 되고, 인덱스는 규모가 실제로 커질 때 판단할 문제다. §7 에 후속으로 남긴다.

---

## 3. 무엇을 할 것인가

### 3-1. A — `listStalePending` 을 한 쿼리로 바꾸고 상한을 건다

필터를 SQL 로 내리면 `LIMIT` 이 **결과 기준**으로 걸려 §2-3 의 함정이 사라진다.

```ts
const rows = await this.prisma.$queryRaw<StalePendingRow[]>`
  SELECT p."metadataHash", p."title", p."category",
         p."startsAt", p."createdAt", p."chainId", p."txHash"
    FROM "pending_event_metadata" p
   WHERE p."createdAt" < ${threshold}
     AND NOT EXISTS (
           SELECT 1 FROM "betting_events" b
            WHERE b."metadataHash" = p."metadataHash"
         )
   ORDER BY p."createdAt" ASC
   LIMIT ${STALE_PENDING_TAKE + 1}
`;
```

- `LIMIT + 1` 로 읽어 **잘렸는지 판별**한다 (§6 Q2).
- 두 번째 조회와 JS 필터가 사라진다 — 쿼리가 둘에서 하나로 준다.
- 정렬은 `createdAt ASC` 그대로. **오래된 잔류 건이 먼저 보여야** 하는 화면이다.

### 3-2. B — 경로 `id` 4곳에 `MAX_BIGINT` 가드 (404)

현재 변환이 **컨트롤러**에서 일어난다 (`BigInt(params.id)` ×4). 네 곳에 같은 검사를 복제하지 않도록 DTO 파일([`raffle-event-id.param.dto.ts`](../../../be/src/modules/raffle-events/dto/raffle-event-id.param.dto.ts)) 내에 공용 변환 함수를 배치한다 (새 파일을 만들지 않고 응모 ID 규약과 한곳에 응집).

```ts
/** 경로의 응모 이벤트 ID 를 컬럼이 담을 수 있는 값으로만 통과시킨다 (S15P21A503-469). */
export function toRaffleEventId(rawId: string): bigint {
  const id = BigInt(rawId);          // 형식은 DTO 의 @Matches 가 이미 걸렀다
  if (id > MAX_BIGINT) {
    throw new AppException(
      ERROR_CODES.NOT_FOUND, HttpStatus.NOT_FOUND, '이벤트를 찾을 수 없습니다.',
    );
  }
  return id;
}
```

- 메시지는 서비스들의 404 메시지(`'이벤트를 찾을 수 없습니다.'`, `raffle-events.service.ts:176·213`, `raffle-entries.service.ts:191`, `raffle-draw.service.ts:133`)와 **완전히 일치**시킨다 — 범위 초과로 인한 404 와 존재하지 않음으로 인한 404 의 응답 모양이 갈라지지 않는다.
- 컨트롤러 3곳([`raffle-events.controller.ts`](../../../be/src/modules/raffle-events/raffle-events.controller.ts), [`raffle-entries.controller.ts`](../../../be/src/modules/raffle-events/raffle-entries.controller.ts), [`admin-raffle-events.controller.ts`](../../../be/src/modules/raffle-events/admin-raffle-events.controller.ts))이 이미 `RaffleEventIdParamDto` 를 import 하고 있으므로, 같은 파일에서 `toRaffleEventId` 를 가져와 `BigInt(params.id)` 를 대체한다.

### 3-3. C — `entryPrice` 에 상한 (400)

`@Matches` 옆에 값 비교를 더한다. `class-validator` 에 `BigInt` 범위 규칙이 없다는 것은 [`bigint-range.ts:17-19`](../../../be/src/common/bigint-range.ts#L17-L19) 가 이미 적어 두었으므로, [`raffle-events.service.ts`](../../../be/src/modules/raffle-events/raffle-events.service.ts) 의 `assertConsistent` 함수에서 검증한다:

```ts
  const entryPrice = BigInt(request.entryPrice);
  if (entryPrice > MAX_BIGINT) {
    details.push({
      field: 'entryPrice',
      reasons: [`entryPrice must not exceed ${MAX_BIGINT.toString()}`],
    });
  }
```

`betting-events.service.ts:1416-1422` 의 `minBet`·`maxBet` 가드와 **완전히 동일한 모양·동일한 400 `VALIDATION_FAILED`** 에러 상세(`details`)를 반환한다.

### 3-4. D·E — 두 `quantity` 에 `@Max`

```diff
 export const MAX_ENTRY_QUANTITY = 10_000;
 export const MAX_PRIZE_QUANTITY = 10_000;
```

```diff
  @IsInt()
  @Min(1)
+ @Max(MAX_ENTRY_QUANTITY)
  quantity!: number;
```

Swagger `@ApiProperty` 에도 `maximum: 10000` 을 명시한다.

### 3-5. 테스트

| 파일 | 추가할 것 |
|---|---|
| [`be/src/modules/betting-events/betting-events.service.spec.ts`](../../../be/src/modules/betting-events/betting-events.service.spec.ts) | 단위 — `$queryRaw` 모킹 및 `truncated: boolean` 반환 검증 (기존 `findMany` 모킹 수정 필수) |
| `be/test/raffle-entry.e2e-spec.ts` | 20자리 `{id}` → **404** · `quantity` 상한(10,001) 초과 → **400** |
| `be/test/raffle-event-list.e2e-spec.ts` 또는 `raffle-result.e2e-spec.ts` | `GET /{id}` · `GET /{id}/result` 20자리 → **404** |
| `be/test/admin-raffle-event-create.e2e-spec.ts` | 25자리 `entryPrice` → **400** · `prize.quantity` 초과(10,001) → **400** |
| `be/test/raffle-draw.e2e-spec.ts` | `POST /admin/.../draw` 20자리 → **404** |
| `be/test/admin-betting-events-list.e2e-spec.ts` | 상한(200건)을 넘는 잔류 건 생성 시 `truncated: true` 및 상위 200건만 반환되는지 확인 |

**경계는 포함까지 본다** — `MAX_BIGINT` 자체는 통과하고 `+1` 부터 막히는지, `MAX_ENTRY_QUANTITY`(10,000) 자체는 통과하고 10,001 부터 막히는지 확인한다.

### 3-6. 재현 → 수정 → 변이

1. **재현** — 가드 없이 위 테스트를 먼저 돌려 **500 이 나오는 것**을 확인한다. 실패 메시지를 결과 문서에 그대로 적는다.
2. **수정** → 통과.
3. **변이 A** — `> MAX_BIGINT` → `>= MAX_BIGINT` 로 바꾼다. *"경계 자체는 통과한다"* 단정이 깨져야 한다.
4. **변이 B** — DB-12 의 `NOT EXISTS` 를 지운다. §3-5 마지막 줄(잘려도 잔류 건이 보인다)이 깨져야 한다.

> 변이가 **0건**을 잡으면 그 테스트는 아무것도 검증하지 못한 것이다. 479·460·475 에서 반복해 확인한 함정이라 이번에도 실제로 돌린다.

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 재현 | 가드 없이 e2e 실행 → **500** 확인 |
| 2 | 수정 | 404 / 400 으로 바뀌는지 |
| 3 | 변이 A·B | 실패 건수를 **센다.** 0건이면 테스트를 고친다 |
| 4 | 무회귀 | `pnpm test` (루트) 1회 |
| 5 | 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` 각 1회 |

---

## 5. 하지 않을 것

- **RAF-14 의 도달 불가 방어 3곳**을 손대지 않는다 (§2-5, 티켓 명시).
- **마이그레이션을 만들지 않는다** — 인덱스는 후속 (§2-6).
- **`raffle_entries` 의 다른 감사 항목**(DB-10 인덱스, RAF-05 경쟁 구간 등)을 함께 고치지 않는다. 별개 결함이다.
- **응답 스키마의 기존 필드를 바꾸지 않는다.** Q2 가 승인되면 `truncated` **한 칸만 추가**한다.
- **`@Matches` 정규식을 바꾸지 않는다** — 형식 검사는 이미 맞고, 자릿수로는 범위를 정확히 막을 수 없다(`bigint-range.ts` §"자릿수로는 정확히 막을 수 없다").

---

## 6. 결정 사항 (열린 질문 검토 결과)

### Q1. DB-12 를 어떻게 유계로 만들까
- **결정: 안 A 확정 (`$queryRaw` 로 `NOT EXISTS` + `LIMIT`).**
  - 기존의 2단계 조회(Prisma findMany + JS filter)에 `take`를 걸면 오래된 결합 완료 행만 조회되어 빈 배열이 반환되는 치명적 함정(§2-3)이 발생한다.
  - `$queryRaw` 단일 쿼리로 결합되지 않은 잔류 건만 SQL 레벨에서 필터링하고 `LIMIT`을 걸어, 스캔량을 유계로 제한하면서도 기능 정합성을 완벽히 보장한다.

### Q2. 잘렸다는 사실을 응답에 실을까
- **결정: 실는다 (`truncated: boolean` 추가, 상한 `STALE_PENDING_TAKE = 200`).**
  - `LIMIT 201` 로 쿼리하여 결과 길이가 201건이면 `truncated = true` 로 마킹하고 상위 200건만 슬라이스해 반환한다.
  - 관리자 진단 화면의 목적("문제가 있는가")에 부합하도록 정보 유실을 숨기지 않는다. 기존 필드를 해치지 않는 추가 필드이므로 호환성이 유지된다.

### Q3. `quantity` 두 곳의 상한을 얼마로 할까
- **결정: 도메인 상한 `10_000` 확정 (`MAX_ENTRY_QUANTITY = 10_000`, `MAX_PRIZE_QUANTITY = 10_000`).**
  - 1회 엔트리 투입 1만 장, 당첨 인원 1만 명은 프로토타입 및 실제 서비스 관점에서 충분히 넉넉한 도메인 상한이다.
  - PostgreSQL `Int`(int32) 한도(21억)를 그대로 Swagger에 노출하는 것은 비현실적이므로, 명확한 도메인 상한 10,000을 데코레이터와 문서에 못박는다.

---

## 7. 변경 대상 파일

| 구분 | 파일 | 변경 내용 |
|---|---|---|
| `MODIFY` | `be/src/modules/betting-events/betting-events.service.ts` | `listStalePending` 을 `NOT EXISTS` + `LIMIT 201` 단일 raw SQL 로 전환 및 `truncated` 반환 |
| `MODIFY` | `be/src/modules/betting-events/betting-events.service.spec.ts` | `$queryRaw` 모킹 및 `truncated` 필드 단위 테스트 업데이트 |
| `MODIFY` | `be/src/modules/betting-events/dto/stale-pending-events.response.dto.ts` | `truncated: boolean` 필드 및 Swagger 추가 |
| `MODIFY` | `be/src/modules/betting-events/admin-betting-events.controller.ts` | Swagger 설명에 상한(200건) 및 잘림 알림 명시 |
| `MODIFY` | `be/src/modules/raffle-events/dto/raffle-event-id.param.dto.ts` | `toRaffleEventId` 변환 함수 추가 (`> MAX_BIGINT` 시 404 NOT_FOUND) |
| `MODIFY` | `be/src/modules/raffle-events/raffle-events.controller.ts` | `BigInt(params.id)` → `toRaffleEventId(params.id)` 적용 (2곳) |
| `MODIFY` | `be/src/modules/raffle-events/raffle-entries.controller.ts` | `BigInt(params.id)` → `toRaffleEventId(params.id)` 적용 (1곳) |
| `MODIFY` | `be/src/modules/raffle-events/admin-raffle-events.controller.ts` | `BigInt(params.id)` → `toRaffleEventId(params.id)` 적용 (1곳) |
| `MODIFY` | `be/src/modules/raffle-events/raffle-events.service.ts` | `assertConsistent` 에 `entryPrice <= MAX_BIGINT` 가드 추가 (400 VALIDATION_FAILED) |
| `MODIFY` | `be/src/modules/raffle-events/dto/create-raffle-entry.request.dto.ts` | `quantity` 에 `@Max(MAX_ENTRY_QUANTITY)` 추가 (상한 10,000) |
| `MODIFY` | `be/src/modules/raffle-events/dto/create-raffle-event.request.dto.ts` | `prize.quantity` 에 `@Max(MAX_PRIZE_QUANTITY)` 추가 (상한 10,000) |
| `MODIFY` | `be/test/raffle-entry.e2e-spec.ts` | 20자리 id 404 및 10,001 수량 400 e2e 테스트 |
| `MODIFY` | `be/test/raffle-event-list.e2e-spec.ts` | 20자리 id 404 e2e 테스트 |
| `MODIFY` | `be/test/raffle-result.e2e-spec.ts` | 20자리 id 404 e2e 테스트 |
| `MODIFY` | `be/test/admin-raffle-event-create.e2e-spec.ts` | 25자리 `entryPrice` 400 및 10,001 `prize.quantity` 400 e2e 테스트 |
| `MODIFY` | `be/test/raffle-draw.e2e-spec.ts` | 20자리 id 404 e2e 테스트 |
| `MODIFY` | `be/test/admin-betting-events-list.e2e-spec.ts` | 200건 상한 및 `truncated` e2e 테스트 |
| `MODIFY` | `docs/plan/backend/S15P21A503-469-query-and-input-bounds.md` | 이 계획 문서 |
| `NEW` | `docs/result/backend/S15P21A503-469-query-and-input-bounds.md` | 결과 문서 (구현 완료 후 작성) |

**후속으로 남길 것** — DB-12 의 인덱스(`pending_event_metadata.createdAt`, `betting_events.metadataHash`). 마이그레이션이 필요하고, 규모가 실제로 커질 때 판단한다.

---

## 8. 커밋 계획

| 항목 | 내용 |
|---|---|
| 브랜치 | `bugfix/S15P21A503-469-query-and-input-bounds` |
| 커밋 메시지 | `fix: [S15P21A503-469] 무제한 조회와 미검증 입력에 상한 추가` |

`git add` 대상 파일 목록:
```bash
git add be/src/modules/betting-events/betting-events.service.ts
git add be/src/modules/betting-events/betting-events.service.spec.ts
git add be/src/modules/betting-events/dto/stale-pending-events.response.dto.ts
git add be/src/modules/betting-events/admin-betting-events.controller.ts
git add be/src/modules/raffle-events/dto/raffle-event-id.param.dto.ts
git add be/src/modules/raffle-events/raffle-events.controller.ts
git add be/src/modules/raffle-events/raffle-entries.controller.ts
git add be/src/modules/raffle-events/admin-raffle-events.controller.ts
git add be/src/modules/raffle-events/raffle-events.service.ts
git add be/src/modules/raffle-events/dto/create-raffle-entry.request.dto.ts
git add be/src/modules/raffle-events/dto/create-raffle-event.request.dto.ts
git add be/test/raffle-entry.e2e-spec.ts
git add be/test/raffle-event-list.e2e-spec.ts
git add be/test/raffle-result.e2e-spec.ts
git add be/test/admin-raffle-event-create.e2e-spec.ts
git add be/test/raffle-draw.e2e-spec.ts
git add be/test/admin-betting-events-list.e2e-spec.ts
git add docs/plan/backend/S15P21A503-469-query-and-input-bounds.md
git add docs/result/backend/S15P21A503-469-query-and-input-bounds.md
```
