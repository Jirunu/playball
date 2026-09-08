# [S15P21A503-281] 이벤트 생성 실패 시 재시도 처리 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-281](https://ssafy.atlassian.net/browse/S15P21A503-281) `[FE] 이벤트 생성 실패 시 재시도 처리` |
| 브랜치 | `feature/S15P21A503-281-event-creation-retry` (`origin/develop` `9f85fbe` 기준) |
| 계획서 | [`docs/plan/fe/S15P21A503-281-event-creation-retry.md`](../../plan/fe/S15P21A503-281-event-creation-retry.md) |
| 담당 | 이현우 (FE) |
| 상위 에픽 | [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) `[DEV] 1.1 관리자가 예측 주제를 생성할 수 있다.` |

**한 줄 결과** — 이벤트 생성 실패가 네트워크·HTTP 5xx일 때만 기존 목록 오류 블록과 같은
`다시 시도` 버튼을 보여주고, 400 검증 실패·401/403 인증 및 권한 오류 등에는 사유만
표시하도록 구분했다. 모든 재제출은 기존 폼 제출 경로와 중복 클릭 잠금을 그대로 사용한다.

## 0. 개념 정리

### 재시도 가능한 오류

같은 입력을 다시 보내면 성공할 가능성이 있는 일시적 실패다. 이번 티켓에서는 Jira와 작업
가이드가 지정한 두 경우로만 한정했다.

- 브라우저가 서버에 연결하지 못한 네트워크 오류
- 서버가 요청을 받았지만 정상 처리하지 못한 HTTP 500–599 오류

반대로 400 검증 실패는 입력을 고쳐야 하고, 401/403은 인증·권한을 해결해야 한다. 같은 요청을
그대로 다시 보내도 결과가 달라지지 않으므로 오류 블록 안에 재시도 버튼을 두지 않는다.

### `ApiError`와 `ErrorView`

`ApiError`는 공용 HTTP 계층이 만든 기술 정보다. 오류 코드, HTTP 상태, 서버 메시지와 선택적인
요청 추적 번호를 가진다. `ErrorView`는 그중 화면이 표시할 메시지와 오류 번호만 남긴다.

이번 변경은 이 두 책임을 합치지 않았다. `ErrorView`의 모양을 바꾸는 대신 잡힌 오류가 일시적
오류인지 묻는 작은 판별 함수를 같은 모듈에 추가하고, 생성 화면에서만 판별 결과를 상태로
보관한다.

## 1. 구조 — 무엇이 어디에 생겼는가

```text
S15P21A503/
├─ fe/src/
│  ├─ app/api/
│  │  └─ errorView.ts                         [수정] 재시도 가능 오류 판별
│  └─ features/betting-events/components/
│     └─ AdminEventCreate.tsx                 [수정] 조건부 재시도 오류 블록
└─ docs/
   ├─ plan/fe/
   │  └─ S15P21A503-281-event-creation-retry.md [신규] 승인받은 구현 계획
   └─ result/fe/
      └─ S15P21A503-281-event-creation-retry.md [신규] 현재 결과 문서
```

오류가 화면까지 흐르는 경로는 다음과 같다.

```text
fetch 실패 또는 HTTP 오류
        │
        ▼
client.ts ── ApiError(code, status, message, requestId)
        │
        ├─ toErrorView ─────────────▶ 문구 + 오류 번호
        │
        └─ isRetryableError ────────▶ 네트워크 또는 500–599인가?
                                      │
                                      ▼
AdminEventCreate ── true  → 오류 블록 + 다시 시도
                 └─ false → 오류 블록 + 사유만
```

최신 `origin/develop`에는 S15P21A503-235가 이미 병합되어 있다. 그 변경을 포함한 기준 커밋에서
작업했으며, 281은 현재 `AdminEventList.tsx`의 오류 블록만 표시 기준으로 확인했다.
`AdminPendingEventList.tsx`와 pending 라우트는 수정하지 않았다.

