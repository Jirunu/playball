# [S15P21A503-349] 인출 서명 제출 흐름 — 계획

| | |
|---|---|
| **티켓** | [S15P21A503-349](https://ssafy.atlassian.net/browse/S15P21A503-349) — `[FE] 인출 서명 제출 흐름 구현` |
| **상위 에픽** | [S15P21A503-97](https://ssafy.atlassian.net/browse/S15P21A503-97) `[DEV] 1.8 사용자는 포인트를 인출한다. (모킹)` |
| **스토리** | [S15P21A503-141](https://ssafy.atlassian.net/browse/S15P21A503-141) Slice 1.8.1 (`implements`) |
| **브랜치** | `feature/S15P21A503-349-withdrawal-signing` (develop `06a9b21` 기준 — `-348` 머지 후 rebase) |
| **담당** | 임지영 |

**완료 기준** (티켓 원문)

1. `WITHDRAW_EIP712_TYPES` 로 `account`·`amount`·`nonce`·`deadline` 을 서명한 뒤 인출을 신청한다
2. 소각 확정까지의 처리 상태를 표시한다
3. 인출마다 새 논스를 쓴다
4. 확정되면 `/me` 를 다시 읽어 잔액을 갱신한다
5. 서명 거부·신청 실패는 포인트 미차감으로 안내하고 지급 완료로 표시하지 않는다

---

## 1. 왜 이 작업이 필요한가

`-348` 이 만든 인출하기 버튼이 지금 **404 로 이어진다.** 이 티켓이 그 화면을 만들고 흐름을 닫는다.

인출은 베팅과 같은 **두 번 왕복** 구조다. 사용자가 서명해야만 성립하고(백엔드는 릴레이어일 뿐이다), 서명 대상에 프론트가 알 수 없는 값이 둘 들어간다 — 논스와 마켓 컨트랙트 주소.

```
① POST .../withdrawals/intents   서버가 서명 문서를 통째로 만들어 준다 (저장 없음)
② 지갑이 그 문서에 서명           eth_signTypedData_v4
③ POST .../withdrawals           서명을 실어 접수 → 이 시점에 포인트가 차감된다
④ GET /me/withdrawals/{id}       소각 확정을 지켜본다 → COMPLETED
```

**금액이 서명 안에 있다.** 빼면 릴레이어가 금액을 고쳐 제출해 남의 잔액을 통째로 태울 수 있다 — 그래서 `amount`·`nonce`·`deadline` 중 **한 글자만 달라도 서명이 깨진다.** 이 계층의 규율은 하나다: **발급 응답을 손대지 않고 그대로 나른다.**

## 2. 현재 상태

### 2-1. 백엔드 계약 (`-199`, develop 머지 완료)

`POST /api/v1/point-transactions/withdrawals/intents` — 요청 `{ amount }`, 응답 200

```
{ primaryType: 'Withdraw',
  domain:  { name, version, chainId, verifyingContract },
  types:   { EIP712Domain: [...], Withdraw: [account, amount, nonce, deadline] },
  message: { account, amount: string, nonce: string, deadline: number } }
```

`POST /api/v1/point-transactions/withdrawals` — 요청 `{ amount, nonce, deadline, signature }`, 응답 201

```
{ id: string, status: 'REQUESTED', amount: string, chainId: number|null, txHash: string|null }
```

`GET /api/v1/me/withdrawals/{id}` — 응답 200에 위 필드 + `createdAt`, `failReason`

**잔액은 어느 응답에도 없다.** 정본은 `GET /api/v1/me` 하나다.

**서버 검증**: `nonce` `/^[1-9]\d{0,77}$/` · `deadline` 유닉스 초 정수 · `signature` `/^0x[0-9a-fA-F]{130}$/`.

### 2-2. 프론트에 있는 것 — 서명 헬퍼는 이미 develop 에 있다

`features/wallet/lib/typedDataSigning.ts` 가 머지되어 있다 (`-331` 은 지라 상태만 `진행 중`으로 남아 있다).

| 함수 | 하는 일 |
|---|---|
| `signTypedData(address, document)` | 서버 문서를 **그대로** `eth_signTypedData_v4` 에 넘긴다. 4001 → `SIGNATURE_REJECTED` |
| `recoverTypedDataSigner(document, signature)` | 서명자 주소를 되뽑는다 — 서명 창이 **그 시점 활성 계정**으로 서명하므로 접수 전에 대조한다 |

베팅(`-330`·`-333`)이 같은 구조를 이미 통과했다. `features/bets/` 의 `model/types.ts` · `api/betsApi.ts` · `adapters/*` · `lib/toSubmitRequest.ts` 4단 구성이 이 티켓의 형판이다.

`ChargeConfirmPage` 에는 폴링(3초 간격 / 60초 상한)과 확정 후 `GET /me` 재조회가 이미 있다.

### 2-3. 없는 것

- `/withdraw/confirm` 화면과 라우트 등록 (경로 상수만 `-348` 이 넣어 뒀다)
- 인출 어댑터 계층 일체 (`-348` 에서 `-349` 로 넘겼다)
- `client.ts` 의 `WITHDRAW_*` 오류 문구
- 인출 어댑터 선택 환경변수

## 3. 무엇을 할 것인가

### 3-1. 신규 — `features/point-withdrawal/` 확장

```
features/point-withdrawal/
├─ model/types.ts                     요청·응답·문서 타입 + WITHDRAW_ERROR_CODES
├─ api/withdrawalApi.ts               HTTP 3개 + 응답 런타임 검증 매퍼
├─ adapters/
│  ├─ withdrawalAdapterPort.ts        createIntent · requestWithdrawal · getWithdrawal
│  ├─ httpWithdrawalAdapter.ts
│  ├─ mockWithdrawalAdapter.ts        REQUESTED → 두 번째 폴링에서 COMPLETED
│  └─ withdrawalAdapter.ts            env 분기. 알 수 없는 값이면 throw (코드 규칙 10)
├─ lib/toSubmitRequest.ts             발급 응답 + 서명 → 접수 요청 조립
└─ components/WithdrawConfirmPage.tsx /withdraw/confirm
```

`WithdrawStatus` 는 `@app/shared` 의 `WITHDRAW_STATUSES` 를 재export 한다. **여기서 다시 적지 않는다** — 컨트랙트·백엔드·프론트가 같은 정의를 봐야 한다. `BURNED` 는 선언되어 있지만 백엔드가 **저장하지 않으므로**(`-199` §2-4) 화면 분기를 만들지 않는다.

포트는 `AbortSignal` 을 이렇게 나눈다 (코드 규칙 9): `createIntent`·`requestWithdrawal` ❌ / `getWithdrawal` ✅.

### 3-2. 화면 흐름 (`WithdrawConfirmPage`)

```
/withdraw/confirm?amount=N
  ├ 쿼리 검증 실패              → <Navigate replace to="/withdraw">
  ├ GET /me 로 잔액 재확인       → 초과·하한 미만이면 같은 곳으로 되돌린다
  │
  └ 확인 카드 (금액 · 차감 후 예상 잔액 · 1P = 1코인 · 모킹 안내 · 지갑 일치)
       └ [인출하기]
            ① POST intents          ← 매번 새로 부른다 (§3-3)
            ② signTypedData         ← 지갑 창
            ③ recoverTypedDataSigner 로 서명자 == 바인딩 지갑 대조
            ④ POST withdrawals      → 201 { id, status: REQUESTED }
            ⑤ 3초 간격 GET /me/withdrawals/{id} · 60초 상한
                 COMPLETED → 완료 화면 + GET /me 로 잔액 갱신
                 FAILED    → 실패 화면 (failReason)
                 상한 초과  → "처리 지연" (실패로 단정하지 않는다)
```

제출 핸들러는 진입 시 처리 상태를 한 번 더 본다 (코드 규칙 8). 연속 클릭이 **논스 두 개로 두 번 인출**되는 것을 막는 것이 여기서는 특히 중요하다.

### 3-3. 논스는 서버가 발급한다 — 재시도할 때마다 다시 받는다

FE 는 논스를 만들지 않는다(완료 기준 3은 "매번 새 값"이라는 뜻이다). 재사용하면 컨트랙트가 `NonceAlreadyUsed` 로 되돌린다. 따라서 **재시도 버튼은 ①부터 다시 시작한다** — 앞서 받은 문서를 캐시하지 않는다.

### 3-4. 🔴 "포인트가 차감되지 않았습니다" 를 말할 수 있는 경우와 없는 경우

완료 기준 5를 모든 실패에 똑같이 적용하면 **거짓말이 된다.** `-199` 결과 문서 §2-3 의 분류를 그대로 따른다.

| 실패 | 차감 | 화면 문구 |
|---|---|---|
| 사용자가 서명 거부 / 서명자 불일치 | 없음 (요청을 보내지도 않았다) | "포인트는 차감되지 않았습니다" |
| 400 `SIGNATURE_INVALID` · 만료 | 없음 (검증이 차감보다 먼저다) | 같음 |
| 422 `WITHDRAW_INSUFFICIENT_BALANCE` · `WITHDRAW_AMOUNT_INVALID` | 없음 (조건부 갱신 0건 → 롤백) | 같음 |
| 409 `WITHDRAW_CHAIN_REJECTED` | **되돌아가 있다** | 같음 |
| **502 `CHAIN_SEND_FAILED`** | ⚠️ **모른다** — 전송 성패 불명이면 차감이 유지된다 | **"차감되지 않았다" 라고 쓰지 않는다.** "처리 결과를 확인하지 못했습니다. 잔액과 인출 내역을 확인해 주세요" |
| 폴링 상한 초과 (`REQUESTED` 잔류) | 차감된 채 대기 | "처리가 지연되고 있습니다" — 실패로 단정하지 않는다 |

마지막 둘이 이 티켓에서 가장 틀리기 쉬운 자리다. 백엔드 복구 루틴이 나중에 살려내거나(`FAILED` + 잔액 복구) 인덱서가 확정할 수 있는 건이라, 화면이 먼저 단정하면 사용자가 잘못된 사실을 믿는다.

### 3-5. 수정

| 파일 | 무엇 |
|---|---|
| `app/routes.tsx` | `AuthRouteGuard` 로 감싼 `/withdraw/confirm` |
| `app/api/client.ts` | `WITHDRAW_INSUFFICIENT_BALANCE` · `WITHDRAW_AMOUNT_INVALID` · `WITHDRAW_CHAIN_REJECTED` 폴백 문구 (베팅 코드들 옆) |
| `fe/.env`, `fe/.env.example` | `VITE_POINT_WITHDRAWAL_ADAPTER=mock` — ⚠️ **팀 전달 필요** (§7-2) |

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 정적 | MR 직전 `pnpm --filter fe typecheck` · `lint` **각 1회**, 라우트를 건드리니 `fe:build` |
| 2. 목업 성공 경로 | `/withdraw` → 금액 → 확인 → 인출 → 처리 중 → 완료 + 잔액 감소 |
| 3. 서명 거부 | MetaMask 창에서 거부 → "포인트는 차감되지 않았습니다", 접수 요청이 나가지 않음 (네트워크 탭) |
| 4. 서명자 불일치 | 서명 직전 MetaMask 계정 전환 → 접수 전에 막힌다 |
| 5. 실패 응답 | 목업이 422·409·502 를 각각 내도록 해 문구 3종이 §3-4 표대로 갈리는지 |
| 6. 폴링 상한 | 목업이 `REQUESTED` 를 유지 → 60초 뒤 "처리 지연" |
| 7. 잔액 갱신 | 완료 후 `/me` 재조회 값이 화면에 반영 |
| 8. 새로고침 | 처리 중에 새로고침 → 진행 상태를 잃는다. §7-3 |
| 9. 실서버 | 백엔드·체인이 뜬 환경에서 `http` 어댑터로 성공 1건 (가능하면) |

## 5. 하지 않을 것

- **인출 내역 목록** (`GET /me/withdrawals`) — `-350`
- **`BURNED` 상태 표시** — 백엔드가 저장하지 않는다
- **폴링 상한 이후 자동 재시도** — 백엔드 복구 루틴의 몫
- **`API_PREFIX` 상수화** — `/api/v1` 이 이미 5개 파일에서 반복된다. 이 티켓이 여섯 번째가 되지만 **범위 밖**이라 별도 `chore/` 로 남긴다
- **인출 취소** — API 가 없다

## 6. 남는 것

`formatPoint` 중복(`-348` 결과 문서 §4-4)이 이 티켓에서 확인 화면까지 늘어난다. 같은 feature 안이라 `lib/withdrawAmount.ts` 를 재사용하므로 복사본이 더 생기지는 않는다.

## 7. 열린 질문

### 7-1. ~~브랜치를 `-348` 위에서 딴다~~ → 해소됨

`-348` 이 develop 에 머지되어(`06a9b21`) 이 브랜치를 그 위로 rebase 했다. develop 직계다.

### 7-2. 새 환경변수 — A안 확정 (2026-09-08)

`VITE_POINT_WITHDRAWAL_ADAPTER` 를 새로 만든다. 세 안을 비교해 담당자가 A를 골랐다.

| 안 | 내용 | 왜 안 골랐나 |
|---|---|---|
| **A (확정)** | 새 env + `Dockerfile` ARG/ENV | — |
| B | `VITE_POINT_CHARGE_ADAPTER` 재사용 | 이름이 사실과 달라진다. 충전을 목업으로 돌리면 **인출도 조용히 목업**이 된다 |
| C | 목업 없이 `http` 고정 | §3-4 의 실패 분기(502·폴링 상한)를 **재현할 방법이 없다** — 릴레이어 가스를 비우거나 인덱서를 멈춰야 한다 |

`Dockerfile` 의 `ARG` 를 빠뜨리면 값이 `undefined` 로 인라인되어 **배포된 앱이 로드 중에 죽는다**(빈 화면). 그래서 같은 MR 에서 함께 고친다 — `-330`(베팅)이 쓴 방식이고, `-318` 은 충전 때 이걸 빠뜨려 뒤늦게 메운 티켓이다. CI/CD 는 `--build-arg` 를 넘기지 않으므로 인프라 변경은 없다.

`.env` 는 gitignore 라 **팀원 전달 문구가 필요하다.** 결과 보고에 함께 낸다.

### 7-3. 처리 중 새로고침을 어떻게 할까

접수 뒤 `id` 를 화면 state 로만 들고 있어서, 새로고침하면 진행 상태를 잃는다 (충전도 같다). **`-350` 의 인출 내역에서 그 건을 볼 수 있으므로 이번에는 그대로 두는 것을 권한다.** `?id=` 를 URL 에 남기는 방법도 있는데, 그러면 남의 `id` 를 넣어 보는 경로가 생기고(서버는 404 로 막는다) 화면 분기가 하나 늘어난다. 다르게 원하면 알려달라.
