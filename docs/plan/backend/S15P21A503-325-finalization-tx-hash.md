# S15P21A503-325 — 결과 확정·취소 요청의 트랜잭션 해시 기록

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-325](https://ssafy.atlassian.net/browse/S15P21A503-325) |
| 제목 | [BE] 결과 확정·취소 요청의 트랜잭션 해시 기록 |
| 상위 에픽 | [S15P21A503-94](https://ssafy.atlassian.net/browse/S15P21A503-94) — [DEV] 1.5 관리자가 결과를 확정한다. |
| 브랜치 | `feature/S15P21A503-325-finalization-tx-hash` (`develop` @ `3e61eab` 기준) |
| 담당 | 조은진 (BE) · Medium · SP 미지정 |
| 완료 기준 | **① 관리자 목록에서 "요청 보냄 / 반영 대기 중" 을 구분할 수 있다 ② 인덱서가 반영하면 그 표시가 사라진다 ③ `betting_events` 에 컬럼을 더하지 않는다 (프로젝션이라 `pnpm replay` 가 지운다) ④ `status` enum(`@app/shared`)을 건드리지 않는다 — 필드 추가로 해결한다** |
| 선행 | [S15P21A503-191](https://ssafy.atlassian.net/browse/S15P21A503-191) 확정·취소 API (완료) · [S15P21A503-271](https://ssafy.atlassian.net/browse/S15P21A503-271) 생성 대기 줄 해시 기록 (완료) · [S15P21A503-263](https://ssafy.atlassian.net/browse/S15P21A503-263) replay FK (완료) |
| 후속 | [S15P21A503-328](https://ssafy.atlassian.net/browse/S15P21A503-328) [FE] 확정 요청 처리 상태 표시 — **목업으로 이미 완료**. 이 티켓이 내려주는 필드에 연동하는 것은 별도 티켓이 필요하다 |


---

## 1. 왜 이 작업이 필요한가

### 1-1. 확정·취소 요청은 지금 어디에도 남지 않는다

`settleEvent` · `cancelEvent` 는 191번이 **의도적으로** DB 를 쓰지 않게 만들었다.
[`betting-events.service.ts`](../../../be/src/modules/betting-events/betting-events.service.ts)
의 `sendFinalization` 주석이 그 이유를 적어 두었다 —

> **이 함수에 DB 쓰기가 없다는 것이 이 티켓의 설계다.** 생성 경로가 대기 줄을 만드는 것은
> 제목·라벨을 체인이 들고 가지 않아서인데, 확정·취소는 로그가 필요한 값을 전부 싣고 온다.

**로그에 필요한 값이 다 있다는 판단은 지금도 맞다.** 인덱서가 `EventSettled` ·
`EventCancelled` 를 받으면 `betting_events` 를 정확히 복원한다. 이 티켓이 뒤집는 것은 그
판단이 아니라, **"그러니 아무것도 남길 것이 없다" 는 그 다음 한 걸음**이다. 로그가 오기
**전까지의 구간**은 로그가 채워 주지 않는다.

### 1-2. 그 구간에서 관리자는 자기가 뭘 눌렀는지 모른다

지금 트랜잭션 해시는 **응답으로 한 번 나가고 끝난다.** 화면은 그 값을 컴포넌트 state 에만
들고 있다 ([`AdminBettingEventCard.tsx`](../../../fe/src/features/betting-events/components/AdminBettingEventCard.tsx)
의 `settlementResult` · `cancellationResult`). 새로고침하면 사라진다.

```text
관리자가 "결과 확정" 을 누른다
  → 202 + txHash            ← 화면 state 에만 있다
  → 새로고침                 ← state 증발. 목록의 status 는 아직 CLOSED
  → "안 눌렀나?" 하고 다시 누른다
  → 두 번째 트랜잭션 전송
  → 첫 트랜잭션이 먼저 채굴되면 두 번째는 revert → 가스 소각
```

목록의 `status` 는 인덱서가 반영하기 전까지 `CLOSED` 그대로라, **눌렀는지 안 눌렀는지를
구분할 단서가 화면에 하나도 없다.**

### 1-3. 생성 경로는 같은 이유로 이미 고쳤다

271번이 `pending_event_metadata` 에 `chainId` · `txHash` 를 붙여, 결합되지 못한 대기 건마다
관리자가 체인에 직접 물어볼 수 있게 만들었다. 확정·취소만 그 단서가 없다.

---

## 2. 현재 상태

### 2-1. 있는 것

| 위치 | 하는 일 |
|---|---|
| `betting-events.service.ts` `settleEvent` / `cancelEvent` | 사전 검사 → `sendFinalization` → 접수증 반환. **DB 쓰기 없음** |
| `sendFinalization` | `AdminTxPort` 호출, `SentTx{chainId, txHash, nonce}` 를 `ChainTxReceiptDto` 로 옮김 |
| `recordSentTx` (생성 경로) | 전송 성공 후 `pending_event_metadata` 를 UPDATE. **실패해도 던지지 않고 warn 만 남긴다** — 이 티켓이 따를 선례 |
| `listStalePending` | `pending_event_metadata` 를 읽고 `betting_events` 를 **FK 없이 `metadataHash` 로 결합**해 미결합 건만 남긴다. 이 티켓이 따를 두 번째 선례 |
| `listEvents` | 목록 조회. **공개 컨트롤러와 관리자 컨트롤러가 이 메서드 하나를 공유한다** |
| `resetProjections` ([`handlers/index.ts`](../../../be/src/indexer/handlers/index.ts)) | `pnpm replay` 가 `betting_options` 전체와 `betting_events` 중 `bets`·`ai_contents` 없는 행을 지운다 |

### 2-2. 없는 것

- 확정·취소 요청 사실을 담는 표
- 목록 응답에서 "요청은 나갔고 아직 반영 전" 을 나타내는 필드
- 관리자 **상세** 엔드포인트 (`GET /admin/betting-events/:id` 는 존재하지 않는다. 상세는 공개 `GET /betting-events/:id` 하나뿐) → **4번 ①: 목록만 한다로 결정**

### 2-3. 프론트가 기다리는 필드 이름은 아직 없다

328번은 "그전까지는 목업으로 만들고 연동 시점에 필드명을 맞춘다" 로 완료됐고, 실제로
`fe/src/features/betting-events/model/types.ts` 의 `BettingEvent` 에는 관련 필드가 없다.
**이름을 백엔드가 정해도 된다.** 다만 연동은 이 티켓 범위가 아니다.

---

## 3. 무엇을 할 것인가

### 3-0. 설계 결정 다섯 가지

#### ① 새 표를 만든다 — `event_finalization_requests`

| 후보 | 왜 안 되나 |
|---|---|
| `betting_events` 에 컬럼 추가 | **티켓이 금지.** 프로젝션이라 `resetProjections` 가 행째로 지운다 — replay 한 번에 추적 정보가 통째로 사라진다 |
| `pending_event_metadata` 재사용 | 그 표는 "아직 결합되지 않은 **생성** 메타데이터" 다. 키가 `metadataHash` 이고, 확정·취소는 **이미 결합된** 이벤트에 일어난다. 뜻이 다른 두 사실을 한 표에 넣으면 unique 키부터 어긋난다 |
| `chain_events` 재사용 | 체인에서 **읽은** 로그의 원장이다. 아직 채굴되지도 않은 우리 요청을 넣을 곳이 아니다 |

새 표는 **DB 가 소유한다** — 인덱서가 쓰지도 지우지도 않는다. `status` enum 은 손대지 않는다.

#### ② FK 를 걸지 않고 `chainEventId` 로 결합한다

263번이 밝혀 놓은 것: `resetProjections` 는 `betting_events` 행을 지운다. 여기에 FK 를 걸면

- `ON DELETE RESTRICT` → replay 가 다시 FK 에 걸려 멈춘다 (263번이 고친 문제의 재발)
- `ON DELETE CASCADE` → DB 가 소유한 데이터가 프로젝션 재구축에 딸려 사라진다

둘 다 틀렸다. `listStalePending` 이 이미 `metadataHash` 로 FK 없이 결합하는 선례를 만들어
두었고, `chainEventId` 는 **온체인 정체성**이라 replay 후에도 같은 값으로 다시 생긴다.

#### ③ 전송에 **성공한 뒤** 쓴다 — 271과 순서가 반대다

271은 전송 **전에** INSERT 했다. 대기 줄에 제목·라벨이 있었고, 그것을 잃으면 복구할 방법이
없었기 때문이다. 확정·취소에는 **전송 전에 잃을 것이 없다** — 191의 판단대로 로그가 필요한
값을 전부 싣고 온다.

```text
① 전송 (txHash 수신) → ② INSERT
```

그래서 `chainId` · `txHash` 는 **NOT NULL** 이다 (271의 nullable 과 갈리는 지점이고, 결과
문서에 이유를 적는다). ①과 ② 사이에서 서버가 죽으면 **행 자체가 없다** — 추적 정보만 비고
기능에는 영향이 없다. 쓰기 실패는 `recordSentTx` 선례대로 **던지지 않고 warn 만** 남긴다.
전송은 이미 끝났는데 DB 실패로 502 를 돌려주면 관리자가 "안 갔구나" 로 읽고 다시 누른다.

#### ④ "반영 대기" 는 저장값이 아니라 **판정값**이다

완료 기준 ②("인덱서가 반영하면 표시가 사라진다")를 인덱서가 이 표를 지우게 해서 채우지
않는다. 178번과 ADR 0002가 정한 단일 기록자 원칙 — **인덱서가 DB 원본을 지우는 것은 소유권
위반**이다. 대신 응답을 만들 때 판정한다:

```text
status 가 SETTLED · CANCELLED 다  → 표시하지 않는다 (반영 끝남)
그 외 + 요청 행이 있다            → 표시한다      (요청 보냄 / 반영 대기 중)
```

`status` 를 조회 시점에 파생하는 `deriveStatus` 와 성질이 같다.
**결과적으로 인덱서 핸들러를 한 줄도 건드리지 않는다.**

#### ⑤ 관리자 목록에만 내린다

`listEvents` 는 공개 목록과 관리자 목록이 **같은 메서드**다. 여기에 그냥 필드를 더하면
로그인 없이 부르는 공개 API 가 관리자의 운영 의도를 싣는다. 특히 **취소는 마감 전에도 가능**
하므로, 아직 체인에 박히지도 않은 취소 요청이 일반 사용자 화면을 바꾸게 된다.

- `listEvents(query, { withFinalization })` 로 한 메서드를 유지하고
- Swagger 이름이 갈려야 하므로 `AdminBettingEventsPageDto extends BettingEventsPageDto` 를 둔다

대가: DTO 클래스가 하나 늘고, 공개 컨트롤러 설명의 *"응답은 `GET /api/v1/admin/betting-events`
와 완전히 같다"* 한 줄을 고쳐야 한다. **관리자 전용 정보를 공개 응답에 싣지 않는 값어치가
그보다 크다고 본다.**

### 3-1. 파일별 작업

| 파일 | 상태 | 내용 |
|---|---|---|
| `be/prisma/schema.prisma` | 수정 | `EventFinalizationRequest` 모델 추가 |
| `be/prisma/migrations/<ts>_event_finalization_request/` | 신규 | `pnpm migrate` 로 생성 |
| `be/src/modules/betting-events/betting-events.service.ts` | 수정 | `sendFinalization` 이 전송 후 기록 · `listEvents` 에 결합 옵션 |
| `be/src/modules/betting-events/dto/admin-betting-events-page.response.dto.ts` | 신규 | `AdminBettingEventItemDto` · `AdminBettingEventsPageDto` · `FinalizationRequestDto` |
| `be/src/modules/betting-events/admin-betting-events.controller.ts` | 수정 | 목록 응답 타입 · `@ApiOperation` 설명 |
| `be/src/modules/betting-events/betting-events.controller.ts` | 수정 | "완전히 같다" 한 줄을 실제와 맞춤 |
| `be/src/modules/betting-events/betting-events.service.spec.ts` | 수정 | 단위 테스트 추가 |
| `be/test/admin-settle-cancel.e2e-spec.ts` | 수정 | 요청 후 행이 남는지 |
| `be/test/admin-betting-events-list.e2e-spec.ts` | 수정 | 목록 노출 · `SETTLED` 면 사라짐 · 공개 목록에는 없음 |

### 3-2. 스키마

```prisma
// 확정·취소 요청이 체인에 나갔다는 사실 (S15P21A503-325).
//
// **DB 가 소유한다.** 인덱서는 이 표를 읽지도 쓰지도 않는다 — 로그가 오면 betting_events.status
// 가 SETTLED·CANCELLED 로 바뀌고, 응답은 그것을 보고 표시를 거둔다.
//
// **betting_events 로 FK 를 걸지 않는다.** replay 의 resetProjections 가 그 표의 행을 지우므로
// (S15P21A503-263), RESTRICT 는 replay 를 다시 멈추고 CASCADE 는 DB 소유 데이터를 프로젝션과
// 함께 날린다. chainEventId 는 온체인 정체성이라 replay 후 같은 값으로 다시 생긴다.
model EventFinalizationRequest {
  id BigInt @id @default(autoincrement())
  // 온체인 이벤트 번호. betting_events.chainEventId 와 결합하지만 FK 는 아니다.
  chainEventId String @unique @db.VarChar(100)
  // 'SETTLE' | 'CANCEL'
  kind String @db.VarChar(10)
  // SETTLE 일 때만 있다.
  winningOptionIndex Int?

  // **전송에 성공한 뒤에 INSERT 하므로 NOT NULL 이다** (생성 경로 S15P21A503-271 과 갈리는
  // 지점 — 그쪽은 전송 전에 줄을 넣어야 해서 nullable 이었다).
  chainId Int
  txHash  String @db.VarChar(66)
  // 갇힌 tx 와 죽은 tx 를 사람이 구분할 유일한 재료 (4번 ④).
  nonce   Int

  requestedAt DateTime @default(now()) @db.Timestamptz(3)

  @@map("event_finalization_requests")
}
```

`@unique` 는 **이벤트당 첫 요청 하나**를 뜻한다 — `create` 하고 P2002 를 삼킨다. 덮지
않으므로 `updatedAt` 이 필요 없다. → **4번 ②**

### 3-3. 응답 필드

```jsonc
// GET /api/v1/admin/betting-events 의 items[] 에 하나 더
"pendingFinalization": {
  "kind": "SETTLE",              // "SETTLE" | "CANCEL"
  "winningOptionIndex": 1,       // CANCEL 이면 null
  "chainId": 31337,
  "txHash": "0x…",               // **첫 요청의 해시.** 결과를 정하는 것이 이것이다
  "nonce": "7",                  // 문자열. 접수증 규칙과 맞춘다
  "requestedAt": "2026-09-08T…"
}
// 요청이 없거나 이미 반영됐으면 null
```

`null` 을 생략하지 않는다 — FE 의 `chainId: number | null` 주석이 남긴 것과 같은 이유로,
"요청 없음" 과 "필드 없음" 이 화면에서 달라야 한다.

---

## 4. 결정 사항 (2026-09-08, 착수 전 확정)

### ① 목록만 한다 — 상세는 하지 않는다

티켓 본문은 *"관리자 목록·상세 응답으로 내려준다"* 인데 **관리자 상세 엔드포인트가 없다.**
상세는 공개 `GET /betting-events/:id` 하나뿐이라, 거기 넣으면 결정 ⑤(관리자 전용)를 스스로
깬다. 완료 기준이 "관리자 **목록**" 만 말하고 328번이 붙는 화면도 목록 카드이므로 **목록만**
한다. 상세가 필요해지면 `GET /admin/betting-events/:id` 를 별도 티켓으로 낸다.

### ②·③ 은 같은 장면에서 나온다 — 그리고 **논스가 답을 정한다**

트랜잭션은 보냈다고 바로 채굴되지 않는다. 가스 가격이 낮거나 노드가 흘리면 mempool 에 떠
있기만 하고 **영영 안 박힐 수도 있다.**

```text
14:00  관리자가 "결과 확정" 클릭  → tx A (0xAAA) 전송, DB 기록
14:01  목록: status=CLOSED + "요청 보냄 0xAAA"     ← 이 티켓이 만드는 표시
14:20  아직 CLOSED. tx A 는 갇혔다
14:21  관리자가 다시 클릭                          ← ②·③ 이 갈리는 지점
```

여기서 결정적인 사실은
[`rpc-admin-tx.adapter.ts`](../../../be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts)
가 지갑을 **`NonceManager` 로 감싸 논스를 순차 배정**한다는 것이다. 같은 논스를 더 높은
가스로 다시 보내는(replacement) 경로는 **이 저장소에 없다.**

```text
1회차 클릭 → nonce N       (0xAAA)
2회차 클릭 → nonce N + 1   (0xBBB)
```

이더리움은 계정별 논스를 **순서대로만** 실행한다. `N+1` 은 `N` 보다 먼저 실행될 수 없다.

> **결과를 정하는 것은 언제나 첫 번째 tx 다.** 두 번째는 A 가 박힌 뒤 revert 되거나
> (`EventAlreadyFinalized`), A 뒤에 줄 서서 같이 멈춰 있거나 둘 중 하나다. 이길 수 없다.

### ② 첫 요청을 남기고 **덮지 않는다** (`@unique` + `create`, P2002 무시)

화면이 보여줘야 할 해시는 **마지막이 아니라 첫 번째**다. 마지막 것을 보여주면 관리자에게
"체인에 물어볼 대상" 을 틀리게 알려주는 셈이다 — 그 tx 는 결과를 정하지 못한다.

그래서 쓰기는 upsert 가 아니라 `create` 하고 **unique 위반(P2002)을 그냥 삼킨다.** 이미 행이
있다는 것은 "요청이 이미 나갔다" 는 뜻이고, 그게 우리가 남기려던 사실 그대로다.

확정을 보낸 뒤 취소를 보내는 경우도 같은 규칙으로 풀린다. 취소는 `N+1` 이라 확정을 이길 수
없으므로 **확정을 계속 보여주는 것이 정직한 답**이다.

이력을 쌓는 안은 버린다. 재전송 감사를 요구한 사람이 없고, 필요해지면 unique 인덱스만 떼는
마이그레이션이라 되돌리기가 싸다.

### ③ 두 번째 요청을 서버가 막지 않는다 (이번 티켓에서는)

⚠️ **이 절의 초안 근거는 틀렸었다.** "첫 트랜잭션이 갇혔을 때 재전송이 유일한 복구 수단"
이라고 적었는데, 위 논스 사실 때문에 **재전송은 갇힌 tx 를 풀지 못한다.** 오히려 그 뒤에
하나를 더 세워, mint·이벤트 생성까지 함께 쓰는 관리자 지갑의 큐를 더 깊게 만든다.

| | 막지 않는다 (채택) | 막는다 (409) |
|---|---|---|
| 두 번째 tx | 아무 도움도 안 되는 tx 가 하나 는다 | 안 생긴다 |
| 첫 tx 가 진짜 죽었다면 | 재전송해도 어차피 안 된다 | **API 로 확정할 방법이 사라진다** |

**막지 않는 쪽을 유지하되 이유가 바뀐다.** 재전송이 복구 수단이라서가 아니라, **첫 tx 가
살았는지 죽었는지를 서버가 알 수 없기 때문**이다.

"아직" 모르는 것이 아니라 **구조적으로 알 수 없다.**
[S15P21A503-336](https://ssafy.atlassian.net/browse/S15P21A503-336)(완료)이 그 조사를 이미
끝내 두었다 — [결과 문서 §2](../../result/backend/S15P21A503-336-tx-failure-classification.md)

- `getTransactionReceipt` 는 "안 보냈다" 와 "보냈는데 pending" 에 **똑같이 `null`** 을 준다.
  우리가 가르려는 바로 그 두 경우다
- `eth_getTransactionByHash` 도 공개 RPC 에서는 못 믿는다. Sepolia 엔드포인트가 로드밸런싱
  되는 공개 노드라, pending 조회가 그 tx 를 본 적 없는 노드로 가면 `null` 이 온다

닫으려면 전용 RPC 엔드포인트가 전제이고 그것은 코드가 아니라 인프라 결정이다(§2-1).

#### 그래서 409 의 막다른 골목이 "영구" 다

막는다는 것은 *"요청 행이 있고 아직 `SETTLED`/`CANCELLED` 가 아니면 409"* 를 넣는 것이다.
tx A 가 브로드캐스트된 뒤 증발하면(mempool evict 등) 이렇게 된다.

```text
tx A 가 영영 안 박힌다 → status 는 CLOSED 그대로 → 요청 행도 그대로
  → 다음 클릭도, 내일도, 다음 주도 전부 409
  → 그 경기는 API 로 영원히 확정할 수 없다
```

풀리려면 행이 지워져야 하고, 지우려면 **"tx A 가 확실히 죽었다" 를 누가 판정**해야 한다.

| 서버가 그 판정을 | 골목의 성격 |
|---|---|
| 할 수 있다면 | 판정되는 순간 행을 지우고 다시 열면 된다 → **임시** |
| 할 수 없다면 | 사람이 DB 에 직접 `DELETE` 치는 것 말고 탈출구가 없다 → **영구** |

336 이 조사한 결과가 아래쪽이다. 그래서 409 는 "나중에 어떤 티켓이 풀어 줄 임시 골목" 이
아니라 사람이 DB 를 손대야만 나오는 골목을 만든다.

**tx 생사를 몰라도 되는 탈출구는 하나 있다 — 시간이다.** *"요청 행이 N 분보다 젊으면 409"*
로 하면 실수로 두 번 누르는 것은 막고 골목은 안 생긴다(`-303` 의 재민팅 복구가 쓰는 방식).
이 티켓에는 넣지 않는다 — 완료 기준이 보이게 하는 것까지고, 목록에 "요청 보냄" 이 뜨면 다시
누를 이유가 사라진다. 필요해지면 상수 하나와 분기 하나다.

이 티켓의 완료 기준은 **보이게 하는 것**까지고, 목록에 "요청 보냄" 이 뜨는 순간 관리자가
다시 누를 이유 자체가 없어진다. 재클릭 방지는 328번이 이미 화면에서 한다.

### ④ `nonce` 도 함께 저장한다

`SentTx` 에 이미 들어오는 값이라 컬럼 하나가 는다. ③ 이 "서버가 알 수 없다" 를 이유로 막지
않기로 한 이상, **사람이 판단할 재료는 남겨 둔다.**

여기서 336 의 결론이 우리를 막지 않는다는 점이 중요하다. 336 이 못 믿겠다고 한 것은
**전송이 실패한 경로**의 tx 다. 우리가 기록하는 것은 **성공한 경로** — `eth_sendRawTransaction`
이 해시를 돌려준 뒤라 그 tx 가 **노드에 들어간 것은 확정**이다. 남는 불확실성은 채굴 여부
하나뿐이다.

그리고 `nonce` 의 값어치는 RPC 조회가 아니라 **우리 DB 만으로 판단이 선다**는 데 있다.

```text
이벤트 12 → nonce 7 요청, 미반영
이벤트 13 → nonce 8 요청, 미반영     ⇒ 7 이 안 박혀 뒤가 다 막혔다
```

체인에 한 번도 묻지 않고 "계정 큐가 막혔다" 를 읽을 수 있다. 336 이 지적한 공개 RPC pending
조회 문제를 우회한다.

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 마이그레이션 | `pnpm migrate` → `pnpm generate`. `event_finalization_requests` 생성, 기존 표 무변경 |
| 확정 요청이 기록된다 | 단위: `settleEvent` 성공 후 `create` 가 `kind='SETTLE'` · `winningOptionIndex` · 전송된 `txHash` · `nonce` 로 불린다 |
| 취소 요청이 기록된다 | 단위: `cancelEvent` 후 `kind='CANCEL'` · `winningOptionIndex=null` |
| **두 번째 요청이 첫 행을 덮지 않는다** | 단위: 같은 이벤트로 다시 요청 → P2002 를 삼키고 `txHash` 가 **첫 번째 값 그대로**. 접수증은 두 번째 tx 값으로 정상 반환 |
| 전송 실패 시 기록하지 않는다 | 단위: 포트가 던지면 쓰기 호출 0회, 기존 502·409 매핑 그대로 |
| 기록 실패가 요청을 깨지 않는다 | 단위: 쓰기가 던져도 202 접수증이 그대로 나가고 warn 만 남는다 |
| 목록에 보인다 | e2e: 확정 요청 → `GET /admin/betting-events` 의 해당 항목에 `pendingFinalization` |
| 반영되면 사라진다 | e2e: 같은 이벤트 `status` 를 `SETTLED` 로 만든 뒤 조회 → `null` |
| 공개 목록에는 없다 | e2e: `GET /betting-events` 응답에 필드 자체가 없다 |
| replay 를 막지 않는다 | `be/test/replay.integration-spec.ts` 를 그대로 통과 (FK 가 없어야 통과한다) |
| 전체 | `pnpm lint` · `pnpm typecheck` · `pnpm test` **각각 한 번** (MR 직전) |

---

## 6. 알고 가는 한계

### 6-1. 죽은 요청과 살아 있는 요청을 화면이 구분하지 못한다

행은 **아무도 지우지 않는다.**

| 상황 | 행 | 화면 |
|---|---|---|
| tx 가 박힘 → `status=SETTLED` | 남는다 | 안 보인다 (판정으로 숨김) |
| tx 가 죽음 → `status=CLOSED` 그대로 | 남는다 | **"요청 보냄" 이 영원히 남는다** |

행을 안 지우는 것 자체는 기존 규칙과 일관된다 — `pending_event_metadata` 도 결합 후 지우지
않는다(S15P21A503-178). 문제는 **표시가 거짓이 되는 구간**이 생긴다는 것이다.

BE 를 더 고치지 않고도 완화된다. 응답에 `requestedAt` 이 들어가고, FE 에는 생성 대기 줄용
등급 계산 [`pendingElapsed`](../../../fe/src/features/betting-events/lib/pendingElapsed.ts)
가 이미 있다. "요청 보냄" 대신 **"20분째 반영 안 됨"** 으로 보여주면 된다 — FE 연동 티켓의 일이다.

### 6-2. `nonce` 로 알 수 있는 것은 "왜" 까지다

```text
이벤트 12 → nonce 7, 미반영
이벤트 13 → nonce 8, 미반영     ⇒ 7 이 앞을 막고 있다
```

여기까지가 끝이고 **누를 버튼이 없다.** 실제로 푸는 방법은 논스 7 을 더 높은 가스로
교체하는 것인데 어댑터에 그 경로가 없다. 현실적 조치는 백엔드를 재시작해 `NonceManager` 가
논스를 체인에서 다시 읽게 하는 것이고, 이는 제품 기능이 아니라 운영 조치다.

그래도 0 은 아니다 — 지금은 관리자가 **아무 설명도 못 받는다.** 이 티켓이 만드는 것은
자동 복구가 아니라 **사람이 상황을 읽을 재료**다.

---

## 7. 하지 않을 것

- **`betting_events` 에 컬럼을 더하지 않는다.** 티켓이 금지했고 replay 가 지운다
- **`@app/shared` 의 `BETTING_EVENT_STATUSES` 를 건드리지 않는다.** `PENDING_SETTLE` 같은 값을 넣으면 컨트랙트·인덱서·프론트가 전부 따라 움직여야 한다
- **인덱서 핸들러를 건드리지 않는다.** 표시를 거두는 것은 조회 시점 판정으로 한다
- **재요청을 서버가 막지 않는다** (4번 ③)
- **재요청 이력을 쌓지 않고 덮지도 않는다** — 이벤트당 **첫** 요청 하나 (4번 ②)
- **논스 교체(가스 재입찰) 경로를 만들지 않는다.** 갇힌 tx 를 실제로 푸는 유일한 방법이지만 이 티켓의 범위가 아니고, 어댑터 전체를 건드린다
- **요청 행을 지우는 경로를 만들지 않는다.** 아직 박힐 수 있는 tx 의 기록을 지우는 것이라, 지워도 되는 시점을 서버가 판정할 수 없다 (4번 ③ 과 같은 이유)
- **FE 를 고치지 않는다.** 328번은 목업으로 완료됐고 연동은 별도 티켓이다
- **관리자 상세 엔드포인트를 새로 만들지 않는다** (4번 ①)
- **`ChainTxReceiptDto` 를 바꾸지 않는다.** 접수증은 이미 필요한 값을 다 담고 있다
