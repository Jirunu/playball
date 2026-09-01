# [S15P21A503-228] packages/shared lint·format 검사 결과

| | |
|---|---|
| **티켓** | [S15P21A503-228](https://ssafy.atlassian.net/browse/S15P21A503-228) — `[BE] packages/shared 에 lint·format 검사 붙이기` |
| **브랜치** | `chore/S15P21A503-228-shared-lint` |
| **계획서** | [`docs/plan/backend/S15P21A503-228-shared-lint.md`](../../plan/backend/S15P21A503-228-shared-lint.md) |
| **담당** | 이예준 |

**한 줄 결과** — `packages/shared` 에 ESLint 를 붙이고 루트 `pnpm lint` 가 그것도 부르게 했다.
**포맷 위반과 타입 규칙 위반이 실제로 CI 를 실패시키는지 일부러 깨뜨려 확인했다.**

---

## 0. 이 문서를 읽는 사람에게

이 티켓은 새 기능이 아니라 **구멍을 막는 작업**이다. 그 구멍이 실제로 무엇을 통과시켰는지부터
알아야 왜 이걸 했는지가 보인다.

`-227` 의 MR !74 로 **prettier 미적용 파일 3개가 `develop` 에 머지됐다.** 그때 `pnpm lint` 는
통과했다 — `packages/shared` 가 검사 대상이 아니었기 때문이다.

더 나쁜 것은 이게 예상됐던 일이라는 점이다. `-154` 결과 문서가 이미 "남은 위험" 으로 적어
두었다.

> **ESLint 가 걸려 있지 않다** — 루트 `pnpm lint` 는 `pnpm --filter be lint` 라서
> `packages/shared` 를 검사하지 않는다. (…) 별도 티켓 판단이 필요하다

적어 두기만 하고 막지는 않았더니 두 티켓 뒤에 그대로 새어 나갔다.

---

## 1. 구조 — 무엇이 생겼나

```text
packages/shared/eslint.config.mjs   신규  be 설정 기반 · 완화 규칙 제외
packages/shared/package.json        수정  lint · lint:fix 스크립트 + devDependencies 7개
package.json (루트)                  수정  lint 가 shared 도 부르게
pnpm-lock.yaml                      수정  devDependencies 반영
```

### 1-1. 검사 경로

```
CI (.gitlab-ci.yml)
  └─ pnpm lint
       └─ pnpm --filter be --filter @app/shared lint
            ├─ be:              eslint "{src,apps,libs,test,prisma}/**/*.ts"
            └─ @app/shared:     eslint "src/**/*.ts"      ← 이번에 생긴 것
```

`.gitlab-ci.yml` 은 **건드리지 않았다.** 이미 `pnpm lint` 를 부르고 있어 루트 스크립트만
바꾸면 따라온다. CI 의 `rules.changes` 에도 `packages/**/*` 가 이미 들어 있었다 —
**파이프라인은 돌면서 검사만 안 하던** 상태였다.

---

## 2. 코드 — 무엇을 왜 그렇게 했나

### 2-1. 검사 장치를 하나만 만들었다

티켓 체크리스트는 "format 검사" 와 "eslint" 를 따로 적었는데, **하나로 합쳤다.**

`be` 를 보니 포맷 **검사** 스크립트가 없었다. `format` 은 `--write` 뿐인데도 포맷이 지켜지는
이유는 `eslint-plugin-prettier` 가 포맷 위반을 **ESLint 에러로** 내기 때문이다.

```js
eslintPluginPrettierRecommended,
rules: { 'prettier/prettier': ['error', { endOfLine: 'auto' }] }
```

`prettier --check` 를 따로 두면 같은 것을 두 번 검사하고, 둘이 어긋날 여지만 생긴다.

### 2-2. `be` 의 완화 규칙을 가져오지 않았다

`be/eslint.config.mjs` 는 셋을 낮춰 두었다.

```js
'@typescript-eslint/no-explicit-any': 'off',
'@typescript-eslint/no-floating-promises': 'warn',
'@typescript-eslint/no-unsafe-argument': 'warn',
```

**`packages/shared` 에는 넣지 않았다.** 착수 전 측정에서 셋을 켠 채로도 위반이 0건이었다.
이 패키지는 FE·BE·컨트랙트가 함께 쓰는 코드라 소비자보다 엄격한 편이 낫고, `tsconfig` 에서도
이미 `noUncheckedIndexedAccess` 를 소비자보다 강하게 잡아 두었다.

`no-explicit-any` 가 켜져 있는 것은 실제로 확인했다 — §3 의 검증 ④ 가 그것이다.

### 2-3. 공통 설정으로 뽑지 않았다

두 설정이 **실제로 달라야 한다.** 위 완화 셋에 더해 `be` 는 `sourceType: 'commonjs'` 이고
`src/generated/**`(Prisma 생성물)를 무시한다. 지금 공통 파일로 뽑으면 공유하는 부분보다
예외 처리가 더 길어진다.

**세 번째 패키지가 생기면 그때 뽑는다** — 그 기준을 설정 파일 주석에 적어 두었다.

### 2-4. 루트 배선은 명시적 필터로

```json
"lint": "pnpm --filter be --filter @app/shared lint"
```

`pnpm -r lint` 로 바꾸지 않았다. 그러면 **`fe` 의 `oxlint` 까지 루트 `pnpm lint` 에 딸려
들어와** 다른 파트의 CI 체감이 바뀐다. 이 티켓의 목적은 `packages/shared` 를 덮는 것이다.

### 2-5. `dist/` 를 무시한다

`dist` 는 `tsc` 생성물이다. 검사하면 소스와 같은 지적이 두 번 나오고, 생성물을 사람이 고칠
일도 없다.

---

## 3. 검증 결과

**설정을 붙였는데 아무것도 안 잡으면 통과하는 초록불이 하나 늘어난 것뿐이다.** 그래서
일부러 깨뜨려 보는 단계를 넣었다.

| # | 검증 | 결과 |
|---|---|---|
| ① | 정상 상태에서 shared lint | ✅ 통과 (10개 파일, 0건) |
| ② | 루트 `pnpm lint` 가 둘을 부른다 | ✅ `Scope: 2 of 5 workspace projects` |
| ③ | **포맷 위반을 심으면 실패한다** | ✅ `exit=1` · `Delete ··· prettier/prettier` |
| ④ | **`any` 를 심으면 실패한다** | ✅ `exit=1` · `no-explicit-any` 2건 |
| ⑤ | 되돌린 뒤 전부 통과 | ✅ |

③④ 는 확인 후 원상복구했다.

```powershell
pnpm lint                       # 통과 (be + @app/shared)
pnpm typecheck                  # 4개 워크스페이스 전부
pnpm --filter @app/shared test  # 50 passed
pnpm --filter be test           # 57 passed
pnpm depcruise                  # no violations (72 modules / 186 deps)
pnpm install --frozen-lockfile  # 락파일 무결
```

### 3-1. 새 의존성이 저장소에 들어오지 않았다

추가한 일곱 개(`eslint` · `typescript-eslint` · `eslint-plugin-prettier` ·
`eslint-config-prettier` · `@eslint/js` · `globals` · `prettier`)는 모두 이미 `be` 를 통해
락파일에 있던 것이다. **버전 문자열도 `be/package.json` 에서 그대로 읽어 왔다** — 손으로
적으면 두 패키지가 다른 버전으로 갈라질 수 있다.

---

## 4. 아직 안 끝난 것 · 남은 위험

### 4-1. 루트 lint 가 여전히 안 보는 곳

이 티켓은 `packages/shared` 만 덮었다.

| 워크스페이스 | lint 스크립트 | 루트 `pnpm lint` 가 부르나 |
|---|---|---|
| `be` | eslint | ✅ |
| **`packages/shared`** | eslint | ✅ ← 이번에 |
| `fe` | oxlint | ❌ — 자체 스크립트는 있다 |
| `contracts` | **없음** | ❌ |

**다른 파트 영역이라 건드리지 않았다.** `fe` 는 `oxlint` 라는 다른 도구를 쓰고 그쪽 컨벤션이
따로 있으며, `contracts` 는 lint 스크립트 자체가 없어 새로 만드는 결정이 필요하다.
넓히려면 각 파트와 논의가 있어야 한다.

`contracts` 는 CI 의 `rules.changes` 에 들어 있으므로, `packages/shared` 와 똑같이
**파이프라인은 돌면서 린트는 안 되는** 상태다.

### 4-2. 남은 위험

| 위험 | 내용 |
|---|---|
| **설정이 두 벌이다** | `be` 와 `packages/shared` 의 ESLint 설정이 따로 산다. 한쪽 규칙을 고치면서 다른 쪽을 빠뜨릴 수 있다. 지금은 의도한 선택이지만(§2-3) 세 번째 패키지가 생기면 뽑아야 한다 |
| **`.prettierrc` 도 세 벌이다** | `be` · `fe` · `packages/shared` 가 각자 갖고 있다. 내용은 같지만(`singleQuote` · `trailingComma`) 갈라지면 포맷이 파일마다 달라진다 |
| **`test` 디렉터리가 없다** | `be` 의 lint 글롭은 `{src,apps,libs,test,prisma}` 인데 shared 는 `src` 뿐이다. 지금은 스펙이 `src` 안에 있어 맞지만, 나중에 `test/` 를 만들면 글롭을 함께 넓혀야 한다 |

### 4-3. 실제 소요

SP 1(1~2시간) 안에서 끝났다. **착수 전에 후보 설정으로 한 번 돌려 본 것이 컸다** — 위반이
0건임을 알고 시작해서 "기존 코드를 얼마나 고쳐야 하나" 라는 불확실성이 없었다.

예상 밖이었던 것은 하나 — 티켓 체크리스트가 format 과 lint 를 둘로 적었는데 **하나면
충분했다**는 점이다(§2-1).
