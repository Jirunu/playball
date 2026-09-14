# S15P21A503-479 결과 — 논스 매니저 겹침을 전송 직렬화로 해소

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-479](https://ssafy.atlassian.net/browse/S15P21A503-479) |
| 제목 | [BE] 릴레이어 NonceManager 의 논스 겹침 해소 |
| 브랜치 | `feature/S15P21A503-479-relayer-nonce-overlap` (base `develop` = `dc0704e`) |
| 계획서 | [S15P21A503-479-relayer-nonce-overlap.md](../../plan/backend/S15P21A503-479-relayer-nonce-overlap.md) |
| 해소 | `CHN-07` (감사 §6-1) · 영향 `RLY-15` |

**한 줄 결과** — 릴레이어·관리자 두 어댑터에서 논스를 소비하는 작업을 한 줄로 세웠다. 고치기 전에는 동시 호출 두 건이 **겹쳐서** 실행됐다(동시 실행 수 2).

---

## 0. 개념

| 말 | 뜻 |
|---|---|
| **계정 논스** | 한 지갑이 보낸 트랜잭션의 순번. 체인이 **순서대로만** 처리한다 |
| **`NonceManager`** | ethers 가 로컬에서 그 순번을 세어 주는 래퍼. 브로드캐스트 전에 미리 배정한다 |
| **`reset()`** | 그 로컬 카운터를 지우고 체인에 다시 묻게 만든다 |
| **직렬화** | 동시에 들어온 작업을 한 줄로 세워 하나씩 실행하는 것 |

---

## 1. 무엇이 문제였나

### 1-1. 하나의 `NonceManager` 를 여러 경로가 나눠 썼다

두 어댑터 모두 Nest 기본 스코프(싱글턴)이고 안에 `NonceManager` 가 하나다.

| 어댑터 | 호출자 | 성격 |
|---|---|---|
| 릴레이어 | `relayer.service.ts` 배치 워커 | 3초 폴링 |
| | `claims.service.ts` 수령 | **HTTP 요청 경로** |
| | `withdrawals.service.ts` 인출 | **HTTP 요청 경로** |
| 관리자 | `betting-events.service.ts` | **HTTP 요청 경로** (이벤트 생성·정산·취소) |
| | `event-creation.worker.ts` | 자체 스케줄러 |
| | `charge-mint.worker.ts` | 자체 스케줄러 |
| | `charge-recovery.service.ts` | 자체 스케줄러 |

HTTP 요청 경로가 섞여 있다 — **동시 실행이 예외가 아니라 정상이다.**

### 1-2. `reset()` 이 남의 예약까지 지운다

ethers 소스를 직접 읽었다 (`signer-noncemanager.js`).

```js
reset() { this.#delta = 0; this.#noncePromise = null; }
```

**전역 상태 둘을 통째로 지운다.** 누가 예약해 뒀는지 보지 않는다. 그리고 `send()` 는 **어떤 실패에서든** 이것을 부른다.

```text
A(수령)  delta 0 → 1 예약, in-flight
B(인출)  delta 1 → 2 예약, in-flight
A 실패   reset() → delta = 0, noncePromise = null
C(배치)  체인의 pending 논스를 새로 읽는다
         ⚠️ B 는 아직 브로드캐스트 전이라 그 값에 반영돼 있지 않다
         → C 와 B 가 같은 논스를 받는다
```

`reset()` 자체는 옳은 판단이었고 근거가 함수 주석에 길게 적혀 있다 — 없으면 가스 추정 실패가 카운터만 올려 두어 **그 뒤 모든 전송이 대기열에 갇힌다.** 수령은 `AlreadyClaimed`·`NothingToClaim` 되돌림이 정상 결과라 실패가 흔하다.

**문제는 그 판단이 단일 호출을 전제한다는 것이었다.**

---

## 2. 구조

```
be/src/clients/chain/adapters/
├── rpc-relayer-tx.adapter.ts        ← chain 필드 + send/sendNow 분리
├── rpc-relayer-tx.adapter.spec.ts   ← 직렬화 3건
├── rpc-admin-tx.adapter.ts          ← chain 필드 + enqueue() · signMint/send 두 경로
└── rpc-admin-tx.adapter.spec.ts     ← 직렬화 3건
```

**어느 호출자도 바뀌지 않았다.** 직렬화는 계정을 소유한 어댑터의 책임이라 그 안에서 끝난다.

### 2-1. 🔴 관리자 어댑터를 포함한 이유 — 감사 서술이 낡았다

감사가 이렇게 적었다.

> 관리자 어댑터도 같은 구조지만 **소비자가 워커 하나뿐**(`charge-mint.worker` 는 순차 루프)이라 노출이 작다.

**오늘은 넷이고 그중 하나는 HTTP 요청 경로다** (`admin-betting-events.controller.ts:95` → `betting-events.service.ts:238`). 관리자가 이벤트를 만드는 순간과 세 스케줄러의 틱이 겹칠 수 있다 — 노출이 작다는 근거가 사라졌다.

### 2-2. 관리자 쪽은 논스를 소비하는 경로가 **둘**이다

| 경로 | 무엇을 하나 |
|---|---|
| `signMint` | 서명 시 논스를 **예약**한다 (`increment`) |
| `send` | 전송한다 |
| ~~`broadcast`~~ | 이미 서명된 바이트를 보내기만 한다 — 줄에 서지 않는다 |

그래서 릴레이어의 `send`/`sendNow` 분리 대신 **공용 `enqueue<T>()`** 를 두고 두 경로가 같은 큐를 쓰게 했다.

---

## 3. 코드

```ts
private chain: Promise<unknown> = Promise.resolve();

private send(call): Promise<SentTx> {
  const next = this.chain.then(() => this.sendNow(call));

  // 🔴 체인은 언제나 resolve 로 이어 둔다.
  this.chain = next.catch(() => undefined);

  return next;
}
```

`reset()` 은 `sendNow` 안에 **그대로 남겼다.** 그것이 푸는 문제는 여전히 실재하고, 직렬화가 그것을 안전하게 만든다 — 리셋하는 시점에 **in-flight 인 다른 작업이 없기 때문**이다.

### 3-1. 🔴 계획서의 설계를 하나 걷어냈다 — 변이가 잡아냈다

계획서(와 감사)의 처방은 이랬다.

```ts
const next = this.chain.then(run, run);   // 이행·거부 양쪽에 같은 작업
this.chain = next.catch(() => undefined);
```

거부 핸들러를 둔 이유는 *"앞 건이 실패하면 뒤 건이 건너뛰어진다"* 였다. **그런데 변이를 넣어 보니 그 핸들러를 지워도 54건이 전부 통과했다.**

이유는 명확하다 — 바로 아랫줄의 `.catch()` 가 **체인을 절대 reject 되지 않게** 만든다. 그러니 거부 핸들러는 **도달할 수 없는 코드**다.

두 장치가 서로를 가려서 **각각은 검증할 수 없었다** (변이 B: `.catch()` 를 지워도 통과 — 거부 핸들러가 대신 받는다).

→ **`.catch()` 하나만 남겼다.** 그러자 그것을 지우는 변이가 정확히 2건을 잡는다(§4-3). `CLAUDE.md` 2-2 의 *"일어날 수 없는 상황에 예외 처리를 넣지 않는다"* 에도 맞는다.

남은 한 줄이 두 가지를 함께 한다.

1. **앞 건의 실패가 뒤 건을 막지 않는다** — 체인이 reject 로 남으면 다음 `then` 의 이행 핸들러가 실행되지 않아 그 뒤 모든 전송이 조용히 건너뛰어진다
2. **unhandled rejection 이 나지 않는다** — 실패 뒤에 다음 전송이 오지 않으면 `next` 의 거부를 아무도 받지 않는다

---

## 4. 검증 결과

### 4-1. 재현

직렬화 **전에** 테스트를 넣었다.

```
● 🔴 동시에 부른 두 건이 겹쳐서 실행되지 않는다
    Expected: 1
    Received: 2
● 순서가 호출 순서와 같다
    - Expected  - 1
    + Received  + 1
```

**동시 실행 수가 2 였고 순서도 뒤집혔다** — 느린 첫 건이 나중에 끝났다.

### 4-2. 적용 후

| 단정 | 결과 |
|---|---|
| 동시 실행 수 최대 1 | ✅ |
| 앞 건이 실패해도 뒤 건 실행 | ✅ |
| 완료 순서 = 호출 순서 | ✅ |

관리자 쪽은 `enqueue` 를 직접 불러 **`signMint` 와 `send` 가 같은 큐를 쓰는지**를 본다.

### 4-3. 변이 실측

| # | 변이 | 결과 |
|---|---|---|
| A | `then(run, run)` → `then(run)` (거부 핸들러 제거) | 🔴 **0 failed** — 도달 불가 코드였다 |
| B | `this.chain = next.catch(…)` → `this.chain = next` | 🔴 **0 failed** — A 의 핸들러가 가렸다 |
| **최종** | 장치를 `.catch()` 하나로 줄인 뒤 그것을 제거 | ✅ **2 failed** (어댑터당 1건) |

> **A·B 가 둘 다 0 이라는 것이 이 작업에서 가장 값진 관측이다.** 방어를 두 겹으로 두면 서로를 가려 **어느 쪽도 검증되지 않는다.** 감사의 처방을 그대로 옮겼다면 *"테스트가 통과하니 맞다"* 로 넘어갔을 것이고, 나중에 누가 둘 중 하나를 지워도 아무 일도 일어나지 않았을 것이다.

### 4-4. 전체 스위트

```
shared            58 passed / 58
be 단위         1220 passed / 1220   (+6: 두 어댑터 3건씩)
e2e · 통합       797 passed · 29 skipped · 6 todo / 832
```

### 4-5. 정적 검사

```
pnpm lint       0
pnpm typecheck  0
pnpm depcruise  0   (333 modules, 1384 dependencies)
```

---

## 5. 아직 안 끝난 것 · 남은 위험

### 🟡 응답 시간을 내주었다

수령·인출은 HTTP 요청인데 이제 앞 건의 브로드캐스트를 기다린다. 계정이 하나뿐이라 논스는 어차피 직렬이고 배치 주기가 3초(`RELAYER_POLL_MS`)라 병목은 아니지만, **동시 수령이 몰리면 줄을 선다.** 브로드캐스트 한 건이 오래 걸리면 그만큼 뒤가 밀린다.

**측정하지 않았다.** 부하 시험을 한 적이 없다.

### 🟡 직렬화는 **프로세스 안**에서만 성립한다

인스턴스를 두 개 이상 띄우면 각자의 `chain` 과 `NonceManager` 를 갖게 되어 같은 계정의 논스를 다시 다툰다. 지금은 단일 인스턴스 전제이고, 스케일 아웃 시에는 **논스 배정 자체를 밖으로 빼야 한다**(DB 시퀀스나 전용 서명 서비스).

`admin-tx.port.ts:135` 가 이미 *"포트를 새로 만들면 `NonceManager` 가 인스턴스 둘이 된다"* 를 경고하고 있다 — 같은 성질의 더 큰 버전이다.

### 🔵 `broadcast` 는 줄에 서지 않는다

이미 서명된 바이트를 보내기만 하므로 논스를 소비하지 않는다. 다만 **재브로드캐스트가 전송과 겹칠 수는 있다** — 같은 논스를 두 번 보내는 것이 아니라 서로 다른 논스라 문제가 없다고 판단했다. 실측하지는 않았다.

### 🔵 실제 경합은 재현하지 않았다

감사도 *"실제 경합 재현은 미실행(추정)"* 이라 적었다. 이번에도 **직렬화라는 성질**을 단위로 잠갔을 뿐, 실 체인에서 논스 충돌이 사라지는 것을 관측하지는 않았다. 그것을 보려면 Amoy 인수 테스트(369·371) 자리가 맞다.
