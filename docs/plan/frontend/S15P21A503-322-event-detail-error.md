# S15P21A503-322 없는 이벤트 상세 오류 화면 처리 계획서

## 1. 작업 정보

- 티켓: [S15P21A503-322](https://ssafy.atlassian.net/browse/S15P21A503-322)
- 제목: [FE] 없는 이벤트 상세 오류 화면 처리
- 브랜치: `feature/S15P21A503-322-event-detail-error`
- 담당: 이현우
- 상위 에픽: [S15P21A503-93 — [DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.](https://ssafy.atlassian.net/browse/S15P21A503-93)
- 기준 HEAD: `5fa24ae` (origin/develop — 321 병합 후)
- 스토리 포인트: 2
- 작성일: 2026-09-07
- 단계: 계획 검토 대기. 코드 구현 전이며 Jira 상태는 `진행 중`으로 옮겼다.
- 티켓 완료 기준 원문: "없는 id 로 들어오면 빈 화면·무한 로딩이 아니라 오류 문구와 목록으로 돌아가는 길이 나온다. 없는 이벤트 · 통신 실패 · 응답 형식 오류가 서로 다른 문구로 구분된다."

## 2. 왜 필요한가

320이 상세 화면의 오류 처리를 이미 상당히 만들어 놨다. **이 티켓은 새로 만드는 일이 아니라
남은 구멍을 메우는 일이다.** 구멍이 두 가지인데 하나는 이 티켓 범위가 아니어서 떼어냈다.

핵심은 **오류 종류를 잘못 분류하고 있다**는 것이다. 응답 형식이 틀렸을 때 "다시 시도" 버튼이
나오는데, 서버 응답 모양이 잘못된 것이라 몇 번 눌러도 같은 결과다. 그리고 예상하지 못한
오류가 나면 **JavaScript 오류 메시지가 그대로 사용자 화면에 뜬다.**

## 3. 현재 상태 — 완료 기준의 어디까지 되어 있는가

### 320이 이미 만든 것

```ts
const status = cause instanceof ApiError ? cause.status : undefined
const error = toErrorView(cause, '이벤트 상세를 불러오지 못했습니다.')
if (status === 400) error.message = '이벤트 주소가 올바르지 않습니다.'
if (status === 404) error.message = '이벤트를 찾을 수 없습니다.'
setState({ kind: 'error', error, retryable: status !== 400 && status !== 404 })
```

| 완료 기준 | 현재 |
|---|---|
| 없는 id → 오류 문구 | ✅ 404 → "이벤트를 찾을 수 없습니다." |
| 목록으로 돌아가는 길 | ✅ 화면 상단 "이벤트 목록으로" 링크가 **상태 분기 밖에** 있어 오류 화면에도 항상 나온다 |
| 빈 화면이 아님 | ✅ 오류 카드 + 오류 번호(`requestId`) + 재시도 버튼 |
| 전역 404 로 보내지 않음 | ✅ 라우트가 `/events/:id` 라 `NotFound.tsx` 가 관여하지 않는다 |
| 없는 이벤트 vs 통신 실패 문구 구분 | ✅ 404 / `NETWORK_ERROR`("서버에 연결할 수 없습니다.") |
| 응답 형식 오류 문구 구분 | ⚠️ §4 참조 |
| 무한 로딩 아님 | ❌ **이 티켓 범위에서 뺐다** — §6 |

### 오류가 실제로 어디서 어떻게 나오는가 (전수 확인했다)

| # | 상황 | 던지는 곳 | 형태 |
|---|---|---|---|
| A | `/events/abc` · `/events/007` | `validateBettingEventId` | `ApiError('VALIDATION_FAILED', 400)` |
| B | 없는 이벤트 (http) | 서버 → `client.ts` | `ApiError('NOT_FOUND', 404)` |
| B' | 없는 이벤트 (mock) | `publicBettingEventsAdapter.ts:78` | `ApiError('NOT_FOUND', 404)` |
| C | 서버에 닿지 못함 | `client.ts` `fetch` catch | `ApiError('NETWORK_ERROR', 0)` |
| D | 5xx · 봉투 아닌 응답 | `client.ts` | `ApiError('INTERNAL_ERROR' \| 'UNEXPECTED_RESPONSE', 5xx)` |
| E | **200 인데 응답 모양이 틀림** | `publicBettingEventsApi.ts` 파서 8곳 | **`TypeError`** (`ApiError` 아님) |
| F | 예상하지 못한 버그 | 아무 곳 | 아무 `Error` |

## 4. 이 티켓의 실제 결정

### 4-1. 재시도 판정이 틀렸다 — 이미 있는 공용 함수를 쓴다

`status !== 400 && status !== 404` 는 **`ApiError` 가 아닌 오류에서 `status` 가 `undefined`**
가 되는 것을 놓친다. `undefined !== 400 && undefined !== 404` 는 `true` 다.

| 상황 | 지금 | 옳은 값 |
|---|---|---|
| E 응답 형식 오류 | 재시도 **표시** ❌ | 재시도 없음 — 같은 요청은 같은 결과다 |
| F 예상 못한 버그 | 재시도 **표시** ❌ | 재시도 없음 |
| 403 등 다른 4xx | 재시도 **표시** ❌ | 재시도 없음 |
| C 통신 실패 · D 5xx | 재시도 표시 ✅ | 그대로 |

**`errorView.ts` 에 이미 정확한 판정 함수가 있다.**

```ts
export function isRetryableError(cause: unknown): boolean {
  if (!(cause instanceof ApiError)) return false
  return cause.code === 'NETWORK_ERROR' || (cause.status >= 500 && cause.status < 600)
}
```

여섯 경우를 전부 옳게 가른다(A·B·E·F → `false`, C·D → `true`). `AdminEventCreate.tsx` 는 이미
이 함수를 쓴다. **상세 화면만 자기 방식을 쓰고 있었고, 그것이 이 결함의 원인이다.**

### 4-2. 예상하지 못한 오류 메시지가 사용자에게 그대로 나간다

`toErrorView` 는 `ApiError` 가 아니면 **`cause.message` 를 그대로 쓴다.**

```ts
return { message: cause instanceof Error ? cause.message : fallback }
```

파서가 던지는 문구는 한국어로 사용자가 읽을 만하다("이벤트 상세 응답 형식이 올바르지
않습니다."). 문제는 F다 — `Cannot read properties of undefined (reading 'x')` 같은 문구가
**오류 카드에 그대로 뜬다.**

**그래서 화면이 문구를 종류별로 정한다.** 개별 `Error` 의 메시지를 신뢰하지 않는다.

| 종류 | 문구 | 재시도 |
|---|---|---|
| 잘못된 주소 (A) | 이벤트 주소가 올바르지 않습니다. | 없음 |
| 없는 이벤트 (B) | 이벤트를 찾을 수 없습니다. | 없음 |
| 통신 실패 (C) | 서버에 연결할 수 없습니다. | **있음** |
| 서버 오류 (D) | `client.ts` 문구를 그대로 쓴다 | **있음** |
| 응답 형식 오류 (E·F) | 이벤트 정보를 읽을 수 없습니다. 잠시 후에도 같으면 관리자에게 알려주세요. | 없음 |

**E와 F를 한 문구로 묶는다.** 화면에서 둘을 구분할 방법이 없고(둘 다 `ApiError` 아닌 `Error`),
사용자가 할 수 있는 일도 같다. 완료 기준이 요구하는 "세 가지 구분"은 **없는 이벤트 · 통신 실패 ·
응답 형식 오류** 이고 이 표가 그것을 만족한다.

> `toErrorView` 를 고치지 않는다. 다른 화면들이 그 동작에 기대고 있고, 공용 함수의 의미를
> 바꾸는 것은 이 티켓 범위가 아니다. 화면이 자기 문구를 정하는 쪽으로 간다.

### 4-3. 분류를 순수 함수로 뽑는다

지금은 컴포넌트 안에 분기가 인라인으로 있다. 경우가 여섯이 되면 읽기 어렵고, **무엇보다
테스트할 수 없다.** `lib/odds.ts`(321) · `lib/pendingElapsed.ts` 와 같은 자리에 둔다.

```ts
// fe/src/features/betting-events/lib/detailError.ts
export type DetailError = { message: string; requestId?: string; retryable: boolean }
export function toDetailError(cause: unknown): DetailError
```

`requestId` 는 지금처럼 `ApiError` 에서만 나온다(250에서 정한 표시 규칙 유지).

## 5. 파일 단위 구현 계획

| 파일 | 변경 및 이유 |
|---|---|
| `fe/src/features/betting-events/lib/detailError.ts` (신규) | 잡은 `unknown` 을 `{ message, requestId?, retryable }` 로 분류한다. `ApiError` 와 `isRetryableError` 만 import 한다. 여섯 경우를 표(§4-2)대로 가른다 |
| `fe/src/features/betting-events/components/PublicEventDetail.tsx` | 인라인 분기를 `toDetailError(cause)` 호출로 바꾼다. `DetailState` 의 `error`·`retryable` 두 필드를 하나로 합친다. **렌더·조회·취소·성공 상태는 건드리지 않는다** |

새 API·어댑터·타입·의존성을 만들지 않는다. `errorView.ts`·`client.ts` 는 **고치지 않는다**.

### 오류 카드 자체는 바꾸지 않는다

320이 만든 카드(문구 · 오류 번호 · 재시도 버튼 · `border-failed` `bg-failed-bg`)를 그대로 쓴다.
목록 링크도 이미 상태 분기 밖에 있어 오류 화면에서 나온다. **완료 기준의 "목록으로 돌아가는
길" 은 새로 만들 것이 없다** — 이 계획에서 확인한 사실이다.

## 6. 하지 않을 것

- **무한 로딩(타임아웃)** — [S15P21A503-351](https://ssafy.atlassian.net/browse/S15P21A503-351)
  로 분리했다. `app/api/client.ts` 는 로그인·충전·관리자·목록·상세가 모두 지나는 공용 계층이고,
  체인 트랜잭션을 던지는 요청은 응답이 느려서 요청별 시간값 결정이 따로 필요하다. 완료 기준에
  "무한 로딩이 아니라" 가 있으므로 **이 티켓만으로는 그 문장을 다 채우지 못한다.** 결과 문서에
  명시한다
- `toErrorView`·`isRetryableError`·`client.ts` 수정 — 공용 계층이라 영향 범위가 다르다
- 다른 feature 파서의 `TypeError` 정리 (auth·charge·bets·admin) — 같은 패턴이지만 이 티켓은
  공개 상세 화면만이다
- 전역 `NotFound.tsx` 로 보내는 처리 — 티켓이 명시적으로 배제한다
- 오류 카드 디자인 변경, 자동 재시도, 오류 로그 전송
- 계획 확인 전 코드 구현, 별도 허락 없는 커밋·push·MR

## 7. 검증 계획

FE 전용 테스트 스크립트가 없다. 321과 같은 방식(Vite SSR 모듈 + Node `assert`, 저장소 밖에서
표준 입력 실행)을 쓰고 새 프레임워크를 추가하지 않는다.

| 단계 | 확인 방법 |
|---|---|
| 분류 함수 → 여섯 경우 | A `ApiError(VALIDATION_FAILED,400)` · B `ApiError(NOT_FOUND,404)` · C `ApiError(NETWORK_ERROR,0)` · D `ApiError(INTERNAL_ERROR,500)`·`ApiError(UNEXPECTED_RESPONSE,502)` · E `TypeError` · F 문자열 throw 를 각각 넣어 문구와 `retryable` 을 단언 |
| 재시도 판정 → 회귀 | **E·F·403 에서 `retryable === false`** 를 명시적으로 단언한다. 이것이 이 티켓의 핵심 결함이다 |
| 메시지 누출 → 확인 | `new TypeError('Cannot read properties of undefined')` 를 넣어 **그 문자열이 결과에 없는지** 단언한다 |
| 오류 번호 → 유지 | `requestId` 가 있는 `ApiError` 에서 그대로 실려 나오고, `ApiError` 아닌 오류에서는 `undefined` 인지 확인 |
| 실제 어댑터 → 연동 | mock 어댑터로 `getById('abc')`(400) · `getById('999')`(404) 를 실제 호출해 분류 결과를 확인한다 |
| 응답 형식 오류 → 실제 파서 | `parseBettingEventDetail` 에 필드가 빠진 객체를 넣어 나온 `TypeError` 를 분류에 흘려 재시도 없음·고정 문구를 확인한다 |
| 화면 배선 → 확인 | `PublicEventDetail` 모듈 로드와, 목록 링크가 상태 분기 밖에 있어 오류 상태에서도 렌더되는지 확인 |
| 브라우저 → 담당자 확인 | `/events/abc`(400) · `/events/999`(404). **통신 실패·형식 오류는 목업 모드에서 재현되지 않아** 브라우저로 확인할 수 없다 — 단위 검증으로 대신하고 결과 문서에 적는다 |
| MR 직전 → 정적 검사 | 저장소 루트에서 `pnpm --filter fe lint`, `pnpm --filter fe typecheck` 를 **각각 한 번** |
| 마무리 → diff 확인 | `git diff --check`, 범위 밖 파일·생성물·임시 파일·새 의존성 없음 확인 |

## 8. 착수 전 확인이 필요한 것

1. **§4-2 의 형식 오류 문구** — "이벤트 정보를 읽을 수 없습니다. 잠시 후에도 같으면 관리자에게
   알려주세요." 로 제안한다. 파서가 지금 던지는 문구("이벤트 상세 응답 형식이 올바르지
   않습니다.")를 그대로 쓰는 선택지도 있으나, 그러면 **F(예상 못한 버그)의 영문 오류 메시지를
   막을 수 없다.** 문구 자체에 다른 의견이 있으면 알려 주세요.
2. **완료 기준을 이 티켓만으로 다 채우지 못한다** — "무한 로딩이 아니라" 는 351이 담당한다.
   Jira 322 본문에 그 사실을 적어 둘지, 결과 문서에만 남길지 알려 주세요.

계획 확인 후 구현을 시작한다.
