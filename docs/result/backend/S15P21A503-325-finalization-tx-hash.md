# [S15P21A503-325] 결과 확정·취소 요청의 트랜잭션 해시 기록 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-325](https://ssafy.atlassian.net/browse/S15P21A503-325) — `[BE] 결과 확정·취소 요청의 트랜잭션 해시 기록` |
| **상위 에픽** | [S15P21A503-94](https://ssafy.atlassian.net/browse/S15P21A503-94) `[DEV] 1.5 관리자가 결과를 확정한다.` |
| **브랜치** | `feature/S15P21A503-325-finalization-tx-hash` (`develop` @ `3e61eab`) |
| **계획서** | [`docs/plan/backend/S15P21A503-325-finalization-tx-hash.md`](../../plan/backend/S15P21A503-325-finalization-tx-hash.md) |
| **담당** | 조은진 (BE) · Medium |

**한 줄 결과** — 확정·취소 요청이 나갔다는 사실을 **새 표 하나**에 남기고 관리자 목록에 실었다.
관리자가 새로고침해도 자기가 눌렀다는 것이 화면에 남고, 인덱서가 반영하면 그 표시가 사라진다.
**인덱서 코드는 한 줄도 바뀌지 않았고** `betting_events` 와 `status` enum 도 그대로다.

---

## §0 개념 정리 — 이 문서를 읽는 데 필요한 넷

### 0-1. 확정·취소 API 는 결과를 기다리지 않는다

관리자가 "결과 확정" 을 누르면 서버는 온체인 트랜잭션을 **던지고 바로 응답한다.** 채굴을
기다리면 관리자가 최대 1분씩 멈춰 있게 되기 때문이다. 그래서 응답은 영수증이 아니라 **접수증**
(`202 Accepted` + `txHash`)이고, 이벤트 상태가 실제로 바뀌는 것은 그 뒤다.

```text
[관리자] 확정 클릭
   │
   ├─ 서버: 트랜잭션 전송 → 202 + txHash            ← 여기서 응답이 끝난다
   │
   ├─ (채굴 대기 … 로컬은 수 초, Sepolia 는 십수 초~1분)
   │
   └─ 인덱서가 EventSettled 로그 수신 → status = SETTLED
```

### 0-2. "프로젝션" 은 체인 로그로 다시 만들 수 있는 표다

`betting_events` 는 인덱서가 체인 로그를 읽어 채우는 표다. `pnpm replay` 는 이 표를 **비우고
로그로 재구축**한다. 그래서 여기에 컬럼을 더하면 **replay 한 번에 그 값이 사라진다** — 로그에
없는 값은 되살릴 방법이 없다. 티켓이 컬럼 추가를 금지한 이유다.

### 0-3. 논스는 계정별로 **순서대로만** 실행된다

관리자 지갑은 [`rpc-admin-tx.adapter.ts`](../../../be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts)
에서 `NonceManager` 로 감싸여 논스를 순차 배정한다(`N`, `N+1`, …). 이더리움은 한 계정의
트랜잭션을 논스 순서대로만 실행하므로:

> **같은 이벤트에 두 번 요청하면 결과를 정하는 것은 언제나 첫 번째다.**
> 두 번째는 첫 번째가 박힌 뒤 되돌려지거나(`EventAlreadyFinalized`), 첫 번째 뒤에 밀려 있다.

이 문장 하나가 아래 설계 절반을 정했다.

### 0-4. 이 티켓이 만드는 것은 **관측**이지 복구가 아니다

요청이 왜 반영되지 않는지 **읽을 재료**를 준다. 갇힌 트랜잭션을 푸는 버튼은 만들지 않았다
(§5-2).

---

## §1 구조 — 무엇이 어디에 생겼나

```text
be/prisma/schema.prisma                                     수정  EventFinalizationRequest 모델
be/prisma/migrations/20260908081638_event_finalization_request/  신규  CREATE TABLE 하나
be/src/modules/betting-events/
  dto/admin-betting-events-page.response.dto.ts             신규  관리자 전용 응답 DTO 3종
  betting-events.service.ts                                 수정  기록 · 결합 · 관리자 목록
  admin-betting-events.controller.ts                        수정  응답 타입과 Swagger 설명
  betting-events.controller.ts                              수정  "관리자와 완전히 같다" 정정
  betting-events.service.spec.ts                            수정  단위 12건 추가
be/test/
  admin-settle-cancel.e2e-spec.ts                           수정  기록 e2e 4건 추가
  admin-betting-events-list.e2e-spec.ts                     수정  노출 e2e 5건 추가
  betting-events-list.e2e-spec.ts                           수정  공개/관리자 동일성 단언 갱신
```

### 1-1. 데이터가 흐르는 자리

```text
POST /admin/betting-events/{id}/settlement
        │
        ├─ ① 사전 검사 (종결됨? 마감 전? 없는 선택지?)      ← 기존
        ├─ ② 체인 전송 → SentTx{chainId, txHash, nonce}    ← 기존
        ├─ ③ event_finalization_requests 에 INSERT         ← 이 티켓
        └─ ④ 202 접수증 반환                               ← 기존

GET /admin/betting-events
        │
        ├─ 이벤트 페이지 조회                               ← 기존
        ├─ chainEventId 로 요청 결합 (FK 아님)              ← 이 티켓
        └─ status 가 SETTLED·CANCELLED 면 빼고 응답          ← 이 티켓
```

### 1-2. 표 셋의 역할이 다르다

| 표 | 누가 쓰나 | replay 가 지우나 | 잃으면 |
|---|---|---|---|
| `betting_events` | 인덱서 | **지운다** | 로그로 복구된다 |
| `pending_event_metadata` | API (생성) | 안 지운다 | **복구 불가** — 제목·라벨이 서버에만 있다 |
| `event_finalization_requests` | API (확정·취소) | 안 지운다 | 추적 정보만 빈다 |

세 번째 열이 이 티켓이 **새 표를 만든** 이유이고, 네 번째 열이 **쓰는 순서를 생성 경로와
반대로** 잡은 이유다(§2-2).

---

## §2 코드 — 무엇을 왜 그렇게 썼나

### 2-1. 표 — FK 를 걸지 않았다

```prisma
model EventFinalizationRequest {
  id                 BigInt  @id @default(autoincrement())
  chainEventId       String  @unique @db.VarChar(100)
  kind               String  @db.VarChar(10)   // 'SETTLE' | 'CANCEL'
  winningOptionIndex Int?                       // SETTLE 일 때만
  chainId            Int
  txHash             String  @db.VarChar(66)
  nonce              Int
  requestedAt        DateTime @default(now()) @db.Timestamptz(3)

  @@map("event_finalization_requests")
}
```

**`betting_events` 로 FK 를 걸지 않은 것이 이 표의 핵심 결정이다.** `pnpm replay` 의
`resetProjections` 가 `betting_events` 행을 지우기 때문이다([S15P21A503-263](https://ssafy.atlassian.net/browse/S15P21A503-263)).

| FK 를 걸면 | 무슨 일이 나나 |
|---|---|
| `ON DELETE RESTRICT` | replay 가 다시 FK 에 걸려 멈춘다 — 263 이 고친 문제의 재발 |
| `ON DELETE CASCADE` | DB 가 소유한 데이터가 프로젝션 재구축에 딸려 사라진다 |

`chainEventId` 는 **온체인 정체성**이라 replay 후에도 같은 값으로 다시 생긴다. 장기 잔류 조회
(`listStalePending`)가 `metadataHash` 로 FK 없이 결합하는 것과 같은 방식이다.

`updatedAt` 이 없는 것은 **덮어쓰지 않기 때문**이다(§2-3).

### 2-2. 쓰는 순서 — 생성 경로와 반대다

[S15P21A503-271](https://ssafy.atlassian.net/browse/S15P21A503-271)(생성)은 대기 줄을 전송
**전에** 넣는다. 제목·라벨이 서버에만 있어 잃으면 복구할 수 없기 때문이고, 그래서 그쪽
`txHash` 는 nullable 이다.

확정·취소는 **전송 전에 잃을 것이 없다.** 로그가 필요한 값을 전부 싣고 온다
([S15P21A503-191](https://ssafy.atlassian.net/browse/S15P21A503-191)의 판단이 지금도 맞다).

```text
생성   : ① INSERT → ② 전송 → ③ UPDATE 로 해시 채움   ⇒ txHash nullable
확정·취소: ① 전송 → ② INSERT                          ⇒ txHash NOT NULL
```

①과 ② 사이에 서버가 죽으면 **행 자체가 없다.** 추적 정보만 비고 기능에는 영향이 없다.

쓰기 실패는 **던지지 않고 warn 만** 남긴다(생성 경로 `recordSentTx` 와 같은 판단).

> 전송은 이미 끝났다. DB 를 못 썼다고 502 를 돌려주면 관리자는 *"안 갔구나"* 로 읽고 다시
> 누른다 — **막으려던 일이 그대로 일어난다.**

### 2-3. 두 번째 요청이 첫 행을 덮지 않는다

`upsert` 가 아니라 `create` 하고 **UNIQUE 위반(P2002)을 삼킨다.**

```ts
.catch((error: unknown) => {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    return;                       // 이미 요청이 있다 = 남기려던 사실 그대로
  }
  this.logger.warn(`확정·취소 요청 기록 실패 — …`);
});
```

§0-3 대로 **결과를 정하는 것은 첫 트랜잭션**이다. 마지막 해시로 덮으면 관리자에게 체인에
물어볼 대상을 틀리게 알려주게 된다 — 그 tx 는 결과를 정하지 못한다.

확정을 보낸 뒤 취소를 보내는 경우도 같은 규칙으로 풀린다. 취소는 `N+1` 이라 확정을 이길 수
없으므로 **확정을 계속 보여주는 것이 정직한 답**이다.

### 2-4. "반영되면 사라진다" 는 저장값이 아니라 판정값이다

완료 기준 ②를 **인덱서가 이 표를 지우게 해서** 채우지 않았다. 인덱서가 DB 원본을 지우는 것은
소유권 위반이고([S15P21A503-178](https://ssafy.atlassian.net/browse/S15P21A503-178)), 그러면
인덱서가 이 표의 존재를 알아야 한다.

대신 응답을 만들 때 판정한다.

```ts
const reflected = row.status === SETTLED || row.status === CANCELLED;

return {
  ...this.toItem(row, closingThreshold, odds),
  pendingFinalization: reflected ? null : (pending.get(row.chainEventId) ?? null),
};
```

`status` 를 조회 시점에 파생하는 `deriveStatus` 와 같은 성질이다.
**결과적으로 인덱서 핸들러를 한 줄도 건드리지 않았다.**

### 2-5. 관리자 목록에만 실었다 — 공개 목록과 갈랐다

`listEvents` 를 공개 컨트롤러와 관리자 컨트롤러가 **같이 쓰고 있었다.** 그대로 필드를 더하면
로그인 없이 부르는 API 가 관리자의 운영 의도를 싣는다.

> **취소는 마감 전에도 가능하다.** 아직 체인에 박히지도 않은 취소 요청이 공개 목록에 뜨면,
> 확정되지 않은 사실로 일반 사용자의 참여 판단이 바뀐다.

페이지 조회를 `queryEventPage` 로 뽑아 둘이 공유하고, 조립만 갈랐다.

```text
queryEventPage(query)          ← 행·배당·페이지 메타 (공유)
   ├─ listEvents          → BettingEventsPageDto        (공개)
   └─ listEventsForAdmin  → AdminBettingEventsPageDto   (+ pendingFinalization)
```

Swagger 이름이 갈려야 해서 `AdminBettingEventsPageDto extends BettingEventsPageDto` 를 두었다.
그 대가로 공개 컨트롤러 설명의 *"응답이 관리자와 완전히 같다"* 한 줄과, 그 문장을 검사하던
e2e 단언을 함께 고쳤다(§3-2).

### 2-6. 응답 모양

```jsonc
// GET /api/v1/admin/betting-events → data.items[]
"pendingFinalization": {
  "kind": "SETTLE",              // "SETTLE" | "CANCEL"
  "winningOptionIndex": 1,       // CANCEL 이면 null
  "chainId": 31337,
  "txHash": "0x…",               // 첫 요청의 해시
  "nonce": "7",                  // 문자열 — 접수증 규칙과 맞춘다
  "requestedAt": "2026-09-08T05:12:00.000Z"
}
// 요청이 없거나 이미 반영됐으면 null
```

`null` 을 생략하지 않는다. "요청 없음" 과 "필드 없음" 이 화면에서 달라야 한다.

`nonce` 를 넣은 이유는 **체인에 묻지 않고 큐 상태를 읽기 위해서**다.

```text
이벤트 12 → nonce 7 요청, 미반영
이벤트 13 → nonce 8 요청, 미반영     ⇒ 7 이 안 박혀 뒤가 다 밀렸다
```

---

## §3 검증 결과

### 3-1. 실제로 돌린 명령

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec prisma migrate dev --name event_finalization_request` | 새 표 하나만 생성. 기존 표 변경 0 |
| `pnpm test` (단위 + e2e) | **547 passed**, 29 skipped, 6 todo, **실패 0** |
| `pnpm typecheck` | be · fe · contracts · shared 전부 통과 |
| `pnpm lint` | 통과 |
| `pnpm depcruise` | `no dependency violations found` (249 modules) |

### 3-2. 완료 기준 대조

| 완료 기준 | 확인 |
|---|---|
| ① 관리자 목록에서 "요청 보냄 / 반영 대기 중" 을 구분할 수 있다 | e2e — 확정 요청 후 목록 항목에 `pendingFinalization` 이 실린다 |
| ② 인덱서가 반영하면 그 표시가 사라진다 | e2e — `SETTLED`·`CANCELLED` 로 만들면 행이 남아 있어도 `null` |
| ③ `betting_events` 에 컬럼을 더하지 않는다 | 마이그레이션 SQL 이 `CREATE TABLE` 하나뿐 |
| ④ `status` enum 을 건드리지 않는다 | `@app/shared` 무변경 |

### 3-3. 새로 추가한 테스트

**단위 12건** (`betting-events.service.spec.ts`)

- 확정·취소 요청이 전송된 트랜잭션 정보 그대로 기록된다
- 전송이 실패하면 아무것도 쓰지 않는다 (순서가 반대면 보내지도 않은 요청이 남는다)
- 기록에 실패해도 접수증은 정상으로 나간다
- P2002 는 정상 경로다 — 덮지 않고 접수증만 돌려준다
- 반영 전이면 목록에 실리고, `SETTLED`·`CANCELLED` 면 `null` 이다
- 이번 페이지의 `chainEventId` 로만 읽고, 행이 없으면 조회를 아예 하지 않는다
- 공개 목록에는 그 칸이 없다

**e2e 9건**

- 접수증과 같은 해시·논스로 실제 DB 에 남는다
- **두 번 보내도 첫 요청이 그대로 남고 접수증은 두 번째 것이 나간다** ← UNIQUE 제약은 실 DB 라야 확인된다
- 전송 전에 걸러진 요청(422)은 남기지 않는다
- 공개 응답에는 그 칸이 아예 없고, 그 칸을 빼면 두 경로의 본문이 같다

### 3-4. 기존 테스트 하나를 고쳤다

`betting-events-list.e2e-spec.ts` 의 *"같은 데이터에 두 경로의 본문이 같다"* 가 공개·관리자
응답을 **통째로 비교**하고 있었다. 이 티켓이 그 계약을 의도적으로 깬다.

단언을 지우지 않고 **뜻을 좁혔다** — `pendingFinalization` 한 칸을 빼면 여전히 같아야 한다.
두 경로가 조용히 갈라지는 것을 잡아내던 역할은 그대로 남는다.

### 3-5. 수동 관통 확인 — 실제 하드햇 + 인덱서

자동 테스트는 `CHAIN_ADAPTER=mock` 이라 트랜잭션이 실제로 나가지 않는다. **로컬 스택을
전부 띄워 손으로 확인했다**([S15P21A503-191](https://ssafy.atlassian.net/browse/S15P21A503-191)
과 같은 절차).

```
pnpm chain:node → pnpm chain:deploy:local → pnpm seed → pnpm dev
```

| # | 확인 | 결과 |
|---|---|---|
| 1 | 이벤트 생성 → 인덱서 결합 | 202, 수 초 뒤 목록에 `CLOSED`, `pendingFinalization=null` |
| 2 | 확정 요청 (`id=5`) | 202 `txHash=0x02c0…5ad5` `nonce=4` |
| 3 | **DB 기록** | `event_finalization_requests` 에 접수증과 **같은 해시·논스**로 1행 |
| 4 | **"요청 보냄" 구간** | 취소 직후 조회 → `status=OPEN` 인데 `pendingFinalization` 에 `CANCEL`·`nonce="6"` |
| 5 | **반영 후** | 인덱서가 `CANCELLED` 로 전이 → 같은 항목이 `pendingFinalization=null` |
| 6 | 공개 목록 | 필드 **키 자체가 없다** (`keys` 12개, `pendingFinalization` 미포함) |
| 7 | 인가 회귀 | 토큰 없음 401 · 일반 회원 403 · 공개 목록 200 |
| 8 | 시드 이벤트(`chainEventId` 비십진수) | 7건 전부 정상 조회, `pendingFinalization=null` |

4번이 이 티켓의 핵심이다. **`status` 는 아직 안 바뀌었는데 요청은 보였다** — 관리자가
새로고침해도 자기가 눌렀다는 것이 남는다는 뜻이고, 5번이 그것이 저절로 사라지는 것을 보였다.

#### 두 번째 클릭은 **기록되지도 않았다** — 예상과 달랐다

같은 이벤트에 취소를 연달아 두 번 보냈다.

```
1회차 → 202  nonce=8
2회차 → 409  EVENT_CHAIN_REJECTED  details.failure="REVERTED"
```

DB 에는 1회차만 남았다. **P2002 경로를 타지 않았다** — 로컬 하드햇이 즉시 채굴하므로 2회차의
`estimateGas` 단계에서 컨트랙트가 이미 되돌리고, 전송 자체가 성립하지 않아 기록 시도도 없다.

이것이 뜻하는 바:

- 티켓이 걱정한 **가스 소각은 로컬에서는 재현되지 않는다.** `estimateGas` 가 서명 **전에**
  터지므로 가스가 들지 않는다([S15P21A503-336](https://ssafy.atlassian.net/browse/S15P21A503-336)
  의 단계 구분과 같다)
- 소각이 실제로 일어나려면 **첫 tx 가 아직 pending 인 동안** 두 번째를 보내야 한다 — 그때는
  `estimateGas` 가 통과하고(체인 상태가 아직 안 바뀌었으므로) 브로드캐스트된 뒤 revert 된다.
  로컬 즉시 채굴로는 그 창을 만들 수 없다
- **P2002 무시 경로는 자동 테스트로만 검증됐다**(단위 1건 · e2e 1건). 실 체인에서 그 경로를
  탄 것은 보지 못했다

### 3-6. 실행하지 못한 검증

- **화면 확인 안 함.** FE 연동은 이 티켓 범위가 아니다(§4).
- **replay 를 직접 돌리지 않음.** `replay.integration-spec.ts` 가 통과하는 것으로 갈음했다 —
  FK 를 걸었다면 이 스펙이 깨진다.
- **논스 순차 실행을 실측하지 않음.** §0-3 은 코드(`NonceManager`)와 이더리움 규약에서 온
  것이다. 위 두 번째 클릭 실험이 방증이지만(첫 tx 가 이겼다) 직접적인 증거는 아니다.
- **베팅이 있는 상태의 확정 안 봄.** 191 과 같은 이유로 풀이 0 인 상태만 봤다. 이 티켓이
  베팅을 건드리지 않아 영향은 없다.

> ⚠️ 로컬 하드햇을 새로 띄우면 `indexer_cursors` 에 이전 실행의 블록 번호가 남아 **인덱서가
> 오류 없이 조용히 멈춘다.** 이번에도 커서가 `100` 인데 체인은 `0` 부터라, 커서를 지우고
> 진행했다. 저장소에 복구 절차가 없는 것은 별도 과제다.

---

## §4 FE 연동은 아직이다

[S15P21A503-328](https://ssafy.atlassian.net/browse/S15P21A503-328)([FE] 확정 요청 처리 상태와
반영 대기 표시)은 **목업으로 이미 완료**되어 있다. 화면은 접수증을 컴포넌트 state 에만 들고
있어 새로고침하면 사라진다 — 이 티켓이 고치려던 바로 그 상태다.

이 응답에 붙이는 것은 **별도 티켓이 필요하다.** 필드명은 백엔드가 정했고(328 티켓 본문의
*"연동 시점에 필드명을 맞춘다"*), 붙일 자리는 `AdminBettingEventCard` 다.

권하는 표시 방식: `requestedAt` 경과 시간으로 등급을 나눈다. FE 에 생성 대기 줄용
[`pendingElapsed`](../../../fe/src/features/betting-events/lib/pendingElapsed.ts) 가 이미 있어
그대로 쓸 수 있다. **"요청 보냄" 보다 "20분째 반영 안 됨" 이 정확하다** — 이유는 §5-1 이다.

---

## §5 아직 안 끝난 것 / 남은 위험

### 5-1. 죽은 요청과 살아 있는 요청을 화면이 구분하지 못한다

요청 행은 **아무도 지우지 않는다.**

| 상황 | 행 | 화면 |
|---|---|---|
| tx 가 박힘 → `status=SETTLED` | 남는다 | 안 보인다 (판정으로 숨김) |
| **tx 가 죽음 → `status=CLOSED` 그대로** | 남는다 | **"요청 보냄" 이 영원히 남는다** |

행을 안 지우는 것 자체는 `pending_event_metadata` 와 일관된다. 문제는 **표시가 거짓이 되는
구간**이 생긴다는 것이다.

**서버가 이 둘을 구분할 방법이 없다.** [S15P21A503-336](https://ssafy.atlassian.net/browse/S15P21A503-336)
이 그 조사를 이미 끝냈다 — `getTransactionReceipt` 는 "안 보냄" 과 "pending" 에 똑같이 `null` 을
주고, 공개 RPC 는 로드밸런싱되어 `eth_getTransactionByHash` 도 못 믿는다. 닫으려면 전용 RPC
엔드포인트가 전제이고 그것은 인프라 결정이다.

완화는 §4 의 경과 시간 등급으로 하고, BE 는 `requestedAt` 을 이미 내려준다.

### 5-2. 갇힌 트랜잭션을 푸는 경로가 저장소에 없다

`nonce` 로 "7 이 앞을 막고 있다" 까지는 읽힌다. **그런데 누를 버튼이 없다.**

- 실제로 푸는 방법은 논스 `7` 을 더 높은 가스로 교체하는 것인데 어댑터에 그 경로가 없다
- 현실적 조치는 백엔드 재시작(→ `NonceManager` 가 논스를 체인에서 다시 읽는다)이고, 이는
  제품 기능이 아니라 운영 조치다. **저장소 어디에도 적혀 있지 않다**
- 관리자 지갑은 mint · 이벤트 생성 · 확정 · 취소가 **공유**하므로, 하나 갇히면 그 뒤가 다 밀린다

336 이 닫은 것은 *전송이 **실패**했을 때의 판정*이고 이것은 *전송 **성공** 후 미채굴*이라
겹치지 않는다. **별도 티켓감이다.**

### 5-3. 두 번째 요청을 서버가 막지 않는다

의도한 선택이다. 막으면 첫 tx 가 죽었을 때 **API 로 그 경기를 영원히 확정할 수 없고**, 행을
지울 시점을 서버가 판정할 수 없어(§5-1) 사람이 DB 를 손대는 것 말고 탈출구가 없다.

재클릭 방지는 328 이 화면에서 하고, 이 티켓이 목록에 "요청 보냄" 을 띄우면 다시 누를 이유
자체가 줄어든다.

막는 쪽으로 갈 경우 권하는 모양은 409 가 아니라 **시간 기반**이다 — *"요청 행이 N 분보다
젊으면 거절"*. tx 생사를 몰라도 되고 막다른 골목도 안 생긴다
([S15P21A503-303](https://ssafy.atlassian.net/browse/S15P21A503-303) 의 재민팅 복구가 쓰는 방식).

### 5-4. 티켓 본문의 "상세" 는 하지 않았다

티켓은 *"관리자 목록·상세 응답으로 내려준다"* 이지만 **관리자 상세 엔드포인트가 없다**
(상세는 공개 `GET /betting-events/:id` 하나뿐). 거기 넣으면 §2-5 의 결정을 스스로 깬다.

완료 기준이 "관리자 **목록**" 만 말하고 328 이 붙는 화면도 목록 카드라, 착수 전에 **목록만**
하기로 정했다(계획서 §4 ①). 필요해지면 `GET /admin/betting-events/:id` 를 별도 티켓으로 낸다.
