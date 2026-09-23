# [FE/BE] 관리자 챗봇 노출 복구 및 일일 충전 한도 해제 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-908](https://ssafy.atlassian.net/browse/S15P21A503-908) |
| 브랜치 | `feature/S15P21A503-908-admin-chatbot-and-charge-limit` (`develop` `53fe4b27` 기준) |
| 계획서 | [`docs/plan/frontend/S15P21A503-908-admin-chatbot-and-charge-limit.md`](../../plan/frontend/S15P21A503-908-admin-chatbot-and-charge-limit.md) |
| 결과 요약 | 관리자에게 챗봇이 다시 뜨고(자유 질문 포함), 일일 충전 한도는 기본값 1조로 사실상 해제됐다. 코드 구조는 양쪽 다 그대로다 |

---

## §0 개념 정리

- **챗봇 도크** — 모든 화면 오른쪽 아래에 떠 있는 공 모양 버튼과 그 대화창.
  `App.tsx` 에 전역으로 걸린 `ChatbotDock` 하나가 전부 담당한다.
- **일일 충전 한도** — 사용자 한 명이 하루(KST)에 충전할 수 있는 총액.
  환경변수 `DAILY_CHARGE_MAX_PER_USER` 가 정하고, BE 의 선지급 SQL 이 집행하며,
  잔액 응답의 `dailyCharge*` 4칸으로 화면에 내려온다.
- **1회 충전 상한** — 이것과 별개로 **한 번에** 넣을 수 있는 최대 금액(10만 P).
  `packages/shared` 와 FE 상수가 정하고 이번에 바꾸지 않았다.
- **천장(`ceiling`)** — 충전 화면이 계산하는 `min(1회 상한, 오늘 잔여를 만 단위로 내림)`.
  프리셋 버튼 누적이 이 값에서 잘린다.

## 1. 구조 — 무엇이 어디서 바뀌었나

동작이 바뀐 파일은 셋뿐이고, 나머지는 전부 그 사실을 서술하는 주석·문서 정정이다.

```
동작 변경
├─ fe/src/features/chatbot/components/ChatbotDock.tsx   관리자 차단 2곳 제거
├─ be/src/common/config/env.schema.ts                   일일 한도 기본값 100_000 → 1_000_000_000_000
└─ fe/src/features/point-charge/components/ChargePage.tsx
                                                        describeCeiling() 3갈래화 (string | null)

서술 정정 (동작 없음)
├─ fe/src/features/chatbot/hooks/useEventGamePresence.ts     @param 주석
├─ fe/docs/chatbot-screen-modes.md                           -908 절 추가 + 처리 현황 표
├─ be/src/modules/betting-events/betting-event-ai.controller.ts   Swagger "관리자에게 안 그려진다" 2곳
├─ be/src/modules/users/users.controller.ts                  "기본값이 같아서" 문구
├─ be/src/modules/users/dto/my-balance.response.dto.ts       같은 문구 + example 정합
├─ be/src/balance/ledger.ts                                  진단 순서 근거 재서술
├─ be/.env.example                                           일일 한도 블록
├─ fe/src/features/auth/adapters/mockAuthAdapter.ts          "기본값과 같은 값" 주석
├─ fe/src/features/point-charge/model/types.ts               CHARGE_AMOUNT_MAX 근거
└─ packages/shared/src/charge-amount.ts                      「값의 근거」 절
```

**BE 인가·SQL·응답 칸은 하나도 바뀌지 않았다.** 챗봇 API 는 원래 역할을 보지 않았고,
일일 한도는 값만 올라갔다.

## 2. 코드 — 왜 그렇게 했나

### 2-1. `ChatbotDock.tsx` — 관리자 차단 두 곳을 걷어냈다

지운 것은 ① `if (isAdmin) return null` (그리기 차단) ② `useEventGamePresence` 게이트의
`!isAdmin` (경기 연결 조회 차단), 그리고 이 둘만 쓰던 `isAdmin` 변수다.

