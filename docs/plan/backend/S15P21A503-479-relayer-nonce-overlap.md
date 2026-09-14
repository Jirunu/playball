# S15P21A503-479 계획 — 논스 매니저 겹침을 전송 직렬화로 해소

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-479](https://ssafy.atlassian.net/browse/S15P21A503-479) |
| 제목 | [BE] 릴레이어 NonceManager 의 논스 겹침 해소 |
| 브랜치 | `feature/S15P21A503-479-relayer-nonce-overlap` (base `develop` = `dc0704e`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 3 · Medium |
| 해소 | `CHN-07` (감사 §6-1) · 영향 `RLY-15` |

**완료 기준 (티켓 원문)**
> 동시 전송 중 한 건이 실패해도 다른 건의 논스가 흔들리지 않는다. 실패 주입으로 동시 2건을 보내 논스가 겹치지 않는지 확인한다.

---

## 1. 무엇이 문제인가

### 1-1. 하나의 `NonceManager` 를 세 경로가 나눠 쓴다

`RpcRelayerTxAdapter` 는 Nest 기본 스코프(싱글턴)이고 그 안에 `NonceManager` 가 하나다. 그것을 부르는 곳이 셋이다.

| 호출자 | 성격 |
|---|---|
| `relayer.service.ts:1150` 배치 워커 | 3초 주기 폴링 |
| `claims.service.ts:220` 수령 | **HTTP 요청 경로** |
| `withdrawals.service.ts:263` 인출 | **HTTP 요청 경로** |

뒤 둘은 사용자가 버튼을 누르는 순간 도는 코드다. **동시 실행이 예외가 아니라 정상이다.**

### 1-2. ethers `NonceManager` 의 실제 구현

설치된 소스를 직접 읽었다 (`signer-noncemanager.js`).

```js
#noncePromise; #delta;
async getNonce(blockTag) {
  if (blockTag === "pending") {
    if (this.#noncePromise == null) this.#noncePromise = super.getNonce("pending");
    const delta = this.#delta;
    return (await this.#noncePromise) + delta;
  }
  return super.getNonce(blockTag);
}
increment() { this.#delta++; }
reset()     { this.#delta = 0; this.#noncePromise = null; }
```

**`reset()` 은 전역 상태 둘을 동시에 지운다.** 누가 예약해 둔 `delta` 든 상관하지 않는다.

### 1-3. 그런데 `send()` 는 **어떤 실패에서든** `reset()` 을 부른다

```ts
private async send(call) {
  try { const tx = await call(); return { … }; }
  catch (error) { this.signer.reset(); throw mapEthersError(error); }
}
```

이 `reset()` 자체는 옳은 판단이었고 그 근거가 함수 주석에 길게 적혀 있다 — 없으면 가스 추정 실패가 카운터만 올려 놓고 **그 뒤 모든 전송이 대기열에 갇힌다.** 수령은 `AlreadyClaimed`·`NothingToClaim` 되돌림이 정상 결과라 실패가 흔하다.

**문제는 그 판단이 단일 호출을 전제한다는 것이다.**

```text
A(수령)   delta 0 → 1 예약, in-flight
B(인출)   delta 1 → 2 예약, in-flight
A 실패    reset()  →  delta = 0, noncePromise = null
C(배치)   체인의 pending 논스를 새로 읽는다
          ⚠️ B 는 아직 브로드캐스트 전이라 그 값에 반영돼 있지 않다
          → C 와 B 가 같은 논스를 받는다
```

결과는 둘 중 하나다 — 하나가 다른 하나를 밀어내거나(`replacement transaction underpriced`), `NONCE_CONFLICT` 로 떨어진다.

---

## 2. 조사한 것 — 함정과 대응

### 2-1. 🔴 감사 서술이 낡았다 — 관리자 어댑터도 이제 노출돼 있다

감사가 이렇게 적었다.

> 관리자 어댑터도 같은 구조지만 **소비자가 워커 하나뿐**(`charge-mint.worker` 는 순차 루프)이라 노출이 작다.

**오늘은 넷이다.**

| 호출자 | 성격 |
|---|---|
| `betting-events.service.ts:238,514,541` | 🔴 **HTTP 요청 경로** (`admin-betting-events.controller.ts:95` → `createEvent`) |
| `event-creation.worker.ts:101` | 자체 스케줄러 |
| `charge-mint.worker.ts:131` | 자체 스케줄러 |
| `charge-recovery.service.ts:98` | 자체 스케줄러 |

관리자가 이벤트를 만드는 순간과 세 스케줄러의 틱이 겹칠 수 있다. **노출이 작다는 근거가 사라졌다.** → 따라서 관리자 어댑터도 이번 티켓에서 함께 고친다 (6장 Q1 확정).

### 2-2. 관리자 어댑터는 `reset()` 지점이 **둘**이다

`send()`(`:402`) 하나가 아니라, 서명 후 원본 바이트를 돌려주는 경로(`:292`)에도 있다. 릴레이어(`:237` 하나)보다 손댈 곳이 많다. 두 경로 모두 단일 직렬화 큐에 태워야 한다.

### 2-3. 직렬화의 대가 — 처리량

감사의 처방은 어댑터 안에서 전송을 한 줄로 세우는 것이다. 릴레이어 계정이 하나뿐이라 **논스는 어차피 직렬**이고, 병렬로 보내 봐야 이득이 없다.

대가는 응답 시간이다. 수령·인출은 HTTP 요청이라 앞 건이 브로드캐스트를 마칠 때까지 기다린다. 배치 주기가 3초(`RELAYER_POLL_MS`)이므로 병목은 아니지만, **동시 수령이 몰리면 줄을 선다** — 결과 문서에 남긴다.

### 2-4. 🔴 앞 건의 실패가 뒤 건을 막으면 안 된다

체인을 `then(f)` 하나로 이으면 앞 건이 reject 될 때 뒤 건이 통째로 건너뛰어진다. 성공·실패 **양쪽 핸들러**에 같은 함수를 걸어야 한다.

```ts
const next = this.chain.then(() => this.sendNow(call), () => this.sendNow(call));
this.chain = next.catch(() => undefined);   // 체인 자체는 항상 resolve 로 이어 둔다
```

`this.chain` 에 `next` 를 그대로 넣으면 unhandled rejection 이 나고 다음 건이 또 그 실패를 본다.

### 2-5. 테스트를 어떻게 짜나 — 실 체인 없이

기존 `rpc-relayer-tx.adapter.spec.ts` 는 `mapEthersError` 만 본다. 어댑터 인스턴스를 만들려면 `JsonRpcProvider` 가 생기지만 **생성자는 네트워크를 치지 않는다**(`staticNetwork: true`).

직렬화는 **어댑터 내부 속성**이라, 컨트랙트 호출을 가짜 함수로 주고 **호출 순서와 겹침만** 본다. 실 체인이 필요 없다.

- 두 건을 동시에 던지고, 첫 건이 **끝나기 전에** 둘째가 시작되지 않는지 (동시 실행 수 최대 1)
- 첫 건이 **실패해도** 둘째가 정상 실행되는지 (2-4)
- 실패가 뒤 건의 예외로 새지 않는지

---

## 3. 무엇을 할 것인가

### 3-1. `RpcRelayerTxAdapter` — 전송 직렬화

`be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts`

```ts
/**
 * 전송 직렬화 체인. 계정 논스는 하나뿐이라 브로드캐스트도 하나씩 나간다.
 * 앞 건의 실패가 뒤 건을 막지 않도록 이행·거부 양쪽에 같은 작업을 잇는다.
 */
private chain: Promise<unknown> = Promise.resolve();

private send(
  call: () => Promise<ContractTransactionResponse>,
): Promise<SentTx> {
  const run = () => this.sendNow(call);
  const next = this.chain.then(run, run);
  this.chain = next.catch(() => undefined);
  return next;
}

/** 기존 send 본문 그대로 — reset() 도 여기 안전하게 남는다. */
private async sendNow(
  call: () => Promise<ContractTransactionResponse>,
): Promise<SentTx> {
  try {
    const tx = await call();
    return { chainId: this.chainId, txHash: tx.hash, nonce: tx.nonce };
  } catch (error) {
    this.signer.reset();
    throw mapEthersError(error);
  }
}
```

`reset()` 을 **없애지 않는다.** 그것이 푸는 문제(가스 추정 실패 후 카운터 유실)는 여전히 실재하고, 직렬화가 그것을 안전하게 만든다 — 리셋 시점에 in-flight 인 다른 전송이 없기 때문이다.

### 3-2. `RpcAdminTxAdapter` — 전송 및 서명 직렬화

`be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts`

관리자 어댑터는 서명(`signTransaction`)과 전송(`send`) 두 경로가 모두 `this.signer` 논스를 소비하므로 공용 직렬화 헬퍼 `enqueue` 를 둔다.

```ts
/** 전송 및 서명 직렬화 체인 */
private chain: Promise<unknown> = Promise.resolve();

private enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = this.chain.then(task, task);
  this.chain = next.catch(() => undefined);
  return next;
}

// 1. 서명 경로 (266줄~)
async signAndRecord(...): Promise<SignedAdminTx> {
  return this.enqueue(() => this.signAndRecordNow(...));
}

// 2. 전송 경로 (395줄~)
private send(call: () => Promise<ContractTransactionResponse>): Promise<SentTx> {
  return this.enqueue(() => this.sendNow(call));
}
```

### 3-3. 단위 테스트 추가 — 직렬화 및 실패 격리 검증

`be/src/clients/chain/adapters/rpc-relayer-tx.adapter.spec.ts` 및 `rpc-admin-tx.adapter.spec.ts`

```ts
describe('전송 직렬화 (S15P21A503-479)', () => {
  it('동시 호출된 두 건이 겹치지 않고 순차적으로 실행된다', async () => {
    let inFlight = 0;
    let maxConcurrent = 0;

    const mockCall = async (delayMs: number) => {
      inFlight++;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      await new Promise((r) => setTimeout(r, delayMs));
      inFlight--;
      return { hash: '0x123', nonce: 1 } as any;
    };

    const p1 = (adapter as any).send(() => mockCall(25));
    const p2 = (adapter as any).send(() => mockCall(10));

    await Promise.all([p1, p2]);
    expect(maxConcurrent).toBe(1);
  });

  it('앞선 호출이 실패해도 뒤의 호출이 정상 실행되고 에러가 전파되지 않는다', async () => {
    const p1 = (adapter as any).send(async () => {
      throw new Error('가스 추정 실패');
    });
    const p2 = (adapter as any).send(async () => {
      return { hash: '0x456', nonce: 2 } as any;
    });

    await expect(p1).rejects.toThrow();
    const res2 = await p2;
    expect(res2.txHash).toBe('0x456');
    expect(res2.nonce).toBe(2);
  });
});
```

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | **재현 (Red)** | 직렬화 적용 전에 3-3 의 동시성 테스트를 넣는다 → 두 건이 **동시에 돌아(`maxConcurrent = 2`) 실패**함을 확인 |
| 2 | **적용 (Green)** | 3-1, 3-2 직렬화 적용 후 단위 테스트 통과 (`maxConcurrent = 1`) |
| 3 | **변이 A** | 실패 핸들러(2-4)를 빼고 `then(run)` 하나만 적용 → 앞 건 실패 시 뒤 건이 실행되지 않고 중단되는지 확인 후 원복 |
| 4 | **변이 B** | `this.chain = next` (catch 없이 연결) → Unhandled Rejection 경고 발생 및 다음 건 오염 확인 후 원복 |
| 5 | **회귀 검증** | `pnpm --filter be test` 중 릴레이어 관련 통합·E2E (`relayer.integration-spec` · `rpc-claim` · `rpc-withdrawal`) 실행 |
| 6 | 전체 스위트 | `pnpm test` (전체 유닛 및 통합 스위트 무회귀 확인) |
| 7 | 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` **각 1회** 실행 |

---

## 5. 하지 않을 것

- **`reset()` 을 없애지 않는다** (3-1 근거: 가스 추정 실패 후 펜딩 카운터 유실을 막는 필수 안전장치).
- **`NonceManager` 를 직접 구현하거나 교체하지 않는다.** 문제는 ethers 가 아니라 동일 계정에 대한 **동시 병렬 호출**이다.
- **어댑터를 요청 스코프로 바꾸지 않는다.** 인스턴스가 둘이 되면 같은 계정의 논스를 다투게 되어 정확히 반대 방향이다 — `admin-tx.port.ts:135` 가 이미 경고하고 있다.
- **호출자(수령·인출·배치) 쪽을 고치지 않는다.** 직렬화는 계정을 소유한 어댑터의 책임이다.
- **`RELAYER_POLL_MS` 등 워커 주기를 조정하지 않는다.**
- **`getTransactionReceipt` 등 읽기 전용 조회를 직렬화 큐에 묶지 않는다.**

---

## 6. 열린 질문 및 확정 사항

### Q1. 관리자 어댑터도 같이 고칠까
- **결정: 안 A (이 티켓에서 함께 고친다) 확정.**
- **근거**: 2-1 에서 확인했듯 관리자 어댑터 역시 HTTP(이벤트 생성)와 3개 워커가 경합하는 실재 결함 상태임. 동일 레이어의 동일한 패턴이며, 완료 기준의 성질("동시 전송 중 한 건이 실패해도 논스가 흔들리지 않음")에 정확히 부합함.

### Q2. 직렬화 범위를 `send()` 로 한정할까, 영수증 조회까지 포함할까
- **결정: 전송 및 서명만 직렬화.**
- **근거**: 영수증 조회(`getTransactionReceipt`)는 논스를 쓰지 않는 읽기 전용 RPC 호출이므로 줄을 세울 이유가 없으며, 큐에 넣을 경우 불필요한 레이턴시가 발생함.

---

## 7. 변경 대상 파일

| 구분 | 파일 경로 | 역할 |
|---|---|---|
| `MODIFY` | [`be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts) | `chain` 직렬화 큐 도입, `sendNow` 분리 |
| `MODIFY` | [`be/src/clients/chain/adapters/rpc-relayer-tx.adapter.spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/clients/chain/adapters/rpc-relayer-tx.adapter.spec.ts) | 전송 직렬화 및 실패 격리 단위 테스트 추가 |
| `MODIFY` | [`be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts) | `enqueue` 직렬화 큐 도입 (서명 + 전송 경로 통합 직렬화) |
| `MODIFY` | [`be/src/clients/chain/adapters/rpc-admin-tx.adapter.spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/clients/chain/adapters/rpc-admin-tx.adapter.spec.ts) | 관리자 어댑터 직렬화 단위 테스트 추가 |
| `NEW` | [`docs/result/backend/S15P21A503-479-relayer-nonce-overlap.md`](file:///c:/Users/SSAFY/ssafy/S15P21A503/docs/result/backend/S15P21A503-479-relayer-nonce-overlap.md) | 결과 문서 (구현 완료 후 작성) |

---

## 8. 커밋 계획

`codex-work-rule` 에 따라 구현 완료 및 검증 통과 후 사용자 허락을 받고 아래와 같이 커밋한다.

- **커밋 메시지**: `feat: [S15P21A503-479] 릴레이어 및 관리자 NonceManager 논스 겹침 직렬화 해소`
- **스테이징 파일 목록**:
  ```bash
  git add be/src/clients/chain/adapters/rpc-relayer-tx.adapter.ts
  git add be/src/clients/chain/adapters/rpc-relayer-tx.adapter.spec.ts
  git add be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts
  git add be/src/clients/chain/adapters/rpc-admin-tx.adapter.spec.ts
  git add docs/plan/backend/S15P21A503-479-relayer-nonce-overlap.md
  git add docs/result/backend/S15P21A503-479-relayer-nonce-overlap.md
  ```
