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

## 패키지 매니저

pnpm 을 쓴다. 락파일은 저장소 루트의 `pnpm-lock.yaml` 하나뿐이고, `fe/` 는 자체 락파일을 갖지 않는다.
`npm` / `yarn` 으로 설치하지 않는다.

## 개발 규칙

1. 저장 시 Prettier 자동 포맷. 포맷만 바뀐 diff 는 별도 커밋으로 분리한다.
2. 브랜치 수명은 2일 이내. 슬라이스 단위로 잘라 PR 로 머지한다.
3. `components/` 에서 `fetch` 와 `ethers` 를 직접 호출하지 않는다. 반드시 `api/` 또는 `utils/` 경유.
4. 지갑 연동은 `window.ethereum` + ethers 를 직접 사용한다. wagmi / RainbowKit 는 쓰지 않는다.

## 폴더

```
src/
├─ main.tsx
├─ index.css
└─ app/
   ├─ App.tsx        공통 레이아웃 + 라우트 렌더
   ├─ routes.tsx     /admin/events
   ├─ types.ts       API 타입 + 화면 타입 + 폼 타입
   ├─ api/           client.ts(도메인 무관) + 도메인별 API
   └─ components/    화면
```

`utils/`, `hooks/`, `config/` 는 실제로 파일이 들어가는 시점에 만든다.
