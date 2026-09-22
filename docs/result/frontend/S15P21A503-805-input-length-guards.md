# [S15P21A503-805] 상한이 빠진 자유 입력 두 곳에 길이 제한 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-805](https://ssafy.atlassian.net/browse/S15P21A503-805) |
| **브랜치** | `bugfix/S15P21A503-805-input-length-guards` (`origin/develop` `4eee8410` 기준) |
| **계획서** | [`docs/plan/frontend/S15P21A503-805-input-length-guards.md`](../../plan/frontend/S15P21A503-805-input-length-guards.md) |
| **담당** | 이현우 |
| **레이블 · SP** | `FE` · (미지정) |

**한 줄 결과**: 베팅 이벤트 **제목을 200자**, 지갑 내역 **검색어를 66자**로 막았다. 두 값
모두 **각 엔드포인트의 BE 상한과 같은 수**이고, 파일마다 **상수 하나**에서만 나온다.
🔴 **검색어는 티켓 본문이 말한 200 이 아니라 66 이다** — §2-3 에 이유가 있다.

---

## §0. 용어

| 말 | 뜻 |
|---|---|
| `maxLength` | HTML input 속성. **브라우저가 사용자 입력을 그 길이에서 자른다.** 검증이 아니라 입력 차단이다 |
| `validate()` | 폼이 제출 직전에 부르는 함수. 필드별 오류 문구를 만든다 |
| DTO | BE 가 요청 본문·쿼리를 받을 때 쓰는 클래스. `@Length` 같은 데코레이터가 거기 붙는다 |
| 400 | BE 가 DTO 검증에 걸렸을 때 돌려주는 HTTP 상태. 화면에는 오류 화면으로 보인다 |

---

## §1. 무엇이 문제였나

**서버가 길이를 막는데 화면이 안 막았다.** 두 자리 다 자유 입력인데 상한이 없었다.

```
사용자가 긴 값을 다 친다  →  저장/검색을 누른다  →  서버가 400  →  그제서야 안다
```

제목 쪽은 특히 손해가 크다. 제목은 **온체인 메타데이터 해시에 들어가고 생성 후 고칠 수
없어서**, 실패가 마지막 단계에서 나올수록 다시 쓸 것이 많다.

---

## §2. 구조

```
fe/src/features/
├── betting-events/components/AdminEventCreate.tsx   TITLE_MAX_LENGTH · maxLength · validate() 분기
└── point-charge/components/WalletHistory.tsx        KEYWORD_MAX_LENGTH · maxLength
```

**2개 파일, `+31 −0`.** 새 파일도, 새 디렉터리도, 새 의존성도 없다.

### 2-1. 어디의 숫자를 어디에 맞췄나

| 화면 | 상수 | 값 | 맞춘 BE 제약 |
|---|---|---|---|
| 관리자 이벤트 생성 — 제목 | `TITLE_MAX_LENGTH` | **200** | `create-betting-event.request.dto.ts:36` `@Length(1, 200)` |
| 지갑 내역 — 검색 | `KEYWORD_MAX_LENGTH` | **66** | `list-my-point-transactions.query.dto.ts:31` `MAX_KEYWORD_LENGTH = 66` |

### 2-2. 공용 컴포넌트를 만들지 않았다

이 저장소에는 공용 입력 컴포넌트가 없다. `fe/src` 에 `components/`·`shared/`·`ui/`
디렉터리 자체가 없고 파일마다 `FIELD`·`SELECT` 같은 로컬 상수를 둔다. `fe/AGENTS.md:55` 가
*"공용 컴포넌트는 실제 두 곳 이상에서 사용될 때 분리한다"* 다. **두 곳의 상한 값이 서로
다르므로**(200 vs 66) 합칠 것도 없었다.

### 2-3. 🔴 검색어 상한이 **200 이 아니라 66 인 이유**

티켓 본문은 *"이벤트 목록 검색이 `KEYWORD_MAX_LENGTH = 200` 이니 그 관례를 따른다"* 라고
적혀 있다. **지갑 내역은 다른 엔드포인트이고 상한이 다르다.**

