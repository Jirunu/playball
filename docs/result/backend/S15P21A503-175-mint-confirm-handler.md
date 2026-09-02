# [S15P21A503-175] 민팅 확정 인덱서 핸들러 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-175](https://ssafy.atlassian.net/browse/S15P21A503-175) — `[BE] 민팅 확정 인덱서 핸들러 구현` |
| **브랜치** | `feature/S15P21A503-175-mint-confirm-handler` |
| **계획서** | [`docs/plan/backend/S15P21A503-175-mint-confirm-handler.md`](../../plan/backend/S15P21A503-175-mint-confirm-handler.md) |
| **담당** | 이예준 · SP 3 · 상위 에픽 `S15P21A503-92` · Slice 1.0.2 |

**한 줄 결과** — 민팅 로그(`Transfer(from=0x0)`)를 받아 포인트 원장을 완료 처리하고 표시
잔액을 늘린다. **잔액은 누적값이라 멱등하지 않은데**, `point_transactions` 의 UNIQUE 를
자물쇠로 써서 재처리 안전성을 만들었다. 완료 기준 4개를 모두 충족했다.

---

## §0 개념 — 왜 결제만으로 잔액을 늘리면 안 되나

충전은 **오프체인 결제 → 온체인 민팅** 두 단계이고, 그 사이가 벌어져 있다.

```
사용자 결제        →  point_transactions.status = PAID    (오프체인, S15P21A503-174)
백엔드 mint 제출   →  체인에 트랜잭션
민팅 확정          →  Transfer(from=0x0) 로그              ← 이 핸들러가 받는다
                      status = COMPLETED · pointBalance += value
```

결제 성공만으로 잔액을 늘리면 **민팅이 실패했을 때 DB 잔액이 체인보다 앞서 나간다.**
사용자는 쓸 수 없는 포인트를 보게 된다. `users.pointBalance` 주석이 이 관계를 못 박아
두었다 — *"표시용 선반영 잔액 — 원본은 체인 balanceOf"*. **DB 잔액은 체인의 거울이다.**

### 민팅이 별도 이벤트가 아니다

클로즈드 포인트 토큰이라 표준 ERC20 `Transfer` 하나로 민팅·소각을 모두 표현한다
(`-173`).

| 로그 | 뜻 | 담당 |
|---|---|---|
| `from = 0x0` | 민팅 (충전 확정) | **이 티켓** |
| `to = 0x0` | 소각 (인출 확정) | `-199` (조은진 님) |
| 마켓 → 사용자 | 배당 · 환불 지급 | `-195` · `Claimed` 는 `-196` |
| 사용자 → 마켓 | 베팅 예치 | `-184` |

**사용자 간 전송은 컨트랙트가 되돌린다**(`NotMarket` · `TransfersDisabled`) — 로그 자체가
생기지 않는다. 이 사실을 잘못 알고 구현했다가 리베이스에서 잡았다(§3-6).

---

## §1 구조 — 무엇이 생겼나

```text
be/src/indexer/handlers/args.ts                  수정  parseTransfer 추가
be/src/indexer/handlers/transfer.ts              신규  핸들러 (민팅 분기 + 소각 슬롯)
be/src/indexer/handlers/index.ts                 수정  HANDLERS['Transfer'] 등록
be/src/indexer/handlers/transfer.spec.ts         신규  유닛 20건
be/test/mint-confirm.integration-spec.ts         신규  통합 18건
```

**스키마 변경 없음. 마이그레이션 없음.** `@@unique([chainId, txHash, logIndex])` 가 이미
있었다.

### 1-1. `Transfer` 슬롯을 `-199` 와 나눠 쓴다

`HANDLERS` 는 **이벤트 이름당 슬롯이 하나**다. 그런데 `Transfer` 를 쓰는 티켓이 둘이다.
레지스트리 키를 두고 다투지 않도록 **한 파일 안에서 분기**했다.

```ts
if (args.from === ZERO_ADDRESS) { await confirmMint(...); return; }
if (args.to === ZERO_ADDRESS) return;   // 소각 — S15P21A503-199 의 몫. 자리를 비워 둔다
logger.warn(`민팅도 소각도 아닌 Transfer 를 건너뜀 …`);
```

