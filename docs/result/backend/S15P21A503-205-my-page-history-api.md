# [S15P21A503-205] 마이페이지 잔액·이력 조회 API — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-205](https://ssafy.atlassian.net/browse/S15P21A503-205) — `[BE] 마이페이지 잔액·이력 조회 API 구현` |
| **브랜치** | `feature/S15P21A503-205-my-page-history-api` (`develop` 기준) |
| **계획서** | [`docs/plan/backend/S15P21A503-205-my-page-history-api.md`](../../plan/backend/S15P21A503-205-my-page-history-api.md) |
| **결과** | 완료 기준 여섯을 세 단계로 나눠 채웠다. **엔드포인트 3개 신설 + 1개 확장**, 스키마 변경 없음 |

> **세 단계로 나눠 진행했고 커밋도 그렇게 갈랐다.**
>
> | 단계 | 완료 기준 | 낸 것 |
> |---|---|---|
> | 1 | ② | `GET /me/point-transactions` **신설** |
> | 2 | ④⑤ | `GET /me/claims` **확장** — 상태 필터 개방 + 참여 축 필드·적중률 |
> | 3 | ③⑥ | `GET /me/mileage-grants` · `GET /me/entries` **신설** |
>
> ① 잔액 2종은 이미 있던 `GET /me`(S15P21A503-172)가 낸다. 손대지 않았다. 남은 위험은 §5.

---

## §0 개념 정리

이 문서에 계속 나오는 말을 먼저 잡는다.

| 말 | 뜻 |
|---|---|
| **원장** (`point_transactions`) | 포인트가 들어오고 나간 기록을 담는 표 하나. 충전과 인출이 **같은 표**에 있고 `direction` 컬럼으로 갈린다 |
| **방향** (`direction`) | `CHARGE`(충전) 또는 `WITHDRAW`(인출) |
| **축** | 목록을 좁히는 조건 하나. 이 API 는 `direction`·`status`·`asset`·`q` 네 축을 받는다 |
| **봉투** | 응답을 감싸는 공통 껍데기(`{ success, data }`). 페이지 정보는 `data` 안에 들어간다 (`api_convention` §7) |

## §1 왜 이 작업이 필요했나

포인트가 움직이는 길은 전부 뚫려 있었는데(충전·베팅·수령·인출·응모), **되돌아보는 길이 반쪽이었다.** 목록 API 가 인출 전용 `GET /me/withdrawals` 하나뿐이라 **충전 내역을 목록으로 주는 경로가 없었다.**

그래서 프론트가 임시로 버티고 있었다 — `fe/src/features/point-charge/lib/historySource.ts` 가 두 소스를 각각 300건 상한까지 받아 **로컬에서 합치고 필터·정렬·쪽 나누기**를 했다. 대가가 셋이었다.

- 300건보다 오래된 내역은 화면에 안 나옴
- 첫 조회에 요청이 소스마다 최대 3번
- **서버 페이지네이션을 쓸 수 없음** — 두 소스의 `page` 를 섞으면 "3쪽" 이 정의되지 않는다

그리고 **배포 환경에서는 그마저도 깨져 있었다.** 충전 소스가 부르는 경로가 존재하지 않아, `전체`·`충전` 필터를 고르면 404 가 떴다(`인출` 필터만 동작).

---

## §2 구조 — 무엇이 어디에 생겼나

```
be/src/modules/point-transactions/
├─ my-point-transactions.controller.ts            ★ 신규  GET /me/point-transactions
├─ dto/
│  ├─ list-my-point-transactions.query.dto.ts     ★ 신규  page·size·direction·status·asset·q
│  └─ my-point-transactions.response.dto.ts       ★ 신규  항목 + 페이지
├─ point-transactions.service.ts                  ○ 수정  listMyPointTransactions 추가
└─ point-transactions.module.ts                   ○ 수정  컨트롤러 등록

be/test/
└─ my-point-transactions.e2e-spec.ts              ★ 신규  20개
```

**2단계** — 새 파일이 없다. 있는 것을 넓혔다.

```
be/src/modules/claims/
├─ dto/list-my-claims.query.dto.ts                ○ 수정  status 축을 연다
├─ dto/my-claims.response.dto.ts                  ○ 수정  항목 6칸 + 봉투 3칸, claimStatus 를 null 허용으로
├─ claims.service.ts                              ○ 수정  필터 개방 · computeHitStats · resolveIsHit
└─ my-claims.controller.ts                        ○ 수정  Swagger

be/src/modules/claims/claims.service.spec.ts      ○ 수정  목 픽스처에 새 칸
be/test/claim.e2e-spec.ts                         ○ 수정  8개 추가, 1개 교체
```

**3단계** — 새 모듈 없이 있는 모듈 둘에 하나씩 얹었다.

```
be/src/modules/users/                             ← ③ 마일리지 적립
├─ dto/list-my-mileage-grants.query.dto.ts        ★ 신규
├─ dto/my-mileage-grants.response.dto.ts          ★ 신규
├─ users.controller.ts                            ○ 수정  GET /me/mileage-grants
└─ users.service.ts                               ○ 수정  listMyMileageGrants

be/src/modules/raffle-events/                     ← ⑥ 응모 이력
├─ dto/list-my-entries.query.dto.ts               ★ 신규
├─ dto/my-entries.response.dto.ts                 ★ 신규
├─ my-raffle-entries.controller.ts                ★ 신규  GET /me/entries
├─ raffle-entries.service.ts                      ○ 수정  listMyEntries
└─ raffle-events.module.ts                        ○ 수정  컨트롤러 등록

be/test/
└─ my-page-history.e2e-spec.ts                    ★ 신규  12개
```

