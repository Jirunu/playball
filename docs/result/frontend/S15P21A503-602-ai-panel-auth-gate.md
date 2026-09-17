# [S15P21A503-602] 비로그인 방문자에게 AI 영역을 호출하지 않는다 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-602](https://ssafy.atlassian.net/browse/S15P21A503-602) |
| **브랜치** | `fix/S15P21A503-602-ai-panel-auth-gate` (`develop` `c263517` 기준) |
| **계획서** | [`S15P21A503-602-ai-panel-auth-gate.md`](../../plan/frontend/S15P21A503-602-ai-panel-auth-gate.md) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) |
| **레이블 · SP · 우선순위** | `FE` · 2 · **High** |

**한 줄 결과**: 인증이 필요한 영역을 **컴포넌트를 마운트하지 않는 방식**으로 막는 `AuthGate`
를 만들고, 사전 정보에 적용하고 중계의 인라인 판정을 그쪽으로 걷어냈다.

---

## §0. 무엇이 문제였나 — 보이는 것보다 심각했다

### 0-1. 보이는 증상

이벤트 상세는 **공개 화면**이라 비로그인 방문이 정상 경로다. 그런데 `PregameBriefPanel` 은
인증 상태를 보지 않고 조회했다.

401 이 돌아오고 그 코드가 `PREGAME_BRIEF_NOT_READY` 가 아니라서 `error` 로 떨어져,
**"로그인이 필요합니다" 가 오류 상자로** 보였다. 방문자는 자기가 뭘 잘못했는지 모른다.

### 0-2. 🔴 안 보이는 증상 — 멀쩡한 사용자가 로그아웃된다

401 은 `client.ts` 에서 `notifyUnauthorized()` 로 가고, `AuthProvider` 가 그것을 **세션 만료
신호**로 받아 `dropSession()` 한다.

비로그인일 때는 잃을 세션이 없어 눈에 띄지 않는다. **그러나 토큰이 만료된 상태로 상세를
열면 이 호출이 로그아웃을 유발한다.** `-561` 이 래플 화면에서 고친 것과 같은 계보다.

BE 컨트롤러 주석이 이미 못박고 있었다.

> ⚠️ 프론트는 비로그인 방문자에게 이 API 를 부르지 않는다. 401 이 그대로 세션 만료 신호가
> 되어 `dropSession()` 으로 간다.

**즉 이 티켓은 화면 문구를 고치는 일이 아니라 요청을 없애는 일이다.**

---

## §1. 구조

```
fe/src/features/auth/
  components/AuthGate.tsx     ← 신규. 3상태 판정 + children 마운트
  index.ts                      AuthGate 내보내기

fe/src/features/game-info/components/
  PregameBriefPanel.tsx       ← 조회부를 PregameBriefBody 로 분리하고 감쌌다
  LiveRelayPanel.tsx          ← 인라인 판정을 AuthGate 로 교체
```

### 1-1. 감싸기 전후

```
 [전]  PregameBriefPanel  ──(무조건)──→  getPregameBrief   → 401 → 오류 상자 + dropSession
 [후]  PregameBriefPanel
         └ AuthGate
             ├ anonymous      → 로그인 유도
             ├ loading        → (아무것도 안 그림)
             └ authenticated  → PregameBriefBody ──→ getPregameBrief
```

---

## §2. 코드 — 왜 이렇게 썼나

### 2-1. 🔴 `if` 로 거르지 않고 **마운트하지 않는다**

`-581` 이 세운 방식을 공용으로 옮긴 것이다.

```tsx
if (status === 'loading') return <>{loading}</>
if (status === 'anonymous') return <>{anonymous}</>
return <>{children}</>
```

조회하는 쪽에서 `if (status !== 'authenticated') return` 으로 거르면 **조건과 컴포넌트
경계가 어긋난다.** 나중에 누가 그 조건 위에 effect 를 하나 추가하거나 조건을 아래로 옮기면
그 틈으로 요청이 새어 나간다.

