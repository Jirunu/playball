# S15P21A503-807 · 가입 이메일의 도메인 검증 강화

| | |
|---|---|
| 티켓 | [S15P21A503-807](https://ssafy.atlassian.net/browse/S15P21A503-807) |
| 제목 | [FE] 가입 이메일의 도메인 검증 강화 |
| 브랜치 | `feature/S15P21A503-807-email-domain-validation` (`origin/develop` `4eee8410` 기준) |
| 담당 | 이현우 (FE) |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |
| SP | 미지정 |

**완료 기준 (티켓 본문)**

1. `user@example.comcom` 처럼 알려지지 않은 TLD 가 걸러진다
2. `a@b..com`, 점으로 시작·끝나는 도메인이 걸러진다
3. 자주 쓰는 도메인을 고르거나 직접 입력할 수 있다
4. 이메일 100자 상한이 상수 하나에서 나온다
5. FE 가 BE `@IsEmail()` 보다 엄격해지지 않는다 (정상 주소가 막히지 않는다)

---

## 1. 왜 이 작업이 필요한가

가입 화면의 이메일 정규식이 **도메인 모양을 전혀 보지 않는다.**

```ts
// fe/src/features/auth/components/signupInformationValidation.ts:14
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
```

`@` 양옆에 공백 아닌 글자가 있고 오른쪽 어딘가에 점이 하나 있으면 통과다. 그래서
`a@b..com`·`a@com.`·`user@example.comcom` 이 전부 통과한다.

이메일은 **본인 확인과 연락의 유일한 경로**다. 잘못 들어간 주소는 가입 직후에는 아무
증상이 없고, 나중에 메일이 필요해진 순간에야 드러난다. 그때는 이미 계정이 만들어져 있다.

FE 전체에서 이메일 형식을 검사하는 곳은 이 한 군데뿐이다 (`MyProfilePage` 는 의도적으로
검사하지 않는다 — 4-3 참고).

## 2. 🔴 티켓 본문이 스스로 모순된다 — 먼저 정리한다

티켓 본문은 이렇게 적고 있다.

> BE 는 `@IsEmail()`(validator.js) 이라 FE 보다 엄격하다. (…) 이 티켓은 FE 를 BE 쪽으로
> 좁히는 것이지 **BE 보다 엄격하게 만드는 것이 아니다.**

그런데 **완료 기준 1번과 5번은 동시에 만족할 수 없다.**

`@IsEmail()` 은 validator.js 의 `isFQDN` 을 쓰고, 그 함수는 **TLD 목록을 갖고 있지 않다.**
`require_tld: true` 가 확인하는 것은 "점 뒤에 글자가 2자 이상 있는가" 뿐이다. 즉

```
user@example.comcom   →  BE @IsEmail() 통과 ✅
```

**`.comcom` 을 거르는 순간 FE 는 BE 보다 엄격해진다.** 5번을 글자 그대로 지키면 1번을
못 하고, 1번을 하면 5번을 어긴다.

### 2-1. 비대칭의 실제 방향 (실측)

| 주소 | 현재 FE | BE `@IsEmail()` | 누가 더 엄격한가 |
|---|---|---|---|
| `a@b..com` | 통과 | 거부 | **BE** |
| `a@com.` | 통과 | 거부 | **BE** |
| `user@example.comcom` | 통과 | 통과 | 같음 |

티켓 본문의 "BE 가 더 엄격하다"는 앞의 두 줄에 대해서만 맞다. **세 번째 줄(티켓이 예시로
든 바로 그 주소)에 대해서는 BE 도 막지 못한다.**

### 2-2. 이 계획서가 택하는 해석

**5번을 "정상 주소가 막히지 않는다"로 읽는다.** 괄호 안의 그 문장이 5번의 진짜 의도다 —
BE 와 글자 단위로 같아지는 것이 목적이 아니라, **가입 못 하는 사람이 생기지 않는 것**이
목적이다. 그 선에서 1번을 한다.

결과적으로 **FE 가 BE 보다 엄격해지는 구간이 생긴다.** 그 구간은 3-2 에서 "받을 수 없는
주소"로만 한정한다.

## 3. 현재 상태

### 3-1. 파일별

| 파일 | 지금 |
|---|---|
| `signupInformationValidation.ts:14` | `EMAIL_PATTERN` — 도메인 모양 검사 없음 |
| `signupInformationValidation.ts:74` | `values.email.length > 100` — **숫자 하드코딩** |
| `signupInformationFields.ts:152-161` | `email` 필드. `maxLength: 100` **하드코딩**, 설명에도 "100자" **하드코딩** |
| `MyProfilePage.tsx:296` | `maxLength={100}` **하드코딩** |
| `SignupInformationStep.tsx:259-290` | 렌더 분기 — `control === 'select'` 아니면 `<input>` |

100 이 **네 곳**에 흩어져 있다. 선례는 같은 파일의 `NICKNAME_MAX_LENGTH`(`:75`)와
`LOGIN_ID_MIN/MAX_LENGTH`(`:87-88`).

### 3-2. 검증 함수 구조

`validateSignupInformation(values): SignupInformationErrors` 하나뿐이고 **폼 전체 단위로만
돈다.** 한 필드만 필요한 곳은 전체를 돌린 뒤 키로 꺼낸다 (`SignupInformationStep.tsx:137`).
**이 구조를 바꾸지 않는다** — 이 티켓에 필드 단위 검증이 필요한 지점이 없다.

## 4. 결정 — 무엇을 어디까지 할 것인가

### 4-1. 🔴 결정 ①: 허용 목록이 아니라 **오타 목록**을 쓴다

"흔한 오타를 잡는다"와 "낯선 도메인을 막는다"는 방향이 반대다.

| 방식 | 틀리면 생기는 일 | 되돌릴 수 있나 |
|---|---|---|
| **TLD 허용 목록** (allow-list) | 목록에 없는 **정상 주소가 막힌다** → 그 사람은 **가입을 못 한다** | 배포해야 풀린다 |
| **TLD 오타 목록** (deny-list) | 목록에 없는 오타가 **그냥 통과한다** → 메일이 안 갈 뿐, 내 정보에서 고친다 | 사용자가 스스로 복구 |

**두 실패의 무게가 다르다.** 앞의 것은 사용자를 서비스 밖에 세우고, 뒤의 것은 안에
들여보낸 뒤 고치게 한다. 그래서 **오타 목록을 고른다.**

오타 목록은 **정의상 정상 주소를 막을 수 없다** — 실재하지 않는 TLD 만 담기 때문이다.
`.comcom`·`.comm`·`.cmo`·`.ocm`·`.con`·`.vom`·`.nett`·`.ner` 여덟 개로 시작한다. 전부
`com`·`net` 의 오타이고, 한국 가입자가 치는 TLD 는 사실상 이 둘과 `kr` 뿐이다.

> ⚠️ `.co`(콜롬비아)·`.cm`(카메룬)은 **실재하는 TLD 라 넣지 않는다.** 실재 TLD 를 오타
> 목록에 넣는 순간 이 방식의 안전성이 깨진다. 목록에 무언가를 더할 때의 유일한 기준은
> **"오늘 존재하지 않는 TLD 인가"** 다.

### 4-2. 🔴 결정 ②: 나머지는 **구조 검증**만 한다

TLD 의 *정체*는 묻지 않고 *모양*만 본다.

```
local @ (label .)+ tld
  local : RFC atext + 점(연속 불가, 양끝 불가)
  label : 영숫자로 시작·끝, 가운데 하이픈 허용, 빈 문자열 불가
  tld   : 영문 2~24자
```

이것으로 완료 기준 2번(`a@b..com`·`a@.com`·`a@com.`)과 `a@b`(점 없음)가 전부 걸린다.
**TLD 가 무엇인지는 끝까지 묻지 않는다** — 새 TLD 가 생겨도 이 검증은 낡지 않는다.

> BE 대비 좁아지는 지점이 하나 있다: **따옴표로 감싼 local part**(`"a b"@x.com`)를 받지
> 않는다. validator.js 는 받는다. 실제 가입 화면에 들어올 일이 없다고 보고 받지 않는다.

### 4-3. 🔴 결정 ③: 도메인 UI 는 **`control: 'select'` 패턴을 쓰지 않는다**

기존 `control: 'select'`(응원 구단)는 **"목록 중 하나를 고른다"** 이고 미선택이 `''` 다.
이메일 도메인은 **"목록에서 고르거나 목록에 없는 것을 친다"** 라 값의 출처가 둘이다.
`options` 에 `직접 입력` 을 끼워 넣으면 그 값이 실제 도메인이 아닌 **모드 표시자**가 되고,
`SignupInformationDraft` 에 `emailDomainMode` 같은 상태가 하나 더 생긴다. 억지로 끼우지
않는다.

대신 `control: 'email'` 분기를 **하나 더** 만든다. `control` 필드를 둔 이유가 원래
"라벨·설명·오류·폭 규칙을 한 자리에 유지" 하기 위해서였고(`signupInformationFields.ts:41-46`),
분기를 더하는 것이 그 의도에 맞다.

**구성 — 세 칸이 한 줄**

```
[ 앞부분 input ]  @  [ 도메인 input ]  [ 자주 쓰는 도메인 ▾ ]
```

- 도메인 input 을 **항상 보이게** 둔다. select 는 그 칸을 **채워 주는 도구**다.
- select 값은 상태가 아니라 **파생값**이다 — 현재 도메인이 목록에 있으면 그것, 없으면
  `자주 쓰는 도메인` 자리표시 항목. **새 상태를 만들지 않는다.**
- 그래서 "직접 입력으로 전환" 같은 동작이 없다. 치면 그게 직접 입력이고, 고르면 칸이
  채워진다. 타이핑 중에 칸이 사라지는 일이 없다.
- 앞부분 칸에 `@` 가 들어오면(자동완성·붙여넣기) **거기서 쪼개 두 칸에 나눠 넣는다.**
  칸을 쪼개면서 브라우저 이메일 자동완성이 앞칸에 통째로 들어오는 문제가 생기는데, 이
  처리로 덮는다.

**폼 상태는 지금처럼 `email` 문자열 하나로 유지한다.** `SignupInformationDraft` 를 바꾸면
`SignupFlow`·`SignupSubmitStep`·전송 경로가 전부 딸려 온다. 쪼개고 합치는 것은 화면에서만
한다.

## 5. 무엇을 할 것인가 — 파일 단위

### 5-1. `fe/src/features/auth/components/signupInformationFields.ts`

- `EMAIL_MAX_LENGTH = 100` 신설 (`NICKNAME_MAX_LENGTH` 와 같은 자리·같은 주석 형식)
- `COMMON_EMAIL_DOMAINS` 신설 — `naver.com` `gmail.com` `daum.net` `kakao.com`
  `hanmail.net` `nate.com` `outlook.com` `icloud.com`
- `SignupInformationField.control` 에 `'email'` 추가
- `email` 필드: `control: 'email'`, `maxLength`·설명을 `EMAIL_MAX_LENGTH` 에서 만든다
- `splitEmail(email)` / `joinEmail(localPart, domain)` 신설 — 화면이 쪼개고 합칠 때 쓴다.
  둘 다 비면 `''` 를 돌려준다 (`'@'` 가 "입력됨"으로 취급되지 않게)

### 5-2. `fe/src/features/auth/components/signupInformationValidation.ts`

- `EMAIL_PATTERN` 을 4-2 의 구조 규칙으로 교체
- `MISTYPED_TLDS` 신설 (4-1)
- 길이 검사가 `EMAIL_MAX_LENGTH` 를 본다
- 오타 TLD 에 걸리면 `'이메일 도메인을 다시 확인해 주세요.'`

### 5-3. `fe/src/features/auth/components/SignupInformationStep.tsx`

- `control === 'email'` 분기 추가. 앞부분 input 의 `id` 는 **`signup-email` 을 유지**한다 —
  제출 실패 시 포커스 이동(`:213`)이 이 id 를 찾는다
- 두 input 에 `aria-invalid` 를 **같이** 붙인다. select 에는 붙이지 않는다 — 값이 늘
  목록 안이라 자체로 틀릴 수 없다
- select 에 `aria-label` 을 준다 (보이는 `<label>` 은 필드 전체에 하나뿐이고 세 칸이
  한 줄이라, 칸마다 라벨을 세우면 줄이 무너진다)

### 5-4. `fe/src/features/auth/components/MyProfilePage.tsx`

- `maxLength={100}` → `maxLength={EMAIL_MAX_LENGTH}` **한 줄만** 바꾼다

## 6. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 정규식·오타 목록 | 통과/차단 주소 목록을 만들어 **노드로 직접 돌린다.** FE 에 테스트 러너가 없다 (`fe/AGENTS.md`) |
| 2 | 린트 | `pnpm --filter fe lint` — **한 번만** |
| 3 | 타입 | `pnpm --filter fe typecheck` — **한 번만** |
| 4 | 빌드 | `infra/compose/fe.build.args` 를 실어 `pnpm --filter fe build` |
| 5 | 번들 | 새 문구가 `fe/dist` 에 있는지 `grep -rqF` |

1번에 반드시 포함할 것

```
통과해야 함  a@naver.com · user.name+tag@gmail.com · x@daum.net
             a@sub.example.co.kr · a@example.io
막혀야 함    user@example.comcom · a@b..com · a@.com · a@com. · a@b
```

## 7. 하지 않을 것

- **`MyProfilePage` 의 검증 동작을 바꾸지 않는다.** 거기에 형식 검증이 없는 것은
  [`docs/result/frontend/S15P21A503-730-profile-inline-edit.md` §4-2](../../result/frontend/S15P21A503-730-profile-inline-edit.md)
  에 기록된 **의도된 결정**이다. 100자 상수만 공유하게 한다
- **검증 라이브러리를 추가하지 않는다** (`fe/docs/conventions/coding.md:50`)
- **TLD 허용 목록을 만들지 않는다** (4-1)
- **BE 를 건드리지 않는다.** `@IsEmail()` 은 그대로다
- **`validateSignupInformation` 의 시그니처를 바꾸지 않는다** (3-2)
- **`SignupInformationDraft` 를 바꾸지 않는다** (4-3)
- 기존 `control: 'select'`(응원 구단) 분기에 `aria-invalid` 를 더하지 않는다 — 이 티켓
  범위 밖이고, 그 칸에는 오류가 붙지 않는다
- `pnpm --filter fe format` 을 실행하지 않는다

## 8. 열린 질문

1. **완료 기준 5번의 해석** — 2-2 처럼 "정상 주소가 막히지 않는다"로 읽었다. 글자
   그대로 "BE 보다 엄격해지지 않는다"를 지켜야 한다면 **1번(`.comcom` 차단)을 뺀다.**
2. **오타 목록 여덟 개의 범위** — `com`·`net` 오타만 담았다. `.kr` 오타(`.rk`·`.jr`)를
   더할지는 실제 오타 사례를 본 뒤가 낫다고 보고 넣지 않았다.
3. **자주 쓰는 도메인 여덟 개** — 국내 가입 폼에서 흔한 목록으로 골랐다. 제품 쪽에서
   정해 둔 목록이 따로 있으면 그것으로 바꾼다.
