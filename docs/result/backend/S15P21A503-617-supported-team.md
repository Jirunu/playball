# S15P21A503-617 결과 · 응원 구단 도메인 값 추가

| | |
|---|---|
| **티켓** | [S15P21A503-617](https://ssafy.atlassian.net/browse/S15P21A503-617) |
| **브랜치** | `feature/S15P21A503-617-supported-team` |
| **계획서** | [`docs/plan/backend/S15P21A503-617-supported-team.md`](../../plan/backend/S15P21A503-617-supported-team.md) |
| **한 줄 결과** | `KBO_TEAMS` 가 `@app/shared` 에 생기고 `users.supportedTeam` 칸이 열렸다. **색은 넣지 않았다 — 티켓 완료 요건 중 둘을 의도적으로 비웠다**(§6). 팀명 표기 규칙 ADR-0013 을 함께 남겼다 |

---

## §0 이 문서에 계속 나오는 것

- **축약명 / 정식명** — `두산` / `두산 베어스`. KBO 팀 이름의 두 표기다. 저장소 안에서
  네 가지 형식이 돌아다니는데(레거시 코드 `OB`, 옵션 라벨 `두산 베어스 승` 까지) **어느 층이
  어느 형식인지 적힌 곳이 없었다.** 그것을 정한 것이 이번에 함께 쓴 ADR-0013 이다.
- **`@app/shared`** — FE·BE·컨트랙트가 함께 쓰는 패키지(`packages/shared/`). DB 가 FK 도
  CHECK 도 걸지 않는 값들의 **오타를 막는 유일한 곳**이다.
- **`users.supportedTeam`** — 이번에 추가한 칸. 사용자가 응원하는 구단의 **코드**를 담고,
  고르지 않았으면 NULL 이다.
- **`kbo_games.awayTeam` · `homeTeam`** — 경기 테이블의 팀 칸. **스크래퍼가 KBO 페이지에서
  긁은 값을 BE 가 검사 없이 그대로 넣는다.** 이 사실이 아래 여러 판단의 근거가 된다.

---

## §1 구조 — 무엇이 어디에 생겼나

```
packages/shared/src/
├── teams.ts          ★ 새 파일 — KBO_TEAMS · KboTeamCode (유일한 원본)
├── teams.spec.ts     ★ 새 파일 — 개수 · code 중복 · name 중복
├── index.ts            + 공개 표면에 한 줄
└── statuses.spec.ts    + 폭 검사표에 users.supportedTeam 한 줄

be/prisma/
├── schema.prisma       + model User 에 supportedTeam String? @db.VarChar(20)
└── migrations/20260916062307_user_supported_team/migration.sql   ← 생성물

docs/adr/
├── 0013-team-name-notation.md  ★ 새 ADR — 팀명 표기 규칙
└── README.md                     + 목록 표에 0013 줄
```

**`be/src` 는 한 줄도 바뀌지 않았다.** 이 티켓은 칸과 상수를 만들 뿐, 그것을 읽거나 쓰는
코드를 만들지 않는다 — 왜 그렇게 두었는지는 §4 에 있다.

**`fe/` 도 한 줄도 건드리지 않았다.** FE 가 이미 같은 값을 들고 있는데(아래) 그것을 교체하는
것은 FE 담당자의 티켓이다([684](https://ssafy.atlassian.net/browse/S15P21A503-684)).
[S15P21A503-644](./S15P21A503-644-user-roles-constant.md) → 663 이 같은 모양으로 갔다.

---

## §2 코드 — 파일별로 무엇을 왜

### 2-1. `packages/shared/src/teams.ts` — 코드가 한글 축약명이다

```ts
export const KBO_TEAMS = [
  { code: '한화', name: '한화 이글스' },
  ...10줄
] as const;

export type KboTeamCode = (typeof KBO_TEAMS)[number]['code'];
```

🔴 **저장소 관례와 어긋나는 선택이다.** 다른 코드값(`USER_ROLES` · 상태값 7종)은 전부 영문
대문자인데 구단 코드만 한글이다. 그럼에도 축약명으로 간 이유는 **변환표를 만들지 않기
위해서**다.

| | 한글 축약명 (택함) | 영문 대문자 |
|---|---|---|
| `kbo_games.awayTeam`·`homeTeam` | **같은 문자열** — 변환 없이 조인 | 변환표 필요 |
| FE 기존 `KBO_TEAMS.value` | **같은 값** — 후속 FE 티켓이 참조만 교체 | FE 값이 전부 바뀜 |
| 저장소 관례 | ❌ 예외가 된다 | ✅ |

`KboGame` 주석이 그 변환표의 비용을 이미 적어 두었다 — *"변환 표를 BE 에 두면 팀 추가·개명
시 두 곳이 어긋난다."* 이 예외의 근거가 ADR-0013 이다.

**`statuses.ts` 에 넣지 않았다.** 그 파일 머리말이 자기 자격을 *"ERD 가 `String @db.VarChar`
로 저장하고 Prisma enum 도 CHECK 도 걸지 않는 **상태값**"* 으로 못 박아 두었다. 644 가
`USER_ROLES` 를 넣을 때 *"역할은 상태가 아니지만"* 이라는 한 줄 변명을 달아야 했는데, 이름이
달린 객체 배열까지 들어오면 그 변명이 더는 안 통한다.

**주석에 두 가지를 남겼다.**

1. 🔴 `code` 가 `kbo_games` 팀 칸과 **같은 문자열이지만 보증 관계가 아니다.** 그쪽은
   스크래퍼 원본이고 BE 가 검사하지 않아, KBO 가 표기를 바꾸면 조인이 **조용히 0건**이 된다.
2. FE 색표를 이 상수로 교체할 때 **열쇠가 바뀐다** — FE 는 정식명(`label`)으로 찾고 이쪽은
   `code` 가 열쇠다.

### 2-1-1. `name` 은 소비처가 없는데도 남겼다

**오늘 `name` 을 읽는 코드가 없다.** 계획된 후속 티켓이 전부 `code` 만 쓴다 — 619(검증) ·
620·622(응답) · 684(색표 열쇠) · 687(워커 경고). 색을 뺀 기준(*"읽는 코드가 하나도 없다"*)을
그대로 적용하면 `name` 도 빠져야 하고, 그러면 이 상수는 `USER_ROLES` 와 똑같은 코드 배열이
된다.

그럼에도 남겼다 (2026-09-16 결정).

1. **코드가 한글 축약명이라** `'한화'` 만 있으면 그게 코드인지 팀명인지 코드 안에서
   구분되지 않는다. `name` 이 코드의 뜻을 설명한다 — 색과 달리 **코드와 1:1 로 붙은
   정보**다.
2. **쓸 자리가 예상된다.** [637](https://ssafy.atlassian.net/browse/S15P21A503-637)(목록
   키워드 검색을 팀명까지 확장)이 사용자가 친 `한화 이글스` 를 `kbo_games` 의 `한화` 와
   이어야 한다. 제목 표시도 후보다.

⚠️ **2번은 예상이다.** CLAUDE.md §2-2 *"예상에 근거한 것은 넣지 않는다"* 와 부딪히는
지점이라 적어 둔다. 저울의 반대편은 값이 10줄이라는 것이다.

### 2-2. `packages/shared/src/teams.spec.ts` — 타입이 못 막는 것만

```ts
it('code 가 중복되지 않는다', () => {
  const codes = KBO_TEAMS.map((team) => team.code);
  expect(new Set(codes).size).toBe(codes.length);
});
```

**중복된 `code` 는 타입 검사를 통과한다.** 유니온에서 합쳐져 컴파일 오류가 나지 않고,
`.find()` 가 앞엣것만 돌려주는 바람에 **뒤엣 팀은 영원히 안 걸린다.** 값 목록을 손으로 적는
파일이라 이 사고가 가장 흔하다. 개수 · `code` 중복 · `name` 중복 셋만 본다.

### 2-3. `statuses.spec.ts` — 폭 검사표에 한 줄

```ts
['users.supportedTeam', KBO_TEAMS.map((team) => team.code), 20],
```

표를 쪼개지 않고 기존 표에 붙였다. 두 벌로 나누면 다음 사람이 어느 쪽에 줄을 더할지
헷갈린다.

**솔직히 이 줄의 실효는 낮다** — 가장 긴 코드가 `SSG`·`KIA` 3자라 20자까지 여유가 크다.
값은 *"이 저장소가 VarChar 로 저장하는 상수 전부"* 라는 표의 완전성을 지키는 것이다.

### 그 김에 `describe` 이름을 고쳤다

이 표는 이름이 `'상태값이 ERD v4.3 컬럼 폭에 들어간다'` 인데 **9줄 중 3줄이 상태값이
아니다**(`point_transactions.direction` · `users.role` · 새로 넣은 `users.supportedTeam`).

증거가 코드에 남아 있었다 — 644 가 `users.role` 을 넣으며 *"역할은 상태가 아니지만"* 이라는
변명 주석을 달아야 했고, 이번 줄이 같은 변명을 하나 더 요구했다. **변명이 둘 쌓이면 이름이
틀린 것이다.**

```diff
-describe('상태값이 ERD v4.3 컬럼 폭에 들어간다', () => {
+describe('상수가 ERD v4.3 컬럼 폭에 들어간다', () => {
```

이름이 맞아지자 변명 주석 두 줄이 필요 없어져 함께 지웠다. **테스트가 하는 일은 바뀌지
않는다** — 85 passed 그대로다.

⚠️ 표를 `column-widths.spec.ts` 로 분리하는 안도 있었으나 **하지 않았다.** 이름이 완전히
정직해지지만 기존 코드를 옮기는 리팩터링이고, CLAUDE.md §2-3 *"망가지지 않은 것을
리팩터링하지 않는다"* 에 걸린다. 하려면 별도 티켓이 맞다.

### 2-4. `be/prisma/schema.prisma` — 칸 하나

```prisma
supportedTeam  String? @db.VarChar(20)
```

nullable · 기본값 없음이라 **기존 행은 자동으로 NULL** 이고 백필하지 않는다. FK 도 CHECK 도
없다 — `teams` 테이블을 만들지 않기로 한 2026-09-15 팀 회의 결과이고, 값 검증은 입구가 한다.

생성된 마이그레이션은 예상대로 한 줄이다.

```sql
ALTER TABLE "users" ADD COLUMN     "supportedTeam" VARCHAR(20);
```

### 2-5. `docs/adr/0013-team-name-notation.md` — 범위 추가분

원래 별도 티켓으로 빼려 했으나 **이 상수가 규칙의 실물이라** 같은 MR 에 두기로 했다
(2026-09-16). 결정은 *"기능(저장·조회·매칭·키)은 축약명, 표시는 정식명, 변환은
`@app/shared` 한 곳"* 이다.

기각한 대안 중 하나만 옮겨 적는다 — **이벤트 제목을 정식명으로 통일하는 안**은 제목이
`computeMetadataHash` 의 입력이고 그 해시가 온체인에 올라가기 때문에 막혔다. 이미 만들어진
이벤트의 제목은 바꿀 수 없어서, 형식을 바꾸면 통일이 아니라 **두 형식의 영구 공존**이 된다.

---

## §3 🔴 이 티켓은 "저장되지 않는다"를 실행으로 증명하지 못한다

티켓 완료 기준에 *"상수에 없는 코드는 저장되지 않는다"* 가 있다. **이 티켓 범위에서는
일어날 수 없는 일이다** — 칸을 만들 뿐 이 칸에 쓰는 엔드포인트가 하나도 없다.

소비자 없이 `isKboTeamCode()` 같은 검증 헬퍼를 미리 만드는 선택지가 있었는데 **하지
않았다.** CLAUDE.md §2-2 *"한 번 쓰는 코드에 추상화를 만들지 않는다 · 예상에 근거한 것은
넣지 않는다"* 에 정면으로 걸린다. [619](https://ssafy.atlassian.net/browse/S15P21A503-619)
가 `@IsIn(KBO_TEAMS.map((t) => t.code))` 한 줄로 끝낼 일이다.

**그래서 이 티켓이 내놓는 보증은 "타입이 오타를 막는다" 까지다.** 실행 경로의 강제는 619 가
한다. 티켓 설명도 그 문장으로 고쳐 두었다.

---

## §4 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① 스키마 반영 | `pnpm migrate` → `pnpm generate` | ✅ `20260916062307_user_supported_team` · 생성 SQL 이 `ADD COLUMN` 한 줄 |
| ② 기존 사용자 NULL | `SELECT count(*), count("supportedTeam") FROM users` | ✅ **6 users, 0 non-null** · 컬럼은 `character varying(20)` nullable |
| ③ 🔴 **변이 — 타입이 오타를 무나** | `const T: KboTeamCode = '한와'` | ✅ **`TS2322: Type '"한와"' is not assignable to type '"한화" \| "롯데" \| …'`** |
| ④ 🔴 **변이 — 폭 표가 무나** | `KBO_TEAMS` 에 21자 코드 추가 | ✅ **`users.supportedTeam — Expected: <= 20, Received: 21`** |
| ⑤ 원복 | ③④ 두 변이 | ✅ `git diff` 로 확인 — 두 파일 원래 내용 |
| ⑥ FE 값과 일치 | `teams.ts` 10줄 ↔ FE `KBO_TEAMS` | ✅ **완전 일치** (`code`=`value`, `name`=`label`) |
| ⑦ shared 자체 | `pnpm --filter @app/shared test` | ✅ **7 suites / 85 passed** (644 시점 6/81 → 새 스펙 1개 + 테스트 4개) |
| ⑧ 경계 | `pnpm depcruise` | ✅ **위반 0** (350 모듈 / 1,480 의존) |
| ⑨ 회귀 | `pnpm test` | ✅ 컨트랙트 **201 passing** · BE 단위 **67 suites / 1,372 passed** · e2e **887 passed** (5 suites · 44 tests skipped, 1 todo) · exit 0 |
| ⑩ ADR | 템플릿 6칸 · README 등재 · 링크 실재 | ✅ 참조 문서 3개 경로 확인 |
| ⑪ 린트·타입체크 | MR 직전 각 1회 | ✅ `pnpm lint` · `pnpm typecheck` 통과 (be · shared · fe · contracts) |

### 🔴 ③④ 가 이 티켓의 실질 검증이다

나머지는 *"안 깨졌다"* 이고, 이 둘만이 **새로 만든 그물이 실제로 문다**를 말한다. 상수를
추가하는 티켓에서 가장 흔한 실패는 *"추가는 했는데 아무것도 안 지킨다"* 이다.

④ 는 `-t "VarChar"` 로 범위를 좁혀 **폭 검사 줄이 실패하는 것**을 직접 확인했다 —
개수 검사(`10개다`)가 대신 실패한 것이 아니다.

⚠️ e2e 의 **5 suites / 44 tests 스킵은 이 티켓과 무관한 기존 상태**다
([463](https://ssafy.atlassian.net/browse/S15P21A503-463) 이 다루는 건이다). 건수가
변경 전후로 같은지만 확인했다.

---

## §5 `be/src` 를 한 줄도 안 고쳤다

칸을 추가했는데 서비스 코드가 그대로인 것이 이상해 보일 수 있어 적어 둔다.

| | |
|---|---|
| 읽는 곳 | 없다 — [620](https://ssafy.atlassian.net/browse/S15P21A503-620) · [622](https://ssafy.atlassian.net/browse/S15P21A503-622) 가 응답에 싣는다 |
| 쓰는 곳 | 없다 — [619](https://ssafy.atlassian.net/browse/S15P21A503-619) 가 가입에서, [665](https://ssafy.atlassian.net/browse/S15P21A503-665) 가 수정에서 |

Prisma Client 는 `pnpm generate` 로 새 칸을 알고 있으므로, 네 티켓은 이 브랜치가 머지되는
즉시 착수할 수 있다.

---

## §6 아직 안 끝난 것 · 남은 위험

### 🔴 완료 기준 중 채우지 못한 것 — 색

티켓 본문은 `코드 · 이름 · 대표색 · 보조색` 네 가지를 요구했는데 **색 둘을 비웠다**
(2026-09-16 결정).

- **보조색** — 저장소에 값 자체가 없다. FE `teamColor.ts` 에 대표색 10개만 있고, 그마저
  디자인 시스템이 *"구단 공식 hex 미대조"* 경고를 달아 두었다.
- **대표색** — 값은 있지만 **`@app/shared` 의 색을 읽는 코드가 오늘 하나도 없다.** FE 는
  자기 `TEAM_COLORS` 를 계속 쓴다.

색은 FE 가 `TEAM_COLORS` 를 이 상수로 교체하는 시점에 함께 올리는 것이 맞다. 티켓 설명도
그 결정으로 갱신했다.

⚠️ **618(구단 목록 API) 취소 근거가 일부만 실현되었다.** 618 은 *"구단 목록·색을
`@app/shared` 상수로 두기로 해서 FE 가 빌드 타임에 가져다 쓴다"* 를 이유로 닫혔는데, 이번에
올라간 것은 목록뿐이다.

### 남은 위험

- 🔴 **`kbo_games` 팀명은 보증된 형식이 아니다.** 스크래퍼 원본을 검사 없이 넣는다. KBO 가
  표기를 바꾸면 응원 구단 조인이 **오류도 로그도 없이 0건**이 된다. 통제할 수 없는 부분이라
  **감지만 한다** — [687](https://ssafy.atlassian.net/browse/S15P21A503-687) 이 수집 시점
  경고를 넣는다(이 티켓이 `blocks`).
- **FE 가 같은 값을 두 벌 들고 있다.** `fe/.../model/types.ts` 의 `KBO_TEAMS` 가 그대로
  남아 있다. 지금은 값이 같아 문제가 없고, 갈라지면 화면과 서버의 구단이 어긋난다.
  교체는 [684](https://ssafy.atlassian.net/browse/S15P21A503-684).
- **구단 색이 워커 생성 이벤트에 안 칠해진다.** 이 티켓이 만든 문제가 아니라 착수 중 발견한
  기존 결함이다(684 가 고친다). [491](https://ssafy.atlassian.net/browse/S15P21A503-491)
  생성 워커가 돌기 전에 처리해야 한다.
- **`docs/adr/README.md` 표에 0011 이 빠져 있다.** 파일은 있는데 목록에 없다. 내 변경이
  만든 것이 아니라 원래 누락이라 **보고만 하고 고치지 않았다.**
