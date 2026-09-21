# S15P21A503-767 — NFT 생성 결과 확인·민팅 서명 화면 (계획)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-767](https://ssafy.atlassian.net/browse/S15P21A503-767) |
| 제목 | [FE] NFT 생성 결과 확인·민팅 서명 화면 구현 |
| 브랜치 | `feature/S15P21A503-767-nft-mint-decide-sign` |
| 담당 | 임지영 (FE) |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) [DEV-블록체인] 카드 NFT 발행 |
| 포인트 | 5 |

**완료 기준** (티켓 원문)

1. 생성 결과를 보여주고 민팅 · 폐기 · 다시 생성 중 고를 수 있다
2. 30분 결정 시간이 남은 것을 보여주고, 지나면 사라진다는 것을 알 수 있다
3. 민팅을 누르면 지갑으로 EIP-712 서명(MintCard)을 받아 보낸다
4. 차감되는 마일리지를 누르기 전에 보여준다

근거: [ADR-0014](../../adr/0014-nft-image-pin-on-mint.md) §결정 · [ADR-0015](../../adr/0015-player-card-contract.md) §결정 4

---

## 1. 왜 이 작업이 필요한가

`-766` 이 업로드를 열어 두고 **`DECIDING` 이 되면 `/card/decide` 로 보낸다.** 그 경로에
화면이 없어 지금은 404 다. 흐름이 여기서 끊긴다.

그리고 이 화면이 **마지막으로 되돌릴 수 있는 지점**이다.

```
[-766]  업로드 ──────────── 되돌릴 수 있다 (DB 에만 있다)
           ↓
[이 화면] 결과 확인 ──────── 되돌릴 수 있다 (폐기 · 30분 뒤 자동 폐기)
           ↓  [민팅] 클릭
        🔴 마일리지 1,000 M 차감 + IPFS 영구 핀 ── 되돌릴 수 없다
           ↓
        지갑 서명 → 서명 제출 → 워커가 체인 전송
```

## 2. 🔴 이 화면의 핵심 위험 — 돈이 서명보다 **먼저** 나간다

BE 계약을 읽고 확인한 것이고, 화면 설계 전체가 여기서 나온다.

```
POST :mintId/mint        → 이 응답이 오는 시점에 **차감과 핀이 이미 끝나 있다**
                            응답: { cid, spentMileage, signingPayload }
   ↓
지갑 서명 (eth_signTypedData_v4)   ← 사용자가 여기서 [거부] 를 누를 수 있다
   ↓
POST :mintId/signature   → 이것이 성공해야 워커가 전송한다
```

`MintNftResponseDto` 주석 원문: *"이 응답을 받았다는 것은 **마일리지가 이미 빠졌다**는 뜻이다."*

### 2-1. 서명을 거부하면 어떻게 되나

`NftRefundService` 가 `NFT_SIGN_WAIT_MINUTES`(기본 **10분**) 뒤에 훑어서 마일리지를
돌려주고 `imageCid` 를 비워 재발행을 푼다. **즉시 복구가 아니다.**

그래서 화면이 할 일이 둘이다.

1. **`signingPayload` 를 컴포넌트 상태에 들고 있다가 재서명을 허용한다.** 서명 문서의
   유효 기간이 10분(`MINT_SIGNATURE_TTL_SECONDS = 600`)이라, 거부한 사람이 마음을
   바꾸면 **같은 문서로 다시 서명**하면 된다. 이게 유일한 즉시 복구 경로다.
2. 그 상태에서 화면을 떠나면 문서가 사라진다. **서명 문서를 다시 발급받을 엔드포인트가
   없다** — `POST :mintId/mint` 는 이미 `MINTING` 이라 409 로 막힌다. 이때는 10분 뒤
   자동 환불을 안내하는 수밖에 없다.

### 2-2. 🔴 화면이 알아낼 수 없는 것 — BE 에 요청할 항목

`GET status` 응답에 **서명 제출 여부가 없다.** `MINTING` + `txHash: null` 이
*"서명 대기 중"* 인지 *"서명은 냈고 전송 대기 중"* 인지 구분되지 않는다.

→ 이번 티켓은 **구분하지 않고** 양쪽 모두에 맞는 문구를 쓴다. BE 에 `signed: boolean`
추가를 요청하고 문서로 남긴다. 막는 요소는 아니다.

### 2-3. `deadline` 이 두 형식이다 — 어긋나면 서명이 조용히 거부된다

| | 형식 | 예 |
|---|---|---|
| `signingPayload.message.deadline` (서명 대상) | **유닉스 초 정수** | `1789012345` |
| `POST :mintId/signature` 의 `deadline` | **ISO 8601 + UTC 오프셋** | `2026-09-20T…Z` |