**새 모듈도 새 서비스도 만들지 않았다.** 원장은 이미 `point-transactions` 모듈의 도메인이고, `MyWithdrawalsController` 가 `/me/withdrawals` 로 같은 배치를 하고 있어 컨트롤러 하나를 옆에 얹는 모양이 되었다.

**스키마를 바꾸지 않았다** — 마이그레이션이 없다. 응답이 전부 기존 컬럼에서 나온다.

### 2-1. 경로가 둘인데 같은 줄을 준다 — 의도된 중복이다

```
GET /me/withdrawals                        인출만            (S15P21A503-199)
GET /me/point-transactions                 충전 + 인출        ← 이 티켓
GET /me/point-transactions?direction=WITHDRAW   ↑ 와 같은 집합
```

지우지 않고 둘 다 남긴 이유는 **소비 화면이 다르기 때문**이다. 인출 화면은 인출만 보고 응답 DTO 도 인출 상태로 좁혀져 있는데, 지갑 "내역" 표는 두 방향을 한 표에 그린다. 한쪽으로 합치면 남는 쪽이 자기와 상관없는 칸을 들고 있게 된다. 이 사실을 양쪽 Swagger 설명에 적어 두었다.

---

## §3 코드 — 무엇을 왜 그렇게 썼나

### 3-1. 쿼리 DTO — 축이 다섯인데 둘은 "완료 기준 밖" 이다

`list-my-point-transactions.query.dto.ts`

| 축 | 값 | 미지정일 때 |
|---|---|---|
| `page` | 1부터 | 1 |
| `size` | 1–100 | 20 |
| `direction` | `CHARGE` \| `WITHDRAW` | 전체 |
| `status` | `POINT_TRANSACTION_STATUSES` | 전체 |
| `asset` | `POINT` \| `MILEAGE` | 전체 |
| `q` | 금액 또는 트랜잭션 해시 | 안 좁힌다 |

**`asset` 과 `q` 는 이 티켓의 완료 기준에 없다. 그런데 안 받으면 화면이 깨진다.**

`bootstrap.ts` 의 전역 `ValidationPipe` 가 `forbidNonWhitelisted: true` 라, 서버가 모르는 파라미터는 **무시되는 것이 아니라 400 이 된다.** 화면이 그 둘을 싣기 시작하면 이렇게 된다.

```
자산 "포인트" 선택   → asset=POINT    → (안 받으면) 400 VALIDATION_FAILED
자산 "마일리지" 선택 → asset=MILEAGE  → (안 받으면) 400  ← "준비 중" 문구가 떠야 하는 자리
검색어 입력          → q=10000       → (안 받으면) 400
```

⚠️ **그 시점은 지금이 아니다.** `historySource.ts` 가 있는 동안에는 `fetchHistoryPage` 가
`fetchAllCharges(signal)` 을 **쿼리 없이** 부르고 `matches()` 가 로컬에서 거르므로, `asset`·`q`
가 전선에 실리지 않는다. 400 은 **FE 가 그 파일을 지우고 어댑터를 직접 부르는 순간**의 문제다.

그래도 지금 받아 뒀다. 안 받으면 그 전환이 막히고, 그때 서버를 다시 고쳐야 한다. 받아 두면
FE 는 파일 하나를 지우는 것으로 끝난다.

**같은 이유로 검색 동작 차이(§5-3)도 아직 화면에 안 나타난다** — 지금 검색은 로컬 부분
일치라 `100` 이 `10000` 을 찾는다. 서버의 금액 완전 일치는 그 파일이 지워진 뒤에 드러난다.

페이지 상수(`DEFAULT_PAGE`·`DEFAULT_SIZE`·`MAX_SIZE`)는 `ListMyWithdrawalsQueryDto` 것을 **import 해서 쓴다.** 같은 원장을 같은 모양으로 페이지 나누는 자리라 값이 갈라지면 안 된다.

`ASSETS` 는 `@app/shared` 에 두지 않고 이 파일에 뒀다. 저 패키지는 **원장·체인이 실제로 저장하는 값**의 정본인데, 자산 축은 저장되는 값이 아니라 화면이 표를 나누는 방식이다 — 원장에 `asset` 컬럼이 없다.

### 3-2. 서비스 — 세 가지 판정

`point-transactions.service.ts` 의 `listMyPointTransactions`

**① 겹칠 수 없는 조합은 400 이 아니라 빈 목록이다**

`@app/shared` 가 *"`PAID` 는 `CHARGE` 에만, `BURNED` 는 `WITHDRAW` 에만"* 이라고 적어 두었다. 그래서 `?status=PAID&direction=WITHDRAW` 는 답이 있을 수 없는 질문인데, **200 + 빈 목록**으로 답한다.

- 두 파라미터는 **필터 축**이고, 축을 겹치면 교집합이다. 교집합이 비는 것은 오류가 아니다
- `direction` 미지정 = 전체와 **같은 규칙**이다. 한쪽만 400 을 내면 규칙이 둘이 된다
- 400 을 내려면 서버가 값→방향 매핑표를 들고 있어야 하는데, 지금 그 종속성은 `statuses.ts` **주석에만** 있다 — 코드로 옮기면 같은 표를 두 곳에서 관리하게 된다

집합 밖의 값(`status=FOO`)은 그대로 400 이다. DTO 가 막는다.

**② `asset=MILEAGE` 는 조회하지 않고 빈 페이지를 돌려준다**

```ts
if (query.asset === MILEAGE) {
  return { items: [], page, size, totalElements: 0, totalPages: 0 };
}
```

