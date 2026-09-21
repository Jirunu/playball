# S15P21A503-823 · 공개 베팅 이벤트 응답에 승리 선택지 번호 추가

| | |
|---|---|
| 티켓 | [S15P21A503-823](https://ssafy.atlassian.net/browse/S15P21A503-823) |
| 제목 | [BE] 공개 베팅 이벤트 응답에 승리 선택지 번호 추가 |
| 브랜치 | `feature/S15P21A503-823-winning-option-dto` (`origin/develop` `9161be14` 에서 땄다) |
| 담당 | 이현우 (BE) |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |
| 관련 | [S15P21A503-824](https://ssafy.atlassian.net/browse/S15P21A503-824) (FE 표시) · [S15P21A503-557](https://ssafy.atlassian.net/browse/S15P21A503-557) / [ADR-0012](../../adr/) (무승부 예약 번호 255) |

**완료 기준 (티켓 원문)**

1. 공개 목록·상세 응답에 `winningOptionIndex` 가 실린다 (정산 전이면 `null`)
2. 무승부는 `255` 그대로 실린다 — `null` 로 번역하지 않는다
3. 응답 타입 문서·테스트가 새 칸을 반영한다
4. 기존 응답을 쓰는 곳이 깨지지 않는다

---

## 1. 왜 이 작업이 필요한가

**BE 가 값을 이미 갖고 있으면서 공개 경로로 내보내지 않는다.** 정산이 끝난 이벤트의 승리
선택지는 `betting_events.winningOptionIndex` 에 저장돼 있는데
([`schema.prisma:371`](../../../be/prisma/schema.prisma)), 그 값을 읽을 수 있는 API 는
**로그인이 필요한 `GET /users/{userId}/claims` 하나뿐**이다
([`claims.service.ts:819`](../../../be/src/modules/claims/claims.service.ts)).

그래서 지금 화면은

- 비로그인 방문자에게 **끝난 경기의 결과를 보여줄 수 없다**
- 로그인 사용자에게도 **내가 걸지 않은 경기의 결과**를 보여줄 수 없다 (`/claims` 는 내
  베팅이 있는 경기만 돌려준다)

목록 카드와 상세 화면이 "어느 쪽이 이겼나" 를 그리려면 공개 응답에 그 칸이 있어야 한다.
**824(FE) 가 이 티켓에 막혀 있다.**

## 2. 현재 상태

### 2-1. DB 는 다 돼 있다 — 마이그레이션이 필요 없다

```prisma
// be/prisma/schema.prisma:371
winningOptionIndex Int?
settledAt          DateTime? @db.Timestamptz(3)
```

인덱서가 `EventSettled` 로그를 받을 때 채운다
([`settle.ts:94-108`](../../../be/src/indexer/handlers/settle.ts)). **이 티켓은 스키마를
건드리지 않는다.**

### 2-2. 공개 DTO 두 곳에 칸이 없다

| DTO | 파일 | 지금 |
|---|---|---|
| 목록 항목 | [`betting-events-page.response.dto.ts`](../../../be/src/modules/betting-events/dto/betting-events-page.response.dto.ts) `BettingEventItemDto` | 없음 |
| 상세 | [`betting-event-detail.response.dto.ts`](../../../be/src/modules/betting-events/dto/betting-event-detail.response.dto.ts) `BettingEventDetailDto` | 없음 |

### 2-3. ⚠️ 관리자 DTO 의 같은 이름은 **다른 값이다**

[`admin-betting-events-page.response.dto.ts:52`](../../../be/src/modules/betting-events/dto/admin-betting-events-page.response.dto.ts)
에 `winningOptionIndex` 가 있지만 그것은 `PendingFinalizationDto` **안**의 칸이다.

```text
PendingFinalizationDto.winningOptionIndex   관리자가 방금 보낸 확정 요청이 지목한 번호.
                                            아직 체인에 안 박혔다. 출처 = event_finalization_requests
BettingEventItemDto.winningOptionIndex      ← 이 티켓. 체인이 확정한 결과.
                                            출처 = betting_events (인덱서가 로그 보고 씀)
```

**둘은 다를 수 있다** — 요청이 되돌려지면 앞의 것만 남고 뒤는 계속 `null` 이다. 이름이
같은 칸이 한 응답(관리자 목록)에 두 층위로 들어가지만, 하나는 최상위·하나는
`pendingFinalization` 안이라 충돌하지 않는다. DTO 설명에 이 구분을 적는다.

### 2-4. 🔴 무승부는 `255` 다 — 이 칸이 생기면 그 값이 공개 경로로 나온다

[`packages/shared/src/settlement.ts:35`](../../../packages/shared/src/settlement.ts) 의
`NO_WINNER_OPTION_INDEX = 255` 다. 그 파일 주석이 세워 둔 원칙이 이 티켓의 판단 기준이다.

> **끝에서 끝까지 같은 값이다.** 관리자 화면이 보내고, 백엔드가 그대로 온체인에 싣고,
> 인덱서가 로그의 값을 그대로 DB 에 저장하고, 응답도 그 값을 준다.
> **번역 지점이 없어서 어디서 갈라졌는지 추적할 수 있다.**

`settle.ts:94` 도 같은 말을 한 번 더 적어 뒀다. **그러므로 여기서도 번역하지 않는다.**

### 2-5. 응답을 조립하는 곳은 두 군데다

| 경로 | select | 조립 |
|---|---|---|
| 목록 (`listEvents` · `listEventsForAdmin`) | `EVENT_CARD_SELECT` ([`:164`](../../../be/src/modules/betting-events/betting-events.service.ts)) | `toItem` ([`:1412`](../../../be/src/modules/betting-events/betting-events.service.ts)) |
| 상세 (`getEvent` [`:1009`](../../../be/src/modules/betting-events/betting-events.service.ts)) | 인라인 select | `getEvent` 안에서 직접 |

**둘 다 select 를 명시한다.** 칸을 select 에 더하지 않으면 Prisma 가 그 컬럼을 아예 읽지
않아 `undefined` 가 나가고, 응답에서 칸이 통째로 사라진다 (JSON 직렬화가 `undefined` 를
버린다). 완료 기준 1번이 여기서 깨진다.

## 3. 무엇을 할 것인가

### 3-1. `EVENT_CARD_SELECT` 와 `getEvent` 의 select 에 컬럼을 더한다

두 곳 모두 `status: true` 바로 뒤에 `winningOptionIndex: true` 를 넣는다 — 스키마의
컬럼 순서와 같게 둔다.

### 3-2. `toItem` 의 행 타입과 반환에 칸을 더한다

```ts
// row 타입에
winningOptionIndex: number | null;

// 반환에 (status 바로 뒤)
// 저장값을 그대로 옮긴다. 🔴 무승부 255 를 null 로 바꾸지 않는다 — §2-4
winningOptionIndex: row.winningOptionIndex,
```

`toAdminItem` 은 `toItem` 결과를 스프레드하므로 **관리자 목록도 같이 받는다.** 막지
않는다 (§5-2).

### 3-3. `getEvent` 반환에 같은 한 줄

### 3-4. 두 DTO 에 `@ApiProperty` — 주변 관례에 맞춘다

이 파일들의 관례는 **① 긴 설명 문자열 ② `nullable: true` ③ `type: Number` 명시**다.
`type` 을 명시하는 이유는 nullable union 타입에서 `@nestjs/swagger` 의 리플렉션이
타입을 잃기 때문이고, 같은 파일의 `game`·`myBetPlaced`·`oddsBlockNumber` 가 전부 그렇게
하고 있다.

설명에 반드시 담을 것 — **이것이 티켓 완료 기준 3번의 절반이다.**

1. `null` 은 "정산 전 · 취소" 다
2. 🔴 `255` 는 무승부이며 `betting_options` 에 없는 번호다. **번역하지 않는다**
3. 관리자 목록의 `pendingFinalization.winningOptionIndex` 와 **다른 값**이다 (§2-3)
4. `status === 'SETTLED'` 일 때만 값이 있다

### 3-5. 코드 주석 — 다음 사람이 번역을 넣지 못하게 막는다

티켓이 명시적으로 요구한 것이다. `toItem` · `getEvent` 두 대입 지점에 §2-4 의 원칙과
근거 파일 경로를 적는다. DTO 설명만으로는 부족하다 — 번역을 끼워 넣는 사람은 서비스
코드를 보고 있지 Swagger 문구를 보고 있지 않다.

### 3-6. 단위 스펙

`betting-events.service.spec.ts` 의 `EventRow` 타입과 `eventRow()` 픽스처에
`winningOptionIndex: number | null` / 기본 `null` 을 더한다. **먼저 하지 않으면** 새
필드가 픽스처에 없어 `undefined` 가 흘러 새 케이스가 헷갈리게 실패한다.

| # | 케이스 | 기대 |
|---|---|---|
| 1 | 목록 · 정산 전 (`OPEN`) | `winningOptionIndex === null` |
| 2 | 목록 · `SETTLED` 이고 승자 1번 | `1` |
| 3 | 🔴 목록 · 무승부 (`255`) | **`255`** — `null` 도 `undefined` 도 아니다 |
| 4 | 상세 · 같은 셋 | 같은 값 |
| 5 | select | 목록·상세 호출 인자에 `winningOptionIndex: true` 가 있다 |

3번이 이 티켓의 핵심 회귀 테스트다. `NO_WINNER_OPTION_INDEX` 를 `@app/shared` 에서
import 해 상수로 단언한다 — 숫자 `255` 를 스펙에 직접 적으면 상수가 바뀔 때 갈린다.

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 목록·상세에 칸이 실린다 | §3-6 단위 테스트 1·2·4 |
| 2 | 무승부 255 가 그대로 나간다 | §3-6 단위 테스트 3 |
| 3 | select 에서 빠지지 않았다 | §3-6 단위 테스트 5 |
| 4 | 기존 스펙이 안 깨진다 | `pnpm --filter be exec jest` 전체 |
| 5 | 타입·린트 | `pnpm --filter be lint` · `pnpm --filter be typecheck` 각 1회 |
| 6 | 모듈 경계 | `pnpm --filter be depcruise` |
| 7 | Swagger 문구 | ⚠️ 서버를 못 띄우면 결과 문서에 "실행하지 못한 검증" 으로 적는다 |

## 5. 하지 않을 것

### 5-1. **무승부 255 를 번역하지 않는다** — 가장 중요한 한 줄

`null` 로도, `-1` 로도, `isDraw: true` 같은 파생 칸으로도 바꾸지 않는다. §2-4 의 원칙이
근거다. 화면이 255 를 어떻게 읽을지는 **824(FE)** 가 정한다.

### 5-2. `winningOptionLabel` 같은 파생 칸을 만들지 않는다

요청받지 않았다. 라벨은 같은 응답의 `options[]` 에 이미 있어 프론트가 번호로 찾을 수
있고, 255 에는 **대응하는 라벨 행이 없어서** 서버가 문구를 지어내야 한다 — 그 문구를
정하는 것은 FE 티켓의 몫이다.

### 5-3. 관리자 목록에서 이 칸을 빼지 않는다

`AdminBettingEventItemDto extends BettingEventItemDto` 이므로 자동으로 실린다. 막으려면
지우는 코드를 따로 써야 한다. 공개 정보라 해롭지 않다 — 809 가 `commentCount` 에서 내린
것과 같은 판단이다.

### 5-4. `fe/` 를 건드리지 않는다

공개 파서([`publicBettingEventsApi.ts:121`](../../../fe/src/features/betting-events/api/publicBettingEventsApi.ts)
`parseBettingEvent`)는 **아는 칸만 골라 담는다** — 모르는 칸은 조용히 버린다. 그래서 이
MR 만 먼저 머지돼도 화면은 그대로다 (완료 기준 4번).

### 5-5. 마이그레이션·인덱서·`claims` 를 건드리지 않는다

값을 쓰는 쪽은 인덱서 하나뿐이고 정본이다. 이 티켓은 **읽어서 내보내기만** 한다.

### 5-6. `settledAt` 을 같이 넣지 않는다

티켓이 요구한 칸은 하나다. 필요해지면 그때 티켓을 만든다.

## 6. 열린 질문 · 작업 중 발견

### 6-1. 🔴 FE 의 무승부 판정이 이미 어긋나 있다 (이 티켓 범위 밖 · 보고만)

[`fe/src/features/bets/api/betsApi.ts:399`](../../../fe/src/features/bets/api/betsApi.ts)

```ts
if (value.eventStatus === 'SETTLED' && value.winningOptionIndex === null) return 'NO_WINNER'
```

**`=== null` 이 아니라 `=== NO_WINNER_OPTION_INDEX` 여야 한다.** BE 는 무승부에 255 를
싣지 `null` 을 싣지 않는다(§2-4). 지금 이 분기는 절대 참이 되지 않고, 무승부 경기는
`isHit === false` 를 타고 `NO_PAYOUT`("미적중")으로 표시된다.

`settle.ts:97` 의 주석이 *"화면은 그것으로 무승부를 판정한다(`settlementTypeOf`)"* 라고
가리키는 곳이 바로 이 함수다 — **주석이 기대한 것과 코드가 다르다.**

이 티켓은 `fe/` 를 건드리지 않으므로 **고치지 않고 보고한다.** 824 또는 별도 티켓에서
다룰 일이다.

### 6-2. 값의 자리

목록·상세 모두 `status` 바로 뒤에 둔다. 스키마 컬럼 순서와 같고, `status === 'SETTLED'`
와 짝으로 읽히는 값이라 떨어뜨릴 이유가 없다.
