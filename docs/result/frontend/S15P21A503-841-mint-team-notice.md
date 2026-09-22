# [FE] 카드 발행 화면에 적용될 응원 구단 미리 보여주기 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-841](https://ssafy.atlassian.net/browse/S15P21A503-841) |
| 브랜치 | `feature/S15P21A503-841-mint-team-notice` (`develop` 기준, `1204a1e2`) |
| 계획서 | [`docs/plan/frontend/S15P21A503-841-mint-team-notice.md`](../../plan/frontend/S15P21A503-841-mint-team-notice.md) |
| 결과 | **카드 발행 화면이 "어느 구단 유니폼으로 만들어지는지" 를 제출 전에 말한다.** 구단을 안 골랐으면 사진을 고르기 전에 폼이 잠기고 `내 정보` 로 보낸다. 파일 1개 · +98줄 |

---

## 0. 개념 정리

처음 보는 사람을 위해 이 문서에 계속 나오는 것부터.

| 말 | 뜻 |
|---|---|
| **카드 발행** | 사용자가 사진을 올리면 AI 가 **응원 구단 유니폼을 입힌 이미지**를 만들고, 마음에 들면 NFT 로 굽는 흐름. 화면 순서는 업로드(`/card/new`) → 생성 → 결정(`/card/decide`) → 민팅 |
| **`supportedTeam`** | 회원의 응원 구단. `users` 테이블의 **선택 항목**이라 `null` 일 수 있다. 값은 축약명(`'LG'`) |
| **`team_key`** | 이미지 생성 함수 `generate_avatar(사진, team_key)` 의 두 번째 인자. 그 정본이 위 `supportedTeam` 이다 (`docs/ai_api_contract.md` §7-2) |
| **`NFT_MINT_TEAM_REQUIRED`** | 구단이 비어 있을 때 BE 가 **GPU 를 부르기 전에** 업로드를 거절하는 422 오류 코드 |

## 1. 무엇이 문제였나

업로드 화면은 구단을 **한 글자도 말하지 않았다.** 그래서

- 구단을 안 고른 사람은 *사진 고르기 → 동의 2개 → 제출* 을 다 한 뒤에야 422 를 받았다.
  `File` 객체는 페이지 이동을 넘지 못하므로, 내 정보에 다녀오면 **사진부터 다시** 골라야 했다.
- 구단을 고른 사람은 자기 카드가 어느 유니폼으로 나올지 **모른 채** 1,000 M 을 걸었다.

## 2. 구조 — 무엇이 어디에 생겼나

**파일은 하나만 바뀌었다.**

```
fe/src/features/nft-cards/components/NftUploadPage.tsx   (+98 / -6)
```

화면(`UploadForm`)이 그리는 순서가 이렇게 된다. **굵은 줄이 새로 생긴 자리**다.

```
[지난번 발행 실패 안내]        ← 있을 때만
**[적용될 응원 구단]**          ← 새로 생김
[발행 비용 · 계정당 횟수]
[사진 고르기]                  ← 구단 미선택이면 잠김
[동의 두 가지]                 ← 구단 미선택이면 잠김 (fieldset)
[제출 실패 배너]               ← 그대로 (422 포함)
[제출 버튼]                    ← 구단 미선택이면 잠김
```

데이터가 오는 길은 기존 경계를 그대로 쓴다. **새 API·새 어댑터·새 폴더가 없다.**

```
UploadForm ──► authAdapter.getMyProfile(userId, signal) ──► (mock | http)
                     └─ profile.supportedTeam
```

**세 갈래로 갈린다.** 이 구분이 이 티켓의 전부다.

| `supportedTeam` | 뜻 | 화면 | 폼 |
|---|---|---|---|
| `undefined` | **아직 모른다** (조회 전 · 조회 실패) | 아무것도 안 그린다 | 평소대로 쓸 수 있다 |
| `null` | **안 골랐다** (확정) | 경고 카드 + `내 정보에서 구단 고르기` | **잠긴다** |
| `'LG'` 등 | 골랐다 | `카드는 LG 트윈스 유니폼으로 만들어져요.` + `바꾸기` | 평소대로 |

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. 프로필을 한 번 읽는다

```ts
const [supportedTeam, setSupportedTeam] = useState<string | null | undefined>(undefined)

useEffect(() => {
  const controller = new AbortController()
  void authAdapter.getMyProfile(userId, controller.signal).then(
    (profile) => { if (!controller.signal.aborted) setSupportedTeam(profile.supportedTeam) },
    () => { /* 모르는 채로 둔다 */ },
  )
  return () => controller.abort()
}, [userId])
```

- **`undefined` 와 `null` 을 뭉개지 않는다.** 뭉개면 조회가 끝나기 전 잠깐 "미선택" 으로 읽혀
  폼이 잠겼다 풀린다. `useProfileImage.ts` 가 같은 이유로 같은 구분을 쓴다.
- **조회 실패를 오류로 띄우지 않는다.** 안내 한 줄을 못 읽었다고 발행을 막으면 기능이 안내에
  인질로 잡힌다. 실패하면 구단 줄만 없는 **원래 화면**이 된다.
- 훅으로 빼지 않았다 — 소비자가 여기 하나다 (`CLAUDE.md` §2-2).
- `GENERATING` 중에는 `UploadForm` 자체가 렌더되지 않으므로 **폴링에 딸려 도는 조회가 없다.**

### 3-2. 잠금은 한 줄에서 나온다

```ts
const teamMissing = supportedTeam === null

const canSubmit =
  file !== null && fileError === null && agreedPermanence && agreedTransfer && !teamMissing
```

`teamMissing` 하나를 세 곳이 쓴다 — 파일 입력의 `disabled`, 동의 `fieldset` 의 `disabled`,
그리고 위 `canSubmit`.

