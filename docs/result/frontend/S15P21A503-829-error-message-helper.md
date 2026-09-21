# [S15P21A503-829] 오류 문구 변환을 우회하는 자리에 문자열용 헬퍼를 준다 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-829](https://ssafy.atlassian.net/browse/S15P21A503-829) |
| **브랜치** | `feature/S15P21A503-829-error-message-helper` (`origin/develop` `ebf7aee5` 기준) |
| **계획서** | [`docs/plan/frontend/S15P21A503-829-error-message-helper.md`](../../plan/frontend/S15P21A503-829-error-message-helper.md) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |

**한 줄 요약** — `toErrorMessage(cause, fallback)` 를 `errorView.ts` 에 추가하고,
오류 방어를 우회하던 **5줄을 전부 교체**했다. `cause instanceof Error` 는 `fe/src` 에서 **0건**이다.
재발 방지 lint 규칙은 **oxlint 1.80.0 에서 정확히 표현할 수 없어 넣지 않았고**, 이유와
검증한 config 를 §5 에 남긴다.

---

## 0. 개념 정리

이 문서에 계속 나오는 세 가지를 먼저 잡는다.

| 용어 | 뜻 |
|---|---|
| `ApiError` | `fe/src/app/api/client.ts` 가 서버 오류 응답을 감싸 던지는 클래스. **`message` 가 우리가 정한 한국어**다 |
| `WalletError` | `fe/src/features/wallet/model/types.ts`. MetaMask 실패를 감싸며 `message` 가 우리가 쓴 한국어 안내다 |
| **fallback** | 위 둘 중 어느 것도 아닐 때 화면이 대신 보여 줄 문구. 호출처가 인자로 준다 |

