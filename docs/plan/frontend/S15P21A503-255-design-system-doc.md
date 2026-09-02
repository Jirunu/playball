# S15P21A503-255 디자인 시스템 문서 작성 — 계획서

| | |
|---|---|
| 티켓 | [S15P21A503-255](https://ssafy.atlassian.net/browse/S15P21A503-255) [FE] 디자인 시스템 문서 작성 |
| 브랜치 | `docs/S15P21A503-251-design-system` |
| 담당 | 임지영 (FE) |
| 상위 에픽 | [S15P21A503-251](https://ssafy.atlassian.net/browse/S15P21A503-251) [DESIGN] 서비스 UI 디자인 |
| SP | 2 |

**완료 기준**

1. 문서가 `develop` 에 머지되었다
2. `styling.md` 의 Deferred Decisions 가 실제 결정 상태와 일치한다

> **이 티켓은 앞 세 개와 성격이 다르다.** 252~254 는 `docs/` 아래 문서만 만들었다.
> 이 티켓은 **`fe/` 를 실제로 수정하고 MR 을 낸다.** 에픽의 마지막이다.

---

## 1. 왜 이 작업이 필요한가

[-252](https://ssafy.atlassian.net/browse/S15P21A503-252) · [-253](https://ssafy.atlassian.net/browse/S15P21A503-253) · [-254](https://ssafy.atlassian.net/browse/S15P21A503-254) 가 `blocks` 로 이 티켓을 막고 있었고, 셋 다 끝났다.

**세 결정이 `docs/result/frontend/` 에 흩어져 있다.** 화면을 만들 사람이 세 문서를 찾아 읽어야 하는 상태다.
그리고 [`fe/docs/conventions/styling.md`](../../../fe/docs/conventions/styling.md) 는 **여전히 "아직 결정되지 않았다"고 말하고 있다** — 문서와 실제가 어긋나 있다.

## 2. 현재 상태

### 2-1. 확정된 결정 세 개 (커밋됨)

| 티켓 | 결과 문서 | 확정 내용 |
|---|---|---|
| -252 | `docs/result/frontend/S15P21A503-252-color-palette.md` | 브랜드 2색 · 중립 8 · 상태색 4×3 · 대비 20개 검증 |
| -253 | `docs/result/frontend/S15P21A503-253-typography.md` | Pretendard Variable · 11단계 · 굵기 3종 |
| -254 | `docs/result/frontend/S15P21A503-254-layout-scale.md` | 컨테이너 1200/720 · spacing 8 · radius 5 · elevation 4 · z-index 7 |

### 2-2. `styling.md` 가 실제와 어긋난 곳 — 네 군데

| 절 | 현재 내용 | 문제 |
|---|---|---|
| `Status` | *"색상, 타이포그래피, spacing scale, breakpoint, 아이콘, motion과 공용 UI 컴포넌트 규격은 아직 결정되지 않았다"* | 앞 다섯 개가 결정됐다 |
| `Deferred Decisions` | 5개 항목 전부 미확정으로 나열 | 3개 확정 + dark mode 확정(만들지 않음) |
| Deferred 절 마지막 문장 | *"미확정 값을 `src/index.css`의 전역 token… 등록하지 않는다"* | 이제 확정됐으므로 등록해야 한다 |
| `Review Checklist` | spacing 관련 항목 없음 | -254 가 추가를 요청했다 (아래 3-3) |

### 2-3. Deferred 에 실제로 남는 것 — 3개

확정분을 걷어내면 이것만 남는다.

- Button · Input · Card · Modal 등의 **공용 variant API** → 컴포넌트 티켓
- **animation** → 미정
- **icon set** → 미정

`dark mode` 는 **"만들지 않는다"로 확정**됐으므로 미확정 목록에서 빼고 확정 규칙으로 옮긴다.

## 3. 무엇을 할 것인가

### 3-1. 신규 — `fe/docs/conventions/design-system.md`

세 결과 문서의 **확정 값과 사용 원칙만** 옮긴다. **근거는 옮기지 않고 링크한다.**

| 담을 것 | 담지 않을 것 |
|---|---|
| 토큰 값 전체 (색 · 타이포 · 레이아웃) | 후보 비교표, ΔE 계산 과정 |
| 사용 원칙 (252 6개 + 253 7개 + 254 6개) | 검증 수치 상세 |
| Tailwind 4 `@theme` 적용 코드 | 판정 과정, 탈락 사유 |
| 쓰지 않을 패턴 | |
| 근거 문서 링크 | |

**근거를 복제하지 않는 이유**: 두 곳에 있으면 한쪽만 고쳐져서 갈라진다.
값은 여기, 근거는 `docs/result/` — 역할을 나눈다.

### 3-2. 신규 절 — "쓰지 않을 패턴"

**새로 추가할 규칙은 하나뿐이다.**

```
그라데이션 배경을 쓰지 않는다. 팔레트는 단색 면으로만 쓴다.
```

나머지 후보(글로우 금지 · radius 동심원 · 라임 오용 · 숫자 표시 · 가운데 정렬 · 카드 층위 · hit target · 이모지 상태 표시)는
**이미 세 문서의 사용 원칙에 들어 있다.** 중복해서 적지 않고 원칙 절로 통합한다.

면적·비율 판단(네이비 면 크기, 라임 배분, 미학적 리스크 위치)은 **화면 시안 단계에서 정한다** — 화면 없이는 근거가 없다.

### 3-3. 수정 — `fe/docs/conventions/styling.md`

2-2 표의 네 군데를 고친다.

- `Status` → 확정 항목과 미확정 항목을 구분해 다시 쓴다. `design-system.md` 로 안내
- `Deferred Decisions` → 3개만 남긴다 (2-3)
- "미확정 값을 등록하지 않는다" → **"확정된 토큰은 `design-system.md` 를 따른다. 그 밖의 값을 임의로 만들지 않는다"** 로 전환
- `Review Checklist` → 항목 추가:
  - `spacing` 을 8단계 안에서 골랐는가? (Tailwind 가 임의 배수를 생성하므로 **설정으로 막히지 않는다**)
  - 새로 만든 색 · 크기 · 간격 값이 `design-system.md` 에 있는가?

`When Design Is Decided` 절의 5단계는 **그대로 둔다.** 3·4단계(코드 적용, 마이그레이션)가 아직 남아 있어 유효하다.

### 3-4. 신규 — ADR (열린 질문, 6절 Q1)

`styling.md` 의 `When Design Is Decided` **2단계가 ADR 을 요구한다.**

> 되돌리기 어렵거나 여러 영역에 영향을 주는 결정은 저장소 규칙에 따라 ADR로 남긴다.

### 3-5. 결과 문서

`docs/result/frontend/S15P21A503-255-design-system-doc.md`

### 파일 정리

| 경로 | 상태 |
|---|---|
| `docs/plan/frontend/S15P21A503-255-design-system-doc.md` | 신규 — 이 문서 |
| **`fe/docs/conventions/design-system.md`** | **신규 — 이 티켓의 핵심 산출물** |
| **`fe/docs/conventions/styling.md`** | **수정** |
| `docs/adr/0007-*.md` | 신규 (Q1 결정 후) |
| `docs/result/frontend/S15P21A503-255-design-system-doc.md` | 신규 |

## 4. 검증

**이 티켓은 `fe/` 를 건드린다.** 앞 세 개와 다르다.

| 항목 | 방법 |
|---|---|
| `pnpm lint` | **MR 직전 한 번 실행.** `.md` 는 oxlint 대상이 아니지만 컨벤션이 MR 전 실행을 요구한다 |
| `pnpm typecheck` | **MR 직전 한 번 실행.** 같은 이유 |
| 문서 정합성 | `design-system.md` 의 모든 값을 세 결과 문서와 **1:1 대조**한다. 옮겨 적다 틀리면 이 문서가 틀린 기준이 된다 |
| 링크 | 상대경로 링크가 저장소에서 실제로 열리는지 확인 |
| Deferred 일치 | 완료 기준 2 — `styling.md` 미확정 목록이 실제와 맞는지 대조 |

⚠️ **`design-system.md` 의 값 옮겨 적기가 이 티켓의 유일한 실질 위험이다.**
숫자 하나 틀리면 앞 세 티켓의 검증이 무의미해진다. 기계적으로 대조한다.

## 5. 하지 않을 것

- **`fe/src/index.css` 에 토큰 등록** — 코드 변경이라 `[DEV]` 에픽([-2](https://ssafy.atlassian.net/browse/S15P21A503-2)) 하위 별도 티켓
- **기존 화면 마이그레이션** — `text-sm` 63곳 · `p-2.5` 7곳 · `p-5` 3곳 · `sm:` 18곳 · `max-w` 도입. 위와 같은 티켓
- **폰트 로드 코드 추가** — 같은 티켓
- **공용 컴포넌트 variant API** — 컴포넌트 티켓
- **animation · icon set** — 미정으로 남긴다
- **랜딩 디스플레이 폰트** — 랜딩 티켓. 슬롯만 비워 둔 상태 유지

## 6. 열린 질문 — 결정 필요

### Q1. ADR 을 쓸 것인가 🔴

`styling.md` 가 명시적으로 요구하고, 루트 `CLAUDE.md` 문서 지도에도 *"되돌리기 어려운 결정 → `docs/adr/`"* 가 있다.
저장소에 ADR-0000 ~ 0005 와 `template.md` 가 이미 있다.

**쓸 근거**
- 디자인 토큰은 **전 화면에 영향**을 준다
- 되돌리려면 마이그레이션이 걸린다 — 실제로 되돌리기 어렵다
- `styling.md` 가 우리 계약이고 그 계약이 요구한다

**안 쓸 근거**
- 세 결과 문서가 근거를 이미 상세히 담고 있어 **중복**이 된다

→ **쓰되 짧게 쓰는 것을 권한다.** ADR 의 역할을 "결정이 있었다 + 되돌리려면 무엇이 걸린다"로 한정하고,
값은 `design-system.md`, 근거는 `docs/result/` 로 링크한다. 제목 초안:

```
ADR-0007. 디자인 토큰을 확정하고 라이트 모드 단일 테마로 간다
```

### Q2. MR 을 이 티켓에서 낼 것인가 🟡

이 브랜치는 **티켓 4개를 담고 있다**(-252 ~ -255). 에픽 브랜치로 통합한 결정(2026-09-02)에 따른 것이다.

결정할 것:
- **MR 본문에 닫는 티켓 4개를 명시**한다 (컨벤션 이탈에 대한 보완)
- **리뷰어에게 미리 알렸는지** — "디자인 문서 4티켓을 한 MR 로 낸다" 한마디가 필요하다
- MR 생성은 **별도로 허락을 받는다.** 커밋 허락이 push 허락이 아니다

### Q3. `design-system.md` 의 분량 🟢

세 결과 문서를 합치면 값만 옮겨도 상당한 분량이 된다.
**한 파일로 둘지, 색·타이포·레이아웃 세 파일로 쪼갤지** 판단이 필요하다.

→ **한 파일을 권한다.** 화면 만드는 사람이 한 곳만 열면 되는 게 이 티켓의 목적이다.
쪼개면 다시 세 곳을 찾아야 한다.
