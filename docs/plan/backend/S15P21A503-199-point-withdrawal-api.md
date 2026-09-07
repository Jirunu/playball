# [S15P21A503-199] 포인트 인출 API와 소각 확정 처리 — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-199](https://ssafy.atlassian.net/browse/S15P21A503-199) — `[BE] 포인트 인출 API와 소각 확정 처리 구현` |
| **상위 에픽** | [S15P21A503-97](https://ssafy.atlassian.net/browse/S15P21A503-97) `[DEV] 1.8 사용자는 포인트를 인출한다. (모킹)` |
| **브랜치** | `feature/S15P21A503-199-point-withdrawal-api` — **아직 만들지 않았다** (§7-2) |
| **담당** | 조은진 · 우선순위 High · 라벨 BE (스토리 포인트 미지정) |

### 티켓 원문

> Slice 1.8.1. 인출 신청과 소각 요청, 모킹 지급을 처리한다.
> 완료 기준: 신청 즉시 조건부 갱신으로 차감하고, 소각 확정 후 지급 완료로 전환하며, 실패 시 차감을 복구한다. 인출 내역을 조회할 수 있다.

### 완료 기준 분해

- [ ] ① 사용자가 **인출 서명**을 만들 수 있다 (EIP-712 `Withdraw` 문서 발급 → 서명 → 접수)
- [ ] ② **신청 즉시 조건부 갱신으로 `users.pointBalance` 를 차감**한다 (읽고-비교-쓰기 금지)
- [ ] ③ 접수한 그 자리에서 **개별 트랜잭션**으로 온체인 `withdrawFor` 를 보낸다
- [ ] ④ **소각 확정 후 지급 완료로 전환**한다 — 근거는 온체인 로그다
- [ ] ⑤ **전송 실패 시 차감을 복구**한다
- [ ] ⑥ **인출 내역을 조회**할 수 있다

---

## §1 왜 이 작업이 필요한가

### 1-1. 돈이 들어오기만 하고 나가는 길이 없다

포인트가 생기는 길은 둘 다 열렸다 — 충전([S15P21A503-174](https://ssafy.atlassian.net/browse/S15P21A503-174), `mint`)과 정산 수령([S15P21A503-196](https://ssafy.atlassian.net/browse/S15P21A503-196), `claimFor`). **나가는 길만 없다.**

컨트랙트 쪽은 이미 준비가 끝나 있다.

| 있는 것 | 위치 |
|---|---|
| `withdrawFor` (서명·만료·논스·금액·잔액 5중 검증 후 소각) | [PredictionMarket.sol:943](../../../contracts/contracts/PredictionMarket.sol#L943) — [-198](https://ssafy.atlassian.net/browse/S15P21A503-198) |
| `burnFrom` (마켓만 호출 가능, `Transfer(→0x0)` 발행) | [PointToken.sol:277](../../../contracts/contracts/PointToken.sol#L277) |
| `Withdrawn(user, amount, nonce)` 이벤트 | 같은 파일 |
| `WITHDRAW_EIP712_TYPES` 서명 타입 | [packages/shared/src/eip712.ts:161](../../../packages/shared/src/eip712.ts#L161) — [-154](https://ssafy.atlassian.net/browse/S15P21A503-154) |
| `WITHDRAW_STATUSES` 상태 집합 | [packages/shared/src/statuses.ts:75](../../../packages/shared/src/statuses.ts#L75) |
| `point_transactions` 의 `signature`·`nonce`·`deadline` 칸 | [schema.prisma:367](../../../be/prisma/schema.prisma#L367) — *"WITHDRAW(burn) 한정"* 이라고 주석까지 달려 있다 |
| 인덱서 감시 목록의 `Withdrawn` + ABI 조각 | [watched-events.ts:17](../../../be/src/clients/chain/watched-events.ts#L17) |

**백엔드만 비어 있다.** 심지어 자리표시자까지 남아 있다 — [transfer.ts:48](../../../be/src/indexer/handlers/transfer.ts#L48) 에 `// 소각(인출 확정) 처리 진입점` 이라고 적힌 빈 분기가 있다.

이 티켓이 그 구간을 잇는다. 이것이 닫히면 **충전 → 베팅 → 정산 → 수령 → 인출**로 돈의 순환이 처음으로 끝까지 돈다.

### 1-2. 수령(-196)과 무엇이 다른가 — 코드를 복사하면 안 되는 지점

두 흐름은 *서명 발급 → 지갑 서명 → 접수 → 개별 전송 → 로그로 확정* 이라는 뼈대가 같다. **하지만 돈이 움직이는 방향이 반대라서 세 곳이 갈린다.**

| | 수령 (-196) | 인출 (-199) |
|---|---|---|
| 서명 문서 | `Claim(eventId, bettor, nonce, deadline)` | `Withdraw(account, **amount**, nonce, deadline)` |
| **금액을 누가 정하나** | 컨트랙트 (풀에서 계산) | **사용자** — 그래서 서명 안에 있다 |
| 접수 시점 잔액 | **건드리지 않는다** | **즉시 차감한다** (완료 기준 ②) |
| 확정 시점 잔액 | **증액**한다 | **아무것도 하지 않는다** (§3 결정 2) |
| 재사용 방어 | 논스 + 온체인 `_claimed` 두 겹 | **논스 한 겹뿐** — 인출은 횟수 상한이 없다 |
| 대상 테이블 | `bets` | `point_transactions` |

> 🔴 **`amount` 가 서명 안에 있는 이유**를 잘못 이해하면 보안 구멍이 된다. 빼면 릴레이어(= 우리 백엔드)가 금액을 고쳐 제출해 **남의 잔액을 통째로 태울 수 있다.** `withdrawFor` 주석이 이것을 명시한다. 접수 API 는 요청 본문의 `amount` 를 **그대로 서명 검증에 넣어야** 하고, 다른 값을 체인에 보내면 서명 검증이 깨져 어차피 되돌아온다.

### 1-3. 왜 "신청 즉시" 차감인가 — 미루면 이중 지출이 된다

충전과 인출은 **순서가 반대**다.

```
충전:  결제(오프체인)  →  mint(온체인)   →  잔액 ↑     ← 체인이 돈을 만든다
인출:  burn(온체인)    →  지급(오프체인) →  잔액 ↓     ← 체인이 돈을 없앤다
```

충전은 잔액 증액을 확정까지 미룰 수 있었다. 민팅이 실패하면 *"안 늘었다"* 가 정확한 결과이기 때문이다. **인출은 미룰 수 없다.**

인출 접수와 소각 확정 사이(수 초 ~ 수십 초)에 잔액을 그대로 두면, 그 사이에 같은 포인트로 **베팅이 접수된다.** 베팅은 접수 즉시 온체인 예치를 전제로 차감하는데([-185](https://ssafy.atlassian.net/browse/S15P21A503-185)), 그 사이 소각이 먼저 채굴되면 온체인 잔액이 모자라 배치가 되돌아간다. 반대 순서면 소각이 `InsufficientBalance` 로 되돌아간다. **어느 쪽이 이기든 DB 잔액과 체인 `balanceOf` 가 갈라진다.**

그래서 베팅과 **같은 장치**를 쓴다 — 판정과 차감을 한 문장으로 합친 조건부 갱신([bets.service.ts:255](../../../be/src/modules/bets/bets.service.ts#L255)).

```ts
const deducted = await tx.user.updateMany({
  where: { id: userId, pointBalance: { gte: amount } },
  data:  { pointBalance: { decrement: amount } },
});
if (deducted.count === 0) throw /* 422 잔액 부족 */;
```

읽고 → 비교하고 → 쓰면 동시 요청 둘이 **같은 잔액을 읽어 둘 다 통과한다.** 완료 기준이 *"조건부 갱신으로"* 라고 방법까지 지정한 이유가 이것이다.

### 1-4. 확정 근거가 될 로그가 **둘**이다 — 하나만 골라야 한다

`withdrawFor` 한 번이 로그를 두 개 남긴다.

```
withdrawFor()
  ├── burnFrom()  →  Transfer(account → 0x0, amount)     ← PointToken
  └── emit           Withdrawn(account, amount, nonce)   ← PredictionMarket
```

둘 다 이미 인덱서 감시 대상이고, `Transfer` 는 **이미 등록된 핸들러가 받고 있다.** 양쪽에서 처리하면 같은 인출이 두 번 반영된다. §3 결정 1 이 이것을 정한다.

---

## §2 지금 있는 것 / 없는 것

| | 상태 |
|---|---|
| 컨트랙트 `withdrawFor` · `burnFrom` · `Withdrawn` | ✅ [-198](https://ssafy.atlassian.net/browse/S15P21A503-198) 머지됨 |
| 공용 `WITHDRAW_EIP712_TYPES` · `WITHDRAW_STATUSES` | ✅ 있음 |
| `point_transactions` 의 인출용 컬럼 | ✅ 있음 — **마이그레이션이 필요 없다** (§3 결정 6) |
| 인덱서의 `Withdrawn` 감시·디코딩 | ✅ 등록됨 |
| 릴레이어 포트 (`RelayerTxPort`) | ⚠️ `placeBetBatch` · `claimFor` 만 — `withdrawFor` 없음 |
| `Withdrawn` 프로젝션 핸들러 | ❌ `HANDLERS` 미등록 → 원장에만 쌓이고 아무 일도 안 일어남 |
| 인출 API | ❌ 없음. `point-transactions` 모듈에는 `charges` 뿐 |
| FE 인출 화면 | ❌ 없음 (`fe/src` 에 인출 관련 코드 0건) → **API 모양을 지금 정하면 된다** |

---

## §3 설계 결정

### 결정 1. 확정 근거는 `Withdrawn` 이다. `Transfer(→0x0)` 는 쓰지 않는다

| | `Withdrawn(user, amount, nonce)` | `Transfer(from, 0x0, value)` |
|---|---|---|
| 원장 줄을 찾는 열쇠 | **`nonce`** — 요청 한 건을 정확히 가리킨다 | `(user, amount)` — FIFO 추측 |
| 같은 금액 인출 2건이 동시에 떠 있을 때 | 정확히 구분된다 | **구분 못 한다** |
| 발행 주체 | PredictionMarket (우리 도메인) | PointToken (ERC-20 표준) |

민팅 확정([-175](https://ssafy.atlassian.net/browse/S15P21A503-175))이 `(userId, CHARGE, PAID, amount)` FIFO 매칭을 쓴 것은 **다른 열쇠가 없었기 때문**이다 — 충전에는 사용자 서명이 없어 논스도 없다. 인출에는 논스가 있다. 있는 열쇠를 두고 추측할 이유가 없다.

**따라서 [transfer.ts:48](../../../be/src/indexer/handlers/transfer.ts#L48) 의 빈 분기는 채우지 않는다.** 그 자리를 *"소각은 `Withdrawn` 핸들러가 확정한다 — 여기서 처리하면 이중 반영이다"* 라는 주석으로 바꾼다. 스텁을 그대로 두면 다음 사람이 선의로 채워 넣어 잔액이 두 번 깎인다.

### 결정 2. 🔴 소각 확정에서 잔액을 **다시 깎지 않는다**

`confirmMint` 는 확정 시점에 `increment` 한다. 그 구조를 그대로 뒤집어 `decrement` 를 쓰면 **차감이 두 번**(접수 + 확정) 일어난다. 이 티켓에서 가장 넣기 쉬운 버그다.

```
접수:  pointBalance 차감  +  원장 줄 REQUESTED        ← 여기서 딱 한 번
확정:  원장 줄 상태 전환  +  온체인 좌표 기록          ← 잔액에 손대지 않는다
```

핸들러 주석에 이유를 박아 둔다.

### 결정 3. 소각 확정 = 지급 완료 (`COMPLETED`). `BURNED` 는 이번에 저장하지 않는다

완료 기준은 *"소각 확정 후 지급 완료로 전환"* 이다. **모킹 지급에는 기다릴 외부 시스템이 없다** — `BURNED` 로 머무는 시간이 0초다. 그래서 `Withdrawn` 핸들러가 `REQUESTED → COMPLETED` 로 한 번에 적는다.

실제 지급(PG 송금)이 붙으면 이 핸들러가 `BURNED` 에서 멈추고 지급 확인 단계가 `COMPLETED` 를 쓴다. **그 자리를 주석으로 남긴다.**

> **✅ 2026-09-07 담당자 확인 — A안으로 확정.**
>
> `BURNED` 는 *"체인은 태웠는데 아직 돈은 안 줬다"* 라는 **대기실**이다. 실서비스라면 반드시 필요하다 — 소각은 블록 하나면 끝나지만 실제 송금은 은행 영업일을 기다리고, 그 사이 *"포인트는 사라졌는데 돈은 아직"* 인 구간이 실재한다.
>
> **이 빌드에는 그 대기실에서 기다릴 대상이 없다.** `users` 테이블에 계좌 칸이 없고 송금 동작도 없다. `BURNED → COMPLETED` 를 밀어줄 주체가 아무도 없으므로, B안(핸들러가 `BURNED` 까지만 적고 별도 지급 확인 단계)을 택하면 그 방아쇠를 새로 만들어야 한다(관리자 버튼? 스케줄러 N초?). 지금 요청에 없는 장치다.
>
> **대가**: `WITHDRAW_STATUSES` 에 선언된 `BURNED` 가 DB 에 한 번도 안 들어간다. `api_convention` §6-3 만 읽은 사람은 그 상태를 볼 수 있다고 오해한다.
> **나중 비용**: 실제 지급이 붙으면 이 핸들러 마지막 줄의 `COMPLETED` 를 `BURNED` 로 바꾸고 지급 확인 단계가 `COMPLETED` 를 쓴다. **한 파일 + FE 상태 하나**라서 미리 만들어 둘 이유가 없다.

### 결정 4. 실패 복구는 "체인에 안 갔음이 확실할 때"만 한다

완료 기준 ⑤의 *"실패 시 차감을 복구한다"* 를 무조건 적용하면 **이미 소각된 포인트를 되돌려주는** 사고가 난다. 충전이 같은 자리에서 내린 판단([point-transactions.service.ts](../../../be/src/modules/point-transactions/point-transactions.service.ts) 의 `FAIL_LEDGER_ON`)을 그대로 따른다.

| 릴레이어 실패 | 체인에 갔나 | 차감 | 원장 | 응답 |
|---|---|---|---|---|
| `REVERTED` | ❌ 확실히 안 감 (`estimateGas` 단계) | **복구** | `FAILED` | 409 `WITHDRAW_CHAIN_REJECTED` |
| `INSUFFICIENT_GAS_FUNDS` | ❌ 확실히 안 감 (서명 전) | **복구** | `FAILED` | 502 `CHAIN_SEND_FAILED` |
| `NONCE_CONFLICT` | ⚠️ **모름** | 유지 | `REQUESTED` 잔류 | 502 `CHAIN_SEND_FAILED` |
| `CHAIN_UNREACHABLE` | ⚠️ **모름** | 유지 | `REQUESTED` 잔류 | 502 `CHAIN_SEND_FAILED` |

아래 둘에서 복구하면, 전송이 실제로 성사됐을 때 **체인에는 없는 포인트가 DB 에 되살아난다.** 그래서 차감을 유지하고 `REQUESTED` 로 남긴다 — 실제로 갔다면 `Withdrawn` 로그가 와서 자가 복구되고, 안 갔다면 경과 시간으로 판별해야 한다. **그 판별 루틴을 이 티켓에서 함께 만든다**(결정 9) — 이 구멍은 접수 시점 차감을 도입한 이 티켓이 만든 것이고, 완료 기준 ⑤가 이것 없이는 반쪽이다.

### 결정 5. 엔드포인트는 넷 — 쓰기 둘(`/point-transactions`) · 읽기 둘(`/me`)

| | 경로 | 코드 | 왜 |
|---|---|---|---|
| 서명 발급 | `POST /point-transactions/withdrawals/intents` | 200 | 저장되는 것이 없다 — `api_convention` §2 의 *"200 = 조회 성공"* |
| 접수 + 전송 | `POST /point-transactions/withdrawals` | **201** | **원장 줄이 만들어진다.** 수령(-196)이 202 였던 것은 아무 줄도 안 만들었기 때문이고, 같은 컨트롤러의 `POST charges` 도 201 이다 |
| 내역 목록 | `GET /me/withdrawals` | 200 | 완료 기준 ⑥. 화면 진입 시 한 번 |
| **단건 (폴링)** | `GET /me/withdrawals/{id}` | 200 | 접수 후 `REQUESTED → COMPLETED` 전환을 지켜보는 자리 |

경로 이름은 `api_convention` §1 의 유저 플로우 표(*1.8 인출 → `POST /point-transactions/withdrawals`*)를 그대로 따른다. `intents` 는 베팅·수령과 같은 2단계 서명 흐름이라 필요하다.

**단건 조회를 만든다.** 처음에는 *"인출 목록은 최신순이라 방금 만든 줄이 1페이지 첫 줄"* 이라는 이유로 빼려 했는데, 그것은 **서버가 보장하는 값이 아니라 우연**이다. 그 가정을 화면 코드에 박아 두면 정렬·필터가 바뀌는 순간 조용히 깨진다. 그리고 한 줄의 상태를 보려고 20건짜리 페이지를 받아 `id` 로 뒤지는 것은 폴링 모양이 아니다. 충전에 이미 `GET /point-transactions/charges/{id}`([-277](https://ssafy.atlassian.net/browse/S15P21A503-277))가 있어 짝도 맞지 않는다.

**단건을 `/me` 밑에 둔다** — 충전처럼 `/point-transactions/withdrawals/{id}` 로 두지 않는다. `api_convention` §1 이 *"내 것 조회는 `/me` 하위로 통일"* 을 정했고 [-196](https://ssafy.atlassian.net/browse/S15P21A503-196) 이 목록·단건을 둘 다 `/me/claims` 밑에 뒀다. 충전이 리소스 경로에 있는 것은 -277 의 별개 사정이다. 이렇게 하면 **읽기 컨트롤러가 하나로 끝난다.**

**남의 줄이면 403 이 아니라 404 다** (충전 단건과 같은 규칙). `id` 가 연속된 정수라 403 을 주면 *"그 번호의 인출이 존재한다"* 를 알려주는 셈이고, 남의 인출 유무와 대략의 빈도를 훑을 수 있다. 없는 줄과 남의 줄을 **분기하지 않고** `where` 에 소유자 조건을 함께 넣어 구분이 애초에 생기지 않게 한다.

### 결정 6. 마이그레이션을 하지 않는다 — 논스 UNIQUE 도 넣지 않는다

`point_transactions` 는 인출에 필요한 칸을 이미 전부 갖고 있다. 새 컬럼이 없으므로 `pnpm migrate` 대상이 아니다.

`bets` 에는 `@@unique([walletAddress, nonce])` 가 있지만 **인출에는 넣지 않는다.** 같은 서명을 두 번 접수하면 ① 두 번째도 차감되고 ② 체인이 `NonceAlreadyUsed` 로 되돌리고 ③ `REVERTED` 라 **차감이 복구된다**(결정 4). 자가 복구되는 경합을 막으려고 마이그레이션을 만들지 않는다. 베팅이 UNIQUE 를 넣은 것은 [-189](https://ssafy.atlassian.net/browse/S15P21A503-189) 가 *탐지*를 위해 필요로 했기 때문이고 사정이 다르다.

### 결정 7. 새 모듈을 만들지 않는다 — `be/src/modules/point-transactions/` 안에 파일을 더한다

**어느 모듈이냐**: 이미 있는 **포인트 원장 모듈**, 즉 `be/src/modules/point-transactions/` 폴더다. 지금은 충전(`charges`)만 들어 있다. 여기에 인출용 **파일 6개(+DTO)를 더하고**, 모듈 선언 파일 세 줄을 고친다. 새 폴더는 만들지 않는다.

선택지가 셋이었다.

| | 어떻게 | 판단 |
|---|---|---|
| (a) `withdrawals` **모듈**을 새로 만든다 | `modules/withdrawals/` 폴더 신설 | ❌ 원장 테이블(`point_transactions`) **하나**를 두 모듈이 방향별로 쪼개 갖게 된다. [point-transactions.module.ts:10](../../../be/src/modules/point-transactions/point-transactions.module.ts#L10) 이 이미 *"인출이 이 모듈에 얹힌다"* 를 선언해 뒀다 |
| (b) 기존 `point-transactions.service.ts` 에 메서드만 추가 | 파일 하나 | ❌ 그 파일이 이미 ~450줄이다. 충전은 `AdminTxPort`(민팅), 인출은 `RelayerTxPort`(소각) — 주입 대상도 실패 처리 규칙도 다르다 |
| **(c) 같은 모듈 안에 `withdrawals.service.ts` 를 새로 만든다** | 파일 추가 + 모듈에 등록 | ✅ |

> **용어** — NestJS 에서 **컨트롤러**는 HTTP 경로 담당, **서비스**는 로직 담당, **모듈**은 *"이 묶음은 이 컨트롤러들 + 이 서비스들로 이뤄진다"* 를 부팅 시점에 선언하는 상자(의존성 주입 경계)다. **한 모듈에 컨트롤러·서비스가 여러 개 있어도 된다** — `claims` 모듈이 이미 컨트롤러 2개를 담고 있다.

(c)가 모듈 선언 파일에서 바꾸는 것은 이게 전부다.

```ts
// be/src/modules/point-transactions/point-transactions.module.ts
@Module({
  imports: [PrismaModule, AdminTxModule, RelayerTxModule],          // ← RelayerTxModule 추가
  controllers: [PointTransactionsController,
                WithdrawalsController, MyWithdrawalsController],    // ← 둘 추가
  providers: [PointTransactionsService, WithdrawalsService],        // ← 하나 추가
})
export class PointTransactionsModule {}
```

`RelayerTxModule` 이 필요한 이유는 컨트랙트의 `withdrawFor` 가 `msg.sender != _relayer` 를 `NotRelayer` 로 되돌리기 때문이다 — **충전이 쓰는 관리자 지갑으로는 보낼 수 없다.** 그래서 이 모듈은 관리자 지갑(민팅)과 릴레이어 지갑(소각)을 **둘 다** 들고 있게 된다. 원장 하나가 두 방향을 다루므로 자연스럽지만, 새로 생기는 사실이라 여기 적어 둔다.

### 결정 8. 조회 응답에 잔액을 넣지 않는다

목록·단건 어디에도 `pointBalance` 를 싣지 않는다. 잔액의 정본은 `GET /me` 하나다.

두 곳이 잔액을 말하면, 인덱서가 원장 상태와 잔액을 한 트랜잭션으로 바꾸는 사이에 **어긋난 값이 나간다.** -196 이 `GET /me/claims` 에서 같은 판단을 했다. 화면은 접수 응답(201)을 받은 뒤 `GET /me` 를 다시 읽는다.

### 결정 9. 미전송 인출 판별·복구를 이 티켓에서 함께 만든다

결정 4가 *"갔는지 모르는 실패는 차감을 유지한다"* 로 끝나면 **차감된 채 영영 멈춘 줄**이 남는다. 사용자가 스스로 풀 수 없으므로 완료 기준 ⑤(*"실패 시 차감을 복구한다"*)가 반쪽이다. 이 구멍은 접수 시점 차감을 도입한 이 티켓이 만든 것이라 여기서 닫는다.

**충전 복구(`recoverUnsentCharges`, [-303](https://ssafy.atlassian.net/browse/S15P21A503-303))와 방법이 다르다.**

| | 충전 | 인출 |
|---|---|---|
| 복구 방법 | 민팅 **재전송** | 차감 **되돌리기** |
| 왜 | 백엔드가 서명하므로 언제든 다시 보낼 수 있다 | 사용자 서명의 `deadline` 이 10분이라 **이미 만료됐다** |
| 판별 근거 | *"얼마나 오래 기다렸나"* — 시간 추측 | **`isNonceUsed` 조회 — 사실** |

논스는 `withdrawFor` 가 성공했을 때만 소비된다(실패하면 트랜잭션 전체가 되돌아가 비트도 풀린다). 그래서 컨트랙트에 한 번 물어보면 판정이 끝난다.

- **논스 미사용** → 확실히 안 나갔다 → 차감 되돌리고 `FAILED`
- **논스 사용됨** → 소각이 성사됐다 → **손대지 않는다.** 원장이 `REQUESTED` 인 것은 인덱서가 밀렸다는 뜻이고, 되돌리면 이미 태운 포인트가 되살아난다
- **조회 실패** → 판별 못 했다 → 아무것도 안 바꾸고 다음 틱에 다시 본다

후보는 `REQUESTED` + **`txHash` NULL** + `updatedAt` 임계값 경과다. 🔴 `txHash` 가 있는 줄은 전송이 성공한 것이라 후보가 아니다.

`ChainPort` 에 `isNonceUsed` 를 더하고(쓰기 포트가 아니라 조회 포트다 — 가스가 들지 않는 `view` 호출), `WithdrawalRecoveryScheduler` 를 `ChargeRecoveryScheduler` 와 같은 모양으로 둔다.

**환경변수 `WITHDRAW_RECOVER_AFTER_MINUTES` 에는 기본값(30)을 준다.** 충전 쪽이 기본값을 뺀 것은 그 값이 유일한 판단 근거라 틀리면 곧장 이중 지급이 나기 때문인데, 인출은 논스 조회가 판정을 확정하므로 이 값은 *채굴 대기 중인 건을 건드리지 않기 위한 여유*일 뿐이다. 기본값이 없으면 팀원 로컬 `.env` 가 전부 부팅에 실패한다.

---

## §4 무엇을 만드나

### 4-1. 파일

```
be/src/
├── modules/point-transactions/            ← 기존 모듈. 새 폴더를 만들지 않는다 (결정 7)
│   ├── withdraw-signature.ts              ← 신규. claim-signature.ts 와 같은 모양
│   ├── withdrawals.service.ts             ← 신규. 발급·접수·목록·단건
│   ├── withdrawals.controller.ts          ← 신규. POST /point-transactions/withdrawals[/intents]
│   ├── my-withdrawals.controller.ts       ← 신규. GET /me/withdrawals · /me/withdrawals/{id}
│   ├── point-transactions.module.ts       ← 수정. RelayerTxModule + 컨트롤러 2·프로바이더 1 등록
│   └── dto/
│       ├── create-withdrawal-intent.request.dto.ts   ← amount
│       ├── create-withdrawal-intent.response.dto.ts  ← EIP-712 문서
│       ├── create-withdrawal.request.dto.ts          ← amount·nonce·deadline·signature
│       ├── create-withdrawal.response.dto.ts         ← id·status·amount·chainId·txHash
│       ├── list-my-withdrawals.query.dto.ts          ← page·size
│       ├── withdrawal-id.param.dto.ts                ← 단건 {id} 검증 (앞자리 0 없는 양의 정수)
│       └── my-withdrawals.response.dto.ts            ← 항목 + 페이지. 목록·단건이 같은 항목 DTO 를 쓴다
├── clients/chain/
│   ├── relayer-tx.port.ts                 ← 수정. WithdrawParam + withdrawFor()
│   └── adapters/
│       ├── rpc-relayer-tx.adapter.ts      ← 수정. ABI 조각 + 구현
│       └── mock-relayer-tx.adapter.ts     ← 수정. RelayerCallPayload 에 분기 추가
├── indexer/handlers/
│   ├── args.ts                            ← 수정. WithdrawnArgs + parseWithdrawn
│   ├── withdraw.ts                        ← 신규. handleWithdrawn
│   ├── index.ts                           ← 수정. HANDLERS 에 Withdrawn 등록
│   └── transfer.ts                        ← 수정. 소각 분기를 "여기서 처리 안 함" 주석으로
└── common/errors/codes.ts                 ← 수정. WITHDRAW_* 3종
```

**FE 는 건드리지 않는다.** 인출 화면이 아직 없다.

### 4-2. 흐름

```
① POST /point-transactions/withdrawals/intents  { amount }
     ├ 금액 검증 (양의 정수 · MAX_BIGINT 이하 · 0 아님)
     ├ 잔액 빠른 실패 (헛서명 방지 — 진짜 판정은 ②)
     └ 200  EIP-712 Withdraw 문서 (nonce = issueNonce(), deadline = now + 600s)
                    ↓  지갑 eth_signTypedData_v4
② POST /point-transactions/withdrawals  { amount, nonce, deadline, signature }
     ├ deadline 만료 검사        → 400
     ├ 서명자 == 바인딩 지갑     → 400 SIGNATURE_INVALID
     ├ [트랜잭션] 조건부 차감 + 원장 줄 INSERT(REQUESTED)   ← 완료 기준 ②
     │     차감 0건 → 422 WITHDRAW_INSUFFICIENT_BALANCE (롤백)
     ├ relayerTx.withdrawFor(...)                          ← 완료 기준 ③
     │     실패 → 결정 4 표대로 복구/유지
     └ 201  { id, status: REQUESTED, amount, chainId, txHash }
                    ⋯ 채굴 ⋯
③ 인덱서: Withdrawn(user, amount, nonce)                    ← 완료 기준 ④
     ├ user → walletAddress 로 users 조회
     ├ updateMany(userId, WITHDRAW, nonce, status=REQUESTED)
     │     → COMPLETED + 온체인 좌표 4종.  count=0 이면 이미 반영됨(멱등)
     └ 잔액은 손대지 않는다 (결정 2)
④ GET /me/withdrawals        내역 목록 (화면 진입 시 1회)   ← 완료 기준 ⑥
  GET /me/withdrawals/{id}   ③이 왔는지 지켜보는 폴링       ← 완료 기준 ④의 확인 수단
```

**화면이 할 일**: ②의 201 응답으로 받은 `id` 를 들고 `GET /me/withdrawals/{id}` 를 3초 간격으로 물어 `COMPLETED` 를 기다린다(60초 상한). 바뀌면 폴링을 멈추고 `GET /me` 로 잔액을 다시 읽는다. **상한에 닿아도 실패로 단정하지 않는다** — 차감은 이미 반영돼 있고 소각이 늦게 확정될 수 있다. -196 이 수령에서 정한 규약과 같다.

**차감과 원장 INSERT 를 한 `$transaction` 에 묶는다.** 갈라지면 *"잔액은 줄었는데 인출 기록이 없는"* 줄이 남고, 그건 사용자 입장에서 돈이 증발한 것이다.

**원장 줄이 전송보다 먼저다.** 충전이 같은 판단을 했다 — 반대 순서면 이미 나간 트랜잭션을 되돌릴 수 없는 상태에서 INSERT 가 실패한다.

### 4-3. 상태 전이

| 원장 `status` | 언제 | 잔액 | 누가 |
|---|---|---|---|
| `REQUESTED` | 접수 성공 | **차감됨** | API |
| `COMPLETED` | `Withdrawn` 로그 도착 | 그대로 | 인덱서 |
| `FAILED` | 전송이 확실히 실패 | **복구됨** | API |
| `REQUESTED` 잔류 | 전송 성패 불명 | 차감된 채 | — (§6, 후속) |

`BURNED` 는 이번에 저장하지 않는다 (결정 3).

### 4-4. 새 에러 코드

| 코드 | HTTP | 언제 |
|---|---|---|
| `WITHDRAW_INSUFFICIENT_BALANCE` | 422 | 조건부 갱신이 0건. 요청 값이 규칙 위반이므로 422 |
| `WITHDRAW_CHAIN_REJECTED` | 409 | 컨트랙트가 되돌림. 리소스 상태 문제라 409 (`api_convention` §2) |
| `WITHDRAW_AMOUNT_INVALID` | 422 | 0 이거나 범위 밖 — 컨트랙트 `InvalidAmount` 를 미리 거른 자리 |

`SIGNATURE_INVALID` · `VALIDATION_FAILED` · `CHAIN_SEND_FAILED` 는 기존 코드를 쓴다. **베팅의 `BET_INSUFFICIENT_BALANCE` 를 재사용하지 않는다** — 화면이 "베팅 잔액 부족" 문구를 띄우게 된다.

---

## §5 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 서명 발급 | `withdrawals.service.spec.ts` — 문서의 `types`·`domain`·`primaryType` 이 컨트랙트 `_WITHDRAW_TYPEHASH` 와 같고, 잔액 부족·금액 0 이 발급 단계에서 막힌다 |
| 2 | **조건부 차감** | 잔액과 정확히 같은 금액 = 통과 / 1 큰 금액 = 422 이고 **잔액이 그대로**. 원장 줄도 안 생긴다(롤백) |
| 3 | 서명 검증 | 다른 지갑 서명·금액을 바꾼 서명 → 400 `SIGNATURE_INVALID` |
| 4 | 개별 전송 | `MockRelayerTxAdapter` 기록이 `{ method: 'withdrawFor', requests: [1건] }` — **배치가 아님을 값으로 확인** |
| 5 | **실패 복구** | `REVERTED` 주입 → 잔액 원복 + 줄 `FAILED` + 409 / `CHAIN_UNREACHABLE` 주입 → **잔액 유지** + `REQUESTED` + 502 (결정 4 표 4행 전부) |
| 6 | 소각 확정 | `withdraw.spec.ts` — `Withdrawn` 1회 → `COMPLETED` + 좌표 기록, **잔액 변화 0** |
| 7 | **멱등성** | 같은 `Withdrawn` 을 2회 → 두 번째는 `count=0` 으로 스킵, 잔액·상태 변화 없음 |
| 8 | 짝 없는 로그 | DB 에 없는 논스의 `Withdrawn` → 경고만 남기고 **던지지 않는다** (인덱서가 멈추면 뒤따르는 정상 로그도 막힌다) |
| 9 | Transfer 이중 반영 | `Transfer(→0x0)` 를 흘려도 원장·잔액이 안 바뀐다 (결정 1) |
| 10 | 내역 목록 | 페이지네이션 규약(`page`/`size`/`totalElements`/`totalPages`), 남의 줄이 안 섞인다, **응답에 잔액이 없다**(결정 8) |
| 11 | 단건 조회 | 내 줄 = 200 / **남의 줄 = 404** / 없는 `id` = 404 / `MAX_BIGINT` 초과 `id` = 404(500 아님) / 충전 줄의 `id` 를 넣어도 404 (`direction` 으로 좁힌다) |
| 12 | e2e | `be/test/withdrawal.e2e-spec.ts` — 발급 → 서명 → 접수 → 잔액 감소 → 단건 폴링까지 한 흐름 |
| 13 | 모듈 경계 | `pnpm depcruise` |
| 14 | 최종 | `pnpm lint` · `pnpm typecheck` **각각 한 번** (MR 직전) |

---

## §6 하지 않을 것

- **`BURNED` 상태와 지급 확인 단계** — 결정 3. 모킹 지급에 대기 구간이 없다. 실제 지급이 붙을 때 넣는다
- **인덱서가 밀려 `REQUESTED` 로 남은 줄의 정리** — 소각이 성사됐는데 로그 반영이 안 된 줄. 복구 루틴이 그런 줄을 **손대지 않고 `pendingOnChain` 으로 세기만 한다**(결정 9). 해결은 인덱서 리플레이의 몫이다
- **인출 재전송** — 서명 `deadline` 이 10분이라 복구 시점엔 이미 만료돼 있다. 다시 하려면 사용자가 새로 서명해야 한다
- **인출 최소·최대 금액, 1일 한도, 수수료** — 티켓에 없다. 컨트랙트가 막는 것은 `amount == 0` 뿐이다
- **실제 지급(PG 송금) 연동** — 에픽 제목이 `(모킹)` 이다
- **`GET /me/bets` 통합 이력** — [-205](https://ssafy.atlassian.net/browse/S15P21A503-205) 의 몫. 이 티켓은 인출 줄만 보여준다. -196 이 `/me/claims` 와 `/me/bets` 를 나눈 것과 같은 판단이다
- **마이그레이션** — 결정 6
- **FE 화면·API 클라이언트** — 인출 UI 는 이 티켓 범위 밖이다
- **`transfer.ts` 의 민팅 확정 로직 손대기** — 소각 분기 **주석 한 곳만** 고친다

---

## §7 확정 기록과 남은 절차

### 7-1. 검토에서 확정된 것 (2026-09-07)

| 쟁점 | 결론 | 근거 |
|---|---|---|
| 확정 근거 로그 | **`Withdrawn`** (도메인 이벤트). `Transfer(→0x0)` 는 안 쓴다 | 결정 1 — 이미 선 규칙("도메인 이벤트가 있으면 그쪽이 임자")의 적용 |
| 소각 확정 시 잔액 | **손대지 않는다.** 차감은 접수 한 곳뿐 | 결정 2 |
| `BURNED` 저장 | **안 한다.** 곧장 `COMPLETED` | 결정 3 — 방아쇠가 없다. 실제 지급이 붙을 때 넣는다 |
| 실패 복구 범위 | **안 갔음이 확실할 때만** | 결정 4 — 아니면 이미 태운 포인트를 되돌려주게 된다 |
| 단건 조회 | **만든다** (`GET /me/withdrawals/{id}`) | 결정 5 — "1페이지 첫 줄" 은 서버 보장이 아니라 우연 |
| 조회 응답의 잔액 | **넣지 않는다.** 정본은 `GET /me` | 결정 8 |
| 마이그레이션 | **없다** | 결정 6 — 컬럼이 이미 있다 |
| 모듈 배치 | `modules/point-transactions/` 에 파일 추가 | 결정 7 — 새 모듈을 만들지 않는다 |

### 7-2. 브랜치와 티켓 상태를 언제 옮길까

이 계획서는 **[-196] 브랜치 위에서** 작성했다 (196 코드가 아직 커밋 전이라, 지금 브랜치를 파면 그 변경이 딸려 간다). 그래서:

- `feature/S15P21A503-199-point-withdrawal-api` 브랜치는 **196 커밋·머지 후**에 `develop` 에서 딴다. 이 파일도 그때 199 브랜치에서 커밋한다
- Jira 199 상태도 그때 `진행 중` 으로 옮긴다 (지금 옮기면 `진행 중` 이 둘이 되어 번다운이 실제 진행과 어긋난다)

---

## 참고

- 계획서: [S15P21A503-196](./S15P21A503-196-settlement-claim-api.md) (수령) · [S15P21A503-174](./S15P21A503-174-point-charge-mock-payment.md) (충전) · [S15P21A503-185](./S15P21A503-185-bet-placement.md) (베팅 차감)
- 결과 문서: [S15P21A503-312](../../result/backend/S15P21A503-312-mileage-ledger-decision.md) (원장 판단 선례)
- 컨벤션: [api_convention](../../api_convention.md) §1 URL · §2 상태 코드 · §6-3 방향 종속 상태 · §7 페이지네이션
