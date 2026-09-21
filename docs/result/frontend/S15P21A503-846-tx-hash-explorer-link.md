# S15P21A503-846 · 트랜잭션 해시·추첨 근거에 확인 경로와 설명 문구 붙이기

| | |
|---|---|
| 티켓 | [S15P21A503-846](https://ssafy.atlassian.net/browse/S15P21A503-846) |
| 브랜치 | `feature/S15P21A503-846-tx-hash-explorer-link` |
| 계획서 | [`docs/plan/frontend/S15P21A503-846-tx-hash-explorer-link.md`](../../plan/frontend/S15P21A503-846-tx-hash-explorer-link.md) |
| 결과 | 트랜잭션 해시 7곳에 블록 탐색기 링크를, 사용자 화면 5곳에 설명 한 줄을 붙였다. 추첨 근거와 정산 표에도 설명을 넣었다 |

---

## 0. 개념 정리

이 문서에 계속 나오는 말부터 잡는다.

| 말 | 뜻 |
|---|---|
| **트랜잭션 해시** | 블록체인에 기록된 거래 하나의 고유 번호. `0x` + 64자 hex = **66자**. 이 값으로 누구나 그 거래를 조회할 수 있다 |
| **블록 탐색기 (explorer)** | 블록체인 기록을 웹에서 찾아보는 사이트. 체인마다 다르다 — Polygon Amoy 는 `amoy.polygonscan.com`, Sepolia 는 `sepolia.etherscan.io`, **로컬 체인(Hardhat, 31337)은 없다** |
| **chainId** | 어느 체인인지 가리키는 번호. `31337` 로컬 · `11155111` Sepolia · `80002` Polygon Amoy |
| **추첨 시드 (`randomValue`)** | 응모 추첨에 쓴 난수. **생김새가 트랜잭션 해시와 똑같이 66자 hex 지만 온체인 값이 아니다** — 추첨은 온체인으로 하지 않는다. 그래서 탐색기에서 조회되지 않는다 |

## 1. 무엇이 문제였나

해시가 나오는 화면이 9곳인데 **탐색기 링크가 걸린 곳은 2곳뿐**이었고, 해시가 무엇인지 알려주는
문구는 **어디에도 없었다.** 랜딩은 *"누구나 같은 기록을 조회할 수 있어요"* 라고 약속하는데 정작
그 조회를 하는 길이 화면에 없었다.

해시를 모르는 사람에게 66자 hex 는 **오류 코드처럼 보인다.** 특히 인출 실패·충전 대기처럼 이미
불안한 화면에서 그렇다.

## 2. 구조 — 무엇이 어디에 생겼나

```
fe/src/features/
├─ wallet/                                 체인 메타의 주인. 여기에 공통 재료를 넣었다
│  ├─ components/TxHashLink.tsx      [신규] 해시 글자 + 탐색기 링크
│  ├─ lib/txHashNotice.ts            [신규] 설명 문구 한 줄 (문자열)
│  └─ index.ts                       [수정] 둘 다 배럴에 export
│
├─ bets/components/MyBetsPage.tsx    [수정] 기록 줄 + 안내, 정산 표에 산식
├─ claims/components/ClaimPage.tsx   [수정] 수령 트랜잭션 + 안내
├─ point-charge/components/
│  ├─ ChargeResultPage.tsx           [수정] 트랜잭션 줄 + 안내
│  └─ WalletHistory.tsx              [수정] 펼친 줄 + 안내
├─ point-withdrawal/components/
│  └─ WithdrawConfirmPage.tsx        [수정] 소각 트랜잭션 + 안내
├─ betting-events/components/
│  ├─ AdminEventCreate.tsx           [수정] 링크만 (관리자)
│  └─ AdminBettingEventCard.tsx      [수정] 링크만 + 체인 이름 (관리자)
│
└─ raffle-events/
   ├─ lib/drawAuditText.ts           [신규] 추첨 근거 설명 문구 2개
   ├─ components/RaffleResultPage.tsx        [수정] 시드·재현 설명
   └─ components/AdminRaffleDrawResult.tsx   [수정] 같은 문구
```

**건드리지 않은 곳**: `AdminPendingEventList`(§6), `PayoutQuoteLine`, `MyNftCardPage`.

### 2-1. 왜 `wallet` 인가

`describeChain` · `targetChain` 이 거기 있고, 이미 다섯 feature 가 `@/features/wallet` 배럴을 쓴다.
`app/components/` 는 **도메인을 모르는 껍데기**라 체인 개념이 들어가면 안 된다 (`CLAUDE.md` 코드
규칙 2). `wallet/components/` 폴더는 이번에 처음 생겼다.

### 2-2. 왜 컴포넌트와 문자열로 나뉘어 있나

티켓의 완료 기준은 *"공통 컴포넌트가 해시 + 탐색기 링크 + 한 줄 안내를 **한 벌로** 렌더한다"*
였다. **의도적으로 바꿨다** (계획서 §6, 사용자 확인 2026-09-21).

코드를 열어 보니 해시가 놓인 자리의 모양이 9곳 모두 다르다 — `<p>` 한 줄 · `<dl>` 의 `<dd>` ·
표의 `<td>` · 카드 블록. 그리고 **그 배치는 이미 다른 티켓들이 이유를 갖고 정해 둔 것**이다
(`-734` 자리 옮김, `-736` 마지막 줄, `-815` 행 높이 고정). 한 벌 컴포넌트는 그 결정들을 전부
덮어쓴다.

그래서 **갈라지면 안 되는 것만** 공통으로 뺐다 — 탐색기 유무 분기와 문장. 자리는 화면이 정한다.

## 3. 코드

### 3-1. `wallet/components/TxHashLink.tsx` (신규)

```tsx
export function TxHashLink({ chainId, txHash }: { chainId?: number | null; txHash: string }) {
  const explorerUrl = describeChain(chainId ?? targetChain.chainId)?.explorerUrl ?? null
  if (explorerUrl === null) return <span className="break-all">{txHash}</span>
  return (
    <a className={TX_LINK} href={`${explorerUrl}/tx/${txHash}`} rel="noreferrer" target="_blank">
      {txHash}
    </a>
  )
}
```

세 가지가 요점이다.

1. **글꼴·글자 크기를 정하지 않는다.** `font-mono` · `tabular-nums` · `text-body-sm` 은 상속되는
   속성이라, 호출부의 부모가 이미 정한 것을 물려받는다. 여기서 다시 정하면 화면마다 다른 기존
   배치를 이 파일이 덮어쓴다
2. **해시를 줄이지 않는다.** 온체인 기록은 그대로여야 다른 곳에 붙여 넣어 확인할 수 있다
   (`-734` · `-736` 결정 유지)
3. **탐색기가 없으면 링크를 걸지 않는다.** 로컬 체인(31337)은 `explorerUrl: null` 이다. 죽은 링크를
   만들면 개발 환경에서 화면이 거짓말을 한다

`chainId` 를 **선택 인자**로 둔 것은 응답에 그 칸이 없는 화면이 있기 때문이다 — 수령 화면이 읽는
`MyClaim` 에는 `chainId` 가 없다(접수증 `ClaimTxReceipt` 에만 있다). 안 넘기면 지금 설정된 체인으로
떨어지고, 수령은 그 체인에서만 일어나므로 실제로 맞다.

### 3-2. `wallet/lib/txHashNotice.ts` (신규)

```ts
if (chain === null || chain.explorerUrl === null) return '블록체인에 남은 기록이에요.'
return `블록체인에 남은 기록이에요. 눌러서 ${chain.name} 탐색기에서 직접 확인할 수 있어요.`
```

- **문구는 하나다** (사용자 결정). 화면별 주어를 살리면(`이 참가 기록은…`) 정확해지지만 문구가
  다섯 벌이 된다
- **탐색기가 없으면 "눌러서" 를 말하지 않는다.** 없는 길을 가리키지 않는다
- 처음에는 컴포넌트 파일에 같이 두었는데 **oxlint 의 `react(only-export-components)` 경고**가 나서
  `lib/` 로 뺐다 (fast refresh 는 컴포넌트만 export 하는 파일에서 동작한다)

### 3-3. 안내 문구를 넣은 자리 — 사용자 화면 5곳만

관리자 3곳(이벤트 생성 · 정산 · 취소)에는 **링크만 붙이고 문구는 넣지 않았다** (사용자 결정).
관리자는 해시가 무엇인지 알고, 문구는 소음이 된다.

넣은 자리도 화면마다 판단이 다르다.

| 화면 | 자리 | 왜 |
|---|---|---|
| 내 참가 내역 | 접힌 정산 표 안, 기록 줄 아래 | 여기까지 펴 본 사람이 그 값을 궁금해한 사람이다 |
| 포인트 내역 | **펼친 줄 안** | 표 아래 각주로 빼면 해시가 한 줄도 없는 쪽에서도 뜨고, 행마다 붙이면 같은 문장이 열 번 반복된다 |
| 인출 결과 | `<dd>` **밖** | 그 칸은 `font-mono` 라 문장이 고정폭으로 나오고, 값과 설명이 같은 정의 항목으로 읽힌다 |
| 수령 · 충전 결과 | 해시 줄 아래 | — |

### 3-4. `break-all` 을 값에만 건다

세 곳(포인트 내역 · 추첨 근거 둘)에서 칸 전체에 걸려 있던 `break-all` 을 **해시/시드 값을 감싼
`<span>` 으로 옮겼다.** 그대로 두면 새로 넣은 설명 문장까지 글자 단위로 끊긴다. 줄바꿈은
`TxHashLink` 가 자기 값에 대해 이미 갖고 있다.

### 3-5. 정산 표의 산식 — `PAYOUT` 에만

```
내 베팅액 × (총 풀 − 수수료) ÷ 승자 측 풀 로 계산했어요.
```

다섯 칸이 어떻게 그 금액이 됐는지를 말하는 표인데 곱하고 나누는 순서는 코드 주석에만 있었다.

**나머지 정산 유형에는 이 식이 틀린 말이 된다** — 취소는 원금이 그대로 돌아오고, 적중자 0명과
미적중은 나눌 것이 없다. 그 셋은 바로 위 `settlementMessage` 가 이미 이유를 말한다.

### 3-6. 추첨 근거 — `raffle-events/lib/drawAuditText.ts` (신규)

| 상수 | 문구 |
|---|---|
| `DRAW_SEED_NOTE` | 온체인 트랜잭션 해시가 아니라, 추첨에 쓴 난수예요. 블록 탐색기에서는 조회되지 않아요. |
| `DRAW_REPRODUCIBLE_NOTE` | 같은 시드와 계산식으로 다시 계산하면 언제나 같은 당첨자가 나와요. 직접 확인할 수 있어요. |

공개 결과 화면과 관리자 추첨 결과가 **같은 세 항목을 그린다.** 문구를 양쪽에 적으면 한쪽만
고쳐지는 날 두 화면이 같은 추첨을 두고 다른 말을 한다 — 조작 의혹을 막으려고 두는 블록에서 그건
가장 나쁜 실패다. 그래서 파일로 뺐다.

### 3-7. 관리자 카드의 `체인 80002` → 체인 이름

```tsx
function chainLabel(chainId: number): string {
  return describeChain(chainId)?.name ?? String(chainId)
}
```

**모르는 체인이면 번호를 그대로 둔다.** 기록에 남은 chainId 는 지금 설정된 체인과 다를 수 있고,
이름을 모른다고 값을 감추면 근거가 사라진다. 숫자가 아니게 되므로 `tabular-nums` 는 뺐다.

## 4. 검증 결과

### 4-1. 명령 (MR 직전 각 1회)

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe typecheck` | 통과 |
| `pnpm --filter fe lint` | 통과 (경고 0 — `only-export-components` 는 §3-2 로 해소) |
| `pnpm fe:build` | 통과 (`built in 970ms`. 청크 크기 경고는 이번 변경 전부터 있던 것) |

### 4-2. 브라우저 (dev 서버 5176, 목업 어댑터)

탐색기가 있는 체인을 보려고 `.env` 의 `VITE_CHAIN_ID` 를 **80002 로 잠시 바꿨다가 31337 로
되돌렸다.** `VITE_AUTH_ADAPTER` 도 로그인을 위해 `mock` 으로 바꿨다가 `http` 로 되돌렸다.
**두 값 모두 원복을 파일 비교로 확인했다.**

| 확인한 것 | 결과 |
|---|---|
| 내 참가 내역 · 정산 표 | 산식 한 줄 + 해시 링크 + 안내. `href` 가 `https://amoy.polygonscan.com/tx/0xa12b…`, `target="_blank"`, `rel="noreferrer"` |
| 산식이 `PAYOUT` 에만 | 적중자 0명 · 취소 환불 · 미적중 카드 3종을 펴서 산식 줄이 **없음**을 확인 |
| 수령 화면 (`chainId` 없는 응답) | `targetChain` 폴백으로 링크가 뜬다 |
| 포인트 내역 표 | 펼친 줄에 링크 + 안내. **접힌 행 높이 80px 이 그대로** (`-815` 규칙 유지) |
| 응모 결과 · 추첨 근거 | 시드 설명 + 재현 설명 두 줄 모두 노출 |
| 관리자 이벤트 생성 | 해시 블록에 링크 자리. **안내 문구 없음** (의도대로) |
| 관리자 결과 확정 | `체인 Hardhat Local` 로 바뀜. 목업이 `chainId: 31337` 이라 링크 없이 글자만 — 폴백 경로가 여기서 확인됐다 |
| 로컬 체인 폴백 (31337) | 문구가 `블록체인에 남은 기록이에요.` 로 짧아지고 **"눌러서 …" 가 사라짐**, 링크 없음 |
| 줄마다 다른 체인 (`-399`) | 설정이 31337 인데 서버가 `11155111` 을 준 줄은 `sepolia.etherscan.io` 로 링크된다 |
| 375px | 가로 넘침 없음 (`scrollWidth === clientWidth === 375`), 해시 박스 271px |
| 콘솔 | 이번 변경으로 인한 오류 없음 (뜨는 오류는 전부 워크트리 포트 5176 과 백엔드 CORS 설정 `5173` 의 불일치로, 이 티켓과 무관하다) |

## 5. 아직 안 끝난 것 / 남은 위험

### 5-1. 브라우저로 못 본 화면 둘

**충전 결과(`ChargeResultPage`)와 인출 결과(`WithdrawConfirmPage`)를 실제로 띄워 보지 못했다.**

- 두 흐름 모두 **MetaMask 가 필요**한데 검증에 쓴 브라우저에는 확장이 없어 제출 버튼이 비활성이다
- 결과 화면에 `?id=` 로 직접 들어가 봤지만 목업 단건 조회가 그 id 를 모른다 (`충전 건을 찾을 수 없습니다`)

두 화면의 코드는 다른 5곳과 같은 `TxHashLink` + `txHashNotice` 조합이고 typecheck·build 를
통과했지만, **눈으로 본 것은 아니다.** 지갑이 있는 환경에서 한 번 봐야 한다.

같은 이유로 관리자 **이벤트 취소** 결과 블록도 못 봤다 (정산 블록과 같은 코드를 같은 파일에서 쓴다).

### 5-2. 로컬 체인에서는 이 작업의 절반이 안 보인다

팀 기본 `.env` 가 `VITE_CHAIN_ID=31337` 이라 **개발 중에는 링크가 나오지 않는다.** 폴백이 정상
동작하는 것이지 고장이 아니다. 링크를 보려면 `80002` 또는 `11155111` 로 바꾸고 dev 서버를
재시작해야 한다 (Vite 가 `import.meta.env` 를 빌드 시점에 인라인한다).

### 5-3. 완료 기준 중 바꾼 것

*"공통 컴포넌트가 해시 + 탐색기 링크 + 한 줄 안내를 한 벌로 렌더한다"* → **컴포넌트(해시+링크)와
문자열 헬퍼(안내)로 나눴다.** 근거는 §2-2. 사용자 확인을 받았다.

### 5-4. 계획에서 벗어난 것

**관리자 반영 대기 목록(`AdminPendingEventList`)을 건드리지 않았다.** §6.

### 5-5. 남은 잔재

- 탐색기 URL 조립(`${explorerUrl}/tx/${hash}`)이 `AdminPendingEventList` 에 **한 줄 남아 있다.**
  그 화면 고유 분기 안에 있어 뽑아내면 그 분기를 같이 옮겨야 한다
- **NFT 카드의 `txHash` 는 여전히 화면에 없다.** 모델에는 있다. 이번 티켓의 적용 대상 8곳에
  없었고, 꺼내려면 카드 레이아웃을 다시 봐야 한다 — 별도 판단거리로 남긴다

## 6. `AdminPendingEventList` 를 건드리지 않은 이유

계획서에는 "`TxHashLink` 로 통일" 이라고 적었다가 **파일을 열어 보고 되돌렸다** (계획서 §3-4).

이 화면만 모양이 다르다 — 해시 글자는 짧게 줄인 채 링크를 걸지 않고, 옆에 **`Polygon Amoy 에서
조회` 라는 별도 링크**를 둔다. `TxHashLink` 는 해시 글자 자체를 링크로 만드는 컴포넌트라 통일하면
그 라벨이 사라진다. **9곳 중 유일하게 제대로 안내하던 자리를 이번 작업이 오히려 깎아내는 셈이다.**

여기에만 있는 분기도 둘 있다 — `chainId` 가 `null`(`체인 미기록`)과 탐색기 없는 체인
(`{이름} (익스플로러 없음)`). 둘 다 관리자가 지금 무엇을 해야 하는지를 가르는 정보다.

**망가지지 않은 것을 리팩터링하지 않는다** (루트 `CLAUDE.md` §2-3).

## 7. 포맷 관련 기록

`prettier --write` 를 변경 파일에 돌렸더니 `AdminBettingEventCard.tsx` 와 `wallet/index.ts` 에서
**이번 변경과 무관한 줄까지 재포맷**됐다 (두 파일은 원래 prettier 를 통과하지 않는 상태였다).
그 churn 을 되돌리고 내 변경만 남겼다 — `AdminBettingEventCard` 의 diff 가 81줄에서 30줄로 줄었다.

⚠️ **저장소에 prettier 미적용 파일이 남아 있다** — `wallet/lib/typedDataSigning.ts`,
`point-charge/components/ChargeConfirmPage.tsx`, `betting-events/components/AdminEventList.tsx`,
`betting-events/components/AdminPendingEventList.tsx`, 그리고 위 두 파일의 나머지. **이번 티켓에서
고치지 않았다** (포맷만 바뀐 diff 를 기능 변경과 섞지 않는다). 별도 `chore/` 거리다.
