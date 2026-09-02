# [S15P21A503-250] 오류 화면에 requestId 노출 작업 결과

- **티켓**: [S15P21A503-250](https://ssafy.atlassian.net/browse/S15P21A503-250) — `[FE] 오류 화면에 requestId 노출`
- **브랜치**: `feature/S15P21A503-250-request-id-display`
- **계획서**: [`docs/plan/frontend/S15P21A503-250-request-id-display.md`](../../plan/frontend/S15P21A503-250-request-id-display.md)

**한 줄 결과**: 백엔드가 오류마다 만들어 보내던 `requestId` 를 받아만 두고 버리던 것을,
화면에 "오류 번호" 로 보여준다. 사용자가 그 번호를 알려주면 서버 로그를 정확히 찾을 수 있다.

**완료 기준 달성**

| 티켓 완료 기준 | 결과 |
|---|---|
| 1. 서버가 낸 오류 화면에서 requestId 를 눈으로 읽을 수 있다 | ✅ 검증 2·5 |
| 2. 네트워크를 끊었을 때 오류 번호 없이도 화면이 정상 동작한다 | ✅ 검증 1 |

⚠️ **실제 백엔드와 대조하지는 못했다.** Docker 가 꺼져 있어 BE 를 못 띄웠다. §5-1 참고.

---

## 0. 개념 정리

| 말 | 뜻 |
|---|---|
| **`requestId`** | 백엔드가 오류마다 만드는 UUID. **서버 로그와 사용자 응답 양쪽에 같은 값**이 들어간다 |
| **UUID** | 조율 없이 각자 만들어도 겹치지 않을 만큼 큰 난수 ID. `a3f2c81d-9b47-4e6a-8f12-7c4d5e9a1b23` 같은 36글자 |
| **봉투(envelope)** | 모든 응답을 감싸는 공통 모양. 성공은 `{success:true, data}`, 실패는 `{success:false, error:{...}}` |
| **`ApiError`** | 프론트가 실패 봉투를 받아 던지는 예외 객체. `code`·`status`·`requestId` 를 들고 있다 |

## 1. 왜 이 작업이 필요했나

백엔드 `-232` 가 오류마다 UUID 를 만들어 **두 곳에 같은 값**을 넣는다.

```ts
// be/src/common/filters/all-exceptions.filter.ts:52
const requestId = randomUUID();

this.logger.error({ requestId, status, code }, 스택)                       // 서버 로그
res.json({ success: false, error: { code, message, details, requestId } }) // 사용자 응답
```

목적은 하나다. **"요청을 처리하지 못했습니다" 라고만 뜨는 오류의 정체를 서버 로그에서
정확히 찾는 것.** 같은 시간대 수백 건 중 어느 것인지 알 방법이 이것뿐이다
(5xx 는 보안상 내부 메시지를 안 보여준다).

**그런데 프론트가 받아만 두고 버렸다.**

```
client.ts:100   requestId: payload.error.requestId   ← 파싱해서
client.ts:45    this.requestId = extra.requestId     ← ApiError 에 담는데
                                                      ← 화면에 표시하는 코드 0줄
```

사용자가 볼 수 없으면 알려줄 수도 없다. **백엔드가 UUID 를 만들어 로그에 남기는 수고가
통째로 헛일**이었다.

## 2. 구조 — 무엇이 어디에 생겼나

```
fe/src/
├─ app/
│  ├─ types.ts                                   [수정] ApiFailure.requestId → required
│  └─ api/
│     └─ errorView.ts                            [신규] unknown → { message, requestId? }
└─ features/
   ├─ betting-events/components/
   │  ├─ AdminEventList.tsx                      [수정] 상태 string → ErrorView + 표시
   │  └─ AdminEventCreate.tsx                    [수정] 같음
   └─ auth/components/
      └─ SignupSignatureStep.tsx                 [수정] 같음
```

**값이 흐르는 길**

```
BE 예외 필터가 UUID 생성
   → 응답 봉투 error.requestId
      → client.ts 가 파싱해 ApiError 에 담음
         → toErrorView(cause) 가 { message, requestId } 로 변환   ← 이번에 추가
            → 화면이 "오류 번호: ..." 렌더                          ← 이번에 추가
```

**`LoginPage` 는 제외했다** (§3-4).

## 3. 파일별로 무엇을 왜 그렇게 썼나

### 3-1. 문제의 뿌리 — 컴포넌트가 `ApiError` 를 버리고 있었다

고치기 전, 오류를 보여주는 곳이 전부 같은 모양이었다.

```ts
setError(cause instanceof Error ? cause.message : '폴백 문구')
                                  ↑ 메시지 문자열만 꺼내고 ApiError 객체를 버린다
```

`client.ts` 가 애써 담아 둔 `requestId` 가 **여기서 사라졌다.** 그래서 "표시를 추가" 하는
것만으로는 안 되고, **오류 상태의 타입부터 바꿔야** 했다.

### 3-2. `app/api/errorView.ts` [신규]

```ts
export type ErrorView = { message: string; requestId?: string }

export function toErrorView(cause: unknown, fallback: string): ErrorView {
  if (cause instanceof ApiError) {
    return { message: cause.message, requestId: cause.requestId }
  }
  return { message: cause instanceof Error ? cause.message : fallback }
}
```

**컴포넌트가 아니라 순수함수다.** 티켓에서 미룬 "공용 오류 **컴포넌트**" 와 다르다 —
마크업은 여전히 각 화면이 자기 스타일로 그리고, `instanceof ApiError` 라는 지식만 한 곳에
모은다. 소비자가 3곳이라 추상화 근거가 있다.

**이걸 안 두면** 화면마다 같은 분기를 다시 쓰게 되고, 한 곳이라도 빠뜨리면 그 화면에서만
오류 번호가 조용히 사라진다.

`requestId` 는 **optional 로 남겼다.** 없는 경우가 실제로 많다.

| 오류 | `requestId` |
|---|---|
| 서버가 낸 에러 응답 | ✅ |
| `NETWORK_ERROR` — 서버에 닿지 못해 응답 자체가 없음 | ❌ |
| `UNEXPECTED_RESPONSE` — 봉투가 아닌 응답 (nginx 502 등) | ❌ |
| `WalletError` — MetaMask 쪽이라 서버와 무관 | ❌ |
| 목업 어댑터가 던지는 `ApiError` | ❌ |

### 3-3. 표시 3곳

```tsx
<p className="text-sm text-red-700">{error.message}</p>
{error.requestId === undefined ? null : (
  <p className="mt-1 text-xs break-all text-red-600">오류 번호: {error.requestId}</p>
)}
```

**`break-all` 을 준다.** UUID 는 36글자 한 덩어리라 좁은 화면에서 넘친다 (375px 확인함).

**없으면 아예 안 그린다.** "오류 번호: undefined" 는 아무것도 안 보여주는 것보다 나쁘다.

**마크업을 공용 컴포넌트로 빼지 않았다.** 화면마다 오류 표시 모양이 다르다 — 목록은 빨간
박스 + "다시 시도" 버튼, 생성 폼과 서명 단계는 한 줄. 지금 합치면 추측으로 짜게 된다.

### 3-4. `LoginPage` 는 일부러 제외했다 (열린 질문 Q1 → A안)

로그인 화면은 **아이디 존재 여부를 숨기려고 고정 문구**를 쓴다.

```ts
setErrorMessage('아이디 또는 비밀번호를 확인해 주세요.')   // 서버 메시지를 안 쓴다
```

백엔드는 401 에도 `requestId` 를 붙이므로, 그대로 표시하면 **비밀번호를 잘못 친 사용자에게
"오류 번호: a3f2-..." 가 뜬다.**

오류 번호는 *"우리 쪽 문제일 수 있으니 이 번호로 문의하세요"* 라는 뜻이다.
**비밀번호 오타는 우리 쪽 문제가 아니다.** 사용자가 스스로 고칠 수 있는 실패에 문의용
번호를 주면, 고칠 수 있는 일을 문의하게 만든다.

그래서 `LoginPage` 는 상태 타입도 그대로(`string`) 두었고, **변경 대상이 4곳에서 3곳이 됐다.**

### 3-5. `app/types.ts` — `ApiFailure.error.requestId` 를 required 로

```ts
// 전
requestId?: string
// 후
requestId: string
```

**이건 문서 효과가 대부분이다.** 타입스크립트 타입은 실행 시점에 사라지므로 값이 실제로
오는지 검사해 주지 않고, 봉투를 파서로 검증하지도 않는다. 그래도 "백엔드가 항상 보낸다"
는 사실을 타입에 못 박아 두는 값어치는 있다.

주석도 갱신했다 — 예전 주석은 *"백엔드 확정 전까지 optional 로 둔다"* 였다.

## 4. 검증 결과

**목업은 `requestId` 를 주지 않는다.** 실제 서버 응답을 흉내 내기 위해 브라우저에서
`window.fetch` 를 가로챘다. `fetch` 는 전역이라 앱 코드가 그대로 그 응답을 받는다 —
모듈을 바꿔치기하는 방식보다 실제 경로에 가깝다.

| # | 확인 | 방법 | 결과 |
|---|---|---|---|
| 1 | **네트워크 차단** | BE 를 안 띄운 상태로 `http` 어댑터 | "서버에 연결할 수 없습니다." + **오류 번호 없음**, 화면 정상 ✅ 완료 기준 2 |
| 2 | **서버 오류 (requestId 있음)** | 500 봉투 주입 | **"오류 번호: a3f2c81d-9b47-4e6a-8f12-7c4d5e9a1b23"** 표시 ✅ 완료 기준 1 |
| 3 | 서버 오류 (requestId 없음) | 같은 500 에서 필드만 제거 | 오류 번호 줄이 **아예 안 그려짐** ("undefined" 아님) |
| 4 | 375px 반응형 | 뷰포트 375 | 한 줄에 들어감, **가로 스크롤 안 생김** (문서 너비 = 375) |
| 5 | `AdminEventCreate` | 폼 채우고 제출, 500 주입 | 오류 번호 표시됨 |
| 6 | `toErrorView` 4가지 입력 | 콘솔에서 직접 호출 | 아래 표 |
| 7 | 목업 원복 | `.env` 되돌리고 재실행 | 이벤트 5건 정상, 오류 없음 |
| 8 | 정적 검사 | `typecheck` · `oxlint` · `fe:build` · `prettier` | 전부 통과 |

**6번 상세** — `toErrorView` 순수함수 직접 호출

| 입력 | 결과 |
|---|---|
| `ApiError('INTERNAL_ERROR', 500, requestId 있음)` | `{ message: '요청을 처리하지 못했습니다…', requestId: 'a3f2c81d-9b47-4e6a' }` |
| `ApiError('NETWORK_ERROR', 0)` | `{ message: '서버에 연결할 수 없습니다.' }` — requestId 없음 |
| `WalletError(USER_REJECTED)` | `{ message: '지갑 연결을 취소했습니다.' }` — requestId 없음 |
| `'그냥 문자열'` (Error 아님) | `{ message: '서명을 받지 못했습니다.' }` — 폴백 |

검증 후 `fe/.env` 는 원래대로(`VITE_BETTING_EVENTS_ADAPTER=mock`) 복구했다.

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. ❌ 실제 백엔드와 대조하지 못했다

계획서 §4 의 4번 — *"화면의 UUID 로 BE 콘솔 로그를 검색해 같은 값이 있는지 확인"* — 을
**못 했다.** Docker Desktop 이 꺼져 있어 `pnpm infra:up` 이 실패한다.

```
failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine
```

**대신 확인한 것**: 백엔드 소스를 직접 읽어 같은 `requestId` 변수가 로그와 응답에 함께
들어가는 것을 확인했다(`all-exceptions.filter.ts:52·84·88·93`). 프론트 쪽 경로는 위 검증으로
전부 확인했다.

**남는 위험은 "봉투 모양이 내가 흉내 낸 것과 다를 가능성"** 인데, `-232` 의 코드를 보고
그대로 만들었으므로 낮다. 그래도 **BE 를 띄울 수 있을 때 한 번 대조하는 것을 권한다.**

### 5-2. `SignupSignatureStep` 은 담당자가 실기기로 확인했다

지갑(MetaMask)이 필요한 화면이라 브라우저 자동화로는 끝까지 못 갔다. 대신 그 화면이 쓰는
`toErrorView` 를 직접 호출해 네 경우를 확인했고(검증 6), **실제 MetaMask 로 서명을 거부하는
경로는 담당자가 확인했다 — "서명을 취소했습니다." 만 뜨고 오류 번호는 나오지 않았다.**

지갑 오류(`WalletError`)는 서버와 무관해 `requestId` 가 없으므로 이것이 의도한 동작이다.

**서버 오류 경로(논스 발급 실패 등)는 이 화면에서 재현하지 못했다.** 백엔드를 띄워야 하고,
같은 마크업을 쓰는 다른 두 화면에서는 확인했다.

### 5-3. 성공 응답은 추적할 수 없다

`requestId` 를 만드는 곳이 **예외 필터**라 성공 응답에는 없다(확인함).
"이벤트를 만들었는데 목록에 안 보인다" 같은 **오류가 아닌 이상 상황**은 이걸로 못 찾는다.

지금은 이게 맞다 — BE 주석도 *"두 번째 소비자가 생기면 그때 미들웨어로 올린다"* 고 적어 뒀다.

### 5-4. 보고 — BE 문서가 낡았다

`docs/ARCHITECTURE.md:166`

> `error.requestId` 는 아직 없습니다 — S15P21A503-232 에서 붙습니다.

**`-232` 는 머지됐다.** BE 담당 문서라 고치지 않았다. 담당자(이예준)에게 전달이 필요하다.

### 5-5. 하지 않은 것 (계획대로)

- 공용 오류 **컴포넌트** 추출 — 티켓 명시 A안. 3곳에 붙여 본 결과 모양이 서로 달라
  지금 합치면 추측이 된다. 별도 티켓이 적절하다
- 성공 응답에 `requestId` 붙이기 — BE 몫
- `X-Request-Id` 요청 헤더 — `docs/api_convention.md` 가 "쓰지 않는다" 로 확정
- `ApiError.requestId` 를 required 로 — 클라이언트 생성 오류에는 없다
- 오류 번호 복사 버튼 — 지금은 과하다
