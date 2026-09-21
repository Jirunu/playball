# S15P21A503-818 결과 — 띄어쓰기 없는 긴 댓글 가로 넘침 수정

| | |
|---|---|
| 티켓 | [S15P21A503-818](https://ssafy.atlassian.net/browse/S15P21A503-818) (버그 · Medium) |
| 브랜치 | `bugfix/S15P21A503-818-comment-overflow` (`origin/develop` 기준) |
| 계획서 | [`docs/plan/frontend/S15P21A503-818-comment-overflow.md`](../../plan/frontend/S15P21A503-818-comment-overflow.md) |
| 결과 | 댓글 본문 `<p>` 에 **`break-keep wrap-anywhere`** 두 유틸리티를 추가했다. 변경 파일 **1개 · 실질 1줄**(+ 근거 주석) |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 세 가지

처음 보는 사람을 위해 용어부터 잡는다. CSS 에는 **"줄을 어디서 바꿀 수 있는가"** 를 정하는
속성이 둘 있고, 둘은 하는 일이 다르다.

| 속성 | 하는 일 | Tailwind 유틸리티 |
|---|---|---|
| `word-break` | **평상시** 어디서 끊어도 되는가 | `break-keep`(=`keep-all`) · `break-all` |
| `overflow-wrap` | 평상시 규칙만으로는 **넘칠 때** 비상으로 끊어도 되는가 | `break-words`(=`break-word`) · `wrap-anywhere`(=`anywhere`) |

셋째로 **min-content**. 상자가 줄바꿈을 최대한 써서 가장 좁아질 수 있는 폭이다. flex item 은
기본값이 `min-width: auto` 인데 그 값이 곧 min-content 이고, **CSS 에서 `min-width` 는
`max-width` 를 이긴다.** 이 버그의 뿌리가 여기다.

한국어 기준으로 `break-keep` 은 "어절(띄어쓰기) 단위로만 끊어라", `break-all` 은
"글자 사이 아무 데서나 끊어라"다. 브라우저 기본값은 한글을 CJK 로 보고 후자처럼 동작한다.

---

## 1. 구조 — 무엇이 어디에 있는가

### 1-1. 문제가 난 자리

```
fe/src/features/event-comments/components/CommentFeed.tsx
  └ <ul class="flex flex-col gap-2">                          (197행)
      └ CommentBubble.tsx
          └ <li class="flex justify-start|justify-end">       (152행)  ← row flex container
              └ <div class="ec-raised max-w-[86%] ...">       (157행)  ← flex item = 말풍선
                  ├ <div class="flex items-baseline">                  ← 머리줄
                  │   ├ <span class="min-w-0 truncate">닉네임          (165행) ✅ 원래 처리돼 있었음
                  │   └ <span class="ml-auto shrink-0">시각 · 삭제
                  └ <p class="... whitespace-pre-line ...">   (184행)  🔴 여기가 빠져 있었다
```

### 1-2. 바뀐 파일

| 파일 | 변경 |
|---|---|
| `fe/src/features/event-comments/components/CommentBubble.tsx` | 본문 `<p>` className 에 `break-keep wrap-anywhere` 추가, 위에 선택 근거 주석 (+26 / −1) |

**이것 하나뿐이다.** `fe/src/index.css`, 다른 feature 폴더, `CommentComposer.tsx` 는
읽기만 하고 건드리지 않았다.

---

## 2. 코드 — 무엇을 왜 그렇게 썼는가

### 2-1. 바뀐 한 줄

```diff
-          className={`mt-0.5 whitespace-pre-line text-body ${
+          className={`mt-0.5 break-keep wrap-anywhere whitespace-pre-line text-body ${
             comment.mine ? 'text-n-0' : 'text-navy'
           } ${clamped ? 'line-clamp-3' : ''}`}
```

`whitespace-pre-line` 과 `line-clamp-3` 은 **손대지 않았다.** 줄바꿈 보존과 접기/펼치기는
기존 동작이고, 둘 중 하나라도 건드리면 다른 것이 퇴행한다.

### 2-2. 왜 넘쳤는가

말풍선에 `max-w-[86%]` 가 걸려 있는데도 넘친 이유가 이 티켓의 핵심이다.

1. 말풍선 `<div>` 는 `<li class="flex">` 의 flex item → `min-width: auto` = min-content
2. 본문에 끊길 자리가 없으면 min-content = **그 문자열 전체 폭**
3. `min-width` 가 `max-width` 를 이긴다 → 86% 제한이 무시되고 상자가 부푼다
4. 접힌 상태에서는 `line-clamp-3` 이 딸려 오는 `overflow: hidden` 이 가려 준다 →
   **"펼치기"를 누르는 순간 드러난다**

### 2-3. 판단이 갈린 지점 — `break-keep` vs `break-all` vs `break-words`

댓글은 **한국어 문장과 공백 없는 문자열이 같이 올 수 있는** 자리다. 저장소의 다른 곳은
둘 중 하나로 갈려 있다 — 한글 문단은 `break-keep`(`LandingPage.tsx:141`,
`ResultSummaryPanel.tsx:218`, `PregameBriefPanel`, `LiveRelayPanel`), 지갑 주소·해시는
`break-all`(`WalletAddressReveal.tsx:46`, `SignupSignatureStep.tsx:130`). 댓글은 못 가른다.

| 후보 | 한국어 | 공백 없는 문자열 | flex min-content 축소 | 판정 |
|---|---|---|---|---|
| `break-words` | 영향 없음 | 끊음 | ❌ | **이 버그를 못 고친다** |
| `break-all` | 🔴 `말풍선이 넘` / `친다` | 끊음 | ✅ | 완료 기준 3번 위반 |
| `break-keep` 단독 | ✅ 어절 단위 | ❌ 안 끊음 | ❌ | 애초의 버그 그대로 |
| **`break-keep` + `wrap-anywhere`** | ✅ 어절 단위 | ✅ 끊음 | ✅ | **채택** |

**`break-words` 를 버린 이유가 가장 중요하다.** 티켓 본문과 흔한 직관은
`break-words`(=`overflow-wrap: break-word`)를 떠올리게 하지만, 원인이 2-2 의 min-content 인
이상 그것만으로는 부족하다. CSS Text Level 3 은 `break-word` 가 만든 줄바꿈 기회를
**intrinsic size(min-content) 계산에서 무시하라고** 정의한다. 즉 flex item 의 최소 폭이
그대로 남아 상자가 계속 부푼다. `overflow-wrap: anywhere` 만 min-content 를 줄인다.

**두 값이 충돌하지 않는 이유.** `word-break` 는 평상시 규칙, `overflow-wrap` 은 비상 규칙이라
층이 다르다. 한국어 문장은 `keep-all` 때문에 공백에서만 끊기고, 끊을 공백이 아예 없는
토큰(주소·해시·URL·`ㅋ`×200)에서만 `anywhere` 가 발동해 글자 단위로 접힌다.

**되돌리는 비용.** 팀이 `break-all` 쪽을 선호한다면 한 줄 교체다.

### 2-4. 대안으로 검토했다가 넣지 않은 것

말풍선 `<div>`(157행)에 `min-w-0` 을 추가하면 2-2 의 3번 단계를 막을 수 있다. 하지만
`wrap-anywhere` 가 이미 min-content 를 줄이므로 **둘 다 할 필요가 없다.** 최소 변경
원칙에 따라 넣지 않았다.

### 2-5. `wrap-anywhere` 는 이 저장소 첫 사용이다

Tailwind v4.1 에 들어온 유틸리티이고 설치본은 `tailwindcss@4.3.3` 이다. 새 의존성이 아니라
이미 쓰는 Tailwind 의 기존 유틸리티다. 첫 사용이라 **왜 `break-words` 가 아닌지** 를
코드 주석에 남겼다 — 다음 사람이 "더 흔한 클래스로 바꾸자"고 되돌리지 않게 하기 위해서다.

---

## 3. 검증 결과

전부 **실제로 실행**했다. 린트·타입체크는 규칙대로 각각 1회만 돌렸다.

| 단계 | 명령 | 결과 |
|---|---|---|
| 의존성 | `pnpm install --frozen-lockfile` | exit 0 |
| shared 빌드 | `pnpm --filter @app/shared build` | exit 0 |
| 린트 | `pnpm --filter fe lint` (oxlint) | exit 0, 출력 없음 |
| 타입 | `pnpm --filter fe typecheck` (`tsc -b`) | exit 0 |
| 프로덕션 빌드 | `VITE_*` export 후 `pnpm --filter fe build` | ✓ built in 3.64s |

빌드 산출물:

```
dist/assets/index-y__QONM5.css   62.58 kB │ gzip:  12.80 kB
dist/assets/index-ZlSitCh4.js   723.98 kB │ gzip: 201.31 kB
```

> 500 kB 청크 경고가 뜨지만 이번 변경과 무관한 **기존 경고**다 (CSS 한 줄이 늘었을 뿐 JS 는
> 주석만 늘었다).

### 3-1. 🔴 CSS 산출물 확인 — 유틸리티가 실제로 구워졌는가

Tailwind 유틸리티는 **JS 번들에 안 들어간다.** 클래스 문자열만 JS 에 있고 규칙은 CSS 로
나가므로, JS 번들 grep 으로는 "스타일이 적용된다"를 확인할 수 없다. CSS 를 직접 봤다.

```
$ grep -o "\.break-keep{[^}]*}" fe/dist/assets/*.css
.break-keep{word-break:keep-all}

$ grep -o "\.wrap-anywhere{[^}]*}" fe/dist/assets/*.css
.wrap-anywhere{overflow-wrap:anywhere}

$ grep -o "overflow-wrap:[a-z-]*" fe/dist/assets/*.css | sort -u
overflow-wrap:anywhere          ← 이번 변경으로 처음 생김
overflow-wrap:break-word

$ grep -o "word-break:[a-z-]*" fe/dist/assets/*.css | sort -u
word-break:break-all
word-break:keep-all
```

**두 규칙 모두 프로덕션 CSS 에 들어갔다.** `overflow-wrap:anywhere` 는 이번 변경 전에는
없던 규칙이다 (`fe/src` 전체에서 `wrap-anywhere` 사용처가 이 한 곳뿐).

### 3-2. 변경 범위 확인

```
$ git status --short
 M fe/src/features/event-comments/components/CommentBubble.tsx
?? docs/plan/frontend/S15P21A503-818-comment-overflow.md

$ git diff --stat
 .../event-comments/components/CommentBubble.tsx | 27 +++++++++++++++++++++-
 1 file changed, 26 insertions(+), 1 deletion(-)
```

`fe/src/index.css`·다른 feature·`CommentComposer.tsx` 는 변경되지 않았다.

---

## 4. 아직 안 끝난 것 / 남은 위험

### 4-1. 🔴 브라우저 실측을 못 했다

**이것이 가장 큰 구멍이다.** 위 검증은 전부 "클래스가 CSS 로 구워졌다"까지고,
**"펼쳤을 때 가로 스크롤이 실제로 사라졌다"는 확인하지 못했다.**

- 저장소에 FE 테스트 러너·headless 브라우저가 없다 (`fe/package.json` 에 vitest ·
  playwright · puppeteer 없음). `fe/AGENTS.md:92` 가 팀 합의 없이 테스트 프레임워크를
  추가하지 말라고 하므로 이 티켓에서 도구를 들이지 않았다.
- **사람이 확인해야 할 시나리오** (`pnpm fe:dev` → 이벤트 상세 → 댓글 도크):
  1. 공백 없는 200자(`ㅋ` 반복 또는 `0x` + 해시)를 쓰고 **펼치기** → 도크에 가로 스크롤이
     안 생기고 말풍선 안에서 접히는가
  2. 긴 한국어 문장 → 어절 중간에서 끊기지 않는가
  3. 줄바꿈 여러 개가 든 댓글 → 줄바꿈이 그대로 보이는가 (`whitespace-pre-line` 회귀 확인)
  4. 짧은 댓글 → 말풍선이 예전처럼 내용 폭으로 붙는가 (`wrap-anywhere` 가 min-content 를
     줄이므로 짧은 댓글 폭이 달라지지 않았는지 눈으로 본다. 이론상 max-content 기준이라
     안 변하지만 **확인 안 됨**)
  5. 접힌 상태에서 3줄 말줄임이 그대로인가

### 4-2. 남은 위험

| 위험 | 설명 |
|---|---|
| **묘비(삭제된 댓글) 본문은 안 고쳤다** | `CommentBubble.tsx:132-134` 의 `<p>` 는 고정 한국어 문구(`삭제한 댓글이에요`)라 사용자 입력이 없다. 넘칠 수 없어서 건드리지 않았다 |
| **입력 상한은 그대로** | `CommentComposer.tsx:13` `MAX_LENGTH = 200`. BE·DB 와 일치하므로 지시대로 건드리지 않았다. 200자 제한이 있어도 공백 없는 200자는 여전히 말풍선보다 길다 — 그래서 이 수정이 필요했다 |
| **전역 안전망 없음** | `fe/src/index.css` 에 `overflow-wrap`·`word-break` 전역 규칙이 없고 처리가 110곳 넘는 개별 클래스에 흩어져 있다. **S15P21A503-822** 의 범위라 손대지 않았다. 그 티켓이 전역 규칙을 넣으면 이 국소 클래스와 겹칠 수 있으니 그때 중복을 정리할지 판단한다 |
| **클래스 정렬** | `fe` 에 `prettier-plugin-tailwindcss` 가 없어 클래스 순서는 수동이다. 인접 코드(`PregameBriefPanel.tsx:368` `text-body break-keep whitespace-pre-line`)를 참고해 `break-*` 를 `whitespace-*` 앞에 뒀다. 기능에는 영향이 없다. 지시대로 `pnpm --filter fe format` 은 실행하지 않았다 |

### 4-3. 완료 기준 대조

| 완료 기준 | 상태 |
|---|---|
| 공백 없는 긴 댓글을 펼쳐도 가로 스크롤이 생기지 않는다 | 코드·CSS 레벨 충족. **브라우저 실측 안 됨** (4-1) |
| 줄바꿈 보존(`whitespace-pre-line`) 유지 | ✅ 해당 클래스를 그대로 뒀다 |
| 한국어가 어절 중간에서 끊기지 않는다 | ✅ `break-keep` 적용. `break-all` 을 의도적으로 피했다 |
| 댓글 외 다른 화면의 스타일을 바꾸지 않는다 | ✅ 변경 파일 1개, `index.css` 무변경 (3-2) |

### 4-4. 진행 상태

- Jira 티켓 상태를 **`진행 중`** 으로 바꿨다. 머지 후 `완료` 로 옮긴다
- **커밋·push·MR 은 하지 않았다.** 지시대로 변경만 남겼다
