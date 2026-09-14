# [S15P21A503-175] 민팅 확정 인덱서 핸들러 — 계획

| | |
|---|---|
| **티켓** | [S15P21A503-175](https://ssafy.atlassian.net/browse/S15P21A503-175) — `[BE] 민팅 확정 인덱서 핸들러 구현` |
| **브랜치** | `feature/S15P21A503-175-mint-confirm-handler` |
| **상위 에픽** | `S15P21A503-92` `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` · Slice 1.0.2 |
| **담당** | 이예준 · SP 3 · High · `BE` |

**완료 기준** (티켓 본문)

1. 민팅 로그를 받아 **원장을 완료 처리**한다
2. **표시 잔액을 증가**시킨다
3. **결제 성공 시점이 아니라 민팅 확정 시점에만** 잔액이 늘어난다
4. **재처리해도 중복 증가하지 않는다**

---

## 1. 왜 이 작업이 필요한가

충전은 **오프체인 결제 → 온체인 민팅** 두 단계다. 그 사이가 벌어져 있다.

```
사용자 결제      →  point_transactions  status = PAID     (오프체인, -174)
백엔드 mint 제출 →  체인에 트랜잭션
민팅 확정        →  Transfer(from=0x0) 로그              ← 이 티켓이 받는다
                    status = COMPLETED · pointBalance += amount
```

**결제 성공만으로 잔액을 늘리면 안 된다**(완료 기준 3). 민팅이 실패할 수 있고, 그러면
DB 잔액은 늘었는데 체인 잔액은 그대로다. `users.pointBalance` 주석이 이 관계를 못 박아
두었다.

```prisma
// 표시용 선반영 잔액 — 원본은 체인 balanceOf.
pointBalance BigInt @default(0)
```

**DB 잔액은 체인의 거울이다.** 거울이 원본보다 앞서 나가면 사용자는 쓸 수 없는 포인트를
보게 된다.

## 2. 현재 상태

### 2-1. 있는 것

| | |
|---|---|
| `Transfer` 이벤트 감시 | `TOKEN_EVENTS = ['Transfer']` · `watched-events.ts` |
| ABI 조각 | `event Transfer(address indexed from, address indexed to, uint256 value)` — 표준 ERC20 |
| 픽스처 | `transfer()` · `minted()`(from=0x0) · `burned()`(to=0x0) — `-158` |
| args 파서 원시 함수 | `address` · `decimal` — `-178` 이 세운 것 |
| 핸들러 패턴 | `-178` 의 `event-created.ts` (warn-and-skip · 파서 경유 · upsert 지향) |
| 원장 · 잔액 테이블 | `point_transactions` · `users.pointBalance` |

**민팅은 별도 이벤트가 아니다.** 클로즈드 포인트 토큰이라 표준 ERC20 `Transfer` 하나로
민팅(`from = 0x0`)·소각(`to = 0x0`)을 모두 표현한다(`-173`).

### 2-2. 없는 것

| | 담당 | 상태 |
|---|---|---|
| `point_transactions` 를 쓰는 코드 | **`-174`**(조은진 님) 충전 API · 모킹 결제 | 미착수 |
| 포인트 토큰 컨트랙트 | `-173`(이정태 님) | 진행 중 |
| `parseTransfer` | **이 티켓** | — |
| `HANDLERS['Transfer']` | **이 티켓** | 빈 슬롯 |

**`be/src/modules/` 에는 `auth` 하나뿐이다.** `point_transactions` 를 쓰는 코드가 저장소에
없고 `CHARGE_STATUSES` 는 소비자가 없다. `-178` 과 같은 구도다 — **읽는 쪽이 먼저 간다.**

## 3. 핵심 문제 — 로그가 원장 줄을 가리키지 않는다

`EventCreated` 는 `eventId` 가 있어서 `chainEventId` 로 대기소와 조인했다.
**`Transfer` 에는 그런 것이 없다.**

```
Transfer 가 주는 것    from(=0x0) · to(지갑) · value(금액)
원장이 필요한 것       어느 point_transactions 줄인가
```

`point_transactions` 를 봐도 이어줄 키가 없다. 스키마 주석이 그 이유를 적어 두었다.

```prisma
// signature·nonce·deadline 은 WITHDRAW(burn) 한정 — CHARGE 는 백엔드 mint 라
// 유저 서명이 없다.
```

**인출은 유저 서명에 `nonce` 가 있어 짝을 찾을 수 있는데, 충전은 없다.** 컨트랙트를 고쳐
이벤트에 id 를 넣는 안은 불가능하다 — 표준 ERC20 `Transfer` 는 합의 가이드 D1 확정분이고,
파라미터를 더하면 topic0 이 바뀌어 표준에서 벗어난다.

그래서 **매칭 규칙을 이 티켓이 정해야 한다.** §7-A 에서 결정을 받는다.

## 4. 무엇을 할 것인가

```
be/src/indexer/handlers/args.ts            수정  parseTransfer 추가
be/src/indexer/handlers/transfer.ts        신규  핸들러 (민팅 분기 + 소각 슬롯)
be/src/indexer/handlers/index.ts           수정  HANDLERS['Transfer'] 등록
be/src/indexer/handlers/transfer.spec.ts   신규  유닛 (건너뛰는 경로 · 금액 계산)
be/test/mint-confirm.integration-spec.ts   신규  통합 (원장·잔액·멱등·replay)
```

### 4-1. `Transfer` 슬롯을 `-199` 와 나눠 쓴다

`HANDLERS` 는 **이벤트 이름당 슬롯이 하나**다. 그런데 `Transfer` 를 쓰는 티켓이 둘이다.

| 로그 | 뜻 | 담당 |
|---|---|---|
| `from = 0x0` | 민팅 (충전 확정) | **이 티켓** |
| `to = 0x0` | 소각 (인출 확정) | `-199`(조은진 님) "포인트 인출 API와 소각 확정 처리" |

레지스트리 키를 두고 다투지 않도록 **한 파일 안에서 분기**한다.

```ts
export async function handleTransfer(tx, event) {
  const args = parseTransfer(event.args);   // from · to · value
  if (isZero(args.from)) return handleMint(tx, event, args);
  if (isZero(args.to))   return;            // 소각 — S15P21A503-199 의 몫. 자리를 비워 둔다
  return;                                    // 유저 간 전송 — 이 서비스에 없다. warn
}
```

`-199` 는 `handleBurn` 을 더하고 두 번째 줄을 바꾸면 된다. **파일 주석에 그 자리를
명시한다.**

### 4-2. `parseTransfer` — 파서에 넣는 이유

`-178` 이 세운 원시 함수를 그대로 쓴다.

```ts
export function parseTransfer(args: Record<string, unknown>): ParseResult<TransferArgs> {
  return attempt(() => ({
    from: address(args, 'from'),   // 체크섬 → 소문자
    to: address(args, 'to'),       // 체크섬 → 소문자
    value: decimal(args, 'value'), // 10진 문자열 → bigint
  }));
}
```

**`address` 가 소문자로 낮추는 것이 이 티켓에서 특히 중요하다.** 체인은 체크섬
표기(`0xDDdD…`)로 주는데 `users.walletAddress` 는 소문자로 저장된다
(`auth.service.ts:199` 가 `toLowerCase()`). 안 맞추면 **조회가 0건이 되는데 에러는 안
난다** — 충전이 조용히 반영되지 않는다.

### 4-3. 멱등성 — 이 티켓에서 가장 위험한 부분

완료 기준 4 는 "재처리해도 중복 증가하지 않는다" 다. **잔액은 누적값이라 본질적으로
멱등하지 않다.**

```ts
await tx.user.update({ where: { id }, data: { pointBalance: { increment: value } } });
```

이 줄을 두 번 실행하면 두 번 늘어난다. `-178` 은 `upsert` 로 해결했지만 `increment` 에는
그런 장치가 없다.

**`point_transactions` 의 UNIQUE 를 자물쇠로 쓴다.**

```prisma
@@unique([chainId, txHash, logIndex])
```

```
1. 이 (chainId, txHash, logIndex) 를 이미 가진 줄이 있나?
     있다 → 이 로그는 이미 반영됐다. 아무것도 하지 않고 끝낸다.   ← 멱등성이 여기서 성립
2. 없다 → PAID 줄 하나를 잡아 COMPLETED + 체인 좌표를 기록
3. pointBalance += value
```

**1번이 없으면 replay 가 잔액을 두 배로 만든다.** 체인 좌표를 기록하는 행위가 곧
"이 로그를 소비했다" 는 표시가 된다.

세 단계는 폴러가 이미 감싸 둔 한 트랜잭션 안에서 일어난다 — 2번만 되고 3번이 안 되는
상태가 없다.

### 4-4. `resetProjections` 를 건드리지 않는다

`-178` 과 다른 점이다. `point_transactions` 와 `users` 는 **DB 원본**이다.

```
// schema.prisma 머리말
DB 원본         users · ai_contents · pending_event_metadata · ...
혼합형          bets · point_transactions  (접수는 DB, 이행 결과는 인덱서)
```

`resetProjections` 에 넣으면 **사용자와 충전 신청이 지워진다.** 넣지 않는다.

그 대가로 **replay 는 잔액을 재구축하지 않는다** — 4-3 의 1번에 걸려 전부 건너뛴다.
"중복 증가하지 않는다"(완료 기준 4)는 충족하지만 "망가진 잔액을 원장으로 고친다" 는
성질은 없다. **완료 기준이 그것을 요구하지 않으므로 범위 밖**이고, 결과 문서에 명시한다.

### 4-5. 던지지 않는다

`-178` 과 같다. 핸들러가 던지면 인덱서 트랜잭션이 롤백되고 커서가 안 움직여서 **이벤트
하나가 인덱서 전체를 세운다.** 이상 상황은 `warn` + 그 로그만 건너뛴다.

| 상황 | 처리 |
|---|---|
| args 파싱 실패 | warn · skip |
| 이미 반영된 로그 | **조용히 skip** (정상 경로다. warn 하지 않는다) |
| `to` 주소의 사용자가 없다 | warn · skip |
| 짝이 되는 원장 줄이 없다 | warn · skip — §7-B |
| 유저 간 전송 (`from`·`to` 둘 다 non-zero) | warn · skip |

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 금액이 정확히 반영되는가 | 통합 — `pointBalance` 전후 차이가 `value` 와 같다 |
| 2. 원장이 완료 처리되는가 | 통합 — `status = COMPLETED` + 체인 좌표 4개 |
| 3. **결제만으로는 안 늘어난다** | 통합 — `PAID` 줄만 만들고 틱해도 잔액 0 (완료 기준 3) |
| 4. **재처리해도 안 늘어난다** | 통합 — 커서 되돌려 재틱 · `replay.run()` 2회 (완료 기준 4) |
| 5. 짝이 없으면 잔액이 안 움직인다 | 통합 — 원장 줄 없이 민팅만 |
| 6. 소각은 건너뛴다 | 유닛 — `burned()` 픽스처로 잔액·원장 무변화 |
| 7. 체크섬 주소로 와도 사용자를 찾는다 | 유닛 — `to` 를 체크섬으로 주고 조회 성립 |
| 8. 던지지 않는다 | 유닛 — 모든 이상 상황에서 `resolves` |

**그리고 일부러 깨뜨린다** — 멱등 가드 제거 · `increment` 를 `set` 으로 · 상태 조건 제거 ·
주소 소문자화 제거. 각각 몇 건이 깨지는지 세어 결과 문서에 적는다. `-178` 에서 이 단계가
테스트 하나를 더 만들게 했다.

## 6. 하지 않을 것

- **`-174` 의 충전 API 를 만들지 않는다.** 원장 줄을 만드는 것은 그 티켓이다. 테스트가
  직접 줄을 넣는다
- **`resetProjections` 를 건드리지 않는다** (§4-4)
- **소각(`to = 0x0`) 처리를 만들지 않는다.** `-199` 의 몫이고, 자리만 비워 둔다
- **`users.pointBalance` 를 체인 `balanceOf` 와 대조하지 않는다.** 원본 대조는 별개의 일이다
- **스키마를 바꾸지 않는다.** `@@unique([chainId, txHash, logIndex])` 가 이미 있다

## 7. 열린 질문 — 결정이 필요하다

### A. 민팅 로그를 어느 원장 줄에 붙이나

로그에 id 가 없으므로(§3) 조건으로 찾아야 한다.

```ts
const row = await tx.pointTransaction.findFirst({
  where: { userId, direction: 'CHARGE', status: 'PAID', amount: value },
  orderBy: { createdAt: 'asc' },   // FIFO
});
```

**`(userId, direction, amount)` 로 좁히고 `status` 로 거른 뒤 가장 오래된 것.** 다른 방법이
없어서 이렇게 되는데, 물어볼 것은 **`status` 조건**이다.

| 안 | 매칭 대상 | 판단 |
|---|---|---|
| **A-1 `PAID` 만** | 결제가 확인된 줄만 | ✅ **권장** |
| A-2 `REQUESTED` 도 허용 | 결제 확인 전 줄도 | ❌ 결제 없이 민팅된 것을 정상 처리해 버린다 |

**A-1 을 권합니다.** `REQUESTED` 상태의 줄에 민팅이 붙는다는 것은 *결제를 확인하지 않고
민팅했다* 는 뜻이고, 그건 사고입니다. 조용히 완료 처리하면 그 사고가 묻힙니다. A-1 이면
`warn` 이 남고 원장 줄이 `REQUESTED` 로 잔류해 드러납니다.

> **금액이 같은 충전 두 건이 동시에 `PAID` 이면 어느 줄에 붙을지 임의입니다.** FIFO 로
> 결정적이긴 하지만 "1번 민팅이 1번 신청" 이라고 단정할 수 없습니다. 다만 **총액과 줄
> 개수는 정확**하고, 한 건만 민팅되면 나머지가 `PAID` 로 잔류해 실패 신호가 됩니다.
> 이 한계는 컨트랙트가 표준 ERC20 인 이상 없앨 수 없어서, 결과 문서에 남깁니다.

### B. 짝이 되는 원장 줄이 없는 민팅을 어떻게 하나

민팅 로그는 왔는데 조건에 맞는 `PAID` 줄이 없는 경우다. (`-174` 가 아직 없으니 **초기에는
이게 기본 상태**다.)

| 안 | 내용 | 판단 |
|---|---|---|
| **B-1 건너뛴다** | warn 만 남기고 잔액·원장 모두 그대로 | ✅ **권장** |
| B-2 원장 줄을 새로 만든다 | `COMPLETED` 줄을 생성하고 잔액을 늘린다 | ❌ |

**B-1 을 권합니다.** B-2 는 **원장에 없는 돈을 만드는 것**입니다. 결제 기록 없이 잔액이
늘어나므로, 버그나 잘못된 컨트랙트 주소 감시가 곧바로 사용자 잔액이 됩니다.
B-1 이면 원장이 유일한 근거로 남고, 건너뛴 로그는 `chain_events` 에 있으니 `-174` 가
들어온 뒤 replay 로 되살릴 수 있습니다 — `-178` 의 "메타를 나중에 넣고 replay" 와 같은
경로입니다.

### C. `-174` 에 알려야 할 것 — 확인 부탁

이 티켓이 정하면 `-174`(조은진 님)가 맞춰야 하는 것이 셋입니다. MR 후 Jira 코멘트로
남길 예정인데, 내용이 맞는지 봐 주세요.

1. 충전 줄은 `direction: 'CHARGE'` · `status: 'PAID'` 로 남겨야 민팅이 붙는다
   (`REQUESTED` 로 두면 붙지 않는다 — §7-A)
2. `amount` 는 민팅 `value` 와 **정확히 같아야** 한다 (1:1 고정 환율이므로 변환 없음)
3. 체인 컬럼 4개(`chainId`·`txHash`·`logIndex`·`blockNumber`)는 **인덱서가 채운다.**
   충전 API 가 미리 채우면 §4-3 의 멱등 가드가 그 줄을 "이미 반영됨" 으로 오인한다

---

## 8. 계획 정정 (2026-09-02) — 마켓 전송은 이상 상황이 아니다

구현을 끝내고 `origin/develop` 에 리베이스했더니 **`-173`(포인트 토큰 컨트랙트)이
머지돼 있었다.** 그 컨트랙트와 갱신된 `docs/adr/0005-closed-point-token.md` 를 대조한
결과 **§4-1 과 §4-5 의 세 번째 분기가 틀렸다.**

계획서는 이렇게 적었다.

> 유저 간 전송 (`from`·`to` 둘 다 non-zero) → warn · skip
> 클로즈드 포인트 토큰에 그런 경로가 없으므로 오면 이상 상황이다

**ADR-0005 갱신분이 두 함수를 마켓 전용으로 열어 두었다.**

| 함수 | 누가 | 용도 |
|---|---|---|
| `transferFrom(user → market)` | 마켓만 | 베팅 예치 `-184` |
| `transfer(market → user)` | 마켓만 | 배당 · 환불 지급 `-195` |
| `approve` | — | 항상 `TransfersDisabled` 로 되돌린다 |

즉 **`from`·`to` 둘 다 non-zero 인 로그는 정상 트래픽이다** — 베팅 한 건마다, 배당 한
건마다 온다. `warn` 을 두면 정상 트래픽에 경고가 쏟아진다.

**잔액을 여기서 건드려도 안 된다 — 양쪽 다 이중 반영이 된다.**

- 베팅 예치는 **접수 즉시** `pointBalance` 를 차감한다 (`schema.prisma` 의 `bets` 주석)
- 배당 지급은 `Claimed` 이벤트가 처리한다 (`-196`)

사용자 간 전송은 컨트랙트가 `NotMarket` · `TransfersDisabled` 로 되돌리므로 **로그 자체가
생기지 않는다.** 그래서 남는 이상 분기가 없고, 조용히 건너뛰는 것으로 고쳤다.

유닛 스펙의 `민팅도 소각도 아닌 전송이면 … 경고를 남긴다` 를 지우고
`마켓 전송 (from · to 둘 다 non-zero)` 블록으로 바꿨다 — 원장·잔액 무변화와 **경고 없음**을
함께 단정한다.
