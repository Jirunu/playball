# S15P21A503-665 결과 · 내 정보 수정 API 에 응원 구단 추가

| | |
|---|---|
| **티켓** | [S15P21A503-665](https://ssafy.atlassian.net/browse/S15P21A503-665) |
| **브랜치** | `feature/S15P21A503-665-profile-update-supported-team` |
| **계획서** | [`docs/plan/backend/S15P21A503-665-profile-update-supported-team.md`](../../plan/backend/S15P21A503-665-profile-update-supported-team.md) |
| **한 줄 결과** | DTO 한 칸으로 끝났다. **티켓이 요구한 "서비스에서도 갈라라" 는 불필요했고**(§2), 그 사실을 검사로 증명했다 |

---

## §0 이 문서에 계속 나오는 것

- **"안 보냄"** — 요청 바디에 `supportedTeam` **키가 없다.** 그 칸을 건드리지 않는다.
- **"지움"** — `supportedTeam: null` 을 **명시적으로** 보낸다. `NULL` 로 만든다.
- 이 둘을 가르는 것이 이 티켓의 전부다.

---

## §1 구조 — 네 티켓짜리 사슬의 마지막 칸

```
617  컬럼 + KBO_TEAMS 상수
620  GET/PATCH 응답에 싣기        (읽기)
619  POST /auth/sign-up 에서 받기  (가입 시 쓰기)
665  PATCH 로 바꾸고 지우기        (고치기)   ← 이 티켓
```

| 파일 | 변경 |
|---|---|
| `dto/update-my-profile.request.dto.ts` | `supportedTeam?: string \| null` + `@IsOptional()` `@IsIn` · 클래스 주석 "네 칸"→"다섯 칸" |
| `users.service.ts` | **코드 0줄.** JSDoc 두 곳만 (§2) |
| `test/profile-update.e2e-spec.ts` | `beforeEach` 리셋 · `readUser` select · 검사 5건 |

**마이그레이션 0건**, 응답 DTO 변경 0건(620 이 이미 넣었고 조회·수정이 같은
`toProfileResponse` 를 쓴다).

---

## §2 🔴 티켓이 요구한 서비스 변경은 필요 없었다

티켓 본문은 이렇게 적고 있었다.

> `@IsOptional()` 은 `undefined` 와 `null` 을 **둘 다** 통과시키므로 그대로 쓰면 둘이
> 구별되지 않는다 — **검증과 서비스 양쪽에서 갈라야 한다.**

앞 문장은 맞다. **뒷 문장이 틀렸다.** `updateMyProfile` 은 DTO 를 그대로 넘긴다.

```ts
// users.service.ts
data: request,   // ← DTO 를 Prisma 에 그대로
```

**Prisma 가 이미 가른다.** `undefined` 인 칸은 UPDATE 문에서 **생략**하고, `null` 은
**명시적으로 기록**한다. 619 가 `create` 에서 기댄 것과 같은 규칙이다.

빈 바디 방어에도 걸리지 않는다 — `{supportedTeam: null}` 은 `Object.values` 가 `[null]`
이라 *"전부 undefined"* 가 아니다.

### 추론으로 끝내지 않았다

계획 단계에서는 **코드를 읽은 추론**이었으므로, 그 추론이 틀렸다면 깨지도록 검사를 짰다
(§5 ①②③). 검사가 전부 통과했고 **서비스 코드는 한 줄도 바뀌지 않았다.** 티켓 본문에는
정정 메모를 남겼다.

### 그래서 "고치지 않는 것" 이 결정이었다

*"혹시 몰라서"* 서비스에 `if (request.supportedTeam === null)` 분기를 넣었다면, **일어날 수
없는 상황에 대한 예외 처리**가 되어 진짜 방어선이 어디인지 흐려졌을 것이다
(CLAUDE.md 2-2). 검사를 먼저 세워 불필요함을 확인한 뒤 넣지 않았다.

### 🔴 다만 주석은 고쳐야 했다

`users.service.ts` 의 JSDoc 이 **내 변경 때문에 거짓이 되었다.**

```
(전) DTO 의 네 칸이 전부 선택 … 빠진 칸을 `null` 로 지우지 않는다 — 넷 다 `NOT NULL` 이다.
(후) DTO 의 다섯 칸 … 🔴 `supportedTeam` 만 예외다. 그 칸은 nullable 이라 `null` 을 보내면
     지운다 — 가르는 것은 Prisma 다. 나머지 넷은 `NOT NULL` 이라 `null` 이 애초에 유효한
     입력이 아니다.
```

이 티켓이 만든 예외를 그대로 두면, 다음 사람이 *"이 API 는 칸을 지우지 않는다"* 로 읽는다.
`P2002` 를 닉네임 중복으로 단정하는 주석의 "네 칸" 도 다섯으로 고쳤다 — **판단 자체는
그대로다.** `supportedTeam` 은 UNIQUE 가 아니다.

---

## §3 DTO — `@IsOptional()` 의 부작용이 여기서는 기능이다

```ts
@IsOptional()
@IsIn(KBO_TEAM_CODES, { message: 'supportedTeam must be one of KBO team codes' })
supportedTeam?: string | null;
```

| 보낸 것 | 결과 | 왜 |
|---|---|---|
| 키 없음 | 그대로 둔다 | `undefined` → Prisma 가 생략 |
| `'한화'` | 바뀐다 | `@IsIn` 통과 |
| `null` | **지운다** | `@IsOptional()` 이 통과시키고 Prisma 가 기록 |
| `''` | **400** | 목록에 없어 `@IsIn` 에 걸린다 |
| `'엘지'` | **400** | 같음 |

다른 네 칸에서는 `@IsOptional()` 이 `null` 을 통과시키는 것이 무해한 부작용이지만
(넷 다 `NOT NULL` 이라 그 뒤 Prisma 가 거절한다), **이 칸에서는 그것이 기능**이다.

⚠️ **빈 문자열을 `null` 과 같게 두지 않았다.** 둘이 같아지면 화면이 빈 폼을 그대로
제출했을 때 **구단이 조용히 지워진다.** 지움은 명시적 `null` 로만 가능해야 한다.

`@IsIn` 이 필요한 이유는 619 와 같다 — DB 에 FK 도 CHECK 도 없어 **입구가 유일한
방어선**이고, 수정 경로에도 같은 문이 서야 한다.

---

## §4 🔴 ③이 이 티켓의 진짜 감시다

②(`null` 로 지워진다)만 보고 넘어가면 **보내지 않은 칸까지 함께 지우는 구현**도 그 검사를
통과한다. 사고는 이렇게 생긴다 — *전화번호만 바꿨는데 구단이 사라진다.*

```ts
it('구단을 안 보내면 그대로 둔다 — 다른 칸만 바꿔도 사라지지 않는다', async () => {
  await patchMe({ supportedTeam: 'KIA' }, tokenA).expect(200);   // ← 값이 있는 상태를 만든다
  const response = await patchMe({ phone: '010-9999-9999' }, tokenA).expect(200);

  expect(asProfile(response).data).toMatchObject({
    phone: '010-9999-9999',
    supportedTeam: 'KIA',      // ← 살아 있어야 한다
  });
});
```

전제(`'KIA'`)를 **검사 안에서 직접 만든다.** 앞 검사가 남긴 값에 기대면 순서가 바뀔 때
조용히 무의미해진다.

---

## §5 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① 🔴 **바꿀 수 있다** | `'한화'` → 응답·DB 모두 반영 | ✅ |
| ② 🔴 **`null` 로 지워진다** | 값이 있는 상태에서 `null` → DB `NULL` | ✅ |
| ③ 🔴 **안 보내면 그대로** | 값이 있는 상태에서 `phone` 만 변경 | ✅ 구단 유지 |
| ④ 🔴 **없는 코드는 400** | `'엘지'` → 400 · **구단 안 바뀜** | ✅ |
| ⑤ **빈 문자열은 400** | `''` → 400 · **구단 안 바뀜** | ✅ |
| ⑥ 🔴 **변이** | `@IsIn` 제거 | ✅ ④⑤가 깨졌다 |
| ⑦ 회귀 (단위) | `pnpm --filter be test` | ✅ **69 suites / 1,437 passed** |
| ⑧ 회귀 (e2e) | `pnpm --filter be test:e2e` | ✅ **46 suites / 926 passed** — 실패 0 |
| ⑨ 경계 | `pnpm depcruise` | ✅ 위반 0 (356 modules) |
| ⑩ 린트·타입체크 | MR 직전 1회 · BE·FE | ✅ 0건 (아래) |

### 검사를 처음 돌렸을 때 5건이 전부 깨졌다 — 스펙의 기존 장치가 잡았다

`readUser` 헬퍼의 `select` 에 `supportedTeam` 이 없어서 DB 단언이 전부 실패했다.
**API 응답 단언은 통과한 상태였다.** 이 스펙이 *"응답만 맞고 저장이 안 되는 경우를
배제한다"* 며 두 겹으로 확인하도록 만들어 둔 장치가 그대로 작동한 것이다.

### ⚠️ 변이 하나는 **물지 않았다** — 계획서의 주장이 과했다

계획서 §3③ 은 `beforeEach` 의 `supportedTeam: null` 리셋을 *"테스트 격리 필수"* 라고 적었다.
**빼고 돌려 봤더니 21건 전부 통과했다.** §4 대로 각 검사가 자기 전제를 직접 만들기 때문에
리셋에 기대지 않는다.

**그래도 남겼다.** 기존 `beforeEach` 가 쓰기 가능한 네 칸을 전부 되돌리고 있고, 그 주석이
*"앞 검사가 남긴 값이 뒤 검사의 전제를 깨뜨린다"* 를 이유로 든다 — 다섯 번째 칸만 빼면
그 규칙이 반쪽이 된다. **다만 지금 무언가를 막고 있지는 않다.**

### 린트에서 포맷 9건이 났다

내가 넣은 줄바꿈이 prettier 규칙과 달랐다. `eslint --fix` 를 **내가 건드린 스펙 파일에만**
걸어 고쳤고, 고친 뒤 21건이 그대로 통과하는 것을 확인했다. 최종 diff 는 **순수 추가
91줄, 삭제 0줄**이다.

---

## §6 아직 안 한 것 / 남은 위험

- **FE 를 건드리지 않았다.** 마이페이지에서 구단을 고치는 화면은 별도 FE 티켓이다.
  BE 계약은 준비됐다 — 바꾸기는 코드, 지우기는 `null`.
- ⚠️ **`KBO_TEAM_CODES` 상수가 가입 DTO 와 두 벌이다.** 공용 자리로 올리지 않았다 —
  `depcruise` 가 `modules/` 간 import 를 막고, 양쪽이 두 줄씩이라 공용 모듈 비용이 더 크다.
  **구단 목록 자체는 `@app/shared` 한 곳이라 값이 갈라질 일은 없다.** 갈라질 수 있는 것은
  *"코드만 쓰고 이름은 안 쓴다"* 같은 규칙뿐이고, 그건 주석으로 서로를 가리키게 했다.
- ⚠️ **`@IsIn` 이 지워지면 조용히 뚫린다.** DB 가 막아 주지 않으므로 ④⑤ 두 검사가 유일한
  감시다. 가입(619)과 수정(665) **양쪽 모두** 같은 사정이다.
- **단위 스펙이 없다.** `updateMyProfile` 은 원래 단위 커버리지가 없고
  (`users.service.spec.ts` 에 `updateMyProfile` 언급 0회), 이 티켓의 핵심인 `undefined`/`null`
  구분은 **Prisma 의 동작**이라 목으로는 증명되지 않는다. 완료 기준이 e2e 파일을 지목한
  이유도 같다고 본다.
- 기존 회원 백필은 여전히 하지 않는다(`schema.prisma` 의 결정). 이제 **본인이 직접 고를 수
  있는 경로가 생겼다** — 그것이 이 티켓의 값이다.
