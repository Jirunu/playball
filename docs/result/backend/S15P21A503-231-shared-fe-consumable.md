# [S15P21A503-231] @app/shared 를 프론트엔드에서 쓸 수 있게 만들기 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-231](https://ssafy.atlassian.net/browse/S15P21A503-231) — `[BE] @app/shared 를 프론트엔드에서 사용할 수 있게 만들기` |
| **브랜치** | `chore/S15P21A503-231-shared-fe-consumable` |
| **계획서** | [`docs/plan/backend/S15P21A503-231-shared-fe-consumable.md`](../../plan/backend/S15P21A503-231-shared-fe-consumable.md) |
| **담당** | 이예준 |

**한 줄 결과** — `@app/shared` 가 CJS·ESM 을 함께 내도록 바꿔, **`vite dev` 에서 브라우저가
링크에 실패하던 문제**를 없앴다. FE 변경은 의존성 한 줄뿐이다.

---

## §0. 이 문서를 읽는 사람에게 — 무엇이 고장나 있었나

`packages/shared` 는 스스로를 "FE·BE·컨트랙트가 함께 쓰는" 패키지라고 설명한다.
**그런데 FE 경로는 한 번도 실행된 적이 없었다.**

증상이 특이하다. **빌드는 되는데 개발 서버만 죽는다.**

| 경로 | 이전 | 지금 |
|---|---|---|
| `pnpm fe:typecheck` | ✅ 통과 | ✅ |
| `pnpm fe:build` | ✅ 통과 | ✅ |
| **`pnpm fe:dev`** | ❌ **브라우저 링크 실패** | ✅ |

**CI 가 부르는 것은 `fe:build` 라 초록불이었다.** 파이프라인이 원리적으로 못 잡는 고장이다.

---

## §1. 구조 — 무엇이 어디에 생겼나

```text
packages/shared/tsconfig.build.esm.json   신규  ESM 출력 설정
packages/shared/tsconfig.json             수정  outDir → dist/cjs · 틀린 근거 주석 교체
packages/shared/package.json              수정  exports 맵 · dual 빌드 스크립트
packages/shared/src/index.ts              수정  상대 경로에 .js 확장자
fe/package.json                           수정  의존성 한 줄
package.json (루트)                        수정  fe:dev·fe:build 가 shared 빌드를 먼저
```

### 1-1. 산출물 구조

```text
packages/shared/dist/
  cjs/   index.js  (require)  + .d.ts     ← be
  esm/   index.js  (export)   + .d.ts     ← fe
         package.json {"type":"module"}
```

### 1-2. 소비자가 갈라지는 지점

```jsonc
"exports": {
  ".": {
    "import":  { "types": "./dist/esm/index.d.ts", "default": "./dist/esm/index.js" },
    "require": { "types": "./dist/cjs/index.d.ts", "default": "./dist/cjs/index.js" }
  }
}
```

| 소비자 | moduleResolution | 고르는 조건 | 받는 파일 |
|---|---|---|---|
| `be` | `node` | `require` | `dist/cjs/index.js` |
| `fe` | **`bundler`** | `import` | `dist/esm/index.js` |

`fe/tsconfig.app.json` 이 `moduleResolution: "bundler"` 라 **`exports` 맵을 존중한다.**
이것이 FE 쪽 설정 우회 없이 해결되는 이유다.

---

## §2. 코드 — 무엇을 왜 그렇게 했나

### 2-1. 진단이 먼저였다 — "Vite 가 알아서 해준다" 가 반쪽이었다

`-154` 가 CJS 만 내기로 한 근거가 tsconfig 주석에 남아 있었다.

> CJS 로 낸다. (…) **fe(Vite·ESM)는 번들러가 CJS 를 interop 해 주므로 이쪽이 셋 다
> 만족하는 유일한 조합이다.**

**FE 를 빠뜨린 게 아니라 검증하지 않은 가정이었다.** 실제로 재현해 보니 절반만 맞았다.

dev 서버가 `main.tsx` 를 변환한 결과를 받아 보면 `react` 와 처리가 다르다.

```js
// react — node_modules 의존성. 사전 번들되어 CJS interop 이 적용됐다
import __vite__cjsImport1_react from "/node_modules/.vite/deps/react.js?v=531d02bd";

// @app/shared — 링크된 워크스페이스 의존성. 원본이 그대로 나간다
import { BET_STATUSES } from "/@fs/.../packages/shared/dist/index.js";
```

그 `/@fs/...` 가 내려주던 실물:

