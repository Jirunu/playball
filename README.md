# S15P21A503

## 폴더별 도구 체계

언어가 섞인 저장소다. **폴더마다 패키지 매니저가 다르므로** 작업 전에 아래 표를 확인한다.
(`ai/` 에서 `pnpm install` 을 실행해 워크스페이스를 오염시키는 것이 가장 흔한 사고다.)

| 폴더 | 언어 | 패키지 매니저 | 기동 |
|---|---|---|---|
| `be` | TypeScript | pnpm (워크스페이스) | `pnpm dev` |
| `fe` | TypeScript | pnpm (워크스페이스) | `pnpm fe:dev` |
| `ai` | Python | uv 또는 conda | `uvicorn main:app --reload` |
| `contracts` | Solidity/TS | pnpm | `pnpm hardhat node` (3주차 합류) |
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

## 환경 세팅

[백엔드 환경 세팅 가이드](./docs/SETUP.md)

## 설계 근거

되돌리기 어려운 결정은 [ADR](./docs/adr/) 에 기록한다.