마일리지는 **이 표에 줄이 없다.** 차감 원장을 두지 않기로 했고([ADR-0008](../../adr/0008-mileage-ledger-decision.md)), 적립은 `mileage_grants` 라는 다른 표에 있다. 그러므로 0건이 오답이 아니라 사실이라 DB 까지 갈 이유가 없다.

그리고 그것이 화면과 맞물린다. `WalletHistory.tsx` 의 `notReady = asset === 'MILEAGE'` 가 **목록이 비었을 때** *"마일리지 내역은 준비 중입니다"* 를 띄운다 — 400 을 주면 그 자리에 오류 카드가 뜬다.

**③ `q` 는 좁히되, 금액은 완전 일치다**

프론트의 로컬 검색은 이랬다.

```ts
const haystack = `${row.amount} ${row.txHash ?? ''}`.toLowerCase()
if (!haystack.includes(query.keyword.toLowerCase())) return false
```

**서버는 이것을 그대로 재현하지 않는다.**

| 입력 | 서버 판정 |
|---|---|
| `0xabc…` | `txHash` **부분 일치** (대소문자 무시) |
| `10000` (숫자만) | `amount` **완전 일치** OR `txHash` 부분 일치 |
| 그 외 | `txHash` 부분 일치만 |

`amount` 가 BIGINT 컬럼이라 문자열 부분 일치를 걸려면 `CAST(amount AS TEXT) LIKE …` 가 필요한데, 그건 **이 저장소에 아직 없는 raw SQL**(`$queryRaw`)을 들이는 일이다. 목록·집계·페이지네이션이 전부 Prisma 위에 있는데 이 한 조건 때문에 패턴을 바꾸지 않았다.

차이는 **금액 부분 일치 하나다** — `100` 으로 `10000` 을 찾던 동작이 사라진다. 검색창 placeholder 가 `10000 또는 0xabc` 라 두 용법은 그대로 덮이고, 금액 부분 일치는 자릿수가 겹치는 줄을 광범위하게 물어 와 오탐이 많다. **이 차이를 Swagger 에 적어 두었다.**

검색어가 `BIGINT` 범위를 넘으면 금액 조건을 아예 붙이지 않는다. `99999999999999999999` 는 자릿수 검사를 통과하고 `BigInt` 변환도 성공하는데, 그대로 쿼리에 넣으면 **PostgreSQL 범위를 벗어나 드라이버가 던지고 500 이 나간다**([`common/bigint-range.ts`](../../../be/src/common/bigint-range.ts)). 검색어는 사용자가 아무거나 치는 칸이라 이 경로가 열려 있다.

### 3-3. 응답 DTO — 인출 항목에 `direction` 한 칸을 더한 모양

`MyWithdrawalItemDto`(S15P21A503-199)와 같은 칸에 `direction` 만 추가했다. 프론트가 그 형태로 요청했고, 같은 표의 두 방향을 한 렌더러가 그리므로 칸이 갈라지면 변환 코드가 한 벌 더 생긴다.

Swagger 설명에 **조용히 틀리기 쉬운 것 넷**을 적어 두었다.

| | 적어 둔 것 |
|---|---|
| `txHash: null` | **실패가 아니다.** "안 보냈다" 일 수도 "보냈는지 모른다" 일 수도 있다 — 실패 여부는 `status` 가 말한다 |
| `chainId` | **줄마다 내려준다.** 화면이 환경변수 하나로 가정하면 개발 중 체인을 오간 기록이 섞였을 때 탐색기 링크가 틀린 체인을 가리킨다 |
| 인출 `REQUESTED` | **"접수만 됨" 이 아니다.** 잔액은 이미 깎였고 소각 확정을 기다리는 상태다 |
| `totalPages` | **0건이면 0.** 1 로 두면 화면이 "1페이지 중 1페이지" 라면서 목록은 비게 되고, 쪽 버튼을 감출 근거가 사라진다 |

`BURNED` 는 실제 흐름에 나타나지 않는다 — 모킹 지급에는 기다릴 외부 시스템이 없어 소각 확정과 지급 완료가 같은 시점이다(S15P21A503-199 결정 3). **원장 값을 그대로 내보내고 가공해서 만들어 넣지 않는다.** 프론트 파서가 응답 `status` 를 `CHARGE_STATUSES` 로 검증해서, `BURNED` 가 가면 표 전체가 `TypeError` 로 죽는다.

**잔액을 응답에 싣지 않았다.** 정본은 `GET /api/v1/me` 하나다 — 두 곳이 잔액을 말하면 인덱서가 원장 줄과 잔액을 한 트랜잭션으로 바꾸는 사이에 어긋난 값이 나간다.

---

## §3-B 2단계 코드 — `GET /me/claims` 를 참여 축까지 넓혔다

### 3-B-1. 왜 새 경로(`/me/bets`)를 내지 않았나

`api_convention` §1 의 표는 참여 이력을 `GET /me/bets` 로 적어 두었고, 계획서도 한때 그쪽으로 정했다가 **되돌렸다.** 판단이 뒤집힌 이유는 둘이다.

| | (a) 필터를 연다 ← 채택 | (b) `/me/bets` 신설 |
|---|---|---|
| FE 수정 | **0 줄** | 두 줄 (경로 상수 + `claimStatus` 필수 검사) |
| `-196` 의 수령 전용 뷰 | `?status=CONFIRMED` 로 유지 | 경로로 유지 |
| 모듈 경계 | 문제 없음 — `claims` 모듈 안 | `resolveClaimStatus` 를 `bets` 모듈로 못 가져온다 |
| `api_convention` §1 | 표의 `/me/bets` 줄을 정정해야 한다 | 표 그대로 |

