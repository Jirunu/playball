# S15P21A503-337 · -339 — 수령 실행 흐름 구현 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-337](https://ssafy.atlassian.net/browse/S15P21A503-337) `[FE] 수령 API 연동 계층 구현`<br>[S15P21A503-339](https://ssafy.atlassian.net/browse/S15P21A503-339) `[FE] 지갑 서명 수령 제출 흐름 구현` |
| 계획서 | [`docs/plan/frontend/S15P21A503-337-claim-flow.md`](../../plan/frontend/S15P21A503-337-claim-flow.md) |
| 브랜치 | `feature/S15P21A503-337-claim-flow` (`develop` 기준) |
| 결과 | **적중자가 자기 지갑으로 배당을 직접 수령하는 경로가 프론트에 생겼다.** 새 feature `features/claims` 와 화면 하나(`/me/bets/:eventId/claim`), 내 참가 내역의 진입 링크. 목업으로 8개 분기를 전부 눌러 확인했고 실서버 연동은 아직 하지 않았다. |

---

## 0. 개념 — 이 문서에 계속 나오는 것들

**수령(claim)** — 정산이 끝난 뒤 컨트랙트에 예치된 배당을 사용자가 **직접 가져가는** 것.
관리자가 일괄 지급하지 않는다(pull 방식). 취소된 경기에서는 같은 경로로 **원금이 환불**된다.

**두 번 왕복** — 충전·베팅·인출과 같은 모양이다.

```
① POST /api/v1/claims/intents      서버가 서명할 문서를 통째로 만들어 준다 (저장 없음)
② 지갑이 그 문서에 서명             MetaMask
③ POST /api/v1/claims              서명을 실어 접수 → 202 접수증
④ GET /api/v1/me/claims/{eventId}  CLAIMED 로 바뀌기를 지켜본다 (3초 간격·60초 상한)
```

왜 서버가 문서를 만드나 — 서명 대상에 **온체인 이벤트 번호**와 **마켓 컨트랙트 주소**가 들어가는데
프론트는 둘 다 모른다. 틀린 값으로도 서명은 정상적으로 만들어지고, 실패는 수십 초 뒤 온체인
거절로만 드러난다. 그래서 이 계층의 규율은 하나다 — **발급 응답을 손대지 않고 그대로 나른다.**

**③ 이 성공해도 돈은 아직 안 왔다.** 202 는 "체인으로 보냈다" 까지다. `claimedAt` 이 찍히는 것은
인덱서가 온체인 `Claimed`/`Refunded` 로그를 받은 뒤다.

**수령 상태 5종** — 서버가 계산해 내려주는 파생값이다. 프론트가 판정하지 않는다.

| 값 | 뜻 | 화면 |
|---|---|---|
| `PENDING_SETTLEMENT` | 결과 대기 | 버튼 없음. **폴링하지 않는다** |
| `CLAIMABLE` | 받을 수 있다 | 수령 버튼 |
| `CLAIMING` | 보냈고 확정 대기 | **이때만 폴링** |
| `CLAIMED` | 완료 | 잔액 재조회 |
| `NOTHING_TO_CLAIM` | 미적중·적중자 0명 | 버튼 없음, 종결 |

---

## 1. 구조 — 무엇이 어디에 생겼나

### 1-1. 새 파일 (전부 신규, `fe/src/features/claims/`)

```
features/claims/
├─ index.ts                      배럴 — claimsAdapter · ClaimPage · CLAIM_STATUSES · 타입
├─ model/types.ts                요청/응답 타입 · CLAIM_STATUSES 5종 · CLAIM_ERROR_CODES 4종
├─ api/claimsApi.ts              3개 호출 + 파서 3개
├─ adapters/
│  ├─ claimsAdapterPort.ts       인터페이스 (createIntent · submitClaim · getClaim)
│  ├─ httpClaimsAdapter.ts
│  ├─ mockClaimsAdapter.ts       경기 번호로 8개 분기를 재현
│  └─ claimsAdapter.ts           VITE_CLAIMS_ADAPTER 분기 (모르는 값이면 throw)
├─ lib/
│  ├─ toSubmitRequest.ts         문서 + 서명 → 접수 요청
│  └─ formatPoint.ts             표시용 천 단위
└─ components/ClaimPage.tsx      수령 확인·제출·결과 화면
```

### 1-2. 고친 파일

