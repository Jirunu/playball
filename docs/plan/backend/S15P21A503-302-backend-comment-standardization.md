# [S15P21A503-302] 백엔드 코드 주석 표준화 및 전면 정비 — 계획서

| 항목 | 값 |
|---|---|
| **티켓** | [S15P21A503-302](https://ssafy.atlassian.net/browse/S15P21A503-302) `[BE] 백엔드 코드 주석 표준화 및 전면 정비` |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **브랜치** | `refactor/S15P21A503-302-backend-comment-standardization` (`develop` 기준) |
| **담당** | 이예준 · SP 3 · Medium · `BE` |

---

## 1. 왜 이 작업이 필요한가 (배경 및 문제점 심층 분석)

현재 백엔드 코드베이스(`be/src`)는 전체 77개 TypeScript 파일 중 **46개 파일에 걸쳐 총 2,411줄의 주석**이 작성되어 있다. 다수의 핵심 파일에서 코드 라인 수의 **30%~50% 이상**이 주석으로 채워져 있을 정도로 주석의 양이 비대하다.

그러나 현재 주석들은 다음과 같은 심각한 가독성 및 유지보수성 문제를 안고 있다:

1. **지나친 티켓 번호 및 개인 회고/히스토리 나열**:
   - 예: `be/src/common/errors/codes.ts` — *"230 이 여기에 접두사 규약을 적었다가 168 에서 지웠다. 팀 합의를 거친 적이 없는데 규약처럼 보였고..."*, *"S15P21A503-169 가 회원가입을 만들 때..."*
   - 예: `be/src/indexer/handlers/transfer.ts` — *"민팅은 S15P21A503-175 가 구현했고 소각은 S15P21A503-199 의 몫인데..."*
   - 예: `be/src/indexer/handlers/index.ts` — *"앞서 deleteMany({}) 였고, 그것이 두 가지로 깨졌다. 1. bets 행이 하나라도 있으면 FK에 걸려..."*
   - 과거 커밋 내역, 다른 담당자와의 논의 과정, 이전 티켓의 실패 일화 등은 Git blame/히스토리와 PR에 기록될 내용이지, 소스 코드 본문에 남아 있어야 할 내용이 아니다.
2. **코드 본질(What & Contract)의 파악 방해**:
   - 코드를 읽는 개발자에게 가장 필요한 정보는 **"이 함수/클래스가 무엇을 하는가(What)"**, **"입출력 파라미터와 반환값의 계약(Contract)"**, **"어떤 예외를 던지는가(@throws)"**, 그리고 **"어떤 도메인 불변식(Why)을 지키는가"**이다.
   - 현재 주석은 일기식 사설에 묻혀 함수 시그니처와 실제 동작의 핵심 요약을 한눈에 파악하기 어렵다.
3. **비표준 형식과 불일치**:
   - TSDoc/JSDoc 표준 포맷(`@param`, `@returns`, `@throws`)이 정립되지 않아 파일마다 줄글, 아스키 아트 표, 목록 등 서술 방식이 제각각이다.
   - DTO 및 Controller의 Swagger 데코레이터(`@ApiOperation`, `@ApiProperty`)와 코드 주석 간의 역할 분담 기준이 없다.

따라서 **깔끔하고 일관된 백엔드 주석 표준 규격(TSDoc 기반)을 수립**하고, **`be/src` 전역 77개 파일의 비정형·사설형 주석을 정비하여 코드의 목적과 계약이 한눈에 들어오도록 전면 개편**한다.

---

## 2. 주석 표준 규격 (Comment Standard Specification)

### 2-1. 모듈 / 파일 헤더 (`@file` / `@description`)
- 파일 최상단에 해당 모듈의 **단일 책임(Single Responsibility) 1~2줄**만 간결하게 기술한다.
- 불필요한 과거 티켓 히스토리 및 개발자 간 논쟁 일화 금지.

```ts
/**
 * @file 에러 코드 상수 정의 카탈로그.
 * @description 전 도메인 공통 및 도메인별 표준 에러 코드를 정의하며, API 응답 봉투 및 Swagger 문서와 동기화된다.
 */
```

### 2-2. 클래스 / 서비스 / 컨트롤러
- 클래스의 역할, 주요 도메인 책임, 주요 협력 객체(Dependencies)를 2~3줄 이내로 기술한다.

```ts
/**
 * 온체인 마켓 관리자 트랜잭션 전송 어댑터.
 * 이벤트 생성, 결과 확정, 이벤트 취소 트랜잭션을 관리자 서명으로 체인에 직접 전송한다.
 */
@Injectable()
export class RpcAdminTxAdapter implements AdminTxPort { ... }
```

### 2-3. 메서드 / 함수 (표준 TSDoc)
- **요약문**: 메서드가 수행하는 동작을 명확한 종결어미("~한다")로 기술.
- `@param`: 인자의 의미, 단위, 제약 조건 (필요 시).
- `@returns`: 반환값의 의미 및 타입 특이사항.
- `@throws`: 비즈니스 예외(`AppException`) 및 에러 코드 명시.

```ts
/**
 * 대기 중인 사용자 베팅 요청 서명을 검증하고 온체인 배치를 생성하여 전송한다.
 *
 * @param requests 검증할 사용자 베팅 요청 목록
 * @returns 체인에 제출된 배치 트랜잭션 해시 및 처리 건수
 * @throws {AppException} RELAYER_TX_FAILED 릴레이어 트랜잭션 전송 실패 시
 */
async submitBetBatch(requests: BetRequest[]): Promise<BatchSubmitResult> { ... }
```

### 2-4. DTO 및 Controller 주석 규격 (Swagger 데코레이터와의 조화)
- **DTO**: 클래스 상단에 용도 1줄 요약. 필드 주석은 `@ApiProperty()`와 중복되는 단순 번역을 피하고, **유효 범위(Format, Unit, Constraints)**만 명시.
- **Controller**: `@ApiOperation({ summary })`가 HTTP 엔드포인트 개요를 담당하므로, TSDoc(`/** ... */`)은 **인가 권한(Role), 부수 효과(Side-effects), 주요 실패 코드(@throws)**를 명시.

### 2-5. 인덱서 핸들러 및 원장 주석 규격
- 장황한 실패 일화 대신 **"도메인 이벤트 → DB 프로젝션 매핑 계약"**, **"멱등성(Idempotency) 보장 규칙"**, **"이상 데이터 처리 원칙(Skip/Warn)"**을 구조화된 3~5줄 요약으로 작성.

### 2-6. 인라인 주석 (Inline Comments)
- **금지**: 코드를 그대로 한글로 번역한 당연한 주석 (`// id로 조회한다`, `// 저장한다`).
- **허용 및 권장**: 코드만으로 의도를 알 수 없는 **도메인 규칙(Why)** 및 **데이터 불변식(Invariants)**.
- 1~2줄의 간결한 형태로 작성.

```ts
// 마감 여유 시간(CLOSE_MARGIN_SECONDS)을 차감하여 화면 마감 시각을 계산한다.
const displayClosesAt = new Date(closesAt.getTime() - closeMarginMs);
```

### 2-7. 절대 금지 패턴 (Forbidden Patterns)
- ❌ **티켓 번호 남발**: `S15P21A503-xxx`, `-171`, `-189` 등 티켓 번호 나열 금지 (Git blame/commit에 위임).
- ❌ **과거 회고 및 일기식 서술**: *"예전엔 이랬는데 깨졌다"*, *"내가 든 논거가 뒤집혔다"*, *"누가 지웠다"* 등 금지.
- ❌ **미래 작업 지시/메모**: *"후속 티켓 -199가 여기를 채운다"* 대신 `TODO: [기능명] 소각 이벤트 핸들러 추가` 형태로 표준화.

---

## 3. 계층별 파일 분류 및 정비 범위 (be/src 전역 77개 파일)

| 계층 | 파일 수 | 주요 파일 목록 | 중점 정비 내용 |
|---|---|---|---|
| **1. Common & Config** | 12개 | `codes.ts`, `all-exceptions.filter.ts`, `response.interceptor.ts`, `env.schema.ts`, `envelope.ts`, `health.*`, `prisma.service.ts` 등 | 60줄 사설 제거, 에러 코드 카탈로그 JSDoc화, 전역 필터/인터셉터/가드 계약 명시 |
| **2. Auth & Security** | 10개 | `admin.guard.ts`, `jwt-auth.guard.ts`, `wallet-challenge.ts`, `access-token.ts`, `password.ts`, `auth.controller.ts`, `auth.service.ts` 등 | EIP-712 서명 검증 단계 표준화, 토큰 수명주기 및 가드 권한 규칙 TSDoc화 |
| **3. Clients & Chain** | 13개 | `rpc-chain.adapter.ts`, `rpc-admin-tx.adapter.ts`, `rpc-relayer-tx.adapter.ts`, `*.port.ts`, `watched-events.ts` 등 | 포트 인터페이스 계약, RPC 폴러 confirmations 안전 마진, 트랜잭션 전송 정책 명시 |
| **4. Indexer & Relayer** | 15개 | `handlers/index.ts`, `handlers/transfer.ts`, `bet.ts`, `event-created.ts`, `settle.ts`, `mileage.ts`, `args.ts`, `indexer.service.ts`, `relayer.service.ts` 등 | 400줄에 달하는 사설 제거 → 이벤트별 프로젝션 매핑 불변식, 멱등성 보장 원칙, FK 안전 삭제 정책 핵심화 |
| **5. Business Modules (Events, Bets, Users)** | 27개 | `admin-betting-events.controller.ts`, `betting-events.service.ts`, `users.service.ts`, DTO 17개 등 | 비즈니스 로직 메서드별 `@param`, `@returns`, `@throws` 전면 적용, DTO 제약 명확화 |

---

## 4. Before & After 대표 비교 예시

### [예시 1] `be/src/common/errors/codes.ts`

**Before (사설과 과거 논쟁 나열)**:
```ts
/**
 * 에러 코드 카탈로그.
 * ...
 * 230 이 여기에 접두사 규약(USER_·BET_·WALLET_)을 적었다가 168 에서 지웠다.
 * 팀 합의를 거친 적이 없는데 규약처럼 보였고, 프론트가 그보다 먼저 확정해 머지한 이름
 * (NONCE_EXPIRED · SIGNATURE_INVALID)과 어긋났다. 그대로 뒀으면 다음 담당자가 그것을
 * 팀 규약으로 알고 남의 파트 파일을 고치러 갔을 것이다.
 * ...
 */
```

**After (표준 TSDoc & 명확한 계약)**:
```ts
/**
 * @file 에러 코드 카탈로그
 * @description 시스템 전역 및 도메인별 표준 에러 코드 상수를 정의한다.
 * 클라이언트는 HTTP 상태 코드 대신 본 에러 코드를 기준으로 분기 처리를 수행한다.
 */
export const ERROR_CODES = {
  // 공통 에러: HTTP 예외 및 요청 유효성 검증 실패 시 사용
  INVALID_REQUEST: 'INVALID_REQUEST',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  ...
  // 인증 도메인: 지갑 서명, 논스 유효성, 세션 만료 시 사용
  USER_LOGIN_ID_DUPLICATED: 'USER_LOGIN_ID_DUPLICATED',
  ...
} as const;
```

---

### [예시 2] `be/src/indexer/handlers/transfer.ts`

**Before (티켓 번호와 독백식 히스토리 101줄)**:
```ts
/**
 * `Transfer` → 포인트 원장 완료 처리 + 표시 잔액 증가 (S15P21A503-175, Slice 1.0.2).
 * ## 왜 민팅이 별도 이벤트가 아닌가
 * 클로즈드 포인트 토큰이라 표준 ERC20 Transfer 하나로 민팅·소각을 모두 표현한다 (S15P21A503-173).
 * 그래서 한 슬롯을 두 티켓이 나눠 쓴다.
 * ...
 * ## 던지지 않는다
 * 핸들러가 던지면 인덱서 트랜잭션이 롤백되고 커서가 안 움직여서...
 */
```

**After (아키텍처 불변식 중심의 간결한 규격)**:
```ts
/**
 * ERC-20 `Transfer` 이벤트 프로젝션 핸들러.
 *
 * - 민팅(from = 0x0): 사용자 충전 완료 처리(`COMPLETED`) 및 포인트 잔액(`pointBalance`) 증액.
 * - 소각(to = 0x0): 포인트 인출 완료 처리 및 원장 기록.
 *
 * @param tx Prisma 트랜잭션 클라이언트
 * @param event 정규화된 온체인 이벤트 로그
 * @note 핸들러 내부에서 예외를 던지지 않고 경고 로깅 후 스킵하여 인덱서 블로킹을 방지한다.
 */
export async function handleTransfer(
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
): Promise<void> { ... }
```

---

## 5. 단계별 실행 계획 (Phased Execution)

안전한 작업 수행과 변경 추적을 위해 4단계로 분할하여 실행한다:

- **Phase 0: 주석 표준 컨벤션 문서 제정**
  - [`docs/conventions/comment_style.md`](../../conventions/comment_style.md) 작성.
- **Phase 1: Common, Config & Auth 계층 주석 정비 (22개 파일)**
  - `errors/codes.ts`, `all-exceptions.filter.ts`, `response.interceptor.ts`, `auth/*` 등.
  - 검증: `pnpm lint`, `pnpm typecheck`.
- **Phase 2: Clients & Blockchain 계층 주석 정비 (13개 파일)**
  - `clients/chain/*`, `ports`, `adapters` 등.
  - 검증: `pnpm lint`, `pnpm typecheck`.
- **Phase 3: Indexer & Relayer 계층 주석 정비 (15개 파일)**
  - `indexer/handlers/*`, `indexer.service.ts`, `relayer/*` 등.
  - 검증: `pnpm lint`, `pnpm typecheck`.
- **Phase 4: Business Modules & DTO 계층 주석 정비 (27개 파일)**
  - `betting-events/*`, `users/*`, DTO 파일군.
  - 검증: `pnpm lint`, `pnpm typecheck`, `pnpm --filter be test`, `pnpm --filter be test:e2e`.

---

## 6. 검증 계획

| 단계 | 검증 내용 | 검증 도구/방법 |
|---|---|---|
| **1. 린트 무오류** | ESLint 주석 및 문법 규칙 위반 없음 | `pnpm lint` (`be`, `@app/shared`) |
| **2. 타입체크 무결성** | TSDoc 주석 변경에 따른 TypeScript 컴파일 에러 없음 | `pnpm typecheck` (전체 워크스페이스) |
| **3. 단위 테스트 검증** | 비즈니스 로직 정상 동작 (회귀 오류 없음) | `pnpm --filter be test` (404건 단위 테스트 100% 통과) |
| **4. E2E/통합 테스트 검증** | 실제 DB/체인 연동 플로우 100% 정상 통과 | `pnpm --filter be test:e2e` (217건 E2E 테스트 100% 통과) |
| **5. 잔존 사설 주석 검출** | `be/src` 내 불필요한 티켓 번호(`S15P21A503-`) 및 비표준 사설 잔존 여부 확인 | 정규표현식 전수 스캔 스크립트 실행 |

---

## 7. 하지 않을 것 (Non-Goals)

- **비즈니스 로직 코드 수정 금지**: 순수 주석 및 문서화 작업으로 런타임 코드는 1줄도 변경하지 않는다.
- **테스트 코드(`*.spec.ts`) 주석 수정 제외**: 테스트 파일은 `describe`/`it` 절이 자체 명세 역할을 하므로 대상에서 제외한다.
- **Prisma 스키마 수정 금지**: 스키마 주석은 S15P21A503-162에서 이미 SSOT 정본화를 완료했으므로 제외한다.
