# [S15P21A503-443] isNonceUsed 에 blockTag 를 추가해 멤풀 조회 — 결과 문서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-443](https://ssafy.atlassian.net/browse/S15P21A503-443) — `[BE] isNonceUsed 에 blockTag 를 추가해 멤풀 조회` |
| **브랜치** | `feature/S15P21A503-443-nonce-blocktag` (기준 `e2f6f38`) |
| **계획서** | [`docs/plan/backend/S15P21A503-443-nonce-blocktag.md`](../../plan/backend/S15P21A503-443-nonce-blocktag.md) |
| **담당** | 이예준 · SP 2 · 우선순위 High |
| **에픽** | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| **해소** | `CHN-04` · `WD-03` (🔴, 근본 원인 B) |

> **한 줄 결과** — 논스 조회에 **시점**을 인자로 강제하고, 인출 복구가 `'pending'` 으로 묻게 했다.
> 멤풀에 떠 있는 소각을 *"안 갔다"* 로 읽고 차감을 되돌리던 경로가 닫혔다.
> **프로덕션 변경은 4파일 · 실질 로직은 두 줄이다.**

---

## §0 무엇이 문제였나

```ts
// 예전
return market.isNonceUsed(account, BigInt(nonce));   // ← blockTag 없음 = 노드 기본값 latest
```

`latest` 는 **채굴된 것만** 본다. 브로드캐스트돼 멤풀에 떠 있는 소각은 안 보인다.

그 답을 믿는 곳이 하나 있었다.

```ts
// withdrawals.service.ts — recoverStrandedWithdrawals
if (used) { pendingOnChain += 1; continue; }
await this.restore(row.id, row.amount, '전송되지 않아 인출을 취소했습니다.');   // ← 차감 복원
```

**`false` 를 받으면 차감을 되돌린다.** 그 트랜잭션이 뒤늦게 착지하면 포인트는 소각됐는데
원장은 복원돼 있다 — 감사 `WD-03` 이다.

---

## §1 구조 — 무엇이 어디에 바뀌었나

```
be/src/clients/chain/
├── chain.port.ts                     [MOD] NonceBlockTag 타입 · 시그니처 · JSDoc
├── adapters/rpc-chain.adapter.ts     [MOD] eth_call 에 blockTag 전달
├── adapters/mock-chain.adapter.ts    [MOD] 선언하지 않는 이유를 주석으로 (§2-3)
└── adapters/rpc-chain.adapter.spec.ts[MOD] 전달 여부 단정 1건
be/src/modules/point-transactions/
├── withdrawals.service.ts            [MOD] 'pending' 전달 — 실질 한 줄
└── withdrawals.service.spec.ts       [MOD] FakeChain 에 멤풀 개념 + 단정 2건
be/test/
└── rpc-withdrawal.integration-spec.ts[MOD] 'latest' 명시 + 비어 있는 자리 기록
```

**동작을 바꾸는 코드는 두 줄이다** — 어댑터가 `{ blockTag }` 를 넘기는 줄, 복구가 `'pending'` 을 넘기는 줄.

---

## §2 코드 — 무엇을 왜 그렇게 썼나

### 2-1. 기본값을 두지 않는다 — 같은 파일에 선례가 있었다

```ts
export type NonceBlockTag = 'latest' | 'pending';

isNonceUsed(
  marketAddress: string,
  account: string,
  nonce: string,
  blockTag: NonceBlockTag,
): Promise<boolean>;
```

`chain.port.ts` 의 `previewOdds` 가 이미 같은 결정을 하고 그 이유를 적어 두었다.

> ## `blockTag` 를 기본값 없이 받는 이유
> … 기본값을 두면 **호출자가 빠뜨려도 아무 신호가 없으므로** 인자로 강제한다.

**그게 정확히 지금 상태였다.** 이 티켓은 새 규칙을 만든 것이 아니라 같은 포트 안의 규칙을
`isNonceUsed` 에도 적용했다.

### 2-2. 블록 번호를 열어 두지 않았다

`blockTag` 에는 블록 번호도 넣을 수 있지만 `'latest' | 'pending'` 으로 좁혔다.
**이 조회에 의미 있는 시점은 둘뿐**이고, 열어 두면 호출자가 임의 블록을 넣어 판정이 흔들린다.
필요해지면 그때 넓힌다.

### 2-3. 🔴 Mock 은 인자를 **선언조차 하지 않는다**

계획서는 `_blockTag?: NonceBlockTag` 로 받아 무시하자고 했는데, 구현하며 바꿨다.