`-199` 는 `handleBurn` 을 더하고 두 번째 줄을 바꾸면 된다. 그 자리를 파일 주석과
`handlers/index.ts` 주석 양쪽에 명시했다.

---

## §2 코드 — 핵심 문제와 해법

### 2-1. 로그가 원장 줄을 가리키지 않는다

`-178` 은 `EventCreated.eventId` → `chainEventId` 로 대기소와 조인했다.
**`Transfer` 에는 그런 것이 없다.**

```
Transfer 가 주는 것    from(=0x0) · to(지갑) · value(금액)
원장이 필요한 것       어느 point_transactions 줄인가
```

`point_transactions` 에도 이어줄 키가 없는데, 스키마 주석이 이유를 적어 두었다.

```prisma
// signature·nonce·deadline 은 WITHDRAW(burn) 한정 — CHARGE 는 백엔드 mint 라
// 유저 서명이 없다.
```

**인출은 유저 서명의 `nonce` 로 짝을 찾을 수 있는데 충전은 없다.** 컨트랙트 이벤트에 id 를
더하는 안은 불가능하다 — 표준 ERC20 `Transfer` 는 합의 가이드 D1 확정분이고, 파라미터를
더하면 topic0 이 바뀌어 표준에서 벗어난다.

그래서 **조건으로 찾는다.**

```ts
const charge = await tx.pointTransaction.findFirst({
  where: { userId, direction: CHARGE, status: PAID, amount: args.value },
  orderBy: { createdAt: 'asc' },   // FIFO
  select: { id: true },
});
```

### 2-2. `PAID` 만 받는다 (결정 A-1)

`REQUESTED` 줄에 민팅이 붙는다는 것은 **결제를 확인하지 않고 민팅했다**는 뜻이고 그건
사고다. 조용히 완료 처리하면 그 사고가 묻힌다. 걸러내면 `warn` 이 남고 그 줄이
`REQUESTED` 로 잔류해 드러난다.

### 2-3. 짝이 없으면 원장 줄을 만들지 않는다 (결정 B-1)

```ts
if (charge === null) { logger.warn(`짝이 되는 PAID 충전 줄이 없어 건너뜀 …`); return; }
```

줄을 만들면 **결제 근거 없이 잔액이 늘어난다** — 잘못된 컨트랙트 주소를 감시하는 것만으로
사용자 포인트가 생겨난다. 건너뛴 로그는 `chain_events` 에 남아 있으므로, 충전 API(`-174`)가
들어온 뒤 replay 로 되살릴 수 있다. 통합 테스트가 그 경로를 본다
(`충전 줄을 나중에 넣고 replay 하면 확정된다`).

### 2-4. 멱등성 — 이 티켓에서 가장 위험한 부분

완료 기준 4 는 "재처리해도 중복 증가하지 않는다" 다. **잔액은 누적값이라 본질적으로
멱등하지 않다.**

```ts
data: { pointBalance: { increment: args.value } }   // 두 번 돌면 두 번 늘어난다
```

`-178` 은 `upsert` 로 해결했지만 `increment` 에는 그런 장치가 없다. 그래서
`point_transactions` 의 UNIQUE 를 자물쇠로 썼다.

```ts
const alreadyApplied = await tx.pointTransaction.findUnique({
  where: { chainId_txHash_logIndex: coordinates },
  select: { id: true },
});
if (alreadyApplied !== null) return;   // 정상 경로다 — warn 하지 않는다
```

**체인 좌표를 기록하는 행위가 곧 "이 로그를 소비했다" 는 표시가 된다.** replay 는 매번
이 경로로 오므로 경고를 남기지 않는다.

원장 갱신과 잔액 증가는 폴러가 감싼 **한 트랜잭션** 안이라, 원장만 완료되고 잔액이 안 는
상태가 없다.

### 2-5. 파서가 주소를 소문자로 낮추는 것이 여기서 특히 중요하다

```ts
export function parseTransfer(args) {
  return attempt(() => ({
    from: address(args, 'from'),   // 체크섬 → 소문자
    to: address(args, 'to'),
    value: decimal(args, 'value'), // 10진 문자열 → bigint
  }));
}
```

