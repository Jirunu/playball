# [S15P21A503-231] @app/shared 를 프론트엔드에서 쓸 수 있게 만들기 — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-231](https://ssafy.atlassian.net/browse/S15P21A503-231) — `[BE] @app/shared 를 프론트엔드에서 사용할 수 있게 만들기` |
| **브랜치** | `chore/S15P21A503-231-shared-fe-consumable` (from `develop` @ `5d5b672`) |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **담당** | 이예준 · 우선순위 **High** · SP 2 |
| **완료 기준** | fe 소스에서 `@app/shared` 값을 import 한 상태로 `fe:build` · `fe:typecheck` · **`fe:dev`(브라우저 로드)** · `build` · `test` 가 전부 통과 |

---

## 1. 왜 이 작업이 필요한가

`packages/shared/package.json` 은 스스로를 이렇게 설명한다.

> "FE·BE·컨트랙트가 함께 쓰는 상수와 순수 함수"

**그런데 FE 경로는 한 번도 실행된 적이 없다.** `-164` 회신에서 프론트에 "이거 쓰세요" 라고
안내하려다 발견했다.

### 1-1. 착수 전에 직접 측정했다

추측하지 않고 실제로 fe 에 의존성을 넣고 import 해서 돌려 봤다. **모두 되돌렸고 작업
트리는 깨끗하다.**

| 경로 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | ✅ 통과 — `.d.ts` 만 보므로 문제없음 |
| `pnpm --filter fe build` | ✅ 통과 — rolldown 이 CJS 를 변환해 준다 |
| **`pnpm --filter fe dev`** | ❌ **브라우저에서 즉시 실패** |

### 1-2. 왜 dev 만 죽나 — 링크된 워크스페이스 의존성은 사전 번들되지 않는다

dev 서버가 `main.tsx` 를 변환한 결과를 실제로 받아 봤다. **`react` 와 `@app/shared` 의
처리가 다르다.**

```js
// react — node_modules 의존성. 사전 번들되어 CJS interop 이 적용됐다
import __vite__cjsImport1_react from "/node_modules/.vite/deps/react.js?v=531d02bd";
const StrictMode = __vite__cjsImport1_react["StrictMode"];

// @app/shared — 링크된 워크스페이스 의존성. 원본이 그대로 나간다
import { BET_STATUSES, buildEip712Domain, issueNonce }
  from "/@fs/C:/Users/SSAFY/.../packages/shared/dist/index.js";
```

그리고 그 `/@fs/...` 가 실제로 내려주는 내용:

```js
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BET_STATUSES = ... ;
var eip712_1 = require("./eip712");
```

**ESM 구문 0줄, CJS 6줄.** 브라우저는 `BET_STATUSES` 라는 export 를 찾지 못하고 **링크
단계에서 죽는다.** 코드가 한 줄도 실행되기 전이다.

### 1-3. 이 조합이 가장 나쁘다 — CI 는 초록불인데 로컬만 깨진다

`.gitlab-ci.yml` 이 부르는 것은 `fe:build` 이고 그건 **통과한다.** 개발자가 `fe:dev` 를
띄웠을 때만 죽는다. 즉 **파이프라인이 절대 못 잡는 고장**이다.

### 1-4. `-154` 의 가정이 어디서 틀렸나

`packages/shared/tsconfig.json` 주석에 근거가 적혀 있다.

> CJS 로 낸다. be 와 contracts 가 moduleResolution: node 이므로 ESM 만 내면 require 하지
> 못한다. **fe(Vite·ESM)는 번들러가 CJS 를 interop 해 주므로 이쪽이 셋 다 만족하는 유일한
> 조합이다.**

**FE 를 빠뜨린 게 아니라, "Vite 가 알아서 해준다" 고 가정한 것이다.** 그 가정은 절반만
맞았다 — **빌드는 해 주고 dev 서버는 안 해 준다.** 검증하지 않았기 때문에 반쪽인 줄
몰랐다.

---

## 2. 현재 상태 — 막는 것 셋

| # | 문제 | 근거 |
|---|---|---|
| 1 | **`fe/package.json` 에 `@app/shared` 선언이 없다** | `be` 는 `"@app/shared": "workspace:*"` + `seed.ts` 에서 사용. fe 는 선언 자체가 없다 |
| 2 | **`dist/` 가 gitignore 인데 fe 경로에서 빌드되지 않는다** | `.gitignore:6`. 루트 `build` 는 `--filter @app/shared build` 인데 `fe:dev`·`fe:build` 가 안 부른다 → 클론 직후 `dist` 없음 |
| 3 | **CJS 만 낸다** | §1-2 |

소비자 현황도 확인했다 — **`contracts` 는 `@app/shared` 를 쓰지 않는다.** 실제 소비자는
`be`(CJS, `moduleResolution: node`)와 **앞으로의 `fe`**(ESM, `moduleResolution: bundler`)
둘이다.

---

## 3. 무엇을 할 것인가

### 3-1. 방식 — dual 출력 + `exports` 맵

`fe/tsconfig.app.json` 이 **`"moduleResolution": "bundler"`** 라서 `exports` 맵을
존중한다. 따라서 조건부 export 하나로 두 소비자를 모두 만족시킬 수 있다.

```jsonc
"exports": {
  ".": {
    "types":   "./dist/types/index.d.ts",
    "import":  "./dist/esm/index.js",   // fe (Vite)
    "require": "./dist/cjs/index.js"    // be
  }
}
```

