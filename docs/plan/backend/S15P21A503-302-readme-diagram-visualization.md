# S15P21A503-302 계획서: README 문서 시각화 다이어그램 상세 명세 및 할루시네이션 방지 설계

## 1. 개요 및 배경

본 계획서는 블록체인 KBO 예측 플랫폼의 핵심 아키텍처를 시각화하는 고품질 다이어그램 이미지 4종의 상세 제작 명세를 정의합니다.
AI 이미지 생성 시 발생하는 **할루시네이션(임의의 가짜 글자, 찌그러진 텍스트, 꼬인 배선, 엉뚱한 장식 요소 등)을 원천 차단**하기 위해, 각 이미지별로 **정확한 레이아웃 좌표, 엄격한 텍스트 라벨 화이트리스트, 프론트엔드 디자인 토큰(HEX), 할루시네이션 방지 제약 조건(Strict Negative Constraints)**을 사전에 완벽히 확정합니다.

---

## 2. 공통 디자인 시스템 및 제약 규칙 (Strict Anti-Hallucination Rules)

### 2-1. 프론트엔드 디자인 토큰 체계
- **캔버스 배경**: Solid Flat Light Cool Gray (`#F7F9FB`)
- **주색 (구조 & 카드)**: Deep Navy (`#17355F`, 다크 셰이드 `#0F2748`)
- **액센트 (신호 & 핵심 흐름)**: Electric Lime (`#E2FA4B`, 텍스트 `#4E6300`) — 화면의 5~8% 영역에만 절제 사용
- **중립 보조 (라인 & 텍스트)**: Cool Gray Neutral (`#DCE3EB`, `#5D6B7F`)
- **상태 보조**: Forest Green (`#1B7A45`), System Error Red (`#C0332B`)
- **카드 스타일**: 둥근 모서리(`radius-md`: 16px), 단색 솔리드 면, 소프트 네이비 틴트 그림자, 미니멀 플랫 2D 벡터 스타일

### 2-2. 할루시네이션 차단 필수 규칙 (Negative Constraints)
1. **문장 및 부연 설명 일체 금지 (Zero Paragraphs)**:
   - 본문 설명은 README 텍스트에 이미 완비되어 있으므로, 이미지 안에는 어떤 형태의 설명 문장, 단락, 주석도 넣지 않는다.
2. **가짜 텍스트/외계어 차단 (No Gibberish / Pseudo-Text)**:
   - AI가 임의로 생성하는 흐릿한 라벨, 찌그러진 글자, 의미 없는 가짜 코드 텍스트 생성을 완전히 차단한다.
3. **화이트리스트 라벨만 허용**:
   - 오직 아래 명세에 정의된 1~2단어 영문 라벨만 선명하고 굵은 Sans-serif(Pretendard/Inter 스타일)로 렌더링한다.
4. **장치 프레임 배제**:
   - 노트북, 스마트폰 모크업 프레임, 브라우저 윈도우 창 테두리를 일체 넣지 않는다.

---

## 3. 이미지별 상세 제작 명세 및 프롬프트 구조

### 3-1. `system_overview.png` (루트 `README.md`)
- **종횡비**: `16:9`
- **배치 위치**: 루트 `README.md` 프로젝트 개요 바로 아래
- **목적**: 5대 핵심 계층의 순환 데이터 루프 시각화
- **정확한 레이아웃 구성**:
  ```text
  [Frontend (React)] ─────────(1. EIP-712 Sign)────────> [Backend API] ───(HTTP)─── [AI Service]
                                                              │
                                                              ▼
  [Database (PostgreSQL)] <──(5. Single Writer)── [Indexer] <──(4. Logs)── [Smart Contracts]
                                                      ▲                         ▲
                                                      └────── [Relayer] ────────┘
                                                            (3. placeBetBatch)
  ```
- **허용 텍스트 라벨 (화이트리스트)**:
  - 노드 라벨: `Frontend`, `Backend API`, `Relayer`, `Indexer`, `Smart Contracts`, `Database`, `AI Service`
  - 연결선 라벨: `1. Sign`, `2. Queue`, `3. placeBetBatch`, `4. Event Logs`, `5. Single Writer`
- **색상 적용**:
  - 모든 컴포넌트 카드: Deep Navy (`#17355F`) 바탕에 흰색 텍스트
  - `Relayer` → `Smart Contracts` 화살표: Electric Lime (`#E2FA4B`)
  - `Indexer` → `Database` 화살표: 두꺼운 Electric Lime (`#E2FA4B`) 하이라이트
  - 배경: Clean Cool Gray (`#F7F9FB`)

