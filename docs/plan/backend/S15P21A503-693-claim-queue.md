# S15P21A503-693 · 수령 온체인 전송을 큐 방식으로 전환

| | |
|---|---|
| **티켓** | [S15P21A503-693](https://ssafy.atlassian.net/browse/S15P21A503-693) |
| **제목** | [BE] 수령 온체인 전송을 큐 방식으로 전환 |
| **브랜치** | `feature/S15P21A503-693-claim-queue` (base `develop` = `3a008995`) |
| **담당** | 이예준 · SP 3 · Medium · `BE` · 에픽 [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) |
| **링크** | `relates to` [609](https://ssafy.atlassian.net/browse/S15P21A503-609) |
| **완료 기준** | ① 전송을 기다리지 않고 접수 응답 ② 워커 배출 + 속도 설정 ③ 마감 지난 접수는 전송 않고 조회로 알 수 있다 ④ FE 파서 수정이 함께 반영되거나 분리 배포 순서가 문서에 남는다 |

---

## 1. 609 가 남긴 자리

609 는 인출만 전환했다. 인출은 `point_transactions` 가 서명 재료를 이미 저장하고 접수가
`REQUESTED` 행을 먼저 만들어 **마이그레이션 0건**이었다. 수령은 그 자리가 없다.

```prisma
// model Bet — 수령 관련 전부
payoutAmount BigInt?   claimedAt DateTime?   claimTxHash String?
```

`claims.service.ts` 가 서명·논스·마감을 **요청 안에서 쓰고 버린다.** 큐로 바꾸려면 어딘가에
남겨야 한다.

---

## 2. 🔴 착수 전 조사에서 드러난 것 셋 — 티켓의 서술을 정정한다

### ① 수령은 베팅과 독립된 라이프사이클을 갖는다

현재 `Bet` 테이블은 `@@unique([eventId, walletAddress])` 제약이 있어 한 사용자당 경기별 베팅 행은 1개다.
티켓은 *"`bets` 에 컬럼으로 더할지"* 를 선택지로 적었는데, 그렇게 하면:
1. `Bet` 은 **베팅 참여 원장**인데(베팅용 서명·논스·마감 보관), 수령용 서명·논스·마감·상태 4~5개 컬럼이 얹혀 모델 경계가 오염된다.
2. 수령 실패(`FAILED`) 후 사용자가 새 서명으로 재시도할 때, 베팅 원장 행을 덮어쓰지 않고는 실패 이력을 추적할 수 없다.

➡️ **`claim_requests` 별도 테이블이 맞다.** 인출에서 `point_transactions` 한 줄이 큐 행인 것과
같은 자리다.

### ② 수령 상태는 **저장되지 않고 파생된다**

```ts
// claim-status.ts — resolveClaimStatus
if (bet.claimedAt !== null) return 'CLAIMED';
if (bet.payoutAmount === null) return 'PENDING_SETTLEMENT';
if (bet.payoutAmount === 0n) return 'NOTHING_TO_CLAIM';
if (bet.claimTxHash !== null) return 'CLAIMING';   // 보냈는데 아직 확정 전
return 'CLAIMABLE';
```

그 파일이 이유까지 적어 뒀다 — *"`@app/shared` 에 올리지 않는다. **DB 에 저장되는 값이
아니라 응답 시점에 계산되는 파생값**"*.

➡️ 티켓의 *"상태를 어디에 둘지"* 는 **새 컬럼을 만드는 문제가 아니다.** `CLAIMABLE` 과
`CLAIMING` 사이에 `ACCEPTED` 를 한 칸 더하고, 그 판정 재료를 `claim_requests` 에서 가져오면 된다.

### 🔴 ③ 티켓이 놓친 것 — **중복 접수를 막는 장치가 필요하다**

지금은 중복 접수가 **구조적으로 무해했다.** 요청 안에서 즉시 보내고, 같은 논스는 컨트랙트
비트맵이 막는다. `loadClaimable` 의 가드도 `claimedAt`(확정) 기준이라 *"보냈지만 아직 확정
전"* 은 못 막지만, 그래도 두 번째 전송이 체인에서 되돌아갈 뿐이었다.

**큐에서는 다르다.** 접수 둘이 쌓이면 배출기가 **둘 다 보낸다.** 릴레이어 가스를 두 번
태우고, 둘 다 `CLAIMING` 으로 보인다.

➡️ **`claim_requests` 에 부분 유니크가 필요하다** — 같은 `(eventId, walletAddress)` 에
**미결 접수(`status = 'ACCEPTED'`)는 하나만.** 인출이 `nonce` UNIQUE 로 같은 문제를 막은 것과 같은 성질이다
(S15P21A503-446).

---

## 3. 무엇을 할 것인가

### 3-1. `claim_requests` 테이블 (마이그레이션 1건)

```prisma
model ClaimRequest {
  id            BigInt   @id @default(autoincrement())
  eventId       BigInt
  walletAddress String   @db.VarChar(42)
  userId        BigInt

  // 서명 재료 — 배출기가 이것으로 보낸다. 백엔드는 다시 서명할 수 없다
  signature String
  nonce     String   @db.VarChar(78)
  deadline  DateTime @db.Timestamptz(3)

  status     String  @db.VarChar(20)   // ACCEPTED → SENT / FAILED
  failReason String? @db.VarChar(255)
  chainId    Int?
  txHash     String? @db.VarChar(66)

  createdAt DateTime @default(now()) @db.Timestamptz(3)
  updatedAt DateTime @updatedAt @db.Timestamptz(3)

  @@index([status, deadline])
}
```

🔴 **부분 유니크**(§2 ③) — 미결(`ACCEPTED`) 접수는 `(eventId, walletAddress)` 당 하나.
Prisma 스키마로 표현되지 않으므로 **마이그레이션 SQL 에 직접 쓴다**:
```sql
CREATE UNIQUE INDEX "claim_requests_event_wallet_pending_unique"
ON "claim_requests" ("eventId", "walletAddress")
WHERE "status" = 'ACCEPTED';
```

### 3-2. 상태 한 칸 추가 및 판정 로직 확장

`CLAIM_STATUSES` 에 `ACCEPTED` 를 `CLAIMABLE` 과 `CLAIMING` 사이에 둔다:
`['PENDING_SETTLEMENT', 'CLAIMABLE', 'ACCEPTED', 'CLAIMING', 'CLAIMED', 'NOTHING_TO_CLAIM']`

```ts
// be/src/modules/claims/claim-status.ts
export interface ClaimStatusInput {
  payoutAmount: bigint | null;
  claimedAt: Date | null;
  claimTxHash: string | null;
  activeClaimRequestStatus?: string | null; // 신규: 미결 요청 상태
}

export function resolveClaimStatus(bet: ClaimStatusInput): ClaimStatus {
  if (bet.claimedAt !== null) return 'CLAIMED';
  if (bet.payoutAmount === null) return 'PENDING_SETTLEMENT';
  if (bet.payoutAmount === 0n) return 'NOTHING_TO_CLAIM';
  if (bet.claimTxHash !== null) return 'CLAIMING';
  if (bet.activeClaimRequestStatus === 'ACCEPTED') return 'ACCEPTED';

  return 'CLAIMABLE';
}
```

- 만약 요청이 만료되어 `status: 'FAILED'` 가 되면 `activeClaimRequestStatus` 가 null 이 되어
  **자동으로 `CLAIMABLE` 로 복귀**하므로, 사용자가 다시 서명하여 재수령할 수 있다.

### 3-3. 변경 대상 파일

| 파일 | 성격 | 변경 내용 |
|---|---|---|
| `be/prisma/schema.prisma` | 수정 | `ClaimRequest` 모델 정의 + 부분 유니크 인덱스 마이그레이션 SQL |
| `be/src/modules/claims/claim-status.ts` | 수정 | `CLAIM_STATUSES` 에 `'ACCEPTED'` 추가, `resolveClaimStatus` 에 미결 요청 판정 로직 추가 |
| `be/src/modules/claims/claims.service.ts` | 수정 | `createClaim` 에서 릴레이어 온체인 전송 제거 → `ClaimRequest` 생성까지만 수행 |
| `be/src/modules/claims/claim-send.worker.ts` | 신규 | `ACCEPTED` + `deadline > now` 건을 릴레이어로 배출, 만료 건은 `FAILED` 처리 |
| `be/src/modules/claims/claim-send.scheduler.ts` | 신규 | `CLAIM_SEND_POLL_MS` 주기로 워커 틱 실행 |
| `be/src/modules/claims/claims.module.ts` | 수정 | 신규 워커 및 스케줄러 등록 |
| `be/src/modules/claims/dto/claim-tx-receipt.response.dto.ts` | 수정 | `txHash`, `chainId`, `nonce` 를 nullable 로 변경 |
| `be/src/modules/claims/dto/my-claims.response.dto.ts` | 수정 | `claimStatus` 설명에 `ACCEPTED` 반영, `failReason?: string \| null` 필드 추가 |
| `be/src/common/config/env.schema.ts` | 수정 | `CLAIM_SEND_POLL_MS`(기본 3000), `CLAIM_SEND_BATCH_SIZE`(기본 20) 추가 |
| `be/src/modules/claims/claims.service.spec.ts` | 수정 | 접수 시 체인 전송을 기다리지 않고 `ClaimRequest` 행이 남는지 단정 |
| `be/src/modules/claims/claim-status.spec.ts` | 수정 | `ACCEPTED` 및 만료 후 `CLAIMABLE` 복귀 상태 판정 테스트 |
| `be/src/modules/claims/claim-send.worker.spec.ts` | 신규 | 정상 배출(`claimTxHash` 전파), 마감 초과 건 `FAILED` 처리, 중복 전송 방지 실측 |
| `be/src/modules/claims/claim-send.scheduler.spec.ts` | 신규 | 폴링 주기 검증 |
| `fe/src/features/claims/model/types.ts` | 수정 (FE) | `ClaimTxReceipt` 필드를 nullable/optional 로 완화, `ClaimStatus` 에 `'ACCEPTED'` 추가 |
| `fe/src/features/claims/api/claimsApi.ts` | 수정 (FE) | `parseClaimTxReceipt` 의 `txHash` 필수 문자열 검사를 `optionalString` 으로 완화 |

---

## 4. 🔴 FE 규약과 화면 영향도 — 실측 결과

### 화면(`ClaimPage.tsx`)은 접수증을 쓰지 않는다
`fe/src/features/claims/components/ClaimPage.tsx:277-282` 실측 결과:
```ts
await claimsAdapter.submitClaim(toSubmitRequest(eventId, document, signature))
// 접수증의 txHash 를 화면에 직접 넣지 않는다. 곧바로 상태를 다시 읽는다.
setSubmit({ kind: 'idle' })
await load()
```
화면은 `submitClaim` 의 반환값을 전혀 쓰지 않고 곧바로 `await load()` 로 단건 조회를 호출한다.
**오직 `parseClaimTxReceipt` 파서만 `typeof value.txHash !== 'string'` 때문에 에러를 던진다.**

### 배포 순서와 해결책
- 파서 검사만 완화(`typeof value.txHash === 'string' \|\| value.txHash === null`)하면 화면은 아무 문제 없이 동작한다.
- 수정량이 `fe/src/features/claims` 의 2개 파일, 3~4줄에 불과하므로:
  - **권고 (a)**: FE 파서 완화 PR 을 먼저 머지하거나,
  - **대안 (b)**: 단일 저장소(모노레포)이므로 FE 3줄 수정을 포함하여 함께 배포한다.

---

## 5. 검증

| 단계 | 확인 방법 | 대상 파일 |
|---|---|---|
| ① 🔴 **접수가 전송을 기다리지 않는다** | 릴레이어 목을 느리게 만들어도 접수 응답이 즉시 반환 | `claims.service.spec.ts` |
| ② 🔴 **워커가 실제로 배출한다** | 접수 후 워커 1틱 → 릴레이어가 불리고 `Bet.claimTxHash` 에 해시 전파 | `claim-send.worker.spec.ts` |
| ③ 🔴 **마감 지난 접수는 전송하지 않는다** | `deadline` 과거인 줄 심고 워커 1틱 → 전송 0회 · `FAILED` 마감 · 조회로 노출 | `claim-send.worker.spec.ts` |
| ④ 🔴 **중복 접수가 차단된다** | 같은 (이벤트, 지갑) 에 미결 접수 중복 요청 시 DB 유니크로 409 방어 | `claims.service.spec.ts` |
| ⑤ **상태 파생 전이** | `CLAIMABLE` → `ACCEPTED` → `CLAIMING` → `CLAIMED` (또는 `FAILED` 후 `CLAIMABLE` 복귀) 검증 | `claim-status.spec.ts` |
| ⑥ **배출 속도 제한** | env(`CLAIM_SEND_BATCH_SIZE`) 변경 시 한 틱 처리량이 제한되는지 | `claim-send.worker.spec.ts` |
| ⑦ **회귀** | 단위·통합 전체 초록 | 전체 |
| ⑧ **린트·타입체크·경계** | MR 직전 1회 + `depcruise` | 전체 |

---

## 6. 🔴 열린 질문 — 확정된 결론

### Q1. FE 를 누가 언제 고치는가
👉 **FE 파서 완화(`optionalString(txHash)`)를 먼저 배포하거나(권고 a), 모노레포 특성을 살려 FE 3줄 수정을 함께 머지한다 (결정).**
- 화면은 접수증을 쓰지 않고 단건 조회를 다시 부르므로, 파서 2곳만 완화하면 화면은 100% 정상 작동한다.

### Q2. 새 상태 이름
👉 **`ACCEPTED` 로 확정한다 (결정).**
- 인출의 `REQUESTED` 와 구별되면서, 수령 신청이 접수되어 배출 대기 중임을 가장 직관적으로 전달한다.

### Q3. 마감이 지난 접수를 사용자가 다시 시도할 수 있어야 하는가
👉 **가능해야 하며, 실패 시 자동으로 `CLAIMABLE` 로 복귀한다 (결정).**
- 부분 유니크 인덱스가 `status = 'ACCEPTED'` 에만 걸려 있으므로, 이전 요청이 `FAILED` 로 끝나면 새 요청을 접수할 수 있다.
- `MyClaimItemDto` 에 `failReason?: string | null` 을 추가하여 사용자 화면에 "서명 마감 만료로 취소되었습니다. 다시 시도해 주세요" 를 친절하게 안내한다.

---

## 7. 커밋 계획

`claude-work-rule` §7 에 따라 사용자 허락을 받은 후 커밋을 수행한다.

- **커밋 메시지**: `feat: [S15P21A503-693] 수령 온체인 전송을 큐 방식으로 전환`
- **`git add` 대상 파일 목록**:
  - `be/prisma/schema.prisma`
  - `be/prisma/migrations/*_add_claim_requests/migration.sql`
  - `be/src/common/config/env.schema.ts`
  - `be/src/modules/claims/claim-status.ts`
  - `be/src/modules/claims/claim-status.spec.ts`
  - `be/src/modules/claims/claims.module.ts`
  - `be/src/modules/claims/claims.service.ts`
  - `be/src/modules/claims/claims.service.spec.ts`
  - `be/src/modules/claims/claim-send.worker.ts`
  - `be/src/modules/claims/claim-send.worker.spec.ts`
  - `be/src/modules/claims/claim-send.scheduler.ts`
  - `be/src/modules/claims/claim-send.scheduler.spec.ts`
  - `be/src/modules/claims/dto/claim-tx-receipt.response.dto.ts`
  - `be/src/modules/claims/dto/my-claims.response.dto.ts`
  - `fe/src/features/claims/model/types.ts`
  - `fe/src/features/claims/api/claimsApi.ts`
  - `docs/plan/backend/S15P21A503-693-claim-queue.md`
