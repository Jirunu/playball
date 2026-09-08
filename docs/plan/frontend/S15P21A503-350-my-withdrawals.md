# [S15P21A503-350] 내 정보 인출 내역 표시 — 계획

| | |
|---|---|
| **티켓** | [S15P21A503-350](https://ssafy.atlassian.net/browse/S15P21A503-350) — `[FE] 내 정보 인출 내역 표시` |
| **상위 에픽** | [S15P21A503-97](https://ssafy.atlassian.net/browse/S15P21A503-97) `[DEV] 1.8 사용자는 포인트를 인출한다. (모킹)` |
| **스토리** | [S15P21A503-141](https://ssafy.atlassian.net/browse/S15P21A503-141) Slice 1.8.1 (`implements`) |
| **브랜치** | `feature/S15P21A503-350-my-withdrawals` (develop `e3e7c76` 기준) |
| **담당** | 임지영 |

**완료 기준** (티켓 원문)

1. 내 정보 지갑 카드에 인출 내역을 **금액 · 신청 시각 · 처리 상태 · 트랜잭션 식별자**로 노출한다
2. 충전 내역과 같은 목록 규칙을 쓴다
3. 처리 중 · 성공 · 실패 상태가 인출 건 조회 결과와 일치한다

---

## 1. 왜 이 작업이 필요한가

에픽의 마지막 완료 조건이 *"인출 내역 기록 (3.1 - 내 정보 페이지에서 조회)"* 다. `-349` 가 만든 확인 화면은 **새로고침하면 진행 상태를 잃고**(계획서 §7-3), 폴링 60초 상한에 닿은 건은 *"결과는 내 정보의 인출 내역에서 확인할 수 있습니다"* 라고 안내한다. **그 자리가 아직 없다.** 이 티켓이 그 문장을 사실로 만든다.

## 2. 현재 상태

### 2-1. 🔴 기존 "내역" 섹션은 백엔드에 없는 엔드포인트를 본다

내 정보의 내역 표(`features/point-charge/components/WalletHistory.tsx`, 525줄)는 `GET /api/v1/me/point-transactions` 를 호출한다. **백엔드에 그 컨트롤러가 없다.** 실제로 존재하는 `/me` 하위 목록은 둘뿐이다.

```
be/src/modules/users/users.controller.ts                @Controller('me')            → GET /me
be/src/modules/claims/my-claims.controller.ts           @Controller('me/claims')
be/src/modules/point-transactions/my-withdrawals.controller.ts  @Controller('me/withdrawals')
```

그래서 그 표는 **목업 어댑터에서만 데이터가 나온다.** `http` 로 바꾸면 404 다.

**결론: 인출 내역을 그 표에 합칠 수 없다.** 합치려면 (a) 없는 엔드포인트가 인출 행까지 주도록 백엔드에 요청하거나, (b) 프론트가 두 API 를 합쳐야 하는데 **페이지네이션이 성립하지 않는다**(두 소스의 `page` 를 섞으면 어느 쪽 몇 번째인지 정의할 수 없다).

### 2-2. 인출 목록 API 는 실제로 있다 (`-199`)

```
GET /api/v1/me/withdrawals?page=1&size=20      page 는 1부터, size 상한 있음
→ { items: [{ id, status, amount, createdAt, chainId, txHash, failReason }],
    page, size, totalElements, totalPages }        totalPages 는 0건이면 0
```

`-349` 가 만든 파서(`parseWithdrawalReceipt`)가 `items` 한 줄과 **같은 모양**이다. 단건 조회 응답에 이미 `createdAt`·`failReason` 이 있었다.

### 2-3. 프론트에 있는 것

- `features/point-withdrawal/` — 어댑터 계층 · 파서 · `formatPoint`
- `WalletHistory.tsx` — 목록 규칙의 기준(상태 라벨·색, 트랜잭션 앞 `TX_HEAD = 6` 자 표시, 페이지 이동)
- `MyProfilePage.tsx` — 지갑 카드 · 내역 섹션이 놓인 화면

## 3. 무엇을 할 것인가

### 3-1. 인출 전용 목록을 만든다 (§2-1 때문에 통합이 아니다)

```
features/point-withdrawal/
├─ model/types.ts                    [수정] MyWithdrawalsQuery · MyWithdrawalsPage
├─ api/withdrawalApi.ts              [수정] fetchMyWithdrawals + parseMyWithdrawalsPage
├─ adapters/withdrawalAdapterPort.ts [수정] getWithdrawals(query, signal)
├─ adapters/httpWithdrawalAdapter.ts [수정]
├─ adapters/mockWithdrawalAdapter.ts [수정] 접수한 건 + 씨앗 3줄 (세 상태 전부)
├─ components/MyWithdrawals.tsx      [신규] 목록 카드
└─ index.ts                          [수정] MyWithdrawals export
```

`features/auth/components/MyProfilePage.tsx` [수정] — 기존 내역 섹션 **아래**에 이 카드를 놓는다.

**한 줄에 보여줄 것** (완료 기준 1)

| 칸 | 값 |
|---|---|
| 금액 | `formatPoint(amount)` P |
| 신청 시각 | `createdAt` — `Intl.DateTimeFormat` (날짜 라이브러리 없음) |
| 상태 | `처리 중`(REQUESTED) · `완료`(COMPLETED) · `실패`(FAILED) + 색 |
| 트랜잭션 | 앞 6자 + `…` (`WalletHistory` 와 같은 규칙). 없으면 `-` |

**상태 라벨은 충전과 문구를 맞춘다.** `WalletHistory` 의 `STATUS_LABELS` 가 `PAID: '처리 중'`, `COMPLETED: '완료'`, `FAILED: '실패'` 다. 인출의 `REQUESTED` 가 그 `PAID` 자리(= 처리 중)에 해당한다 — 충전의 `REQUESTED`(접수됨)와 **이름은 같지만 의미가 다르므로** 그대로 옮기지 않는다.

`BURNED` 는 백엔드가 저장하지 않는다(`-199` §2-4). 타입이 `Record<WithdrawStatus, …>` 라 키는 필요하므로 라벨만 두고 **주석으로 "지금은 오지 않는다"** 를 남긴다.

**`txHash === null` 을 실패로 읽지 않는다.** "안 보냈다" 가 아니라 "보냈는지 모른다" 일 수 있다 — `WalletHistory` 가 같은 주석을 달고 있다.

**페이지네이션**: `size = 10` 고정 + 이전/다음. 충전 표에는 크기 선택·필터·검색이 있지만 인출은 건수가 적어 필요 없다. `totalPages === 0`(0건)이면 "인출 내역이 없습니다" 만 보여주고 페이지 이동을 감춘다.

조회라서 `AbortSignal` 을 넘긴다. 상태는 `loading / error / ready` 3분기 (`toErrorView`).

### 3-2. 목업

접수한 건(`-349` 의 `rows` Map)을 최신순으로 내고, 그 뒤에 **씨앗 3줄**을 붙인다 — `REQUESTED`·`COMPLETED`·`FAILED` 를 전부 둔다. 하나라도 빠지면 그 배지·문구는 연동 전까지 한 번도 눌러보지 못한다(`mockBetsAdapter` 가 같은 이유로 세 상태를 둔다). 시각은 호출 시점 기준 상대값으로 만든다 — 고정 문자열은 며칠 뒤 전부 옛 기록으로 굳는다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 정적 | MR 직전 `typecheck` · `lint` 각 1회 (라우트 변경 없음 → `fe:build` 는 생략 가능) |
| 2. 목록 표시 | 내 정보 → 인출 내역에 씨앗 3줄이 상태별 색으로 뜬다 |
| 3. 방금 인출한 건 | `/withdraw` 로 인출 → 내 정보에서 그 건이 맨 위에 |
| 4. 상태 일치 | `10666`(실패 트리거)로 인출 → 목록에 `실패` 로 뜬다 (완료 기준 3) |
| 5. 0건 | 목업 씨앗을 비운 계정(`dohyun`)에서 "인출 내역이 없습니다" |
| 6. 페이지 이동 | 씨앗 + 접수 건이 10건을 넘도록 만들어 다음/이전 |
| 7. 오류 | 목업이 던지게 해 오류 카드 + 오류 번호 |
| 8. 375px | 표가 가로로 넘치지 않는다 |

## 5. 하지 않을 것

- **기존 내역 표에 통합** — §2-1. 백엔드 엔드포인트가 없다
- **필터·검색·페이지 크기 선택** — 충전 표에 있지만 인출에는 건수가 적다
- **트랜잭션 전체 펼치기** — 충전 표에는 있다. 필요해지면 붙인다
- **`GET /me/point-transactions` 문제 해결** — 별도 티켓 (§7-2)
- **폴링** — 목록은 진입할 때 한 번 읽는다. 진행 중인 건을 지켜보는 자리는 `-349` 확인 화면이다

## 6. 남는 것

`-349` 결과 문서 §4-4 의 *"처리 중 새로고침하면 진행 상태를 잃는다"* 가 이 티켓으로 **부분 해소**된다 — 상태를 내역에서 볼 수 있게 된다. 진행 중인 건으로 확인 화면에 다시 들어가는 경로는 만들지 않는다.

## 7. 열린 질문

### 7-1. ~~카드를 어디에 놓을까~~ → 별도 카드로 만들었다가 **통합으로 되돌렸다**

처음에는 기존 내역 표 아래에 별도 카드를 만들어 커밋했다(`bebcb75`). 눈으로 확인한 담당자가 **"인출도 따로 두지 말고 위 내역 표에 다 넣자. 구분에 '인출' 을 넣으면 되겠지"** 로 결정해(2026-09-08) 통합으로 다시 만들었다. §8 참조.

---

## 8. 변경 — 하나의 표로 통합 (2026-09-08 담당자 결정)

§2-1 이 말한 제약(원장 목록 API 가 없다)은 그대로다. 그래서 **프론트가 두 소스를 합친다.**

```
lib/historySource.ts   [신규]  충전·인출을 상한까지 받아 합치고 → 필터·정렬·쪽 나누기
```

| | 방식 |
|---|---|
| 구분 `충전` | 충전 소스만 부른다 |
| 구분 `인출` | 인출 소스만 부른다 |
| 구분 `전체` | 둘 다 받아 `createdAt` 최신순으로 병합 |

**서버 페이지네이션을 쓰지 않는다.** 두 소스의 `page` 를 섞으면 "3쪽" 이 정의되지 않고, 인출 API 에는 상태·검색 필터가 없어 조건을 걸면 건수가 어긋난다. 그래서 각 소스를 **상한(100건 × 3쪽)까지 받아** 로컬에서 자른다. 시연 규모에서는 문제없고 **실서비스 규모에서는 못 쓴다** — 백엔드가 원장 목록을 내주면 이 파일은 사라진다.

함께 정리한 것 (원래 별도 티켓으로 미뤄뒀던 §4-3 · §4-2 의 일부)

- `HISTORY_DIRECTIONS` 를 `CHARGE | SPEND` → **`CHARGE | WITHDRAW`** 로 바꿨다. `@app/shared` 의 `POINT_DIRECTIONS` 와 같아졌고, 파서가 `WITHDRAW` 를 조용히 `CHARGE` 로 떨어뜨리던 문제가 사라졌다
- `사용` 필터를 지웠다 — 베팅은 이 원장에 들어오지 않는다(`bets` 테이블). 서버가 보낼 수 없는 필터가 화면에만 있던 것이다
- 별도 카드(`MyWithdrawals.tsx`)는 지웠다

### 7-2. `GET /me/point-transactions` 가 없다는 사실을 어떻게 처리할까

내 정보의 기존 내역 표가 **`http` 로 전환하면 404 로 죽는다.** 이 티켓 범위는 아니지만 남겨두면 연동하는 날 발견된다. 둘 중 하나를 권한다.

- (A) 백엔드에 그 목록을 요청하는 티켓을 만든다 — 원래 계약대로 충전·사용을 한 표에서 본다
- (B) 그 표도 실제 API 로 쪼갠다 — 충전 목록 API 가 따로 필요하다

**또 하나**: FE 는 내역 축을 `CHARGE | SPEND` 로 두는데 `@app/shared` 의 `POINT_DIRECTIONS` 는 `CHARGE | WITHDRAW` 다. 연동 시점에 어긋난다 — 같은 티켓에서 함께 정리하는 편이 낫다.
