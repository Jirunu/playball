# [S15P21A503-424] 통합 테스트가 be/.env 를 읽지 않도록 격리 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-424](https://ssafy.atlassian.net/browse/S15P21A503-424) — `[BE] 통합 테스트가 be/.env 를 읽지 않도록 격리` |
| **계획서** | [`docs/plan/backend/S15P21A503-424-isolate-test-env.md`](../../plan/backend/S15P21A503-424-isolate-test-env.md) |
| **브랜치** | `chore/S15P21A503-424-isolate-test-env` (기준 `fe801c2`) |
| **담당** | 이예준 · SP 2 · 레이블 `BE` |
| **결과** | 테스트가 `.env` 파일을 아예 읽지 않게 했다. **완료 기준을 실증했다** — `be/.env` 를 Amoy 로 둔 상태에서 통합·e2e 685건이 전부 통과한다(§4-2). 변이 검사에서 이 변경 없이는 **68건이 깨진다**(§4-3). |

---

## §0 이 티켓이 고친 것은 "빠진 키" 가 아니다

368 에서 `be/.env` 를 Amoy 로 두자 인덱서 통합 스펙이 14건 중 12건 깨졌다. 빠진 키 두 개(`CHAIN_ID` · `INDEXER_START_BLOCK`)를 `.env.test` 에 추가하면 그 증상은 사라진다.

**그러면 안 되는 이유가 파일 안에 이미 적혀 있었다.**

---

## §1 이 함정은 알려져 있었고, 대응이 키 단위였다

착수 전 `be/.env.test` 에 이런 주석이 있었다.

> **적지 않으면 스키마 기본값 5 가 오는 것이 아니라 로컬 `be/.env` 의 값이 온다.**
> `ConfigModule` 은 `{ ...be/.env, ...process.env }` 로 병합하는데, 여기 없는 키는
> `process.env` 에도 없어서 `.env` 쪽이 이긴다. … `.env` 를 만든 사람은 전부
> 그 테스트가 실패한다 — **코드는 멀쩡한데 설정이 새어 들어온 것이다.**

`CHAIN_CONFIRMATIONS` · `SOFT_BALANCE_MAX_PER_USER` · `SOFT_PENDING_MAX_COUNT` 세 키가 **그 방어로 명시돼 있었다.** 누군가 이미 밟았고, 키를 하나씩 나열해 막아 둔 것이다.

**그 방식은 새 키를 구조적으로 놓친다.** `INDEXER_START_BLOCK` 은 368 이 **새로 만든 키**라 그 목록에 없었고 같은 함정이 재발했다. `CHAIN_ID` 는 애초부터 빠져 있었다.

### 1-1. 정확한 메커니즘 — "덮어쓴다" 가 아니라 "빈칸을 채운다"

| 단계 | 무엇이 일어나나 |
|---|---|
| 1 | jest `setupFiles` → `test/setup-env.ts` 가 `.env.test` 를 `process.env` 에 넣는다 (기존 값은 덮지 않음 → CI 주입값 우선) |
| 2 | 스펙이 `ConfigModule.forRoot({ isGlobal, validate })` 를 만든다 — `envFilePath` 도 `ignoreEnvFile` 도 없다 |
| 3 | `@nestjs/config` 가 기본값대로 **cwd 의 `.env`(= `be/.env`)를 읽는다** |
| 4 | 병합 결과는 `{ ...be/.env, ...process.env }` |

**`.env.test` 에 있는 키는 안전하고, 없는 키만 `be/.env` 가 조용히 채운다.**

### 1-2. 이미 옳게 하고 있던 곳이 있었다

`src/clients/chain/` 의 모듈 스펙 세 곳은 처음부터 `ignoreEnvFile: true` 를 쓰고 있었다.

```ts
// src/clients/chain/chain.module.spec.ts:70-74  (admin-tx / relayer-tx 도 동일)
ConfigModule.forRoot({
  isGlobal: true,
  ignoreEnvFile: true,
  validate: () => envSchema.parse(env),
})
```

즉 **새 패턴을 발명한 것이 아니라, 단위 스펙에 이미 있던 패턴을 통합·e2e 로 넓힌 것**이다.

---

## §2 구조 — 무엇이 어디에 생겼나

