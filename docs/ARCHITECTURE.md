# 백엔드 아키텍처 구조도 (Backend Architecture)

이 문서에서는 지금까지 구축한 백엔드의 핵심 구조와 데이터 흐름을 보여줍니다.
이 구조의 핵심은 **단방향 데이터 흐름(Unidirectional Data Flow)** 과 **쓰기/읽기의 철저한 분리(CQRS 패턴 유사)** 입니다.

> 환경 세팅은 [SETUP.md](./SETUP.md), 왜 이렇게 정했는지는 [ADR](./adr/)을 보세요.

## 🏗️ 전체 시스템 구조도

![백엔드 아키텍처 구조도](./images/backend-architecture.png)

> **① 수집 → ② 저장 → ③ 제공**  
> 한 방향으로만 흐릅니다.  
> 거꾸로 가는 화살표가 생기는 순간이 아키텍처 규칙 위반입니다.
>
> 화살표 색이 곧 권한   
> — **회색(실선)은 쓰기**, 인덱서만 할 수 있습니다.  
> — **주황(점선)은 읽기**, API 영역은 이것만 할 수 있습니다.

가장 중요한 것은 그림에서 점선 상자로 표시한 **트랜잭션 경계**입니다.
원장 기록·커서 전진·통계 갱신 셋이 **함께 커밋되거나 함께 롤백됩니다.**
셋이 나뉘면 커서만 앞서고 통계가 빈 상태가 생기는데, 그 상태는 재실행으로 복구되지 않습니다.

> 그림을 수정하려면 `docs/images/backend-architecture.svg` 를 편집한 뒤 PNG 로 다시 뽑습니다.

## 📍 핵심 구역 설명

### 1. 수집기 영역 (Indexer Module)

* **역할:** 블록체인의 데이터를 우리 시스템으로 안전하게 가져오는 '택배 기사'입니다.
* **특징:** 데이터를 가져와서 DB에 **쓰는(Write)** 역할만 담당합니다. API 요청을 직접 받지 않습니다.

### 2. 데이터베이스 (PostgreSQL)

* **ChainEvents (원장):** 절대 수정되거나 지워지지 않는 영구적인 원본 기록입니다.
* **IndexerCursor (책갈피):** 어디까지 읽었는지 기억합니다.
* **프로젝션:** 고객이 보기 편하게 미리 계산해 둔 '통계/결과' 테이블입니다. 체인에서 유래한 값은 인덱서만 씁니다 — `betting_events` · `betting_options`, 그리고 `bets` · `point_transactions` 의 이행 결과 컬럼이 여기 해당합니다.

### 3. API 영역 (modules/)

* **역할:** 고객(프론트엔드)이 데이터를 달라고 하면 꺼내서 보여주는 '매장 직원'입니다.
* **특징:** 오직 DB(프로젝션)를 **읽기(Read)** 만 할 수 있습니다. 절대로 이 영역에서 DB의 데이터를 직접 수정해서는 안 됩니다. (아키텍처 규칙)

### 4. 과거 복구 전담 스크립트 (Replay)

* **역할:** 프로젝션(통계)이 망가졌거나 통계 기준이 바뀌었을 때, 기존 통계를 다 지우고 원장(ChainEvents)을 바탕으로 통계를 처음부터 다시 짓는 대공사 스크립트입니다.
* **주의:** 커서(책갈피)는 **건드리지 않습니다.** 커서는 통계가 아니라 "체인을 어디까지 읽었는가" 라는 원장의 메타데이터이기 때문입니다.

---

## 🔒 지켜지는 불변식 4가지

구조도만으로는 안 보이지만, 이 넷이 깨지면 데이터가 조용히 틀어집니다.

