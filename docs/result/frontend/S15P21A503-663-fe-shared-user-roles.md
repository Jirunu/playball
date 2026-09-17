# S15P21A503-663 결과 · 인증 타입의 `USER_ROLES` 사본을 `@app/shared` 참조로 교체

| | |
|---|---|
| **티켓** | [S15P21A503-663](https://ssafy.atlassian.net/browse/S15P21A503-663) |
| **브랜치** | `chore/S15P21A503-663-fe-shared-user-roles` |
| **계획서** | [`docs/plan/frontend/S15P21A503-663-fe-shared-user-roles.md`](../../plan/frontend/S15P21A503-663-fe-shared-user-roles.md) |
| **한 줄 결과** | 파일 하나, 두 줄 교체. **덤으로 화면 코드 둘이 백엔드 상수에 타입으로 묶였다** — 변이로 확인했다 |

---

## §0 이 문서에 계속 나오는 것

- **`@app/shared`** — FE·BE·컨트랙트가 함께 쓰는 패키지. `packages/shared/` 에 있다.
- **`USER_ROLES`** — 사용자 역할 목록 `['USER', 'ADMIN']`. DB 에는 `VarChar(20)` 평문으로
  들어가고 Prisma enum 도 CHECK 제약도 없어서, **오타를 막는 곳이 이 상수뿐이다.**
- **재수출(re-export)** — 어떤 모듈이 남의 값을 자기 이름으로 다시 내보내는 것. 소비처는
  원래 위치를 몰라도 된다.

---

## §1 구조 — 파일 하나

```
fe/src/features/auth/
├── model/types.ts   ★ 여기만 바꿨다 — 선언 → @app/shared 재수출
├── api/authApi.ts     그대로 (isRole 이 '../model/types' 에서 가져온다)
└── index.ts           그대로 (공개 표면 유지)

packages/shared/src/statuses.ts   그대로 — 644 가 이미 올려 뒀다
```

**소비처를 한 곳도 안 건드렸다.** `types.ts` 를 그 feature 의 정면으로 남겼기 때문이다.

---

## §2 코드

```diff
-// @app/shared 가 생겼지만 인증 DTO 는 거기 없다 — 배팅 상태값·거절 사유·EIP-712 도메인만 있다.
-// 이 파일은 프론트가 계속 들고 간다. 백엔드가 인증 DTO 를 공유 패키지로 올리면 그때 교체한다.
-
-export const USER_ROLES = ['USER', 'ADMIN'] as const
-export type UserRole = (typeof USER_ROLES)[number]
+// 역할(USER_ROLES)은 @app/shared 로 옮겨 갔다 (S15P21A503-644). …
+import { USER_ROLES, type UserRole } from '@app/shared'
+
+export { USER_ROLES }
+export type { UserRole }
```

### 🔴 `import` 와 `export` 를 함께 쓴 이유 — 변이로 확인했다

`export { USER_ROLES, type UserRole } from '@app/shared'` **한 줄로는 안 된다.** 재수출은
되지만 지역 스코프에는 안 들어오는데, 같은 파일 22번 줄이 그 이름을 쓴다.

```ts
export type AuthUser = {
  …
  role: UserRole      // ← 지역에서 쓴다
}
```

한 줄짜리로 바꿔 보니 정확히 그것이 깨졌다.

```
src/features/auth/model/types.ts(22,9): error TS2304: Cannot find name 'UserRole'.
```

### 머리말 주석을 함께 고쳤다

원래 주석이 *"인증 DTO 는 거기 없다 … 올리면 그때 교체한다"* 였다. **역할은 이제 거기
있으므로 절반이 거짓이 된다.** 다만 나머지(`AuthUser`·`MyProfile`)는 여전히 FE 것이라는
사실을 남겼다 — 다음 사람이 *"그럼 전부 옮겨야 하나"* 를 묻지 않게.

---

## §3 🔴 계획서에 없던 발견 — 화면 코드 둘이 이미 타입으로 묶였다

계획서 §5 는 `AdminRouteGuard.tsx:21` · `AppHeader.tsx:231` 의 `user?.role === 'ADMIN'` 을
*"상수로 안 바꾼다, 범위 밖"* 으로만 적었다. **그 판단이 맞았는데, 이유가 내가 적은 것보다
좋다.**

공유 상수에서 `'ADMIN'` 을 빼는 변이를 돌리니 **두 화면이 컴파일에서 깨졌다.**

```
src/app/components/AdminRouteGuard.tsx(21,8): error TS2367:
  This comparison appears to be unintentional because the types
  '"USER" | undefined' and '"ADMIN"' have no overlap.
src/app/components/AppHeader.tsx(231,14): error TS2367: (같음)
```

`user.role` 의 타입이 `UserRole` 이고 그것이 이제 **백엔드가 정한 유니온**이라, 문자열
비교인데도 **타입이 검사한다.** 즉:

> 백엔드가 역할을 지우거나 이름을 바꾸면 **FE 빌드가 먼저 깨진다.**

상수로 바꿀 이유가 없다 — **이미 보호받고 있다.** 티켓이 원한 결합이 리터럴 비교 자리에도
이미 적용돼 있는 셈이다.

⚠️ **이 보호는 교체 전에도 있었지만 상대가 달랐다.** 전에는 FE 자기 사본에 묶여 있었고,
그 사본이 BE 와 갈라져도 아무도 몰랐다. 지금은 **BE 와 같은 원본**에 묶인다. 그것이 이
티켓이 실제로 바꾼 것이다.

---

## §4 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① 타입 | `pnpm typecheck` (fe `tsc -b` 포함) | ✅ 통과 |
| ② 빌드 | `pnpm fe:build` | ✅ **built in 1.19s** |
| ③ 🔴 **런타임 값이 같은가** | `@app/shared` 의 실제 배열 | ✅ `["USER","ADMIN"]` — **순서까지 동일** |
| ④ 번들에 실렸는가 | `fe/dist/assets/index-*.js` | ✅ `ms=[\`USER\`,\`ADMIN\`]` |
| ⑤ 재-grep | `fe` 에 역할 배열 리터럴 **선언** | ✅ **0건** |
| ⑥ 🔴 **변이 — 지역 import 가 필요한가** | 재수출 한 줄로 축약 | ✅ `TS2304: Cannot find name 'UserRole'` |
| ⑦ 🔴 **변이 — 공유 상수와 실제로 묶였는가** | `USER_ROLES` 에서 `ADMIN` 제거 | ✅ **화면 둘이 `TS2367` 로 깨짐** (§3) |
| ⑧ 원복 | 두 변이 · `@app/shared` 재빌드 | ✅ 타입 오류 0건 |
| ⑨ 린트 | `pnpm lint` (fe 는 oxlint) | ✅ 통과 |

### 🔴 ④가 "타입만 통과" 를 배제한다

①만으로는 **타입은 맞는데 번들이 모듈을 못 찾는** 경우를 못 거른다. 그래서 빌드 산출물을
직접 열어 값을 확인했다. 그 배열이 다른 `@app/shared` 상수들
(`BET_STATUSES`·`POINT_TRANSACTION_STATUSES`) **바로 옆에** 놓여 있다 — 지역 선언이 아니라
공유 모듈에서 들어왔다는 증거다.

```
…`CONFIRMED`,`REJECTED`],ms=[`USER`,`ADMIN`],hs=[`REQUESTED`,`PAID`,`BURNED`,…
```

### ⚠️ `fe` 에는 테스트가 없다

`fe/package.json` 에 test 스크립트가 없다. 그래서 ①②⑥⑦이 사실상 전부다. **⑦이 없으면
이 변경은 "안 깨졌다" 까지만 말하고 "실제로 묶였다" 는 못 말한다.**

---

## §5 아직 안 한 것 / 남은 위험

- **`AdminRouteGuard.tsx:21` · `AppHeader.tsx:231` 의 `=== 'ADMIN'` 은 그대로 뒀다.**
  §3 에서 밝혔듯 **이미 타입으로 보호받는다.** 상수로 바꾸면 화면 파일 둘이 리뷰 범위에
  들어오는데 얻는 것이 없다.
- **`mockAuthAdapter.ts` 의 `role: 'USER'` · `role: 'ADMIN'`** — 목 데이터의 리터럴은
  의도다. 픽스처가 상수를 쓰면 상수가 틀렸을 때 픽스처도 함께 틀려 서로를 못 잡는다
  (S15P21A503-643 에서 같은 판단을 했다).
- **나머지 인증 DTO(`AuthUser`·`MyProfile`)는 안 옮겼다.** 화면 전용 모양이 섞여 있어
  별도 판단이 필요하다. `types.ts` 주석에 그 사실을 적어 뒀다.
- **`fe` 에 역할 문구 맵이 따로 있다** — 번들에서 `{USER:'일반 회원', ADMIN:'관리자'}` 를
  봤다. 역할 **선언**이 아니라 화면 문구라 이 티켓 범위가 아니지만, 역할이 늘면 함께
  고쳐야 하는 자리다. **보고만 한다** (CLAUDE.md §2-3).
- **번들 크기 경고(629kB)는 이 변경과 무관하다.** 교체 전에도 있던 경고다.
