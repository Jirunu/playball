# Coding Conventions

## Architecture

- `src/main.tsx`는 React 애플리케이션과 `BrowserRouter`를 초기화하는 진입점으로 유지한다. 기능 로직이나 API 호출을 두지 않는다.
- `src/app/App.tsx`는 공통 레이아웃과 최상위 화면 조립을 담당한다.
- `src/app/routes.tsx`는 라우트 선언, route guard 연결 및 화면 조립만 담당한다.
- `src/app/`에는 애플리케이션 진입 조립, 라우팅, 공통 레이아웃, route guard와 범용 HTTP transport를 둔다. 특정 도메인의 조회·생성 로직을 두지 않는다.
- 독립적인 화면, 상태, API 또는 타입을 소유하는 기능은 `src/features/<domain>/`로 묶는다. 기능 폴더는 화면 역할(`admin`)이 아니라 제품 도메인(`prediction-events`)으로 이름 짓는다.
- 여러 기능이 공유하는 범용 HTTP transport만 `src/app/api/client.ts`에 둔다. 이 파일은 특정 endpoint나 도메인 규칙을 알지 못해야 한다.
- 브라우저에서 실행되면 안 되는 비밀값이나 서버 전용 로직을 프런트엔드에 두지 않는다. Vite 애플리케이션에 포함된 코드는 모두 사용자에게 전달될 수 있다고 간주한다.
- API 응답 타입, 도메인 모델, 화면 표시 모델과 폼 입력 타입은 의미가 달라질 때 분리한다.
- 공용 컴포넌트는 두 곳 이상에서 실제로 사용되거나 명확한 디자인 시스템 요소일 때만 공용 위치로 이동한다. 현재 구조에 없는 디렉터리를 사용 사례 없이 미리 만들지 않는다.

### Domain Feature Structure

도메인 feature는 필요한 계층만 만들며 다음 책임을 따른다.

```text
src/features/<domain>/
├─ components/  화면과 사용자 상호작용
├─ api/         HTTP endpoint, 요청 구성, 외부 응답 검증
├─ adapters/    port와 mock/http 구현, 구현체 선택
├─ model/       도메인 타입과 상태값
└─ index.ts     feature 외부 공개 진입점
```

- `components/`는 `fetch`를 직접 호출하지 않고 adapter의 port를 사용한다.
- `api/`는 `src/app/api/client.ts`를 통해 HTTP를 호출하고 외부 응답을 도메인 모델로 변환한다.
- `adapters/`는 데이터 원본 차이를 숨긴다. mock과 HTTP 구현은 같은 port를 구현해야 한다.
- `model/`은 특정 화면 컴포넌트에 의존하지 않는다.
- 라우트 등 feature 외부 코드는 가능한 한 feature의 `index.ts`를 통해 접근하고 내부 파일 경로에 직접 결합하지 않는다.
- 관리자와 사용자처럼 같은 도메인 안에서 용도가 다른 API는 파일과 adapter 이름에 `admin`, `public` 등 목적을 드러낸다.
- 공통 레이아웃 컴포넌트는 `<Outlet />`과 탐색 UI 조립에 집중하며 도메인 조회·폼 상태·API 호출을 소유하지 않는다.

## Naming

- React 컴포넌트와 타입: `PascalCase`
- 함수, 변수 및 일반 모듈 파일: `camelCase`
- 상수: `UPPER_SNAKE_CASE`
- custom hook: `use` 접두사
- 기능 폴더: 제품의 도메인 용어를 소문자 `kebab-case`로 사용한다.
- API 함수는 동작과 대상을 드러내는 이름을 사용한다. 예: `createPredictionEvent`.

## TypeScript

- `strict`, `noUncheckedIndexedAccess`, `noUnusedLocals`, `noUnusedParameters` 설정을 유지한다.
- `any`, 무분별한 타입 단언 및 검사 억제 주석을 피한다.
- 외부 데이터는 TypeScript 타입만으로 안전하다고 가정하지 않는다. 신뢰 경계에서 응답 형태와 오류 상태를 확인한다.
- 런타임 검증 라이브러리는 프런트엔드 설치 여부를 확인한 뒤 사용한다. 현재 설치되지 않은 Zod 등을 팀 합의 없이 추가하지 않는다.
- 상태나 props에는 가능한 한 직렬화 가능하고 예측 가능한 값을 사용한다. `bigint`, 지갑 객체 또는 외부 SDK 객체는 API·표시 모델 경계에서 문자열이나 명시적인 모델로 변환한다.
- type-only import에는 `import type`을 사용하고 설정된 `@/*` alias를 따른다.
- 환경 변수는 `import.meta.env`를 통해 읽는다. 브라우저에 공개해도 되는 값만 `VITE_` 접두사를 사용한다.

