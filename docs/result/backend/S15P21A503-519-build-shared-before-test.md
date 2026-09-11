# [BE] 테스트 실행 전 `@app/shared` 빌드 누락 수정 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-519](https://ssafy.atlassian.net/browse/S15P21A503-519) |
| 브랜치 | `chore/S15P21A503-519-build-shared-before-test` |
| 계획서 | [`docs/plan/backend/S15P21A503-519-build-shared-before-test.md`](../../plan/backend/S15P21A503-519-build-shared-before-test.md) |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) `[DEV-BE] 백엔드 전수 감사 결함 수정` |
| 변경 파일 | [`be/package.json`](../../../be/package.json) 1개 (2줄) |

**한 줄 결과** — `be` 의 `test` · `test:e2e` 스크립트가 실행 전에 `@app/shared` 를 빌드하도록 했다.
완료 기준 2개를 모두 실측으로 확인했고, 비용은 실행당 약 3.5초다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것들

처음 보는 사람을 위해 세 가지만 먼저 잡는다.

**`@app/shared`** — `packages/shared/` 에 있는 워크스페이스 내부 패키지다. FE·BE·컨트랙트가 함께 쓰는
상수와 순수 함수(베팅 상태값, 거절 사유 카탈로그, EIP-712 타입 등)를 모아 둔 곳이다.

**"소스가 아니라 산출물로 소비한다"** — `be` 가 `import ... from '@app/shared'` 를 쓰면 TypeScript
소스(`packages/shared/src/`)를 읽는 게 아니라 **컴파일된 결과물**(`packages/shared/dist/`)을 읽는다.
`packages/shared/package.json` 의 `main` · `exports` 가 `dist/` 를 가리키기 때문이다.

**stale dist** — `dist/` 가 있긴 한데 최신 소스보다 **낡은** 상태. 이게 이 티켓의 핵심이다.
`dist/` 는 `.gitignore` 대상이라 커밋되지 않으므로 각자 로컬에서 빌드해야 하는데,
빌드를 부르는 스크립트가 테스트 경로에 하나도 없었다.

```
be/src/balance/ledger.ts
  │  import { SERVER_REJECT_REASONS } from '@app/shared'
  ▼
be/node_modules/@app/shared          ← symlink → packages/shared/
  │  package.json "main": "./dist/cjs/index.js"
  ▼
packages/shared/dist/cjs/index.js    ← 여기가 낡으면 be 테스트가 죽는다
                                        (그런데 이걸 빌드하는 곳이 없었다)
```

---

## 1. 구조 — 무엇이 어디에 생겼는가

새로 생긴 파일은 문서 2개뿐이다. 코드 변경은 스크립트 2줄이다.

```
S15P21A503/
├── be/
│   └── package.json                                  ← 수정 (scripts 2줄)
└── docs/
    ├── plan/backend/
    │   └── S15P21A503-519-build-shared-before-test.md   ← 신규
    └── result/backend/
        └── S15P21A503-519-build-shared-before-test.md   ← 신규 (이 문서)
```

### 1-1. 수정 전후 — 빌드가 끼어드는 지점

| 명령 | 수정 전 | 수정 후 |
|---|---|---|
| `pnpm --filter be test` | jest | **shared 빌드** → jest |
| `pnpm --filter be test:e2e` | db-sync → jest | **shared 빌드** → db-sync → jest |
| `pnpm test` (루트) | generate → shared test → contracts test → be test → be e2e | 같음. 단 be 의 두 스크립트가 각자 빌드하므로 **빌드가 2회** 낀다 |
| `pnpm --filter be test:watch` · `test:cov` · `test:debug` | jest | **바뀌지 않았다** (§6-2) |

루트 [`package.json`](../../../package.json) 은 **건드리지 않았다.** 루트 `test` 가 `be` 의 두
스크립트를 부르므로 완료 기준 1이 따라온다.

---

## 2. 코드 — 무엇을 왜 그렇게 썼는가

