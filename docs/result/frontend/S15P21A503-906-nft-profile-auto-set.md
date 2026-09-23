# [S15P21A503-906] NFT 카드를 프로필 사진으로 자동 등록한다 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-906](https://ssafy.atlassian.net/browse/S15P21A503-906) |
| 브랜치 | `feature/S15P21A503-906-nft-profile-auto-set` (base `85ee652d`) |
| 계획서 | [`docs/plan/frontend/S15P21A503-906-nft-profile-auto-set.md`](../../plan/frontend/S15P21A503-906-nft-profile-auto-set.md) |
| 결과 | **프로필 사진을 고르는 UI 를 없애고 발행하면 자동으로 걸리게 했다.** 대신 발행 버튼 아래에 그 사실을 미리 알린다. 훅 하나(`useAutoProfileImage`)가 두 화면의 일을 모두 맡아 순증 코드는 −137줄이다 |

---

## 0. 개념 정리

이 문서에 계속 나오는 말 셋.

| 말 | 뜻 |
|---|---|
| **CID** | IPFS 에 올린 이미지의 주소. 내용의 해시라 **같은 CID 는 언제나 같은 이미지**다. `ipfs://` 접두사는 없다 |
| **`MINTING`** | 마일리지가 빠지고 체인에 올라가는 중. **아직 끝이 아니다** — 서명을 안 하면 10분 뒤 환불되고 `FAILED` 로 되돌아간다 |
| **`MINTED`** | 체인 확정. 카드 번호(`tokenId`)가 붙는다 |

`users.profileImageCid` 가 **프로필 사진으로 쓰는 카드의 CID** 이고, `null` 이 "안 씀" 이다.

---

## 1. 무엇이 어디로 갔나

```
fe/src/features/nft-cards/
├─ hooks/
│  ├─ useProfileImage.ts       ✗ 삭제 (조회 + 설정 + 해제, 77줄)
│  └─ useAutoProfileImage.ts   ✚ 신규 (조회 + 자동 등록, 69줄)
└─ components/
   ├─ NftDecidePage.tsx        ProfileImageAsk ✗ · MintNotice ✚ · 훅 호출 ✚
   ├─ MyNftCardPage.tsx        ProfileImageRow ✗ · 훅 호출 ✚
   └─ NftUploadPage.tsx        주석에서 낡은 이름 1곳 제거
fe/src/app/components/AppHeader.tsx   권유 말풍선 문구 ✎ (§2-6)
fe/src/features/auth/api/authApi.ts   주석에서 낡은 이름 1곳 갱신
```

### 1-1. 흐름이 이렇게 바뀐다

| | 전 | 후 |
|---|---|---|
| `/card/decide` 발행 전 | 아무 안내 없음 | **고지 말풍선** |
| `/card/decide` 발행 후 | *"프로필 사진으로 쓸까요?"* + `네` / `나중에` | (없음) — 훅이 조용히 건다 |
| `/card` `MINTING` | **아무것도 없음** ← 못 끄는 구간 | 훅이 보정 |
| `/card` `MINTED` | `쓰기` / `해제` 토글 | 훅이 보정 |

### 1-2. 왜 UI 를 없애는 것이 맞나

발행은 **계정당 한 번**이다. 고를 대상이 하나뿐인 선택지는 선택이 아니다. 그 하나를 위해 화면 두 곳에 토글·질문·오류 문구가 서 있었고, 그 결과가 *"`MINTING` 동안 켜 놓고 못 끄는"* 구간이었다 — `/card/decide` 는 그 상태에서 묻는데 `/card` 는 그 상태에서 숨겼기 때문이다.

---

## 2. 코드

### 2-1. `hooks/useAutoProfileImage.ts` (신규)

```ts
useAutoProfileImage(userId: string, cid: string | null): void
```

`cid` 가 `null` 이면 아무것도 하지 않는다. 아니면 프로필을 조회해 **다르면** `setProfileImage(cid)` 를 부르고 `notifyProfileImageChanged()` 로 헤더 아바타를 깨운다.

**🔴 반환값이 없고 실패를 삼킨다.** 발행은 이미 끝났고 프로필은 그 부수 효과다. 여기서 오류를 띄우면 사용자가 *"발행이 잘못됐나"* 로 읽는다. 놓친 등록은 다음 `/card` 진입이 받는다.

**🔴 끝난 CID 를 `useRef` 로 기억하되 시작이 아니라 끝에 적는다.**

```ts
const saved = useRef<string | null>(null)
// …
saved.current = cid   // ← 조회·저장이 끝난 뒤
```

시작에 적으면 StrictMode 의 두 번 실행에서 첫 번째가 끊긴 뒤 두 번째가 건너뛰어 **개발 중에는 등록이 아예 안 된다.** 기억이 필요한 이유는 `/card` 가 `MINTING` 동안 10초마다 폴링해 부모가 반복해서 다시 그리기 때문이다.

**⚠️ 쓰기에는 `AbortSignal` 을 넘기지 않는다** (`coding.md` 규칙 9). 조회에만 넘긴다.