`-196` 이 이 경로를 **수령할 수 있는 것만 따로 조회하려고** 만든 것은 맞다. 그런데 그 의도는 `?status=CONFIRMED` 라는 값 하나로 그대로 남고, 경로를 바꾸면 프론트가 고칠 것이 생긴다. 참여 내역 화면은 이미 이 경로를 부르고 있다.

> `api_convention` §1 표와 그 아래 정정 블록을 **`GET /me/claims` 가 두 축을 겸한다** 로 함께 고쳤다 (§5-1-B).

### 3-B-2. `status` 는 **베팅 상태**이지 수령 상태가 아니다

```
GET /me/claims                    QUEUED · CONFIRMED · REJECTED 전부  ← 참여 축
GET /me/claims?status=CONFIRMED   -196 이 주던 범위 그대로            ← 수령 축
```

`claimStatus` 로는 거를 수 없게 두었다. 그것은 저장값이 아니라 응답 시점 파생값이고, `?claimStatus=CLAIMING` 같은 폴링을 허용하면 **확정되는 순간 그 행이 응답에서 사라져** 프론트가 "사라졌으니 성공" 이라고 추측해야 한다. `-196` 이 상태 필터를 아예 두지 않은 이유가 그것이었고, **그 경고는 살렸다.**

### 3-B-3. 체결되지 않은 건은 수령 판정을 하지 않는다

```ts
claimStatus: row.status === CONFIRMED ? resolveClaimStatus(row) : null,
```

`resolveClaimStatus` 는 `payoutAmount === null` 을 "정산 전" 으로 읽는다. 그대로 두면 **거절된 베팅이 `PENDING_SETTLEMENT` 로 보인다** — 정산될 것이 없는 건인데 기다리는 것처럼 그려진다. 프론트도 *"참가 대기·거절 행에는 `null` 을 허용한다"* 고 적었다.

`rejectReason` 도 같은 규칙이다. `REJECTED` 일 때만 채운다 — `@app/shared` 의 `REJECT_REASONS` 코드값(`DEADLINE_EXPIRED` 등)이라 화면이 `REJECT_REASON_MESSAGES` 로 문구를 만든다. **만료와 온체인 거절이 같은 `REJECTED` 라, 둘을 구분하는 것은 이 값뿐이다.**

### 3-B-4. 적중률 — 세 값이 봉투에 실린다 (완료 기준 ⑤)

```
hitRate      number|null   소수 4자리. 분모가 0이면 null
settledBets  number        분모
hitBets      number        분자
```

**판정식**

```
분모 = status='CONFIRMED' AND event.status='SETTLED' AND winningOptionIndex IS NOT NULL
분자 = 그중 bet.optionIndex = event.winningOptionIndex
```

- **`payoutAmount > 0` 으로 판정하지 않는다.** 취소된 경기는 원금이 환불되어 수령액이 양수인데 적중이 아니다
- **취소·미정산·미체결은 분모에서 빠진다.** 취소는 없던 일이 됐고, `QUEUED`·`REJECTED` 는 체인에 들어가지 않았다
- **분모가 0이면 `0` 이 아니라 `null` 이다.** `0` 은 "다 틀렸다" 이고 `null` 은 "아직 판정할 것이 없다" 다 — 신규 회원에게 0% 를 보여주면 안 된다

**⚠️ 필터·페이지를 타지 않는다.** `?status=QUEUED` 로 걸러도 이 값은 내 전적 전체다. 한 쪽만의 적중률은 의미가 없다. 그래서 페이지 조회와 **별개의 질의**를 한 번 더 한다.

**세는 것을 JS 로 옮겼다.** 적중 판정이 `bet.optionIndex = event.winningOptionIndex` 라는 **두 표의 컬럼 비교**인데 Prisma 의 `where` 가 그것을 표현하지 못한다. 남는 길은 raw SQL 인데, 1단계의 `q` 와 같은 이유로 들이지 않았다 — 이 모듈의 조회가 전부 Prisma 위에 있다. 대신 판정에 필요한 **두 칸만** 뽑는다. 한 사람이 정산까지 끝낸 베팅 수라 시연 규모에서는 수십 건이다.

행 단위 `isHit` 도 같은 규칙이고 **`null` 이 세 번째 값이다.** `false` 는 "틀렸다" 이지 "아직 모른다" 가 아니다 — 둘을 같은 값으로 만들면 화면이 대기 중인 베팅을 미적중으로 그린다.

### 3-B-5. 단건 조회는 그대로 뒀다

`GET /me/claims/{eventId}` 는 여전히 `CONFIRMED` 가 아니면 404 다. **수령 확정 폴링 자리**라 범위를 넓힐 이유가 없다. 응답 DTO 는 목록과 같은 것을 쓰므로 새 칸이 함께 실리지만, 그 경로에서는 `betStatus` 가 늘 `CONFIRMED` 다.

---

## §3-C 3단계 코드 — 마일리지 적립과 응모 이력

### 3-C-1. 새 모듈을 만들지 않았다

계획 초안은 `mileage` 모듈 신설이었다. 실제로는 **있는 모듈 둘에 하나씩 얹었다.**

| 완료 기준 | 어디에 | 왜 |
|---|---|---|
| ③ 마일리지 적립 | `users` 모듈 | **`GET /me` 가 내려주는 `mileageBalance` 의 내역**이다. 잔액을 주는 곳과 그 잔액이 어떻게 쌓였는지를 주는 곳이 같으면 화면이 한 자리만 본다 |
| ⑥ 응모 이력 | `raffle-events` 모듈 | `raffle_entries` 의 주인이다. 투입(`POST /raffle-events/{id}/entries`)이 이미 그 모듈에 있다 |

