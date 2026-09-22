# [FE] 카드로 헤더 프로필 사진 설정·해제가 되는지 점검 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-868](https://ssafy.atlassian.net/browse/S15P21A503-868) |
| 브랜치 | `docs/S15P21A503-868-profile-image-toggle-audit` (`develop` `a7b9fad1` 기준) |
| 계획서 | [`docs/plan/frontend/S15P21A503-868-profile-image-toggle-audit.md`](../../plan/frontend/S15P21A503-868-profile-image-toggle-audit.md) |
| 담당 | 임지영 (FE) |

**한 줄 결과** — **동작한다.** `쓰기` → 헤더 아바타가 새로고침 없이 바뀌고, `해제` → 빈
동그라미로 돌아온다. 이미지는 `-854` 가 만든 서버 리다이렉트를 **실제로 거쳐서** 받아 온다.
**고칠 것은 나오지 않았다** — 코드 변경 없이 문서만 남긴다.

---

## 0. 개념 정리

| 말 | 뜻 |
|---|---|
| **아바타** | 헤더 닉네임 왼쪽의 32px 동그라미. 사진이 없으면 빈 동그라미(`<span>`), 있으면 `<img>` |
| **CID** | IPFS 에서 파일을 가리키는 주소. 내용의 해시라 **같은 CID 는 영원히 같은 파일**이다 |
| **`profileSignal`** | "내 프로필 사진이 바뀌었다" 를 같은 탭 안에서 알리는 신호. 헤더가 이걸 듣고 다시 조회한다 |
| **리다이렉트 엔드포인트** | `GET /api/v1/nft-images/{cid}`. 우리 서버가 IPFS 게이트웨이로 **302** 를 낸다 (`-854`) |

## 1. 구조 — 무엇을 어디서 확인했나

`쓰기` 한 번이 지나가는 길은 이렇다. **점검 대상은 이 사슬 전체**다.

```text
[쓰기] 클릭
  → useProfileImage.save(cid)            hooks/useProfileImage.ts
  → authAdapter.setProfileImage()        PATCH /users/{id}/profile-image
  → notifyProfileImageChanged()          app/api/profileSignal.ts   ← 같은 탭 EventTarget
      ↓
  → AppHeader 가 구독하고 GET /users/{id} 재조회
  → HeaderAvatar cid={profileImageCid}
  → <img src={nftImageUrl(cid)}>         → 우리 서버 302 → IPFS 게이트웨이
```

**목업 모드로 점검했다** (사용자 결정). 성립하는 근거가 하나 있다 —

> 🔴 **목업의 자리표시자 CID 가 실제로 핀된 진짜 PNG 다.**
> `bafkreigectgq4icn5f2pon2ty7ri25ry46zwsg5ywgrlvnvslo375v6oo4` 는 `-716` 의 업로드 시험
> 산물로, 게이트웨이가 `image/png` 70B(1x1 분홍 픽셀)로 응답한다.

덕분에 목업이라도 **아바타 이미지는 가짜가 아니다** — 우리 BE 302 를 거쳐 IPFS 에서 실제
바이트를 받아 그린다. `-854` 가 바꾼 경로가 그대로 검증된다. `/card` 에 카드가 있는 상태를
만들려고 목업의 개발 확인용 스위치(`SEED_STATUS = 'MINTED'`)를 잠깐 켰고 **확인 후 `null` 로
되돌렸다** (§4-2).

## 2. 검증 결과

dev 서버는 이 워크트리 전용 5175 로 띄웠다 (5173 은 다른 워크트리 점유). 계정은 목업
`yebin`(왕밤빵).

| # | 확인한 것 | 결과 |
|---|---|---|
| 1 | `/card` 진입 (`MINTED`) | ✅ 카드 번호 `#1` · 상태 `발행 완료` · *"이 카드를 프로필 사진으로 쓸까요?"* + `쓰기` |
| 2 | `쓰기` → **새로고침 없이** 헤더 갱신 | ✅ 빈 `<span>` → `<img>` 로 교체. 페이지 이동·리로드 없음 |
| 3 | 그 이미지가 **정말 로드됐나** | ✅ `complete: true`, `naturalWidth/Height = 1` (1x1 PNG 원본 크기). `src` = `http://localhost:3000/api/v1/nft-images/bafkrei…v6oo4` |
| 4 | 줄 문구·버튼 전환 | ✅ *"프로필 사진으로 쓰고 있어요."* + 버튼이 `해제` 로 |
| 5 | `해제` | ✅ 헤더가 빈 `<span>` 으로 복귀. 문구도 *"…쓸까요?"*, 버튼도 `쓰기` 로 복귀 |
| 6 | 다시 `쓰기` (왕복) | ✅ 또 `<img>` 로 붙고 로드됨 (`naturalWidth 1`) |
| 7 | `Authorization` 없이 302 (`@Public()`) | ✅ 맨 curl → `302` · `Location: https://gateway.pinata.cloud/ipfs/…` · `Cache-Control: public, max-age=300`. `WWW-Authenticate` 없음 |
| 8 | 헤더 높이 불변식 (`-831`) | ✅ 데스크톱 64px / 375px 200px — **사진일 때와 빈 동그라미일 때가 같다.** 아바타는 두 경우 모두 32×32 |
| 9 | 375px 가로 넘침 | ✅ 없음 (`scrollWidth ≤ innerWidth`) |

