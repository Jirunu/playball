# [FE→BE 요청] 내 포인트 원장 목록 — `GET /api/v1/me/point-transactions`

> 작성: 임지영 (FE) · 2026-09-08 · 대상 티켓 [S15P21A503-350](https://ssafy.atlassian.net/browse/S15P21A503-350) `[FE] 내 정보 인출 내역 표시`
> 받는 쪽: 조은진 (BE) · 관련 BE 티켓 [S15P21A503-199](https://ssafy.atlassian.net/browse/S15P21A503-199) `포인트 인출 API와 소각 확정 처리`

---

## ✅ 반영 완료 — 이 문서는 닫혔습니다 (2026-09-09)

[S15P21A503-205](https://ssafy.atlassian.net/browse/S15P21A503-205) 가 **요청을 전부
반영**했습니다. 프론트는 [S15P21A503-401](https://ssafy.atlassian.net/browse/S15P21A503-401)
에서 임시 병합 코드(`lib/historySource.ts`)를 지우고 이 경로 하나로 갈아탔습니다.

| 요청한 것 | 결과 |
|---|---|
| `GET /me/point-transactions` (충전·인출 통합) | ✅ |
| `direction` 필터 | ✅ 빠지면 둘 다 |
| `status` 필터 | ✅ |
| `asset` 필터 | ✅ (`MILEAGE` 는 빈 목록 — 원장이 없다) |
| 검색 `q` | ✅ 해시는 부분 일치, 금액은 **완전 일치** |
| `chainId` · `txHash` · `failReason` | ✅ |

**얻은 것**: 요청이 최대 6번에서 **1번**으로. 300건 상한이 사라져 오래된 내역도 보입니다.

**대조하며 확인한 것 하나** — 응답의 `status` 는 원장 5종(`BURNED` 포함)입니다. 프론트는
목록 줄만 5종으로 넓히고 충전 단건은 4종으로 두었습니다. 화면 문구는 `BURNED` 를 `처리 중`
으로 씁니다.

⚠️ **아래 본문은 요청 당시 기록이라 그대로 둡니다.**

---

## 0. 한 줄 요청

**`point_transactions` 를 방향 구분해서 주는 목록 하나를 만들어 주세요.** 충전·인출을 한
표에서 보여주는데, 지금은 **인출만 실제 API 가 있고 충전 목록은 없어서** 프론트가 두 소스를
임시로 합쳐 돌리고 있습니다.

`GET /me/withdrawals` 응답에 `direction` 만 더한 모양이면 됩니다. **새 컬럼·마이그레이션이
필요 없습니다.**

## 1. 지금 무엇이 막혀 있나

내 정보의 "내역" 표는 이 경로를 부릅니다 — `fe/src/features/point-charge/api/chargeApi.ts`

```
GET /api/v1/me/point-transactions?page=1&size=20&direction=CHARGE&status=COMPLETED&q=…
```

그런데 백엔드 컨트롤러를 훑어보면 그 경로가 없습니다.

```
me                              ← @Get() 하나 (프로필)
me/claims
me/withdrawals                  ← -199 가 만든 인출 목록 (있음)
point-transactions              ← POST charges, GET charges/:id (단건만)
bets · claims · betting-events · raffle-events · auth · admin/* · health
```

**결과**: `.env` 가 `mock` 인 로컬에서는 표가 돌지만, **`fe/Dockerfile` 기본값이 `http` 인
배포 환경에서는 `전체`·`충전` 을 고르면 404 오류 카드가 뜹니다.** (`인출` 필터는
`me/withdrawals` 를 보므로 정상 동작합니다.)

### 1-1. 그동안 프론트가 하고 있는 임시 처리

`fe/src/features/point-charge/lib/historySource.ts` 에서 **두 소스를 각각 상한까지 받아
합치고, 필터·정렬·쪽 나누기를 로컬에서** 합니다.

```
충전 소스(없는 API) + 인출 소스(me/withdrawals)  →  합치고  →  필터  →  최신순  →  쪽 자르기
```

- 소스별 **100건 × 3쪽 = 300건 상한.** 그보다 오래된 내역은 화면에 안 나옵니다
- 첫 조회에 요청이 소스마다 최대 3번 나갑니다
- 서버 페이지네이션을 쓸 수 없습니다 — 두 소스의 `page` 를 섞으면 "3쪽" 이 정의되지 않고,
  `me/withdrawals` 에는 상태·검색 필터가 없어 조건을 걸면 건수가 어긋납니다

🔴 **이 목록이 오면 그 파일을 지우고** 필터·페이지를 서버로 되돌립니다. 시연 규모에서만 버티는
코드라 오래 두고 싶지 않습니다.

## 2. 요청 스펙

### 2-1. 쿼리 파라미터

```http
GET /api/v1/me/point-transactions?page=1&size=20&direction=WITHDRAW&status=COMPLETED
```

| 파라미터 | 값 | 비고 |
|---|---|---|
| `page` | 1부터 | 기본 1 |
| `size` | 정수 | 기본 20, 상한은 BE가 정해 주세요 |
| `direction` | `CHARGE` \| `WITHDRAW` | **미지정이면 전체** (`@app/shared` 의 `POINT_DIRECTIONS` 값) |
| `status` | 원장 상태값 | 미지정이면 전체. 아래 §3-1 질문 |

정렬은 **`createdAt` 최신순**이면 됩니다 (`me/withdrawals` 와 같습니다).

### 2-2. 응답

```json
{
  "items": [
    { "id": "42", "direction": "WITHDRAW", "status": "COMPLETED", "amount": "5000",
      "createdAt": "2026-09-08T01:41:12.482Z", "chainId": 31337,
      "txHash": "0xabc…", "failReason": null }
  ],
  "page": 1, "size": 20, "totalElements": 37, "totalPages": 2
}
```

**`MyWithdrawalItemDto` 에 `direction` 한 칸만 더한 모양입니다.** 페이지 정보가 `data` 안에
들어가는 것도 그대로입니다(`api_convention` §7), `totalPages` 는 0건이면 0 이면 좋겠습니다 —
FE 가 그 값으로 쪽 버튼을 감춥니다.

| 필드 | 타입 | 화면에서 쓰는 곳 |
|---|---|---|
| `id` | `string` (BIGINT) | 행 열쇠 |
| **`direction`** | `'CHARGE' \| 'WITHDRAW'` | **구분 열("충전"/"인출")과 필터** |
| `status` | 원장 상태값 | 상태 배지 |
| `amount` | `string` (정수) | 금액 열 |
| `createdAt` | ISO 8601 | 일시 열 · 정렬 |
| `chainId` | `number \| null` | 탐색기 링크를 만들 체인 |
| `txHash` | `string \| null` | 트랜잭션 열. **`null` 을 실패로 읽지 않습니다** |
| `failReason` | `string \| null` | 실패 줄에 사유를 이어 붙입니다 |

### 2-3. 손댈 곳 (제가 읽은 기준)

`my-withdrawals.controller.ts` 가 이미 같은 모양의 목록을 하고 있어서, 그 옆에 방향 조건만
연 것을 하나 더 두거나(`@Controller('me/point-transactions')`), 기존 서비스 메서드에
`direction` 을 optional 로 받는 형태가 자연스러워 보입니다. **판단은 BE 쪽에 맡깁니다.**

## 3. 물어볼 것 3개

### 3-1. `status` 필터를 어떻게 받나요

`@app/shared/statuses.ts` 가 *"값 하나가 방향에 종속된다 — `PAID` 는 `CHARGE` 에만,
`BURNED` 는 `WITHDRAW` 에만"* 라고 적어 뒀습니다. 그래서 `direction` 없이 `status=PAID` 로
물으면 어떻게 되는지 정해 주세요 — **빈 목록이 정상인지, 400 인지.** FE 는 어느 쪽이든
맞추겠습니다.

(참고로 FE 표는 인출의 `REQUESTED` 를 **충전의 `PAID`(처리 중) 자리로 옮겨** 그립니다.
인출의 `REQUESTED` 는 *접수만 된 상태가 아니라* 차감까지 끝나고 소각 확정을 기다리는
상태이므로, "접수됨" 으로 쓰면 돈이 이미 빠졌다는 사실이 화면에서 사라집니다.)

### 3-2. `me/withdrawals` 와 데이터가 겹칩니다

이 목록이 나오면 `direction=WITHDRAW` 로 같은 줄을 두 경로에서 볼 수 있습니다. 어느 쪽이
좋을지 정해 주세요.

- (a) 둘 다 유지 — 인출 전용은 그대로 두고 이 목록도 인출을 포함
- (b) 이 목록은 충전만 — 인출은 계속 `me/withdrawals` 로 (FE 는 지금처럼 두 소스를 합칩니다)

**(a) 를 권합니다.** 그러면 FE 의 임시 병합 코드가 사라지고 한 번의 호출로 끝납니다.

### 3-3. 경로 이름을 이대로 써도 되나요

FE 가 `me/point-transactions` 를 이미 박아 뒀습니다(`-289`). `me/charges` 처럼 다른 이름이
좋으면 알려 주세요 — 그 이름에 맞추겠습니다.

## 4. 1단계에 넣지 않은 축 — 순서를 정하고 싶습니다

**"API 가 없으면 프론트가 먼저 만들고 백엔드가 그 모양에 맞춘다"** 는 합의(2026-09-08)에 따라
화면에는 이 축들이 이미 있습니다. 다만 데이터가 **다른 테이블**에 있어서, 한 번에 다 요청하면
테이블 4개를 union 하는 일이 됩니다. **1단계(§2)를 먼저 받고 아래는 순서를 정해 주세요.**

| 화면의 칸 | 데이터 위치 | 지금 화면 | 필요해지는 시점 |
|---|---|---|---|
| **"사용"(베팅)** | `bets` | **이 표에 없습니다** — 헤더 `내 베팅`(`/me/bets`)에서 봅니다 | 그 화면의 API 는 [my-bets.md](./my-bets.md) 로 이미 요청 중입니다. **이 원장 목록에는 넣지 않아 주세요** |
| "사용"(응모) | `raffle_entries` | 없음 | 응모 슬라이스(3.x) |
| **자산 P/M** | 마일리지 적립 `mileage_grants` · 사용 `raffle_entries` | `마일리지` 를 고르면 "준비 중" | 응모 슬라이스(3.x) |
| **검색 `q`** (금액·트랜잭션) | 서버 지원 없음 | 로컬 필터로 동작 | 내역이 300건을 넘어 로컬 병합을 못 쓰게 될 때 |

즉 **1단계 요청은 "테이블 4개를 union 해 달라"가 아니라 "원장 하나를 방향 구분해 달라"** 입니다.
2단계에서 사용 내역을 이 표에 합칠지는 화면 설계와 함께 다시 이야기하겠습니다.

## 5. 붙는 순서

1. BE 가 이 목록을 냅니다
2. FE 가 `lib/historySource.ts` 를 지우고 `chargeAdapter.getCharges` 한 번으로 되돌립니다
   (필터·페이지를 서버로 넘김)
3. FE 가 배포 환경에서 `전체`·`충전` 필터를 확인합니다 — 지금 404 가 뜨는 구간입니다

지금 급한 것은 **3번의 배포 결함**입니다. 목록이 늦어지면 FE 가 그 구간만 먼저 감추는
쪽으로 처리하겠습니다.