🔴 **②를 같이 지운 것이 핵심이다.** ①만 지우면 공은 뜨지만 경기 연결 판정이 영영
`'unknown'` 이라, 관리자는 경기 상세에서도 고정 질문 창만 보게 된다. 비로그인 게이트와
`status === 'loading'` 게이트는 그대로다 — 그쪽은 401 로 인한 세션 하차를 막는 장치라
관리자와 무관하다.

이 차단은 버그가 아니라 `-777`(2026-09-18)의 의도적 결정이었다. 그래서 코드와 함께 그
결정을 적어 둔 문서(`chatbot-screen-modes.md`)에 되돌림 절을 추가하고, "도크가 관리자에게
안 그려진다" 를 근거로 쓰던 BE Swagger 설명 두 곳을 정정했다.

### 2-2. `env.schema.ts` — 기본값 한 줄이 곧 운영값이다

`DAILY_CHARGE_MAX_PER_USER` 를 인프라 어디서도 덮어쓰지 않으므로(`infra/` 에 없음,
`.env.example` 은 주석) 스키마 기본값 변경이 그대로 운영 동작이 된다.

값을 `Number.MAX_SAFE_INTEGER` 가 아니라 **1조**로 잡았다 — 스키마의 `.max()` 경계(2^53)에
딱 붙은 값은 나중에 조금만 올려도 `Number` 반올림으로 조용히 틀어진다(감사 CMN-07 계열).
1조는 그 경계에서 네 자리 떨어져 있고 하루 충전액으로는 도달 불가능하다.

**판정·진단·응답 구조를 들어내지 않은 이유** — *"나중에 일일 한도를 다시 안 쓴다고 장담할
수 없다"* (담당자 결정, 2026-09-23). 되돌리는 방법이 환경변수 한 줄로 남는다.

### 2-3. `ChargePage.tsx` — `describeCeiling()` 이 침묵을 배웠다

금액 아래 한 줄의 판정을 `ceiling` 하나로 다시 세웠다. 반환이 `string | null` 이 되고
`null` 이면 줄 자체를 그리지 않는다.

| `ceiling` | 문구 | 비고 |
|---|---|---|
| `0` (오늘 소진) | **없음** | 바로 아래 소진 박스가 같은 사실을 말한다 |
| = 1회 상한 | `10,000 ~ 100,000 P` | 일일 한도가 천장을 못 낮췄다 — **평상시** |
| 그 사이 | `오늘 남은 충전 가능액 … P · 내일 0시 초기화` | 한도를 다시 조이면 저절로 돌아오는 갈래 |

소진 갈래의 침묵은 **이번 변경과 무관하게 틀려 있던 것도 고친다**: `ceilingOf` 가 만
단위로 내림하므로 잔여 5,000 이면 천장이 0 인데, 예전에는 *"5,000 P 남았다"* 와
*"충전할 수 있는 금액이 없어요"* 가 동시에 떴다.

잔액 조회 `useEffect` · `ceilingOf` · `isExhausted` · 소진 박스는 **한 줄도 지우지
않았다.** 한도가 1조인 동안 소진 분기는 도달 불가능하지만, 죽은 코드로 오인해 지우는
사람이 없도록 `isExhausted` 옆에 의도를 적어 두었다.

### 2-4. 주석·문서 정정 — "기본값이 같다" 를 전제한 서술들

일일 한도와 Soft 한도의 기본값이 둘 다 10만이라는 사실에 기대던 서술이 네 곳 있었다
(계획서에는 없었고 구현 중 전수 grep 으로 찾았다). 대표로 `ledger.ts` 의 진단 순서 근거는
*"대개 함께 걸린다"* 에서 *"둘 다 걸리면 더 오래 막히는 쪽 우선"* 으로 다시 서술했다 —
순서 자체(일일 → Soft → 건수)는 값과 무관하게 성립하므로 코드는 그대로다.

`mockAuthAdapter` 의 목업 한도(10만)는 **일부러 유지**했다. 실서버 기본값(1조)을 따라가면
한도 갈래 화면(부분 잔여·소진 박스)을 목업으로 볼 방법이 없어진다 — 씨앗 넷이 문구 네
갈래를 정확히 하나씩 커버한다.

