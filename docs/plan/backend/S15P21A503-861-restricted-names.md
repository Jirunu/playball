# S15P21A503-861 · 아이디·닉네임 사용 금지어 검사

| | |
|---|---|
| 티켓 | [S15P21A503-861](https://ssafy.atlassian.net/browse/S15P21A503-861) · 작업 · `BE` · Medium · SP 3 |
| 브랜치 | `feature/S15P21A503-861-restricted-names` (`develop` 기준) |
| 담당 | 조은진 |
| 상위 에픽 | [S15P21A503-91](https://ssafy.atlassian.net/browse/S15P21A503-91) `[DEV] 0.1 유저가 회원가입한다.` |
| 관련 | [-819](https://ssafy.atlassian.net/browse/S15P21A503-819) (FE 닉네임 금칙어, 이 티켓의 전제) · [-723](https://ssafy.atlassian.net/browse/S15P21A503-723) (댓글 클린봇, 욕설 판정의 출처) · [-621](https://ssafy.atlassian.net/browse/S15P21A503-621)·[-665](https://ssafy.atlassian.net/browse/S15P21A503-665) (내 정보 수정) |

**완료 기준**

1. 사칭어(접두사 일치, `gm` 만 완전 일치)와 욕설(부분 일치) 두 규칙을 `loginId`·`nickname` 에 건다
2. 가입 · 중복확인 · 내 정보 수정 세 경로가 같은 판정을 쓴다
3. 욕설 판정은 댓글의 `containsProfanity` 를 `src/common/` 으로 옮겨 재사용한다 — 사본을 늘리지 않는다
4. 가입·수정은 400 + 전용 에러 코드로 거절하고, 중복확인은 `available: false` 로 답한다
5. 이름 기준 오탐 스펙을 새로 쓴다

---

## 1. 왜 이 작업이 필요한가

**닉네임은 다른 사용자에게 보이는 유일한 이름이다.** 예측 목록·댓글·랭킹·당첨자에 그대로 찍히므로
`운영자` 라는 이름이 남긴 글은 운영진의 말처럼 읽힌다.

[-819](https://ssafy.atlassian.net/browse/S15P21A503-819) 가 FE 에 금칙어 6개를 세워 뒀는데, **그 파일 주석이 스스로 미완성이라고 적어 두었다.**

> 화면 정책이지 도메인 제약이 아니다 — BE 의 가입 DTO 는 `@Length(1, 50)` 뿐이라 금칙어라는
> 개념 자체가 없다. API 를 직접 부르면 `admin` 계정이 여전히 만들어진다. 진짜 차단은 BE 에 같은
> 규칙이 있어야 한다.
> — [`signupInformationValidation.ts`](../../../fe/src/features/auth/components/signupInformationValidation.ts)

아이디에는 **FE 에도 검사가 없다.** 지금 가입 폼에서 `admin09` 를 아이디로 치면 그냥 통과한다.

욕설은 사정이 더 단순하다 — [-723](https://ssafy.atlassian.net/browse/S15P21A503-723) 이 **댓글에만** 클린봇을 세웠고 이름에는 아무것도 없다.

## 2. 현재 상태

### 2-1. 지금 서 있는 검사

| 경로 | `loginId` | `nickname` |
|---|---|---|
| `POST /auth/sign-up` ([DTO](../../../be/src/modules/auth/dto/sign-up.request.dto.ts)) | `@Length(1, 50)` | `@Length(1, 50)` |
| `GET /auth/availability` ([DTO](../../../be/src/modules/auth/dto/availability.query.dto.ts)) | `@IsNotEmpty()` | `@IsNotEmpty()` |
| `PATCH /users/:userId` ([DTO](../../../be/src/modules/users/dto/update-my-profile.request.dto.ts)) | (바꿀 수 없음) | `@Length(1, 50)` |
| FE 가입 폼 | 4~20자 · `^[A-Za-z0-9]+$` | 8자 이내 · 금칙어 6개 |

FE 금칙어 6개는 `admin` `gm` `관리자` `운영자` `운영팀` `고객센터` 이고 **정규화 후 완전 일치**다.

### 2-2. 이미 있는 것 — 댓글 클린봇

[`be/src/modules/comments/lib/profanity.ts`](../../../be/src/modules/comments/lib/profanity.ts) 의 `containsProfanity` 가 korcen 을 감싸 보정한 판정기다.
[`comments.service.ts`](../../../be/src/modules/comments/comments.service.ts) 의 `create()` 첫 줄에서 부르고, 걸리면 400 `COMMENT_PROFANITY_DETECTED` 다.

**그대로 못 가져다 쓴다** — `be/.dependency-cruiser.cjs` 의 `no-cross-module-import` 가 `src/modules/*`
사이의 import 를 막는다. `src/common/` 으로 옮겨야 `auth`·`users` 가 부를 수 있다.

### 2-3. 같은 규칙의 사본이 이미 셋이다

| 사본 | 대상 |
|---|---|
| `be/src/modules/comments/lib/profanity.ts` | 사용자 입력(댓글) |
| [`ai/server/src/kbo_ai_server/guardrails/prediction_filter.py`](../../../ai/server/src/kbo_ai_server/guardrails/prediction_filter.py) | AI 출력 |
| `fe/src/features/event-comments/adapters/mockEventCommentsAdapter.ts` 의 `MOCK_PROFANITY` | 목업 |

이름 검사를 `auth` 모듈 안에 새로 쓰면 **네 번째**가 된다. 옮기는 것이 이 티켓의 실제 구조 작업이다.

## 3. 무엇을 할 것인가

### 3-1. `be/src/common/moderation/` 신설

`common/time/kst.ts`·`common/ipfs/ipfs-image-url.ts` 와 같은 모양(폴더 + 본체 + 스펙)으로 맞춘다.

| 파일 | 내용 |
|---|---|
| `common/moderation/profanity.ts` | **이동만.** `modules/comments/lib/` 에서 그대로 옮긴다 |
| `common/moderation/profanity.spec.ts` | **이동만.** 본문 무수정 |
| `common/moderation/restricted-name.ts` | **신설.** 사칭어 목록 + 접두사 판정 + 통합 진입점 |
| `common/moderation/restricted-name.spec.ts` | **신설.** 이름 기준 오탐 스펙 |

`modules/comments/comments.service.ts` 의 import 경로 한 줄이 따라 바뀐다. 그 외 댓글 코드는 안 건드린다.

### 3-2. 사칭어 — 접두사 일치, `gm` 만 완전 일치

FE 는 완전 일치인데 **BE 는 접두사로 올린다.** `admin09`·`관리자1`·`운영자님` 이 지금 다 통과하기 때문이다.
숫자를 뒤에 붙이는 것은 "같은 이름의 또 다른 사람" 을 뜻하는 흔한 관행이고
([`signupInformationValidation.ts`](../../../fe/src/features/auth/components/signupInformationValidation.ts) 주석), 바로 그 관행 때문에 `admin09` 가 **"운영자 9번"** 으로 읽힌다.

반례를 세어 보고 항목별로 갈랐다.

| 항목 | 부분 일치로 하면 | 접두사로 하면 |
|---|---|---|
| `admin` | `admiral` 걸림 (오탐) | `admiral`·`badminton` 안 걸림 · `admin09` 걸림 |
| `gm` | `gmail`·`gmarket` 걸림 (오탐) | **여전히 걸림** → 완전 일치로 남긴다 |
| `관리자` `운영자` `운영팀` `고객센터` | 반례 없음 | 반례 없음 |

### 목록 — FE 의 6개에서 넓힌다

**접두사로 올리면 항목을 늘리면서 목록은 오히려 짧아진다.** `관리` 하나가 `관리자`·`관리팀` 을,
`운영` 하나가 `운영자`·`운영팀`·`운영진` 을 흡수한다.

```text
접두사 일치 (한글) — 관리 · 운영 · 고객 · 공식 · 시스템
접두사 일치 (영문) — admin · official · system · root
완전 일치         — gm · master · staff
```

담는 기준은 -819 와 같다 — **운영 주체를 가리키는 말만.** 욕설 필터가 아니다. 그 기준을 FE 화면
문구로 확인했다(`fe/src` 안의 등장 횟수).

| 말 | 등장 | 판단 |
|---|---|---|
| `관리자` | 167 | `관리` 로 흡수 |
| `시스템` | 27 | 추가 — 시스템 알림 사칭 |
| `운영`·`운영자`·`운영진`·`운영팀` | 33 | `운영` 하나로 흡수 |
| `고객센터` | 2 | `고객` 으로 흡수 |
| `공식` | 1 | 추가 — 등장은 한 번이지만 사칭 어휘로 강하다 |

**넣지 않은 것과 이유**

| 후보 | 왜 뺐나 |
|---|---|
| `support` | **사칭할 대상이 없다** — 고객지원 창구가 없고 `fe/src` 등장 0회다. 한국어 쪽은 `고객` 이 덮는다. 덤으로 `supporter`(응원자)를 잡는다 |
| `mod` | `modern`·`model` 을 잡는다. 그리고 이 서비스에 모더레이터 개념이 없다 |
| `bot` | `bottle` 을 잡는다 |
| `kbo` | `kbo팬` 류를 잡는다. 사칭보다 정상 사용이 압도적이다 |

**`master`·`staff` 는 완전 일치로 넣는다.** -819 는 이 둘을 아예 뺐었다 — 평범한 닉네임으로
흔하다는 이유였다. 접두사 목록과 성격이 다른 것은 맞다. 저쪽은 *이 서비스가 실제로 운영진을
부르는 말*이라 `admin09` 가 "운영자 9번" 으로 읽히지만, 이 둘은 화면 등장 0회다. 그래서
**사칭이 성립하는 것은 그 단어 자체를 이름으로 쓸 때**이고 `master1`·`mastermind` 는 그냥
핸들이다. 접두사로 올리면 `mastermind`·`masterpiece`·`staffing` 이 함께 죽는다.

정규화(소문자화 + 영문자·숫자·한글 외 제거)는 FE 와 같은 규칙을 쓴다. `_admin_`·`A D M I N` 은 읽는
사람에게 같은 이름이다. **숫자는 지우지 않는다** — 지우면 `gm` 이 자석이 되어 `g1m` 이 걸린다.

> 뒤에 붙이는 사칭(`진짜운영자`)은 여전히 놓친다. 나타나면 목록에 한 줄 더한다.

### 3-3. 욕설 — `containsProfanity` 를 튜닝 손대지 않고 그대로 쓴다

[`profanity.spec.ts`](../../../be/src/modules/comments/lib/profanity.spec.ts) 가 통째로 오탐 방어다. 야구 응원 어휘(`개잘한다`·`처발렸다`·`병살타`)와
`~할 시` + `발-` 한자어를 지키려고 조정한 값이라, **넓히면 댓글이 먼저 깨진다.**

이름에서 실제로 일하는 것은 키보드 영타 패턴(`tlqkf`·`qudtls`)이다 — 아이디는 영숫자라 한글 욕설
사전이 닿지 않는다. 그리고 `squash()` 가 숫자·구두점을 지우므로 `t1lqkf`·`시1발` 류도 함께 잡힌다.

### 3-4. 세 진입점

| 파일 | 위치 | 걸리면 |
|---|---|---|
| [`auth.service.ts`](../../../be/src/modules/auth/auth.service.ts) `signUp()` | 지갑 서명 검증 **앞** | 400 |
| [`auth.service.ts`](../../../be/src/modules/auth/auth.service.ts) `isAvailable()` | DB 조회 **앞** | `false` (DB 안 친다) |
| [`users.service.ts`](../../../be/src/modules/users/users.service.ts) `updateMyProfile()` | UPDATE **앞** | 400 |

**가입에서 서명 검증보다 앞에 둔다.** 입력 모양 거절이라 암호 연산을 돌릴 이유가 없고, 새는 정보도
없다 — 어떤 이름이 막히는지는 공개 엔드포인트인 `GET /auth/availability` 가 이미 알려 준다.

DTO 데코레이터로 하지 않는다. 댓글이 `VALIDATION_FAILED` 와 코드를 일부러 가른 이유가 그대로 적용된다 —
길이 위반과 달리 **사용자가 무엇을 고쳐야 할지 모르는 거절**이라 화면이 입력을 지우면 안 된다.

### 3-5. 에러 코드는 하나

[`common/errors/codes.ts`](../../../be/src/common/errors/codes.ts) 에 `USER_NAME_NOT_ALLOWED` (400) 한 줄. 두 규칙을 코드로 가르지 않는다 —
화면이 할 일이 "그 칸으로 돌아가 고쳐라" 로 같기 때문이다. 어느 규칙에 걸렸는지는 응답 `message` 로
가른다(사칭어면 "다른 이름을 골라 주세요", 욕설이면 "부적절한 표현이 포함되어 있습니다").

### 3-6. 로그는 가입·수정에만

걸린 값을 `warn` 으로 남긴다. 목적은 댓글과 같은 **오탐이 많은지 판단**이고, 어떤 값이 걸렸는지 모르면
그 판단을 못 한다. 댓글과 같이 **누가 시도했는지는 남기지 않는다.**

**중복확인(`isAvailable`)에는 안 남긴다.** 버튼을 누를 때마다 도는 경로라 같은 로그를 두면 소음이 된다.

### 3-7. 문서·Swagger

| 위치 | 할 일 |
|---|---|
| `auth.controller.ts` 가입 `@ApiErrorEnvelope(400, …)` | 새 코드 추가 |
| `auth.controller.ts` 중복확인 `@ApiOperation` | 금지어면 `available: false` 라는 한 줄 |
| `users.controller.ts` `@ApiErrorEnvelope(400, …)` | 새 코드 추가 |
| `sign-up.request.dto.ts` · `update-my-profile.request.dto.ts` 의 이름 칸 설명 | 규칙 한 줄 |

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 사칭어 판정 | `restricted-name.spec.ts` — `admin09`·`관리자1`·`운영진`·`시스템알림`·`공식계정`·`gm` 이 걸리고 `admiral`·`badminton`·`gmail`·`gmarket` 이 통과 |
| 2 | 욕설 판정이 이름에서도 옳은가 | 같은 스펙 — `tlqkf`·`시1발` 이 걸리고 `병살타`·`폭투`·`빈볼`·`개잘한다` 가 통과 |
| 3 | 댓글이 안 깨졌는가 | `pnpm test` — 옮긴 `profanity.spec.ts` 와 `comments.service.spec.ts` 가 그대로 통과 |
| 4 | 모듈 경계 | `pnpm depcruise` — `modules → common` 이라 `no-cross-module-import` 에 안 걸린다 |
| 5 | 세 경로 | **`be/test/restricted-name.e2e-spec.ts` 를 새로 둔다** — 중복확인 `available:false` · 가입 400 · 수정 400, 그리고 서명 검증보다 먼저 걸리는 순서까지 |
| 6 | MR 직전 | `pnpm lint` · `pnpm typecheck` **각각 한 번** |

2번이 이 티켓의 핵심이다. 댓글 스펙을 통과한다고 이름에서 옳다는 뜻이 아니다.

> **5번은 계획을 고친 자리다.** 처음에는 기존 `signup-consent.e2e-spec.ts`·`profile-update.e2e-spec.ts`
> 에 케이스를 얹으려 했는데, 앞 파일의 머리말 표가 **동의 하나로 좁혀져 있어** 금지어를 넣으면
> 그 파일이 무엇을 지키는지 흐려진다. 한 규칙이 세 엔드포인트에 걸쳐 있으므로 파일을 따로 뺀다.

## 5. 함정과 대응

**1. 오탐은 "가입 실패" 다. 아이디는 영구다.**
댓글 오탐은 그 문장만 못 쓰고 고쳐 쓰면 되지만, 이름 오탐은 계정을 못 만드는 것이다. **아이디는 가입 후
바꾸는 경로가 없다.** → 목록을 넓히는 쪽으로 기울지 않는다. 판단이 갈리면 **놓치는 쪽**을 고른다.

**2. 중복확인이 "이미 사용 중이에요" 라고 말한다 — 알고 넘긴다.**
응답이 `{ available }` 뿐이라 이유를 못 싣는다. FE 는 `false` 를 "이미 사용 중" 으로 그린다
([`SignupInformationStep.tsx`](../../../fe/src/features/auth/components/SignupInformationStep.tsx)). **문구는 틀리지만 막히기는 막히고, 사용자는 정보 입력 단계에
머물러 고칠 수 있다** — 그 화면이 중복확인 통과를 제출 조건으로 강제하기 때문에 마지막 단계까지 가지
않는다. `reason` 을 더하면 정확해지지만 FE 짝이 딸려 오므로 **이 티켓에서는 안 더한다.**

**3. FE 목록과 두 벌이 된다.**
`@app/shared` 로 올리는 방법이 있고 FE 도 이미 그 패키지를 읽는다. **그래도 안 올린다** — 판정 방식이
갈라져(FE 완전 일치 / BE 접두사) 상수만 공유해도 "한 벌" 이 되지 않는다. 판정 함수까지 올리려면 FE 를
고쳐야 하고 그건 별도 티켓이다. **BE 가 정본이고 FE 는 즉시 피드백용**이라는 관계를 양쪽 주석에 적는다.

**4. `profanity.ts` 를 옮기면 스펙도 같이 옮겨야 한다.**
본문을 고치지 않는 이동이므로 스펙도 무수정 이동이다. 한쪽만 옮기면 `pnpm test` 가 바로 잡는다.

**5. korcen 은 빈 문자열·공백에 예외를 던진다.**
`containsProfanity` 안의 가드가 막고 있다. 이름 쪽에서 그 가드를 우회하는 경로를 만들지 않는다.

## 6. 하지 않을 것

- **FE 를 건드리지 않는다.** 목록·문구·에러 코드 매핑 전부. (§5-2 · §5-3)
- **`containsProfanity` 의 패턴·정상어 목록을 넓히지 않는다.** 댓글이 먼저 깨진다. (§3-3)
- **중복확인 응답에 `reason` 을 더하지 않는다.** (§5-2)
- **아이디에 영숫자 제약을 추가하지 않는다.** FE 에만 있는 규칙이라 BE 에도 필요하지만 금지어가 아니라
  **문자 집합**이라 별건이다. 한글 아이디가 가능하다는 사실 때문에 사칭어 한글 항목은 아이디에도 살려 둔다.
- **`@app/shared` 에 목록을 올리지 않는다.** (§5-3)
- **에러 코드를 두 개로 가르지 않는다.** (§3-5)
- **댓글 쪽 동작을 바꾸지 않는다.** import 경로 한 줄 외에는 손대지 않는다.
- **AI·FE 의 욕설 사본을 통합하지 않는다.** 다른 파트의 영역이다.

## 7. 열린 질문

없다.