## 2. 코드 — 무엇을 왜 그렇게 썼는가

### 2-1. `app/api/errorView.ts`

다음 조건만 재시도 가능으로 판정한다.

```ts
export function isRetryableError(cause: unknown): boolean {
  if (!(cause instanceof ApiError)) return false
  return cause.code === 'NETWORK_ERROR' || (cause.status >= 500 && cause.status < 600)
}
```

- 네트워크 실패는 HTTP 응답이 없어 status가 `0`이므로 오류 코드로 판정한다.
- 5xx는 서버가 표준 오류 봉투를 주든 nginx 502처럼 예상 밖 응답을 주든 실제 status로 판정한다.
- 판정 근거가 없는 `unknown`과 `ApiError`가 아닌 오류는 안전하게 `false`로 둔다.
- 429를 비롯한 다른 4xx, 자동 재시도와 백오프는 티켓 범위에 넣지 않았다.

`ErrorView` 타입과 `toErrorView` 반환값은 그대로다. 따라서 이 모듈을 사용하는 목록, 내 정보,
회원가입, 지갑 화면은 새 필드를 알 필요가 없고 기존 동작도 바뀌지 않는다.

### 2-2. `AdminEventCreate.tsx`

생성 화면에서만 사용하는 오류 상태를 다음처럼 확장했다.

```ts
type SubmitError = ErrorView & { canRetry: boolean }
```

catch 시점에 화면용 오류와 판정 결과를 함께 저장한다. 폼 상태를 바꾸는 코드는 추가하지 않아
제목·팀·선택지·시각·금액 입력은 실패 후에도 유지된다.

오류 컨테이너와 버튼은 최신 `AdminEventList.tsx`의 다음 패턴을 그대로 맞췄다.

- 컨테이너: `rounded-lg border border-failed bg-failed-bg p-6 text-center`
- 오류 문구: `text-body-sm ... text-failed`
- 오류 번호: `mt-1 text-body-sm break-all text-failed`
- 재시도 버튼: `border-failed`, `bg-n-0`, `text-failed`, navy 3px focus ring

재시도 버튼은 `type="submit"`이다. 별도 API 호출이나 별도 제출 함수를 만들지 않고 기존
`<form onSubmit={handleSubmit}>`으로 돌아간다. 그래서 재시도에도 아래 방어가 동일하게 적용된다.

1. 현재 폼 값 검증
2. 첫 오류 필드로 초점 이동
3. `submitLockRef.current`를 이용한 React state 반영 전 연속 클릭 차단
4. `isSubmitting`을 이용한 버튼 비활성화와 `생성 중…` 표시
5. 동일한 adapter와 요청 매퍼 사용

검증 실패·권한 오류에는 `canRetry`가 `false`이므로 오류 블록 안의 `다시 시도` 버튼이
렌더링되지 않고 서버가 제공한 사유와 오류 번호만 남는다. 폼의 원래 `이벤트 생성` 버튼은
입력을 수정한 뒤 다시 제출할 수 있도록 유지했다.

### 2-3. 변경하지 않은 경계

- `client.ts`: 오류 코드·status·message·requestId를 이미 보존하므로 변경하지 않았다.
- adapter/API/model: 생성 요청과 응답 계약을 바꾸지 않았다.
- mock adapter: 기존 `ERROR...` 제목의 400 검증 실패 경로를 그대로 유지했다.
- `AdminEventList.tsx`: 표시 모양의 기준으로만 읽었고 동작과 클래스를 수정하지 않았다.
- S15P21A503-235 pending 화면과 `buttonStyles` 공용화, 작업 가이드는 수정하지 않았다.

## 3. 검증 결과