## React And Accessibility

- Vite SPA에는 Next.js의 Server Component와 `"use client"` 경계가 없다. 모든 React 컴포넌트가 브라우저 번들에 포함될 수 있음을 전제로 작성한다.
- 파생 상태를 중복 저장하거나 렌더링 중 부수 효과를 실행하지 않는다.
- effect는 외부 시스템과의 동기화에만 사용하고, 계산 가능한 값은 렌더링 중 계산한다.
- 화면 컴포넌트에서 `fetch`를 직접 호출하지 않고 해당 feature의 adapter를 경유한다. adapter의 HTTP 구현만 feature API 모듈을 호출한다.
- 비동기 작업은 컴포넌트 unmount, 요청 취소, 중복 제출 및 늦게 도착한 응답을 고려한다.
- 의미 있는 HTML 요소, 연결된 label, 키보드 조작과 명확한 focus 상태를 기본으로 제공한다.
- 색상만으로 상태를 전달하지 않으며, 아이콘 버튼에는 접근 가능한 이름을 제공한다.
- 외부 연동 화면은 적용 가능한 로딩, 빈 결과, 오류, 권한 부족, 인증 만료 상태를 처리한다.
- 관리자 route guard는 사용자 경험을 위한 1차 경계다. 실제 권한 보안은 백엔드 검증에 의존해야 한다.

## Styling

- 컬러·타이포그래피·spacing·radius·elevation·breakpoint는 확정되었고 [`design-system.md`](./design-system.md)의 토큰을 따른다. 아직 확정되지 않은 범위(공용 컴포넌트 규격·animation·아이콘)는 [`styling.md`](./styling.md)의 스타일 소켓 계약을 따른다.
- 컴포넌트의 상태와 variant는 색상이나 class 이름이 아니라 제품 의미로 모델링한다.
- 단일 화면을 위해 별도의 CSS-in-JS 또는 UI 라이브러리를 추가하지 않는다.
- 데스크톱 웹 전용이다. 긴 텍스트, 확대, 로딩 및 오류 상태에서 레이아웃을 확인한다.
- 반복이 실제로 확인되기 전에는 class 조합이나 컴포넌트를 성급하게 추상화하지 않는다.

## Package Management

- `fe`는 저장소 루트 pnpm workspace 구성원이므로 패키지 매니저는 pnpm만 사용한다.
- 프런트엔드 의존성은 저장소 루트에서 `pnpm --filter fe add <package>`로 추가한다.
- 프런트엔드 개발 의존성은 저장소 루트에서 `pnpm --filter fe add -D <package>`로 추가한다.
- 의존성을 추가하면 루트 `pnpm-lock.yaml`을 함께 갱신한다.
- `fe/` 내부에 별도 lockfile을 만들거나 npm·yarn으로 설치하지 않는다.
- 의존성 추가 전 기존 Web API와 설치된 패키지로 해결할 수 있는지, 번들 크기와 유지보수 비용이 적절한지 확인한다.

## Verification

검증 명령은 저장소 루트에서 실행한다.

```powershell
pnpm --filter fe lint
pnpm --filter fe typecheck
pnpm fe:build
```

- lint와 typecheck는 작업 중 불필요하게 반복하지 않고 변경 완료 후 각각 실행한다.
- 라우팅, Vite 설정, TypeScript 설정, 환경 변수 또는 번들 경계 변경에는 production build까지 실행한다.
- UI 변경은 관련 라우트에서 로딩, 성공, 빈 결과, 오류와 키보드 조작을 직접 확인한다.
- 현재 프런트엔드에는 테스트 스크립트와 `check:agent` 명령이 없다. 존재하지 않는 검증을 실행했다고 보고하지 않으며, 테스트 도구는 팀 합의 없이 추가하지 않는다.