**dual package hazard 처리** — `packages/shared` 에 `"type"` 필드가 없어 `.js` 는 CJS 로
해석된다. ESM 산출물 디렉터리에 `{"type":"module"}` 짜리 `package.json` 을 두거나 확장자를
`.mjs` 로 낸다. **구현 시 실제로 양쪽을 로드해 확인한다.**

| 파일 | 변경 |
|---|---|
| `packages/shared/tsconfig.build.json` | CJS 출력 (기존) |
| `packages/shared/tsconfig.build.esm.json` | **신규** — ESM 출력 |
| `packages/shared/package.json` | `exports` 맵 · `build` 스크립트가 둘 다 냄 |
| `fe/package.json` | **한 줄만** — `"@app/shared": "workspace:*"` |
| 루트 `package.json` | `fe:dev`·`fe:build` 가 shared 빌드를 먼저 부르도록 |
| `packages/shared/tsconfig.json` 주석 | §1-4 의 틀린 근거를 사실로 교체 |

### 3-2. 왜 `optimizeDeps.include` 로 하지 않나

`fe/vite.config.ts` 에 `optimizeDeps: { include: ['@app/shared'] }` 한 줄을 넣으면 Vite 가
링크된 의존성도 사전 번들한다. **한 줄이라 훨씬 싸다.** 그런데 택하지 않는다.

| | dual 출력 | `optimizeDeps.include` |
|---|---|---|
| 고치는 위치 | **내 패키지** | **남의 파트(fe) 설정** |
| 성격 | 패키지가 스스로 ESM 을 제공 | 소비자가 우회 설정을 떠안음 |
| 다음 소비자 | 그냥 됨 | 소비자마다 같은 우회를 반복 |

**결함은 "브라우저용이라 주장하는 패키지가 ESM 을 안 낸다" 는 쪽에 있다.** 소비자에게
우회를 시키는 것은 원인이 아니라 증상을 덮는 것이다. fe 는 의존성 한 줄만 추가한다.

### 3-3. 빌드 순서 (막는 것 #2)

`dist/` 가 없으면 아무것도 안 되므로 `fe:dev`·`fe:build` 가 shared 빌드에 의존하게 한다.
`pnpm --filter @app/shared build && pnpm --filter fe dev` 형태로 루트 스크립트에서 엮는다.
**turbo 같은 새 도구를 넣지 않는다** — 워크스페이스가 넷뿐이고 의존 관계가 하나다.

---

## 4. 검증 — dev 서버를 반드시 포함한다

**이 티켓이 존재하는 이유가 "빌드만 확인했기 때문" 이다.** 같은 실수를 반복하지 않는다.

| # | 단계 | 확인 방법 |
|---|---|---|
| ① | **고치기 전에 실패 재현** | fe 에 import 를 넣고 `fe:dev` 로 `/src/main.tsx` 를 받아 CJS 가 그대로 나오는 것을 확인 (§1-2 에서 이미 함) |
| ② | ESM 산출물이 진짜 ESM 인가 | `dist/esm/index.js` 에 `export` 가 있고 `require(` 가 없는지 |
| ③ | CJS 산출물이 안 깨졌나 | `node -e "require('@app/shared')"` 로 실제 로드 |
| ④ | **`fe:dev` 에서 ESM 이 나오는가** | dev 서버를 띄우고 `/src/main.tsx` 를 curl → 해석된 경로를 다시 curl → **`export` 구문이 보여야 한다** |
| ⑤ | `fe:build` · `fe:typecheck` | 통과 |
| ⑥ | be 회귀 | `pnpm test` (seed.ts 가 CJS 로 계속 로드되는지 포함) |
| ⑦ | 클론 직후 재현 | `dist` 를 지우고 `pnpm fe:build` 가 통과하는지 |
| ⑧ | MR 직전 1회 | `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` |

④가 이 티켓의 실제 증거다. ⑤만 보면 **지금도 통과하므로** 아무것도 증명하지 못한다.

---

## 5. 하지 않을 것

- ❌ **`fe/vite.config.ts` 를 건드리지 않는다** — §3-2
- ❌ **`fe/package.json` 에 의존성 한 줄 외에 아무것도 안 한다** — 다른 파트 영역
- ❌ **fe 소스에 영구적인 import 를 남기지 않는다** — 검증용은 확인 후 되돌린다.
  실제 사용은 FE 담당자가 필요할 때 한다
- ❌ **be 를 ESM 으로 바꾸지 않는다** — NestJS CommonJS 전제를 뒤집는 큰 변경이다
- ❌ **turbo·nx 같은 빌드 오케스트레이터를 넣지 않는다** — §3-3
- ❌ 공개 표면(export 목록)을 바꾸지 않는다. 이 티켓은 **포장 방식만** 바꾼다

---

## 6. 열린 질문

### 6-1. fe 에 검증용 import 를 남길까, 지울까

완료 기준을 "fe 에서 import 한 상태로 통과" 로 잡았는데, **머지 후 그 import 를 남기면**
fe 에 쓰지도 않는 코드가 생기고, **지우면** 다음에 누가 깨뜨려도 CI 가 못 잡는다.

세 갈래다.

1. **검증만 하고 지운다** ← 기본. 다른 파트 코드에 내 흔적을 안 남긴다
2. fe 에 작은 테스트를 남긴다 — fe 에 테스트 러너가 있는지 확인 필요
3. FE 담당자가 실제로 쓸 때까지 미룬다 — 그때 또 막히면 이 티켓이 헛일이 된다

**1번으로 가되, 되돌리기 전에 §4 ④를 반드시 통과시키고 그 로그를 결과 문서에 남기려
합니다.** 괜찮을까요?
