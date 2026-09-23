# [S15P21A503-906] NFT 카드를 프로필 사진으로 자동 등록한다

| | |
|---|---|
| 티켓 | [S15P21A503-906](https://ssafy.atlassian.net/browse/S15P21A503-906) |
| 브랜치 | `feature/S15P21A503-906-nft-profile-auto-set` (base `85ee652d`) |
| 담당 | 임지영 (FE) |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) [DEV-블록체인] 카드 NFT 발행 |
| 관련 | [S15P21A503-907](https://ssafy.atlassian.net/browse/S15P21A503-907) (`relates to`) · `-830` `-832` `-858` `-868` |

**완료 기준**

- 발행에 성공하면 별도 조작 없이 프로필 사진으로 등록된다
- `/card` · `/card/decide` 에서 프로필 설정·해제 UI 가 사라진다
- 발행 버튼 아래에 고지 문구가 보인다

---

## 1. 왜 이 작업이 필요한가

### 1-1. 켜 놓고 못 끄는 구간이 있다

[`MyNftCardPage.tsx:268`](../../../fe/src/features/nft-cards/components/MyNftCardPage.tsx) 이 `status === 'MINTING'` 이면 프로필 줄을 통째로 렌더하지 않는다. 그런데 바로 앞 화면인 [`NftDecidePage.tsx:368`](../../../fe/src/features/nft-cards/components/NftDecidePage.tsx) 의 `ProfileImageAsk` 는 **그 `MINTING` 상태에서** *"이 사진을 프로필 사진으로 쓸까요?"* 를 묻는다.

거기서 `네, 쓸게요` 를 누르면 `/card` 로 와도 끌 자리가 없다. `MINTED` 로 넘어갈 때까지 기다려야 하는데, 같은 파일 26~33행이 적어 둔 대로 그 구간은 `finalized` 대기라 **Amoy 에서 2분쯤 걸릴 수 있다.**

### 1-2. 선택을 물을 이유가 없다

발행은 **계정당 한 번**이다 (`NFT_ALREADY_MINTED`). 고를 대상이 하나뿐인 선택지는 선택이 아니다. 지금 구조는 그 하나를 위해 화면 두 곳에 토글·질문·오류 문구를 두고 있고, 그 결과가 1-1 의 구멍이다.

### 1-3. 랭킹 노출을 알린 적이 없다

랭킹은 `users.profileImageCid` 를 **한 번도 읽지 않는다.** [`rankings.query.ts:138-147`](../../../be/src/modules/rankings/rankings.query.ts) 이 `nft_mints` 를 직접 조인해 `status = 'MINTED'` 인 카드를 싣는다. 즉 **발행하면 프로필 설정과 무관하게 랭킹에 뜬다.**

`-858` 계획서는 이것을 의도로 적었다 (*"랭킹에 카드가 없으면 발행할 이유가 내 프로필에만 보이는 것에 머문다"*). 문제는 **사용자에게 그 사실을 말한 적이 없다**는 것이다. 이번 작업이 그 자리를 만든다.

> 결정 (사용자, 2026-09-23): **선택을 없애고 자동 등록 + 발행 전 고지**로 간다. 랭킹 쿼리는 그대로 둔다.

---

## 2. 현재 상태

### 2-1. 세 화면의 정책이 제각각이다

| 화면 | `MINTING` 일 때 | 근거 |
|---|---|---|
| `/card/decide` | **묻는다** | `ProfileImageAsk` |
| `/card` | **숨긴다** | `MyNftCardPage.tsx:264-268` |
| 랭킹 | **안 센다** (`MINTED` 만) | `rankings.query.ts:141` |

### 2-2. BE 는 이미 자동 등록에 맞게 짜여 있다

확인한 사실이고 이번 작업의 전제다.

| 확인한 것 | 위치 |
|---|---|
| 소유 확인이 **상태를 보지 않는다** — *"화면은 체인 확정 전에 묻는다"* | [`users.service.ts:245-246`](../../../be/src/modules/users/users.service.ts) |
| 해제(`null`)는 소유 확인 없이 통과 | [`users.service.ts:140`](../../../be/src/modules/users/users.service.ts) |
| 환불로 카드가 사라지면 **프로필도 함께 내린다** | [`nft-mints.service.ts:384-397`](../../../be/src/modules/nft/nft-mints.service.ts) |

세 번째가 중요하다. 발행이 엎어져도 **댕글링 CID 가 남지 않는다.** 그래서 서명 전에 등록해도 안전하다.

### 2-3. 지금 있는 FE 코드

```
fe/src/features/nft-cards/
├─ hooks/useProfileImage.ts              조회 + 설정/해제 (삭제 대상)
└─ components/
   ├─ NftDecidePage.tsx   ProfileImageAsk   (삭제) · handleMint (등록 지점)
   └─ MyNftCardPage.tsx   ProfileImageRow   (삭제) · CardView (보정 지점)
```

---

## 3. 무엇을 할 것인가

### 3-1. `hooks/useProfileImage.ts` → `hooks/useAutoProfileImage.ts`

**두 화면이 같은 일을 하므로 훅 하나로 줄인다.**

```ts
useAutoProfileImage(userId: string, cid: string | null): void
```

- `cid` 가 `null` 이면 아무것도 하지 않는다 (발행 전·조회 전)
- `getMyProfile` 로 현재 값을 읽어 `cid` 와 다르면 `setProfileImage(cid)` 를 호출한다
- 성공하면 `notifyProfileImageChanged()` — 헤더 아바타가 새로고침 없이 바뀌어야 한다 (`-831`)
- **실패는 삼킨다.** 반환값이 없다

실패를 삼기는 이유: 발행은 이미 끝났고 프로필은 부수 효과다. 여기서 오류를 띄우면 사용자가 *"발행이 잘못됐나"* 로 읽는다 (`-830` 이 같은 이유로 *"카드는 발행됐어요"* 를 붙여 뒀다). 그리고 **놓친 등록은 다음 `/card` 진입이 받는다** — 3-3 의 보정이 그 역할이다.

⚠️ **같은 마운트에서 두 번 쏘지 않게** 시도한 `cid` 를 기억한다. `useCardImage` 가 실패한 CID 를 기억하는 것과 같은 방식이다.

### 3-2. `NftDecidePage.tsx` — 질문을 없애고 자동 등록 + 고지

| 하는 일 | 위치 |
|---|---|
| `ProfileImageAsk` 컴포넌트와 호출부 삭제 | 349-408행 |
| `useAutoProfileImage(userId, mintedCid)` 호출 | `DecideContent` |
| 발행 버튼 아래 고지 말풍선 추가 | `DecidePanel` 버튼 묶음 뒤 |

`mintedCid` 는 지금도 `handleMint` 가 `setMintedCid(result.cid)` 로 채운다 (197행). **그 값을 그대로 쓴다** — 새 조회가 없다.

🔴 **서명 흐름을 막지 않는다.** 등록은 `useAutoProfileImage` 안에서 돌고, `handleMint` 는 `runSigning` 으로 바로 넘어간다. 등록을 `await` 하면 지갑 팝업이 그만큼 늦게 뜬다.

**고지 문구** (사용자 지정, 그대로 쓴다)

> NFT 사진을 발행하면 내 프로필 사진으로 등록되고, 랭킹에도 보여요. 해제는 불가능해요!

**말풍선 모양**

- 꼬리가 **위**를 향한다 (버튼 아래에 붙으므로)
- 바탕은 `navy`, 글자는 흰색. 🔴 **라임을 쓰지 않는다** — 바로 위 발행 버튼이 이미 라임이고, 한 면에 신호가 둘이면 둘 다 신호가 아니게 된다 (design-system §6, `NftCardNudge` 가 같은 근거로 흰 말풍선을 쓴다)
- 꼬리 조각만 `aria-hidden`. **문구 자체는 읽혀야 한다** — 장식이 아니라 발행 전에 알아야 하는 내용이다
- `locked` 구간(서명 중)에는 버튼과 함께 사라진다. 이미 결정한 뒤라 알릴 것이 없다

### 3-3. `MyNftCardPage.tsx` — 토글을 없애고 보정만 남긴다

| 하는 일 | 위치 |
|---|---|
| `ProfileImageRow` 컴포넌트와 호출부 삭제 | 117-175행 · 264-268행 |
| `useAutoProfileImage(userId, minted ? mint.imageCid : null)` 호출 | `MyNftCardPage` |

**이 보정이 "해제 불가"를 실제로 보장하는 자리다.** 3-2 의 등록이 실패했거나, 이전에 꺼 둔 계정이 들어와도 여기서 맞춰진다.

⚠️ `MINTING` 에서도 부른다. 2-2 에서 BE 가 상태를 보지 않는 것을 확인했고, 엎어지면 BE 가 되돌린다.

### 3-4. 이름이 바뀌면서 낡는 주석 두 곳

배럴(`features/nft-cards/index.ts`)은 `useProfileImage` 를 내보내지 않는다 — 건드릴 것이 없고, 새 훅도 두 화면만 쓰므로 **내보내지 않는다.**

대신 **다른 파일 두 곳이 이 훅을 이름으로 부른다.** 내 변경 때문에 가리키는 대상이 사라지므로 함께 고친다 (루트 `CLAUDE.md` §2-3).

| 파일 | 내용 |
|---|---|
| [`fe/src/features/auth/api/authApi.ts:276`](../../../fe/src/features/auth/api/authApi.ts) | *"부르는 쪽(`useProfileImage`)의 관심사가…"* |
| [`fe/src/features/nft-cards/components/NftUploadPage.tsx:305`](../../../fe/src/features/nft-cards/components/NftUploadPage.tsx) | *"`useProfileImage` 가 같은 이유로 같은 구분을 쓴다"* |

⚠️ `authApi.ts` 의 주석은 *"설정과 해제를 한 함수로 합치지 않는 이유"* 를 설명한다. **해제를 부르는 화면이 없어져도 `setProfileImage(null)` 경로는 살아 있어야 한다** — 환불 정리가 그 계약에 기대고 있지는 않지만(BE 가 DB 를 직접 쓴다), API 함수를 지울 이유도 없다. **주석의 이름만 고치고 함수는 그대로 둔다.**

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 타입·린트 | `pnpm --filter fe typecheck` · `pnpm --filter fe lint` (MR 직전 한 번) |
| 2. 고지 문구 | `/card/decide` 에서 발행 버튼 아래 말풍선이 보이고, 서명 단계로 넘어가면 버튼과 함께 사라진다 |
| 3. 자동 등록 | 발행 직후 헤더 아바타가 **새로고침 없이** 카드 사진으로 바뀐다 (`notifyProfileImageChanged` 경로) |
| 4. 보정 | 프로필을 비운 계정으로 `/card` 에 들어가면 헤더 아바타가 채워진다 |
| 5. UI 제거 | `/card` · `/card/decide` 어디에도 `쓰기` · `해제` · `나중에` 버튼이 없다 |
| 6. 반응형 | 375px 에서 말풍선이 넘치지 않는다 |

⚠️ 3·4 는 **실제 발행이 필요해 목업으로는 끝까지 못 본다.** dev 서버에서 어디까지 확인했는지 결과 문서에 적는다.

---

## 5. 하지 않을 것

- **랭킹 쿼리 변경.** `rankings.query.ts` 는 BE 영역이고, 이번 결정은 *"랭킹은 그대로 두고 고지한다"* 다
- **BE 로 자동 등록 이관.** 관문(`POST mint`)에서 서버가 채우는 쪽이 정석이지만 다른 파트 일정에 걸린다. 6-2 참고
- ~~**`AppHeader` 의 `NftCardNudge` 문구.**~~ → **범위에 넣었다** (사용자 결정, 2026-09-23). *"나만의 NFT 카드를 만들고, 프로필 사진으로 등록해요!"* 는 자동 등록 뒤에는 **사용자가 하는 행동처럼** 읽힌다. 결과는 여전히 참이지만 어감이 어긋나고, 한 줄이라 별도 티켓을 만들 거리가 아니다. → *"나만의 NFT 카드를 만들면 프로필 사진이 돼요!"*
- **`/card` 레이아웃.** `-907` 이 맡는다
- `MyNftCardPage` 의 `POLL_INTERVAL_MS`·이미지 폴백 등 이번 변경과 무관한 코드

---

## 6. 열린 질문

### 6-1. 문구의 "해제는 불가능해요" 가 완전히 참은 아니다

발행이 엎어져 환불되면 BE 가 프로필을 **자동으로 내린다** (2-2 세 번째 줄). 즉 "사용자가 해제할 수 없다" 는 참이고, "절대 안 내려간다" 는 거짓이다.

예외를 문구에 넣으면 길어지고, 그 상황에서는 카드 자체가 사라져 프로필만의 문제가 아니다. **문구를 그대로 두는 것을 권한다.** 다르게 보시면 말씀해 주세요.

### 6-2. 이미 발행했는데 프로필을 꺼 둔 계정

3-3 의 보정이 **그 계정을 자동으로 다시 켠다.** 과거에 `-868` 로 직접 해제해 본 계정이 있다면 의사를 뒤집는 셈이다.

지금 단계에서는 팀 테스트 계정 수준이라 문제가 없다고 보지만, 그렇지 않다면 보정을 `MINTED` 직후 한 번으로 좁히는 방법이 있다. **진행 전 확인 부탁드립니다.**
