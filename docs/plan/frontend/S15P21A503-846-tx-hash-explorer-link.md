# S15P21A503-846 · 트랜잭션 해시·추첨 근거에 확인 경로와 설명 문구 붙이기

| | |
|---|---|
| 티켓 | [S15P21A503-846](https://ssafy.atlassian.net/browse/S15P21A503-846) |
| 제목 | [FE] 트랜잭션 해시·추첨 근거에 확인 경로와 설명 문구 붙이기 |
| 브랜치 | `feature/S15P21A503-846-tx-hash-explorer-link` |
| 담당 | 임지영 (FE) |
| 상위 에픽 | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) `[DESIGN] 서비스 UX 흐름 및 UI 디자인 개선` |
| SP · 우선순위 | 5 · Medium |

## 완료 기준 (티켓 원문)

- 공통 컴포넌트가 `해시 + 탐색기 링크 + 한 줄 안내` 를 한 벌로 렌더한다
- 해시 값은 줄이지 않는다 (`-734` · `-736` 결정 유지)
- 적용: 수령 · 충전 결과 · 포인트 내역 · 인출 결과 · 내 참가 내역 · 관리자 3곳
- 로컬 체인(31337)은 `explorerUrl` 이 `null` → 링크 없이 글자만, 안내 문구도 링크를 전제하지 않는다
- `MyClaim` 은 `chainId` 가 없다 → `targetChain` 폴백
- `AdminBettingEventCard` 의 `체인 80002` 를 체인 이름으로
- 추첨 근거에 재현 가능성 한 줄 + 시드가 트랜잭션 해시가 아님을 구분
- 정산 표에 `베팅액 × (풀 − 수수료) ÷ 승자 측 풀` 한 줄
- `PayoutQuoteLine` 은 건드리지 않는다 (`-802`)
- 확률·추천·유리 표현 금지 (루트 `CLAUDE.md` §7)
- 외부 링크는 `target="_blank"` + `rel="noreferrer"`, 포커스 링은 기존 규칙
- typecheck · lint · build 통과, 375px 확인

---

## 1. 왜 이 작업이 필요한가

화면 곳곳에 66자 hex 가 박혀 있는데 **그게 무엇이고 왜 거기 있는지 아무 데서도 말하지 않는다.**

이 서비스가 블록체인을 쓰는 이유는 "운영자가 결과를 바꿀 수 없고 누구나 같은 기록을 조회할 수
있다" 는 것이고, 랜딩의 `왜 블록체인인가` 블록이 그렇게 약속한다. 그런데 정작 그 **조회를 실제로
할 수 있는 화면은 9곳 중 2곳뿐**이다. 나머지 7곳에서 해시는 복사할 수도 없고 눌러지지도 않는
장식이다. 약속과 화면이 어긋나 있다.

일반 사용자 관점에서는 더 나쁘다. 해시가 무엇인지 모르는 사람에게 66자 hex 는 **오류 코드처럼
보인다.** 특히 인출 실패·충전 대기처럼 이미 불안한 화면에 정체불명의 문자열이 같이 떠 있다.

추첨 근거(시드 + 계산식)도 같은 문제인데 방향이 다르다. 이쪽은 **오프체인 추첨이라 링크를 걸
곳이 없고**, 시드가 66자 hex 라 트랜잭션 해시로 오해되기 쉽다. 여기서 필요한 것은 링크가 아니라
"이 두 값으로 추첨을 다시 계산해 볼 수 있다" 는 설명이다.

## 2. 현재 상태

### 2-1. 트랜잭션 해시 (9곳)

| # | 화면 | 파일 | 지금 | 링크 | 안내 |
|---|---|---|---|---|---|
| 1 | 내 참가 내역 | `bets/components/MyBetsPage.tsx:312` (`TxRecord`) | 접힌 정산 표 마지막 줄, 라벨 `기록` + 66자 | O | X |
| 2 | 수령 | `claims/components/ClaimPage.tsx:499` | `수령 트랜잭션` + 66자 | X | X |
| 3 | 충전 결과 | `point-charge/components/ChargeResultPage.tsx:269` | `트랜잭션 0x…` 한 줄 | X | X |
| 4 | 포인트 내역 | `point-charge/components/WalletHistory.tsx:777` | 앞 6자 + `더보기` 토글 → 아랫줄 전체 | X | X |
| 5 | 인출 결과 | `point-withdrawal/components/WithdrawConfirmPage.tsx:693` | `소각 트랜잭션` + 66자 | X | X |
| 6 | 관리자 · 이벤트 생성 | `betting-events/components/AdminEventCreate.tsx:347` | `트랜잭션 해시` 카드 | X | 반영 지연 안내만 |
| 7 | 관리자 · 정산/취소 | `betting-events/components/AdminBettingEventCard.tsx:129,280` | 해시 + `체인 80002` | X | X |
| 8 | 관리자 · 반영 대기 | `betting-events/components/AdminPendingEventList.tsx:55` | 짧은 해시 + `Polygon Amoy 에서 조회` | O | O |
| 9 | NFT 카드 | `nft-cards/components/MyNftCardPage.tsx:248` | `tokenId` + IPFS 링크. `txHash` 는 모델에만 | IPFS만 | X |