`mileage_grants` 는 인덱서(`indexer/handlers/mileage.ts`)만 쓰던 표라 HTTP 주인이 없었다. 컨트롤러 하나·조회 하나짜리 모듈을 새로 세우는 것은 이 저장소 규모에서 과하다고 봤다.

> 대신 치르는 값이 있다 — `users` 모듈이 `users` 말고 `mileage_grants` 도 읽게 된다. `depcruise` 의 `no-cross-module-import` 는 **코드 import 만** 막고 테이블 조회는 막지 않아 규칙 위반은 아니다(`claims` 모듈이 자기 테이블 없이 `bets`·`betting_events` 를 읽는 것과 같다).

응모 조회는 컨트롤러를 새로 냈다. 투입 컨트롤러가 `@Controller('raffle-events')` 라 `/me/entries` 를 담을 수 없다 — **투입은 대상 이벤트가 주어, 조회는 내가 주어**라 접두사가 갈린다.

### 3-C-2. 마일리지는 **반쪽만 저장돼 있다**

[ADR-0008](../../adr/0008-mileage-ledger-decision.md)이 차감 원장을 두지 않기로 확정했다. 그래서 두 API 가 각자 한쪽을 맡는다.

| | 저장 형태 | 어느 API |
|---|---|---|
| 적립 `+` | `mileage_grants` 에 **금액 스냅샷** (`betId` UNIQUE) | `GET /me/mileage-grants` |
| 차감 `−` | **원장이 없다** | `GET /me/entries` 가 `quantity × entryPrice` 로 역산 |

**`GET /me/mileage-grants` 의 합은 잔액과 같지 않다.** 쓴 만큼이 빠져 있기 때문이다. 그 사실을 Swagger 설명에 적었다 — 안 적으면 화면이 "합계 = 잔액" 을 가정하고 어긋난 값을 그린다.

🔴 **역산은 `entryPrice` 불변성에 기댄다.** 응모 이벤트가 만들어진 뒤 단가를 고치는 경로가 지금은 없다. 그 경로가 생기면 **지난 응모 줄의 금액이 조용히 달라진다** — 코드가 아니라 데이터가 변하는 종류라 테스트로는 안 잡힌다.

### 3-C-3. 당첨은 3값이다

```
raffleStatus 가 DRAWN 이 아니다   → isWinner: null   (추첨 전)
DRAWN + 내 winners 줄 있음        → true
DRAWN + 없음                      → false
```

`false` 는 "떨어졌다" 이지 "아직 모른다" 가 아니다 — 둘을 같은 값으로 만들면 화면이 추첨 전 응모를 낙첨으로 그린다. 2단계의 `isHit` 와 같은 규칙이다.

당첨 조인은 **내 줄만** 본다(`winners: { where: { userId } }`). 한 이벤트에서 1인 1당첨이라(`raffle_winners` UNIQUE) 결과는 0개 아니면 1개다. `prizeName` 은 그 등수로 `raffle_prizes` 에서 찾는다.

> **한 이벤트에 응모 줄이 여러 개일 수 있다.** 나눠 넣으면 그때마다 줄이 생긴다. 당첨은 이벤트당 한 번이라 **같은 이벤트의 여러 줄이 같은 `isWinner` 를 갖는다** — 화면이 그것을 중복 당첨으로 읽지 않게 Swagger 에 적었다.

---

## §4 검증 결과

### 4-1. e2e 20개 — 실제 DB 로 돌렸다

```
pnpm --filter be test:e2e -- my-point-transactions
→ Test Suites: 1 passed | Tests: 20 passed, 20 total (9.586s)
```

원장 줄은 Prisma 로 직접 시드했다. 여기서 보려는 것은 **조회 축**이고 접수 경로는 `point-charge.e2e-spec.ts`·`withdrawal.e2e-spec.ts` 가 이미 덮는다. 시드로 넣으면 `PAID` 처럼 정상 흐름에서 만들기 번거로운 상태도 한 줄로 세울 수 있다.

| 무엇 | 어떻게 |
|---|---|
| 인증 | 토큰 없이 → 401 |
| 소유권 | 남의 줄과 **금액·상태가 같은 줄**을 일부러 넣고, 내 토큰으로 4건만 오는지 |
| 방향 | 미지정이면 충전·인출이 최신순으로 섞여 오고, `?direction=WITHDRAW` 면 그것만 |
| `null` 의 뜻 | `REQUESTED` 줄의 `txHash`·`chainId`·`failReason` 이 전부 `null`, `FAILED` 줄에 사유가 실림 |
| **겹칠 수 없는 조합** | `?status=PAID&direction=WITHDRAW` → **200 + 빈 목록**(400 아님) |
| 집합 밖 값 | `?status=FOO` · `?asset=FOO` → 400 |
| **`asset` 회귀** | `?asset=POINT` → 전체, `?asset=MILEAGE` → 200 + 빈 목록 |
| **`q`** | 금액 완전 일치 / `100` 으로 `10000` 이 **안** 걸림 / 해시 부분 일치 + 대소문자 무시 / 다른 축과 함께 |
| **범위 초과** | `?q=99999999999999999999` → 500 이 아니라 빈 목록 |
| 페이지 | `size=3` 으로 2쪽 분할, 0건 → `totalPages: 0`, `size=101`·`page=0` → 400 |