서버가 받은 ISO 를 `Math.floor(new Date(iso).getTime() / 1000)` 로 되돌려 서명을
검증하므로, FE 는 **서명한 그 정수**에서 `new Date(sec * 1000).toISOString()` 으로 만들어야
왕복이 정확히 맞는다. 값을 새로 만들거나 반올림하면 복원 주소가 달라져 422 다.

`nonce` 는 문자열 그대로 되돌려준다.

## 3. 현재 상태

### 3-1. BE 가 낸 것 — 이 화면이 쓰는 셋

| 메서드 · 경로 | 응답 | 비고 |
|---|---|---|
| `GET .../{mintId}/generated-image` | `{ image: "data:image/png;base64,…" }` | **결정 대기 구간 전용.** 비워진 행은 404 |
| `POST .../{mintId}/mint` | `{ cid, spentMileage, signingPayload }` | 🔴 되돌릴 수 없는 지점 |
| `POST .../{mintId}/signature` | `NftMintStatusResponseDto` | 본문 `{ nonce, deadline, signature }` |

`GET status` 는 `-766` 이 이미 쓰고 있다.

**오류 코드**

```
mint      404 NOT_FOUND / 409 NFT_ALREADY_MINTED · NFT_MINT_NOT_READY
          422 NFT_MINT_INSUFFICIENT_MILEAGE   ← 이 경우 핀도 차감도 남지 않는다
signature 409 NFT_MINT_NOT_READY (이미 서명 제출됨 포함)
          422 NFT_MINT_SIGNATURE_EXPIRED · NFT_MINT_SIGNATURE_INVALID
```

**서명 문서**는 `types.EIP712Domain` 을 포함한 채로 온다 — 지갑에 그대로 넘기면 된다.
`features/wallet` 의 `signTypedData` / `recoverTypedDataSigner` 가 이미 그 규격을 맞춘다
(베팅·수령·인출이 같은 것을 쓴다).

### 3-2. FE 에 있는 것

`-766` 이 만든 `features/nft-cards/` — 어댑터·파서·타입·목업이 이미 있다. **포트에
메서드를 더하고 화면을 하나 붙이는 일**이다.

### 3-3. 없는 것 — 폐기 · 다시 생성

**BE 에 엔드포인트가 없다.** 티켓·계획서·에픽 하위 27개를 다 뒤졌고, 없는 것이 설계다.

`-758` 이 함께 넣은 부분 유니크 인덱스가 규칙을 못 박았다:

```sql
CREATE UNIQUE INDEX nft_mints_user_active_unique
    ON nft_mints ("userId") WHERE "status" IN ('GENERATING', 'DECIDING');
```

> *"범위는 **동시에 하나**이지 평생 하나가 아니다. `FAILED`·`EXPIRED` 를 조건에서 빼
> 두었으므로 … 다시 올릴 수 있다."*

즉 **다시 생성 = 다시 업로드**인데 `DECIDING` 중에는 인덱스가 막는다.
→ **폐기 엔드포인트 하나면 둘 다 풀린다.** 폐기하면 `EXPIRED` 가 되고 그 즉시 다시 올릴 수 있다.

## 4. 무엇을 할 것인가

```
fe/
├── docs/api/nft-mints-discard.md            🆕 폐기 계약 초안 (BE 채택 요청)
└── src/
    ├── app/routes.tsx                       + /card/decide
    └── features/nft-cards/
        ├── model/types.ts                   + MintCardSigningDocument · MintResult
        ├── api/nftMintsApi.ts               + 호출 4개 + 파서
        ├── adapters/*                       + 포트 4개 · http · mock · 잔액 신호
        ├── hooks/useMintStatus.ts            🆕 -766 과 공유 (두 번째 사용처가 생겼다)
        ├── lib/decideCountdown.ts            🆕 남은 시간 계산 (순수함수)
        └── components/
            ├── NftDecidePage.tsx             🆕 /card/decide
            └── NftUploadPage.tsx            ← 폴링을 훅으로 교체
```

### 4-1. `hooks/useMintStatus.ts` — 이제 빼도 된다

`-766` 결과 문서에 *"-767 이 두 번째 사용처를 만들 때 뺀다"* 고 적어 뒀다. 그 시점이다.

진입 시 1회 조회 + 특정 상태에서 폴링 + 재시도. `setInterval` 이 아니라 **끝나면 다음을
잡는 `setTimeout` 사슬**인 것을 그대로 옮긴다.