```ts
// be/src/modules/point-transactions/dto/list-my-point-transactions.query.dto.ts:30-31
/** 검색어 길이 상한. `txHash` 가 66자라 그보다 긴 입력은 어차피 아무것도 못 맞춘다. */
export const MAX_KEYWORD_LENGTH = 66;
```

경로를 따라가면 이렇다.

```
WalletHistory.tsx  keyword
  → chargeApi.ts:179   params.set('q', query.keyword)
    → BE  q  →  @MaxLength(MAX_KEYWORD_LENGTH)   // 66
```

**200 을 걸었으면 67~200 자 입력이 그대로 400 이 된다** — 이 티켓이 없애려던 바로 그
증상이다. 완료 기준 3 이 *"상한 값이 상수 하나에서 나오고 **BE 제약과 같다**"* 이므로, 본문의
숫자보다 이 기준을 우선했다. 본문이 말한 "관례" 는 *숫자 200* 이 아니라 *"화면 상한을 그
엔드포인트의 BE 상한과 맞춘다"* 로 읽었다.

⚠️ **담당자가 200 을 의도한 것이라면 이 판단을 되돌려야 한다.** 되돌리는 비용은 상수 한
줄이다.

---

## §3. 코드

### 3-1. 제목 — 상수 하나를 `maxLength` 와 `validate()` 가 함께 본다

```ts
// AdminEventCreate.tsx
const TITLE_MAX_LENGTH = 200
```

```tsx
<input
  id="event-title"
  maxLength={TITLE_MAX_LENGTH}
  …
/>
```

```ts
if (!form.title.trim()) errors.title = '제목을 입력하세요.'
else if (form.title.trim().length > TITLE_MAX_LENGTH)
  errors.title = `제목은 ${TITLE_MAX_LENGTH}자 이내여야 해요.`
```

숫자를 두 곳에 적으면 한쪽만 바뀌는 날 **입력칸은 200자인데 검증은 다른 수**인 상태가 된다.
`S15P21A503-744` 가 `NICKNAME_MAX_LENGTH` 로 잡아 둔 방식과 같다.

### 3-2. 🔴 왜 `trim()` 한 길이를 보나

서버로 나가는 값이 **원문이 아니라 trim 된 제목**이기 때문이다.

```ts
// fe/src/features/betting-events/api/adminBettingEventsApi.ts:57
title: form.title.trim(),
```

원문 길이를 보면 앞뒤 공백 때문에 **서버가 받아 줄 값을 화면이 막는** 일이 생긴다.

### 3-3. 🔴 `maxLength` 가 있는데 `validate()` 에도 넣은 이유

`maxLength` 는 **브라우저가 사용자 입력에만** 거는 제한이다. 폼 상태를 코드가 채우면 그대로
통과한다. 이 화면의 placeholder 가 이미 워커의 제목 형식(`M/D {원정} vs {홈}`)을 보여주고
있어서, 나중에 *"제목 자동 생성"* 같은 버튼이 붙으면 그 경로가 생긴다.

제목은 온체인 해시에 들어가고 생성 후 고칠 수 없는 값이라, 제출 직전에 한 번 더 보는 쪽으로
했다. 이 이유를 코드 주석에 남겼다 — 다음 사람이 "닿지 않는 분기" 로 보고 지우지 않게.

검색어는 반대다. 서버로 나가도 실패가 아니라 **0건**이고, 코드가 채우는 경로도 없다.

### 3-4. 검색어에는 검증 문구를 넣지 않았다 (요구사항의 판단 지점)

```tsx
<input
  disabled={isMileage}
  maxLength={KEYWORD_MAX_LENGTH}
  …
/>
```

**`maxLength` 만으로 충분하다.** 세 가지 이유다.