| 불변식 | 무슨 뜻인가 | 깨지면 |
|---|---|---|
| **한 트랜잭션** | 원장 기록·통계 갱신·커서 전진이 같이 커밋된다 | 커서만 앞서고 통계가 빈 상태가 생기는데, 재실행으로 복구되지 않는다 |
| **멱등성** | 같은 이벤트를 두 번 흘려도 결과가 같다 | 서버가 재시작할 때마다 카운트가 부풀어 오른다 |
| **순서 보존** | 같은 블록 안에서는 `logIndex` 오름차순 | 재계산(Replay) 결과가 원래와 달라진다 |
| **확정 블록** | 체인 머리보다 `CHAIN_CONFIRMATIONS` 만큼 뒤에서 따라간다 | 되돌려진 블록(리오그)의 이벤트를 진짜로 착각한다 |
| **커서는 주소별, 트랜잭션은 하나** | 감시 주소마다 커서가 하나씩 있고, 한 틱이 그 커서 전부를 같은 트랜잭션에서 전진시킨다 | 커서를 따로 커밋하면 정산(마켓)과 잔액(토큰)이 다른 시점에 반영되어 화면이 서로 어긋난다 |

멱등성은 DB 제약으로 강제됩니다.  
— `ChainEvents` 에 `(chainId, txHash, logIndex)` 유니크 제약이 걸려 있어, 같은 로그는 두 번 들어갈 수 없습니다.

**순서 보존에는 전제가 있습니다.**  
— 폴러는 **한 틱에서 읽어 온 이벤트끼리만** `(blockNumber, logIndex)` 로 정렬합니다. 블록 *사이* 순서까지 원장과 같으려면 **감시 주소들의 커서가 나란히 전진해야** 합니다.
— 배포 블록이 달라서 커서가 다른 것은 **안전합니다.** 뒤처진 구간에는 그 주소의 이벤트가 없기 때문입니다.
— 하지만 **돌고 있는 인덱서에 감시 주소를 추가하면 깨집니다.** 새 주소의 옛 블록 이벤트가 이미 처리된 최신 블록 뒤에 실행되는데, Replay 는 원장을 전역 정렬해 읽으므로 두 결과가 갈립니다. **주소를 추가했다면 Replay 를 돌려야 합니다.**

---

## 🧭 디렉터리 지도

```
be/src/
├── clients/chain/          체인과 말하는 유일한 통로
│   ├── chain.port.ts         읽기 인터페이스 + 감시 주소 토큰
│   ├── admin-tx.port.ts      쓰기 인터페이스 (관리자 직접 전송)
│   ├── watched-events.ts     읽는 이벤트 이름과 ABI 조각
│   └── adapters/             구현체 — mock / rpc
├── indexer/                온체인 데이터를 쓰는 유일한 곳
│   ├── indexer.service.ts    폴러 본체 (tick)
│   ├── indexer.scheduler.ts  주기 실행
│   ├── handlers/             이벤트별 통계 갱신 규칙
│   └── replay/               재계산 CLI
├── modules/                기능 슬라이스 (읽기 전용)
│   └── <슬라이스>/            controller → service → prisma
└── common/                 공통 배선
    ├── config/               환경변수 검증 (zod)
    ├── interceptors/         응답 봉투
    ├── filters/              에러 응답
    └── prisma/               DB 클라이언트
```

**어댑터를 갈아끼우는 구조가 핵심입니다.** 인덱서는 `chain.port.ts` 라는 인터페이스만 알고, 그 뒤에 목(Mock)이 있는지 실제 노드가 있는지 모릅니다. 그래서 `CHAIN_ADAPTER` 환경변수 하나로 갈아끼워도 **인덱서 코드는 한 줄도 바뀌지 않습니다.**

---

## 🔌 API 규약 (프론트엔드용)

전역 프리픽스는 `/api/v1` 입니다. **모든 응답은 같은 봉투에 담깁니다.**

