# [S15P21A503-452 · 454 · 459] 조용한 실패를 소리나게 만들기 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [452](https://ssafy.atlassian.net/browse/S15P21A503-452) `deployedChecks 의 거부 프로미스 영구 캐시 제거` (SP 1)<br>[454](https://ssafy.atlassian.net/browse/S15P21A503-454) `퍼블릭 체인의 INDEXER_START_BLOCK 오설정 부팅 차단` (SP 1)<br>[459](https://ssafy.atlassian.net/browse/S15P21A503-459) `5xx 로그에 오류 details 포함` (SP 1) |
| **브랜치** | `bugfix/S15P21A503-452-silent-failure-guards` (기준 `d2dd40e`) |
| **담당** | 이예준 · 합계 SP 3 |
| **에픽** | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| **출처** | [352](https://ssafy.atlassian.net/browse/S15P21A503-352) 전수 감사 — `CHN-05` · `IDX-02`/`CMN-04` · `CMN-02` |

> **왜 셋을 한 MR 로 묶었나** — 세 결함이 같은 성질이다. **전부 "실패했는데 아무 소리도 나지 않는" 종류**이고,
> 셋 다 한 파일에서 몇 줄씩이며 서로 의존하지 않는다. 합쳐도 리뷰가 한 화면이다.
> 커밋은 티켓별로 세 개로 나눈다 — 나중에 하나만 되돌릴 수 있어야 한다.

---

## §1. 왜 이 작업이 먼저인가

감사 🔴 30건 중 **"에러도 로그도 없이 멈춘다"** 형태가 여럿인데, 이 셋은 그중 **고치는 비용이 가장 싼** 것들이다.

| 티켓 | 지금 일어나는 일 | 고치는 규모 |
|---|---|---|
| **452** | `eth_getCode` **한 번** 실패 → 인덱서가 **영구 정지**. RPC 가 멀쩡해져도 안 돌아온다 | 3줄 |
| **454** | Amoy 로 바꾸며 한 줄 빠뜨림 → 인덱서가 **수십 시간 공회전**. 에러도 로그도 없다 | refine 1개 |
| **459** | 5xx 가 나도 **가스 고갈인지 RPC 다운인지 로그로 구분 불가** | 한 단어 |

합쳐서 3 SP 인데, 셋 다 **시연 당일에 처음 드러날** 종류다.

---

## §2. 현재 상태 — 코드에서 확인한 것

### 2-1. 452 — 거부된 프로미스가 Map 에 영구히 남는다

`be/src/clients/chain/adapters/rpc-chain.adapter.ts:202-229`

```ts
  /** 주소별 컨트랙트 배포 검증 프로미스 캐시 */
  private readonly deployedChecks = new Map<string, Promise<void>>();

  async getEvents(...) {
    for (const address of addresses) {
      const key = address.toLowerCase();
      let check = this.deployedChecks.get(key);
      if (check === undefined) {
        check = this.assertContractDeployed(address);   // ← 거부해도 그대로 저장된다
        this.deployedChecks.set(key, check);
      }
      await check;                                       // ← 이후 매 틱 같은 거부를 다시 받는다
    }
```

`assertContractDeployed`(`:192`)가 실패하는 경로는 **둘**이다.

| 경로 | 성질 |
|---|---|
| `provider.getCode()` 가 **throw** (RPC 다운·타임아웃·레이트리밋) | **일시적** — 지금은 영구가 된다 🔴 |
| 코드가 `'0x'` (진짜 미배포) | 영구적 — 캐시해도 무방 |

문제는 캐시가 **둘을 구분하지 않는다**는 것이다. 일시 장애 한 번이 영구 장애가 된다.

### 2-2. 454 — 오설정을 잡는 층이 없다

`be/src/common/config/env.schema.ts:61`

```ts
INDEXER_START_BLOCK: z.coerce.number().int().min(1).default(1),
```

필드 단위로는 `1` 이 완벽히 정상이다. **틀린 것은 조합**이다 — `CHAIN_ID` 가 퍼블릭 체인인데 시작 블록이 1.
그러면 인덱서가 블록 1부터 `INDEXER_BATCH_BLOCKS`(500)씩 훑는다. Amoy 기준 약 94,000틱이고, 그 전에 공개 RPC 가 차단한다.
**이벤트를 하나도 잡지 못하는데 에러도 로그도 나지 않는다.**

`.env.example:206` 이 Amoy 값 `47108374` 를 적어 두었지만 **주석 처리된 안내일 뿐**이다.

> 📌 반대 방향(큰 값을 둔 채 로컬 복귀)은 [368](https://ssafy.atlassian.net/browse/S15P21A503-368)이
> `indexer.service.ts` 에 경고 로그로 이미 막아 두었다. 이 티켓은 **그 반대쪽**을 막는다.

### 2-3. 459 — 4xx 는 details 를 남기는데 5xx 는 안 남긴다

`be/src/common/filters/all-exceptions.filter.ts:68-76`

```ts
    if (status >= 500) {
      this.logger.error(
        { requestId, status, code },              // ← details 없음
        exception instanceof Error ? exception.stack : undefined,
      );
    } else {
      this.logger.warn({ requestId, status, code, details });   // ← 4xx 는 있다
    }
```

그런데 **응답에는 실린다**(`:80`). 즉 사용자는 받는데 운영자는 로그에서 못 본다 — 방향이 거꾸로다.

---

## §3. 무엇을 할 것인가

### 3-1. `rpc-chain.adapter.ts` — 실패한 검증을 캐시에서 지운다 (452)

```diff
       let check = this.deployedChecks.get(key);
       if (check === undefined) {
-        check = this.assertContractDeployed(address);
+        // 🔴 거부는 캐시하지 않는다. getCode 가 한 번 실패했다고 영구 정지하면 안 된다.
+        check = this.assertContractDeployed(address).catch((cause: unknown) => {
+          this.deployedChecks.delete(key);
+          throw cause;
+        });
         this.deployedChecks.set(key, check);
       }
       await check;
```

**성공은 계속 캐시한다** — 매 틱 `eth_getCode` 를 부르지 않으려고 둔 캐시이고 그 목적은 그대로다.
`await check` 가 바로 뒤에 있으므로 unhandled rejection 은 생기지 않는다.

### 3-2. `env.schema.ts` — 퍼블릭 체인 + 시작 블록 1 조합을 막는다 (454)

로컬 체인 ID 허용목록을 두고, 그 밖이면 시작 블록을 요구한다.

```ts
export const LOCAL_CHAIN_IDS = new Set([31337, 1337]);   // hardhat · ganache

.refine(
  (e) =>
    e.CHAIN_ADAPTER !== 'rpc' ||
    LOCAL_CHAIN_IDS.has(e.CHAIN_ID) ||
    e.INDEXER_START_BLOCK > 1,
  {
    message:
      '퍼블릭 체인(CHAIN_ID: 31337/1337 외)에서는 INDEXER_START_BLOCK 을 1 로 둘 수 없습니다 ' +
      '— contracts/deployments/<chainId>.json 의 배포 블록(예: Amoy 47108374)으로 설정해야 합니다 ' +
      '(1 부터 훑으면 9만 틱 이상 공회전하다 공개 RPC 에 차단됩니다)',
  },
)
```

**`CHAIN_ADAPTER !== 'rpc'` 를 먼저 거르는 이유**: mock 어댑터는 체인을 읽지 않으므로 시작 블록이 무의미하다.
mock 으로 도는 테스트·로컬 조합을 깨지 않는다.

메시지에 **무엇을 넣어야 하는지**를 명확히 담는다 — `contracts/deployments/<chainId>.json` 의 `deploymentBlock` 중 앞선 값(Amoy 기준 `47108374`).

### 3-3. `all-exceptions.filter.ts` — 5xx 로그에 details 를 싣는다 (459)

```diff
       this.logger.error(
-        { requestId, status, code },
+        { requestId, status, code, details },
         exception instanceof Error ? exception.stack : undefined,
       );
```

### 3-4. 티켓별 커밋 분할 계획 (codex-work-rule 준수)

한 MR 로 묶되, 변경을 격리하고 필요 시 개별 revert 가 가능하도록 **티켓 단위 3개 커밋**으로 분할한다.

| 커밋 | 티켓 | 메시지 | 변경 파일 |
|---|---|---|---|
| **1** | [452](https://ssafy.atlassian.net/browse/S15P21A503-452) | `fix: [S15P21A503-452] deployedChecks 실패 시 캐시 삭제로 일시 오류 복구 보장` | `be/src/clients/chain/adapters/rpc-chain.adapter.ts`<br>`be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts` |
| **2** | [454](https://ssafy.atlassian.net/browse/S15P21A503-454) | `fix: [S15P21A503-454] 퍼블릭 체인의 INDEXER_START_BLOCK=1 오설정 부팅 차단` | `be/src/common/config/env.schema.ts`<br>`be/src/common/config/env.schema.spec.ts` |
| **3** | [459](https://ssafy.atlassian.net/browse/S15P21A503-459) | `fix: [S15P21A503-459] 5xx 서버 오류 로깅에 details 필드 추가` | `be/src/common/filters/all-exceptions.filter.ts`<br>`be/src/common/filters/all-exceptions.filter.spec.ts` (신규) |

---

## §4. 🔴 함정과 대응

### 4-1. 454 가 기존 픽스처를 깨뜨릴 수 있다

저장소 전체에서 `CHAIN_ID` 설정 지점을 훑었다.

| 위치 | CHAIN_ID | 판정 |
|---|---|---|
| `be/.env.test` | 31337 | ✅ 허용목록 |
| `be/.env.example` 로컬 | 31337 | ✅ |
| `be/.env.example` Amoy 절 | 80002 (+ `INDEXER_START_BLOCK=47108374`) | ✅ 둘 다 있음 |
| `env.schema.spec.ts` · `chain.module.spec.ts` · `admin-tx.module.spec.ts` · `relayer-tx.module.spec.ts` | 미지정 → 기본 31337 | ✅ |
| e2e·통합 스펙 (`claim` · `charge-mint` · `indexer-invariants` 등) | 31337 리터럴 | ✅ |

**퍼블릭 체인 ID 를 쓰는 픽스처가 하나도 없다.** 깨질 것이 없다.

### 4-2. 452 를 단위 테스트하려면 private provider 를 갈아야 한다

`RpcChainAdapter` 는 생성자에서 `new JsonRpcProvider(rpcUrl, ...)` 를 **내부적으로** 만든다(`:79`).
주입 지점이 없어 스텁을 넣을 수 없다.

두 가지 길이 있다.

|  | A. 스펙에서 private 필드를 교체 (권고) | B. 프로바이더를 주입 가능하게 리팩터 |
|---|---|---|
| 방법 | `(adapter as unknown as { provider: ... }).provider = stub` | 생성자에 프로바이더 팩토리 추가 |
| 비용 | 스펙 안에 캐스팅 1줄 + 이유 주석 | 프로덕션 코드 구조 변경, 호출부 수정 |
| 판단 | **1 SP 짜리 버그 수정에 구조를 바꾸지 않는다**(CLAUDE.md §2-2·§2-3) | 리팩터가 필요해지면 그때 별건으로 |

**A 를 택한다.** 캐스팅이 보기 좋지 않다는 것은 인정하고, **왜 그렇게 했는지**를 스펙에 적는다.

```ts
// rpc-chain.adapter.spec.ts 스니펫
const fakeProvider = {
  getCode: jest.fn(),
  getLogs: jest.fn().mockResolvedValue([]),
};
const adapter = new RpcChainAdapter('http://127.0.0.1:8545', 31337);
(adapter as unknown as { provider: unknown }).provider = fakeProvider;
```

### 4-3. 459 — 로그에 비밀값이 새면 안 된다 및 직렬화 안전성

`AppException.details` 는 `unknown` 이다(`app.exception.ts:22`). 우리 코드가 만들어 넣는 값이라 현재는
검증 실패 사유·필드명 정도지만, 감사 `CMN-03` 이 **"오분류로 ethers 원문이 4xx 응답 본문에 실릴 수 있다
(내부 호스트·포트)"** 를 지적했다.

- 이번 변경은 **로그**에만 추가한다. 응답 본문은 건드리지 않으므로 노출 범위가 넓어지지 않는다.
- 내부 호스트·포트가 **로그에** 남는 것은 정상이다 — 원인 추적이 이 티켓의 목적이다.
- **직렬화 안전성**: `all-exceptions.filter.ts:75` 에서 이미 4xx 로깅 시 `this.logger.warn({ requestId, status, code, details })` 형태로 동일하게 전달하고 있으므로, 5xx 에서 같은 객체 형태를 사용하는 것은 사이드 이펙트가 없다.
- **`CMN-03`(응답 본문 노출)은 이 티켓에서 고치지 않는다.** 442(UNKNOWN 도입)가 오분류 자체를 없앤다.

---

## §5. 검증

| # | 대상 | 방법 | 기대 |
|---|---|---|---|
| **1** | 452 | `rpc-chain.adapter.spec.ts`: `getCode` 를 1회 throw 시킨 뒤 두 번째 `getEvents` 호출 | 첫 호출은 실패, **두 번째는 성공**하고 `getCode` 가 다시 불린다 |
| **2** | 452 | 성공 후 두 번째 호출 | `getCode` 호출 수가 **늘지 않는다** (캐시가 살아 있음) |
| **3** | 452 | 미배포(`'0x'`) 주소 | 매번 거부되고, 재시도해도 통과하지 않는다 |
| **4** | 454 | `env.schema.spec.ts`: `CHAIN_ID=80002` + `INDEXER_START_BLOCK` 미지정(또는 1) | **부팅 거부**, 안내 메시지에 배포 블록 설정 가이드 포함 |
| **5** | 454 | `CHAIN_ID=80002` + `INDEXER_START_BLOCK=47108374` | 통과 |
| **6** | 454 | `CHAIN_ID=31337` + 시작 블록 1 | 통과 (로컬은 그대로) |
| **7** | 454 | `CHAIN_ADAPTER=mock` + `CHAIN_ID=80002` + 시작 블록 1 | 통과 (mock 은 체인을 안 읽는다) |
| **8** | 459 | `all-exceptions.filter.spec.ts`: 5xx `AppException` 시 `logger.error` 인자 확인 | `{ requestId, status, code, details }` 및 stack 전달 |
| **9** | 459 | 4xx `AppException` 시 `logger.warn` 인자 확인 | `{ requestId, status, code, details }` 기존 동작 유지 |
| **10** | 459 | 일반 `Error` (AppException 아님) 예외 발생 시 | `details: undefined` 로 안전하게 로깅 및 500 처리 |
| **11** | 전체 | `pnpm test` | 기존 통과 유지 |
| **12** | 전체 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` | 0 |

`all-exceptions.filter.spec.ts` 는 **새로 작성**하며, 모킹된 `Response` 와 `ArgumentsHost` 및 `Logger` 스파이를 통해 8·9·10번 케이스를 완벽히 격리 검증한다.

---

## §6. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| **성공한 배포 검증도 무효화** | 로컬 체인을 재시작하면 캐시가 거짓말을 하지만, 그건 다른 결함이다. 티켓 완료 기준은 "실패한 확인 결과가 캐시에 남지 않는다" 다 — §7 Q1 |
| **`RpcChainAdapter` 프로바이더 주입 리팩터** | §4-2 |
| **`CMN-03`(응답 본문에 ethers 원문 노출)** | 442 가 오분류 자체를 없앤다. 여기서 손대면 범위가 겹친다 |
| **`CHN-08`(타임아웃) · `CHN-09`(getLogs 상한)** | 455 · 456 이 각자 맡는다. 같은 파일이지만 별건이다 |
| **`.env.example` 문구 추가** | 454 가 부팅으로 막으면 주석보다 강하다. 필요하면 결과 문서에서 판단 |

---

## §7. 열린 질문

### Q1. 452 — 성공한 검증도 만료시킬까

- **권고: 아니오.** 티켓 완료 기준이 "실패한 확인 결과" 로 한정돼 있고, 성공 캐시는 매 틱 `eth_getCode` 를 막으려고 일부러 둔 것이다.
- 다만 **로컬 체인을 재시작하면 캐시가 "배포돼 있다" 고 거짓말한다.** 이건 감사에 없던 관찰이라 결과 문서에 남기고, 필요하면 별도 티켓으로 올린다.

### Q2. 454 — "퍼블릭 체인" 을 무엇으로 판정할까

|  | A. 로컬 ID 허용목록 `{31337, 1337}` (권고) | B. `CHAIN_ID !== 31337` |
|---|---|---|
| 장점 | ganache 등 다른 로컬 체인도 통과 | 단순 |
| 단점 | 목록을 유지해야 함 | 로컬 체인을 31337 외로 띄우면 오탐 |

- **권고: A.** 둘 다 `CHAIN_ADAPTER === 'rpc'` 조건과 함께 쓴다.

### Q3. 459 — `details` 를 로그에 넣을 때 마스킹할까

- **권고: 하지 않는다.** 로그는 서버 안이고, 이 티켓의 목적이 **원인 추적**이다. 마스킹하면 고치려는 문제가 그대로 남는다.
- 응답 본문 쪽 노출(`CMN-03`)은 442 의 몫이다.

---

> ⛔ **여기서 멈춘다.** Q1~Q3 확인 후 코드 작업을 시작한다.