**8번이 유일하게 제대로 된 자리다.** 이번 작업은 나머지를 8번 수준으로 올리는 일이다.

### 2-2. 산정 근거 (4곳)

| 화면 | 파일 | 보여주는 값 | 설명 |
|---|---|---|---|
| 응모 결과 | `raffle-events/components/RaffleResultPage.tsx:426` (`AuditLog`) | 접힌 `추첨 근거 보기` → 추첨 시각 · 시드 · 계산식 | 라벨만 |
| 관리자 · 추첨 결과 | `raffle-events/components/AdminRaffleDrawResult.tsx:97` | 같은 3항목, 펼친 상태 | 라벨만 |
| 내 참가 내역 정산 표 | `bets/components/MyBetsPage.tsx` (`SettlementBreakdown`) | 총 풀 · 승자 측 풀 · 수수료(5%) · 내 베팅액 · 적립 마일리지 | 부분 |
| 예상 수령액 | `bets/components/PayoutQuoteLine.tsx` | 금액 + 배율 | 부분 — **이번에 건드리지 않는다** |

계산식 문자열은 서버가 준다 (`RaffleResult.formula`). 목업 값:
`가중 추첨: SHA-256(seed:round) mod W(잔여 엔트리 합), 후보 userId 오름차순 구간 탐색, 1인 1당첨(당첨자 제외)`

### 2-3. 지금 있는 재료

- `features/wallet/model/networks.ts` — `describeChain(chainId)` → `{ name, explorerUrl }`, `targetChain`
  - 31337 Hardhat Local 은 `explorerUrl: null`, 11155111 Sepolia · 80002 Amoy 는 있음
- `chainId` 는 **거의 모든 모델에 있다.** 예외는 `MyClaim` 하나 (`ClaimTxReceipt` 에만 있고 조회 응답에는 없음)
- 탐색기 URL 조립은 `MyBetsPage`·`AdminPendingEventList` 두 곳에 같은 식이 복제돼 있다 (`${explorerUrl}/tx/${hash}`)
- `features/wallet/` 에는 `components/` 폴더가 아직 없다 (`index.ts` · `lib/` · `model/` 뿐)

## 3. 무엇을 할 것인가

### 3-1. 공통 모듈 — `features/wallet/`

`wallet` 이 체인 메타의 주인이고 이미 5개 feature 가 `@/features/wallet` 배럴을 쓰고 있다.
`app/components/` 는 **도메인을 모르는 껍데기**라 체인 개념이 들어가면 안 된다 (`CLAUDE.md` 코드 규칙 2).

**새 파일 `features/wallet/components/TxHashLink.tsx`**

```tsx
type Props = { txHash: string; chainId?: number | null }
```

- 탐색기가 있으면 `<a href={`${explorerUrl}/tx/${txHash}`} target="_blank" rel="noreferrer">`, 없으면 `<span>`
- **해시 전체를 그대로 렌더한다.** 줄이지 않는다
- `chainId` 가 `null`·`undefined` 면 `targetChain.chainId` 로 폴백
- 링크 스타일·포커스 링은 `MyBetsPage` 의 `BACK_LINK` 와 같은 규칙을 따른다

**같은 파일에 `txHashNotice(chainId)` 헬퍼** — 안내 문구 한 줄을 문자열로 돌려준다.

| 탐색기 | 문구(안) |
|---|---|
| 있음 | `블록체인에 남은 기록이에요. 눌러서 {체인 이름} 탐색기에서 직접 확인할 수 있어요.` |
| 없음 | `블록체인에 남은 기록이에요.` |

`index.ts` 에 둘 다 export 한다.

### 3-2. 적용 — 8곳

| # | 화면 | 바꾸는 것 |
|---|---|---|
| 1 | 내 참가 내역 | `TxRecord` 내부를 `TxHashLink` 로 교체. 접힌 표 안이라 **안내 문구 한 줄 추가** |
| 2 | 수령 | 해시를 `TxHashLink` 로. `chainId` 없음 → 폴백. 안내 한 줄 |
| 3 | 충전 결과 | 해시를 `TxHashLink` 로. 안내 한 줄 |
| 4 | 포인트 내역 | 펼친 줄의 전체 해시만 `TxHashLink` 로. 접힌 6자 미리보기와 토글은 그대로. 안내는 **표 아래 각주 한 줄** |
| 5 | 인출 결과 | `<dd>` 안을 `TxHashLink` 로. 안내 한 줄 |
| 6 | 관리자 · 이벤트 생성 | 해시를 `TxHashLink` 로 |
| 7 | 관리자 · 정산/취소 | 해시를 `TxHashLink` 로. `체인 80002` → `describeChain(...).name`, 모르는 체인이면 숫자 유지 |
| 8 | 관리자 · 반영 대기 | ~~`TxHashLink` 로 통일~~ → **건드리지 않는다.** 아래 3-4 |

