# CLAUDE.md

Claude Code가 이 저장소에서 작업할 때 따르는 규칙이다. 저장소 전체에 적용된다.

## 0. 작업 시작 전 — 필수 절차

**모든 작업은 Jira 티켓에서 시작하고, 브랜치·커밋·MR로 끝난다.** 아래 세 skill은 해당 상황이 오면 반드시 로드해서 그 규칙대로 처리한다. 요약본을 기억에 의존해 재현하지 말고 skill을 실제로 연다.

| 상황 | 로드할 skill | 원본 문서 |
|---|---|---|
| **티켓 하나를 착수할 때 (전체 절차)** | `claude-work-rule` | — (계획서 · 결과 문서 규칙) |
| 브랜치 생성 · 커밋 · MR · 머지 | `git-convention` | [`docs/git_convention.md`](./docs/git_convention.md) |
| 티켓 생성 · 상태 변경 · 백로그 · 스프린트 · 릴리스 | `jira-convention` | [`docs/jira_convention.md`](./docs/jira_convention.md) |

작업 흐름 요약 (상세는 각 skill):

1. Jira 티켓을 만들거나 기존 티켓을 확인한다 → 상태를 `진행 중`으로 바꾼다
2. `<type>/<JIRA-KEY>-<short-description>` 브랜치를 `develop`에서 딴다
3. [`docs/plan/<파트>/`](./docs/plan/)에 계획서를 쓴다 → **사용자 확인을 받고 나서** 코드 작업을 시작한다
4. 구현한다 (커밋 메시지 `<type>: [<JIRA-KEY>] <내용>`)
5. MR 직전 `pnpm lint`, `pnpm typecheck`를 **각각 한 번만** 실행한다
6. [`docs/result/<파트>/`](./docs/result/)에 결과 문서를 쓴다
7. **커밋 계획(메시지 + `git add` 목록)을 제시하고 허락을 받은 뒤** 커밋한다
8. MR 생성 → 머지·완료 후 티켓을 `완료`로 바꾼다
   (컨벤션 문서는 `IN REVIEW`를 언급하지만 현재 워크플로에 그 상태가 없다 — `해야 할 일` / `진행 중` / `완료`뿐)

> Jira 티켓 상태는 **일이 끝난 그 자리에서 바로** 바꾼다. 몰아서 처리하면 번다운 차트에 절벽이 생긴다.

## 1. 프로젝트 개요

블록체인 기반 스포츠(KBO) 예측 플랫폼. 사용자가 경기 결과를 예측해 참여하고, 참여·결과확정·정산을 스마트컨트랙트로 투명하게 처리한다. AI는 **정보 제공만** 담당하고 예측·정산·추첨에 관여하지 않는다.

6인 팀 프로젝트이며 파트(FE / BE / AI / 블록체인 / 인프라)별로 담당자가 나뉜다.

## 2. 작업 원칙

**추측하지 않는다. 헷갈리는 것을 감추지 않는다. 트레이드오프를 드러낸다.**

> 이 원칙들은 속도보다 신중함 쪽으로 기울어 있다. 오탈자 수정처럼 사소한 일에는 판단해서 적용한다.

### 2-1. 코딩 전에 생각한다

- 가정을 명시한다. 확신이 없으면 묻는다.
- 해석이 둘 이상이면 하나를 조용히 고르지 말고 둘 다 제시한다.
- 더 단순한 방법이 있으면 말한다. 근거가 있으면 반대 의견을 낸다.
- 불분명하면 멈춘다. **무엇이** 헷갈리는지 이름 붙여서 묻는다.

### 2-2. 단순함이 먼저다

**문제를 푸는 최소한의 코드. 예상에 근거한 것은 넣지 않는다.**

- 요청받지 않은 기능을 넣지 않는다.
- 한 번 쓰는 코드에 추상화를 만들지 않는다.
- 요청받지 않은 "유연성"·설정 옵션을 만들지 않는다.
- 일어날 수 없는 상황에 예외 처리를 넣지 않는다.
- 200줄을 썼는데 50줄로 되겠으면 다시 쓴다.

자문한다: **"시니어 개발자가 보면 과하다고 할까?"** 그렇다면 줄인다.

### 2-3. 최소 변경

**필요한 곳만 건드린다. 내가 만든 것만 치운다.**

