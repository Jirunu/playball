# S15P21A503-823 결과 · 공개 베팅 이벤트 응답에 승리 선택지 번호 추가

| | |
|---|---|
| 티켓 | [S15P21A503-823](https://ssafy.atlassian.net/browse/S15P21A503-823) |
| 브랜치 | `feature/S15P21A503-823-winning-option-dto` (`origin/develop` `9161be14` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-823-winning-option-dto.md`](../../plan/backend/S15P21A503-823-winning-option-dto.md) |
| 결과 | 공개 목록·상세 응답에 `winningOptionIndex` 를 실었다. **무승부 `255` 는 번역하지 않고 그대로 나간다.** DB·마이그레이션·인덱서는 건드리지 않았다 |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 세 값

처음 보는 사람이 가장 헷갈리는 자리부터 잡는다. 이름이 비슷한 값이 셋 있다.

| 이름 | 무엇 | 어디 |
|---|---|---|
| `optionIndex` | 선택지 **번호**. 0 부터. 이벤트마다 2개(원정=0, 홈=1)가 보통이다 | `betting_options` · 응답의 `options[]` |
| `winningOptionIndex` (**이 티켓**) | 체인이 **확정한 결과**. "몇 번이 이겼나" | `betting_events` 컬럼 → 이번에 공개 응답에 실었다 |
| `pendingFinalization.winningOptionIndex` | 관리자가 **방금 보낸 요청이 지목한 번호**. 아직 체인에 안 박혔다 | `event_finalization_requests` → 관리자 목록 응답 |

**뒤의 둘은 다른 값이다.** 요청이 체인에서 되돌려지면 앞의 것(`pendingFinalization`)만
값을 갖고 뒤의 것은 계속 `null` 이다. 이름이 같아 합치고 싶어지는 자리라 DTO 설명에
경고를 적어 두었다.

### 🔴 `255` 라는 예약 번호

무승부(= 양쪽 다 틀린 정산)는 **선택지 번호 `255`** 로 표현한다
(`packages/shared/src/settlement.ts` 의 `NO_WINNER_OPTION_INDEX`). 온체인 `optionCount`
가 `uint8` 이라 성립하는 베팅 번호는 최대 254 이고, **255 인 베팅은 어떤 이벤트에서도
존재할 수 없어** 승자 측 풀이 반드시 0 이 된다. 자세한 이유는 그 파일 주석과 ADR-0012 다.

그래서 응답에 값이 세 종류로 나온다.

```text
null   아직 결과가 없다        정산 전(OPEN·CLOSED) 또는 취소(CANCELLED)
0 · 1  그 번호가 이겼다
255    결과가 나왔고 아무도 못 맞혔다   ← 무승부. options[] 에 없는 번호다
```

## 1. 구조 — 무엇이 어디에 생겼나

바뀐 파일은 **4개, 전부 `be/` 안**이다. 스키마·마이그레이션·인덱서·FE 는 건드리지 않았다.

```text
be/src/modules/betting-events/
├── betting-events.service.ts                       ← 조회(select) 2곳 + 조립 2곳
│   ├── EVENT_CARD_SELECT                    :173     목록이 읽을 컬럼에 추가
│   ├── getEvent() 의 findUnique select      :1034    상세가 읽을 컬럼에 추가
│   ├── getEvent() 반환                      :1105    상세 응답에 실음
│   ├── toItem() 행 타입                     :1429
│   ├── toItem() 반환                        :1482    목록 응답에 실음 (🔴 주석이 여기 있다)
│   └── toAdminItem() 행 타입                :1543
├── dto/betting-events-page.response.dto.ts  :141    BettingEventItemDto.winningOptionIndex
├── dto/betting-event-detail.response.dto.ts :323    BettingEventDetailDto.winningOptionIndex
└── betting-events.service.spec.ts                   픽스처 + 단위 테스트 10개
```

### 1-1. 값이 흐르는 길

```text
온체인 EventSettled 로그
   │  (번역 없음)
   ▼
be/src/indexer/handlers/settle.ts:104   betting_events.winningOptionIndex 에 저장
   │  (번역 없음)
   ▼
EVENT_CARD_SELECT :173  ·  getEvent select :1034      ← 이번에 추가. 빠지면 값이 안 온다
   │  (번역 없음)  ← 🔴 이 티켓이 지킨 지점
   ▼
toItem :1482  ·  getEvent :1105                        ← 이번에 추가
   ▼
GET /api/v1/betting-events        (목록 · 비로그인 가능)
GET /api/v1/betting-events/{id}   (상세 · 비로그인 가능)
GET /api/v1/admin/betting-events  (관리자 목록 — 자동으로 같이 받는다, §2-5)
```

**화살표 어디에도 변환이 없다.** 그것이 이 티켓의 요구사항이었다.

### 1-2. 하지 않은 것

| | 이유 |
|---|---|
| 마이그레이션 | 컬럼(`schema.prisma:371` `winningOptionIndex Int?`)이 이미 있다 |
| 인덱서 수정 | 값을 쓰는 쪽은 정본이고 이미 옳다 |
| `winningOptionLabel` 같은 파생 칸 | 요청받지 않았다. 255 에는 대응하는 라벨 행이 아예 없어 서버가 문구를 지어내야 한다 — FE 의 몫이다 |
| `fe/` | 표시는 [S15P21A503-824](https://ssafy.atlassian.net/browse/S15P21A503-824) 다 |

## 2. 코드 — 파일별로 무엇을 왜

### 2-1. `betting-events.service.ts` — select 두 곳

목록·상세가 **둘 다 select 를 명시하는 코드**라 컬럼을 거기 적지 않으면 Prisma 가 아예
읽지 않는다. 그러면 `row.winningOptionIndex` 가 `undefined` 가 되고 **JSON 직렬화가 그
칸을 통째로 버린다** — 타입 검사는 초록인데 응답에만 없는, 찾기 어려운 실패다. 그래서
두 곳 모두 `status: true` 바로 뒤에 넣고 그 이유를 주석으로 남겼다.

```ts
// :170  EVENT_CARD_SELECT
  status: true,
  // 정산 결과 (S15P21A503-823). **select 에서 빠지면 응답에서 칸이 통째로 사라진다** —
  // Prisma 가 컬럼을 읽지 않아 `undefined` 가 되고 JSON 직렬화가 그것을 버린다.
  winningOptionIndex: true,
```

목록의 `EVENT_CARD_SELECT` 는 **세 조회(최신순 · 참여 가능 · 나머지)가 공유**하므로 한
곳만 고치면 세 경로가 모두 같은 칸을 읽는다. 상세는 `getEvent` 안의 인라인 select 라
따로 넣었고, 주석에 *"목록과 같은 칸"* 임을 적어 한쪽만 고쳐지는 것을 막았다.

### 2-2. 🔴 `toItem` (`:1482`) — 번역 금지 주석이 있는 자리

응답을 조립하는 두 지점 중 **주 설명은 여기 하나**에 두고 상세(`:1105`)에서는 그것을
가리킨다. 같은 문단을 두 벌 두면 한쪽만 고쳐질 자리가 생긴다.

```ts
status: deriveStatus(row.status, row.closesAt, closingThreshold),
// 저장된 값을 **그대로** 옮긴다 (S15P21A503-823).
//
// 🔴 **무승부 255 를 `null` 로 바꾸지 않는다.** `betting_options` 에 없는 번호라
// 이상해 보이지만 예약 번호(`NO_WINNER_OPTION_INDEX`)이고, 그것이 "적중자 없음" 을
// 뜻하는 정상값이다. 번역하면 *"아직 정산 전"*(`null`)과 구분이 사라진다.
//
// `packages/shared/src/settlement.ts` 가 세운 원칙이 **"끝에서 끝까지 같은 값이다 ·
// 번역 지점이 없다"** 다 — 관리자가 보낸 값, 온체인 로그, 인덱서가 쓴 DB 값
// (`be/src/indexer/handlers/settle.ts:94`), 그리고 이 응답이 전부 같은 숫자여야
// 어디서 갈라졌는지 추적할 수 있다. 여기에 변환을 하나 끼우면 그 사슬이 끊긴다.
//
// 255 를 화면에서 어떻게 보여줄지는 프론트가 정한다 (S15P21A503-824).
winningOptionIndex: row.winningOptionIndex,
```

**티켓이 명시적으로 요구한 주석이다.** DTO 설명만으로 부족한 이유는, 번역을 끼워 넣는
사람은 서비스 코드를 보고 있지 Swagger 문구를 보고 있지 않기 때문이다.

### 2-3. 행 타입 — `toItem`(`:1429`)·`toAdminItem`(`:1543`) 둘 다

`toAdminItem` 은 받은 `row` 를 그대로 `toItem` 에 넘긴다. 둘 다 구조적 타입이라 한쪽만
넓히면 컴파일이 막힌다. 짧은 JSDoc 한 줄(`정산 전·취소면 null, 무승부면 255`)을 붙였다.

### 2-4. DTO 두 곳 — 주변 관례를 그대로 따랐다

이 파일들의 nullable 필드 관례는 **① 긴 설명 문자열 ② `type: Number` 명시 ③
`nullable: true` ④ `example`** 이다 (`game` · `myBetPlaced` · `oddsBlockNumber` ·
`stadium` 이 전부 그렇다). `type` 을 명시하는 이유는 `number | null` 유니온에서
`@nestjs/swagger` 의 리플렉션이 타입을 잃기 때문이다.

설명에 담은 것 — **이것이 완료 기준 3번의 절반이다.**

1. `null` = 정산 전 · 취소. 값이 있으면 `status` 는 `SETTLED`
2. 🔴 `255` 는 무승부이고 **서버가 번역하지 않는다.** 화면은 `null` 과 `255` 를 다르게
   다뤄야 한다
3. 관리자 목록의 `pendingFinalization.winningOptionIndex` 와 **다른 값**이다 (§0)

상세 쪽에는 한 줄을 더 넣었다 — 무승부면 `myBet` 은 어느 선택지든 미적중이고, 실제
수령액·수령 상태는 `GET /users/{userId}/claims` 가 낸다는 것.

### 2-5. 관리자 목록도 자동으로 이 칸을 받는다 — 그대로 두었다

`AdminBettingEventItemDto extends BettingEventItemDto` 이고 `toAdminItem` 이 `toItem`
결과를 스프레드하므로 막으려면 **지우는 코드를 따로 써야 한다.** 공개 정보라 해롭지
않고, 관리자 화면은 오히려 확정 결과를 봐야 한다. 809 가 `commentCount` 에서 내린 것과
같은 판단이다. 이름이 겹치는 `pendingFinalization.winningOptionIndex` 는 한 층 아래라
충돌하지 않는다 — 회귀 테스트를 하나 넣었다.

### 2-6. 스펙 — 픽스처를 **먼저** 넓혔다

`EventRow` 타입과 `eventRow()` 픽스처에 `winningOptionIndex: number | null` / 기본
`null` 을 더했다. 기본값이 "정산 전" 이라 **기존 스펙 전부가 손대지 않고 통과한다.**

새 테스트 10개(목록 6 · 상세 4).

| # | 케이스 | 기대 |
|---|---|---|
| 1·7 | 정산 전(`OPEN`) | `null` |
| 2·8 | `SETTLED`, 승자 1번 | `1` |
| 3·9 | 🔴 `SETTLED`, 무승부 | **`NO_WINNER_OPTION_INDEX`** (`null` 아님) |
| 4 | `CANCELLED` | `null` |
| 5·10 | select 인자 | `select.winningOptionIndex === true` |
| 6 | 관리자 목록 | 최상위에 같은 값이 실린다 |

3·9 번이 이 티켓의 핵심 회귀 테스트다. **숫자 `255` 를 직접 적지 않고 `@app/shared` 의
상수로 단언했다** — 상수가 바뀌면 스펙도 따라가야 하고, 리터럴을 적으면 그때 조용히
어긋난다.

5·10 번(select 단언)을 넣은 이유는 §2-1 의 실패 모양 때문이다. 조립 코드만 검사하면
목이 돌려주는 픽스처 덕에 초록인데 실서버에서만 칸이 사라지는 경우를 못 잡는다.

## 3. 검증 결과

전부 워크트리 `winning-dto-823` 에서 실행했다.

### 3-1. 단위 테스트 — `pnpm --filter be exec jest`

```text
Test Suites: 81 passed, 81 total
Tests:       1825 passed, 1825 total
Snapshots:   0 total
Time:        41.453 s
Ran all test suites.
```

**기존 테스트 중 깨진 것은 없다** (새로 더한 10개를 빼면 1815개, `origin/develop` 과
같다). 픽스처 기본값을 `null` 로 둔 덕이고, 기존 스펙이 응답 객체를 통째로
`toEqual` 로 단언하는 곳이 없어 새 칸이 기존 단언을 건드리지 않았다.

> 출력에 보이는 `ERROR [ClaimSendScheduler] 수령 배출 틱 실패` 등은 **의도된 실패
> 경로를 검사하는 스펙의 로그**다. 이 티켓과 무관하고 `develop` 에서도 같다.

### 3-2. 린트 · 타입체크 · 모듈 경계 (각 1회)

```text
$ pnpm --filter be lint
> eslint "{src,apps,libs,test,prisma}/**/*.{ts,mts}"
(무출력 = 위반 없음)

$ pnpm --filter be typecheck
> tsc --noEmit
(무출력 = 오류 없음)

$ pnpm --filter be depcruise
✔ no dependency violations found (415 modules, 1791 dependencies cruised)
```

`depcruise` 는 모듈 경계를 새로 만들지 않았지만 확인 차원에서 돌렸다.

### 3-3. 사전 준비

`pnpm install --frozen-lockfile` → `pnpm --filter @app/shared build` → `pnpm generate`
(워크트리라 `node_modules` · 생성된 Prisma Client 가 없었다). 전부 성공.

## 4. 완료 기준 대조

| # | 완료 기준 | 상태 |
|---|---|---|
| 1 | 공개 목록·상세에 `winningOptionIndex` (정산 전 `null`) | ✅ 단위 테스트 1·2·7·8 |
| 2 | 무승부 `255` 그대로 | ✅ 단위 테스트 3·9 |
| 3 | 응답 타입 문서·테스트가 반영 | ✅ `@ApiProperty` 2곳 + 테스트 10개. ⚠️ Swagger **렌더링 화면**은 확인하지 못했다 (§5-1) |
| 4 | 기존 응답을 쓰는 곳이 안 깨진다 | ✅ 옵셔널 추가. 단위 1825 전부 통과. FE 파서 확인 (§5-2) |

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. ⚠️ 실서버 왕복을 하지 못했다

**돌리지 못한 검증**

| 검증 | 왜 못 했나 | 대신 무엇으로 덮었나 |
|---|---|---|
| `GET /betting-events` · `/{id}` 실제 응답 | 로컬 DB(`pnpm infra:up`)·서버를 띄우지 않았다 | select 인자 단언(테스트 5·10)이 "칸이 응답에서 사라지는" 실패를 잡는다 |
| Swagger `/api/docs` 렌더링 | 같음 | `@ApiProperty` 를 같은 파일의 기존 nullable 필드와 같은 모양으로 맞췄다 |
| e2e (`betting-events-list` · `betting-event-detail`) | DB 가 필요하다. 티켓 절차에도 단위 테스트까지만 지시돼 있었다 | — **덮지 못했다** |

**정산된 이벤트를 실제 DB 에서 읽어 본 적이 없다.** 컬럼은 이미 있고 `claims` 가 같은
컬럼을 같은 방식으로 이미 읽고 있어(`claims.service.ts:819`) 위험은 낮다고 보지만,
증명한 것은 아니다. e2e 를 돌릴 수 있는 사람이 목록·상세 스펙에 정산 케이스를 하나씩
더하면 이 칸이 메워진다.

### 5-2. FE 는 이 MR 만으로 깨지지 않는다 — 확인함

공개 파서 `parseBettingEvent`
(`fe/src/features/betting-events/api/publicBettingEventsApi.ts:121`)는 **아는 칸만 골라
담는다.** 모르는 칸은 조용히 버리므로 이 MR 이 먼저 머지돼도 화면은 그대로다. (읽기만
했고 `fe/` 는 한 줄도 고치지 않았다.)

### 5-3. 🔴 FE 의 무승부 판정이 이미 어긋나 있다 — **보고만 한다 (범위 밖)**

`fe/src/features/bets/api/betsApi.ts:399`

```ts
if (value.eventStatus === 'SETTLED' && value.winningOptionIndex === null) return 'NO_WINNER'
```

**`=== null` 이 아니라 `=== NO_WINNER_OPTION_INDEX` 여야 한다.** BE 는 무승부에 255 를
싣지 `null` 을 싣지 않는다(§0). 그래서 이 분기는 **절대 참이 되지 않고**, 무승부 경기는
`isHit === false` 를 타고 `NO_PAYOUT`("미적중")으로 표시된다.

`be/src/indexer/handlers/settle.ts:97` 의 주석이 *"화면은 그것으로 무승부를 판정한다
(`settlementTypeOf`)"* 라고 가리키는 곳이 바로 이 함수다 — **주석이 기대한 것과 코드가
다르다.** 지금은 `/me/claims` 경로에만 영향이 있지만, 824 가 같은 모양의 판정을 새로
쓰면 같은 실수가 복제된다.

이 티켓은 `fe/` 를 건드리지 않으므로 **고치지 않았다.** 824 나 별도 티켓에서 다뤄야
한다. (CLAUDE.md §2-3 — 관련 없는 코드는 보고만 하고 고치지 않는다.)

### 5-4. 커밋하지 않았다

지시대로 **커밋·push·MR 을 하지 않았다.** 워킹 트리에 4개 파일 변경 + 문서 2개가 남아
있다. 커밋 계획은 별도로 제시하고 허락을 받는다.

### 5-5. 남은 사소한 것

- **`settledAt` 은 넣지 않았다.** 티켓이 요구한 칸은 하나다. 화면이 "언제 확정됐나" 를
  보여주려면 별도 티켓이 필요하다
- **`docs/api_convention.md` 를 갱신하지 않았다.** 그 문서 §5 는 `mileageAmount` ·
  `totalPool`/`winnerPool`/`rake` 처럼 **뜻이 헷갈리는 칸**만 골라 적는다. 갱신한다면
  적을 값은 있다 — *"`null` 과 `255` 가 다르다"* 는 정확히 그런 종류의 함정이다.
  범위를 넘는 판단이라 하지 않았고, 필요하면 후속으로 제안한다
