# [FE] 챗봇 노출을 비로그인 랜딩·일반 사용자로 제한 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-777](https://ssafy.atlassian.net/browse/S15P21A503-777) · 작업 · `FE` · Medium |
| **브랜치** | `feature/S15P21A503-777-chatbot-visibility-scope` (base: `develop` @ `b16f80fb`) |
| **계획서** | [`docs/plan/frontend/S15P21A503-777-chatbot-visibility-scope.md`](../../plan/frontend/S15P21A503-777-chatbot-visibility-scope.md) |
| **담당** | 조은진 |
| **상위 에픽** | [S15P21A503-521](https://ssafy.atlassian.net/browse/S15P21A503-521) `[DESIGN] 서비스 UX 흐름 및 UI 디자인 개선` |

**한 줄 결과** — `ChatbotDock` 에 early return 두 줄을 더해, 챗봇 공이 **비로그인에게는 랜딩에서만** 뜨고 **`ADMIN` 역할에게는 어디서도 뜨지 않게** 했다. 더해서 **랜딩에서 공이 날아가는 동안에는 눌러도 창이 열리지 않게** 했다. 일반 사용자 동작은 그대로다.

> ⚠️ **이 문서는 두 가지를 담는다.** ①**노출 제한**이 티켓의 원래 범위이고, ②**비행 중 클릭 억제**는 수동 확인에서 나와 담당자 지시로 같은 MR 에 넣은 추가분이다(계획서 §3-3). **②는 티켓 완료 기준 3개에 없다.** 리뷰할 때 구분해서 봐야 한다.

---

## 0. 개념 정리

이 문서에 계속 나오는 말부터 정리한다.

| 말 | 뜻 |
|---|---|
| **공 · 캐릭터** | 화면 오른쪽 아래에 떠 있는 야구공 모양 챗봇 버튼. 컴포넌트 이름은 `MyballCharacter` |
| **도크(`ChatbotDock`)** | 그 공과 대화창을 묶어 그리는 컴포넌트. `App.tsx` 가 **전역으로 한 번** 그린다 |
| **자유 질문(`ChatPanel`)** | 경기 상세(`/events/:id`)에서만 열리는 입력창 있는 대화 |
| **고정 질문(`FixedQuestionPanel`)** | 그 밖의 화면에서 열리는, **입력창 없는** 버튼형 패널 |
| **로그인 안내(`LoginInvitePanel`)** | 비로그인이 공을 눌렀을 때 열리는 창. 로그인하라는 안내 하나뿐이다 |
| **`placement`** | 공이 앉을 자리. `hidden`(랜딩 히어로 구간) · `hero`(말풍선 옆) · `corner`(오른쪽 아래) |
| **비행** | 자리가 바뀔 때 공이 통통 튀며 날아가는 연출(2.8초). **랜딩에서만 일어난다** — 다른 화면에는 `hero` 자리가 없어 오갈 데가 없다 |
| **FLIP** | 그 연출의 구현 방식. 요소를 **목적지에 먼저 놓고** 거기서 출발점으로 되돌린 오프셋을 애니메이션한다. `top`·`left` 를 직접 움직이지 않아 레이아웃 재계산이 없다 |

**"노출"과 "자리"는 다른 판단이다.** 이번 작업이 건드린 것은 **노출**(그릴 것인가)이고, **자리**(어디에 그릴 것인가)는 손대지 않았다.

## 1. 무엇이 바뀌었나 — 동작 표

| 상태 | 랜딩(`/`) | 그 밖 (`/events` · `/raffles` · `/login` · `/signup` · `/admin/*` …) |
|---|---|---|
| 비로그인 | 뜬다 — 기존 그대로 | 🔄 **안 뜬다** (전에는 떴다) |
| 일반 사용자(`USER`) | 뜬다 | 뜬다 — 변화 없음 |
| 관리자(`ADMIN`) | 🔄 **안 뜬다** | 🔄 **안 뜬다** |

### 1-2. 비행 중 오동작 (추가분)

랜딩에서 공이 날아가는 2.8초 동안, **코너 기준 고정 좌표에 매달린 것들이 공보다 먼저 코너에 나타나던** 문제 둘이다.

| 상황 | 전 | 후 |
|---|---|---|
| 비행 중 **클릭** | 창이 코너에 열린다 (공은 공중) | 🔄 **열리지 않는다** |
| 비행 중 공이 **커서 밑을 지나감** | `저를 눌러보세요!` 가 공과 떨어진 자리에 뜬다 | 🔄 **뜨지 않는다** |
| 비행 중 **주기 말풍선** (첫 등장 2.6초 < 비행 2.8초) | 착지 직전 200ms 동안 뜬다 | 🔄 **주기가 착지 후 처음부터 시작한다** |
| 착지 후 | 열린다 · 뜬다 | 변화 없음 |
| 동작 줄이기 설정 | 비행 자체가 없다 | 비행이 없어 **늘 열린다** — 변화 없음 |

## 2. 구조 — 무엇을 어디에 넣었나

### 2-1. 새로 만든 파일이 없다

```
fe/src/features/chatbot/components/ChatbotDock.tsx   ← 수정 (판정 2줄 + 클릭 가드 + 주석)
fe/src/features/chatbot/hooks/useBallFlight.ts       ← 수정 (반환값 신설, 추가분)
fe/docs/chatbot-screen-modes.md                      ← 수정 (문서 정합)
```

**판정 층·헬퍼·훅을 새로 만들지 않았다.** 이유는 아래 2-2 다.

### 2-2. 판정이 들어갈 자리가 이미 있었다

`ChatbotDock` 은 **원래부터 "안 그리고 빠져나가는" 코드를 갖고 있었다.**

```
ChatbotDock()
 ├─ 훅 호출 (useAuth · useLocation · useMatch · useBallPlacement · …)
 │
 ├─ if (status === 'loading')  return null   ← 원래 있던 것
 ├─ if (isAdmin)               return null   ← 🆕 이번에 추가
 ├─ if (isAnonymous && 랜딩 아님) return null  ← 🆕 이번에 추가
 ├─ if (placement === 'hidden') return null  ← 원래 있던 것
 │
 └─ JSX (공 · 말풍선 · 대화창)
```

판정에 필요한 값도 전부 이 함수 안에 이미 있었다 — `status` · `user` · `pathname` · `ROUTE_PATHS.home`. **그래서 새로 추가한 import 가 하나도 없다.**

### 2-3. `App.tsx` 는 건드리지 않았다

`{조건 && <ChatbotDock/>}` 로 바꾸는 방법도 있었지만 쓰지 않았다. 그러면 지금 순수한 앱 셸인 `App.tsx` 가 **인증 상태와 현재 경로를 알아야 하고**, 챗봇 기능의 노출 규칙을 셸이 떠안는다. 노출 판정은 이미 도크 안에 있었으므로 **있는 자리에 붙였다.**

## 3. 코드 — 파일별로

### 3-1. `ChatbotDock.tsx` — 판정 2줄

[`fe/src/features/chatbot/components/ChatbotDock.tsx:98`](../../../fe/src/features/chatbot/components/ChatbotDock.tsx)

```ts
// 헤더가 관리자 메뉴를 가르는 방식과 같다 (`AppHeader`). `UserRole` 이 리터럴 유니온이라
// 오타는 타입체크에서 걸린다.
const isAdmin = user?.role === 'ADMIN'
```

**`isAdmin()` 헬퍼나 권한 훅을 만들지 않았다.** 저장소에 이미 같은 판정이 있고([`AppHeader.tsx:286`](../../../fe/src/app/components/AppHeader.tsx)), 소비처가 둘인데 등호 하나를 함수로 감싸면 읽는 사람이 파일을 한 번 더 열어야 한다. `UserRole` 이 `@app/shared` 의 `['USER', 'ADMIN']` 리터럴 유니온이라([`statuses.ts:51`](../../../packages/shared/src/statuses.ts)) 오타 위험은 타입체크가 막는다.

[`ChatbotDock.tsx:176-177`](../../../fe/src/features/chatbot/components/ChatbotDock.tsx)

```ts
if (isAdmin) return null
if (isAnonymous && pathname !== ROUTE_PATHS.home) return null
```

#### 🔴 이 두 줄의 위치가 의미를 갖는다

**반드시 `status === 'loading'` 판정보다 뒤에 있어야 한다.** 세션 조회 중에는

- `user` 가 `null` 이라 `isAdmin` 이 **거짓**이고
- `status` 가 `'loading'` 이라 `isAnonymous` 도 **거짓**이다

→ **두 줄 다 통과한다.** 앞으로 옮기면 로그인 사용자에게 공이 잠깐 보였다 사라지는, 바로 위 주석이 막으려던 장면이 그대로 난다. 코드에도 같은 내용을 주석으로 남겼다.

#### 경로 목록이 아니라 단일 비교인 이유

`/login` · `/signup` 을 예외로 둘지 물었고 **두지 않기로 확정했다**(2026-09-18). 로그인 화면에 로그인 유도를 띄울 이유가 없다. 예외가 없으니 경로 배열 상수도 필요 없고 `pathname !== ROUTE_PATHS.home` 비교 하나로 끝난다.

#### 관리자를 역할로 막은 이유

`/admin` 경로로 막으면 **관리자가 `/events` 를 열었을 때 공이 다시 뜬다.** 그리고 관리자 경로가 늘 때마다([`routePaths.ts`](../../../fe/src/app/routePaths.ts) 에는 아직 화면이 없는 관리자 경로가 이미 여럿 있다) 이 파일을 다시 고쳐야 한다. 역할로 막으면 **관리자 경로가 늘어도 이 코드는 그대로다.**

### 3-2. `ChatbotDock.tsx` — 머리말 주석

머리말이 *"어느 화면에서나 떠 있는 챗봇 진입점"* 으로 시작했다. **이제 사실이 아니다.** 「누구에게 뜨는가」 표를 넣고 첫 줄과 책임 문장을 고쳤다. 기존 「화면 / 자리」 표의 `일반 화면 전부` 는 `뜨는 화면 전부` 로만 바꿨다 — 자리 판정은 바뀌지 않았기 때문이다.

### 3-3. `fe/docs/chatbot-screen-modes.md` — 본문을 고치지 않고 덧붙였다

이 문서 §2 의 `비로그인 | LoginInvitePanel | LoginInvitePanel` 행과 §4-4 「비로그인은 지금 그대로 둔다」가 이번 변경과 어긋난다. 그런데 **본문은 고치지 않았다.** 문서 머리말이 규칙을 정해 두었기 때문이다.

> 📌 본문은 원문 그대로 둔다. 고쳐 쓰면 BE 가 그때 무엇을 묻고 무엇을 몰랐는지가 지워진다.

그 규칙대로 ① 상단 **처리 현황** 표에 `-777` 행을 추가하고 ② 다른 정정들과 같은 형식으로 🔴 블록을 하나 붙여 동작 표와 근거를 적었다.

**§4-4 는 여전히 유효하다** — 비로그인에 고정 질문을 켜지 않는 이유(401 → `dropSession()`)는 그대로고, 이번에 바뀐 것은 **그 창에 닿을 수 있는 화면의 범위**다. 블록에 그 구분을 적어 두었다.

### 3-4. `useBallFlight.ts` — 반환값을 만들었다 (추가분)

#### 문제: `placement` 로는 "날아가는 중"을 알 수 없다

비행은 **FLIP** 이다. 요소를 목적지에 먼저 놓고 거기서 출발점으로 되돌린 오프셋을 애니메이션한다. 그래서 **나는 2.8초 내내 `placement` 는 이미 `'corner'`** 다.

```
         placement 값        공이 실제로 있는 곳
히어로    'hero'              히어로 옆
         ↓ (클릭하면 열림 — 정상)
비행 중   'corner'  ← 이미!   공중 (5번 튀며 이동)
         ↓ (클릭하면 창이 코너에 열린다 — 공은 공중에 있는데)
착지      'corner'            코너
```

*"코너에 앉아 있다"* 와 *"코너로 날아가는 중이다"* 가 **같은 값**이라, 컴포넌트가 둘을 구분할 방법이 없었다. 훅은 `void` 를 반환했다.

#### 새는 곳이 둘이었다

코너 기준 **고정 좌표**에 매달린 것이 둘인데, 공이 공중에 있는 동안 그 자리에 뜬다.

| 새는 곳 | 어떻게 보였나 |
|---|---|
| **대화창** | 나는 도중에 누르면 창이 코너에 열린다. 창 아래 꼬리가 아무것도 가리키지 않는다 |
| **말풍선** | 날아가는 공이 커서 밑을 지나가면 `pointerEnter` 가 떠서 `저를 눌러보세요!` 가 공과 떨어진 자리에 뜬다 |

#### 고친 방법: 훅이 비행 여부를 상태로 준다

[`useBallFlight.ts`](../../../fe/src/features/chatbot/hooks/useBallFlight.ts)

```ts
): boolean {                          // ← 전에는 void
  const [isFlying, setIsFlying] = useState(false)
  ...
  flight.current = animation
  setIsFlying(true)                   // 비행 시작
  ...
  const land = () => { ...; setIsFlying(false) }   // 착지·취소
  ...
  return isFlying
}
```

**`ref` 가 아니라 `useState` 인 이유** — 말풍선은 **이벤트가 아니라 렌더에서 쓰는 값**이다. 레퍼런스로 두면 값이 바뀌어도 리렌더가 나지 않아 화면이 따라오지 않는다. 대가는 비행 하나당 리렌더 2회(출발·착지)인데, **2.8초에 두 번**이고 연출 자체는 컴포지터에서 돌아 영향을 받지 않는다.

> 처음에는 리렌더를 아끼려고 `() => flight.current !== null` 를 반환하는 레퍼런스 방식으로 만들었다. 말풍선까지 막아야 하는 것이 드러나면서 그 선택이 깨졌다 — **막을 대상이 렌더 값이면 상태여야 한다.**

#### `ChatbotDock.tsx` — 막는 지점은 두 곳, 값은 한 곳

```ts
// 대화창
if (isFlying) return                                  // onClick 맨 앞

// 말풍선
const isInCorner = placement === 'corner' && !isFlying // ← 여기 한 곳
```

🔴 **말풍선 쪽은 `!isFlying` 을 한 곳에만 뒀다.** 말풍선을 보는 곳이 셋인데 — 주기(`useTeaser`) · 표시 판정(`showTeaser`) · 그리는 조건 — 셋 다 `isInCorner` 를 거치므로, **그 값 하나를 좁히면 세 곳이 함께 닫힌다.** 세 곳에 따로 붙이면 하나를 빠뜨렸을 때 조용히 샌다.

**주기까지 함께 꺼지는 것이 오히려 맞다.** 그리기만 가리면 타이머는 비행 중에도 돌고(첫 등장 `TEASER_FIRST_DELAY_MS` 2600ms < 비행 2800ms) **착지하자마자 말풍선이 튀어나온다.** 지금은 주기가 착지 후 처음부터 시작한다.

**`disabled` 로 막지 않았다.** 2.8초 동안 버튼이 포커스를 잃고 탭 순서에서 빠진다. 공이 눈에 띄게 움직이는 중이라 반응이 없는 것이 이상하게 읽히지 않는다. 키보드 `Enter` 도 `click` 이벤트로 오므로 **같은 한 줄에 함께 걸린다** — `pointer-events: none` 을 쓰지 않은 이유이기도 하다. 그쪽은 키보드를 막지 못한다.

## 4. 검증 결과

### 4-1. 자동 검증

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ `fe` · `be` · `packages/shared` 모두 `Done` |
| `pnpm typecheck` | ⚠️ `fe` · `be` · `packages/shared` ✅ / `contracts` 실패 — **아래 4-3** |
| `pnpm --filter fe lint` · `--filter fe typecheck` | ✅ §3-4 추가분을 넣은 뒤 다시 실행. 통과 |

Node 22.23.2 (fnm) 로 실행했다. 전체 `lint`·`typecheck` 는 규칙대로 **각각 한 번**만 돌렸고, 추가분은 변경 범위가 `fe` 뿐이라 `fe` 만 다시 확인했다.

### 4-2. ⚠️ 첫 `pnpm lint` 는 실패했다 — 원인은 낡은 로컬 빌드였다

처음 돌렸을 때 `be` 에서 27개 에러가 났다. 전부 `nft` 모듈(`nft-mints.service.ts` 등)의 *"type that cannot be resolved"* 였고 **이번 변경과 무관한 파일**이다.

원인은 `packages/shared/dist` 가 **낡아서** develop 에서 새로 들어온 `NFT_MINT_STATUSES`(`-763` 머지로 추가된 `packages/shared/src/nft-mint.ts`)를 내보내지 않는 것이었다. `dist/` 는 gitignore 대상이라 순수한 로컬 상태다.

```
pnpm --filter @app/shared build   →  다시 pnpm lint  →  전부 통과
```

**저장소 코드 문제가 아니다.** 다만 `develop` 을 당긴 뒤 `@app/shared` 를 다시 빌드하지 않으면 누구에게나 재현되므로 적어 둔다.

### 4-3. ⚠️ `contracts` typecheck 실패 — 내 변경과 무관, 고치지 않았다

```
contracts/typechain-types/factories/index.ts(1,1): error TS1127: Invalid character.  (…181개)
```

그 파일이 **181바이트 전부 널바이트(`0x00`)** 로 깨져 있다. `contracts/typechain-types/` 는 gitignore 대상 **생성물**이고, hardhat 은 `No need to generate any newer typings` 로 판단해 다시 만들지 않는다.

- **손대지 않았다.** 생성물을 직접 편집하지 않는다는 규칙과, 다른 파트(블록체인) 영역이라는 규칙 둘 다에 걸린다.
- `pnpm typecheck` 이 **이 지점에서 fail-fast 로 멈춰 `fe` 까지 가지 않으므로**, `pnpm --filter fe --filter be typecheck` 를 따로 돌려 통과를 확인했다(둘 다 `Done`).

### 4-4. 수동 확인 — 노출 제한은 확인됨, 추가분은 미확인

**노출 제한(1~6번)은 담당자가 화면에서 확인했다**(2026-09-18). 이 확인 과정에서 비행 중 클릭 문제가 발견되어 §3-4 추가분으로 이어졌다.

| # | 확인할 것 | 상태 |
|---|---|---|
| 1 | 비로그인 랜딩 — 기존대로 공이 뜬다 | ✅ 담당자 확인 |
| 2 | 비로그인 `/events` · `/raffles` — 공 없음 | ✅ 담당자 확인 |
| 3 | 일반 사용자 — 자유/고정 질문 분기 변화 없음 | ✅ 담당자 확인 |
| 4 | 관리자 — 전 화면 공 없음 | ✅ 담당자 확인 |
| 5 | 로그인 상태 새로고침 — 공이 깜빡이지 않는다 | ✅ 담당자 확인 |
| 6 | 관리자 로그아웃 → 랜딩에서 다시 뜬다 | ✅ 담당자 확인 |
| 7 | 🔄 비행 2.8초 중 클릭 — 창이 열리지 않는다 | ✅ 담당자 확인 |
| 8 | 🔄 비행 중 커서 밑을 지나가도 말풍선이 안 뜬다 | ✅ 담당자 확인 |
| 9 | 🔄 착지 후 말풍선이 정상 주기로 다시 뜬다 | ✅ 담당자 확인 |
| 10 | 🔄 동작 줄이기 켜면 언제 눌러도 열리고 말풍선도 정상 | ✅ 담당자 확인 |

**10개 전부 담당자가 화면에서 확인했다.** 특히 9·10번은 잘못되면 기능이 **영구히 잠기는** 쪽이라 반드시 봐야 했다 — 9번은 주기를 비행 중에 함께 껐으므로 착지 후 `useTeaser` 가 타이머를 다시 잡아야 하고, 10번은 `prefers-reduced-motion` 에서 `isFlying` 이 참으로 굳으면 그 설정을 쓰는 사람이 챗봇을 열 수 없다. 둘 다 정상 동작을 확인했다.

⚠️ **관리자 확인(4번)에서 네트워크 탭까지 봤는지는 기록되지 않았다.** 아래 5-1 참고.

## 5. 남은 위험 · 관찰 사항

### 5-1. 훅은 그대로 돈다 (요청은 나가지 않는다)

early return 은 JSX 만 막고 `useChatSession` · `useFixedQuestions` · `useBallPlacement` 는 계속 호출된다. 다만 **요청은 나가지 않는다**:

- `useFixedQuestions` 는 `isOpen && !screen.onEventDetail && !isAnonymous` 로 막혀 있고([`:129-131`](../../../fe/src/features/chatbot/components/ChatbotDock.tsx)), 공을 그리지 않으니 `isOpen` 이 켜질 수 없다
- `placement === 'hidden'`(랜딩 히어로)이 **이미 같은 구조로 동작 중**이라 새로 생기는 상황이 아니다

**코드로는 확인했고 네트워크 탭으로는 확인하지 못했다** — 위 4-4 의 4번 단계에서 같이 봐야 한다.

### 5-2. 비행 중 리렌더 2회가 새로 생겼다

`isFlying` 이 상태라 비행마다 **출발·착지 두 번** `ChatbotDock` 이 다시 그려진다(§3-4). 전에는 없던 렌더다.

문제되지 않는다고 본 근거: ① **2.8초에 두 번**이고 ② 비행은 **랜딩에서만** 일어나며 ③ 연출 자체는 Web Animations API 로 컴포지터에서 돌아 렌더와 무관하다. 그 두 번의 렌더가 하는 일도 `isInCorner` 가 뒤집혀 말풍선 투명도 클래스가 바뀌는 정도다.

### 5-3. `App.tsx` 의 `pb-36` 이 남는 여백이 됐다 — 이번 범위 밖

[`App.tsx:32`](../../../fe/src/app/App.tsx) 의 `pb-36`(144px) 은 **공에 가려 버튼이 안 눌리던 문제**(`-742`)를 푼 값이다. 공이 없는 화면(관리자 전 화면 · 비로그인 랜딩 밖)에서는 이제 **이유 없는 바닥 여백**이다.

조건부로 만들려면 `App.tsx` 가 결국 인증 상태를 알아야 해서 2-3 의 결정과 충돌한다. **별도 티켓으로 다루는 것이 맞다고 보고 손대지 않았다.**

### 5-4. 비로그인이 경기 상세에서 챗봇을 쓸 수 없게 된 것은 의도다

비로그인은 `/events/:id` 에서도 공을 보지 못한다. 전에도 거기서 열리는 것은 로그인 안내뿐이었으므로 **잃은 기능은 없다.** 티켓의 *"비로그인은 랜딩에서만"* 그대로다.

### 5-5. `LoginInvitePanel` 은 살아 있다

랜딩 비로그인에서 계속 쓴다. dead code 가 되지 않았다.
