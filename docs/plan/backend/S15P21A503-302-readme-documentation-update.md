# S15P21A503-302 계획서: 프로젝트 및 백엔드 README 문서 전면 최신화

## 1. 개요 및 배경

현재 저장소의 `README.md` 및 `be/` 내부의 README 파일들은 프로젝트 초기 또는 스프린트 초반에 작성되어, 이후 구현된 주요 아키텍처 요소들이 누락되어 있거나 실제 코드베이스 상태와 불일치합니다.
또한 일부 README 문서에는 과거 개발 과정의 임시 티켓 번호(예: `S15P21A503-165`, `-177`, `-184`)가 하드코딩되어 있어, 주석 컨벤션(`docs/comment_convention.md`) 제정 목적과 상충되고 문서의 영구적인 가독성을 저해하고 있습니다.

### 핵심 정비 대상 (총 6개 파일)
1. 루트 `README.md`: 프로젝트 개요 및 핵심 불변식 미비, `packages/shared` 누락, 신규 루트 스크립트 누락, 핵심 컨벤션 문서(`comment_convention.md`, `api_convention.md`, `design_priority.md`) 및 파트별 문서 링크 누락
2. `be/README.md`: `relayer/` 아키텍처 폴더 누락, `modules/`에 대한 구식 설명(단순 프로젝션 읽기 전용으로 오기) 수정, 루트 명령어(`seed` 등) 최신화
3. `be/src/clients/README.md`: 신규 추가된 `relayer-tx` 포트 누락 및 하드코딩된 과거 티켓 번호(`S15P21A503-165`, `-154`, `-151`, `-158`) 정비
4. `be/src/relayer/README.md`: **신규 파일 생성** (배치 릴레이어 역할, 5단계 스케줄링 사이클, 상태 머신, 장애 복구 원칙 문서화)
5. `be/src/modules/README.md`: 기존 5줄 스텁 탈피, 현재 구현된 3개 기능 모듈(`auth`, `betting-events`, `users`)의 책임 및 아키텍처 불변식(`no-cross-module-import`) 명시
6. `packages/shared/README.md`: 문서 전반의 과거 티켓 번호 사설 표현(`-177`, `-178`, `-184`, `-195`, `-198`, `-155`, `-179`)을 영구적인 도메인 설명과 불변식으로 정규화

---

## 2. 세부 변경 계획

### 2-1. 루트 `README.md`
- **프로젝트 개요 및 핵심 불변식 명시**:
  - KBO 경기 결과 예측 블록체인 플랫폼 개요 추가
  - 불변식: AI는 정보 제공만 담당(예측/확률 단정 금지), 스마트컨트랙트 온체인 투명 정산
- **폴더별 도구 체계 표 갱신**:
  - `packages/shared` (TypeScript 공용 비즈니스 로직/해시/EIP-712/상태값) 추가
- **루트 스크립트 표 최신화**:
  - `pnpm chain:node` (로컬 체인 기동)
  - `pnpm chain:deploy:demo` (인덱서 검증용 더미 컨트랙트 배포)
  - `pnpm chain:deploy:local` (로컬 도메인 컨트랙트 배포)
  - `pnpm replay` (프로젝션 재계산)
  - `pnpm seed` (시드 데이터 적재)
  - `pnpm build` (`@app/shared` 빌드)
- **문서 지도 최신화**:
  - `docs/comment_convention.md` (주석 표준 컨벤션)
  - `docs/api_convention.md` (API 규약 및 응답 봉투)
  - `docs/design_priority.md` (SSOT 정본 설계 우선순위)
  - 파트별 README 링크 목록에 `packages/shared` 추가

### 2-2. `be/README.md`
- **폴더 구조 다이어그램 최신화**:
  ```
  src/
  ├── clients/     외부 경계 — 포트와 어댑터 (chain, admin-tx, relayer-tx)
  ├── indexer/     체인 이벤트를 DB에 쓰는 유일한 곳 (원장 + 프로젝션)
  ├── relayer/     오프체인 서명 베팅 배치 취합 및 대리 전송
  ├── modules/     기능 슬라이스 (auth, betting-events, users)
  └── common/      응답 봉투 · 예외 필터 · env 검증 · Prisma · Swagger
  ```
- **모듈 설명 및 불변식 교정**:
  - `modules/`를 단순 "프로젝션 읽기 전용"에서 "기능 슬라이스 (인증, 사용자, 예측 이벤트 관리 및 프로젝션 조회)"로 실제 역할에 맞게 수정
  - `pnpm seed` 등 최신 백엔드 스크립트 반영
  - 단일 쓰기 원칙 재확인: 온체인 유래 원장 DB는 `indexer/`만 기록, 사용자 서명 배치는 `relayer/`가 전송, 관리자 온체인 조작은 `admin-tx`로 전송

### 2-3. `be/src/clients/README.md`
- **포트 목록 표 갱신**:
  - `relayer-tx` (`chain/relayer-tx.port.ts`, 쓰기, `mock` · `rpc`) 항목 추가
