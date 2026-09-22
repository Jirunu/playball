# S15P21A503

블록체인 기반 스포츠(KBO) 예측 플랫폼입니다.
사용자가 경기 결과를 예측해 참여하고, 참여·결과확정·정산을 스마트컨트랙트로 투명하게 처리합니다.

> **핵심 불변식**
> - **AI는 정보 제공만 담당합니다.** 경기 분석 사실 정보만 균형 있게 제공하며, 승패 예측·확률 단정·추천 표현을 절대 생성하지 않습니다.
> - **예측·정산·추첨은 100% 온체인 컨트랙트가 처리합니다.** AI나 백엔드 임의 판단으로 정산하거나 결과를 바꿀 수 없습니다.

---

![전체 시스템 아키텍처](./docs/assets/architecture/system_overview.png)

---

## 폴더별 도구 체계

언어가 섞인 모노레포 저장소입니다. **폴더마다 패키지 매니저가 다르므로** 작업 전에 아래 표를 확인하세요.
(`ai/` 에서 `pnpm install` 을 실행해 워크스페이스를 오염시키는 것이 가장 흔한 사고입니다.)

| 폴더 | 언어 | 패키지 매니저 | 기동 / 빌드 | 설명 |
|---|---|---|---|---|
| `be` | TypeScript (NestJS) | pnpm (워크스페이스) | `pnpm dev` | 백엔드 API, 체인 인덱서, 릴레이어 |
| `fe` | TypeScript (React 19) | pnpm (워크스페이스) | `pnpm fe:dev` | 프론트엔드 웹 앱 |
| `ai` | Python (FastAPI) | **uv 또는 conda** | `uvicorn main:app --reload` | 경기 정보 요약 및 AI 에이전트 |
| `contracts` | Solidity / TS (Hardhat) | pnpm (워크스페이스) | `pnpm chain:node` | 스마트컨트랙트 (토큰, 마켓) |
| `packages/shared` | TypeScript | pnpm (워크스페이스) | `pnpm build` | FE·BE·체인 공용 상수, 해시, EIP-712 |
| `packages/test-vectors` | TypeScript | pnpm (워크스페이스) | — | 컨트랙트·백엔드 공용 테스트 픽스처 |
| `infra` | Docker | — | `pnpm infra:up` | 로컬 개발용 인프라 (PostgreSQL 등) |

Node 는 **22.x** 로 고정합니다(`.nvmrc` + `engines`). pnpm 은 `packageManager` 필드가 버전을 결정합니다.

---

## 루트 스크립트

저장소 **루트**에서 실행합니다. CI 도 같은 명령을 씁니다.

| 분류 | 명령 | 하는 일 |
|---|---|---|
| **개발 서버** | `pnpm dev` | 백엔드 개발 서버 기동 |
| | `pnpm fe:dev` | 프론트엔드 개발 서버 기동 (`build` 선행) |
| | `pnpm fe:build` | 프론트엔드 프로덕션 빌드 |
| **블록체인** | `pnpm chain:node` | 로컬 Hardhat 노드 기동 (chainId 31337) |
| | `pnpm chain:deploy:local` | 도메인 컨트랙트(`PointToken`, `PredictionMarket`, `PlayerCard`) 로컬 배포 |
| | `pnpm chain:deploy:amoy` | 같은 셋을 Polygon Amoy 에 배포. **`DEPLOY_ENV` 로 dev·prod 를 가른다** ([704](https://ssafy.atlassian.net/browse/S15P21A503-704)) |
| **DB / 백엔드** | `pnpm migrate` | Prisma 마이그레이션 적용 |
| | `pnpm generate` | Prisma Client 코드 생성 |
| | `pnpm seed` | 데이터베이스 기본 시드 데이터 적재 |
| | `pnpm replay` | 체인 이벤트 기반 프로젝션 재계산. **잔액은 재구축하지 않는다** ([ADR-0011](./docs/adr/0011-replay-scope-excludes-balance.md)) |
| | `pnpm reconcile` | 잔액 대사 — DB 와 체인을 사용자별로 대조한다. **차이를 보고만 하고 고치지는 않는다** |
| **품질 / 테스트** | `pnpm lint` | 백엔드 및 공유 패키지 ESLint 검사 |
| | `pnpm typecheck` | 워크스페이스 전역 TypeScript 타입체크 |
| | `pnpm test` | 전체 단위 및 E2E 테스트 실행 |
| | `pnpm depcruise` | 백엔드 아키텍처 모듈 경계 규칙 검사 |
| **인프라 / 공용** | `pnpm build` | `@app/shared` 공용 패키지 빌드 |
| | `pnpm infra:up` | 로컬 Docker 컨테이너 기동 |
| | `pnpm infra:down` | 로컬 Docker 컨테이너 종료 |

---

## 문서 지도

| 문서 | 내용 |
|---|---|
| [설계 우선순위 (SSOT)](./docs/design_priority.md) | 프로젝트 최상위 의사결정 기준 및 불변식 정본 |
| [백엔드 환경 세팅](./docs/SETUP.md) | 로컬 개발 환경 세팅 가이드 |
| [백엔드 아키텍처](./docs/ARCHITECTURE.md) | 백엔드 레이어 구조·데이터 흐름·단일 쓰기 원칙 |
| [API 규약](./docs/api_convention.md) | API 엔드포인트 및 통일된 응답 봉투 규약 |
| [주석 표준 컨벤션](./docs/comment_convention.md) | 소스 코드 파일 헤더 및 JSDoc 작성 표준 |
| [Git 컨벤션](./docs/git_convention.md) | 브랜치 네이밍·커밋 메시지·MR 절차 |
| [Jira 컨벤션](./docs/jira_convention.md) | 에픽·스토리·작업 티켓 및 스프린트 운영 규칙 |
| [ADR (의사결정 로그)](./docs/adr/) | 되돌리기 어려운 아키텍처 결정의 근거 |

### 폴더별 상세 문서
- [`be`](./be/README.md)
- [`fe`](./fe/README.md) · [`fe/docs/conventions`](./fe/docs/conventions/)
- [`ai`](./ai/README.md) · [`ai/decisions`](./ai/decisions/)
- [`contracts`](./contracts/README.md)
- [`infra`](./infra/README.md)
- [`packages/shared`](./packages/shared/README.md)
- [`packages/test-vectors`](./packages/test-vectors/README.md)