### 4-2. `api/` · `adapters/` — 포트에 넷을 더한다

```ts
getGeneratedImage(userId, mintId, signal?): Promise<string>   // data URI
mint(userId, mintId): Promise<MintResult>                     // 🔴 되돌릴 수 없다
submitSignature(userId, mintId, req): Promise<NftMint>
discard(userId, mintId): Promise<void>                        // ⚠️ BE 미구현
```

- **조회만 `AbortSignal`** (코드 규칙 9). `mint`·`submitSignature`·`discard` 는 받지 않는다 —
  특히 `mint` 는 끊어도 차감이 취소되지 않는다
- 서명 문서 파서는 **값을 다듬지 않는다.** `nonce` 를 정규화하거나 `deadline` 을 `Date` 로
  바꾸는 순간 서명이 깨진다 (`parseClaimSigningDocument` 와 같은 규칙). `EIP712Domain` 을
  버리지 않는다 — 지갑이 요구한다
- `mint` 성공 시 **`notifyBalanceChanged()`** 를 보낸다. 마일리지가 실제로 빠진 유일한 지점이다

### 4-3. 폐기 계약 초안 — `fe/docs/api/nft-mints-discard.md`

```
DELETE /api/v1/users/{userId}/nft-mints/{mintId}
  DECIDING 행만. generatedImage 를 비우고 EXPIRED 로.
  → 만료 배치(-763)가 30분 뒤 하는 일을 사용자가 지금 하는 것이다
  200/204 · 404(없는 행·남의 행) · 409 NFT_MINT_NOT_READY(DECIDING 아님)
```

화면의 **"다시 만들기" 는 별도 호출이 아니라 폐기 → `/card/new` 이동**이다.

### 4-4. `components/NftDecidePage.tsx`

서버 `status` 가 화면을 정한다 (`-766` 과 같은 규칙).

| status | 화면 |
|---|---|
| `DECIDING` | 결과 이미지 + 카운트다운 + 민팅·폐기·다시 만들기 |
| `GENERATING` | `/card/new` 로 `replace` (아직 만드는 중이다) |
| `MINTING` · `MINTED` | `/card` 로 `replace` |
| `null` · `FAILED` · `EXPIRED` | `/card/new` 로 `replace` |

**이미지는 진입 시 한 번만 받는다.** 상태는 폴링하지만 이미지는 수 MB 짜리 data URI 라
폴링에 실을 수 없다 — BE 가 엔드포인트를 나눈 이유가 그것이다. `<img src={dataUri}>` 에
그대로 넣는다.

**카운트다운**은 `decideExpiresAt`(만료 **시각**)로 계산한다. 서버가 남은 초가 아니라
시각을 주는 이유가 *"응답 지연과 시계 차이로 남은 초가 어긋나면 카운트다운이 튄다"* 이다.
0 이 되어도 **프론트가 상태를 뒤집지 않는다** (코드 규칙 6) — 버튼만 잠그고, `EXPIRED` 는
서버가 말해 줄 때 따른다.

**민팅 버튼 흐름**

```
[1,000 M 내고 발행하기]
  ① POST mint        "발행 중…"   🔴 여기서 차감·핀이 끝난다
  ② 지갑 서명         "지갑에서 서명해 주세요"
  ③ 서명자 대조       바인딩 주소와 다르면 제출하지 않는다 (ClaimPage 와 같은 방어)
  ④ POST signature   "접수 중…"
  ⑤ /card 로 이동
```

②에서 거부하면 **`signingPayload` 를 들고 있으므로 재서명 버튼**을 낸다 (§2-1).
①을 다시 부르지 않는다 — 409 가 나고 돈이 두 번 나가지도 않는다.

### 4-5. 🔴 서명 구간 문구 — 담당자 확정 (2026-09-20)

거부 지점이 둘처럼 보이지만 **안내가 필요한 것은 하나뿐이다.**

| 시점 | 거부하면 | 안내 |
|---|---|---|
| 발행 버튼을 누르기 전 | 아무 일도 일어나지 않는다 | 필요 없다 |
| **지갑 창에서 거부** | 🔴 마일리지가 이미 빠져 있다 | 필요 |

```text
[서명 창을 띄우기 직전]
  마일리지 1,000 M 가 빠졌어요. 이제 지갑에서 서명해 주세요.
  거부하셔도 다시 서명하실 수 있어요.
  지갑 서명을 거부하시면 10분쯤 뒤에 마일리지가 자동으로 돌아가요.

[실제로 거부했을 때]
  서명을 취소하셨어요.  [다시 서명하기]
  10분 뒤에 마일리지가 돌아가요.
```

