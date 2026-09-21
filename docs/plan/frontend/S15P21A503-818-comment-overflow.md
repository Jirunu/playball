# S15P21A503-818 — 띄어쓰기 없는 긴 댓글이 펼쳐지면 가로 스크롤이 생긴다

| | |
|---|---|
| 티켓 | [S15P21A503-818](https://ssafy.atlassian.net/browse/S15P21A503-818) (버그 · Medium) |
| 제목 | [FE] 띄어쓰기 없는 긴 댓글이 펼쳐지면 가로 스크롤이 생긴다 |
| 브랜치 | `bugfix/S15P21A503-818-comment-overflow` (`origin/develop` 기준) |
| 담당 | 이현우 (FE) |
| 상위 에픽 | S15P21A503-2 [DEV] 개발 관련 기본 세팅 준비 |

**완료 기준** (티켓 원문)

- 공백 없는 긴 댓글을 펼쳐도 가로 스크롤이 생기지 않는다
- 줄바꿈이 보존되는 기존 동작(`whitespace-pre-line`)이 유지된다
- 한국어 문장이 어절 중간에서 어색하게 끊기지 않는다
- 댓글 외 다른 화면의 스타일을 바꾸지 않는다

---

## 1. 왜 이 작업이 필요한가

댓글 본문에 줄바꿈 규칙이 하나도 걸려 있지 않다. 한글·영문 문장은 공백에서 알아서 끊기니
평소엔 티가 안 나지만, **공백이 하나도 없는 긴 문자열**(지갑 주소, 트랜잭션 해시, 긴 URL,
`ㅋ` 200자)은 끊길 자리가 없어 말풍선 밖으로 흘러나간다.

접힌 상태에서는 `line-clamp-3` 이 `overflow: hidden` 을 같이 걸기 때문에 가려져 보이지
않는다. **"펼치기"를 누르는 순간** clamp 가 떨어지면서 드러난다 — 티켓 제목이 말하는
증상이 정확히 이것이다.

## 2. 현재 상태

### 2-1. 말풍선의 폭은 어떻게 정해지는가

```
<ul class="flex flex-col gap-2">              CommentFeed.tsx:197
  <li class="flex justify-start|justify-end"> CommentBubble.tsx:152   ← row flex container
    <div class="ec-raised max-w-[86%] ...">   CommentBubble.tsx:157   ← flex item = 말풍선
      <div class="flex items-baseline ...">                           ← 머리줄
        <span class="min-w-0 truncate">닉네임</span>         (165행) ← ✅ 이미 처리됨
        <span class="ml-auto shrink-0">시각 · 삭제</span>
      </div>
      <p class="mt-0.5 whitespace-pre-line text-body ...">  (184-189행) ← 🔴 본문, 처리 없음
```

**`max-w-[86%]` 가 있는데도 왜 넘치는가.** 말풍선 `<div>` 는 `<li class="flex">` 의
flex item이고, flex item의 기본 `min-width` 는 `auto` = **min-content 폭**이다. 본문에
끊길 자리가 없으면 min-content 가 그 문자열 전체 폭이 되고, CSS 에서 **`min-width` 는
`max-width` 를 이긴다.** 그래서 86% 제한이 무시되고 말풍선이 부풀어 도크 밖으로 나간다.

### 2-2. 이미 있는 것 / 없는 것

| | 상태 |
|---|---|
| 닉네임(165행) | `min-w-0 truncate` — 처리됨 |
| 본문(184-189행) | `whitespace-pre-line` + 조건부 `line-clamp-3` 뿐 — **끊김 규칙 없음** |
| 입력 상한 | `CommentComposer.tsx:232` `maxLength={MAX_LENGTH}`, `MAX_LENGTH = 200`(13행). BE·DB 도 200 — 일치하므로 **건드리지 않는다** |
| 전역 안전망 | `fe/src/index.css` 에 `overflow-wrap`·`word-break` 전역 규칙 없음 — **S15P21A503-822 의 범위**, 여기서는 읽기만 |
| 스타일링 | Tailwind CSS 4 (`tailwindcss@4.3.3`) 단일 방식. CSS Modules·styled-components 없음 |

## 3. 무엇을 할 것인가

### 3-1. 유틸리티 선택 — `break-keep` + `wrap-anywhere`

댓글은 **한국어 문장과 공백 없는 문자열이 같이 올 수 있는** 거의 유일한 자리다. 저장소의
다른 곳은 둘 중 하나로 갈려 있다.

| 후보 | CSS | 한국어 | 공백 없는 문자열 | flex min-content 축소 |
|---|---|---|---|---|
| `break-words` | `overflow-wrap: break-word` | 영향 없음 | 끊음 | ❌ **안 됨** — 스펙상 `break-word` 가 만든 줄바꿈 기회는 min-content 계산에서 무시된다 |
| `break-all` | `word-break: break-all` | 🔴 어절 중간에서 끊김 | 끊음 | ✅ |
| `break-keep` | `word-break: keep-all` | ✅ 어절 단위 | ❌ 안 끊음 | ❌ |
| **`break-keep wrap-anywhere`** | `keep-all` + `overflow-wrap: anywhere` | ✅ 어절 단위 | ✅ 끊음 | ✅ |

**고르는 것: `break-keep wrap-anywhere`.**

- `break-keep` 단독으로는 안 된다 — 애초에 안 끊기는 게 문제다.
- `break-all` 단독은 완료 기준 3번("한국어 문장이 어절 중간에서 어색하게 끊기지 않는다")을
  깬다. `말풍선이 넘` / `친다` 처럼 낱말이 두 동강 난다.
- `break-words` 단독은 **이 버그를 못 고칠 가능성이 높다.** 위 2-1 의 원인이 flex item 의
  min-content 이고, CSS Text 3 은 `overflow-wrap: break-word` 가 만든 줄바꿈 기회를
  intrinsic size 계산에서 **무시하라고** 정의한다. `overflow-wrap: anywhere` 만 min-content
  를 줄인다.
- 두 값은 서로 싸우지 않는다. `word-break` 는 **평상시** 어디서 끊을지, `overflow-wrap` 은
  **그래도 넘칠 때** 비상으로 끊을지를 정한다. 그래서 한국어 문장은 공백에서만 끊기고,
  끊을 공백이 없는 긴 토큰만 글자 단위로 접힌다. 정확히 원하는 조합이다.
- `wrap-anywhere` 는 Tailwind v4.1 에 들어온 유틸리티이고, 설치본은 4.3.3 이다
  (`node_modules/.pnpm/tailwindcss@4.3.3/.../dist/lib.js` 에서 `wrap-anywhere` 확인함).
  저장소에 첫 사용이므로 **왜 `break-words` 가 아닌지 코드 주석에 남긴다.**

### 3-2. 파일 단위 변경

| 파일 | 변경 |
|---|---|
| `fe/src/features/event-comments/components/CommentBubble.tsx` | 본문 `<p>`(184-189행)의 className 에 `break-keep wrap-anywhere` 추가 + 선택 근거 주석 |

그 외 파일은 **건드리지 않는다.** 말풍선 `<div>`(157행)에 `min-w-0` 을 추가하는 대안도
있지만, `wrap-anywhere` 가 min-content 를 이미 줄이므로 **둘 다 할 필요가 없다.** 최소
변경 원칙에 따라 한 줄만 고친다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 의존성 | `pnpm install --frozen-lockfile` → 성공 |
| 2. shared 빌드 | `pnpm --filter @app/shared build` → 성공 |
| 3. 린트 | `pnpm --filter fe lint` **1회** → 통과 |
| 4. 타입 | `pnpm --filter fe typecheck` **1회** → 통과 |
| 5. 프로덕션 빌드 | `infra/compose/fe.build.args` 의 `VITE_*` 를 export 한 뒤 `pnpm --filter fe build` → 성공 |
| 6. CSS 산출물 | `fe/dist/assets/*.css` 에 `word-break:keep-all` 과 `overflow-wrap:anywhere` 규칙이 들어갔는지 grep. **JS 번들 grep 으로는 확인되지 않는다** — Tailwind 유틸리티는 CSS 로만 나간다 |

🔴 **브라우저 실측은 하지 않는다.** 저장소에 FE 테스트 러너·headless 브라우저가 없고
(`fe/package.json` 에 vitest·playwright·puppeteer 없음), 이 티켓 범위에 도구를 새로
들이지 않는다. 실제 렌더링 확인은 사람이 해야 하며 결과 문서에 그렇게 적는다.

## 5. 하지 않을 것

- `fe/src/index.css` 전역 규칙 — **S15P21A503-822** 가 맡는다. 여기서는 읽기만 한다
- `event-comments` 밖의 다른 feature 폴더
- `CommentComposer.tsx` 의 `MAX_LENGTH` / `maxLength` — BE·DB 와 이미 200 으로 일치
- `line-clamp-3` 접기/펼치기 동작, `COLLAPSE_THRESHOLD`
- `whitespace-pre-line` 제거·교체 (제거하면 줄바꿈 보존이 퇴행한다)
- `pnpm --filter fe format` 실행
- 새 스타일링 라이브러리·의존성 추가
- 커밋 · push · MR

## 6. 열린 질문

- 없음. `break-keep` vs `break-all` vs `break-words` 판단은 3-1 에 근거와 함께 적었다.
  `break-all` 이 더 낫다는 판단이 팀에 있으면 되돌리는 비용은 한 줄이다.
