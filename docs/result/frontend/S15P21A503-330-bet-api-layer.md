# S15P21A503-330 · [FE] 베팅 접수 API 연동 계층 구현 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-330](https://ssafy.atlassian.net/browse/S15P21A503-330) |
| 브랜치 | `feature/S15P21A503-330-bet-api-layer` (base `develop` @ `4c8f263`) |
| 계획서 | [`docs/plan/frontend/S15P21A503-330-bet-api-layer.md`](../../plan/frontend/S15P21A503-330-bet-api-layer.md) |
| 결과 | **베팅 발급·접수 데이터 계층과 이벤트 상세 조회를 붙였다. 화면은 없다** — 다음 티켓들이 쓴다 |

---

## 0. 개념 정리

이 문서에 계속 나오는 말부터 잡는다.

| 말 | 뜻 |
|---|---|
| **발급 (intents)** | 지갑이 서명할 문서를 서버에서 받아오는 단계. **아무것도 저장되지 않는다** |
| **접수 (bets)** | 서명을 실어 보내는 단계. **포인트가 즉시 차감된다** |
| **DB 기본키 `eventId`** | 목록·상세·베팅 API 가 쓰는 이벤트 번호 |
| **온체인 `eventId`** | 체인이 자기 순서로 매긴 번호. **서명 안에 들어가는 것은 이쪽** |
| **논스(nonce)** | 서명 재사용을 막는 1회용 번호. 서버가 발급하고, 확정·거절이 이 값으로 베팅 줄을 찾는다 |
| **`deadline` / `deadlineAt`** | 앞은 **유닉스 초 정수**(서명 대상), 뒤는 **ISO 문자열**(화면용). 이름이 다른 것이 의도다 |
| **어댑터** | 화면이 부르는 유일한 경계. `mock`/`http` 중 하나가 env 로 선택된다 |

### 왜 두 번 왕복하나

서명 대상에는 프론트가 알 수 없는 값이 둘 들어간다 — **온체인 이벤트 번호**와 **마켓
컨트랙트 주소**. 목록 API 는 DB 기본키만 주고 `fe/.env` 의 주소 자리는 비어 있다.

```
① POST /api/v1/bets/intents   서버가 서명할 문서를 통째로 만들어 준다 (저장 없음)
② eth_signTypedData_v4        지갑이 서명 (S15P21A503-331 이 만든다)
③ POST /api/v1/bets           서명을 실어 접수 → 포인트 즉시 차감, status = QUEUED
```

🔴 **틀린 값으로도 서명은 정상적으로 만들어진다.** 지갑은 불평하지 않고 접수도 성공하며,
실패는 수십 초 뒤 온체인 거절로만 드러난다 — 화면에는 원인이 보이지 않는다. 그래서 이
계층의 규율은 하나다: **발급 응답을 손대지 않고 그대로 나른다.**

## 1. 구조

```
fe/src/features/
├─ bets/                                  ← 새로 생김
│  ├─ index.ts                            공개 배럴 (어댑터 싱글턴 + 타입)
│  ├─ model/types.ts                      도메인 타입 · BET_ERROR_CODES
│  ├─ api/betsApi.ts                      HTTP 2개 + 파서 2개
│  ├─ lib/toSubmitRequest.ts              발급 응답 + 서명 → 접수 요청 (순수함수)
│  └─ adapters/
│     ├─ betsAdapterPort.ts               createIntent · placeBet
│     ├─ httpBetsAdapter.ts
│     ├─ mockBetsAdapter.ts
│     └─ betsAdapter.ts                   VITE_BETS_ADAPTER 로 하나 선택 (오타면 throw)
│
└─ betting-events/                        ← 상세 조회가 더해짐
   ├─ model/types.ts                      + BettingEventDetail · ODDS_UNAVAILABLE
   ├─ api/publicBettingEventsApi.ts       + getPublicBettingEvent · 목록/상세 공용 파서
   ├─ adapters/publicBettingEventsAdapter.ts  + getOne (http · mock)
   └─ index.ts                            + 상세 타입 · 어댑터 export
```

바깥 파일 3개도 함께 바뀌었다.

| 파일 | 변경 |
|---|---|
| `fe/.env.example` · `fe/.env` | `VITE_BETS_ADAPTER=mock` |
| `fe/Dockerfile` | `ARG`/`ENV` 에 `VITE_BETS_ADAPTER=http` |

호출 방향은 한 방향뿐이다.

```
화면(-332·-333)  →  betsAdapter  →  betsApi  →  app/api/client
                         ↓
                  toSubmitRequest (순수)
```

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `model/types.ts` — 이름으로 사고를 막는다

`deadline`(유닉스 초 `number`)과 `deadlineAt`(ISO `string`)을 **다른 이름으로 둔다.** 같은
이름이면 접수 요청에 ISO 문자열을 넣는 실수가 나고, 그 실수는 서명 검증 실패로만 드러난다.

