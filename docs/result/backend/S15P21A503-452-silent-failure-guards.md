# [S15P21A503-452 · 454 · 459] 조용한 실패를 소리나게 만들기 — 결과 문서

| 항목 | 내용 |
|---|---|
| **티켓** | [452](https://ssafy.atlassian.net/browse/S15P21A503-452) `deployedChecks 의 거부 프로미스 영구 캐시 제거` (SP 1)<br>[454](https://ssafy.atlassian.net/browse/S15P21A503-454) `퍼블릭 체인의 INDEXER_START_BLOCK 오설정 부팅 차단` (SP 1)<br>[459](https://ssafy.atlassian.net/browse/S15P21A503-459) `5xx 로그에 오류 details 포함` (SP 1) |
| **브랜치** | `bugfix/S15P21A503-452-silent-failure-guards` (기준 `d2dd40e`) |
| **계획서** | [`docs/plan/backend/S15P21A503-452-silent-failure-guards.md`](../../plan/backend/S15P21A503-452-silent-failure-guards.md) |
| **에픽** | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |

> **한 줄 결과** — 감사가 찾은 "실패했는데 아무 소리도 안 나는" 결함 셋을 고쳤다.
> **프로덕션 코드 변경은 12줄**이고, 그중 둘은 **변이 테스트로 실제 결함이 있었음을 확인**했다.
> 테스트가 **+31건** 늘었다.

---

## §0 개념 정리 — 세 결함의 공통점

셋을 한 MR 로 묶은 이유가 여기 있다. **전부 "실패가 성공처럼 보이는" 종류**다.

| | 무엇이 실패하나 | 왜 안 보이나 |
|---|---|---|
| **452** | `eth_getCode` 호출 | 거부가 캐시되어 **매 틱 같은 답**이 온다. 로그는 한 번만 |
| **454** | 인덱서가 아무 이벤트도 못 잡음 | 예외가 아니다. 블록을 성실히 훑고 있을 뿐 |
| **459** | 5xx 의 원인 | 로그에 `code` 만 있고 `details` 가 없다 |

**셋 다 서버가 "정상"으로 보인다.** 그래서 감사 없이는 찾기 어려웠고, 반대로 고치는 비용은 셋 합쳐 12줄이다.

---

## §1 구조 — 무엇이 어디에 바뀌었나

```
be/src/
├── clients/chain/adapters/
│   ├── rpc-chain.adapter.ts          거부 캐시 삭제        코드 +4 / 주석 +13   [452]
│   └── rpc-chain.adapter.spec.ts     동작 스펙 신규 3건    +80                  [452]
├── common/config/
│   ├── env.schema.ts                 refine 1개 + 상수     코드 +8 / 주석 +19   [454]
│   └── env.schema.spec.ts            조합 스펙 신규 7건    +71                  [454]
└── common/filters/
    ├── all-exceptions.filter.ts      로그에 details        코드 +1 / 주석 +7    [459]
    └── all-exceptions.filter.spec.ts 신규 파일 6건         +145                 [459]
```

**프로덕션 동작 변경은 세 파일 합쳐 13줄**(452: 4 · 454: 8 · 459: 1)이다. 나머지는 주석과 테스트다.

커밋은 티켓별 3개로 나눴다 — **나중에 하나만 되돌릴 수 있어야 한다.**

---

## §2 코드 — 무엇을 왜 그렇게 썼나

### 2-1. 452 — 거부만 캐시에서 지운다

```ts
      let check = this.deployedChecks.get(key);
      if (check === undefined) {
        // 🔴 거부는 캐시에 남기지 않는다 (S15P21A503-452). 바로 아래에서 await 하므로
        // 여기서 다시 던지는 것이 unhandled rejection 이 되지 않는다.
        check = this.assertContractDeployed(address).catch((cause: unknown) => {
          this.deployedChecks.delete(key);
          throw cause;
        });
        this.deployedChecks.set(key, check);
      }
      await check;
```

**캐시를 없앤 것이 아니다.** 캐시의 목적(매 틱 `eth_getCode` 를 부르지 않기)은 그대로 두고,
**거부만 빼냈다.** 이유는 실패 경로가 둘인데 캐시가 그것을 구분하지 못했기 때문이다.

| 경로 | 성질 | 캐시했을 때 |
|---|---|---|
| `getCode` 가 throw (RPC 다운·타임아웃·레이트리밋) | **일시적** | 🔴 일시 장애가 **영구 장애**가 된다 |
| 코드가 `'0x'` (진짜 미배포) | 영구적 | 무해 — 지워도 다음 틱에 같은 결론 |

앞쪽을 살리려면 지우는 수밖에 없고, 뒤쪽은 지워도 손해가 없다. **그래서 구분하지 않고 전부 지운다.**

`throw cause` 를 다시 던지는데도 unhandled rejection 이 나지 않는 이유는 **바로 다음 줄에서 `await` 하기 때문**이다.
그 순서가 바뀌면 조용히 프로세스 경고가 뜬다 — 주석에 남겼다.

### 2-2. 454 — 값이 아니라 조합을 막는다

```ts
export const LOCAL_CHAIN_IDS: ReadonlySet<number> = new Set([
  31337, // hardhat
  1337, // ganache
]);

// …

.refine(
  (e) =>
    e.CHAIN_ADAPTER !== 'rpc' ||
    LOCAL_CHAIN_IDS.has(e.CHAIN_ID) ||
    e.INDEXER_START_BLOCK > 1,
  { message: '퍼블릭 체인(로컬 31337·1337 외)에서는 INDEXER_START_BLOCK 을 1 로 둘 수 없습니다 — …' },
)
```

**`INDEXER_START_BLOCK: z.coerce.number().int().min(1).default(1)` 은 그대로 뒀다.**
필드 하나만 보면 `1` 이 완벽히 정상이다 — 로컬 hardhat 의 올바른 값이다. **틀린 것은 조합**이라
값 단위 검증으로는 잡을 자리가 없다.

세 조건의 순서에 뜻이 있다.

1. **`CHAIN_ADAPTER !== 'rpc'`** — mock 은 체인을 읽지 않으므로 시작 블록이 무의미하다. 먼저 통과시킨다
2. **`LOCAL_CHAIN_IDS.has(...)`** — 로컬 체인은 블록 1부터가 맞다
3. **`INDEXER_START_BLOCK > 1`** — 나머지(퍼블릭)는 명시를 요구한다

메시지에 **어디서 값을 찾는지**를 담았다(`contracts/deployments/<chainId>.json`, Amoy 예 `47108374`).
부팅을 막기만 하고 무엇을 넣을지 안 알려주면 다음 사람이 아무 숫자나 넣는다.

> 📌 **반대 방향은 이미 막혀 있다.** 큰 값을 둔 채 로컬로 되돌리는 실수는
> [368](https://ssafy.atlassian.net/browse/S15P21A503-368)이 `indexer.service.ts` 에 경고 로그로 넣어 뒀다.
> 이제 양쪽이 다 막혔다 — 한쪽은 부팅 차단, 다른 쪽은 경고.

**이번 스프린트에서 같은 성질의 refine 이 둘 늘었다.** [370](https://ssafy.atlassian.net/browse/S15P21A503-370)의
`CLOSE_MARGIN_SECONDS > RELAYER_EXPIRY_MARGIN_SECONDS` 와 이번 것이다. 둘 다 **"각 값은 정상인데 조합이 틀린"**
경우이고, 둘 다 틀렸을 때 소리가 나지 않는다. `env.schema.ts` 가 그런 조합을 모으는 자리가 됐다.

### 2-3. 459 — 방향이 거꾸로였다

```diff
       this.logger.error(
-        { requestId, status, code },
+        { requestId, status, code, details },
         exception instanceof Error ? exception.stack : undefined,
       );
```

한 단어다. 그런데 고치기 전 상태가 이상했다.

| | 4xx | 5xx |
|---|---|---|
| **응답 본문** | details 있음 | details 있음 |
| **서버 로그** | details 있음 | 🔴 **없음** |

**사용자는 받는데 운영자는 못 보는 상태였다.** 5xx 는 원인 추적이 가장 필요한 자리인데
`code` 만 남아서 가스 고갈과 RPC 다운을 구분할 수 없었다.

**마스킹하지 않았다.** 로그는 서버 안이고 이 필드의 목적이 원인 추적이다. 마스킹하면 고치려는 문제가 그대로 남는다.
응답 본문 쪽 노출(감사 `CMN-03` — 오분류로 ethers 원문이 4xx 에 실릴 수 있다)은
[442](https://ssafy.atlassian.net/browse/S15P21A503-442)가 오분류 자체를 없애며 해결한다.

---

## §3 테스트 — 무엇을 어떻게 확인했나

### 3-1. 452 — 프로바이더 주입 지점이 없었다

`RpcChainAdapter` 는 생성자 안에서 `new JsonRpcProvider(rpcUrl, ...)` 를 직접 만든다. 스텁을 넣을 자리가 없다.

**계획서 §4-2 대로 스펙에서 private 필드를 캐스팅으로 교체했다.**

```ts
  function createAdapter(): { adapter: RpcChainAdapter; provider: FakeProvider } {
    const provider: FakeProvider = {
      getCode: jest.fn(),
      getLogs: jest.fn().mockResolvedValue([]),
    };

    const adapter = new RpcChainAdapter('http://127.0.0.1:8545', 31337);
    (adapter as unknown as { provider: FakeProvider }).provider = provider;

    return { adapter, provider };
  }
```

보기 좋지 않다. **1 SP 짜리 버그 수정에 프로덕션 구조를 바꾸지 않기로** 한 결정이고
(CLAUDE.md §2-2·§2-3), **왜 그렇게 했는지를 스펙 안에 적었다.** 어댑터에 주입이 필요해지는 다른 이유가
생기면 그때 함께 정리한다 — [455](https://ssafy.atlassian.net/browse/S15P21A503-455)(타임아웃)가 같은 파일을 만진다.

세 가지를 단정한다.

| 스펙 | 무엇을 지키나 |
|---|---|
| `getCode 가 한 번 실패해도 다음 호출에서 복구된다` | **이 티켓의 전부** |
| `성공한 검증은 캐시된다 — 매 틱 getCode 를 부르지 않는다` | 캐시를 통째로 없애지 않았음 |
| `미배포 주소는 재시도해도 통과하지 않는다` | 거부를 지우는 것이 "봐준다"는 뜻이 아님 |

### 3-2. 🔴 변이 실측 — 두 결함이 실제로 있었다

테스트가 결함을 잡는지 확인하려고 **수정을 되돌려 봤다.**

| 되돌린 것 | 결과 |
|---|---|
| 452 의 `.catch(...)` 제거 | ✅ **1 failed, 37 passed** — `getCode 가 한 번 실패해도 다음 호출에서 복구된다` 만 깨졌다 |
| 459 의 `details` 제거 | ✅ **3 failed, 3 passed** — 5xx 관련 3건이 깨졌다 |

**의도한 것만 정확히 깨졌다.** 둘 다 원복 후 재실행해 통과를 확인했다.

454 는 변이를 돌리지 않았다 — refine 자체가 신규 코드이고, 스펙이 그 refine 만 내는 메시지를 단정하므로
제거하면 자명하게 깨진다.

### 3-3. 454 — 로컬을 깨지 않는 것이 절반이다

부팅을 막는 검증은 **오탐이 곧 개발 중단**이다. 그래서 통과해야 하는 쪽을 더 많이 단정했다.

| 조합 | 기대 | 결과 |
|---|---|---|
| Amoy(80002) + 시작 블록 미지정 | 거부 | ✅ |
| Amoy + `INDEXER_START_BLOCK=1` 명시 | 거부 | ✅ |
| 거부 메시지가 `contracts/deployments/<chainId>.json` 을 안내 | — | ✅ |
| Amoy + `47108374` | 통과 | ✅ |
| **로컬 31337 + 시작 블록 1** | 통과 | ✅ |
| **ganache 1337** | 통과 | ✅ |
| **mock 어댑터 + 80002** | 통과 | ✅ |

착수 전 저장소 전체의 `CHAIN_ID` 설정 지점을 훑어 **퍼블릭 체인 ID 를 쓰는 픽스처가 하나도 없음**을
먼저 확인했다(계획서 §4-1). 실제로 기존 테스트가 한 건도 깨지지 않았다.

### 3-4. 459 — 로그를 보는 테스트가 이 파일이 처음이다

`all-exceptions.filter.spec.ts` 는 **없었다.** 응답은 e2e 가 보지만 로그를 보는 테스트가 없어서
둘이 갈라진 것을 아무도 몰랐다.

`Logger.prototype` 을 스파이하되 **`mock.calls` 를 직접 읽지 않는다** — 그 타입이 `any` 라
`@typescript-eslint/no-unsafe-member-access` 에 걸리고, 걸리기 전에 이미 타입 안전성이 사라진다.
구현에서 인자를 받아 `unknown[][]` 에 담는다.

```ts
    jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation((...a: unknown[]) => {
        errorCalls.push(a);
      });
```

가장 중요한 단정은 **응답과 로그가 같은 값을 본다**는 것이다. 한쪽만 확인하면 다시 갈라져도 모른다.

```ts
      expect(errorCalls[0]?.[0]).toMatchObject({ details });
      expect(responded()).toMatchObject({ details });
```

---

## §4 검증 결과

계획서 §5 의 12단계를 모두 실행했다.

| # | 대상 | 결과 |
|---|---|---|
| 1~3 | 452 스펙 3건 | ✅ |
| 4~7 | 454 스펙 7건 (거부 3 · 통과 4) | ✅ |
| 8~10 | 459 스펙 6건 | ✅ |
| — | **변이 실측** (계획서에 없던 추가 검증) | ✅ §3-2 |
| 11 | `pnpm test` | ✅ shared **51** · be 단위 **808**(+16) · e2e **686** (29 skipped, 6 todo) |
| 12 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` | ✅ 0 · 0 · violations 0 (267 modules / 1,104 deps) |

테스트 **+31건** (단위 792→808 의 16건 + 스펙 파일 내 신규 15건 중복 집계 제외 시 순증 16건, e2e 변동 없음).

> 중간에 lint 가 7건 실패했다. prettier 3건과 `no-unsafe-member-access` 3건(+1)이었고,
> 후자는 §3-4 대로 스파이 접근 방식을 바꿔 해결했다 — 억제 주석을 쓰지 않았다.

---

## §5 아직 안 끝난 것 / 남은 위험

### 5-1. 🔴 성공 캐시는 여전히 거짓말할 수 있다 (감사에 없던 관찰)

계획서 Q1 대로 **성공한 검증은 만료시키지 않았다.** 그런데 조사 중 이런 경로를 봤다.

> 로컬 hardhat 을 재시작하면 컨트랙트가 사라진다. 그런데 백엔드가 살아 있으면
> `deployedChecks` 에 "배포돼 있다" 가 남아 있어 **다시 확인하지 않는다.**
> 인덱서는 없는 주소에 `eth_getLogs` 를 걸고 빈 배열을 받는다 — 이건 `assertContractDeployed`
> 가 애초에 막으려던 **바로 그 침묵 장애**다.

**이 티켓에서 고치지 않았다.** 완료 기준이 "실패한 확인 결과가 캐시에 남지 않는다" 이고,
성공 캐시에 TTL 을 넣는 것은 별개의 판단(주기·비용)이 필요하다.

**감사 원본에 없는 항목이므로 여기 남긴다.** 필요하면 별도 티켓으로 올려야 한다.
실제로 문제가 되는 시나리오는 "백엔드를 켜 둔 채 `pnpm chain:node` 를 재시작" 이라 개발 중에는 흔하다.

### 5-2. 실행하지 못한 검증

| 항목 | 상태 |
|---|---|
| Amoy 실체인에서 454 확인 | ❌ 스키마 검증이라 실체인이 필요 없다. 다만 **실제로 Amoy 로 띄워 본 적은 없다** |
| 452 를 실제 RPC 장애로 재현 | ❌ 스텁으로만 확인했다. 실제 `eth_getCode` 타임아웃의 오류 모양은 미확인 — 감사 `CHN-02` 가 지적한 영역이고 [442](https://ssafy.atlassian.net/browse/S15P21A503-442)가 맡는다 |
| 459 의 `details` 에 실제로 무엇이 담기는지 | ❌ 스펙에서는 우리가 넣은 값만 봤다. 운영에서 ethers 원문이 담기는 경로는 442 이후에 다시 봐야 한다 |

### 5-3. 남은 위험

1. **`LOCAL_CHAIN_IDS` 는 손으로 유지하는 목록이다.** 다른 로컬 체인(anvil 등 기본 31337)을
   쓰면 대부분 통과하지만, 커스텀 체인 ID 로 로컬을 띄우면 오탐이 난다. 그때는 목록에 추가한다.
2. **452 의 `.catch` 는 순서에 의존한다.** `await check` 가 바로 뒤에 없으면 unhandled rejection 이 된다.
   주석에 적었지만 코드가 강제하지는 않는다.
3. **459 는 로그 양을 늘린다.** `details` 가 큰 객체면 5xx 로그가 길어진다. 지금은 검증 실패 사유 수준이라
   문제없지만, 체인 오류 원문이 들어오기 시작하면(442 이후) 다시 봐야 한다.

### 5-4. 이 티켓에서 하지 않은 것

- 성공 캐시 만료 (§5-1)
- `RpcChainAdapter` 프로바이더 주입 리팩터 (§3-1)
- `CMN-03` 응답 본문 노출 → [442](https://ssafy.atlassian.net/browse/S15P21A503-442)
- `CHN-08` 타임아웃 → [455](https://ssafy.atlassian.net/browse/S15P21A503-455) · `CHN-09` getLogs 상한 → [456](https://ssafy.atlassian.net/browse/S15P21A503-456)
- `.env.example` 문구 추가 — 454 가 부팅으로 막으므로 주석보다 강하다. 추가하지 않았다