체인은 체크섬 표기(`0xDDdD…`)로 주는데 `users.walletAddress` 는 소문자로 저장된다
(`auth.service.ts:199` 가 `toLowerCase()`). 안 맞추면 **조회가 0건이 되는데 에러는 안
난다** — 충전이 조용히 반영되지 않는다. `-158` 이 픽스처를 실제 모양으로 강제하면서
드러낸 흡수 지점이고, 이 티켓이 그 값을 실증했다(§3-2 ④: 소문자화를 지우면 통합 18건 중
10건이 깨진다).

---

## §3 검증 결과

### 3-1. 전체

```powershell
pnpm --filter @app/shared test   # 50 passed
pnpm --filter be test            # 230 passed (12 suites)   ← 210 → 230 (+20)
pnpm --filter be test:e2e        # 115 passed · 7 todo (7 suites)  ← 97 → 115 (+18)
pnpm lint · pnpm typecheck       # 통과
pnpm depcruise                   # no violations (113 modules / 319 deps)
```

### 3-2. 일부러 깨뜨렸다 — 그리고 **두 구멍이 나왔다**

| 심은 위반 | 유닛 (20) | 통합 (18) |
|---|---|---|
| ① 멱등 가드 제거 | 1건 실패 | **처음엔 0건** → 테스트 추가 후 **1건** |
| ② `increment` → `set` | 2건 실패 | 1건 실패 |
| ③ `status: PAID` 조건 제거 | 1건 실패 | 2건 실패 |
| ④ 파서의 주소 소문자화 제거 | 1건 실패 | **10건 실패** |
| ⑤ 사용자를 `args.to` 대신 `args.from` 으로 조회 | — | **12건 실패** |

### 3-3. ① 이 드러낸 것 — `status: PAID` 가 두 번째 멱등 장치였다

**멱등 가드를 통째로 지웠는데 통합 16건이 전부 통과했다.** 가장 위험한 완료 기준을 보는
테스트가 4건 있었는데 하나도 안 깨졌다.

이유를 파보니: 한 번 확정된 줄은 `COMPLETED` 가 되므로 `status: PAID` 조건에 다시 걸리지
않는다. **상태 전이 자체가 멱등성을 만들고 있었다.** 그래서 PAID 줄이 하나면 가드가 없어도
통과한다.

**진짜 구멍은 같은 금액의 PAID 줄이 또 남아 있을 때다.** 가드가 없으면 replay 가 그 줄을
잡아 잔액을 한 번 더 늘린다 — **결제 한 건에 포인트 두 배**다. 그 조합을 보는 테스트를
더했다.

```ts
it('같은 금액 PAID 줄이 더 있어도 replay 가 잔액을 늘리지 않는다', async () => {
  await putPaidCharge();            // 확정된 줄 외에 PAID 줄을 하나 더 남긴다
  await replay.run();
  expect(await balanceOf()).toBe(AMOUNT);
  expect(COMPLETED 줄 수).toBe(1);
});
```

재측정하니 가드를 지우면 이 1건이 깨진다.

### 3-4. ⑤ 가 드러낸 것 — 심은 위반이 위반이 아니었다

처음에 심은 것은 분기 조건을 `from === 0x0 || to === 0x0` 으로 넓히는 것이었다.
통합 16건이 전부 통과했고, 나는 테스트가 약하다고 판단해 소각 테스트를 보강했다.
**그런데 보강한 뒤에도 안 깨졌다.**

다시 보니 **그 변경은 동작을 바꾸지 않는다.** 소각이 `confirmMint` 로 들어가도 `args.to` 가
`0x0` 이라 사용자 조회가 실패해 그대로 건너뛴다. 차이는 `warn` 로그 한 줄뿐이고, 그것은
유닛 스펙의 `소각 … 경고를 남기지 않는다` 가 본다.

그래서 **진짜 위험한 변경**으로 바꿔 심었다 — 사용자를 `args.to` 대신 `args.from` 으로
찾게 하면 소각이 충전으로 처리된다. 그것은 통합 12건이 잡는다.