```ts
isNonceUsed(
  _marketAddress: string,
  account: string,
  nonce: string,
): Promise<boolean> {
```

**mock 에는 멤풀이 없다.** `latest` 와 `pending` 을 흉내 내면 *없는 개념을 있는 척* 하게 되고,
그 위에서 통과한 테스트가 실제 노드의 거동을 보증하지 못한다.
**받아 놓고 무시하는 것보다 선언하지 않는 편이 그 사실을 더 분명히 말한다.**

구조적 타이핑이 인자가 적은 구현을 허용하므로 포트를 만족시키는 데 문제가 없다.
(부수적으로 `no-unused-vars` 도 사라졌다 — `_blockTag` 가 **마지막** 인자라 lint 가 잡았다.
`_marketAddress` 는 뒤에 쓰이는 인자가 있어 안 잡힌다.)

시점에 따라 답이 갈리는 시나리오는 **스펙의 스텁**이 만든다 — §3-2.

### 2-4. 복구가 `'pending'` 을 넘긴다

```ts
const used = await this.chain.isNonceUsed(
  this.marketAddress,
  row.user.walletAddress,
  row.nonce,
  'pending',
);
```

**방향이 비대칭이라 이쪽이 맞다.**

| 오판 | 결과 |
|---|---|
| 안 간 것을 "갔다" 로 → 복구 안 함 | 줄이 `REQUESTED` 로 더 남는다. **다음 틱에 다시 본다** |
| 간 것을 "안 갔다" 로 → 복구함 | **차감이 복원되고 뒤늦게 소각이 착지한다.** 되돌릴 수 없다 |

`pending` 은 `true` 쪽으로 기운다 — 되돌릴 수 있는 실패 쪽이다. 442·477 과 같은 원칙이다.

---

## §3 검증 결과

계획서 §5 의 7단계를 실행했다.