```js
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BET_STATUSES = ...;
var eip712_1 = require("./eip712");
```

**ESM 구문 0줄.** 브라우저는 `BET_STATUSES` export 를 찾지 못하고 **코드가 한 줄도
실행되기 전에** 링크 단계에서 죽는다.

> **Vite 는 링크된 워크스페이스 의존성을 사전 번들 대상에서 제외한다.** ESM 소스일
> 것으로 보기 때문이다. `node_modules` 의존성과 갈리는 지점이 여기다.

### 2-2. `optimizeDeps.include` 로 덮지 않았다

`fe/vite.config.ts` 에 한 줄 넣으면 Vite 가 링크된 의존성도 사전 번들한다. **훨씬 싸다.**
그래도 택하지 않았다.

| | 택한 방식 (dual 출력) | `optimizeDeps.include` |
|---|---|---|
| 고치는 위치 | **내 패키지** | **남의 파트(fe) 설정** |
| 성격 | 패키지가 스스로 ESM 을 제공 | 소비자가 우회를 떠안음 |
| 다음 소비자 | 그냥 됨 | 같은 우회를 반복 |

**결함은 "브라우저용이라 주장하는 패키지가 ESM 을 안 낸다" 쪽에 있다.** 소비자에게 우회를
시키는 것은 원인이 아니라 증상을 덮는 것이다.

### 2-3. `.js` 확장자를 붙였다 — 지뢰 제거

`src/index.ts` 의 상대 경로 5개에 `.js` 를 붙였다.

```ts
export { ... } from './eip712.js';
```

**ESM 산출물이 표준 ESM 으로 유효하려면 확장자가 있어야 한다.** 없으면 Vite 처럼 확장자를
보정해 주는 번들러에서만 로드되고, 순수 Node ESM 에서는 깨진다. `dist/esm` 에
`{"type":"module"}` 마커를 붙이는 이상 그 조합은 실제로 발생할 수 있다.

TypeScript 는 `'./x.js'` 를 `'./x.ts'` 로 해석하므로 **CJS 산출물도 그대로 동작한다.**
스펙 파일은 빌드 대상이 아니라 건드리지 않았다(그 판단을 파일 주석에 남겼다).

### 2-4. `{"type":"module"}` 마커를 빌드가 생성한다

루트 `package.json` 에 `"type"` 이 없어 `.js` 는 CJS 로 해석된다. `dist/esm/*.js` 를 ESM 으로
인식시키려면 그 디렉터리에 마커가 필요한데, **`dist/` 는 gitignore 대상이라 커밋할 수 없다.**
그래서 빌드 스크립트가 만든다.

```json
"build:esm": "tsc -p tsconfig.build.esm.json && node -e \"require('fs').writeFileSync('dist/esm/package.json', JSON.stringify({ type: 'module' }))\""
```

### 2-5. 빌드 순서는 루트 스크립트로만 엮었다

```json
"fe:dev":   "pnpm build && pnpm --filter fe dev",
"fe:build": "pnpm build && pnpm --filter fe build",
```

**turbo·nx 같은 오케스트레이터를 넣지 않았다.** 워크스페이스가 넷이고 의존 관계가 하나다.

---

## §3. 검증 결과

### 3-1. 고치기 전에 실패를 재현했다

계획서 §4 ①. `fe` 에 의존성과 import 를 임시로 넣고 dev 서버를 띄워 `/@fs/...` 응답을
직접 받았다 — **`export` 0줄 / `require(` 6줄.** 이 상태를 확인하고 나서 고쳤다.

### 3-2. 고친 뒤 — 캐시를 지운 깨끗한 서버에서 다시

`fe/node_modules/.vite` 를 지우고 새 프로세스로 띄웠다. (첫 측정 때 띄운 서버가 살아
있어 결과가 오염될 뻔했다 — 포트를 강제 해제하고 다시 쟀다.)

| 확인 | 결과 |
|---|---|
| `main.tsx` 의 해석 경로 | `/@fs/.../packages/shared/**dist/esm**/index.js` |
| 그 파일의 `export` 구문 | **5** |
| `require(` 잔존 | **0** |
| `exports.` 잔존 | **0** |
| 이행 의존성 `eip712.js` | `export` **3** |

### 3-3. 두 형식이 실제로 로드되는가

```
require('@app/shared')  → …\packages\shared\dist\cjs\index.js   BET_STATUSES: QUEUED/CONFIRMED/REJECTED
import  '@app/shared'   → …/packages/shared/dist/esm/index.js   BET_STATUSES: QUEUED/CONFIRMED/REJECTED
```

