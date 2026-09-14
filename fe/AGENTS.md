# AGENTS.md

## Project Overview

- 프로젝트: S15P21A503 예측 시스템 프런트엔드
- 목적: 예측 이벤트를 조회·관리하고 백엔드 및 지갑과 상호작용하는 웹 UI 제공
- 기술: Vite 8, React 19, React Router 8, TypeScript 6, Tailwind CSS 4
- 패키지 매니저: 저장소 루트 pnpm workspace의 pnpm 10.34.5
- 런타임: Node.js 22.x

제품 목표와 실행 방법은 저장소 루트 `README.md`와 이 폴더의 `README.md`를 기준으로 한다. 설치되지 않은 도구를 사용할 수 있다고 가정하지 않으며 실제 의존성과 명령은 `fe/package.json`과 루트 `package.json`을 기준으로 확인한다.

## Core Rules

- 기존 Vite, React, TypeScript, pnpm 구성과 `fe/src/app/` 중심의 디렉터리 방향을 보존한다.
- 변경은 사용자가 요청한 동작과 필요한 검증으로 한정한다.
- 기존 도구로 해결할 수 있으면 새 프레임워크, 패키지 매니저, 상태 관리 도구 또는 UI 라이브러리를 추가하지 않는다.
- 새 의존성은 설치 전에 사용자 승인을 받는다. 목적, 기존 도구로 가능한 대안, 번들 크기와 유지보수 영향, 되돌리는 비용을 함께 제시하고 답을 기다린다. 승인 없이 `pnpm add`를 실행하지 않는다.
- 새로 도입하는 라이브러리나 개념은 무엇을 왜 쓰는지 먼저 설명한다. 코드가 먼저 나오고 설명이 나중에 오면 선택의 근거가 남지 않는다.
- `fe`는 루트 pnpm workspace 구성원이다. `fe/` 안에 별도 lockfile을 만들거나 npm·yarn으로 설치하지 않는다.
- 사용자 작업과 무관한 기존 변경을 되돌리거나 덮어쓰지 않는다.
- `temp_`, `_new`, `_old`, `_backup`, `_fix`, `*.bak` 형태의 임시 파일을 남기지 않는다.
- `fe/dist/`, `fe/node_modules/` 등 생성물과 설치 결과를 직접 편집하지 않는다.
- 비밀값을 코드, 브라우저 번들, 로그 또는 오류 메시지에 노출하지 않는다. 브라우저에 공개 가능한 환경 변수만 `VITE_` 접두사를 사용한다.
- 문서와 실제 설정이 다르면 코드와 설정을 먼저 확인하고 차이 및 문서 갱신 필요성을 보고한다.

## Source Of Truth And Analysis Order

분석, 설명, 온보딩 또는 구조 변경 전에 작업과 관련된 자료를 다음 순서로 확인한다.

1. 루트 `README.md` — 저장소 공통 도구 체계와 실행 명령
2. `fe/AGENTS.md` — 프런트엔드 Agent 작업 계약
3. `fe/README.md` — 프런트엔드 실행 및 개발 규칙
4. `fe/package.json` — 실제 의존성 및 명령
5. `fe/vite.config.ts`, `fe/tsconfig*.json` — 빌드, alias 및 TypeScript 설정
6. `fe/docs/conventions/coding.md` — 상세 아키텍처, 명명, TypeScript, React 및 검증 규칙
7. `fe/docs/conventions/design-system.md` — 확정된 컬러·타이포그래피·레이아웃 토큰과 사용 규칙
8. `fe/docs/conventions/styling.md` — 아직 확정되지 않은 범위(공용 컴포넌트 규격·animation·아이콘)의 작업 계약
9. 변경 대상과 인접한 `fe/src/` 코드
10. 백엔드 계약이 관련된 경우 해당 API 타입·응답 형식과 `fe/.env.example`

존재하지 않는 문서나 디렉터리를 있다고 가정하지 않는다. 새로운 규칙 문서를 도입하기 전에는 현재 코드와 README에 반영하는 것으로 충분한지 먼저 판단한다.

