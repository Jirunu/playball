# 설계 문서 우선순위와 대체 조항 (Design Priority & Superseded Clauses)

이 문서는 저장소 내 세대가 다른 설계 문서 간의 **우선순위 계층(Single Source of Truth)**을 공식화하고,
프로젝트 초기(기획·초기 계약서)에서 이후 확정된 최신 정본으로 **대체된 조항 7종의 정정 내용과 근거**를 명시한다 (S15P21A503-162).

---

## 1. 설계 문서 세대 구분 및 우선순위 계층

프로젝트가 진행되면서 온체인 컨트랙트 제약, 가스비 최적화, 보안 모델, 트랜잭션 수수료 대납 구조 등에 따라 설계가 점진적으로 진화했다.
서로 다른 시점에 작성된 문서 간 내용이 충돌할 경우, **반드시 아래 우선순위 계층을 따른다.**

| 계층 | 문서 / 코드베이스 | 성격 | 권위 (Authority) |
|---|---|---|---|
| **1계층 (최우선 정본)** | • `ERD v4.3` ([`be/prisma/schema.prisma`](../be/prisma/schema.prisma))<br>• 상태머신 규칙 (**노션 문서** 및 합의 가이드 D1~D15 — 저장소로 옮겨진 적이 없다. 저장소에서 읽을 수 있는 대응물은 [`packages/shared/src/statuses.ts`](../packages/shared/src/statuses.ts) 의 전이 주석이다)<br>• 도메인 공용 상수 ([`packages/shared/src/statuses.ts`](../packages/shared/src/statuses.ts))<br>• 온체인 확정 컨트랙트 ([`contracts/contracts/`](../contracts/contracts/)) | **절대적 단일 진실 공급원 (SSOT)** | **최우선 적용.** 다른 모든 문서에 우선하며, 코드와 스키마가 일치해야 함. |
| **2계층** | • 확정 아키텍처 결정 기록 ([`docs/adr/`](./adr/)) — **번호를 고정하지 않는다.** 전체 목록은 [`docs/adr/README.md`](./adr/README.md) 의 표가 가진다 | 되돌리기 어려운 핵심 결정 | 특정 영역의 구조적 결정 근거. 1계층의 불변식을 구체화함. |
| **3계층** | • API 규약 정본 ([`docs/api_convention.md`](./api_convention.md)) | HTTP 경계 및 응답 규약 | API 경로, 봉투, 상태 코드, 에러 처리 표준. |
| **4계층** | • 시스템 아키텍처 개요 ([`docs/ARCHITECTURE.md`](./ARCHITECTURE.md)) | 시스템 전체 조망 | 컴포넌트 간 책임 분계선 및 데이터 흐름 요약. |
| **5계층** | • 파트별 상세 문서 및 가이드 ([`fe/docs/*`](../fe/docs/), [`contracts/README.md`](../contracts/README.md), [`ai/CLAUDE.md`](../ai/CLAUDE.md) 등) | 파트 내부 구현 지침 | 상위 계층의 규칙을 구체화한 가이드. 상위 계층과 충돌 시 상위 계층이 우선. |
| **6계층 (참고용 / 폐기)** | • 초기 usecase 통합 문서<br>• 초기 스마트 컨트랙트 계약서 초안<br>• 구 버전 테이블 정의서 / 프로토타입 문서 | 히스토리 및 발의 문서 | **상충 시 폐기.** 최신 구현의 근거로 인용할 수 없음. |

---

## 2. 대체 조항 7종 정본 대조 및 상세 해설

티켓 S15P21A503-162 체크리스트 7종에 대해, 구세대 문서의 조항이 어떤 정본으로 대체되었는지 명시한다.
각 항목은 `> **⟲ 원문 정정**` 블록으로 구 조항과 현행 정본의 차이를 밝힌다.

---

### ① 팀명 온체인 (Team Names On-Chain)

> **⟲ 원문 정정**
> - **구 조항**: 경기 이벤트 생성 시 양 팀명 문자열(예: `"KIA"`, `"삼성"`) 또는 옵션 텍스트를 온체인 컨트랙트 스토리지/이벤트 파라미터에 직접 기록한다.
> - **현행 정본**: 컨트랙트는 메타데이터의 해시값인 `metadataHash`(`bytes32`)만 커밋하고, 팀명 및 옵션 라벨 문자열은 오프체인 DB(`betting_options.label`)에만 저장한다.
> - **근거**: Phase 0 합의 가이드 D1, D7 · [`be/prisma/schema.prisma`](../be/prisma/schema.prisma) L249 · [`contracts/contracts/PredictionMarket.sol`](../contracts/contracts/PredictionMarket.sol) (`createEvent`) · S15P21A503-178

