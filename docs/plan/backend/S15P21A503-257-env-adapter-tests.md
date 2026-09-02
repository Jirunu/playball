# [S15P21A503-257] 환경변수 교차 검증과 어댑터 선택 테스트 — 계획

| | |
|---|---|
| **티켓** | [S15P21A503-257](https://ssafy.atlassian.net/browse/S15P21A503-257) — `[BE] 환경변수 교차 검증과 어댑터 선택 테스트 추가` |
| **브랜치** | `chore/S15P21A503-257-env-adapter-tests` |
| **상위 에픽** | `S15P21A503-2` `[DEV] 개발 관련 기본 세팅 준비` |
| **담당** | 이예준 · SP 2 · Medium · `BE` |
| **관련** | `S15P21A503-258` (인덱서 불변식 테스트, relates to) |

**완료 기준**

1. refine 각각이 통과 케이스와 실패 케이스로 검사된다
2. `chain.module` 의 두 팩토리가 mock·rpc 양쪽과 실패 경로로 검사된다
3. 각 검증을 하나씩 지워 보고 테스트가 깨지는 것을 확인한다

---

## 1. 왜 이 작업이 필요한가

`be/src/common` 에 **유닛 스펙이 하나도 없다.** 그 안에 `env.schema.ts`(123줄)가 있고
교차 검증 `refine` 이 7개 붙어 있다.

`.env` 검증은 **틀렸을 때 조용히 오작동하는 종류**다. 부팅은 되고 테스트도 통과하는데
운영에서 불변식만 사라진다. 그래서 "지워도 아무도 모른다" 를 실제로 재봤다.

## 2. 현재 상태 — 실측했다

**refine 을 하나씩 지우고 `be` 유닛 230건을 돌렸다.**

| # | refine | 지웠을 때 | 상태 |
|---|---|---|---|
| 1 | `rpc` → `CHAIN_RPC_URL` 필수 | **0건 실패** | ❌ 없음 |
| 2 | `rpc` → 두 주소 필수 | **1건 실패** | ✅ 간접 커버 |
| 3 | `rpc` → `CHAIN_ADMIN_PRIVATE_KEY` 필수 | **1건 실패** | ✅ 간접 커버 |
| 4 | `rpc` → `CHAIN_RELAYER_PRIVATE_KEY` 필수 | **0건 실패** | ❌ 없음 |
| 5 | 두 주소가 서로 달라야 함 | **0건 실패** | ❌ 없음 · 🔴 |
| 6 | 관리자키 ≠ 릴레이어키 | **0건 실패** | ❌ 없음 · 🔴 |
| 7 | 챌린지시크릿 ≠ JWT시크릿 | **0건 실패** | ❌ 없음 · 🔴 |

> ⚠️ **티켓 본문의 "어느 것도 테스트가 없다" 는 부정확했다.** 2·3번은
> `admin-tx.module.spec.ts` 가 간접적으로 잡는다 — 그 파일의 *"rpc 인데 개인키가 없으면
> 부팅이 실패한다"* 류 테스트가 실제로는 **envSchema refine 메시지**를 단정하기 때문이다
> (`.rejects.toThrow(/CHAIN_ADMIN_PRIVATE_KEY/)`). 티켓을 정정한다.

**5·6·7 이 보안·정합성 불변식이고 셋 다 무방비다.**

| # | 깨지면 무슨 일이 일어나나 |
|---|---|
| 5 | 두 주소가 같으면 **커서 두 행이 같은 id 가 되어 서로를 덮어쓴다.** 한쪽 컨트랙트의 로그가 조용히 누락된다 |
| 6 | 관리자키 = 릴레이어키면 **키 분리의 의미가 사라진다.** 릴레이어 키가 새면 가스만 털리는 게 아니라 이벤트를 임의로 생성·정산할 수 있다. 배치 제출과 관리자 트랜잭션이 같은 논스 공간을 다투는 문제도 함께 온다 |
| 7 | 시크릿이 같으면 **하나가 새는 순간 둘 다 무력화된다.** 지갑 챌린지 위조와 토큰 위조가 한 번에 가능해진다 |

### 2-1. `chain.module.ts` — 스펙 0개, 대조군이 있다

`admin-tx.module.spec.ts` 는 **같은 종류의 일**(어댑터 스위치 + 부팅 실패)을 7건으로
검사한다. `chain.module.ts` 는 0건이다. 그런데 이쪽이 더 위험하다.

```ts
if (config.get('CHAIN_ADAPTER', { infer: true }) !== 'rpc') {
  return MOCK_ADDRESSES;   // ← 운영에서 이게 반환되면
}
```

**인덱서가 아무것도 읽지 않고 에러도 안 난다.** 화면은 비어 있는데 로그에 흔적이 없다.
`-155` 가 `CHAIN_CONFIRMATIONS` 기본값에서 겪은 *"이벤트가 하나도 안 잡히는데 에러도 안
나는"* 함정과 같은 성질이다.

팩토리가 둘이다.

| 프로바이더 | mock | rpc |
|---|---|---|
| `WATCHED_ADDRESSES` | `MOCK_ADDRESSES`(`mock-market`·`mock-token`) | env 의 두 주소 |
| `CHAIN_PORT` | `MockChainAdapter` | `RpcChainAdapter(rpcUrl, chainId)` |

## 3. 무엇을 할 것인가

```
be/src/common/config/env.schema.spec.ts    신규  refine 7개 + 필드 검증
be/src/clients/chain/chain.module.spec.ts  신규  두 팩토리의 mock·rpc·실패 경로
```

**운영 코드는 건드리지 않는다.** 테스트만 추가한다.

### 3-1. `env.schema.spec.ts` — refine 을 직접 본다

모듈을 거치지 않고 `envSchema.parse` 를 직접 부른다. 간접 커버(2·3)도 여기서 **직접**
다시 본다 — `admin-tx.module.spec.ts` 가 그 모듈 배선을 바꾸면 커버가 사라지기 때문이다.

```ts
expect(() => envSchema.parse({ ...RPC, CHAIN_RPC_URL: undefined }))
  .toThrow(/CHAIN_RPC_URL/)
```

`admin-tx.module.spec.ts` 의 `BASE` · `RPC_READ` · `RPC_WRITE` 상수 구성을 따른다.
**hardhat 0번·1번 계정 키를 쓴다** — 공개된 테스트 키이고 그 파일이 이미 그렇게 한다.

### 3-2. `chain.module.spec.ts` — `admin-tx.module.spec.ts` 를 그대로 따른다

`ConfigModule.forRoot({ validate })` 로 env 를 주입하고 `moduleRef.get()` 으로 프로바이더를
꺼내 타입을 단정하는 형태다. 그 파일에 이유가 적혀 있다 — *"validate 로 주입하면
ConfigService 에서 가장 높은 우선순위를 갖는다. 셸의 process.env 나 be/.env 가 결과를
흔들지 못한다."*

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 새 테스트가 통과하는가 | `pnpm --filter be test` |
| 2. **각 검증을 지우면 깨지는가** | refine 7개 · 팩토리 분기를 하나씩 망가뜨려 실패 건수를 센다 |
| 3. 기존 테스트를 깨지 않았는가 | 유닛 230건 + e2e/통합 115건 |
| 4. 모듈 배선이 실제 어댑터를 물는가 | `toBeInstanceOf` 로 클래스까지 단정 |

**2번이 이 티켓의 핵심이다.** 테스트를 추가하는 티켓에서 그것이 없으면 초록불만 늘어난다.

## 5. 하지 않을 것

- **`env.schema.ts` 와 `chain.module.ts` 를 고치지 않는다.** 검증을 추가하는 티켓이고,
  지금 로직에 결함이 보고된 바 없다
- **`.env.example` 을 손대지 않는다**
- **`chain.module` 안의 `throw new Error(...)` 두 곳을 직접 겨냥하지 않는다.**
  `envSchema` refine 이 먼저 걸러서 **모듈을 통해서는 도달할 수 없다.** 방어용으로 남은
  코드이고, 그 사실을 결과 문서에 적는다
- **B급 항목(`ResponseInterceptor` bigint 직렬화 · DTO 검증)을 넣지 않는다.** 별개이고
  e2e 가 실패하면 드러나는 종류다
- **`-258` 의 인덱서 불변식을 넣지 않는다**

## 6. 열린 질문

없다. 범위와 형식이 `admin-tx.module.spec.ts` 로 이미 정해져 있다.
