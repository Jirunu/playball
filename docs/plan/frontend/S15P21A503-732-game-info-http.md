# [S15P21A503-732] AI 경기 정보 어댑터 빌드 인자를 http 로 전환 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-732](https://ssafy.atlassian.net/browse/S15P21A503-732) |
| **브랜치** | `chore/S15P21A503-732-game-info-http` (`develop` `557f4357` 기준) |
| **담당** | 이현우 |
| **레이블** | `FE` · Medium |

**완료 기준** (티켓 원문)

1. 세 파일의 `VITE_GAME_INFO_ADAPTER` 가 모두 `http` 다
2. 그 밖의 값과 파일은 바뀌지 않는다
3. 빌드가 통과하고 번들에 앱 코드가 살아 있다

---

## 1. 무엇을 바꾸는가

`VITE_GAME_INFO_ADAPTER` 를 `mock` → `http` 로 올린다. 이 키는 **세 곳에 중복으로** 있고
셋이 어긋나면 배포 번들이 조용히 잘못된 값으로 구워진다 (S15P21A503-508 · -523).

| 파일 | 줄 |
|---|---|
| `infra/compose/fe.build.args` | 47 |
| `fe/Dockerfile` | 44 (`ARG` 기본값) |
| `fe/.env.example` | 27 |

세 파일 모두 값 위의 주석이 *"아직 mock 으로 둔다"* 를 근거로 달려 있다. 값이 바뀌면 그
주석이 거짓이 되므로 함께 고친다. **값과 그 주변 주석 외에는 건드리지 않는다.**

## 2. 왜 지금 켤 수 있는가

어댑터가 고르는 네 경로가 **전부 BE 에 있다.**

| FE 호출 | BE 라우트 |
|---|---|
| `pregameBriefApi.ts` | `GET betting-events/:id/pregame-brief` |
| `aiQuestionApi.ts` | `POST betting-events/:id/ai-questions` |
| `relayApi.ts` | `GET betting-events/:id/relay` |
| `resultSummaryApi.ts` | `GET betting-events/:id/result-summary` |

## 3. 티켓의 🔴 "확인 필요" 를 먼저 확인한다

티켓은 *"경기 상세 밖에서 전역 경로 `POST /api/v1/ai-questions` 를 불러 404 가 난다"* 를
**확인이 필요한 사항**으로 적어 두었다. 코드를 먼저 믿고 확인한 뒤 결과 문서에 적는다
(확인 결과는 결과 문서 §2).

## 4. 검증

1. `pnpm --filter fe build` — 통과
2. `grep -rqF -- '/api/v1' fe/dist/assets` — 앱 코드가 살아 있는지 (죽은 번들 방지)
3. `git grep -n 'VITE_GAME_INFO_ADAPTER'` — 세 곳이 전부 `http`
4. `pnpm --filter fe typecheck` · `pnpm --filter fe lint`

## 5. 하지 않는 것

- 다른 `VITE_*` 값을 바꾸지 않는다
- `fe/src` 코드를 바꾸지 않는다