- 인접한 코드·주석·포맷을 "개선"하지 않는다.
- 망가지지 않은 것을 리팩터링하지 않는다.
- 내 취향과 다르더라도 주변 코드 스타일에 맞춘다.
- 관련 없는 dead code를 발견하면 **보고만 하고 지우지 않는다.**
- 내 변경 때문에 쓰이지 않게 된 import·변수·함수는 지운다. 원래부터 죽어 있던 코드는 요청받았을 때만 지운다.

기준: **바뀐 모든 줄이 사용자의 요청과 직접 연결되는가.**
(범위·의존성·임시 파일에 관한 강제 규칙은 3번에 있다.)

### 2-4. 목표를 검증 가능하게 만든다

작업을 검증 가능한 목표로 바꾼다.

- "검증 추가" → "잘못된 입력에 대한 테스트를 쓰고, 통과시킨다"
- "버그 수정" → "버그를 재현하는 테스트를 쓰고, 통과시킨다"
- "X 리팩터링" → "리팩터링 전후로 같은 테스트가 통과하는지 확인한다"

여러 단계짜리 작업은 착수 전에 짧은 계획을 적는다.

```text
1. [단계] → 검증: [확인 방법]
2. [단계] → 검증: [확인 방법]
```

성공 기준이 뚜렷하면 혼자 반복해서 진행할 수 있다. "되게 해줘" 수준이면 계속 되물어야 한다.
티켓 단위 작업에서 계획서·결과 문서를 남기는 절차는 `claude-work-rule` skill에 있다.

## 3. 절대 규칙

- **폴더마다 패키지 매니저가 다르다.** `ai/`에서 `pnpm install`을 실행해 워크스페이스를 오염시키는 것이 이 저장소에서 가장 흔한 사고다. 아래 4번 표를 작업 전에 확인한다.
- **다른 파트의 영역을 요청 없이 건드리지 않는다.** 변경은 사용자가 요청한 범위로 한정한다.
- **하위 폴더에 별도 lockfile을 만들지 않는다.** `be` / `fe` / `contracts` / `packages/*`는 루트 pnpm workspace 구성원이다. npm·yarn으로 설치하지 않는다.
- **Node는 22.x 고정**(`.nvmrc` + `engines`), pnpm 버전은 루트 `package.json`의 `packageManager` 필드가 결정한다.
- **요청받지 않은 브랜치 생성·커밋·push·MR 생성을 하지 않는다.** 커밋 전 `git status`와 staged diff를 확인한다.
- **비밀값을 코드·번들·로그·오류 메시지에 노출하지 않는다.** `.env`가 staged되지 않았는지 확인한다.
- **임시 파일을 남기지 않는다.** `temp_`, `_new`, `_old`, `_backup`, `_fix`, `*.bak` 형태.
- **생성물을 직접 편집하지 않는다.** `dist/`, `node_modules/`, `contracts/artifacts/`, `contracts/typechain-types/`.
- **기존 도구로 해결되면 새 의존성을 추가하지 않는다.** 추가 전 목적·대안·유지보수 영향을 먼저 확인한다.
- **문서와 실제 설정이 다르면 코드와 설정을 먼저 믿고**, 차이와 문서 갱신 필요성을 보고한다.

## 4. 폴더별 도구 체계

| 폴더 | 언어 | 패키지 매니저 | 기동 |
|---|---|---|---|
| `be` | TypeScript (NestJS + Prisma) | pnpm (워크스페이스) | `pnpm dev` |
| `fe` | TypeScript (Vite + React 19) | pnpm (워크스페이스) | `pnpm fe:dev` |
| `ai` | Python (FastAPI) | **uv 또는 conda** | `uvicorn main:app --reload` |
| `contracts` | Solidity / TS (Hardhat) | pnpm (워크스페이스) | `pnpm chain:node` |
| `packages/test-vectors` | TypeScript | pnpm (워크스페이스) | — (컨트랙트·백엔드 공용 픽스처) |
| `infra` | — | — | `pnpm infra:up` |

## 5. 루트 스크립트

`cd be` 없이 저장소 루트에서 실행한다. CI도 같은 명령을 쓴다.

| 명령 | 하는 일 |
|---|---|
| `pnpm dev` / `pnpm fe:dev` | 백엔드 / 프론트엔드 개발 서버 |
| `pnpm migrate` / `pnpm generate` | Prisma 마이그레이션 / Client 생성 |
| `pnpm lint` / `pnpm typecheck` | 린트 · 타입체크 |
| `pnpm test` | 백엔드 단위 + e2e 테스트 |
| `pnpm depcruise` | 모듈 경계 검사 |
| `pnpm chain:node` / `pnpm chain:deploy:local` | 로컬 체인 / 도메인 컨트랙트 배포 |
| `pnpm infra:up` / `pnpm infra:down` | 로컬 컨테이너 |

