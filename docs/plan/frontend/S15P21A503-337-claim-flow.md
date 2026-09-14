# S15P21A503-337 · -339 — 수령 실행 흐름 구현 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-337](https://ssafy.atlassian.net/browse/S15P21A503-337) `[FE] 수령 API 연동 계층 구현` (High · SP 2)<br>[S15P21A503-339](https://ssafy.atlassian.net/browse/S15P21A503-339) `[FE] 지갑 서명 수령 제출 흐름 구현` (High · SP 3) |
| 상위 에픽 | [S15P21A503-96](https://ssafy.atlassian.net/browse/S15P21A503-96) `[DEV] 1.7 사용자가 정산 결과를 수령한다.` |
| 스토리 | [S15P21A503-139](https://ssafy.atlassian.net/browse/S15P21A503-139) `Slice 1.7.1` (`implements`) |
| 담당 · 상태 | 임지영 · 둘 다 `진행 중` |
| 브랜치 | `feature/S15P21A503-337-claim-flow` (`develop` 기준) |
| 파트 폴더 | `frontend` |

> ⚠️ **티켓 2개를 한 브랜치로 간다** (사용자 결정, 2026-09-08). `git.md` 의 *"MR 하나가 이슈
> 하나를 닫는다"* 를 벗어난다. 계층만 만들고 끝내면 브라우저에서 왕복을 볼 수단이 없어
> 검증이 `-339` 로 통째로 밀리는 것을 피하려는 선택이다. **MR 본문에 두 키를 모두 적고,
> 머지 후 두 티켓을 함께 `완료` 로 바꾼다.**

**완료 기준 (두 티켓 원문 합본)**

- `-337` 화면은 어댑터 싱글턴만 호출한다. 금액은 `string` 으로 정규화하고 `txHash` 를 런타임
  검증한다. 어댑터 env 값이 모르는 값이면 던진다. 목업 어댑터도 같은 매퍼를 거친다.
- `-339` 서명을 거절하면 접수 요청이 나가지 않는다. 성공 후 잔액과 수령 상태가 갱신된다.
  제출 핸들러가 진입 시 처리 상태를 한 번 더 확인해 연속 클릭에도 요청이 한 번만 나간다.
  이미 수령한 경우와 받을 금액이 없는 경우에 각각 다른 문구가 나온다. 실패한 트랜잭션을
  `수령 완료` 로 표시하지 않는다.

> ⚠️ **`-337` 설명 두 줄이 낡았다.** *"BE `-196` 이 진행 중이라 응답 스키마가 확정 전"* 은
> 사실이 아니다 — `be/src/modules/claims/` 가 완성돼 있다(§2). 결과 문서에서 정정한다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 컨트랙트에 갇힌 배당의 유일한 출구다

포인트가 도는 경로 다섯 중 넷은 프론트에 코드가 있다 — 충전(`-286`~`-288`),
베팅(`-330`~`-335`), 인출(`-348`~`-350`), 정산 표시(`-343`~`-347`, 진행 중).
**수령만 한 줄도 없다.** 정산이 끝나도 사용자는 돈을 꺼낼 수단이 없다.

pull 방식이라 관리자가 대신 지급하지 않는다. 사용자가 직접 서명해야만 나온다.

### 1-2. 계층과 화면을 한 브랜치에 두는 이유

계층만 만들면 브라우저에서 확인할 수 있는 것이 없다. 임시 확인 화면을 만들면 `-339` 와
겹치고 지워야 할 코드가 남는다. 화면까지 한 번에 세우면 목업 어댑터로 끝에서 끝까지
돌려볼 수 있다.

### 1-3. 이현우 작업과 파일이 겹치지 않게 잘라야 한다

`-343`~`-347`(이현우, 진행 중)이 `fe/src/features/bets/` 를 고치고 있다. 경계는 `-347` 설명이
그어 두었다 — *"수령 실행 수단(버튼·지갑 서명·트랜잭션 처리)은 에픽 `-96` 소관, 여기서는
읽기 전용 표시만"*.

그래서 **수령 실행은 `features/claims` 새 폴더**에 두고, `features/bets` 는 진입 링크에
필요한 최소한만 건드린다(§3-3).

---

## 2. 현재 상태 — BE 는 이미 다 나와 있다

`be/src/modules/claims/` 를 직접 읽어 확인했다. 가정할 것이 없다.

| 엔드포인트 | 성공 | 응답 |
|---|---|---|
| `POST /api/v1/claims/intents` | **200** (저장하는 것이 없다) | `primaryType`·`domain`·`types`·`message` |
| `POST /api/v1/claims` | **202** (접수증일 뿐) | `chainId`·`txHash`·`nonce` |
| `GET /api/v1/me/claims/{eventId}` | 200 | 목록 항목과 같은 모양 (폴링용) |
| `GET /api/v1/me/claims` | 200 | 목록 — **이 브랜치에서 다루지 않는다** (`-343`) |

- 서명 대상 `Claim` 은 `eventId`·`bettor`·`nonce`·`deadline` 넷이고 **금액이 없다**.
  지급액은 컨트랙트가 풀에서 계산한다. 타입 원본은 `@app/shared` 의 `CLAIM_EIP712_TYPES`
- 접수 요청은 `eventId`·`nonce`·`deadline`·`signature`. 발급받은 값을 **그대로** 실어야 한다
- 서명 만료는 10분. **베팅과 달리 경기 마감을 상한으로 두지 않는다** (이미 지난 시각이므로)

### 2-1. 수령 상태 5종 — 서버가 계산해서 준다

```
PENDING_SETTLEMENT  결과 대기 — 폴링하지 않는다 (관리자가 언제 확정할지 모른다)
CLAIMABLE           수령 버튼을 띄운다
CLAIMING            보냈고 확정 대기 — 이 상태일 때만 폴링한다
CLAIMED             완료 — 폴링을 멈추고 GET /me 로 잔액을 다시 읽는다
NOTHING_TO_CLAIM    미적중 — 새로고침해도 달라지지 않는다
```

`@app/shared` 에 **없다.** 저장값이 아니라 응답 시점 파생값이라 올리지 않는다고 BE 주석이
명시했다. FE 가 자기 상수로 들고 런타임 검증한다.

### 2-2. 오류 코드와 화면의 대응

| 코드 | HTTP | 화면이 할 일 |
|---|---|---|
| `CLAIM_NOT_SETTLED` | 409 | 아직 결과가 안 나왔다고 안내. 재시도 버튼 없음 |
| `CLAIM_ALREADY_CLAIMED` | 409 | 이미 수령했다고 안내하고 상태를 다시 읽는다 |
| `CLAIM_CHAIN_REJECTED` | 409 | **잔액은 안 움직였다**고 알리고 재시도를 연다 |
| `CLAIM_NOTHING_TO_CLAIM` | 422 | 받을 금액이 없다. **재시도 무의미** |
| `NOT_FOUND` | 404 | 그 경기에 확정된 내 베팅이 없다 (`QUEUED`·`REJECTED` 포함) |

### 2-3. 선례가 그대로 있다

`features/point-withdrawal`(`-348`~`-350`)이 **발급 → 서명 → 접수 → 폴링** 을 이미 한 번
했다. `WithdrawConfirmPage` 의 `issuing → signing → requesting → accepted` 상태 기계와
3초 폴링·지연 안내·잔액 재조회를 그대로 따른다. 수령은 금액 입력이 없어 더 단순하다.

---

## 3. 무엇을 할 것인가

### 3-1. 새 feature — `fe/src/features/claims/` (전부 신규)

```
fe/src/features/claims/
├─ index.ts                       배럴 — 어댑터 싱글턴 · ClaimPage · 화면이 쓰는 타입
├─ model/types.ts                 요청/응답 타입 · CLAIM_STATUSES 5종 · CLAIM_ERROR_CODES 4종
├─ api/claimsApi.ts               3개 호출 + 파서
├─ adapters/
│  ├─ claimsAdapterPort.ts        인터페이스
│  ├─ httpClaimsAdapter.ts
│  ├─ mockClaimsAdapter.ts        상태 전이(CLAIMABLE→CLAIMING→CLAIMED)를 메모리로 흉내
│  └─ claimsAdapter.ts            VITE_CLAIMS_ADAPTER 분기 (모르는 값이면 throw)
└─ components/ClaimPage.tsx       수령 확인·제출·결과 화면
```

- `createIntent`·`submitClaim` 은 `AbortSignal` 을 **받지 않고**, `getClaim` 만 받는다 (규칙 9)
- `payoutAmount` 는 `string | null` 로 그대로 나른다 — `null`(미정산)과 `"0"`(받을 것 없음)의
  뜻이 다르다
- 목업도 같은 파서를 거친다. `issueNonce`·`CLAIM_EIP712_TYPES` 와 BE 와 같은 자리표시자
  `verifyingContract` 를 쓴다 (`-349` 목업과 같은 방식)

### 3-2. 화면 — `/me/bets/:eventId/claim`

`MyBetsPage` 안에 버튼을 심지 않고 **별도 라우트**로 뺀다. `WithdrawPage → WithdrawConfirmPage`
와 같은 모양이고, 이현우가 고치는 `MyBetRow` 를 건드리지 않아도 된다.

진입하면 `getClaim(eventId)` 으로 단건을 읽고 상태별로 갈린다.

| 상태 | 화면 |
|---|---|
| `CLAIMABLE` | 수령 금액·경기·선택지를 보여주고 **수령 버튼** |
| `CLAIMING` | 폴링 중. 트랜잭션 해시 표시 |
| `CLAIMED` | 완료·수령 시각·해시. 버튼 없음 |
| `NOTHING_TO_CLAIM` | 받을 배당이 없다고 알린다. 버튼 없음 |
| `PENDING_SETTLEMENT` | 결과 대기. 버튼 없음, 폴링도 하지 않는다 |

제출 흐름: `발급 → 지갑 서명 → 접수(202) → CLAIMING 폴링(3초·60초 상한) → CLAIMED`

- 서명 거절(`SIGNATURE_REJECTED`)이면 접수를 부르지 않는다
- 제출 핸들러 진입에서 `useRef` 로 처리 중 여부를 한 번 더 본다 (React state 갱신 전 연속 클릭)
- 연결 지갑 ≠ 바인딩 지갑이면 서명 전에 막는다 (`-289`·`-333` 과 같은 판단)
- 60초 상한에 닿아도 **실패로 단정하지 않는다** — "처리 지연" 으로 안내한다
- `CLAIMED` 로 바뀌면 폴링을 멈추고 `GET /me` 로 잔액을 다시 읽는다

### 3-3. 기존 파일 수정 — 6개, 그중 이현우와 겹치는 것은 3개

| 파일 | 변경 | 충돌 |
|---|---|---|
| `fe/.env.example` | `VITE_CLAIMS_ADAPTER=mock` 추가 | 없음 |
| `fe/.env` | 같은 키 (gitignore) | 없음 — §6 통보 |
| `app/routePaths.ts` | `claim` 경로 + `claimPath()` | 없음 |
| `app/routes.tsx` | 라우트 등록 (`AuthRouteGuard` 안) | 없음 |
| `app/api/client.ts` | `ERROR_MESSAGES` 에 `CLAIM_*` 4종 추가 | 낮음 (append) |
| `features/bets/model/types.ts` | `MyBet` 에 **`claimStatus` 한 필드** | ⚠️ 이현우 |
| `features/bets/api/betsApi.ts` | `parseMyBet` 에 같은 필드 검증 | ⚠️ 이현우 |
| `features/bets/components/MyBetsPage.tsx` | `CLAIMABLE`·`CLAIMING`·`CLAIMED` 일 때 **링크 한 줄** | ⚠️ 이현우 |

> `payoutAmount`·`settledAt`·`winningOptionIndex` 는 **건드리지 않는다** — `-343` 몫이다.
> 겹치는 세 파일은 **커밋을 따로 떼어** 리베이스·되돌리기가 쉽게 한다. 이현우 MR 이 먼저
> 머지되면 그 커밋만 다시 얹는다. Jira `-343`·`-338` 에 이미 코멘트로 알려 두었다.

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 목업 왕복 | `VITE_CLAIMS_ADAPTER=mock` · dev 서버 → 내 참가 내역 → 수령 링크 → 서명 → 접수 → `CLAIMING` 폴링 → `CLAIMED` 전환 확인 |
| 2 | 서명 거절 | MetaMask 에서 거절 → 접수 요청이 나가지 않고 화면이 원상 복귀하는지 (네트워크 탭) |
| 3 | 연속 클릭 | 수령 버튼 빠르게 두 번 → 요청이 하나만 나가는지 (네트워크 탭) |
| 4 | 오류 문구 4종 | 목업이 코드별로 던지게 해 각각 다른 문구가 뜨는지 |
| 5 | 지갑 불일치 | 다른 계정으로 전환 후 진입 → 서명 전에 막히는지 |
| 6 | env 오타 방어 | `VITE_CLAIMS_ADAPTER=htpp` → 앱이 오류로 막히는지 |
| 7 | 정적 검사 | MR 직전 `pnpm --filter fe typecheck` · `pnpm --filter fe lint` · `pnpm fe:build` **각 1회** |
| 8 | 반응형 | 375px 에서 깨지지 않는지 |

**실제 백엔드 연동은 이 브랜치에서 하지 않는다** — `VITE_CLAIMS_ADAPTER=http` 확인은 정산된
데이터가 필요해 체인·인덱서까지 띄워야 한다. 결과 문서에 미검증으로 명시한다.

---

## 5. 하지 않을 것

- **목록 조회 `GET /me/claims` 파서 확장** — `-343`(이현우)
- **`payoutAmount`·정산 종류·수령 완료 배지를 목록에 표시** — `-344`~`-347`(이현우)
- **관리자 일괄 지급 화면** — pull 방식이라 존재하지 않는다
- **수령 전용 서명 유틸** — `-331` 의 `signTypedData` 재사용
- **마일리지 표시** — `-341` 폐기, 표시분은 이현우 몫
- **`CLAIM_STATUSES` 를 `@app/shared` 로 올리기** — BE 가 의도적으로 뺐다
- `apiRequest` 타임아웃(`-351` 별도 티켓) · 어댑터 메서드별 env 분리

---

## 6. 열린 질문 · 통보

1. **`VITE_CLAIMS_ADAPTER` 를 팀원 `.env` 에 추가해야 한다.** `.env` 는 gitignore 라 이 브랜치를
   받은 사람은 **앱이 로드되지 않는다**(의도된 동작). 전달 문구를 결과 문서에 넣는다.
2. **경로를 `/me/bets/:eventId/claim` 로 한다.** 내 참가 내역 하위라는 것이 드러난다.
   `/claims/:eventId` 를 원하면 지금 말해 달라.
3. **`MyBet` 에 `claimStatus` 한 필드만 추가한다.** 링크 표시 조건에 필요하다. 이현우가
   `-343` 에서 같은 필드를 추가하면 머지 시 한 줄 충돌이 난다 — 그때 이쪽을 버린다.
