# [S15P21A503-820] 내 정보 수정에도 가입과 같은 형식 검증 적용 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-820](https://ssafy.atlassian.net/browse/S15P21A503-820) |
| **브랜치** | `feature/S15P21A503-820-profile-validation` (`origin/develop` `c39a20c4` 기준) |
| **담당** | 이현우 |
| **상위 에픽** | 티켓에 상위 링크가 없다 (확인 못 함) |
| **레이블 · 우선순위** | `FE` · Medium |

**완료 기준** (티켓 원문)

1. 내 정보에서 이메일·전화번호·닉네임을 고칠 때 **저장 전에** 형식 오류가 보인다
2. **가입과 같은 규칙**을 쓴다 (규칙이 두 벌이 되지 않는다)
3. 값이 규칙에 어긋나는 **기존 회원이 다른 필드를 수정하는 것을 막지 않는다**
4. `S15P21A503-730` 결과 문서에 **결정이 바뀐 사실**이 기록된다

---

## 1. 왜 이 작업이 필요한가 — 기록된 결정을 뒤집는다

`-730` 결과 문서 §4-2 가 **의도적으로** 검증을 넣지 않았다.

> *"화면은 `type="email"` 과 자동 하이픈만 쓰고 정규식을 걸지 않았다. 가입 화면은
> `EMAIL_PATTERN`·`PHONE_PATTERN` 으로 막는데 **여기는 안 막는다** — BE 가 수정 경로에서
> 전화번호 형식을 검사하지 않기 때문이다(길이만). 화면이 더 엄격하면 '가입은 통과한 값인데
> 수정은 막히는' 조합이 생긴다."*

그 근거는 **지금도 사실이다.** 그런데 같은 문서가 대가도 함께 적어 뒀다 —
*"이메일 형식 오류는 저장을 눌러야 드러난다."*

🔴 **2026-09-21, 사용자가 이 방침을 뒤집었다.** 저장을 눌러야 아는 불편이 실재하고,
같은 사람이 같은 값을 넣는 두 화면(가입 · 내 정보)이 서로 다르게 구는 것이 더 나쁘다.
즉 이것은 **서버 계약이 바뀐 것이 아니라 화면 정책이 바뀐 것**이다 — API 를 직접 부르면
여전히 통과한다. (`S15P21A503-808` 이 `validateCreateForm.ts:154-169` 에서 같은 방식으로
번복을 남긴 선례가 있다.)

## 2. 지금 상태

### 2-1. 내 정보가 하는 검사는 둘뿐이다 — `ProfileFieldRow.tsx:103-106`

```ts
const isEmptyAllowed = control === 'select'
const isBlank = trimmed === NO_TEAM
const isUnchanged = trimmed === (value ?? NO_TEAM)
const canSave = !isSaving && !isUnchanged && (isEmptyAllowed || !isBlank)
```

빈 값(400)과 *"안 바뀐 값"*(400) 만 본다. **길이·형식은 서버 400 으로만 드러난다**
(`MyProfilePage.tsx:124` 의 `toErrorView`).

### 2-2. 가입·내 정보의 비대칭

| 항목 | 가입 | 내 정보 |
|---|---|---|
| 닉네임 길이(8) | ✅ 검증 | ⚠️ `maxLength` 속성만 |
| 닉네임 금칙어 | ✅ `isForbiddenNickname` (`-819`) | ❌ 없음 |
| 이메일 형식 | ✅ `EMAIL_PATTERN` | ❌ 없음 |
| 이메일 오타 TLD | ✅ `MISTYPED_TLDS` (`-807`) | ❌ 없음 |
| 전화번호 형식 | ✅ `PHONE_PATTERN` | ⚠️ 자동 하이픈만 |
| 상수·포맷터 | `NICKNAME_MAX_LENGTH` · `EMAIL_MAX_LENGTH` · `formatPhoneNumber` — **이미 공유** |

그래서 `a@x.comcom` 은 **가입은 막히는데 내 정보로는 들어간다.**

### 2-3. BE 가 실제로 보는 것 — 넘어서면 안 되는 선

`be/src/modules/users/dto/update-my-profile.request.dto.ts`

| 칸 | BE |
|---|---|
| `nickname` | `@Length(1, 50)` |
| `email` | `@IsEmail()` `@MaxLength(100)` |
| `phone` | `@IsString()` `@Length(1, 20)` — **형식 미검사** |
| `supportedTeam` | `@IsIn(KBO_TEAM_CODES)` |

⚠️ **빈 문자열은 400.** 값을 안 보내려면 키를 빼야 한다. 이 티켓은 그 경로를 건드리지 않는다.

---

## 3. 🔴 판단 세 개 — 여기서 확정한다

### 3-1. 검증 함수를 **필드 단위로 쪼갠다** (가짜 draft 를 만들지 않는다)

`validateSignupInformation(values)` 는 폼 단위다. 내 정보에서 쓰는 방법이 둘이다.

| 안 | 내용 | 왜 안 고르나 / 고르나 |
|---|---|---|
| A | 가짜 draft(`loginId`·`password` 를 통과할 값으로 채움)를 만들어 전체를 돌리고 키로 뽑는다 | ❌ **없는 값을 지어내야 통과한다.** 가입 폼에 필드가 하나 늘거나 규칙이 바뀌면, 내 정보가 *자기와 상관없는 칸* 때문에 조용히 깨진다. 무엇보다 읽는 사람이 `password: 'aaaa1111'` 이 왜 거기 있는지 알 수 없다 |
| **B** | `validateNickname` · `validateEmail` · `validatePhone` 을 export 하고, **`validateSignupInformation` 이 그것을 호출하게 바꾼다** | ✅ **규칙이 한 벌로 남는다.** 가입이 같은 함수를 쓰므로 한쪽만 고쳐질 수 없다. 내 정보는 자기 칸만 부른다 |

