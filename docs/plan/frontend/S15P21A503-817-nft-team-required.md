# S15P21A503-817 — 사진 업로드 화면에 "응원 구단 먼저 고르기" 동선 붙이기

| | |
|---|---|
| 티켓 | [S15P21A503-817](https://ssafy.atlassian.net/browse/S15P21A503-817) |
| 브랜치 | `feature/S15P21A503-817-nft-team-required` |
| 담당 | 이현우 (FE) |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) — 카드 NFT 발행 |
| 관련 | [S15P21A503-759](https://ssafy.atlassian.net/browse/S15P21A503-759) (이 코드를 내보내는 BE, 진행 중) · -816 |

---

## 1. 왜 이 작업이 필요한가

GPU 생성 파이프라인은 `generate_avatar(user_photo_path, team_key)` 다. **어느 구단
유니폼을 입힐지 모르면 이미지를 만들 수 없다** (`docs/ai_api_contract.md` §7-2).
`team_key` 의 정본은 `users.supportedTeam` 이고 **그 값은 NULL 일 수 있다** — 응원 구단은
가입 때도 프로필에서도 **선택 항목**이다 (`-665` 가 "이 칸만 `null` 이 유효하다" 고 못
박았다).

그래서 BE 는 GPU 를 부르기 전에 막고 `422 NFT_MINT_TEAM_REQUIRED` 를 낸다. 지금 FE 는 그
코드를 모른다 — `ApiError` 가 사전에 없는 코드로 떨어져 폴백 문구
*"요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요."* 가 뜬다. **두 번 틀린 문구다.**

1. 무엇을 고쳐야 하는지 말하지 않는다 (구단 선택)
2. **잠시 후 다시 시도하면 똑같이 실패한다.** 사용자가 프로필을 고치기 전에는 영원히 422 다

## 2. 현재 상태

```text
NftUploadPage.tsx
  └ UploadForm
      handleSubmit → nftMintsAdapter.uploadPhoto()
        catch → setSubmitError(toErrorView(cause, '사진을 올리지 못했어요.'))
      submitError 배너: 문구 한 줄 + 오류 번호. 그게 전부다 (동선 없음)
```

- 오류 사전: `fe/src/app/api/client.ts:12-59` `ERROR_MESSAGES`. 도메인별로 묶여 있고
  **NFT 코드 묶음은 아직 없다** — 목업이 던지는 네 코드(`NFT_IMAGE_TOO_LARGE` 등)는
  사전에 없이 목업이 문구를 직접 실어 보내고 있다
- 응원 구단을 고치는 곳: `MyProfilePage` 의 `control="select"` 행 (경로 `/account`,
  `ROUTE_PATHS.me`)
- 제출 버튼은 실패해도 잠기지 않는다 (`canSubmit` 은 파일·동의만 본다) — **완료 기준 3
  ("구단을 고른 뒤 다시 시도")은 이미 구조적으로 열려 있다.** 여기서 깨뜨리지만 않으면 된다

---

## 3. 판단이 필요한 지점

### 3-1. 🔴 동선을 어떤 모양으로 줄 것인가 — **오류 배너 안의 같은 탭 링크**

| 안 | 모양 | 사용자가 잃는 것 | 판단 |
|---|---|---|---|
| A | 배너 안 링크 → `/account` (같은 탭) | 폼 상태(고른 파일 · 동의 2개) | **채택** |
| B | 같은 링크에 `target="_blank"` | 없음 (탭이 살아 있다) | 기각 |
| C | `?returnTo=/card/new` 로 보내고 저장 후 되돌려 보냄 | 없음 | 기각 |

**A 를 고른 이유** — 저장소에 이미 같은 모양이 있다. `WithdrawConfirmPage.tsx:151` 의
`action: { label: '내 정보로', to: ROUTE_PATHS.me }` 가 *"서버 문구만으로는 다음 행동을
고를 수 없는 코드"* 에 링크를 하나 붙이는 장치이고, `SignupSubmitStep` 의
`FAILURE_BY_CODE` 도 *"되돌아갈 단계를 문구에 적고 그 단계로 가는 버튼도 함께 준다"* 로
같은 답을 냈다. **이 화면만 새 모양을 만들 이유가 없다.**

**B 를 기각한 이유** — 폼 상태가 살아남는 것은 분명한 이점이다. 그런데 이 저장소에서
`target="_blank"` 는 **세 곳 전부 외부 링크**다(익스플로러·외부 문서). 내부 경로를 새 탭으로
여는 관례가 없고, 새 탭이 열린 것을 못 알아챈 사용자는 "눌렀는데 아무 일도 없다" 로 읽는다.
잃는 것은 **사진 다시 고르기 + 체크박스 2개**이고, 사진 재선택은 어차피 `File` 이 내비게이션을
넘지 못해 A·C 모두에서 발생한다.

**C 를 기각한 이유** — 되돌아오는 경로를 만들려면 `MyProfilePage`(= `features/auth/`)가
`returnTo` 를 해석해 줘야 한다. **다른 에이전트가 지금 그 폴더를 고치고 있어 손대지 않는다**
(작업 지시). 범위도 이 티켓의 세 줄짜리 완료 기준보다 커진다.

### 3-2. 문구의 말투 — 사전은 합쇼체, 화면은 요체

`ERROR_MESSAGES` 는 **전부 합쇼체**다(*"베팅이 마감된 경기입니다."*). 업로드 화면은
**전부 요체**다(*"사진을 올리지 못했어요."*). 사전에 요체를 한 줄 끼우면 사전이 깨지고,
합쇼체를 그대로 화면에 띄우면 화면이 깨진다.

저장소가 이미 답을 냈다 — `WithdrawConfirmPage` 의 `FAILURE_COPY.headline` 이
**사전/서버 문구를 화면 말투로 덮는** 자리다. 같은 방법을 쓴다.

- 사전(`client.ts`): `'응원 구단을 먼저 선택해 주세요.'` (합쇼체, 이웃과 같게)
- 화면(`NftUploadPage`): `'응원 구단을 먼저 골라 주세요.'` 로 덮는다 (요체)

### 3-3. 제출 전에 미리 막을 수도 있지 않나 — 하지 않는다

"프로필을 읽어 `supportedTeam` 이 없으면 버튼을 잠근다" 가 더 친절해 보이지만,
`AuthUser` 에 `supportedTeam` 이 **없다**(`nickname`·`walletAddress`·`role` 뿐). 읽으려면
업로드 화면이 프로필 API 를 한 번 더 부르고 `features/auth` 에 의존해야 한다. **판정의
정본은 서버**이고 티켓이 요구한 것은 422 를 처리하는 것이다. 넣지 않는다.

### 3-4. 목을 어떻게 낼 것인가 — `SEED_STATUS` 옆의 개발 스위치

서버는 아직 이 코드를 안 보낸다(-759 진행 중). `mockNftMintsAdapter` 에 이미 같은 목적의
스위치(`SEED_STATUS`)가 있으므로 그 옆에 `SEED_TEAM_MISSING` 을 둔다. 기본값 `false`,
켜면 `uploadPhoto` 가 422 를 던진다.

**문구를 싣지 않고 던진다.** 코드가 사전에 있으므로 `ApiError` 생성자가 사전에서 집어 온다 —
같은 목업으로 완료 기준 1(사전 등재)까지 함께 확인된다. 목업의 다른 네 코드가 문구를 싣는
것은 그 코드들이 **사전에 없어서**다.

---

## 4. 무엇을 할 것인가

### 4-1. `fe/src/app/api/client.ts` — 사전에 한 줄 (+ NFT 묶음 주석)

```diff
   CLAIM_CHAIN_REJECTED: '체인이 수령 요청을 되돌렸습니다. 잔액은 그대로입니다.',
+
+  // NFT 발행 전용 코드(S15P21A503-817). 다시 눌러도 같은 결과라 '다시 시도' 를 권하지 않는다 —
+  // 프로필에서 응원 구단을 고르기 전에는 영원히 422 다. 고칠 자리로 보내는 것은 화면이 한다.
+  NFT_MINT_TEAM_REQUIRED: '응원 구단을 먼저 선택해 주세요.',
 }
```

### 4-2. `fe/src/features/nft-cards/components/NftUploadPage.tsx`

`submitError: ErrorView | null` → `SubmitFailure | null` (한 상태로 유지한다. 별도
boolean state 를 두면 둘이 어긋날 수 있다).

```ts
type SubmitFailure = ErrorView & { teamRequired: boolean }
```

- `toSubmitFailure(cause)`: `toErrorView` 결과에 코드 판정을 얹고, 그 코드면 문구를 요체
  headline 으로 덮는다
- 배너: 기존 문구·오류 번호 아래에 **`/account` 링크 하나**. 스타일은 이 파일에 이미 있는
  `OUTLINE_BUTTON`(오류 화면의 "다시 시도" 와 같은 것)을 쓴다 — 새 공용 컴포넌트를 만들지
  않는다 (`fe/AGENTS.md:55`)
- 제출 버튼은 그대로 둔다. 돌아와서 다시 올릴 수 있어야 한다 (완료 기준 3)

### 4-3. `fe/src/features/nft-cards/adapters/mockNftMintsAdapter.ts`

`SEED_TEAM_MISSING` 스위치 + `uploadPhoto` 의 거절 분기 하나.

**순서: 파일 검증(400) → 진행 중/이미 발행(409) → 구단(422).** 이미 생성이 돌고 있으면
구단 이야기를 꺼낼 자리가 아니다 — 그 사용자는 지금 할 일이 다르다.

---

## 5. 검증

| # | 단계 | 확인 |
|---|---|---|
| 1 | `pnpm --filter fe lint` | 경고 0 |
| 2 | `pnpm --filter fe typecheck` | 오류 0 |
| 3 | 배포 인자로 `pnpm --filter fe build` | 성공 |
| 4 | 새 문구가 번들에 있는지 | `grep -rqF '응원 구단을 먼저'` on `fe/dist` |

⚠️ **브라우저 확인은 이 작업에서 하지 않는다** (병렬 작업 중이라 5173 을 점유하지 않는다).
목업 스위치를 켜는 절차를 결과 문서에 적어 두어 사람이 1분 안에 재현할 수 있게 한다.

## 6. 범위 밖 — 손대지 않는 것

- `fe/src/features/auth/` (`MyProfilePage` 의 구단 선택 행) — 다른 에이전트가 작업 중
- 목업의 나머지 네 코드를 사전으로 옮기는 것 — 이 티켓이 시킨 일이 아니다 (결과 문서에
  보고만 한다)
- 커밋 · push · MR
