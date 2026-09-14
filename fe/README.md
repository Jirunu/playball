# Frontend

React + TypeScript + Vite. 예측 시스템 프론트엔드.

## 실행

저장소 루트에서 실행한다. `fe` 는 pnpm 워크스페이스 멤버다.

```bash
pnpm install
cp fe/.env.example fe/.env
pnpm --filter fe dev
```

`http://localhost:5173/admin/events`

관리자 이벤트 화면 작업 가이드는
[`docs/admin-betting-events-work-guide.md`](./docs/admin-betting-events-work-guide.md)를 참고한다 (구 초안은 [`docs/api/admin-prediction-events.md`](./docs/api/admin-prediction-events.md)의 대체 안내 참조).

## 패키지 매니저

pnpm 을 쓴다. 락파일은 저장소 루트의 `pnpm-lock.yaml` 하나뿐이고, `fe/` 는 자체 락파일을 갖지 않는다.
`npm` / `yarn` 으로 설치하지 않는다.

## Jenkins CI/CD

파트별 CI/CD와 Docker Compose 운영 절차는 저장소 루트의
[`infra/CI-CD.md`](../infra/CI-CD.md)를 참고한다.

## 개발 규칙

1. 저장 시 Prettier 자동 포맷. 포맷만 바뀐 diff 는 별도 커밋으로 분리한다.
2. 브랜치 수명은 2일 이내. 슬라이스 단위로 잘라 PR 로 머지한다.
3. `components/` 에서 `fetch` 와 `ethers` 를 직접 호출하지 않는다. 반드시 `api/` 또는 `utils/` 경유.
4. 지갑 연동은 `window.ethereum` + ethers 를 직접 사용한다. wagmi / RainbowKit 는 쓰지 않는다.

## 스타일 개발 상태

디자인 시스템 토큰(색상·타이포그래피·레이아웃)이 확정되었다 ([ADR-0007](../docs/adr/0007-design-tokens.md), [`docs/conventions/design-system.md`](./docs/conventions/design-system.md), `src/index.css`).
공용 컴포넌트 규격과 애니메이션 등 아직 확정되지 않은 범위는 [스타일 소켓 계약](./docs/conventions/styling.md)을 따른다.

## 폴더

```
src/
├─ main.tsx
├─ index.css
├─ app/
│  ├─ App.tsx        공통 레이아웃 + 라우트 렌더
│  ├─ routes.tsx     /admin/events, /admin/events/new
│  ├─ types.ts       공통 API 응답 타입
│  ├─ api/           도메인을 모르는 HTTP client
│  └─ components/    공통 레이아웃 + route guard
└─ features/
   ├─ auth/           인증 및 세션
   ├─ betting-events/ 관리자/사용자 배팅 이벤트 화면
   │  ├─ components/  화면 컴포넌트
   │  ├─ api/         API 클라이언트 및 응답 검증
   │  ├─ adapters/    port + mock/http 구현
   │  └─ model/       도메인·폼 타입
   └─ wallet/         지갑 연동
```

도메인 기능은 `features/<domain>/`으로 묶고, 세부 계층은 실제 파일이 필요할 때 만든다.