## Architecture Invariants

상세 규칙은 `fe/docs/conventions/coding.md`를 따른다. 다음 경계는 항상 유지한다.

- `fe/src/main.tsx`는 React와 브라우저 라우터의 진입점으로 유지하고 기능 로직을 두지 않는다.
- `fe/src/app/App.tsx`는 공통 레이아웃과 라우트 조립을 담당한다.
- 라우트 선언과 접근 제어 조립은 `fe/src/app/routes.tsx` 및 인접한 route guard에 둔다.
- 화면 컴포넌트에서 `fetch`를 직접 호출하지 않는다. 도메인별 요청은 `fe/src/app/api/`의 API 함수를 경유한다.
- `fe/src/app/api/client.ts`는 도메인을 모르는 공용 HTTP 계층으로 유지한다. 도메인 endpoint, 업무 규칙 또는 화면 문구를 불필요하게 넣지 않는다.
- API 응답 타입, 화면 표시 타입, 폼 입력 타입은 의미가 달라질 때 분리한다. 서버 응답을 무조건 신뢰하지 말고 API 경계에서 오류 응답과 예기치 않은 응답을 처리한다.
- 컴포넌트는 렌더링과 사용자 상호작용에 집중한다. 재사용 가능한 상태 로직이 실제로 생기면 `hooks/`, 순수 변환 로직이 생기면 `utils/`를 만들며 빈 선행 디렉터리는 만들지 않는다.
- 공용 컴포넌트는 실제 두 곳 이상에서 사용되거나 명확한 디자인 시스템 요소일 때 분리한다.
- 비동기 화면은 적용 가능한 로딩, 빈 결과, 권한 부족, 인증 만료, 네트워크 오류와 재시도 상태를 처리한다.
- 관리자 화면은 UI 숨김만으로 권한이 보장된다고 가정하지 않는다. route guard와 백엔드 권한 검사를 함께 전제로 한다.
- 지갑 연동이 필요하면 프로젝트 규칙대로 `window.ethereum`과 ethers를 직접 사용한다. 팀 합의 없이 wagmi 또는 RainbowKit을 도입하지 않는다.
- 절대 경로 import는 설정된 `@/*` alias를 사용하고, 기존 파일의 export 및 import 스타일을 따른다.
- TypeScript의 strict 설정과 `noUncheckedIndexedAccess`, 미사용 변수·매개변수 검사를 우회하지 않는다. `any`, 무분별한 type assertion, 검사 억제 주석은 마지막 수단으로만 사용하고 이유를 남긴다.
- 접근 가능한 시맨틱 HTML, 키보드 조작, 명확한 label과 focus 상태를 유지한다. 색상만으로 상태를 전달하지 않는다.

## Styling And Assets