[`be/package.json`](../../../be/package.json) 의 diff 전부다.

```diff
-    "test": "jest",
+    "test": "pnpm --filter @app/shared build && jest",
     "test:watch": "jest --watch",
     "test:cov": "jest --coverage",
     "test:debug": "node --inspect-brk -r tsconfig-paths/register -r ts-node/register node_modules/.bin/jest --runInBand",
-    "test:e2e": "node prisma/db-sync.mts .env.test && jest --config ./test/jest-e2e.json"
+    "test:e2e": "pnpm --filter @app/shared build && node prisma/db-sync.mts .env.test && jest --config ./test/jest-e2e.json"
```

### 2-1. 왜 `pretest` 훅이 아니라 `&&` 인가

npm 이라면 `pretest` 스크립트를 넣는 게 관용적이다. **여기서는 쓸 수 없다.**

pnpm 은 `enable-pre-post-scripts` 기본값이 `false` 이고, 이 저장소에는 그 값을 켜는 `.npmrc` 가 없다.

```
$ pnpm config get enable-pre-post-scripts
undefined
```

`pretest` 를 넣었다면 **오류 없이 조용히 안 돌았을 것이다.** 고쳤다고 믿는데 안 고쳐진 상태가
지금보다 나쁘다. 명시적 `&&` 연결이 유일하게 확실한 방법이다.

### 2-2. 왜 `be` 쪽에 넣었나 (루트가 아니라)

완료 기준 2가 `pnpm --filter be test:e2e` **단독 실행**을 요구한다. 루트 `test` 에만 빌드를 붙이면
이 경로는 그대로 깨진 채 남는다. 반대로 `be` 에 넣으면 루트 `test` 가 `be` 의 스크립트를 부르므로
완료 기준 1이 자동으로 따라온다. 둘 다 채우는 지점은 `be` 뿐이다.

### 2-3. 왜 jest `moduleNameMapper` 로 소스를 직접 읽지 않았나

`@app/shared` 를 `packages/shared/src/index.ts` 로 매핑하면 빌드 자체가 불필요해지고 더 빠르다.
채택하지 않은 이유는 **테스트가 실제 배포 산출물을 검증하지 않게 되기 때문**이다.

