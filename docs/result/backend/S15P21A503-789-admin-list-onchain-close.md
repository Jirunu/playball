# [S15P21A503-789] 관리자 목록 마감 판정을 온체인 마감 기준으로 변경

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-789](https://ssafy.atlassian.net/browse/S15P21A503-789) |
| 브랜치 | `bugfix/S15P21A503-789-admin-list-onchain-close` |
| 계획서 | [`docs/plan/backend/S15P21A503-789-admin-list-onchain-close.md`](../../plan/backend/S15P21A503-789-admin-list-onchain-close.md) |
| 상위 에픽 | [S15P21A503-94](https://ssafy.atlassian.net/browse/S15P21A503-94) — [DEV] 1.5 관리자가 결과를 확정한다 |

**한 줄 결과** — 관리자 이벤트 목록(`GET /admin/betting-events`)이 내려주는 `status` 의 판정
기준을 화면 마감에서 온체인 마감으로 바꿨다. 마감 직전 45초 동안 「결과 확정」 버튼이 떠서
누르면 409 가 나던 구간이 사라졌다. 공개 목록은 그대로다.

---

## §0 개념 정리 — "마감" 이 두 개다

이 문서에 계속 나오는 두 시각을 먼저 잡는다. 이벤트 하나에 마감이 **두 개** 있다.

| 이름 | 값 | 무엇을 여닫는가 |
|---|---|---|
| **온체인 마감** | `closesAt` | 컨트랙트가 보는 값. 이 시각이 지나야 **결과 확정**이 가능하다 |
| **화면 마감** | `closesAt − CLOSE_MARGIN_SECONDS` (prod 45초 / 로컬 15초) | **베팅 접수**가 닫히는 시각. 응답의 `displayClosesAt` 칸이 이 값이다 |

화면 마감이 먼저 오는 것은 의도다. 베팅은 서명을 모아 배치로 체인에 보내므로, 배치가
도착하기 전에 `closesAt` 이 지나면 컨트랙트가 그 건들을 통째로 거절한다. 여유를 두고 접수를
먼저 닫는다 ([`docs/ARCHITECTURE.md`](../../ARCHITECTURE.md) 의 `CLOSE_MARGIN_SECONDS` 절).

세 번째로 **파생 상태**가 있다. `betting_events.status` 는 DB 에 `OPEN` 으로 저장돼 있어도
응답에서는 `CLOSED` 로 나갈 수 있다 — 마감 잡이 폴링 주기만큼 늦게 돌기 때문에, 조회 시점에
시각을 비교해 판정한다. **이 비교에 어느 마감을 쓰느냐가 이 티켓의 전부다.**

## §1 무엇이 문제였나

`CLOSED` 판정과 결과 확정 가드가 **서로 다른 마감**을 봤다.

```
        T−45s                                   T (= closesAt)
──────────┼──────────── 45초 ─────────────────────┼──────────
          │ 관리자 목록 status : CLOSED            │ CLOSED
          │ FE 「결과 확정」 버튼 : 뜸             │ 뜸
          │ BE settleEvent      : closesAt > now   │ 통과
          │                       → 409            │
          └──── 버튼은 보이는데 눌리지 않는다 ─────┘
```

- FE `canSettleBettingEvent` 는 **서버 `status` 만** 본다. 자기 시계로 재계산하지 않는 것은
  의도된 설계다(`fe/src/features/betting-events/model/types.ts`).
- BE `settleEvent` 는 **온체인 마감**으로 막는다. 컨트랙트가 보는 값이 `closesAt` 이므로 이쪽도
  옳다.
- 어긋난 것은 **관리자 목록이 내려주던 `status`** 하나였다.

KBO 는 경기가 같은 시각에 시작하므로 마감도 같은 시각에 몰린다. 그날 경기가 **한꺼번에** 이
구간에 걸렸다. 실패해도 `settleEvent` 는 DB 를 바꾸지 않아 409 말고는 아무 흔적이 없다.

## §2 구조 — 무엇을 어디서 바꿨나

기준 시각(`closingThreshold`)은 이미 인자로 흐르고 있었다. **계산 위치만 부르는 쪽으로
올렸다.**

### 바뀐 흐름

```
[이전]
  listEvents ─────┐
                  ├─→ queryEventPage ──→ closingThreshold = now + 45s  ⚠️ 한 값을 공유
  listEventsForAdmin ┘                      ├→ deriveStatus      (표시)
                                            ├→ buildStatusFilter (필터)
                                            ├→ readClosingSoonPage (정렬: 그룹 가르기)
                                            └→ reorderTiesByParticipants (정렬: 동률)

[이후]
  listEvents ────────→ now + 45s ──┐
                                   ├─→ queryEventPage(…, closingThreshold) → 위 네 곳
  listEventsForAdmin ─→ now ───────┘
```

한 경로 안에서는 표시·필터·정렬이 여전히 **같은 한 값**을 본다. 경로끼리만 값이 다르다.

### 파일별 변경

| 파일 | 무엇이 바뀌었나 |
|---|---|
| `be/src/modules/betting-events/betting-events.service.ts` | `queryEventPage` 가 `closingThreshold` 를 인자로 받는다. 두 호출부가 각자 계산한다 |
| `be/src/modules/betting-events/admin-betting-events.controller.ts` | Swagger 설명을 온체인 마감 기준으로 고치고, 공개 목록과 다른 유일한 칸이라는 것을 명시 |
| `be/src/modules/betting-events/dto/betting-events-page.response.dto.ts` | 공개·관리자가 공유하는 `status` 칸 설명에 단서 추가 |
| `be/src/modules/betting-events/dto/list-betting-events.query.dto.ts` | 공유하는 `status` 필터 설명에 단서 추가 |
| `be/test/admin-betting-events-list.e2e-spec.ts` | 낡은 동작을 고정하던 테스트를 뒤집고 온체인 마감 갈래를 추가 |
| `be/src/modules/betting-events/betting-events.service.spec.ts` | 필터·정렬이 새 기준을 쓰는지 보는 단위 테스트 4건 추가 |
| `docs/design_priority.md` | 정본 SSOT 에 관리자 경로 단서 한 문장 추가 |

**`displayClosesAt` 은 건드리지 않았다.** 베팅 접수 기준이라 관리자에게도 같은 값이어야 한다.

## §3 코드 — 왜 그렇게 썼나

### 3-1. 기준 시각을 부르는 쪽이 정한다

```ts
// listEvents — 공개
const closingThreshold = new Date(Date.now() + this.closeMarginSeconds * 1000);

// listEventsForAdmin — 관리자
const closingThreshold = new Date();
```

`queryEventPage` 안에서 `if (관리자) …` 로 가르지 않았다. 그 함수는 *"한 쪽을 읽는다"* 만
아는 곳이고, **누가 부르는지 알게 되면 분기가 계속 붙는다.** 기준을 인자로 올리면 함수는
여전히 한 가지만 하고, 차이는 부르는 쪽 두 줄에 드러난다.

두 줄 모두에 주석을 달았다. 한 줄 차이가 이 티켓의 전부라 근거가 없으면 다음 사람이 복붙
실수로 보고 되돌린다. `listEventsForAdmin` 의 JSDoc 에도 절을 하나 더했다.

> **왜 관리자만 다른가** — 두 목록은 **여는 다음 동작이 다르다.** 공개 목록이 여는 것은
> 베팅 접수이고 접수는 화면 마감에 닫힌다. 관리자 목록이 여는 것은 결과 확정이고 확정은
> 온체인 마감에 열린다. 기준이 다른 것이 아니라, **각자 자기가 여는 문의 자물쇠를 본다.**

`queryEventPage` 의 반환값에서 `closingThreshold` 를 뺐다. 이제 부르는 쪽이 이미 들고 있다.

### 3-2. 공유 DTO 설명에 단서를 넣은 이유

`status` 응답 칸과 `status` 필터 설명은 **공개·관리자 두 경로가 함께 쓴다.** 관리자 경로만
기준이 다른데 설명이 하나뿐이라, 단서가 없으면 Swagger 가 둘 중 한쪽에 거짓말을 한다.

운영 중 SSH 없이 볼 수 있는 진단 경로가 Swagger 라 여기가 틀리면 비싸다.

### 3-3. 낡은 테스트를 뒤집었다

`admin-betting-events-list.e2e-spec.ts` 가 옛 동작을 **명시적으로 고정**하고 있었다.

| 이전 | 이후 |
|---|---|
| `화면 마감이 지난 OPEN 은 CLOSED 로 나온다` | `화면 마감이 지나도 온체인 마감 전이면 OPEN 이다` |
| — | `온체인 마감이 지난 OPEN 은 CLOSED 로 나온다` **(추가)** |
| `status=OPEN 은 화면 마감이 지난 행을 빼고 센다` | `status=OPEN 은 화면 마감만 지난 행을 포함한다` |
| `status=CLOSED 는 잡이 아직 안 닫은 행을 포함한다` | `status=CLOSED 는 온체인 마감이 지난 행만 센다` |

필터 픽스처에 **온체인 마감까지 지난 행**(`closesAt: secondsFromNow(-5)`)을 하나 더했다.
이전 픽스처는 두 행 다 온체인 마감 전이라 새 기준에서는 `CLOSED` 가 하나도 안 나온다.

`displayClosesAt 이 closesAt 보다 여유 상수만큼 앞선다` 테스트는 **그대로 뒀다** — 표시값은
바뀌지 않았다는 증거다.

**공개 목록 e2e(`betting-events-list.e2e-spec.ts`)는 한 줄도 고치지 않았다.** 그것이 통과하는
것이 완료 기준 *"공개 목록의 판정은 바뀌지 않는다"* 의 증거다.

### 3-4. 단위 테스트는 필터·정렬을 본다

e2e 가 표시(`status` 값)를 보므로, 단위 테스트는 **눈에 안 보이는 두 곳**을 맡았다.

- `?status=OPEN` → 관리자는 `closesAt: { gt: NOW }`, 공개는 `{ gt: NOW + 45s }`
- `?status=CLOSED` → 관리자는 `{ lte: NOW }`
- `sort=closesAt` 의 두 그룹 가르기도 관리자에서는 `NOW` 를 쓴다

마지막 항목이 중요하다. 정렬만 옛 기준으로 남으면 *"참여 가능"* 그룹의 경계가 카드 뱃지와
어긋나 **`CLOSED` 라고 적힌 카드가 OPEN 그룹 맨 앞에 앉는다.**

## §4 검증 결과

전부 로컬에서 실제로 돌렸다.

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec jest` (단위 전체) | **80 suites / 1773 tests 통과** |
| `pnpm --filter be exec jest --config ./test/jest-e2e.json` (e2e 전체) | **51 suites 통과 · 1010 tests 통과**, 44 skipped · 1 todo |
| `pnpm lint` | 통과 (1회차에서 새로 쓴 스펙에 prettier 2건 → 그 파일만 `eslint --fix` 후 통과) |
| `pnpm typecheck` | 통과 (be · fe · contracts · shared) |

e2e 중 관련 두 파일만 따로 돌린 결과도 **64 tests 통과**다 — 관리자 목록(새 동작)과 공개
목록(안 바뀐 동작)이 같이 초록이다.

> ⚠️ **e2e 초록불이 체인 경계를 증명하지는 않는다.** `CHAIN_E2E_*` 가 비어 있어
> `rpc-chain` · `rpc-claim` · `rpc-withdrawal` 3개 스펙이 건너뛰어졌다. 이 티켓이 체인 호출을
> 건드리지 않아 범위 밖이지만, 초록불의 뜻을 좁혀 적어 둔다.

## §5 아직 안 끝난 것 / 남은 위험

### 실제 화면에서 눈으로 확인하지 못했다

계획서 검증 4번(로컬 체인 + 관리자 화면에서 버튼이 T 전에 안 뜨고 T 후에 눌리는 것 확인)을
**실행하지 않았다.** 자동화 테스트가 같은 사실을 e2e 층에서 덮지만, 버튼이 실제로 그리는
것까지는 확인되지 않았다.

돌릴 때 알아야 할 것 둘:

- **목업 어댑터로는 아무것도 증명되지 않는다.** `MockBettingEventsAdapter.getAll` 은 파생
  판정을 아예 하지 않고 씨앗의 `status` 를 그대로 내려준다. `VITE_BETTING_EVENTS_ADAPTER=http`
  로 확인해야 한다 (현재 로컬 `fe/.env` 가 이미 `http` 다).
- **로컬 하드햇은 트랜잭션이 있어야 블록이 생긴다.** 마감 직후 첫 결산이 체인 시계가 뒤처져
  `EVENT_CHAIN_REJECTED` 로 되돌아올 수 있다. 이 티켓의 결함이 아니라 로컬 전용 함정이다.

### 관리자 카드에 `OPEN` + "베팅 마감 시각이 지났습니다" 가 같이 보인다

T−45s~T 구간의 관리자 카드 얘기다. `displayClosesAt` 은 지났고 `status` 는 아직 `OPEN` 이라,
공개 카드가 그리는 마감 줄이 *"베팅 마감 시각이 지났습니다"* 로 나온다.

**모순이 아니다** — *"베팅은 닫혔고 확정은 아직"* 이라는 뜻이고, Swagger 설명에도 적었다.
읽기 좋게 만드는 것은 [S15P21A503-791](https://ssafy.atlassian.net/browse/S15P21A503-791)
(관리자 카드에 두 마감을 초 단위로 나란히 표시)이 맡는다. **791 은 이 티켓에 BE 작업을 더
요구하지 않는다** — `closesAt` · `displayClosesAt` 이 이미 관리자 응답에 있고 FE 파서도 둘 다
들고 있다.

791 을 기다릴 이유는 없다. 이 변경만으로도 *"보이는데 안 눌리는 버튼"* 이 사라져 지금보다
나쁜 구간이 생기지 않는다.

### 손대지 않은 것

- 공개 목록·상세의 판정, `displayClosesAt`, `CLOSE_MARGIN_SECONDS` 값, `settleEvent` 가드,
  마감 잡, FE 코드
- **결산 실패가 흔적을 남기지 않는 문제** — 재시도·기록·복구가 모두 없다. 이 티켓이 409 가
  나는 *빈도*를 줄이지만 실패 자체의 관측 가능성은 그대로다. 별건이다.