| 파일 | 무엇을 |
|---|---|
| `fe/.env.example` · `fe/.env` | `VITE_CLAIMS_ADAPTER=mock` |
| `fe/Dockerfile` | 같은 키를 `ARG`·`ENV` 에 추가 (`-318` 이 만든 자리) |
| `app/routePaths.ts` | `claim: '/me/bets/:eventId/claim'` · `claimPath()` |
| `app/routes.tsx` | 라우트 등록 (`AuthRouteGuard` 안) |
| `app/api/client.ts` | `ERROR_MESSAGES` 에 `CLAIM_*` 4종 |
| **`features/bets/model/types.ts`** | `MyBet` 에 `claimStatus` **한 필드** |
| **`features/bets/api/betsApi.ts`** | `parseMyBet` 에 같은 필드 (모르는 값이면 `null`) |
| **`features/bets/components/MyBetsPage.tsx`** | 수령 링크 **한 줄** |
| **`features/bets/adapters/mockBetsAdapter.ts`** | 씨앗에 `claimStatus` |

> 굵게 표시한 넷은 **이현우가 `-343`~`-347` 로 동시에 고치고 있는 파일**이다. 그래서 커밋을
> 따로 뗐다(§4). 금액·정산 종류·수령 완료 배지는 손대지 않았다 — 전부 그쪽 몫이다.

### 1-3. 화면 흐름

```
내 참가 내역  ──(claimStatus 가 CLAIMABLE·CLAIMING·CLAIMED 일 때만 링크)──▶  /me/bets/:eventId/claim
                                                                              │
                        ┌─────────────────────────────────────────────────────┘
                        ▼
             getClaim(eventId) 으로 상태를 읽고 갈린다
                        │
   PENDING_SETTLEMENT ──┼── NOTHING_TO_CLAIM        (버튼 없음. 문구로 끝)
                        │
                   CLAIMABLE ── [수령 버튼] ─▶ 발급 → 서명 → 접수(202)
                        │                                    │
                    CLAIMING ◀──────────────────────────────┘
                        │  3초 폴링 (60초 상한)
                     CLAIMED ─▶ GET /me 로 잔액 재조회
```

---

## 2. 코드 — 왜 그렇게 썼나

### 2-1. `model/types.ts` — 상태 5종을 FE 가 들고 있는 이유

`@app/shared` 에 올리지 않았다. **DB 에 저장되는 값이 아니라 응답 시점에 계산되는 파생값**이고,
공유 패키지는 양쪽이 같은 값을 저장·대조하는 도메인 enum 만 담는다는 규칙을 백엔드가 세웠다
(`be/src/modules/claims/claim-status.ts` 주석). 그래서 FE 가 같은 목록을 들고 런타임에 검증한다.

`payoutAmount` 는 `string | null` 로 나른다. **`null`(정산 전)과 `"0"`(받을 것 없음)의 뜻이 다르다.**
`?? '0'` 로 뭉개면 결과가 안 나온 경기에 "받을 배당 없음" 이 뜬다.

### 2-2. `api/claimsApi.ts` — 파서가 값을 다듬지 않는다

`nonce` 를 정규화하거나 `deadline` 을 `Date` 로 바꾸는 순간 서명이 깨진다. 파서가 하는 일은
"받은 그대로 써도 되는 모양인가" 확인뿐이다. `types` 의 `EIP712Domain` 도 빼지 않는다 —
`eth_signTypedData_v4` 가 요구한다.

`ClaimTxReceipt.nonce` 는 `String()` 으로 정규화한다. 이 값은 **릴레이어 계정의 전송 순번**이고
요청에 실은 서명 논스(비트맵 논스)와 다르다 — 이름이 같아 헷갈리기 쉬워 타입 주석에 적어 두었다.

### 2-3. `lib/toSubmitRequest.ts` — 유일하게 문서에서 안 가져오는 값

`eventId` 만 화면이 준 값을 쓴다. 문서의 `message.eventId` 는 **온체인 번호**이고 접수 요청이
받는 것은 **DB 기본키**다. 문서 값을 그대로 쓰면 서버가 그 번호로 우리 DB 를 뒤지다 404 를 낸다.
베팅(`features/bets/lib/toSubmitRequest.ts`)이 같은 이유로 같은 모양이다.

### 2-4. `components/ClaimPage.tsx`

- **중복 제출 차단** — `useRef` 로 진입 시 처리 상태를 한 번 더 본다(코드 규칙 8). 버튼
  `disabled` 만으로는 React state 갱신 전 두 번째 클릭을 못 막는다. 컨트랙트가 `AlreadyClaimed`
  로 최종 방어를 하지만, 두 번째 트랜잭션은 가스를 태우고 화면에는 원인 모를 실패로 남는다.
