# S15P21A503-831 — 헤더 닉네임 왼쪽 프로필 사진 아바타

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-831](https://ssafy.atlassian.net/browse/S15P21A503-831) |
| 브랜치 | `feature/S15P21A503-831-header-profile-avatar` |
| 계획서 | [`S15P21A503-831-header-profile-avatar.md`](../../plan/frontend/S15P21A503-831-header-profile-avatar.md) |
| 결과 | **설정한 프로필 사진이 헤더에 보인다.** `/card` 에서 켜고 끄면 **헤더가 즉시 따라 바뀐다.** 프로필 조회는 여전히 로드당 1회 |

---

## 0. 무엇을 만들었나

```text
[비로그인]                      로그인  회원가입

[사진 없음]   내 베팅  내 정보  ( ● )  왕밤빵님  [12,000P 충전› 1,200M]  [로그아웃]
[사진 있음]   내 베팅  내 정보  (사진) 왕밤빵님  [12,000P 충전› 1,200M]  [로그아웃]
```

`-830` 이 프로필 사진 설정을 열었지만 **보이는 곳이 `/card` 안뿐**이었다. 헤더 말풍선이
*"나만의 NFT 카드를 만들고, **프로필 사진으로 등록해요!**"* 라고 말하는데 등록한 것이 어디에도
안 보이는 상태였다 — **이 작업이 그 문구를 참으로 만든다.**

## 1. 구조 — 조회를 한 단계 위로 올렸다

```text
지금                                바꾼 뒤
HeaderAssets                        HeaderUser              ← 조회를 여기가 들고 있다
 ├ useCurrentUserId                  ├ useCurrentUserId
 ├ useEffect(getMyProfile)           ├ useEffect(getMyProfile)   ← 그대로 옮겼다
 └ 칩 렌더                           ├ HeaderAvatar  cid={…}     🆕
                                     ├ {닉네임}님
                                     └ HeaderAssets profile={…}  ← state·effect 없는 순수 표시
```

```text
fe/src/
├── app/
│   ├── api/profileSignal.ts          🆕 프로필 사진 변경 신호
│   └── components/AppHeader.tsx      HeaderUser · HeaderAvatar · HeaderAssets(prop 화)
└── features/nft-cards/
    ├── index.ts                      ipfsImageUrl 공개
    └── hooks/useProfileImage.ts      저장 성공 시 신호 발신
```

### 1-1. 🔴 왜 아바타가 따로 조회하지 않나

`profileImageCid` 는 `GET /users/{userId}` 응답에 들어 있고 **자산 칩이 이미 그 응답을 읽는다.**
아바타가 따로 읽으면 **이메일·전화번호·주소가 실린 응답이 한 화면에서 두 번** 오간다.
저장소가 폴링용으로 `/balance` 를 따로 판 이유가 정확히 그것이다.

> 백엔드가 나눈 이유는 폴링이다 — 충전 확정을 기다리며 잔액을 몇 초마다 다시 읽는데, 본인
> 조회는 이메일·전화번호·주소를 함께 실어 보내므로 개인정보를 계속 내보내게 된다.
> — `fe/src/features/auth/model/types.ts:69`

취약점은 아니다 — 본인이 HTTPS 로 자기 정보를 보는 것이다. **줄일 수 있는데 늘리지 않는다**는
저장소의 기존 판단을 따랐을 뿐이다.

⚠️ 이 재배치는 `CLAUDE.md` §2-3(*"망가지지 않은 것을 리팩터링하지 않는다"*)과 부딪힌다.
**PII 응답 중복이 더 큰 대가**라고 보고 담당자가 재배치로 정했다 (2026-09-21). 그래서 범위를
**조회 위치 이동 + 아바타 추가**로만 묶고 칩 내부는 한 줄도 건드리지 않았다.

### 1-2. 옮긴 것이지 고친 것이 아니다

effect 본문은 **한 글자도 바꾸지 않았다.** 안에 사고 기록이 셋 들어 있다.

| | 왜 있나 |
|---|---|
| `inFlight?.abort()` | 신호가 연달아 오면 오래된 응답이 새 값을 덮는다 |
| `onBalanceChanged` 구독 | `AppHeader` 는 언마운트되지 않아 effect 가 한 번 돌고 끝이다 (`-604`) |
| `profile === null` 에 칩을 비우지 않음 | 잔액을 못 읽는 날 **충전 가는 길까지 사라진다** (`-661`) |

세 번째는 `HeaderAssets` 안에 그대로 남아 있고, 이제 `profile` 을 prop 으로 받는다.

## 2. 🔴 설정 즉시 헤더가 바뀐다 — 새 신호 하나

`/card` 에서 `쓰기` 를 눌러도 헤더는 그대로였다. `AppHeader` 가 언마운트되지 않아 다시 읽지
않기 때문이다 — **새로고침해야 보인다.** 프로필로 걸었는데 헤더가 안 바뀌면 사용자는 설정이
안 된 것으로 읽는다.

`-604` 가 잔액에서 겪은 것과 같은 문제인데 **`balanceSignal` 을 쓸 수 없었다.** 그 파일이
*"잔액을 바꾸는 어댑터는 이 함수를 반드시 부른다"* 로 의미를 못 박고 **호출처 목록까지 주석에
들고 있다.** 프로필 사진 변경을 태우면 그 목록이 거짓이 된다.

| 안 | 판단 |
|---|---|
| **`profileSignal.ts` 신설** | ✅ 채택 (담당자 확인, 2026-09-21). `balanceSignal` 과 같은 모양, 35줄 |
| `balanceSignal` 일반화 | ❌ 멀쩡한 호출처 다섯을 고치는 리팩터링 |
| 그냥 둔다 | ❌ 이 기능의 핵심 순간이 죽는다 |

`AppHeader` 는 **둘 다 듣고 같은 `load()` 를 건다.** 하는 일이 양쪽 같다 — 프로필을 다시 읽는다.

### 2-1. ⚠️ 신호를 어댑터가 아니라 훅에서 보낸다

`betsAdapter` 류는 **어댑터 선택 파일**에서 `notifyBalanceChanged()` 를 부른다. 여기서는
`useProfileImage` 훅에서 부른다.

`authAdapter` 는 **메서드가 열이다**(`checkAvailability` … `getMyBalance`). 하나를 감싸자고 열
줄짜리 위임 객체를 만들면 그 대가가 신호 하나보다 크다. `setProfileImage` 를 부르는 곳이 그 훅
**하나뿐**이라 성립하는 선택이고, **두 번째 호출처가 생기면 어댑터로 내려야 한다.** 그 조건을
`profileSignal.ts` 머리말에 적어 두었다.

## 3. 아바타

| | 값 | 왜 |
|---|---|---|
| 크기 | `size-8` (32px) | 이 줄에서 제일 높은 것이 `로그아웃`(**40px 실측**)이다. 그보다 작아야 헤더가 안 높아진다 — 높아지면 모든 화면이 내려간다 |
| 사진 | `ipfsImageUrl(cid)` + `object-cover` | 🔴 쿼리스트링 없음. CID 가 내용의 해시라 같은 URL 이 다른 내용을 줄 수 없다 |
| 없을 때 | `bg-navy-l1` + `border-n-300` | |
| 실패 | `onError` → 빈 동그라미 | 조용히. 헤더는 전역이라 오류 문구를 띄울 자리가 아니다 |
| 접근성 | `alt="" aria-hidden` | 바로 오른쪽이 `{닉네임}님` 이다 |

🔴 **잉크 면이라 대비 기준이 뒤집힌다.** `-830` 이 `/card`(흰 바탕)에서 쓴 `bg-n-50` 을 그대로
가져오면 잉크 면 위에서 **밝은 점**이 된다. 테두리가 유일한 식별 수단이라 3:1 이 필요하고,
잉크 면 위 `n-300` 이 5:1 로 충족한다 — `로그아웃` 버튼이 이미 같은 근거로 `n-300` 이다.

**`key={cid}` 를 준다.** 없으면 한 번 실패한 뒤 `imageFailed` 가 남아 **새 사진을 걸어도 빈
동그라미 그대로**다.

**링크로 만들지 않았다.** 바로 오른쪽에 `내 정보` 가 이미 있다 (티켓 범위 밖).

### 3-1. `ipfsImageUrl` 은 배럴로 가져온다

`features/nft-cards/index.ts` 에 한 줄 추가했다. `AppHeader` 는 이미 `useHasCard` 를 그
배럴에서 가져오고 있어 **새로 생기는 의존이 아니다.** 공용 위치로 옮기는 안은 하지 않았다 —
쓰는 곳이 아직 이 feature 와 헤더뿐이고, 옮기면 멀쩡한 import 넷이 따라 움직인다.

## 4. 검증 결과

```text
pnpm --filter fe lint        ✅ oxlint 경고 0
pnpm --filter fe typecheck   ✅ tsc -b 통과
pnpm --filter fe build       ✅ 742,700 B (죽은 번들 221~284KB 대비 정상)
grep -rqF -- '/api/v1' fe/dist/assets   ✅
```

빌드는 **`infra/compose/fe.build.args`(전부 `http`) 를 export 한 상태**로 돌렸다. 내 `.env`
(전부 `mock`)로 구우면 CI 와 다른 것을 검증하는 셈이다.

브라우저 (dev 5175, mock, `SEED_STATUS='MINTED'` 임시):

| 확인한 것 | 결과 |
|---|---|
| 사진 없음 | ✅ 닉네임 왼쪽에 빈 동그라미 (`size-8 … border-n-300 bg-navy-l1`) |
| `/card` 에서 `쓰기` | ✅ **헤더 아바타가 즉시 사진으로** — 새로고침 없이 |
| `해제` | ✅ 헤더가 즉시 빈 동그라미로 |
| `src` | ✅ `https://gateway.pinata.cloud/ipfs/bafkrei…` — **쿼리스트링 없음** |
| 이미지 실패 | ✅ `src` 를 없는 파일로 바꾸니 `<img>` 가 사라지고 빈 동그라미. **오류 문구 없음**, 헤더 높이 그대로 |
| 비로그인 | ✅ 아바타 0개 (`로그인 · 회원가입` 만) |
| 헤더 높이 | ✅ **64px — 변화 없음** (아바타 32 < 로그아웃 40) |
| 말풍선 겹침 (1280px) | ✅ 말풍선 오른쪽 끝 372px, `내 베팅` 시작 722px — 350px 여유 |
| 자산 칩 | ✅ 포인트·충전·마일리지 그대로 |

⚠️ **`SEED_STATUS` 는 `null` 로 되돌려 놓았다.** 켜 둔 채 커밋하면 목업 환경의 모든 사용자가
그 상태에 갇힌다.

## 5. 아직 안 끝난 것 / 남은 위험

### 5-1. ⚠️ "조회 1회" 를 네트워크 탭으로 못 봤다

목업 어댑터는 **HTTP 를 타지 않는다.** 그래서 요청 수를 네트워크로 셀 수 없었고, 구조로
확인했다 — `getMyProfile` 호출이 `app/` 전체에서 `HeaderUser` **한 곳뿐**이고
`HttpAuthAdapter` 는 `authApi.getMyProfile` 로 1:1 위임한다.

BE 가 `profileImageCid` 를 내려주는 날 `VITE_AUTH_ADAPTER=http` 로 눈으로 확인할 수 있다.

### 5-2. ⚠️ 배포 환경에서는 아직 빈 동그라미다

BE 에 `profileImageCid` 칸이 **없다**(`fe/docs/api/user-profile-image.md`). 파서가 없는 칸을
`null` 로 두므로 **화면은 죽지 않고** 빈 동그라미로 그린다. BE 가 계약을 채택하는 날 코드 변경
없이 살아난다.

### 5-3. 완료 기준 대비

| | |
|---|---|
| 1. 닉네임 왼쪽 동그라미 아바타 | ✅ |
| 2. 조회 1회 유지 | ✅ 구조로 확인 (§5-1) |
| 3. 기존 동작 그대로 이동 | ✅ effect 본문 무변경 |
| 4. 이미지 실패는 조용히 | ✅ |
| 5. 비로그인 아바타 없음 | ✅ |

### 5-4. 뒤따르는 것

- **BE 티켓** — `User.profileImageCid` 칸 + 설정 API + 남의 CID 차단 + 환불 시 처리 (이정태).
  계약 초안은 `fe/docs/api/user-profile-image.md`. **이제 FE 쪽 작업이 끝났다**
- **남의 아바타**(댓글 작성자 등)는 여전히 범위 밖 — BE 응답에 작성자 CID 를 싣는 별도 작업이 필요하다
