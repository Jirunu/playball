# S15P21A503-399 — 참가 내역을 확장된 me/claims 계약에 맞추기 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-399](https://ssafy.atlassian.net/browse/S15P21A503-399) |
| 계획서 | [`docs/plan/frontend/S15P21A503-399-my-claims-contract.md`](../../plan/frontend/S15P21A503-399-my-claims-contract.md) |
| 브랜치 | `feature/S15P21A503-399-my-claims-contract` (`develop` `95596d3` 기준) |
| 상위 에픽 | [S15P21A503-11](https://ssafy.atlassian.net/browse/S15P21A503-11) `[DEV] 1.4 사용자가 포인트를 걸고 배팅을 한다` |

**한 줄 결과** — 백엔드가 새로 주기 시작한 `chainId`·`isHit` 를 화면이 읽는다. 탐색기 링크가
줄마다 자기 체인을 가리키고, 적중 판정을 프론트가 유추하지 않는다. **아직 서버가 주지 않는
정산 근거 3종은 요청 문서로 남겼다** — 완료 기준 하나를 채우지 못했다(§5).

---

## 0. 용어

| 말 | 뜻 |
|---|---|
| **`me/claims`** | 내 베팅·수령 목록 API (`GET /api/v1/me/claims`). 참가 내역 화면이 이걸로 그려진다 |
| **파서** | 서버 응답이 약속한 모양인지 확인하고 화면 타입으로 옮기는 코드. `fe/src/features/bets/api/betsApi.ts` 한 곳뿐이다 |
| **어댑터** | 화면이 부르는 창구. `mock`(가짜 데이터)과 `http`(진짜 서버) 중 환경변수로 하나가 선택된다 |
| **정산 근거** | 배당금이 어떻게 나왔는지 보여주는 세 값 — 전체 풀 · 승자 측 풀 · 수수료 |
| **`isHit`** | 이 베팅이 맞았나. `true`/`false`/`null` 셋이고 **`null` 은 "아직 판정할 게 없다"** 다 |

---

## 1. 배경 — 요청했던 것이 다 들어왔다

프론트는 참가 내역 화면(`-335`)을 만들 때 서버에 없는 필드를 **가정**하고 그렸다. 그 가정을
`fe/docs/api/my-bets.md` 로 백엔드에 요청해 두었고, [S15P21A503-205](https://ssafy.atlassian.net/browse/S15P21A503-205)
가 **전부 반영**했다. 이 티켓은 가정과 실제를 맞추는 작업이다.

DTO(`be/src/modules/claims/dto/my-claims.response.dto.ts`)와 파서를 한 줄씩 대조한 결과다.

| | 결과 |
|---|---|
| 필수 14개 (`eventId`·`amount`·`betStatus`·`claimStatus` …) | ✅ 이름·타입 일치 — **고칠 것이 없었다** |
| `chainId` · `isHit` | 서버는 주는데 프론트가 버리고 있었다 → **이번에 읽는다** |
| `hitRate` · `settledBets` · `hitBets` | 서버는 주는데 보여줄 화면이 없다 → **받지 않는다** (§4-2) |
| `totalPool` · `winnerPool` · `rake` | **프론트는 읽는데 서버가 안 준다** → 요청 문서 (§4-3) |

---

## 2. 구조 — 무엇이 어디에 생겼나

바뀐 파일은 넷, 문서는 둘이다. **화면 로직은 한 줄만 바뀌었다** — 나머지는 전부 데이터가
흐르는 길이다.

```
fe/src/features/bets/
├─ model/types.ts        MyBetResponse·MyBet 에 chainId·isHit 두 필드
├─ api/betsApi.ts        ├ 두 필드 검증 (optionalNullableNumber / …Boolean 신규)
│                        └ settlementTypeOf 가 isHit 을 먼저 본다        ← 판단이 바뀐 곳
├─ components/MyBetsPage.tsx   탐색기 링크를 줄의 chainId 로            ← 화면 한 줄
└─ adapters/mockBetsAdapter.ts 목업 씨앗에 두 필드

fe/docs/api/
├─ my-bets.md                    ✅ 반영 완료로 닫음
└─ my-bets-settlement-pool.md    🆕 정산 근거 3종 요청
```

데이터가 흐르는 방향은 그대로다. 화면은 여전히 어댑터만 부르고, 응답 검증은 파서 한 곳에서만
일어난다.

```
서버 응답 ─→ parseMyBetResponse (모양 검증) ─→ mapMyBet (화면 타입) ─→ MyBetsPage
                                                    └ settlementTypeOf 가 여기서 판정
```

---

## 3. 두 필드가 왜 필요한가

### 3-1. `chainId` — 링크가 틀린 체인을 가리키던 문제

바뀌기 전 코드는 **모든 줄이 같은 체인에 있다고 가정**했다.

```ts
// 전 — 링크를 만들 체인 정보가 응답에 없다. 설정된 체인으로 가정한다.
const explorerUrl = describeChain(targetChain.chainId)?.explorerUrl ?? null
```

`targetChain` 은 `.env` 의 `VITE_CHAIN_ID` 하나에서 온다. 즉 **"지금 연결해야 하는 체인"**
이다. 그런데 목록에 뜨는 것은 **"과거에 기록된 체인"** 이라 둘이 다를 수 있다 — 개발 중
로컬과 테스트넷을 오가면 지난 기록에 두 체인이 섞인다. 그때 링크는 없는 트랜잭션을 가리킨다.

```ts
// 후 — 서버가 준 값을 먼저 쓰고, 없으면 설정된 체인으로 떨어진다.
const explorerUrl = describeChain(bet.chainId ?? targetChain.chainId)?.explorerUrl ?? null
```

`?? targetChain.chainId` 를 남긴 이유는, 값이 없는 응답(구버전·목업)에서 **링크가 통째로
사라지는 것보다 지금까지의 동작이 낫기** 때문이다.

같은 판단을 이미 `AdminPendingEventList.tsx:62` 가 하고 있어 화면 사이에 방식이 갈리지 않는다.

### 3-2. `isHit` — 같은 규칙이 두 곳에 있던 문제

바뀌기 전에는 **프론트가 금액을 보고 적중을 유추**했다.

```ts
if (value.payoutAmount === '0') return 'NO_PAYOUT'   // 0원이면 틀린 것으로 본다
return 'PAYOUT'
```

이제 서버가 판정을 직접 준다. 서버는 금액이 아니라 **승리 선택지와 내 선택지를 대조**한다
(`be/src/modules/claims/claims.service.ts:548` `resolveIsHit`).

```ts
if (value.isHit !== null) return value.isHit ? 'PAYOUT' : 'NO_PAYOUT'
if (value.payoutAmount === '0') return 'NO_PAYOUT'   // 값이 없는 응답용 폴백
return 'PAYOUT'
```

**두 방식이 갈리는 경우가 실제로 있다.** 적중했는데 정수 나눗셈으로 지급액이 0으로 내려간
베팅이다. 금액으로 유추하면 *미적중*이라 쓰지만, 사실은 맞힌 것이다.

#### 순서를 지켜야 한다

취소 환불과 적중자 0명을 `isHit` **앞에서** 거른다. 서버가 두 경우 모두 `isHit: null` 을
주기 때문에, 순서를 바꾸면 폴백 쪽으로 떨어져 "취소 환불"·"적중자 0명" 이라는 구분을 잃는다.

```
미정산 → 취소 환불 → 적중자 0명 → isHit(서버 판정) → payoutAmount(폴백)
```

---

## 4. 나머지 판단

### 4-1. 없어도 되는 값으로 읽는다

두 필드를 `optionalNullableNumber` / `optionalNullableBoolean` 로 읽는다. **값이 없으면
`null`, 모양이 틀리면 던진다.**

없을 때 던지지 않는 이유는 둘 다 **화면을 보조하는 값**이기 때문이다. 탐색기 링크와 정산
종류는 없으면 이전 방식으로 떨어지면 되는데, 여기서 던지면 **목록이 통째로 안 뜬다.**
반대로 모양이 틀린 것은 계약 위반이라 조용히 넘기지 않는다.

이미 있던 `optionalNullableString`(정산 근거 3종이 쓴다)과 같은 성격이다.

### 4-2. 적중률 3종은 받지 않았다 — 티켓과 다르게 갔다

티켓 설명에는 *"타입만 받아 둔다"* 고 적었으나 **받지 않기로 바꿨다.** 쓰는 화면이 없는
타입을 미리 만드는 것도 미리 만들기다(`CLAUDE.md` §2-2). 나중에 표시 티켓이 생기면 파서에
한 줄 더하면 되고, 지금 넣어 두면 *"왜 있는데 안 쓰지"* 를 다음 사람이 묻는다.

**적중률을 어디에 보여줄지는 화면 판단이라 별도 티켓으로 남긴다.** 내 정보 요약에 넣을지,
참가 내역 상단에 둘지, 아예 안 보여줄지.

### 4-3. 정산 근거 3종 — 생각보다 큰 요청이었다

[`fe/docs/api/my-bets-settlement-pool.md`](../../../fe/docs/api/my-bets-settlement-pool.md) 로 요청했다.

계획 단계에서는 *"DTO 에 필드 세 개 추가"* 로 봤는데, **BE 코드를 읽어 보니 아니었다.**

```
EventSettled(… totalPool, winnerPool, rake)   ← 체인 로그에는 있다
  → settle.ts:41 이 꺼내서 배당 계산에 쓴다
  → 계산이 끝나면 버린다. betting_events 에 대응 컬럼이 없다
```

응답에 실으려면 **컬럼 3개 추가 + 마이그레이션**이거나, 이미 저장돼 있는
`chain_events.args` JSON 에서 다시 꺼내야 한다. 두 방법을 문서에 나란히 적고 판단은 BE 에
맡겼다.

**프론트가 계산하지는 않는다.** 파리뮤추얼 나눗셈을 다시 구현하면 내림 처리 한 자리만
어긋나도 *받지 못할 금액*을 사용자에게 보여주게 된다. 거절되면 `-344` 의 산정 근거 표를
걷어내고 `payoutAmount` 만 보여주는 쪽이 정직하다.

### 4-4. 목업에 다른 체인 한 줄

`50번 경기`만 Sepolia(`11155111`)에 둔다. 로컬 체인에는 탐색기가 없어 나머지는 해시만
보이므로, **이 한 줄에만 링크가 붙는 것으로 "줄마다 체인을 읽는다"가 눈에 갈린다.**
실제로도 개발 중 체인을 오가면 이런 기록이 섞인다.

목업 `isHit` 은 서버 규칙(`resolveIsHit`)을 그대로 따랐다 — 취소·적중자 0명·미정산·거절은
`null`, 적중은 `true`, 미적중만 `false`.

---

## 5. 검증

### 5-1. 정적 검사 — 각 1회

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | ✅ 통과 |
| `pnpm --filter fe lint` | ✅ 통과 (oxlint) |
| `pnpm fe:build` | ✅ 통과 (333 modules, 303ms) |

### 5-2. 화면 — dev 서버 `mock` 어댑터

| 확인 | 결과 |
|---|---|
| 탐색기 링크가 줄의 체인을 따르나 | ✅ **정확히 한 줄**만 링크가 붙었고 `https://sepolia.etherscan.io/tx/0x1001…` 를 가리킨다. 나머지는 로컬 체인이라 해시만 보인다 |
| `isHit: false` 행 | ✅ `미적중 · 미지급` · `수령액 0 P` |
| `isHit: null` 행 (적중자 0명 / 취소) | ✅ `적중자 0명 · 미지급` / `이벤트 취소 · 전액 환불` — 구분이 유지된다 |
| `isHit: true` 행 | ✅ `일반 배당` · `수령 가능액 2,375 P` |
| 정산 근거가 없는 행 | ✅ 세 칸이 `확인할 수 없음` 으로 뜨고 **목록은 죽지 않는다** |
| 콘솔 오류 | 내 변경으로 인한 것 없음 (§6) |

---

## 6. 아직 안 끝난 것 / 남은 위험

### 🔴 완료 기준 하나를 못 채웠다

**"`VITE_BETS_ADAPTER=http` 로 목록이 뜬다"** — 확인하지 못했다. 백엔드·DB·체인을 띄우고
**정산까지 끝난 데이터**가 있어야 하는데 그 환경이 아직 없다. 계약은 BE DTO 를 한 줄씩 읽어
맞췄지만, **읽어서 맞춘 것과 실제로 붙여 본 것은 다르다.**

붙이는 날 가장 먼저 볼 것: 정산 근거 3종이 `확인할 수 없음` 으로 뜨는지(§4-3이 해결 전이면
그렇다), 그리고 `chainId` 가 실제로 채워져 오는지.

### 남은 것

| | 내용 |
|---|---|
| 정산 근거 3종 | BE 회신 대기. 거절되면 `-344` 의 표를 걷어낸다 |
| 적중률 표시 | 서버는 주는데 보여줄 자리를 안 정했다. 별도 티켓 |
| `chainId` 폴백 경로 | `chainId` 는 없는데 해시는 있는 조합이 목업에 없다. 서버가 그렇게 주지 않기 때문인데(해시가 없으면 체인도 없다), 그래서 **폴백은 코드로만 있고 화면으로 확인하지 못했다** |
| 마일리지 · 지갑 내역 | `-400` · `-401` |

### 콘솔 오류에 대해

검증 중 콘솔에 `ComingSoon is not defined` 등이 남아 있었다. **다른 세션이 같은 폴더에서
띄워 둔 dev 서버의 옛 HMR 기록**이고(해당 모듈을 지금 요청하면 200이다), 이번 변경과 무관하다.
`fe:build` 가 깨끗하게 통과한 것으로도 확인된다.