**상세 해설**:
- EVM 가스 비용 절감 및 불필요한 온체인 문자열 저장을 방지하기 위해, 관리자가 이벤트를 생성할 때 제목, 설명, 팀명 목록, 시작 시각 등을 결합한 해시(`metadataHash`)만 컨트랙트에 전달합니다.
- 컨트랙트는 `EventCreated(uint256 indexed eventId, bytes32 metadataHash, uint256 closesAt, uint8 outcomeCount)` 이벤트만 발행합니다.
- 백엔드와 인덱서는 DB의 `betting_events.metadata_hash`와 `betting_options.label`을 유지하며, 데이터 무결성은 온체인 해시 대조로 증명됩니다.

---

### ② 상태 미저장 및 온체인 최소 상태 관리 (Minimal On-Chain States)

> **⟲ 원문 정정**
> - **구 조항**: 온체인 컨트랙트가 상태를 전혀 저장하지 않거나, 반대로 화면 표시용 상태(`SCHEDULED`, `CLOSED` 등)까지 온체인 트랜잭션으로 전이시킨다.
> - **현행 정본**: 온체인은 금융 정산에 직결되는 핵심 생명주기 3상(`OPEN`, `SETTLED`, `CANCELLED`)만 보관한다. `CLOSED`(베팅 마감)는 온체인 상태가 아니라 `closesAt - CLOSE_MARGIN_SECONDS` 시각에 따라 DB 및 프론트엔드가 조회 시점에 판정하는 계산값이다. **단, 관리자 목록(`GET /admin/betting-events`)은 온체인 마감(`closesAt`)으로 판정한다** — 그 목록이 여는 다음 동작은 베팅이 아니라 결과 확정이고, 확정 가드가 `closesAt` 을 보기 때문이다 (S15P21A503-789). 그 판정은 **저장값이 `OPEN` 인 동안에만** 적용된다 — 릴레이어 마감 잡이 화면 마감에 저장값을 `CLOSED` 로 바꾸면 조회 시점 판정이 개입할 여지가 없다(파생은 열린 것을 닫기만 한다). 그래서 **결과 확정 가능 여부는 `status` 가 아니라 관리자 목록 응답의 `settleable` 칸이 답한다** (S15P21A503-806). 그 칸과 확정 가드는 **온체인 마감에 더해 경기 시작(`startsAt`)까지** 본다 — `closesAt = startsAt - 30분` 이라 마감만 보면 결과가 나오기 전에 확정할 수 있고, 온체인 `Event` 에는 `startsAt` 이 없어 컨트랙트가 막아 주지 못한다 (S15P21A503-781).
> - **근거**: Phase 0 합의 가이드 D13 · [`packages/shared/src/statuses.ts`](../packages/shared/src/statuses.ts) · [`contracts/contracts/PredictionMarket.sol`](../contracts/contracts/PredictionMarket.sol) (`enum EventStatus`) · S15P21A503-179, S15P21A503-285

**상세 해설**:
- 마감 시각(`closesAt`)이 도달할 때마다 매번 가스비를 들여 온체인에 `closeEvent` 트랜잭션을 날리는 것은 비효율적이며 마감 시각의 실시간성을 보장할 수 없습니다.
- 따라서 컨트랙트의 `placeBetBatch`는 트랜잭션 실행 시 블록 타임스탬프(`block.timestamp < event.closesAt`)로 직접 마감 여부를 검증합니다.
- DB와 클라이언트는 `closesAt` 시각을 기반으로 `CLOSED` 상태를 파생하며, 온체인 상태 머신은 `OPEN → SETTLED` 또는 `OPEN → CANCELLED`로 직접 전이됩니다.

---

### ③ 구 스키마 (Legacy Schema to ERD v4.3)