**"10분" 만 말하지 않고 재서명을 먼저 말한다.** 서명 문서가 아직 살아 있어(TTL 10분)
다시 서명하면 **즉시 이어진다** — 10분을 기다려야 하는 것은 그대로 두었을 때뿐이다.
순서가 뒤집히면 "거부 = 10분 손해" 로 읽혀 실제 동작보다 나쁘게 들린다.

⚠️ **`지갑 연결` 이 아니라 `지갑 서명` 이다.** 이 시점에는 지갑이 이미 연결돼 있고 거부
대상은 서명이다. `연결` 로 쓰면 사용자가 지갑을 다시 연결해야 하는 줄 안다.

제출 핸들러는 진입 시 처리 상태를 한 번 더 본다 (코드 규칙 8). `useRef` 로 본다 —
`ClaimPage` 가 같은 이유로 그렇게 한다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 타입·린트 | `pnpm --filter fe typecheck` · `lint` — **MR 직전 한 번씩** |
| 2. 빌드 | `fe.build.args` 값으로 `pnpm --filter fe build` + `/api/v1` 표지 |
| 3. 결과 표시 | mock. `/card/new` 업로드 → 8초 뒤 이 화면 → 이미지·카운트다운 |
| 4. 카운트다운 | 1초마다 줄고, 0 에서 버튼이 잠기고 문구가 바뀐다 |
| 5. 민팅 성공 | mock 서명 우회로 ①~⑤ 통과 → `/card` 이동 |
| 6. 서명 거부 | 지갑에서 [거부] → **재서명 버튼**이 나온다. ①이 다시 불리지 않는다 |
| 7. 마일리지 부족 | mock 이 422 를 던지게 해 문구 확인 |
| 8. 폐기 | 폐기 → `/card/new` 로 가고 다시 올릴 수 있다 |
| 9. 잘못된 상태 진입 | `GENERATING`·`MINTED` 상태로 직접 URL 진입 → 각각 제자리로 |
| 10. 접근성 | 카운트다운 `aria-live`, 이미지 `alt`, 키보드 조작 |

🔴 **실제 지갑 서명은 MetaMask 로 해야 한다.** 헤드리스로는 `eth_signTypedData_v4` 창을
띄울 수 없다. 목업 구간까지만 자동으로 확인하고, **지갑 경로는 수동 확인이 필요**하다 —
못 하면 결과 문서에 명시한다.

## 6. 하지 않을 것

- **`-768` 조회 화면**. `MINTING`·`MINTED` 를 `/card` 로 보내기만 한다
- **BE 폐기 엔드포인트 구현**. 계약 초안만 낸다
- **ethers 신규 도입**. `features/wallet` 이 이미 쓰고 있다
- **재서명용 문서 재발급 요청 API**. §2-1 의 상태 보존으로 흔한 경우는 덮인다
- **`status` 에 `signed` 추가**. BE 요청으로만 남긴다

## 7. 결정된 것 (담당자, 2026-09-20)

1. **민팅 확인 단계를 따로 두지 않는다.** 확인 화면도 모달도 없다.
   **버튼 문구가 그 역할을 한다** — `1,000 M 내고 발행하기`. 무엇이 나가는지가 누르는
   대상에 적혀 있고, `-766` 에서 동의 2개를 이미 받았으며 이 화면에도 비용과 경고가 있다.
   충전·인출이 확인 화면을 둔 것과 갈리는 지점인데, 그쪽은 **금액을 사용자가 입력**해서
   오타가 가능하고 이쪽은 **고정 상수**라 확인할 값이 없다.

2. **폐기 버튼을 지금 낸다** (a안).
   ⚠️ **BE 엔드포인트가 없어 배포 환경(`http`)에서는 404 가 뜬다.** 목업에서는 동작하고,
   BE 가 계약을 채택하는 날 저절로 살아난다. MR 본문과 Jira 에 그 사실을 적는다.
   사용자가 갇히지는 않는다 — 폐기가 없어도 **30분이 지나면 `EXPIRED` 가 되어 다시 올릴
   수 있다.** 이 버튼은 *"30분 안 기다리고 지금 다시 만들기"* 를 위한 것이다.

3. **`MINTING` 진입 시 문구는 양쪽 모두에 맞는 한 문장으로 쓴다.**
   §2-2 대로 "서명 대기" 와 "전송 대기" 를 구분할 수 없다.
   *"발행을 진행하고 있어요. 서명을 마치지 않으셨다면 10분쯤 뒤 마일리지가 자동으로
   돌아가요."*
