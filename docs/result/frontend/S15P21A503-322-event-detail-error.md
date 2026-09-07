# S15P21A503-322 — 없는 이벤트 상세 오류 화면 처리 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-322](https://ssafy.atlassian.net/browse/S15P21A503-322) |
| 브랜치 | `feature/S15P21A503-322-event-detail-error` |
| 계획서 | [`docs/plan/frontend/S15P21A503-322-event-detail-error.md`](../../plan/frontend/S15P21A503-322-event-detail-error.md) |
| 담당 | 이현우 |
| 상위 에픽 | [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) — Slice 1.3 |
| 기준 HEAD | `5fa24ae` (origin/develop — 321 병합 후) |
| 결과 | 상세 조회 오류를 여섯 경우로 분류하는 순수 함수를 두고 화면이 그것을 쓴다. **응답 형식 오류·예상 못한 버그·403 에서 잘못 나오던 재시도 버튼을 없애고**, JavaScript 오류 문구가 사용자 화면에 새는 경로를 막았다 |
| ⚠️ 완료 기준 미충족 | "무한 로딩이 아니라" 는 **채우지 못했다.** 타임아웃은 [S15P21A503-351](https://ssafy.atlassian.net/browse/S15P21A503-351) 로 분리했다 (§5) |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

### 재시도 가능(retryable)

**같은 요청을 그대로 다시 보내면 결과가 달라질 수 있는가.** 이 판단 하나가 재시도 버튼을
띄울지 결정한다.

| 달라질 수 있다 | 달라지지 않는다 |
|---|---|
| 서버에 닿지 못했다 (네트워크가 끊겼다) | 그 이벤트가 없다 |
| 서버가 5xx 를 냈다 (일시적일 수 있다) | 주소 형식이 틀렸다 |
| | 서버 응답 모양이 틀렸다 |

오른쪽에 버튼을 띄우면 사용자는 눌러도 같은 화면을 보고, "고장났나" 를 스스로 판단해야 한다.

### `ApiError` 와 그렇지 않은 오류

`fe/src/app/api/client.ts` 가 정의한 `ApiError` 는 **HTTP 왕복에서 나온 오류**다. `code` 와
`status` 를 갖고 있어 종류를 가릴 수 있다.

그런데 상세 조회에서 나오는 오류가 그것만이 아니다. **응답 파서는 `TypeError` 를 던진다** —
HTTP 는 200 이고 몸통 모양이 계약과 다른 경우다. 이쪽은 `status` 가 없다. 이 차이가 이번
결함의 원인이다.

---

## 1. 구조 — 무엇이 어디에 생겼는가

### 파일

```
fe/src/features/betting-events/
├── lib/
│   └── detailError.ts                 [신규] unknown → { message, requestId?, retryable }
└── components/
    └── PublicEventDetail.tsx          [수정] 인라인 분기를 함수 호출로 교체
```

**API·어댑터·타입·파서를 바꾸지 않았다.** 공용 계층(`app/api/client.ts`,
`app/api/errorView.ts`)도 손대지 않았다. 새 의존성 없고 lockfile 변경 없다.

### 오류가 지나는 길

```
publicBettingEventsAdapter.getById(id)
        │
        ├─ validateBettingEventId  ─────▶ ApiError(VALIDATION_FAILED, 400)
        ├─ client.ts fetch catch   ─────▶ ApiError(NETWORK_ERROR, 0)
        ├─ client.ts 응답 검사      ─────▶ ApiError(NOT_FOUND 404 · INTERNAL_ERROR 5xx · …)
        └─ 응답 파서                ─────▶ TypeError            ← ApiError 가 아니다
        │
        ▼
  PublicEventDetail  catch
        │
        ▼
  toDetailError(cause)            ← 이번에 생긴 것
        │
        ▼
  { message, requestId?, retryable }
        │
        ▼
  오류 카드 (320 이 만든 것, 그대로 씀)
```

### 분류 표 — 이것이 이 티켓의 산출물이다

| # | 상황 | 문구 | 재시도 | 오류 번호 |
|---|---|---|---|---|
| A | 주소 형식이 틀림 (`/events/abc`) | 이벤트 주소가 올바르지 않습니다. | 없음 | 있으면 표시 |
| B | 그 이벤트가 없음 (404) | 이벤트를 찾을 수 없습니다. | 없음 | 있으면 표시 |
| C | 서버에 닿지 못함 | 서버에 연결할 수 없습니다. *(client.ts 문구)* | **있음** | — |
| D | 5xx · 봉투 아닌 응답 | 요청을 처리하지 못했습니다… *(client.ts 문구)* | **있음** | 있으면 표시 |
| E | 200 인데 응답 모양이 틀림 | 이벤트 정보를 읽을 수 없습니다. 잠시 후에도 같으면 관리자에게 알려주세요. | 없음 | — |
| F | 예상하지 못한 버그 | E 와 같은 문구 | 없음 | — |

완료 기준이 요구한 **없는 이벤트(B) · 통신 실패(C) · 응답 형식 오류(E)** 가 서로 다른 문구다.

---

## 2. 코드 — 무엇을 왜 그렇게 썼는가

### 2-1. 고친 결함 — 재시도 판정

320의 판정은 이랬다.

```ts
const status = cause instanceof ApiError ? cause.status : undefined
setState({ kind: 'error', error, retryable: status !== 400 && status !== 404 })
```

`ApiError` 가 아닌 오류에서 **`status` 가 `undefined`** 가 되고,
`undefined !== 400 && undefined !== 404` 는 **`true`** 다. 그래서 응답 형식 오류(E)와 예상
못한 버그(F)에 재시도 버튼이 나왔다. 403 같은 다른 4xx 도 마찬가지였다.

**공용 함수가 이미 있었다.** `app/api/errorView.ts` 의 `isRetryableError` 는 `ApiError` 가
아니면 `false` 를 주고, `NETWORK_ERROR` 와 5xx 만 `true` 를 준다. 여섯 경우를 전부 옳게
가른다. `AdminEventCreate.tsx` 는 이미 이것을 쓰고 있었고 **상세 화면만 자기 방식을 쓰고
있었다.** 새 판정 규칙을 만들지 않고 그 함수를 쓴다.

검증에서 이전 판정과 새 판정이 실제로 갈리는 것을 단언했다(§4의 [2]).

### 2-2. `ApiError` 가 아닌 오류의 `message` 를 쓰지 않는다

공용 `toErrorView` 는 이렇게 동작한다.

```ts
return { message: cause instanceof Error ? cause.message : fallback }
```

파서가 던지는 문구는 한국어라 사용자가 읽을 만하다. 그러나 **같은 경로로 예상하지 못한
버그도 온다.** `Cannot read properties of undefined (reading 'options')` 가 오류 카드에
그대로 뜬다.

그래서 `toDetailError` 는 **`ApiError` 가 아닌 오류의 문구를 신뢰하지 않고** 종류별 문구를 쓴다.

```ts
if (!(cause instanceof ApiError)) {
  return { message: UNREADABLE, retryable: false }
}
```

**E와 F를 한 문구로 묶었다.** 화면에서 둘을 가를 방법이 없고(둘 다 `ApiError` 가 아니다),
사용자가 할 수 있는 일도 같다. 파서 문구를 잃는 대가로 영문 오류 노출을 막는다 — 개발자는
콘솔과 서버 로그에서 원본을 본다.

> **`toErrorView` 를 고치지 않았다.** 다른 화면들이 그 동작에 기대고 있고, 공용 함수의 의미를
> 바꾸는 것은 이 티켓 범위가 아니다. 화면이 자기 문구를 정하는 쪽으로 갔다.

### 2-3. A·B 만 문구를 덮어쓰는 이유

`ApiError` 인 경우 기본적으로 `cause.message` 를 그대로 쓴다. 400·404 만 예외다.

- **400** — 서버는 `VALIDATION_FAILED` 에 "입력값을 확인해 주세요." 를 준다. 상세 화면에는
  입력칸이 없다. 사용자가 고쳐야 하는 것은 주소다
- **404** — 서버는 "요청한 정보를 찾을 수 없습니다.", 목업 어댑터는 "경기를 찾을 수
  없습니다." 를 준다. **같은 상황에 두 문구가 나오면 안 된다**

C·D 는 덮어쓰지 않는다. `client.ts` 가 정한 문구가 이미 정확하고, 화면이 다시 쓰면 같은
상황에 화면마다 다른 문장이 나온다.

### 2-4. 분류를 `lib/` 로 뽑은 이유

컴포넌트 안에 두면 **테스트할 수 없다.** 성공 상태는 비동기 조회 뒤에 오고 DOM 환경이 없어서,
오류 분기만 따로 확인할 방법이 없었다. 실제로 이 결함이 320에서 그대로 지나간 이유가 그것이다.

순수 함수로 빼서 여섯 경우를 전부 단언했다. `lib/odds.ts`(321) · `lib/pendingElapsed.ts` 와
같은 자리·같은 성격이다.

### 2-5. `PublicEventDetail.tsx` — 오류 분기만 바뀌었다

```
-  | { kind: 'error'; error: ErrorView; retryable: boolean }
+  | { kind: 'error'; error: DetailError }
```

`retryable` 을 상태의 형제 필드로 두지 않고 `DetailError` 안에 넣었다. 문구와 재시도 여부는
같은 판단에서 함께 나오는 값이라 따로 두면 한쪽만 갱신될 여지가 생긴다.

핸들러는 다섯 줄에서 한 줄이 됐고, 렌더에서 `state.retryable` 이 `state.error.retryable` 로
바뀐 것이 전부다. **조회·취소·성공 상태·오류 카드 디자인·목록 링크는 건드리지 않았다.**

### 오류 카드와 목록 링크는 새로 만들 것이 없었다

완료 기준의 "목록으로 돌아가는 길" 은 **320이 이미 만들어 두었다.** "이벤트 목록으로" 링크가
`state.kind` 분기 **밖에** 있어 로딩·오류·성공 어느 상태에서도 렌더된다. 계획 단계에서 확인한
사실이고, 검증에서 코드 위치로 다시 확인했다(§4의 [6]).

---

## 3. 완료 기준 — 무엇을 채웠고 무엇을 못 채웠는가

| 완료 기준 | 결과 |
|---|---|
| 없는 id 로 들어오면 오류 문구가 나온다 | ✅ (320이 이미) |
| 목록으로 돌아가는 길이 나온다 | ✅ (320이 이미) |
| 빈 화면이 아니다 | ✅ (320이 이미) |
| 없는 이벤트 · 통신 실패 · 응답 형식 오류가 서로 다른 문구 | ✅ **이번에 확정** — 종류별 문구를 화면이 정한다 |
| 전역 404 로 보내지 않는다 | ✅ 라우트가 `/events/:id` 라 `NotFound.tsx` 가 관여하지 않는다 |
| **무한 로딩이 아니다** | ❌ **채우지 못했다** — §5 |

**티켓에 없던 결함 하나를 함께 고쳤다** — 응답 형식 오류·예상 못한 버그·403 에서 잘못 나오던
재시도 버튼. 완료 기준에 적혀 있지 않지만 "오류 화면 처리" 의 핵심이라 범위로 봤다.

---

## 4. 검증 결과

FE 전용 테스트 스크립트가 없다. 321과 같은 방식(Vite SSR 모듈 + Node `assert`)을 썼고 새
프레임워크를 추가하지 않았다. 검증 스크립트는 **저장소 밖(스크래치패드)** 에서 표준 입력으로
실행해 저장소에 임시 파일을 남기지 않았다.

| 검증 | 명령 / 방법 | 결과 |
|---|---|---|
| 의존성 설치 | `pnpm install --frozen-lockfile` (워크트리에 없었다) | 통과. **lockfile 변경 없음** |
| 공용 패키지 빌드 | `pnpm build` (`@app/shared` 생성물이 없어 SSR 로드가 막힌다) | 통과 |
| 분류·배선 검증 22건 | Vite SSR 모듈 + Node `assert` | **22건 전부 통과** |
| **라우트 트리 실행 5건** | `routes.tsx` · `App.tsx` · `PublicEventDetail` 을 **실제로 로드**하고 `toDetailError` 를 호출 | **5건 전부 통과** (§4-1) |
| **브라우저 화면 확인** | 담당자가 `/events/abc` · `/events/999` · `/events/57` 확인 | **특이사항 없음** |
| FE 린트 | `pnpm --filter fe lint` (oxlint) — **1회** | 통과, 지적 없음 |
| FE 타입체크 | `pnpm --filter fe typecheck` (`tsc -b`) — **1회** | 통과 |
| 공백·개행 | `git diff --check` | 통과 |
| 변경 범위 | `git status --porcelain` | 의도한 3개 경로만 |

### 4-1. 라우트 트리 실행을 뒤늦게 추가한 이유 — 검증이 백지를 놓쳤다

처음 22건에는 **모듈을 실제로 실행하는 검증이 없었다.** `PublicEventDetail` 은
`transformRequest` 로 **변환만** 했고(코드 문자열 검사), `routes.tsx` 는 아예 건드리지 않았다.

그 사이로 실제 장애가 지나갔다. 브라우저에서 **화면 전체가 백지**로 떴는데 원인은 이 티켓의
코드가 아니라 환경이었다.

```
routes.tsx
  └─ @/features/bets            ← 기준 HEAD(5fa24ae)에 S15P21A503-335 가 들어오면서 생긴 import
       └─ betsAdapter.ts        ← VITE_BETS_ADAPTER 가 없으면 모듈 로드에서 throw
```

`fe/.env` 에 `VITE_BETS_ADAPTER` 를 넣지 않았던 것이 원인이다. 어댑터 가드는 오타가 조용히
목업으로 떨어지는 것을 막으려고 **일부러 던지도록** 되어 있고, `fe/src` 에 에러 바운더리가
없어 라우트 트리 전체가 죽는다.

**변환 검사는 이것을 잡을 수 없다.** 모듈이 실행되지 않으면 모듈 최상위의 `throw` 에 닿지
않는다. 그래서 실행 검증을 추가했다.

| 확인한 것 |
|---|
| 프로세스 환경에 `VITE_*` 가 없다 — `fe/.env` 만으로 판정한다 |
| `routes.tsx` 가 **실행된다** (auth · point-charge · betting-events · **bets** 가드를 모두 통과) |
| `App.tsx` 가 실행된다 |
| `PublicEventDetail` 이 실행된다 (변환이 아니라 로드) |
| `toDetailError` 가 형식 오류에 재시도 없음을 준다 |

> 이 백지는 **커밋 대상 코드의 결함이 아니다.** `fe/.env` 는 `.gitignore:17` 에 걸려 커밋되지
> 않는 로컬 파일이다. 그러나 **워크트리를 새로 받는 사람이 같은 곳에서 막힌다** — §5 참조.

### 22건의 내용

| 묶음 | 확인한 것 |
|---|---|
| **[1] 여섯 경우 분류 (8)** | A 400→전용 문구 · B 404(서버) · B′ 404(목업 "경기를 찾을 수 없습니다."→같은 문구로 통일) · C `NETWORK_ERROR`→재시도 있음 · D 500 · D 502 · E `TypeError`→고정 문구·재시도 없음 · F `Error` 아닌 값(문자열·`undefined`) |
| **[2] 재시도 판정 회귀 (3)** | E·F·403 에서 `retryable === false` · **이전 판정(`status !== 400 && status !== 404`)과 결과가 실제로 갈리는 것**(이전 `true` → 지금 `false`) · C·5xx 는 `true` 유지(회귀 아님) |
| **[3] 메시지 누출 차단 (2)** | `Cannot read properties of undefined (reading 'options')` 가 결과 문구에 실리지 않음 · 파서 문구도 그대로 노출하지 않음 |
| **[4] 오류 번호 (3)** | `requestId` 가 500·404 에서 실려 나옴 · `ApiError` 아닌 오류에서 `undefined` |
| **[5] 실제 어댑터·파서 연동 (3)** | 목업 `getById('abc')`→A · `getById('999')`→B · **실제 파서** `parseBettingEventDetail({id,title})` 가 던진 `TypeError`→E |
| **[6] 화면 배선 (3)** | `toDetailError` 를 쓰고 옛 분기(`status !== 400`·`toErrorView`)가 남아 있지 않음 · 재시도 버튼이 `error.retryable` 을 봄 · **목록 링크가 오류 분기 밖에 있음** |

### 실행하지 못한 것

- **브라우저에서 통신 실패(C)·응답 형식 오류(E)를 재현하지 못한다.** 목업 어댑터는 네트워크를
  타지 않고 계약에 맞는 응답만 만든다. 브라우저로 볼 수 있는 것은 A(`/events/abc`)와
  B(`/events/999`)뿐이고 **그 둘은 담당자가 확인했다.** C·E·F 는 단위 검증으로만 확인했다
- **브라우저 확인을 Claude 가 하지 않았다.** 이 세션에 브라우저 도구가 연결되지 않아
  **담당자가 직접 확인했고 특이사항이 없었다**(`/events/abc` · `/events/999` · `/events/57`).
  확대·키보드 focus 는 확인 항목에 넣지 않았다 — 이번 변경에 새 조작 요소가 없다
- **실서버 연동** — BE·DB 를 띄우지 않았다. 서버가 주는 404·5xx 문구가 실제로 어떻게 오는지는
  확인하지 못했다. `client.ts` 의 코드 표를 근거로 삼았다
- **`pnpm fe:build`** — 실행하지 않았다. 라우팅·설정 변경이 없고 `tsc -b` 가 통과했다
- **루트 전체 `pnpm lint`·`pnpm typecheck`** — 변경이 `fe` 안에만 있어 실행하지 않았다

---

## 5. 남은 위험과 후속

### 완료 기준을 다 채우지 못했다

**"빈 화면·무한 로딩이 아니라" 중 무한 로딩은 이 티켓이 해결하지 않는다.**
`app/api/client.ts` 의 `fetch` 에 타임아웃이 없어, 서버가 응답을 주지 않으면 화면이 "불러오는
중…" 에 영구히 머문다. 오류 상태로 떨어지는 경로 자체가 없어서 `toDetailError` 가 호출되지
않는다.

[S15P21A503-351](https://ssafy.atlassian.net/browse/S15P21A503-351) 로 분리했다(`relates to`
링크). 근거는 그 계층이 로그인·충전·관리자·목록·상세가 모두 지나는 공용 계층이고, 체인
트랜잭션을 던지는 요청은 응답이 느려서 요청별 시간값 결정이 따로 필요하기 때문이다.

> **Jira 322 본문은 고치지 않았다.** 완료 기준 미충족 사실을 티켓에도 적을지 담당자 확인을
> 받지 못해 문서에만 남긴다. 322 를 완료로 옮기기 전에 판단이 필요하다.

### 그 외

1. **다른 feature 의 파서도 같은 상태다.** `auth`·`point-charge`·`bets`·관리자 API 의 파서가
   모두 `TypeError` 를 던지고, 그 화면들은 `toErrorView` 를 그대로 쓴다. 같은 방식으로 영문
   오류 문구가 노출될 수 있다. 이 티켓은 공개 상세 화면만 고쳤다 — **보고만 한다**
2. **파서 문구가 화면에서 사라졌다.** "이벤트 선택지 응답 형식이 올바르지 않습니다." 처럼
   어느 필드가 틀렸는지 알려주던 정보가 종류별 문구로 통일되면서 화면에서 없어졌다. 개발자는
   브라우저 콘솔에서 원본 `TypeError` 를 본다(잡은 오류를 콘솔에 남기지는 않으므로, 필요하면
   후속으로 로깅을 검토한다)
3. **`.env.example` 과 실제 필요 키가 어긋나면 앱이 백지가 된다 (후속 검토 대상).**
   이 워크트리에 `fe/.env` 를 만들 때 `VITE_BETS_ADAPTER` 를 빠뜨려 화면 전체가 백지로 떴다
   (§4-1). `fe/.env.example` 에는 그 키가 있으니 예시를 그대로 복사하면 되지만, **빠졌을 때
   드러나는 방식이 "백지"** 라는 것이 문제다 — 콘솔을 열지 않으면 원인을 알 수 없다.

   가드가 던지는 것 자체는 의도된 설계다(조용히 목업으로 떨어지는 것보다 낫다). 다만
   **에러 바운더리가 없어서** 그 의도가 "친절한 오류 화면" 이 아니라 "백지" 로 나타난다.
   `fe/.env` 는 `.gitignore:17` 에 걸린 로컬 파일이라 이 티켓의 커밋과 무관하지만,
   **워크트리를 새로 받는 사람이 같은 곳에서 막힌다.** 앱 최상위 에러 바운더리를 별도 티켓으로
   검토할 만하다 — 이 티켓 범위가 아니라 **보고만 한다**

### 하지 않은 것

- 타임아웃 (S15P21A503-351)
- `toErrorView`·`isRetryableError`·`client.ts` 수정
- 다른 feature 파서 정리
- 전역 `NotFound.tsx` 로 보내는 처리 (티켓이 명시적으로 배제)
- 오류 카드 디자인 변경, 자동 재시도, 오류 로그 전송
- 커밋·push·MR (별도 허락 대기)
