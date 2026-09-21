# [S15P21A503-829] 오류 문구 변환을 우회하는 자리에 문자열용 헬퍼를 준다 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-829](https://ssafy.atlassian.net/browse/S15P21A503-829) |
| **브랜치** | `feature/S15P21A503-829-error-message-helper` (`origin/develop` `ebf7aee5` 기준) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |
| **레이블 · 우선순위** | `FE` · Medium |
| **상태** | 티켓이 이미 `진행 중` 이었다 (전환 불필요) |

**완료 기준** (티켓 원문)

1. 다섯 줄이 `ApiError`·`WalletError` 가 아닌 오류의 원문을 화면에 내보내지 않는다
2. 문자열 하나가 필요한 자리가 쓸 수 있는 길이 생기고, **그것이 삼항식보다 짧다**
3. `ChargeConfirmPage` 의 `DUPLICATE`·`UNCERTAIN` 갈래가 그대로 동작한다
4. 같은 패턴이 다시 생기는 것을 막을 방법을 검토한다 (lint 규칙 가능 여부 포함, 불가능하면 왜인지 남긴다)

---

## 1. 왜 이 작업이 필요한가

[S15P21A503-821](https://ssafy.atlassian.net/browse/S15P21A503-821) 이 `toErrorView` 에
**"우리가 문구를 정한 오류(`ApiError`·`WalletError`)만 화면으로 내보내고 나머지는 `fallback`
을 쓴다"** 는 방어를 넣었다. 그런데 그 함수를 거치지 않는 자리가 남아 있어서, 거기서는
`Cannot read properties of undefined` 같은 내부 문구가 그대로 사용자에게 뜬다.

**부주의가 아니라 API 모양 불일치다.** `toErrorView` 는 객체(`{ message }`)를 돌려주는데,
남은 자리들은 전부 **문자열**을 쓴다.

```ts
// 위험한 길 (67자)
setError(cause instanceof Error ? cause.message : '요청을 처리하지 못했어요.')

// 안전한 길 (지금은 이것뿐, 54자)
setError(toErrorView(cause, '요청을 처리하지 못했어요.').message)
```

**위험한 길이 안전한 길보다 짧으면 반복된다.** `useState<string | null>` 로 오류 문구를 담는
화면이 지금도 여러 곳이라, 방어를 한 번 더 손으로 베껴 쓰게 두면 반드시 또 빠진다.

⚠️ `SignupWalletStep.tsx:71` 은 우회가 아니다. 2026-08-31 작성이고 `toErrorView` 는
2026-09-02 에 생겼다 — **헬퍼 이전 코드**라 마이그레이션이 안 된 것이다.

## 2. 현재 상태

### 2-1. 방어를 우회하는 자리 — 전수 조사

`grep -rn "cause instanceof Error" fe/src` 결과 **5줄**이다.

| 파일:줄 | 담는 곳 | 지금 fallback |
|---|---|---|
| `fe/src/features/auth/components/SignupWalletStep.tsx:71` | `useState<string \| null>` | `'지갑 상태를 확인하지 못했어요.'` |
| `fe/src/features/auth/components/SignupWalletStep.tsx:108` | 같은 state | `'요청을 처리하지 못했어요.'` |
| `fe/src/features/betting-events/components/AdminBettingEventCard.tsx:72` | `settlementError: string \| null` | `'결과 확정 요청을 보내지 못했습니다.'` |
| `fe/src/features/betting-events/components/AdminBettingEventCard.tsx:94` | `cancellationError: string \| null` | `'이벤트 취소 요청을 보내지 못했습니다.'` |
| `fe/src/features/point-charge/components/ChargeConfirmPage.tsx:45` | `SubmitError` 의 `RETRYABLE` 갈래 | `'충전 요청을 보내지 못했어요.'` |

> ⚠️ **티켓 본문의 줄 번호가 낡았다.** 티켓은 `AdminBettingEventCard.tsx:60, 82` 라고 적었지만
> 실제로는 `72, 94` 다. 또 티켓은 "다섯 줄" 이라면서 네 좌표만 적었는데, 빠진 다섯 번째가
> `SignupWalletStep.tsx:108` 이다. 좌표가 아니라 **패턴 기준으로 전수 처리**한다.

### 2-2. 이미 있는 것

`fe/src/app/api/errorView.ts` — `ErrorView` 타입, `isRetryableError`, `toErrorView`.
`toErrorView` 호출처는 30곳 남짓이고 전부 `ErrorView` 객체를 그대로 state 에 담는다.
객체가 필요 없는데 `.message` 를 떼어 쓰는 곳은 `MyProfilePage.tsx:130` 하나다.

## 3. 무엇을 할 것인가

### 3-1. `fe/src/app/api/errorView.ts` — 문자열용 짝 추가

```ts
export function toErrorMessage(cause: unknown, fallback: string): string {
  return toErrorView(cause, fallback).message
}
```

- **방어를 복제하지 않는다.** `toErrorView` 를 그대로 호출하므로 `ApiError`·`WalletError`
  통과 규칙이 한 벌로 남는다. `toErrorView` 를 고치면 이쪽도 같이 바뀐다.
- 이름은 `toErrorView` 와 짝을 이루게 `toErrorMessage` 로 한다. 시그니처도
  `(cause, fallback)` 로 같다 — 두 함수 중 무엇을 부르든 인자 순서를 다시 생각할 필요가 없다.
- **길이 확인** (같은 fallback 으로 `setError(...)` 한 줄 전체를 센 값):
  삼항식 **67자** > `toErrorView(...).message` **54자** > `toErrorMessage(...)` **49자**.
  **안전한 길이 가장 짧다** (완료 기준 2).

### 3-2. 호출처 5줄 교체

`SignupWalletStep.tsx:71, 108` / `AdminBettingEventCard.tsx:72, 94` —
`cause instanceof Error ? cause.message : '…'` → `toErrorMessage(cause, '…')`.
**문구는 그대로 둔다.**

`ChargeConfirmPage.tsx:45` — 🔴 **세 갈래 구조를 건드리지 않는다.**

```ts
function toSubmitError(cause: unknown): SubmitError {
  if (cause instanceof ApiError) {
    if (cause.status === 409) return { kind: 'DUPLICATE' }            // 그대로
    if (cause.status === 502 || cause.code === 'CHAIN_SEND_FAILED')
      return { kind: 'UNCERTAIN' }                                     // 그대로
    return { kind: 'RETRYABLE', message: cause.message }               // 그대로 (이미 좁혀짐)
  }
  return {
    kind: 'RETRYABLE',
    message: toErrorMessage(cause, '충전 요청을 보내지 못했어요.'),      // 이 줄만
  }
}
```

마지막 `return` 은 **`ApiError` 가 아닌 경우에만 도달**한다. 그래서 여기서 `toErrorMessage`
가 실제로 통과시키는 것은 `WalletError` 뿐이고, 그 밖의 `Error` 는 fallback 이 된다 — 이것이
이 티켓이 원한 변화다. `DUPLICATE`·`UNCERTAIN` 판정 경로는 한 글자도 바뀌지 않는다.

## 4. 판단 세 가지 — 여기서 확정한다

### 판단 1. `ChargeConfirmPage` 를 어떻게 고칠 것인가

**마지막 갈래의 문구 표현만 바꾼다** (3-2). `SubmitError` 의 세 갈래도, `toSubmitError` 의
분기 순서도 그대로 둔다.

근거: `UNCERTAIN` 은 "민팅이 나갔는지 알 수 없음" 이라 다른 실패와 뭉치면 사용자가 새 요청을
만들어 **이중 지급**이 난다. 그 판정은 전부 `ApiError` 분기 안에서 끝나고, 우리가 고칠 줄은
`ApiError` 가 아닌 경우의 문구 한 줄뿐이라 두 구조가 만나지 않는다.

### 판단 2. `AdminBettingEventCard` 의 두 줄

**정산 확정(72)과 취소(94)를 같은 모양으로 고친다.** 둘 다 `useState<string | null>` 에
직접 담고 fallback 문구만 다르다. 한쪽만 고칠 이유가 없고, 다르게 고치면 다음 사람이 두
방식 중 무엇이 맞는지 판단해야 한다.

### 판단 3. 같은 패턴을 막을 lint 규칙 — **넣지 않는다**

**실제로 확인한 사실** (`fe/.oxlintrc.json`, oxlint `1.80.0`, `configuration_schema.json` 조회):

- ❌ `no-restricted-syntax` — **oxlint 1.80.0 에 없다.** 스키마의 rule 목록에 존재하지 않는다.
  ESLint 에서 이 패턴을 잡는 표준 수단이 바로 이 규칙인데, 그게 없다.
- ✅ `no-restricted-properties` / `no-restricted-imports` / `no-restricted-globals` /
  `no-restricted-exports` — 있다.

`no-restricted-properties` 로 `{ object: "cause", property: "message" }` 를 막아 보는 것이
유일한 근사치다. **실제로 돌려 봤다** (임시 config, 저장소에 남기지 않음):

```
src/app/api/errorView.ts:37, 38                        ← 헬퍼 본체 (정상)
src/features/betting-events/lib/detailError.ts:61      ← ApiError 로 좁힌 뒤 (정상)
src/features/event-comments/hooks/useEventComments.ts:156  ← ApiError 로 좁힌 뒤 (정상)
src/features/event-comments/components/CommentComposer.tsx:201 ← ApiError 로 좁힌 뒤 (정상)
src/features/point-charge/components/ChargeConfirmPage.tsx:40  ← ApiError 로 좁힌 뒤 (정상)
+ 우리가 고칠 5줄
```

**규칙이 옳은 패턴과 틀린 패턴을 구분하지 못한다.** 위험한 것은 `.message` 접근이 아니라
`instanceof Error` 로 좁힌 것인데, 속성 이름만 보는 규칙은 `instanceof ApiError` 로 제대로
좁힌 코드까지 똑같이 막는다. 이 티켓의 5줄을 고치고 나면 **남는 경보는 전부 정상 코드**라,
규칙의 정확도가 0이 되고 억제 주석 6개만 남는다 (그중 3개는 이 티켓 범위 밖 파일이다).
그러면 규칙이 가르치는 것은 "헬퍼를 써라" 가 아니라 "disable 주석을 붙여라" 가 된다.

**결정: 규칙을 넣지 않는다.** 대신

- 검증한 config 원문과 오탐 목록을 **결과 문서에 남겨** 팀이 뒤집을 수 있게 한다.
- 예방은 **ergonomics** 로 한다 — 안전한 길을 가장 짧게 만드는 것(3-1)이 이 티켓의 본론이다.
- `toErrorMessage` 에 JSDoc 을 달아 `toErrorView` 옆에서 바로 눈에 띄게 한다.

> oxlint 의 `jsPlugins`(실험적 커스텀 JS 플러그인)로는 AST 패턴을 정확히 쓸 수 있다.
> 다만 실험적 기능 + 새 플러그인 파일이 필요해 `fe/AGENTS.md` 의 "새 도구는 승인 후" 에
> 걸린다. 결과 문서에 후속 제안으로만 적는다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 방어 우회가 남지 않았다 | `grep -rn "cause instanceof Error" fe/src` → **0건** |
| 타입·린트 | `pnpm --filter fe lint`, `pnpm --filter fe typecheck` 각 1회 |
| 죽은 번들 방지 | `infra/compose/fe.build.args` 의 `VITE_*` 를 export 한 뒤 `pnpm --filter fe build` |
| 헬퍼 동작 | node 로 `toErrorMessage` 를 직접 호출 — `ApiError` / `WalletError` / 순수 `Error` / 문자열 / `null` 5종 입력의 반환값 표 |
| `ChargeConfirmPage` 세 갈래 | `toSubmitError` 를 node 로 호출해 409 → `DUPLICATE`, 502·`CHAIN_SEND_FAILED` → `UNCERTAIN` 확인 |

## 6. 하지 않을 것

- ⛔ `fe/src/app/api/client.ts`, `fe/src/features/nft-cards/` — S15P21A503-827 이 동시 작업 중
- ⛔ `toErrorView` 의 기존 동작 변경 (`ApiError`·`WalletError` 통과, 나머지 fallback)
- ⛔ 화면 문구 변경 — 지금 fallback 으로 쓰이는 한국어를 그대로 둔다
- ⛔ `pnpm --filter fe format`
- ⛔ `MyProfilePage.tsx:130` (`toErrorView(...).message`) 마이그레이션 — 방어를 우회하는
  자리가 아니라 동작이 이미 옳다. 범위 밖이므로 **결과 문서에 보고만** 한다
- ⛔ `ChargeConfirmPage.tsx:40` 등 이미 `ApiError` 로 좁혀 둔 `cause.message`
- ⛔ 커밋 · push · MR

## 7. 열린 질문

- **판단 3을 뒤집을 것인가.** 억제 주석 6개를 감수하고라도 `no-restricted-properties` 를
  켜자는 판단이 가능하다. 그때 필요한 config 와 붙일 파일 목록은 결과 문서에 적어 둔다.
