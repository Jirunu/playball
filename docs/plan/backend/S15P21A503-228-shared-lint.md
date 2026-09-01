# [S15P21A503-228] packages/shared lint·format 검사 작업 계획

| | |
|---|---|
| **티켓** | [S15P21A503-228](https://ssafy.atlassian.net/browse/S15P21A503-228) — `[BE] packages/shared 에 lint·format 검사 붙이기` |
| **브랜치** | `chore/S15P21A503-228-shared-lint` |
| **담당** | 이예준 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **우선순위 · SP** | Medium · 1 |

**완료 기준** — 포맷이나 린트 규칙을 어긴 파일이 있으면 루트 `pnpm lint` 가 실패한다.
CI 가 `pnpm lint` 를 부르므로 자동으로 잡힌다.

---

## 2. 왜 이 작업이 필요한가

**이미 새어 나갔다.** `-227` 의 MR !74 로 prettier 미적용 파일 3개가 `develop` 에 머지됐다.
`-154` 결과 문서에 "남은 위험" 으로 적어 둔 공백이 그대로 발생한 것이다.

손으로 `prettier --write` 를 돌려 고쳤지만, **도구가 막지 않으면 반복된다.** 실제로 그때
`pnpm lint` 는 통과했다 — 검사 대상이 아니었으니까.

---

## 3. 현재 상태

### 3-1. 루트 `pnpm lint` 가 보는 것은 `be` 뿐이다

```json
"lint": "pnpm --filter be lint"
```

| 워크스페이스 | lint 스크립트 | 루트 `pnpm lint` 가 부르나 |
|---|---|---|
| `be` | `eslint` | ✅ |
| `fe` | `oxlint` | ❌ (자체 스크립트는 있다) |
| `contracts` | **없음** | ❌ |
| **`packages/shared`** | **없음** | ❌ ← 이 티켓 |

`.gitlab-ci.yml` 을 확인했다. **`pnpm lint` 가 CI 의 유일한 린트 단계다.** 그리고 CI 의
`rules.changes` 에는 `packages/**/*` 가 들어 있다 — **파이프라인은 도는데 검사는 안 하는**
상태였다.

### 3-2. `be` 는 포맷을 ESLint 로 강제한다 ← 설계에 영향

`be` 에는 포맷 **검사** 스크립트가 없다. `format` 은 `--write` 뿐이다. 그런데도 포맷이 지켜지는
이유는 `eslint.config.mjs` 가 `eslint-plugin-prettier` 를 물고 있어서다.

```js
eslintPluginPrettierRecommended,
rules: { 'prettier/prettier': ['error', { endOfLine: 'auto' }] }
```

즉 **포맷 위반이 ESLint 에러로 나온다.** 검사 장치를 둘(eslint + prettier --check) 만들 이유가
없다 — ESLint 하나면 포맷까지 따라온다.

### 3-3. `packages/shared` 에는 eslint 가 설치조차 안 돼 있다

`devDependencies` 는 `@types/jest` · `ethers` · `jest` · `ts-jest` · `typescript` 뿐이다.
pnpm 은 워크스페이스별로 `node_modules` 를 격리하므로, 락파일에 있어도 이 패키지에서는
`eslint` 를 실행할 수 없다.

### 3-4. 사전 측정 — 위반 0건

후보 설정을 임시로 넣고 실제로 돌려 봤다(측정 후 되돌렸다).

```
검사한 파일: 10 개
에러: 0 / 경고: 0
```

일부러 위반을 심어 규칙이 실제로 도는지도 확인했다 — `prettier/prettier` 와
`@typescript-eslint/no-explicit-any` 가 정상적으로 잡았다.

**즉 기존 코드를 고칠 일이 없다.** 설정을 붙이는 작업만 남는다. SP 1이 맞다.

---

## 4. 무엇을 할 것인가

### 4-1. `be` 설정을 복사하되 완화 규칙은 가져오지 않는다

`be/eslint.config.mjs` 는 세 규칙을 낮춰 놓았다.

```js
'@typescript-eslint/no-explicit-any': 'off',
'@typescript-eslint/no-floating-promises': 'warn',
'@typescript-eslint/no-unsafe-argument': 'warn',
```

**`packages/shared` 에는 이 완화를 넣지 않는다.** 셋을 켠 채로 위반이 0건인 것을 §3-4에서
확인했다. 라이브러리는 세 파트가 함께 쓰는 코드라 소비자보다 엄격한 편이 낫고, 이미 `tsconfig`
에서도 `noUncheckedIndexedAccess` 를 소비자보다 강하게 잡아 두었다.

**설정을 공통 파일로 뽑지 않는다.** 두 설정이 실제로 달라야 하므로(위 완화 + `be` 의
`sourceType: 'commonjs'` · `src/generated/**` 무시) 지금 추상화하면 오히려 예외 처리가 는다.
**세 번째 패키지가 생기면 그때 뽑는다.**

### 4-2. 고칠 파일

```text
packages/shared/eslint.config.mjs   신규  be 설정 기반 · 완화 규칙 제외
packages/shared/package.json        수정  lint 스크립트 + devDependencies 7개
package.json (루트)                  수정  lint 가 shared 도 부르게
pnpm-lock.yaml                      수정  devDependencies 반영
```

**새 의존성이 저장소에 들어오지는 않는다.** `eslint` · `typescript-eslint` ·
`eslint-plugin-prettier` · `eslint-config-prettier` · `@eslint/js` · `globals` · `prettier`
일곱 개 모두 이미 `be` 를 통해 락파일에 있고, 버전도 `be` 와 같은 것을 쓴다.

### 4-3. 루트 배선은 명시적 필터로

```json
"lint": "pnpm --filter be --filter @app/shared lint"
```

`pnpm -r lint` 로 바꾸지 않는다. 그러면 **`fe` 의 `oxlint` 까지 루트 `pnpm lint` 에 딸려 들어와
다른 파트의 CI 체감이 바뀐다.** 이 티켓은 `packages/shared` 를 덮는 것이 목적이다.

---

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| lint 가 실제로 파일을 본다 | `pnpm --filter @app/shared lint` → 10개 파일 검사, 0건 |
| **포맷 위반을 잡는다** | 공백을 흐트러뜨린 파일을 만들어 `pnpm lint` 실패 확인 후 되돌림 |
| **타입 규칙을 잡는다** | `any` 를 넣어 `no-explicit-any` 로 실패 확인 후 되돌림 |
| 루트에서 함께 돈다 | `pnpm lint` 가 `be` 와 `@app/shared` 둘 다 실행 |
| 기존 검사 무회귀 | `pnpm typecheck` · `pnpm test` · `pnpm depcruise` |
| 락파일이 깨지지 않는다 | `pnpm install --frozen-lockfile` 통과 |

> **일부러 깨뜨려 보는 두 단계가 이 티켓의 핵심이다.** 설정을 붙였는데 아무것도 안 잡으면
> 지금과 같은 상태이고, 그건 통과하는 초록불이 하나 늘어난 것뿐이다.

---

## 6. 하지 않을 것

- **`fe` 와 `contracts` 를 건드리지 않는다.** 루트 lint 가 그 둘도 검사하지 않지만
  (`fe` 는 자체 `oxlint`, `contracts` 는 lint 스크립트 자체가 없다) **다른 파트 영역**이다.
  관찰만 티켓에 적어 두었고, 넓히려면 별도 논의가 필요하다.
- **`be/eslint.config.mjs` 를 고치지 않는다.** 완화 규칙 셋은 `be` 의 판단이고, 이 티켓이
  그걸 재심할 자리가 아니다.
- **공통 ESLint 설정을 뽑지 않는다** (§4-1).
- **`prettier --check` 스크립트를 따로 만들지 않는다.** ESLint 가 포맷까지 잡는다 (§3-2).
- **CI 를 고치지 않는다.** `.gitlab-ci.yml` 이 이미 `pnpm lint` 를 부르므로 루트 스크립트만
  바꾸면 따라온다.
- **기존 코드를 포맷하지 않는다.** 위반이 0건이다 (§3-4).

---

## 7. 열린 질문 — 없음

사전 측정으로 "붙이면 무엇이 깨지나" 가 답해졌다(0건). 설정 공유 여부는 §4-1에서 근거와 함께
정했고, 세 번째 패키지가 생기는 시점을 뽑는 기준으로 남겼다.