상태·서명 페이로드 모양은 `@app/shared` 에서 가져온다(`BET_STATUSES`·`BetSignaturePayload`·
`Eip712Domain`). 컨트랙트·백엔드·프론트가 같은 정의를 봐야 서명이 성립한다.

### 2-2. `api/betsApi.ts` — 파서가 값을 다듬지 않는다

일반적인 파서는 값을 정규화한다. **여기서는 하면 안 된다.** `nonce` 를 다시 쓰거나
`deadline` 을 `Date` 로 바꾸는 순간 서명이 깨진다. 그래서 파서는 "받은 그대로 써도 되는
모양인가" 만 확인한다. `types` 도 항목을 고르지 않고 통째로 나른다 — `EIP712Domain` 이
들어 있어야 지갑이 도메인을 해석한다.

예외는 `id`·`eventId` 의 `String()` 정규화 하나다. BIGINT 라 서버는 문자열로 주지만, 목업이
실수로 number 를 넣어도 화면까지 흘러가지 않게 막는다(`chargeApi` 와 같은 판단).

두 호출 모두 **`AbortSignal` 을 받지 않는다.** 접수는 끊어도 서버 처리가 취소되지 않아서고,
발급은 저장하는 것이 없지만 **①과 ③ 사이를 끊을 자리가 없어서**다. "POST 라서" 가 아니라는
것을 주석에 남겼다.

### 2-3. `lib/toSubmitRequest.ts` — 두 `eventId` 를 코드로 갈라 둔다

```ts
eventId: request.eventId,               // DB 기본키. 접수 API 가 받는 값
// document.message.eventId 는 온체인 번호 — 실으면 404
optionIndex: document.message.optionIndex,
amount: document.message.amount,
nonce: document.message.nonce,
deadline: document.message.deadline,
```

나머지를 **문서에서** 꺼내는 이유는 서명한 것과 보내는 것이 어긋나지 않게 하기 위해서다.
화면이 자기 상태로 다시 채우면, 사용자가 서명 창을 띄운 사이 금액을 고쳤을 때 서명과 요청이
달라진다 — 서버는 400 으로 막지만 화면에는 원인이 안 보인다.

### 2-4. `mockBetsAdapter.ts` — 목업도 진짜 문서를 낸다

백엔드가 mock 모드에서 쓰는 자리표시자 주소 `0x…0185` 를 **그대로** 쓰고, 도메인 이름·버전·
타입 정의는 `@app/shared` 에서 가져온다. 백엔드 주석이 근거다 — *"mock 에는 대조할 체인이
없다. FE 와 BE 가 같은 문자열만 쓰면 검증이 성립한다."* 덕분에 `-333` 에서 지갑 창과 서명
거절 경로를 목업으로도 눌러볼 수 있다.

재현하는 오류는 **로컬에서 알 수 있는 것만**이다.

| 코드 | 재현 |
|---|---|
| `BET_ALREADY_PLACED` | 같은 이벤트에 두 번 (발급 단계에서 막는다 — 백엔드와 같은 자리) |
| `BET_NONCE_DUPLICATED` | 같은 문서로 접수를 두 번 |
| `BET_INSUFFICIENT_BALANCE` | 목업 잔액 50000 을 넘는 금액 |

차감은 검사를 모두 통과한 **뒤에** 한다. 거절 경로에서 잔액이 깎이면 안 되기 때문이고,
실제 서버가 차감과 접수를 한 트랜잭션으로 묶는 것과 같은 순서다.

### 2-5. 상세 조회 — 목록 파서를 공유한다

목록 파서 안에 있던 이벤트 검증을 `parseBettingEvent` 로 꺼내 **목록과 상세가 함께 쓴다.**
갈라두면 한쪽만 필드 검증이 빠진다. 상세는 그 위에 `pool`·`poolShareBp`·`oddsBp`·`totalPool`
을 덧붙인다.

