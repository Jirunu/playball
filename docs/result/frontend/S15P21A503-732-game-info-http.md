# S15P21A503-732 — AI 경기 정보 어댑터 빌드 인자를 http 로 전환 (결과)

| | |
|---|---|
| 티켓 | [S15P21A503-732](https://ssafy.atlassian.net/browse/S15P21A503-732) `[FE] AI 경기 정보 어댑터 빌드 인자를 http 로 전환` |
| 브랜치 | `chore/S15P21A503-732-game-info-http` (`develop` `557f4357` 기준) |
| 계획서 | [`docs/plan/frontend/S15P21A503-732-game-info-http.md`](../../plan/frontend/S15P21A503-732-game-info-http.md) |
| 담당 | 이현우 (FE) |

**한 줄 결과** — `VITE_GAME_INFO_ADAPTER` 를 세 파일에서 함께 `http` 로 올렸다. 값 세 줄과
그 위 주석이 전부다. **티켓이 머지 전 판단을 요구한 🔴 전역 404 위험은 확인 결과 이미
해소돼 있었다** (§2).

---

## 1. 바뀐 것

| 파일 | 줄 | 전 → 후 |
|---|---|---|
| `infra/compose/fe.build.args` | 45 | `VITE_GAME_INFO_ADAPTER=mock` → `=http` |
| `fe/Dockerfile` | 45 | `ARG VITE_GAME_INFO_ADAPTER=mock` → `=http` |
| `fe/.env.example` | 31 | `VITE_GAME_INFO_ADAPTER=mock` → `=http` |

세 곳이 어긋나면 배포 번들이 조용히 잘못된 값으로 구워지므로(S15P21A503-508 · -523) 항상
함께 바꾼다. 주석도 그 사실을 다시 못 박아 두었다.

주석은 *"아직 mock 으로 둔다 / 릴리즈 도중에 http 로 바꾸지 않는다"* 가 값이 바뀌며 거짓이
되어 걷어냈고, 대신 **왜 지금 켤 수 있는지**(네 경로가 전부 BE 에 있다)와 **세 곳을 함께
바꾼다**를 남겼다. `fe/.env.example` 은 다른 어댑터가 전부 `mock` 인 로컬 템플릿이라, 이 키만
`http` 가 된 이유와 되돌리는 법을 한 줄 덧붙였다.

`fe/src` 와 다른 `VITE_*` 값은 건드리지 않았다. 변경은 3개 파일 · `+21 −18` 이다.

## 2. 🔴 티켓의 "확인 필요" — 확인 결과 해당 없음

티켓 본문은 이렇게 적어 두었다.

> 챗봇(`ChatbotDock`)이 `App.tsx` 에 전역으로 붙어 있고, 경기 상세 밖에서는
> `POST /api/v1/ai-questions` 를 부른다. 그 전역 경로가 BE 에 없다. 이대로 전환하면
> **경기 상세에서만 동작하고 다른 화면에서는 404** 다.

**이 서술은 `-683` 이전 상태다.** 그 티켓이 이미 머지되어 이 브랜치의 기준
커밋(`557f4357`)에 들어 있고, 코드는 다음과 같다.

| 확인한 것 | 실제 |
|---|---|
| 전역 경로 호출 | `fe/src` 전체에 **없다.** `aiQuestionApi.ts` 가 만드는 경로는 `` `${BETTING_EVENTS}/${eventId}/ai-questions` `` 하나뿐이고 분기가 없다 |
| 타입 | `AskQuestionParams.eventId` 가 **필수**다. `eventId` 없이 부르면 컴파일되지 않는다 |
| 훅 | `useChatSession.send` 가 `if (eventId === undefined) return` 으로 먼저 끊는다 |
| 화면 | `ChatPanel` 이 `canAsk = screen.onEventDetail` 로 **입력창과 전송 버튼을 잠근다** |
| 고정 질문 | 상세 밖 버튼은 `disabled` 가 항상 참이다 (서빙할 BE API `-675`·`-681` 이 아직 없다) |

즉 **경기 상세 밖에서는 질문이 나갈 수 없어 404 가 날 경로 자체가 없다.** `ChatbotDock` 이
`App.tsx` 에 전역으로 붙어 있는 것은 맞지만(훅을 조건부로 부를 수 없어서다), 그것이 곧
호출을 뜻하지는 않는다.

`CLAUDE.md` §3 *"문서와 실제 설정이 다르면 코드와 설정을 먼저 믿고, 차이를 보고한다"* 에
따라 **낡은 서술을 주석에 옮겨 적지 않았다.** 없는 위험을 🔴 로 적어 두면 `-540`·`-683` 이
걷어낸 거짓 주석을 다시 심는 일이 된다.

### 그래도 담당자 판단이 필요한 것

- **티켓 본문과 MR 설명의 🔴 문구를 정정해야 한다.** 이 문서가 근거다.
- **배포 환경에서 BE 뒤의 AI 서비스까지 이어져야 실제 응답이 온다.** 경로가 있는 것과
  응답이 오는 것은 다르다. dev 배포 후 경기 상세에서 한 번 확인이 필요하다. 이 확인은
  로컬 빌드로 대신할 수 없어 **이번 작업에서 하지 못했다.**
- `fe/.env.example` 이 `http` 가 되면서, 받아쓴 사람이 BE 를 안 띄우면 AI 패널만 오류로
  떨어진다. 주석에 되돌리는 법을 적어 두었다.

## 3. 검증

| | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm --filter fe build` (`fe/.env` 는 `.env.example` 복사) | 통과 · 428 modules · 1.74s |
| 2 | `grep -rqF -- '/api/v1' fe/dist/assets` | 통과 — 앱 코드가 살아 있다 |
| 3 | `git grep -n 'VITE_GAME_INFO_ADAPTER'` | 세 곳 전부 `http` |
| 4 | `pnpm --filter fe typecheck` · `pnpm --filter fe lint` | 둘 다 통과 |

번들에서 `MockGameInfo` 가 **0건**이다 — `http` 가 실제로 인라인되어 목업 모듈이 트리셰이킹
으로 빠졌다는 뜻이고, 값이 먹었다는 직접 증거다.

`fe/.env` 는 `.gitignore` 17번 줄이 잡고 있어 staged 되지 않았다.

## 4. 남은 위험

- **dev 배포에서 AI 응답 실물 확인이 남았다** (§2). 경로 존재만 확인했다.
- 이 파일이 바뀌면 FE CI·dev CD 가 자동으로 돈다 (`has-changes.sh` 의 fe 패턴에
  `infra/compose/` 가 통째로 있다). 의도된 동작이다.