## 3. 검증 결과

`VITE_*_ADAPTER=mock` 을 **프로세스 환경변수로** 주입해 FE 단독으로 띄우고
(auth · betting-events · game-info · point-charge · notifications 다섯 키, 로컬 `fe/.env`
는 건드리지 않음) 브라우저로 확인했다. 목업 한도가 10만이라 네 갈래를 전부 볼 수 있다.

| # | 확인 | 결과 |
|---|---|---|
| 1 | 관리자(`admin`)로 `/events` 에서 공 노출 | ✅ 뜬다. 충전 화면에서도 뜬다 |
| 2 | 관리자로 경기 상세에서 공 클릭 | ✅ 자유 입력창 있는 `ChatPanel` + 헬멧 캐릭터 |
| 3 | 관리자로 목록 화면 공 클릭 | ✅ `FixedQuestionPanel` — 고정 질문 셋, 답변·이동 버튼 동작 |
| 4 | 일반 사용자 노출 불변 | ✅ `yebin` · `dohyun` 에게 공이 뜬다 |
| 5 | 비로그인 비랜딩 노출 불변 | ✅ 로그아웃 후 `/events` 에 공 없음 |
| 6 | 문구 — 한도 칸 없는 응답 | ✅ `admin`(씨앗 `dailyCharged: null`) → `10,000 ~ 100,000 P` |
| 7 | 문구 — 잔여 ≥ 1회 상한 (**새 갈래**) | ✅ `yebin`(잔여 10만) → `10,000 ~ 100,000 P` |
| 8 | 문구 — 잔여 < 1회 상한 (유지) | ✅ `wallet`(잔여 4만) → `오늘 남은 충전 가능액 40,000 P · 내일 0시 초기화` |
| 9 | 문구 — 소진 (**침묵**) | ✅ `dohyun`(잔여 0) → 문구 줄 없음, 소진 박스만, 프리셋 잠김 |
| 10 | `pnpm lint` / `pnpm typecheck` | ✅ 각 1회, Node 22.23.2, 통과 |

**실행하지 못한 검증**

- **BE 실서버에서 하루 여러 번 충전** (계획서 검증 5) — 체인·인덱서까지 필요해 돌리지
  않았다. 다만 `grantSoft` 는 값만 바뀌고 로직이 불변이며, 관련 spec·e2e 는 전부 한도값을
  직접 주입해(`fakeConfig` · `.env.test`) 기본값 변경의 영향을 받지 않는 것을 확인했다.
- **경기 없는 이벤트(`game === null`) 상세에서 고정 질문** (계획서 검증 3) — 목업 데이터로
  해당 이벤트를 특정하지 못했다. 이 분기(`-799`)는 이번에 건드리지 않았다.
- `pnpm test` — 위와 같은 이유(테스트가 기본값을 안 씀)로 돌리지 않았다.

## 4. 아직 안 끝난 것 / 남은 위험

- **Soft 잔액 한도(10만)가 연속 충전을 여전히 막는다.** 첫 충전의 민팅이 확정되기 전에
  두 번째를 넣으면 `SOFT_LIMIT_EXCEEDED` 다. 범위를 일일 한도로 한정한 담당자 결정에 따라
  이번에 손대지 않았다 — 시연에서 걸리면 같은 방식(기본값 상향)으로 후속 티켓.
- **관리자의 고정 질문 답이 대개 `0건` 이다.** `my-bets` · `my-raffles` 는 그 사람의 참여
  건수를 답하는데 관리자는 참여하지 않는다. 오류가 아니라 사실이라 그대로 둔다.
- **도달 불가능한 분기가 남아 있다** — `isExhausted` 와 소진 박스. 의도이며 코드 주석과
  이 문서가 그 사실을 지킨다.
- 티켓이 서로 다른 두 일을 담고 있고 **에픽이 미지정**이다(담당자 결정). 나중에 쪼개면
  계획서·이 문서도 따라 나눈다.