`shared` 는 CJS·ESM 두 벌을 내고([S15P21A503-231](https://ssafy.atlassian.net/browse/S15P21A503-231)),
`noUncheckedIndexedAccess` 를 켠 자체 tsconfig 로 빌드된다. 이걸 `be` 의 느슨한 tsconfig 로 소스부터
다시 컴파일하면 런타임과 테스트의 해석 경로가 갈린다. e2e 는 특히 프로덕션과 같은 해석을 타야 한다.
이번 티켓이 잡으려는 결함이 바로 "테스트가 실제 소비 경로를 안 탄다"는 것이라, 그 경로를
우회하는 해법은 방향이 반대다.

---

## 3. 검증 결과 — 실제로 돌린 것

### 3-1. 수정 **전** 재현 — 두 가지 고장 모두 확인

**(a) 깨끗한 클론 상황** (`packages/shared/dist` 통째로 삭제)

```
$ rm -rf packages/shared/dist && pnpm --filter be test

    Cannot find module '@app/shared' from 'modules/betting-events/betting-events.service.spec.ts'
    Cannot find module '@app/shared' from 'modules/raffle-events/raffle-draw.service.ts'
    ...
Test Suites: 24 failed, 30 passed, 54 total
```

**(b) stale dist** — [S15P21A503-458](https://ssafy.atlassian.net/browse/S15P21A503-458) 이전 상태를
정확히 모사했다. `src/index.ts` 에서 `reject-reasons` 재수출 블록만 빼고 빌드한 뒤
**소스는 즉시 `git checkout` 으로 복원**했다.

```
$ pnpm --filter be test

    TypeError: Cannot read properties of undefined (reading '0')
      at Object.<anonymous> (balance/ledger.ts:90:23)
Test Suites: 14 failed, 40 passed, 54 total
```

`ledger.ts:90` 스택 프레임이 26회 찍혔다. **티켓이 말한 오진 유발 증상 그대로다** — 원장 코드
회귀처럼 보이지만 실제로는 빌드 파이프라인 결함이다.

> 티켓 본문은 `reading 'code'` 로 적었는데 실측은 `reading '0'` 이다. `SERVER_REJECT_REASONS`
> 배열 자체가 `undefined` 라서 인덱스 접근에서 먼저 터진 것이고, 원인과 위치는 동일하다.

### 3-2. 수정 **후** — 완료 기준 2개 모두 충족

각 단계는 **매번 `rm -rf packages/shared/dist` 로 시작**했다. 로그에서 `build:cjs` · `build:esm` 이
테스트보다 먼저 도는 것을 확인했다.

| # | 명령 | 결과 | 소요 |
|---|---|---|---|
| 3 | `pnpm --filter be test` | 54 suites / **1045 tests 통과** | 18.5s |
| 4 | `pnpm --filter be test:e2e` **단독** | 38 suites(3 skipped) / **748 통과**, 29 skipped · 6 todo | 78.4s |
| 5 | `pnpm test` **(루트 전체)** | shared 58 · contracts 196 · be 1045 · e2e 748 — **전부 통과**, 빌드 2회 확인 | 110.3s |

- **완료 기준 1** (`pnpm test` 가 shared 를 먼저 빌드해 통과) → #5 로 충족
- **완료 기준 2** (`pnpm --filter be test:e2e` 단독도 동일) → #4 로 충족

### 3-3. 린트 · 타입체크 — 각 1회

```
$ pnpm lint        → packages/shared: Done / be: Done
$ pnpm typecheck   → contracts: Done / packages/shared: Done / be: Done / fe: Done
```

둘 다 통과. `package.json` 스크립트만 바뀌어 실질 영향은 없지만 MR 전 절차로 실행했다.

---

## 4. 비용 실측 — 계획서 3-3 의 숙제

"매번 3.5초를 낼 가치가 있는가"를 판단하려고 따로 쟀다.

### 4-1. shared 빌드 자체

| 측정 | 시간 |
|---|---|
| `pnpm --filter @app/shared build` — **cold** (dist 삭제 후) | **4.76s** |
| `pnpm --filter @app/shared build` — **warm** (3회: 3.44 / 3.51 / 3.51) | **3.49s** |
| └ `build:cjs` 단독 | 1.51s |
| └ `build:esm` 단독 | 1.73s |
| └ pnpm 프로세스 기동 오버헤드 (호출당) | ~0.6s |

### 4-2. 이 비용은 캐시로 줄일 수 없다

warm 과 cold 차이가 1.3초뿐인 게 단서였다. `tsconfig.build.json` 에 `incremental` 이 없어서인가
싶어 직접 켜고 재 봤다 (scratchpad 로 출력, 실제 설정은 **건드리지 않음**).

```
incremental 1회차 (buildinfo 없음)   1.62s
incremental 2회차 (변경 없음)        1.53s
incremental 3회차 (변경 없음)        1.57s
```

**효과가 없다.** 소스가 7개짜리 패키지라 tsc **기동 시간이 비용의 전부**다. 증분 캐시로 깎을
여지가 없으므로 `incremental` 도입은 의미가 없고, 넣지 않았다.

### 4-3. 비율

| 명령 | 수정 전 (기준선) | 추가되는 빌드 | 증가율 |
|---|---|---|---|
| `pnpm --filter be test` | 22.1s | 3.5s × 1 | +16% |
| `pnpm --filter be test:e2e` | 59.2s | 3.5s × 1 | +6% |
| `pnpm test` (루트) | 85.6s | 3.5s × **2** | +8% |

중복 빌드(루트에서 2회)가 단일 빌드 대비 **추가로 내는 값은 3.5초, 전체의 4%p** 다.
가드나 캐시를 만들 크기가 아니라고 보고 넣지 않았다 (루트 `CLAUDE.md` §2-2).

> ⚠️ **위 "증가율"은 계산값이지 측정값이 아니다.** 이 머신의 실행 간 편차가 빌드 비용보다 크다 —
> `be test` 는 18.5~22.1초, e2e 는 53~78초로 흔들렸다. 수정 전후 전체 시간을 빼서 빌드 비용을
> 분리해 내는 것은 이 편차 안에서 불가능하다. 그래서 빌드만 따로 격리해 잰 4-1 을 근거로 삼았다.

---

## 5. 작업 중 발견해 처리한 것 — 로컬 환경

기준선을 재려고 e2e 를 처음 돌렸을 때 **24개 스위트가 실패**했다.

```
Cannot find module '@nestjs/schedule' from '../src/modules/kbo-games/pregame-collect.scheduler.ts'
```

`@nestjs/schedule` 은 `be/package.json` 에도 `pnpm-lock.yaml` 에도 있는데 로컬 `node_modules` 에만
설치가 빠져 있었다. `pnpm install --frozen-lockfile` (1.8초)로 동기화했고 이후 전부 통과했다.
**저장소 결함이 아니라 로컬 환경이 낡은 것**이었고, `pnpm-lock.yaml` · `package.json` 은 변경되지
않았다(`git status` 확인).

기록해 두는 이유 — 이 티켓이 잡으려는 함정과 **같은 계열**이기 때문이다. 커밋되지 않는
산출물·설치물이 낡아서 테스트가 엉뚱한 이유로 죽는다.

---

## 6. 아직 안 끝난 것 · 남은 위험

### 6-1. 실행하지 못한 검증

**`pnpm install` 부터 다시 하는 진짜 "깨끗한 클론" 재현은 하지 않았다.** `packages/shared/dist`
삭제로 같은 조건을 만들어 대체했다. 워크스페이스 전체 재설치는 다른 파트 작업 환경을 건드리기
때문이다. 완료 기준 1 의 문구("깨끗한 클론에서 `pnpm install` 후")를 문자 그대로 재현한 것은
아니므로, **`dist` 부재 조건은 확인했으나 신규 클론 자체는 미확인**이다.

### 6-2. 이 티켓에서 의도적으로 고치지 않은 것

| 대상 | 상태 |
|---|---|
| `be` 의 `test:watch` · `test:cov` · `test:debug` | **같은 함정이 그대로 남아 있다.** watch 는 재시작마다 3.5초가 붙으면 개발 루프가 느려져 일부러 제외했다 (계획서 7-1 결정 A) |
| `pnpm dev` · `be start:dev` | 개발 서버도 shared 를 빌드하지 않는다. **동일 결함**이지만 이 티켓의 완료 기준은 테스트 경로만 말한다 — 별도 티켓이 필요하다 |
| 저장소 CI | **파이프라인 정의 파일이 없다** (`.gitlab-ci.yml` · `.github/` 둘 다 부재). 루트 `CLAUDE.md` §5 의 *"CI도 같은 명령을 쓴다"* 는 현재 사실과 다르다. CI 가 생기기 전까지 이 수정은 **로컬에서만 효력이 있다** |

### 6-3. 부수적으로 사라진 것 (의도한 변경 아님)

작업 전 `packages/shared/dist/` **루트**에 옛 빌드 레이아웃 잔재가 남아 있었다 (`dist/eip712.js` 등
— `dist/cjs/`·`dist/esm/` 와 별개). 검증하느라 `dist` 를 여러 번 지웠다 재생성하면서 **잔재가
자연히 없어졌다** (현재 `dist/` 직속 파일 0개, `cjs/`·`esm/` 두 디렉터리만 존재).

`dist/` 는 gitignore 대상이라 **저장소에는 아무 영향이 없다.** 다만 다른 팀원 로컬에는 아직 남아
있을 수 있다. `exports` 맵이 `dist/cjs`·`dist/esm` 만 가리키므로 무해하다.
