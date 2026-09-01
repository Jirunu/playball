# [S15P21A503-232] 에러 응답 requestId 생성과 로그 연동 — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-232](https://ssafy.atlassian.net/browse/S15P21A503-232) — `[BE] 에러 응답 requestId 생성과 로그 연동` |
| **브랜치** | `feature/S15P21A503-232-request-id` (from `develop` @ `87f246a`) |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **담당** | 이예준 · 우선순위 Medium · SP 3 → **1 로 낮출 것을 제안** (§3) |
| **완료 기준** | 에러 응답의 `requestId` 로 서버 로그를 검색해 그 요청의 기록을 찾을 수 있다. 동시 요청에서도 섞이지 않는다 |

---

## 1. 왜 이 작업이 필요한가

`-230` 이 4xx 도 로그에 남기도록 고쳤다. 그래서 **400 이 왜 났는지는 남는다.**

```ts
this.logger.warn({ status, code, details });   // all-exceptions.filter.ts
```

**그런데 그 로그가 어느 요청의 것인지 알 방법이 없다.** 사용자가 "오류가 났어요" 라고 하면
같은 시각의 로그 여러 줄 중 무엇이 그 사람 것인지 고를 수 없다. 동시 요청이 섞이면 더하다.

프론트는 이미 기다리고 있다 — `fe/src/app/types.ts` 의 `ApiFailure` 가
`error.requestId?` 를 optional 로 두고 `ApiError` 클래스가 그 값을 담아 둔다
(*"온체인 비동기 처리 추적용. 서버가 안 주면 undefined"*).

---

## 2. 현재 상태 — 자리가 이미 잡혀 있다

`-230` 이 나머지를 다 하면서 이 티켓이 들어올 자리를 남겨 두었다.

| | |
|---|---|
| `AllExceptionsFilter` | 코드·메시지·`details` 를 응답에 싣고 4xx/5xx 를 로그에 남긴다. **`requestId` 만 없다** |
| `envelope.ts` 의 `ApiErrorBody` | 주석: *"`requestId` 는 아직 없다 (…) **232 가 여기에 한 줄을 더하면 문서가 함께 따라온다**"* |
| `configureApp()` | `-229` 가 만든 공유 배선 지점. e2e 도 같은 함수를 탄다 |
| 커스텀 로거 | **없다.** Nest 기본 `Logger` 를 쓴다 |
| 미들웨어 | **하나도 없다** |

---

## 3. 핵심 결정 — `AsyncLocalStorage` 를 쓰지 않는다

티켓 본문에 *"AsyncLocalStorage 도입 여부 판단이 여기 들어간다. 이 티켓에서 가장 불확실한
부분이다"* 라고 적어 두었다. **측정해 보니 답이 분명하다.**

### 3-1. 측정 — 요청 경로에서 로그를 쓰는 곳이 하나뿐이다

`new Logger(` 를 쓰는 파일 7개를 전수 확인했다.

| 파일 | 요청 컨텍스트인가 |
|---|---|
| `common/filters/all-exceptions.filter.ts` | ✅ **유일** |
| `indexer/indexer.service.ts` · `indexer.scheduler.ts` | ❌ 백그라운드 폴러 |
| `indexer/replay/replay.service.ts` · `replay.cli.ts` | ❌ CLI |
| `clients/chain/adapters/rpc-chain.adapter.ts` · `admin-tx.module.ts` | ❌ 부팅·폴러 |

**ALS 의 값은 "여러 로그 지점이 같은 id 를 자동으로 물고 간다" 는 것이다.** 그런데 물고 갈
지점이 하나다. 지금 넣으면 **없는 로그를 위한 인프라**를 만드는 것이고, 커스텀
`LoggerService` + `app.useLogger()` 까지 딸려 와서 로그 포맷이 전역으로 바뀐다 — 다른
파트도 영향을 받는다.

CLAUDE.md 2-2 가 이 상황을 정확히 말한다 — *"한 번 쓰는 코드에 추상화를 만들지 않는다",
"예상에 근거한 것은 넣지 않는다"*.

### 3-2. 그래서 이렇게 한다

```
요청 도착
  ↓  미들웨어 — randomUUID() 를 만들어 req 에 붙인다
컨트롤러 · 서비스
  ↓  예외
AllExceptionsFilter
  ↓  req 에서 id 를 읽어
     ① 응답 봉투 error.requestId 에 싣는다
     ② 자기 로그 줄에 같은 값을 남긴다
```

**상태 공유가 없다.** id 가 `req` 객체에 붙으므로 요청마다 자연히 격리되고, 동시 요청이
섞일 구조적 여지가 없다.

### 3-3. 나중에 ALS 가 필요해지면

**두 번째 요청-경로 로그 지점이 생기는 순간**이 그때다. 미들웨어가 이미 그 자리이므로
`als.run({ requestId }, next)` 로 감싸고 커스텀 로거를 붙이면 된다. 지금 구조가 그 확장을
막지 않는다 — 이 판단 근거를 미들웨어 파일 주석에 남긴다.

### 3-4. SP 재산정 제안

ALS 가 빠지면서 불확실성이 사라졌다. 미들웨어 하나 + 필터 두 줄 + 문서 한 줄 + e2e 다.
**SP 3 → 1 로 내리는 것이 정직하다.** (원래 3 을 잡은 이유가 ALS 판단이었다.)