- **`relayer-tx` 인터페이스 및 책임 문서화**:
  ```ts
  interface RelayerTxPort {
    placeBetBatch(params: PlaceBetBatchParams): Promise<SentTx>;
    getTransactionReceipt(txHash: string): Promise<TxReceiptStatus | null>;
  }
  ```
  - 사용자 EIP-712 오프체인 서명 배치(`placeBetBatch`)의 대리 전송 및 채굴 영수증 폴링 책임 기술
- **과거 티켓 번호 정비**:
  - `S15P21A503-165` → "쓰기 경로 분리(릴레이 배치 vs 관리자 직접 전송)"
  - `S15P21A503-154` → "공유 패키지(`@app/shared`)"
  - `S15P21A503-151`, `S15P21A503-158` → 도메인 컨트랙트 및 픽스처 설명으로 정규화

### 2-4. `be/src/relayer/README.md` (신규 작성)
- **릴레이어 책임 및 설계 배경**:
  - 사용자 가스비 부담 제거를 위한 EIP-712 메타 트랜잭션 배치 대리 제출
  - 온체인 트랜잭션 직렬화 및 채굴 확인 담당
- **5단계 스케줄링 사이클 (`RelayerScheduler`)**:
  1. `expireStaleBets`: 접수 후 장기 방치된 PENDING 베팅 만료 및 포인트 환불
  2. `closeExpiredEvents`: 화면 마감 시각에 도달한 이벤트의 상태를 CLOSED로 전이
  3. `drainClosedEventsBatches`: 마감된 이벤트의 대기 중인 잔여 베팅을 즉시 강제 플러시 제출
  4. `recoverStaleSubmittedBatches`: 장기 미채굴 SUBMITTED 배치의 RPC 영수증을 폴링하여 확정/실패 복구
  5. `planAndSubmitBatch`: 일반 대기 베팅들을 배치 크기·시간 임계치에 따라 편성 및 온체인 전송
- **배치 상태 머신 (`RelayerBatchStatus`)**:
  - `BUILDING` → `SUBMITTED` → (`CONFIRMED` / `FAILED`)
  - 각 상태 전이 조건 및 실패/복구 시나리오 명시
- **장애 복구 원칙**:
  - 서버 부팅 시 프로세스 크래시 등으로 멈춘 `BUILDING` 상태의 고아 배치를 탐지하여 자동 선복구
- **인덱서와의 경계 불변식**:
  - 릴레이어는 체인 트랜잭션 전송 및 릴레이어 자체 배치 상태(`relayer_batches`)만 관리하며, 실제 베팅 원장(`bets`)과 결과 프로젝션(`event_options`)의 최종 상태 전이는 인덱서(`indexer/`)가 담당

### 2-5. `be/src/modules/README.md`
- **기존 5줄 스텁을 완전한 아키텍처 문서로 전면 개편**:
- **현재 구현된 도메인 모듈별 책임 명세**:
  - `auth`: 지갑 서명 기반 챌린지 검증, JWT 세션 쿠키 발급, 회원가입 중복 검사, 세션 조회 및 로그아웃
  - `betting-events`: 관리자 오프체인 이벤트 생성 및 메타데이터 해시 검증, 이벤트 목록/상세 조회, 상태별 필터링
  - `users`: 마이페이지 프로필 및 잔액 조회 (`/me`)
- **모듈 간 불변식**:
  - `no-cross-module-import`: 모듈 간 직접 import 금지 (CI `pnpm depcruise`로 강제)
  - 모듈 간 참조가 필요할 경우 ID 참조 또는 `common/` 계층 활용
  - 데이터 흐름: `Controller` → `Service` → `Prisma`

### 2-6. `packages/shared/README.md`
- **과거 티켓 번호 사설 표현 전면 정규화**:
  - `-177`, `-178` → 이벤트 생성(오프체인)과 인덱서 재계산(체인 로그 대조)
  - `-184`, `-195`, `-198` → PredictionMarket 스마트컨트랙트 구현
  - `-155`, `-179` → 환경변수 버퍼 시간과 API 마감 계산
- **공용 모듈 5종의 설계 의도 최신화**:
  - `statuses.ts`, `metadata-hash.ts`, `eip712.ts`, `nonce.ts`, `reject-reasons.ts`
- **빌드 파이프라인 및 패키지 소비 규칙 명확화**:
  - `pnpm --filter @app/shared build`를 통한 CJS + `.d.ts` 번들 생성 원리

---

## 3. 검증 계획

### 3-1. 자동 검증
- `pnpm lint`: 마크다운 및 관련 프로젝트 린트 검사
- `pnpm typecheck`: TypeScript 타입 체크 통과 확인
- `pnpm depcruise`: 모듈 의존성 경계 검사 통과 확인

### 3-2. 수동 검증 및 링크 정합성 점검
- README 내 상대 경로 링크 전수 유효성 검증 (`docs/`, `common/`, `clients/` 등 실제 존재하는 경로 확인)
- 마크다운 렌더링 및 표 서식, 코드 블록 정합성 점검
- README 문서 내 과거 임시 티켓 번호 노출 잔여 여부 전수 스캔 확인
