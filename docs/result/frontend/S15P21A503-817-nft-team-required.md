# S15P21A503-817 — 사진 업로드 화면에 "응원 구단 먼저 고르기" 동선 붙이기 (결과)

| | |
|---|---|
| 티켓 | [S15P21A503-817](https://ssafy.atlassian.net/browse/S15P21A503-817) |
| 브랜치 | `feature/S15P21A503-817-nft-team-required` |
| 계획서 | [`docs/plan/frontend/S15P21A503-817-nft-team-required.md`](../../plan/frontend/S15P21A503-817-nft-team-required.md) |
| 결과 | 사전에 한 줄 · 업로드 화면에 실패 타입 하나와 링크 하나 · 목업에 스위치 하나. **새 컴포넌트도, 새 라우트도, 새 의존성도 없다.** |
| 파일 | 3개 (`client.ts` · `NftUploadPage.tsx` · `mockNftMintsAdapter.ts`) |

---

## §0 먼저 알아야 하는 것

### 무엇이 문제였나

GPU 생성은 `generate_avatar(사진, team_key)` 다 — **어느 구단 유니폼을 입힐지 모르면 이미지를
만들 수 없다** (`docs/ai_api_contract.md` §7-2). `team_key` 의 정본은 `users.supportedTeam`
이고, 그 칸은 **선택 항목이라 비어 있을 수 있다** (`-665`: "이 칸만 `null` 이 유효하다").
그래서 BE 는 GPU 를 부르기 전에 막고 `422 NFT_MINT_TEAM_REQUIRED` 를 낸다.

FE 는 그 코드를 몰랐다. 사전에 없는 코드라 폴백 문구가 떴다.

> 요청을 처리하지 못했습니다. **잠시 후 다시 시도해 주세요.**

**두 군데가 틀렸다.** 무엇을 고쳐야 하는지 말하지 않고, **잠시 후 다시 시도하면 똑같이
실패한다** — 프로필에서 구단을 고르기 전에는 몇 번을 눌러도 422 다.

### 완료 기준 대조

| 완료 기준 | 결과 |
|---|---|
| 사전에 `NFT_MINT_TEAM_REQUIRED` 문구 | `client.ts:60-63` |
| 프로필 구단 선택으로 가는 동선 | 오류 배너 안 `/account` 링크 (`NftUploadPage.tsx:432-440`) |
| 구단을 고른 뒤 다시 시도 가능 | 실패해도 폼·버튼을 잠그지 않는다 — 돌아오면 빈 폼으로 다시 올린다 |

---

## §1 구조 — 무엇이 바뀌었나

```text
uploadPhoto() 실패
   │
   ├─ ApiError.code === 'NFT_MINT_TEAM_REQUIRED'  →  SubmitFailure{ teamRequired: true }
   │                                                    ├ 문구를 요체로 덮는다
   │                                                    └ 배너에 /account 링크
   └─ 그 밖의 모든 실패                            →  SubmitFailure{ teamRequired: false }
                                                        (지금까지와 완전히 같다)
```

배너 자체는 원래 있던 것이다(문구 + 오류 번호). **그 아래 두 줄이 조건부로 붙는다.**

```text
┌ 오류 배너 ────────────────────────────────┐
│ 응원 구단을 먼저 골라 주세요.              │  ← 요체로 덮은 문구
│ 오류 번호 req_…                            │  ← 서버가 줄 때만
│ 내 정보에서 응원 구단을 고른 뒤 다시 올려… │  ← teamRequired 일 때만
│ [ 내 정보에서 구단 고르기 ]                │  ← teamRequired 일 때만 (Link → /account)
└────────────────────────────────────────────┘
```

### 상태를 하나로 유지했다

`submitError: ErrorView | null` → `SubmitFailure | null` 로 **타입만 넓혔다.**
`teamRequired` 를 별도 `useState` 로 두면 두 값이 어긋날 수 있다 — 한쪽만 초기화되는 경로가
생기면 엉뚱한 오류에 구단 링크가 붙는다.

---

## §2 코드 — 무엇을 어떻게 썼나

### 2-1. `fe/src/app/api/client.ts:60-63`

`CLAIM_*` 묶음 아래에 NFT 묶음을 새로 열었다. 도메인별로 묶고 그 묶음이 왜 재시도를 권하지
않는지 적는 것이 이 사전의 관례다.

```ts
// NFT 발행 전용 코드(S15P21A503-817). 다시 눌러도 같은 결과라 '다시 시도' 를 권하지
// 않는다 — 프로필에서 응원 구단을 고르기 전에는 계속 422 다. 고칠 자리로 보내는 일은
// 화면이 한다(업로드 화면의 링크). 사전은 무엇이 잘못됐는지까지만 말한다.
NFT_MINT_TEAM_REQUIRED: '응원 구단을 먼저 선택해 주세요.',
```

🔴 **사전에 경로를 적지 않았다.** `client.ts` 는 도메인을 모르는 계층이라(`fe/AGENTS.md`)
"`/account` 로 가라" 는 화면의 몫이다.

### 2-2. `fe/src/features/nft-cards/components/NftUploadPage.tsx:39-67`

```ts
type SubmitFailure = ErrorView & { teamRequired: boolean }

const TEAM_REQUIRED_CODE = 'NFT_MINT_TEAM_REQUIRED'
const TEAM_REQUIRED_MESSAGE = '응원 구단을 먼저 골라 주세요.'

function toSubmitFailure(cause: unknown): SubmitFailure {
  const view = toErrorView(cause, '사진을 올리지 못했어요.')
  const teamRequired = cause instanceof ApiError && cause.code === TEAM_REQUIRED_CODE
  return { ...view, message: teamRequired ? TEAM_REQUIRED_MESSAGE : view.message, teamRequired }
}
```

`SignupSubmitStep` 의 `FAILURE_BY_CODE` 나 `WithdrawConfirmPage` 의 `FAILURE_COPY` 같은
**맵을 만들지 않았다.** 코드가 하나뿐이라 맵은 자리만 차지한다. 두 번째 코드가 생기면 그때
같은 모양으로 넓힌다.

### 2-3. 왜 문구가 두 벌인가 (사전 합쇼체 / 화면 요체)

`ERROR_MESSAGES` 는 **전부 합쇼체**다(*"베팅이 마감된 경기입니다."*). 업로드 화면은 **전부
요체**다(*"사진을 올리지 못했어요."*). 사전에 요체를 한 줄 끼우면 사전이 깨지고, 합쇼체를
그대로 띄우면 배너 한 줄만 말투가 튄다.

저장소가 이미 낸 답을 그대로 따랐다 — `WithdrawConfirmPage` 의 `FAILURE_COPY.headline` 이
**사전/서버 문구를 화면 말투로 덮는** 자리다 (`-526`). 사전 줄은 폴백이자 완료 기준 1 이고,
이 화면에서는 늘 덮인다.

### 2-4. `fe/src/features/nft-cards/adapters/mockNftMintsAdapter.ts:25-35, 92-102`

`SEED_STATUS` 옆에 같은 성격의 스위치를 뒀다.

```ts
const SEED_TEAM_MISSING = false
```

**던질 때 문구를 싣지 않는다** — 이 코드는 사전에 있으므로 `ApiError` 생성자가 거기서 집어
온다. 덕분에 목업 확인 한 번으로 **사전 등재까지 함께 검증된다.** 목업의 다른 네
코드(`NFT_IMAGE_TOO_LARGE` 등)가 문구를 싣는 것은 그것들이 사전에 없어서다.

**검사 순서는 400 → 409 → 422 다.** 진행 중인 발행이 있으면 구단 이야기를 꺼낼 자리가
아니다 — 그 사용자가 지금 할 일은 기다리는 것이다. BE 도 GPU 직전에야 `supportedTeam` 을
읽는다.

---

## §3 판단이 갈린 지점

### 3-1. 🔴 동선의 모양 — 같은 탭 링크를 골랐다

| 안 | 폼 상태 | 판단 |
|---|---|---|
| **A. 배너 안 링크 → `/account` (같은 탭)** | 잃는다 | **채택** |
| B. 같은 링크 + `target="_blank"` | 지킨다 | 기각 |
| C. `?returnTo=` 로 보내고 되돌려 보냄 | 지킨다 | 기각 |

- **A** — `WithdrawConfirmPage.tsx:151` 의 `action: { label: '내 정보로', to: ROUTE_PATHS.me }`
  와 같은 모양이다. 이 화면만 새 모양을 만들 이유가 없다
- **B** — 폼이 살아남는 것은 분명한 이점이지만, 이 저장소의 `target="_blank"` 는 **세 곳
  전부 외부 링크**다. 내부 경로를 새 탭으로 여는 관례가 없고, 새 탭을 못 알아챈 사용자에게는
  "눌렀는데 아무 일도 없는" 화면이 된다
- **C** — 되돌아오려면 `MyProfilePage`(`features/auth/`)가 `returnTo` 를 해석해야 한다.
  **그 폴더는 지금 다른 작업이 잡고 있어 손대지 않는다.** 세 줄짜리 완료 기준에 비해 범위도
  크다

**A 의 비용을 숨기지 않는다** — 돌아오면 사진과 동의 2개를 다시 해야 한다. 사진 재선택은
`File` 이 내비게이션을 넘지 못해 A·C 모두에서 어차피 드는 비용이고, 동의 2개는 A 에서만 드는
추가 비용이다. 되돌릴 수 없는 일에 대한 동의라 **다시 읽고 다시 켜는 것이 손해만은 아니라고**
판단했다.

### 3-2. 제출 전에 미리 막지 않았다

"프로필을 읽어 구단이 없으면 버튼을 잠근다" 가 더 친절해 보이지만 `AuthUser` 에
`supportedTeam` 이 **없다**(`userId`·`nickname`·`walletAddress`·`role` 뿐). 읽으려면 업로드
화면이 프로필 API 를 한 번 더 부르고 `features/auth` 에 의존해야 한다. 판정의 정본은 서버이고
티켓이 요구한 것은 422 처리다. 넣지 않았다.

---

## §4 검증

| # | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm install --frozen-lockfile` | `Done in 34.7s` (lockfile 변화 없음) |
| 2 | `pnpm --filter @app/shared build` | 성공 |
| 3 | `pnpm --filter fe lint` (oxlint) | 경고·오류 출력 없음 (exit 0) |
| 4 | `pnpm --filter fe typecheck` (`tsc -b`) | 출력 없음 (exit 0) |
| 5 | 배포 인자(`infra/compose/fe.build.args`)로 `pnpm --filter fe build` | `✓ 479 modules transformed` · `724.51 kB` (정상 범위) |
| 6 | 번들 표지 검사 | 아래 5개 문자열 전부 `dist` 에 있음 |

```text
OK  응원 구단을 먼저 선택해 주세요.        (사전)
OK  응원 구단을 먼저 골라 주세요.          (화면이 덮는 문구)
OK  내 정보에서 구단 고르기                (링크 라벨)
OK  내 정보에서 응원 구단을 고른 뒤 다시 올려 주세요.
OK  NFT_MINT_TEAM_REQUIRED                 (코드 판정이 트리쉐이킹되지 않았다)
```

### 🔴 실행하지 못한 검증 — 브라우저

**화면을 눈으로 확인하지 않았다.** 같은 저장소에서 다섯 작업이 동시에 돌고 있어 5173 을
점유하지 않기로 했다. 따라서 아래는 **코드상 그렇게 되어 있다**는 것이지 실측이 아니다.

- 링크의 포커스 링·hover (기존 `OUTLINE_BUTTON` 을 그대로 쓴다 — 이 화면의 "다시 시도"
  버튼과 같은 클래스)
- `role="alert"` 배너에 링크가 들어갔을 때 스크린리더가 읽는 순서
- 배너가 길어졌을 때의 줄바꿈 (`break-words` 는 붙였다)

**재현 절차 (1분)** — `fe/.env` 에 `VITE_NFT_MINTS_ADAPTER=mock`,
`mockNftMintsAdapter.ts` 의 `SEED_TEAM_MISSING` 을 `true` 로, `/card/new` 에서 사진 고르고
동의 2개 켠 뒤 제출. ⚠️ 확인 후 `false` 로 되돌린다.

---

## §5 남은 위험 · 보고할 것

### 실제 서버는 아직 이 코드를 안 보낸다

`-759`(BE 워커, 진행 중)가 붙기 전까지 이 분기는 **목업으로만** 탄다. 코드값은 확정돼 있고
(`docs/ai_api_contract.md` §7-2) FE 는 `ApiError.code` 문자열만 보므로, BE 가 다른 철자를
쓰면 조용히 폴백 문구로 떨어진다. **연동일에 이 화면을 한 번 봐야 한다.**

- 확인 지점: 코드 철자 `NFT_MINT_TEAM_REQUIRED` · 상태 `422`
- FE 는 상태 코드를 보지 않고 `code` 만 본다 — 422 가 400 으로 와도 동작은 같다

### 다른 파트 영역이라 손대지 않은 것

- **`fe/src/features/auth/`** — 구단을 고르는 `MyProfilePage` 의 행. 다른 작업이 동시에
  고치고 있어 읽기만 했다. 링크는 `/account` **화면 전체**로 보낸다. 구단 행으로 바로
  스크롤/포커스하려면 그 컴포넌트에 앵커가 필요한데(`ProfileFieldRow` 는 `useId` 로 id 를
  만들어 외부에서 가리킬 수 없다) **그 파일을 건드려야 해서 하지 않았다.** 프로필 화면은
  한 화면에 몇 행뿐이라 스크롤 없이 보인다

### 이 티켓이 고치지 않은 것 (보고만)

- 목업이 던지는 네 코드 — `NFT_IMAGE_UNSUPPORTED_TYPE` · `NFT_IMAGE_TOO_LARGE` ·
  `NFT_ALREADY_MINTED` · `NFT_MINT_IN_PROGRESS` 는 **사전에 없다.** 목업이 문구를 직접
  실어 보내고 있어서 지금은 화면이 멀쩡하지만, **실제 서버가 문구 없이 코드만 주면 네 개
  전부 폴백 문구로 떨어진다.** 이 티켓의 범위가 아니라 옮기지 않았다 — 별도 티켓 후보다
- `ERROR_MESSAGES` 의 말투가 화면과 다른 구조적 문제(§2-3)는 이 화면에서 덮는 방식으로만
  풀었다. 사전 전체를 요체로 바꾸는 것은 전 화면에 영향이 가는 별개 결정이다