### 3-4. 계획에서 벗어난 것 — 관리자 반영 대기 목록 (구현 중 발견)

착수 전에는 "`TxHashLink` 로 통일" 로 적었다. **파일을 열어 보고 되돌렸다.**

이 화면만 모양이 다르다 — 해시 글자는 짧게 줄인 채 링크를 걸지 않고, 옆에 **`Polygon Amoy 에서
조회` 라는 별도 링크**를 둔다. `TxHashLink` 는 해시 글자 자체를 링크로 만드는 컴포넌트라
통일하면 그 라벨이 사라진다. **9곳 중 유일하게 제대로 안내하던 자리를 이번 작업이 오히려
깎아내는 셈이다.**

여기에만 있는 분기도 둘 있다 — `chainId` 가 `null` 인 경우(`체인 미기록`)와 탐색기 없는
체인(`{이름} (익스플로러 없음)`). 둘 다 "관리자가 지금 무엇을 해야 하는가" 를 가르는 정보다.

**망가지지 않은 것을 리팩터링하지 않는다** (루트 `CLAUDE.md` §2-3). URL 조립 한 줄이 중복으로
남지만, 그 줄은 이 화면 고유 분기 안에 있다.

### 3-3. 산정 근거 문구

- `RaffleResultPage` `AuditLog` · `AdminRaffleDrawResult` — 시드 `<dt>` 에 **온체인 해시가 아님**을 밝히고, 블록 끝에 재현 가능성 한 줄
- `MyBetsPage` `SettlementBreakdown` — 기존 `정수 나눗셈으로 생긴 잔여분은…` 위에 산식 한 줄

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. `TxHashLink` 작성 | `pnpm --filter fe typecheck` |
| 2. 8곳 적용 | dev 서버에서 각 화면을 열어 링크가 `amoy.polygonscan.com/tx/…` 로 뜨는지 |
| 3. 로컬 체인 폴백 | `.env` 의 `VITE_CHAIN_ID=31337` 로 재시작 → 링크 없이 글자만, 문구에 "눌러서" 가 사라지는지 |
| 4. `chainId` 없는 수령 화면 | 수령 완료 상태에서 링크가 `targetChain` 으로 뜨는지 |
| 5. 표 행 높이 | 포인트 내역에서 토글을 펴고 접어 행 높이가 그대로인지 (`-815` 결정) |
| 6. 추첨 근거 | 응모 결과에서 접힌 블록을 펴 문구 2줄 확인 |
| 7. 반응형 | 375px 에서 66자 해시가 카드를 넘지 않는지 |
| 8. MR 직전 | `pnpm --filter fe lint` · `pnpm --filter fe typecheck` · `pnpm fe:build` 각 1회 |

## 5. 하지 않을 것

- **NFT 카드에 `txHash` 를 새로 노출하지 않는다.** 티켓의 적용 대상 8곳에 없다. 모델에 값은 있지만
  화면에 없는 것은 별개 판단이고, 꺼내려면 카드 레이아웃을 다시 봐야 한다
- **`PayoutQuoteLine` 문구를 건드리지 않는다** (`-802`: 한 줄에 사실 하나)
- **해시를 줄이지 않는다.** 단 관리자 반영 대기 목록의 기존 짧은 표시는 그대로 둔다
- **랜딩 `왜 블록체인인가` · FAQ 를 고치지 않는다.** 이번 범위는 해시가 실제로 나오는 자리다
- `app/components/` 에 새 파일을 만들지 않는다
- `client.ts`·어댑터·모델 타입을 바꾸지 않는다. 화면 레이어만 건드린다

## 6. 결정된 사항 (2026-09-21, 사용자 확인)

계획서 작성 시점의 열린 질문 셋은 아래대로 확정했다. **3절은 이 결정대로 쓰여 있다.**

| 질문 | 결정 | 근거 |
|---|---|---|
| 공통 컴포넌트 범위 | **해시+링크만 컴포넌트, 안내 문구는 헬퍼 문자열** | 9곳의 컨테이너(`<p>`·`<dl>`·`<td>`·카드)가 전부 다르고, 각 자리 모양은 `-734`·`-736`·`-815` 가 이유를 갖고 정해 뒀다. 한 벌 컴포넌트는 그 결정들을 덮어쓴다. 루트 `CLAUDE.md` §2-3 최소 변경 |
| 안내 문구 범위 | **사용자 화면 5곳만. 관리자 3곳은 링크만** | 관리자는 해시가 무엇인지 안다. 문구는 소음이 된다 |
| 문구 표현 | **하나로 통일** | 화면별 주어를 살리면 헬퍼가 인자를 받아야 하고 문구가 5벌이 된다. 얻는 것에 비해 갈라진다 |

⚠️ 티켓 완료 기준의 *"공통 컴포넌트가 해시 + 탐색기 링크 + 한 줄 안내를 한 벌로 렌더한다"* 는
위 첫 번째 결정으로 **의도적으로 바꿨다.** 결과 문서에 그대로 적는다.