### 3-2. `backend_single_writer.png` (`be/README.md`)
- **종횡비**: `16:9`
- **배치 위치**: `be/README.md` 폴더 구조와 손대기 전에 알아둘 것 사이
- **목적**: ADR-0002 단일 쓰기(Single-Writer) 원칙 시각화 (체인 원장 저장은 오직 Indexer만 담당)
- **정확한 레이아웃 구성**:
  ```text
  [ Left Column: BE Core ]         [ Center: Blockchain ]         [ Right: Storage ]

  ┌───────────────────────┐
  │      Modules API      │ ───(Off-chain Data)─────────────────────────┐
  └───────────────────────┘                                             │
                                                                        ▼
  ┌───────────────────────┐       ┌─────────────────────┐       ┌────────────────┐
  │        Relayer        │ ─────>│   Smart Contracts   │       │   PostgreSQL   │
  └───────────────────────┘(Batch)└──────────┬──────────┘       │  (Single DB)   │
                                             │(Logs)            └───────▲────────┘
                                             ▼                          ║
                                  ┌─────────────────────┐               ║
                                  │       Indexer       │ ══════════════╝
                                  └─────────────────────┘ (Bold Lime: Single Writer)
  ```
- **허용 텍스트 라벨 (화이트리스트)**:
  - 노드 라벨: `Modules API`, `Relayer`, `Smart Contracts`, `Indexer`, `PostgreSQL`
  - 연결선 라벨: `Off-chain Data`, `Batch Tx`, `Chain Logs`, `Single Writer`
- **핵심 시각 포인트**: `Indexer`에서 `PostgreSQL`로 향하는 화살표만 **굵고 선명한 일렉트릭 라임(`#E2FA4B`)**으로 강조하여 "유일한 원장 쓰기 통로"임을 즉각 인지시킴.

### 3-3. `relayer_pipeline_lifecycle.png` (`be/src/relayer/README.md`)
- **종횡비**: `16:9`
- **배치 위치**: `be/src/relayer/README.md` 5단계 스케줄링 사이클 바로 위
- **목적**: 5단계 파이프라인 사이클 및 3단계 배치 상태 머신 시각화
- **정확한 레이아웃 구성**:
  - **상단 섹션 (Pipeline)**: 가로 일렬 5개 노드
    `[ 1. Expire ]` ──> `[ 2. Close ]` ──> `[ 3. Drain ]` ──> `[ 4. Recover ]` ──> `[ 5. Submit ]`
    (1~4번: Deep Navy 카드 / 5번 Submit: Electric Lime 카드)
  - **하단 섹션 (State Machine)**:
    `[ BUILDING ]` ──(On-chain Tx)──> `[ SUBMITTED ]` ──(Mined)──> `[ CONFIRMED ]`
                                             │
                                             └──(Reverted)──> `[ FAILED ]`
- **허용 텍스트 라벨 (화이트리스트)**:
  - 파이프라인: `1. Expire`, `2. Close`, `3. Drain`, `4. Recover`, `5. Submit`
  - 상태 머신: `BUILDING`, `SUBMITTED`, `CONFIRMED`, `FAILED`
- **핵심 시각 포인트**: 파이프라인 마지막의 Submit과 상태머신의 CONFIRMED에 라임 및 그린 하이라이트 부여.

### 3-4. `shared_ssot_hub.png` (`packages/shared/README.md`)
- **종횡비**: `16:9`
- **배치 위치**: `packages/shared/README.md` 들어 있는 것 바로 위
- **목적**: `@app/shared` 중심의 단일 진실 공급원(SSOT) 방사형 대칭 구조
- **정확한 레이아웃 구성**:
  ```text
                      ┌──────────────────────┐
                      │   Frontend (React)   │
                      └──────────▲───────────┘
                                 │
                                 │ (Exact Constants)
                                 ▼
                   ┌────────────────────────────┐
                   │     Core: @app/shared      │
                   │ (Statuses / Hash / EIP712) │
                   └──────────▲────────▲────────┘
                              │        │
             (Sync Enums)     │        │ (Domain Types)
                              ▼        ▼
       ┌──────────────────────┐        ┌───────────────────────┐
       │   Backend (NestJS)   │        │ Contracts (Solidity)  │
       └──────────────────────┘        └───────────────────────┘
  ```
- **허용 텍스트 라벨 (화이트리스트)**:
  - 코어 라벨: `@app/shared`
  - 코어 내부 항목 태그: `statuses`, `metadataHash`, `eip712`, `nonce`, `rejectReasons`
  - 외곽 3대 소비자: `Frontend (React)`, `Backend (NestJS)`, `Contracts (Solidity)`
- **핵심 시각 포인트**: 중앙 `@app/shared` 코어가 Electric Lime(`#E2FA4B`)으로 빛나며 3개의 Deep Navy 카드로 완벽히 균형 잡힌 동기화 화살표를 방사.

---

## 4. 검증 및 배포 절차

1. 각 이미지 생성 직후 텍스트 가독성 및 할루시네이션(가짜 글자, 오탈자, 깨짐) 육안 검증
2. `docs/assets/architecture/` 디렉터리에 최종 PNG 저장
3. 4개 README 문서에 정확한 상대 경로 마크다운 링크 삽입
4. 저장소 린트(`pnpm lint`) 및 타입체크(`pnpm typecheck`) 무결성 최종 점검