`buildEip712Domain(31337, …)` 이 양쪽에서 같은 `{ name: 'PredictionMarket', version: '1' }`
를 돌려주는 것까지 확인했다.

### 3-4. 전체

```powershell
pnpm --filter fe typecheck   # 통과 (import 넣은 상태)
pnpm --filter fe build       # 통과 (import 넣은 상태)
rm -rf packages/shared/dist && pnpm fe:build   # 클론 직후 재현 — build:cjs → build:esm → 통과
pnpm test                    # shared 50 · be 88 · e2e 15 passed (8 todo)
pnpm depcruise               # no violations (84 modules / 222 deps)
pnpm lint                    # be + @app/shared 통과
pnpm typecheck               # 4개 워크스페이스 전부
pnpm install --frozen-lockfile  # 락파일 무결
```

> `be` 단위 테스트가 84 → 88 로 늘어난 것은 **이 작업과 무관하다.** 작업 중
> `-167`(조은진 님, 아이디·닉네임 중복 확인 API)이 `develop` 에 머지되면서
> `auth.service.spec.ts` 4건이 들어왔다.

### 3-5. FE 소스에 흔적을 남기지 않았다

검증용 `import` 는 확인 후 되돌렸다. **`fe` 에 남은 변경은 의존성 한 줄뿐이다.**

```diff
   "dependencies": {
+    "@app/shared": "workspace:*",
     "ethers": "^6.17.0",
```

---

## §4. 아직 안 끝난 것 · 남은 위험

### 4-1. 회귀를 막는 장치가 없다

**이 티켓이 생긴 이유가 "빌드만 확인했기 때문" 인데, 그 구조 자체는 그대로다.**
검증용 import 를 지웠으므로 **CI 는 여전히 `fe:dev` 경로를 검사하지 않는다.** 누군가
`exports` 맵을 되돌리거나 ESM 빌드를 빼도 `fe:build` 는 통과한다.

남긴 것은 문서와 주석뿐이다(`tsconfig.json` · `tsconfig.build.esm.json` 주석에 이유를
적었다). 근본적으로 막으려면 fe 에 실제 사용처나 테스트가 있어야 하는데, 그것은 FE
담당자가 `@app/shared` 를 실제로 쓰기 시작할 때 자연히 생긴다.

### 4-2. 남은 위험

| 위험 | 내용 |
|---|---|
| **`fe:dev` 가 매번 shared 를 빌드한다** | 기동이 약간 느려진다. 대신 "dist 가 없어서 안 뜨는" 상황이 사라진다. shared 를 고쳐도 **dev 서버는 자동 반영되지 않는다** — 다시 띄워야 한다 |
| **산출물이 두 벌이라 갈라질 수 있다** | 한쪽 tsconfig 만 고치면 CJS·ESM 의 타입 엄격도가 달라진다. `tsconfig.build.esm.json` 이 `tsconfig.build.json` 을 `extends` 하고 **출력 형식·위치만** 덮도록 해서 줄였다 |
| **dual package hazard** | 한 프로세스가 두 사본을 로드하면 `instanceof` 나 모듈 상태가 어긋난다. 이 패키지는 **상수와 순수 함수뿐이라 상태가 없어** 실질 위험이 없다. 클래스나 심볼을 추가하면 다시 따져야 한다 |
| **`contracts` 는 아직 소비자가 아니다** | 지금은 `@app/shared` 를 쓰지 않는다. 쓰기 시작하면 `require` 조건으로 들어오므로 추가 작업은 없을 것으로 본다 — 다만 확인된 바는 없다 |

### 4-3. 실행하지 못한 검증

**브라우저를 실제로 띄워 화면을 보지 않았다.** dev 서버가 내려주는 모듈이 ESM 인 것을
HTTP 로 확인했고 Node 에서 두 형식을 로드해 봤지만, **브라우저 콘솔로 확인한 것은
아니다.** 이 경로에서 남은 실패 가능성은 낮다고 본다 — 링크 실패는 모듈 형식 문제였고
그것이 해소됐다.

### 4-4. 이 티켓을 막고 있던 것

`-164`(프론트 인증 연동 문의 회신)의 FE 전달문에 "`@app/shared` 를 쓰세요" 가 들어 있는데,
**이 작업 전에는 그게 거짓말이었다.** 이제 사실이다. 전달문을 보낼 수 있다.