> `asset` 두 개와 `q` 검증은 **회귀 방지가 목적**이다. DTO 에서 칸이 빠지면 유닛·타입체크는 통과하는데 화면에서 필터를 고르는 순간 400 이 나간다.

### 4-1-B. 2단계 — 기존 스펙 1개 교체, 8개 추가

```
pnpm --filter be test:e2e -- claim
→ Tests: 34 passed, 6 skipped, 40 total
```

**먼저 깨뜨려서 확인했다.** 필터를 연 직후 기존 스펙 `"체결되지 않은 베팅은 목록에 없다"` 하나가 실패했다 — 그것이 정확히 이 변경이 뒤집은 계약이다. 나머지 26개는 손대지 않고 통과했다.

| 무엇 | 어떻게 |
|---|---|
| **`-196` 범위 보존** | `?status=CONFIRMED` → 체결된 것만. 필터를 열었어도 값 하나로 재현된다 |
| **거절 건이 보인다** | 미지정 → `REJECTED` 행이 오고 `betStatus`·`rejectReason` 이 실림 |
| 체결 안 된 건의 수령 판정 | 그 행의 `claimStatus` 가 **`null`**(`PENDING_SETTLEMENT` 아님), `isHit` 도 `null` |
| `QUEUED` 필터 | `?status=QUEUED` → 그것만 |
| 집합 밖 값 | `?status=FOO` → 400 |
| **완료 기준 ④** | `betTxHash` 가 `claimTxHash` 와 **다른 값**이고 `chainId`·`createdAt` 이 실림 |
| **완료 기준 ⑤** | 적중 1·미적중 1·취소 1·미정산 1 → `settledBets=2`, `hitBets=1`, `hitRate=0.5`. 행 단위 `isHit` 도 `true`/`false`/`null`/`null` |
| 신규 회원 | 베팅 0건 → `settledBets=0`, `hitRate` 가 **`null`**(0 아님) |
| **집계가 필터를 안 탄다** | `?status=QUEUED` 로 목록은 1건인데 집계는 체결·정산 2건 기준 |

유닛 스펙(`claims.service.spec.ts`)은 목 픽스처에 새 칸(`status`·`createdAt`·`txHash`·`chainId`·`failReason`)을 더하는 것으로 끝났다. 판정 로직을 목으로 확인할 수 없어 **적중률·`isHit` 검증은 전부 e2e 에 뒀다.**

### 4-1-C. 3단계 — e2e 12개

```
pnpm --filter be test:e2e -- my-page-history
→ Tests: 12 passed, 12 total
```

| 무엇 | 어떻게 |
|---|---|
| 인증 | 두 경로 모두 토큰 없이 → 401 |
| 소유권 | **남의 적립·응모를 같은 이벤트에 넣고** 내 것만 오는지 |
| ③ 적립 목록 | 최신순 + `eventTitle` 이 베팅→경기 조인으로 붙는지 |
| ⑥ **역산** | `quantity=3`, `entryPrice=100` → `mileageSpent: "300"` |
| ⑥ 당첨 | `DRAWN` + 내 1등 → `isWinner: true`, `prizeName: '두산 베어스 유니폼'`(rank 2 를 집으면 걸린다) |
| ⑥ **추첨 전** | `OPEN` → `isWinner` 가 **`null`**(`false` 아님), `prizeName` 도 `null` |
| ⑥ 낙첨 | 당첨 줄을 지우고 → `false` + `prizeName: null`. **당첨 조인이 내 줄만 보는지**가 여기서 갈린다 |
| 페이지 경계 | 양쪽 다 `size=1` 분할, `size=101`·`page=0` → 400 |
| **두 목록의 관계** | 적립 합 − 응모로 나간 합 을 두 API 응답으로 계산해 확인 |

마지막 항목이 3단계의 요점이다. 마일리지 차감 원장이 없어서(§3-C-2) **그 관계를 코드가 아니라 두 API 의 응답으로** 확인한다.

### 4-1-D. 로컬 화면 확인 (수동)

FE 를 한 줄 고쳤으므로 브라우저에서 직접 봤다. `pnpm seed` 는 bets·point_transactions·
mileage_grants 를 만들지 않아 그 셋은 DB 에 직접 넣고 확인했다.

| 화면 | 확인한 것 |
|---|---|
| 내 정보 → 내역 | 🔴 **`전체` 에서 인출이 한 줄만** — FE 수정이 먹었다(§5-2). 중복 없음 |
| | 최신순 정렬. 인출 `REQUESTED` 가 **"처리 중"** 으로 표시된다 — "접수됨" 이 아니다 |
| | 해시 없는 줄은 `-`. 실패로 그리지 않는다 |
| | 자산 `마일리지` → 오류 카드가 아니라 "준비 중" 문구 |
| | `구분` 필터 충전 2건 · 인출 1건 |
| 내 베팅 | 🔴 **거절 건이 보인다** — 이전에는 영원히 안 보이던 줄이다 |
| | `DEADLINE_EXPIRED` → "요청이 만료되었습니다" 로 문구가 붙는다 |
| | 기록이 **베팅 해시**(`0xCCDDEE…`)다. `claimTxHash` 가 아니다 — 완료 기준 ④ |
| | `CONFIRMED` → "확정", `claimStatus: CLAIMABLE` → "수령 가능" |
| 응모 이력 | 화면이 없어 Swagger 로 확인. 당첨 건에 `isWinner: true` 와 상품명 |

**화면에 안 나타나는 것 셋** — 전부 예상된 것이다.

