# [S15P21A503-279] 프론트 협업 문서 정비 작업 결과

- **티켓**: [S15P21A503-279](https://ssafy.atlassian.net/browse/S15P21A503-279) — `[FE] 프론트 협업 문서를 현재 상태에 맞게 정비`
- **브랜치**: `docs/S15P21A503-279-fe-collab-docs`
- **계획서**: 없음 — 문서 2건 수정 + 1건 추가라 사용자 지시로 생략했다

**완료 기준 달성**

| 기준 | 결과 |
|---|---|
| AGENTS.md 스타일 서술이 확정된 토큰을 따른다 | ✅ §Styling And Assets 4개 항목 교체 |
| AGENTS.md 분석 순서에 `design-system.md` 가 있다 | ✅ 7번으로 추가, 이하 번호 이동 |
| `coding.md` §Styling 의 "미확정" 서술 정리 | ✅ 확정/미확정 구분 문장으로 교체 |
| 확정·미확정 구분이 문서에 남아 있다 | ✅ 미확정은 공용 컴포넌트 규격·animation·아이콘 3종으로 한정 |
| 관리자 화면 작업 안내 문서 존재 | ✅ `fe/docs/admin-betting-events-work-guide.md` |

---

## 1. 바꾼 것

### 1-1. `fe/AGENTS.md`

낡은 서술은 **"디자인 토큰, 브랜드 색상, 타이포그래피, breakpoint, 공용 컴포넌트 API는 확정되지
않은 것으로 취급하며 임의로 디자인 시스템을 만들지 않는다"** 였다. 토큰은 `-252`~`-255` 에서
확정되고 `-274` 에서 `index.css` 에 들어갔으므로 정반대 지시였다.

- 확정 범위(컬러·타이포·spacing·radius·elevation·breakpoint)는 `design-system.md` 를 따른다
- 토큰 구현이 `index.css` 의 `@theme` 이고, 값 변경은 문서 → 코드 순서라는 것을 명시
- 미확정 범위를 **공용 컴포넌트 variant API · animation · 아이콘 세트** 로 한정하고 이 범위만
  `styling.md` 의 스타일 소켓 계약을 따르게 했다
- 라이트 모드 전용 · 데스크톱 전용을 명시. "반응형 레이아웃 확인" 항목은
  `sm:` `md:` `lg:` 를 새로 쓸 이유가 없다는 문장으로 바꿨다 (`design-system.md` §8)
- 분석 순서 목록에 `design-system.md` 를 7번으로 넣었다

### 1-2. `fe/docs/conventions/coding.md`

§Styling 두 줄만 고쳤다. 첫 줄을 확정/미확정 구분으로, "반응형 화면" 을 데스크톱 전용으로.

### 1-3. `fe/docs/admin-betting-events-work-guide.md` [신규]

에픽 1.1 의 남은 화면 작업을 받는 사람이 읽을 인수인계 문서다. 7절 — 읽는 순서 · 파일 지도 ·
이 도메인에서 사고 나는 경계 6개 · `-275` 에서 검증된 토큰 적용 패턴과 `slate`/`indigo`/`red`
치환표 · 티켓별 지침 · 검증 절차 · 미정 항목.

티켓 설명을 컨벤션대로 2~3줄로 유지하려면 구체적인 지침을 둘 곳이 필요했다.
**대상 티켓이 모두 닫히면 지운다.**

## 2. 검증

문서 변경뿐이라 lint·typecheck·build 대상이 아니다.

| 단계 | 방법 | 결과 |
|---|---|---|
| 1. 서술 모순 잔존 | `grep -n "미확정\|확정되지 않" fe/AGENTS.md fe/docs/conventions/*.md` | ✅ 남은 것은 컴포넌트 규격·animation·아이콘 관련 문장뿐 |
| 2. 문서 링크 | 상대경로 수동 확인 | ✅ `design-system.md` · `AdminRouteGuard.tsx` 등 실제 존재 |
| 3. 포맷 | `prettier --check` 3개 파일 | ✅ 신규 문서 1건 `--write` 후 통과, 기존 2건은 포맷 변경 없음 |

## 3. 안 한 것 · 정정

- **`styling.md` 는 손대지 않았다.** 처음에 이 문서도 낡았다고 판단했으나 열어 보니 이미
  "컬러, 타이포그래피, spacing, radius, elevation, breakpoint는 확정되었고 `design-system.md`를
  따른다" 로 갱신되어 있었다. 다크 모드 확정도 반영돼 있다. 작업 범위가 2파일로 줄었다
- **관리자 화면의 `sm:` 접두사 제거** — 항상 참이라 동작에 영향이 없다. 안내 문서에 "손대는
  줄에서만 지운다" 로 적고 별도 작업으로 만들지 않았다
- **`buttonStyles.ts` 공용화** — 관리자 화면이 두 번째 사용처가 되는 시점에 판단할 일이다.
  안내 문서 2절에 결정 사항으로 남겼다
