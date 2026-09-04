# S15P21A503-162 — 설계 문서 우선순위 정리와 대체 조항 반영 (결과)

| 항목 | 값 |
|---|---|
| **티켓** | [S15P21A503-162](https://ssafy.atlassian.net/browse/S15P21A503-162) `[PLAN] 설계 문서 우선순위 정리와 대체 조항 반영` |
| **상위 에픽** | [S15P21A503-1](https://ssafy.atlassian.net/browse/S15P21A503-1) `[PLAN] 기획 구체화` |
| **브랜치** | `docs/S15P21A503-162-design-doc-priority` |
| **계획서** | [`docs/plan/backend/S15P21A503-162-design-doc-priority.md`](../../plan/backend/S15P21A503-162-design-doc-priority.md) |
| **결과** | `docs/design_priority.md`를 신설하여 설계 문서 우선순위 계층(ERD v4.3·상태머신 최우선 정본)을 공식화하고, 체크리스트 7종에 대한 대체 조항과 근거를 명문화했다. 또한 서브 에이전트 교차 분석을 통해 FE 초안 문서(`admin-prediction-events.md`), 아키텍처 문서(`ARCHITECTURE.md`), 컨트랙트 주석(`PredictionMarket.sol`), README 및 `AGENTS.md`의 구버전 불일치 6개 영역을 일괄 정비했다. |

---

## 1. 왜 이 작업이 필요했나 (배경)

프로젝트 초기(1주차 기획·인터페이스 협의 단계)에 작성된 초기 문서(usecase 통합 문서, 초기 계약서, 초기 테이블 정의서)와 이후 확정된 최신 정본(ERD v4.3, 상태머신, Phase 0 합의 가이드 D1~D15, `@app/shared`) 사이에 설계 세대 차이로 인한 내용 불일치가 누적되어 있었다.

실제로 이전 티켓들에서도 이러한 구세대 조항과의 충돌이 반복해서 드러났다:
- `-151`(컨트랙트 스텁 ABI) 결과 문서: *"가이드 확정분을 전부 훑지 않았다 ... `-162`(설계 문서 우선순위 정리)가 할 일로 남아 있다."*
- `-227`(합의 가이드 확정분 반영) 결과 문서: *"D1~D15 전체와 코드베이스를 대조한 것이 아니다 — `-162`가 할 일로 남아 있다."*
- `-233`(베팅 이벤트 계약 정합성): *"CANCELED(L 하나) vs CANCELLED(L 둘), SCHEDULED 유무로 인해 프론트 목록 전체가 깨졌다."*
- `-249`(API 컨벤션 정본화): *"컨벤션이 만들어진 뒤 여러 티켓이 내린 결정들이 컨벤션에 반영되지 않아 9군데가 어긋나 있었다."*

따라서 **설계 문서 간의 명확한 우선순위 계층(Single Source of Truth)을 공식화**하고, **체크리스트 7종에 대한 정정 및 대체 근거를 명문화**하며, **저장소 내 잔존하는 구세대 계약/문서 불일치 지점을 일괄 정비**해야 했다.

---

## 2. 설계 문서 세대 구분 및 우선순위 체계 (SSOT 계층)

`docs/design_priority.md`에 공식화된 우선순위 계층은 다음과 같다:

| 계층 | 문서 / 코드베이스 | 성격 | 권위 (Authority) |
|---|---|---|---|
| **1계층 (최우선 정본)** | • `ERD v4.3` ([`be/prisma/schema.prisma`](../../../be/prisma/schema.prisma))<br>• 상태머신 규칙 ([`docs/state_machine.md`](../../state_machine.md) 및 합의 가이드 D1~D15)<br>• 도메인 공용 상수 ([`packages/shared/src/statuses.ts`](../../../packages/shared/src/statuses.ts))<br>• 온체인 확정 컨트랙트 ([`contracts/contracts/`](../../../contracts/contracts/)) | **절대적 단일 진실 공급원 (SSOT)** | **최우선 적용.** 다른 모든 문서에 우선하며, 코드와 스키마가 일치해야 함. |
| **2계층** | • 확정 아키텍처 결정 기록 ([`docs/adr/`](../../adr/)) — `ADR-0001` ~ `ADR-0007` | 되돌리기 어려운 핵심 결정 | 특정 영역의 구조적 결정 근거. 1계층의 불변식을 구체화함. |
| **3계층** | • API 규약 정본 ([`docs/api_convention.md`](../../api_convention.md)) | HTTP 경계 및 응답 규약 | API 경로, 봉투, 상태 코드, 에러 처리 표준. |
| **4계층** | • 시스템 아키텍처 개요 ([`docs/ARCHITECTURE.md`](../../ARCHITECTURE.md)) | 시스템 전체 조망 | 컴포넌트 간 책임 분계선 및 데이터 흐름 요약. |
| **5계층** | • 파트별 상세 문서 및 가이드 ([`fe/docs/*`](../../../fe/docs/), [`contracts/README.md`](../../../contracts/README.md), [`ai/CLAUDE.md`](../../../ai/CLAUDE.md) 등) | 파트 내부 구현 지침 | 상위 계층의 규칙을 구체화한 가이드. 상위 계층과 충돌 시 상위 계층이 우선. |
| **6계층 (참고용 / 폐기)** | • 초기 usecase 통합 문서<br>• 초기 스마트 컨트랙트 계약서 초안<br>• 구 버전 테이블 정의서 / 프로토타입 문서 | 히스토리 및 발의 문서 | **상충 시 폐기.** 최신 구현의 근거로 인용할 수 없음. |

---

## 3. 체크리스트 7종 정본 대조 및 대체 조항 명문화 결과

티켓 S15P21A503-162 체크리스트 7종에 대해 정본 근거를 대조하고 `docs/design_priority.md`에 상세 해설을 기록했다:

1. **팀명 온체인 → 오프체인 DB 저장 및 `metadataHash` 결합**:
   - 컨트랙트는 `metadataHash`(`bytes32`)만 커밋하고 팀명 문자열은 오프체인 DB(`betting_options.label`)에만 저장한다 (합의 가이드 D1, D7 · `schema.prisma:249` · `PredictionMarket.sol:createEvent` · S15P21A503-178).
2. **상태 미저장 → 온체인 최소 상태 관리 및 조회 시점 판정 분리**:
   - 온체인은 금융 정산에 직결되는 핵심 생명주기 3상(`OPEN`, `SETTLED`, `CANCELLED`)만 관리한다. `CLOSED`(마감)는 온체인 상태가 아니라 `closesAt - CLOSE_MARGIN_SECONDS` 시각에 따라 DB 및 프론트엔드가 조회 시점에 판정하는 계산값이다 (합의 가이드 D13 · `statuses.ts` · `PredictionMarket.sol` · S15P21A503-179, S15P21A503-285).
3. **구 스키마 → `ERD v4.3` 및 정수/시각 타입 규칙 확정**:
   - 13개 도메인 테이블 + 2개 원장/인덱서 테이블로 확정. 포인트/마일리지 금액은 int64 범위의 `BIGINT`(@db.BigInt)로 고정하며, 시각은 밀리초 정밀도의 타임존 포함 시각(`@db.Timestamptz(3)`)으로 통일한다 (`schema.prisma` · `ADR-0005` · S15P21A503-152).
4. **구 전이표 → 베팅 3상(`QUEUED`, `CONFIRMED`, `REJECTED`) 확정**:
   - 베팅 상태는 3종뿐이며 `EXPIRED`는 독립 상태가 아니다. 마감 기한 경과(`deadline`) 건은 릴레이어가 `REJECTED` 처리하고 `fail_reason = 'DEADLINE_EXPIRED'`를 기록하며 포인트를 복구한다 (합의 가이드 D5, §9 · `statuses.ts` · `api_convention.md` §6 · S15P21A503-227).
5. **nonce 단조 증가 → `BitmapNonce` 비트맵 논스(임의 8바이트) 도입**:
   - 순차 단조 증가 논스 폐기. 8바이트 임의 난수(`randomBytes(8)`, uint64)와 비트맵 연산을 사용하는 `BitmapNonce` 방식을 채택하여 Head-of-Line Blocking 없이 O(1) 비트 플래그 검증을 수행한다 (`PredictionMarket.sol` · S15P21A503-183, -184).
6. **배치 범위 조항 → 베팅 전용 운송 계층 및 강제 플러시(`force flush`)**:
   - `tx_batches`는 **오직 사용자의 베팅(`placeBetBatch`)에만 국한된 전용 운송 계층**이다. 포인트 충전(민팅)과 이벤트 생성·정산·취소는 관리자 지갑이 직접 온체인 트랜잭션(`AdminTxPort`)을 전송한다. 마감 시점 미완성 배치는 릴레이어가 즉시 강제 플러시한다 (`ADR-0006` · `be/src/blockchain/relayer/` · S15P21A503-186, -187).
7. **ERD 오타 수정 가능 문구 정정 → 온체인 메타데이터 불변(취소 후 재생성 원칙)**:
   - 온체인에 커밋된 이벤트 메타데이터(`title`, `description`, `labels`, `starts_at`)는 절대 수정할 수 없다. 오타나 오류 발생 시 DB `UPDATE`를 금지하며, 해당 이벤트를 취소(`CANCELLED`)하고 재생성해야 한다 (상태머신 규칙 6 · Phase 0 합의 가이드 D1 · `schema.prisma` · S15P21A503-154, -178).

---

## 4. 서브 에이전트 교차 분석으로 정비된 연계 6영역

| 대상 파일 | 수정 내용 | 정정 사유 및 효과 |
|---|---|---|
| [`fe/docs/api/admin-prediction-events.md`](../../../fe/docs/api/admin-prediction-events.md) | 상단에 `> **⟲ 대체 안내**` 배너 및 경로·상태·ID·시각·어댑터 대조표 추가 | 티켓 57 초안에 머물러 있던 구버전 서술이 최신 정본(`admin-betting-events-work-guide.md`)으로 대체되었음을 명시하여 개발자 혼란 차단 |
| [`fe/docs/conventions/coding.md`](../../../fe/docs/conventions/coding.md) | 9행, 43행 예시 용어 현행화 (`prediction-events` → `betting-events`) | 실제 프로젝트 디렉터리 및 함수 네이밍 표준 일치 |
| [`fe/README.md`](../../../fe/README.md) | 관리자 작업 가이드 링크 안내 병기, 확정된 디자인 시스템(ADR-0007) 반영, `features/betting-events/` 폴더 트리 현행화 | 스타일 미확정 시절 문구 제거 및 현재 디렉터리 구조와 일치화 |
| [`docs/ARCHITECTURE.md`](../../ARCHITECTURE.md) | 171행 `requestId` 구현 완료 반영, 413-415행 `HANDLERS` 6종 기구현 상태 반영, `design_priority.md` 및 `api_convention.md` 링크 추가 | 워킹 스켈레톤 초기 문구(핸들러 0개 등)를 현재 실제 구현 상태로 현행화 |
| [`be/prisma/schema.prisma`](../../../be/prisma/schema.prisma) | 머리말에 설계 정본 우선순위(`docs/design_priority.md`) 링크 명시, `metadataHash` 및 `label` 주석에 온체인 메타데이터 불변(오타 수정 불가, 취소 후 재생성) 명시 | 백엔드 스키마와 상태머신 규칙 6의 상호 일관성 확보 |
| [`contracts/contracts/PredictionMarket.sol`](../../../contracts/contracts/PredictionMarket.sol) | 667행 `RELAYER_ROLE`이 `placeBetBatch` 검사에 실사용되고 있음을 반영해 주석 정정 | `-184` 구현 완료 상태를 컨트랙트 내부 주석에 일치화 |
| [`contracts/README.md`](../../../contracts/README.md) | 90-102행 표에서 `createEvent`(-176), `isNonceUsed`(-183), `placeBetBatch`(-184) 구현 완료 상태 반영 | 컨트랙트 개발 진행 현황 표 현행화 |
| [`AGENTS.md`](../../../AGENTS.md) | 6번 문서 지도에 `docs/design_priority.md` 추가, AI 파트 문서 링크(`ai/CLAUDE.md`) 정비 | 에이전트 작업 시 단일 진실 공급원(SSOT) 우선 참조 보장 |

---

## 5. 검증 결과

1. **Prisma 스키마 무결성 검증**:
   - `pnpm --filter be exec prisma validate` 실행 → `The schema at prisma\schema.prisma is valid 🚀` 정상 확인.
2. **린트 검사**:
   - `pnpm lint` 실행 (`be`, `@app/shared`) → `Done` (오류 0건 통과).
3. **타입체크 검사**:
   - `pnpm typecheck` 실행 (`packages/shared`, `contracts`, `be`, `fe`) → Hardhat 컴파일 성공 및 TypeScript 타입체크 100% 통과.
4. **문서 간 상대경로 유효성 확인**:
   - 모든 신규/수정 문서의 링크(`docs/design_priority.md`, `schema.prisma`, `statuses.ts`, `ARCHITECTURE.md` 등) 정상 연결 확인.

---

## 6. 남은 위험 및 향후 원칙

- **신규 기능 착수 시 정본 우선순위 준수**: 신규 기능이나 API 설계 시 반드시 `docs/design_priority.md`의 1계층(`ERD v4.3`, 상태머신, `@app/shared`)을 가장 먼저 확인해야 한다.
- **오타 수정 원칙 엄수**: 이벤트 생성 후 제목이나 팀명 오타가 발생하더라도 DB `UPDATE`를 절대 수행하지 말고, 이벤트를 취소(`CANCELLED`)한 뒤 재생성해야 온체인 해시 정합성이 유지된다.