| 값 | 왜 안 보이나 |
|---|---|
| `isHit` · `hitRate` | 서버는 주는데 **FE 파서가 아직 그 칸을 안 읽는다.** 적중 배지·요약 카드는 FE 작업이다 |
| `totalPool` · `winnerPool` · `rake` | S15P21A503-344 가 요청한 필드로 **이 티켓 범위가 아니다.** FE 가 optional 로 파싱해 "확인할 수 없음" 으로 그린다 |
| 검색 금액 완전 일치 | 아직 로컬 필터가 살아 있어 `100` 이 `10000` 을 찾는다(§3-1). 서버 판정은 `historySource.ts` 가 지워진 뒤에 드러난다 |


### 4-2. 회귀·경계·품질

```
pnpm --filter be test          → Tests: 703 passed, 703 total   (유닛 전체)
pnpm --filter be test:e2e      → Tests: 537 passed, 29 skipped, 6 todo, 572 total
                                  Suites: 31 passed, 3 skipped

pnpm depcruise   → ✔ no dependency violations found (247 modules, 1007 dependencies cruised)
pnpm typecheck   → be · fe · contracts · packages/shared 전부 Done
pnpm lint        → Done
```

- **인출 API 의 동작을 바꾸지 않았다.** `-199` 의 `/me/withdrawals` 스펙이 손대지 않고 통과한다
- **새 모듈 간 import 가 생기지 않았다.** 2단계가 `claims` 모듈 안에서 끝나 경계가 그대로다
- skip 은 실제 체인이 필요한 `rpc-*.integration-spec.ts` 들이다. 이 변경과 무관하다
- lint 는 두 번 다 포맷만 걸려 `--fix` 로 정리한 뒤 통과했다

---

## §5 아직 안 끝난 것 · 남은 위험

### 5-1. 완료 기준 여섯을 다 채웠다

| 완료 기준 | 상태 |
|---|---|
| ① 잔액 2종 | ✅ 이미 있었다 (`GET /me`, S15P21A503-172). 손대지 않았다 |
| ② 충전·인출 내역 | ✅ **1단계** — `GET /me/point-transactions` |
| ④ 배팅 이력 + 트랜잭션 식별자 | ✅ **2단계** — 상태 필터 개방 + `betTxHash`·`chainId`·`createdAt` |
| ⑤ 적중률 | ✅ **2단계** — 행 `isHit` + 봉투 `hitRate`·`settledBets`·`hitBets` |
| ③ 마일리지 적립 내역 | ✅ **3단계** — `GET /me/mileage-grants` |
| ⑥ 응모 이력·당첨 | ✅ **3단계** — `GET /me/entries` |

완료 기준의 *"트랜잭션 식별자를 포함하고 적중률은 집계로 파생하며, 응모 이력 조회 경로를 함께 제공한다"* 를 그대로 따랐다 — 적중률은 컬럼으로 저장하지 않고 물어볼 때마다 센다.

**스키마를 바꾸지 않았다. 마이그레이션이 없다.** 네 응답이 전부 기존 컬럼과 조인으로 나온다.

### 5-1-B. `api_convention` §1 표를 함께 고쳤다

2단계가 `GET /me/bets` 를 내지 않고 `GET /me/claims` 의 필터를 열었으므로(§3-B-1), 그 표의 `GET /me/bets` 줄과 아래 정정 블록(*"참여 이력 전체는 205 의 몫"*)이 실제와 어긋나게 됐다. [`docs/api_convention.md`](../../api_convention.md) 를 이렇게 맞췄다.

- 표의 `GET /me/bets` → **`GET /me/point-transactions`**(1단계가 낸 것)
- 정정 블록에 **"`GET /me/bets` 는 만들지 않았다"** 와 두 축이 값 하나로 갈리는 표를 넣었다
- `GET /me/withdrawals` 와의 의도된 중복도 같은 자리에 적었다

> **컨벤션 문서 수정은 팀 합의 사항이다.** 이 MR 리뷰에서 확인받는다 — 반대가 있으면 경로를 `GET /me/bets` 로 새로 내는 쪽으로 되돌릴 수 있고, 그때 드는 비용은 §3-B-1 표에 적어 두었다.

### 5-2. 서버만 배포하면 인출 줄이 두 번 보였다 — **이 티켓에서 함께 고쳤다**

프론트의 `MY_POINT_TRANSACTIONS` 상수가 이미 이 경로다. 그래서 **404 는 서버 배포만으로
사라진다.** 문제는 그다음이다.

[`historySource.ts:69`](../../../fe/src/features/point-charge/lib/historySource.ts) 의
`fetchAllCharges` 가 **`direction` 없이** 부른다.

```ts
const result = await chargeAdapter.getCharges({ page, size: FETCH_SIZE }, signal)
//                                             ↑ direction 이 없다
```

이 API 는 `direction` 미지정이면 **충전과 인출을 다 준다.** 그런데 같은 파일의
`fetchHistoryPage` 는 "전체" 일 때 두 소스를 다 부르고, 합칠 때 **중복을 제거하지 않는다**
(`matches()` 는 방향·자산·상태·검색어만 본다).

```ts
if (query.direction !== 'WITHDRAW') sources.push(fetchAllCharges(signal))    // 인출도 딸려 온다
if (query.direction !== 'CHARGE') sources.push(fetchAllWithdrawals(signal))  // 인출이 또 온다
```

| 화면 필터 | 이 API 이전 | **서버만 배포하면** |
|---|---|---|
| 전체 | 404 오류 카드 | 🔴 **인출 줄이 두 번씩 표시된다** — `id` 까지 같아 React key 도 겹친다 |
| 충전 | 404 오류 카드 | 결과는 맞다. 다만 300건 상한에 인출이 섞여 충전 줄이 밀릴 수 있다 |
| 인출 | 정상 | 정상 (이 API 를 안 부른다) |