> **처음에 테스트 주석에 "분기를 망가뜨려 봤더니 16건 전부 통과했다, 테스트가 약하다"
> 고 적었는데 그것이 틀린 진단이었다.** 주석을 정정해 무엇이 잡히고 무엇이 안 잡히는지,
> 그리고 안 잡히는 이유가 "동작이 같기 때문" 이라고 적었다.

### 3-5. 보강한 테스트 두 건

| 테스트 | 무엇을 막나 |
|---|---|
| `같은 금액 PAID 줄이 더 있어도 replay 가 잔액을 늘리지 않는다` | 멱등 가드 제거 (§3-3) |
| `소각 로그는 PAID 줄이 남아 있어도 확정하지 않는다` | 소각을 충전으로 처리 (§3-4) |

두 번째는 **PAID 줄을 남겨 둔 상태로 소각을 흘리는 것**이 요점이다. 확정 뒤에 소각하면
잡을 줄이 없어서 소각이 잘못 처리돼도 잔액이 안 움직인다.

### 3-6. 리베이스가 실제 결함을 하나 잡았다 — 정상 트래픽에 경고를 쏟고 있었다

구현을 끝내고 `origin/develop` 에 리베이스했더니 **`-173`(포인트 토큰 컨트랙트)이 그 사이
머지돼 있었다.** 파일이 겹치지 않아 충돌은 없었지만, 이 티켓이 **의존하는 이벤트의 원본**
이라 대조했다.

ABI 는 예상과 정확히 같았다.

```
Transfer(address indexed from, address indexed to, uint256 value)   ← 파서와 일치
mint(address, uint256)                                              ← Transfer(0x0 → to)
```

**그런데 `transfer` · `transferFrom` 이 열려 있었다.** 계획서 §4-5 는 "유저 간 전송은 이
서비스에 없으므로 오면 이상 상황" 이라고 적고 `warn` 을 두었는데, 갱신된 ADR-0005 를 보면
두 함수가 **마켓 전용**으로 살아 있다.

| 함수 | 용도 | 담당 |
|---|---|---|
| `transferFrom(user → market)` | 베팅 예치 | `-184` |
| `transfer(market → user)` | 배당 · 환불 지급 | `-195` |

즉 **`from`·`to` 둘 다 non-zero 인 로그는 정상 트래픽**이다 — 베팅 한 건마다, 배당 한
건마다 온다. 그대로 두면 **정상 동작에 경고가 쏟아진다.**

잔액을 그 분기에서 건드리는 것도 안 된다 — 예치는 접수 즉시 차감되고(`schema.prisma` 의
`bets` 주석) 배당은 `Claimed`(`-196`)가 처리하므로 **양쪽 다 이중 반영**이 된다.

조용히 건너뛰도록 고치고, 유닛 스펙의 `민팅도 소각도 아닌 전송이면 … 경고를 남긴다` 를
`마켓 전송` 블록으로 바꿨다 — 원장·잔액 무변화와 **경고 없음**을 함께 단정한다.

> **테스트로는 잡히지 않는 종류였다.** 경고를 더 남기는 것은 어떤 단언도 깨뜨리지 않는다.
> 리베이스 후 의존 대상을 다시 읽은 것이 유일한 검출 경로였다.

---

## §4 아직 안 끝난 것 · 남은 위험

### 4-1. 완료 기준 대비

| 완료 기준 | 상태 |
|---|---|
| 1. 민팅 로그로 원장을 완료 처리한다 | ✅ 통합 — `COMPLETED` + 체인 좌표 4개 |
| 2. 표시 잔액을 증가시킨다 | ✅ 통합 |
| 3. 결제 성공 시점이 아니라 민팅 확정 시점에만 늘어난다 | ✅ 통합 2건 (`PAID` 만 있을 때 0 · `REQUESTED` 에 안 붙음) |
| 4. 재처리해도 중복 증가하지 않는다 | ✅ 통합 5건 (재틱 · replay 1회 · 2회 · 원장 불변 · **PAID 잔여**) |

**네 개 전부 충족했다.**

### 4-2. 구조적 한계 — 같은 금액 두 건의 매칭은 임의다

