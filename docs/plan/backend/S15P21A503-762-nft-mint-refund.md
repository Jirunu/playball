# S15P21A503-762 — NFT 발행 실패 시 마일리지 환불 경로 구현

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-762](https://ssafy.atlassian.net/browse/S15P21A503-762) |
| 제목 | [BE] NFT 발행 실패 시 마일리지 환불 경로 구현 |
| 브랜치 | `feature/S15P21A503-762-nft-mint-refund` (🔴 `feature/S15P21A503-761-nft-chain-send-worker` 위에 쌓는다 — §3-0) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) |
| 스토리 포인트 | 3 → **5 로 올린다** (§3-0 의 범위 확대) |

**완료 기준** (티켓 원문)

1. 확실한 실패면 `status=FAILED` · `imageCid=NULL` · `mileageBalance` 환급을 한 트랜잭션으로 처리한다
2. 결과 불명(타임아웃 등)에는 아무것도 되돌리지 않고 같은 서명본을 재전송한다
3. Pinata `unpin` 은 best-effort 다 — 실패해도 무시한다
4. 환불 뒤 같은 사용자가 다시 발행을 시도할 수 있다

**추가 완료 기준** (사용자와 확정, §3-0)

5. 사용자가 서명하지 않고 방치한 행도 같은 방식으로 회수한다

---

## 1. 왜 이 작업이 필요한가