1. **제출이 아니라 필터다.** 이 칸은 Enter·버튼으로 `setAppliedKeyword(keyword.trim())` 을
   할 뿐이고, 목록은 그 값으로 다시 조회된다. "잘못 써서 되돌려야 하는 상태" 가 없다
2. **400 이 날 수 없다.** `maxLength` 가 66에서 자르므로 BE 의 `@MaxLength(66)` 에 걸릴
   값이 만들어지지 않는다. 제목처럼 코드가 상태를 채우는 경로도 없다
3. **잘린 뒤의 결과가 정상 상태다.** 66자를 넘는 검색어는 `txHash` 가 66자라 어차피 0건이다.
   빈 결과 화면이 이미 있고, 여기에 빨간 오류 문구를 붙이면 *고칠 수 있는 잘못이 없는데*
   경고가 뜬다

`PublicEventList` 의 검색도 같은 이유로 `maxLength` 만 걸려 있다 — 그 관례를 따랐다.

### 3-5. 기존 문구를 손대지 않았다

- `'제목을 입력하세요.'` (빈 값)는 **그대로 뒀다.** 길이 제한과 무관하고, 문체 전환
  (하십시오체 → 요체)은 화면 전체를 함께 봐야 하는 별도 작업이다. 새로 넣은 길이 문구만
  요체로 썼다 — **같은 필드에 두 문체가 섞여 있는 상태다** (§5-2)
- `AdminRaffleCreate.tsx:205` 의 `maxLength={200}` 리터럴도 **그대로 뒀다.** 티켓이
  "비대칭" 이라고 지적한 쪽은 *빠져 있던* 이벤트 폼이지 응모 폼이 아니다 (완료 기준 4)
- `PublicEventList` 의 `KEYWORD_MAX_LENGTH = 200` 도 **건드리지 않았다.** 이름이 같지만 값이
  다르므로 공용화하면 한쪽이 틀린 상한을 갖는다

---

## §4. 검증 결과

### 4-1. 실제로 돌린 명령

| 명령 | 결과 |
|---|---|
| `pnpm install --frozen-lockfile` | ✅ `Done in 18.9s using pnpm v10.34.5` |
| `pnpm --filter @app/shared build` | ✅ 통과 |
| `pnpm --filter fe lint` (oxlint) | ✅ 통과 (경고 없음) |
| `pnpm --filter fe typecheck` (`tsc -b`) | ✅ 통과 (`EXIT=0`) |
| `pnpm --filter fe build` (배포 인자 13개 주입) | ✅ `built in 1.75s` · `index-CW2S7kq6.js 704.42 kB` |
| `prettier --check` (바뀐 두 파일) | ✅ `All matched files use Prettier code style!` |

`pnpm --filter fe format` 은 **실행하지 않았다** (관계없는 파일이 재포맷된다). 대신 바뀐
두 파일만 `--check` 로 확인했다.

빌드는 `infra/compose/fe.build.args` 의 `VITE_*` 13개를 주입한 **배포와 같은 인자**로 돌렸다.

### 4-2. 번들에 실제로 들어갔는지

```
grep -o 'maxLength:[A-Za-z_$][A-Za-z0-9_$]*' fe/dist/assets/index-CW2S7kq6.js
  … maxLength:Qf      ← 제목
  … maxLength:cx      ← 지갑 검색

grep -o '[A-Za-z_$][A-Za-z0-9_$]*=(200|66)'
  Qf=200
  cx=66
```

```
`제목은 ${Qf}자 이내여야 해요.`     ← 번들의 오류 문구
```

`/api/v1` 도 함께 확인했다 (✅ 있음) — 죽은 번들을 보고 있는 것이 아니다.

### 4-3. ⚠️ `grep -rqF '제목은 200자 이내여야 해요.'` 는 **걸리지 않는다**

문구가 템플릿 리터럴이고 rolldown 이 `TITLE_MAX_LENGTH` 를 상수 폴딩하지 않고 변수
(`Qf`)로 남겼기 때문이다. **이것은 실패가 아니라 §3-1 이 의도한 모습이다** — 숫자가 문구에
박혀 있지 않다는 뜻이다. 확인 가능한 형태는 §4-2 의 `템플릿 + Qf=200` 쪽이다.