### 2-2. `NftDecidePage.tsx`

`ProfileImageAsk`(50줄)를 지우고 `useAutoProfileImage(userId, mintedCid)` 한 줄로 바꿨다. `mintedCid` 는 원래도 `handleMint` 가 `mint()` 응답에서 채우던 값이라 **새 조회가 없다.**

🔴 **서명 흐름을 막지 않는다.** 등록은 훅의 effect 에서 돌고 `handleMint` 는 곧장 `runSigning` 으로 넘어간다 — `await` 로 묶으면 그만큼 지갑 팝업이 늦게 뜬다.

새 `MintNotice` 는 발행 버튼 묶음 **아래**에 붙는다.

- 🔴 **라임을 쓰지 않는다.** 바로 위 발행 버튼이 이미 라임이고, 한 면에 신호가 둘이면 둘 다 신호가 아니게 된다 (design-system §6). 흰 면이므로 잉크(navy) 말풍선이 된다 — 헤더의 `NftCardNudge` 가 잉크 면 위에서 흰 말풍선을 쓰는 것과 같은 규칙의 반대쪽이다
- 꼬리는 **위를 향하고**, `NftCardNudge` 와 같이 회전한 정사각형이 아니라 테두리로 만든 삼각형이다
- **꼬리만 `aria-hidden`** — 문구는 장식이 아니라 내용이라 읽혀야 한다
- `locked`(서명 중)이면 버튼과 함께 사라진다. 이미 결정한 뒤다

### 2-3. `MyNftCardPage.tsx`

`ProfileImageRow`(59줄)와 호출부를 지우고 훅 호출을 `useMintStatus` 바로 뒤, **이른 반환보다 앞에** 뒀다 (훅은 조건부로 부를 수 없다).

```ts
const cardCid =
  state.kind === 'ready' &&
  (state.mint.status === 'MINTING' || state.mint.status === 'MINTED')
    ? state.mint.imageCid
    : null
useAutoProfileImage(userId, cardCid)
```

**이 자리가 "해제할 수 없다" 를 실제로 지킨다.** `/card/decide` 의 등록은 실패해도 조용히 넘어가고, 새로고침 뒤 들어온 사람은 그 화면을 지나지도 않는다.

### 2-4. `MINTING` 에서 걸어도 되는 근거 (BE 계약)

FE 가 임의로 정한 것이 아니다.

| 확인한 것 | 위치 |
|---|---|
| 소유 확인이 상태를 보지 않는다 — *"화면은 체인 확정 전에 묻는다"* | `be/src/modules/users/users.service.ts:245-246` |
| 환불이 `users.profileImageCid` 까지 함께 내린다 | `be/src/modules/nft/nft-mints.service.ts:384-397` |

두 번째 때문에 **가리키는 카드가 없는 CID 가 남지 않는다.**

### 2-5. 낡은 주석 둘

훅 이름이 바뀌면서 가리키는 대상이 사라지는 자리를 함께 고쳤다 (루트 `CLAUDE.md` §2-3 — 내 변경 때문에 죽은 참조는 정리한다).

| 파일 | 처리 |
|---|---|
| `fe/src/features/auth/api/authApi.ts:276` | 이름만 `useAutoProfileImage` 로 갱신. **`setProfileImage` 함수 자체는 그대로 둔다** — `null` 경로가 살아 있어야 하고 지울 이유도 없다 |
| `fe/src/features/nft-cards/components/NftUploadPage.tsx:305` | *"`useProfileImage` 가 같은 이유로 같은 구분을 쓴다"* 문장 삭제. 새 훅은 `undefined`/`null` 구분을 쓰지 않아 **더 이상 참이 아니다** |

### 2-6. `AppHeader.tsx` — 권유 말풍선 (계획서에서 늘어난 범위)

카드가 없는 사람에게만 뜨는 헤더 말풍선이 이렇게 적혀 있었다.

> 나만의 NFT 카드를 만들고, **프로필 사진으로 등록해요!**

자동 등록 뒤에는 *"등록해요"* 가 **사용자가 따로 하는 행동처럼** 읽힌다. 결과는 여전히 참이지만 어감이 어긋난다.

> 나만의 NFT 카드를 만들면 **프로필 사진이 돼요!**

계획서 §5 는 이것을 *"하지 않을 것"* 으로 뒀는데, **사용자 확인을 받아 범위에 넣었다** (2026-09-23). 한 줄이고 같은 맥락이라 별도 티켓을 만들 거리가 아니었다. 계획서도 그에 맞게 고쳤다.

`HeaderAvatar` 머리말이 **옛 문구를 인용하고 있어** 함께 갱신하고, 빈 동그라미의 뜻이 달라진 것을 적었다 — 이제 `cid` 가 `null` 인 것은 *"안 걸기로 했다"* 가 아니라 **아직 발행하지 않았다**는 뜻이다.

---

## 3. 검증 결과

### 3-1. 돌린 명령

```
pnpm --filter fe typecheck   → 통과 (tsc -b, 출력 없음)
pnpm --filter fe lint        → 통과 (oxlint, 지적 없음)
```

