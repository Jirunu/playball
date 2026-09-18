# [FE] 댓글 삭제가 되돌아오는 204 버그 수정과 묘비·글자 크기 손질

| | |
|---|---|
| **티켓** | [S15P21A503-769](https://ssafy.atlassian.net/browse/S15P21A503-769) · 작업 · `FE` · **High** · SP 2 · 4주차 스프린트 |
| **브랜치** | `fix/S15P21A503-769-delete-204-and-tombstone-polish` (base: `develop` @ `c7067a09`) |
| **담당** | 이예준 |
| **상위 에픽** | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) |
| **관련** | [724](https://ssafy.atlassian.net/browse/S15P21A503-724) 도크 · [743](https://ssafy.atlassian.net/browse/S15P21A503-743)·[745](https://ssafy.atlassian.net/browse/S15P21A503-745) 묘비 |

**완료 기준**

- 204 응답이 **성공**으로 처리된다 (본문 없이 `void` 로 끝난다)
- 댓글 삭제가 **즉시** 묘비로 바뀌고 되돌아오지 않는다. 처리되지 않은 rejection 이 없다
- 실패(403·404 등)일 때 되돌리는 동작은 그대로다
- 댓글창을 열 때 묘비가 **처음부터 반투명**이다
- 말풍선의 이름·시각이 지금(12px)보다 작아진다

---

## 1. 왜 이 작업이 필요한가

댓글 UI 손질 세 가지를 **한 번에** 한다. 가운데 하나(§3-2)는 화면 문제가 아니라 **공용 HTTP 계층의 버그**였다.

### 🔴 "삭제가 느리다" 의 정체 — 성공이 실패로 처리되고 있었다

착수 전에 원인을 확인했다. 삭제 경로는 **이미 낙관적**이다 — `useEventComments.remove` 가 서버를 부르기 **전에** 묘비로 바꾼다. 그런데도 느려 보이는 이유가 따로 있었다.

```
DELETE /api/v1/comments/5  →  204 No Content (본문 없음)
  ↓
client.ts:153   response.json()  실패 → payload = null
client.ts:208   !payload         → throw ApiError('UNEXPECTED_RESPONSE', 204)
  ↓
useEventComments  catch → COMMENT_NOT_FOUND 가 아니므로 setComments(snapshot)   ← 되살아난다
  ↓
1초 뒤 폴링의 deletedIds 가 다시 묘비로 바꾼다
```

즉 **삭제 → 댓글이 되돌아옴 → 1초 뒤 묘비**다. 사용자에게는 *"눌러도 바로 안 바뀐다"* 로 보인다. 덤으로 `void remove(...)` 라 매번 **처리되지 않은 Promise rejection** 이 난다.

### ⚠️ 왜 지금까지 안 드러났나

저장소에서 **204 를 내는 엔드포인트가 댓글 삭제 하나뿐**이다 (`comments.controller.ts` 의 `@HttpCode(HttpStatus.NO_CONTENT)`). `apiRequest<void>` 를 쓰는 곳도 그 하나다. 밟을 사람이 없었을 뿐 **다음 204 에서 똑같이 난다.**

## 2. 현재 상태

| 파일 | 지금 |
|---|---|
| `fe/src/app/api/client.ts` | 본문을 못 읽으면 곧 실패(`!payload` → `UNEXPECTED_RESPONSE`). 204 를 모른다 |
| `features/event-comments/components/CommentBubble.tsx` | 묘비의 `opacity-60` 이 **`<li>`** 에 있다. 같은 `<li>` 에 등장 애니메이션이 걸린다 |
| `features/event-comments/eventComments.css` | `.ec-meta` = `0.75rem`(12px) |

## 3. 무엇을 할 것인가

### 3-1. `app/api/client.ts` — 204 를 성공으로 본다

`response.status === 204` 면 본문을 읽지 않고 성공으로 끝낸다. 반환은 `undefined` 이고, 호출부가 `apiRequest<void>` 로 받으므로 타입이 맞는다.

🔴 **도메인을 모르는 transport 관심사다.** `fe/AGENTS.md` 는 `client.ts` 를 *"도메인을 모르는 공용 HTTP 계층"* 으로 유지하라고 한다. *"본문 없는 성공 응답"* 은 HTTP 의 성질이지 댓글의 성질이 아니므로 여기가 맞는 자리다.

⚠️ **`!payload` 검사를 통째로 없애지 않는다.** 200 인데 본문이 깨진 경우는 여전히 실패다. **204 만** 먼저 갈라낸다.

### 3-2. `components/CommentBubble.tsx` — 묘비 투명도를 안쪽으로 내린다

지금 구조에서 왜 튀는지:

```
<li class="opacity-60 ec-bubble-in">   ← 같은 요소에 애니메이션과 투명도가 함께 있다
```

`ec-bubble-in` 키프레임이 `opacity: 0 → 1` 이고, **애니메이션 값이 클래스 값을 이긴다.** `animation-fill-mode: both` 라 끝난 뒤에도 `1` 로 남는다. 그러다 도크 등장이 끝나 `entering` 이 false 가 되면 **애니메이션 클래스가 떨어지고** 그제야 `opacity-60` 이 먹는다 → 원색으로 있다가 갑자기 반투명해진다.

투명도를 **안쪽 상자**로 내리면 두 값이 곱해진다 — 등장 중에는 `애니메이션(0→1) × 0.6`, 끝나면 `0.6`. **처음부터 반투명**이고 튀지 않는다.

### 3-3. `eventComments.css` — `.ec-meta` 를 작게

`0.75rem`(12px) → `0.6875rem`(11px). `line-height` 도 같이 줄인다.

⚠️ 이미 디자인 시스템 밖의 값이다(스케일 최소가 `body-sm` 14px). 이 기능 안에서만 쓰는 클래스라는 전제는 그대로고, **숫자만 한 단계 더 내린다.**

## 4. 함정과 대응

### 4-1. 🔴 `client.ts` 는 **모든 기능이 공유한다**

이 티켓의 범위가 댓글 밖으로 나가는 유일한 지점이다. 위험을 낮추는 방법은 **변경을 좁히는 것**이다 — `status === 204` 라는 한 조건만 더한다. 200·4xx·5xx 경로는 한 줄도 안 건드린다.

바뀌는 동작은 *"204 를 받으면 던지지 않는다"* 하나뿐이고, **지금 204 를 받는 곳은 댓글 삭제뿐**이다(§1). 즉 실질 영향 범위는 이 기능과 같다.

### 4-2. ⚠️ `CommentBubble` 의 **살아 있는 말풍선**은 안 건드린다

투명도를 옮기는 것은 **묘비 분기뿐**이다. 살아 있는 말풍선에는 `opacity` 가 없으므로 곱해질 것도 없다.

### 4-3. ⚠️ 11px 이 너무 작을 수 있다

본문이 16px 이라 위계는 뚜렷해지지만, 12px 도 이미 시스템 밖이었고 11px 은 더 나간다. **실물에서 보고 되돌릴 수 있게** CSS 한 줄로 유지한다.

### 4-4. ⚠️ 삭제 실패 경로를 깨뜨리지 않는다

204 를 성공으로 바꾸면 `remove` 의 `catch` 는 **진짜 실패에만** 들어온다. 되돌리기(403·네트워크)와 *"이미 지워진 것은 안 되돌린다"*(404 `COMMENT_NOT_FOUND`)는 그대로 살아 있어야 한다 — 코드를 건드리지 않으므로 유지되지만 검증에 넣는다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 204 가 성공이다 | **실서버(`http`)에서 내 댓글 삭제** → 즉시 묘비, 되돌아오지 않음 |
| rejection 이 없다 | 브라우저 콘솔에 unhandled rejection 이 안 뜨는지 |
| 실패는 그대로 되돌린다 | 남의 댓글 id 로 DELETE (403) — 콘솔/네트워크로 확인 |
| 묘비가 처음부터 반투명 | 묘비가 있는 이벤트에서 **도크를 닫았다 열기** |
| 글자 크기 | 눈으로 |
| 타입·린트·빌드 | `pnpm lint` · `pnpm typecheck` · `pnpm --filter fe build` |

## 6. 하지 않을 것

- **BE 를 204 가 아닌 것으로 바꾸기** — 204 는 삭제 응답으로 옳다. 고칠 곳은 클라이언트다
- **`remove` 의 낙관적 처리 재작성** — 이미 맞다. 버그는 그 아래층에 있었다
- **`.ec-meta` 를 디자인 시스템 토큰으로 승격** — 별도 논의가 필요하다
- **다른 화면의 글자 크기** — 댓글 말풍선까지다