- **서명 거절은 오류가 아니다** — `SIGNATURE_REJECTED` 는 빨간 문구 없이 원래 자리로 되돌린다.
- **서명 창이 열린 사이 계정을 바꾼 경우** — `recoverTypedDataSigner` 로 대조해 **접수를 아예
  보내지 않는다.**
- **접수증의 `txHash` 를 화면에 직접 넣지 않는다** — 곧바로 상태를 다시 읽으면 `CLAIMING` 과
  `claimTxHash` 가 같은 출처에서 함께 오고, 폴링도 그 값을 갱신한다. 두 출처가 같은 것을
  말하지 않게 한다.
- **폴링 상한을 횟수가 아니라 경과 시간으로 잰다** — 브라우저가 숨겨진 탭의 타이머를 조여서
  횟수로 세면 다른 탭을 보는 동안 상한이 몇 배로 늘어난다.
- **상한에 닿아도 실패로 단정하지 않는다** — "처리가 지연되고 있습니다" 로 안내하고
  `상태 다시 확인` 버튼을 연다.
- **502 만 다르게 말한다** — 그때는 트랜잭션이 이미 나갔을 수 있어 "수령되지 않았습니다" 라고
  쓰면 사용자가 없는 사실을 믿는다. 409·422 는 되돌아갔거나 보내지 않은 것이라 "잔액도
  그대로입니다" 라고 단정한다.
- **다시 눌러도 소용없는 실패에서 버튼 문구가 바뀐다** — `지금은 수령할 수 없습니다`.
  잠긴 버튼에 "다시 시도" 라고 적혀 있으면 고장처럼 보인다.

### 2-5. `mockClaimsAdapter.ts` — 경기 번호로 분기를 고른다

실서버로는 `CLAIM_CHAIN_REJECTED` 나 폴링 상한을 볼 수 없다(정산 로그와 프로젝션의 시차를
노리거나 인덱서를 멈춰야 한다). 그런데 수령은 **돈이 오지 않았는데 왔다고 말하면 안 되는**
흐름이라 그 분기가 한 번도 확인되지 않은 채 배포되는 것이 더 위험하다. 인출 목업이 금액
끝자리로 하던 일을 여기서는 경기 번호로 한다.

| eventId | 재현 |
|---|---|
| `56` | 정상 수령 → 두 번째 조회에서 `CLAIMED` |
| `40` / `39` / `38` | 이미 `CLAIMED` / `NOTHING_TO_CLAIM` / 이미 `CLAIMING` |
| `37` / `36` / `35` | 접수 409 이미 수령 / 409 체인 되돌림 / 502 결과 불명 |
| `34` | 접수 후 영원히 `CLAIMING` → 폴링 상한 |
| `33` / `32` | 발급 409 미정산 / 422 받을 것 없음 |
| `57`·`55`·`54` | 404 — 확정되지 않은 베팅이라 수령이 성립하지 않는다 |

`mockBetsAdapter` 의 씨앗도 같은 번호에 같은 상태를 넣었다. 목록의 링크와 들어간 화면이
어긋나면 목업으로 확인하는 의미가 없다.

---

## 3. 검증 결과

`VITE_CLAIMS_ADAPTER=mock` · dev 서버(5173) · 브라우저에서 직접 확인했다.

| # | 확인한 것 | 결과 |
|---|---|---|
| 1 | 내 참가 내역에 수령 링크 | `CLAIMABLE`·`CLAIMING`·`CLAIMED` 세 행에만 각각 다른 문구로 붙는다 |
| 2 | 정상 수령 (56) | 수령 → `수령을 처리하고 있습니다` + tx 해시 → 약 6초 뒤 `수령이 완료되었습니다`, **현재 포인트 12,000 P 재조회** |
| 3 | 이미 수령 (37) | `이미 수령한 건입니다.` + `수령은 이루어지지 않았고 잔액도 그대로입니다.` · 버튼 잠김 |
| 4 | 체인 되돌림 (36) | `체인이 수령 요청을 되돌렸습니다.` · **다시 시도 가능**(잠기지 않음) |
| 5 | 전송 실패 502 (35) | `처리 결과를 확인하지 못했습니다…` · 수령 버튼 잠김 + `상태 다시 확인` 노출 |
| 6 | 미적중 (39) | `수령할 배당이 없습니다` · 버튼 없음 · 0 P 에 "(예정)" 안 붙음 |
| 7 | 정산 전 (30) | `아직 결과를 기다리는 중입니다` · 금액 자리에 `아직 정해지지 않았습니다` · 폴링 없음 |
| 8 | 확정 안 된 베팅 (57) | `수령할 수 있는 베팅이 없습니다.` (404 화면) |
| 9 | 폴링 상한 (34) | 60초 뒤 `처리가 지연되고 있습니다. 실패한 것은 아니며…` + `상태 다시 확인` |
| 10 | 연속 클릭 | 두 번 눌러도 오류·상태 전이가 한 번만 일어난다 |
| 11 | 지갑 미연결 | 수령 버튼 잠김 + 안내 문구 |
| 12 | 375px | 한 칸으로 떨어지고 가로 스크롤 없음 |

