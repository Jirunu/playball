# be

NestJS 백엔드. 체인 이벤트를 읽어 DB에 쌓고, 오프체인 사용자 베팅을 취합해 체인에 대리 전송하며, 그 결과를 API로 내보냅니다.

## 처음이라면

| 무엇을 알고 싶은가 | 어디를 보나 |
|---|---|
| 개발 환경을 세팅하고 싶다 | [docs/SETUP.md](../docs/SETUP.md) |
| 구조와 데이터 흐름을 이해하고 싶다 | [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md) |
| API 응답 형식을 알고 싶다 | [docs/api_convention.md](../docs/api_convention.md) 및 [docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md) 의 "API 규약" |
| 코드 주석 작성 표준을 알고 싶다 | [docs/comment_convention.md](../docs/comment_convention.md) |
| 왜 이렇게 만들었는지 알고 싶다 | [docs/adr/](../docs/adr/) |

## 명령어

저장소 **루트**에서 실행합니다. CI도 같은 명령을 씁니다.

```powershell
pnpm dev               # 백엔드 개발 서버 (watch)
pnpm test              # 백엔드 단위 + e2e/통합 테스트
pnpm lint              # ESLint 검사
pnpm typecheck         # tsc --noEmit
pnpm depcruise         # 모듈 경계 검사
pnpm migrate           # Prisma 마이그레이션 적용
pnpm generate          # Prisma Client 생성
pnpm seed              # 시드 데이터 적재
pnpm replay            # 프로젝션 재계산
```

`pnpm dev` 로 서버를 띄우면 **API 문서가 <http://localhost:3000/api/v1/docs> 에서 열립니다.**
엔드포인트 목록과 요청·응답 모양이 코드에서 자동 생성되고, "Try it out" 으로 바로 호출해 볼 수 있습니다.
문서를 손으로 쓰지 않는 대신 **컨트롤러에 데코레이터를 답니다** — 예시는 `common/health/health.controller.ts`,
봉투 데코레이터는 `common/swagger/envelope.ts` 에 있습니다.

## 폴더 구조

```
src/
├── clients/     외부 경계 — 포트와 어댑터 (chain, admin-tx, relayer-tx, ai, kbo, gpu, pinata)
├── indexer/     체인 이벤트를 DB에 쓰는 유일한 곳 (원장 + 프로젝션)
├── relayer/     오프체인 서명 베팅 배치 취합 및 대리 전송
├── modules/     기능 슬라이스 (auth, betting-events, bets, claims, users, …)
├── balance/     잔액 원장 함수 (ledger.ts) — 잔액을 바꾸는 유일한 통로
├── reorg/       리오그 감지와 되돌림
├── reconcile/   잔액 대사 CLI (`pnpm reconcile`) — 차이를 보고만 한다
└── common/      응답 봉투 · 예외 필터 · env 검증 · Prisma · Swagger
```

**README 가 있는 것은 위의 다섯입니다** — `clients` · `indexer` · `relayer` · `modules` · `common`.
`balance` · `reorg` · `reconcile` 은 파일이 적어 소스 주석이 그 역할을 합니다.
새 코드를 넣기 전에 해당 폴더의 README를 먼저 보세요:
- [`src/clients/`](./src/clients/README.md)
- [`src/indexer/`](./src/indexer/README.md)
- [`src/relayer/`](./src/relayer/README.md)
- [`src/modules/`](./src/modules/README.md)
- [`src/common/`](./src/common/README.md)

![단일 쓰기 패턴 (Single-Writer Pattern)](../docs/assets/architecture/backend_single_writer.png)

## 손대기 전에 알아둘 것

- **`indexer/` 밖에서 온체인 유래 데이터를 DB에 쓰면 안 됩니다.** `pnpm depcruise` 가 CI에서 막습니다.
- **오프체인 사용자 베팅 배치는 `relayer/` 가 전송합니다.** 사용자의 가스비 대납 및 배치 최적화를 담당합니다.
- **모듈끼리 직접 import 하지 않습니다.** `no-cross-module-import` 규칙에 따라 필요하면 ID로 참조합니다.
- **새 라이브러리·추상화를 추가하면 [ADR](../docs/adr/)을 남깁니다.** "나중에 필요할 것 같아서" 는 도입 사유가 아닙니다.
- **`src/generated/` 는 생성물입니다.** 커밋되지 않고, lint 대상도 아닙니다.

자세한 근거는 [ARCHITECTURE.md](../docs/ARCHITECTURE.md) 의 "아키텍처 규칙" 절에 있습니다.