핵심 규칙은 [S15P21A503-821](https://ssafy.atlassian.net/browse/S15P21A503-821) 이 정했다 —
**우리가 문구를 정한 오류(`ApiError`·`WalletError`)의 `message` 만 화면에 내보내고, 나머지
`Error` 는 `message` 를 버리고 fallback 을 쓴다.** 그래야 `Cannot read properties of
undefined` 같은 내부 문구가 사용자 눈앞에 뜨지 않는다.

## 1. 무엇이 문제였나

그 규칙은 `toErrorView(cause, fallback)` 안에 있는데, **그 함수를 거치지 않는 자리 5줄**이
남아 있었다. 전부 이 모양이다.

```ts
setError(cause instanceof Error ? cause.message : '요청을 처리하지 못했어요.')
//       └─ 어떤 Error 든 통과시킨다. 규칙이 뒤집혀 있다.
```

**부주의가 아니라 API 모양 불일치다.** `toErrorView` 는 객체 `{ message }` 를 돌려주는데,
이 자리들은 전부 문자열(`useState<string | null>`)을 담는다. 그래서 안전한 길을 쓰려면
`toErrorView(cause, f).message` 라고 써야 했고, **그게 위험한 삼항식보다 길었다.**

| 같은 `setError(...)` 한 줄의 길이 | 글자 수 |
|---|---|
| `cause instanceof Error ? cause.message : '…'` (위험) | 67 |
| `toErrorView(cause, '…').message` (안전, 기존) | 54 |
| **`toErrorMessage(cause, '…')` (안전, 새로 추가)** | **49** |

위험한 길이 제일 짧으면 반복된다. 그래서 **안전한 길을 가장 짧게** 만드는 것이 이 티켓이다.

## 2. 구조 — 무엇이 어디에 생겼나

```
fe/src/app/api/errorView.ts          ← ✚ toErrorMessage 추가 (방어의 유일한 출처)
        │
        │  toErrorMessage(cause, fallback) = toErrorView(cause, fallback).message
        │
        ├─► fe/src/features/auth/components/SignupWalletStep.tsx            (2줄 교체)
        ├─► fe/src/features/betting-events/components/AdminBettingEventCard.tsx (2줄 교체)
        └─► fe/src/features/point-charge/components/ChargeConfirmPage.tsx   (1줄 교체)
```

**방어는 여전히 한 벌이다.** `toErrorMessage` 는 판별을 새로 쓰지 않고 `toErrorView` 를
그대로 호출한다. `toErrorView` 의 통과 규칙을 고치면 두 함수가 같이 바뀐다.

| 화면이 담는 모양 | 쓰는 함수 |
|---|---|
| `useState<ErrorView \| null>` (객체) | `toErrorView` — 기존 30여 곳 그대로 |
| `useState<string \| null>` (문자열) | **`toErrorMessage`** — 이번에 생김 |

## 3. 코드 — 파일별로

### 3-1. `fe/src/app/api/errorView.ts` (+15줄)

```ts
export function toErrorMessage(cause: unknown, fallback: string): string {
  return toErrorView(cause, fallback).message
}
```

- 이름·인자 순서를 `toErrorView` 와 맞췄다. 둘 중 무엇을 부르든 `(cause, fallback)` 이라
  호출처가 다시 생각할 것이 없다.
- 본문이 한 줄인 함수를 왜 만드는지를 JSDoc 에 적어 뒀다 — **"짧아서 만든다"** 가 근거라
  적어 두지 않으면 다음 사람이 "얇으니 지우자" 로 판단한다.
- `toErrorView` 는 **한 글자도 바꾸지 않았다.**

### 3-2. `SignupWalletStep.tsx` — 71줄, 108줄

```diff
-        setError(cause instanceof Error ? cause.message : '지갑 상태를 확인하지 못했어요.')
+        setError(toErrorMessage(cause, '지갑 상태를 확인하지 못했어요.'))
```

```diff
       // WalletError 가 코드별 문구를 이미 들고 있어 화면이 다시 분기할 이유가 없다.
-      setError(cause instanceof Error ? cause.message : '요청을 처리하지 못했어요.')
+      setError(toErrorMessage(cause, '요청을 처리하지 못했어요.'))
```

이 파일은 **우회가 아니라 헬퍼 이전 코드**다 (2026-08-31 작성, `toErrorView` 는 2026-09-02).
108줄 위의 기존 주석("`WalletError` 가 코드별 문구를 이미 들고 있어…")은 그대로 뒀다 —
`toErrorMessage` 가 `WalletError` 를 통과시키므로 여전히 맞는 설명이다.

> 티켓 본문은 이 파일에서 71줄만 지목했지만, 같은 패턴이 **108줄에도** 있었다. 좌표가 아니라
> 패턴 기준으로 전수 처리했다.

### 3-3. `AdminBettingEventCard.tsx` — 72줄(정산 확정), 94줄(취소)

```diff
-      setSettlementError(cause instanceof Error ? cause.message : '결과 확정 요청을 보내지 못했습니다.')
+      setSettlementError(toErrorMessage(cause, '결과 확정 요청을 보내지 못했습니다.'))
```

```diff
-      setCancellationError(cause instanceof Error ? cause.message : '이벤트 취소 요청을 보내지 못했습니다.')
+      setCancellationError(toErrorMessage(cause, '이벤트 취소 요청을 보내지 못했습니다.'))
```

둘 다 `useState<string | null>` 에 직접 담고 fallback 문구만 다르다. **같은 모양으로**
고쳤다 — 한쪽만 다르게 두면 다음 사람이 어느 쪽이 맞는지 판단해야 한다.

> 티켓 본문은 `60, 82` 줄이라고 적었지만 실제 위치는 `72, 94` 다. 티켓 작성 이후 파일이
> 바뀌었다.

### 3-4. `ChargeConfirmPage.tsx` — 45줄 한 줄만

🔴 **이 파일의 세 갈래 설계(`DUPLICATE` / `UNCERTAIN` / `RETRYABLE`)는 건드리지 않았다.**
`UNCERTAIN` 은 "민팅이 나갔는지 알 수 없음" 이라, 다른 실패와 뭉치면 사용자가 새 요청을 만들어
**이중 지급**이 난다.

```diff
 function toSubmitError(cause: unknown): SubmitError {
   if (cause instanceof ApiError) {
     if (cause.status === 409) return { kind: 'DUPLICATE' }                    // 그대로
     if (cause.status === 502 || cause.code === 'CHAIN_SEND_FAILED')
       return { kind: 'UNCERTAIN' }                                            // 그대로
     return { kind: 'RETRYABLE', message: cause.message }                      // 그대로
   }
   return {
     kind: 'RETRYABLE',
-    message: cause instanceof Error ? cause.message : '충전 요청을 보내지 못했어요.',
+    message: toErrorMessage(cause, '충전 요청을 보내지 못했어요.'),
   }
 }
```

바꾼 `return` 은 **`ApiError` 가 아닐 때만 도달**한다. 세 갈래를 가르는 판정은 전부 위쪽
`ApiError` 블록 안에서 끝나므로 두 구조가 만나지 않는다. 40줄의 `cause.message` 는 이미
`ApiError` 로 좁힌 뒤라 **옳은 코드**이므로 그대로 뒀다.

### 3-5. import 3줄

세 파일에 `import { toErrorMessage } from '@/app/api/errorView'` 를 넣었다. 위치는 주변
파일 관례를 따라 **`@/app/…` 블록 안, 알파벳 순**이다 (예: `ChargeConfirmPage` 는
`@/app/api/client` 다음).

## 4. 검증 결과

### 4-1. 실행한 명령

| 명령 | 결과 |
|---|---|
| `pnpm install --frozen-lockfile` | 성공 (lockfile 변경 없음) |
| `pnpm --filter @app/shared build` | 성공 |
| `pnpm --filter fe lint` (1회) | **통과** — 출력 없음 |
| `pnpm --filter fe typecheck` (1회) | **통과** — 출력 없음 |
| `pnpm --filter fe build` (배포 인자 export 후) | **성공** — `index.js 741.88 kB / gzip 205.75 kB` |

빌드는 `infra/compose/fe.build.args` 의 `VITE_*` **14개를 export 한 뒤** 돌렸다. 인자 없이
돌리면 259KB 짜리 죽은 번들이 "성공" 으로 끝난다. 741.88 kB 는 살아 있는 번들의 크기다.

### 4-2. 헬퍼를 직접 호출한 결과

`toErrorMessage` 를 실제 번들로 묶어 node 로 호출했다 (fallback = `'요청을 처리하지 못했어요.'`).
비교를 위해 `toErrorView(...).message` 도 같이 찍었다.

| 입력 | `toErrorMessage` 반환 | `toErrorView(...).message` |
|---|---|---|
| `new ApiError('VALIDATION_FAILED', 400, '닉네임을 확인해주세요.')` | `닉네임을 확인해주세요.` | 같음 |
| `new WalletError('LOCKED')` | `MetaMask 잠금을 해제한 뒤 다시 시도해 주세요.` | 같음 |
| `new Error('Cannot read properties of undefined')` | **`요청을 처리하지 못했어요.`** (원문 버려짐) | 같음 |
| `'boom'` (문자열) | `요청을 처리하지 못했어요.` | 같음 |
| `null` | `요청을 처리하지 못했어요.` | 같음 |

**5종 전부 두 함수의 결과가 같다.** 방어가 한 벌이라는 것이 실행으로 확인됐다.

### 4-3. `ChargeConfirmPage` 세 갈래 — 실행 확인

`toSubmitError` 는 export 되지 않아, **소스를 고치지 않고** 번들 시점 transform 으로만
꺼내서 호출했다 (스크래치 스크립트, 저장소에 남기지 않음).

| 입력 | 결과 |
|---|---|
| `ApiError(409)` | `{ kind: 'DUPLICATE' }` ✅ |
| `ApiError(502)` | `{ kind: 'UNCERTAIN' }` ✅ |
| `ApiError(code='CHAIN_SEND_FAILED', 200)` | `{ kind: 'UNCERTAIN' }` ✅ |
| `ApiError(400, '금액을 확인해주세요.')` | `{ kind: 'RETRYABLE', message: '금액을 확인해주세요.' }` |
| `WalletError('LOCKED')` | `{ kind: 'RETRYABLE', message: 'MetaMask 잠금을 해제한 뒤…' }` |
| `new Error('Cannot read properties of undefined')` | `{ kind: 'RETRYABLE', message: '충전 요청을 보내지 못했어요.' }` ← **고쳐진 부분** |
| `'boom'` / `null` | `{ kind: 'RETRYABLE', message: '충전 요청을 보내지 못했어요.' }` |

`DUPLICATE`·`UNCERTAIN` 판정이 그대로이고, 마지막 갈래에서만 내부 문구가 fallback 으로
바뀌었다 (완료 기준 3).

### 4-4. 전수 확인

```
$ grep -rn "cause instanceof Error" fe/src
(출력 없음)
```

**0건.** JSDoc 본문에도 이 문자열이 남지 않게 문장을 다듬었다 — 남겨 두면 다음 사람의
grep 이 코드가 아닌 주석에 걸린다.

## 5. lint 규칙 — 왜 넣지 않았나

완료 기준 4가 "lint 규칙이 가능한지 포함해서 검토하고, 불가능하면 왜인지 남긴다" 였다.
**추측하지 않고 실제로 확인했다.**

### 5-1. 확인한 것

- 설정 파일: `fe/.oxlintrc.json` (현재 규칙 2개 — `react/rules-of-hooks`,
  `react/only-export-components`)
- 버전: `oxlint --version` → **`1.80.0`**
- 규칙 목록: `fe/node_modules/oxlint/configuration_schema.json` 조회

| 규칙 | oxlint 1.80.0 |
|---|---|
| `no-restricted-syntax` | ❌ **없다** |
| `no-restricted-properties` | ✅ 있다 (`object` / `property` / `message` / `allowObjects` / `allowProperties`) |
| `no-restricted-imports` · `no-restricted-globals` · `no-restricted-exports` | ✅ 있다 |

ESLint 에서 이런 AST 패턴을 막는 표준 수단이 `no-restricted-syntax`(esquery 선택자)인데,
**oxlint 에 그 규칙이 없다.** 이것이 1차 제약이다.

### 5-2. 유일한 근사치를 실제로 돌려 봤다

```json
{
  "rules": {
    "no-restricted-properties": [
      "error",
      { "object": "cause", "property": "message", "message": "toErrorMessage(cause, fallback) 를 써라" }
    ]
  }
}
```

임시 config 로 `oxlint -c` 를 돌린 결과 **11건**이 걸렸다. 이 티켓이 고친 5줄 외에 **6건**이
함께 걸렸는데, 그 6건은 전부 **올바른 코드**다.

| 함께 걸린 자리 | 왜 정상인가 |
|---|---|
| `src/app/api/errorView.ts:37, 38` | 방어 자체를 구현하는 본체 |
| `src/features/betting-events/lib/detailError.ts:61` | `ApiError` 로 좁힌 뒤 접근 |
| `src/features/event-comments/hooks/useEventComments.ts:156` | 〃 |
| `src/features/event-comments/components/CommentComposer.tsx:201` | 〃 |
| `src/features/point-charge/components/ChargeConfirmPage.tsx:40` | 〃 |

### 5-3. 판단

**규칙이 옳은 패턴과 틀린 패턴을 구분하지 못한다.** 위험한 것은 `.message` 접근이 아니라
`instanceof Error` 로 좁힌 것인데, 속성 이름만 보는 규칙은 `instanceof ApiError` 로 제대로
좁힌 코드까지 똑같이 막는다.

이 티켓의 5줄을 고친 지금 **남는 경보는 전부 정상 코드**다. 즉 규칙을 켜면 정확도가 0이
되고, 억제 주석 6개(그중 3개는 이 티켓 범위 밖 파일)만 영구히 남는다. 그러면 규칙이
가르치는 습관은 "헬퍼를 써라" 가 아니라 **"disable 주석을 붙여라"** 가 된다.

**결정: 넣지 않는다.** 재발 방지는 **ergonomics** 로 한다 — 안전한 길을 가장 짧게 만든 것
(§1 표)이 이 티켓의 본론이고, `toErrorMessage` 의 JSDoc 이 `toErrorView` 바로 아래에서
같은 파일을 여는 사람에게 보인다.

> **뒤집고 싶다면**: 위 config 를 `fe/.oxlintrc.json` 에 넣고, 5-2 표의 5개 파일 6줄에
> `// oxlint-disable-next-line no-restricted-properties` 를 붙이면 된다. 판단이 바뀌면
> 그대로 적용할 수 있게 여기 남긴다.

### 5-4. 기술적으로 가능한 유일한 길 (후속 제안)

oxlint 1.80.0 의 설정 스키마에 **`jsPlugins`** 키가 있다 — 커스텀 JS 플러그인이면
`instanceof Error` + `.message` 라는 AST 패턴을 정확히 쓸 수 있다. 다만

- 실험적 기능이고
- 플러그인 파일이라는 새 유지보수 대상이 생기며
- `fe/AGENTS.md` 의 "새 도구·의존성은 승인 후" 에 걸린다

이 티켓 범위에서 단독으로 결정할 일이 아니라 **제안으로만 남긴다.**

## 6. 아직 안 끝난 것 · 남은 위험

### 6-1. 완료 기준 대비

| 완료 기준 | 상태 |
|---|---|
| 1. 5줄이 `ApiError`·`WalletError` 아닌 오류의 원문을 내보내지 않는다 | ✅ (§4-2, §4-4) |
| 2. 문자열용 길이 생기고, 삼항식보다 짧다 | ✅ 49자 < 67자 (§1) |
| 3. `DUPLICATE`·`UNCERTAIN` 갈래가 그대로 동작한다 | ✅ (§4-3) |
| 4. 재발 방지 방법 검토, 불가능하면 이유 기록 | ✅ 검토·실행 후 **넣지 않기로 결정**, 이유는 §5 |

### 6-2. 실행하지 못한 검증

- **브라우저에서 실제 화면을 열어 보지 않았다.** FE 전용 테스트 스크립트가 없어
  (`fe/AGENTS.md`), 검증은 타입체크·린트·프로덕션 빌드와 위 함수 단위 실행으로 했다.
  바뀐 것이 "문구를 만드는 식" 한 줄씩이고 state 타입·렌더 경로가 그대로라 위험은 낮다.
- **실제 서버 오류를 재현해 보지 않았다.** `ApiError` 는 §4-2 에서 직접 만들어 확인했다.

### 6-3. 남은 위험

- **문구가 달라지는 경우가 있다.** 전에는 `ApiError`·`WalletError` 가 아닌 `Error` 의 영문
  원문이 그대로 떴는데 이제 fallback 으로 바뀐다. **이것이 이 티켓의 목적**이지만, 개발 중
  디버깅에서는 원문이 화면 대신 콘솔/네트워크 탭에서만 보인다는 뜻이다.
- **`SignupWalletStep` 의 지갑 오류는 대부분 `WalletError` 라 체감 변화가 없다.** 다만
  `getWalletStatus`·`connectWallet` 이 `WalletError` 로 감싸지 않은 예외를 던지는 경로가
  있다면 그 문구가 fallback 으로 바뀐다. (지금 구현은 전부 감싸고 있다.)
- **아직 남은 비슷한 자리 — 고치지 않고 보고만 한다.**
  - `fe/src/features/auth/components/MyProfilePage.tsx:130` —
    `setSaveError(toErrorView(cause, '저장하지 못했어요.').message)`.
    **동작은 이미 옳다**(방어를 거친다). `toErrorMessage` 로 바꾸면 5자 짧아질 뿐이라
    최소 변경 원칙에 따라 손대지 않았다.
  - `fe/src/features/nft-cards/components/NftDecidePage.tsx:223, 250` — 같은
    `toErrorView(...).message` 형태. **S15P21A503-827 이 동시 작업 중인 영역이라 제외**했다.
- **lint 규칙 부재.** §5 의 결론대로 기계적 강제는 없다. 같은 패턴이 다시 생기는 것을 막는
  것은 리뷰와 헬퍼의 짧음뿐이다.

### 6-4. 지키지 않은 것이 없는지

- `fe/src/app/api/client.ts`, `fe/src/features/nft-cards/` — **읽기만 했고 수정 없음**
  (S15P21A503-827 동시 작업).
- `toErrorView` 동작 변경 없음. 화면 문구 변경 없음. `pnpm --filter fe format` 실행 안 함.
- 새 의존성 없음. 임시 파일은 스크래치 디렉터리에만 두었고 저장소에 남기지 않았다.
- **커밋·push·MR 하지 않았다.**