**동의 두 개는 `fieldset` 째로 잠갔다.** `ConsentBox` 에 `disabled` props 를 새로 뚫지 않은
것은, 잠금이 `fieldset` 의 원래 기능이기 때문이다. 확인해 보면 체크박스의 `disabled` **속성**은
`false` 지만 `:disabled` 에는 걸리고 클릭해도 체크되지 않는다.

### 3-3. 문장 하나를 두 자리가 나눠 쓴다

```ts
const TEAM_REQUIRED_MESSAGE = '응원 구단을 먼저 골라 주세요.'
const UPLOAD_FAILURE_COPY: Record<string, string> = {
  [TEAM_REQUIRED_CODE]: TEAM_REQUIRED_MESSAGE,
  …
}
```

제출 **전** 안내와 제출 **후** 422 배너가 같은 문장이어야 한다. 미리 막았는데도 서버가 거절하는
경우(다른 탭에서 구단을 비운 경우)에 문장이 다르면 사용자는 **다른 문제가 생겼다고 읽는다.**

### 3-4. 지우지 않은 것

`TEAM_REQUIRED_CODE` · `toSubmitFailure` · 제출 실패 배너와 그 링크는 **그대로 두었다.**
구단의 정본은 여전히 서버다. 사전 차단은 헛수고를 줄이는 장치이지 검증의 대체가 아니다.

### 3-5. 구단 이름

```ts
function teamName(code: string): string {
  return KBO_TEAMS.find((team) => team.code === code)?.name ?? code
}
```

`@app/shared` 의 `KBO_TEAMS` 가 정본이고, **모르는 코드는 그대로 보여준다** — 숨기면 서버가
목록에 없는 값을 주기 시작한 날 원인을 못 찾는다. `MyProfilePage` 의 같은 함수를 꺼내 쓰지
않은 것은, 그러려면 `features/auth` 의 공개 API 를 두 줄 때문에 넓혀야 하기 때문이다.

## 4. 검증 결과

목업(`VITE_AUTH_ADAPTER=mock` · `VITE_NFT_MINTS_ADAPTER=mock`)으로 dev 서버(5175)에서 확인했다.

| 확인 | 방법 | 결과 |
|---|---|---|
| 구단 있는 계정 | `yebin` / `password1` (구단 `LG`) → `/card/new` | ✅ `카드는 LG 트윈스 유니폼으로 만들어져요. 바꾸기` |
| `바꾸기` 동선 | 링크 클릭 | ✅ 같은 탭에서 `/account` 로 이동 |
| 구단 없는 계정 | `dohyun` / `password1` (구단 `null`) | ✅ 경고 카드 + `내 정보에서 구단 고르기` |
| 실제로 잠기는가 | 위 상태에서 DOM 확인 | ✅ 파일 입력 `disabled`, `fieldset` `disabled`, 제출 `disabled`. 체크박스는 `:disabled` 에 걸리고 **클릭해도 체크되지 않음** |
| 조회 실패 | `mockAuthAdapter.getMyProfile` 을 일시로 500 으로 만들고 확인 (원복함) | ✅ 구단 줄만 사라지고 파일 입력·동의는 그대로 쓸 수 있음 |
| 422 가 살아 있는가 | `mockNftMintsAdapter` 의 `SEED_TEAM_MISSING = true` 로 두고 구단 있는 계정으로 실제 제출 (원복함) | ✅ 기존 실패 배너와 `내 정보에서 구단 고르기` 링크 그대로 |
| 375px | 모바일 뷰포트 | ✅ 안내 카드·버튼 넘침 없음 |
| 콘솔 | 오류 로그 | ✅ 없음 |

```
pnpm --filter fe lint        → oxlint 통과 (출력 없음)
pnpm --filter fe typecheck   → tsc -b 통과
```

⚠️ `pnpm --filter @app/shared build` 를 먼저 돌려야 한다. `dist` 가 gitignore 라 빌드 전에는
`KBO_TEAMS` 의 타입이 잡히지 않는다.

**돌리지 않은 것**: `pnpm fe:build`(라우팅·Vite 설정·환경 변수를 건드리지 않았다), 백엔드 연동
확인(BE 의 `supportedTeam` 응답은 목업으로만 봤다).

## 5. 남은 위험 · 보고할 것

1. **조회가 한 번 더 늘었다.** 이 화면에 들어오면 `GET /users/{userId}` 가 한 번 나간다.
   `-831` 이 헤더에서 프로필 응답 중복을 줄인 것과 반대 방향이지만, 화면이 다르고 시점이
   달라(헤더는 상시, 이 화면은 진입 시 1회) 합치지 않았다. **같은 화면에서 프로필을 두 번
   읽는 코드가 생기면 그때 위로 올린다.**
2. **`null` 과 "목록에 없는 코드" 는 다르게 다룬다.** 서버가 `'LGG'` 같은 오타를 주면 잠기지
   않고 그 글자가 그대로 뜬다. 의도한 것이다(원인이 보이게) — 다만 그 상태로 제출하면 BE 가
   어떻게 거절하는지는 **확인하지 못했다.** 목업에 그 경우가 없다.
3. **prettier 를 파일 전체에 돌리지 않았다.** 한 번 돌렸더니 내 변경과 무관한 40여 줄이
   재정렬됐다 — 이 파일은 `printWidth: 100` 기준으로 포맷돼 있지 않고 손으로 더 좁게 감겨
   있다. 최소 변경 원칙대로 되돌리고 **추가한 줄만** 주변 스타일에 맞췄다.
   저장소 전체가 같은 상태라면 별도 `chore/` 로 다룰 거리다.
4. 완료 기준은 **전부 채웠다.** 못 채운 항목 없음.