[-760](https://ssafy.atlassian.net/browse/S15P21A503-760) 의 관문은 **되돌릴 수 있는 구간과 없는
구간의 경계**다. 그 문을 지나는 순간 세 가지가 동시에 일어난다.

```text
[ mileageBalance −1,000 ] + [ imageCid 기록 = 1인 1민팅 잠금 ] + [ status = MINTING ]
```

`imageCid` 가 채워지는 순간 그 사용자는 **다시는 발행할 수 없다.**
`nft_mints_user_pinned_unique` 부분 유니크 인덱스가 DB 레벨에서 막기 때문이다(ADR-0014).

그런데 그 뒤의 체인 전송은 실패할 수 있다. 그러면 사용자는 **마일리지는 냈고, 재발행은 막혔고,
NFT 는 없는** 상태로 굳는다. [ADR-0016 §결정 3](../../adr/0016-nft-mint-mileage-deduction.md) 이
그 자리를 닫기로 한 결정이고, 이 티켓이 그 구현이다.

> ADR-0016 원문: *"비우지 않으면 마일리지는 돌려받았는데 NFT 는 영영 못 만드는 사용자가 생긴다."*

## 2. 현재 상태

[-761](https://ssafy.atlassian.net/browse/S15P21A503-761) 이 머지되면 이렇게 된다.

| 컬럼 상태 | 뜻 | 이 티켓 전 | 이 티켓 후 |
|---|---|---|---|
| `mintFailReason` 채워짐 | 전송 확정 실패 | 🔴 `MINTING` 인 채 영원히 방치 | `FAILED` + 환불 + `imageCid=NULL` |
| `mintSignature` NULL, 오래됨 | 사용자가 서명을 안 했다 | 🔴 방치 (§3-0) | 같은 회수 |
| `mintRawTx` 채워짐, 결과 불명 | 갔는지 모른다 | 재브로드캐스트 | **그대로** (완료 기준 2) |

[-763](https://ssafy.atlassian.net/browse/S15P21A503-763) 의 만료 배치는 `DECIDING` **만** 건드리므로
(ADR-0014 §결과) `MINTING` 으로 넘어간 행은 **어떤 배치도 손대지 않는다.**

## 3. 무엇을 할 것인가

### 3-0. 🔴 범위 확대 — 서명 미제출 유기 행

티켓 설명은 *"체인 전송이 확실히 실패했을 때"* 만 다룬다. 그런데 **차감이 서명보다 먼저**라
(두 단계 민팅, ADR-0015 §결정 4) 티켓이 쓰일 때는 없던 구멍이 하나 더 있다.

```text
민팅 버튼 → 업로드 → [차감 + imageCid] → cid 반환 → 지갑 팝업 → 🔴 사용자가 [거부] 를 누른다
                     ↑ 여기서 이미 1,000 MLG 가 나갔고 CID 가 핀됐다
```

그 행은 `MINTING` · `mintSignature IS NULL` 로 남고 **어떤 루틴도 집지 않는다.** 마일리지는
나갔는데 NFT 도 없고 재발행도 막힌 상태 — §1 이 닫으려는 것과 **정확히 같은 피해**다.

되돌리는 트랜잭션도 완료 기준 1 과 **완전히 같다.** 그래서 새 티켓을 만들지 않고 여기서 함께 한다.
(대안으로 "차감을 서명 뒤로 미룬다" 를 검토했으나, 이미 머지된 -760 의 `passGate` 를 뜯어야 하고
업로드는 여전히 관문 앞이라 고아 핀 정리가 따로 필요해진다 — 더 크고 더 위험하다.)

### 3-1. 되돌리기 한 덩어리 — `NftMintsService.revert()`

`be/src/modules/nft/nft-mints.service.ts` 에 추가한다. 호출부가 둘(§3-2, §3-3)이라 한 곳에 둔다.

```text
$transaction
  ├ nftMint.updateMany  where: { id, status: MINTING, imageCid: { not: null } }
  │                     data:  { status: FAILED, imageCid: null,
  │                              pinataFileId: null, generatedImage: null }
  │   🔴 count === 0 이면 트랜잭션을 되돌리고 끝낸다 — 누가 먼저 처리했다
  └ user.update         data:  { mileageBalance: { increment: <spentMileage 스냅샷> } }
그 뒤 (트랜잭션 밖)
  └ pinata.remove(pinataFileId)   best-effort. 실패는 warn 하고 삼킨다 (완료 기준 3)
```

**환불액은 상수가 아니라 행의 `spentMileage` 스냅샷을 쓴다.** ADR-0016 §결정 1 이 그 컬럼을
둔 이유가 이것이다 — 비용 상수를 나중에 바꿔도 과거 차감액이 왜곡되지 않는다.

**`updateMany` 의 `where` 에 `status`·`imageCid` 조건을 실어 낙관적 잠금으로 쓴다.** 조건이
안 맞으면 0행이고, 그때 던져서 환불까지 통째로 되감는다 — 그것이 **이중 환불을 막는 유일한 장치**다.

**🔴 `pinataFileId` 를 NULL 로 만들기 전에 값을 읽어 둔다.** 트랜잭션 안에서 지워 버리면
그 뒤의 `remove` 가 부를 인자를 잃는다.

**`imageCid` 를 비우면 완료 기준 4 가 자동으로 충족된다** — 부분 유니크 인덱스는
`WHERE "imageCid" IS NOT NULL` 이라 NULL 행은 세지 않는다. 기존 행을 지우지 않으므로
사용자의 발행 이력도 남는다.

### 3-1-1. 📝 구현 중 바꾼 것 — 워커가 직접 되돌리지 않는다

계획은 *"워커의 `recordSendFailure` 가 `CONFIRMED` 를 돌려주는 분기에서 `revert()` 를 부른다"*
였다. **배치가 표식을 훑는 쪽으로 바꿨다.**

이유는 하나다 — **그 호출이 실패하면 되돌릴 사람이 없다.** 워커가 인라인으로 부르면 DB 가
잠깐 흔들렸을 때 행은 `mintFailReason` 만 적힌 채 영원히 남고, 사용자의 마일리지도 영원히
묶인다. 표식을 보고 훑으면 **다음 틱이 다시 집는다.**

부수 효과로 호출부 둘이 하나가 됐다. `NftRefundService` 하나가 두 조회를 돌린다 —
표식이 있는 행(확정 실패)과 서명 없이 오래된 행(유기). 되돌리는 코드는 같은 `revert()` 다.

| | 계획 | 실제 |
|---|---|---|
| 확정 실패 되돌리기 | 워커 안에서 인라인 | 배치가 `mintFailReason` 표식을 훑는다 |
| 유기 행 회수 | 별도 서비스 | **같은 배치**의 두 번째 조회 |
| 되돌리기 실패 시 | 복구 없음 | 다음 틱이 다시 집는다 |
| 지연 | 즉시 | 최대 한 주기(기본 1분) |

대가는 지연인데, 사용자는 어차피 체인 확정을 기다리는 중이라 체감되지 않는다.
**자가 치유가 즉시성보다 값싸다.**

### 3-2. 호출부 ① — 전송 확정 실패

`be/src/modules/nft/nft-chain-send.worker.ts` (-761 이 만든 것)

확정 실패 판정은 **새로 만들지 않고 빌린다** (ADR-0016 §결정 3 이 못 박은 것).

```ts
// charge-mint.worker.ts 의 FAIL_LEDGER_ON · withdrawals.service.ts 의 RESTORE_ON 과 같은 집합
const REFUND_ON: ReadonlySet<RelayerTxFailure> = new Set([
  'REVERTED',
  'INSUFFICIENT_GAS_FUNDS',
]);
```

🔴 **`UNKNOWN`·`RATE_LIMITED`·`CHAIN_UNREACHABLE`·`NONCE_CONFLICT` 는 절대 넣지 않는다.**
`relayer-tx.port.ts` 의 `UNKNOWN`·`RATE_LIMITED` 주석이 *"되돌림 목록에 넣지 마라"* 를
명시적으로 적어 두었다. 이 티켓의 참고란이 말한 **"imageCid 를 비우는 안전성이 판정의
엄격함에 전적으로 달려 있다"** 가 이것이다.

-761 이 `mintFailReason` 에 사유를 적어 두므로, 이 티켓은 그 행을 집어 `revert()` 를 부른다.
구현 자리는 워커의 `recordSendFailure` 가 `CONFIRMED` 를 돌려주는 분기 하나다.

### 3-3. 호출부 ② — 유기 행 회수 배치

`be/src/modules/nft/nft-abandoned.service.ts` + `nft-abandoned.scheduler.ts` (신규)

```text
where: status = MINTING
       AND mintSignature IS NULL      -- 서명이 온 행은 전송 대기 중이다. 건드리지 않는다
       AND imageCid IS NOT NULL       -- 관문을 지난 행만
       AND updatedAt < now − NFT_SIGN_WAIT_MINUTES
→ 각 행에 revert()
```

**`createdAt` 이 아니라 `updatedAt` 이다** — 관문 통과가 `updatedAt` 을 갱신하므로 이쪽이
"관문을 지난 뒤 경과 시간" 에 가깝다. `charge-mint.worker.ts` 가 같은 이유로 `updatedAt` 을 쓴다.

`NFT_SIGN_WAIT_MINUTES` 기본값 **10분**. 지갑 팝업 앞에서 망설이는 시간으로 충분히 넉넉하고,
`NFT_DECIDE_MINUTES`(30분)보다 짧다 — 결정 시간과 다른 축이라 값을 공유하지 않는다.

스케줄러 구조는 [-763](https://ssafy.atlassian.net/browse/S15P21A503-763) 의
`nft-expiry.scheduler.ts` 를 그대로 따른다(주기 폴링 + 중복 진입 차단 + 안전한 종료).

### 3-4. 문서

- `docs/adr/0016-nft-mint-mileage-deduction.md` §결과 — 열어 둔 항목에 §3-0 의 사례를 한 줄 추가한다.
  **결정 자체는 고치지 않는다.** 이 ADR 이 다루지 않은 경로가 드러난 것이고, ADR-0008 에
  ADR-0016 포인터를 단 것과 같은 방식이다.
- `env.example` — 새 키 반영.

## 4. 함정과 대응

### 4-1. 🔴 환불했는데 늦게 성공한 전송이 착지하면

`REFUND_ON` 의 둘은 **서명 전 또는 노드 거절**이라 체인에 아무것도 안 갔다. 그래서 이 시나리오가
성립하지 않는다 — **그 엄격함이 유일한 방어다.** 판정 집합을 넓히고 싶어지면
ADR-0016 §결정 3 을 다시 읽는다(티켓 참고란이 지시한 것).

-761 이 rawTx 재브로드캐스트 방식을 택한 것도 이 방어의 일부다. 같은 바이트를 다시 보내면
계정 논스가 같아 두 번 채굴될 수 없으므로, *"타임아웃 뒤 재호출 → `NonceAlreadyUsed` revert →
REVERTED 로 분류 → 성공한 민팅을 환불"* 이라는 경로가 아예 없다
([-761 계획서 §4-1](./S15P21A503-761-nft-chain-send-worker.md)).

### 4-2. 유기 회수와 서명 제출이 겹치면

사용자가 9분 59초에 서명을 제출하고 배치가 10분에 그 행을 집는 경합이 있다.
`revert()` 의 `updateMany` 가 `status: MINTING` 을 조건으로 걸지만 **그것만으로는 안 걸린다** —
서명 제출은 상태를 바꾸지 않기 때문이다.

대응: 회수 배치의 `revert()` 호출에 **`mintSignature: null` 조건을 함께 싣는다.**
그러면 서명이 먼저 들어온 행은 0행이 되어 회수가 통째로 되감긴다.
→ `revert()` 에 `extraWhere` 를 받게 하지 말고, **회수 배치 전용으로 조건을 하나 더 넣은
오버로드를 두지 않는다.** `revert(mintId, { requireUnsigned: boolean })` 한 개의 플래그로 끝낸다.

### 4-3. `generatedImage` 를 비우는 것이 맞나

비운다. 관문을 지난 뒤라 이미지는 이미 IPFS 에 있고, 되돌린 시점에는 그 핀도 떼므로
DB 에 남길 이유가 없다. -763 의 만료 배치도 폐기 시 같은 칸을 비운다.

⚠️ **대가**: 사용자가 "다시 발행" 을 누르면 **AI 생성부터 다시** 해야 한다. 생성 결과를 남겨
바로 재시도하게 하는 쪽이 UX 는 낫지만, 그러면 `DECIDING` 으로 되돌려야 하고 30분 타이머의
기준 시각이 모호해진다. **단순한 쪽을 고른다.** 결과 문서에 적는다.

### 4-4. `spentMileage` 가 NULL 인 행

이론상 `imageCid` 는 있는데 `spentMileage` 가 NULL 인 행은 만들어질 수 없다 — `passGate` 가
한 트랜잭션에서 둘을 함께 쓴다. 그래도 Prisma 타입은 nullable 이다. **환불액이 NULL 이면
환불하지 않고 `error` 로그를 남기고 그 행을 건너뛴다.** 0 으로 치환하지 않는다 — 조용히
넘어가면 원인을 영영 모른다. (CLAUDE.md §2-2 의 *"일어날 수 없는 상황에 예외 처리를 넣지
않는다"* 와 부딪히는 것처럼 보이지만, 여기는 **타입이 실제로 nullable 이라** 컴파일러가
분기를 요구한다.)

### 4-5. 모듈 경계

`no-cross-module-import`(§6) 때문에 **판정 집합·헬퍼를 `point-transactions` 에서 가져올 수
없다.** 같은 값을 이 모듈 안에 다시 선언하고, 주석으로 ADR-0016 §결정 3 을 가리켜 잇는다.
`depcruise src` 는 `.spec.ts` 도 훑으므로 스펙에서도 마찬가지다.

주석의 티켓 번호 표기는 [-761 계획서 §4-7](./S15P21A503-761-nft-chain-send-worker.md) 의
판단을 따른다 — comment_convention 은 금지하지만 저장소 전반이 쓰고 있어 **주변 스타일에
맞추고 불일치는 보고만 한다.**

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 한 트랜잭션 | `nft-mints.service.spec.ts` — 환불 중 실패 시 `status`·`imageCid` 가 되감긴다 |
| 이중 환불 금지 | 같은 행에 `revert()` 두 번 → 두 번째는 0행, 잔액이 한 번만 는다 |
| 스냅샷 사용 | `spentMileage` 가 상수와 다른 값이면 **그 값**이 환급된다 |
| 판정 집합 | `UNKNOWN`·`RATE_LIMITED`·`CHAIN_UNREACHABLE`·`NONCE_CONFLICT` 에 환불이 일어나지 않는다 (완료 기준 2) |
| unpin best-effort | `pinata.remove` 가 던져도 환불이 성립한다 (완료 기준 3) |
| 재발행 가능 | 통합 테스트 — 환불된 사용자가 새 행으로 관문을 다시 통과한다 (완료 기준 4) |
| 유기 회수 | `nft-abandoned.service.spec.ts` — 서명 있는 행·`DECIDING` 행·임계 미달 행을 집지 않는다 |
| 회수 경합 | 서명이 먼저 들어온 행은 회수되지 않는다 (§4-2) |
| DB 제약 | `db-constraints.integration-spec.ts` — `imageCid` NULL 로 되돌린 뒤 같은 사용자의 새 핀이 통과한다 |
| 최종 | `pnpm lint` · `pnpm typecheck` **각각 한 번** · e2e |

## 6. 하지 않을 것

- **판정 집합을 넓히지 않는다.** `REVERTED` · `INSUFFICIENT_GAS_FUNDS` 둘뿐이다.
- **`charge-mint.worker.ts` 의 `FAIL_LEDGER_ON` 을 재사용하지 않는다.**
  🔴 **애초에 불가능하다** — [`be/.dependency-cruiser.cjs`](../../../be/.dependency-cruiser.cjs) 의
  `no-cross-module-import` 이 `src/modules/nft/` → `src/modules/point-transactions/` 를 막는다.
  공용 위치로 빼는 것도 하지 않는다: 값이 같다고 합치면 한쪽을 고칠 때 다른 쪽이 조용히
  따라 바뀐다. 두 집합이 같은 것은 **우연이 아니라 ADR-0016 §결정 3 이 그러라고 한 것**이고,
  그 사실은 주석으로 잇는다.
- **`unpin` 실패를 재시도하지 않는다.** best-effort 가 완료 기준 3 이다.
- **수동 확인 목록(`MINT_DELAY_MANUAL_REVIEW` 같은 것)을 만들지 않는다.** 상한 초과 행의
  운영 절차는 ADR-0016 §결과가 열어 둔 채다.
- **-760 의 `passGate` 를 고치지 않는다.** 차감 시점을 옮기는 안은 §3-0 에서 기각했다.
- **`tokenId`·`MINTED` 전이를 건드리지 않는다.** [-757](https://ssafy.atlassian.net/browse/S15P21A503-757) 몫이다.

## 7. 열린 질문

1. **`NFT_SIGN_WAIT_MINUTES` 를 10분으로 두는 것이 맞나.** 지갑 팝업을 열어 둔 채 자리를 비운
   사용자를 10분에 끊는 것이 짧다고 느껴지면 30분(`NFT_DECIDE_MINUTES` 와 같은 값)이 대안이다.
   **길게 잡을수록 마일리지가 묶여 있는 시간이 늘어난다.** 일단 10분으로 가고, 시연에서
   불편하면 env 값만 바꾼다.
2. **환불 사실을 사용자에게 어떻게 알리나.** 알림 경로가 이 범위에 없다.
   [-764](https://ssafy.atlassian.net/browse/S15P21A503-764) 의 조회 API 가 `FAILED` 와 사유를
   내려주므로 화면이 그것을 읽는 것으로 충분한지 FE 와 맞춰야 한다.
