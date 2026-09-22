# [S15P21A503-808] 응모 생성 폼의 빠진 입력 가드 채우기 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-808](https://ssafy.atlassian.net/browse/S15P21A503-808) |
| **제목** | [FE] 응모 생성 폼의 빠진 입력 가드 채우기 |
| **브랜치** | `feature/S15P21A503-808-raffle-form-guards` (`origin/develop` `4eee8410` 기준) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |

**완료 기준** (티켓 원문)

1. 상품명·설명·이미지 URL 이 BE 상한을 넘겨 입력되지 않고, 넘기면 문구가 상한을 알려 준다
2. 당첨 인원과 응모권 수가 10000 을 넘기지 못한다
3. 응모 시작 시각을 과거로 지정할 수 없고, 날짜 칸에 `min` 이 걸린다
4. 연도 5자리 입력이 막힌다 (`AdminEventCreate.tsx` 의 `clampYear` 선례)
5. 상한 값이 상수에서 나오고 BE 제약과 같다

---

## 1. 왜 이 작업이 필요한가

관리자 응모 생성 폼은 **서버가 400 으로 막는 값을 화면이 통과시킨다.** 다 채우고 제출한
뒤에야 거절당하는데, 서버 400 은 어느 칸이 문제인지 알려주지 않아서 화면이 *"어떤 입력이
문제인지는 서버가 알려주지 않았습니다"* 라고밖에 못 쓴다(`AdminRaffleCreate.tsx:355`).
즉 **관리자는 고칠 칸을 스스로 찾아야 한다.**

빠진 자리는 세 갈래다.

| 갈래 | 화면 | 서버 |
|---|---|---|
| 길이 | `prizeName` 무제한 · `prizeDescription`·`prizeImageUrl` 검증 자체가 없음 | `@Length(1,200)` · `@Length(1,1000)` · `@Length(1,500)` |
| 수량 | `prizeQuantity` 상한 없음 · 응모권 수는 `MAX_SAFE_INTEGER` 만 봄 | 둘 다 `@Max(10_000)` |
| 시작 시각 | 과거 검사 없음 · 날짜 칸에 `min` 없음 | `opensAt` 과거를 **보지 않는다** |

### 1-1. 🔴 시작 시각은 화면이 서버보다 엄격해지는 변경이다

`validateCreateForm.ts:92-96` 의 주석이 *"서버의 `assertConsistent` 가 보는 것이 둘뿐이므로
화면이 서버보다 엄격하면 안 된다"* 고 **명시적으로 반대 방향을 적어 두었다.**

사용자가 **2026-09-18** 에 이 방침을 뒤집었다 — 베팅 이벤트 생성 폼(`AdminEventCreate.tsx`)
이 이미 시작·마감 둘 다 과거를 막고 `min` 속성과 `clampYear` 까지 갖고 있어 **같은 관리자가
쓰는 두 폼이 비대칭**이기 때문이다.

> 주석을 **지우지 않는다.** 결정이 바뀐 사실과 날짜·이유를 적어 갱신한다. 근거 없이 지우면
> 다음 사람이 "서버가 안 보는데 왜 막지" 하고 되돌린다.

---

## 2. 현재 상태

| 위치 | 지금 |
|---|---|
| `AdminRaffleCreate.tsx:205` | `title` 만 `maxLength={200}` |
| `AdminRaffleCreate.tsx:290-297` | `prizeName` — `maxLength` 없음, 필수 여부만 검증 |
| `AdminRaffleCreate.tsx:305-313` | `prizeQuantity` — 양의 정수만 봄 |
| `AdminRaffleCreate.tsx:323-329` | `prizeDescription` — **검증 없음** (`CreateFormField` 유니온에 없다) |
| `AdminRaffleCreate.tsx:336-342` | `prizeImageUrl` — **검증 없음** |
| `AdminRaffleCreate.tsx:217-256` | 날짜·시각 4칸에 `min`·`max` 없음 |
| `validateCreateForm.ts:134-143` | 마감만 순서·과거를 본다 |
| `entryAmount.ts:99-101` | 응모권 수 상한이 `Number.MAX_SAFE_INTEGER` |

숫자 `200` 은 이미 입력칸과 검증 두 곳에 각각 적혀 있다(`:205`, `:49`).

---

## 3. 무엇을 할 것인가

### 3-1. `lib/validateCreateForm.ts`

- 상한 상수를 **export** 한다 — `PRIZE_NAME_MAX(200)` · `PRIZE_DESCRIPTION_MAX(1000)` ·
  `PRIZE_IMAGE_URL_MAX(500)` · `PRIZE_QUANTITY_MAX(10_000)`. 화면의 `maxLength` 가 같은 값을
  가져다 쓴다.