`oddsBp === '0'` 은 **오류가 아니라 "아직 배당 없음"** 이다. 아무도 걸지 않은 선택지는 분모가
0 이라 계산이 안 되고, 백엔드가 그 자리에 넣기로 정한 센티널이 `'0'` 이다(정상값 하한이
9500 이라 겹치지 않는다). 목업에 **베팅이 있는 이벤트(#57)와 없는 이벤트(#56)를 둘 다** 둬서
`-332` 가 두 분기를 모두 눌러볼 수 있게 했다.

### 2-6. `fe/Dockerfile` — 안 고치면 배포가 백지가 된다

Dockerfile 주석이 *"Keep this list in sync with fe/.env.example … a missing ARG here does not
degrade gracefully"* 라고 못박고 있다. 키가 없으면 Vite 가 `undefined` 를 인라인하고 어댑터가
throw 해서 **배포된 화면이 백지**가 되며, 빌드 시점에 박히는 값이라 런타임 환경변수로 고칠
수 없다. `-318` 이 충전 어댑터에서 같은 것을 뒤늦게 메웠기에 이번엔 같은 커밋에 넣었다.
CI·compose 어디서도 `--build-arg` 를 넘기지 않아 **ARG 기본값(`http`)이 곧 배포값**이다.

## 3. 검증 결과

| | 명령 / 방법 | 결과 |
|---|---|---|
| 타입 | `pnpm --filter fe typecheck` | 통과 |
| 린트 | `pnpm --filter fe lint` (oxlint) | 통과 |
| 빌드 | `pnpm fe:build` | 통과 (295 modules, 388.59 kB) |
| 계약 대조 | `be/src/modules/bets/dto/*.ts` 필드·타입을 파서와 한 줄씩 대조 | 일치 (§3-1) |

화면이 없는 계층이라 임시 컴포넌트를 만들지 않고, **dev 서버에서 모듈을 직접 불러** 확인했다.

```
발급 문서   domain.verifyingContract = 0x…0185 · chainId 31337 · types 에 EIP712Domain 포함
            message.eventId '1057'(온체인 번호 흉내) ≠ 요청 eventId '57'
접수 결과   status QUEUED · pointBalance 50000 → 49000 · deadlineAt ISO
같은 문서 재접수      → BET_NONCE_DUPLICATED
같은 이벤트 두 번     → BET_ALREADY_PLACED
잔액 초과            → BET_INSUFFICIENT_BALANCE
betsAdapter 선택     → MockBetsAdapter (VITE_BETS_ADAPTER=mock)
상세 #57            totalPool 30000 · 풀 20000/10000 · 배당 14250/28500 · 지분 6666/3333
상세 #56            totalPool 0 · 배당 '0'(센티널) · 지분 0
상세 #999           NOT_FOUND / "경기를 찾을 수 없습니다."
env 오타 'htpp'      → "VITE_BETS_ADAPTER 값이 올바르지 않습니다" 로 모듈 로드 실패 (의도대로)
```

배당 계산이 백엔드 DTO 의 예시와 맞는다 — 두산 20000 · LG 10000 일 때 LG 가 28500(2.85배).

**회귀 확인**: 목록 파서를 리팩터했으므로 `/events` 를 다시 열어 이벤트 5건이 그대로 뜨고
콘솔 오류가 없음을 확인했다.

### 3-1. 계약 대조표

| BE DTO 필드 | 타입 | FE 파서 |
|---|---|---|
| `primaryType` | `'Bet'` | 값 자체를 확인 |
| `domain.{name,version,chainId,verifyingContract}` | string·string·number·string | 4개 모두 검사 |
| `types` | `Record<string, {name,type}[]>` | 통째로 나름, `Bet` 존재만 요구 |
| `message.{eventId,bettor,nonce,amount}` | string | 각각 검사 |
| `message.optionIndex` | number | 검사 |
| `message.deadline` | **number(유닉스 초)** | number 강제 — 문자열이면 거절 |
| 접수 응답 `id` | string(BIGINT) | `String()` 정규화 |
| 접수 응답 `status` | `QUEUED\|CONFIRMED\|REJECTED` | `@app/shared` 로 검사 |
| 접수 응답 `deadlineAt` | **ISO 8601** | string 검사 |
| 접수 응답 `pointBalance` | string | string 검사 |

## 4. 아직 안 끝난 것 / 남은 위험

1. **화면이 없다.** 완료 기준의 "화면 코드가 어댑터만 부른다" 는 **부를 화면이 생기는
   `-332`·`-333` 에서 실증된다.** 지금은 모듈을 직접 불러 확인한 것이 전부다.
2. **목업 잔액(50000)은 인증 목업과 이어져 있지 않다.** `mockAuthAdapter` 의 사용자 잔액과
   따로 논다. `-334` 가 잔액 표시를 붙일 때 목업끼리 숫자가 어긋나 보일 수 있다.
3. **목업이 `BET_EVENT_CLOSED`·`BET_AMOUNT_OUT_OF_RANGE` 를 재현하지 않는다.** 목업이
   이벤트를 모르기 때문이고, 그 둘은 `-332` 의 폼 검증이 먼저 막는 값이라 화면에서 눌러볼
   일이 없다고 판단했다. http 어댑터에서는 서버가 정상적으로 낸다.
4. **상세 조회 어댑터가 `-320`(이현우)과 겹친다.** 먼저 만들었으므로 `-320` 은 이것을 쓰면
   된다. **통보 필요.**
5. **팀원 `.env` 통보 필요.** `VITE_BETS_ADAPTER=mock` 이 없으면 베팅 화면을 여는 순간
   앱이 뜨지 않는다(`.env` 는 gitignore). dev 서버 재시작도 함께 안내한다.
6. **`-332` 가 쓸 상세 응답 형식은 BE `-181` 기준**이다. `oddsBp` 센티널을 포함해 값이
   바뀌면 파서만 고치면 된다.