### 3-1. 정적 검증 — 각 1회

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe lint` | ✅ 통과 — oxlint 오류·경고 없음 |
| `pnpm --filter fe typecheck` | ✅ 통과 — `tsc -b` 오류 없음 |
| `git diff --check` | ✅ 통과 — 공백 오류 없음 |

worktree에 의존성이 없어 검증 전에 `pnpm install --frozen-lockfile`을 실행했다. 기존 lockfile을
그대로 사용했고 `pnpm-lock.yaml` 변경은 없다. 생성된 `node_modules`와 `packages/shared/dist`는
gitignore 대상이며 변경 파일 목록에 포함되지 않는다.

### 3-2. 코드 경계 확인

| 확인 항목 | 결과 |
|---|---|
| 네트워크 오류 | ✅ `NETWORK_ERROR` 코드일 때만 재시도 가능 |
| HTTP 5xx 경계 | ✅ `500 <= status < 600`일 때 재시도 가능 |
| 400·401·403·429 | ✅ 5xx 조건 밖이므로 재시도 불가 |
| 알 수 없는 오류 | ✅ `ApiError`가 아니면 재시도 불가 |
| 입력값 유지 | ✅ 실패 catch와 재시도 경로에 `setForm` 없음 |
| 연속 클릭 차단 | ✅ 기존 `submitLockRef` 경로를 재시도 버튼도 사용 |
| 목록 오류 모양 | ✅ `AdminEventList.tsx`의 컨테이너·오류 번호·버튼 클래스와 일치 |
| 235 pending 화면 | ✅ 변경 없음 |

### 3-3. 실행하지 못한 검증

- **브라우저 수동 검증** — 5173 포트를 기존 Node/Vite 프로세스(PID 19680)가 사용 중이었다.
  해당 서버가 제공하는 `errorView.ts`에는 이번 변경이 없어 다른 worktree 서버로 판단했다.
  프로젝트 규칙대로 포트를 바꾸지 않았고 사용자 프로세스를 임의 종료하지 않았다.
- **실제 5xx·403 응답 시나리오** — 현재 worktree 전용 서버를 띄우지 못했고 해당 응답을
  안정적으로 제공하는 연동 환경도 확인하지 못해 화면에서 클릭 검증하지 않았다.
- **`pnpm fe:build`** — 라우팅·Vite 설정·환경 변수·번들 경계를 바꾸지 않아 계획대로 실행하지
  않았다. typecheck는 통과했다.
- **프런트 단위 테스트** — `fe/package.json`에 테스트 스크립트가 없으며, 팀 합의 없이 테스트
  프레임워크를 추가하지 않는 규칙에 따라 새 도구를 도입하지 않았다.

## 4. 아직 안 끝난 것 / 남은 위험

### 4-1. 브라우저 수동 시나리오가 남았다

코드 분기와 타입 검사는 통과했지만 실제 화면에서 아래 항목은 확인하지 못했다.

- 네트워크 실패 후 입력값 유지와 `다시 시도` 버튼 노출
- mock 400 및 실제 403에서 재시도 버튼 미노출
- 실제 5xx에서 재시도 버튼 노출
- 긴 오류 문구·36자 오류 번호의 레이아웃과 키보드 focus
- 빠른 연속 클릭 시 생성 요청이 한 번만 전송되는지

5173 포트를 점유한 기존 개발 서버를 정리한 뒤 `VITE_BETTING_EVENTS_ADAPTER=mock/http` 환경에서
확인해야 한다. 이 미검증 항목은 S15P21A503-284의 관리자 생성 흐름 수동 검증과 함께 확인할 수
있지만, 그 티켓의 작업 가이드는 281 범위에서 변경하지 않았다.

### 4-2. 재시도 정책은 의도적으로 좁다

429는 잠시 기다리면 성공할 수 있지만 Jira 지침의 “네트워크·5xx”에 포함되지 않아 버튼을
표시하지 않는다. 429까지 넓히려면 `Retry-After` 처리와 사용자 안내를 함께 결정하는 별도 정책이
필요하다.

### 4-3. Jira 상태

계획서·코드·결과 문서는 승인된 커밋 단위로 정리했지만 아직 push·MR·merge 전이므로 티켓은
`진행 중`으로 유지한다. 머지 후 즉시 `완료`로 변경해야 한다.
