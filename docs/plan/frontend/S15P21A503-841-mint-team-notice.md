# [FE] 카드 발행 화면에 적용될 응원 구단 미리 보여주기 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-841](https://ssafy.atlassian.net/browse/S15P21A503-841) |
| 제목 | [FE] 카드 발행 화면에 적용될 응원 구단 미리 보여주기 |
| 브랜치 | `feature/S15P21A503-841-mint-team-notice` (`develop` 기준) |
| 담당 | 임지영 (FE) |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) [DEV-블록체인] 카드 NFT 발행 |
| 관련 | `relates to` [S15P21A503-766](https://ssafy.atlassian.net/browse/S15P21A503-766) (이 화면을 만든 티켓) |

**완료 기준** (티켓 원문)

- 폼 위쪽에 적용될 구단을 보여준다 + `내 정보`로 가는 **바꾸기** 링크
- 코드→이름 변환은 `@app/shared` 의 `KBO_TEAMS` 가 정본. 모르는 코드는 그대로 보여준다
- **미선택이면 제출을 막는다** — 사진 입력·동의·제출 버튼을 잠그고 `내 정보에서 구단 고르기` 링크를 띄운다
- 🔴 **422 처리를 지우지 않는다** (사전 차단은 덧붙이는 것이지 대체가 아니다)
- 프로필 조회는 `authAdapter.getMyProfile(userId, signal)` 하나. `AbortSignal` 을 넘긴다
- **조회 실패·조회 전에는 막지 않는다**
- 목업으로 구단 있음·없음 양쪽을 다 본다

---

## 1. 왜 이 작업이 필요한가

카드 이미지는 `generate_avatar(사진, team_key)` 로 만들어지고, `team_key` 의 정본은
`users.supportedTeam` 이다 (`docs/ai_api_contract.md` §7-2, `-665`). 그런데 **화면은 그 사실을
한 글자도 말하지 않는다.**

결과가 둘로 갈린다.

1. **구단을 안 고른 사람** — 사진 고르고, 동의 두 개 체크하고, 제출한 뒤에야
   `422 NFT_MINT_TEAM_REQUIRED` 를 받는다. `File` 은 내비게이션을 넘지 못해서 내 정보에
   다녀오면 **사진을 처음부터 다시 골라야 한다.** 고칠 수 있는 실패를 가장 비싼 자리에서
   알려주는 셈이다.
2. **구단을 고른 사람** — 자기 카드가 어느 구단 유니폼으로 나올지 **모른 채** 1,000 M 을
   건다. 되돌릴 수 없는 민팅이 뒤에 있는 흐름(ADR-0014)에서 이건 값싼 안내가 아니다.

## 2. 현재 상태

**있는 것**

| | 위치 |
|---|---|
| 실패 후 안내 + `내 정보` 링크 | `fe/src/features/nft-cards/components/NftUploadPage.tsx:359-368` |
| `422` 코드 상수와 문구 | 같은 파일 `:56`·`:63`, 사전은 `app/api/client.ts:63` |
| 프로필 조회 경계 | `authAdapter.getMyProfile(userId, signal)` (`features/auth` 배럴) |
| 구단 코드→이름 | `@app/shared` 의 `KBO_TEAMS` (`code` 축약명 · `name` 정식명) |
| 3-state 선례 | `useProfileImage.ts` — `undefined` 모름 / `null` 확정 없음 |
| 목업 계정 | `yebin`(구단 `LG`) · `dohyun`(구단 `null`), 둘 다 비밀번호 `password1` |

**없는 것**

- 이 화면의 프로필 조회. `NftUploadPage` 는 `useCurrentUserId()` 로 **id 만** 알고 프로필은 안 읽는다
- 제출 전 구단 안내·차단. 지금 `canSubmit` 은 `file`·`fileError`·동의 두 개만 본다 (`:232`)

## 3. 무엇을 할 것인가

**파일 하나만 고친다** — `fe/src/features/nft-cards/components/NftUploadPage.tsx`.

### 3-1. `UploadForm` 안에서 프로필을 한 번 읽는다

```ts
const [supportedTeam, setSupportedTeam] = useState<string | null | undefined>(undefined)
// useEffect: authAdapter.getMyProfile(userId, controller.signal) → setSupportedTeam(profile.supportedTeam)
//            실패·중단은 undefined 로 남긴다
```

- **`undefined` 와 `null` 을 뭉개지 않는다.** `undefined` 는 *"아직 모름"*(조회 전·실패),
  `null` 은 *"확정된 미선택"* 이다. 뭉개면 조회가 끝나기 전에 폼이 잠겼다 풀렸다 한다.
  `useProfileImage` 가 같은 이유로 같은 구분을 쓴다.
- **훅으로 빼지 않는다.** 소비자가 여기 하나뿐이다 (`CLAUDE.md` §2-2).
  두 번째 화면이 같은 값을 읽게 되면 그때 `hooks/` 로 뺀다.
- `GENERATING` 중에는 `UploadForm` 자체가 렌더되지 않으므로 **폴링 중 불필요한 조회가 없다.**

### 3-2. 폼 맨 위에 구단 줄을 그린다

비용 카드(`발행 비용` / `계정당 발행 횟수`) **위**에 놓는다. 값을 치르기 전에 *"무엇이
만들어지는가"* 를 먼저 알려야 순서가 맞다.

| `supportedTeam` | 화면 |
|---|---|
| `'LG'` 등 | `카드는 LG 트윈스 유니폼으로 만들어져요.` + `바꾸기` 링크(`ROUTE_PATHS.me`) |
| `null` | 경고 톤 카드 — `응원 구단을 먼저 골라 주세요.` + `내 정보에서 구단 고르기` 버튼 링크 |
| `undefined` | **아무것도 그리지 않는다.** 폼은 평소대로 |

- 이름 변환은 `KBO_TEAMS.find((team) => team.code === code)?.name ?? code`.
  **모르는 코드는 그대로 보여준다** — `MyProfilePage.tsx:74` 의 `teamName` 과 같은 규칙이다.
  그 함수는 `MyProfilePage` 안의 모듈 지역 함수라 **공용으로 빼지 않고 이 파일에 같은 두 줄을
  쓴다.** 배럴에 없는 것을 꺼내려면 `features/auth` 의 공개 API 를 넓혀야 하는데, 두 줄을
  아끼자고 feature 경계를 흔들 이유가 없다.
- 🔴 **미선택 카드에서 새 탭을 열지 않는다.** `:352` 주석의 판단을 그대로 따른다.

### 3-3. 미선택이면 잠근다

`const teamMissing = supportedTeam === null` 하나로 묶는다.

- `canSubmit` 에 `!teamMissing` 을 더한다
- 파일 입력·동의 체크박스 두 개에 `disabled={teamMissing}`
- **`undefined` 는 잠그지 않는다.** 조회가 실패했다고 발행을 못 하게 만들면, 안내 하나
  때문에 기능이 죽는다. 그 경우는 기존 422 경로가 받는다

### 3-4. 손대지 않는 것

- `TEAM_REQUIRED_CODE` · `toSubmitFailure` · 제출 실패 배너 — **그대로 둔다.**
  다른 탭에서 구단을 비우면 조회 이후에도 422 가 온다. 서버가 여전히 정본이다

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 구단 있는 계정 | `VITE_AUTH_ADAPTER=mock` · `yebin`/`password1` 로 로그인 → `/card/new` 에 `LG 트윈스 유니폼으로 만들어져요` + `바꾸기` 링크 |
| 2. 링크 동선 | `바꾸기` 클릭 → `/me` 이동 (새 탭 아님) |
| 3. 구단 없는 계정 | `dohyun`/`password1` → 경고 카드 + `내 정보에서 구단 고르기`, 파일 입력·동의·제출 버튼 전부 잠김 |
| 4. 조회 실패 | `mockAuthAdapter.getMyProfile` 을 일시로 reject 시켜 **구단 줄만 사라지고 폼은 그대로 쓰이는지** 확인 (원복) |
| 5. 422 생존 | `mockNftMintsAdapter.ts:47` `SEED_TEAM_MISSING = true` 로 두고 구단 있는 계정으로 제출 → 기존 실패 배너와 링크가 그대로 뜨는지 (원복) |
| 6. 반응형 | 375px 에서 구단 줄·버튼이 넘치지 않는지 |
| 7. 정적 검사 | MR 직전 `pnpm --filter fe lint` · `pnpm --filter fe typecheck` **각각 한 번** |

## 5. 하지 않을 것

- **발행 화면에서 구단 고르기** — 업로드 요청은 `uploadPhoto(userId, file)` 뿐이라
  `teamKey` 를 넣으려면 BE 계약이 바뀌어야 한다. FE 단독으로 못 한다
- 개인정보 동의문의 구단 수집 목적 문구 (`PrivacyConsentText.tsx:84`) — 별도 티켓
- `MyProfilePage` 의 `teamName` 공용화, `features/auth` 배럴 확장
- 구단 색·로고 사용 — 안내 한 줄에 색표를 끌어오지 않는다
- `useMintStatus`·`GeneratingPanel`·동의문·`photoFile` 검증 — 건드리지 않는다

## 6. 열린 질문

1. **미선택일 때 "폼 잠금" 대신 "폼을 안내 카드로 통째 교체"** 도 가능하다. 잠금 쪽으로
   잡은 이유는 화면 구조가 그대로 남아 *무엇을 하려던 화면인지*가 보이고, 티켓 문구도
   *"쓰지 못하게 두고"* 이기 때문이다. 교체가 낫다고 보면 알려주면 바꾼다.
2. 구단 줄을 **비용 카드 위**에 두는 것으로 잡았다. 아래가 낫다고 보면 한 줄 이동이다.