8번이 이 점검에서 제일 값싸게 얻은 확신이다. `-831` 이 *"32px 을 넘기면 헤더가 높아져 모든
화면이 내려간다"* 를 근거로 크기를 고정했는데, **사진이 붙어도 헤더 높이가 1px 도 안 움직였다.**

시각 확인: 헤더 닉네임(`왕밤빵님`) 왼쪽 동그라미가 분홍으로 채워진 것을 스크린샷으로 봤다.
(1x1 PNG 가 `object-cover` 로 늘어난 것이라 목업에서는 단색으로 보인다. 실제 카드에서는
카드 이미지가 원형으로 잘려 보인다.)

## 3. 실측하지 못한 것 셋

계획서 3-3 에 미리 적어 둔 항목이다. **추측으로 통과 표시를 하지 않았다.**

| 항목 | 왜 못 봤나 | 코드로 확인한 것 |
|---|---|---|
| **새로고침 뒤에도 유지** | 목업은 메모리에만 저장한다. 세션도 `localStorage` 를 안 써서 **새로고침하면 로그아웃**된다 | `setProfileImage` 는 `PATCH /users/{id}/profile-image` 를 부르고 응답의 `profileImageCid` 로 상태를 갱신한다. 서버에 남는지는 **http 모드에서만** 확인된다 |
| **발행 직후 `/card/decide` 묻기** | `ProfileImageAsk` 는 `mintedCid !== null` 일 때만 뜨고, 그 값은 `mint()` 응답에서만 채워진다 → **MetaMask 서명을 지나야** 도달. 이 브라우저에 MetaMask 가 없다 | `/card` 의 `ProfileImageRow` 와 **같은 훅(`useProfileImage`)·같은 `save()`** 를 쓴다. 다른 것은 문구와 `나중에` 버튼뿐이다 |
| **설정만 실패했을 때 문구** | 위와 같은 화면 안에 있고, 실패를 만들려면 잘못된 CID 를 보내야 하는데 **화면이 그럴 수 없다** | `NftDecidePage.tsx` 의 `ProfileImageAsk` 는 `error !== null` 일 때 *"프로필 사진만 설정하지 못했어요. 카드는 발행됐어요."* 를 `role="alert"` 로 띄운다. 문구는 요구대로 있다 |

> 📌 **덧붙임 — dev 서버에서 담당자가 직접 확인했다** (2026-09-22).
> `http://j15a503.p.ssafy.io:8001` (http 어댑터 · 실제 BE·DB)에서 본인 계정으로 로그인해
> **동작하는 것을 확인**했다. 위 표는 목업 기준의 항목별 실측이고, 이 확인은 항목별로
> 쪼개 기록하지 않았다.
>
> 확인 과정에서 걸린 것은 기능이 아니라 **계정을 잘못 골라 로그인한 것**이었다. dev(:8001)와
> prod(도메인 루트)는 compose 프로젝트가 갈려 **DB 가 서로 다르다** — 한쪽 DB 를 고치고
> 다른 쪽 화면을 보면 영원히 반영되지 않는다. 다음 사람이 같은 데서 헤매지 않게 적어 둔다.

**제 쪽에서 http 모드 실측은 하지 않았다** (사용자 결정). 막는 것이 셋이었다 — BE 가
`Access-Control-Allow-Origin: http://localhost:5173` 만 주는데 내 dev 서버가 5175 이고,
`:3000` BE 는 **다른 워크트리 것**이라 `setProfileImage` 쓰기가 공유 dev DB 에 남으며, 발행된
계정이 필요하다. **5173 이 빌 때 따로 잡는 것을 권한다.**

## 4. 남은 위험 / 관찰

### 4-1. 이 자리는 여전히 실패를 조용히 삼킨다

`HeaderAvatar` 는 `onError` 에서 빈 동그라미로 되돌아가고 아무 문구도 띄우지 않는다. 그 판단
자체는 `-831` 이 근거를 적어 둔 것이고 **바꾸지 않았다.** 다만 대가는 그대로다 — 게이트웨이가
죽거나 핀이 빠지면 사용자에게는 **"사진을 안 걸었네" 처럼 보인다.** 이번 점검이 필요했던
이유이고, `-854` 가 게이트웨이를 서버 env 로 옮겨 둔 것이 그 위험을 줄이는 장치다.

### 4-2. 목업 스위치는 되돌렸다

`mockNftMintsAdapter.ts` 의 `SEED_STATUS` 를 `'MINTED'` 로 켜서 확인하고 `null` 로 되돌렸다.
커밋 전 `git diff -- fe/` 가 **비어 있음**을 확인했다. 이 티켓의 산출물은 문서 둘뿐이다.

### 4-3. 결과 문서 폴더가 둘로 갈려 있다

티켓 본문은 `docs/result/fe/` 라고 적었는데(내가 쓴 문장이다) 최근 FE 티켓은 전부
`docs/result/frontend/` 를 쓴다. **관행 쪽에 뒀다.** `docs/plan/fe/`(11건) vs
`docs/plan/frontend/`(202건)로 갈린 상태는 정리 거리로 남는다 — 이 티켓에서 옮기지 않았다.

### 4-4. 린트·타입체크는 실행 대상이 아니다

코드 변경이 없다 (문서 둘만 추가). `pnpm --filter fe lint` · `typecheck` 는 돌리지 않았다 —
직전 티켓 `-867` 에서 같은 트리 기준으로 통과한 것이 마지막 상태다.
