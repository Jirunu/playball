# [S15P21A503-205] 마이페이지 잔액·이력 조회 API — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-205](https://ssafy.atlassian.net/browse/S15P21A503-205) — `[BE] 마이페이지 잔액·이력 조회 API 구현` |
| **상위 에픽** | [S15P21A503-104](https://ssafy.atlassian.net/browse/S15P21A503-104) `[DEV] 3.1 사용자는 자신의 정보를 확인할 수 있다.` |
| **스토리** | [S15P21A503-149](https://ssafy.atlassian.net/browse/S15P21A503-149) `Slice 3.1.1 내 잔액과 이력을 확인한다` |
| **브랜치** | `feature/S15P21A503-205-my-page-history-api` — **아직 만들지 않았다.** [-319](https://ssafy.atlassian.net/browse/S15P21A503-319) 를 마치고 `develop` 에서 딴다 |
| **담당** | 조은진 · 우선순위 Medium · 라벨 BE (스토리 포인트 미지정) |
| **프론트 요청** | [`fe/docs/api/my-point-transactions.md`](../../../fe/docs/api/my-point-transactions.md) (원장 목록) · [`fe/docs/api/my-bets.md`](../../../fe/docs/api/my-bets.md) (참가 내역) |
| **관련** | [-289](https://ssafy.atlassian.net/browse/S15P21A503-289) `[FE] 내 정보 PlayBall 지갑 개편` · [-350](https://ssafy.atlassian.net/browse/S15P21A503-350) `[FE] 내 정보 인출 내역 표시` · [-335](https://ssafy.atlassian.net/browse/S15P21A503-335) `[FE] 내 참가 내역 화면 구현` — **셋 다 완료됐고 목업 위에 서 있다** |

> **개정 (2026-09-08)** — 초안은 백엔드가 계약을 설계해 프론트에 제안하는 구조였다. 그 사이
> FE 가 요청 문서 두 개를 `develop` 에 올렸고, **이 티켓은 그 두 문서에 맞추는 쪽으로 방향을
> 바꾼다.** 초안 §7 의 열린 질문 네 개 중 셋이 그 문서로 답을 얻었고, 완료 기준을 FE 가 정한
> 단계 순서로 다시 쪼갰다. 초안이 "그대로 받을 수 없다" 고 적었던 `direction` 축 문제는
> **FE 가 이미 고쳤다** (§3-1).
>
> **개정 3 (2026-09-08, 4 에서 정정)** — `asset`·`q` 를 **1단계 범위에 넣는다.** FE 가
> `historySource.ts` 를 지우고 어댑터를 직접 부르는 순간 그 두 축이 전선에 실리는데,
> 전역 `ValidationPipe` 가 `forbidNonWhitelisted: true` 라 안 받으면 **400 이 된다**(§3-2).
> 초안 §6 의 *"`q` 를 넣지 않는다"* 는 **FE 가 로컬 필터를 유지한다는 전제**였는데,
> 그 파일이 지워지면 필터도 함께 사라진다. 근거는 §4-3 ⑧.
>
> **개정 4 (2026-09-08)** — 개정 3 이 *"지금 자산 필터를 고르면 400 이 난다"* 로 적었던 것을
> 정정한다. **`historySource.ts` 가 있는 동안에는 그 두 축이 서버로 가지 않는다** —
> `fetchHistoryPage` 가 `fetchAllCharges(signal)` 을 부를 때 쿼리를 넘기지 않고 `matches()`
> 가 로컬에서 거른다. 400 은 **지금이 아니라 그 파일이 지워지는 시점**의 문제다.
> 받기로 한 결정은 그대로 유효하다 — 그때 안 받으면 전환 자체가 막힌다.
>
> **개정 2 (2026-09-08)** — 2단계를 **`GET /me/claims` 의 상태 필터 개방**으로 확정했다.
> 중간에 `GET /me/bets` 신설로 정했다가 되돌렸다 —
> [-196](https://ssafy.atlassian.net/browse/S15P21A503-196) 이 *수령할 수 있는 것만 따로 조회하려고* 만든 의도는
> **`?status=CONFIRMED` 로 그대로 얻어지고**, 참가 내역 화면이 이미 깨져 있어(§1-2-1)
> **BE 배포만으로 낫는 쪽**이 낫기 때문이다. 근거는 §4-3 ⑦.

### 티켓 원문

> Slice 3.1.1. 잔액 2종과 충전 인출 내역, 마일리지 적립 내역, 배팅 이력, 적중률, 응모 이력과 당첨 여부를 반환한다.
> 완료 기준: 배팅 이력에 트랜잭션 식별자를 포함하고 적중률은 집계로 파생하며, 응모 이력 조회 경로를 함께 제공한다.

### 완료 기준 재분해 — 프론트가 정한 단계에 맞춘다

원문의 여섯 항목을 한 번에 내지 않는다. **FE 가 [`my-point-transactions.md`](../../../fe/docs/api/my-point-transactions.md) §4 에서 "1단계 요청은 테이블 4개를 union 해 달라가 아니라 원장 하나를 방향 구분해 달라" 로 범위를 좁혀 주었고**, 나머지는 필요해지는 시점까지 적어 두었다. 그 순서를 그대로 따른다.

| 단계 | 완료 기준 | 낼 것 | 왜 이 순서인가 |
|---|---|---|---|
| **1단계 — 지금** | ② 충전·인출 내역 | `GET /me/point-transactions` | **배포 환경에서 404 가 뜨는 유일한 구간.** FE 가 300건 상한짜리 임시 병합으로 버티는 중 |
| **2단계 — 시연 전** | ④ 배팅 이력 + 트랜잭션 식별자 · **⑤ 적중률** | `GET /me/claims` 상태 필터 개방 + 필드 추가 | **참가 내역 화면이 지금 깨져 있다** — 베팅이 한 건이라도 있으면 오류 카드다 (§1-2-1) |
| **3단계 — 응모 슬라이스(3.x)** | ③ 마일리지 적립 · ⑥ 응모 이력 | `GET /me/mileage-grants` · `GET /me/entries` | FE 화면이 `마일리지` 축에 "준비 중" 을 띄우고 있다 |

① 잔액 2종은 이미 `GET /api/v1/me` 가 낸다([-172](https://ssafy.atlassian.net/browse/S15P21A503-172)). **손대지 않는다.**

> 이 문서는 **1단계를 실행 가능한 수준으로** 적고, 2·3단계는 계약과 순서만 고정한다.
> 단계마다 커밋을 나누되 **티켓은 하나로 간다** (2026-09-08 결정 — 스토리 `-149` 가
> "내 잔액과 이력" 하나로 묶여 있고, 쪼개면 번다운에 같은 일이 세 번 뜬다).

---

## §1 왜 이 작업이 필요한가

### 1-1. 쓰는 길은 다 뚫렸는데 되돌아볼 길이 없다

포인트·마일리지가 움직이는 경로는 전부 열렸다 — 충전([-174](https://ssafy.atlassian.net/browse/S15P21A503-174)), 베팅([-185](https://ssafy.atlassian.net/browse/S15P21A503-185)), 수령([-196](https://ssafy.atlassian.net/browse/S15P21A503-196)), 마일리지 적립([-197](https://ssafy.atlassian.net/browse/S15P21A503-197)), 응모([-202](https://ssafy.atlassian.net/browse/S15P21A503-202)), 인출([-199](https://ssafy.atlassian.net/browse/S15P21A503-199)).

**그런데 "내가 뭘 했는지" 를 돌려주는 API 는 셋뿐이다.** `GET /me`(잔액), `GET /me/claims`(정산·수령 현황, `CONFIRMED` 만), `GET /me/withdrawals`(인출만). 충전 목록도 베팅 이력도 없다.

### 1-2. 프론트가 목업 위에 화면을 지었고, 지금 배포가 깨져 있다

FE 는 **"API 가 없으면 프론트가 먼저 만들고 백엔드가 그 모양에 맞춘다"** 는 합의(2026-09-08)에 따라 화면을 먼저 세웠다. 그 결과 지금 이런 상태다.

| 화면 | 티켓 | 상태 |
|---|---|---|
| 내 정보 "내역" 표 | [-289](https://ssafy.atlassian.net/browse/S15P21A503-289) · [-350](https://ssafy.atlassian.net/browse/S15P21A503-350) | **배포에서 `전체`·`충전` 필터가 404.** `인출` 만 동작 |
| 내 참가 내역 | [-335](https://ssafy.atlassian.net/browse/S15P21A503-335) | **베팅이 한 건이라도 있으면 오류 카드.** 아래 1-2-1 |

[`fe/src/features/point-charge/lib/historySource.ts`](../../../fe/src/features/point-charge/lib/historySource.ts) 가 **두 소스를 각각 상한까지 받아 로컬에서 합치고, 필터·정렬·쪽 나누기를 클라이언트에서** 한다. 대가가 그 파일 주석에 그대로 적혀 있다.

- 소스별 100건 × 3쪽 = **300건 상한.** 그보다 오래된 내역은 화면에 안 나온다
- 첫 조회에 요청이 소스마다 최대 3번
- **서버 페이지네이션을 쓸 수 없다** — 두 소스의 `page` 를 섞으면 "3쪽" 이 정의되지 않고, `me/withdrawals` 에는 상태·검색 필터가 없어 조건을 걸면 건수가 어긋난다

> 🔴 FE 가 *"백엔드가 원장 목록을 내주면 이 파일은 사라진다"* 라고 적어 두었다.
> **1단계의 완료는 그 파일이 지워지는 것이다.**

#### 1-2-1. 참가 내역 화면은 목업이 아니라 **깨진 상태**다

[`my-bets.md`](../../../fe/docs/api/my-bets.md) §4·§5 는 *"급하지 않습니다 … 목업으로 만든
화면은 `VITE_BETS_ADAPTER=mock` 에서만 돕니다"* 라고 적었다. **그 전제가 실제 설정과 다르다.**

| 자리 | 값 |
|---|---|
| [`fe/Dockerfile:34`](../../../fe/Dockerfile) | `ARG VITE_BETS_ADAPTER=http` |
| `fe/.env:28` | `VITE_BETS_ADAPTER=http` |
| `fe/.env.example:10` | `mock` — **여기만 목업이다** |
| `infra/docker-compose.yml` | 이 값을 덮지 않는다 |

즉 화면이 실제 API 를 부르고 있고, 부르는 곳은 `GET /api/v1/me/claims` 다
([`betsApi.ts`](../../../fe/src/features/bets/api/betsApi.ts) 의 `MY_BETS`). 두 군데서 깨진다.

**① 상태 필터를 누르면 400.** `ListMyClaimsQueryDto` 에는 `page`·`size` 뿐인데
[`bootstrap.ts:35`](../../../be/src/bootstrap.ts) 가 `whitelist: true, forbidNonWhitelisted: true`
다 — `?status=QUEUED` 는 `VALIDATION_FAILED` 400 이다.

**② 필터를 안 눌러도 목록이 죽는다.** 200 이 와도 `MyClaimItemDto` 에 `betStatus`·`createdAt`
이 없는데 `parseMyBetResponse` 가 둘 다 필수로 검사한다 →
`TypeError('내 참가 내역 응답 형식이 올바르지 않습니다.')`.

> ⚠️ **빈 배열은 통과한다** — `items.map()` 이 안 돌기 때문이다. 그래서 **베팅이 없는 계정에서만
> 화면이 뜨고, 한 건이라도 걸면 오류 카드로 바뀐다.** 시연 계정으로 처음 들어가면 멀쩡해
> 보이다가 베팅하고 돌아오면 깨지는 모양이라 눈치채기 어렵다.

**2단계는 새 기능이 아니라 이 고장을 고치는 일이다.** 그리고 경로를 그대로 두기로 했으므로
**BE 배포만으로 낫는다** — FE 는 한 줄도 고치지 않는다 (§4-3 ⑦).

### 1-3. `api_convention` 이 이 티켓의 이름을 이미 적어 두었다

[`docs/api_convention.md`](../../api_convention.md) §1 의 표가 `3.1 내 정보` 를 `GET /me`, `GET /me/bets`, `GET /me/claims`, `GET /me/entries` 로 적었고, 그 아래 정정 블록이 소유권까지 나눠 두었다.

> `GET /me/claims` 는 원문에 없던 항목이다 — `-196` 이 추가했다. 정산·수령 현황 전용이며,
> **참여 이력 전체(`GET /me/bets`, 거절된 베팅 포함)는 S15P21A503-205 의 몫이다.**
> 응답 필드가 서로 달라 하나로 합치지 않았다.

**FE 는 정반대를 요청했다** — *"새 엔드포인트를 만들지 말고 `me/claims` 의 고정 필터를 열어 주세요"*.

**FE 요청을 따르기로 했다** (§4-3 ⑦). 그러면 이 표의 `GET /me/bets` 줄과 정정 블록을
**`GET /me/claims` 가 두 축을 겸한다** 로 고쳐야 한다 — 컨벤션 수정은 팀 합의 사항이므로
**MR 에 함께 올려 리뷰에서 확인받는다.**

---

## §2 현재 상태

### 2-1. 완료 기준별로 무엇이 있고 무엇이 없는가

| 완료 기준 | 데이터 원본 | API | 단계 |
|---|---|---|---|
| ① 잔액 2종 | `users.pointBalance` · `users.mileageBalance` | ✅ `GET /api/v1/me` ([-172](https://ssafy.atlassian.net/browse/S15P21A503-172)) | — |
| ② 충전 내역 | `point_transactions` (`direction='CHARGE'`) | ❌ 단건뿐 (`GET /point-transactions/charges/{id}`, [-277](https://ssafy.atlassian.net/browse/S15P21A503-277)) | **1** |
| ② 인출 내역 | `point_transactions` (`direction='WITHDRAW'`) | ⚠️ `GET /me/withdrawals` 가 있다 ([-199](https://ssafy.atlassian.net/browse/S15P21A503-199)) — 중복 정리는 §4-3 ② | **1** |
| ④ 배팅 이력 | `bets` (`txHash`·`chainId` 컬럼 있음) | ❌ `GET /me/claims` 는 `CONFIRMED` 만 담고 베팅 해시를 안 준다 | **2** |
| ③ 마일리지 적립 내역 | `mileage_grants` | ❌ 없음 | **3** |
| ⑥ 응모 이력·당첨 | `raffle_entries` · `raffle_winners` | ❌ 없음 (`GET /raffle-events/{id}/draw-result` 의 `myResult` 는 **이벤트 하나 기준**) | **3** |
| ⑤ 적중률 | `bets` × `betting_events.winningOptionIndex` | ❌ 없음 | **2** |

### 2-2. `GET /me/claims` 로 참가 내역을 채울 수 있는가 — FE 가 코드를 읽고 정리해 줬다

[`my-bets.md`](../../../fe/docs/api/my-bets.md) §1 의 표를 옮긴다. **확인해 보니 넷 다 맞다.**

| `-335` 가 필요한 것 | `me/claims` 현재 | |
|---|---|---|
| 경기·선택지·금액 | ✅ `eventTitle` · `optionLabel` · `amount` | 그대로 쓴다 |
| **처리 상태** (`QUEUED`/`CONFIRMED`/`REJECTED`) | ❌ **`CONFIRMED` 만** | [`claims.service.ts:247`](../../../be/src/modules/claims/claims.service.ts) `where = { userId, status: CONFIRMED }` |
| **참가 시각** | ❌ 필드 없음 | `orderBy: { createdAt: 'desc' }` 로 정렬만 하고 응답에 없다 |
| **베팅 트랜잭션 식별자** | ⚠️ `claimTxHash` 는 **수령** tx | 베팅이 기록된 tx 가 아니다 — 완료 기준 ④ 가 요구하는 것이 이것이다 |

**사용자에게 어떻게 보이나**: 베팅을 걸고 접수됨을 본 사용자가 내역 화면에 가면 **자기 베팅이 없다.** 확정될 때까지(수 초~수십 초) 안 보이고, **거절된 건은 영원히** 안 보인다. 포인트는 빠졌다 돌아오는데 그 사이 기록이 어디에도 없다.

즉 완료 기준 ④ 가 요구하는 것은 **고정 필터를 여는 것 + 필드 추가**다. 그 둘이면 같은 경로가
참가 축(`?status=` 미지정)과 수령 축(`?status=CONFIRMED`)을 **값 하나로 갈라 준다** (§4-3 ⑦).

### 2-3. 마일리지는 반쪽이다 — ADR-0008 이 그렇게 정했다

[ADR-0008](../../adr/0008-mileage-ledger-decision.md)([-312](https://ssafy.atlassian.net/browse/S15P21A503-312), 2026-09-07 승인)이 **마일리지 차감 원장을 두지 않기로** 확정했다.

| | 저장 형태 |
|---|---|
| 적립 `+` | `mileage_grants` 에 **금액 스냅샷**으로 남는다 (`betId` UNIQUE) |
| 차감 `−` | **원장이 없다.** `raffle_entries.quantity × raffle_events.entryPrice` 로 역산한다 |

완료 기준이 요구하는 것은 **"마일리지 적립 내역"** 뿐이다(③). 차감은 요구하지 않는다 — 응모 이력(⑥)이 그 자리를 겸한다. 둘 다 3단계이므로 이 문서에서는 계약만 고정한다.

> ⚠️ ADR-0008 은 *"마일리지 내역 조회 화면(소비자)이 존재하지 않는 상황"* 을 결정 근거로 들었다. **3단계가 그 전제를 깨는 첫 소비자다.** 결정을 뒤집지는 않는다 — 역산이 성립하는 것은 `entryPrice` 가 불변이기 때문이고 그 불변성은 유지된다.

### 2-4. 모듈 경계는 이 설계를 막지 않는다

[`.dependency-cruiser.cjs`](../../../be/.dependency-cruiser.cjs) 의 `no-cross-module-import` 가 `src/modules/*` 사이의 직접 import 를 error 로 막는다. **막는 것은 코드 import 이지 테이블 조회가 아니다** — `claims` 모듈은 자기 테이블이 하나도 없이 `bets`·`betting_events` 를 읽고 있다.

1단계는 `point-transactions` 모듈 안에서 끝나고, 2단계도 `claims` 모듈 안에서 끝난다.
**양쪽 다 새 import 가 없다.**

> 이것이 §4-3 ⑦ 에서 `GET /me/bets` 신설을 접은 이유 중 하나다. 수령 판정 함수
> `resolveClaimStatus` 는 [`claim-status.ts`](../../../be/src/modules/claims/claim-status.ts) 에
> 있어서, `bets` 모듈에서 부르면 **`no-cross-module-import` 에 걸린다.** 그러면 컨트롤러를
> `claims` 모듈에 두거나(이름이 어긋난다) 그 파일을 `common/` 으로 옮겨야(-196 의 파일을
> 건드린다) 했다. 같은 경로에 남기면 셋 다 생기지 않는다.

---

## §3 프론트 계약 — 지금 어디까지 맞았나

### 3-1. 초안이 걱정한 것은 FE 가 이미 고쳤다

초안 §3-2 는 FE 의 `direction` 축이 원장 방향과 달라서 **인출 5,000P 가 "충전 5,000P" 로 조용히 표시된다**고 적었다. 그 사이 [-350](https://ssafy.atlassian.net/browse/S15P21A503-350) 이 머지되며 FE 가 축을 원장에 맞췄다.

```ts
// fe/src/features/point-charge/model/types.ts:81 — 지금
export const HISTORY_DIRECTIONS = ['CHARGE', 'WITHDRAW'] as const   // = @app/shared 의 POINT_DIRECTIONS
```

**`SPEND` 축이 사라졌다.** 요청 문서 §2-1 도 `direction` 을 `CHARGE | WITHDRAW` 로, *"미지정이면 전체 (`@app/shared` 의 `POINT_DIRECTIONS` 값)"* 로 적었다. 서버가 원장 값을 그대로 내면 된다 — **변환이 없다.**

같은 이유로 초안이 A안(서버가 네 테이블을 union)의 비용으로 들었던 **ID 충돌**(`api_convention` §5 의 접두사 미채택)과 **raw SQL 페이지네이션**도 사라졌다. FE 가 1단계를 "원장 하나" 로 좁혔기 때문에 union 자체를 하지 않는다.

### 3-2. 축이 둘 더 있다 — **받지 않으면 400 이 난다**

FE 의 쿼리 타입에는 축이 둘 더 있다 (`fe/src/features/point-charge/model/types.ts`).

| 축 | FE 값 | 언제 실리나 |
|---|---|---|
| `asset` | `POINT` \| `MILEAGE` | 자산 필터가 "전체" 가 아닐 때 ([`WalletHistory.tsx:149`](../../../fe/src/features/point-charge/components/WalletHistory.tsx)) |
| `q` (FE 내부명 `keyword`) | 금액·해시 부분 일치 | 검색어가 빈 문자열이 아닐 때 ([`chargeApi.ts:147`](../../../fe/src/features/point-charge/api/chargeApi.ts)) |

**둘 다 받아야 한다.** 서버가 모르는 파라미터가 조용히 무시될 거라고 넘겨짚으면 안 된다 —
[`bootstrap.ts:36`](../../../be/src/bootstrap.ts) 의 전역 `ValidationPipe` 가
`forbidNonWhitelisted: true` 다.

```
자산 "포인트" 선택   → asset=POINT    → 400 VALIDATION_FAILED
자산 "마일리지" 선택 → asset=MILEAGE  → 400   ("준비 중" 문구가 떠야 하는 자리다)
검색어 입력          → q=10000       → 400
```

⚠️ **다만 그것은 지금이 아니라 `historySource.ts` 가 지워지는 시점의 이야기다.** 그 파일이
있는 동안에는 `fetchHistoryPage` 가 `fetchAllCharges(signal)` 을 **쿼리 없이** 부르고
`matches()` 가 로컬에서 거르므로, 두 축이 애초에 전선에 실리지 않는다.

**그래도 지금 받아 둔다.** 안 받으면 FE 가 어댑터를 직접 부르도록 되돌리는 순간 전환이
막히고, 그 시점에 서버를 다시 고쳐야 한다. 처리 방식은 §4-3 ⑧.

### 3-3. 조용히 틀리는 함정 — 응답을 만들 때 여기서 실수한다

요청 문서 두 개에 흩어져 있는 것을 모았다. **전부 예외가 나지 않고 화면만 틀리는 종류다.**

| # | 함정 | 지켜야 할 것 |
|---|---|---|
| ① | `txHash: null` 을 **실패로 읽지 않는다** | FE 가 명시했다. `null` 은 "안 보냈다" 가 아니라 "보냈는지 모른다" 일 수 있다 — [-199](https://ssafy.atlassian.net/browse/S15P21A503-199) 의 `MyWithdrawalItemDto` 주석이 이미 그렇게 적었다 |
| ② | **`chainId` 를 줄마다 내린다** | 없으면 FE 가 `VITE_CHAIN_ID` 로 가정하는데, 개발 중 체인을 오간 기록이 섞이면 **탐색기 링크가 틀린 체인을 가리킨다.** 충전 내역이 이미 그 문제로 줄마다 받는다 |
| ③ | `totalPages` 는 **0건이면 0** | FE 가 그 값으로 쪽 버튼을 감춘다 |
| ④ | 인출 `REQUESTED` 의 뜻 | **접수만 된 상태가 아니라 차감까지 끝나고 소각 확정을 기다리는** 상태다. 그래서 FE 표는 이것을 충전의 `PAID`(처리 중) 자리에 그린다. Swagger 설명을 "접수됨" 으로 쓰면 안 된다 |
| ⑤ | **`BURNED` 를 응답에 싣지 않는다** | FE 의 `parseChargeResult` 가 `CHARGE_STATUSES`(`REQUESTED`·`PAID`·`COMPLETED`·`FAILED`)로 응답 `status` 를 검증한다 — `BURNED` 가 오면 **`TypeError` 로 표 전체가 죽는다.** [-199](https://ssafy.atlassian.net/browse/S15P21A503-199) 결정 3 이 그 값을 DB 에 저장하지 않기로 했으니 원장 값을 그대로 내면 안전하다. **가공해서 만들어 넣지 않는다** |
| ⑥ | `claimTxHash` ≠ 베팅 tx | 2단계에서 완료 기준 ④ 가 요구하는 것은 **베팅이 기록된** 해시다. 이름을 나눈다 (`betTxHash`) |

---

## §4 무엇을 할 것인가

### 4-1. 1단계 — `GET /api/v1/me/point-transactions`

경로·응답 모양은 [`my-point-transactions.md`](../../../fe/docs/api/my-point-transactions.md) §2 를 **그대로** 쓴다. FE 가 이미 박아 둔 경로이고(`chargeApi.ts`), `api_convention` §1 의 `/me` 하위·복수형 규칙과도 맞는다.

```http
GET /api/v1/me/point-transactions?page=1&size=20&direction=CHARGE&status=COMPLETED
```

| 파라미터 | 값 | 기본 |
|---|---|---|
| `page` | 1부터 | 1 |
| `size` | 1–100 | 20 |
| `direction` | `CHARGE` \| `WITHDRAW` (`POINT_DIRECTIONS`) | **미지정 = 전체** |
| `status` | `POINT_TRANSACTION_STATUSES` | **미지정 = 전체** |
| `asset` | `POINT` \| `MILEAGE` | 미지정 = 전체. `MILEAGE` 는 **빈 목록** (§4-3 ⑧) |
| `q` | 금액 또는 트랜잭션 해시 | 미지정 = 안 좁힌다 (§4-3 ⑧) |

정렬은 `createdAt` 최신순 고정. `sort` 파라미터를 두지 않는다.

응답 항목은 **`MyWithdrawalItemDto` 에 `direction` 한 칸을 더한 모양**이다.

```
id          string             BIGINT 이라 문자열
direction   CHARGE|WITHDRAW    ← 새 칸. 구분 열("충전"/"인출")과 필터
status      PointTransactionStatus
amount      string
createdAt   string (ISO 8601)
chainId     number|null        ← §3-3 ②
txHash      string|null        ← §3-3 ①
failReason  string|null
```

페이지 봉투는 `items` · `page` · `size` · `totalElements` · `totalPages` (`api_convention` §7, `data` 안에 들어간다).

### 4-2. 1단계 파일

```
be/src/modules/point-transactions/
├─ my-point-transactions.controller.ts            ← 신규  @Controller('me/point-transactions')
├─ point-transactions.service.ts                  ← 메서드 추가 listMyPointTransactions
├─ dto/list-my-point-transactions.query.dto.ts    ← 신규  page·size·direction·status
├─ dto/my-point-transactions.response.dto.ts      ← 신규  항목 + 페이지
└─ point-transactions.module.ts                   ← 컨트롤러 등록

be/test/
└─ my-point-transactions.e2e-spec.ts              ← 신규
```

**같은 모듈 안이고 새 모듈이 없다.** `MyWithdrawalsController` 가 이미 `/me/withdrawals` 로 같은 배치를 하고 있어 새 패턴이 아니다. 조회 조건이 기존 `listMyWithdrawals` 와 `direction` 하나만 다르므로 **기존 메서드에 `direction?` 을 optional 로 받게 합칠지 따로 둘지는 구현 시 판단한다** — FE 도 *"판단은 BE 쪽에 맡깁니다"* 라고 적었다.

### 4-3. 정한 것 — 프론트 요청 문서가 근거다

#### ① `status` 를 `direction` 없이 물으면 **빈 목록**이다 (400 이 아니다)

`@app/shared/statuses.ts` 가 *"`PAID` 는 `CHARGE` 에만, `BURNED` 는 `WITHDRAW` 에만"* 이라고 적어 두어서, `direction` 없이 `status=PAID` 로 물으면 어떻게 되는지 FE 가 물었다.

**빈 목록으로 간다.** 근거:

- 두 파라미터는 **필터 축**이고, 축을 겹치면 교집합이다. 교집합이 비는 것은 오류가 아니다
- `direction` 미지정 = 전체와 **같은 규칙**이다. 한쪽만 400 을 내면 규칙이 둘이 된다
- 400 을 내려면 서버가 값→방향 매핑표를 들고 있어야 한다. 지금 그 종속성은 `statuses.ts` **주석에만** 있다 — 코드로 옮기면 같은 표를 두 곳에서 관리하게 된다

단, **집합 밖의 값**(`status=FOO`)은 그대로 400 `VALIDATION_FAILED` 다. DTO 가 `POINT_TRANSACTION_STATUSES` 로 검증한다.

#### ② `GET /me/withdrawals` 는 **남긴다** — 인출이 두 경로에서 보인다

FE 가 (a) 를 권했고 초안도 (a) 였다. 같은 판단이다.

- 이 목록에서 인출을 빼면 **완료 기준 ② 를 못 채우고**, FE 의 임시 병합 코드가 살아남는다
- `/me/withdrawals` 를 지우면 [-199](https://ssafy.atlassian.net/browse/S15P21A503-199) 가 방금 만든 것을 지우는 일이고 결과 문서까지 고쳐야 한다. 단건(`{id}`)은 폴링에 필요해 어차피 남는다
- **응답 DTO 가 달라 소비처가 갈린다** — 인출 화면은 인출만 보고, 지갑 내역 표는 통합을 본다

> 같은 데이터에 경로가 둘이라는 사실을 **양쪽 Swagger 설명에 적는다.**

#### ③ 응답에 잔액을 싣지 않는다

`/me/claims`·`/me/withdrawals`·`charges/{id}` 가 전부 같은 판단을 적어 두었다. **잔액의 정본은 `GET /me` 하나다.** 두 곳이 잔액을 말하면 인덱서가 원장 줄과 잔액을 한 트랜잭션으로 바꾸는 사이에 어긋난 값이 나간다.

#### ④ 페이지 기본값·상한을 기존과 맞춘다

`page` 기본 1, `size` 기본 20, 최대 100. 초과는 400 `VALIDATION_FAILED`. `ListMyClaimsQueryDto`·`ListMyWithdrawalsQueryDto` 와 같은 값이다. FE 가 *"상한은 BE 가 정해 주세요"* 라고 열어 두었다.

#### ⑤ 남의 것은 403 이 아니라 404 로 가린다

`/me` 하위라 소유권 검사가 `WHERE userId = ?` 하나로 끝난다. 단건 조회를 새로 만들지 않으므로 노출 지점이 없다.

#### ⑥ 적중률의 정의 (완료 기준 ⑤)

```
분모 = status='CONFIRMED' AND event.status='SETTLED' 인 내 베팅 수
분자 = 그 중 bet.optionIndex = event.winningOptionIndex 인 것
적중률 = 분모가 0이면 null, 아니면 분자 / 분모
```

- **`payoutAmount > 0` 으로 판정하지 않는다.** 취소된 경기는 원금이 환불되어 `payoutAmount` 가 양수인데 적중이 아니다
- **분모에서 취소 경기를 뺀다.** 경기가 없던 일이 됐으므로 맞고 틀리고가 없다
- **분모에서 `QUEUED`·`REJECTED` 를 뺀다.** 체인에 들어가지 않은 베팅이다
- **분모가 0이면 `0` 이 아니라 `null` 이다.** `0%` 는 "다 틀렸다" 이고 `null` 은 "아직 판정할 것이 없다" 다
- 적중자 0명 정산([-290](https://ssafy.atlassian.net/browse/S15P21A503-290))에서도 그대로 성립한다 — 분자가 0이다
- **비율을 저장하지 않는다.** 완료 기준 ⑤ 의 *"집계로 파생"* 이 이것이다

##### 어디에 싣나 — 요약 전용 엔드포인트를 따로 만들지 않는다

**목록 응답 봉투에 얹는다** (2026-09-08 결정). 별도 엔드포인트를 내면 **지금은 부르는 화면이
없어 죽은 경로**가 되고, 봉투에 얹으면 FE 가 나중에 필요할 때 이미 손에 들고 있다.

- **필터·페이지와 무관한 전체 기준이다.** `?status=QUEUED` 로 걸러도 적중률은 내 전적 전체를
  가리킨다 — 한 쪽만의 적중률은 의미가 없다
- 대가는 **쪽을 넘길 때마다 같은 값을 다시 세는 것**이다. `count` 두 번이라 시연 규모에서는
  무시할 수준이다. 목록이 커져 이것이 보이면 그때 `/summary` 로 뗀다
- **행 단위 `isHit` 도 함께 낸다.** 서버가 이미 `winningOptionIndex` 를 아는데 FE 가 다시
  비교하게 할 이유가 없다 — 확인해 보니 FE 에 그 파생 코드가 아직 없다

> 🔵 **둘 다 지금 소비처가 없다.** FE 가 화면을 만들면서 쓰고, 안 쓰면 코드 정리 때 지운다
> (2026-09-08 합의). 지울 때 근거가 되도록 이 문단을 남긴다.

#### ⑦ 참가 내역은 `GET /me/claims` 의 상태 필터를 열어서 낸다

**FE 요청 그대로 간다.** 중간에 `GET /me/bets` 신설로 정했다가 되돌렸다 — `-196` 이
*수령할 수 있는 것만 따로 조회하려고* 범위를 좁힌 의도는 **`?status=CONFIRMED` 로 그대로
얻어지고**, 경로를 바꾸면 치르는 값이 더 크다.

| | **(a) 필터를 연다** ← 채택 | (b) `/me/bets` 신설 |
|---|---|---|
| FE 수정 | **0 줄** | 두 줄 (경로 상수 + `claimStatus` 필수 검사) |
| 지금 깨진 화면(§1-2-1) | **BE 배포만으로 낫는다** | FE 가 고칠 때까지 깨진 채로 남는다 |
| `-196` 의 수령 전용 뷰 | `?status=CONFIRMED` 로 유지 | 경로로 유지 |
| `claimStatus` | **그대로 싣는다** | 빼야 한다 |
| 모듈 경계 | 문제 없음 — `claims` 모듈 안 | `resolveClaimStatus` 를 못 가져온다 (§2-4) |
| `api_convention` §1 | 표의 `/me/bets` 줄을 정정해야 한다 | 표 그대로 |

**§1-2-1 이 이 결정을 바꿨다.** 화면이 이미 깨져 있으므로, 배포 한 번으로 낫는 쪽이
컨벤션 표 한 줄보다 값이 크다.

##### 계약

- **`status` 쿼리를 추가한다** — `QUEUED`·`CONFIRMED`·`REJECTED`. **미지정 = 전체.**
  1단계의 `direction` 규칙과 같다
- **기본값을 전체로 열어도 깨지는 소비처가 없다.** 이 목록을 부르는 곳은
  [`MyBetsPage.tsx:74`](../../../fe/src/features/bets/components/MyBetsPage.tsx) 하나이고
  `getMyBets({ page, size })` 로 **status 없이** 부른다 — 그게 곧 참가 내역이 원하는 화면이다.
  수령 화면은 목록을 쓰지 않고 단건(`/me/claims/{eventId}`)과 인텐트만 쓴다
- **`claimStatus` 를 `ClaimStatus | null` 로 넓힌다.** `QUEUED`·`REJECTED` 행은 수령할 것이
  없으므로 `null` 이다. FE 파서가 `string | null` 을 받으므로 **그대로 통과한다**
- **[`claim.e2e-spec.ts`](../../../be/test/claim.e2e-spec.ts) 의 `GET /me/claims` 기대값을 고친다** —
  이 변경으로 깨지는 것은 이것 하나다. `?status=CONFIRMED` 를 명시하도록 바꾼다
- **[`list-my-claims.query.dto.ts`](../../../be/src/modules/claims/dto/list-my-claims.query.dto.ts) 의
  주석을 고친다.** *"상태 필터를 두지 않는다"* 가 더 이상 사실이 아니다. 다만 그 주석이 든
  경고는 살린다 — **폴링에 이 목록을 쓰지 않는다**(`?status=CLAIMING` 으로 폴링하면 확정되는
  순간 행이 사라져 프론트가 추측해야 한다). 폴링은 단건 조회가 맡는다

> `api_convention` §1 표의 `GET /me/bets` 줄과 그 아래 정정 블록(*"참여 이력 전체는 205 의 몫"*)을
> **`GET /me/claims` 가 두 축을 겸한다** 로 고쳐야 한다. **MR 에 함께 올려 리뷰에서 확인받는다.**

#### ⑧ `asset` 과 `q` 를 1단계에서 받는다

§3-2 가 이유다 — 안 받으면 무시되는 것이 아니라 **400 이 난다.** (지금이 아니라
`historySource.ts` 가 지워지는 시점부터다.)

##### `asset` — 받되 `MILEAGE` 는 빈 목록

| 값 | 응답 |
|---|---|
| 미지정 | 원장 전체 |
| `POINT` | 원장 전체 — **지금 이 표의 줄은 전부 포인트다** |
| `MILEAGE` | **빈 목록** (0건) |

`MILEAGE` 를 0건으로 주는 것이 사실이다. 마일리지에는 원장이 없고(ADR-0008), 적립은
`mileage_grants` 라는 **다른 표**에 있다 — 이 목록이 줄 수 있는 마일리지 줄이 0개다.

그리고 그것이 화면과 맞물린다. `WalletHistory.tsx` 의 `notReady = asset === 'MILEAGE'` 가
**목록이 비었을 때** *"마일리지 내역은 준비 중입니다"* 를 띄운다 — 400 을 주면 그 자리에
오류 카드가 뜬다. 3단계에서 `/me/mileage-grants` 가 생기면 FE 가 그 축을 그쪽으로 돌린다.

##### `q` — 실제로 좁힌다. 다만 금액은 완전 일치다

초안 §6 은 *"`q` 를 넣지 않는다"* 였다. 그 판단은 **FE 가 로컬 필터를 유지한다**는 전제
위에 있었는데, 1단계가 나가면 `historySource.ts` 가 지워지고 **그 필터도 함께 사라진다.**
서버가 안 좁히면 검색창이 죽는다.

FE 의 로컬 판정은 이랬다 ([`historySource.ts:96`](../../../fe/src/features/point-charge/lib/historySource.ts)).

```ts
const haystack = `${row.amount} ${row.txHash ?? ''}`.toLowerCase()
if (!haystack.includes(query.keyword.toLowerCase())) return false
```

**서버는 이것을 그대로 재현하지 않는다.** `amount` 가 `BigInt` 컬럼이라 문자열 부분 일치를
걸려면 `CAST(amount AS TEXT) LIKE …` 가 필요하고, 그건 **이 저장소에 아직 없는 raw SQL** 을
들이는 일이다(`$queryRaw`). 목록·집계·페이지네이션이 전부 Prisma 위에 있는데 이 한 조건
때문에 패턴을 바꾸지 않는다.

| 입력 | 서버 판정 |
|---|---|
| `0xabc…` | `txHash` **부분 일치** (대소문자 무시) |
| `10000` (숫자만) | `amount` **완전 일치** OR `txHash` 부분 일치 |
| 그 외 | `txHash` 부분 일치만 |

차이는 **금액 부분 일치 하나다** — `100` 을 쳐서 `10000` 을 찾던 동작이 사라진다.
검색창 placeholder 가 `10000 또는 0xabc` 라 두 용법은 그대로 덮이고, 금액 부분 일치는
자릿수가 겹치는 줄을 광범위하게 물어 와 오탐이 많다. **이 차이를 Swagger 에 적는다.**

> 숫자가 `BigInt` 범위를 넘으면 금액 조건을 붙이지 않는다 — Postgres `bigint` 비교에서
> 넘치면 조회 자체가 실패한다. `common/bigint-range.ts` 의 `MAX_BIGINT` 로 거른다.

### 4-4. 2·3단계 계약 (지금은 고정만 한다)

**2단계 — 참가 내역.** `GET /api/v1/me/claims` 에 상태 필터를 열고 필드를 더한다 (§4-3 ⑦).
이름은 [`my-bets.md`](../../../fe/docs/api/my-bets.md) §2 가 요청한 그대로다 — **FE 수정이 없다.**

```
GET /api/v1/me/claims?page=1&size=20&status=QUEUED     status 미지정 = 전체 (새 파라미터)

그대로 두는 것 (12칸)
  eventId · eventTitle · eventStatus · optionIndex · optionLabel · amount ·
  winningOptionIndex · settledAt · payoutAmount · claimedAt · claimTxHash ·
  claimStatus  ← 타입만 ClaimStatus|null 로 넓힌다 (QUEUED·REJECTED 행은 null)

더하는 것
  betStatus     QUEUED|CONFIRMED|REJECTED   ← 화면 상태 배지. eventStatus 와 다른 축
  createdAt     string (ISO 8601)           ← 완료 조건의 "참가 시각"
  betTxHash     string|null                 ← 완료 기준 ④. claimTxHash 와 다르다
  chainId       number|null                 ← §3-3 ②
  rejectReason  string|null                 ← @app/shared 의 REJECT_REASONS 값
  isHit         boolean|null                ← 완료 기준 ⑤. 정산 전이면 null

봉투에 더하는 것 (items 와 나란히, 필터·페이지와 무관한 전체 집계)
  hitRate       number|null   ← 완료 기준 ⑤. 소수 4자리. 분모 0이면 null
  settledBets   number        ← 분모. 판정이 끝난 내 베팅 수
  hitBets       number        ← 분자
```

- **새 컨트롤러·모듈이 없다.** `claims` 모듈 안에서 쿼리 DTO 한 칸, `CLAIM_SELECT` 몇 칸,
  응답 DTO 몇 칸이 늘어난다
- `status` 미지정 = 전체. 1단계의 `direction` 규칙과 같다
- 수령 전용 뷰가 필요하면 `?status=CONFIRMED` 다 — `-196` 의 범위가 값 하나로 표현된다
- 정렬·페이지 규칙은 1단계와 같다 (`createdAt` 최신순, `size` 최대 100)
- **`isHit` 은 `null` 이 세 번째 값이다** — 정산 전·취소·`QUEUED`/`REJECTED` 는 `false` 가
  아니라 `null` 이다. `false` 는 "틀렸다" 다
- `hitRate`·`settledBets`·`hitBets` 는 **봉투에 둔다.** 근거는 §4-3 ⑥

**3단계 — 마일리지·응모.** 경로는 `api_convention` §1 표를 따른다.

```
GET /me/mileage-grants     id · amount · betId · eventTitle · createdAt
GET /me/entries            id · raffleEventId · raffleEventTitle · quantity ·
                           mileageSpent(역산) · raffleStatus · isWinner · prizeName · createdAt
```

- `mileageSpent` = `quantity × entryPrice` (ADR-0008 의 역산). `entryPrice` 가 불변이라 성립한다
- `isWinner` 는 **추첨 전이면 `false` 가 아니라 `null`** 이다 — `false` 는 "떨어졌다" 다
- 금액·ID 는 전부 문자열이다 (`api_convention` §5). `quantity` 는 `Int` 컬럼이라 number 다

---

## §5 검증

### 1단계

| 단계 | 확인 방법 |
|---|---|
| 1. 401 로 막힌다 | 토큰 없이 호출 → 401. 전역 가드가 기본 잠금이라 `@Public()` 을 안 붙이는 것으로 끝난다 |
| 2. 남의 줄이 섞이지 않는다 | 유저 A·B 로 각각 데이터를 만들고 A 토큰으로 조회 → B 의 줄이 없다 |
| 3. 방향이 뒤집히지 않는다 | `?direction=WITHDRAW` 응답의 모든 줄이 `direction: 'WITHDRAW'`. 미지정이면 둘 다 나온다 |
| 4. **`status` × `direction` 교집합** (§4-3 ①) | `?status=PAID` 단독 → 충전 줄만. `?status=PAID&direction=WITHDRAW` → **200 + 빈 목록**(400 아님). `?status=FOO` → 400 |
| 5. **`BURNED` 가 안 나온다** (§3-3 ⑤) | 인출을 끝까지 진행시킨 뒤 조회 → `status` 가 `REQUESTED`·`COMPLETED`·`FAILED` 중 하나 |
| 6. `chainId`·`txHash` 가 줄마다 실린다 | 체인에 나간 줄에 `chainId` 가 채워져 있다. 안 나간 줄은 `null` 이고 그것이 실패가 아니다 |
| 7. 페이지 경계 | `size=101` → 400. `page=0` → 400. **0건 → `totalPages: 0`** (§3-3 ③) |
| 7-1. **`asset` 이 400 을 내지 않는다** | `?asset=POINT` → 원장 전체. `?asset=MILEAGE` → **200 + 빈 목록**. `?asset=FOO` → 400 |
| 7-2. **`q` 가 좁힌다** | 금액 `10000` 인 줄과 아닌 줄을 만들고 `?q=10000` → 그 줄만. `?q=<txHash 앞 6자>` → 그 줄만. 대소문자를 바꿔도 같다 |
| 7-3. `q` 가 범위를 넘을 때 | `?q=` 뒤에 20자리 넘는 숫자 → **500 이 아니라 200 + 빈 목록**(금액 조건을 안 붙인다) |
| 8. 정렬 | `createdAt` 최신순. `/me/withdrawals` 와 같은 순서다 |
| 9. 회귀 | `pnpm test` — `-199` 가 만든 `/me/withdrawals` 스펙이 그대로 통과한다 |
| 10. 모듈 경계 | `pnpm depcruise` |
| 11. **FE 연동** | FE 가 `historySource.ts` 를 지우고 `.env` 를 `http` 로 돌린 뒤 `전체`·`충전` 필터가 404 없이 뜬다 ← **1단계의 진짜 완료 조건** |

### 2단계

| 단계 | 확인 방법 |
|---|---|
| 12. 3상태가 다 나온다 | `QUEUED`·`CONFIRMED`·`REJECTED` 를 만들고 조회 → 셋 다. `?status=` 로 하나씩도 |
| 13. 베팅 해시가 실린다 (완료 기준 ④) | `CONFIRMED` 줄의 `betTxHash` 가 `claimTxHash` 와 **다른 값**이다 |
| 14. **수령 전용 뷰가 살아 있다** | `?status=CONFIRMED` 가 지금 `/me/claims` 와 **같은 집합**을 준다. [`claim.e2e-spec.ts`](../../../be/test/claim.e2e-spec.ts) 를 그 형태로 고쳐 통과시킨다 |
| 15. **적중률 식** (완료 기준 ⑤) | 적중 1 · 미적중 1 · 취소 1 · `REJECTED` 1 을 만들고 → `settledBets=2`, `hitBets=1`, `hitRate=0.5`. 취소·미체결이 분모에 안 들어간다 |
| 16. 신규 회원 적중률 | 베팅이 없는 계정 → `hitRate: null` (`0` 이 아니다) |
| 17. **집계가 필터를 안 탄다** | `?status=QUEUED` 로 걸러도 `hitRate` 가 전체 기준 그대로다 (§4-3 ⑥) |
| 18. `isHit` 3값 | 정산 전 `null` · 적중 `true` · 미적중 `false`. 취소 경기는 `null` |
| 19. 모듈 경계 | `pnpm depcruise` — 새 import 가 생기지 않는다 |
| 20. **FE 무수정 확인** | FE 를 한 줄도 고치지 않은 채 `VITE_BETS_ADAPTER=http` 로 참가 내역 화면이 뜬다 — 베팅이 있는 계정에서 오류 카드가 사라진다 (§1-2-1) |

**MR 직전에 `pnpm lint` · `pnpm typecheck` 를 각각 한 번만** 실행한다.

---

## §6 하지 않을 것

- **`GET /me` 를 고치지 않는다.** 잔액 2종은 이미 있고 FE 가 그 모양에 파서를 짰다 (`parseMyProfile`)
- **`GET /me/claims` 의 기존 범위를 좁히지 않는다.** `?status=CONFIRMED` 가 `-196` 이 주던 것과 같은 집합을 그대로 준다 (§4-3 ⑦)
- **폴링에 이 목록을 쓰지 않는다.** `-196` 의 주석이 든 경고를 그대로 살린다 — 폴링은 `GET /me/claims/{eventId}` 가 맡는다
- **네 테이블을 union 하지 않는다.** FE 가 1단계를 "원장 하나" 로 좁혔다 — 통합 표는 FE 어댑터가 만든다
- **베팅(`bets`)을 원장 목록에 넣지 않는다.** FE 가 명시적으로 *"이 원장 목록에는 넣지 않아 주세요"* 라고 적었다. 그 자리는 참가 내역 화면이다
- **마일리지 차감 원장을 만들지 않는다.** ADR-0008 의 결정이다
- **`q` 를 raw SQL 로 구현하지 않는다.** 금액 부분 일치를 포기하고 Prisma 안에 남긴다 (§4-3 ⑧)
- **`asset` 으로 마일리지 원장을 만들지 않는다.** `MILEAGE` 는 빈 목록이고, 적립 내역은 3단계의 `/me/mileage-grants` 몫이다
- **단건 조회를 새로 만들지 않는다.** 폴링 자리는 이미 있다 (`charges/{id}` · `/me/withdrawals/{id}` · `/me/claims/{eventId}`)
- **AI 복기·통계를 건드리지 않는다.** [-206](https://ssafy.atlassian.net/browse/S15P21A503-206)(Slice 3.1.2)의 몫이다
- **스키마를 바꾸지 않는다.** 세 단계가 전부 기존 컬럼과 조인으로 나온다 — 마이그레이션이 없다
- **FE 를 이 티켓에서 고치지 않는다.** 1단계가 나가면 FE 가 `historySource.ts` 를 지운다 (§8)

---

## §7 결정 기록 — 열린 질문은 없다

초안이 열어 둔 네 질문과 그 뒤에 생긴 둘이 전부 닫혔다. **착수 승인만 남았다.**

| 질문 | 결정 | 근거 |
|---|---|---|
| 통합 목록인가 리소스별인가 | **리소스별** — 1단계는 원장 하나 | FE 요청 문서 §4 |
| `/me/withdrawals` 중복 | **둘 다 남긴다** | §4-3 ② |
| `q` 검색 | **1단계에 넣는다** — 안 받으면 400 이고, FE 로컬 필터가 1단계와 함께 사라진다 | §4-3 ⑧ |
| `status` × `direction` 종속 | **빈 목록** (400 아님) | §4-3 ① |
| 2단계 경로 | **`GET /me/claims` 의 상태 필터를 연다** — 경로 유지, FE 수정 0. 수령 전용 뷰는 `?status=CONFIRMED` 로 남는다 | §4-3 ⑦ |
| 완료 기준 ⑤ 적중률 | **이 티켓에서 낸다** — 행 `isHit` + 봉투 `hitRate`. 소비처가 안 생기면 코드 정리 때 지운다 | §4-3 ⑥ |
| 티켓 분리 | **하나로 간다** — 단계별로 커밋만 나눈다 | 완료 기준 재분해 |

### 부기 — 적중률의 소비처가 지금 없다

**FE 를 전부 훑었다 — 적중률(비율)을 그리는 자리가 없다.** 나온 것은 전부 행 단위
"적중/미적중" 배지이고([`design-system.md`](../../../fe/docs/conventions/design-system.md) §2 가
*"미적중은 오류가 아니므로 빨강을 쓰지 않는다"* 로 색까지 정해 뒀다), 요약 카드나 퍼센트
표시는 없다. 요청 문서 두 개에도 없다.

혼동하기 쉬운 둘을 나눈다.

| | 무엇 | FE 화면 | 서버가 할 일 |
|---|---|---|---|
| **적중 여부** (행 단위) | 이 베팅 하나가 맞았나 | ✅ 배지로 그린다 | `winningOptionIndex` 만 내리면 FE 가 파생한다 — **2단계에 이미 들어 있다** |
| **적중률** (전체 집계) | 내 전적이 몇 할인가 | ❌ **없다** | 목록 봉투에 얹는다 (§4-3 ⑥) |

**별도 엔드포인트로 빼지 않고 `/me/claims` 응답에 얹는 것으로 정했다** (§4-3 ⑥). 지금 화면이
안 쓰더라도 필드를 더하는 비용이 작고, FE 가 화면을 만들 때 이미 손에 들고 있게 된다.

다만 **소비처가 끝내 안 생기면 지운다.** 그때 참고할 것:

- [-206](https://ssafy.atlassian.net/browse/S15P21A503-206)(배팅 이력 AI 복기·**통계**)의 완료 기준이 *"통계는 요청 시마다 실시간 생성하며 저장하지 않는다"* 로 **적중률과 성격이 같다.** 그쪽에서 통계 화면을 설계하면 자리가 그리로 갈 수 있다
- 지우는 범위는 `isHit` 한 줄 + 봉투 세 칸 + `count` 두 번이다. 스키마·마이그레이션이 없어 되돌리기 싸다

---

## §8 착수 순서

1. [-319](https://ssafy.atlassian.net/browse/S15P21A503-319) 를 마치고 머지한다
2. `develop` 에서 `feature/S15P21A503-205-my-page-history-api` 를 딴다
3. **1단계를 만든다** — 컨트롤러 → DTO → 서비스 → e2e 순서. §5 의 1–11 을 확인한다
4. FE 담당자에게 알린다 → FE 가 `historySource.ts` 를 지우고 `.env` 를 `http` 로 돌려 §5 의 11 을 함께 확인한다
5. **2단계를 만든다** — FE 수정이 없다. `api_convention` §1 정정을 MR 에 함께 올린다 (§4-3 ⑦). §5 의 12–20 을 확인한다
6. `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` 를 각각 한 번
7. [`docs/result/backend/`](../../result/backend/) 에 결과 문서를 쓴다
8. 커밋 계획을 제시하고 허락을 받는다
9. **3단계를 만든다** — 응모 슬라이스(3.x) 진행 상황에 맞춘다. 같은 티켓 안에서 커밋만 나눈다
10. MR → 머지 후 Jira 를 `완료` 로 바꾼다

> **1단계와 3단계 사이에 응모 슬라이스가 끼므로 티켓이 오래 열려 있다.** 스프린트 경계를
> 넘어가면 번다운이 평평해 보이니, 단계별 진행을 Jira 코멘트로 남긴다.