정적 검사 (MR 직전 1회씩):

```
pnpm --filter fe typecheck   통과
pnpm --filter fe lint        통과 (oxlint, 경고 0)
pnpm fe:build                통과 (330 modules, 474.23 kB)
```

---

## 4. 커밋을 나눈 이유

`features/bets` 를 건드리는 커밋을 따로 뗐다. 이현우가 `-343`~`-347` 에서 같은 파일 넷을
고치고 있어, 그쪽 MR 이 먼저 머지되면 **그 커밋 하나만 리베이스하거나 버리면 된다.**
`features/claims` 쪽은 전부 신규 파일이라 충돌하지 않는다.

Jira `-343` 에 코멘트로 알려 두었다 — 그 티켓 설명의 *"BE 에 수령 가능액 조회 API 가 아직
없다"* 는 `claims` 모듈을 못 본 것이고, `GET /me/claims` 가 `payoutAmount`·`claimStatus` 를
이미 준다.

---

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. 🔴 팀원에게 전달해야 할 환경 변수

`.env` 는 gitignore 라 **이 브랜치를 받은 사람은 앱이 로드되지 않는다**(어댑터가 던진다 — 의도된
동작이다). 아래 문구를 그대로 팀에 전달한다.

> FE 환경 변수가 하나 늘었습니다. `fe/.env` 에 아래 한 줄을 추가해 주세요.
> ```dotenv
> VITE_CLAIMS_ADAPTER=mock
> ```
> 없으면 앱이 로드되지 않고 콘솔에 `VITE_CLAIMS_ADAPTER 값이 올바르지 않습니다` 가 뜹니다.
> Vite 는 `.env` 를 빌드 시점에 인라인하므로 **dev 서버를 재시작**해야 합니다.
> 배포는 `fe/Dockerfile` 에 `ARG`/`ENV` 를 이미 추가해 두었고 기본값은 `http` 입니다.

### 5-2. 실서버 연동은 확인하지 못했다

`VITE_CLAIMS_ADAPTER=http` 로 끝까지 도는지는 **정산된 데이터가 필요해** 체인·인덱서·백엔드를
모두 띄워야 한다. 이번 브랜치에서 하지 않았다. 계약은 BE 코드(DTO·컨트롤러)를 직접 읽고 맞췄다.

### 5-3. `claimStatus` 한 줄 충돌이 예정돼 있다

이현우가 `-343` 에서 `parseMyBet` 에 같은 필드를 추가하면 머지에서 한 줄이 부딪힌다.
그때는 **이쪽을 버리고 그쪽을 쓴다** — 화면 표시는 원래 그쪽 범위다.

### 5-4. 목업의 폴링 카운터가 StrictMode 에 민감하다

`getClaim` 은 조회할 때마다 카운터를 하나 깎아 확정으로 넘긴다. 개발 모드의 StrictMode 이중
호출 때문에 `38`(이미 `CLAIMING`)은 들어가자마자 `CLAIMED` 로 보인다. **목업 전용 문제**이고
실서버에는 없다. 전이 자체는 `56` 에서 확인했다.

### 5-5. 티켓 설명 두 줄이 낡았다 (정정)

`-337` 설명의 *"BE `-196` 이 진행 중이라 응답 스키마가 확정 전이다"* 는 사실이 아니다.
`be/src/modules/claims/` 는 완성돼 있었고, 이 작업은 그 계약을 그대로 따랐다. 티켓을 만들던
시점(2026-09-07)의 정보였다.

### 5-6. 범위 밖으로 남긴 것

목록 조회(`GET /me/claims`) 파서 확장 · 수령 금액/정산 종류/완료 배지 표시(`-344`~`-347`) ·
마일리지 표시 · 실서버 연동 검증. `formatPoint` 가 이제 세 곳에 중복이라(bets·withdrawal·claims)
공용으로 뺄 자리가 생겼지만 이 브랜치의 범위가 아니라 옮기지 않았다.
