# S15P21A503-551 — `crypto.randomUUID` 폴백 (결과)

| | |
|---|---|
| 티켓 | [S15P21A503-551](https://ssafy.atlassian.net/browse/S15P21A503-551) |
| 브랜치 | `fix/S15P21A503-551-uuid-fallback` |
| 계획서 | [S15P21A503-551-uuid-fallback.md](../../plan/frontend/S15P21A503-551-uuid-fallback.md) |
| 결과 | UUID 생성을 `@/app/uuid` 한 자리로 모으고 `getRandomValues` 폴백을 넣었다. **호출부 동작은 그대로다** — 바뀐 것은 값의 출처뿐 |

---

## 1. 무엇이 문제였나

0.1.0 공개 주소 `http://j15a503.p.ssafy.io:8000` 은 평문 `http` 이고 `localhost` 가 아니다.
브라우저가 **보안 컨텍스트로 보지 않는다.** `crypto.randomUUID()` 는 보안 컨텍스트 전용이라
그 환경의 `crypto` 객체에는 **메서드가 아예 없다.**

로컬 개발은 `http://localhost:5173` 이고 localhost 는 보안 컨텍스트 예외다. 그래서
**개발 중에는 한 번도 재현되지 않고 배포된 화면에서만 터진다.**

| 터진 자리 | 증상 |
|---|---|
| `ChargeConfirmPage.tsx:73` — `useState` **초기화 함수** | 렌더 중 `TypeError` → `ErrorBoundary`. **충전이 통째로 막힌다** |
| `entryRequestId.ts:52` — `resolveEntryIntent` | 투입 버튼 클릭 시 예외. 요청이 나가지 않는다 |

## 2. 변경한 파일

```
fe/src/
├─ app/uuid.ts                                   ★ 신설  randomUuid()
└─ features/
   ├─ point-charge/components/ChargeConfirmPage.tsx   import + 호출 1줄
   └─ raffle-events/
      ├─ lib/entryRequestId.ts                        import + 호출 1줄 + 주석
      └─ model/types.ts                               주석 1줄
```

| 파일 | 변경 |
|---|---|
| `fe/src/app/uuid.ts` | **신설.** `randomUuid()` 하나만 export |
| `fe/src/features/point-charge/components/ChargeConfirmPage.tsx` | `crypto.randomUUID()` → `randomUuid()` |
| `fe/src/features/raffle-events/lib/entryRequestId.ts` | 호출 교체 + **거짓이 된 주석 둘** 수정 |
| `fe/src/features/raffle-events/model/types.ts` | `:108` 주석의 API 이름을 실제 호출 경로에 맞춤 |
| `docs/plan/frontend/S15P21A503-551-uuid-fallback.md` | 계획서 |
| `docs/result/frontend/S15P21A503-551-uuid-fallback.md` | 이 문서 |

`fe/src/features` 밖의 코드(`be/` · `infra/` · `contracts/`)는 건드리지 않았다.

## 3. 헬퍼를 `fe/src/app/uuid.ts` 에 둔 근거

읽은 문서: **`fe/AGENTS.md`**, **`fe/docs/conventions/coding.md`**.

| 근거 | 문서의 문장 |
|---|---|
| 도메인 feature 가 아니다 | coding.md — *"독립적인 화면, 상태, API 또는 타입을 소유하는 기능은 `src/features/<domain>/` 로 묶는다. 기능 폴더는 제품 도메인으로 이름 짓는다"*. UUID 생성은 어느 제품 도메인에도 속하지 않고 **충전·응모 두 feature 가 같이 쓴다** |
| 가로지르는 import 를 만들지 않는다 | coding.md — *"feature 외부 코드는 가능한 한 feature 의 `index.ts` 를 통해 접근하고 내부 파일 경로에 직접 결합하지 않는다"*. `point-charge` 가 `raffle-events/lib` 를 부르게 두면 이 계약이 깨진다 |
| `src/app/` 에 같은 성격의 선례가 있다 | 이미 `app/datetime.ts`(모든 화면의 시각 포맷) · `app/routePaths.ts` · `app/types.ts` 가 **도메인을 모르는 공용 모듈**로 평평하게 놓여 있다. `uuid.ts` 는 그 자리와 성격이 같다 |
| alias | coding.md — *"절대 경로 import 는 설정된 `@/*` alias 를 사용한다"* → `@/app/uuid` |
| 미리 만들지 않는다 | coding.md — *"현재 구조에 없는 디렉터리를 사용 사례 없이 미리 만들지 않는다"*. `src/shared/`·`src/lib/` 를 새로 파지 않고 **기존 `src/app/` 에 파일 하나만** 더했다 |

**`packages/shared`(`@app/shared`)에 두지 않았다.** 그건 *"FE·BE·컨트랙트가 함께 쓰는 상수와
순수 함수"*(패키지 `description`)이고 `dist` 빌드를 거친다. 이번 폴백은 **브라우저 보안
컨텍스트 문제**라 Node 에서 도는 BE·컨트랙트와 무관하고, 그쪽에서 부를 일이 없다.

## 4. 헬퍼 동작

```
randomUuid()
  ├─ typeof crypto.randomUUID === 'function'  →  crypto.randomUUID()   기존 동작 그대로
  └─ 아니면  crypto.getRandomValues(new Uint8Array(16))
               ├─ byte[6]  상위 4비트를 0100 으로   (RFC 4122 버전 4)
               ├─ byte[8]  상위 2비트를 10 으로     (variant)
               └─ 8-4-4-4-12 hex 로 조립
```

* **`getRandomValues` 는 보안 컨텍스트 제한이 없다.** 평문 `http` 에서도 쓸 수 있고
  암호학적으로 안전한 난수를 준다
* `crypto` 객체 자체가 없는 환경은 고려하지 않았다. 지원 대상 브라우저에는 항상 있다
* **새 의존성 없음.** `uuid` 같은 패키지를 넣지 않았고 `pnpm install` 도 돌리지 않았다
* `noUncheckedIndexedAccess` 가 켜져 있어 `bytes[6]` 은 `number | undefined` 다.
  `!` 단언으로 우회하지 않고 `Array.from(bytes, (byte, index) => …)` 로 돌았다 —
  콜백 매개변수는 `number` 로 온다

## 5. 동작이 바뀌지 않았음

| | 지금까지 | 지금 |
|---|---|---|
| 충전 `paymentId` | 화면 진입당 한 번 (`useState` 초기화 함수) | **같다.** 초기화 함수 안의 호출만 교체 |
| 응모 `requestId` | 같은 의도(이벤트+수량)면 쥔 값 재사용 | **같다.** `held !== null && held.key === key` 조기 반환은 손대지 않았다 |

diff 로 확인한 실제 변경은 **식별자 교체 각 1줄 + import 1줄**이다.

```
-  const [paymentId] = useState(() => crypto.randomUUID())
+  const [paymentId] = useState(() => randomUuid())

-  return { key, requestId: crypto.randomUUID() }
+  return { key, requestId: randomUuid() }
```

## 6. 고친 주석

`entryRequestId.ts` 의 주석 **두 곳**이 이 변경으로 거짓이 됐다.

| 줄 | 전 | 후 |
|---|---|---|
| 파일 머리 | *"아무것도 import 하지 않는다"* | import 가 생겼으므로 *"React 에 기대지 않는 순수 함수 둘이다"* |
| `resolveEntryIntent` JSDoc | *"브라우저 내장이고 보안 컨텍스트(https·localhost)에서 쓸 수 있다"* | **보안 컨텍스트에서만** 존재하고 배포 주소가 평문 `http` 라 직접 부르지 않는다는 사실로 교체 |

`model/types.ts:108` 은 요지가 *"누가 `requestId` 를 만드느냐"* 였고 그 내용은 지금도 맞다.
API 이름만 실제 호출 경로(`randomUuid()`)에 맞췄다.

## 7. 테스트 — 만들지 않았다

* `fe/src` 의 `*.spec.*` · `*.test.*` 파일 **0개**
* `entryRequestId.ts` 에도 spec 이 **없다**
* `fe/package.json` 에 테스트 스크립트가 없다
* `fe/AGENTS.md` — *"현재 프런트엔드 전용 테스트 스크립트는 없다. 팀 합의 없이 테스트
  프레임워크를 임의로 추가하지 않는다"*

이웃 코드의 관행을 따라 **spec 파일을 만들지 않았다.** 대신 폴백 경로를 아래와 같이
일회성으로 확인했고 저장소에는 파일을 남기지 않았다.

## 8. 검증

### 8-1. 폴백이 만든 값이 v4 인지

`globalThis.crypto` 를 **`getRandomValues` 만 가진 객체로 바꿔** 평문 `http` 브라우저를
흉내 낸 뒤, `fe/src/app/uuid.ts` 를 그대로 import 해서(`node --experimental-strip-types`)
20만 개를 생성했다. 임시 스크립트는 scratchpad 에서 돌렸고 저장소에 남기지 않았다.

검사한 정규식 — **버전 니블과 variant 니블을 함께 본다.**

```
/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
                            ↑ 버전 4      ↑ variant 10xx
```

```
crypto.randomUUID 타입: undefined          ← 폴백 경로를 탄 것이 맞다
샘플 3개: 8e38bd04-80ee-404f-ab58-9526a9072fba
          94091db6-ff30-4434-a590-776ab1be09fe
          7b0e579a-6bfe-4088-be88-b623006aa0f7
형식 불일치 0/200000
중복 0/200000
variant 니블에 나타난 문자: 8,9,a,b
```

* **형식 불일치 0건** — 버전 자리가 항상 `4`, variant 자리가 항상 `8·9·a·b`
* **variant 니블 네 값이 모두 나타났다** — `0x80` 을 상수로 덮어쓴 게 아니라 하위 2비트는
  난수로 남아 있다는 뜻이다. 마스크(`& 0x3f | 0x80`)가 의도대로 동작한다
* **중복 0건**

### 8-2. 잔여 호출

`grep -rn "crypto.randomUUID" fe/src` → 남은 **호출**은 `app/uuid.ts:25` 의 폴백 분기 하나뿐.
나머지 3건은 주석이다.

### 8-3. 정적 검사 (각 1회)

| 명령 | 결과 |
|---|---|
| `pnpm lint` | **통과** — `packages/shared lint: Done` · `be lint: Done` |
| `pnpm --filter fe lint` | **통과** — oxlint 무출력(0 문제) |
| `pnpm typecheck` | **통과** — `packages/shared` · `contracts` · `be` · **`fe typecheck: Done`** |

🔴 **루트 `pnpm lint` 는 `fe` 를 포함하지 않는다.** 정의가
`pnpm generate && pnpm --filter be --filter @app/shared lint` 다. 이번 변경은 전부 `fe` 라
루트 lint 만으로는 **아무것도 검사되지 않는다.** 그래서 `fe/AGENTS.md` 가 지정한
`pnpm --filter fe lint` 를 함께 돌렸다. `pnpm typecheck` 는 `pnpm -r typecheck` 라 `fe` 를
포함한다.

* `prettier --check` — 변경한 4개 파일 모두 *"All matched files use Prettier code style!"*

## 9. 실행하지 못한 검증

* **실제 평문 `http` 배포 환경에서의 브라우저 확인.** 배포는 이 작업 범위 밖이다.
  로컬(`localhost:5173`)에서는 보안 컨텍스트라 폴백 분기 자체를 탈 수 없다 — §8-1 의
  `crypto` 치환이 그 자리를 대신한다
* **서버와의 왕복.** 충전·응모를 실제로 제출해 멱등 처리가 그대로인지는 보지 않았다.
  요청 본문에 실리는 값의 **형식과 생성 시점**이 바뀌지 않았으므로 서버 쪽 판단은 달라질
  이유가 없다
* `pnpm fe:build` — 라우팅·Vite 설정·환경 변수·번들 경계를 건드리지 않아 돌리지 않았다
  (coding.md 의 build 실행 조건에 해당하지 않는다)

## 10. 남은 위험 · 범위 밖 사실

* **근본 원인은 평문 `http` 배포다.** 이번 변경은 FE 쪽 방어이고, `crypto.subtle` 처럼
  보안 컨텍스트 전용인 다른 API 를 앞으로 쓰면 같은 문제가 또 난다. `fe/src` 현재 코드에
  `crypto.subtle` 사용은 **없다**(grep 0건). HTTPS 전환은 인프라 범위다
* 지갑 연동(`window.ethereum`)은 MetaMask 가 보안 컨텍스트를 요구할 수 있으나 **이번 티켓에서
  확인하지 않았다.** 추측을 사실로 적지 않는다
* `crypto.randomUUID` 를 쓰는 다른 자리는 `fe/src` 에 **없다.** §2 의 두 곳이 전부였다
