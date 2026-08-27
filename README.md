# S15P21A503

## 폴더별 도구 체계

언어가 섞인 저장소다. **폴더마다 패키지 매니저가 다르므로** 작업 전에 아래 표를 확인한다.
(`ai/` 에서 `pnpm install` 을 실행해 워크스페이스를 오염시키는 것이 가장 흔한 사고다.)

| 폴더 | 언어 | 패키지 매니저 | 기동 |
|---|---|---|---|
| `be` | TypeScript | pnpm (워크스페이스) | `pnpm dev` |
| `fe` | TypeScript | pnpm (워크스페이스) | `pnpm fe:dev` |
| `ai` | Python | uv 또는 conda | `uvicorn main:app --reload` |
| `contracts` | Solidity/TS | pnpm (워크스페이스) | `pnpm chain:node` |
| `packages/test-vectors` | TypeScript | pnpm (워크스페이스) | — (컨트랙트·백엔드 공용 픽스처) |
| `infra` | — | — | `pnpm infra:up` |

Node 는 **22.x** 로 고정한다(`.nvmrc` + `engines`). pnpm 은 `packageManager` 필드가 버전을 결정한다.

## 루트 스크립트

`cd be` 없이 저장소 루트에서 실행한다. CI 도 같은 명령을 쓴다.

| 명령 | 하는 일 |
|---|---|
| `pnpm dev` | 백엔드 개발 서버 |
| `pnpm fe:dev` | 프론트엔드 개발 서버 |
| `pnpm migrate` | Prisma 마이그레이션 |
| `pnpm generate` | Prisma Client 생성 |
| `pnpm lint` / `pnpm typecheck` | 린트 · 타입체크 |
| `pnpm test` | 테스트 |
| `pnpm depcruise` | 모듈 경계 검사 |
| `pnpm infra:up` / `pnpm infra:down` | 로컬 컨테이너 |

## 문서

| 문서 | 내용 |
|---|---|
| [백엔드 환경 세팅](./docs/SETUP.md) | 처음 클론했다면 여기부터 |
| [백엔드 아키텍처](./docs/ARCHITECTURE.md) | 구조·데이터 흐름·API 규약 |
| [ADR](./docs/adr/) | 되돌리기 어려운 결정의 근거 |
| [Git 컨벤션](./docs/git_convention.md) · [Jira 컨벤션](./docs/jira_convention.md) | 브랜치·커밋·MR·이슈 규칙 |

폴더별 문서는 각 폴더의 `README.md` 에 있다 —
[`be`](./be/README.md) · [`fe`](./fe/README.md) · [`ai`](./ai/README.md) · [`contracts`](./contracts/README.md) · [`infra`](./infra/README.md) · [`packages/test-vectors`](./packages/test-vectors/README.md)

파트별로 설계 결정 로그를 따로 두는 곳도 있다 — [`ai/decisions`](./ai/decisions/) · [`fe/docs/conventions`](./fe/docs/conventions/)
