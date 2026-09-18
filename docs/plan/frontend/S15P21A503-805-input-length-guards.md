# [S15P21A503-805] 상한이 빠진 자유 입력 두 곳에 길이 제한 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-805](https://ssafy.atlassian.net/browse/S15P21A503-805) |
| **제목** | [FE] 상한이 빠진 자유 입력 두 곳에 길이 제한 추가 |
| **브랜치** | `bugfix/S15P21A503-805-input-length-guards` (`origin/develop` `4eee8410` 기준) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |
| **레이블 · SP** | `FE` · (미지정) |

**완료 기준** (티켓 원문)

1. 베팅 이벤트 제목이 201자째부터 입력되지 않고, 검증 문구가 상한을 알려 준다
2. 지갑 내역 검색어에 상한이 걸린다
3. 상한 값이 **상수 하나**에서 나오고 **BE 제약과 같다**
4. 다른 화면의 문구·동작을 바꾸지 않는다

---

## 1. 왜 이 작업이 필요한가

**서버가 길이를 막는데 화면이 안 막는다.** 관리자가 긴 제목을 다 치고 "생성"을 누른 뒤에야
400 을 본다. 제목은 온체인 메타데이터 해시에 들어가는 값이라 생성 후 고칠 수도 없다 —
실패가 마지막 단계에서 나올수록 손해가 크다.

지갑 내역 검색은 400 이 나면 목록이 통째로 오류 화면이 된다. `PublicEventList` 가 이미
같은 이유로 `maxLength` 를 걸어 뒀다(`KEYWORD_MAX_LENGTH = 200`).

---

## 2. 현재 상태

| 위치 | 지금 | BE 제약 |
|---|---|---|
| `AdminEventCreate.tsx:373-382` 제목 input | `maxLength` **없음** | `@Length(1, 200)` (`create-betting-event.request.dto.ts:35-37`) |
| `AdminEventCreate.tsx:109` `validate()` | `!form.title.trim()` 만 본다 | — |
| `WalletHistory.tsx:477-492` 검색 input | `maxLength` **없음** | `@MaxLength(MAX_KEYWORD_LENGTH)` (`list-my-point-transactions.query.dto.ts:127`) |

### 2-1. 🔴 지갑 내역 검색의 BE 상한은 **200 이 아니라 66 이다**

티켓 본문은 *"이벤트 목록 검색이 200 이니 그 관례를 따른다"* 라고 쓰여 있지만, 지갑 내역은
**다른 엔드포인트이고 상한이 다르다.**

```ts
// be/src/modules/point-transactions/dto/list-my-point-transactions.query.dto.ts:30-31
/** 검색어 길이 상한. `txHash` 가 66자라 그보다 긴 입력은 어차피 아무것도 못 맞춘다. */
export const MAX_KEYWORD_LENGTH = 66;
```

FE 의 `keyword` 는 `chargeApi.ts:179` 에서 쿼리 파라미터 `q` 로 나가고, 그 `q` 가 위
`@MaxLength(66)` 를 맞는다. **200 을 걸면 67~200 자 입력이 그대로 400 을 만든다** — 이
티켓이 고치려는 바로 그 증상이다.

따라서 완료 기준 3 의 **"BE 제약과 같다"** 를 우선해 **66** 을 쓴다. 티켓 본문이 말한
"관례" 는 *숫자 200* 이 아니라 *"화면 상한을 그 엔드포인트의 BE 상한과 맞춘다"* 로 읽는다.

### 2-2. 제목이 서버에 나갈 때는 **trim 된 값**이다

```ts
// fe/src/features/betting-events/api/adminBettingEventsApi.ts:57
title: form.title.trim(),
```

그러므로 검증도 `form.title.trim().length` 를 봐야 한다. 원문 길이를 보면 앞뒤 공백 때문에
**서버가 받아 줄 값을 화면이 막는** 일이 생긴다.

### 2-3. 이 저장소에는 공용 입력 컴포넌트가 없다

`fe/src` 에 `components/`·`shared/`·`ui/` 디렉터리 자체가 없고, 파일마다 `FIELD`·`SELECT`
같은 로컬 상수를 둔다. `fe/AGENTS.md:55` 는 *"공용 컴포넌트는 실제 두 곳 이상에서 사용될
때 분리한다"* 다. **이번에도 만들지 않는다.**

---

## 3. 무엇을 할 것인가

### 3-1. `AdminEventCreate.tsx` — 제목

```ts
/**
 * 제목 상한. BE 의 `@Length(1, 200)` 과 같은 수다(`create-betting-event.request.dto.ts`).
 */
const TITLE_MAX_LENGTH = 200
```

- input 에 `maxLength={TITLE_MAX_LENGTH}` 를 건다 → 완료 기준 1 앞쪽
- `validate()` 에 길이 분기를 더한다 → 완료 기준 1 뒤쪽

