# S15P21A503-374 — 관리자 응모 API·어댑터 계층 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-374](https://ssafy.atlassian.net/browse/S15P21A503-374) |
| 유형 · 우선순위 · SP | 작업 · High · 2 |
| 상위 에픽 | [S15P21A503-98](https://ssafy.atlassian.net/browse/S15P21A503-98) `[DEV] 2.0 관리자가 응모 이벤트를 등록한다` |
| 스토리 링크 | `implements` [S15P21A503-142](https://ssafy.atlassian.net/browse/S15P21A503-142) `Slice 2.0.1 응모 이벤트와 상품을 등록한다` |
| 선행 | `is blocked by` [S15P21A503-373](https://ssafy.atlassian.net/browse/S15P21A503-373) — **완료·머지됨** (`95cff15`) |
| 이 티켓이 막는 것 | `blocks` `-381`(등록 화면) · `-383`(추첨 실행 화면) |
| 담당 · 상태 | 임지영 · `진행 중`으로 바꿀 예정 |
| 브랜치 | `feature/S15P21A503-374-admin-raffle-adapter` (`origin/develop` `c574cd3` 기준. `95cff15` 에서 시작해 리베이스) |

**완료 기준 (티켓)**

> - 두 호출이 목업·HTTP 양쪽에서 같은 port 로 동작한다
> - 403 · 409 가 화면에서 구분 가능한 에러로 올라온다
> - `pnpm --filter fe typecheck` · `lint` 통과

---

## 1. 왜 이 작업이 필요한가

`-373` 이 **공개** 쪽(조회 3 + 투입 1)을 깔았다. 응모 이벤트를 **만들고 추첨을 돌리는** 쪽은
아직 없다. 그게 없으면 목업에서도 이벤트가 늘 4개로 고정이고, 추첨 완료 상태는 픽스처로
박아 둔 한 건뿐이다.

화면 두 개(`-381` 등록 · `-383` 추첨 실행)가 이 계층 위에 올라온다.

### 1-1. 공개 계층과 왜 파일을 나누는가

같은 도메인이지만 **부르는 사람과 권한이 다르다.** 공개는 비로그인도 200이고, 관리자는
`AdminGuard` 를 통과해야 한다(403). `betting-events` 가 이미 같은 이유로
`adminBettingEventsApi.ts` / `publicBettingEventsApi.ts` 로 나눠 두었고, 그 짝을 그대로 따른다.

**어댑터 싱글턴도 따로 둔다.** 공개 화면과 관리자 화면이 같은 싱글턴을 쓰면 목업 전환이
함께 묶이고, 포트 하나가 6개 메서드로 부푼다.

**단 env 키는 새로 만들지 않는다** (🔴). `VITE_RAFFLE_EVENTS_ADAPTER` 하나를 두 싱글턴이
같이 읽는다 — 응모라는 feature 단위로 목업/실서버가 통째로 갈린다.

---

## 2. 현재 상태

### 있는 것 (`-373` 이 깐 것)

```
fe/src/features/raffle-events/
├─ index.ts · model/types.ts · api/raffleEventsApi.ts
└─ adapters/  raffleEventsAdapterPort · http · mock · raffleEventsAdapter
```

`RafflePrize` · `RaffleEvent` · `RaffleWinner` 타입과 `parseRafflePrize` 파서가 이미 있다.
**이 티켓은 그걸 재사용한다.** 같은 모양을 두 벌 두면 한쪽만 고쳐지는 날이 온다.

### 없는 것

관리자 API 파일 · 포트 · 어댑터 3종 · `CreateRaffleEventRequest` · `RaffleDrawResult` 타입.

### ⚠️ 머지 대기 중에 바뀐 것 — `GET /me` 가 사라졌다

`-409` · `-415` 가 사용자 엔드포인트를 **`GET /users/:userId`** 로 바꿨다
(`be/src/modules/users/*.controller.ts` 가 `@Controller('users/:userId')`).

`-373` 이 남긴 주석 **4곳**과 내가 `mockPointLedger.ts` 에 더한 주석 **1곳**이 죽은
엔드포인트를 가리킨다. → 6-2 절 (열린 질문)

| 파일 | 줄 |
|---|---|
| `raffle-events/adapters/raffleEventsAdapterPort.ts` | 20 · 26 |
| `raffle-events/model/types.ts` | 82 · 127 |
| `auth/adapters/mockPointLedger.ts` | 59 |

---

## 3. API 계약 — BE 소스로 확인 완료

`be/src/modules/raffle-events/admin-raffle-events.controller.ts` 를 직접 읽었다.
`@Controller('admin/raffle-events')` + `@UseGuards(AdminGuard)`.

### 3-1. `POST /api/v1/admin/raffle-events` — 201

```jsonc
// 요청
{
  "title": "9월 KBO 굿즈 응모",
  "opensAt": "2026-09-05T00:00:00+09:00",   // ⚠️ UTC 오프셋 필수
  "closesAt": "2026-09-12T00:00:00+09:00",
  "entryPrice": "100",                       // 양의 정수 문자열
  "prize": { "name": "KBO 구단 굿즈 세트", "quantity": 3 }
}
// 응답 201 — 체인을 안 거쳐서 접수증이 아니라 완성된 이벤트가 온다
{ "id", "title", "status": "OPEN", "opensAt", "closesAt", "entryPrice", "prize", "createdAt" }
```

**🔴 시각에 오프셋이 없으면 400 이다.** DTO 가 정규식으로 막는다.

```ts
const UTC_OFFSET_SUFFIX = /(?:Z|[+-]\d{2}:\d{2})$/;
```

`Date` 를 거쳐 `toISOString()` 하면 `Z` 로 나가긴 하지만 **UTC 로 바뀌어 브라우저 타임존에
따라 값이 흔들린다** — 관리자가 넣은 시각과 서버가 받는 시각이 달라지는데 오류가 나지 않는다.

**🔴 정의되지 않은 필드는 400 이다.** `be/src/bootstrap.ts:35` 가
`whitelist: true, forbidNonWhitelisted: true`. `prize.rank` 를 보내면 거절된다.

> 📌 **티켓 본문이 한 곳 불완전하다.** 티켓은 `prize: { name, quantity }` 라고만 썼는데,
> DTO 에는 `description?` · `imageUrl?` 도 **whitelist 에 들어 있다**(선택). → 6-1 절

### 3-2. `POST /api/v1/admin/raffle-events/:id/draw` — **200** (201 아님)

`@HttpCode(HttpStatus.OK)` 가 붙어 있다.

```jsonc
{
  "id", "title", "status": "DRAWN",
  "opensAt", "closesAt",              // ⚠️ 티켓 계약 요약에 빠져 있다. 실제로는 온다
  "randomValue", "formula", "drawnAt",
  "prize": { ... },
  "totalParticipants", "totalEntries", "totalWinners",
  "winners": [{ "userId", "nickname", "rank" }]
}
```

**공개 결과(`RaffleResult`)와 다른 점 두 가지**

| | 공개 `GET /:id/result` | 관리자 `POST /:id/draw` |
|---|---|---|
| 당첨자 | `{ rank, nickname }` — **userId 를 지운다** | `{ userId, nickname, rank }` — userId 가 온다 |
| 집계 | `totalEntries` · `totalWinners` | + **`totalParticipants`**(고유 참여자 수) |
| `myResult` | 있다 | 없다 (관리자는 당사자가 아니다) |

그래서 `RaffleDrawResult` 를 `RaffleResult` 의 별칭으로 두지 않고 **따로 정의한다.**

### 3-3. 오류

```
400 검증 실패 (VALIDATION_FAILED, details 에 필드별 사유)
401 토큰 없음·만료      403 관리자가 아님 (FORBIDDEN)
404 없는 이벤트         409 마감 전 추첨 · 이미 추첨됨
```

추첨의 **명단 고정 기준은 `closesAt` 이다.** `CLOSED` 는 저장되지 않는 파생값이라
`closesAt <= now` 를 직접 비교한다. 마감 전이면 409.

---

## 4. 무엇을 할 것인가

```
fe/src/features/raffle-events/
├─ model/types.ts                              ← 타입 4개 추가 (기존 것 안 건드림)
├─ api/adminRaffleEventsApi.ts                 ← 새로
├─ adapters/
│  ├─ adminRaffleEventsAdapterPort.ts          ← 새로
│  ├─ httpAdminRaffleEventsAdapter.ts          ← 새로
│  ├─ mockAdminRaffleEventsAdapter.ts          ← 새로
│  ├─ adminRaffleEventsAdapter.ts              ← 새로 (env 분기)
│  └─ mockRaffleEventsAdapter.ts               ← 목업 저장소 공유용 export 추가 (6-3 절)
└─ index.ts                                    ← adminRaffleEventsAdapter export 추가
```

**env 키·`.env.example` 변경 없음.**

### 4-1. `model/types.ts` 에 추가할 타입

| 타입 | 내용 |
|---|---|
| `RaffleEventForm` | 화면 폼 원본값. 날짜·시각이 `<input>` 단위로 쪼개져 있다 |
| `CreateRaffleEventRequest` | 요청 바디. `opensAt`·`closesAt` 은 조립된 문자열 |
| `CreateRaffleEventResult` | 201 응답. 완성된 이벤트 |
| `RaffleDrawWinner` · `RaffleDrawResult` | 추첨 응답. `userId` 가 있고 `totalParticipants` 가 있다 |

`RafflePrize` 는 **기존 것을 그대로 쓴다.** 응답의 상품 모양이 공개 쪽과 같다.

### 4-2. `api/adminRaffleEventsApi.ts` — 날짜 조립이 여기 산다

`adminBettingEventsApi.ts:33` 의 `toOffsetIso` 를 그대로 따른다. **화면이 아니라 api 계층이
문자열을 만든다** — 오프셋을 빠뜨리면 400 인데 화면마다 조립하면 두 화면에서 각자 틀린다.

```ts
function toOffsetIso(date: string, time: string): string {
  return `${date}T${time}:00+09:00`
}
export function toCreateRaffleEventRequest(form: RaffleEventForm): CreateRaffleEventRequest
```

`betting-events` 와 같은 이름·같은 구조라 두 관리자 폼이 같은 규율을 따른다.

호출 2개 — **둘 다 POST 라 `AbortSignal` 을 받지 않는다** (🔴).
파서 2개(`parseCreateRaffleEventResult` · `parseRaffleDrawResult`)는 목업이 쓰도록 `export`.

`validateRaffleEventId` 와 `parseRafflePrize` 는 **`raffleEventsApi.ts` 것을 import 한다.**
같은 feature 안이라 배럴을 거치지 않는다.

### 4-3. 포트

```ts
export interface AdminRaffleEventsAdapter {
  createEvent(request: CreateRaffleEventRequest): Promise<CreateRaffleEventResult>
  drawEvent(id: string): Promise<RaffleDrawResult>
}
```

주석에 **안 넣은 것**을 적는다(`mileageAdapterPort.ts` 방식): 수정·삭제 API 가 BE 에 없다 ·
관리자용 목록은 공개 목록(`raffleEventsAdapter.getAll`)을 그대로 쓴다 · 공개 결과 조회와
추첨 실행을 한 포트에 섞지 않는다.

### 4-4. `mockAdminRaffleEventsAdapter.ts`

🟡 지시대로 4가지를 낸다. `-373` 목업과 같은 규율(백엔드 문구 그대로, 검사 순서 동일).

| 분기 | 재현 방법 |
|---|---|
| 등록 성공 | 기본 |
| 등록 400 | `entryPrice` 가 양의 정수 문자열이 아니거나 `closesAt <= opensAt` — **BE 와 같은 조건** |
| 추첨 성공 | 마감된 `OPEN` 이벤트 (픽스처 `10` 번) |
| 추첨 409 | 마감 전(`12`·`11`) 또는 이미 `DRAWN`(`9`) |

403 은 목업에서 **재현하지 않는다** — 목업 인증에 관리자/일반 구분이 없다. 화면은
`ApiError.code === 'FORBIDDEN'` 으로 받으면 되고, 실제 확인은 연동 때 한다.
(완료 기준 "403·409 가 구분 가능한 에러로 올라온다" 는 **코드가 구분된다**는 뜻으로 읽었다.
목업으로 403 을 만들려면 가짜 권한 플래그를 새로 만들어야 하는데 그건 범위 밖이다.)

### 4-5. `adminRaffleEventsAdapter.ts`

`raffleEventsAdapter.ts` 와 **같은 env 키를 읽고 같은 문구로 던진다.**

---

## 5. 검증

`-373` 과 같다. 화면이 없어 브라우저로 볼 것이 없다.

| # | 단계 | 확인 |
|---|---|---|
| 1 | 타입 | `pnpm --filter fe typecheck` — MR 직전 한 번 |
| 2 | 린트 | `pnpm --filter fe lint` — 한 번 |
| 3 | 빌드 | `pnpm fe:build` — **env 키를 안 건드렸으니 티켓은 요구하지 않는다.** 다만 `-373` 파일을 수정하므로 한 번 돌린다 |
| 4 | 목업이 파서를 거치는가 | 목업 코드에 `parse*` 호출이 있는지 눈으로 |

⚠️ `pnpm fe:dev` 는 띄우지 않는다 (5173 점유). **런타임 확인 없이 끝난다** — `-373` 과 같다.

---

## 6. 열린 질문 — 답을 받고 코드를 쓴다

### 6-1. `prize.description` · `imageUrl` 을 요청에 넣을 것인가 (결정 필요)

티켓 🔴 은 `prize: { name, quantity }` 라고 썼다. 그런데 **BE DTO 는 둘을 선택 필드로
받는다**(`CreateRafflePrizeRequestDto`), 그리고 `-373` 의 `RafflePrize` 는 이미 둘을 들고
있어 **공개 상세 화면이 그 값을 그린다.**

**(A) 선택 필드로 넣는다 — 추천**
- 안 넣으면 등록 화면(`-381`)이 설명·이미지를 입력할 방법이 없고, 공개 상세는 영원히
  `null` 만 그린다. `-381` 이 이 파일을 다시 열게 된다
- BE 가 이미 받는다. 새 계약을 요청하는 것이 아니다

**(B) 티켓대로 두 칸만 보낸다**
- 티켓 문구에 정확히 맞는다. 대신 위 문제가 `-381` 로 넘어간다

→ **(A) 를 권한다.** 티켓 🔴 의 진짜 요지는 *"`rank` 를 보내지 마라"* 로 읽힌다.
`rank` 는 넣지 않는다(400).

### 6-2. `-373` 의 죽은 `GET /me` 주석 5곳을 여기서 고칠 것인가 (결정 필요)

2절 표. 주석만 바뀌는 5줄이고 동작 변화가 없다.

- **여기서 고친다** — 4곳이 이 티켓이 건드리는 feature 안이고, 새로 쓸 포트 주석도 같은
  문장을 쓰게 된다. 지금 안 고치면 **틀린 문장을 한 벌 더 복사**하게 된다
- **별도 `chore/` 로 뺀다** — 티켓 범위에 충실하다. 대신 그때까지 잘못된 안내가 남는다

→ **여기서 고치는 쪽을 권한다.** 커밋은 `docs:` 로 분리해 리뷰에서 섞이지 않게 한다.
(`mockPointLedger.ts:59` 는 `features/auth` 지만 **내가 `-373` 에서 쓴 문장**이다.)

### 6-3. 관리자 목업이 공개 목업과 같은 저장소를 쓸 것인가 (결정 필요)

**(A) 공유한다 — 추천.** `mockRaffleEventsAdapter.ts` 가 `addMockRaffleEvent` ·
`markMockRaffleDrawn` 을 export 하고 관리자 목업이 그걸 부른다.
- 등록하면 **공개 목록에 실제로 나타나고**, 추첨을 돌리면 그 이벤트가 `DRAWN` 으로 바뀌어
  결과 조회가 된다. `-381`·`-383` 을 목업만으로 끝까지 확인할 수 있다
- 선례가 있다 — `point-withdrawal/index.ts` 가 `readMockWithdrawalRows` 를 목업끼리
  쓰라고 내보낸다
- **`-384` 의 교훈이기도 하다**: 같은 세계에 상태가 두 벌 생기면 한쪽만 갱신된다

**(B) 관리자 목업이 자기 배열을 갖는다 — 반대한다.** 등록해도 목록에 안 나타난다.
"등록했는데 목록에 없다" 를 목업 탓인지 버그인지 구분할 수 없게 된다.

→ **(A).** 다만 `mockRaffleEventsAdapter.ts`(`-373` 파일)를 수정하게 되므로 확인받는다.

---

## 7. 하지 않을 것

- **화면** — `-381` `-383` 소관. 라우트·`routePaths` 안 건드린다
- **새 env 키** — 🔴. `VITE_RAFFLE_EVENTS_ADAPTER` 를 공유한다
- **`.env` · `.env.example`** — 변경 없음. 팀 전달 사항도 없다
- **403 목업 재현** — 4-4 절
- **이벤트 수정·삭제** — BE 에 엔드포인트가 없다
- **관리자 전용 목록 API** — BE 에 없다. 공개 목록을 그대로 쓴다
- **`formatMileage` 사본** — 화면이 없어 소비자가 없다
- **`API_PREFIX` 상수화** — 별도 chore 로 남아 있다
