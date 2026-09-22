# [FE] 카드로 헤더 프로필 사진 설정·해제가 되는지 점검 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-868](https://ssafy.atlassian.net/browse/S15P21A503-868) |
| 브랜치 | `docs/S15P21A503-868-profile-image-toggle-audit` (`develop` `a7b9fad1` 기준) |
| 담당 | 임지영 (FE) |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) [DEV-블록체인] 카드 NFT 발행 |
| 관련 | `relates to` [-854](https://ssafy.atlassian.net/browse/S15P21A503-854) · 점검 대상은 [-830](https://ssafy.atlassian.net/browse/S15P21A503-830) · [-831](https://ssafy.atlassian.net/browse/S15P21A503-831) |

**완료 기준** (티켓 원문)

- `/card` 의 `쓰기` → 새로고침 없이 헤더 아바타가 바뀐다 (`profileSignal`)
- `해제` → 빈 동그라미로 돌아오고 새로고침해도 유지된다
- 발행 직후 `/card/decide` 의 "이 사진을 프로필 사진으로 쓸까요?" 경로도 같은 결과다
- `<img>` 요청이 `Authorization` 없이 302 를 받는다 (`@Public()`)
- 설정만 실패했을 때 문구가 "카드는 발행됐어요" 를 함께 말한다
- 실측 결과를 결과 문서에 남긴다. 깨진 것이 있으면 수정은 별도 티켓으로 쪼갠다

> ⚠️ 티켓 본문은 `docs/result/fe/` 라고 썼는데(내가 쓴 문장이다), 최근 FE 티켓은 전부
> `docs/result/frontend/` 를 쓴다. **관행 쪽을 따른다.** 폴더가 둘로 갈린 것은 별도 보고 사항.

---

## 1. 왜 이 작업이 필요한가

`-830`·`-831` 이 *"발행한 카드를 프로필 사진으로 쓴다"* 를 만들었다. 그런데 그 뒤
[`-854`](https://ssafy.atlassian.net/browse/S15P21A503-854) 가 **이미지 주소를 통째로 갈았다.**

```text
전: <img src="https://gateway.pinata.cloud/ipfs/{cid}">     화면이 게이트웨이를 직접 안다
후: <img src="{apiBaseUrl}/api/v1/nft-images/{cid}">        우리 서버가 302 로 넘긴다
```

헤더 아바타도 그 커밋에서 `ipfsImageUrl` → `nftImageUrl` 로 바뀌었는데 **그 뒤로 실측된 적이
없다.** 그리고 이 자리는 **실패를 조용히 삼킨다** — `HeaderAvatar` 는 `onError` 에서 빈
동그라미로 되돌아가고, 헤더는 전역이라 오류 문구를 띄우지 않는다(그 판단 자체는 옳다).
즉 **깨져도 "사진을 안 걸었네" 처럼 보인다.** 그래서 눈으로 봐야 한다.

## 2. 현재 상태 — 이 기능이 걸쳐 있는 자리

```text
사용자가 [쓰기] 누름
  → useProfileImage.save(cid)                       fe/src/features/nft-cards/hooks/useProfileImage.ts
  → authAdapter.setProfileImage(userId, cid)         PATCH /users/{id}/profile-image
  → notifyProfileImageChanged()                     fe/src/app/api/profileSignal.ts
      ↓ (같은 탭 EventTarget)
  → AppHeader 가 구독하고 GET /users/{id} 재조회      fe/src/app/components/AppHeader.tsx
  → HeaderAvatar cid={profile.profileImageCid}
  → <img src={nftImageUrl(cid)}>                     fe/src/features/nft-cards/lib/nftImageUrl.ts
      ↓
  → BE 302 → IPFS 게이트웨이                          be/src/modules/nft/nft-images.controller.ts
```

토글이 있는 자리는 둘이다.

| 화면 | 컴포넌트 | 조건 |
|---|---|---|
| `/card` | `ProfileImageRow` | `MINTING`·`MINTED` 일 때만 (카드가 있어야 한다) |
| `/card/decide` | `ProfileImageAsk` | **이 화면에서 방금 발행한 경우만** (`mintedCid !== null`) |

## 3. 어떻게 확인할 것인가

### 3-1. 사전 조사에서 이미 확인한 것

계획을 세우면서 두 가지를 먼저 재 봤다. 검증 단계에서 다시 기록한다.

1. **BE 리다이렉트는 `Authorization` 없이 302 를 낸다.** 로컬 BE(`:3000`)에 맨 curl:

   ```text
   HTTP/1.1 302 Found
   Location: https://gateway.pinata.cloud/ipfs/bafkrei…v6oo4
   Cache-Control: public, max-age=300
   ```

2. 🔴 **목업의 자리표시자 CID 가 실제로 핀된 1x1 PNG 다** (`-716` 업로드 시험 산물,
   `content_type: image/png`, 70B). 덕분에 **목업 모드에서도 헤더 아바타가 BE 302 를 거쳐
   진짜 이미지를 받는다** — `-854` 경로를 그대로 지나간다. 이 점검이 목업으로 성립하는 근거다.

### 3-2. 목업 모드로 볼 것 (권장 경로)

`fe/.env` 는 전부 `mock` 이다. `/card` 에 카드가 있는 상태로 들어가려면 목업의 **개발 확인용
스위치**를 쓴다 — 그 파일이 이 용도로 둔 것이다.

```ts
// fe/src/features/nft-cards/adapters/mockNftMintsAdapter.ts
const SEED_STATUS: NftMintStatus | null = 'MINTED'   // ⚠️ 확인 후 null 로 되돌린다
```

| 단계 | 확인 방법 |
|---|---|
| 1. 로그인 → `/card` | `ProfileImageRow` 가 뜬다. *"이 카드를 프로필 사진으로 쓸까요?"* + `쓰기` |
| 2. `쓰기` 클릭 | **새로고침 없이** 헤더에 `<img>` 가 생긴다. `naturalWidth > 0` 으로 **실제로 로드됐는지**까지 본다 (빈 동그라미는 `<span>` 이라 DOM 으로 구분된다) |
| 3. 네트워크 | `/api/v1/nft-images/{cid}` 요청이 302 → 게이트웨이. 요청에 `Authorization` 없음 |
| 4. 줄 문구 | *"프로필 사진으로 쓰고 있어요."* + 버튼이 `해제` 로 바뀐다 |
| 5. `해제` 클릭 | 헤더가 빈 동그라미(`<span>`)로 돌아온다. 줄 문구도 원래대로 |
| 6. 375px | 아바타가 32px 을 넘지 않아 헤더 높이가 그대로다 (`-831` 의 불변식) |

### 3-3. 목업으로는 볼 수 없는 것

| 항목 | 왜 못 보나 |
|---|---|
| **새로고침 뒤에도 유지** | 목업은 메모리에만 저장한다. 세션도 `localStorage` 를 안 써서 **새로고침하면 로그아웃된다.** 저장 자체가 서버에 남는지는 http 모드에서만 확인된다 |
| **발행 직후 `/card/decide` 묻기** | `mintedCid` 가 `mint()` 응답에서만 채워진다 → **MetaMask 서명을 지나야** 그 화면에 도달한다. 이 브라우저에 MetaMask 가 없다 |
| **설정 실패 문구("카드는 발행됐어요")** | 위와 같은 화면 안에 있다. 게다가 실패를 만들려면 잘못된 CID 를 보내야 하는데 화면이 그럴 수 없다 |

세 항목은 **코드로 확인하고 결과 문서에 "실측 못 함" 으로 적는다.** 추측으로 ✅ 를 달지 않는다.

### 3-4. http 모드까지 갈 경우 (사용자 판단 필요 — 5번)

`VITE_AUTH_ADAPTER=http` + `VITE_NFT_MINTS_ADAPTER=http` 로 바꾸면 새로고침 유지까지 볼 수
있다. 다만 걸리는 것이 셋이다.

1. 🔴 **CORS.** BE 가 `Access-Control-Allow-Origin: http://localhost:5173` 을 준다. 내 dev
   서버는 **5175**(이 워크트리 전용)라 API 호출이 전부 막힌다. 5173 은 **다른 워크트리가
   쓰고 있다**
2. 🔴 **공유 dev DB 에 쓰기가 일어난다.** `:3000` BE 는 내가 띄운 것이 아니다(다른 워크트리).
   `setProfileImage` 는 쓰기이므로 남의 세션이 보는 데이터를 건드린다
3. **카드가 발행된 계정이 필요하다.** 없으면 마일리지 1,000 M + MetaMask 서명 + 체인 확정까지
   실제로 태워야 한다

## 4. 하지 않을 것

- **발견한 문제를 이 티켓에서 고치기.** 티켓 완료 기준이 *"깨진 것이 있으면 별도 티켓"* 이다
- **`HeaderAvatar` 가 실패를 삼키는 동작 바꾸기.** 전역 헤더에 오류 문구를 띄우지 않는 것은
  `-831` 이 근거를 적어 둔 결정이다
- **목업 스위치를 켠 채 커밋하기.** `SEED_STATUS` 는 확인 뒤 `null` 로 되돌린다.
  커밋 전 `git diff` 로 `fe/` 에 변경이 **하나도 없음**을 확인한다 (이 티켓 산출물은 문서뿐)

## 5. 결정된 것 (2026-09-22 사용자 확인)

**목업 모드까지만 본다.** 3-2 의 여섯 단계 + 3-1 의 302 확인. 공유 dev DB 를 건드리지 않고
MetaMask 도 필요 없다. 3-3 의 세 항목은 결과 문서에 **실측 못 함**으로 명시한다.

http 모드 실측(새로고침 유지)은 5173 이 빌 때 따로 잡는다 — 이 티켓에서는 하지 않는다.
