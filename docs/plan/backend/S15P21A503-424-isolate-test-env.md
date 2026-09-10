# [S15P21A503-424] 통합 테스트가 be/.env 를 읽지 않도록 격리 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-424](https://ssafy.atlassian.net/browse/S15P21A503-424) — `[BE] 통합 테스트가 be/.env 를 읽지 않도록 격리` |
| **브랜치** | `chore/S15P21A503-424-isolate-test-env` (기준 `fe801c2`) |
| **담당** | 이예준 · SP 2 · 우선순위 Medium · 레이블 `BE` |
| **에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **관련** | [368](https://ssafy.atlassian.net/browse/S15P21A503-368) 에서 실제로 겪었다 (Amoy 설정 후 인덱서 통합 테스트 14건 중 12건 실패) |

### 완료 기준

`be/.env` 에 무엇이 있든 통합·e2e 결과가 달라지지 않는다.  
**검증 방법 — `be/.env` 를 Amoy 값으로 둔 상태에서 `pnpm test` (통합 및 e2e) 가 100% 통과한다.**

---

## 1. 정확한 메커니즘 — "덮어쓴다" 가 아니라 "빈칸을 채운다"

368 에서 인덱서 통합 스펙이 14건 중 12건 실패했다. 원인을 분석해 보니 NestJS ConfigModule의 로드 메커니즘 때문이었다.

| 단계 | 무엇이 일어나나 |
|---|---|
| 1 | jest `setupFiles`(`test/jest-e2e.json`)가 `test/setup-env.ts` 를 돌려 **`.env.test` 를 `process.env` 에 넣는다.** (dotenv 는 기존 값을 덮지 않으므로 CI 주입값이 우선) |
| 2 | 테스트 스펙이 `ConfigModule.forRoot({ isGlobal, validate })` 를 만든다 — **`envFilePath` 도 `ignoreEnvFile` 도 없다** |
| 3 | `@nestjs/config` 가 기본값대로 **cwd 의 `.env`(= `be/.env`)를 읽는다** |
| 4 | 병합 결과는 `{ ...be/.env, ...process.env }` 다 |

즉 **`.env.test` 에 이미 정의된 키는 안전하고, 없는 키만 `be/.env` 가 채운다.**

368 에서 깨진 두 키가 정확히 그것이었다:

| 키 | `.env.test` | `be/.env`(Amoy) | 결과 |
|---|---|---|---|
| `CHAIN_ID` | ❌ 없다 | `80002` | 커서 키가 `80002:…` 로 생겨 스펙의 `31337:…` 조회가 빈다 |
| `INDEXER_START_BLOCK` | ❌ 없다 | `47108374` | 시작점이 목 체인 머리(10~20)보다 아득히 앞서 아무것도 인덱싱하지 않는다 |

### 1-1. 🔴 이 함정은 이미 알려져 있었다 — 그런데 대응이 키 단위였다

`be/.env.test` 를 열어 보면 **같은 메커니즘이 주석에 그대로 적혀 있다.**

> **적지 않으면 스키마 기본값 5 가 오는 것이 아니라 로컬 `be/.env` 의 값이 온다.**  
> `ConfigModule` 은 `{ ...be/.env, ...process.env }` 로 병합하는데, 여기 없는 키는
> `process.env` 에도 없어서 `.env` 쪽이 이긴다. 로컬 하드햇은 `CHAIN_CONFIRMATIONS=0` 을
> 써야 하므로 … `.env` 를 만든 사람은 전부 그 테스트가 실패한다 — **코드는 멀쩡한데
> 설정이 새어 들어온 것이다.**

현재 `CHAIN_CONFIRMATIONS` · `SOFT_BALANCE_MAX_PER_USER` · `SOFT_PENDING_MAX_COUNT` 세 키가 **그 방어로 명시돼 있다.** 즉 과거에 누군가 이미 밟았고, **키를 하나씩 나열하는 방식**으로 임시 땜질을 해 두었다.

**그 방식은 구조적으로 새 키를 놓친다.** `INDEXER_START_BLOCK` 은 368 에서 **새로 만든 키**여서 그 목록에 없었고, 그래서 같은 함정이 재발했다. `CHAIN_ID` 는 애초부터 빠져 있었다.

**→ 이 티켓의 본질은 "빠진 키 두 개를 추가" 하는 것이 아니라, "키 단위 방어를 구조적 환경 격리(`ignoreEnvFile: true`)로 전환" 하는 것이다.**

### 1-2. 기존 선례: 단위 테스트는 이미 `ignoreEnvFile: true` 를 쓰고 있었다

조사 결과, 체인 클라이언트 단위 테스트들에서는 선행 작업자가 이미 이 함정을 알고 올바른 방식을 적용해 두었다:

```ts
// be/src/clients/chain/chain.module.spec.ts:70-74
ConfigModule.forRoot({
  isGlobal: true,
  ignoreEnvFile: true,
  validate: () => envSchema.parse(env),
})
```
(`relayer-tx.module.spec.ts:41`, `admin-tx.module.spec.ts:51` 도 동일)

즉, 본 작업은 생소한 패턴을 새로 도입하는 것이 아니라, **단위 테스트에 이미 존재하는 모범 패턴을 통합 테스트(`test/**`)와 e2e(`app.module.ts`)로 일관되게 확장**하는 작업이다.

---

## 2. 현재 상태 — 손대야 하는 곳

| 위치 | 개수 | 상세 파일 및 위치 | 비고 |
|---|---|---|---|
| `be/test/**` 의 `ConfigModule.forRoot` | **11곳** (10개 파일) | • `indexer.integration-spec.ts` (47, 337행)<br>• `indexer-invariants.integration-spec.ts` (68행)<br>• `relayer.integration-spec.ts` (28행)<br>• `settle.integration-spec.ts` (49행)<br>• `rpc-chain.integration-spec.ts` (231행)<br>• `mint-confirm.integration-spec.ts` (89행)<br>• `event-created.integration-spec.ts` (78행)<br>• `charge-mint.integration-spec.ts` (119행)<br>• `bet-confirm-reject.integration-spec.ts` (86행)<br>• `balance-ledger.integration-spec.ts` (55행) | 공용 헬퍼 `testConfigModule` 로 일괄 교체 |
| `be/src/app.module.ts` | 1곳 | 37행 `ConfigModule.forRoot` | **e2e 스펙 24개가 `AppModule` 을 띄운다** — 여기를 안 고치면 e2e 격리가 안 됨 |
| `be/src/indexer/replay/replay.module.ts` | 1곳 | 19행 `ConfigModule.forRoot` | 독립 모듈이지만 일관성을 위해 동일 적용 |
| `be/.env.test` | 1곳 | 주석 정비 및 `CHAIN_ID=31337` 전제 명시 | 방어용 주석의 근거를 바로잡음 |

11곳 중 2곳(`indexer-invariants`, `relayer`)은 `validate` 안에서 특정 설정값(배치 크기 등)을 덮어쓴다. 신규 공용 헬퍼가 `overrides` 매개변수로 이를 지원해야 한다.

---

## 3. 🔴 함정과 대응

### 3-1. `app.module.ts` 는 운영 코드다 — 무조건 `ignoreEnvFile` 을 켤 수 없다

`pnpm dev` 는 `be/.env` 를 읽어야 한다. 따라서 무조건 `true` 가 아니라 **조건부**여야 한다.

jest 는 실행 시 `NODE_ENV` 가 비어 있으면 **`'test'` 로 채운다.** 그리고 `envSchema` 는 `NODE_ENV: z.enum(['development','test','production']).default('development')` 로 그 값을 이미 지원한다. 따라서 `process.env.NODE_ENV === 'test'` 가 가장 정확하고 안전한 조건이다.

**부작용 검토**: 운영에서 실수로 `NODE_ENV=test` 로 띄우면 `.env` 를 무시한다. 그러면 필수 값(`CLOSE_MARGIN_SECONDS` 등)이 없어 **부팅이 즉시 실패(Fail-Fast)**한다 — 조용히 잘못 도는 것이 아니라 큰 소리로 멈추므로 안전하다.

### 3-2. `.env` 를 안 읽으면 필수 값이 비지 않나 — 전수 확인 완료

`.env.test` 에 없는 키들이 스키마 기본값을 갖는지 전수 확인했다:

| 키 | 기본값 | 비고 |
|---|---|---|
| `NODE_ENV` | `'development'` | jest 가 `'test'` 로 채움 |
| `PORT` | `3000` | 스키마 기본값 |
| `CORS_ORIGIN` | `'http://localhost:5173'` | 스키마 기본값 |
| `NOTI_ADAPTER` | `'console'` | 스키마 기본값 |
| `CHAIN_ID` | `31337` | 스펙 전제와 일치 (이번에 `.env.test` 에도 명시) |
| `INDEXER_START_BLOCK` | `1` | 스키마 기본값 (목 체인과 호환) |
| `INDEXER_BATCH_BLOCKS` | `500` | 스키마 기본값 |
| `AI_TIMEOUT_MS` · `WITHDRAW_RECOVER_AFTER_MINUTES` 등 | 있음 | 스키마 기본값 |

기본값이 없는 필수 키는 `.env.test` 가 이미 전부 갖고 있다 (`DATABASE_URL`, `CLOSE_MARGIN_SECONDS`, `CHARGE_REMINT_AFTER_MINUTES`, `AI_ADAPTER`, 시크릿 2개). 따라서 `.env` 를 완전히 차단해도 부팅에 아무 문제가 없다.

### 3-3. `.env.test` 의 방어용 주석 사실관계 정정

기존 `CHAIN_CONFIRMATIONS` · `SOFT_*` 세 키의 주석은 *"여기 없으면 `.env` 값이 새어 들어온다"* 를 근거로 적혀 있다. 이 티켓이 그 누출 경로를 원천 차단하면 그 설명은 사실이 아니게 된다.  
값 자체는 남기되("스펙이 전제하는 값"), 주석의 설명만 "누출 방어"에서 "스펙 전제값 명시"로 정정한다.

---

## 4. 무엇을 할 것인가 — 상세 변경 명세

### 4-1. 신규 헬퍼: `be/test/fixtures/config.ts`

통합 테스트에서 반복되는 `ConfigModule.forRoot` 설정을 한곳에 모으고 `ignoreEnvFile: true` 를 강제한다.

```ts
import { DynamicModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { envSchema } from '../../src/common/config/env.schema';

/**
 * 통합 테스트용 전역 ConfigModule 생성 헬퍼.
 *
 * 1. `ignoreEnvFile: true`로 로컬 `be/.env` 파일의 유출을 원천 차단한다. (S15P21A503-424)
 * 2. `test/setup-env.ts`가 로드한 `.env.test`와 셸 환경변수(`process.env`)만 읽어 검증한다.
 * 3. 특정 스펙(배치 크기 등)에서 임의의 환경변수를 덮어써야 할 경우 `overrides`를 전달한다.
 */
export function testConfigModule(
  overrides?: Record<string, string>,
): DynamicModule {
  return ConfigModule.forRoot({
    isGlobal: true,
    ignoreEnvFile: true,
    validate: (config: Record<string, unknown>) =>
      envSchema.parse({
        ...config,
        ...overrides,
      }),
  });
}
```

### 4-2. 통합 테스트 11곳 교체 예시

```diff
- ConfigModule.forRoot({
-   isGlobal: true,
-   validate: (config) => envSchema.parse(config),
- }),
+ testConfigModule(),
```

overrides 가 필요한 스펙(`indexer-invariants.integration-spec.ts`):
```diff
- ConfigModule.forRoot({
-   isGlobal: true,
-   validate: (c) =>
-     envSchema.parse({ ...c, INDEXER_BATCH_BLOCKS: String(BATCH) }),
- }),
+ testConfigModule({ INDEXER_BATCH_BLOCKS: String(BATCH) }),
```

### 4-3. 운영 모듈: `be/src/app.module.ts` 및 `replay.module.ts`

```diff
  ConfigModule.forRoot({
    isGlobal: true,
+   // 테스트(e2e) 환경에서는 로컬 be/.env 를 읽지 않고 test/setup-env.ts 가 로드한
+   // .env.test 와 process.env 만 사용하여 환경 격리를 보장한다. (S15P21A503-424)
+   ignoreEnvFile: process.env.NODE_ENV === 'test',
    validate: (config) => envSchema.parse(config),
  }),
```

### 4-4. `be/.env.test` 정비

```diff
+# 테스트 스펙이 전제하는 로컬 Hardhat 체인 ID (S15P21A503-424)
+CHAIN_ID=31337
+
 # 화면 마감 계산에 쓰인다. mock 어댑터와 무관하게 필수다.
 CLOSE_MARGIN_SECONDS=15

-# 인덱서 통합 테스트가 이 값을 5 로 전제한다(`확정 블록 수만큼 뒤에서 따라간다` 등).
-#
-# **적지 않으면 스키마 기본값 5 가 오는 것이 아니라 로컬 `be/.env` 의 값이 온다.**
-# ConfigModule 은 `{ ...be/.env, ...process.env }` 로 병합하는데, 여기 없는 키는
-# process.env 에도 없어서 `.env` 쪽이 이긴다. 로컬 하드햇은 `CHAIN_CONFIRMATIONS=0` 을
-# 써야 하므로(블록이 트랜잭션이 있을 때만 생긴다), `.env` 를 만든 사람은 전부
-# 그 테스트가 실패한다 — 코드는 멀쩡한데 설정이 새어 들어온 것이다.
+# 인덱서 통합 테스트가 전제하는 안전 확정 블록 수 (`확정 블록 수만큼 뒤에서 따라간다` 등).
 CHAIN_CONFIRMATIONS=5
```

---

## 5. 검증 계획

### 5-1. 세부 검증 단계

| # | 단계 | 확인 방법 | 기대 결과 |
|---|---|---|---|
| 1 | 헬퍼 단독 검증 | `.env.test` 만으로 `testConfigModule` 스키마 통과 | 부팅 실패 없음 |
| 2 | **기존 테스트 회귀 없음** | `pnpm test` | 기존 테스트 건수(shared 50 · be 단위 784 · 통합·e2e 682) 100% 통과 |
| 3 | **완료 기준 실증 검증** | `be/.env` 에 Amoy 설정 주입 후 `pnpm test` 통과 확인 | Amoy 값이 있어도 테스트가 격리되어 100% 통과 |
| 4 | **변이 검사 (결함 재현)** | `ignoreEnvFile` 해제 시 3번이 다시 깨지는지 확인 | 본 변경이 실제 결함을 차단함을 역으로 입증 |
| 5 | 운영 경로 무영향 | `pnpm dev` 기동 확인 | `NODE_ENV !== 'test'` 일 때 정상적으로 `be/.env` 로드 |
| 6 | 코드 품질 및 모듈 경계 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` | 경고/에러 0건 통과 |

### 5-2. 3단계 검증의 안전한 실행 방식 (원복 보장 PowerShell)

사용자의 로컬 `be/.env` 를 손상시키지 않고 안전하게 완료 기준을 실증하기 위해 `try-finally` 블록을 사용한다:

```powershell
# 1. 안전 백업
Copy-Item be/.env be/.env.backup
try {
  # 2. 인덱서 실패를 유발했던 Amoy 환경변수 임시 주입
  Add-Content be/.env "`nCHAIN_ID=80002`nINDEXER_START_BLOCK=47108374"

  # 3. 통합 및 e2e 테스트 실행
  pnpm --filter be test:e2e
} finally {
  # 4. 어떤 경우에도 100% 원복 보장
  Move-Item -Force be/.env.backup be/.env
}
```

---

## 6. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| `.env.test` 에 키를 계속 나열하는 땜질 | 새 키가 추가될 때마다 재발하는 구조적 결함이다(§1-1) |
| `setup-env.ts` 에 `override: true` 적용 | CI 가 주입한 환경변수가 `.env.test` 에 덮여 CI 파이프라인이 깨진다 |
| `envSchema` 의 기본값 변경 | 테스트 격리 문제이며 스키마 기본값 자체는 옳다 |
| 스펙의 `validate` 안 override 제거 | 특정 스펙이 경계값을 테스트하기 위해 의도한 것이므로 헬퍼가 지원한다 |
| e2e 스펙 24개를 부분 모듈로 리팩터링 | 범위 초과. `app.module.ts` 한 줄 분기로 완벽히 격리된다 |

---

## 7. 열린 질문

### Q1. `app.module.ts` 에 조건부 `ignoreEnvFile` 을 넣어도 되나
- **판단**: **넣는다 (권고).** e2e 스펙 24개가 `AppModule` 을 통째로 띄우므로 여기를 격리하지 않으면 절반의 누출이 방치된다. 조건은 Jest 가 자동 보장하는 `process.env.NODE_ENV === 'test'` 이며, 운영에서 실수로 이 플래그가 켜지면 필수 시크릿 부재로 즉시 Fail-Fast 하므로 안전하다.

### Q2. 완료 기준 검증을 위해 `be/.env` 를 일시적으로 바꿔도 되나
- **판단**: **A (권고) 로 진행한다.**
- 완료 기준 원문(*"`be/.env` 를 Amoy 값으로 둔 상태에서 `pnpm test` 통과"*)을 직접 증명하기 위해, §5-2 의 `try-finally` 원복 보장 스크립트로 안전하게 백업 및 즉시 원복을 수행한다. 파일의 기존 비밀값은 일체 건드리지 않고 출력도 하지 않는다.

---

> ⛔ **여기서 멈춘다.** Q1·Q2 승인을 받은 후 코드 작업을 시작한다.