각각 한 번만 돌렸다 (루트 `CLAUDE.md` §5).

### 3-2. 브라우저 (목업 어댑터, dev 5173)

`yebin` 으로 로그인 → `/card/new` 업로드 → 8초 뒤 `DECIDING` 까지 실제로 태웠다.

| 확인 | 결과 |
|---|---|
| 고지 문구가 발행 버튼 아래에 나온다 | ✅ *"NFT 사진을 발행하면 내 프로필 사진으로 등록되고, 랭킹에도 보여요. 해제는 불가능해요!"* |
| 말풍선 색 | ✅ 바탕 `rgb(23, 53, 95)`(navy), 글자 흰색 |
| 꼬리 위치 | ✅ x=40 — 발행 버튼(16~197) 안쪽을 가리킨다 |
| 버튼과의 간격 | ✅ 버튼 아래 29px |
| 375px | ✅ 가로 스크롤 없음(`scrollWidth === 375`), 말풍선 343px · 3줄 |
| 헤더 권유 말풍선 (§2-6) | ✅ 1440px 에서 432~718px 를 차지해 오른쪽 묶음(900px~)과 겹치지 않는다. 가로 스크롤 없음 |
| 콘솔 오류 | ✅ 새로 생긴 것 없음 |

### 3-3. ⚠️ 끝까지 못 본 것

**자동 등록이 실제로 도는 것은 확인하지 못했다.**

발행 버튼이 MetaMask 를 요구하는데(`walletReady`) 이 브라우저에 확장이 없어 `DECIDING` 에서 더 나아갈 수 없다. `MINTING`·`MINTED` 에 도달하지 못하므로 아래 셋이 미검증이다.

- 발행 직후 헤더 아바타가 새로고침 없이 바뀌는가
- `/card` 진입 시 보정이 도는가
- `/card` 에서 토글이 사라진 화면이 어떻게 보이는가 (코드에서 제거된 것은 확인)

**MetaMask 가 있는 환경에서 한 번 태워 봐야 한다.** 리뷰어에게 그 확인을 요청한다.

### 3-4. 작업 중 만난 것 — 내 `.env` 누락 (코드 변경 아님)

dev 서버가 부팅에서 죽었다. `-879`(알림)이 develop 에 들어오며 **`VITE_NOTIFICATIONS_ADAPTER` 가 필수**가 됐는데 내 `fe/.env` 에 없었다. 내 로컬 파일에만 `mock` 으로 채웠다 (`.env` 는 gitignore 대상이라 커밋에 포함되지 않는다).

> ⚠️ **팀 공유 사항** — develop 을 당겨받은 뒤 FE dev 서버가 흰 화면이면 `fe/.env` 에 아래를 추가하세요.
> ```dotenv
> VITE_NOTIFICATIONS_ADAPTER=mock
> ```
> `fe/.env.example` 과 비교하면 `VITE_MARKET_CONTRACT_ADDRESS`·`VITE_POINT_TOKEN_CONTRACT_ADDRESS` 도 제 로컬에 없었습니다. 지금은 안 터지지만 온체인 화면에서 걸릴 수 있습니다.

---

## 4. 남은 위험

### 4-1. 이미 발행했는데 프로필을 꺼 둔 계정은 다시 켜진다

`/card` 보정이 그렇게 만든다. `-868` 로 직접 해제해 본 계정이 있다면 그 의사를 뒤집는다. **사용자 확인을 받고 진행했다** (2026-09-23) — 지금은 팀 테스트 계정뿐이다.

### 4-2. 문구의 "해제는 불가능해요" 가 예외까지 덮지는 않는다

발행이 엎어져 환불되면 BE 가 프로필을 **자동으로 내린다.** *"사용자가 해제할 수 없다"* 는 참이고 *"절대 안 내려간다"* 는 거짓이다. 그 상황에서는 카드 자체가 사라져 프로필만의 문제가 아니므로 **문구를 그대로 두기로 했다** (사용자 확인, 2026-09-23).

### 4-3. 랭킹 노출은 이 티켓이 건드리지 않았다

랭킹은 `users.profileImageCid` 가 아니라 `nft_mints.imageCid` 를 읽는다 (`rankings.query.ts:138-147`). 그래서 **프로필 설정과 무관하게** 발행한 사람이 전부 나온다. 이번 작업은 그 사실을 **고지할 뿐 바꾸지 않는다** — 자동 등록으로 바뀌면서 둘이 결과적으로 같아져 문구가 참이 된다.

⚠️ **누가 랭킹 쿼리를 `profileImageCid` 기준으로 바꾸면 이 고지가 거짓이 된다.** 그때는 문구도 함께 봐야 한다.

### 4-4. 못 채운 완료 기준

| 완료 기준 | 상태 |
|---|---|
| 발행에 성공하면 별도 조작 없이 프로필 사진으로 등록된다 | 코드 완료 · **런타임 미검증** (3-3) |
| `/card` · `/card/decide` 에서 설정·해제 UI 가 사라진다 | ✅ |
| 발행 버튼 아래에 고지 문구가 보인다 | ✅ |