- 컬러, 타이포그래피, spacing, radius, elevation, breakpoint는 **확정되었다.** `fe/docs/conventions/design-system.md`의 토큰과 사용 규칙을 따르고, 그 문서에 없는 색·크기·간격 값을 새로 만들지 않는다.
- 토큰의 구현은 `fe/src/index.css`의 `@theme` 블록이다. 값을 화면에 하드코딩하지 않고 유틸리티로 쓴다. 값을 바꿀 일이 생기면 `design-system.md`를 먼저 고치고 옮긴다.
- Tailwind CSS 4는 확정된 기술 선택이다. **공용 컴포넌트 variant API, animation, 아이콘 세트는 아직 확정되지 않았다** — 이 범위는 `fe/docs/conventions/styling.md`의 스타일 소켓 계약을 따른다.
- 라이트 모드 전용이며 다크 모드는 만들지 않는 것으로 확정되었다. `index.css`가 `color-scheme: light`를 선언한다.
- 기능 구현에는 의미 구조, 접근성, 상태 표현 및 사용에 필요한 최소 레이아웃을 포함한다. 확정되지 않은 범위의 시각 규칙은 스타일 소켓 내부에 격리한다.
- 화면의 업무 로직이 Tailwind class 문자열, 색상명 또는 임시 시각 토큰에 의존하지 않게 한다. 시각 variant가 필요하면 `tone`, `size`, `state`처럼 의미 기반의 제한된 props로 경계를 만든다.
- `className` 전달은 외부 스타일 확장이 실제로 필요한 leaf UI 또는 레이아웃 소켓에만 허용한다. 모든 컴포넌트에 관성적으로 추가하거나 내부 구조를 외부 selector 계약으로 노출하지 않는다.
- 국소 스타일 변경을 위해 새 스타일링 라이브러리를 추가하지 않는다.
- 확정되지 않은 값을 `src/index.css` 전역 token이나 Tailwind theme으로 등록하지 않는다. 결정이 `design-system.md`에 기록되고 둘 이상의 사용처가 확인된 뒤 공용화한다.
- 정적 파일은 `fe/public/`에 두고 코드에서 안정적인 공개 경로로 참조한다.
- **데스크톱 웹 전용이다.** 컨테이너가 1200px로 고정되어 breakpoint별 레이아웃 변화가 없으므로 `sm:` `md:` `lg:` 접두사를 새로 쓸 이유가 없다. 긴 텍스트, 확대, 로딩 및 오류 상태에서 레이아웃이 깨지지 않는지 확인한다.

## Commands

명령은 별도 지시가 없으면 저장소 루트에서 실행한다.

```powershell
pnpm fe:dev
pnpm fe:build
pnpm --filter fe lint
pnpm --filter fe typecheck
pnpm --filter fe format
```

- `pnpm fe:build`는 TypeScript build와 Vite production build를 함께 수행한다.
- `pnpm --filter fe lint`는 oxlint 검사다.
- `pnpm --filter fe format`은 파일을 수정하므로 전체 저장소에 습관적으로 실행하지 말고 변경 대상에 필요한 경우에만 사용한 뒤 diff를 확인한다.
- 현재 프런트엔드 전용 테스트 스크립트는 없다. 팀 합의 없이 테스트 프레임워크를 임의로 추가하지 않는다.
- 개발 서버는 5173 포트를 고정 사용한다. 포트 충돌 시 임의 포트로 바꾸기보다 충돌 원인을 해결해 백엔드 CORS 설정과의 불일치를 피한다.

## Git Rules

- 사용자가 요청하지 않은 브랜치 생성, 커밋, push 또는 PR 생성은 하지 않는다.
- 커밋 전 `git status`와 staged diff를 확인한다.
- 포맷만 바뀐 diff는 기능 변경과 섞지 않는다.
- `fe/package.json`이 바뀐 변경은 MR 본문에 무엇을 왜 추가했는지 적는다. 의존성은 팀 전체가 함께 짊어지므로 리뷰어가 코드보다 먼저 보게 한다.
- `fe/dist/`, `fe/node_modules/`, `.env`, 비밀값, 임시 파일 또는 별도 lockfile이 staged되지 않았는지 확인한다.
- 저장소의 브랜치·커밋·PR 규칙이 별도로 추가되면 해당 문서를 우선한다. 존재하지 않는 Jira 키나 브랜치 규칙을 추정하지 않는다.

## Completion Criteria

- 요청한 사용자 동작이 구현되었고 범위 밖 동작을 바꾸지 않았다.
- 변경 범위에 맞게 `pnpm --filter fe lint`, `pnpm --filter fe typecheck`, 필요 시 `pnpm fe:build`가 통과했다.
- 라우팅, API 및 권한 관련 변경은 직접 진입과 실패 응답을 포함해 확인했다.
- 적용 가능한 로딩, 오류, 빈 상태, 반응형 레이아웃 및 접근성을 확인했다.
- 브라우저에 노출되면 안 되는 값과 불필요한 디버그 출력이 남아 있지 않다.
- 생성물, 임시 파일, 불필요한 추상화 또는 새 의존성이 남아 있지 않다.
- 완료 보고에 변경 내용, 검증 결과, 남은 위험과 실행하지 못한 검증을 포함한다.
