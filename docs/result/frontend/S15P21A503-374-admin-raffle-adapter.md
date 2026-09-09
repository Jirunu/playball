# S15P21A503-374 — 관리자 응모 API·어댑터 계층 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-374](https://ssafy.atlassian.net/browse/S15P21A503-374) `[FE] 관리자 응모 API·어댑터 계층 구현` |
| 계획서 | [`docs/plan/frontend/S15P21A503-374-admin-raffle-adapter.md`](../../plan/frontend/S15P21A503-374-admin-raffle-adapter.md) |
| 브랜치 | `feature/S15P21A503-374-admin-raffle-adapter` (`origin/develop` `c574cd3` 기준. `95cff15` 에서 시작해 리베이스) |
| 상위 에픽 | [S15P21A503-98](https://ssafy.atlassian.net/browse/S15P21A503-98) `[DEV] 2.0 관리자가 응모 이벤트를 등록한다` |

**한 줄 결과** — 관리자 등록·추첨 두 엔드포인트를 포트 하나 뒤로 감췄고, **목업 저장소를
공개 계층과 하나로 합쳤다.** 그래서 목업만으로 `등록 → 목록 반영 → 추첨 → 결과 조회`가
끝까지 이어진다.

---

## 0. 개념 정리

`-373` 결과 문서의 용어(응모·엔트리·마일리지·포트·어댑터)를 그대로 쓴다. 이 문서에서
새로 나오는 것은 둘이다.

| 말 | 뜻 |
|---|---|
| **공개 계층** | `-373` 이 만든 것. 조회 3개 + 투입 1개. 비로그인도 조회된다 |
| **관리자 계층** | 이 티켓. 등록 1개 + 추첨 1개. `AdminGuard` 를 통과해야 한다(403) |
| **파생 상태** | DB에 저장되지 않고 조회할 때 계산되는 상태값. 응모에서는 `CLOSED` 가 그렇다 |

---

## 1. 구조 — 무엇이 어디에 생겼는가

```
fe/src/features/raffle-events/
├─ index.ts                              ← 관리자 export 추가
├─ model/types.ts                        ← 관리자 타입 6종 추가 (기존 것 안 건드림)
├─ api/
│  ├─ raffleEventsApi.ts                 (-373. 그대로)
│  └─ adminRaffleEventsApi.ts            ★ 새로 — 호출 2 + 파서 2 + 폼 매퍼
└─ adapters/
   ├─ raffleEventsAdapterPort.ts         ← 주석 2줄 정정
   ├─ mockRaffleEventsAdapter.ts         ← 저장소를 관리자와 공유하게 고침
   ├─ adminRaffleEventsAdapterPort.ts    ★ 새로
   ├─ httpAdminRaffleEventsAdapter.ts    ★ 새로
   ├─ mockAdminRaffleEventsAdapter.ts    ★ 새로
   └─ adminRaffleEventsAdapter.ts        ★ 새로 — env 분기 (키는 공개와 공유)

fe/src/features/auth/adapters/mockPointLedger.ts   ← 주석 1줄 정정
```

**`.env` · `.env.example` 변경 없음.** 팀에 전달할 사항이 없다.

### 1-1. 왜 파일을 나눴는가 — 그런데 env 키는 왜 공유하는가

| | 나눈 것 | 공유한 것 |
|---|---|---|
| **무엇** | api 파일 · 포트 · 어댑터 3종 | env 키 `VITE_RAFFLE_EVENTS_ADAPTER` · 목업 저장소 |
| **왜** | 권한이 다르다(공개는 비로그인 200, 관리자는 403). 한 포트에 합치면 6개 메서드가 되어 "누가 부르는 것인가" 가 흐려진다 | 응모라는 **feature 단위로** 목업/실서버가 통째로 갈려야 한다 |

**키를 따로 두면 위험한 조합이 생긴다.** 관리자만 실서버에 붙으면 "등록은 성공했는데 목록에
안 보인다" 가 되고, 그게 목업 탓인지 인덱싱 문제인지 API 문제인지 알 수 없다.

### 1-2. 호출이 흐르는 방향

```
관리자 화면 (-381 등록 · -383 추첨) ─── 아직 없다
  │  adminRaffleEventsAdapter 싱글턴만 부른다
  ▼
adminRaffleEventsAdapter.ts ── VITE_RAFFLE_EVENTS_ADAPTER ──┐  ← 공개와 같은 키
        ┌───────────────────────────────────────────────────┤
        ▼ 'http'                                   'mock'   ▼
  HttpAdminRaffleEventsAdapter          MockAdminRaffleEventsAdapter
        │                                                    │
        ▼                                                    │
  api/adminRaffleEventsApi.ts                                │
    · toCreateRaffleEventRequest (폼 → 요청)                  │
    · parse* 로 응답 검증  ◄──── 목업도 같은 파서를 거친다 ─────┤
        │                                                    │
        ▼                                    ┌───────────────┘
  app/api/client.ts                          ▼
                              mockRaffleEventsAdapter 의 rows[]
                              (공개 목록·상세가 읽는 그 배열)
```

### 1-3. BE 엔드포인트와의 대응

| 포트 메서드 | HTTP | 상태 | `AbortSignal` |
|---|---|---|---|
| `createEvent(request)` | `POST /api/v1/admin/raffle-events` | **201** | ❌ |
| `drawEvent(id)` | `POST /api/v1/admin/raffle-events/:id/draw` | **200** | ❌ |

**둘 다 POST 라 `AbortSignal` 이 없다.** 끊어도 서버 처리가 취소되지 않는다 — 등록은
이벤트가 실제로 만들어졌는데 관리자가 모르는 상태가 되고, 추첨은 되돌릴 수 없다.

**추첨은 POST 인데 201 이 아니라 200 이다** (`@HttpCode(HttpStatus.OK)`). 새 자원을 만드는
것이 아니라 기존 이벤트의 상태를 넘기는 동작이라서다.

---

## 2. 티켓 본문과 BE 소스가 어긋난 곳 — BE 를 따랐다

계약을 티켓 요약이 아니라 `be/src/modules/raffle-events/` 소스에서 직접 확인했고, 두 곳이
달랐다.

### 2-1. 추첨 응답에 `opensAt` · `closesAt` 이 더 있다

티켓 계약 요약에서 빠졌지만 `DrawRaffleEventResponseDto` 에 실제로 있다. 파서가 필수로
검증하도록 넣었다 — 빼 두면 나중에 화면이 쓰려 할 때 타입에 없어 헤맨다.

### 2-2. `prize` 에 `description` · `imageUrl` 도 보낼 수 있다 (Q1 로 승인받음)

티켓 🔴 은 `prize: { name, quantity }` 라고만 썼다. 그런데 `CreateRafflePrizeRequestDto` 에
둘이 **선택 필드로 whitelist 되어 있다.**

넣기로 한 이유는 `-373` 이 만든 `RafflePrize` 가 이미 둘을 들고 있고 **공개 상세 화면이 그
값을 그린다**는 것이다. 안 보내면 등록 화면(`-381`)이 입력할 방법이 없어 상세가 영원히
빈칸이 된다.

**티켓 🔴 의 진짜 요지는 `rank` 다.** 그건 보내지 않는다 — `be/src/bootstrap.ts:35` 가
`forbidNonWhitelisted: true` 라 **정의되지 않은 필드는 무시가 아니라 400** 이다.

---

## 3. 코드 — 파일별로 무엇을 왜

### 3-1. `model/types.ts` 에 추가한 타입 6종

| 타입 | 메모 |
|---|---|
| `RaffleEventForm` | 폼 원본값. 날짜·시각이 `<input>` 단위로 쪼개져 있다 |
| `CreateRafflePrizeRequest` | `rank` 가 없다. `description?`·`imageUrl?` 는 선택 |
| `CreateRaffleEventRequest` | `opensAt`·`closesAt` 은 오프셋 붙은 문자열 |
| `CreateRaffleEventResult` | 201 응답. `totalEntries`·`myEntries` 가 없다 — 방금 만들어 셀 것이 없다 |
| `RaffleDrawWinner` | **`userId` 가 있다.** 공개 `RaffleWinner` 에는 없다 |
| `RaffleDrawResult` | 추첨 응답 |

**`RaffleDrawResult` 를 `RaffleResult` 의 별칭으로 두지 않았다.** 셋이 다르다.

| | 공개 `GET /:id/result` | 관리자 `POST /:id/draw` |
|---|---|---|
| 당첨자 | `{ rank, nickname }` — **userId 를 지운다** | `{ userId, nickname, rank }` |
| 집계 | `totalEntries` · `totalWinners` | + **`totalParticipants`**(고유 참여자 수) |
| `myResult` | 있다 | 없다 — 관리자는 당사자가 아니다 |

별칭으로 묶으면 화면이 **없는 필드를 있는 줄 알고** 그리게 된다.

`RafflePrize` 는 기존 것을 재사용했다 — 응답의 상품 모양이 양쪽에서 같다.

### 3-2. `api/adminRaffleEventsApi.ts` — 🔴 날짜 조립이 여기 산다

```ts
function toOffsetIso(date: string, time: string): string {
  return `${date}T${time}:00+09:00`
}
```

`adminBettingEventsApi.ts` 에 **이미 같은 이름·같은 구현**이 있어 그대로 따랐다. 두 관리자
폼이 같은 규율을 쓴다.

**`Date` 를 거쳐 `toISOString()` 하지 않는다.** UTC 로 바뀌어 브라우저 타임존에 따라 값이
흔들리는데 **오류가 나지 않는다** — 관리자가 넣은 시각과 서버가 받는 시각이 조용히
달라진다. 오프셋이 아예 없으면 BE 가 정규식으로 400 을 준다.

**조립을 화면이 아니라 api 계층에 둔 이유**는 소비자가 둘 이상이 될 것이기 때문이다.
화면마다 조립하면 한쪽이 초를 빼먹거나 오프셋을 놓친다.

`toCreateRaffleEventRequest` 가 하는 일 세 가지:

1. 날짜·시각 두 칸을 오프셋 붙은 한 문자열로 합친다
2. `prizeQuantity` 를 문자열 → `number` (금액은 문자열, **수량은 number** 다)
3. **비어 있는 선택 필드는 키 자체를 뺀다** — 빈 문자열을 보내면 `@Length(1, ...)` 에 걸려
   400 이다. *안 보내는 것*과 *빈 값을 보내는 것*이 다르다

`parseRafflePrize` 와 `validateRaffleEventId` 는 `raffleEventsApi.ts` 것을 가져다 썼다.
같은 feature 안이라 배럴을 거치지 않는다.

### 3-3. `adapters/adminRaffleEventsAdapterPort.ts` — 안 넣은 것을 적었다

- **수정·삭제가 없다** — BE 에 엔드포인트가 없다
- **관리자용 목록이 없다** — 공개 목록이 전 상태를 최신순으로 준다. 그걸 그대로 쓴다
- **결과 조회가 없다** — 추첨을 *실행*하는 것과 이미 나온 결과를 *읽는* 것은 다른 동작이다.
  읽기는 공개 포트의 `getResult` 다. 관리자가 결과를 다시 보려고 `drawEvent` 를 부르면 409

### 3-4. 🔴 목업 저장소를 하나로 합쳤다 (Q3 로 승인받음)

**이 티켓에서 가장 큰 변경이다.** `mockRaffleEventsAdapter.ts`(`-373` 파일)를 고쳤다.

**무엇을 바꿨나** — `MockRow` 가 시각을 **상대 분에서 절대 ISO 문자열로** 바꿔 들게 했다.

| | 전 (`-373`) | 후 |
|---|---|---|
| 저장 | `opensAtMin: -3 * DAY` | `opensAt: at(-3 * DAY)` → ISO 문자열 |
| 렌더 | 호출마다 `isoFromNow(min)` 재계산 | `row.opensAt` 그대로 |

**왜 바꿨나.** 관리자 등록은 `"2026-09-20T00:00:00+09:00"` 같은 **절대 시각**을 넘긴다.
이걸 상대 분으로 환산해 저장하면 매 호출 재계산되면서 **관리자가 방금 입력한 시각과 목록에
보이는 시각이 어긋난다**(초 단위로 밀린다). 등록 폼을 확인하는데 값이 미묘하게 다르면
버그인지 아닌지 판단할 수 없다.

**씨앗은 여전히 상대 분으로 적는다.** `seedRows()` 안의 `at(minutes)` 가 한 번만 절대값으로
굳힌다. 고정 문자열로 적으면 며칠 뒤 전부 과거가 되어 "진행 중" 픽스처가 사라진다 —
`-373` 이 상대값을 쓴 원래 이유는 그대로 지켰다.

**새로 노출한 것 두 개** (`mockAdminRaffleEventsAdapter` 만 부른다)

```ts
export function addMockRaffleEvent(input): unknown      // 줄을 넣고 등록 응답 모양을 돌려준다
export function markMockRaffleDrawn(id: string): unknown // DRAWN 으로 바꾸고 추첨 응답 모양을 돌려준다
```

`markMockRaffleDrawn` 이 404·409 를 **직접 던진다.** 판정 근거(`stored`·`closesAt`)가 저장소에
있어서, 밖으로 빼면 같은 조건을 두 벌 쓰게 된다.

**이걸 공유하지 않으면 무슨 일이 나는가.** 관리자 목업이 자기 배열을 들면 등록해도 공개
목록에 안 나타난다. 그러면 `-381` 을 확인할 때 "등록했는데 목록에 없다" 를 보고 **목업 탓인지
버그인지 구분할 수 없다.** `-384` 가 포인트 잔액에서 정확히 이 문제를 고친 티켓이다
(잔액이 두 곳에 있어 베팅해도 내 정보 잔액이 그대로였다).

선례도 있다 — `point-withdrawal/index.ts` 가 `readMockWithdrawalRows` 를 목업끼리 쓰라고
내보낸다.

**덤으로 정정한 것** — 저장소의 당첨자에 `userId` 를 넣었더니 공개 결과가 그걸 흘릴 수
있게 됐다. `getResult` 에서 명시적으로 `{ rank, nickname }` 만 뽑도록 했다. 파서가 어차피
두 칸만 읽지만, **실서버가 안 보내는 값을 목업이 들고 있으면 안 된다.**

### 3-5. `mockAdminRaffleEventsAdapter.ts` — 검증을 BE 와 같은 조건으로

🟡 지시대로 4분기를 낸다.

| 분기 | 재현 |
|---|---|
| 등록 성공 | 기본 |
| **등록 400** | `entryPrice` 가 양의 정수 문자열이 아님 · 오프셋 없음 · `closesAt` 과거 · `opensAt >= closesAt` · 제목·상품명 길이 · 수량 < 1 |
| 추첨 성공 | 마감된 `OPEN` 이벤트 — 픽스처 `10` 번이 그 자리다 |
| **추첨 409** | 마감 전(`12`·`11`) 또는 이미 `DRAWN`(`9`) |

**`details` 를 실어 던지는 것까지 맞췄다.** BE `assertConsistent` 가
`[{ field, reasons }]` 를 `details` 에 넣는다. 화면이 필드별 인라인 오류를 그려야 하는데,
그 경로가 목업에서 한 번도 안 돌면 연동할 때 처음 확인하게 된다.

검사 순서도 BE 와 같다 — **형식(DTO) → 시각 정합성(서비스)**. BE 도 DTO 를 통과한 뒤에
서비스가 선후를 본다.

**403 은 재현하지 않는다.** 목업 인증에 관리자/일반 구분이 없다. 만들려면 가짜 권한
플래그를 새로 세워야 하는데 그건 범위 밖이다. 화면은 `ApiError.code === 'FORBIDDEN'` 으로
받으면 되고 실제 확인은 연동 때 한다. → 6-2 절

### 3-6. Q2 — 죽은 `GET /me` 주석 5곳을 고쳤다

머지 대기 중에 `-409`·`-415` 가 사용자 엔드포인트를 **`GET /users/:userId`** 로 바꿨다
(`be/src/modules/users/*.controller.ts` 가 `@Controller('users/:userId')`).

`-373` 이 남긴 주석이 없는 엔드포인트를 가리키고 있었다. **주석만 바뀌었고 동작 변화는
없다.** 지금 안 고치면 이 티켓의 새 포트 주석에 같은 틀린 문장을 한 벌 더 복사하게 된다.

| 파일 | 줄 | 바뀐 것 |
|---|---|---|
| `raffle-events/adapters/raffleEventsAdapterPort.ts` | 20 · 26 | `GET /me` · `GET /me/entries` |
| `raffle-events/model/types.ts` | 82 · 127 | `GET /me` |
| `auth/adapters/mockPointLedger.ts` | 59 | `GET /me` (내가 `-373` 에서 쓴 문장) |

`grep -rn "GET /me" fe/src` → 0건 확인.

---

## 4. 연동할 때 할 일

공개 계층과 **완전히 같다.** 새 env 키가 없어 추가 작업이 없다.

1. `fe/.env` 의 `VITE_RAFFLE_EVENTS_ADAPTER=mock` → `http`
2. dev 서버 재시작 (Vite 가 `import.meta.env` 를 빌드 시점에 인라인한다)
3. 끝. **공개와 관리자가 함께 갈아탄다**

BE 는 이미 완료돼 있다 (`-200` · `-203`). 오류 코드·문구·검증 조건·검사 순서를 소스에서
맞춰 뒀다.

---

## 5. 검증 결과

```
pnpm --filter @app/shared build   ✅
pnpm --filter fe typecheck        ✅ (tsc -b, 오류 없음)
pnpm --filter fe lint             ✅ (oxlint, 경고 없음)
pnpm fe:build                     ✅ (built in 1.32s)
prettier --write <변경 파일만>     ✅ (mockAdminRaffleEventsAdapter.ts 1개 재포맷)
```

> 티켓 완료 기준은 `typecheck` · `lint` 만 요구하지만, **`-373` 파일 3개를 수정했으므로**
> `fe:build` 까지 돌렸다.

> ⚠️ prettier 가 파일 하나를 재포맷해서 세 명령을 **한 번 더** 돌렸다. 위에 적은 것은
> 커밋할 **최종 상태의 결과**다.

`git status` 확인 — `fe/.env`·`fe/dist/` 는 gitignore 로 빠져 있다.

### 5-1. 리베이스 — `-418` 과 같은 파일을 건드렸다

작업 중 `origin/develop` 이 18커밋 앞서갔다(`95cff15` → `c574cd3`). 리베이스했고
**충돌은 없었다.** 겹친 파일은 하나다.

`fe/src/features/auth/adapters/mockPointLedger.ts` — `-418`(인출 가용액)이
`spendPoints`·`earnPoints` 안에서 `withdrawableBalance` 를 함께 움직이도록 고쳤고, 내
변경은 그 아래 마일리지 블록의 주석 한 줄이라 서로 다른 줄이었다.

**양쪽이 다 살아 있는지 확인했다** — `withdrawableBalance` 조작 3줄과
`readMileageBalance`·`spendMileage`, 그리고 `GET /users/:userId` 주석이 함께 있다.
`grep -rn "GET /me" fe/src` → 0건.

`features/raffle-events` 는 develop 이 건드리지 않았다.

리베이스 후 `pnpm install --frozen-lockfile` → `@app/shared build` → 위 세 명령을 다시
돌려 **최신 develop 기준으로 통과**하는 것을 확인했다.

---

## 6. 아직 안 끝난 것 / 남은 위험

### 6-1. 🔴 런타임으로 한 번도 돌려 보지 못했다

`-373` 과 같다. **화면이 없어 어댑터를 부르는 코드가 존재하지 않고**, dev 서버도 띄우지
못했다(5173 점유). 타입·린트·빌드는 통과했지만 **목업 분기가 실제로 도는 것은 확인되지
않았다.**

`-373` 보다 확인되지 않은 로직이 더 많다 — 저장소 조작(`addMockRaffleEvent` ·
`markMockRaffleDrawn`)과 검증 함수가 새로 들어왔다. `-381`·`-383` 이 처음 확인하는 자리다.

**특히 `-373` 파일을 고쳤다는 점이 위험하다.** 시각 저장 방식을 상대 분 → 절대 ISO 로
바꿨으므로, **공개 목록·상세·투입의 시각 판정이 여전히 맞는지**를 화면이 붙는 날 함께
봐야 한다. 타입은 통과했지만 `hasPassed()` 의 경계 동작은 눈으로 못 봤다.

### 6-2. 🟡 403 이 목업에서 한 번도 안 난다

완료 기준의 "403·409 가 화면에서 구분 가능한 에러로 올라온다" 를 **코드가 구분된다**는
뜻으로 읽고 구현했다 — 409 는 목업이 내고, 403 은 `ApiError.code` 로 구분할 수 있게만 해
뒀다.

**목업으로 403 경로를 볼 수 없다.** 관리자 화면에 일반 회원이 들어왔을 때의 안내 문구는
연동 후에 처음 확인된다. 목업 인증에 권한 개념을 넣는 것은 별도 작업이다.

### 6-3. 🟡 `fe:build` 가 env 키를 검증하지 못했다

`-373` 과 같은 이유다. 아무도 `adminRaffleEventsAdapter` 를 import 하지 않아 그 모듈이
번들에서 빠진다. env 가 없어도 지금은 앱이 뜬다.

다만 **키가 이미 `-373` 에서 공유되고 있어 팀에 새로 전달할 것은 없다.**

### 6-4. 🟡 목업 추첨의 당첨자는 가짜 닉네임이다

`markMockRaffleDrawn` 이 `당첨자1` · `당첨자2` 를 만든다. 실제 참여자 목록이 목업에 없어
(엔트리를 사람 단위로 세지 않는다) 이름을 만들 근거가 없다.

`totalParticipants` 도 픽스처에 손으로 적은 값이라 `totalEntries` 와 정합성이 느슨하다 —
투입 목업이 늘리는 것은 `myEntries` 뿐이고 `participants` 는 그대로다. 추첨 화면이
"참여자 N명 중 M명 당첨" 을 그릴 때 숫자가 어색할 수 있다. `-383` 에서 필요하면 그때
맞춘다.

### 6-5. 범위 밖으로 남긴 것

| 남긴 것 | 어디로 |
|---|---|
| 관리자 등록 화면 | `-381` |
| 관리자 추첨 실행 화면 | `-383` |
| 공개 화면 4종 | `-375` `-376` `-377` `-380` |
| 이벤트 수정·삭제 | BE 에 엔드포인트가 없다 |
| 목업 권한 구분(403) | 6-2 절 |
| `formatMileage` 사본 | 화면이 없어 소비자가 없다 |
| `API_PREFIX` 상수화 | `/api/v1` 이 10개 파일이 됐다. 별도 chore |
| `mockPointLedger` 파일명 | 두 화폐를 다루지만 이름은 그대로 |

### 6-6. 백엔드에 확인할 것 — 없음

계약을 소스에서 직접 확인했다. `-373` 에서 남긴 두 질문(`status` 에 "시작 전" 이 없는 것 ·
`CLOSED` 가 파생값인 것)은 Jira 댓글로 이미 올려 뒀고, 이 티켓도 같은 전제로 구현했다.