> 📘 **API 문서는 서버를 띄우면 [`/api/v1/docs`](http://localhost:3000/api/v1/docs) 에서 볼 수 있습니다.**
> 엔드포인트 목록·요청·응답 모양이 코드에서 자동으로 생성되고, 브라우저에서 바로 호출해 볼 수 있습니다.
> 아래 표는 사람이 관리하므로 어긋날 수 있습니다 — **다르면 `/docs` 쪽이 맞습니다.**

### 성공

```json
{ "success": true, "data": { ... } }
```

### 실패

```json
{ "success": false, "error": { "code": "NOT_FOUND", "message": "..." } }
```

**화면 분기는 HTTP 상태가 아니라 `code` 로 합니다.** 상태 400 하나에 여러 사유가 섞이기 때문입니다.

검증 실패에는 `details` 가 함께 옵니다.

```json
{ "success": false,
  "error": { "code": "VALIDATION_FAILED",
             "message": "입력값이 올바르지 않습니다.",
             "details": [{ "field": "value", "reasons": ["value should not be empty"] }] } }
```

아래는 **공통 코드**입니다. 도메인 코드는 **그 코드를 실제로 던지는 기능이 생길 때**
`be/src/common/errors/codes.ts` 에 추가됩니다. 이름 규칙은 정해져 있지 않습니다 —
자세한 사정은 `codes.ts` 주석에 있습니다.

| 코드 | HTTP | 언제 |
|---|---|---|
| `INVALID_REQUEST` | 400 | 요청이 잘못됐지만 필드 단위로 특정되지 않을 때 |
| `VALIDATION_FAILED` | 400 | DTO 검증 실패. `details` 에 필드별 사유가 있다 |
| `UNAUTHORIZED` | 401 | |
| `FORBIDDEN` | 403 | |
| `NOT_FOUND` | 404 | |
| `CONFLICT` | 409 | |
| `UNPROCESSABLE_ENTITY` | 422 | |
| `TOO_MANY_REQUESTS` | 429 | |
| `INTERNAL_ERROR` | 5xx | |

**인증 도메인 코드**입니다. 이름의 원본은 프론트의
`fe/src/features/auth/model/types.ts` · `fe/src/app/types.ts` 입니다.

| 코드 | HTTP | 언제 | 던지는 곳 |
|---|---|---|---|
| `USER_LOGIN_ID_DUPLICATED` | 409 | 같은 아이디로 가입한 사람이 이미 있다 | `sign-up` |
| `USER_NICKNAME_DUPLICATED` | 409 | 같은 닉네임이 이미 있다 | `sign-up` |
| `WALLET_ALREADY_BOUND` | 409 | 그 지갑이 이미 다른 계정에 묶여 있다 | `sign-up` |
| `NONCE_EXPIRED` | 400 | 논스가 만료됐거나, 형식이 깨졌거나, 위조됐다 | `sign-up` |
| `SIGNATURE_INVALID` | 400 | 서명을 복구할 수 없거나 서명자가 요청한 주소와 다르다 | `sign-up` |
| `TOKEN_EXPIRED` | 401 | **세션이 끝났다** — 토큰이 만료됐거나 로그아웃으로 무효가 됐다 | 인증 가드 |

> `UNAUTHORIZED` 와 `TOKEN_EXPIRED` 는 **HTTP 상태가 똑같이 401** 입니다. 구분은 코드로 합니다.
> 만료는 토큰 안에 평문으로 적혀 있어 알려 줘도 새로 새는 정보가 없지만, 토큰이 없거나
> 위조된 경우는 사유를 나누는 순간 "어디까지 맞았는지" 를 알려주는 셈이 됩니다.

> 논스 관련 실패를 사유별로 나누지 않는 것은 의도적입니다 — 어디까지 맞았는지 알려주는 셈이
> 됩니다. 자세한 것은 `be/src/modules/auth/wallet-challenge.ts` 주석에 있습니다.

> `5xx` 는 내부 메시지를 클라이언트로 흘리지 않습니다. `message` 가 비어 있는 것이 정상입니다.
>
> 위 표의 HTTP 열은 **던진 쪽이 코드를 명시하지 않았을 때의 폴백**입니다. 도메인 예외는
> `AppException` 으로 코드를 직접 실어 던지므로 이 표를 거치지 않습니다.
>
> `error.requestId` 는 S15P21A503-232 에서 구현되어 모든 실패 응답 및 로깅에 포함됩니다.

### 현재 열려 있는 엔드포인트

| 메서드 | 경로 | 인증 | 설명 |
|---|---|---|---|
| `GET` | `/api/v1/health` | 공개 | DB 연결까지 확인 (`{ "db": "ok" }`) |
| `GET` | `/api/v1/auth/availability` | 공개 | 아이디·닉네임 사용 가능 여부 (`?field=loginId\|nickname&value=`) |
| `POST` | `/api/v1/auth/wallet-nonce` | 공개 | 지갑 소유권 챌린지 발급. 저장소 없는 논스 + 서명할 문구 (만료 5분) |
| `POST` | `/api/v1/auth/sign-up` | 공개 | 회원가입. 지갑 서명을 검증하고 계정 생성 + 지갑 바인딩 (201) |
| `POST` | `/api/v1/auth/log-in` | 공개 | 로그인. 액세스 토큰을 응답 바디로 발급 (200, 만료 7일) |
| `POST` | `/api/v1/auth/log-out` | **필요** | 로그아웃. `users.tokenVersion` 을 올려 **모든 기기**의 토큰을 무효화 (200) |
| `GET` | `/api/v1/auth/session` | **필요** | 세션 조회. 로그인한 사용자 4필드. **비로그인은 401** — 프론트가 그것을 "로그인 안 됨" 으로 읽는다 |
| `GET` | `/api/v1/users/{userId}` | **필요** | 내 정보 조회. 회원정보·바인딩 지갑·잔액 2종 9필드. **잔액은 문자열, 지갑은 소문자** (S15P21A503-172). **본인만 조회할 수 있다** — 타인 ID 는 존재 여부와 무관하게 403, 형식 오류는 400 이다. `/me` 하위였던 본인 조회 경로 전부가 `/users/{userId}` 로 옮겨졌고 **옛 경로는 남아 있지 않다** (S15P21A503-409) |
| `GET` | `/api/v1/betting-events` | 공개 | 이벤트 목록. 전 상태를 최신순으로 (`?page=1&size=20&status=OPEN`). **`status` 는 저장값이 아니라 조회 시점의 판정값** — 화면 마감이 지난 `OPEN` 은 `CLOSED` 로 나온다. 화면 마감(`displayClosesAt`)을 함께 내려준다 (S15P21A503-179) |
| `GET` | `/api/v1/admin/betting-events` | **관리자** | 위와 **응답이 완전히 같다.** 같은 서비스 메서드를 인가만 걸어 노출한다 — 관리자 화면과 사용자 화면을 별도 페이지·API 로 나눈 설계(S15P21A503-57)를 따른 것이고, 갈라질 때 이쪽 DTO 만 넓힌다 (S15P21A503-285) |
| `POST` | `/api/v1/admin/betting-events` | **관리자** | 이벤트 생성. 대기소에 메타를 남기고 온체인 생성을 요청한 뒤 **즉시 응답**(201). 응답은 `chainId`·`txHash`·`nonce` 뿐 — **이벤트 번호는 채굴돼야 정해진다** (S15P21A503-177) |
| `GET` | `/api/v1/admin/betting-events/pending` | **관리자** | 장기 잔류 대기 건. 대기소에 있는데 `betting_events` 에 짝이 없는 줄. **정상이면 비어 있다** (`?staleMinutes=10`) |
| `POST` | `/api/v1/point-transactions/charges` | **필요** | 포인트 충전(모킹 PG). 결제 결과를 원장에 남기고 성공이면 바인딩 지갑으로 민팅을 요청한 뒤 **즉시 응답**(201). **거절도 201 이다** — 원장 줄이 `FAILED` 로 만들어지고 구분은 `status` 가 한다. **응답에 잔액이 없다** — 잔액은 민팅 확정 로그가 도착해야 는다(S15P21A503-175). 같은 `paymentId` 재요청은 409 (S15P21A503-174) |

워킹 스켈레톤 검증용이던 `GET /api/v1/demo/items` 는 데모 모듈과 함께 제거됐습니다 (S15P21A503-152).

**인증은 `Authorization: Bearer <accessToken>` 헤더로만 합니다.** 쿠키를 쓰지 않고 리프레시 토큰도
두지 않습니다 — 만료되면 다시 로그인합니다 (S15P21A503-170).

표의 **관리자** 는 인증에 더해 `users.role === 'ADMIN'` 이어야 한다는 뜻입니다. 판정은
`common/auth/admin.guard.ts` 가 하고, 관리자 컨트롤러에만 `@UseGuards(AdminGuard)` 로 붙습니다 —
인증과 달리 인가는 라우트마다 다르므로 전역으로 걸지 않습니다 (S15P21A503-177).
가입 API 는 `role` 을 받지 않으므로 관리자 계정은 시드로만 만들어집니다.

### ⚠️ 인증은 기본값이 "필요함" 입니다 (S15P21A503-171)

전역 가드(`JwtAuthGuard`)가 모든 라우트 앞에 서 있습니다. **새로 만드는 엔드포인트는 아무것도
하지 않으면 인증이 필요합니다.** 비로그인도 볼 수 있어야 하면 `@Public()` 을 붙입니다.

```ts
import { Public } from '../../common/auth/public.decorator';

@Public()
@Get()
list() { ... }   // 비로그인도 조회 가능
```

방향이 이쪽인 이유는 **깜빡했을 때 어느 쪽으로 실패하느냐** 때문입니다. 반대로 두면 인증을
빠뜨린 엔드포인트가 조용히 열린 채 배포되고, 지금 방향이면 401 로 막혀서 바로 드러납니다.

> 이벤트 목록·상세(S15P21A503-179 · 181)와 응모 이벤트(201)가 **이것을 붙여야 하는 예정
> 엔드포인트**입니다. 179 의 완료 기준 *"비로그인도 조회할 수 있다"* 를 만족시키는 것이
> 그 데코레이터입니다.

인증을 통과한 요청은 `@CurrentUser()` 로 사용자(`userId`·`nickname`·`walletAddress`·`role`)를
받습니다. 컨트롤러는 헤더도 토큰도 직접 보지 않습니다.

**401 의 코드는 두 가지입니다.** 만료됐거나 로그아웃된 토큰은 `TOKEN_EXPIRED`,
토큰이 없거나 위조된 경우는 `UNAUTHORIZED` 입니다 (`docs/api_convention.md` §2 · §4).

**이 표는 "무엇이 있는가" 목록이고, 요청·응답의 상세 모양은 `/api/v1/docs` 가 원본입니다.**
서버를 띄우지 않고 저장소만 읽는 경우(MR 리뷰·구조 파악)를 위해 목록은 여기 남겨 둡니다.
엔드포인트당 한 줄이라 유지비가 거의 없습니다. 응답 봉투 형태는 아래와 같습니다.

```jsonc
{
  "success": true,
  "data": [
    {
      "id": "42",                     // ID 도 문자열로 통일
      "amount": "1000",               // 금액은 최소 단위 문자열
      "closesAt": "2026-08-27T03:50:17.327Z"
    }
  ]
}
```

### ⚠️ 큰 숫자는 반드시 문자열입니다

블록체인의 `uint256` 은 최대 **10진수 78자리** 입니다. JavaScript 의 `number` 로는 표현할 수 없습니다.

```
115792089237316195423570985008687907853269984665640564039457584007913129639935
```

그래서 백엔드는 이런 값을 **항상 문자열로** 내보냅니다. 프론트에서 `Number(...)` 로 바꾸면 **조용히 값이 틀어집니다.**

```js
Number("9007199254740993")  // → 9007199254740992   ← 틀렸는데 에러가 안 난다
```

금액·수량 계산이 필요하면 `BigInt` 를 쓰세요.

---

## 📏 아키텍처 규칙 4가지

이 규칙들은 **사람이 아니라 도구가 지킵니다.** 규칙 2·3 은 `be/.dependency-cruiser.cjs` 로 기계화되어 CI 가 매번 검사합니다.

| | 규칙 | 왜 |
|---|---|---|
| **1** | 도메인 규칙(정산·미리보기 산식)을 백엔드에서 재구현하지 않는다 | 컨트랙트가 원본이다. 두 벌이면 반드시 어긋난다 |
| **2** | 온체인 유래 데이터를 쓰는 곳은 `indexer/` 뿐이다 | 쓰는 곳이 둘이면 어느 쪽이 맞는지 알 수 없다 |
| **3** | 다른 모듈을 직접 import 하지 않는다 — ID 로 참조한다 | 모듈이 서로 얽히면 하나를 고칠 때 전부를 봐야 한다 |
| **4** | 새 추상화·라이브러리·계층을 추가하면 ADR 을 남긴다 | "나중에 필요할 것 같아서" 는 도입 사유가 아니다 |

규칙 3 이 가장 자주 부딪힙니다. **다른 모듈의 Service 를 부르고 싶어지면 그게 신호입니다** — 데이터가 필요하면 ID 로 참조하고, 정말 협력이 필요하면 설계를 다시 보세요.

---

## ⚙️ 환경변수

`be/.env.example` 을 복사해서 시작합니다. 값은 zod 로 검증하며, **틀리면 서버가 아예 뜨지 않습니다.**

| 변수 | 기본값 | 설명 |
|---|---|---|
| `NODE_ENV` | `development` | `development` \| `test` \| `production` |
| `PORT` | `3000` | |
| `CORS_ORIGIN` | `http://localhost:5173` | 프론트 개발 서버 |
| `DATABASE_URL` | — | **필수** |
| `CHAIN_ADAPTER` | — | **필수** · `mock` \| `rpc` |
| `CHAIN_ID` | `31337` | 로컬 hardhat |
| `CHAIN_RPC_URL` | — | `rpc` 일 때 필수 |
| `CHAIN_MARKET_ADDRESS` | — | `rpc` 일 때 필수 · PredictionMarket. 인덱서가 읽고 관리자가 쓴다 |
| `CHAIN_POINT_TOKEN_ADDRESS` | — | `rpc` 일 때 필수 · PointToken. **마켓 주소와 달라야 한다** |
| `CHAIN_ADMIN_PRIVATE_KEY` | — | `rpc` 일 때 필수 · `createEvent`·`settle`·`cancel`·민팅 |
| `CHAIN_RELAYER_PRIVATE_KEY` | — | `rpc` 일 때 필수 · 배치 제출. **관리자 키와 달라야 한다** |
| `CHAIN_CONFIRMATIONS` | `5` | **로컬은 0** — 아래 참고 |
| `INDEXER_POLL_MS` | `3000` | 폴링 주기 (최소 500) |
| `INDEXER_BATCH_BLOCKS` | `500` | 한 번에 읽는 블록 수 |
| `CLOSE_MARGIN_SECONDS` | — | **필수 · 기본값 없음** · 초 단위. 로컬 15 / Sepolia 60 — 아래 참고 |
| `WALLET_CHALLENGE_SECRET` | — | **필수** · 32자 이상. `JWT_SECRET` 과 달라야 한다 |
| `JWT_SECRET` | — | **필수** · 32자 이상 |
| `AI_ADAPTER` | — | **필수** · `http` \| `fallback` |
| `AI_BASE_URL` | — | `http` 일 때 필요 |
| `AI_TIMEOUT_MS` | `3000` | |
| `NOTI_ADAPTER` | `console` | |

> 개인키·시크릿은 `.env` 에만 둡니다. `.env` 는 gitignore 되고, `.env.example` 과 `.env.test` 는
> 커밋되므로 **실값을 적지 않습니다.** 시크릿 생성은 `openssl rand -hex 32`.

앱이 읽지 않고 **도구가 읽는** 값도 있습니다. 표에 없다고 빼먹지 마세요.

| 변수 | 누가 읽나 | 설명 |
|---|---|---|
| `SHADOW_DATABASE_URL` | `prisma.config.ts` | 마이그레이션·스키마 검사용. **DB 가 미리 만들어져 있어야** 합니다 |

### ⚠️ 로컬에서는 `CHAIN_CONFIRMATIONS=0`

가장 흔하게 막히는 지점입니다.

hardhat 로컬 노드는 **트랜잭션이 있을 때만 블록을 만듭니다.** 아무도 트랜잭션을 보내지 않으면 블록 높이가 멈춰 있습니다. 그런데 인덱서는 리오그를 피하려고 머리보다 뒤에서 따라갑니다.

```
블록 높이 4, CHAIN_CONFIRMATIONS=5  →  안전 지점 = -1  →  아무것도 처리하지 않음
```

이벤트가 쌓여 있어도 한 건도 처리되지 않고, **에러도 나지 않습니다.** 로컬 체인은 리오그가 없으니 뒤에서 따라갈 이유 자체가 없습니다.

### ⚠️ `CLOSE_MARGIN_SECONDS` — 기본값이 없는 이유

**화면 마감 = `closesAt` − 이 값** 입니다. 베팅 접수는 화면 마감까지만 받고, 그 시점에 남은 대기 건을 편성 조건 무시하고 즉시 강제 제출합니다.

왜 이런 구조인가 — 베팅은 서명을 모아 배치로 보냅니다. 마감 직전에 접수된 건은 배치가 편성돼 체인에 도착하는 사이에 온체인 마감이 지나버릴 수 있고, 그러면 **컨트랙트가 그 건들을 전부 거절합니다.** 여유를 두고 미리 접수를 닫으면 배치가 도착할 때 아직 `closesAt` 이전이라 정상 수용됩니다.

> 대안 — 컨트랙트가 "백엔드가 마감 전에 접수했다"는 주장을 믿게 하는 방식 — 은 채택하지 않았습니다. 백엔드가 마감 후 베팅을 끼워넣을 수 있게 되어 온체인 신뢰성이 무너집니다.

`CHAIN_CONFIRMATIONS` 와 **같은 종류의 함정**이라 기본값을 두지 않았습니다. 환경마다 맞는 값이 다르고, 틀려도 아무 에러 없이 조용히 오작동합니다.

| 값 | 증상 |
|---|---|
| 너무 작다 | 마감 직전 베팅이 거절된다. **강제 제출 경로가 한 번도 안 밟혀** 시연 당일 처음 실행된다 |
| 너무 크다 | "화면은 마감인데 체인은 한참 열려 있는" 구간이 길어진다 |

```
로컬(hardhat, 즉시 채굴)          15
Sepolia(블록 12초 + 재전송 여지)   60
```

---

## 🚀 자주 쓰는 명령어

저장소 **루트**에서 실행합니다.

```powershell
pnpm infra:up          # DB 컨테이너 (개발용 5442, 테스트용 5443)
pnpm dev               # 백엔드 개발 서버 (watch)
pnpm test              # 단위 + e2e/통합 전부
pnpm lint              # ESLint
pnpm typecheck         # 워크스페이스 전체 tsc
pnpm depcruise         # 아키텍처 규칙 2·3 검사
pnpm migrate           # Prisma 마이그레이션
pnpm replay            # 프로젝션 재계산
```

체인이 필요하면:

```powershell
docker compose -f infra/docker-compose.yml --profile chain up -d
pnpm chain:deploy:local
```

> `chain` 은 profile 로 묶여 있어 그냥 `up -d` 하면 뜨지 않습니다.
> 컨테이너를 내리면 체인이 초기화되므로 **다시 띄웠다면 배포도 다시** 해야 합니다.

---

## 🧪 테스트 3층

| 층 | 위치 | DB | 무엇을 지키나 |
|---|---|---|---|
| **단위** | `be/src/**/*.spec.ts` | 안 씀 | 로직 하나의 동작 |
| **통합** | `be/test/*.integration-spec.ts` | `db-test` (5443) | 트랜잭션·유니크 제약처럼 **DB의 성질**에 기대는 불변식 |
| **e2e** | `be/test/*.e2e-spec.ts` | `db-test` (5443) | HTTP 요청부터 응답 봉투까지 |

통합·e2e 는 `db-test` 하나를 공유하므로 **직렬로 실행됩니다**(`maxWorkers: 1`). 병렬로 돌리면 서로의 데이터를 지웁니다.

여기에 컨트랙트 층이 하나 더 붙습니다. `contracts/test/*.ts` 는 `hardhat test` 가 매번 새로 띄우는 **인메모리 체인**에서 돌기 때문에 DB 도 실행 중인 노드도 요구하지 않습니다. 그래서 `pnpm test` 와 CI 가 그대로 함께 돌립니다 — 백엔드가 의존하는 ABI·이벤트 `topic0`·에러 셀렉터의 고정값이 여기서 지켜집니다.

실행 중인 노드(`pnpm chain:node`)가 필요한 것은 테스트가 아니라 `pnpm chain:deploy:*` 같은 배포 스크립트입니다.

---

## 🧹 나중에 지울 것들

지금 코드에는 **워킹 스켈레톤 검증용 임시 산출물**이 섞여 있습니다. 실제 슬라이스(참여·정산) 개발이 시작되면 정리 대상입니다.

이것들은 기능이 아니라 **아키텍처가 실제로 동작하는지 확인하는 리트머스지**입니다. "체인 이벤트 하나가 API 응답까지 도달한다" 를 증명하고 나면 역할이 끝납니다.

| 대상 | 무엇 | 상태 |
|---|---|---|
| `be/src/modules/demo/` | 데모 API | ✅ 제거 (S15P21A503-152) |
| `be/src/indexer/handlers/demo-committed.handler.ts` | 데모 핸들러 | ✅ 제거 (S15P21A503-152) |
| `DemoItem` 모델 | 데모 프로젝션 테이블 | ✅ 제거 (S15P21A503-152) |
| `contracts/contracts/DemoEmitter.sol` | 더미 컨트랙트 | ✅ 제거 (S15P21A503-307) |
| `contracts/contracts/Ping.sol` | 툴체인 스모크 테스트 | ✅ 제거 (S15P21A503-307) |

### 보류된 통합 테스트

데모 프로젝션이 사라지면서 **검증 대상을 잃은 통합 테스트 두 개**가 있습니다. `it.todo` 형태로 항목만 남겨 뒀습니다. `replay.integration-spec.ts` 에 함께 달려 있던 `DemoCommitted` 기준 원본 주석은 S15P21A503-307 이 `DemoEmitter` 를 지우면서 되살릴 기준이 없어져 제거했습니다 (원본은 git 이력에 있습니다).

| 파일 | 무엇을 지키던 것인가 |
|---|---|
| `be/test/indexer.integration-spec.ts` | 원장 적재 · 프로젝션 갱신 · 커서 전진이 한 트랜잭션에서 함께 일어남 |
| `be/test/replay.integration-spec.ts` | replay 가 폴러 결과를 재현 · 멱등 · 망가진 프로젝션 복구 · 커서 불변 · 블록 순서 정렬 |

**프로젝션 핸들러 6종(`EventCreated`, `BetPlaced`, `BetRejected`, `EventSettled`, `EventCancelled`, `Transfer`)이 구현되어 동작 중입니다** (S15P21A503-177, -189, -190, -175). 핸들러 레지스트리는 `be/src/indexer/handlers/index.ts` 에 정의되어 있으며, 폴러와 replay CLI 가 이 레지스트리를 공유합니다.

> 각 도메인 이벤트 처리 및 프로젝션 갱신 검증은 `be/src/indexer/handlers/*.spec.ts` 단위 테스트와 슬라이스별 테스트가 담당합니다.

---

## 📚 더 읽을 것

| 문서 | 내용 |
|---|---|
| [SETUP.md](./SETUP.md) | 개발 환경 세팅 (처음이라면 여기부터) |
| [design_priority.md](./design_priority.md) | 설계 문서 우선순위와 대체 조항 (정본 SSOT) |
| [api_convention.md](./api_convention.md) | API 규약 정본 (URL, 상태 코드, 봉투) |
| [ADR-0000](./adr/0000-tech-stack.md) | 기술 스택을 왜 이걸로 골랐나 |
| [ADR-0001](./adr/0001-architecture.md) | 모듈러 모놀리스와 인덱서·프로젝션 구조 |
| [ADR-0002](./adr/0002-indexer-single-writer.md) | 왜 인덱서만 쓰기를 담당하나 |
| [ADR-0003](./adr/0003-public-testnet.md) | 퍼블릭 테스트넷 선택 |
| [git_convention.md](./git_convention.md) | 브랜치·커밋·MR 규칙 |
| [jira_convention.md](./jira_convention.md) | 이슈 작성 규칙 |
