# [S15P21A503-162] 설계 문서 우선순위 정리와 대체 조항 반영 — 계획서

| 항목 | 값 |
|---|---|
| **티켓** | [S15P21A503-162](https://ssafy.atlassian.net/browse/S15P21A503-162) `[PLAN] 설계 문서 우선순위 정리와 대체 조항 반영` |
| **상위 에픽** | [S15P21A503-1](https://ssafy.atlassian.net/browse/S15P21A503-1) `[PLAN] 기획 구체화` |
| **브랜치** | `docs/S15P21A503-162-design-doc-priority` (`develop` 기준) |
| **담당** | 이예준 · SP 2 · High · `BE` |

---

## 1. 왜 이 작업이 필요한가 (배경)

프로젝트 초기(1주차 기획·인터페이스 협의 단계)에 작성된 초기 문서(usecase 통합 문서, 초기 계약서, 초기 테이블 정의서)와 이후 확정된 최신 정본(ERD v4.3, 상태머신, Phase 0 합의 가이드 D1~D15, `@app/shared`) 사이에 설계 세대 차이로 인한 내용 불일치가 존재한다.

실제로 이전 티켓들에서도 이러한 구세대 조항과의 충돌이 반복해서 드러났다:
- `-151`(컨트랙트 스텁 ABI) 결과 문서: "가이드 확정분을 전부 훑지 않았다 ... `-162`(설계 문서 우선순위 정리)가 할 일로 남아 있다."
- `-227`(합의 가이드 확정분 반영) 결과 문서: "D1~D15 전체와 코드베이스를 대조한 것이 아니다 — `-162`가 할 일로 남아 있다."
- `-233`(베팅 이벤트 계약 정합성): "CANCELED(L 하나) vs CANCELLED(L 둘), SCHEDULED 유무로 인해 프론트 목록 전체가 깨졌다."
- `-249`(API 컨벤션 정본화): "컨벤션이 만들어진 뒤 여러 티켓이 내린 결정들이 컨벤션에 반영되지 않아 9군데가 어긋나 있었다."

서브 에이전트를 통한 저장소 전체(Contracts, BE, FE, AI, Docs) 심층 교차 분석 결과, 본 티켓의 7대 체크리스트 외에도 프론트엔드 API 초안 문서(`admin-prediction-events.md`), 프론트엔드 리드미(`fe/README.md`), 아키텍처 문서(`ARCHITECTURE.md`), 컨트랙트 주석 및 README 등에서 구버전 서술이 여전히 남아 있어 개발자들에게 지속적인 혼란을 주고 있음을 확인했다.

따라서 **설계 문서 간의 명확한 우선순위 계층(ERD v4.3 및 상태머신 최우선)을 공식화(`docs/design_priority.md` 신설)**하고, **체크리스트 7종에 대한 정정 및 대체 근거를 명문화**함과 동시에, **저장소 내 잔존하는 구세대 계약/문서 불일치 지점을 일괄 정비**해야 한다.

---

## 2. 완료 기준

1. **설계 문서 세대 간 우선순위(Single Source of Truth) 원칙 정립**:
   `docs/design_priority.md` 신설을 통해 정본 우선순위 계층을 공식화한다.
2. **체크리스트 7종 완결 대조 및 대체 조항 명문화**:
   - [x] **팀명 온체인** → 오프체인 DB 저장 및 `metadataHash` 결합으로 대체 (가이드 D1, D7)
   - [x] **상태 미저장** → 온체인 최소 상태(`OPEN`, `SETTLED`, `CANCELLED`) 관리 및 DB/조회 시점 판정(`CLOSED`) 분리 (가이드 D13)
   - [x] **구 스키마** → `ERD v4.3`(13 도메인 테이블 + 원장 2테이블), 금액 `BIGINT`(int64), 시각 `@db.Timestamptz(3)` 확정
   - [x] **구 전이표** → 베팅 상태 3상(`QUEUED`, `CONFIRMED`, `REJECTED`) 확정 및 만료/거절 사유 일원화
   - [x] **nonce 단조 증가** → `BitmapNonce` 비트맵 논스(임의 8바이트) 도입으로 단조 증가 폐기
   - [x] **배치 범위 조항** → `tx_batches`는 베팅 전용 운송 계층이며 강제 플러시(`force flush`) 규칙 적용
   - [x] **ERD의 오타 수정 가능 문구 정정** → 상태머신 규칙 6(온체인 커밋 후 메타데이터 수정 불가, 취소 후 재생성)으로 정정
3. **저장소 내 연계 구버전 불일치 문서/주석 일괄 현행화**:
   - [x] `fe/docs/api/admin-prediction-events.md`: 구버전 티켓 57 초안 상단에 `> **⟲ 대체 안내**` 및 항목별 정정 표 추가
   - [x] `fe/docs/conventions/coding.md` & `fe/README.md`: 예시 경로 및 기능 구조 현행화 (`prediction-events` → `betting-events`), ADR-0007 디자인 토큰 확정 반영
   - [x] `docs/ARCHITECTURE.md`: `requestId` 및 이벤트 핸들러 6종 기구현 완료 상태 반영, `design_priority.md` 링크 추가
   - [x] `be/prisma/schema.prisma`: 머리말 우선순위 명통 및 `betting_events`/`betting_options` 오타 수정 불가(불변) 주석 보강
   - [x] `contracts/contracts/PredictionMarket.sol` & `contracts/README.md`: `RELAYER_ROLE` 검사 반영 상태 및 함수 구현 현황 표 현행화
   - [x] `AGENTS.md`: 6번 문서 지도에 `docs/design_priority.md` 추가 및 `ai/CLAUDE.md` 링크 정비

---

## 3. 심층 대조 분석 (체크리스트 7종 + 연계 6영역)

### 3-1. 체크리스트 7종 정본 대조

| # | 체크리스트 항목 | 구세대 문서/초기 계약 조항 | 현재 최신 설계 (정본) | 현재 구현 및 정본 근거 |
|---|---|---|---|---|
| 1 | **팀명 온체인** | 팀명(A팀, B팀 문자열)을 온체인 이벤트 인자나 컨트랙트에 직접 저장 | 컨트랙트는 `metadataHash`(`bytes32`)만 커밋하고 팀명은 온체인에 올리지 않음 | 합의 가이드 D1, D7 · `schema.prisma:249` · `S15P21A503-178` |
| 2 | **상태 미저장** | 온체인 상태 미저장 또는 복잡한 화면 상태(`CLOSED`)까지 온체인 관리로 혼선 | 온체인은 `OPEN`, `SETTLED`, `CANCELLED`만 관리. `CLOSED`는 DB 전용/시각 파생 판정값 | 합의 가이드 D13 · `schema.prisma:210` · `S15P21A503-179` · `S15P21A503-285` |
| 3 | **구 스키마** | 초기 4~5테이블 스키마 및 금액 "uint256 정밀도" 기술 | `ERD v4.3` (13 도메인 테이블 + 원장 2테이블), 금액 `BIGINT`(int64), 시각 `@db.Timestamptz(3)` | `be/prisma/schema.prisma` · `S15P21A503-152` · `ADR-0005` |
| 4 | **구 전이표** | 베팅 상태 4상(`EXPIRED` 포함) 또는 복합 2필드 상태 | 베팅 상태는 `QUEUED`, `CONFIRMED`, `REJECTED` **3종뿐**. 만료는 릴레이어가 `REJECTED` 처리 | 합의 가이드 D5, §9 · `@app/shared/statuses.ts` · `docs/api_convention.md` §6 |
| 5 | **nonce 단조 증가** | 서명 논스가 0, 1, 2... 순차적으로 단조 증가해야 함 | `BitmapNonce` 비트맵 논스 도입. 순서 없는 임의 8바이트(`randomBytes(8)`), EVM 비트맵 사용 여부 체크 | `PredictionMarket.sol:_tryUseNonce` · `S15P21A503-183` · `packages/shared/nonce.ts` |
| 6 | **배치 범위 조항** | 배치가 전 도메인 트랜잭션 대납을 포괄하는 것으로 기술 | `tx_batches`는 **베팅 전용** 운송 계층. 충전은 백엔드 직접 민팅, 마감 시 강제 플러시 | `ADR-0006` · `schema.prisma:14` · `S15P21A503-187` |
| 7 | **ERD 오타 수정 가능 문구** | 이벤트 생성 후 제목이나 팀명 오타 수정 가능 문구 존재 | **온체인 커밋 후 메타데이터 수정 절대 불가.** 수정 시 해시 불일치 발생하므로 취소 후 재생성 | 상태머신 규칙 6 · `packages/shared/README.md` · `S15P21A503-154` · `S15P21A503-178` |

### 3-2. 서브 에이전트 분석으로 발굴된 연계 6영역 정합성 대조

1. **`fe/docs/api/admin-prediction-events.md`**:
   - 구버전: URL `/api/v1/admin/prediction-events`, 상태 `SCHEDULED`/`CANCELED`, ID 타입 `number`, 속성 `openTime`, 어댑터 환경변수 `VITE_ADMIN_PREDICTION_EVENTS_ADAPTER`
   - 정본: URL `/api/v1/admin/betting-events`, 상태 `OPEN`/`CLOSED`/`SETTLED`/`CANCELLED`, ID 타입 `string`, 속성 `startsAt`/`closesAt`, 어댑터 환경변수 `VITE_BETTING_EVENTS_ADAPTER`
2. **`fe/docs/conventions/coding.md` & `fe/README.md`**:
   - `features/prediction-events/` 예시가 남아 있어 실제 폴더 `features/betting-events/`와 불일치. 현행화 필요.
   - `fe/README.md`의 스타일 미확정 문구를 ADR-0007 디자인 토큰 확정 현황으로 갱신.
3. **`docs/ARCHITECTURE.md`**:
   - 171행: "나중에 `requestId`가 잡히면..." → 이미 구현 완료.
   - 413-415행: `HANDLERS`가 "워킹 스켈레톤에서는 빈 객체..." → 6종 핸들러 모두 구현 완료됨.
4. **`contracts/contracts/PredictionMarket.sol`**:
   - 667행: `RELAYER_ROLE`이 "아직 검사에 쓰이지 않습니다" 주석 → `placeBetBatch`에 `onlyRelayer`로 실사용 중이므로 주석 정정.
5. **`contracts/README.md`**:
   - 90-102행 표: `createEvent`, `isNonceUsed`, `placeBetBatch`가 스텁/미완료로 표시됨 → 구현 완료 상태로 갱신.
6. **`AGENTS.md`**:
   - 6번 표: AI 파트 문서가 `ai/AGENTS.md`(미존재)로 링크됨 → 실제 존재하는 `ai/CLAUDE.md`로 정정 및 `docs/design_priority.md` 추가.

---

## 4. 실행 계획 (작업 대상 파일)

### 4-1. `docs/design_priority.md` 신규 작성
- **§1 설계 문서 세대 구분 및 우선순위 계층**:
  - 1계층(최우선 정본): `ERD v4.3` (`be/prisma/schema.prisma`), `상태머신 규칙`, `Phase 0 합의 가이드(D1~D15)`, `@app/shared` 상수
  - 2계층: `ADR-0001 ~ 0007` (아키텍처 확정 결정)
  - 3계층: `docs/api_convention.md` (HTTP API 규약 정본)
  - 4계층: `docs/ARCHITECTURE.md` (시스템 아키텍처 개요)
  - 5계층: 파트별 상세 문서 및 가이드 (`fe/docs/*`, `contracts/README.md`, `ai/CLAUDE.md` 등)
  - 6계층: 초기 계획 문서 및 구세대 기획서 (참고용, 상충 시 폐기)
- **§2 대체 조항 7종 상세 해설 및 `> **⟲ 원문 정정**` 블록 기술**:
  - 팀명 온체인, 상태 미저장, 구 스키마, 구 전이표, nonce 단조 증가, 배치 범위, ERD 오타 수정 불가
- **§3 팀 협업 시 설계 대조 원칙**:
  - 새 기능 설계/구현 시 최우선 정본 확인 경로 안내

### 4-2. `fe/docs/api/admin-prediction-events.md` 대체 안내 배너 추가
- 문서 상단에 `> **⟲ 대체 안내**` 추가:
  - 이 문서는 S15P21A503-57 시점의 초안이며, 현재 실구현 및 정본은 S15P21A503-276, -285 및 `admin-betting-events-work-guide.md`임을 명시하고 6개 주요 차이점 안내 표 제공.

### 4-3. `fe/docs/conventions/coding.md` & `fe/README.md` 현행화
- `coding.md`: `prediction-events` 예시를 `betting-events`로 정정.
- `fe/README.md`: 초안 문서 링크에 대체 안내 병기, 디자인 토큰 확정 현황 및 `features/betting-events/` 폴더 구조 반영.

### 4-4. `docs/ARCHITECTURE.md` 현행화
- 171행 `requestId` 구현 완료 반영.
- 413-415행 `HANDLERS` 6종 기구현 완료 상태 반영.
- 420행 `docs/design_priority.md` 및 `docs/api_convention.md` 링크 추가.

### 4-5. `be/prisma/schema.prisma` 주석 보강
- 상단 머리말에 설계 정본 우선순위(`docs/design_priority.md`) 링크 명시.
- `betting_events` 및 `betting_options`에 온체인 커밋 후 수정 불가(오타 수정 불가, 취소 후 재생성 원칙) 주석 보강.

### 4-6. `contracts/contracts/PredictionMarket.sol` & `contracts/README.md` 주석/표 현행화
- `PredictionMarket.sol:667`: `RELAYER_ROLE` 실사용 주석으로 정정.
- `contracts/README.md`: 함수 구현 상태 표 현행화.

### 4-7. `AGENTS.md` 문서 지도 갱신
- 6번 문서 지도에 `docs/design_priority.md` 추가 및 `ai/CLAUDE.md` 링크 정비.

---

## 5. 검증 계획

| 단계 | 확인 내용 | 검증 방법 |
|---|---|---|
| 1. 체크리스트 7종 완결성 | 7개 항목이 모두 `docs/design_priority.md`에 근거와 함께 빠짐없이 서술되었는가 | 문서 정밀 대조 |
| 2. 연계 파일 정합성 | 6개 연계 파일의 구버전 잔존 서술이 올바르게 정정되었는가 | diff 검토 및 상대경로 유효성 확인 |
| 3. Prisma 스키마 무결성 | 주석 추가 후 프리즈마 스키마 문법 오류가 없는가 | `pnpm --filter be exec prisma validate` |
| 4. 정적 검사 (MR 직전 1회) | 타입체크 및 린트 통과 여부 | `pnpm lint`, `pnpm typecheck` |

---

## 6. 하지 않을 것 (Non-Goals)

- **코드 런타임 로직 변경 금지**: 본 작업은 순수 설계 문서화 및 주석/가이드 정합성 정정이므로 비즈니스 로직을 변경하지 않는다.
- **Prisma DB 마이그레이션 실행 금지**: 스키마 컬럼이나 테이블 구조를 변경하지 않고 주석(Comment)만 보강하므로 마이그레이션을 생성하지 않는다.
- **과거 티켓 결과 문서 소급 수정 금지**: 과거 결과 문서는 역사적 기록으로 보존한다.
