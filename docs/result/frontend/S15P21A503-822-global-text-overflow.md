# S15P21A503-822 결과 — 긴 텍스트가 화면 밖으로 넘치는 3자리를 고친다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-822](https://ssafy.atlassian.net/browse/S15P21A503-822) |
| 브랜치 | `bugfix/S15P21A503-822-global-text-overflow` |
| 계획서 | [`docs/plan/frontend/S15P21A503-822-global-text-overflow.md`](../../plan/frontend/S15P21A503-822-global-text-overflow.md) |
| 결과 | **전역 규칙을 넣지 않았다.** 검증해 보니 티켓이 지목한 8자리 중 4자리는 길이 상한으로 이미 해소됐고 1자리는 오진이었다. 실제로 남은 3자리(4줄)만 고쳤다 |

---

## 0. 개념 정리 — 왜 `break-words` 로는 안 되나

이 문서 전체가 이 한 가지 위에 서 있다.

flex·grid 자식은 `min-width: auto` 라서 **최소 폭이 min-content**(안 끊긴 가장 긴 덩어리)가
된다. 부모는 그 값 아래로 자식을 줄이지 못한다.

그런데 CSS Text 명세상 **`overflow-wrap: break-word` 는 min-content 계산에 반영되지 않는다.**
글자는 줄바꿈되지만 부모가 보는 최소 폭은 그대로라, 부모가 밀려 화면 밖으로 나간다.
min-content 를 실제로 줄이는 것은 **`overflow-wrap: anywhere`** 뿐이다.

| Tailwind | CSS | 한국어 문장 | 무공백 덩어리 | **min-content 축소** |
|---|---|---|---|---|
| `break-words` | `overflow-wrap: break-word` | 어절 유지 ✅ | 끊음 | **❌** |
| `break-all` | `word-break: break-all` | **어절 중간을 자름** ❌ | 끊음 | ✅ |
| `break-keep` + `wrap-anywhere` | `word-break: keep-all` + `overflow-wrap: anywhere` | 어절 유지 ✅ | 끊음 | ✅ |

`S15P21A503-818`(댓글)이 **둘을 한 벌로** 쓴 이유이고, 이 티켓도 같은 벌을 쓴다.

## 1. 구조 — 무엇을 왜 안 했나

### 🔴 착수 직전 검증에서 티켓 전제의 절반이 무너졌다

각 자리가 그리는 필드의 **UI 입력 상한**을 확인했다. BE DTO 는 대부분 아직 200 이지만,
화면 상한이 실질적 방어선이다.

| 자리 | 필드 | UI 상한 | 판정 |
|---|---|---|---|
| `AdminPendingEventList:99` | 베팅 제목 | **20** (`-805`) | ✅ 해소 |
| `AdminBettingEventCard:226,333` | 베팅 제목 | **20** | ✅ 해소 |
| `RaffleResultPage:229` | 닉네임 | **8** (`-744`) | ✅ 해소 |
| `InfoPanel` `PanelNotice` | — | — | ✅ **오진** |
| `AdminRaffleList:329,398` | 응모 제목 | **200** | 🔴 고쳤다 |
| `RaffleResultPage:203` | 상품명 | **200** | 🔴 고쳤다 |
| `PublicEventList:795` | 검색어 | **200** | 🔴 고쳤다 |

**`PanelNotice` 는 넘칠 수 없는 자리였다.** 호출처 4곳(`PregameBriefPanel:127,132` ·
`ResultSummaryPanel:153,158`)이 전부 하드코딩된 한국어 상수라 사용자·서버 데이터를
그리지 않는다.

**티켓의 좌표도 전부 낡아 있었다** — `-821` 이 36곳을 지우며 줄이 밀렸다. 8개 중 2개만
맞았고 나머지는 패턴으로 다시 찾았다.

### 🔴 실제 방어선은 줄바꿈 처리가 아니라 길이 상한이었다

`-805`(제목 200→20)·`-744`(닉네임 8)가 이 티켓 작업량의 절반을 이미 없앴다. 티켓이 쓰인
시점에는 맞는 진단이었고, **그 뒤 머지된 것들이 원인을 위에서 막았다.**

### 전역 규칙을 포기했다 (사용자 결정, 2026-09-21)

| | 전역 규칙 | 실제로 한 것 |
|---|---|---|
| 변경 | `index.css` + 개별 + 문서 | **4줄** |
| 회귀 면적 | 🔴 261곳의 min-content 계산 | 3화면 |

`fe/` 에 테스트 러너가 없어 **회귀를 잡아 줄 장치가 사람 눈뿐이다.** 이미 길이 상한이
막고 있는 문제를 위해 261곳의 레이아웃 계산을 동시에 바꾸는 위험을 지지 않기로 했다.

