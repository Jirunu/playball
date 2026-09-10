# S15P21A503-434 — 인출 가용액을 잔액 전용 API 에서 읽기 (결과)

| | |
|---|---|
| 티켓 | [S15P21A503-434](https://ssafy.atlassian.net/browse/S15P21A503-434) |
| 브랜치 | `feature/S15P21A503-434-balance-endpoint` (`develop` = `e2f6f38` 기준) |
| 계획서 | [S15P21A503-434-balance-endpoint.md](../../plan/frontend/S15P21A503-434-balance-endpoint.md) |
| 결과 | 인출 가용액을 `GET /users/{userId}/balance` 에서 읽는다. **실서버에서 갈라지는 것과 다시 합쳐지는 것까지 확인했다** |
| 곁들여 나온 것 | 실서버 연동 절차서 [`fe/docs/real-server-integration-test.md`](../../../fe/docs/real-server-integration-test.md) |

---

## 0. 개념 — 잔액이 왜 두 개인가

인출은 **체인에 실재하는 토큰만 소각할 수 있다.** 결제가 끝났어도 민팅이 확정되기 전의
포인트로는 인출할 수 없다. 그래서 서버는 잔액을 두 값으로 계산한다.

```text
가용 베팅액   = (soft − softReserved) + (hard − hardReserved)
가용 인출액   =                        (hard − hardReserved)
차이          =  soft − softReserved    ← 민팅 확정을 기다리는 충전
```

`soft` 는 선지급(S15P21A503-356)으로 생긴다. 충전을 넣는 순간 서버가 원장 줄과 **한
트랜잭션으로** Soft 를 지급하므로, 그때부터 민팅 확정까지 두 값이 갈라진다.

## 1. 문제 — 프론트는 그것을 물어보지도 않았다

`GET /users/{userId}` 응답에는 **가용 인출액이 없다.** 그런데 프론트의 `MyProfile` 타입에는
`withdrawableBalance` 가 있었고, 파서가 그 값이 없으면 `pointBalance`(가용 베팅액)로 채웠다.

```ts
// 고치기 전 — authApi.ts
const withdrawable =
  typeof value.withdrawableBalance === 'string' ? value.withdrawableBalance : value.pointBalance
```

**타입이 거짓말을 하고, 그 거짓말이 폴백으로 감춰져 있었다.** 결과는 둘이다.

| 자리 | 증상 |
|---|---|
| 인출 폼 상한 | 가용 **베팅**액이라 인출할 수 없는 금액을 입력할 수 있다 → 접수에서 거절 |
| 내 정보의 회색 `인출 가능 포인트` | 폴백이 두 값을 같게 만들어 **영원히 표시되지 않는다** |

목업에서는 안 보였다. 목업 씨앗이 두 값을 따로 들고 있어 화면이 멀쩡해 보였다.

## 2. 구조 — 무엇이 어디에 생겼나

```text
fe/src/features/auth/
├─ model/types.ts              MyBalance 🆕 · MyProfile 에서 withdrawableBalance 제거
├─ api/authApi.ts              parseMyBalance 🆕 · getMyBalance 🆕 · 폴백 제거
├─ adapters/
│  ├─ authAdapterPort.ts       getMyBalance 추가
│  ├─ httpAuthAdapter.ts       위임
│  └─ mockAuthAdapter.ts       toWireBalance 🆕 · getMyBalance 🆕
└─ components/MyProfilePage.tsx   프로필과 잔액을 각각 읽는다

fe/src/features/point-withdrawal/components/
├─ WithdrawPage.tsx            getMyProfile → getMyBalance (프로필 필드를 안 써서 요청이 하나로 줄었다)
└─ WithdrawConfirmPage.tsx     같음
```

**호출 흐름**

```text
              전                                    후
MyProfilePage  ─ getMyProfile ─┐        MyProfilePage  ─ getMyProfile ─→ /users/{id}
WithdrawPage   ─ getMyProfile ─┼→ /users/{id}         └ getMyBalance ─→ /users/{id}/balance
WithdrawConfirm─ getMyProfile ─┘        WithdrawPage   ─ getMyBalance ─→ /users/{id}/balance
                                        WithdrawConfirm─ getMyBalance ─→ /users/{id}/balance
```

인출 두 화면은 **요청이 하나로 줄었다** — 잔액 외에 프로필 필드를 쓰지 않기 때문이다.
내 정보만 두 번 부른다.

## 3. 코드 — 왜 그렇게 썼나

### 3-1. `MyBalance` — 열 칸 중 둘만 받는다

서버는 열 칸을 준다(원본 네 칸 + 파생값 둘 + 한도 셋). 타입에는 파생값 둘만 넣었다.

```ts
export type MyBalance = {
  availableForBet: string
  availableForWithdraw: string
}
```

안 쓰는 칸까지 필수로 두면 서버가 필드를 하나 늘리거나 이름을 바꿀 때 화면이 죽는다.
`softLimit` 계열은 충전 화면이 한도를 미리 막을 때(S15P21A503-362) 넓힌다.

### 3-2. `MyProfile.withdrawableBalance` 를 **뺐다**

담당자 확인을 받고 뺐다(계획서 §7-2 의 (a)안). 그 응답에 없는 필드를 타입에 두면 다음
사람이 또 믿는다. 폴백도 함께 지웠다 — 없는 값을 만들어 내던 자리다.

대가는 티켓 본문의 "`MyProfilePage` 는 손대지 않는다" 를 지킬 수 없다는 것이다. 그 화면이
잔액을 따로 읽어야 해서다.

### 3-3. 내 정보는 두 요청을 **기다리지 않고 따로** 그린다

`Promise.all` 로 묶지 않았다. 먼저 온 것을 먼저 반영하면 "프로필은 왔는데 잔액만 늦다" 는
상태가 자연스럽게 표현된다. 다만 카드에 숫자 자리가 비어 보이지 않게, **둘 다 있을 때까지는
로딩**으로 둔다.

```ts
if (profile === null || balance === null) { /* 불러오는 중… */ }
```

### 3-4. 목업도 같은 파서를 거친다

목업 씨앗은 `withdrawableBalance` 라는 이름으로 값을 들고 있다. 그것은 **목업 내부 저장
이름**이고, 밖으로 나갈 때 서버가 쓰는 이름으로 바꾼다.

```ts
function toWireBalance(user: MockUser): unknown {
  return { availableForBet: user.pointBalance, availableForWithdraw: user.withdrawableBalance }
}
```

우회하면 연동 시점에 검증 안 된 채로 붙는다(FE 규칙 3).

## 4. 검증

### 4-1. 🔴 실서버 — 이것이 이 티켓의 진짜 완료 기준이었다

로컬 백엔드를 띄워 확인했다(`CHAIN_ADAPTER=mock`, 어댑터 셋을 `http` 로).

**① 서버 응답에 가용 인출액이 정말 없다** — 폴백이 왜 위험했는지 실측으로 확인했다.

| 경로 | 응답 필드 |
|---|---|
| `GET /users/2` | `pointBalance` · `mileageBalance` (**가용 인출액 없음**) |
| `GET /users/2/balance` | `availableForBet` · `availableForWithdraw` + 원본 네 칸 + 한도 셋 |

**② 7,000 P 를 충전한 직후 두 값이 갈라졌다.**

| | 충전 전 | 충전 직후 |
|---|---|---|
| `availableForBet` | 50,000 | **57,000** |
| `availableForWithdraw` | 50,000 | **50,000** |
| `softBalance` | 0 | **7,000** |
| `softPendingCount` | 0 | **1** |

**③ 화면이 그것을 그대로 말했다.**

```text
포인트
57,000 P / 50,000 P (인출 가능 포인트)
[충전하기] [인출하기]
* 인출 가능 포인트를 뺀 나머지는 블록체인 반영을 기다리고 있습니다.
```

각주가 사실과 맞는다 — 실제로 7,000 이 민팅 확정을 기다리는 중이었다. 내역 표에도
`충전 7,000 P 처리 중` 줄이 떴다. 네트워크 요청은 `/users/2` 와 `/users/2/balance` 둘 다 200.

**④ 인출 폼 상한이 가용 인출액이 됐다.**

| 입력 | 결과 |
|---|---|
| (진입) | `인출 가능액 50,000 P` — 57,000 이 아니다 |
| 57,000 | `인출 가능액이 50,000 P 입니다. 그보다 많이 인출할 수 없습니다.` · 버튼 비활성 |
| 50,000 | `50,000 P 인출하기` 활성 |

고치기 전이라면 상한이 57,000 이어서 **57,000 입력이 통과하고 서버가 거절**했을 자리다.

### 4-1-2. 🔴 확정 이후까지 봤다 — 실체인(Polygon Amoy)

위 §4-1 은 `CHAIN_ADAPTER=mock` 으로 본 것이라 **갈라지는 것까지만** 확인됐다. 그 뒤 백엔드가
`CHAIN_ADAPTER=rpc` + Polygon Amoy(`CHAIN_ID=80002`)로 전환되어 **다시 합쳐지는 것까지** 밟았다.

```text
POST /point-transactions/charges  amount=3000
  → PAID (즉시 응답, 화면 "처리 중")
  → 관리자 지갑이 PointToken 에 mint 전송 · txHash 기록
  → 인덱서가 Transfer 로그를 충전 줄과 연결
  → 확정 판정 통과 → COMPLETED + Soft → Hard 전환
```

| | 값 |
|---|---|
| 걸린 시간 | **약 6초** (Amoy 블록 2초 · `CHAIN_CONFIRMATIONS=5` · 폴링 3초) |
| txHash | `0xa80f112c1c61b9336cf37c2220f1366587390a493d78b08b5433b1d4c50c5691` |
| 원장 줄 | `PAID` → `COMPLETED` · `softGranted` 3000 → 0 |
| 사용자 잔액 | `softBalance` 0 · `hardBalance` 50,000 → **53,000** |
| 화면 | 잔액 `53,000 P` · 내역 `충전 3,000 P 완료` + txHash |

**회색 보조 줄이 사라진 것이 이 티켓의 반대 방향 증거다.** 두 값이 같아지면 `showWithdrawable`
이 false 가 되어 숨는 것이 의도된 동작이고, 그것이 실제 확정과 함께 일어났다.

즉 이 티켓이 만든 표시는 **양방향으로 검증됐다** — 충전 접수로 갈라지고(§4-1), 민팅 확정으로
다시 합쳐진다(여기).

### 4-2. 목업 회귀 없음

어댑터를 `mock` 으로 되돌려 `wallet` 계정으로 다시 밟았다 —
`50,000 P / 30,000 P (인출 가능 포인트)`, 각주, 마일리지 3,000 M 모두 그대로.

### 4-3. 정적 검사 — 각 1회

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | ✅ |
| `pnpm --filter fe lint` | ✅ |
| `prettier --write` (바꾼 파일) | ✅ |

## 5. 검증하다 발견한 것 — 환경 여섯 곳이 막혀 있었다

실서버를 띄우는 과정에서 **여섯 번 막혔다.** 팀원도 같은 곳에서 막힐 것이므로 남긴다.

| 증상 | 원인 | 조치 |
|---|---|---|
| 🔴 프론트 화면이 **통째로 백지** | `fe/.env` 에 `VITE_RAFFLE_EVENTS_ADAPTER` 가 없다. 어댑터가 **모듈 로드 시점에** 던지고, 그 모듈을 `routes.tsx` 가 import 한다 | `fe/.env` 에 키 추가 + dev 서버 재시작 |
| 백엔드 부팅 실패 (`ZodError`) | `be/.env` 에 `CHARGE_REMINT_AFTER_MINUTES` 가 없다 (S15P21A503-359 가 필수로 만들었다) | `be/.env` 에 `=30` 추가 |
| `pnpm migrate` 실패 (`P1003`) | 섀도 DB `prisma_shadow` 가 없다 | `docs/SETUP.md` §143 대로 생성. 이미 있는 마이그레이션만 적용할 때는 `prisma migrate deploy` 로 충분하다 |
| `.env` 를 고쳤는데 안 바뀐다 | Vite 는 빌드 시점에 인라인하고, `nest --watch` 도 env 를 다시 읽지 않는다. 게다가 `pnpm dev` 를 죽여도 **자식 `nest` 가 포트 3000 을 물고 있다** | 양쪽 재시작 + 포트 점유 프로세스 직접 종료 |
| 🔴 인덱서가 매 틱 실패 | 공용 Amoy RPC 가 오래된 블록을 잘라 냈다 — `-32701 History has been pruned`. `INDEXER_START_BLOCK` 이 tip 보다 92,000 블록 전이었고 그 RPC 는 **약 20,000 블록까지만** 준다 | 시작 블록을 tip 근처로 옮겼다. 근본 해결은 아카이브 노드다 (§6) |
| 되던 계정이 로그인 안 된다 | `DATABASE_URL` 이 `app` → `app_amoy` 로 바뀌었다 (Amoy 전용 DB 분리) | 새 DB 에 `pnpm seed` + **재가입** |

⚠️ `.env` 는 gitignore 라 **키가 추가돼도 팀원에게 전달되지 않는다.** `.env.example` 만 갱신되고
각자 `.env` 는 그대로여서, 최신화한 사람이 먼저 백지 화면을 만난다.

## 6. 아직 안 끝난 것 / 남은 위험

* **`wallet` 계정은 실서버에 없다.** 목업 전용 계정이다. 실서버 씨앗은 `admin` ·
  `user01`~`user05`(비밀번호 `password1234!`)이고 지갑은 **hardhat 계정 주소**다. 담당자
  본인 지갑으로 실서버를 보려면 ⓐ 실제 가입 흐름으로 새 계정을 만들거나(MetaMask 서명 필요),
  ⓑ hardhat 니모닉을 MetaMask 에 가져와 `user01` 로 로그인해야 한다
* ✅ **민팅 확정 이후까지 확인했다** (§4-1-2). 처음 문서를 쓸 때는 못 본 부분이었고, 백엔드가
  Amoy 로 전환된 뒤 다시 밟아 채웠다
* 🔴 **인덱서 시작 블록이 공용 RPC 의 보관 범위를 넘으면 인덱서가 통째로 멈춘다** (§5).
  지금은 시작 블록을 최근으로 옮겨 넘겼지만 **과거 이벤트는 읽지 못한다.** 아카이브 노드로
  바꾸거나, 배포 직후 인덱서를 붙여 커서를 이어가야 한다 — 백엔드·인프라 판단이 필요하다
* **DB 에만 넣은 잔액은 체인에 없다.** 테스트 편의로 `hardBalance` 를 직접 올린 계정은
  `rpc` 모드에서 인출·베팅 온체인 전송이 컨트랙트에 거절된다. 확정까지 보려면 실제 충전으로
  채워야 한다
* **폴링으로 바꾸지 않았다.** `/balance` 는 폴링용으로 만들어진 주소지만, 지금은 내역 표가
  확정을 보면 잔액을 다시 읽는 구조(S15P21A503-391)로 동작한다. 주기적 재조회는
  S15P21A503-362 가 다룬다
* **베팅 화면은 그대로 `pointBalance` 를 쓴다.** 그쪽은 가용 베팅액이 맞다
* `softLimit` · `softPendingCount` · `softPendingLimit` 은 읽지 않는다 — S15P21A503-362 범위