**404 하나가 사라지고 중복 하나가 생긴다.** 오류 카드보다 나쁠 수 있다 — 틀린 것을 조용히
보여주기 때문이다.

**서버 쪽에서 막을 방법이 없었다.** 두 경우가 **바이트 단위로 같은 요청**이기 때문이다 —
`WalletHistory` 는 사용자의 `direction` 선택을 서버로 넘기지 않고, `fetchHistoryPage` 가
소스를 고르고 `matches()` 가 로컬에서 거른다. 그래서 `fetchAllCharges` 는 "전체" 든 "충전" 이든
`{ page, size }` 만 보낸다. 서버가 구분할 근거가 요청에 없다.

기본값을 `CHARGE` 로 뒤집는 것이 유일한 서버 쪽 수단인데 **해결이 아니라 미루기**다.

| 시점 | 미지정 = 전체 (채택) | 미지정 = CHARGE |
|---|---|---|
| 지금 (`historySource.ts` 있음) | 인출 중복 | 정상 |
| 나중 (그 파일 삭제 후) | 정상 | 🔴 **전체 필터에서 인출이 사라진다** |

나중 쪽이 더 나쁘다 — 중복은 눈에 보이지만 **누락은 안 보인다.** 그리고 프론트 요청 문서가
*"`direction` — 미지정이면 전체"* 라고 명시했다.

#### 그래서 프론트 한 줄을 이 티켓에서 함께 고쳤다

```ts
// fe/src/features/point-charge/lib/historySource.ts — fetchAllCharges
chargeAdapter.getCharges({ page, size: FETCH_SIZE, direction: 'CHARGE' }, signal)
```

**FE 담당자(임지영)의 허락을 받고 고쳤다.** 다른 파트 영역이라 범위를 이 한 줄로 한정했다 —
`historySource.ts` 를 지우는 원래 작업(300건 상한·N+1 요청·서버 페이지네이션 복구)은
**여전히 FE 몫이고 이 티켓에서 하지 않는다.** 그 파일이 사라질 때 이 조건도 함께 사라진다.

> 왜 그 조건이 필요한지를 함수 주석에 적어 두었다. 안 적으면 나중에 "미지정 = 전체인데 왜
> 방향을 굳이 주지" 하고 지우게 된다.

### 5-3. 검색 동작이 미묘하게 달라진다

프론트의 로컬 검색은 금액 **부분** 일치였는데 서버는 **완전** 일치다(§3-2 ③). `historySource.ts` 를 지우는 순간 이 차이가 화면에 나타난다 — `100` 을 쳐서 `10000` 짜리 줄을 찾던 사용자는 빈 목록을 본다.

Swagger 에 적어 두었지만 **프론트 담당자에게 직접 알리는 편이 안전하다.** 시연에서 문제가 되면 raw SQL 로 부분 일치를 구현하는 것이 후속 선택지다.

### 5-4. 2·3단계가 프론트에 요구하는 것 — **없다**

경로도 응답 필드 이름도 프론트가 요청한 그대로다. 파서가 필수로 검사하는 칸(`claimStatus` 포함)을 전부 유지했고, 더한 칸은 무시된다. 즉 **FE 를 한 줄도 고치지 않은 채 참여 내역 화면이 낫는다.**

다만 프론트가 아직 요청 문서에 적어 둔 `totalPool`·`winnerPool`·`rake`(정산 산정 근거, S15P21A503-344)는 **이 티켓 범위가 아니다.** 프론트가 optional 로 파싱하므로 없어도 깨지지 않는다.

### 5-5. 🔴 `entryPrice` 불변성에 기댄 값이 하나 있다

`GET /me/entries` 의 `mileageSpent` 는 저장된 값이 아니라 `quantity × entryPrice` 역산이다(§3-C-2). 지금은 응모 이벤트가 만들어진 뒤 단가를 고치는 경로가 없어 성립한다.

**그 경로가 생기면 지난 응모 줄의 금액이 조용히 달라진다.** 코드가 아니라 데이터가 변하는 종류라 테스트로는 안 잡힌다. 단가 수정 기능을 논의하게 되면 ADR-0008 과 이 문단을 함께 봐야 한다.

### 5-6. 실행하지 못한 검증

- **3단계 두 경로에는 아직 소비 화면이 없다.** `GET /me/mileage-grants` 와 `GET /me/entries` 는 응모 슬라이스(3.x)가 진행되면서 붙는다. 지금은 Swagger 로만 확인했고, 화면의 `마일리지` 축은 "준비 중" 을 띄운다
- **적중률의 성능을 실측하지 않았다.** 정산된 베팅을 다 뽑아 JS 로 세는 구조라(§3-B-4) 건수가 늘면 비용이 는다. 시연 규모에서는 수십 건이라 문제가 없지만, **목록이 커지면 집계를 따로 떼야 한다**
- **실제 체인을 띄우고 확인하지 않았다.** 조회 API 는 DB 만 읽어 체인이 필요 없다. 충전·베팅·수령을 끝에서 끝까지 태우는 검증은 [-161](https://ssafy.atlassian.net/browse/S15P21A503-161)(통합 테스트)의 몫이다
- **적립 합과 잔액을 시연 데이터로 대조하지 않았다.** e2e 가 두 API 의 응답으로 관계식을 확인하지만(§4-1-C), 실제 응모·적립이 쌓인 계정에서는 아직 맞춰 보지 않았다