경계를 조건과 일치시키면 **effect 가 존재조차 하지 않는다.** JSX 는 요소를 만들 뿐
실행하지 않으므로 `children` 으로 넘겨도 인증 전에는 그 함수가 돌지 않는다.

### 2-2. 🔴 `loading` 과 `anonymous` 를 뭉치지 않는다

```ts
export type AuthStatus = 'loading' | 'authenticated' | 'anonymous'
```

뭉치면 **로그인한 사용자가 새로고침할 때마다 "로그인하세요" 가 잠깐 스쳐 지나간다.**
`AuthStatus` 가 세 값인 이유가 그것이다.

### 2-3. 문구를 `AuthGate` 가 정하지 않는다

```tsx
type AuthGateProps = { anonymous: ReactNode; loading?: ReactNode; children: ReactNode }
```

영역마다 안내 문구가 다르다. `AuthGate` 가 문구를 들고 있으면 **영역이 늘 때마다 이 파일을
고쳐야 하고, 인증 컴포넌트가 도메인을 알게 된다.**

| 영역 | 문구 |
|---|---|
| 사전 정보 | "경기 정보는 로그인한 회원에게만 제공됩니다" |
| 실시간 중계 | "실시간 중계는 로그인한 회원에게만 제공됩니다" |

### 2-4. `loading` 을 선택 인자로 둔 이유

**중계는 넘기고 사전 정보는 넘기지 않았다.**

사전 정보에는 자체 `loading` 상태(*"경기 정보를 불러오는 중입니다…"*)가 이미 있다. 둘 다
그리면 인증 판정이 끝나는 찰나에 **문구가 두 번 바뀌는 것처럼 보인다.** 판정은 보통 즉시
끝나므로 아무것도 안 그리는 편이 조용하다.

중계의 `RelayFeed` 는 자체 로딩 문구가 다른 모양이라 기존 표시를 그대로 뒀다 — **`-581` 의
동작을 바꾸지 않는다**(완료 기준 3).

### 2-5. 게이트는 패널 **안쪽**에 둔다

`PublicEventDetail` 에서 패널 전체를 감쌀 수도 있었다. 그러면 **비로그인에게 제목까지
사라진다.** 완료 기준 2 는 *"오류 대신 로그인 유도가 보인다"* 이므로 제목은 남고 내용
자리에만 안내가 들어가야 한다.

```
<section>
  <h2>경기 정보</h2>          ← 항상 보인다
  <AuthGate …>                 ← 여기부터 가린다
```

### 2-6. 이름을 `AuthGate` 로 했다

`RequireAuth` · `AuthGuard` 는 **라우트 가드**를 연상시킨다. 그건 `-513` 의 영역이고, 이것은
**공개 화면 안의 한 조각만** 가린다. 구분이 필요해 다른 이름을 골랐다.

### 2-7. `features/auth` 에 뒀다

순수한 인증 관심사이고 `useAuth` 가 거기 산다. `game-info` 에 두면 그 feature 가 인증 모양의
공용 컴포넌트를 소유하게 된다.

두 패널이 이미 `@/features/auth` 에서 `useAuth` 를 가져오고 있었으므로 **의존 방향이 새로
생기지 않는다.**

### 2-8. `-561` 의 `anonymousFallback` 은 켜지 않았다

익명으로 다시 물어도 **401 이다.** AI 영역은 인증이 필수라 재시도가 답이 아니다.
(`-581` 이 같은 판단을 이미 내렸다.)

---

## §3. 검증 결과

### 3-1. 🔴 AI 호출 지점 전수 — 게이트 밖에 없다

```
fe/src/features/game-info/components/LiveRelayPanel.tsx:120   getRelay          → RelayFeed 안
fe/src/features/game-info/components/PregameBriefPanel.tsx:79 getPregameBrief   → PregameBriefBody 안
```

`gameInfoAdapter` 를 부르는 곳은 **이 둘뿐**이고, 둘 다 `AuthGate` 가 마운트하는 컴포넌트
안에 있다.

`game-info/components/` 에 남은 `useAuth` 참조 **0건** — 인라인 판정이 완전히 걷혔다.