> **⟲ 원문 정정**
> - **구 조항**: 초기 프로토타입 시절의 4~5개 테이블 스키마, 금액 단위의 `uint256`(Web3 라이브러리 기본값) 무분별 사용, 시각의 로컬 타임존/UTC 혼용.
> - **현행 정본**: `ERD v4.3` (19개 핵심 도메인 테이블 + 2개 원장/인덱서 테이블)으로 확정. 포인트/마일리지 금액은 int64 범위의 `BIGINT`(@db.BigInt)로 고정하며, 시각은 밀리초 정밀도의 타임존 포함 시각(`@db.Timestamptz(3)`)으로 통일한다.
> - **근거**: [`be/prisma/schema.prisma`](../be/prisma/schema.prisma) · [`docs/adr/0005-closed-point-token.md`](./adr/0005-closed-point-token.md) · S15P21A503-152

**상세 해설**:
- 클로즈드 루프 포인트 토큰(PointToken)은 1포인트 = 1원으로 소수점이 없으며, 총 발행량과 거래량은 `BIGINT`(최대 약 900경)로 안전하게 수용됩니다.
- 모든 시각 컬럼(`created_at`, `starts_at`, `closesAt` 등)은 PostgreSQL의 `TIMESTAMPTZ(3)`를 사용하여 타임존 왜곡으로 인한 9시간 시차 버그를 원천 차단합니다.
- 복식부기 원장 테이블(`point_ledger`, `mileage_ledger`)을 두어 잔액 조작 및 정산 불일치를 수학적으로 방지합니다.

---

### ④ 구 전이표 (Legacy Bet Status Transition Table)

> **⟲ 원문 정정**
> - **구 조항**: 베팅 상태 머신에 `EXPIRED`(만료)가 독립 상태로 존재하여 4상(`QUEUED`, `CONFIRMED`, `REJECTED`, `EXPIRED`)으로 운영되거나, 온체인 트랜잭션 상태와 DB 상태가 복합 필드로 분리되어 있었다.
> - **현행 정본**: 베팅 상태는 `QUEUED`, `CONFIRMED`, `REJECTED` **단 3종**뿐이다. 마감 기한 경과(`deadline`)로 처리되지 못한 베팅은 독립 상태(`EXPIRED`)가 아니라, 릴레이어가 `REJECTED`로 처리하고 `fail_reason = 'DEADLINE_EXPIRED'`를 기록하며 포인트를 복구한다.
> - **근거**: Phase 0 합의 가이드 D5, §9 · [`packages/shared/src/statuses.ts`](../packages/shared/src/statuses.ts) · [`docs/api_convention.md`](./api_convention.md) §6 · S15P21A503-227

**상세 해설**:
- 베팅 요청의 최종 결과는 승인(`CONFIRMED`)되거나 거절(`REJECTED`)되는 이진 결과입니다.
- 서명 위조, 잔액 부족, 온체인 거절, 기한 만료 등 모든 실패 케이스는 일관되게 `REJECTED` 상태로 귀결되며, 구체적인 실패 사유는 `fail_reason` 필드(`DEADLINE_EXPIRED`, `ON_CHAIN_REVERT`, `INSUFFICIENT_BALANCE` 등)에 남깁니다.

---

### ⑤ nonce 단조 증가 (Monotonic Nonce to BitmapNonce)

> **⟲ 원문 정정**
> - **구 조항**: 사용자의 오프체인 EIP-712 베팅 서명 논스는 계정별로 `0, 1, 2, 3...` 순차적으로 단조 증가(strictly monotonic increment)해야 한다.
> - **현행 정본**: 순차 논스 방식을 완전 폐기하고, 8바이트 임의 난수(`randomBytes(8)`, uint64)를 사용하는 `BitmapNonce` 방식을 채택한다.
> - **근거**: [`contracts/contracts/PredictionMarket.sol`](../contracts/contracts/PredictionMarket.sol) (`isNonceUsed`, `_useNonce`) · S15P21A503-183 · S15P21A503-184

**상세 해설**:
- 단조 증가 순차 논스를 적용할 경우, 사용자가 짧은 시간 내 여러 경기에 베팅했을 때 이전 논스를 가진 트랜잭션이 배치의 실패나 지연으로 체인에 늦게 올라가면 이후 모든 베팅이 블로킹되는 "Head-of-Line Blocking" 문제가 발생합니다.
- `BitmapNonce`는 상위 248비트를 워드 인덱스, 하위 8비트를 비트 오프셋으로 매핑하여 단일 256비트 스토리지 슬롯에 256개의 논스 사용 여부를 비트 플래그로 O(1)에 검증하고 소비합니다. 이를 통해 순서에 상관없이 동시 베팅을 안전하게 처리할 수 있습니다.

---

### ⑥ 배치 범위 조항 (Batch Scope & Force Flush)