```ts
if (!form.title.trim()) errors.title = '제목을 입력하세요.'
else if (form.title.trim().length > TITLE_MAX_LENGTH)
  errors.title = `제목은 ${TITLE_MAX_LENGTH}자 이내여야 해요.`
```

`maxLength` 와 검증이 **둘 다** 필요한 이유는 §3-3 에 적는다.

### 3-2. `WalletHistory.tsx` — 검색어

```ts
/**
 * 검색어 상한. BE 의 `MAX_KEYWORD_LENGTH = 66` 과 같은 수다.
 */
const KEYWORD_MAX_LENGTH = 66
```

input 에 `maxLength={KEYWORD_MAX_LENGTH}` 하나만 건다. **검증 문구를 넣지 않는다.**

이유: 이 칸은 **제출이 아니라 필터**다. 넘치는 입력은 애초에 `maxLength` 가 잘라서 400 이
날 수 없고, 잘린 뒤의 결과는 "0건" 이라는 정상 상태다. 여기에 오류 문구를 붙이면 *고칠 수
있는 잘못* 이 없는데 빨간 글씨가 뜬다. `PublicEventList` 도 `maxLength` 만 걸어 뒀다.

### 3-3. `maxLength` 만으로 충분하지 않은 쪽은 제목이다

`maxLength` 는 **브라우저가 사용자 입력에만** 거는 제한이다. 폼 상태를 코드가 채우면
(예: 나중에 *"제목 자동 생성"* 버튼이 붙으면) 그대로 통과한다. 제목은 그 값이 **서버로
나가고 온체인 해시에 들어가는** 값이라, 제출 직전에 한 번 더 보는 쪽이 맞다.
`S15P21A503-744` 도 닉네임에 `maxLength` + 검증을 함께 뒀다.

검색어는 반대다. 서버로 나가도 실패가 아니라 0건이고, 코드가 채우는 경로도 없다.

### 3-4. 파일

| 파일 | 변경 |
|---|---|
| `fe/src/features/betting-events/components/AdminEventCreate.tsx` | 상수 1 · `maxLength` · `validate()` 길이 분기 |
| `fe/src/features/point-charge/components/WalletHistory.tsx` | 상수 1 · `maxLength` |

---

## 4. 검증

| # | 단계 | 확인 방법 | 완료 기준 |
|---|---|---|---|
| 1 | 제목에 201자째 | 안 쳐진다 (`maxLength`) | 1 |
| 2 | 제목에 긴 값 붙여넣기 | 200자에서 잘린다 | 1 |
| 3 | 지갑 검색에 67자째 | 안 쳐진다 | 2 |
| 4 | 상수 유일성 | `grep -n '200\|66'` 로 숫자가 상수 정의에만 있는지 | 3 |
| 5 | `pnpm --filter fe lint` | 통과 (각각 한 번만) | — |
| 6 | `pnpm --filter fe typecheck` | 통과 (각각 한 번만) | — |
| 7 | 배포 인자로 `pnpm --filter fe build` | 통과 | — |
| 8 | `grep -rqF '자 이내여야 해요' fe/dist/assets` | 새 문구가 번들에 있다 | 1 |
| 9 | `git diff --stat` | 두 파일만 바뀌었다 | 4 |

🔴 **브라우저 확인은 못 한다** (이 세션에 개발 서버·브라우저가 없다). 1~3 은 코드로만
확정하고 결과 문서에 "확인 못 함" 으로 남긴다.

---

## 5. 하지 않을 것

- **BE 를 건드리지 않는다.** 상한은 이미 양쪽에 있고 화면이 그것을 따라가는 작업이다
- **`AdminRaffleCreate.tsx:205` 의 `maxLength={200}` 을 상수로 바꾸지 않는다.** 티켓이
  "비대칭" 이라고 지적한 쪽은 *빠진* 이벤트 폼이지 응모 폼이 아니다 (완료 기준 4)
- **`PublicEventList` 의 `KEYWORD_MAX_LENGTH` 를 공용화하지 않는다.** 값이 200 과 66 으로
  다르고, 같은 이름의 상수를 합치면 한쪽이 틀린 상한을 갖는다
- **기존 `'제목을 입력하세요.'` 문구를 요체로 바꾸지 않는다.** 길이 제한과 무관하고,
  문체 전환은 화면 전체를 함께 봐야 하는 별도 작업이다
- **공용 입력 컴포넌트를 만들지 않는다** (§2-3)
- **`pnpm --filter fe format` 을 실행하지 않는다.** 관계없는 파일이 재포맷된다

---

## 6. 열린 질문

**지갑 내역 검색 상한을 66 으로 한다** (§2-1). 티켓 본문의 "200" 과 다르지만 완료 기준 3
("BE 제약과 같다")을 따른 결과다. 200 을 원하면 67~200 자 입력이 400 을 만든다는 점을
받아들여야 한다 — 담당자 확인이 필요하면 여기서 되돌린다.