| # | 단계 | 결과 |
|---|---|---|
| **1** | 포트 계약 | ✅ 인자를 빼면 `TS2554` — 기본값 없음이 강제된다 (§3-1) |
| **2** | 복구가 `pending` 으로 묻는가 | ✅ `chain.lastBlockTag === 'pending'` |
| **3** | 🔴 멤풀 tx 시나리오 | ✅ `restored: 0`, `pendingOnChain: 1` — **되돌리지 않는다** |
| **4** | 안 나간 시나리오 | ✅ 기존 동작 유지 |
| **5** | 어댑터가 값을 넘기는가 | ✅ `eth_call` 인자에 `blockTag: 'pending'` |
| **6** | 회귀 `pnpm test` | ✅ shared **51** · be 단위 **936**(+22) · e2e **706** |
| **7** | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` | ✅ 0 · 0 · violations 0 (274 modules / 1,140 deps) |

### 3-1. 호출부가 정확히 둘만 깨졌다

시그니처를 바꾸고 typecheck 를 돌렸더니:

```
test/rpc-withdrawal.integration-spec.ts(351,26): error TS2554: Expected 4 arguments, but got 3.
test/rpc-withdrawal.integration-spec.ts(361,26): error TS2554: Expected 4 arguments, but got 3.
```

**계획서 §4-4 가 예측한 그대로다.** 스텁 대부분이 `isNonceUsed(): Promise<boolean>` 로
인자를 선언하지 않아(TypeScript 가 인자 적은 함수를 허용한다) 안 깨졌다.

그 두 곳은 채굴 전후를 가르는 스펙이라 **`'latest'` 를 명시**했다 — 멤풀이 섞이면 경계가 흐려진다.

### 3-2. 🔴 변이 실측 — 두 지점 모두 확인

| 되돌린 것 | 결과 |
|---|---|
| 복구의 `'pending'` → `'latest'` | ✅ **2 failed / 26 passed** — 멤풀 시나리오와 전달 단정만 |
| 어댑터가 항상 `'latest'` 를 넘기게 | ✅ **1 failed / 38 passed** — 전달 단정만 |

둘 다 원복 후 통과를 확인했다. **의도한 것만 정확히 깨졌다.**

### 3-3. 멤풀 개념은 스텁이 만든다

`FakeChain` 에 `markPendingOnly` 를 넣었다 — 브로드캐스트됐지만 채굴되지 않은 상태다.

```ts
isNonceUsed(_market, account, nonce, blockTag) {
  this.lastBlockTag = blockTag;
  const key = `${account.toLowerCase()}:${nonce}`;
  if (this.used.has(key)) return Promise.resolve(true);
  return Promise.resolve(blockTag === 'pending' && this.pendingOnly.has(key));
}
```

`pending` 이면 `true`, `latest` 면 `false` — **`latest` 였다면 복구했을 상황에서
복구하지 않는 것**이 이 티켓의 결과다.

---

## §4 아직 안 끝난 것 / 남은 위험

### 4-1. 🔴 `pending` 은 확정이 아니다 — 창이 좁아질 뿐이다

`.env.example:221-224` 가 같은 함정을 이미 기록해 두었다.

> ⚠️ 공개 RPC 는 노드 여러 대로 로드밸런싱된다. 방금 보낸 트랜잭션을 바로 조회하면
> **그 트랜잭션을 못 본 노드에 걸려** `null` 이 올 수 있다. 그걸 "안 나갔다" 로 판정하면
> 이중 지급이 난다(S15P21A503-336 결과 문서 §4번).

`eth_call` 의 `blockTag: 'pending'` 도 같다.

| | `latest` (예전) | `pending` (지금) |
|---|---|---|
| 멤풀 tx 를 본다 | ❌ 절대 못 본다 | ⚠️ **그 노드가 봤다면** |
| 오판 확률 | 높다 | 낮다 |

**어느 쪽도 0 이 아니다.** 남은 창은 인덱서가 닫는다 — 소각 로그가 오면 그 줄은 어차피
`COMPLETED` 로 간다. 이 티켓은 *"복구 루틴이 성급하게 되돌리는 것"* 을 줄이는 데까지다.

### 4-2. 확정 조건을 "연속 두 틱" 으로 올리지 않았다 (계획서 Q1)

감사가 *"인출 도메인의 판단"* 으로 남긴 항목이다. **하지 않기로 했다.**

- 직전 틱 결과를 들고 있어야 하는데, 컬럼을 늘리거나 프로세스 메모리에 둬야 한다.
  후자는 **재기동에 사라져 결국 지금과 같아진다.**
- `pending` 만으로 창이 충분히 좁아지고, 남은 창은 인덱서가 닫는다.

> ⚠️ **Amoy 로드밸런싱이 실제로 얼마나 심한지 측정한 적이 없다.**
> 시연에서 오판이 관측되면 이 판단을 다시 봐야 한다.

### 4-3. 실체인에서 두 시점의 차이를 확인하지 못했다

`rpc-withdrawal.integration-spec.ts` 에 *"멤풀에 있는 소각을 `pending` 은 보고 `latest` 는 못 본다"*
를 넣으려 했으나 **넣지 않았다.**

- 자동 채굴을 전역으로 끄는(`evm_setAutomine`) 조작이 필요해 **같은 파일의 다른 스펙에 영향**을 준다
- 그 파일은 `CHAIN_E2E` 없이는 스킵된다(감사 `TST-06`). 로컬 체인에 컨트랙트가 없어
  ([442](https://ssafy.atlassian.net/browse/S15P21A503-442) 에서 확인) **작성자가 돌려 볼 수 없다**

돌려 보지 못하는 테스트를 넣는 것보다 **비어 있다는 사실을 적는 편이 낫다**고 판단해,
그 자리에 이유를 주석으로 남겼다.

지금 보증하는 것은 스텁 수준의 *"복구가 `pending` 을 넘긴다"* 와 *"어댑터가 그것을 `eth_call` 에
싣는다"* 까지다. **실제 노드에서 두 시점의 답이 갈리는지는 미검증이다.**

### 4-4. 이 티켓은 수단이다

`blockTag` 를 쓸 수 있게 만들었을 뿐, **쓰는 곳은 아직 인출 복구 하나**다.

```
443 (이 티켓)  멤풀을 볼 수 있게 만든다
451            만료 판정에 넣는다 — RLY-17 의 10초 창을 닫는다
450            보류 배치 회수에 넣는다 — 477 이 만든 "묶인 채 남음" 을 걷어 간다
```

두 후속 모두 이 수단에 기댄다.

### 4-5. 이 티켓에서 하지 않은 것

- 만료 판정에 멤풀 조회 → [451](https://ssafy.atlassian.net/browse/S15P21A503-451)
- 보류 배치 회수 → [450](https://ssafy.atlassian.net/browse/S15P21A503-450)
- 연속 두 틱 확정 규칙 — §4-2
- `balanceOf` 등 다른 조회에 `blockTag` 추가 — 대사용이라 `latest` 가 맞다
- `WITHDRAW_RECOVER_AFTER_MINUTES` 조정 — 별개 판단이다
