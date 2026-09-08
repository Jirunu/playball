# S15P21A503-181 — 이벤트 상세 조회 API와 배당률 파생 (계획)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-181](https://ssafy.atlassian.net/browse/S15P21A503-181) |
| 제목 | [BE] 이벤트 상세 조회 API와 배당률 파생 구현 |
| 브랜치 | `feature/S15P21A503-181-event-detail-odds` (develop `df0a42c` 기준) |
| 담당 | 조은진 (BE) |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) — [DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다 |
| 원본 스토리 | [S15P21A503-8](https://ssafy.atlassian.net/browse/S15P21A503-8) — Slice 1.3.1 이벤트 상세 정보를 제공한다 |

**완료 기준 (티켓 원문)**

> Slice 1.3.1. 이벤트 상세와 선택지별 풀 비율, 예상 배당률을 반환한다. 완료 기준: 풀은 접수와
> 확정 상태 베팅의 합으로 파생하고, 배당률은 기준점 정수로 내려주며 산정 불가일 때 센티널을
> 사용한다. 없는 이벤트는 오류로 응답한다.

---

## 1. 왜 이 작업이 필요한가

목록(-179 / -285)은 이벤트가 **무엇인지**만 알려준다. 참가하려는 사람이 실제로 알고 싶은 것은
"지금 어느 쪽에 얼마가 몰려 있고, 내가 걸면 얼마를 받나" 인데, 그 값은 어디에서도 나오지 않는다.

그 값을 **프론트가 계산할 수 없다.**

- 풀은 `bets` 테이블의 합이다. 베팅 목록을 통째로 내려주지 않는 이상 화면에서 구할 수 없다.
- 배당 산식에는 **수수료(rake)** 가 들어간다. 컨트랙트가 `_rake()` 로 떼는 값이고
  (`contracts/contracts/PredictionMarket.sol`), 프론트가 자기 상수를 들면 계약이 바뀌는 날
  화면 숫자와 지갑에 들어오는 금액이 조용히 어긋난다. `displayClosesAt` 을 서버가 계산해
  내려주기로 한 것(-285)과 같은 이유다.

`be/src/modules/README.md` 는 이미 `GET /api/v1/betting-events/:id` 를
*"이벤트 상세 조회 (선택지별 누적 금액, 실시간 배당률 프로젝션)"* 라고 적어 두었다.
**문서가 코드보다 앞서 있는 상태이고, 이 티켓이 그 간극을 메운다.**

---

## 2. 현재 상태

### 있는 것

| 위치 | 내용 |
|---|---|
| `be/src/modules/betting-events/betting-events.controller.ts` | `GET /api/v1/betting-events` — `@Public()` 목록만 |
| `be/src/modules/betting-events/betting-events.service.ts` | `listEvents()` · 파생 상태(`deriveStatus`) · `closeMarginSeconds` |
| `.../dto/betting-events-page.response.dto.ts` | `BettingEventItemDto` — 상세가 그대로 쓸 수 있는 필드 일습 |
| `be/prisma/schema.prisma` `model Bet` | `eventId` · `optionIndex` · `amount` · `status`(`QUEUED`/`CONFIRMED`/`REJECTED`) |
| `packages/shared/src/statuses.ts` | `BET_STATUSES = ['QUEUED','CONFIRMED','REJECTED']` |
| `be/src/common/bigint-range.ts` | `MAX_BIGINT` — 조회 전 범위 가드 |
| `.../point-transactions/dto/charge-id.param.dto.ts` · `.../raffle-events/dto/raffle-event-id.param.dto.ts` | 문자열 ID 경로 파라미터의 기존 형태 |
| `be/src/indexer/handlers/settle.ts` | 정산 시 `payout = amount * netPool / winnerPool`, `netPool = totalPool − rake` |

### 없는 것

- 상세 엔드포인트 자체 (`GET /betting-events/:id`)
- 선택지별 풀 집계 · 배당률 파생 로직
- **수수료율 상수** — 백엔드 어디에도 없다. `settle.ts` 는 `rake` 를 **온체인 로그에서 받는다.**
  아직 정산되지 않은 이벤트에는 그 로그가 없으므로, 예상 배당을 내리려면 백엔드가 비율을
  알아야 한다. **다만 값 자체는 이미 `packages/test-vectors/payout/settlement.json` 에 있다** (→ §7-1)
- 프론트의 상세 화면·타입 (다른 파트·다른 티켓)

---

## 3. 무엇을 할 것인가

### 3-1. 엔드포인트

```
GET /api/v1/betting-events/:id      @Public()   목록과 같은 공개 API
```

### 3-2. 응답 모양 (초안)

```jsonc
{
  "id": "12",
  "title": "9/5 두산 vs LG",
  "description": null,
  "category": "KBO",
  "status": "OPEN",                  // 목록과 같은 조회 시점 파생 상태
  "startsAt": "2026-09-05T09:30:00.000Z",
  "closesAt": "2026-09-05T09:00:00.000Z",
  "displayClosesAt": "2026-09-05T08:59:45.000Z",
  "minBet": "1000",
  "maxBet": "100000",
  "createdAt": "2026-09-03T05:12:00.000Z",

  "totalPool": "30000",              // 접수(QUEUED) + 확정(CONFIRMED) 합
  "options": [
    { "optionIndex": 0, "label": "두산 베어스", "pool": "20000", "poolShareBp": 6666, "oddsBp": "14250" },
    { "optionIndex": 1, "label": "LG 트윈스",  "pool": "10000", "poolShareBp": 3333, "oddsBp": "28500" }
  ]
}
```

**목록 항목의 필드를 그대로 유지한 뒤 풀 3종만 얹는다.** 프론트가 목록에서 만든 파서를
상세에서 다시 쓰게 하기 위해서다. 목록 응답은 **바꾸지 않는다.**

### 3-3. 파생 규칙

**풀** — `status = 'CONFIRMED'` 인 `amount` 의 합.

> **⟲ 범위 변경 (구현 중, 담당자 결정).** 티켓 원문은 *"접수와 확정 상태 베팅의 합"* 이었고
> 처음엔 그대로 `QUEUED + CONFIRMED` 로 구현했다. **확정만으로 좁혔다.**
>
> 그 사이 블록체인 파트가 [S15P21A503-316](https://ssafy.atlassian.net/browse/S15P21A503-316)
> (`previewPayout` view 함수)과 [S15P21A503-317](https://ssafy.atlassian.net/browse/S15P21A503-317)
> (그 값을 내려주는 BE 조회)을 열었다. 317 은 **온체인 풀**(= 확정분)로 예상 수령액을 낸다.
> 여기서 `QUEUED` 를 더하면 두 화면의 풀 정의가 달라지고, 사용자가 `내 금액 × oddsBp` 를
> 계산해 대조했을 때 **반드시 어긋난다.** 같은 개념에 정본이 둘이 되는 쪽이 더 나쁘다.
>
> `CONFIRMED` 합은 인덱서가 온체인 로그로 유지하므로 **체인 호출 없이 체인 풀과 같다.**
> 대가는 신선도다 — 릴레이어 배치와 블록 시간만큼 반영이 늦다. 그러나 그것이 체인의 실제
> 상태이고, 이 배당률은 애초에 마감 시점 풀로 정해지는 값이라 약속이 아니다.
>
> **Jira 설명과 코드가 달라진다.** 티켓 완료 기준을 갱신하거나 코멘트를 남겨야 한다.

**풀 비율** `poolShareBp = floor(pool_i * 10000 / totalPool)` — 기준점(basis point, 10000 = 100%).
`totalPool == 0` 이면 `0`.

**예상 배당률** `oddsBp = floor(netPool * 10000 / pool_i)` — 10000 = 1.00배.
`netPool = floor(totalPool × 95 / 100)` 이다(§7-1, 공용 벡터와 대조한다). 컨트랙트와 같이 **나눗셈은 마지막 한 번만** 한다.

**센티널** `pool_i == 0` 이면 나눌 수 없다. 이때 `oddsBp` 로 `"0"` 을 내린다 —
정상 배당은 항상 10000 이상이라 값이 겹치지 않는다(§7-2).

### 3-4. 오류

| 상황 | 응답 |
|---|---|
| `id` 가 양의 정수 문자열이 아님 (`abc`, `0`, `007`, 음수) | 400 `VALIDATION_FAILED` — 경로 DTO 의 `@Matches` |
| `id` 가 `MAX_BIGINT` 초과 | 404 `NOT_FOUND` — 가리킬 수 있는 행이 없다. `bets.service.ts:374` 의 판단을 따른다 |
| 그 ID 의 이벤트가 없음 | 404 `NOT_FOUND` |

### 3-5. 파일 단위 작업

| 파일 | 신규/수정 | 내용 |
|---|---|---|
| `be/src/modules/betting-events/dto/betting-event-id.param.dto.ts` | 신규 | 경로 파라미터 `id` 형식 검증 (`ChargeIdParamDto` 형태를 따른다) |
| `be/src/modules/betting-events/dto/betting-event-detail.response.dto.ts` | 신규 | `BettingEventDetailDto` · `BettingEventDetailOptionDto`. **목록의 `BettingEventOptionDto` 를 고치지 않는다** — 고치면 목록 응답까지 바뀐다 |
| `be/src/modules/betting-events/betting-events.service.ts` | 수정 | `getEvent(id)` 추가. 수수료율은 새로 적지 않고 공용 벡터(`payout/settlement.json`)와 테스트로 대조한다(§7-1). 이벤트 조회 → `bet.groupBy(optionIndex)` 합 → 파생 계산. 순수 계산은 파일 하단 자유 함수로 뺀다(기존 `deriveStatus`·`buildStatusFilter` 와 같은 자리) |
| `be/src/modules/betting-events/betting-events.controller.ts` | 수정 | `@Get(':id')` + Swagger. **목록 라우트(`@Get()`) 뒤에 둔다** |
| `be/src/modules/betting-events/betting-events.service.spec.ts` | 수정 | 파생 규칙 단위 테스트 추가 |
| `be/test/betting-event-detail.e2e-spec.ts` | 신규 | 실 DB e2e |
| `be/src/modules/README.md` | 수정(필요 시) | 이미 적혀 있는 문장이 실제 응답과 맞는지 확인하고 어긋나면 맞춘다 |
| `docs/result/backend/S15P21A503-181-event-detail-odds.md` | 신규 | 결과 문서 |

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 풀 합산이 상태를 가려 세는가 | 단위: `QUEUED`+`CONFIRMED` 만 더하고 `REJECTED` 는 빠지는 케이스 |
| 2. 수수료(netPool) | 단위: **기존 `payout/settlement.json` 을 읽어** 시나리오 1·2 의 `netPool` 과 대조 (`settle.spec.ts` 와 같은 경로) |
| 2-1. 풀 비율·배당률 배율 | 단위: 20000/10000 분할 → 기대값 고정. 곱셈 먼저·나눗셈 마지막을 어겼을 때 깨지는 값을 쓴다 |
| 3. 센티널 | 단위: 한쪽 선택지 0원 / 전체 풀 0원 두 경우. **값이 `'0'` 인지 직접 단언**한다 |
| 4. 파생 상태 | 단위: 화면 마감이 지난 `OPEN` 이 `CLOSED` 로 나오는지 (목록과 같은 판정인지) |
| 5. 없는 이벤트 | e2e: 404 + `NOT_FOUND` |
| 6. 잘못된 `id` | e2e: `abc` · `0` · `007` → 400 `VALIDATION_FAILED`, `MAX_BIGINT+1` → 404 |
| 7. 비로그인·만료 토큰 | e2e: 둘 다 200 (목록 e2e 가 확인한 `@Public()` 동작과 같은지) |
| 8. 목록 응답 불변 | e2e: 기존 `betting-events-list.e2e-spec.ts` 가 그대로 통과 |
| 9. 전체 | MR 직전 `pnpm lint` · `pnpm typecheck` 각 1회, `pnpm test` |

> e2e 는 실 DB(`db-test`, 5443)가 필요하다. 기존 스펙과 같은 전제다.

---

## 5. 하지 않을 것

- **목록 API 응답 변경.** 상세만 필드가 는다.
- **`aiSummary`.** 프론트 타입에는 필수로 있지만 백엔드는 어디서도 내려주지 않는다
  (-300 이 남긴 불일치, -185 결과 문서에 기록됨). 이 티켓의 완료 기준에 없다.
- **`myBet` / 내 참여 여부.** 로그인 문맥이 필요하고 완료 기준에 없다. 별 티켓.
- **정산 결과 노출** (`winningOptionIndex`, `settledAt`, 내 배당액). Slice 1.3.1 의 범위가 아니다.
- **캐시·집계 테이블.** 조회 시점 집계로 시작한다. 필요해지면 그때 측정하고 넣는다.
- **프론트 상세 화면·타입.** 다른 파트다.
- **컨트랙트 변경 · 컨트랙트 테스트 수정 · 공용 벡터 파일 추가.** 있는 벡터를 읽기만 한다. 컨트랙트 테스트가 벡터를 읽게 묶는 것은 후속 티켓이다(§7-1).

---

## 6. 전제

- 이벤트는 선택지 2개 고정이 아니라 `optionCount` 만큼 있다고 보고 짠다 (현재 데이터는 2개).
- 풀은 조회 시점 집계다. 동시 베팅으로 두 번 부르면 값이 다를 수 있고, 그것이 정상이다.

---

## 7. 결정 사항 (2026-09-07 확정)

### 1) 배당률에 수수료를 반영한다 — 새 파일 없이 기존 공용 벡터에 묶는다

> **⟲ 근거 정정 (구현 중).** 처음 적은 근거는 *"화면 숫자와 지갑에 들어오는 금액이 어긋나면
> 안 된다"* 였다. **이 필드에는 그 근거가 성립하지 않는다** — 이 값은 요청자의 베팅이 반영되기
> 전이라 수수료를 넣든 빼든 실제 수령액과 다르다(걸면 그 금액이 풀에 들어가 배당이 내려간다).
>
> **결론은 그대로 유지하되 근거를 바꾼다.** 수수료를 빼면 `oddsBp` 는 `poolShareBp` 의
> 역수일 뿐이라(`T/P` 와 `P/T`) **같은 정보를 두 번 내려주는 필드**가 된다. 티켓이 요구한
> "풀 비율" 과 "예상 배당률" 두 값이 하나로 붕괴한다. **5% 공제가 이 필드에 담기는 유일한
> 새 정보**이고, 패리뮤추얼 배당의 표시 관례와도 같다.
>
> 대신 **필드의 뜻을 "현재 풀 기준 배당률" 로 못 박고**, 내 베팅이 반영돼 있지 않다는 것을
> Swagger·DTO 주석에 명시한다. 금액에 따라 달라지는 예상 수령액은 **베팅 창용 별도 API**
> 로 낸다(후속 티켓) — 상세 응답은 금액을 모르므로 그 값을 담을 자리가 없다.

컨트랙트의 지급식과 같은 비율을 쓴다.

```
netPool = floor(totalPool × 95 / 100)
oddsBp  = floor(netPool × 10000 / pool_i)
```

**수수료율을 새로 적지 않는다. 이미 공용 벡터에 있고, 백엔드는 그 파일을 이미 읽고 있다.**

`be/src/indexer/handlers/settle.spec.ts:40` 이 `packages/test-vectors/payout/settlement.json` 을
런타임에 읽는다. 그 파일의 시나리오가 비율을 못 박아 두었다.

| 시나리오 | `totalPool` | `winnerPool` | `netPool` | `floor(totalPool × 95/100)` |
|---|---|---|---|---|
| 1. 정수 나누어떨어지는 정산 | 10000 | 4000 | 9500 | 9500 ✅ |
| 2. 먼지(dust) 발생 정산 | 10000 | 3000 | 9500 | 9500 ✅ |
| 3. 적중자 0명 | 5000 | 0 | 0 | — (정산 전용 분기) |
| 4. 경기 취소 | 8000 | 0 | 8000 | — (정산 전용 분기) |

**그래서 `payout/odds.json` 같은 새 파일을 만들지 않는다.** 백엔드 단위 테스트가 같은 파일을
읽어, `winnerPool > 0` 이고 취소가 아닌 시나리오에 대해 **내 `netPool` 계산이 벡터의 `netPool`
과 같은지 대조**한다. 시나리오 3·4 는 정산에서만 성립하는 분기라(승자 없음 → 풀 전체가 수수료,
취소 → 수수료 없음) 프로젝션 대상이 아니다 — 프로젝션은 `pool_i > 0` 일 때만 배당률을 내고,
`pool_i == 0` 은 §7-2 의 센티널로 간다.

`oddsBp` 의 `× 10000` 배율은 도메인 규칙이 아니라 이 API 의 표현 방식이므로 일반 단위 테스트로
검증한다.

**컨트랙트 담당자의 허락이 필요한 작업이 아니다.** 5% 는 이미 확정돼 공개된 컨트랙트 동작이고
(`PredictionMarket._rake()`), ADR-0005 부록도 `totalPool × 95 / 100` 으로 적어 두었다.
컨트랙트를 고치지 않는다.

> ⚠️ **남은 위험** — **컨트랙트 테스트는 이 벡터를 읽지 않는다.** 값을 직접 적고 시나리오 번호를
> 주석으로만 가리킨다(`contracts/test/PredictionMarket.ts:1884` — *"contracts 워크스페이스는
> `@app/test-vectors` 에 의존하지 않는다"*). 의도된 선택이지만, 결과적으로 **컨트랙트와 벡터는
> 코드가 아니라 주석으로 묶여 있다.** 컨트랙트 쪽 수수료율이 바뀌면 벡터도 백엔드도 자동으로는
> 깨지지 않는다. 컨트랙트 테스트가 벡터를 읽게 하는 것은 블록체인 파트 파일을 고치는 일이라
> **후속 티켓으로 제안**하고, 컨트랙트 담당자에게 "배당률을 계산하는 두 번째 자리가 생겼다" 는
> 사실을 공유한다.

### 2) 산정 불가일 때 센티널은 `"0"` — 네 곳에 적고 테스트로 못 박는다

센티널 = "정상값이 나올 수 없는 자리에 넣는, 정상값과 절대 겹치지 않는 약속된 값".

`pool_i == 0`(그 선택지에 아무도 안 걸었다)이면 분모가 0 이라 나눌 수 없다. 이벤트가 막
생성돼 베팅이 하나도 없을 때가 이 경우다. 필드를 빼면 프론트가 "서버 오류" 와 구분하지 못하고,
아무 값이나 넣으면 진짜 배당률로 오해한다.

**실제 배당률은 최소 1.00배(= 10000)라 `0` 이 나올 방법이 없다.**

이런 값은 **어디에도 안 적히면 다음 사람이 의미를 모른 채 바꾼다.** 적을 자리를 정한다.

| 자리 | 무엇을 적나 |
|---|---|
| `oddsBp` 의 `@ApiProperty` | 프론트가 실제로 읽는 곳. `"0"` 이 뜻하는 것과 `oddsBp === '0'` 으로 분기하라는 지시 |
| 상세 응답 DTO 파일 상단 주석 | **왜 `null` 이 아니라 `"0"` 인가** — 정상값과 겹치지 않는다는 근거 |
| `be/src/modules/README.md` 의 엔드포인트 줄 | 이 API 에 센티널이 있다는 사실 |
| 결과 문서 §0 개념 정리 | 처음 보는 사람 기준 설명 |

값 자체는 **단위 테스트가 `'0'` 을 직접 단언**한다. 나중에 누가 `-1` 로 바꾸면 테스트가 깨진다.

**`docs/api_convention.md` 에는 넣지 않는다.** 컨벤션 문서는 "모든 API 가 이렇게 한다" 를 적는
곳인데, 센티널을 쓰는 API 가 지금 이것 하나다. 사례 하나로 전역 규칙을 만들면 그 문서가 이미
겪은 실수를 반복한다 — "트랙별 도메인 접두사" 규약과 ID 접두사(`evt_`·`bet_`) 권장이 실제
코드와 맞지 않아 **폐기·정정**된 채로 그 문서 안에 남아 있다. 센티널을 읽어야 하는 사람은 이
API 를 쓰는 프론트 개발자이고, 그 사람이 보는 곳은 Swagger 다. 두 번째 API 가 센티널을 쓰게
되면 그때 규약으로 올린다.

### 3) `oddsBp` 는 문자열

`oddsBp = netPool × 10000 / pool_i` 는 분모가 작으면 커진다. 한쪽에 최소 베팅만 있고 반대쪽에
큰돈이 몰리면 `Number.MAX_SAFE_INTEGER`(약 9.0e15)를 넘어 **에러 없이** 값이 틀어진다.
저장소 규약("금액·수량은 항상 문자열")과도 일관된다. 화면은 `Number(oddsBp) / 10000` 로 쓴다.

`poolShareBp` 는 0–10000 범위가 보장되므로 숫자로 둔다.

### 4) 필드명은 `totalPool` · `pool` — 재화 접미사를 붙이지 않는다

`docs/api_convention.md` §5 는 포인트(`users.pointBalance`, 베팅용 온체인 재화)와
마일리지(`users.mileageBalance`, 응모용 오프체인 보상)가 섞이는 것을 막으려고
`betAmountPoint` 처럼 재화를 이름에 드러내라고 한다.

**베팅 풀에는 마일리지가 들어올 경로가 없다.** 같은 응답의 이웃 필드도 `minBet` · `maxBet` 로
접미사가 없어서, 혼자 `totalPoolPoint` 면 오히려 읽기 어려워진다.

### 5) 상세에 더 넣을 필드

프론트 상세 화면 디자인이 아직 없다. §3-2 초안대로 간다. 화면이 확정되면서 필드가 더
필요해지면 그때 추가한다 — 응답에 필드가 느는 것은 프론트를 깨지 않는다.
