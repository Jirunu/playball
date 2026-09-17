# S15P21A503-693 결과 · 수령 온체인 전송을 큐 방식으로 전환

| | |
|---|---|
| **티켓** | [S15P21A503-693](https://ssafy.atlassian.net/browse/S15P21A503-693) |
| **브랜치** | `feature/S15P21A503-693-claim-queue` |
| **계획서** | [`docs/plan/backend/S15P21A503-693-claim-queue.md`](../../plan/backend/S15P21A503-693-claim-queue.md) |
| **한 줄 결과** | 609 가 인출에 한 전환을 수령에 적용했다. **큐가 새로 들이는 위험 둘**(중복 접수·폴링 중단)을 함께 막았다 |

---

## §0 이 문서에 계속 나오는 것

- **수령(claim)** — 정산된 경기에서 배당을 받아 가는 것. 사용자가 EIP-712 로 서명하고
  릴레이어가 대신 보낸다.
- **서명 마감(`deadline`)** — 10분. 컨트랙트가 강제하고 **백엔드는 다시 서명할 수 없다.**
- **파생 상태** — 수령 상태는 DB 에 없다. `claim-status.ts` 가 `bets` 의 세 컬럼에서
  **계산해서** 내려준다.

---

## §1 구조

```
접수 (요청)                    배출 (워커)                     확정 (인덱서)
createClaim                    drainQueuedClaims               handlers/claim
 ├ 서명 검증                    ├ ACCEPTED + 마감 안 → claimFor  └ claimedAt
 ├ claim_requests INSERT        │    → bets.claimTxHash
 └ 즉시 응답 (좌표 null)         └ 마감 지남 → FAILED

파생 상태:  CLAIMABLE → ACCEPTED → CLAIMING → CLAIMED
                        (신설)
```

| 파일 | 변경 |
|---|---|
| `schema.prisma` · 마이그레이션 | **`claim_requests` 신설** + 🔴 부분 유니크 |
| `claim-status.ts` | `ACCEPTED` 한 칸 추가 |
| `claims.service.ts` | 접수만 하도록 전환 · `drainQueuedClaims` · 조회에 접수 물리기 |
| `claim-send.scheduler.ts` | **신규** (609 의 인출 스케줄러와 같은 모양) |
| `codes.ts` · `env.schema.ts` · DTO 2종 | 오류 코드 · 배출 설정 · nullable 문서 |
| **FE 4종** | 파서 완화 · 타입 nullable · 상태 추가 · **폴링 조건** |

---

## §2 🔴 계획서를 착수 중에 하나 정정했다 — 내가 틀렸다

계획서 초안에 *"수령의 단위는 (이벤트, 지갑)이라 `bets` 에 두면 서명이 N행에 복제된다"*
고 적었다. **틀렸다.**

```prisma
// model Bet
@@unique([eventId, walletAddress])
```

**한 사용자의 경기별 베팅 행은 하나다.** `updateMany` 를 쓴 것은 여러 행이어서가 아니라
`claimedAt: null` 조건을 함께 걸기 위해서였다.

`claim_requests` 를 만든 결론은 같지만 **이유가 다르다** — 복제가 아니라 **모델 경계**다.
`bets` 는 이미 *베팅용* `signature`·`nonce`·`deadline` 을 들고 있어서, 수령용 같은 이름
셋을 더하면 한 행에 성격이 다른 서명 두 벌이 생긴다. 그리고 수령은 실패 후 **새 서명으로
다시** 할 수 있는데, 베팅 원장을 덮어쓰면 그 이력이 사라진다.

---

## §3 🔴 큐가 새로 들이는 위험 둘 — 티켓에 없던 것

### ① 중복 접수를 막던 것이 사라진다

전에는 **구조적으로 무해했다.** 요청 안에서 즉시 보내고 같은 논스는 컨트랙트 비트맵이
막았다. `loadClaimable` 의 가드도 `claimedAt`(확정) 기준이라 *"보냈지만 확정 전"* 은 못
막지만, 두 번째 전송이 체인에서 되돌아갈 뿐이었다.

**큐에서는 접수 둘이 쌓이면 배출기가 둘 다 보낸다** — 가스를 두 번 태우고 둘 다 *"처리
중"* 으로 보인다.

```sql
CREATE UNIQUE INDEX "claim_requests_event_wallet_pending_unique"
    ON "claim_requests" ("eventId", "walletAddress")
    WHERE "status" = 'ACCEPTED';
```

Prisma 가 부분 유니크를 표현하지 못해 **마이그레이션 SQL 에 직접 썼다**(`bets` 의 CHECK
제약과 같은 방식). `ACCEPTED` 에만 거는 것이 핵심이다 — 실패로 끝난 접수가 남아 있어도
**새 서명으로 다시 접수할 수 있어야** 한다.

### 🔴 ② 화면 폴링이 멈춘다

```tsx
// ClaimPage.tsx — 고치기 전
const isClaiming = claim?.claimStatus === 'CLAIMING'
```

이 값 하나가 **폴링과 버튼을 다 제어한다.** `ACCEPTED` 를 넣지 않으면 접수 직후 폴링이
안 돌아 **배출을 기다리는 동안 화면이 죽은 것처럼 보이고, 사용자가 버튼을 다시 누른다** —
그리고 그 두 번째 요청은 ①의 유니크에 걸려 409 가 된다.

계획서는 *"화면은 접수증을 안 쓰니 파서만 완화하면 된다"* 까지 봤는데, **폴링 조건은
놓쳤다.** 코드를 열어 보고 찾았다.

---

## §4 상태를 새 컬럼이 아니라 파생으로 둔 이유

`claim-status.ts` 가 이유를 이미 적어 뒀다 — *"`@app/shared` 에 올리지 않는다. **DB 에
저장되는 값이 아니라 응답 시점에 계산되는 파생값**"*.

그래서 `CLAIMABLE` 과 `CLAIMING` 사이에 한 칸을 더하고 판정 재료만 넓혔다.

```ts
if (bet.claimTxHash !== null) return 'CLAIMING';
// 🔴 CLAIMING 보다 뒤다
if (bet.activeClaimRequestStatus === 'ACCEPTED') return 'ACCEPTED';
return 'CLAIMABLE';
```

⚠️ **순서가 중요하다.** 배출이 끝나 해시가 붙은 뒤에도 접수 행이 잠깐 남아 있을 수 있는데,
먼저 보면 **이미 보낸 건이 "대기 중" 으로 되돌아간다.** `CLAIMED` 를 맨 앞에 둔 것과 같은
성질이다.

그리고 접수가 **만료되면** `activeClaimRequestStatus` 가 `ACCEPTED` 가 아니게 되어
**자동으로 `CLAIMABLE` 로 돌아온다** — 사용자가 새로 서명해 다시 시도할 수 있다.

---

## §5 인출(609)과 다른 점

| | 인출 | 수령 |
|---|---|---|
| 큐 행 | `point_transactions` (이미 있음) | **`claim_requests` 신설** |
| 만료 시 | 예약을 **푼다** (잔액이 잠겨 있다) | 상태만 끝낸다 — **잠근 것이 없다** |
| 복구 루틴 | `recoverStrandedWithdrawals` 와 **경합 주의** | 없다 — **마감이 곧 상한** |
| FE | 수정 0줄 | **4개 파일** |

불확실 실패(`UNKNOWN` 등)를 손대지 않는 판단은 같다. 끝내면 실제로 성사된 수령을 놓친다
(S15P21A503-442).

---

## §6 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① 🔴 접수가 보내지 않는다 | 릴레이어 호출 0회 · `betUpdateMany` 미호출 | ✅ |
| ② 🔴 **큐가 흐른다** (e2e, 실 DB) | 접수 → 배출 1틱 → `claimTxHash` 부착 | ✅ `sent: 1` |
| ③ 🔴 **마감 지난 접수** (e2e) | 전송 0 · `FAILED` · 사유 기록 | ✅ |
| ④ 🔴 **중복 접수 409** | P2002 → `CLAIM_ALREADY_REQUESTED` | ✅ |
| ⑤ 🔴 **상태 전이** (e2e) | `CLAIMABLE` → **`ACCEPTED`** → `CLAIMING` → `CLAIMED` | ✅ |
| ⑥ 후보 조건·배치 크기 | `status: ACCEPTED` · `deadline asc` · `take: 20` | ✅ |
| ⑦ 확정 실패 | `REVERTED`·가스부족 → 접수 끝냄 | ✅ 던지지 않는다 |
| ⑧ 🔴 **불확실 실패는 손대지 않는다** | `NONCE_CONFLICT`·`CHAIN_UNREACHABLE`·`UNKNOWN` | ✅ `claimRequestUpdate` 미호출 |
| ⑨ 회귀 (단위) | `pnpm --filter be test` | ✅ **70 suites / 1,411 passed** |
| ⑩ 회귀 (e2e) | `pnpm --filter be test:e2e` | ✅ **46 suites / 894 passed** — 실패 0 |
| ⑪ 경계 | `pnpm depcruise` | ✅ 위반 0 (358 modules) |
| ⑫ 린트·타입체크 | MR 직전 1회 · BE·FE 전체 | ✅ 0건 |

### 🔴 변이 셋이 전부 물었다

| 변이 | 결과 |
|---|---|
| 마감 검사 제거 | **만료된 접수를 보낸다** — 릴레이어에 1건이 나갔다 |
| `RESTORE_ON` 검사 제거 | 불확실 실패 3종이 접수를 끝내 버린다 |
| `toAcceptError` 제거 | 중복 접수가 409 가 아니라 원시 P2002 로 샌다 |

### 타입스크립트가 잡아 준 것

`CLAIM_STATUSES` 에 값을 더하니 **문구 맵 3곳**(`MyBetsPage` 라벨·스타일, `ClaimPage`
헤딩)이 컴파일에서 깨졌다. `Record<ClaimStatus, string>` 이라 **빠뜨릴 수 없다** — 상태를
늘릴 때 화면 문구를 잊지 않게 하는 장치가 이미 있었던 셈이다.

### 문구를 `CLAIMING` 과 나눈 이유

```ts
case 'ACCEPTED':
  return '수령 요청을 접수했습니다. 곧 체인으로 전송됩니다.'
```

아직 체인에 보내기 전이라 *"전송했다"* 고 말하면 거짓이 되고, 사용자가 탐색기에서 해시를
찾으려 한다. 목록의 배지는 둘 다 *"수령 처리 중"* 으로 뒀다 — 거기서는 큐에 있는지 체인에
있는지가 사용자에게 의미가 없다.

---

## §7 마이그레이션을 손으로 쓴 이유

`prisma migrate dev` 가 **개발 DB 리셋을 요구**했다.

```
Migrations applied to the database but absent from the migrations directory are:
  20260916040518_signup_personal_info_optional
```

S15P21A503-651 의 마이그레이션이 **개발 DB 에는 적용돼 있는데 `develop` 브랜치에는 없다.**
🔴 **개발 DB 를 지울 수 없어** 마이그레이션 SQL 을 손으로 작성하고, `db-sync.mts`
(`migrate deploy` — 리셋하지 않는다)로 **테스트 DB 에만** 적용해 검증했다.

부분 유니크가 실제로 걸렸는지 DB 에서 직접 확인했다.

```
"claim_requests_event_wallet_pending_unique" UNIQUE, btree ("eventId", "walletAddress")
    WHERE status::text = 'ACCEPTED'::text
```

⚠️ **이 drift 는 이 티켓과 무관하지만 보고한다.** 651 브랜치가 머지되기 전까지 개발 DB 와
`develop` 의 마이그레이션 목록이 어긋난 상태다.

---

## §8 아직 안 한 것 / 남은 위험

- **배포 순서**: 이 MR 은 BE·FE 를 **함께** 담는다. 모노레포라 한 번에 나가므로 순서
  문제가 없다 — 계획서 Q1 의 (b)를 골랐다. 나눠 배포한다면 **FE 를 먼저** 내야 한다.
- ⚠️ **배출 주기가 서명 마감에 묶인다.** `CLAIM_SEND_POLL_MS` 를 10분에 가깝게 키우면
  접수가 만료된다. env 주석에 경고를 적었지만 **코드가 강제하지는 않는다.**
- **재시도 상한이 없다.** 불확실 실패는 다음 틱이 다시 집고, 마감까지 실패하면 만료로
  정리된다 — **마감 자체가 상한**이다.
- **`RESTORE_ON` 이 `withdrawals.service.ts` 와 값이 같은 채로 복제돼 있다.** 합치려면
  `modules/` 간 import 를 `depcruise` 가 막아 공용 자리를 만들어야 하고, 그건
  `ChainTxFailure` 소비 규칙 전체를 한자리로 모으는 별도 결정이다. **값이 둘뿐이라 지금은
  복제 비용이 작다** — 보고만 한다.
- ⚠️ **`charge-recovery.integration-spec.ts` 가 중간 실행에서 두 번 깨졌다 — 원인을 특정하지
  못했다.** 이 티켓의 회귀가 아니라는 근거는 넷이다. ⓐ 그 스위트 단독 13/13 통과, ⓑ 그
  앞을 도는 17개 스위트를 이어 돌려도 통과(366건)하고 잔여 행 0, ⓒ 시퀀서가 경로
  알파벳순이라 `charge-recovery`(#18)가 `claim.e2e-spec`(#20)보다 **먼저** 돌아 내 스펙이
  오염시킬 수 없다, ⓓ 최종 전체 실행이 실패 0. 두 실행의 실패 수가 26건과 3건으로 달라
  결정적 회귀와 모양이 다르다.

  다만 **그 스펙에 구조적 취약점이 있다는 것은 확인했다.** 실패한 세 건은 전부
  `chain.balanceCalls` 의 **개수**를 단언하는데, 대사는 전용 계정이 아니라 **DB 의 모든
  유저**를 훑는다. 즉 *"테스트 DB 에 이 스펙의 계정만 있다"* 를 암묵 전제로 깔고 있어서,
  앞선 스위트가 유저 한 줄만 남겨도 깨진다. 이 티켓 범위 밖이라 **고치지 않고 보고만 한다.**
- **`toChainError` 를 지웠다.** 전송이 요청에서 빠지며 죽은 함수다(CLAIM_CHAIN_REJECTED·
  CHAIN_SEND_FAILED 매핑 32줄). 그 오류 코드 자체는 다른 곳에서 쓰이므로 남겼다.