### 3-2. 챗봇은 건드리지 않았다

| 영역 | 인증 판정 | 조치 |
|---|---|---|
| 사전 정보 | 없었다 | `AuthGate` 적용 |
| 실시간 중계 | 인라인 (`-581`) | `AuthGate` 로 교체 |
| 사후 요약 | 미구현 (`-582`) | 자리만 만들어 둠 |
| 챗봇 | **이미 있었다** — `loading` → `null`, `anonymous` → `LoginInvitePanel` | ✅ **건드리지 않음** |

챗봇은 독(dock)이라 화면 배치가 달라 같은 컴포넌트로 묶으면 억지가 된다. `ChatbotDock:98`
이 `loading` 을 따로 처리하는 것도 이미 §2-2 와 같은 판단이다.

### 3-3. 린트·타입체크

```
pnpm --filter fe lint       oxlint 통과
pnpm --filter fe typecheck  tsc -b 통과
```

⚠️ 첫 `typecheck` 는 `@app/shared` 미빌드로 실패했다. 새 worktree 라 `dist` 가 없었던 것이고
**내 변경과 무관하다.** `pnpm --filter @app/shared build` 후 통과했다.

### 3-4. 🔴 화면 확인은 하지 못했다

계획서 §4 의 9 항목 중 **1~8 을 브라우저로 확인하지 못했다.** 특히 이 티켓의 본질인
**1·2(네트워크 탭에 요청이 없는 것)** 가 코드 검수로만 확인됐다.

| # | 확인 | 방법 |
|---|---|---|
| 1 | 비로그인 시 `pregame-brief` 요청 없음 | 🔴 **코드로만** |
| 2 | 비로그인 시 `relay` 요청 없음 | 🔴 **코드로만** |
| 3 | 오류 상자 대신 로그인 유도 | 🔴 **코드로만** |
| 4 | 제목은 보인다 | ✅ 구조상 자명 (§2-5) |
| 7 | 로그인 새로고침 시 문구가 안 스친다 | 🔴 **코드로만** |
| 8 | `game === null` 이면 둘 다 안 보임 | ✅ `PublicEventDetail:161·174` 미변경 |

목업만으로 전부 확인할 수 있으므로 **BE 없이도 가능하다.** 단위 테스트는 쓰지 않았다 —
`fe/` 에 러너가 없다.

---

## §4. 아직 안 끝난 것 · 남은 위험

### 4-1. 🔴 브라우저 확인이 남았다

§3-4 다. **완료 기준 1·2 의 실물 확인이 여기에 걸린다.** 네트워크 탭을 열고 비로그인으로
`/events/:id` 를 여는 것으로 끝난다.

### 4-2. 게이트를 빠뜨리는 것을 막을 장치가 없다

새 AI 영역을 만들면서 `AuthGate` 로 감싸지 않으면 **같은 버그가 되돌아온다.** 막을 기계적
장치는 없고, `AuthGate` 주석과 각 패널의 🔴 주석이 전부다.

`-604` 의 신호 발신 누락, `-542` 의 열거 누락과 **같은 계보**다 — 셋 다 *"빠뜨려도 실패가
아니라 조용한 오동작"* 이다. 세 건을 묶어 검사 티켓 하나로 다루는 편이 낫다.

### 4-3. `-582` 가 세 번째 사용처가 된다

계획서 §6-2 에서 *"둘뿐인데 공용화가 이른가"* 를 열어 뒀고 만드는 쪽으로 정했다. 사후 요약이
붙으면 셋이 되어 근거가 확정된다. **붙이지 않으면 둘짜리 추상화로 남는다.**

### 4-4. 문구가 두 곳에 흩어져 있다

`LoginNotice` 가 사전 정보와 중계에 각각 있다. 모양이 거의 같지만 **문구와 링크 텍스트가
달라 합치지 않았다** — 합치면 §2-3 이 피하려던 *"인증 컴포넌트가 도메인을 앎"* 이 한 단계
아래에서 되살아난다. 셋째가 붙은 뒤 실제로 같은 모양인지 보고 판단하는 편이 낫다.
