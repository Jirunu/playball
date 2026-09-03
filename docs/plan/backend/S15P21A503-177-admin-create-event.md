# S15P21A503-177 — 관리자 이벤트 생성 API 작업 계획

| | |
|---|---|
| 티켓 | [S15P21A503-177](https://ssafy.atlassian.net/browse/S15P21A503-177) — **[BE] 관리자 이벤트 생성 API 구현** |
| 상위 에픽 | [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) — [DEV] 1.1 관리자가 예측 주제를 생성할 수 있다 |
| 브랜치 | `feature/S15P21A503-177-admin-create-event` (`develop` 기준) |
| 담당 | 조은진 |
| 완료 기준 (티켓 원문) | 메타 해시를 계산해 온체인 생성을 요청하고 표시용 메타를 대기소에 저장한다. **응답은 즉시 반환**하고 목록 반영은 인덱서 결합 시점이며, **입력 검증 실패**와 **장기 잔류 대기 건**을 관리자 화면에서 확인할 수 있다. |

---

## 1. 왜 이 작업이 필요한가

이 저장소에는 지금 **온체인 이벤트를 만들 수 있는 경로가 없다.** 컨트랙트(`-176`)도,
관리자 전송 클라이언트(`-153`)도, 생성 인덱서 핸들러(`-178`)도 전부 머지돼 있는데
**출발점만 비어 있다.**

```
[없음]  ← 이 티켓            -153 전송           체인            -178 인덱서
관리자 API  ──────────────→  AdminTxPort  ──→  EventCreated  ──→  betting_events
     └─ 대기소(pending_event_metadata) 에 표시용 메타를 남긴다 ────────┘
```

체인은 **제목·설명·라벨을 올리지 않는다.** `metadataHash` 한 칸만 커밋한다(합의 가이드 D1).
그래서 사람이 읽는 값은 이 API 가 DB(대기소)에 넣어야 하고, 인덱서가 로그와 그것을
결합해야 비로소 화면에 이벤트가 생긴다. **대기소에 아무도 쓰지 않으면 `-178` 은 영원히
`대기 줄이 없어 건너뜀` 만 남긴다** — `-176` 결과 문서 §4-3 이 "끝까지 이어지는 확인은
관리자 API 가 들어와야 가능하다" 고 적어 둔 그 상태다.

프론트는 이미 이 API 를 기다리고 있다. `-233` 이 요청·응답 타입과 파서를 확정해 머지했고
(`fe/src/features/betting-events/api/adminBettingEventsApi.ts`), 지금은 목업 어댑터로만 돈다.

---

## 2. 현재 상태 — 무엇이 있고 무엇이 없나

### 있는 것 (그대로 쓴다)

| 자산 | 위치 | 이 티켓이 쓰는 방식 |
|---|---|---|
| 관리자 전송 포트 | `be/src/clients/chain/admin-tx.port.ts` | `createEvent(params) → SentTx { chainId, txHash, nonce }` |
| 전송 모듈 | `be/src/clients/chain/admin-tx.module.ts` | **아직 `app.module.ts` 에 등록돼 있지 않다.** 이 티켓이 처음 소비한다 |
| 해시 함수 | `packages/shared` 의 `computeMetadataHash` | 대상: `title` + `description` + `labels[]` + `startsAt` (합의 가이드 D7) |
| 전역 인증 가드 | `modules/auth/guards/jwt-auth.guard.ts` | `@Public()` 을 **안 붙이는 것**이 인증이다 |
| 검증 파이프 | `bootstrap.ts` | `VALIDATION_FAILED` + 필드별 `details` 까지 이미 나간다 |
| 에러 봉투 | `common/filters/all-exceptions.filter.ts` | `AppException(code, status, message, details)` |
| 생성 인덱서 핸들러 | `be/src/indexer/handlers/event-created.ts` | 대기소를 **읽는** 쪽. 이 티켓이 **쓰는** 쪽 |

### 없는 것 (이 티켓이 만든다)

- `modules/betting-events/` 모듈 자체 (`-179` 목록, `-191` 확정·취소가 여기에 얹힌다)
- 관리자 인가 — `AuthenticatedUser.role` 은 실려 있지만 **판정하는 곳이 아직 없다**
- 대기소에 `category` 컬럼 (`betting_events.category` 는 NOT NULL 인데 출처가 없다)
- 대기소 `labels` 직렬화 형식의 **쓰는 쪽** (읽는 쪽은 `-178` 이 JSON 배열 문자열로 고정)

### ⚠️ 막혀 있는 것 — 대기 줄의 키

`pending_event_metadata.chainEventId` 는 `NOT NULL @unique` 이고 `-178` 은 그 값으로 대기 줄을
찾는다. 그런데 **POST 시점에 `eventId` 를 알 수 없다.**

```solidity
eventId = ++_eventCount;              // PredictionMarket.sol — 채굴돼야 정해진다
```

`-153` 이 `tx.wait()` 를 부르지 않기로 정했고(`SentTx` 주석: "영수증이 아니다"), 상태를 바꾸는
함수의 `returns (uint256)` 는 애초에 호출자에게 도달하지 않는다. `_eventCount` 는 `private` 라
읽을 수도 없다. **§7-1 이 이 티켓의 유일한 큰 결정이다.**

### 프론트가 이미 확정한 계약 (`-233`, 머지됨)

```
POST /api/v1/admin/betting-events
{ title, category, labels[], startsAt, closesAt, minBet, maxBet }   ← description 없음
→ { chainId: number, txHash: string, nonce: string }                ← nonce 가 문자열이다
```

`parseCreateResult` 가 `typeof value.nonce !== 'string'` 이면 던진다. `SentTx.nonce` 는 `number`
이므로 **응답 DTO 에서 문자열로 바꾼다.**

> 티켓 코멘트가 언급한 `predictionEventId` · 필드 10개짜리 FE 선정안은 **낡았다.**
> `-233` 이 그 둘을 이미 정리했고 지금 머지된 코드가 위 계약이다.

---

## 3. 무엇을 할 것인가 — 파일 단위

### 3-1. 스키마 · 마이그레이션

`be/prisma/schema.prisma` — `PendingEventMetadata` 두 칸을 고친다.

```prisma
model PendingEventMetadata {
  id           BigInt  @id @default(autoincrement())
  metadataHash String  @unique @db.VarChar(66)   // ← 추가. 새 결합 키 (§7-1)
  category     String  @db.VarChar(50)           // ← 추가. betting_events.category 의 유일한 출처
  chainEventId String? @unique @db.VarChar(100)  // ← 지우지 않는다. NOT NULL 만 푼다 (아래)
  title        String  @db.VarChar(200)
  ...
}
```

**`chainEventId` 를 이 MR 에서 지우지 않는 이유** — 지우면 `-178` 핸들러의
`findUnique({ where: { chainEventId } })` 가 **타입 에러로 컴파일되지 않는다.** 그 파일의
전환은 [S15P21A503-264](https://ssafy.atlassian.net/browse/S15P21A503-264)(이예준) 로 분리했으므로,
NOT NULL 만 풀어 두면 **두 MR 이 각각 독립적으로 초록불**이다. 컬럼 삭제는 `-264` 가 한다.

> 그 사이 기간에는 결합이 실제로 동작하지 않는다 — 내 API 가 넣는 줄의 `chainEventId` 가
> 비어 있기 때문이다. 아직 이 경로를 쓰는 곳이 없어 문제는 없지만, `-264` 가 들어와야 완성이다.

마이그레이션은 `pnpm migrate` 로 생성하되 **`category` 는 손으로 손본다** — NOT NULL 컬럼을
기존 행이 있는 테이블에 그냥 넣으면 실패한다. `DEFAULT 'KBO'` 로 채운 뒤 `DROP DEFAULT`.
`metadataHash` 도 같은 문제가 있으나 기존 행에 채울 값이 없다 — **개발 단계라 대기 줄이
비어 있음을 확인하고 그냥 NOT NULL 로 넣는다.** 비어 있지 않으면 그 줄은 어차피 결합 불가다.

### 3-2. 새 모듈 — `be/src/modules/betting-events/`

| 파일 | 내용 |
|---|---|
| `admin-betting-events.controller.ts` | `@Controller('admin/betting-events')` · `POST` · `@UseGuards(AdminGuard)` · Swagger |
| `betting-events.service.ts` | 해시 계산 → 대기 줄 INSERT → 전송. 실패 처리 |
| `betting-events.module.ts` | `imports: [PrismaModule, AdminTxModule]` |
| `dto/create-betting-event.request.dto.ts` | class-validator 검증 + Swagger 스키마 |
| `dto/create-betting-event.response.dto.ts` | `{ chainId, txHash, nonce }` — `nonce` 는 문자열 |
| `dto/stale-pending-event.response.dto.ts` | 장기 잔류 목록 항목 (§3-6) |
| `betting-events.service.spec.ts` | 유닛 |

`app.module.ts` 에 `BettingEventsModule` 을 더한다.

**모듈 경계** — `.dependency-cruiser.cjs` 기준으로 `modules/*` → `clients/chain/admin-tx.module`
(포트·모듈)은 허용, `clients/*/adapters/*` 직접 import 는 금지다. DI 토큰 `ADMIN_TX_PORT` 로만 받는다.

### 3-3. 관리자 인가 — `be/src/common/auth/admin.guard.ts`

`request.user.role !== 'ADMIN'` 이면 `AppException(FORBIDDEN, 403)`.

`common/auth/` 에 두는 이유는 `-171` 이 `AuthenticatedUser` 를 거기 둔 것과 같다 —
`-191`(확정·취소)도 같은 판정이 필요한데 모듈 간 import 는 금지다. 가드는 **전역이 아니라
관리자 컨트롤러에만** 붙인다. 전역 가드는 이미 인증용으로 하나 있고, 인가는 라우트마다 다르다.

### 3-4. 요청 검증

| 필드 | 규칙 | 근거 |
|---|---|---|
| `title` | 1–200자 | `VarChar(200)` |
| `category` | 1–50자 문자열 | `VarChar(50)`. **enum 을 만들지 않는다** — 값 집합을 정한 문서가 없다 |
| `labels` | 배열, 2–255개, 각 1–100자, **서로 달라야 함**(trim 후 비교) | 컨트랙트 `optionCount < 2` revert · `uint8` · `VarChar(100)` · 아래 |
| `startsAt` | ISO 8601 | 해시 대상 |
| `closesAt` | ISO 8601, **현재보다 뒤**, **`startsAt` 보다 앞** | 컨트랙트 `InvalidClosesAt` · 도메인 순서(`-233`) |
| `minBet` / `maxBet` | 정수 문자열, `min ≥ 1`, `max ≥ min` | 컨트랙트 `InvalidBetRange`. `number` 로 받지 않는다 |
| `description` | **받지 않는다.** BE 가 `null` 로 채운다 | FE 폼에 입력칸이 없다. ERD 는 그대로 두고(`String?`) 해시는 `null` → `''` 로 정규화하므로, 나중에 칸이 생겨도 계산 규칙이 안 바뀐다 (§7-4) |

`forbidNonWhitelisted: true` 라 정의 안 된 필드는 400 이다 — FE 매퍼가 `teamA`·`teamB` 를
떼어내고 보내는 이유가 이것이다.

**라벨 중복 차단은 착수 후 추가된 완료 조건이다** (Slice 1.1.1). 프론트 폼이 이미 막고
있었지만(`AdminEventCreate.tsx`) 서버에는 검사가 없어서, API 를 직접 부르면 같은 팀명
두 개짜리 이벤트가 만들어졌다. **라벨은 해시에 들어가 생성 후 고칠 수 없다.**
`@ArrayUnique()` 한 줄로 막고, 비교 전에 `trim` 하는 것까지 프론트와 맞춘다 —
원문 그대로 비교하면 `'두산'` 과 `'두산 '` 이 서버에서만 통과해 두 검증이 어긋난다.

### 3-5. 서비스 흐름

```
① computeMetadataHash({ title, description, labels, startsAt })   ← 공유 패키지
② pending_event_metadata INSERT (metadataHash · category · title · description
                                 · labels(JSON 배열 문자열) · startsAt · createdBy)
③ adminTx.createEvent({ metadataHash, closesAt, optionCount: labels.length, minAmount, maxAmount })
④ { chainId, txHash, nonce: String(nonce) } 반환 — 201
```

**②가 ③보다 앞이다.** 반대면 전송 성공 직후 서버가 죽었을 때 제목·라벨이 **영영 사라진다**
(`-176` 결과 §4-3-1 ①의 "크래시 창"). 이 순서면 최악이 "쓸모없는 대기 줄 한 줄" 이고,
그것은 §3-6 의 장기 잔류 목록에 **드러난다.**

`labels` 직렬화는 `-178` 이 고정한 형식을 그대로 쓴다 — `["두산 베어스","LG 트윈스"]` 를
`JSON.stringify` 한 문자열. 다른 형식으로 쓰면 예외가 아니라 **조용히 결합이 안 된다.**

**전송 실패 시 대기 줄 처리** — `AdminTxFailure` 로 나눈다.

| 실패 | 브로드캐스트 됐나 | 대기 줄 |
|---|---|---|
| `REVERTED` · `INSUFFICIENT_GAS_FUNDS` | 아니다 (ethers 가 `eth_estimateGas` 에서 먼저 던진다) | **지운다** — 같은 입력 재시도가 409 로 막히면 안 된다 |
| `NONCE_CONFLICT` · `CHAIN_UNREACHABLE` | **알 수 없다** | **남긴다** — 지웠는데 실제로 갔으면 메타가 사라진다 |

### 3-6. 장기 잔류 대기 건 — `GET /api/v1/admin/betting-events/pending`

완료 기준의 마지막 항목이다. `-178` 이 **결합 후에도 대기 줄을 지우지 않도록** 만들어 둔
덕에 별도 컬럼 없이 파생된다.

```
장기 잔류 = 대기 줄은 있는데 betting_events 에 짝이 없다 (LEFT JOIN + createdAt 임계)
```

임계는 쿼리 파라미터 `staleMinutes`(기본 10). 응답은 `{ items: [...] }` 만 — 페이지네이션은
`-179` 가 목록 규약을 세울 때 맞춘다. **관리자 화면(FE)은 이 티켓 범위가 아니다** (§6).

### 3-7. `-178` 핸들러 — `category` 한 줄만 이 MR 에서 고친다

이예준 님과 합의해 **결합 키 전환은 [S15P21A503-264](https://ssafy.atlassian.net/browse/S15P21A503-264) 로 분리했다.**
이 MR 이 건드리는 것은 `event-created.ts` 의 `category` 부분뿐이다.

| 이 MR (177) | `-264` (이예준) |
|---|---|
| `CATEGORY_FALLBACK` 삭제 → `pending.category` 사용 | 조회 키를 `metadataHash` 로 전환 |
| `chainEventId` 를 nullable 로 (컬럼은 남김) | 유닛·통합 테스트 픽스처 교체 |
| | `chainEventId` 컬럼 삭제 |

`category` 한 줄이 **선택이 아닌 이유** — 컬럼을 추가하는 순간 이예준 님이 걸어 둔
`CategoryFallback` 이 `never` 가 되어 `pnpm typecheck` 가 깨진다. 고의로 만든 인계 장치이고,
그쪽 티켓 코멘트가 *"그때 하실 일은 이 상수를 지우고 `pending.category` 를 쓰는 것"* 이라고
177 의 몫으로 지정해 두었다.

해시 **재계산 대조는 `-264` 이후에도 그대로 남는다.** 조회 키(저장된 `metadataHash`)와
본문(`title` 등)이 따로 있으므로, 본문만 바꿔치기하면 재계산값이 어긋나 여전히 검출된다.

### 3-8. 에러 코드

`common/errors/codes.ts` 에 이 티켓이 던지는 것만 더한다(그 파일 규칙).

| 코드 | 상태 | 언제 |
|---|---|---|
| `EVENT_METADATA_DUPLICATED` | 409 | 동일 메타(=동일 해시)가 대기 중 |
| `CHAIN_SEND_FAILED` | 502 | `AdminTxError` 전부. `details` 에 `failure` 를 싣는다 |

FE `ApiFailure.code` 는 `string` 이라 새 코드를 받아도 안 깨진다(`fe/src/app/types.ts`).
FE 는 `message` 를 그대로 띄운다 — **FE 변경 없이 붙는다.**

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 스키마 변경 | `pnpm migrate` → `pnpm generate` 통과. 드리프트 없음 |
| 2 | 해시가 공유 함수로 계산된다 | 유닛: `computeMetadataHash` 결과와 `MockAdminTxAdapter.calls[0].params.metadataHash` 가 같다 |
| 3 | 대기 줄이 전송보다 먼저 | 유닛: `failNext('REVERTED')` 로 전송을 실패시켜도 INSERT 가 **한 번 일어났다가 삭제**됨을 확인 |
| 4 | `labels` 형식 왕복 | 통합: 이 API 가 쓴 대기 줄을 `-178` 핸들러에 그대로 흘려 `betting_events` + `betting_options` 가 생긴다 (**저장소 최초의 종단 확인**) |
| 5 | 인가 | e2e: 토큰 없음 401 · `USER` 403 · `ADMIN` 201 |
| 6 | 입력 검증 | e2e: 라벨 1개 · `closesAt` 과거 · `maxBet < minBet` → 400 `VALIDATION_FAILED` + `details` 에 필드명 |
| 7 | 응답 형식 | e2e: `nonce` 가 **문자열**. FE `parseCreateResult` 와 같은 조건으로 단정 |
| 8 | 중복 | e2e: 같은 바디 두 번 → 두 번째 409 `EVENT_METADATA_DUPLICATED` |
| 9 | 장기 잔류 | e2e: 대기 줄만 있고 짝이 없는 건이 목록에 뜨고, 결합된 건은 안 뜬다 |
| 10 | 모듈 경계 | `pnpm depcruise` |
| 11 | MR 직전 | `pnpm lint` · `pnpm typecheck` **각각 한 번** · `pnpm test` |

---

## 5. 위험

| 위험 | 완화 |
|---|---|
| 이 MR 과 `-264` 사이에는 결합이 실제로 안 돈다 | 이 경로를 쓰는 곳이 아직 없다. 두 MR 다 초록불이고 `-264` 가 완성한다 |
| `-176` 결과 문서 §4-3-1 이 "영수증에서 `eventId` 를 꺼내는 안" 을 백엔드 합의로 기록해 뒀다 | 이예준 님과 재검토해 B 로 정했다. **그 문서 §4-3-1 을 정정**하고 이정태 님께 알린다 |
| 동일 메타 재생성이 409 로 막힌다 | 실패한 대기 줄을 §3-5 규칙으로 지운다. 지우지 않는 두 경우는 §3-6 목록에 뜬다 |
| `category` 값 집합이 정해진 적 없다 | 문자열로 받는다. enum 은 종목이 늘 때 `@app/shared` 로 (FE 주석과 같은 판단) |

---

## 6. 하지 않을 것

- **목록 조회** `GET /admin/betting-events` — `-179`
- **확정·취소** — `-191`
- **FE 화면** — 장기 잔류를 보여줄 관리자 화면은 FE 파트 티켓이다. 이 티켓은 API 까지다
- `tx.wait()` · 영수증 파싱 · reorg 대응 — §7-1 B안이면 필요 없어진다
- `EVENT_CATEGORIES` 를 `@app/shared` 로 올리는 일
- `Idempotency-Key` — api_convention §8 이 도입하지 않기로 했다
- 대기 줄 수동 삭제 API

---

## 7. 열린 질문 — 착수 전에 확인이 필요하다

### 7-1. ✅ 결정 — 결합 키를 `metadataHash` 로 (B안). 2026-09-02, 이예준 님 확인

세 안을 놓고 검토했고 **B 로 간다.** `-178` 파일 변경은 이예준 님 요청으로
[S15P21A503-264](https://ssafy.atlassian.net/browse/S15P21A503-264) 로 분리했다(§3-7).
아래는 판단 근거로 남긴다.

| | A. 영수증에서 `eventId` | **B. `metadataHash` 로 결합** | C. `txHash` 로 결합 |
|---|---|---|---|
| 흐름 | 전송 → **채굴 대기** → 로그 파싱 → INSERT | 해시 계산 → INSERT → 전송 | 전송 → INSERT(txHash) |
| 즉시 응답 (완료 기준) | ❌ 채굴을 기다린다 | ✅ | ✅ |
| 크래시 창 | ⚠️ 남는다 (메타 유실) | ✅ 없다 | ⚠️ 좁게 남는다 |
| reorg 깊이 | ⚠️ `wait(1)` vs 인덱서 5컨펌 | ✅ 무관 | ✅ 무관 |
| `-153` 포트 변경 | **필요** — `SentTx` 는 영수증이 아니다. 목 어댑터도 "eventId 를 배정하지 않는다" 는 원칙을 깨야 한다 | 불필요 | 불필요 |
| `-178` 변경 | 없음 | 조회 키 한 줄 | 조회 키 한 줄 |
| 중복 제출 | 못 막는다 | ✅ UNIQUE 가 막는다 | 못 막는다 |

**B 를 권하는 이유** — A 는 완료 기준의 "응답은 즉시 반환" 과 정면으로 부딪히고,
`-153` 의 포트 설계("영수증이 아니다")와 목 어댑터의 원칙("체인처럼 굴지 않는다")을 함께
깨야 한다. 그 셋을 깨고도 크래시 창이 남는다. B 는 스키마 한 칸과 `-178` 한 줄로 셋을 다 없앤다.

**B 의 값** — 메타를 먼저 저장하므로 어떤 실패에도 제목·라벨이 사라지지 않고, 결합되지 않은
줄은 전부 §3-6 목록에 드러난다.

> 결정하면 `-176` 결과 문서 §4-3-1 과 티켓 코멘트를 정정하고 이예준 님께 알리겠습니다.

### 7-2. ✅ 결정 — 장기 잔류 조회 API 를 이 티켓에 넣는다

완료 기준에 있고, **없으면 확인할 방법이 서버 로그뿐이다.** `-178` 이 이 판정이 파생으로
나온다는 것을 근거로 대기 줄 삭제를 포기했으므로, 이 조회가 그쪽 설계의 전제이기도 하다.
쓰는 관리자 화면(FE)은 별도 티켓이라, 이 티켓은 API 까지만 만들고 결과 문서에 그렇게 적는다.

### 7-3. ✅ 결정 — `closesAt < startsAt` 을 400 으로 막는다

마감이 경기 시작보다 앞이어야 한다(`-233`). 컨트랙트는 `closesAt > now` 만 보고 `startsAt`
은 인자로 받지도 않으며, FE 폼도 순서를 검사하지 않는다. **지금은 뒤집어 넣어도 201 이 뜨고,
`startsAt` 은 해시에 들어가 나중에 못 고친다.** 막는 곳이 여기밖에 없다.

### 7-4. ✅ 결정 — `description` 은 받지 않고 `null` 로 채운다

FE 생성 폼에 입력칸이 없다(조회 타입에는 `string | null` 로 있다). **ERD 는 바꾸지 않고**
(`description String?` 유지) 요청 DTO 에도 넣지 않는다. 해시 함수가 `null` 을 `''` 로
정규화하므로, 나중에 폼에 칸이 생겨 실제 값을 받게 돼도 **해시 계산 규칙이 바뀌지 않는다.**
FE 는 지금도 나중에도 안 바뀐다.