```
be/test/fixtures/config.ts          신규 — testConfigModule() 헬퍼
be/test/*.integration-spec.ts       11곳(10파일)의 forRoot → 헬퍼 호출
be/src/app.module.ts                ignoreEnvFile: NODE_ENV === 'test'
be/src/indexer/replay/replay.module.ts  같음
be/.env.test                        낡은 주석 정정 + CHAIN_ID 명시
```

---

## §3 코드 — 왜 그렇게 썼나

### 3-1. `app.module.ts` 를 빼면 절반이 남는다

**e2e 스펙 24개가 `AppModule` 을 통째로 띄운다.** 그 모듈이 자기 `forRoot` 를 갖고 있으므로, 테스트 파일 쪽만 고치면 e2e 는 여전히 `.env` 를 읽는다.

운영 코드라 무조건 끌 수 없어 조건을 걸었다.

```ts
ignoreEnvFile: process.env.NODE_ENV === 'test',
```

jest 는 `NODE_ENV` 가 비어 있으면 `'test'` 로 채우고, `envSchema` 는 그 값을 이미 허용한다(`.enum([...]).default('development')`).

**운영에서 실수로 `NODE_ENV=test` 로 띄우면** `.env` 를 무시하므로 기본값 없는 필수 값(`CLOSE_MARGIN_SECONDS` 등)이 비어 **부팅이 즉시 실패한다.** 조용히 잘못 도는 것보다 낫다.

### 3-2. `ignoreEnvFile` 이지 `envFilePath` 가 아닌 이유

| 안 | 판단 |
|---|---|
| **`ignoreEnvFile: true`** | 규칙이 한 문장이다 — *테스트는 파일이 아니라 프로세스 환경만 본다.* 값은 `setup-env.ts` 가 이미 넣어 두고, CI 주입값도 그대로 우선한다 |
| `envFilePath: '.env.test'` | 같은 파일을 두 번 읽는다. 경로가 cwd 에 의존해 스펙 위치가 바뀌면 조용히 깨진다 |
| `.env.test` 에 키 추가 | 지금까지의 방식이고 이 티켓이 고치려는 것이다(§1) |

### 3-3. 헬퍼가 `envSchema` 검증을 우회하지 않는다

두 스펙(`indexer-invariants` · `relayer`)이 `validate` 안에서 값을 덮어쓴다. 헬퍼는 그것을 `overrides` 로 받되 **덮은 값도 스키마를 통과시킨다.**

```ts
validate: (config) => envSchema.parse({ ...config, ...overrides }),
```

원래 주석이 그 이유를 적어 두었다 — *"검증을 우회하지 않는 것이 중요하다. `envSchema` 를 건너뛰면 운영과 다른 설정으로 도는 테스트가 된다."*

### 3-4. `.env` 를 끊어도 부팅되는지 확인했다

`.env.test` 에 없는 키가 스키마 기본값을 갖는지 전수 확인했다 — `NODE_ENV`(development) · `PORT`(3000) · `CORS_ORIGIN` · `NOTI_ADAPTER`(console) · `CHAIN_ID`(31337) · `INDEXER_START_BLOCK`(1) · `INDEXER_BATCH_BLOCKS`(500) 등 전부 있다. 기본값 없는 필수 키는 `.env.test` 가 이미 갖고 있다.

`CHAIN_ID` 는 기본값이 스펙 전제와 같지만(31337) **명시했다** — 체인이 바뀌면 커서 키가 달라져 조회가 조용히 비기 때문이다.

### 3-5. `.env.test` 의 방어 주석은 사실이 아니게 됐다

그 주석들은 *"여기 없으면 `.env` 값이 새어 들어온다"* 를 근거로 값을 명시했다. 이 티켓이 그 경로를 끊었으니 설명이 틀린 말이 된다. **값은 남기고 근거만 바꿨다** — 스펙이 그 숫자에 의존하므로 눈에 보이게 두는 것 자체는 옳다.

---

## §4 검증 결과

### 4-1. 회귀 없음

```
pnpm test → shared 50 · be 단위 784 · 통합·e2e 685 통과 (29 skipped · 6 todo)
```

### 4-2. 완료 기준 실증 — `.env` 가 Amoy 여도 통과한다

`be/.env` 를 백업하고 368 에서 실패를 유발했던 두 값을 덧붙인 뒤 돌렸다. **개인키 줄은 건드리지 않았고 파일 내용을 출력하지 않았다.**

