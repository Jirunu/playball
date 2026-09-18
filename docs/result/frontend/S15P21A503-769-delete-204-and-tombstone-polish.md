# [FE] 댓글 삭제가 되돌아오는 204 버그 수정과 묘비·글자 크기 손질 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-769](https://ssafy.atlassian.net/browse/S15P21A503-769) · **High** · SP 2 |
| **브랜치** | `fix/S15P21A503-769-delete-204-and-tombstone-polish` (base: `develop` @ `c7067a09`) |
| **계획서** | [docs/plan/frontend/S15P21A503-769-delete-204-and-tombstone-polish.md](../../plan/frontend/S15P21A503-769-delete-204-and-tombstone-polish.md) |
| **결과** | 세 파일에서 **한 줄씩**. 그중 하나가 *"삭제가 느리다"* 의 진짜 원인이었다 — 공용 HTTP 계층이 **성공을 실패로 던지고 있었다** |

---

## §0 개념 정리

| 말 | 뜻 |
|---|---|
| **204 No Content** | *"성공했고 돌려줄 본문이 없다"*. 삭제 응답의 표준 형태다 |
| **묘비 (tombstone)** | 지워진 댓글을 목록에서 빼지 않고 내용만 비워 자리를 지키는 줄 (743·745) |
| **낙관적 처리** | 서버 응답을 **기다리지 않고** 화면을 먼저 바꾸는 것. 실패하면 되돌린다 |

## §1 무엇이 문제였나

*"삭제를 눌러도 바로 안 바뀐다"* 는 보고로 시작했다. **원인이 짐작과 달랐다.**

삭제 경로는 **이미 낙관적이었다.** `useEventComments.remove` 가 서버를 부르기 **전에** 묘비로 바꾼다. 그런데도 느려 보인 이유는 그 아래층에 있었다.

```
DELETE /api/v1/comments/5  →  204 No Content (본문 0바이트)
  ↓
client.ts   response.json()  실패 → payload = null
client.ts   !payload         → throw ApiError('UNEXPECTED_RESPONSE', 204)
  ↓
useEventComments  catch → COMMENT_NOT_FOUND 가 아니므로 setComments(snapshot)   ← 되살아난다
  ↓
1초 뒤 폴링의 deletedIds 가 다시 묘비로 바꾼다
```

**삭제 → 댓글이 되돌아옴 → 1초 뒤 묘비.** 낙관적 처리가 있었는데도 그것이 **매번 취소되고 있었다.** 덤으로 `void remove(...)` 라 처리되지 않은 Promise rejection 이 매번 났다.

### ⚠️ 왜 지금까지 안 드러났나

저장소에서 **204 를 내는 엔드포인트가 댓글 삭제 하나뿐**이다(`comments.controller.ts` 의 `@HttpCode(HttpStatus.NO_CONTENT)`). `apiRequest<void>` 를 쓰는 곳도 그 하나다. 밟을 사람이 없었을 뿐, **다음 204 에서 똑같이 났을 것이다.**

> 🔴 이 버그는 **화면 코드를 아무리 봐도 안 보인다.** `remove` 는 올바르게 쓰여 있었다. 증상("느리다")과 원인(HTTP 계층의 본문 파싱)이 두 계층 떨어져 있었다.

## §2 구조

```
fe/src/app/api/client.ts                              ← ① 204 를 성공으로 (공용 계층)
fe/src/features/event-comments/components/CommentBubble.tsx  ← ② 묘비 투명도 위치
fe/src/features/event-comments/eventComments.css      ← ③ .ec-meta 11px
```

## §3 코드

### ① `app/api/client.ts` — 204 를 성공으로 본다

```ts
if (response.status === 204) return undefined as T

if (payload && payload.success === false) { … }
if (!response.ok || !payload) { throw new ApiError('UNEXPECTED_RESPONSE', response.status) }
```

🔴 **`!payload` 검사를 없앤 것이 아니다.** 200 인데 본문이 깨진 것은 여전히 실패여야 한다. **204 만** 먼저 갈라낸다.

