# be

NestJS 백엔드. 체인 이벤트를 읽어 DB에 쌓고, 그 결과를 API로 내보냅니다.

## 처음이라면

| 무엇을 알고 싶은가 | 어디를 보나 |
|---|---|
| 개발 환경을 세팅하고 싶다 | [docs/SETUP.md](../docs/SETUP.md) |
| 구조와 데이터 흐름을 이해하고 싶다 | [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md) |
| API 응답 형식을 알고 싶다 | [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md) 의 "API 규약" |
| 왜 이렇게 만들었는지 알고 싶다 | [docs/adr/](../docs/adr/) |

## 명령어

저장소 **루트**에서 실행합니다. CI도 같은 명령을 씁니다.

```powershell
pnpm dev               # 개발 서버 (watch)
pnpm test              # 단위 + e2e/통합
pnpm lint              # ESLint
pnpm typecheck         # tsc --noEmit
pnpm depcruise         # 모듈 경계 검사
pnpm migrate           # Prisma 마이그레이션
pnpm generate          # Prisma Client 생성
pnpm replay            # 프로젝션 재계산
```

`pnpm dev` 로 서버를 띄우면 **API 문서가 <http://localhost:3000/api/v1/docs> 에서 열립니다.**
엔드포인트 목록과 요청·응답 모양이 코드에서 자동 생성되고, "Try it out" 으로 바로 호출해 볼 수 있습니다.
문서를 손으로 쓰지 않는 대신 **컨트롤러에 데코레이터를 답니다** — 예시는 `common/health/health.controller.ts`,
봉투 데코레이터는 `common/swagger/envelope.ts` 에 있습니다.

## 폴더

```
src/
├── clients/     외부 경계 — 포트와 어댑터
├── indexer/     체인 이벤트를 DB에 쓰는 유일한 곳
├── modules/     기능 슬라이스 (프로젝션 읽기 전용)
└── common/      응답 봉투 · 예외 필터 · env 검증 · Prisma
```

각 폴더에 `README.md` 가 있고, **그 폴더의 규칙**이 적혀 있습니다.
새 코드를 넣기 전에 해당 폴더의 README를 먼저 보세요.

## 손대기 전에 알아둘 것

- **`indexer/` 밖에서 온체인 유래 데이터를 쓰면 안 됩니다.** `pnpm depcruise` 가 CI에서 막습니다.
- **모듈끼리 직접 import 하지 않습니다.** 필요하면 ID로 참조합니다.
- **새 라이브러리·추상화를 추가하면 [ADR](../docs/adr/)을 남깁니다.** "나중에 필요할 것 같아서" 는 도입 사유가 아닙니다.
- **`src/generated/` 는 생성물입니다.** 커밋되지 않고, lint 대상도 아닙니다.

자세한 근거는 [ARCHITECTURE.md](../docs/ARCHITECTURE.md) 의 "아키텍처 규칙" 절에 있습니다.