```
주입: CHAIN_ID=80002, INDEXER_START_BLOCK=47108374
pnpm --filter be test:e2e
→ Test Suites: 3 skipped, 34 passed, 34 of 37
  Tests: 29 skipped, 6 todo, 685 passed, 720 total     EXIT=0
원복 확인: 주입값 0건
```

착수 전이라면 여기서 12건이 깨졌다.

### 4-3. 변이 실측 — 이 변경 없이는 68건이 깨진다

`.env` 를 Amoy 로 둔 상태에서 `ignoreEnvFile` 을 **헬퍼와 `app.module.ts` 양쪽에서 제거**했다.

```
Test Suites: 6 failed, 3 skipped, 28 passed
Tests:       68 failed, 29 skipped, 6 todo, 617 passed, 720 total
```

**368 에서 본 12건은 인덱서 스펙 한 파일이었다.** 전체를 돌려 보니 실제 노출 범위는 **6 파일 68건**이었다 — 그만큼 넓게 새고 있었다. 원복 후 685건 통과를 다시 확인했고, 백업·변이 파일이 남지 않았음을 `git status` 로 확인했다.

### 4-4. 정적 검사

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ (아래 4-5 의 자동 수정 후) |
| `pnpm typecheck` | ✅ be · fe · contracts · shared |
| `pnpm depcruise` | ✅ **266 모듈 / 1,100 의존, 위반 0** |

### 4-5. 작업 중 고친 것 둘

- **`ConfigModule.forRoot()` 의 반환형이 `Promise<DynamicModule>` 이다.** 헬퍼를 `DynamicModule` 로 선언했더니 `TS2741` 이 났다. Nest 는 `imports` 에 프로미스를 허용하므로 반환형만 바로잡았다.
- **prettier 가 단일 원소 `imports` 배열을 한 줄로 접으라고 했다**(8건). 바꾼 파일에만 `eslint --fix` 를 돌렸다.

---

## §5 아직 안 끝난 것 · 남은 위험

| # | 항목 | 상태 |
|---|---|---|
| 1 | `NODE_ENV` 에 의존한다 | jest 가 채워 주는 값이다. 다른 러너로 바꾸면 이 조건이 조용히 거짓이 될 수 있다 — 그때는 `.env` 가 다시 새기 시작한다. **테스트가 그것을 잡지 못한다**(테스트 자신의 격리를 테스트할 수단이 없다) |
| 2 | 운영에서 `NODE_ENV=test` 오설정 | `.env` 를 무시해 부팅이 실패한다. 조용하지 않으므로 위험이 낮지만 **한 번은 겪을 수 있다** |
| 3 | 새 통합 스펙이 헬퍼를 안 쓸 수 있다 | 규칙을 강제하는 장치가 없다. `ConfigModule.forRoot` 직접 호출을 금지하는 린트 규칙(`no-restricted-syntax`)이 대안인데 **범위 밖으로 두었다** |
| 4 | `src/**/*.spec.ts` 의 단위 스펙은 손대지 않았다 | 체인 모듈 세 곳은 이미 `ignoreEnvFile: true` 다(§1-2). 나머지 단위 스펙은 `ConfigModule` 을 쓰지 않는다 |

### 5-1. 실행하지 못한 검증

- **`pnpm dev` 실기동으로 운영 경로를 확인하지 않았다.** `NODE_ENV !== 'test'` 일 때 `.env` 를 읽는다는 것은 조건식과 기존 동작 무변경으로 판단했다. 실기동은 DB·체인이 함께 필요해 이 티켓 범위에서 비용이 크다.
- 대신 **`.env` 가 Amoy 여도 테스트가 흔들리지 않는다**(§4-2)와 **`ignoreEnvFile` 을 빼면 흔들린다**(§4-3)를 양방향으로 확인했다.

### 5-2. 환경 관련 발견 하나

`be/` 안에서 `pnpm test:e2e` 를 직접 부르면 **`ERR_PNPM_UNSUPPORTED_ENGINE` 으로 하드 실패한다** — `be/package.json` 의 `engines.node` 가 `>=22 <23` 인데 이 기기는 Node v26 이다. 루트에서 `pnpm --filter be test:e2e` 로 부르면 경고만 나고 실행된다. 검증 중 처음 이걸로 막혔다. **제 변경과 무관한 기존 상태이고, 보고만 한다.**