⚠️ **완료 기준 2(*"전역 규칙이 있어 새 화면이 기본적으로 안전하다"*)를 포기했다.**
티켓 본문에서 내리고 경위를 적었다.

## 2. 코드 — 파일별로

**3파일, 4줄.** 삭제한 동작이 없다.

### 2-1. `AdminRaffleList.tsx:329` — flex 자식 안의 `break-words`

```tsx
<div className="flex flex-wrap items-start justify-between gap-3">
  <div>                                      {/* min-width:auto → min-content */}
-   <h2 className="break-words text-h3 text-navy">{event.title}</h2>
+   <h2 className="break-keep wrap-anywhere text-h3 text-navy">{event.title}</h2>
```

**`-818` 댓글과 완전히 같은 구조다.** `break-words` 가 붙어 있어도 안쪽 `div` 의 min-content
가 안 줄어 부모 flex 를 민다. §0 을 코드 주석으로 남겼다 — 다음 사람이 `break-words` 로
되돌리지 않게.

### 2-2. `AdminRaffleList.tsx:398` — 추첨 확인 다이얼로그

같은 제목을 그린다. 다이얼로그는 `max-w-read` 안이라 더 좁다.

### 2-3. `RaffleResultPage.tsx:201` — 🔴 유일하게 대외 노출되는 자리

```tsx
- className={`mt-1 break-keep text-body-sm ...`}
+ className={`mt-1 break-keep wrap-anywhere text-body-sm ...`}
```

`break-keep`(= `word-break: keep-all`)만 있고 `overflow-wrap` 이 없어서 **200자 무공백이
아예 안 끊겼다.** `<span>{result.prize.name}</span>` 은 손대지 않았다 — `overflow-wrap` 과
`word-break` 는 **상속되는 속성**이라 `<p>` 한 줄로 덮인다.

**셋 중 이 자리만 일반 사용자에게 보인다.** 관리자가 넣은 상품명을 모든 사용자가 본다.

### 2-4. `PublicEventList.tsx:795` — 검색어 칩

```tsx
- className="inline-flex items-center gap-1.5 rounded-full ..."
+ className="inline-flex max-w-full items-center gap-1.5 rounded-full ... break-keep wrap-anywhere ..."
```

칩 라벨은 `` `검색어 “${appliedKeyword}”` `` 이고 검색 입력은 `KEYWORD_MAX_LENGTH = 200`
이다. `max-w-full` 을 함께 넣은 것은 칩이 `inline-flex` 라 **부모 폭을 넘어서도 커질 수
있기** 때문이다. 라벨은 익명 flex 항목(텍스트 노드)이라 클래스를 붙일 수 없는데,
상속되는 두 속성이라 부모에 걸면 닿는다.

## 3. 검증 결과

- [x] 단위 테스트 — **해당 없음** (`fe/` 에 테스트 러너가 없다)
- [x] `pnpm typecheck` 1회 통과
- [x] `pnpm lint` 1회 통과
- [ ] **브라우저 확인 — 하지 않았다** (§4)

## 4. 아직 안 끝난 것 · 남은 위험

1. 🔴 **브라우저에서 눌러보지 않았다.** 근거는 `-818` 이 같은 벌로 같은 구조를 고쳐 동작을
   확인했다는 것과, 상속 속성이라는 명세뿐이다. **확인 방법**: 관리자 응모 생성에서 제목·
   상품명에 무공백 200자를 넣고 목록·추첨 다이얼로그·결과 화면을, 이벤트 목록에서 무공백
   200자를 검색해 칩을 본다. `document.documentElement.scrollWidth > clientWidth` 가 판정이다
2. 🔴 **완료 기준 2 를 채우지 않았다** (§1). 새 화면은 여전히 사람이 기억해서 클래스를
   붙여야 한다. 지금은 길이 상한이 대신 막고 있는데 **그 상한이 느슨해지면 함께 무너진다**
3. **BE 상한은 그대로 200 이다.** 화면 상한은 브라우저가 사용자 입력에만 거는 것이라
   API 를 직접 부르면 200자가 들어온다. 이번 4줄은 그 경우에도 화면을 지킨다
4. **`break-words` 159곳을 그대로 뒀다.** 대부분 flex 자식이 아니거나 길이 상한이 막고
   있어 무해하다. 전수 검토는 범위 밖으로 뒀다
5. **`break-all` 29곳을 검토하지 않았다.** 주소·해시 전용이면 맞는 선택인데 확인하지 않았다
6. **줄바꿈 관례가 여전히 문서에 없다.** `styling.md`·`design-system.md` 어디에도 없어
   (`grep` 0건) 다음 사람이 §0 을 다시 알아내야 한다. 전역 규칙을 포기하면서 문서화도
   같이 빠졌다 — **별도 티켓이 필요하다**