- `CreateFormField` 유니온 · `CREATE_FIELD_ORDER` · `CreateFormInput` 에
  `prizeDescription` · `prizeImageUrl` 을 넣는다. 순서는 화면 배치와 같게 맨 뒤다.
- 검증을 더한다.
  - `prizeName` 길이 상한
  - `prizeQuantity` 상한
  - `prizeDescription`·`prizeImageUrl` **길이만** — 비어 있으면 통과(BE 가 `@IsOptional()`)
  - `opensAt` 이 현재 이하이면 `opensAtDate` 에 오류
  - 날짜 두 칸의 `DATE_PATTERN`(`^\d{4}-\d{2}-\d{2}$`) 검사 — 자릿수가 다르면 사전순 비교가
    시간순과 어긋나므로, 형식이 틀리면 뒤의 선후 비교를 건너뛴다
- `kstToday(now)` 를 export 한다 — 화면 `min` 속성용. 판정은 계속 이 파일이 한다.
- **`:92-96` 주석을 갱신한다** (지우지 않는다).

### 3-2. `lib/entryAmount.ts`

- `MAX_ENTRY_QUANTITY = 10_000` 을 export 하고 `MAX_SAFE_INTEGER` 비교를 대체한다.
  코드는 `TOO_LARGE` 그대로 — 분기가 문구가 아니라 코드로 갈린다.
- 문구가 상한을 말하게 바꾼다. 상한을 모르면 사용자가 얼마로 줄여야 할지 알 수 없다.

### 3-3. `components/AdminRaffleCreate.tsx`

- `prizeName`·`prizeDescription`·`prizeImageUrl` 에 `maxLength={상수}`
- 세 칸에 `invalidProps` + `FieldError` 연결 (지금 뒤 둘은 오류를 그릴 자리가 없다)
- 날짜 두 칸에 `min={today}` `max="9999-12-31"`, `onChange` 에서 `clampYear`
- `today` 는 `kstToday(Date.now())` 를 mount 시 한 번 잡는다
  (`RaffleEntryPage` 의 `openedAt` 과 같은 방식)

### 3-4. 문구

새로 쓰는 문구만 **해요체**로 쓴다. 기존 문구는 건드리지 않는다 —
[S15P21A503-787](https://ssafy.atlassian.net/browse/S15P21A503-787)(임지영)이 같은 폴더의
문구를 요체로 바꾸는 중이라 충돌 면적을 줄여야 한다.

---

## 4. 검증

FE 에 테스트 러너가 없다. 순수함수 두 개를 노드로 직접 불러 결과 표를 만든다.

| 단계 | 확인 방법 |
|---|---|
| 1. 타입·린트 | `pnpm --filter fe lint` · `pnpm --filter fe typecheck` 각각 한 번 |
| 2. 번들 | 배포 인자로 `pnpm --filter fe build` 후 새 문구를 `grep -rqF` |
| 3. 경계값 | 노드로 `validateCreateForm`·`checkEntryQuantity` 호출 — 상품명 200/201, 설명 ''/1000/1001, URL ''/500/501, 당첨 인원 10000/10001, 응모권 10000/10001, 시작 과거/미래, 마감 역전 |

---

## 5. 하지 않을 것

- **URL 형식 검증** — 티켓 범위가 아니다. 길이만 본다
- `prizeDescription`·`prizeImageUrl` 을 필수로 만들기 — BE 가 `@IsOptional()` 이다
- `features/raffle-events/` 밖의 파일 수정 — 다른 에이전트가 동시에 고치는 중이다
- `pnpm --filter fe format` — 관계없는 파일이 재포맷된다
- 공용 입력 컴포넌트 신설 — `fe` 에 그런 자리가 없다(`fe/AGENTS.md:55`)
- `type="number"` 로 바꾸기 — 스피너·지수 표기 때문에 금지되어 있다(`:273-275` 주석)
- 커밋·push·MR

---

## 6. 열린 질문

- **시각 칸(`type="time"`)에는 `min` 을 붙이지 않는다.** 시각 `min` 은 날짜를 모르므로,
  미래 날짜의 이른 시각까지 함께 막힌다. 티켓의 완료 기준도 *"날짜 칸에 `min`"* 이다.
- `title` 의 `maxLength={200}`(`:205`)은 그대로 둔다. 이미 검증·입력칸 양쪽이 채워져 있고,
  상수로 바꾸는 것은 이 티켓이 요청한 변경이 아니다 — 결과 문서에 남은 중복으로 적는다.