**도메인을 모르는 transport 관심사다.** `fe/AGENTS.md` 가 `client.ts` 를 *"도메인을 모르는 공용 HTTP 계층"* 으로 유지하라고 하는데, *"본문 없는 성공 응답"* 은 HTTP 의 성질이지 댓글의 성질이 아니다. 여기가 맞는 자리다.

돌려주는 값은 `undefined` 다. 이 경로를 쓰는 곳이 `apiRequest<void>` 라 타입이 맞는다 — `T` 가 `void` 가 아닌데 204 를 주는 API 가 생기면 그건 서버 쪽 계약 오류다.

### ② `CommentBubble.tsx` — 묘비 투명도를 안쪽 상자로

**바뀐 것은 `opacity-60` 이 붙는 요소 하나다.**

```
전:  <li class="opacity-60 ec-bubble-in">  <div class="…">
후:  <li class="ec-bubble-in">             <div class="… opacity-60">
```

왜 튀었는지: `ec-bubble-in` 키프레임이 `opacity: 0 → 1` 이고 **애니메이션 값이 클래스 값을 이긴다.** `fill-mode: both` 라 끝난 뒤에도 `1` 로 남아 있다가, 도크 등장이 끝나 `entering` 이 false 가 되면서 **애니메이션 클래스가 떨어지는 순간** 그제야 `0.6` 이 먹었다 — 원색으로 떴다가 갑자기 반투명해졌다.

안쪽에 두면 두 값이 **곱해진다.** 등장 중에는 `애니메이션(0→1) × 0.6`, 끝나면 `0.6`. 처음부터 반투명이고 튀지 않는다.

살아 있는 말풍선은 안 건드렸다 — 거기엔 `opacity` 가 없어 곱해질 것도 없다.

### ③ `eventComments.css` — `.ec-meta` 11px

`0.75rem`(12px) → `0.6875rem`(11px), `line-height` 도 같이.

⚠️ **이미 디자인 시스템 밖의 값이었고 한 단계 더 나갔다**(스케일 최소가 `body-sm` 14px). 이 기능 안에서만 쓰는 클래스라는 전제는 그대로다. 되돌리기 쉽게 CSS 한 줄로 유지한다.

## §4 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ |
| `pnpm typecheck` | ✅ |
| `pnpm --filter fe build` | ✅ |

### 실서버로 확인한 것

로컬 dev 서버(`app` DB)에 붙여 삭제 응답의 실제 모양을 봤다.

```
작성됨 id=77
DELETE status=204  body길이=0  → 본문 없음: True      ← json() 이 던지던 원인
남의(이미 지운) 댓글 DELETE status=404  code=COMMENT_NOT_FOUND   ← 실패 경로는 그대로
```

본문이 **0바이트**인 것이 확인됐다. 실패 경로(404)는 봉투가 그대로 오므로 되돌리기·*"이미 지워진 것은 안 되돌린다"* 분기가 살아 있다.

## §5 아직 안 끝난 것 / 남은 위험

### ⚠️ 브라우저에서 눈으로 확인하지 않았다

API 응답 모양과 타입·린트·빌드까지 봤다. 화면 쪽 세 가지는 담당자가 확인할 몫으로 남았다.

| | 볼 것 |
|---|---|
| 삭제 | **즉시** 묘비로 바뀌고 되돌아오지 않는지. 콘솔에 unhandled rejection 이 없는지 |
| 묘비 | 도크를 닫았다 열 때 **처음부터** 반투명인지 |
| 글자 | 11px 이 너무 작지 않은지 |

### ⚠️ `client.ts` 는 모든 기능이 공유한다

이 티켓에서 범위가 댓글 밖으로 나가는 유일한 지점이다. 변경을 `status === 204` 한 조건으로 좁혀 200·4xx·5xx 경로는 한 줄도 안 건드렸고, **지금 204 를 받는 곳은 댓글 삭제뿐**이라 실질 영향 범위는 이 기능과 같다.

다만 앞으로 **204 를 쓰는 엔드포인트가 늘면 이 분기가 전부에 적용된다.** 그게 의도한 동작이다.

### ⚠️ 11px 은 디자인 시스템 밖으로 한 단계 더 나간 값이다

`.ec-meta` 를 토큰으로 승격할지, 아니면 이 기능 안에 계속 가둘지는 별도 논의가 필요하다. 지금은 후자다.