> **⟲ 원문 정정**
> - **구 조항**: `tx_batches`와 릴레이어 시스템이 서비스 내 모든 온체인 트랜잭션(포인트 충전, 이벤트 생성, 정산, 베팅, 취소 등)의 가스비 대납 및 배치 처리를 포괄한다.
> - **현행 정본**: `tx_batches`는 **오직 사용자의 베팅(`placeBetBatch`)에만 국한된 전용 운송 계층**이다. 포인트 충전(민팅)과 이벤트 생성·정산·취소는 관리자 지갑이 직접 온체인 트랜잭션(`AdminTxPort`)을 전송한다. 또한 경기 마감 시점에 미완성 배치는 릴레이어가 즉시 강제 플러시(`force flush`)하여 체인에 제출한다.
> - **근거**: [`docs/adr/0006-chain-write-paths.md`](./adr/0006-chain-write-paths.md) · [`be/src/relayer/`](../be/src/relayer/) · S15P21A503-186, S15P21A503-187

**상세 해설**:
- 관리자 권한의 작업(이벤트 생성, 결과 확정, 취소)은 신속성과 즉각적인 확인이 중요하므로 큐에 모아서 배치로 묶을 이유가 없으며, 관리자가 직접 트랜잭션을 서명하여 브로드캐스팅합니다.
- 반면 사용자의 베팅은 가스비를 플랫폼이 대납하고 수수료를 절감해야 하므로 `tx_batches`에 모아서 묶어 보냅니다. 경기 마감(`closesAt`) 직전에는 배치가 다 차지 않더라도 타이머에 의해 강제 플러시되어 사용자 베팅이 체인에 유실 없이 도달하도록 보장합니다.

---

### ⑦ ERD 오타 수정 가능 문구 정정 (Immutability of Committed Metadata)

> **⟲ 원문 정정**
> - **구 조항**: 이벤트 생성 후 경기 제목, 팀명, 시작 시각 등에 오타나 사소한 오류가 있을 경우 DB에서 직접 수정(UPDATE)할 수 있다.
> - **현행 정본**: **온체인에 한 번 커밋된 이벤트의 메타데이터(`title`, `description`, `labels`, `starts_at`)는 절대 수정할 수 없다.** 오타나 오류 발생 시 수정을 금지하며, 해당 이벤트를 취소(`CANCELLED`) 처리하고 올바른 정보로 새 이벤트를 생성해야 한다.
> - **근거**: 상태머신 규칙 6 · Phase 0 합의 가이드 D1 · [`be/prisma/schema.prisma`](../be/prisma/schema.prisma) (`betting_events`, `betting_options`) · S15P21A503-154, S15P21A503-178

**상세 해설**:
- 온체인 이벤트 생성 시 `metadataHash`가 불변으로 영구 기록됩니다.
- 만약 DB에서 제목이나 팀명 문자열을 `UPDATE`하면, 오프체인 데이터로 계산한 해시와 온체인에 기록된 `metadataHash`가 영구히 불일치하게 되어 탈중앙화 검증 가능성과 플랫폼의 신뢰성이 완전히 깨집니다.
- 따라서 어떤 경우에도 이벤트 메타데이터 수정 API나 DB `UPDATE`를 허용하지 않으며, '취소 후 재생성'을 유일한 정정 방법으로 규정합니다.

---

## 3. 팀 협업 시 설계 대조 원칙

앞으로 새로운 기능 개발이나 리팩터링을 진행할 때 다음 원칙을 엄격히 준수한다:

1. **스키마 및 타입의 기준**: 항상 `be/prisma/schema.prisma`와 `@app/shared`의 정의를 먼저 확인한다. 문서에 적힌 내용이 스키마와 다르면 스키마가 맞다.
2. **상태값 명명**: 이벤트 상태는 `CANCELLED`(L 둘)이며, `SCHEDULED`는 존재하지 않는다. 베팅 상태는 `QUEUED`, `CONFIRMED`, `REJECTED` 3종만 쓴다.
3. **경로 명명**: 베팅 이벤트 리소스는 kebab-case 복수형인 `/betting-events`를 사용한다 (`/prediction-events`는 구버전 초안).
4. **문서 갱신 책임**: 코드나 스키마를 변경하여 기존 설계와 달라질 경우, 해당 변경을 주도한 티켓에서 반드시 관련 설계 문서와 이 우선순위 문서의 정본 대조표를 함께 갱신한다.
