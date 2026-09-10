# [S15P21A503-443] isNonceUsed 에 blockTag 를 추가해 멤풀 조회 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-443](https://ssafy.atlassian.net/browse/S15P21A503-443) — `[BE] isNonceUsed 에 blockTag 를 추가해 멤풀 조회` |
| **브랜치** | `feature/S15P21A503-443-nonce-blocktag` (기준 `e2f6f38`) |
| **담당** | 이예준 · SP 2 · 우선순위 High · 레이블 `BE` |
| **에픽** | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| **감사** | `CHN-04` · `WD-03` (🔴, 근본 원인 B) |
| **후속** | [451](https://ssafy.atlassian.net/browse/S15P21A503-451)(`blocks`) · [450](https://ssafy.atlassian.net/browse/S15P21A503-450) 이 실질적으로 기댄다 |

### 완료 기준 (티켓 원문)

> `chain.port.ts` 의 `isNonceUsed` 에 `blockTag` 를 **기본값 없이** 추가하고 복구 루틴이 `'pending'` 을 넘긴다.
> 공개 Amoy RPC 는 로드밸런싱돼 노드마다 pending 이 다르므로, 확정 조건을 "연속 두 틱" 으로 올릴지는 계획서 열린 질문으로 판단한다.

---

## §1. 왜 이 작업인가

`isNonceUsed` 가 `latest` 고정이라 **멤풀에 떠 있는 트랜잭션을 "안 나갔다" 로 답한다.**

그 답을 믿는 곳이 지금 하나 있고, 곧 둘 더 생긴다.

| 소비자 | `false` 를 받으면 하는 일 | 상태 |
|---|---|---|
| `withdrawals.service.ts:425` `recoverStrandedWithdrawals` | **차감을 되돌린다**(`restore`) | 지금 |
| [451](https://ssafy.atlassian.net/browse/S15P21A503-451) 만료 판정 | 베팅을 만료시키고 예약을 푼다 | 예정 |
| [450](https://ssafy.atlassian.net/browse/S15P21A503-450) 보류 배치 회수 | 편성을 풀어 재전송한다 | 예정 |

**셋 다 되돌릴 수 없는 방향**이다. 소각이 뒤늦게 착지하면 차감은 이미 복원돼 있고
(`WD-03`), 베팅이 뒤늦게 확정되면 예약은 이미 풀려 있다(`RLY-17`).

---

## §2. 현재 상태

### 2-1. 포트에 시점 개념이 없다

```ts
// chain.port.ts:96-100
isNonceUsed(
  marketAddress: string,
  account: string,
  nonce: string,
): Promise<boolean>;
```

어댑터는 `blockTag` 없이 `eth_call` 을 보낸다 — 노드 기본값이 `latest` 다.

```ts
// rpc-chain.adapter.ts:139-153
return market.isNonceUsed(account, BigInt(nonce));
```

### 2-2. 같은 파일의 `previewOdds` 는 이미 강제하고 있다

```ts
// chain.port.ts:105-109 (previewOdds JSDoc)
 * ## `blockTag` 를 기본값 없이 받는 이유
 * ... 기본값을 두면 호출자가 빠뜨려도 아무 신호가 없으므로 인자로 강제한다.
```

**같은 포트 안에 이미 선례와 그 근거가 적혀 있다.** 이 티켓은 그 규칙을 `isNonceUsed` 에도 적용한다.

### 2-3. 🔴 `pending` 이 만능이 아니라는 것도 이미 적혀 있다

`.env.example:221-224` 가 정확히 같은 함정을 기록해 두었다.

> ⚠️ 공개 RPC 는 노드 여러 대로 로드밸런싱된다. 방금 보낸 트랜잭션을
> `eth_getTransactionByHash` 로 바로 조회하면 그 트랜잭션을 못 본 노드에 걸려 `null` 이 올 수 있다.
> 그걸 "안 나갔다" 로 판정하면 **이중 지급이 난다**(S15P21A503-336 결과 문서 §4번).

`eth_call` 의 `blockTag: 'pending'` 도 같다 — **어느 노드에 걸리느냐에 따라 답이 다르다.**
`pending` 은 `latest` 보다 나을 뿐 확정이 아니다. §4-1.

### 2-4. 소비자와 구현체

| 종류 | 위치 | 설명 |
|---|---|---|
| 포트 | `be/src/clients/chain/chain.port.ts:96` | `isNonceUsed` 시그니처 |
| RPC 어댑터 | `be/src/clients/chain/adapters/rpc-chain.adapter.ts:139` | ethers `Contract` 호출부 |
| Mock 어댑터 | `be/src/clients/chain/adapters/mock-chain.adapter.ts:105` | 단위 테스트용 가짜 객체 |
| **프로덕션 소비자** | `be/src/modules/point-transactions/withdrawals.service.ts:425` | **유일한 프로덕션 호출부** |
| 실제 체인 통합 스펙 | `be/test/rpc-withdrawal.integration-spec.ts:351, 361` | `chainAdapter.isNonceUsed` 직접 호출 (수정 필수) |
| 단위/통합 테스트 스텁 | `withdrawals.service.spec.ts` 외 스텁 4곳 | 인자 검증 및 시그니처 호환 |

---

## §3. 무엇을 할 것인가

### 3-1. 포트에 `blockTag` 를 기본값 없이 추가

```ts
// be/src/clients/chain/chain.port.ts
/** 논스 조회 시점. `'latest'` 는 채굴된 것만, `'pending'` 은 멤풀까지 본다. */
export type NonceBlockTag = 'latest' | 'pending';

isNonceUsed(
  marketAddress: string,
  account: string,
  nonce: string,
  blockTag: NonceBlockTag,
): Promise<boolean>;
```

**기본값을 두지 않는다.** 두면 호출자가 빠뜨려도 아무 신호가 없고, 그게 지금 상태다
(`previewOdds` 가 같은 이유로 이미 강제하고 있다 — §2-2).

문자열 리터럴 유니온으로 좁히는 이유: `blockTag` 에 블록 번호도 넣을 수 있지만
**이 조회에 의미 있는 것은 둘뿐**이고, 열어 두면 호출자가 임의 블록을 넣어 판정이 흔들린다.

### 3-2. RPC 어댑터가 그 값을 넘긴다

```ts
// be/src/clients/chain/adapters/rpc-chain.adapter.ts
async isNonceUsed(
  marketAddress: string,
  account: string,
  nonce: string,
  blockTag: NonceBlockTag,
): Promise<boolean> {
  const market = new Contract(
    marketAddress,
    NONCE_VIEW_ABI,
    this.provider,
  ) as unknown as {
    isNonceUsed(
      account: string,
      nonce: bigint,
      overrides?: { blockTag?: BlockTag },
    ): Promise<boolean>;
  };

  return market.isNonceUsed(account, BigInt(nonce), { blockTag });
}
```

### 3-3. Mock 어댑터는 시그니처만 맞춘다

mock 에는 멤풀이 없다. `_blockTag?: NonceBlockTag` 로 받되 내부 로직에서는 쓰지 않고,
**왜 무시하는지**를 주석에 남긴다 (§7 Q3).

### 3-4. 인출 복구가 `'pending'` 을 넘긴다

```ts
// be/src/modules/point-transactions/withdrawals.service.ts:425
const used = await this.chain.isNonceUsed(
  this.marketAddress,
  row.user.walletAddress,
  row.nonce,
  'pending',
);
```

이 한 줄이 `WD-03` 을 해소한다 — 멤풀에 떠 있는 소각을 "안 갔다" 로 읽지 않는다.

### 3-5. 실제 체인 통합 스펙 및 테스트 스텁 갱신

1. **`be/test/rpc-withdrawal.integration-spec.ts:351, 361`**:
   기존 `chainAdapter.isNonceUsed(market.target, wallet.address, request.nonce)` 호출에 `'latest'` 인자를 명시적으로 추가하여 컴파일 에러를 해소한다.
2. **`be/src/modules/point-transactions/withdrawals.service.spec.ts:149`**:
   스텁 시그니처에 `blockTag: NonceBlockTag` 를 추가하고, 복구 루틴이 실제로 `'pending'` 을 넘겼는지 단정한다.

### 3-6. 변경 대상 파일 및 커밋 계획 (codex-work-rule 준수)

| 파일 | 구분 | 작업 내용 |
|---|---|---|
| `be/src/clients/chain/chain.port.ts` | **MODIFY** | `NonceBlockTag` 타입 선언, `isNonceUsed` 에 `blockTag: NonceBlockTag` 인자 추가 및 JSDoc 보강 |
| `be/src/clients/chain/adapters/rpc-chain.adapter.ts` | **MODIFY** | `isNonceUsed` 에 `blockTag` 추가 및 Contract overrides `{ blockTag }` 전달 |
| `be/src/clients/chain/adapters/mock-chain.adapter.ts` | **MODIFY** | `isNonceUsed` 시그니처에 `_blockTag?: NonceBlockTag` 추가 및 주석 보강 |
| `be/src/modules/point-transactions/withdrawals.service.ts` | **MODIFY** | `recoverStrandedWithdrawals` 에서 `isNonceUsed` 호출 시 `'pending'` 전달 |
| `be/src/modules/point-transactions/withdrawals.service.spec.ts` | **MODIFY** | 스텁에 `blockTag` 반영, `'pending'` 전달 단정 및 멤풀 tx 시나리오(복구 안 함) 테스트 추가 |
| `be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts` | **MODIFY** | `isNonceUsed` 가 전달받은 `blockTag` 를 Contract overrides 로 넘기는지 단위 테스트 추가 |
| `be/test/rpc-withdrawal.integration-spec.ts` | **MODIFY** | `chainAdapter.isNonceUsed` 호출부에 `'latest'` 인자 추가 |
| `docs/plan/backend/S15P21A503-443-nonce-blocktag.md` | **NEW** | 본 계획서 |
| `docs/result/backend/S15P21A503-443-nonce-blocktag.md` | **NEW** | 결과 문서 |

- **커밋 메시지 계획**:
  ```text
  fix: [S15P21A503-443] isNonceUsed에 blockTag 강제 및 인출 복구 시 pending 멤풀 조회
  ```
- **`git add` 대상 파일 목록**:
  ```text
  be/src/clients/chain/chain.port.ts
  be/src/clients/chain/adapters/rpc-chain.adapter.ts
  be/src/clients/chain/adapters/mock-chain.adapter.ts
  be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts
  be/src/modules/point-transactions/withdrawals.service.ts
  be/src/modules/point-transactions/withdrawals.service.spec.ts
  be/test/rpc-withdrawal.integration-spec.ts
  docs/plan/backend/S15P21A503-443-nonce-blocktag.md
  docs/result/backend/S15P21A503-443-nonce-blocktag.md
  ```

---

## §4. 🔴 함정과 대응

### 4-1. `pending` 은 확정이 아니다

§2-3 대로 공개 RPC 는 로드밸런싱된다. `pending` 으로 물어도 **그 트랜잭션을 못 본 노드**에 걸리면
여전히 `false` 가 온다. 창이 좁아질 뿐 닫히지 않는다.

| | `latest` (지금) | `pending` (이 티켓) | 연속 두 틱 (Q1) |
|---|---|---|---|
| 멤풀 tx 를 본다 | ❌ | ⚠️ 그 노드가 봤다면 | ⚠️ 두 번 다 못 본 노드에 걸려야 오판 |
| 오판 확률 | 높다 | 낮다 | 더 낮다 |

**어느 쪽도 0 이 아니다.** 완전한 답은 영수증·로그이고, 그건 인덱서의 몫이다.
이 티켓은 *"복구 루틴이 성급하게 되돌리는 것"* 을 줄이는 데까지다.

### 4-2. 방향이 비대칭이라 `pending` 이 옳다

| 오판 | 결과 |
|---|---|
| 안 간 것을 "갔다"(`true`) 로 → 복구 안 함 | 줄이 `REQUESTED` 로 더 남는다. **다음 틱에 다시 본다** |
| 간 것을 "안 갔다"(`false`) 로 → 복구함 | **차감이 복원되고 뒤늦게 소각이 착지한다.** 되돌릴 수 없다 |

`pending` 은 `true` 쪽으로 기운다 — **되돌릴 수 있는 실패 쪽**이다.
442·477 이 선택한 것과 같은 원칙이다.

### 4-3. 호출부가 하나뿐이라 범위가 작다

프로덕션 소비자가 `withdrawals.service.ts` 하나다. 나머지는 전부 테스트 스텁이라
**시그니처만 맞추면 된다.** 다만 스텁이 7개라 컴파일 오류가 그만큼 난다 — 기계적 수정이다.

### 4-4. 스텁이 인자를 안 보고 있다

`betting-events.service.spec.ts:222` 등 여러 스텁이 `isNonceUsed(): Promise<boolean>` 로
**인자를 아예 선언하지 않는다.** TypeScript 는 인자가 적은 함수를 허용하므로 컴파일은 통과한다.

그래서 **`blockTag` 를 추가해도 그 스텁들은 안 깨진다.** 좋은 소식이지만,
*"복구가 정말 `pending` 으로 물었는가"* 를 확인하려면 **인자를 기록하는 스텁이 필요**하다 —
`withdrawals.service.spec.ts:149` 는 이미 인자를 받는다.

---

## §5. 검증

| # | 단계 | 검증 명령 | 기대 결과 |
|---|---|---|---|
| **1** | 포트 계약 컴파일 검증 | `blockTag` 누락 호출 코드 임시 작성 후 `pnpm --filter be typecheck` | **TS2554 (인자 개수 불일치) 컴파일 실패** 확인 |
| **2** | 🔴 복구가 `pending` 으로 묻는가 | `pnpm --filter be test be/src/modules/point-transactions/withdrawals.service.spec.ts` | 스텁에 전달된 `blockTag` 가 `'pending'` 임을 단정 통과 |
| **3** | 멤풀 tx 시나리오 (WD-03) | 상동 | `pending` 에 `true` 반환 시 복구하지 않음 (`restored: 0, pendingOnChain: 1`) 통과 |
| **4** | 미전송 tx 시나리오 | 상동 | 둘 다 `false` 반환 시 복구함 (`restored: 1, pendingOnChain: 0`) 통과 |
| **5** | 어댑터 overrides 전달 | `pnpm --filter be test be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts` | 어댑터가 `{ blockTag: 'pending' }` 을 ethers Contract 로 넘김 통과 |
| **6** | 실제 체인 통합 스펙 | `pnpm --filter be test be/test/rpc-withdrawal.integration-spec.ts` | `'latest'` 인자 추가 후 정상 통과 (CHAIN_E2E 활성화 시 온체인 검증) |
| **7** | 전체 백엔드 회귀 | `pnpm test` | 전체 단위 및 통합 테스트 통과 |
| **8** | 모듈 경계 검사 | `pnpm depcruise` | violations 0 |
| **9** | 정적 검사 (MR 직전 1회) | `pnpm lint` · `pnpm typecheck` | 오류 0 |

**3번이 이 티켓의 핵심이다.** `latest` 였다면 복구했을 상황에서 복구하지 않는 것이 결과다.

---

## §6. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| **만료 판정에 멤풀 조회 넣기** | [451](https://ssafy.atlassian.net/browse/S15P21A503-451) — 이 티켓은 **수단**을 만든다 |
| **보류 배치 회수** | [450](https://ssafy.atlassian.net/browse/S15P21A503-450) |
| **연속 두 틱 확정 규칙** | §7 Q1 — 권고는 "하지 않는다" |
| **`blockTag` 를 다른 조회에도 추가** | `previewOdds` 는 이미 있고, `balanceOf` 는 대사용이라 `latest` 가 맞다 |
| **인출 복구의 임계 시간 조정** | `WITHDRAW_RECOVER_AFTER_MINUTES` 는 별개 판단이다 |

---

## §7. 열린 질문 및 확정된 결정

### Q1. 확정 조건을 "연속 두 틱 `false`" 로 올릴까

- **결정: A안 (한 번 `false`면 복구).**
  B안(연속 두 틱)은 DB 컬럼 추가나 프로세스 인메모리 상태가 필요한데, 인메모리 상태는 프로세스 재기동 시 휘발되어 복잡도만 높인다.
  `pending` 도입만으로도 멤풀 트랜잭션 오판 위험이 극적으로 낮아지며, 극단적 로드밸런싱 편차로 인한 잔여 창은 인덱서의 소각 로그 감지(도착 시 `COMPLETED` 전이)가 최종 보완한다.

### Q2. `blockTag` 타입을 리터럴 유니온으로 좁힐까

- **결정: A안 (`'latest' | 'pending'`).**
  ethers의 전체 `BlockTag`(임의 블록 번호 등)를 허용하면 호출자가 과거 임의 블록을 넣어 논스 판정을 교란할 위험이 있다.
  논스 판정에 의미 있는 시점은 `latest`와 `pending` 둘뿐이므로 리터럴 유니온으로 제한하는 것이 안전하다.

### Q3. Mock 어댑터가 `blockTag` 를 흉내 낼까

- **결정: A안 (무시하되 주석을 남긴다).**
  Mock 어댑터에는 멤풀 개념이 없다. 이를 어설프게 모의하면 거짓 안전성을 낳는다.
  Mock 어댑터는 인자 시그니처만 맞추고 내부에서 무시하며, `pending`과 `latest`에 따른 비즈니스 분기는 서비스 단위 테스트의 모의 스텁에서 정밀하게 검증한다.

---

> ⛔ **여기서 멈춘다.** 계획서 확인 후 사용자 허락을 받아 코드 작업을 시작한다.
