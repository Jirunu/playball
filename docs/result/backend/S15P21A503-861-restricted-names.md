# S15P21A503-861 · 아이디·닉네임 사용 금지어 검사

| | |
|---|---|
| 티켓 | [S15P21A503-861](https://ssafy.atlassian.net/browse/S15P21A503-861) · 작업 · `BE` · Medium · SP 3 |
| 브랜치 | `feature/S15P21A503-861-restricted-names` (`develop` 기준) |
| 계획서 | [`docs/plan/backend/S15P21A503-861-restricted-names.md`](../../plan/backend/S15P21A503-861-restricted-names.md) |
| 담당 | 조은진 |

**한 줄 결과** — 가입·중복확인·내 정보 수정 세 경로의 `loginId`·`nickname` 에 **운영 주체
사칭어**와 **욕설** 두 규칙을 걸었다. 욕설 판정은 댓글 클린봇을 `common/` 으로 옮겨 재사용했다.

---

## 0. 용어

| 말 | 뜻 |
|---|---|
| **사칭어** | `admin`·`관리자` 처럼 **운영 주체를 가리키는 말.** 그 이름이 남긴 글은 운영진의 말처럼 읽힌다 |
| **욕설** | 비속어·혐오 표현. 판정은 `korcen` 사전을 보정한 `containsProfanity` 가 한다 |
| **접두사 일치** | 정규화한 이름이 그 말로 **시작하면** 걸린다. `admin` → `admin09` ✅ `admiral` ❌ |
| **완전 일치** | 정규화한 이름이 그 말과 **같아야** 걸린다. `gm` → `gm` ✅ `gmail` ❌ |
| **정규화** | 소문자로 바꾸고 영문자·숫자·한글이 아닌 글자를 버린다. `_A d m i n_` → `admin` |
| **중복확인** | `GET /auth/availability`. 가입 화면의 "중복 확인" 버튼이 부른다 |

## 1. 왜 했나 — 세 구멍

| 구멍 | 상태 |
|---|---|
| BE 에 금칙어라는 개념이 없었다 | 가입 DTO 가 `@Length(1, 50)` 뿐이라 `admin` 계정이 그냥 만들어졌다 |
| FE 닉네임 금칙어는 **화면 단독** 규칙이었다 | [-819](https://ssafy.atlassian.net/browse/S15P21A503-819) 가 6개를 막았지만 API 를 직접 부르면 뚫린다. 그 파일 주석이 *"진짜 차단은 BE 에 같은 규칙이 있어야 한다"* 고 스스로 적어 두었다 |
| 아이디에는 FE 에도 없었다 | 가입 폼에서 `admin09` 를 아이디로 치면 통과했다 |

욕설은 [-723](https://ssafy.atlassian.net/browse/S15P21A503-723) 이 **댓글에만** 클린봇을 세웠고 이름에는 아무것도 없었다.

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 파일

```
be/src/common/moderation/          ← 이번에 생긴 폴더
├── profanity.ts                   ← modules/comments/lib/ 에서 이동 (판정 로직 무수정)
├── profanity.spec.ts              ← 함께 이동 (무수정)
├── restricted-name.ts             ← 신설. 사칭어 목록 + 두 규칙의 진입점
└── restricted-name.spec.ts        ← 신설. 이름 기준 오탐 스펙

be/test/restricted-name.e2e-spec.ts   ← 신설. 세 엔드포인트를 HTTP 로 태운다
```

**왜 옮겼나** — `be/.dependency-cruiser.cjs` 의 `no-cross-module-import` 규칙이
`src/modules/*` 끼리의 import 를 막는다. `auth`·`users` 가 `comments` 의 파일을 부를 수 없어서
`common/` 으로 올려야 했다. 옮기지 않고 새로 쓰면 **같은 규칙의 네 번째 사본**이 됐을 것이다
(기존 셋: 댓글 TS · `ai/.../prediction_filter.py` · FE 목업의 `MOCK_PROFANITY`).

### 2-2. 판정이 서는 자리

```
POST /auth/sign-up      → auth.service.ts  signUp()          → 400
GET  /auth/availability → auth.service.ts  isAvailable()     → available:false
PATCH /users/:userId    → users.service.ts updateMyProfile() → 400
                                    ↓ 셋 다
                    common/moderation/restricted-name.ts
                         ├── 사칭어 (접두사·완전 일치)
                         └── 욕설  → profanity.ts (containsProfanity)
```

### 2-3. 🔴 화면이 실제로 막히는 곳은 중복확인이다

가입 화면은 **중복확인 통과를 제출 조건으로 강제**한다
([`SignupInformationStep.tsx`](../../../fe/src/features/auth/components/SignupInformationStep.tsx) 의 `handleSubmit`). 그래서 금지어를 친 사용자는 제출
버튼까지 가지 못하고 정보 입력 단계에서 막힌다 — **FE 를 한 줄도 고치지 않았는데 그렇다.**

내 정보 수정에는 그 관문이 없지만, [`errorView.ts`](../../../fe/src/app/api/errorView.ts) 의 `toErrorView` 가 `ApiError` 의 서버
`message` 를 그대로 화면에 그린다. 그래서 거절 문구가 인라인 편집 행 아래 그대로 찍힌다.

## 3. 코드

### 3-1. `restricted-name.ts` — 목록과 두 규칙

```text
접두사 일치 (한글) — 관리 · 운영 · 고객 · 공식 · 시스템
접두사 일치 (영문) — admin · official · system · root
완전 일치         — gm · master · staff
```

**접두사를 쓴 이유.** 완전 일치면 `admin09`·`관리자1` 이 전부 통과한다. 뒤에 숫자를 붙이는
것은 *"같은 이름의 또 다른 사람"* 을 뜻하는 흔한 관행이고(`yebin1`), 바로 그 관행 때문에
`admin09` 가 **"운영자 9번"** 으로 읽힌다.

**담을지 말지의 기준은 "화면에서 실제로 운영진을 부르는 말인가"** 다(-819 가 세운 기준).
`fe/src` 등장 횟수로 확인했다.

```text
관리자 167 · 시스템 27 · 운영 17 · 운영자 11 · 운영진 3 · 운영팀 2 · 고객센터 2 · 공식 1
```

접두사로 올리면서 **항목은 늘었는데 목록은 짧아졌다** — `관리` 하나가 `관리자`·`관리팀` 을,
`운영` 하나가 `운영자`·`운영팀`·`운영진` 을 흡수한다.

**완전 일치 칸의 기준은 하나다 — "접두사로 두면 정상 이름을 데려가는가".**

| 항목 | 접두사로 뒀다면 |
|---|---|
| `gm` | `gmail`·`gmarket` 이 막힌다 |
| `master` | `mastermind`·`masterpiece` 가 막힌다 |
| `staff` | `staffing` 이 막힌다 |

> `master`·`staff` 는 -819 가 아예 뺐던 항목이다. 접두사 목록과 성격이 다른 것은 맞다 —
> 저쪽은 이 서비스가 **실제로 운영진을 부르는 말**이지만 이 둘은 화면 등장 0회다. 사칭이
> 성립하는 것은 그 단어 자체를 이름으로 쓸 때라, 완전 일치로만 되살렸다.

**안 넣은 것** — `support`(사칭 대상이 없고 `supporter` 를 잡는다) · `mod`(`modern`) ·
`bot`(`bottle`) · `kbo`(`kbo팬`).

### 3-2. 욕설은 **튜닝을 손대지 않고** 그대로 쓴다

`profanity.spec.ts` 는 통째로 오탐 방어다. 야구 응원 어휘(`개잘한다`·`처발렸다`·`병살타`)와
`~할 시` + `발-` 한자어를 지키려고 맞춘 값이라 **넓히면 댓글이 먼저 깨진다.** 그래서 판정
로직은 한 줄도 안 고치고 파일 머리말만 "이제 이름도 쓴다 / 여기를 넓히지 마라" 로 바꿨다.

이름에서 실제로 일하는 것은 **키보드 영타 패턴**(`tlqkf` = 시발)이다. 아이디는 영숫자라 한글
욕설 사전이 닿지 않는다.

⚠️ **욕설 판정에는 원문을 넘긴다.** `containsProfanity` 가 자체 정규화(`squash`)와 정상어
보정을 갖고 있어, 여기서 미리 다듬으면 그 튜닝이 어긋난다. 정규화한 값은 사칭어 비교에만 쓴다.

### 3-3. 에러 코드는 하나 — `USER_NAME_NOT_ALLOWED` (400)

사칭어와 욕설을 코드로 가르지 않았다. **화면이 할 일이 "그 칸으로 돌아가 고쳐라" 로 같기**
때문이다. 무엇에 걸렸는지는 `message` 가 말하고, FE 가 서버 `message` 를 그대로 그린다.

**사유 × 칸 = 네 문장을 그대로 적는다.**

```text
IMPERSONATION 아이디 → 운영자로 오해할 수 있는 아이디예요.  다른 아이디를 입력해 주세요.
IMPERSONATION 닉네임 → 운영자로 오해할 수 있는 닉네임이에요. 다른 닉네임을 입력해 주세요.
PROFANITY     아이디 → 아이디에 쓸 수 없는 표현이 있어요.   다른 아이디를 입력해 주세요.
PROFANITY     닉네임 → 닉네임에 쓸 수 없는 표현이 있어요.   다른 닉네임을 입력해 주세요.
```

🔴 **틀에 칸 이름을 끼워 넣지 않는다.** 한국어 조사가 받침에 따라 갈려서 틀 하나로는 한쪽이
반드시 깨진다 — 처음엔 `` `다른 ${label}를` `` 로 써서 **`닉네임를`** 이 나가고 있었다.
받침을 계산하는 함수를 두는 방법도 있지만 칸이 둘뿐이라 과하고, **문장이 통째로 보여야
이런 것이 눈에 띈다.**

말투는 `~예요`체다. 이 문자열은 로그용이 아니라 **화면에 그대로 뜨라고 만든 값**이라 화면
말투를 따른다 ([`signupInformationValidation.ts`](../../../fe/src/features/auth/components/signupInformationValidation.ts) 의 *"…닉네임이에요"* 와 글자까지 같다).

욕설 문구도 **칸 이름을 말한다.** 사칭어만 칸을 알려 주면, 가입 제출이 폼 전체 오류로
실패했을 때 욕설 쪽만 어느 칸이 문제인지 알 수 없다.

> 댓글 클린봇의 `부적절한 표현이 포함되어 있습니다.` 와 문장이 다르다. **일부러 다르다** —
> 댓글은 *"이 글을 고쳐라"* 이고 이름은 *"다른 이름을 골라라"* 라 사용자가 할 일이 다르다.

`VALIDATION_FAILED` 와는 **갈랐다.** 길이 위반과 달리 *사용자가 무엇을 고쳐야 할지 모르는
거절*이라 화면이 입력을 지우면 안 된다 — `COMMENT_PROFANITY_DETECTED` 를 가른 이유와 같다.
그래서 DTO 데코레이터가 아니라 **서비스 계층**에 두었다.

### 3-4. 가입에서는 **서명 검증보다 먼저** 본다

```ts
assertNameAllowed('아이디', request.loginId);
assertNameAllowed('닉네임', request.nickname);

const verdict = verifyWalletChallenge(/* … */);
```

거절할 값에 암호 연산을 돌릴 이유가 없고, 새는 정보도 없다 — 어떤 이름이 막히는지는 공개
엔드포인트인 중복확인이 이미 알려 준다. e2e 검사 C 가 이 순서를 고정한다.

### 3-5. 로그는 가입·수정에만

걸린 **값**을 `warn` 으로 남기고 **누가** 시도했는지는 남기지 않는다. 목적이 *"오탐이 많은지"*
판단이라 값이 필요하고, 사람을 함께 남기면 그 대장이 된다 — 댓글 클린봇과 같은 규칙이다.

**중복확인에는 안 남긴다.** 버튼을 누를 때마다 도는 경로라 같은 로그를 두면 소음이 된다.

### 3-6. 기존 스펙 두 개를 고쳤다 — 하나는 **초록인데 틀린 것**이었다

`auth.service.spec.ts` 의 `isAvailable` 검사들이 하필 `admin`·`관리자`·`  Admin  ` 을 표본
값으로 쓰고 있었다. 이제 DB 조회 전에 걸린다.

| 검사 | 무슨 일이 났나 |
|---|---|
| `닉네임도 같은 방식으로 판정한다` | `관리자` 가 걸려 DB 를 안 쳐서 **빨개졌다** |
| `값을 정규화하지 않고 그대로 조회한다` | `  Admin  ` 이 걸려 **빨개졌다** |
| `같은 아이디를 쓰는 사람이 있으면 사용 불가다` | 🔴 **초록인데 이유가 바뀌었다.** `admin` 이 중복이 아니라 금지어로 `false` 라, 제목과 다른 것을 재고 있었다 |

세 표본을 `예빈`·`  Yebin  `·`yebin1` 로 바꾸고, **금지어면 DB 를 치지 않는다**는 새 검사를
더했다. 세 번째가 이 티켓에서 가장 조용한 위험이었다 — 아무도 빨간불을 못 봤을 것이다.

### 3-7. 문서·Swagger

| 위치 | 바꾼 것 |
|---|---|
| `auth.controller.ts` 가입 400 | `USER_NAME_NOT_ALLOWED` 추가 |
| `auth.controller.ts` 중복확인 | *"중복만 보는 것이 아니다"* 절 추가 |
| `users.controller.ts` 수정 400 | 같은 코드 추가 + 화면이 입력을 지우면 안 된다는 이유 |
| `sign-up.request.dto.ts` · `update-my-profile.request.dto.ts` | 이름 칸 설명에 규칙 한 줄 |
| `event-comments.e2e-spec.ts` | 주석이 가리키던 옛 경로(`src/modules/comments/lib/…`) 정정 |

## 4. 검증 결과

| # | 무엇을 | 명령 | 결과 |
|---|---|---|---|
| 1 | 판정 단위 · 거절 문구 | `jest src/common/moderation` | ✅ 2 suites / **206 passed** |
| 2 | 백엔드 전체 단위 | `jest` | ✅ 88 suites / **2058 passed** |
| 3 | 세 경로 HTTP | `jest --config test/jest-e2e.json restricted-name` | ✅ **16 passed** |
| 4 | 기존 경로 회귀 | `jest --config … event-comments profile-update signup-consent auth-login auth-concurrency my-profile` | ✅ 6 suites / **93 passed** |
| 5 | 모듈 경계 | `pnpm depcruise` | ✅ no violations (440 modules) |
| 6 | 린트 | `pnpm lint` | ✅ Done |
| 7 | 타입 | `pnpm typecheck` | ✅ Done |

**실측으로 확인한 경계** (`containsProfanity` 직접 호출):

```text
pass  admiral  badminton  gmail  gmarket  supporter  병살타  폭투  빈볼  사구  개잘한다
BLOCK 씨발  ㅅㅂ  tlqkf  시1발  병신  좆같네
```

## 5. 계획서에서 바뀐 것

**e2e 를 전용 파일로 뺐다.** 계획서는 `signup-consent.e2e-spec.ts`·`profile-update.e2e-spec.ts`
에 케이스를 얹는다고 했는데, 앞 파일의 머리말 표가 **동의 하나로 좁혀져 있어** 금지어를 넣으면
그 파일이 무엇을 지키는지 흐려진다. 한 규칙이 세 엔드포인트에 걸쳐 있으므로 파일을 따로 뒀다.

**`master`·`staff` 를 완전 일치로 더했다.** 계획서 초안은 -819 를 따라 빼는 쪽이었다(§3-1).

**`profanity.ts` 를 "무수정 이동" 으로 못 지켰다.** 판정 로직은 한 줄도 안 고쳤지만, 파일
머리말이 스스로를 *"댓글 클린봇 게이트"* 라고 적고 있어 옮긴 뒤 거짓이 된다. 머리말만 고쳤다.

## 6. 아직 안 끝난 것 / 남은 위험

### 🔴 중복확인이 "이미 사용 중이에요" 라고 거짓말한다

응답이 `{ available }` 뿐이라 이유를 실을 자리가 없다. FE 는 `false` 를 "이미 사용 중" 한
문구로 그린다. **막히기는 막히고 사용자는 그 자리에서 고칠 수 있지만, 왜 막혔는지는 모른다.**
`admin` 을 친 사람이 `admin1`·`admin2` 를 계속 시도할 수 있다.

고치려면 응답에 `reason` 을 더해야 하고 그건 FE 짝이 필요하다 — **후속 티켓 후보 1순위.**

### FE 목록과 두 벌이다

FE 는 여전히 6개 · 완전 일치이고 BE 는 10개 · 접두사 위주다. **BE 가 더 엄격한 방향이라
안전한 쪽으로 어긋나 있지만**, `admin09` 는 FE 폼을 통과한 뒤 중복확인에서 막힌다.
`@app/shared` 로 상수를 올려도 판정 방식이 달라 "한 벌" 이 되지 않아서 올리지 않았다.

### 접두사가 함께 잡는 것들 — 알고 넘긴다

`관리왕` · `운영중` · `고객님` · `공식적인` · `rootkim` · `systema` 가 막힌다. 정상 이름으로
쓰일 가능성이 낮다고 보고 넘겼고, **`restricted-name.spec.ts` 가 이 동작을 고정**해 두었다 —
막혔다는 제보가 오면 그 항목을 `gm` 처럼 완전 일치로 내리면 되고, 그때 무엇이 바뀌는지 보인다.

🔴 **아이디는 오탐 비용이 제일 크다.** 가입 후 바꾸는 경로가 없어 오탐으로 막힌 아이디는
배포해야 풀린다.

### 범위 밖으로 남긴 것

- **아이디 영숫자 제약**이 BE 에 없다. FE 에만 있고 그 파일 주석이 *"백엔드에도 같은 규칙을
  요청해야 한다"* 고 적어 두었다. 금지어가 아니라 **문자 집합**이라 별건이다.
- 뒤에 붙이는 사칭(`진짜운영자`)은 놓친다.
- AI·FE 의 욕설 사본은 통합하지 않았다. 다른 파트 영역이다.
