# S15P21A503-762 — NFT 발행 실패 시 마일리지 환불 경로

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-762](https://ssafy.atlassian.net/browse/S15P21A503-762) |
| 브랜치 | `feature/S15P21A503-762-nft-mint-refund` |
| 계획서 | [`S15P21A503-762-nft-mint-refund.md`](../../plan/backend/S15P21A503-762-nft-mint-refund.md) |
| 결과 | **관문을 지난 뒤 틀어진 발행을 되돌린다.** 마일리지를 돌려주고 1인 1민팅 잠금을 푼다 |

---

## 0. 개념 정리

### 0-1. 관문을 지나면 세 가지가 동시에 일어난다

```text
[ mileageBalance −1,000 ] + [ imageCid 기록 = 재발행 잠금 ] + [ status = MINTING ]
```

`imageCid` 가 채워지는 순간 그 사용자는 다시 발행할 수 없다 — `nft_mints_user_pinned_unique`
부분 유니크 인덱스가 **DB 레벨에서** 막기 때문이다(ADR-0014).

그 뒤에 일이 틀어지면 사용자는 **돈은 냈고, 재발행은 막혔고, NFT 는 없는** 상태로 굳는다.

### 0-2. 그 상태로 굳는 경로가 둘이다

| 구멍 | 어떻게 생기나 | 근거 |
|---|---|---|
| **전송 확정 실패** | 릴레이어 전송이 `REVERTED`·`INSUFFICIENT_GAS_FUNDS` 로 죽는다 | ADR-0016 §결정 3 |
| **서명 미제출** | 사용자가 지갑 팝업에서 [거부] 를 누르거나 자리를 뜬다 | 🔴 **티켓 밖 — 두 단계 민팅이 만든 구멍** |

두 번째는 티켓 설명에 없다. ADR-0016 이 쓰인 뒤
[ADR-0015 §결정 4](../../adr/0015-player-card-contract.md) 때문에 발행이 두 단계가 되면서
**차감이 사용자 서명보다 먼저** 일어나게 됐고, 그때 생긴 구멍이다.

```text
민팅 버튼 → 업로드 → [차감 + imageCid] → cid 반환 → 지갑 팝업 → 🔴 [거부]
                     ↑ 여기서 이미 나갔다              그 행은 아무도 안 집는다
```

만료 배치는 `DECIDING` 만 건드리므로(ADR-0014 §결과) `MINTING` 행은 **어떤 루틴도 손대지
않았다.** 되돌리는 방법이 첫 번째와 완전히 같아서 같은 코드로 함께 맡는다(사용자 확인 완료).

## 1. 구조

```text
be/src/modules/nft/
├── nft-mints.service.ts        ← revert() 추가 · unpin() 으로 정리 로직 통합
├── nft-refund.service.ts       🆕 되돌릴 행을 찾는 배치 (두 조회)
├── nft-refund.scheduler.ts     🆕 1분 폴링 + 부팅 실행
└── nft.module.ts               ← 둘 등록

be/src/common/config/env.schema.ts   ← NFT_SIGN_WAIT_MINUTES · NFT_REFUND_POLL_MS
be/.env.example                      ← -761·-762 의 env 6개 (🔴 -761 이 빠뜨린 것 포함)
docs/adr/0016-…                      ← §결과에 "승인 후 드러난 것" 블록

be/src/modules/nft/nft-refund.service.spec.ts      🆕 10 케이스
be/src/modules/nft/nft-mints.service.spec.ts       ← revert 11 케이스
be/test/nft-mint-refund.integration-spec.ts        🆕 8 케이스 (실 DB)
```

### 1-1. 되돌리기 한 덩어리 — `NftMintsService.revert()`

```text
① 행을 읽는다                    🔴 pinataFileId 를 **비우기 전에** 읽어 둔다
② $transaction
   ├ nftMint.updateMany          status=FAILED · imageCid=NULL · pinataFileId=NULL
   │                             · generatedImage=NULL
   │   where: status=MINTING · imageCid≠NULL [ · mintSignature=NULL ]
   │   🔴 count===0 이면 통째로 되감는다 — 환불도 일어나지 않는다
   └ user.update                 mileageBalance += spentMileage (스냅샷)
③ pinata.remove                  트랜잭션 밖 · best-effort
```

## 2. 코드

### 2-1. 🔴 `imageCid` 를 비우는 것이 핵심이고, 가장 위험하다

그 칸이 비면 부분 유니크 인덱스(`WHERE "imageCid" IS NOT NULL`)가 그 행을 세지 않으므로
**재발행이 열린다.** 완료 기준 4 가 이것이다.

같은 이유로 **잘못 비우면 진짜 이중 민팅**이다. 체인에 갔는지 모르는 행을 되돌리면 늦게
성공한 민팅과 겹친다. 그래서 판정을 이 서비스가 하지 않는다 — 워커(-761)가
`REVERTED`·`INSUFFICIENT_GAS_FUNDS` 에만 `mintFailReason` 을 붙이고, **결과가 불명한 행에는
표식이 없어 조회에 걸리지 않는다.** 판정 집합을 넓히려면 ADR-0016 §결정 3 을 다시 읽어야 한다.

### 2-2. 환불액은 상수가 아니라 스냅샷이다

```ts
data: { mileageBalance: { increment: refund } }   // refund = row.spentMileage
```

비용 상수를 나중에 바꿔도 과거 차감액이 왜곡되지 않게 하려고 `spentMileage` 컬럼을 둔
것이다(ADR-0016 §결정 1). 테스트가 `SPENT = 1234n` 으로 상수(`1000n`)와 **다른 값**을 써서
스냅샷을 실제로 읽는지 고정한다.

`spentMileage` 가 NULL 이면 되돌리지 않고 `error` 로그를 남긴다. 관문이 두 칸을 함께 쓰므로
만들어질 수 없는 행이지만 컬럼이 nullable 이라 분기가 필요하다. **0 으로 치환하지 않는다** —
조용히 넘어가면 원인을 영영 모른다.

### 2-3. 조건이 곧 이중 환불 방어다

`updateMany` 의 `where` 에 `status`·`imageCid` 를 실어 **낙관적 잠금**으로 쓴다. 조건이 안
맞으면 0행이고, 그때 트랜잭션을 통째로 되감아 **환불도 일어나지 않는다.** 두 번 돌려도
잔액이 한 번만 느는 것을 실 DB 테스트가 고정한다.

### 2-4. 🔴 경합 — 9분 59초에 서명이 들어오면

유기 회수는 후보를 집은 뒤 되돌리기 전에 서명이 들어올 수 있다. **서명 제출은 상태를 바꾸지
않으므로** `status: MINTING` 조건만으로는 걸리지 않는다.

`revert(id, { requireUnsigned: true })` 가 `mintSignature: null` 을 `updateMany` 의 `where` 에
실어 **DB 가 판정하게** 한다. 서명이 먼저 들어온 행은 0행이 되어 회수가 통째로 되감긴다.

플래그 하나로 끝낸다 — 회수 전용 메서드를 따로 만들지 않았다.

### 2-5. 📝 계획을 바꿨다 — 워커가 직접 되돌리지 않는다

계획은 *"워커의 `recordSendFailure` 가 `CONFIRMED` 를 돌려주는 분기에서 `revert()` 를 부른다"*
였다. **배치가 표식을 훑는 쪽으로 바꿨다.**

이유는 하나다 — **그 호출이 실패하면 되돌릴 사람이 없다.** 인라인이면 DB 가 잠깐 흔들렸을 때
행은 `mintFailReason` 만 적힌 채 영원히 남고 사용자의 마일리지도 영원히 묶인다. 표식을 보고
훑으면 다음 틱이 다시 집는다.

부수 효과로 호출부 둘이 **하나**가 됐다 — `NftRefundService` 가 두 조회를 돌리고 같은
`revert()` 를 부른다.

| | 계획 | 실제 |
|---|---|---|
| 확정 실패 | 워커 안에서 인라인 | 배치가 `mintFailReason` 표식을 훑는다 |
| 유기 회수 | 별도 서비스 | **같은 배치**의 두 번째 조회 |
| 되돌리기 실패 시 | 복구 없음 | 다음 틱이 다시 집는다 |
| 지연 | 즉시 | 최대 한 주기(기본 1분) |

대가는 지연인데 사용자는 어차피 체인 확정을 기다리는 중이라 체감되지 않는다.
**자가 치유가 즉시성보다 값싸다.**

### 2-6. `updatedAt` 으로 재는 이유

관문 통과가 `updatedAt` 을 갱신하므로 이쪽이 *"관문을 지난 뒤 경과 시간"* 에 가깝다.
`createdAt` 은 이미지 생성 요청 시각이라 **AI 가 오래 걸린 행이 억울하게 먼저 회수된다.**

### 2-7. best-effort `unpin` 을 하나로 합쳤다

-760 의 `cleanUp`(관문 실패 후)과 이번의 되돌림 후 정리가 같은 규칙이라, `unpin(fileId, context)`
하나로 모으고 `cleanUp` 이 그것을 부르게 했다. 두 벌로 두면 한쪽만 고쳐 규칙이 갈린다.

`unpin` 은 회수가 아니라 우리 핀을 떼는 것뿐이고(`pinata_integration.md` §4) 목적은 파일 수
한도(500개) 관리다. **실패가 환불을 되돌릴 이유가 되지 않는다**(완료 기준 3).

## 3. 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ Done |
| `pnpm typecheck` | ✅ Done (4개 프로젝트) |
| `pnpm depcruise` | ✅ **0 violations** (411 modules, 1768 dependencies) |
| `pnpm test` — shared | ✅ 7 suites / **98 passed** |
| `pnpm test` — BE 단위 | ✅ 80 suites / **1769 passed** |
| `pnpm test` — e2e | ✅ 51 suites / **1009 passed** (5 skipped) |

### 3-1. 실 DB 가 아니면 증명할 수 없는 것

`nft-mint-refund.integration-spec.ts` (8 케이스)

| 본 것 | 목으로 안 되는 이유 |
|---|---|
| 🔴 **되돌린 뒤 같은 사용자가 다시 핀할 수 있다** (완료 기준 4) | 부분 유니크 인덱스가 실제로 풀리는지는 **DB 만 답한다** |
| 환불이 실제 잔액에 반영된다 | `increment` 는 DB 가 계산한다 |
| 🔴 두 번 돌려도 환불은 한 번 | 조건부 `updateMany` 의 판정이 DB 에 있다 |
| `updatedAt` 임계가 실제로 걸린다 | `@updatedAt` 은 Prisma 가 관리해 `create` 로 지정할 수 없다 (raw 로 과거로 밀었다) |
| 🔴 표식 없는 행을 건드리지 않는다 | — |
| 🔴 서명이 들어온 행은 오래됐어도 회수하지 않는다 | — |

### 3-2. 단위가 고정한 것

**`revert()`** (11 케이스) — 상수가 아니라 스냅샷 환급 · 0행이면 환불 없음 · `MINTING` 이
아니면 손대지 않음 · `spentMileage` NULL 이면 중단 · `requireUnsigned` 가 조건을 싣는지 ·
비우기 전에 읽어 둔 파일 id 로 핀을 떼는지 · `unpin` 실패해도 되돌리기는 성립하는지 ·
되돌리지 못했으면 핀을 떼지 않는지.

**`NftRefundService`** (10 케이스) — 두 조회의 `where` 를 **정확히** 단정한다. 조건 하나가
빠지면 갔는지 모르는 행을 되돌려 잠금을 푸는 것이라, 이 단정이 이 스펙의 본체다.
한 행이 던져도 나머지를 계속 처리하는 것도 본다.

### 3-3. 실행하지 못한 검증

- 🔴 **실제 체인 전송 실패를 재현하지 못했다.** `CHAIN_E2E` 미설정이라 워커가 실제
  `REVERTED` 를 만나 `mintFailReason` 을 붙이는 경로는 **목으로만 확인했다.** 되돌리기 쪽은
  그 표식을 전제로 하므로, 표식이 실제로 그 상황에서만 붙는지는 -761 의 남은 위험 그대로다.
- **파이프라인 전체를 이어서 돌려 보지 않았다.** -758·-759 가 없어 행을 직접 심어 검사했다.

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 🔴 판정 집합을 넓히면 이중 민팅이 된다

`REVERTED` · `INSUFFICIENT_GAS_FUNDS` 둘뿐이다. `UNKNOWN`·`RATE_LIMITED`·`CHAIN_UNREACHABLE`·
`NONCE_CONFLICT` 를 넣으면 **갔는지 모르는 행을 되돌린다.** `relayer-tx.port.ts` 의 주석이
*"되돌림 목록에 넣지 마라"* 를 명시적으로 적어 뒀고, 티켓 참고란도 같은 경고를 달았다.

넓히려면 ADR-0016 §결정 3 을 다시 읽고 해야 한다.

### 4-2. 되돌린 행은 AI 생성부터 다시 해야 한다

`generatedImage` 를 비운다. 관문을 지난 뒤라 이미지는 이미 IPFS 에 있었고 그 핀도 떼므로
DB 에 남길 이유가 없다.

⚠️ **대가**: 사용자가 "다시 발행" 을 누르면 생성부터다. 남겨 두고 `DECIDING` 으로 되돌리는
쪽이 UX 는 낫지만 30분 타이머의 기준 시각이 모호해진다 — **단순한 쪽을 골랐다.**

### 4-3. 환불 사실을 사용자에게 알리는 경로가 없다

알림 기능이 이 범위에 없다. [-764](https://ssafy.atlassian.net/browse/S15P21A503-764) 의 조회
API 가 `FAILED` 를 내려주므로 화면이 그것을 읽는 것으로 충분한지는 **FE 와 맞춰야 한다.**
실패 **사유**(`mintFailReason`)는 아직 어느 응답에도 나가지 않는다.

### 4-4. `NFT_SIGN_WAIT_MINUTES` 10분이 맞는지 확정되지 않았다

계획서 §7-1 의 열린 질문 그대로다. **이 시간 동안 사용자의 마일리지가 묶여 있다.** 지갑
팝업을 열어 둔 채 자리를 비운 사용자를 10분에 끊는 것이 짧다고 느껴지면 env 값만 바꾸면 된다.

### 4-5. 상한을 넘긴 행은 여전히 아무도 보지 않는다

-761 의 남은 위험 그대로다. `mintAttempts` 가 `NFT_SEND_MAX_ATTEMPTS` 에 닿은 행은
`mintFailReason` 이 **붙지 않으므로**(결과 불명이라 붙일 수 없다) 이 배치의 대상도 아니다.
ADR-0016 §결과가 열어 둔 *"전송 결과가 끝내 불명인 행의 수동 처리 절차"* 다.

### 4-6. 📝 `.env.example` 에 -761 의 env 4개가 빠져 있었다

`CHAIN_PLAYER_CARD_ADDRESS` · `NFT_SEND_POLL_MS` · `NFT_RESEND_AFTER_MINUTES` ·
`NFT_SEND_MAX_ATTEMPTS` 가 -761 에서 `env.schema.ts` 에만 들어가고 `.env.example` 에는
반영되지 않았다. **이 MR 에서 -762 의 둘과 함께 채웠다** — 같은 파일이고 배포 담당자가
한 번에 봐야 할 목록이라 나눌 이유가 없다.

## 5. 계획서에서 벗어난 것

| 계획 | 실제 | 이유 |
|---|---|---|
| 워커가 인라인으로 `revert()` 호출 | **배치가 표식을 훑는다** | 그 호출이 실패하면 되돌릴 사람이 없다 (§2-5) |
| 회수 전용 서비스(`nft-abandoned.*`) | `NftRefundService` 하나가 둘 다 | 되돌리는 코드가 같으니 조회만 둘이면 된다 |
| (언급 없음) | `.env.example` 에 env 6개 | -761 이 빠뜨린 넷을 함께 채웠다 (§4-6) |
| (언급 없음) | `cleanUp` → `unpin` 통합 | 같은 best-effort 규칙이 두 벌이 되는 것을 막았다 (§2-7) |

계획서 §3-1-1 에 같은 내용을 적어 두었다.