- 린트·타입체크는 **MR 작성 직전에 한 번**만 실행한다. 작업 중 반복 실행하지 않는다.
- `pnpm --filter fe format`은 파일을 수정하므로 변경 대상에 필요할 때만 쓰고 diff를 확인한다.

## 6. 문서 지도 — 작업 전 확인 순서

작업 대상 폴더가 정해지면 **그 폴더의 문서를 루트 문서보다 우선**한다. 존재하지 않는 문서를 있다고 가정하지 않는다.

| 범위 | 문서 |
|---|---|
| 저장소 공통 | [`README.md`](./README.md) · [`docs/design_priority.md`](./docs/design_priority.md) (정본 SSOT) |
| 컨벤션 | [`docs/git_convention.md`](./docs/git_convention.md) · [`docs/jira_convention.md`](./docs/jira_convention.md) · [`docs/api_convention.md`](./docs/api_convention.md) · [`docs/comment_convention.md`](./docs/comment_convention.md) |
| 백엔드 | [`docs/SETUP.md`](./docs/SETUP.md) · [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) · [`be/README.md`](./be/README.md) |
| 프론트엔드 | [`fe/AGENTS.md`](./fe/AGENTS.md) ← **FE 작업 시 필독** · [`fe/docs/conventions/`](./fe/docs/conventions/) |
| AI | [`ai/CLAUDE.md`](./ai/CLAUDE.md) ← **AI 작업 시 필독** · [`ai/decisions/`](./ai/decisions/) |
| 블록체인 | [`contracts/README.md`](./contracts/README.md) |
| 인프라 | [`infra/README.md`](./infra/README.md) |
| 되돌리기 어려운 결정 | [`docs/adr/`](./docs/adr/) |
| 작업 계획 · 결과 | [`docs/plan/`](./docs/plan/) · [`docs/result/`](./docs/result/) |

## 7. 파트별 핵심 불변식

전체 규칙은 6번의 파트 문서에 있다. 여기 있는 것은 **위반하면 즉시 문제가 되는 것들**이다.

**FE** — 상세: `fe/AGENTS.md`
- 화면 컴포넌트에서 `fetch`를 직접 호출하지 않는다. `fe/src/app/api/`를 경유한다.
- `fe/src/app/api/client.ts`는 도메인을 모르는 공용 HTTP 계층으로 유지한다.
- 지갑 연동은 `window.ethereum` + ethers를 직접 쓴다. 팀 합의 없이 wagmi·RainbowKit을 도입하지 않는다.
- TypeScript strict, `noUncheckedIndexedAccess`를 우회하지 않는다. `any`·검사 억제 주석은 마지막 수단이고 이유를 남긴다.
- 개발 서버는 5173 포트 고정. 충돌 시 포트를 바꾸지 말고 원인을 해결한다 (백엔드 CORS와 불일치 방지).

**AI** — 상세: `ai/CLAUDE.md`
- **승패 예측·확률 단정·추천 표현을 절대 생성하지 않는다.** 사실 정보만 제공한다.
- 양 팀에 동일한 카테고리로 균형 있게 정보를 제공한다 (선별 편향 금지).
- 근거 자료 범위 밖의 내용을 서술하지 않는다. 근거가 빈약하면 폴백으로 축소한다.
- AI는 예측 참여·결과 확정·정산·추첨에 관여하지 않는다. 그건 전부 온체인 컨트랙트다.

**BE / 컨트랙트**
- 모듈 경계 변경 시 `pnpm depcruise`로 확인한다.
- 스키마를 바꾸면 `pnpm migrate` → `pnpm generate` 순서를 지킨다.
- 컨트랙트·백엔드 공용 픽스처는 `packages/test-vectors`에 둔다. 양쪽에 복제하지 않는다.

## 8. 완료 기준

작업을 끝냈다고 보고하기 전에 확인한다.

- 요청한 동작이 구현되었고 범위 밖 동작을 바꾸지 않았다
- 변경 범위에 맞는 `pnpm lint` · `pnpm typecheck` (필요 시 `pnpm test`, `pnpm fe:build`)가 통과했다
- 생성물·임시 파일·불필요한 새 의존성이 남아 있지 않다
- 비밀값과 디버그 출력이 남아 있지 않다
- Jira 티켓 상태가 실제 진행 상황과 일치한다
- 보고에 **변경 내용 · 검증 결과 · 남은 위험 · 실행하지 못한 검증**을 포함한다
