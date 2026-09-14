# S15P21A503-551 — `crypto.randomUUID` 폴백 (계획서)

| | |
|---|---|
| 티켓 | [S15P21A503-551](https://ssafy.atlassian.net/browse/S15P21A503-551) |
| 브랜치 | `fix/S15P21A503-551-uuid-fallback` |
| 완료 기준 | 평문 `http` 배포 환경에서 충전 확인 화면이 뜨고, 응모 투입 버튼이 예외 없이 동작한다 |

---

## 1. 왜 하는가

0.1.0 공개 주소가 **`http://j15a503.p.ssafy.io:8000`** 이다. 평문 `http` 이고 호스트가
`localhost` 가 아니다. 브라우저는 이 페이지를 **보안 컨텍스트(secure context)로 보지 않는다.**

`crypto.randomUUID()` 는 **보안 컨텍스트 전용 API** 다. 그 환경에서는 `crypto` 객체에 이
메서드가 **아예 없다.** 부르면 `TypeError: crypto.randomUUID is not a function` 이 난다.

로컬 개발(`http://localhost:5173`)은 localhost 예외로 보안 컨텍스트라 **개발 중에는 절대
재현되지 않는다.** 배포된 화면에서만 터진다.

## 2. 터지는 자리 둘

`fe/src` 전체 `grep` 결과 `crypto.randomUUID` 호출은 **두 곳뿐이다.**

| 위치 | 언제 터지나 | 사용자가 보는 것 |
|---|---|---|
| `features/point-charge/components/ChargeConfirmPage.tsx:73` | `useState` **초기화 함수** — 화면 첫 렌더 중 | 화면이 아예 안 뜬다. `ErrorBoundary` 로 떨어진다. **충전이 통째로 막힌다** |
| `features/raffle-events/lib/entryRequestId.ts:52` | `resolveEntryIntent` 안 — `RaffleEntryPage.tsx:315` 의 submit 핸들러 | 투입 버튼을 누르면 예외. 요청이 나가지 않는다 |

두 값 모두 **멱등키**다. 충전은 `paymentId`, 응모는 `requestId`.

## 3. 왜 `getRandomValues` 인가

| | 보안 컨텍스트 필요 |
|---|---|
| `crypto.randomUUID()` | **필요하다** |
| `crypto.subtle` | **필요하다** |
| `crypto.getRandomValues()` | **필요 없다** |

`getRandomValues` 는 평문 `http` 에서도 쓸 수 있고 암호학적으로 안전한 난수를 준다. 16바이트를
받아 RFC 4122 v4 형식으로 조립하면 `randomUUID()` 와 **같은 품질·같은 형식**의 값이 나온다.

`uuid` 같은 패키지를 넣지 않는다. 내장 API로 12줄이면 끝난다.

## 4. 무엇을 할 것인가

| 파일 | 변경 |
|---|---|
| `fe/src/app/uuid.ts` | **신설.** `randomUuid()` 하나만 export |
| `features/point-charge/components/ChargeConfirmPage.tsx` | `crypto.randomUUID()` → `randomUuid()` |
| `features/raffle-events/lib/entryRequestId.ts` | 호출 교체 + **주석 수정** (지금 주석이 사실과 다르다) |
| `features/raffle-events/model/types.ts` | `:108` 주석에서 `crypto.randomUUID()` 언급 확인 |

### 4-1. 위치를 `fe/src/app/` 에 두는 근거

`fe/AGENTS.md` 와 `fe/docs/conventions/coding.md` 를 읽고 정했다.

* coding.md — *"독립적인 화면, 상태, API 또는 타입을 소유하는 기능은 `src/features/<domain>/`
  로 묶는다"*. UUID 생성은 **어느 제품 도메인에도 속하지 않는다.** 충전과 응모 두 feature 가
  같이 쓴다
* 특정 feature 안에 두면 다른 feature 가 **가로질러 import** 하게 된다. coding.md 는
  feature 외부 접근을 `index.ts` 로 제한하는데, 이 유틸을 그 공개 진입점에 올릴 이유가 없다
* `src/app/` 에는 이미 **도메인을 모르는 순수 공용 모듈**이 평평하게 놓여 있다 —
  `datetime.ts`(모든 화면의 시각 포맷), `routePaths.ts`, `types.ts`. `uuid.ts` 는 그 자리와
  성격이 같다
* `@/*` alias 로 `@/app/uuid` 로 부른다 (coding.md: 절대 경로는 `@/*`)

`packages/shared`(`@app/shared`)에 두지 **않는다.** 그건 FE·BE·컨트랙트가 함께 쓰는 상수와
순수 함수이고 빌드 산출물을 거친다. 이 폴백은 **브라우저 보안 컨텍스트 문제**라 Node 에서
도는 BE·컨트랙트와 무관하다.

### 4-2. 헬퍼 동작

```
randomUuid()
  ├─ crypto.randomUUID 가 함수면 → 그대로 호출 (기존 동작 그대로)
  └─ 없으면 → crypto.getRandomValues(new Uint8Array(16))
               ├─ byte[6] : 상위 4비트를 0100 으로 (버전 4)
               ├─ byte[8] : 상위 2비트를 10 으로 (variant RFC 4122)
               └─ 8-4-4-4-12 hex 로 조립
```

`crypto` 객체 자체가 없는 환경은 **고려하지 않는다.** 지원 대상 브라우저에는 항상 있다.

`noUncheckedIndexedAccess` 가 켜져 있어 `bytes[6]` 은 `number | undefined` 다. `!` 단언으로
우회하지 않고 `Array.from(bytes, (byte, index) => …)` 로 돈다 — 콜백 매개변수는 `number` 다.

### 4-3. 고칠 주석

`entryRequestId.ts:34-36` 이 지금 **거짓이다.**

> `crypto.randomUUID()` 를 쓴다 — `uuid` 같은 의존성을 추가하지 않는다. 브라우저 내장이고
> 보안 컨텍스트(https·localhost)에서 쓸 수 있다.

"보안 컨텍스트에서 쓸 수 있다" 를 **"보안 컨텍스트에서만 쓸 수 있어서 폴백이 필요하다"** 로
바꾼다. 배포 주소가 평문 `http` 라는 사실을 함께 남긴다.

`model/types.ts:108` 은 *"어댑터가 `crypto.randomUUID()` 를 부르면 재시도마다 새 키가 나와
멱등이 깨진다"* 다. **요지는 "누가 만드느냐"** 지 어느 API 냐가 아니라 뜻은 그대로 맞다.
호출 경로가 `randomUuid()` 로 바뀌므로 이름만 맞춘다.

## 5. 동작을 바꾸지 않는다

값의 **출처**만 바뀐다. 성질은 그대로여야 한다.

| | 지금 | 변경 후 |
|---|---|---|
| 충전 `paymentId` | 화면 진입당 **한 번** (`useState` 초기화 함수) | 같다 — 초기화 함수 안의 호출만 교체 |
| 응모 `requestId` | 같은 의도(이벤트+수량)면 **쥔 값 재사용** | 같다 — `held` 분기는 손대지 않는다 |

`useState(() => …)` 의 초기화 함수 위치, `resolveEntryIntent` 의 `held !== null && held.key === key`
조기 반환 모두 유지한다.

## 6. 테스트

`fe/src` 에 `*.spec.*` · `*.test.*` 파일이 **0개**다. `fe/package.json` 에 테스트 스크립트도
없고, `fe/AGENTS.md` 가 *"현재 프런트엔드 전용 테스트 스크립트는 없다. 팀 합의 없이 테스트
프레임워크를 임의로 추가하지 않는다"* 라고 못 박았다.

`entryRequestId.ts` 에도 spec 이 없다. **관행을 따라 테스트를 만들지 않는다.**

대신 폴백 경로가 v4 형식을 내는지는 **Node 일회성 실행**으로 확인하고 결과 문서에 적는다.
저장소에 파일을 남기지 않는다.

## 7. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 폴백이 v4 형식 | `randomUUID` 를 가린 상태로 다수 생성 → 정규식 + 버전/variant 니블 검사 |
| 2. 호출부 동작 유지 | 두 호출부 diff 가 **식별자 교체 한 줄씩**인지 확인 |
| 3. 남은 호출 없음 | `grep -rn "crypto.randomUUID" fe/src` 가 헬퍼 안 1건만 |
| 4. 정적 검사 | `pnpm lint` · `pnpm typecheck` 각 **1회** |

## 8. 하지 않을 것

* **새 의존성** — `uuid` 패키지 등. `pnpm install` 도 돌리지 않는다
* **HTTPS 전환** — 근본 원인이지만 인프라 범위다. 이 티켓은 FE 방어
* `be/` · `infra/` · `contracts/`
* 커밋 · push · MR — 사용자가 한다
* Jira 상태 변경 — 사용자가 관리한다