**B 를 고른다.** 파일을 새로 만들지 않는다 — 규칙은 계속
`components/signupInformationValidation.ts` 한 곳에 산다. (파일명이 `signup*` 인 채로 두
화면이 쓰는 것이 어색하지만, **파일을 옮기면 `-807`·`-819` 의 긴 주석 이력이 diff 에서
끊긴다.** 이름값보다 이력이 크다. 헤더 주석에 두 화면이 쓴다는 것을 적는다.)

부수 효과: `-819` 가 이 티켓을 위해 export 한 `isForbiddenNickname` 을 **다시 모듈 안으로
되돌린다.** `validateNickname` 이 그것을 감싸므로 밖에서 부를 자리가 없어졌고, export 로
남겨 두면 *"이걸 직접 부르는 두 번째 규칙이 어딘가 있다"* 는 오해를 남긴다.

### 3-2. 닉네임 금칙어를 **내 정보에도 적용한다**

금칙어의 목적(운영 주체 사칭 방지)은 가입이든 수정이든 같다. 적용하지 않으면
**가입에서 막힌 이름을 수정으로 우회할 수 있어** 규칙이 사실상 없는 것이 된다.

⚠️ 단 `-819` 가 남긴 주의를 지킨다 — **이미 금칙어 닉네임을 쓰는 회원이 그 값을 그대로
두는 것은 막지 않는다.** 이것은 3-3 의 장치가 함께 해결한다.

### 3-3. 기존 회원이 잠기지 않게 — **바뀐 값에만 규칙을 적용한다**

```ts
const validationError = isUnchanged ? undefined : validate?.(trimmed)
```

- **화면 진입** — 검증은 편집 중인 행 안에서만 돈다. 카드를 여는 것과 무관하다
- **다른 필드 저장** — 행마다 따로 판정한다(`-730`: 한 행 = 한 `PATCH`). 이메일이 규칙에
  어긋나도 닉네임 저장은 그대로 된다
- **안 바뀐 값** — `isUnchanged` 면 검증 자체를 건너뛴다. 저장 버튼은 `-730` 때부터
  이미 잠겨 있고(보낼 것이 없다) **새로 빨간 글씨가 뜨지도 않는다**

즉 **고치려 할 때만 걸린다.** 금칙어 닉네임을 쓰는 기존 회원은 그 이름을 유지할 수 있고,
바꾸려 하는 순간에만 새 규칙을 만난다.

---

## 4. 무엇을 할 것인가 — 파일 단위

| 파일 | 변경 |
|---|---|
| `fe/src/features/auth/components/signupInformationValidation.ts` | `validateNickname`·`validateEmail`·`validatePhone` export 추가. `validateSignupInformation` 이 그것을 호출하도록 바꾼다(규칙 본문 이동, 문구 동일). `isForbiddenNickname` 을 모듈 내부로 되돌린다 |
| `fe/src/features/auth/components/ProfileFieldRow.tsx` | `validate?: (value: string) => string \| undefined` prop 추가. `isUnchanged` 가 아닐 때만 돌리고, 오류가 있으면 `canSave` 를 잠그고 기존 오류 자리에 보여준다 |
| `fe/src/features/auth/components/MyProfilePage.tsx` | 닉네임·이메일·전화번호 행에 `validate` 를 넘긴다. 이메일 행의 *"형식 검증은 여기 없다"* 주석을 바꾼다 |
| `docs/result/frontend/S15P21A503-730-profile-inline-edit.md` | §4-2 **지우지 않고** 번복 사실·날짜·이유를 덧붙인다 (완료 기준 4) |

**하지 않을 것**

- `fe/src/features/auth/` 밖 수정 (예외: 위 `-730` 결과 문서)
- 검증 라이브러리 추가 (`coding.md:50`)
- BE·목업 수정. 화면 정책만 바뀐다
- `MyProfilePage.tsx:169` 의 `오류 번호` 줄 — `S15P21A503-821` 이 일괄 처리한다
- `pnpm --filter fe format`
- 문구 변경 — 가입과 **같은 문장**을 쓴다. 갈라지면 규칙이 한 벌이라는 사실이 안 보인다

---

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 타입·린트 | `pnpm --filter fe lint` · `pnpm --filter fe typecheck` **각각 한 번** (앞에 `pnpm install --frozen-lockfile` + `pnpm --filter @app/shared build`) |
| 2 | 빌드 | `infra/compose/fe.build.args` 를 환경에 넣고 `pnpm --filter fe build` — ⚠️ 인자 없이 빌드하면 죽은 번들이 성공으로 끝난다(`-747`) |
| 3 | 검증 함수 | 노드로 직접 호출해 표를 만든다: 이메일 `a@x.comcom` 차단 / `a@naver.com` 통과, 전화번호 `010-1234-5678` 통과 / `0101234` 차단, 닉네임 9자 차단 / `admin` 차단 / `yebin` 통과 |
| 4 | 기존 회원이 안 잠긴다 | 같은 스크립트에서 저장 게이트(`canSave`)를 그대로 재현해 **"안 바뀐 값을 그대로 둘 때"** 새 오류가 뜨지 않는지 본다 |

⚠️ FE 에 테스트 러너가 없다(`coding.md`). 3·4 는 일회성 스크립트이고 회귀를 막지 못한다.

---

## 6. 열린 질문

없다. §3 의 세 판단이 티켓이 남긴 선택지 전부다.
