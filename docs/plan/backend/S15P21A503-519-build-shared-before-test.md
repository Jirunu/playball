# [BE] 테스트 실행 전 `@app/shared` 빌드 누락 수정 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-519](https://ssafy.atlassian.net/browse/S15P21A503-519) |
| 제목 | [BE] 테스트 실행 전 `@app/shared` 빌드 누락 수정 |
| 브랜치 | `chore/S15P21A503-519-build-shared-before-test` |
| 담당 | 이예준 (BE) — ⚠️ 티켓 담당자 필드는 **이정태**로 되어 있다 (아래 7-3) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| 발견 경위 | [S15P21A503-363](https://ssafy.atlassian.net/browse/S15P21A503-363) 통합 검증 중 |

**완료 기준 (티켓 원문)**

1. 깨끗한 클론에서 `pnpm install` 후 `pnpm test` 가 shared 를 먼저 빌드해 통과한다
2. `pnpm --filter be test:e2e` 단독 실행도 같다

---

## 1. 왜 이 작업이 필요한가

`be` 는 `@app/shared` 를 **소스가 아니라 빌드 산출물로** 소비한다. `packages/shared/package.json` 의
`main` · `exports` 가 전부 `dist/` 를 가리키고, `be/node_modules/@app/shared` 는 패키지 디렉터리로
걸린 심볼릭 링크다.

```
be/src/balance/ledger.ts
  → import { SERVER_REJECT_REASONS } from '@app/shared'
    → be/node_modules/@app/shared  (symlink → packages/shared/)
      → package.json "main": "./dist/cjs/index.js"   ← 소스가 아니라 dist
```

그런데 `dist/` 는 루트 [`.gitignore`](../../../.gitignore#L6) 대상이라 **커밋되지 않는다.** 그리고
루트 `build` 스크립트(`pnpm --filter @app/shared build`)를 부르는 곳은 `fe:dev` 와 `fe:build`
**둘뿐이다.** `test` 계열 경로 어디에도 없다.

결과적으로 이 두 상황에서 `be` 테스트가 전부 죽는다.

| 상황 | `dist` 상태 | 터지는 모양 |
|---|---|---|
| 깨끗한 클론 + `pnpm install` 직후 | 아예 없음 | `Cannot find module '@app/shared'` |
| shared 를 고친 뒤 빌드 없이 테스트 | 낡음(stale) | 아래 — **원인을 오해하게 만든다** |

### 1-1. 증상이 원인을 가린다

stale dist 쪽이 실제로 문제였다. [`ledger.ts:90`](../../../be/src/balance/ledger.ts#L90):

```ts
const SOFT_CLAWBACK = SERVER_REJECT_REASONS[0].code;
```

`dist/cjs` 에 [S15P21A503-458](https://ssafy.atlassian.net/browse/S15P21A503-458)이 추가한
`reject-reasons` 가 없으면 `SERVER_REJECT_REASONS` 가 `undefined` 가 되고, 모듈 로드 시점에
`Cannot read properties of undefined (reading 'code')` 로 터진다.

**이게 원장(ledger) 코드 회귀처럼 보인다.** 실제로는 빌드 파이프라인 결함이다. 363 통합 검증에서
이 오진 때문에 시간을 썼다. 같은 함정을 팀원이 다시 밟을 자리라 고쳐 둔다.

---

## 2. 현재 상태

### 2-1. 스크립트 (사실확인 완료)

**루트** [`package.json`](../../../package.json)

| 스크립트 | 현재 정의 | shared 빌드 |
|---|---|---|
| `build` | `pnpm --filter @app/shared build` | — (이게 빌드 본체) |
| `fe:dev` | `pnpm build && pnpm --filter fe dev` | ✅ |
| `fe:build` | `pnpm build && pnpm --filter fe build` | ✅ |
| `test` | `pnpm generate && pnpm --filter @app/shared test && pnpm --filter contracts test && pnpm --filter be test && pnpm --filter be test:e2e` | ❌ |
| `dev` | `pnpm --filter be start:dev` | ❌ (범위 밖 — 5-2) |

**`be`** [`be/package.json`](../../../be/package.json)

| 스크립트 | 현재 정의 | shared 빌드 |
|---|---|---|
| `test` | `jest` | ❌ |
| `test:e2e` | `node prisma/db-sync.mts .env.test && jest --config ./test/jest-e2e.json` | ❌ |
| `test:watch` · `test:cov` · `test:debug` | `jest --watch` 등 | ❌ (범위 판단 필요 — 7-1) |

### 2-2. 영향 범위 — `be` 만이다

- `packages/shared` 자체 테스트는 `rootDir: src` 의 ts-jest라 **dist 를 안 탄다.** 영향 없음.
- `contracts` 는 `@app/shared` 를 의존하지 않는다 (`contracts/package.json` 확인). 영향 없음.
- `fe` 는 `fe:dev` · `fe:build` 가 이미 빌드를 앞세운다. 영향 없음.

### 2-3. CI 는 이 결함을 못 잡는다

저장소에 파이프라인 정의 파일이 없다 (`.gitlab-ci.yml` 부재, `.github/` 부재). 루트 `CLAUDE.md` §5 의
*"CI도 같은 명령을 쓴다"* 는 현재 **실제 설정과 다르다.** 이 건은 별도 보고 사항이다 (7-2 아래 §8).

---

## 3. 무엇을 할 것인가

### 3-1. 채택안 — `be` 의 두 테스트 스크립트가 각자 shared 를 빌드한다

[`be/package.json`](../../../be/package.json) 한 파일, 두 줄만 바꾼다.

```diff
- "test": "jest",
+ "test": "pnpm --filter @app/shared build && jest",

- "test:e2e": "node prisma/db-sync.mts .env.test && jest --config ./test/jest-e2e.json"
+ "test:e2e": "pnpm --filter @app/shared build && node prisma/db-sync.mts .env.test && jest --config ./test/jest-e2e.json"
```

루트 `package.json` 은 **건드리지 않는다.** 루트 `test` 가 `pnpm --filter be test` 와
`pnpm --filter be test:e2e` 를 부르므로 완료 기준 1이 자동으로 따라온다. 완료 기준 2(단독 실행)는
`be` 쪽에 있어야만 충족되므로, 어차피 `be` 가 스스로 챙겨야 한다.

**`pretest` 를 쓰지 않는 이유** — pnpm 10 은 `enable-pre-post-scripts` 기본값이 `false` 이고
저장소에 `.npmrc` 가 없다 (`pnpm config get enable-pre-post-scripts` → `undefined` 확인). `pretest` 를
넣어도 **조용히 안 돌아간다.** 명시적 `&&` 연결이 유일하게 확실한 방법이다.

### 3-2. 검토했지만 채택하지 않은 안

| 안 | 내용 | 기각 사유 |
|---|---|---|
| B. jest `moduleNameMapper` 로 shared **소스**를 직접 매핑 | 빌드 자체가 불필요해지고 더 빠르다 | 테스트가 **실제 배포 산출물을 검증하지 않게 된다.** shared 는 CJS·ESM 이중 출력에 `noUncheckedIndexedAccess` 를 켠 별도 tsconfig 로 빌드되는데, be 의 느슨한 tsconfig 로 소스를 다시 컴파일하면 런타임과 테스트의 해석이 갈린다. e2e 는 특히 프로덕션 해석 경로를 그대로 타야 한다 |
| C. `dist` 를 커밋한다 | 빌드 순서 문제가 사라진다 | 생성물 커밋. 루트 `CLAUDE.md` §3 위반 |
| D. 루트 `test` 에만 `pnpm build` 추가 | 중복 빌드가 없다 | 완료 기준 2(`pnpm --filter be test:e2e` 단독)를 못 채운다 |

### 3-3. 채택안의 비용 — 중복 빌드

루트 `pnpm test` 한 번에 shared 가 **두 번** 빌드된다 (`be test` 에서 한 번, `be test:e2e` 에서 한 번).
`build` 는 `build:cjs` + `build:esm` 이라 tsc 가 총 4회 돈다. shared 는 소스 7개짜리 작은
패키지라 절대 비용이 작을 것으로 보지만, **구현 단계에서 실측해 결과 문서에 적는다.**
체감될 만큼 느리면 그때 캐시·가드를 논의한다 — 지금 미리 만들지 않는다 (`CLAUDE.md` §2-2).

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | **재현 (a) — 클론 직후** `packages/shared/dist` 를 통째로 옮겨 두고 `pnpm --filter be test` | 수정 전: `Cannot find module '@app/shared'` 로 실패 |
| 2 | **재현 (b) — stale dist** `dist/cjs` 에서 `reject-reasons.*` 만 지우고 `pnpm --filter be test` | 수정 전: `ledger.ts` 에서 `Cannot read properties of undefined` — 티켓이 적은 증상과 일치 |
| 3 | **수정 적용 후 (a)** `dist` 삭제 → `pnpm --filter be test` | shared 가 먼저 빌드되고 테스트 통과 |
| 4 | **수정 적용 후 (b)** `dist` 삭제 → `pnpm --filter be test:e2e` 단독 | 동일. **완료 기준 2** |
| 5 | **루트 경로** `dist` 삭제 → `pnpm test` | 전체 통과. **완료 기준 1** |
| 6 | 빌드 실측 | 3-3 의 중복 빌드 비용을 `time` 으로 재서 결과 문서에 기록 |
| 7 | 린트·타입체크 | MR 직전 `pnpm lint` · `pnpm typecheck` **각 1회** |

> 4·5 는 DB 가 필요하다 (`test:e2e` 가 `prisma/db-sync.mts .env.test` 를 탄다).
> 로컬 인프라가 안 뜨면 실행하지 못한 검증으로 결과 문서에 **명시**한다.
> `pnpm install` 부터 다시 하는 완전한 "깨끗한 클론" 재현은 하지 않는다 — `dist` 삭제가
> 같은 조건을 만들고, 워크스페이스 재설치는 다른 파트 작업 환경을 건드린다.

---

## 5. 하지 않을 것

1. **루트 `package.json` 수정.** 3-1 대로 `be` 쪽만 고치면 완료 기준이 다 채워진다.
2. **`pnpm dev` / `be start:dev` 의 같은 결함 수정.** 개발 서버도 shared 를 빌드하지 않아 똑같이
   깨질 수 있지만, 이 티켓의 완료 기준은 테스트 경로만 말한다. **보고만 하고 고치지 않는다** —
   필요하면 별도 티켓.
3. **`packages/shared/dist/` 루트에 남아 있는 옛 산출물 정리.** 현재 `dist/eip712.js` 등이
   `dist/cjs/` 와 별개로 루트에 남아 있다 (옛 빌드 레이아웃 잔재 — `mock-payment` 가 없는 것으로 보아
   오래됐다). `exports` 맵이 `dist/cjs` · `dist/esm` 만 가리키므로 무해하다. **보고만 한다.**
4. **CI 파이프라인 신설.** 2-3 의 사실은 보고만 한다.
5. **shared 빌드에 `incremental` 도입 등 최적화.** 3-3 실측 결과를 보고 판단할 문제다.
6. **`ledger.ts` 를 비롯한 `be` 소스 코드 변경.** 이 티켓은 코드 결함이 아니다.

---

## 6. 예상 변경 파일

| 파일 | 변경 |
|---|---|
| [`be/package.json`](../../../be/package.json) | `test` · `test:e2e` 두 스크립트 앞에 shared 빌드 추가 |
| `docs/plan/backend/S15P21A503-519-build-shared-before-test.md` | 이 문서 |
| `docs/result/backend/S15P21A503-519-build-shared-before-test.md` | 결과 문서 |

---

## 7. 열린 질문 — **결정 완료** (2026-09-11)

| # | 결정 |
|---|---|
| 7-1 | **(A) `test` · `test:e2e` 만.** 빌드 비용 실측 후 확정 (결과 문서 §4) |
| 7-2 | **`chore` 유지.** 브랜치·커밋 모두 |
| 7-3 | 보고자(이예준)가 직접 진행. 담당자 필드는 그대로 둔다 |

### 7-1. `test:watch` · `test:cov` · `test:debug` 도 빌드를 앞세울까?

셋 다 같은 함정을 그대로 갖고 있다. 다만 완료 기준에 없고, `test:watch` 는 매 재시작마다 빌드가
끼어 개발 흐름이 느려질 수 있다.

- **(A) 추천 — `test` · `test:e2e` 만 고친다.** 완료 기준 그대로. 최소 변경.
- (B) `test:cov` 까지 포함한다 (CI·리포트 용도라 watch 와 성격이 다르다).
- (C) 넷 다 고친다.

### 7-2. 브랜치·커밋 타입을 `chore` 로 잡았다

`package.json` 스크립트 = 빌드 설정 유지보수라고 보아 `chore/` · `chore:` 로 잡았다.
"깨진 것을 고친다"에 무게를 두면 `bugfix/` · `fix:` 도 성립한다. **바꿔야 하면 지금 말해 달라** —
브랜치는 이미 `chore/S15P21A503-519-build-shared-before-test` 로 만들었다.

### 7-3. 티켓 담당자가 이정태다

보고자는 이예준, 담당자 필드는 이정태다. 내가 지금 작업하는 것이 맞는지, 아니면 담당자를
옮겨야 하는지 확인이 필요하다. 계획서 머리말의 `담당` 은 일단 실제 작업자 기준으로 적었다.

---

## 8. 별도 보고 (이 티켓에서 고치지 않음)

1. `pnpm dev` · `be start:dev` 도 shared 를 빌드하지 않는다 (5-2).
2. 저장소에 CI 파이프라인 정의가 없다. 루트 `CLAUDE.md` §5 의 *"CI도 같은 명령을 쓴다"* 서술과
   실제가 다르다 (2-3). 문서 갱신 또는 CI 신설이 필요하다.
3. `packages/shared/dist/` 루트에 옛 빌드 잔재가 남아 있다 (5-3).
