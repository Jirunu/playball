# S15P21A503-663 · 인증 타입의 `USER_ROLES` 사본을 `@app/shared` 참조로 교체

| | |
|---|---|
| **티켓** | [S15P21A503-663](https://ssafy.atlassian.net/browse/S15P21A503-663) |
| **제목** | [FE] 인증 타입의 `USER_ROLES` 사본을 `@app/shared` 참조로 교체 |
| **브랜치** | `chore/S15P21A503-663-fe-shared-user-roles` (base `develop`) |
| **담당** | 이예준 · SP 1 · Low · `FE` · 에픽 [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) |
| **링크** | `relates to` [644](https://ssafy.atlassian.net/browse/S15P21A503-644) |
| **완료 기준** | ① `types.ts` 가 선언하지 않고 `@app/shared` 에서 가져와 재수출한다 ② 소비처가 한 곳도 안 깨진다 ③ `fe` 에 역할 배열 리터럴 선언이 남지 않는다 ④ `pnpm typecheck` 와 `fe` 빌드 통과 |

---

## 1. 왜 지금인가 — FE 가 미리 조건을 적어 뒀다

```ts
// fe/src/features/auth/model/types.ts:1-7
// 인증 도메인 타입. …
//
// @app/shared 가 생겼지만 인증 DTO 는 거기 없다 — 배팅 상태값·거절 사유·EIP-712 도메인만 있다.
// 이 파일은 프론트가 계속 들고 간다. 백엔드가 인증 DTO 를 공유 패키지로 올리면 그때 교체한다.

export const USER_ROLES = ['USER', 'ADMIN'] as const
export type UserRole = (typeof USER_ROLES)[number]
```

**S15P21A503-644 가 그 조건을 채웠다.** `packages/shared/src/statuses.ts` 에 **이름도 값도
똑같은** `USER_ROLES` · `UserRole` 이 올라가 `develop` 에 머지됐다(`index.ts:55` 에서 확인).

지금은 값이 두 벌이다. **동작 문제는 없다** — 같은 값이라서다. 갈라지면 로그인 응답의
`role` 과 화면 판정(`AdminRouteGuard` · `AppHeader`)이 어긋난다. 그래서 Low 다.

⚠️ **이 티켓은 `fe/` 를 건드린다.** 644 가 일부러 남겨 둔 부분이고(CLAUDE.md §3
*"다른 파트의 영역을 요청 없이 건드리지 않는다"*), **사용자가 명시적으로 요청해** 착수한다.

---

## 2. 현재 상태 — 소비처 전수

```
fe/src/features/auth/
├── model/types.ts:6-7    ★ 선언 (USER_ROLES · UserRole)
│            :19          AuthUser.role: UserRole        ← 같은 파일 안에서 쓴다
├── api/authApi.ts:3,11   import { USER_ROLES, type UserRole } from '../model/types'
│            :29-31       isRole() — USER_ROLES.some(...)
└── index.ts:25           export { …, USER_ROLES } from './model/types'
             :34          export type { …, UserRole, … }
```

**소비처가 셋뿐이고 전부 같은 feature 안에 있다.** `fe` 의 다른 곳에서 `UserRole` 을 쓰는
곳은 없다(전수 grep).

`AdminRouteGuard.tsx:21` · `AppHeader.tsx:231` 은 `user?.role === 'ADMIN'` 처럼 **문자열을
직접 비교**한다. 상수를 안 쓴다 — §5 에서 다룬다.

---

## 3. 무엇을 할 것인가 — 파일 하나

```diff
-export const USER_ROLES = ['USER', 'ADMIN'] as const
-export type UserRole = (typeof USER_ROLES)[number]
+import { USER_ROLES, type UserRole } from '@app/shared'
+
+export { USER_ROLES }
+export type { UserRole }
```

### 왜 재수출인가 — 소비처를 안 건드리려고

`authApi.ts` 와 `index.ts` 가 `'../model/types'` 에서 가져온다. **`types.ts` 를 그 feature
의 정면(façade)으로 남기면 둘을 한 줄도 안 고쳐도 된다.** 변경 범위가 파일 하나로 줄고,
`index.ts` 의 공개 표면도 그대로다.

⚠️ **`import` 와 `export` 를 함께 쓰는 이유** — `types.ts:19` 의 `AuthUser.role: UserRole`
이 그 이름을 **지역에서** 쓴다. `export { … } from '@app/shared'` 한 줄만 쓰면 재수출은
되지만 지역 스코프에는 안 들어와 그 줄이 깨진다.

### 머리말 주석을 함께 고친다

지금 주석은 *"인증 DTO 는 거기 없다 … 올리면 그때 교체한다"* 다. **역할은 이제 거기
있으므로 이 문장이 절반 거짓이 된다.** 나머지 인증 DTO(`AuthUser`·`MyProfile` 등)는 여전히
FE 것이라는 사실은 남겨 둔다 — 다음 사람이 *"그럼 전부 옮겨야 하나"* 를 묻지 않게.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| ① 타입 | `pnpm typecheck` — `fe` 의 `tsc -b` 가 돈다. 재수출·지역 사용이 깨지면 여기서 잡힌다 |
| ② 빌드 | `pnpm fe:build` — 번들이 `@app/shared` 를 실제로 해석하는지. 타입만 통과하고 런타임 해석이 깨지는 경우가 있다 |
| ③ 🔴 **값이 같은가** | `USER_ROLES` 의 런타임 값이 `['USER','ADMIN']` 그대로인지. **순서까지 같아야 한다** — `isRole` 은 `some` 이라 순서를 안 타지만, 순서가 바뀐 것을 모르고 넘기면 안 된다 |
| ④ 소비처 | `authApi.ts` 의 `isRole` · `index.ts` 재수출이 그대로 동작 |
| ⑤ 재-grep | `fe` 에 `['USER', 'ADMIN']` 선언이 남지 않았는지 |
| ⑥ 린트 | `pnpm lint` (MR 직전 1회) — `fe` 는 oxlint 다 |

⚠️ **`fe` 에는 테스트가 없다**(`fe/package.json` 에 test 스크립트 없음). 그래서 ①②가
사실상 유일한 그물이다. 그만큼 ②를 빠뜨리면 안 된다.

---

## 5. 하지 않을 것

- **`AdminRouteGuard.tsx:21` · `AppHeader.tsx:231` 의 `=== 'ADMIN'` 을 상수로 바꾸기** —
  범위 밖이다. 완료 기준은 *"배열 리터럴 **선언**"* 을 없애는 것이고, 저 둘은 선언이 아니라
  비교다. 고칠 값은 있지만 **화면 코드 둘을 건드리면 리뷰 범위가 달라진다.** 보고만 한다
- **`mockAuthAdapter.ts` 의 `role: 'USER'` 목 데이터** — 테스트 픽스처의 리터럴은 의도다
  (643 에서 같은 판단을 했다)
- **나머지 인증 DTO 를 `@app/shared` 로 옮기기** — `AuthUser`·`MyProfile` 은 화면 전용
  모양이 섞여 있어 별도 판단이 필요하다. 이 티켓은 **이미 두 벌이 된 값 하나**만 합친다
- **`index.ts` 의 공개 표면 변경** — 재수출로 그대로 유지한다

---

## 6. 열린 질문

없다. 값·이름·소비처가 모두 확인됐고 선택이 갈리는 지점이 없다.
