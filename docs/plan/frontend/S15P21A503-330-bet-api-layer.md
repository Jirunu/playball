# S15P21A503-330 · [FE] 베팅 접수 API 연동 계층 구현

| | |
|---|---|
| 티켓 | [S15P21A503-330](https://ssafy.atlassian.net/browse/S15P21A503-330) |
| 상위 에픽 | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) · [DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다 |
| 스토리 | `implements` [S15P21A503-13](https://ssafy.atlassian.net/browse/S15P21A503-13) Slice 1.4.1 |
| 브랜치 | `feature/S15P21A503-330-bet-api-layer` (base: `develop` @ `4c8f263`) |
| 담당 | 임지영 (FE) |
| 완료 기준 | 화면 코드가 `fetch` 를 모른 채 어댑터 싱글턴만 부르고, 목업 어댑터도 http 와 같은 매퍼를 거친다 |
| 막는 티켓 | `blocks` [S15P21A503-333](https://ssafy.atlassian.net/browse/S15P21A503-333) 제출 흐름 |

---

## 1. 왜 이 작업이 필요한가

베팅은 **두 번 왕복**한다. 한 번에 끝나지 않는 이유는 서명 대상 안에 프론트가 알 수 없는 값이
둘 들어가기 때문이다 — **온체인 이벤트 번호**(목록·상세 API 는 DB 기본키만 준다)와
**마켓 컨트랙트 주소**(`fe/.env` 의 자리는 비어 있다).

```
① POST /api/v1/bets/intents   →  서버가 서명할 EIP-712 문서를 통째로 만들어 준다
② 지갑이 그 문서에 서명          (S15P21A503-331 이 만드는 함수)
③ POST /api/v1/bets           →  서명을 실어 접수. 포인트가 즉시 차감된다
```

여기서 제일 위험한 것은 **틀린 값으로도 서명이 정상적으로 만들어진다**는 점이다. 값 하나를
다시 만들거나 표기만 바꿔도 지갑은 아무 불평 없이 서명해 주고, 접수도 성공하고, 실패는
**수십 초 뒤 온체인 거절**로만 드러난다. 화면에는 원인이 보이지 않는다.

그래서 발급 응답을 **손대지 않고 그대로 나르는 것**이 이 계층의 유일한 책임이다. 화면이
직접 `fetch` 를 부르면 그 규율을 지킬 곳이 화면마다 흩어진다.

## 2. 현재 상태

| | 있는 것 | 없는 것 |
|---|---|---|
| BE | `POST /bets/intents` · `POST /bets` **머지 완료**(`-185`) | 내 베팅 목록 조회 (→ `-335`) |
| FE | `features/betting-events` 목록 조회, `features/point-charge`(어댑터 3종 패턴), `app/api/client.ts` | `features/bets` 전체, **이벤트 상세 조회**, 타입 서명 함수(→ `-331`) |

- 상세 조회가 없다. 베팅 폼은 `options`·`minBet`·`maxBet`·`displayClosesAt` 이 필요한데
  지금 FE 에 있는 것은 **목록 첫 페이지 조회 하나**뿐이다.
- `@app/shared` 에 `BET_STATUSES = ['QUEUED','CONFIRMED','REJECTED']` 가 이미 있다.
  상태 문자열을 FE 에 다시 적지 않는다.

## 3. 무엇을 할 것인가

### 3-1. 새 feature — `fe/src/features/bets/`

`point-charge` 와 같은 구조다(모델 → api → 어댑터 포트 → http/mock → env 스위치 → 배럴).

| 파일 | 내용 |
|---|---|
| `model/types.ts` | `BetIntentRequest` · `BetSigningDocument`(`primaryType`/`domain`/`types`/`message`) · `BetSubmitRequest` · `BetReceipt` |
| `api/betsApi.ts` | `requestBetIntent()` · `submitBet()` + 응답 파서 2개 |
| `adapters/betsAdapterPort.ts` | `createIntent(request)` · `placeBet(request)` — **둘 다 `AbortSignal` 을 받지 않는다** |
| `adapters/httpBetsAdapter.ts` | `betsApi` 호출 |
| `adapters/mockBetsAdapter.ts` | 같은 파서를 거치는 목업 |
| `adapters/betsAdapter.ts` | `VITE_BETS_ADAPTER` 로 하나 선택. 모르는 값이면 **throw** |
| `index.ts` | 배럴 |

**타입에서 지킬 것**

- `deadline`(요청·서명 대상)은 **유닉스 초 `number`**, `deadlineAt`(응답)은 **ISO 문자열**.
  이름을 같게 두지 않는다 — 같으면 서명에 ISO 문자열을 넣는 실수가 난다.
- `id`·`amount`·`nonce`·`pointBalance` 는 전부 **문자열**. `Number()` 를 거치지 않는다.
- `types` 는 `Record<string, {name,type}[]>` 그대로 나른다. `EIP712Domain` 항목을
  **빼지 않는다** — 지갑에 직접 넘길 것이라 그대로 필요하다.
- 접수 요청은 발급 응답의 `message.nonce`·`message.deadline` 을 **그대로** 싣는다.
  파서가 이 두 값을 재가공하지 않는다.

**`intents` 도 `AbortSignal` 을 받지 않는다.** 저장소 규칙은 "조회는 받고 생성은 받지
않는다" 인데, `intents` 는 아무것도 저장하지 않으므로 규칙상 조회에 가깝다. 그럼에도 받지
않는 것은 **①과 ③ 사이를 끊을 수단을 만들지 않기 위해서**다 — ①만 취소된 채 ③이 나가면
서명과 요청이 어긋난다. 화면은 이 둘을 한 동작으로 다룬다.

### 3-2. 이벤트 상세 조회 — `features/betting-events` 에 추가

베팅이 아니라 **이벤트 도메인**이라 기존 feature 에 넣는다. `bets` 안에 두면 같은 응답을
두 곳에서 파싱하게 된다.

| 파일 | 변경 |
|---|---|
| `model/types.ts` | `BettingEventDetail`(= `BettingEvent` + `options[].pool`/`poolShareBp`/`oddsBp` + `totalPool`), `ODDS_UNAVAILABLE = '0'` |
| `api/publicBettingEventsApi.ts` | `getPublicBettingEvent(id, signal)` + 파서 |
| `adapters/publicBettingEventsAdapter.ts` | 포트에 `getOne(id, signal)` 추가 |
| `adapters/mockBettingEventsAdapter.ts` | 목업 `getOne` (목록 항목 + 가짜 풀) |
| `index.ts` | `BettingEventDetail` 타입 export |

`oddsBp === '0'` 은 **오류가 아니라 "아직 배당 없음"** 이다(BE 가 정한 센티널). 정상값의
하한이 `9500` 이라 겹치지 않는다. 이 판정을 화면이 아니라 타입 주석에 남긴다.

⚠️ 이 파일들은 `-320`(이현우) 이 쓸 것과 같다. **먼저 만들고 통보**한다 — 티켓 설명에도
적어 두었다.

### 3-3. 환경 변수

`fe/.env.example` 에 한 줄 추가하고, 내 `fe/.env` 에도 넣는다.

```dotenv
# mock: 프론트 내부 목업, http: 백엔드 베팅 접수 API 사용
VITE_BETS_ADAPTER=mock
```

**`fe/Dockerfile` 에도 같은 키를 넣는다.** 파일 주석이 *"Keep this list in sync with
fe/.env.example … a missing ARG here does not degrade gracefully"* 라고 못박고 있다 — 빠뜨리면
Vite 가 `undefined` 를 인라인하고 어댑터가 throw 해서 **배포된 화면이 백지**가 된다. 빌드
시점에 박히는 값이라 런타임 환경변수로 고칠 수 없다. `-318` 이 충전 어댑터 키에서 겪은 일이라
같은 실수를 반복하지 않는다. CI·compose 어디에서도 `--build-arg` 를 넘기지 않으므로
**ARG 기본값이 곧 배포값**이다.

```dockerfile
ARG VITE_BETS_ADAPTER=http
ENV ... VITE_BETS_ADAPTER=${VITE_BETS_ADAPTER}
```

⚠️ **`fe/.env` 는 gitignore 라 팀원에게 자동으로 안 간다.** 키가 없으면 어댑터가 throw 해서
**앱이 아예 안 뜬다.** 아래 문구를 팀 채널에 그대로 올린다.

> FE `.env` 에 한 줄 추가해 주세요. 없으면 앱이 로드되지 않습니다.
> `VITE_BETS_ADAPTER=mock` (백엔드 붙일 때는 `http`)
> Vite 는 `.env` 를 빌드 시점에 인라인하므로 **dev 서버를 재시작**해야 반영됩니다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 타입 경계 | `pnpm --filter fe typecheck` — `@app/shared` 를 참조하므로 필요 시 `pnpm build` 선행 |
| 2. 린트 | `pnpm --filter fe lint` (oxlint) |
| 3. 빌드 | `pnpm fe:build` — env 스위치가 빌드 시점에 인라인되므로 여기까지 본다 |
| 4. 계약 대조 | `be/src/modules/bets/dto/*.ts` 의 필드명·타입과 파서를 **한 줄씩 눈으로 대조**하고 결과 문서에 표로 남긴다 |
| 5. env 누락 동작 | `VITE_BETS_ADAPTER` 를 지우고 dev 서버를 띄워 **throw 로 막히는지** 확인 |

⚠️ **이 티켓에는 화면이 없다.** 목업 어댑터가 실제로 도는 것은 `-332`·`-333` 에서 확인된다.
그 사실을 결과 문서에 명시한다. 화면 없는 계층을 검증하겠다고 임시 컴포넌트를 만들지 않는다.

## 5. 하지 않을 것

- **BET_\* 오류 문구** — `errorView.ts` 는 `-333` 범위다. 여기서는 코드를 문자열로 나르기만 한다.
- **지갑 서명 함수** — `-331`.
- **입력 폼·제출 버튼·상태 표시** — `-332`·`-333`·`-334`.
- **내 베팅 목록 조회** — `-335`, 그리고 BE API 자체가 없다.
- **예상 수령액 견적**(`-319`) 연동 — BE 미구현.
- 재시도·타임아웃·폴링 유틸. 지금 소비자가 없다.

## 6. 결정 사항 — BE·FE 코드를 읽고 정했다 (사용자 위임, 2026-09-07)

**① `intents` 는 `AbortSignal` 을 받지 않는다.**
저장소 규칙은 "조회는 받고 생성은 받지 않는다" 이고, `bets.service.ts` 의 `createIntent` 는
**DB 에 아무것도 쓰지 않으므로** 규칙상 조회에 가깝다. 그럼에도 받지 않는 이유는 두 가지다 —
①과 ③을 한 동작으로 다루는 화면에는 중간을 끊을 자리가 없고, **지금 이 인자를 쓸 소비자가
없다**(CLAUDE.md §2-2: 요청받지 않은 유연성을 만들지 않는다). 이유가 "POST 라서" 가 아니라는
것을 코드 주석에 남긴다.

**② 목업도 진짜 서명을 받는 문서를 낸다.**
`be/src/modules/bets/bet-signature.ts` 가 mock 모드에서 쓰는 자리표시자
`0x0000000000000000000000000000000000000185` 를 **그대로** 쓰고, 도메인 이름·버전·타입 정의는
`@app/shared`(`EIP712_DOMAIN_NAME`·`BET_EIP712_TYPES`)에서 가져온다. BE 주석이 근거다 —
*"mock 에는 대조할 체인이 없다. FE 와 BE 가 같은 문자열만 쓰면 검증이 성립한다."*
덕분에 `-333` 에서 지갑 창·서명 거절 경로를 목업으로도 그대로 눌러볼 수 있다.

목업이 재현하는 오류는 **로컬에서 알 수 있는 것만**이다.

| 코드 | 목업 재현 방법 |
|---|---|
| `BET_ALREADY_PLACED` | 같은 이벤트에 두 번 (발급 단계에서 막는다 — BE 와 같은 자리) |
| `BET_NONCE_DUPLICATED` | 같은 문서로 접수를 두 번 |
| `BET_INSUFFICIENT_BALANCE` | 목업 잔액(50000)을 넘는 금액 |

`BET_EVENT_CLOSED`·`BET_AMOUNT_OUT_OF_RANGE` 는 목업이 이벤트를 모르므로 재현하지 않는다.
그 둘은 `-332` 의 폼 검증이 먼저 막는 값이라, 목업 잔액과 달리 화면에서 눌러볼 일이 없다.
**목업 잔액은 인증 목업(`mockAuthAdapter`)과 이어져 있지 않다** — 결과 문서에 적는다.

**③ env 키는 `VITE_BETS_ADAPTER`.**
기존 세 키가 feature 폴더명을 따른다(`VITE_BETTING_EVENTS_ADAPTER`·`VITE_AUTH_ADAPTER`·
`VITE_POINT_CHARGE_ADAPTER`). 폴더가 `bets` 이므로 그대로 맞춘다.

**④ 접수 요청은 손으로 조립하지 않는다.**
`lib/toSubmitRequest.ts` 순수함수가 발급 응답과 서명을 받아 접수 요청을 만든다.
**`eventId` 만 요청값(DB 기본키)에서 오고 나머지는 전부 서명한 문서에서 가져온다** —
`message.eventId` 는 온체인 번호라 접수에 실으면 404 가 난다. 화면마다 이 구분을 다시
기억하게 두지 않는다.