---

## 4. 무엇을 할 것인가

| 파일 | 내용 |
|---|---|
| `be/src/common/request-id/request-id.middleware.ts` | **신규.** id 생성 + `req` 에 부착 |
| `be/src/bootstrap.ts` | `app.use(...)` 한 줄. **e2e 도 자동으로 탄다** |
| `be/src/common/filters/all-exceptions.filter.ts` | 응답과 로그에 `requestId` |
| `be/src/common/swagger/envelope.ts` | `ApiErrorBody` 에 필드 + 주석 정리 |
| `be/test/app.e2e-spec.ts` | 단언 추가 |

### 4-1. 타입을 캐스트 없이 붙인다

`req.requestId` 는 Express 타입에 없다. **전역 module augmentation 을 쓰지 않는다** — 한
곳에서만 쓰는데 `express.Request` 를 전역으로 넓히면 다른 파트 코드에도 그 필드가 있는
것처럼 보인다.

```ts
export interface RequestWithId { requestId: string }
```

필터는 `host.switchToHttp().getRequest<Request & RequestWithId>()` 로 받는다 —
`getRequest` 가 제네릭이라 **`as` 캐스트가 필요 없다.**

### 4-2. id 형식은 `crypto.randomUUID()`

Node 22 내장이라 의존성이 없다. 36자로 로그에서 눈에 띄고 grep 이 쉽다. 짧은 base36 을
직접 만들 이유가 없다 — 충돌 걱정 없이 표준을 쓴다.

### 4-3. 클라이언트가 보낸 `X-Request-Id` 를 받지 않는다

분산 추적에서는 들어온 헤더를 이어받는 것이 정석이지만, **지금 그 헤더를 보내는 곳이 없고**
클라이언트가 준 문자열을 그대로 로그에 쓰면 로그 위조·과대 길이 문제가 생긴다.
**서버가 만든 값만 쓴다.** 필요해지면 그때 화이트리스트와 길이 제한을 함께 넣는다.

---

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| ① | 4xx 응답에 `requestId` 가 있다 | `/boom/client` → `error.requestId` 가 UUID 모양 |
| ② | **5xx 에도 있다** | `/boom/server` → `message` 는 없어도 `requestId` 는 있어야 한다. 5xx 야말로 추적이 필요하다 |
| ③ | 로그와 응답의 값이 같다 | `logger.warn`/`error` 를 감시해 응답의 id 와 대조 |
| ④ | **동시 요청에서 섞이지 않는다** | 동시에 20건을 던져 `requestId` 20개가 전부 다른지 |
| ⑤ | 요청마다 새로 생긴다 | 같은 경로를 두 번 불러 값이 다른지 |
| ⑥ | 성공 응답은 모양이 안 바뀐다 | `/health` 가 여전히 `{success, data}` — 봉투를 넓히지 않았다 |
| ⑦ | 회귀 | `pnpm test` · `test:e2e` · `depcruise` · `lint` · `typecheck` |

### 5-1. ④가 증명하는 것과 못 하는 것

20개가 전부 다르면 **id 가 공유되지 않는다**는 것은 증명된다. "각 응답이 자기 요청의 id 를
받았다" 는 것까지는 직접 증명하지 못한다 — 다만 id 가 `req` 객체에 붙으므로 **구조적으로
어긋날 수 없다.** 공유 저장소가 없기 때문이다. 결과 문서에 이 한계를 적는다.

③은 Nest `Logger` 를 스파이해서 확인한다. 로그를 직접 들여다보는 테스트는 깨지기 쉽지만,
**"응답과 로그가 같은 값이다" 가 이 티켓의 완료 기준 자체**라 다른 방법이 없다.

---

## 6. 하지 않을 것

- ❌ **`AsyncLocalStorage` · 커스텀 `LoggerService`** — §3. 요청 경로 로그 지점이 하나뿐이다
- ❌ **성공 응답 봉투에 `requestId` 추가** — 완료 기준은 에러 응답이다. `ResponseInterceptor`
  를 건드리면 전 엔드포인트 응답 모양이 바뀐다
- ❌ **`X-Request-Id` 응답 헤더** — 지금 읽을 곳이 없다. 필요해지면 한 줄로 추가된다
- ❌ **들어온 `X-Request-Id` 이어받기** — §4-3
- ❌ **에러 코드 카탈로그·접두사** — `-230` 이 끝냈고 접두사는 폐기됐다. 다시 넣지 않는다
- ❌ **인덱서·replay 로그에 id 붙이기** — 요청 컨텍스트가 아니다. 붙일 값이 없다

---

## 7. 열린 질문

### 7-1. SP 를 1 로 내려도 될까

§3-4. ALS 판단이 빠지면서 남은 일이 미들웨어 하나 + 필터 두 줄이다. **번다운 정직성 문제**라
확인이 필요하다.

### 7-2. `X-Request-Id` 응답 헤더를 함께 넣을까

성공 응답에는 `requestId` 가 실리지 않는다(§6). 헤더로 주면 성공 경로도 추적할 수 있고
비용은 한 줄이다. 다만 **지금 그 값을 읽을 클라이언트 코드가 없다.**

**넣지 않는 쪽으로 하려 한다** — 읽는 곳이 생길 때 넣는 것이 순서다. 다르게 보시면
알려주세요.
