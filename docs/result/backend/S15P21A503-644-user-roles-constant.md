# S15P21A503-644 결과 · `users.role` 값을 공유 상수로 묶기

| | |
|---|---|
| **티켓** | [S15P21A503-644](https://ssafy.atlassian.net/browse/S15P21A503-644) |
| **브랜치** | `chore/S15P21A503-644-user-roles-constant` |
| **계획서** | [`docs/plan/backend/S15P21A503-644-user-roles-constant.md`](../../plan/backend/S15P21A503-644-user-roles-constant.md) |
| **한 줄 결과** | `USER_ROLES` 가 `@app/shared` 에 생겼고 BE 네 곳이 묶였다. **계획서의 구현안을 하나 뒤집었다 — 그대로 했으면 권한 상승 경로를 만들 뻔했다** |

---

## §0 이 문서에 계속 나오는 것

- **`users.role`** — 사용자 역할. `'USER'` 또는 `'ADMIN'` 두 값뿐이고, DB 에는
  `VarChar(20)` **평문 문자열**로 들어간다. Prisma enum 도 CHECK 제약도 없다.
- **`@app/shared`** — FE·BE·컨트랙트가 함께 쓰는 패키지. **DB 가 못 막는 오타를 막는
  유일한 곳**이다.
- **`AdminGuard`** — 관리자 전용 엔드포인트 앞에 서는 인가 가드. `request.user.role` 이
  `'ADMIN'` 이 아니면 403 을 던진다.

---

## §1 구조 — 무엇이 어디에 생겼나

```
packages/shared/src/
├── statuses.ts        + USER_ROLES · UserRole          ← 새 선언 (유일한 원본)
├── index.ts           + 둘을 공개 표면에 노출
└── statuses.spec.ts   + 폭 검사표에 users.role 한 줄

be/src/
├── common/auth/admin.guard.ts                     const ADMIN_ROLE: UserRole = 'ADMIN'
├── modules/kbo-games/event-creation.worker.ts     〃
├── modules/auth/dto/auth-user.dto.ts              enum: USER_ROLES
└── modules/users/dto/my-profile.response.dto.ts   enum: USER_ROLES
```

**`fe/` 는 한 줄도 건드리지 않았다** — §4 에 이유와 후속이 있다.

---

## §2 🔴 계획서의 구현안을 뒤집었다

계획서 원안은 이랬다.

```ts
const ADMIN_ROLE = USER_ROLES[1];   // 'ADMIN'
```

**그대로 했으면 권한 상승 경로를 하나 만드는 것이었다.**

### 무슨 일이 벌어지는가

누군가 `USER_ROLES` 를 `['ADMIN', 'USER']` 로 재정렬한다고 하자. 배열의 **뜻은 안 바뀐다**
— 같은 두 값이고, 두 DTO 의 Swagger `enum` 도 같은 집합이라 문서도 안 변한다. 리뷰에서
이상하게 볼 사람이 없다.

그런데 그 순간 `USER_ROLES[1]` 이 `'USER'` 가 되고, **`AdminGuard` 가 모든 일반 사용자를
관리자로 통과시킨다.**

| 무엇이 막아 주나 | |
|---|---|
| 타입 | ❌ 둘 다 `UserRole` 이라 통과 |
| 린트 | ❌ 볼 수 없다 |
| 기존 가드 스펙 | ❌ 목(mock) 사용자의 role 을 상수로 만들면 같이 뒤집힌다 |

계획서 §1 은 *"오타가 나도 fail-closed 라 사고로 안 번진다. 그래서 Low 다"* 라고 적었다.
그 판단은 **리터럴을 쓸 때의 이야기**다. **인덱스 형태에서는 뒤집혀 fail-open 이 된다.**
위험을 줄이려던 변경이 위험을 만드는 모양이었다.

### 대신 쓴 것

```ts
import type { UserRole } from '@app/shared';

const ADMIN_ROLE: UserRole = 'ADMIN';
```

재정렬에 영향받지 않고, 오타는 컴파일이 막는다. **그리고 이미 집 관용구다** —
`event-creation.worker.ts:37` 이 바로 위 세 줄에서 `const SCHEDULED: KboGameStatus =
'SCHEDULED'` 로 똑같이 쓰고 있었다.

### 완료 기준을 어떻게 채우는가

기준은 *"네 곳이 참조한다"* 이고, 이 형태에서는 **값 참조 둘(DTO) + 타입 참조 둘(가드)**
로 갈린다. 네 곳이 `USER_ROLES` 한 선언에 묶이는 것은 같고, **어디서 오타가 나도 컴파일이
막는다** — 기준의 취지인 *"흩어진 값을 한 원본에 묶는다"* 를 채운다. 값 참조 형태를 고집하면
위 위험을 다시 들인다.

---

## §3 폭 검사표 — 새 값이 그물 안에 들어가야 한다

`statuses.spec.ts` 는 컬럼 폭을 **명시적인 표**로 지킨다. 새 상수만 표 밖에 두면, 이 파일의
존재 이유(*"DB 가 못 지켜주는 것을 지킨다"*)에서 새 값만 빠진다.

```ts
['users.role', USER_ROLES, 20],
```

`schema.prisma:74` 가 근거다 — `role String @default("USER") @db.VarChar(20)`.

### 열린 질문에 답한다 — `describe` 제목은 안 바꿨다

계획서는 *"제목이 「상태값이 …」 인데 역할은 상태가 아니다"* 를 열어 뒀다. **바꾸지
않는다.** 그 표에 `point_transactions.direction` 이 **이미 들어 있고 그것도 상태가
아니다.** 표의 주어는 *"상태"* 가 아니라 *"폭을 검사할 VarChar 컬럼"* 이라는 선례가 이미
있다. 제목을 넓히면 다른 스펙과의 대조만 흐려진다. 대신 표 안에 한 줄 주석으로 적었다.

---

## §4 🔴 FE 가 이미 같은 상수를 들고 있다

착수 전 전수 검색에서 나왔다. **계획서를 쓸 때 몰랐던 것이다.**

```ts
// fe/src/features/auth/model/types.ts:6
export const USER_ROLES = ['USER', 'ADMIN'] as const
export type UserRole = (typeof USER_ROLES)[number]
```

**이름도 값도 똑같다.** 그리고 그 파일 머리말이 이렇게 적어 뒀다.

> `@app/shared` 가 생겼지만 인증 DTO 는 거기 없다 — … 이 파일은 프론트가 계속 들고 간다.
> **백엔드가 인증 DTO 를 공유 패키지로 올리면 그때 교체한다.**

FE 쪽이 *"백엔드가 올리면 갈아탄다"* 를 미리 문서로 남겨 둔 것이다. **이 티켓이 그 조건을
채웠다** — `packages/shared` 가 맞는 자리라는 판단의 가장 강한 근거이기도 하다.

### 그래서 지금은 값이 두 벌이다

| | |
|---|---|
| `packages/shared/src/statuses.ts` | 새 원본 — BE 네 곳이 본다 |
| `fe/src/features/auth/model/types.ts:6` | FE 세 곳이 본다 (`authApi.ts` · `index.ts` 재수출) |

⚠️ **`fe/` 를 건드리지 않았다.** CLAUDE.md §3 *"다른 파트의 영역을 요청 없이 건드리지
않는다"* 이고 이 티켓 레이블은 `BE` 다. 교체는 **FE 담당자의 별도 티켓**이다 — 사용자에게
보고했다. 지금은 값이 같아 동작 문제는 없고, **갈라지면 로그인 응답의 role 과 화면 판정이
어긋난다.**

---

## §5 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① 🔴 **변이 — 오타를 타입이 막는가** | `ADMIN_ROLE` 을 `'ADMN'` 으로 | ✅ **`TS2820: Type '"ADMN"' is not assignable to type '"USER" \| "ADMIN"'`** |
| ② 🔴 **변이 — 새 표 줄이 무는가** | `USER_ROLES` 에 22자 역할 추가 | ✅ **`users.role — Expected: <= 20, Received: 22`** |
| ③ 원복 | 두 변이 모두 | ✅ 파일 3개 원래 값 확인 · dist 재빌드 |
| ④ 🔴 **인가가 그대로인가** | `src/common/auth` 스펙 | ✅ **19 passed** |
| ⑤ shared 자체 | `pnpm --filter @app/shared test` | ✅ **6 suites / 81 passed** (표 줄 추가로 +1) |
| ⑥ 단위 | `pnpm --filter be test` | ✅ **65 suites / 1,316 passed** — 건수 불변 |
| ⑦ e2e | `pnpm --filter be test:e2e` | ✅ **45 suites / 857 passed** — 건수 불변 |
| ⑧ 경계 | `pnpm depcruise` | ✅ 위반 0 (의존 1,455 → 1,456, 새 import 하나) |
| ⑨ Swagger `enum` | 두 DTO | ✅ §6 |
| ⑩ 린트·타입체크 | MR 직전 1회 | §7 |

### 🔴 ①②가 이 티켓의 실질 검증이다

나머지는 *"안 깨졌다"* 이고, 이 둘만이 **새로 만든 그물이 실제로 문다**를 말한다. 상수를
추가하는 티켓에서 가장 흔한 실패는 *"추가는 했는데 아무것도 안 지킨다"* 이다.

②가 `81 total` 중 하나를 실패시킨 것이 §3 의 표 줄이 **켜져 있다**는 증거다. 표는 지금
8줄이고 `-t "VarChar"` 로 9건이 돈다(나머지 하나는 `nonce.spec.ts:12`).

---

## §6 Swagger 출력을 렌더해 대조하지 않은 이유

계획서 ④는 *"두 DTO 의 `enum` 이 이전과 같은 배열을 낸다"* 였다. **눈으로 대조하는 것으로
충분하다고 판단했고, 그 판단을 여기 적는다.**

```diff
-    enum: ['USER', 'ADMIN'],
+    enum: USER_ROLES,          // = ['USER', 'ADMIN'] as const
```

**같은 값의 같은 순서 배열을 그대로 치환한 것**이라 직렬화 결과가 달라질 여지가 없다.
문자열을 **조립**하는 변경이라면 붙이는 자리가 한 칸 어긋나도 테스트가 통과하므로 렌더
대조가 필요하지만(642 가 그 경우다), 배열 참조 치환은 그 실패 모양이 없다.

`example: 'USER'` 는 **리터럴로 뒀다.** 집 관용구가 그렇다 — `create-bet.response.dto.ts:42`
를 비롯해 확인한 DTO 전부가 `enum: 공유상수` + `example: '리터럴'` 짝이다. 예시값을
상수에서 유도하면 이 파일들만 모양이 달라진다.

---

## §7 아직 안 한 것 / 남은 위험

- **`pnpm lint` · `pnpm typecheck`** — 이 배치(624·643·644·642)의 **마지막에 각각 한 번**
  돌린다. 미실행 상태로 이 문서를 쓴다.
  ⚠️ 단, ①의 변이 실험에서 `pnpm --filter be exec tsc --noEmit` 을 **한 번 돌렸다.**
  그것은 MR 게이트가 아니라 변이가 무는지 보려고 돌린 것이고, 변이를 원복한 상태의
  전체 통과는 §7 의 마지막 실행으로 확인한다.
- 🔴 **FE 의 사본이 남아 있다** — §4. 두 벌이 갈라지면 로그인 응답의 role 과 화면 판정이
  어긋난다. FE 담당자의 별도 티켓이 필요하다.
- **`USER_ROLES` 는 `statuses.ts` 에 있지만 상태가 아니다.** 머리말의 자격(VarChar · enum
  없음 · CHECK 없음)에는 맞지만, 역할이 더 늘거나 권한 체계가 생기면 별도 파일로 나가는
  것이 맞다. 지금 나누는 것은 값 둘짜리 파일을 만드는 일이라 하지 않았다.
- **`users.role` 은 여전히 평문 `VarChar` 다.** Prisma enum 이나 CHECK 로 바꾸는 것은
  마이그레이션이고, 이 파일의 존재 이유가 *"VarChar 라서 여기서 막는다"* 라 전제가 바뀐다.
  별도 결정이다.
