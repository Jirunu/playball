# S15P21A503-644 · `users.role` 값을 공유 상수로 묶기

| | |
|---|---|
| **티켓** | [S15P21A503-644](https://ssafy.atlassian.net/browse/S15P21A503-644) |
| **브랜치** | `chore/S15P21A503-644-user-roles-constant` (base `develop`) |
| **담당** | 이예준 · SP 1 · Low · `BE` · 에픽 [440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| **완료 기준** | `statuses.ts` 에 `USER_ROLES` 를 추가하고 네 곳이 참조한다. 머리말의 *"ERD 가 VarChar 로 저장하는 값"* 규정에 `users.role` 이 부합함을 확인한다. 값이 바뀌지 않았음을 기존 테스트가 보장한다 |
| **출처** | 감사 CMN-12 |

---

## 1. 무엇이 문제인가

`packages/shared/src/statuses.ts` 에 `USER_ROLES` 가 없어 `users.role` 값이 **네 곳**에
흩어져 있다. 감사는 3곳으로 셌는데 그 뒤 하나 늘었다.

| 위치 | 모양 |
|---|---|
| `common/auth/admin.guard.ts:14` | `const ADMIN_ROLE = 'ADMIN'` |
| `modules/kbo-games/event-creation.worker.ts:45` | `const ADMIN_ROLE = 'ADMIN'` ← **감사 이후 추가** |
| `modules/auth/dto/auth-user.dto.ts:32` | `enum: ['USER','ADMIN']` |
| `modules/users/dto/my-profile.response.dto.ts:33` | `enum: ['USER','ADMIN']` |

🔴 **하나가 늘었다는 사실 자체가 근거다.** 막는 것이 없으니 앞으로도 는다.

DTO 의 Swagger `enum` 은 예외 없이 `@app/shared` 상수를 쓰는데(감사 전수: 24개 중 22개)
역할만 배열 리터럴이다. 그리고 **인가 판정이 쓰는 문자열은 그 배열과 아무 연결이 없다.**

### 위험의 크기를 정확히 적는다

오타가 나도 가드는 **fail-closed** 다 — 아무도 통과 못 하고 403 이 나간다. 사고로 번지지
않는다. 위험은 안전성이 아니라 **진단 난이도**다: *"왜 관리자인데 403 이지"* 를 코드에서
되짚을 단서가 없다. 그래서 Low 다.

---

## 2. 무엇을 할 것인가

### 2-1. `packages/shared/src/statuses.ts` 에 추가

```ts
export const USER_ROLES = ['USER', 'ADMIN'] as const;
export type UserRole = (typeof USER_ROLES)[number];
```

파일 머리말이 정한 자격 — *"ERD v4.3 은 이 값들을 `String @db.VarChar` 로 저장하고 Prisma
enum 도 CHECK 제약도 걸지 않는다. 즉 `'CONFIRMD'` 같은 오타를 막는 곳은 이 파일뿐이다"* —
에 `users.role` 이 정확히 부합한다. **확인했다**:

```prisma
// schema.prisma:74
role String @default("USER") @db.VarChar(20)
```

`VarChar(20)` · Prisma enum 아님 · CHECK 없음 — 세 조건 그대로다.

### 2-1-b. 🔴 `statuses.spec.ts` 의 폭 검사표에 줄을 더한다 (보강)

그 스펙은 컬럼 폭을 **명시적인 표**로 검사한다.

```ts
it.each<[string, readonly string[], number]>([
  ['betting_events.status', BETTING_EVENT_STATUSES, 20],
  …
])
```

**여기에 `['users.role', USER_ROLES, 20]` 을 더하지 않으면** 새 상수만 그물 밖에 남는다 —
이 파일의 존재 이유가 *"DB 가 못 지켜주는 것을 지킨다"* 인데, 정작 새로 추가한 값이 그
보호를 못 받는다.

⚠️ 그 `describe` 제목은 *"상태값이 …"* 다. 역할은 상태가 아니지만 **막으려는 것이 같다**
(VarChar 폭 초과).

**제목은 바꾸지 않는다 (착수 전 확인으로 결정).** 그 표에 `point_transactions.direction`
이 **이미 들어 있고 그것도 상태가 아니다** — 표의 주어는 *"상태"* 가 아니라 *"폭을 검사할
VarChar 컬럼"* 이라는 선례가 이미 있다. 제목을 넓히면 다른 스펙과의 대조만 흐려진다.

### 2-2. 네 곳이 참조

```ts
// admin.guard.ts · event-creation.worker.ts
const ADMIN_ROLE: UserRole = 'ADMIN';

// 두 DTO
enum: USER_ROLES,
```

### 🔴 2-2-b. 인가 가드에 `USER_ROLES[1]` 을 쓰면 안 된다 (착수 전 정정)

원안은 `const ADMIN_ROLE = USER_ROLES[1]` 이었다. **틀렸다. 그대로 하면 권한 상승 경로를
하나 만든다.**

누군가 `USER_ROLES` 를 `['ADMIN', 'USER']` 로 재정렬하면 — 배열의 뜻은 안 바뀌고 두 DTO 의
Swagger `enum` 도 같은 집합이라 아무도 이상하게 여기지 않는다 — **`USER_ROLES[1]` 이 조용히
`'USER'` 가 되고, `admin.guard.ts` 가 모든 일반 사용자를 관리자로 통과시킨다.** 타입도
통과한다(둘 다 `UserRole`). 테스트도 통과할 수 있다.

§1 에서 *"오타가 나도 fail-closed 라 사고로 안 번진다"* 고 적은 근거가 **이 형태에서는
뒤집힌다.** 재정렬은 fail-**open** 이다.

`const ADMIN_ROLE: UserRole = 'ADMIN'` 은 그 경로가 없다 — 재정렬에 영향받지 않고, 오타는
타입이 막는다(`'ADMN'` 은 `UserRole` 이 아니다). **그리고 이것이 이미 집 관용구다** —
`event-creation.worker.ts:37` 이 바로 위에서 `const SCHEDULED: KboGameStatus = 'SCHEDULED'`
로 쓰고 있다.

⚠️ 완료 기준의 *"네 곳이 참조한다"* 는 이 형태에서 **값 참조 둘(DTO) + 타입 참조 둘(가드)**
로 갈린다. 네 곳 전부가 `USER_ROLES` 한 선언에 묶이는 것은 같고, 어디서 오타가 나도
컴파일이 막는다 — 기준의 취지를 채운다. 결과 문서에 적는다.

---

## 3. 🔴 FE 도 이 패키지를 본다 — 그리고 **이미 같은 상수를 따로 들고 있다**

### 착수 전 전수 검색에서 나온 것

```ts
// fe/src/features/auth/model/types.ts:6
export const USER_ROLES = ['USER', 'ADMIN'] as const
export type UserRole = (typeof USER_ROLES)[number]
```

**이름도 값도 똑같다.** 그리고 그 파일 머리말이 이렇게 적어 뒀다.

> `@app/shared` 가 생겼지만 인증 DTO 는 거기 없다 — … 이 파일은 프론트가 계속 들고 간다.
> **백엔드가 인증 DTO 를 공유 패키지로 올리면 그때 교체한다.**

FE 쪽이 *"백엔드가 올리면 갈아탄다"* 를 문서로 남겨 둔 것이다. §2-1 의 자리 판단에 대한
**FE 쪽 명시적 근거**이고, 이 티켓이 그 조건을 채운다.

⚠️ **`fe/` 는 이 티켓에서 건드리지 않는다.** CLAUDE.md §3 *"다른 파트의 영역을 요청 없이
건드리지 않는다"*. 교체는 FE 담당자의 별도 티켓이다 — 사용자에게 보고한다.


`packages/shared` 는 **FE 와 공유하는 자리**다. `USER_ROLES` 는 화면이 관리자 메뉴를
그릴 때 쓸 수 있는 값이라 여기가 맞다 — 642 의 운영자 표식(FE 가 절대 안 보는 값)이
`be/src/common/` 으로 가는 것과 **반대 판단**이고, 두 티켓이 그 경계를 각각 보여 준다.

추가만 하므로 FE 가 깨지지 않는다. 다만 `pnpm --filter @app/shared build` 를 거쳐야
`be` 가 새 export 를 본다(470 에서 이것을 못 보고 한 번 헛돌았다).

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| ① 값 불변 | `pnpm --filter be test` · `test:e2e` — **건수 불변** |
| ② 남은 리터럴 0 | `'ADMIN'` 재-grep 이 네 곳에서 사라졌는지 (스펙·생성물 제외) |
| ③ 🔴 가드가 여전히 막는가 | `admin.guard.spec.ts` · `self-only.guard.spec.ts` 통과 — **인가가 느슨해지는 것이 이 변경의 유일한 위험**이다 |
| ④ Swagger 출력 | 두 DTO 의 `enum` 이 이전과 같은 배열을 낸다 |
| ⑤ shared 자체 | `pnpm --filter @app/shared test` · `statuses.spec.ts` |
| ⑥ FE 영향 | `pnpm typecheck` 가 `fe` 까지 돈다 — 추가만 했으므로 통과해야 한다 |
| ⑦ 린트·타입체크·경계 | MR 직전 1회 + `depcruise` |

**③이 핵심이다.** 나머지는 *"안 깨졌다"* 이고, 이것만이 *"인가가 그대로다"* 를 말한다.

---

## 5. 하지 않을 것

- **`users.role` 을 Prisma enum 이나 CHECK 제약으로 바꾸기** — 마이그레이션이고, 머리말이
  *"VarChar 로 저장한다"* 를 전제로 이 파일의 존재 이유를 설명한다. 바꾸려면 별도 결정
- **역할 추가** — `USER`·`ADMIN` 둘 그대로다
- **가드 로직 변경** — 참조만 바꾼다
