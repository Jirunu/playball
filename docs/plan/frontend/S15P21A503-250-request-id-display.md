# [S15P21A503-250] 오류 화면에 requestId 노출 작업 계획

- **티켓**: [S15P21A503-250](https://ssafy.atlassian.net/browse/S15P21A503-250) — `[FE] 오류 화면에 requestId 노출`
- **브랜치**: `feature/S15P21A503-250-request-id-display`
- **담당**: 임지영
- **상위 에픽**: [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비`
- **관련**: [S15P21A503-232](https://ssafy.atlassian.net/browse/S15P21A503-232) `[BE] 에러 응답 requestId 생성과 로그 연동` (완료)
- **스토리 포인트**: 3

**완료 기준 (티켓 원문)**

1. 서버가 낸 오류 화면에서 requestId 를 눈으로 읽을 수 있다
2. 네트워크를 끊었을 때 오류 번호 없이도 화면이 정상 동작한다

---

## 1. 왜 이 작업이 필요한가

백엔드가 오류마다 UUID 를 만들어 **서버 로그와 사용자 응답 양쪽에 같은 값**을 넣는다.

```ts
// be/src/common/filters/all-exceptions.filter.ts:52
const requestId = randomUUID();

this.logger.error({ requestId, status, code }, 스택)                       // 서버 로그
res.json({ success: false, error: { code, message, details, requestId } }) // 응답
```

목적은 하나다. **사용자가 알려 준 번호로 서버 로그를 정확히 찾는 것.**

> "요청을 처리하지 못했습니다" 라고만 뜨면, 같은 시간대 수백 건 중 어느 것인지 알 수 없다.
> 5xx 는 보안상 내부 메시지를 안 보여주므로 단서가 더 없다.

**그런데 프론트가 받아만 두고 안 쓴다.**

```
client.ts:100   requestId: payload.error.requestId   ← 파싱해서
client.ts:45    this.requestId = extra.requestId     ← ApiError 에 담는데
                                                      ← 화면에 표시하는 코드 0줄
```

**사용자가 볼 수 없으면 알려줄 수도 없다.** 백엔드가 UUID 를 만들어 로그에 남기는 수고가
통째로 헛일이 된다.

## 2. 현재 상태

### 표시만 붙이면 끝이 아니다 — 컴포넌트가 `ApiError` 를 버린다

오류를 보여주는 4곳이 전부 같은 모양이다.

```ts
setError(cause instanceof Error ? cause.message : '폴백 문구')
                                  ↑ 메시지 문자열만 꺼내고 ApiError 객체를 버린다
```

`client.ts` 가 애써 담아 둔 `requestId` 가 **여기서 사라진다.**

| # | 파일 | 줄 | 상태 변수 | 폴백 문구 |
|---|---|---|---|---|
| 1 | `betting-events/components/AdminEventList.tsx` | 38 | `error` | 이벤트 목록을 불러오지 못했습니다. |
| 2 | `betting-events/components/AdminEventCreate.tsx` | 245 | `submitError` | 이벤트를 생성하지 못했습니다. |
| 3 | `auth/components/LoginPage.tsx` | 34 | `errorMessage` | (고정 문구, 아래 참고) |
| 4 | `auth/components/SignupSignatureStep.tsx` | 112 | `error` | 서명을 받지 못했습니다. |

### `requestId` 가 **없는** 오류도 많다

| 오류 | `requestId` |
|---|---|
| 서버가 낸 에러 응답 | ✅ 있음 |
| `NETWORK_ERROR` (서버에 못 닿음) | ❌ 없음 — 응답 자체가 없다 |
| `UNEXPECTED_RESPONSE` (JSON 이 아님, nginx 502 등) | ❌ 없음 |
| `WalletError` (MetaMask 거부·네트워크 불일치) | ❌ 없음 — 서버와 무관 |
| 목업 어댑터가 던지는 `ApiError` | ❌ 없음 |

**그래서 `ApiError.requestId` 는 계속 optional 이어야 한다.** 화면도 없을 때를 견뎌야 한다
(완료 기준 2번).

### 성공 응답에는 안 붙는다

`requestId` 를 만드는 곳이 **예외 필터**다. 성공 응답 인터셉터에는 없다(확인함).
"이벤트를 만들었는데 목록에 안 보인다" 같은 **오류 아닌 이상 상황은 추적할 수 없다.**

지금은 이게 맞다 — BE 주석도 *"두 번째 소비자가 생기면 그때 미들웨어로 올린다"* 고 적어 뒀다.

## 3. 무엇을 할 것인가

### 3-1. `app/types.ts` — `ApiFailure.error.requestId` 를 required 로

```ts
// 전
// requestId 는 컨벤션상 모든 에러 응답에 있지만 백엔드 확정 전까지 optional 로 둔다.
requestId?: string

// 후
requestId: string
```

주석도 "`-232` 가 붙였다" 로 갱신한다.

> ⚠️ **이건 문서 효과가 대부분이다.** 타입스크립트 타입은 실행 시점에 사라지므로 값이
> 실제로 오는지 검사해 주지 않는다. 봉투를 파서로 검증하지도 않는다.
> **실제 이득은 3-2·3-3 이다.**

### 3-2. `app/api/errorView.ts` [신규] — `unknown` 을 화면용 오류로

4곳이 같은 판별을 반복하게 두지 않는다.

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
마크업은 여전히 각 화면이 자기 스타일로 그린다. `instanceof ApiError` 지식만 한 곳에 모은다.

소비자가 4곳이라 추상화 근거가 충분하다 (*"한 번 쓰는 코드에 추상화를 만들지 않는다"* 의 반대편).

### 3-3. 4곳의 오류 상태를 `string` → `ErrorView` 로

```ts
// 전
const [error, setError] = useState<string | null>(null)
setError(cause instanceof Error ? cause.message : '이벤트 목록을 불러오지 못했습니다.')

// 후
const [error, setError] = useState<ErrorView | null>(null)
setError(toErrorView(cause, '이벤트 목록을 불러오지 못했습니다.'))
```

표시부에 한 줄을 더한다.

```tsx
<p className="text-sm text-red-700">{error.message}</p>
{error.requestId !== undefined && (
  <p className="mt-1 text-xs break-all text-red-600">오류 번호: {error.requestId}</p>
)}
```

**`break-all` 을 준다.** UUID 는 36글자 한 덩어리라 좁은 화면에서 넘친다.

**`requestId` 가 없으면 아예 안 그린다.** "오류 번호: undefined" 는 더 나쁘다.

### 3-4. 마크업은 4곳에 각각 쓴다 (공용 컴포넌트 안 만듦)

티켓에 명시한 A안이다. 화면마다 오류 표시 모양이 다르다.

| 화면 | 지금 모양 |
|---|---|
| `AdminEventList` | 빨간 박스 + "다시 시도" 버튼 |
| `AdminEventCreate` | 폼 안의 한 줄 |
| `LoginPage` | 폼 안의 한 줄 |
| `SignupSignatureStep` | 안내문 아래 한 줄 |

**넷을 하나로 합치려면 지금은 추측으로 짜야 한다.** 붙여 보고 나서 공통점이 드러나면
그때 별도 티켓으로 뺀다.

## 4. 검증

`VITE_AUTH_ADAPTER=mock` 이라 목업은 `requestId` 를 안 준다. **실제 백엔드를 띄워서**
확인하는 것이 이 티켓의 핵심이다.

| # | 단계 | 확인 방법 | 기대 |
|---|---|---|---|
| 1 | 백엔드 기동 | `pnpm infra:up` → `pnpm dev` | `localhost:3000` 응답 |
| 2 | `VITE_AUTH_ADAPTER=http` 로 전환 후 재시작 | | |
| 3 | **로그인 실패** | 없는 아이디로 로그인 | 오류 문구 + **오류 번호 표시** |
| 4 | 서버 로그 대조 | 화면의 UUID 로 BE 콘솔 검색 | **같은 값이 로그에 있다** ✅ 완료 기준 1 |
| 5 | 네트워크 차단 | BE 를 끄고 로그인 | "서버에 연결할 수 없습니다" + **오류 번호 없음**, 화면 정상 ✅ 완료 기준 2 |
| 6 | 목업으로 되돌림 | `VITE_AUTH_ADAPTER=mock` | 기존과 동일하게 동작 |
| 7 | 지갑 오류 | MetaMask 서명 거부 등 | 오류 번호 없이 문구만 |
| 8 | 좁은 화면 | 375px 에서 오류 번호 | 줄바꿈되고 넘치지 않음 |
| 9 | 기존 화면 | 4곳 정상 렌더 | 회귀 없음 |
| 10 | 정적 검사 | `typecheck` · `lint` · `fe:build` | 통과 |

**4번이 이 티켓의 존재 이유다.** 화면 번호와 서버 로그가 실제로 이어지는지 확인한다.

## 5. 하지 않을 것

- **공용 오류 컴포넌트 추출** — 티켓에 명시한 A안. 별도 티켓
- **성공 응답에 `requestId` 붙이기** — BE 몫이고 아직 필요 없다
- **`X-Request-Id` 요청 헤더 전송** — `docs/api_convention.md` 가 "쓰지 않는다" 로 확정
- **`ApiError.requestId` 를 required 로** — 클라이언트 생성 오류에는 없다
- **오류 번호 복사 버튼** — 지금은 과하다. 필요해지면 그때
- **`docs/ARCHITECTURE.md:166` 수정** — BE 문서다. 보고만 한다 (§6)

## 6. 보고 — BE 문서가 낡았다

`docs/ARCHITECTURE.md:166`

> `error.requestId` 는 아직 없습니다 — S15P21A503-232 에서 붙습니다.

**`-232` 는 머지됐다.** BE 담당 문서라 이 티켓에서 고치지 않는다. 담당자(이예준)에게 전달한다.

## 7. 열린 질문 — 모두 결정됨 (2026-09-02)

> **Q1 → A** (로그인 실패에는 오류 번호를 보여주지 않는다 → 변경 대상 **3곳**) ·
> **Q2 → "오류 번호"**. 사용자 결정.

### Q1. 로그인 실패에도 오류 번호를 보여줄까요?

`LoginPage` 는 **아이디 존재 여부를 숨기려고 고정 문구**를 씁니다.

```ts
// 서버 메시지를 쓰지 않는다 — 인증 실패 사유가 새면 안 되므로
setErrorMessage('아이디 또는 비밀번호를 확인해 주세요.')
```

백엔드는 401 에도 `requestId` 를 붙입니다. 그대로 표시하면 **비밀번호를 잘못 친 사용자에게
"오류 번호: a3f2-..." 가 뜹니다.**

| 안 | 내용 | 대가 |
|---|---|---|
| **A (권장)** | 로그인 실패에는 **표시하지 않는다** | 규칙이 "화면마다 판단" 이 되어 일관성이 약간 떨어짐 |
| B | 모든 오류에 표시 | 단순하지만, 흔한 사용자 실수에 UUID 를 보여줘 불필요하게 불안하게 만듦 |

**A 를 권합니다.** 오류 번호는 *"우리 쪽 문제일 수 있으니 이 번호로 문의하세요"* 라는
뜻입니다. **비밀번호 오타는 우리 쪽 문제가 아닙니다.** 사용자가 스스로 고칠 수 있는
실패에 문의용 번호를 주면, 고칠 수 있는 일을 문의하게 만듭니다.

> A 로 가면 `LoginPage` 는 상태 타입을 안 바꿔도 됩니다 (지금처럼 `string` 유지).
> 그러면 실제 변경 대상은 **3곳**이 됩니다.

### Q2. 문구를 "오류 번호" 로 할까요?

| 후보 | 느낌 |
|---|---|
| **오류 번호** (권장) | 가장 평이함 |
| 요청 번호 | `requestId` 직역이지만 사용자에겐 "요청" 이 모호 |
| 오류 코드 | ❌ `INVALID_REQUEST` 같은 `code` 와 혼동됨 |

**"오류 번호"** 를 권합니다. `code` 와 헷갈리지 않고 문의할 때 부르기 쉽습니다.