로그에 원장 id 가 없어 `(userId, CHARGE, PAID, amount)` FIFO 로 찾는다(§2-1). 그래서
**금액이 같은 충전 두 건이 동시에 `PAID` 이면 어느 줄에 붙을지 임의**다.

보장되는 것과 안 되는 것을 갈라 두면 이렇다.

| | |
|---|---|
| ✅ 총액이 정확하다 | 통합 — `둘 다 민팅되면 총액과 완료 줄 개수가 맞는다` |
| ✅ 완료 줄 개수가 정확하다 | 같은 테스트 |
| ✅ 한 건만 민팅되면 나머지가 `PAID` 로 잔류해 실패 신호가 된다 | 통합 |
| ❌ "1번 민팅이 1번 신청" 이라고 단정할 수 없다 | — |

**컨트랙트가 표준 ERC20 인 이상 없앨 수 없다.** 사용자에게 보이는 값(총액·건수)은
정확하므로 이 한계를 감수했다.

### 4-3. replay 가 잔액을 재구축하지 않는다 — `-178` 과 다른 점

`resetProjections()` 를 **건드리지 않았다.** `point_transactions` 와 `users` 는 DB 원본이라
넣으면 사용자와 충전 신청이 지워진다.

그 대가로 replay 는 §2-4 의 가드에 걸려 **전부 건너뛴다.** "재처리로 잔액이 두 배 되지
않는다"(완료 기준 4)는 충족하지만 **"망가진 잔액을 원장으로 고친다" 는 성질은 없다.**

완료 기준이 후자를 요구하지 않아 범위 밖으로 두었다. 전체 잔액 재구축은 민팅·소각·베팅·
정산 핸들러가 모두 들어온 뒤에야 성립하는 별개의 일이다.

### 4-4. 실행하지 못한 검증

- **실제 체인으로 돌려보지 않았다.** 목 어댑터로만 확인했다. `Transfer` 는 표준 ERC20 이라
  시그니처를 단정할 수 있고 `-158` 이 픽스처를 ABI 와 대조해 두었지만,
  `커밋된 ABI ↔ 배포된 컨트랙트` 는 `-160` 의 몫이다
- **충전 API(`-174`)와 맞춰 보지 않았다.** 그 티켓이 미착수라 통합 테스트가 원장 줄을 직접
  넣는다. **`putPaidCharge()` 가 그 계약을 표현하는 유일한 곳**이다

### 4-5. 남은 위험

| 위험 | 내용 |
|---|---|
| **`-174` 가 다른 상태로 줄을 남기면 조용히 안 붙는다** | `PAID` 가 아니면 예외가 아니라 `warn` + skip 이다. 원장 줄이 `PAID`·`REQUESTED` 로 잔류하는 것이 유일한 신호다 |
| **`-174` 가 체인 컬럼을 미리 채우면** | §2-4 의 가드가 그 줄을 "이미 반영됨" 으로 오인할 수 있다. 인계 코멘트의 3번이 이것이다 |
| **소각 슬롯이 비어 있다** | `to = 0x0` 로그는 지금 아무 일도 하지 않는다. 인출 잔액 차감은 `-199` 가 들어와야 동작한다 |
| **`increment` 는 체인 잔액과 대조하지 않는다** | DB 잔액은 거울이고 원본은 `balanceOf` 다. 둘이 어긋났을 때 감지하는 장치가 없다 — 별개의 일 |

### 4-6. `-174` 에 알려야 하는 것

MR 후 Jira 코멘트로 남긴다 (사용자 확인 완료).

1. 충전 줄은 `direction: 'CHARGE'` · `status: 'PAID'` 로 남겨야 민팅이 붙는다
   (`REQUESTED` 로 두면 붙지 않는다 — §2-2)
2. `amount` 는 민팅 `value` 와 **정확히 같아야** 한다 (1:1 고정 환율이므로 변환 없음)
3. 체인 컬럼 4개(`chainId`·`txHash`·`logIndex`·`blockNumber`)는 **인덱서가 채운다.**
   충전 API 가 미리 채우면 §2-4 의 멱등 가드가 오작동할 수 있다
