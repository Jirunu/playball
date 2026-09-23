# [FE/BE] 관리자 챗봇 노출 복구 및 일일 충전 한도 해제 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-908](https://ssafy.atlassian.net/browse/S15P21A503-908) |
| 브랜치 | `feature/S15P21A503-908-admin-chatbot-and-charge-limit` (`develop` `53fe4b27` 기준) |
| 담당 | 조은진 (FE · BE) |
| 상위 에픽 | **미지정** — 아래 §7 |
| 되돌리는 티켓 | [-777](https://ssafy.atlassian.net/browse/S15P21A503-777) (관리자 제외를 넣은 티켓) · [-648](https://ssafy.atlassian.net/browse/S15P21A503-648) · [-666](https://ssafy.atlassian.net/browse/S15P21A503-666) (일일 한도를 넣은 티켓들) |

**완료 기준** (티켓 원문)

- 관리자 계정으로 어느 화면에서든 챗봇 공이 뜨고, 경기 상세에서는 자유 질문 창이 열린다
- 하루에 여러 번 충전해도 `DAILY_CHARGE_LIMIT_EXCEEDED` 로 거절되지 않는다
- 충전 화면에 의미 없는 큰 숫자의 "오늘 남은 충전 가능액" 안내가 뜨지 않는다
- 관리자 제외를 명시한 문서·Swagger 설명이 실제 동작과 일치한다

---

## 1. 왜 이 작업이 필요한가

### 1-1. 챗봇 — 관리자에게 안 보이는 것이 불편하다

`-777`(2026-09-18)이 **관리자를 역할로 전 화면에서 제외**했다. 당시 근거는 "비로그인이
공을 눌러 얻는 것이 로그인 안내뿐"이라는 판단을 관리자까지 넓힌 것이었다.

그 판단을 되돌린다. 관리자도 계정으로 로그인한 사용자이고, 고정 질문·자유 질문이 전부
인증 경로라 **막을 이유가 기술적으로는 없다.** 관리자가 서비스를 점검할 때 일반 사용자가
보는 화면과 다른 것을 보게 되는 쪽이 오히려 불편하다.

> ⚠️ **버그를 고치는 것이 아니라 결정을 뒤집는 것이다.** `-777` 은 의도적으로 넣은
> early return 이고 근거가 `fe/docs/chatbot-screen-modes.md` 에 남아 있다. 그래서 코드만
> 지우는 것으로 끝나지 않고 **그 문서와 BE Swagger 설명까지 같이 고쳐야** 저장소가
> 거짓말을 하지 않는다.

### 1-2. 충전 — 하루 총액 상한이 시연을 막는다

`DAILY_CHARGE_MAX_PER_USER` 기본값이 `100,000` 이라 **하루에 10만 P 까지만** 충전된다.
1회 상한도 10만이라 사실상 *"하루 한 번"* 이다. 그 이상 넣으면 `grantSoft` 의 UPDATE 가
0행을 돌려주고 `DAILY_CHARGE_LIMIT_EXCEEDED` 로 떨어진다 — **결제 승인 뒤라**
`REFUND_REQUIRED:` 로 남는다.

목적은 **하루 총액 상한을 없애는 것**이다. 한 번에 큰 금액을 넣는 것이 아니다.

---

## 2. 현재 상태

### 2-1. 챗봇 — 관리자 제외가 걸려 있는 곳

| 파일 | 줄 | 무엇 |
|---|---|---|
| `fe/src/features/chatbot/components/ChatbotDock.tsx` | 368 | `if (isAdmin) return null` — 그리기 자체를 막는다 |
| 〃 | 157 | `useEventGamePresence(..., ... && !isAdmin && ...)` — 경기 연결 조회를 막는다 |
| 〃 | 131–133 | `isAdmin` 변수와 그 주석 |
| 〃 | 68–72 · 79–80 · 211 | 머리말 표와 주석이 "관리자는 안 뜬다" 를 서술 |
| `fe/src/features/chatbot/hooks/useEventGamePresence.ts` | 42 | `@param enabled` 가 "비로그인·관리자·인증 조회 중에는 꺼야 한다" |
| `fe/docs/chatbot-screen-modes.md` | 124–147 | `-777` 결정 원문 (표 포함) |
| `be/src/modules/betting-events/betting-event-ai.controller.ts` | 21 · 69 | Swagger·파일 주석이 "도크가 비로그인·관리자에게는 그려지지 않는다" |

🔴 **157번 줄을 같이 풀지 않으면 반쪽이 된다.** 368만 지우면 공은 뜨지만
`useEventGamePresence` 가 꺼져 있어 `presence` 가 영영 `'unknown'` 이고, `mode` 판정이
`'noGame'` 으로 굳는다 — 관리자는 **경기 상세에서도 고정 질문 창**만 보게 된다.

BE 쪽 인가는 손댈 것이 없다. `ai-availability` · `chatbot/*` 는 **로그인만** 요구하고
역할을 보지 않는다. 관리자 토큰으로 그대로 통과한다.

### 2-2. 충전 — 한도가 걸려 있는 곳

```
env.schema.ts  DAILY_CHARGE_MAX_PER_USER (default 100_000)
      │
      ├─ point-transactions.service.ts  softGrantLimits().dailyMax
      │        └─ ledger.ts  grantSoft() UPDATE 의 마지막 AND 절   ← 실제 차단
      │        └─ ledger.ts  diagnoseGrantFailure()               ← 사유 판별
      │
      └─ users.service.ts  toBalanceResponse()
               └─ GET /users/me/balance 의 dailyChargeLimit / Charged / Remaining / ResetAt
                        └─ fe ChargePage  ceilingOf() · describeCeiling()
```

인프라 어디서도 이 키를 덮어쓰지 않는다 (`infra/` 에 없고 `.env.example` 에서도 주석).
**운영은 스키마 기본값 `100_000` 을 그대로 쓰고 있다.** 그래서 기본값 한 줄이 곧 운영값이다.

`be/.env.test` 만 `100_000_000` 으로 따로 잡아 두었다 — e2e 가 한도에 걸리지 않게 하려던
것이고, 이번 변경과 방향이 같다.

---

## 3. 무엇을 할 것인가

### 3-1. 챗봇 — 관리자 제외를 걷어낸다

`fe/src/features/chatbot/components/ChatbotDock.tsx`

- 368번 줄 `if (isAdmin) return null` 삭제. 바로 위 주석에서 `isAdmin` 서술 정리
- 157번 줄 `enabled` 인자에서 `!isAdmin &&` 삭제
- 131–133번 줄 `isAdmin` 변수와 주석 삭제 — **이 변경으로 쓰이지 않게 되는 변수다**
  (`user` 는 264번 줄에서 계속 쓰므로 `useAuth()` 구조분해는 그대로)
- 머리말 표(68–72)에서 관리자 행을 일반 사용자와 같게, 79–80 주석 삭제, 211 주석 문구 정리

`fe/src/features/chatbot/hooks/useEventGamePresence.ts`

- 42번 줄 `@param enabled` 에서 "관리자" 삭제

`fe/docs/chatbot-screen-modes.md`

- `-777` 절(124–147)에 **이 티켓으로 관리자 부분만 되돌렸다**는 단락을 덧붙인다.
  비로그인 랜딩 제한은 그대로 살아 있으므로 절을 통째로 지우지 않는다

`be/src/modules/betting-events/betting-event-ai.controller.ts`

- 21 · 69번 줄에서 "관리자에게는 그려지지 않는다" 삭제 (비로그인 서술은 유지)

### 3-2. 충전 — 기본값만 올리고 화면 문구를 손본다

`be/src/common/config/env.schema.ts`

- `DAILY_CHARGE_MAX_PER_USER` 기본값 `100_000` → **`1_000_000_000_000`** (1조 P)
- 주석에 *"사실상 무제한이다. 한도 자체를 쓰지 않기로 한 결정(`-908`)이고, 다시 조이려면
  이 값을 내리면 된다"* 를 적는다

**값의 근거** — `.max(Number.MAX_SAFE_INTEGER)` 가드가 붙어 있어 2^53 을 넘길 수 없다.
1조는 그보다 네 자리 작아 `Number` 반올림 경계에서 멀고, `BIGINT` 합계가 닿을 수 없는
크기다. `Number.MAX_SAFE_INTEGER` 를 그대로 쓰지 않는 이유는 **경계에 딱 붙은 값이라
나중에 누가 조금만 올려도 조용히 틀어지기 때문**이다.

`be/.env.example`

- `# DAILY_CHARGE_MAX_PER_USER=100000` 주석 블록을 새 기본값과 의미에 맞게 갱신

`fe/src/features/point-charge/components/ChargePage.tsx`

- `describeCeiling()` 하나만 고친다. **말해 줄 것이 있을 때만 말한다** — 반환 타입이
  `string` → `string | null` 이 되고, `null` 이면 그 줄을 아예 그리지 않는다

판정은 이미 있는 `ceiling`(= `min(1회 상한, 잔여를 만 단위로 내림)`) 하나로 한다.
잔여 문자열을 여기서 다시 파싱하지 않는다 — `ceilingOf` 가 이미 안전하게 했다.

| `ceiling` | 뜻 | 문구 |
|---|---|---|
| `0` | 오늘 더 못 넣는다 | **아무것도 안 그린다** — 바로 아래 소진 박스가 말한다 |
| `= 1회 상한` | 일일 한도가 천장을 못 낮췄다 | `10,000 ~ 100,000 P` |
| 그 사이 | 일일 한도가 천장을 낮췄다 | `오늘 남은 충전 가능액 40,000 P · 내일 0시 초기화` |

잔여를 못 읽은 경우(`daily === null`)는 `ceiling` 이 1회 상한이라 둘째 줄로 떨어진다 —
지금 동작과 같다.

🔴 **`ceiling === 0` 에서 침묵시키는 것은 이번 변경과 별개로 지금도 틀려 있던 것이다.**
`ceilingOf` 가 만 단위로 **내림**하므로 잔여 `5,000` 이면 천장이 `0` 이 되는데, 문구 줄은
`오늘 남은 충전 가능액 5,000 P` 를, 바로 아래 박스는 `오늘 더 충전할 수 있는 금액이
없어요` 를 **동시에** 띄운다. 한도를 올리면 닿지 않는 상태가 되지만, 한도를 다시 쓰기로
하면 그대로 돌아온다. 같은 함수를 고치는 김에 닫는다.

그리기 쪽은 205번 줄의 2갈래 삼항이 3갈래가 된다 (`reason` → `hint` → `null`). 같은
feature 의 `ChargeResultPage.tsx:237` 이 이미 쓰는 모양이다.

🔴 **나머지는 한 줄도 지우지 않는다** (2026-09-23 사용자 결정). 잔액 조회 `useEffect`,
`ceilingOf`, `isExhausted`, 프리셋 버튼의 `disabled`, 소진 안내 박스가 전부 남는다.

**왜 남기나** — *"나중에 일일 한도를 다시 안 쓴다고 장담할 수 없다."* 한도를 **지운 것이
아니라 올린 것**이므로 되돌리는 것은 환경변수 한 줄이다. 그때 화면이 다시 말하지 못하면
`-666` 이 고쳤던 *"결제를 다 마친 뒤 한도 초과로 거절 → 사람이 환불"* 이 그대로 되살아난다.
FE 기계장치를 들어내면 그 복구가 **다시 구현**이 된다.

검토 중에 *"의미 없어진 코드니 통째로 지우자"* 는 안(약 60줄 삭제)이 나왔으나 위 이유로
기각했다.

`ceilingOf` 는 이미 `min(정적 상한, 잔여)` 라 잔여가 커지면 알아서 정적 상한을 돌려준다 —
고칠 것이 없다. `isExhausted` 는 잔여가 `0` 일 때만 참인데 한도가 1조면 그 상태에 닿을 수
없으므로 **소진 박스는 저절로 안 보인다.** 코드로 막을 것이 없다.

`fe/src/features/point-charge/model/types.ts`

- `CHARGE_AMOUNT_MAX` 주석이 *"상한은 백엔드의 일일 한도에 맞춘 값"* 이라고 말한다.
  더는 사실이 아니므로 **근거를 1회 상한 그 자체로** 고쳐 적는다 (값은 안 바꾼다)

`packages/shared/src/charge-amount.ts`

- 같은 이유로 `CHARGE_AMOUNT_MAX` 의 *"일일 충전 한도와 같은 값이다"* 주석 정정 (값 유지)

**구현 중 추가 발견 — 기본값 변경으로 거짓이 되는 서술 4곳** (전부 주석·Swagger, 동작 없음):

| 파일 | 무엇 |
|---|---|
| `be/.../dto/my-balance.response.dto.ts` | `dailyChargeLimit` 의 *"기본값이 같아서 헷갈리기 쉽다"* + `example` 값 정합 |
| `be/.../users.controller.ts` | 잔액 조회 설명의 같은 문구 |
| `be/src/balance/ledger.ts` | `diagnoseGrantFailure` 순서 근거가 *"기본값이 둘 다 100,000"* 에 기대고 있었다 — 근거를 *"더 오래 막히는 쪽 우선"* 으로 다시 서술 (코드 순서는 그대로) |
| `fe/.../mockAuthAdapter.ts` | `MOCK_DAILY_CHARGE_LIMIT` 주석이 *"백엔드 기본값과 같은 값"* — 이제 일부러 다른 값이므로, 한도 갈래 화면을 목업으로 보기 위해 옛 한도를 유지한다고 고쳐 적음 (값 유지) |

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 관리자에게 공이 뜬다 | 관리자 계정 로그인 → `/events` · `/admin` 등에서 오른쪽 아래 공 확인 |
| 2 | 관리자가 자유 질문 창을 연다 | 경기가 붙은 이벤트 상세에서 공 클릭 → 입력칸 있는 `ChatPanel` 이 열린다 |
| 3 | 경기 없는 이벤트는 그대로 고정 질문 | 관리자 수동 생성 이벤트 상세 → `FixedQuestionPanel` |
| 4 | 일반 사용자·비로그인 동작 불변 | 일반 계정 `/events`, 비로그인 `/` 와 `/events` 가 전과 같다 |
| 5 | 하루 여러 번 충전된다 | 10만 충전 → 확정 대기 → 확정 후 다시 10만 충전이 통과한다 |
| 6 | 충전 화면 문구 | `10,000 ~ 100,000 P` 가 뜨고 큰 숫자가 안 보인다 |
| 7 | 한도를 다시 조이면 문구가 돌아온다 | `.env` 에 `DAILY_CHARGE_MAX_PER_USER=40000` 을 잠깐 넣고 화면 확인 |
| 7-1 | 소진 상태에서 문구 줄이 침묵한다 | 7 상태에서 4만을 충전해 소진 → 소진 박스만 뜨고 `… 0 P` 줄이 없다 |
| 8 | 린트·타입체크 | MR 직전 `pnpm lint` · `pnpm typecheck` 각각 한 번 |

⚠️ **5번은 로컬 체인과 인덱서가 살아 있어야 한다.** 민팅 확정이 나야 Soft 가 Hard 로
넘어가고 두 번째 충전이 `SOFT_BALANCE_MAX_PER_USER` 에 걸리지 않는다. 체인을 재기동했다면
인덱서 커서가 옛 블록에 남아 조용히 멈추므로 그것부터 확인한다.

---

## 5. 하지 않을 것

- **1회 충전 상·하한(`CHARGE_AMOUNT_MIN` / `MAX`)을 바꾸지 않는다.** 화면 천장은 계속
  10만이다. 사용자가 명시적으로 범위에서 뺐다 (2026-09-23)
- **`SOFT_BALANCE_MAX_PER_USER` · `SOFT_PENDING_MAX_COUNT` 를 건드리지 않는다.** §6 참조
- **일일 한도 구조를 코드에서 들어내지 않는다 — BE·FE 양쪽 다.** BE 는 `grantSoft` 의
  AND 절·진단 분기·잔액 응답 4칸·`chargedAmountSince`, FE 는 잔액 조회·`ceilingOf`·
  `isExhausted`·소진 박스가 전부 남는다. **설정 한 줄로 되돌릴 수 있는 상태를 지킨다**
- **비로그인 노출 제한(랜딩만)은 그대로 둔다.** `-777` 중 관리자 부분만 되돌린다
- `be/.env.test` 는 이미 큰 값이라 안 고친다
- 관리자에게 보일 고정 질문 답변의 **내용**을 손보지 않는다 (§6)

---

## 6. 남은 위험

**① Soft 잔액 한도가 연속 충전을 여전히 막는다.** `SOFT_BALANCE_MAX_PER_USER` 가
`100,000` 이라, 첫 충전의 민팅이 확정되기 **전에** 두 번째를 넣으면
`SOFT_LIMIT_EXCEEDED` 로 떨어진다. 확정이 빠르면 체감이 안 되지만 연달아 누르면 걸린다.
사용자가 범위를 A(일일 한도)로 한정했으므로 이번에 고치지 않는다. 시연에서 실제로 걸리면
같은 방식(기본값 상향)으로 후속 티켓을 낸다.

**② 관리자의 고정 질문 답변이 비어 보인다.** 고정 질문 넷 중 `my-bets` · `my-raffles`
는 **그 사람의 참여 건수**를 답한다. 관리자는 베팅·응모를 하지 않으므로 `0건` 으로 답할
가능성이 높다. 오류는 아니고 사실을 말하는 것이라 이번에는 두고 본다.

**③ 1조가 "무제한"이라는 말은 아니다.** 한 사람이 하루에 1조 P 를 넣으면 여전히 막힌다.
도달 불가능한 값이라 실질적으로는 무제한이지만, 코드는 한도를 계속 계산한다.

**④ 도달할 수 없는 화면 분기가 남는다.** `isExhausted` 와 그 아래 소진 안내 박스는 잔여가
`0` 이어야 뜨는데, 한도가 1조인 동안에는 닿을 수 없다. **의도적으로 남긴 것**이다(§3-2) —
한도를 다시 쓰기로 하면 환경변수 한 줄로 그대로 살아난다. 이 사실을 모르는 사람이 죽은
코드로 보고 지울 수 있으므로 코드 주석에도 남긴다.

---

## 7. 열린 질문

**에픽이 미지정이다.** 이 티켓은 서로 다른 두 일을 담고 있고 선례의 에픽이 갈린다 —
챗봇 노출은 [-521](https://ssafy.atlassian.net/browse/S15P21A503-521) `[DESIGN] 서비스 UX
흐름 및 UI 디자인 개선`, 충전 한도는 [-92](https://ssafy.atlassian.net/browse/S15P21A503-92)
`[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` 다. 하나를 고르면 다른 하나가 에픽 없이
남는다.

사용자 결정(2026-09-23)으로 **에픽을 비운 채 진행**하고, 필요해지면 나중에 티켓을 쪼갠다.
`jira-convention` 의 제목 분할 규칙과 에픽 필수 항목을 의식적으로 비켜 가는 것이므로
여기 적어 둔다. 쪼갤 때 이 계획서도 둘로 나뉜다.
