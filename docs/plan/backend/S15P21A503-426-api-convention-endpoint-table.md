# [S15P21A503-426] api_convention §1 엔드포인트 표 정정 작업 계획

- **티켓**: [S15P21A503-426](https://ssafy.atlassian.net/browse/S15P21A503-426) — `[BE] api_convention §1 엔드포인트 표를 실제 라우트에 맞게 정정`
- **브랜치**: `docs/S15P21A503-426-api-convention-endpoint-table`
- **담당**: 조은진
- **상위 에픽**: [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비`
- **관련**: [S15P21A503-427](https://ssafy.atlassian.net/browse/S15P21A503-427) `relates to` — ARCHITECTURE.md 엔드포인트 표

**완료 기준**

1. §1 표의 모든 경로가 실제 라우트와 일치한다
2. §1~§9 조항 번호가 그대로 유지된다

> **범위 축소 (사용자 결정, 2026-09-09)** — 최초 티켓의 완료 기준에는
> *"`docs/plan/backend/S15P21A503-205-my-page-history-api.md` 도 정정한다"* 가 있었으나
> **계획서는 그 시점의 기록이라 사후 수정하지 않기로 했다.** 티켓 설명도 함께 고쳤다.

---

## 1. 왜 이 작업이 필요한가

**이 문서는 3계층 정본이다.** [`docs/design_priority.md`](../../design_priority.md) 가 `api_convention.md` 를
"API 경로·봉투·상태 코드 표준" 으로 지정했고, 저장소 곳곳이 §1~§9 조항 번호로 인용하고 있다.
정본의 표가 틀리면 그것을 읽고 짠 코드가 틀린다.

이미 번졌다. [`docs/plan/backend/S15P21A503-205-my-page-history-api.md:143`](./S15P21A503-205-my-page-history-api.md)
이 없는 경로인 `GET /raffle-events/{id}/draw-result` 를 근거로 인용한다.
**틀린 문서 한 줄이 다른 문서의 근거가 된 상태다.**

세 줄은 성격이 더 나쁘다. 표가 정산·취소·추첨을 `/admin` 없이 적어 놓았는데,
**같은 문서가 30줄 아래에서 "관리자 API: `/admin` 세그먼트로 분리" 라고 못 박는다.**
문서가 자기 자신과 모순된다.

## 2. 현재 상태 — 무엇이 어긋났나

`be/src/modules/**/*.controller.ts` 의 `@Controller` · `@Get` · `@Post` 데코레이터를 전수 추출해
표 12행과 대조했다. 실제 모듈 라우트는 37개다.

### 2-1. 경로가 틀린 것 — 4행

| # | 표 (`docs/api_convention.md`) | 실제 라우트 | 컨트롤러 |
|---|---|---|---|
| 1 | `POST /betting-events/{id}/settlement` | `POST /admin/betting-events/{id}/settlement` | `admin-betting-events.controller.ts` |
| 2 | `POST /betting-events/{id}/cancellation` | `POST /admin/betting-events/{id}/cancellation` | 〃 |
| 3 | `POST /raffle-events/{id}/draw` | `POST /admin/raffle-events/{id}/draw` | `admin-raffle-events.controller.ts` |
| 4 | `GET /raffle-events/{id}/draw-result` | `GET /raffle-events/{id}/result` | `raffle-events.controller.ts` |

1~3 은 **한 가지 원인**이다 — 셋 다 관리자 전용인데 표가 `/admin` 세그먼트를 빠뜨렸다.
3 번은 [S15P21A503-203](../../result/backend/S15P21A503-203-raffle-draw.md) 이 `AdminGuard` 가 걸린
컨트롤러에 만들었다고 결과 문서에 적어 두었다.

4 번은 이름이 바뀐 것이고 규칙 위반은 아니다(둘 다 명사).

### 2-2. 불완전한 것 — 2행

**1.8 인출** — 인출도 `intents` → 서명 → 접수 2단계인데 표가 접수만 적었다.
같은 2단계인 1.4 베팅·1.7 수령은 둘 다 적혀 있어 **표 안에서 형식이 갈린다.**

```
POST /point-transactions/withdrawals/intents   ← 표에 없음
POST /point-transactions/withdrawals           ← 표에 있음
```

**3.1 내 정보** — 실제 `users/{userId}` 하위는 9개인데 4개만 적혀 있다.
빠진 것: `/balance` · `/mileage-grants` · `/withdrawals` · `/withdrawals/{id}` · `/claims/{eventId}`

### 2-3. 어긋나지 않은 것

나머지 6행(1.0 충전 · 1.2 목록 · 1.3 상세 · 1.4 베팅 · 1.7 수령 · 2.3 응모)은 실제 라우트와 일치한다.

## 3. 무엇을 할 것인가

### 3-1. `docs/api_convention.md` §1 표 (L41~L52)

4행의 경로를 실제 값으로 바꾸고, 1.8 에 `/intents` 를 더한다.

### 3-2. `⟲ 원문 정정` 블록을 추가한다

이 문서에는 **원문과 달라진 곳에 `⟲ 원문 정정` 블록을 다는 규약**이 있고, 그 이유를 머리말이 밝혀 두었다 —
*"합의되지 않은 규약이 본문처럼 보이면 다음 사람이 그것을 따라간다."*
값만 조용히 바꾸면 **왜 바뀌었는지가 사라지고**, 노션 원문을 보고 온 사람이 다시 되돌린다.

블록은 **2개**만 단다. 원인이 같은 것을 묶는다.

| 블록 | 대상 | 내용 |
|---|---|---|
| A | 1.5 확정 · 1.5 취소 · 2.4 추첨 | 셋 다 관리자 전용이라 `/admin` 아래다. 같은 문서의 "관리자 API 분리" 조항과 맞춘 것 |
| B | 2.5 결과 · 1.8 인출 | 경로명이 `result` 로 나갔다는 것과, 인출이 2단계라는 것 |

행마다 블록을 달면 표 하나에 정정 블록이 5개 붙어 본문보다 길어진다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 표의 모든 경로가 실존하는가 | 컨트롤러 데코레이터 전수 추출 결과와 표를 재대조. 12행 전부 일치해야 한다 |
| 2. 조항 번호가 안 밀렸는가 | `grep -n '^## ' docs/api_convention.md` 로 §1~§9 순서·번호 확인 |
| 3. `draw-result` 가 표에 남았는가 | `grep -n 'draw-result' docs/api_convention.md` 가 정정 블록의 인용 한 줄만 남겨야 한다 |
| 4. 링크가 깨지지 않았는가 | 수정한 두 파일의 상대 경로 링크 확인 |

**`pnpm lint` · `pnpm typecheck` 는 실행 대상이 아니다** — 변경이 `.md` 두 개뿐이라 린트·타입체크 경로에 들어가지 않는다.
이 사실을 결과 문서에 적는다.

## 5. 하지 않을 것

- **표에 없는 플로우를 새로 추가하지 않는다.** 번호에 빈칸(1.1 · 1.6 · 2.1 · 2.2)이 있지만
  그것이 API 가 없는 화면인지 누락인지 판단할 근거가 없다. **이 표는 이름 설계이지 전수 목록이 아니라고
  문서가 스스로 밝혀 두었다** — 전수 목록은 ARCHITECTURE.md 의 몫이고 [S15P21A503-427](https://ssafy.atlassian.net/browse/S15P21A503-427) 이 다룬다.
- **`GET /bets/quotes` · `GET /point-transactions/charges/{id}` 를 넣지 않는다.** 같은 이유다.
- **§2~§9 를 손대지 않는다.** 이번 티켓은 §1 표다.
- **인증 엔드포인트(`/auth/*`) 를 표에 넣지 않는다.** 문서가 *"원문에 인증 조항이 아예 없어서
  예외인지 위반인지 정할 근거가 없다"* 고 공백임을 명시해 두었다. 팀 합의가 먼저다.
- **`docs/ARCHITECTURE.md` 를 건드리지 않는다.** 427 의 범위다.
- **`S15P21A503-205` 계획서를 고치지 않는다.** 계획서·결과 문서는 그 시점의 기록이다 (Q2 결정).

## 6. 결정된 것

**Q1. 3.1 내 정보 행에 9 개를 다 적을까, 4 개를 유지할까?** → **A안 (4 개 유지 + 각주)**

표는 **유저 플로우 → 엔드포인트** 매핑이다. `users/{userId}/withdrawals` 는 경로상 3.1 하위지만
플로우로는 1.8 인출에 속한다. 9 개를 다 적으면 표가 플로우 표가 아니게 되므로, 4 개를 유지하고
**빠진 5 개와 그 이유를 각주(†)로 밝힌 뒤 전수 목록은 ARCHITECTURE.md 로 넘긴다.**

**Q2. `S15P21A503-205` 계획서를 고치는 것이 맞는가?** → **B안 (고치지 않는다)**

계획서는 그 시점의 기록이다. 틀린 인용이 저장소에 남는 대가를 받아들인다.
**남은 위험**: 205 를 읽는 사람이 `draw-result` 를 다시 인용할 수 있다.
api_convention 의 정정 블록이 옛 이름과 새 이름을 나란히 적어 두어 그때 대조할 근거는 남는다.
