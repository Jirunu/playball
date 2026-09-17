# S15P21A503-665 계획 · 내 정보 수정 API 에 응원 구단 추가

| | |
|---|---|
| **티켓** | [S15P21A503-665](https://ssafy.atlassian.net/browse/S15P21A503-665) |
| **제목** | [BE] 내 정보 수정 API 에 응원 구단 추가 |
| **브랜치** | `feature/S15P21A503-665-profile-update-supported-team` (base `develop` = `92515e26`) |
| **담당 · SP · 우선순위** | 이예준 · 2 · Medium |
| **완료 기준** | 구단을 바꿀 수 있고, `null` 로 지워지며, 상수에 없는 값은 400 으로 막힌다. 그 셋이 `be/test/profile-update.e2e-spec.ts` 에 검사로 남는다 |

---

## §1 왜 이 작업이 필요한가

617(컬럼) → 620(읽기) → 619(가입 시 쓰기) 로 이어진 마지막 조각이다. 지금은 **가입할 때
한 번 고르면 끝**이고 바꾸거나 지울 방법이 없다. 619 이전 가입자는 전부 `NULL` 인데
백필하지 않기로 했으므로(`schema.prisma` 결정), **기존 회원이 구단을 고를 유일한 경로**가
이 티켓이다.

---

## §2 🔴 티켓 본문 두 가지를 정정해야 한다

계획서를 쓰며 코드를 확인한 결과, 티켓 설명과 실제가 다르다. CLAUDE.md 6번(*"문서와 실제
설정이 다르면 코드와 설정을 먼저 믿고, 차이를 보고한다"*)에 따라 적어 둔다.

### ① 칸 이름이 `favoriteTeam` 이 아니라 `supportedTeam` 이다

티켓은 *"`favoriteTeam` 칸을 더해"* 라고 하는데 실제 컬럼과 공용 타입은 **`supportedTeam`**
이다(`schema.prisma`, `packages/shared/src/teams.ts`). 620·619 도 그 이름으로 나갔다.
**티켓 설명을 고치겠다.**

### ② 🔴 "서비스에서도 갈라야 한다" 는 **아마 틀렸다** — Prisma 가 이미 가른다

티켓은 이렇게 적었다.

> `@IsOptional()` 은 `undefined` 와 `null` 을 **둘 다** 통과시키므로 그대로 쓰면 둘이
> 구별되지 않는다 — **검증과 서비스 양쪽에서 갈라야 한다.**

앞 문장은 맞다. **뒷 문장이 의심스럽다.** 서비스는 DTO 를 Prisma 에 **그대로 넘긴다.**

```ts
// users.service.ts:145
const user = await this.prisma.user.update({
  where: { id: BigInt(userId) },
  data: request,            // ← DTO 를 그대로
  select: PROFILE_SELECT,
});
```

Prisma 는 `undefined` 인 칸을 **UPDATE 문에서 생략**하고 `null` 은 **명시적으로 NULL 을
쓴다.** 즉 *"안 보냄"* 과 *"지움"* 은 **이미 갈려 있다.** 619 가 `create` 에서 기댄 것과
같은 규칙이다.

빈 바디 방어도 걸리지 않는다.

```ts
// {supportedTeam: null} → Object.values = [null] → every(=== undefined) 가 false → 통과
if (Object.values(request).every((value) => value === undefined)) throw …
```

**그래서 서비스 변경 없이 될 것으로 본다.** 다만 이것은 코드를 읽은 추론이므로
**§4①②를 그 추론을 깨뜨리도록 설계**했다 — 틀렸으면 거기서 드러난다. 추론이 맞다면
*"서비스도 고쳐야 한다"* 는 티켓 문장은 결과 문서에서 정정한다.

---

## §3 무엇을 할 것인가 — 파일 단위

### ① `be/src/modules/users/dto/update-my-profile.request.dto.ts`

`@app/shared` 에서 `KBO_TEAMS` 를 import 하고, 상단에 코드 목록 상수를 정의하여 데코레이터에서 쓴다 (619 와 같은 방식).

```ts
import { KBO_TEAMS } from '@app/shared';

const KBO_TEAM_CODES = KBO_TEAMS.map((team) => team.code);
```

필드 정의:

```ts
@ApiPropertyOptional({
  description:
    '응원 구단 코드. 보내지 않으면 그대로 두고, `null` 을 보내면 **지운다**',
  enum: KBO_TEAM_CODES,
  nullable: true,
  example: 'LG',
})
@IsOptional()
@IsIn(KBO_TEAM_CODES)
supportedTeam?: string | null;
```

- `@IsOptional()` 이 `null` 을 통과시키는 것이 **여기서는 기능**이다 — `null` 이 유효한 입력이다.
- `@IsIn` 은 619 와 같은 이유로 필요하다. DB 에 FK 도 CHECK 도 없어서 **입구가 유일한
  방어선**이고, 수정 경로에도 같은 문이 서야 한다.
- 빈 문자열은 목록에 없어 400 이다 — `null`(지움)과 `''` 는 다르다.

⚠️ **같은 파일의 클래스 주석 두 곳이 내 변경 때문에 틀려진다. 함께 고친다.**

| 지금 | 왜 틀려지나 |
|---|---|
| *"네 칸뿐이다 — 나머지는 받지 않는 것이 방어다"* | 다섯 칸이 된다 |
| *"이 메서드가 건드리는 **네 칸** 중 UNIQUE 는 `nickname` 하나뿐이다"* | 다섯 칸이 된다. **판단 자체는 유지된다** — `supportedTeam` 은 UNIQUE 가 아니라 `P2002` 를 닉네임으로 단정하는 근거가 그대로다 |

### ② `be/src/modules/users/users.service.ts`

**변경 없음(예상).** §2② 가 맞으면 손댈 곳이 없다. 틀리면 여기서 갈라야 하고, 그때는
계획서를 고치고 알린다.

### ③ `be/test/profile-update.e2e-spec.ts`

완료 기준이 이 파일을 직접 지목한다. 검사 5건 (§4)을 추가하고, **테스트 격리를 위해 `beforeEach` 를 보강**한다.

🔴 **`beforeEach` 리셋에 `supportedTeam` 추가 (테스트 격리 필수)**:
`profile-update.e2e-spec.ts:129-138` 의 `beforeEach` 는 매 검사 전 A 를 원래 값으로 되돌린다.
여기에 `supportedTeam: null` 을 넣지 않으면, 앞선 테스트가 바꾼 구단(`'한화'`)이 뒤의 테스트로 새어 나가
*"보내지 않은 필드는 그대로 둔다"* 검사나 *"빈 바디는 400 이다"* 검사가 오염된다.
반드시 `data` 리셋에 `supportedTeam: null` 을 추가한다.

---

## §4 검증 — 단계 → 확인 방법

| # | 단계 | 확인 방법 |
|---|---|---|
| ① 🔴 | **바꿀 수 있다** | `PATCH {supportedTeam:'한화'}` → 응답·DB 모두 `'한화'` |
| ② 🔴 | **`null` 로 지워진다** | 구단이 있는 상태에서 `PATCH {supportedTeam:null}` → DB 가 `NULL` |
| ③ 🔴 | **안 보내면 그대로 둔다** | 구단이 있는 상태에서 `PATCH {phone:…}` → 구단이 **안 바뀐다** |
| ④ 🔴 | **상수에 없는 값은 400** | `'엘지'` → 400 · **구단이 바뀌지 않았는지까지** |
| ⑤ | **빈 문자열은 400** | `''` → 400 (지움은 `null` 로만) |
| ⑥ | 변이 | `@IsIn` 제거 → ④⑤가 깨진다 |
| ⑦ | 회귀 | 단위 전체 · e2e 전체 · `depcruise` |
| ⑧ | 린트·타입체크 | MR 직전 각 1회 |

### 🔴 ②와 ③이 이 티켓의 전부다

둘은 **같은 칸에 대한 서로 다른 뜻**이고, 하나만 맞고 하나가 틀리는 실패가 실제로 가능하다.

| 보낸 것 | 뜻 | 틀리면 |
|---|---|---|
| 키 생략 | 건드리지 않음 | **엉뚱한 칸이 지워진다** — 전화번호만 바꿨는데 구단이 사라진다 |
| `null` | 지움 | 지우기가 동작하지 않는다 |

③이 없으면 ②만 보고 *"null 처리 됐다"* 고 착각할 수 있다. **③이 진짜 감시**다.

### ⑤를 별도로 두는 이유

`''` 와 `null` 이 같은 뜻이 되면 프론트가 빈 폼을 그대로 제출했을 때 **의도치 않게 구단이
지워진다.** 지움은 명시적 `null` 로만 가능해야 한다.

### ⚠️ 스로틀 예산

이 스펙은 기존 계정만 쓰고 가입을 늘리지 않는다. `patchMe` 는 스로틀 대상이 아니다
(`@Throttle` 은 `sign-up`·`log-in` 뿐). **예산 문제 없음.**

---

## §5 하지 않을 것

- **`PROFILE_SELECT`·`toProfileResponse` 를 건드리지 않는다.** 620 이 이미 넣었고 조회와
  수정이 같은 함수를 쓴다 — PATCH 응답은 **이미** `supportedTeam` 을 싣는다.
- **마이그레이션 없음.**
- **FE 를 건드리지 않는다.** 마이페이지에서 구단을 고치는 화면은 별도 FE 티켓이다.
- **`users.service.ts` 를 선제적으로 고치지 않는다.** §2② 의 추론이 검사로 깨지기 전에는
  손대지 않는다 — *"혹시 몰라서"* 넣는 분기가 정확히 CLAUDE.md 2-2 가 금지하는 것이다.
- **가입(619) 쪽 DTO 를 건드리지 않는다.** 두 DTO 가 같은 `@IsIn` 목록을 쓰지만 **상수를
  공용으로 올리지 않는다** — `modules/` 간 import 를 `depcruise` 가 막고, 지금은 양쪽
  2줄씩이라 공용 자리를 만드는 비용이 더 크다. **보고만 한다.**

---

## §6 열린 질문

없다. `null` 의 뜻(지움)을 티켓이 명시했고, 나머지는 619 가 세운 규칙을 그대로 쓴다.

다만 **§2 의 정정 두 건에 동의가 필요하다** — 특히 ②(서비스 변경 불필요). 반대 근거가
있으면 알려 달라. 없다면 계획대로 **검사로 증명하고** 결과 문서에 정정을 남긴다.

---

## §7 커밋 계획

`codex-work-rule` 에 따라 결과 문서 작성 후 아래 계획으로 커밋한다.

```text
feat: [S15P21A503-665] 내 정보 수정 API 에 응원 구단(supportedTeam) 필드 추가

- UpdateMyProfileRequestDto 에 supportedTeam 추가 (nullable: true, @IsIn)
- profile-update.e2e-spec.ts beforeEach 에 supportedTeam 리셋 추가
- profile-update.e2e-spec.ts 에 구단 수정, null 삭제, 미전송 유지, 400 검증 추가
```

**커밋 대상 파일 목록:**
- `be/src/modules/users/dto/update-my-profile.request.dto.ts`
- `be/test/profile-update.e2e-spec.ts`
- `docs/plan/backend/S15P21A503-665-profile-update-supported-team.md`