(참고: `S15P21A503-744` 는 같은 형태가 폴딩되어 완전 문자열로 걸렸다. 번들러 판단이라
**매번 같으리라 기대하면 안 된다** — 완전 문자열 grep 을 검증 기준으로 삼지 않는 편이 낫다.)

### 4-4. 변경 범위

```
$ git diff --stat
 .../betting-events/components/AdminEventCreate.tsx  | 21 +++++++++++++++++++++
 .../point-charge/components/WalletHistory.tsx       | 10 ++++++++++
 2 files changed, 31 insertions(+)
```

**삭제 줄이 0이다.** 기존 동작을 지운 곳이 없다 (완료 기준 4).

---

## §5. 아직 안 끝난 것 · 남은 위험

### 5-1. 🔴 브라우저에서 눈으로 확인하지 못했다

이 세션에 개발 서버와 브라우저가 없었다. 아래 세 가지는 **코드로만 확정했고 실제 화면에서는
확인 못 했다.**

| # | 확인해야 할 것 |
|---|---|
| 1 | 제목에 201자째가 안 쳐진다 · 긴 값 붙여넣기가 200자에서 잘린다 |
| 2 | 지갑 검색에 67자째가 안 쳐진다 (66자 `txHash` 전체 붙여넣기는 **잘리지 않아야** 한다) |
| 3 | 한글 IME 로 조합 중일 때 상한 근처에서 글자가 깨지지 않는다 |

**3번이 실제 위험이다.** 브라우저가 IME 조합 중인 글자를 `maxLength` 로 어떻게 처리하는지는
구현마다 다르다고 알려져 있고, **이 세션에서 확인하지 못했다.** 제목은 한글 입력이 기본인
칸이라 담당자 확인이 필요하다.

### 5-2. 같은 필드에 두 문체가 섞여 있다

```
빈 값   →  '제목을 입력하세요.'          (하십시오체, 기존)
길이 초과 →  '제목은 200자 이내여야 해요.'  (요체, 신규)
```

요체 전환이 저장소 전체로 진행 중이라 의도적으로 기존 문구를 남겼지만, **당장은 어색한
상태다.** 문체 전환 티켓이 이 칸을 지날 때 함께 정리하면 된다.

### 5-3. 화면 제약이지 도메인 제약이 아니다

두 상한 모두 **화면에만** 있다. API 를 직접 부르면 그대로 통과한다 — 다만 BE 가 같은 값으로
막으므로 *느슨해지는* 방향의 구멍은 아니다. 반대로 **BE 상한이 바뀌면 FE 상수가 조용히
어긋난다.** 두 값을 묶어 주는 장치는 없고 상수 주석에 출처를 적어 둔 것이 전부다.

`packages/shared` 에 올리면 묶이지만, 그것은 BE·FE 양쪽을 건드리는 별도 결정이라 이 티켓의
범위(완료 기준 4)를 벗어난다.

### 5-4. 검색어 66 이 담당자 의도와 다를 수 있다

§2-3 의 판단이다. 티켓 본문의 숫자(200)와 완료 기준(BE 제약과 같다)이 어긋나 있어 기준 쪽을
택했다. **되돌린다면 상수 한 줄이고**, 되돌릴 때는 67~200 자 입력이 400 이 된다는 점을 받는
것이다.

### 5-5. FE 에 테스트 러너가 없다

`fe/package.json` 에 test 스크립트가 없다. 이 두 상한이 나중에 지워져도 **잡아 줄 자동
검사가 없다.**

### 5-6. 응모 생성 폼의 `maxLength={200}` 은 여전히 리터럴이다

`AdminRaffleCreate.tsx:205`. 범위 밖이라 두었다 (§3-5). 거기 제목도 BE 상한이 200인지는
**이 티켓에서 확인하지 않았다.**
