# S15P21A503-253 타이포그래피 체계 정의 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-253](https://ssafy.atlassian.net/browse/S15P21A503-253) [FE] 타이포그래피 체계 정의 |
| 브랜치 | `docs/S15P21A503-251-design-system` |
| 계획서 | [S15P21A503-253-typography.md](../../plan/frontend/S15P21A503-253-typography.md) |
| 상위 에픽 | [S15P21A503-251](https://ssafy.atlassian.net/browse/S15P21A503-251) [DESIGN] 서비스 UI 디자인 |

**한 줄 결과** — 본문 폰트를 **Pretendard Variable** 로 확정하고, `heading` 5 · `body` 3 · `metric` 3 = **11단계 스케일**과 굵기 3종을 정했다.
전제는 **데스크톱 웹 전용**, 본문 기준 **16px**, 단위는 **rem**.

> **범위** — 이 문서는 **어떤 단계가 있고 각 단계가 어떤 용도인가**까지다.
> 컴포넌트별 배정(버튼 글자 크기, 뱃지 크기 등)은 컴포넌트 티켓에서 정한다.
> 폰트 로드 코드와 기존 화면 마이그레이션은 `[DEV]` 에픽 하위 별도 티켓이다.

---

## §0 개념 정리

| 용어 | 뜻 |
|---|---|
| **variable font** | 굵기·너비를 연속값으로 담은 한 개의 폰트 파일. 굵기를 여러 개 써도 파일이 늘지 않는다 |
| **`unicode-range` 서브셋** | 폰트를 문자 코드 구간별로 쪼갠 것. 브라우저가 **페이지에 실제로 나온 글자가 든 조각만** 내려받는다 |
| **`tabular-nums`** | 숫자 글자폭을 모두 같게 만드는 OpenType 기능(`tnum`). **폰트가 지원해야 효과가 있다** |
| **line-height 비율** | 글자 크기에 대한 줄 간격 배수. 한글은 받침 때문에 라틴보다 큰 값이 필요하다 |
| **`rem`** | 브라우저 기본 글자 크기(보통 16px) 기준 배수. 사용자가 글자 크기를 키우면 함께 커진다 |

---

## 1. 전제 — 데스크톱 웹 전용

**모바일 대응을 하지 않는다** (2026-09-02 결정). 이 전제가 세 가지를 바꿨다.

1. 검증 폭이 **1280 / 1440px** 로 고정된다
2. 본문 16px 이 더 확실해진다 — 데스크톱은 시청 거리가 멀다
3. `line-height` 를 넉넉히 줄 때 걸리던 **"모바일 정보량" 트레이드오프가 사라졌다**

⚠️ **[-254](https://ssafy.atlassian.net/browse/S15P21A503-254) 티켓 설명에 "375px 모바일 대응을 기준에 포함한다"가 남아 있다.** 이 결정과 어긋나므로 수정해야 한다.

## 2. 폰트 — Pretendard Variable

### 2-1. 후보 비교 (실측)

각 폰트의 CSS 를 받아 서브셋 조각 수와 파일 크기를 직접 측정했다.

| | 조각 수 | 조각당 | 전체 | 굵기 처리 |
|---|---|---|---|---|
| **Pretendard Variable** | **92** | ~33 KB | ~2.9 MB | **한 파일에 45~920 전 범위** |
| Noto Sans KR (3굵기) | 124 | ~28 KB | ~3.4 MB | 굵기별 파일 분리 |
| IBM Plex Sans KR (3굵기) | 282 | — | ~3.4 MB | 굵기별 분리 |

**전체 용량은 의미가 없다.** 셋 다 `unicode-range` 로 쪼개져 있어 아무도 전체를 내려받지 않는다.

**결정적 차이는 variable 이라는 점이다.** 굵기를 3종 쓰든 5종 쓰든 Pretendard 는 조각 수가 그대로인데,
Google Fonts 계열은 **굵기마다 조각이 따로 생긴다.** 우리가 굵기 3종을 쓰므로 그 차이가 3배다.

### 2-2. 사양

| | |
|---|---|
| 굵기 범위 | **45 ~ 920** (연속) |
| 라이선스 | **SIL Open Font License** — 상업적 사용 가능 |
| 문자 집합 | 라틴 · 한글 · 일본어 |
| 출처 | 라틴은 **Inter**, 한글은 Source Han Sans 기반 |
| 로딩 권장 | **variable dynamic subset** — family name `"Pretendard Variable"` |
| 고정폭 변형 | **없음** |

### 2-3. 왜 시스템 스택이 아닌가

현재 저장소에는 폰트 선언이 **하나도 없다** (`index.html` 에 link 없음, `index.css` 는 tailwind import 한 줄, `src/` 에 `font-family` 0건).
따라서 한글이 **OS 기본 폰트로 떨어진다** — Windows 맑은 고딕, macOS Apple SD Gothic Neo.

[-252](https://ssafy.atlassian.net/browse/S15P21A503-252) 에서 색을 ΔE 단위로 정밀하게 정해놓고 글꼴이 환경마다 바뀌는 것은 앞뒤가 맞지 않는다.

### 2-4. 디스플레이 폰트 슬롯은 비워 둔다

Atlassian 은 폰트를 **역할별로 3종** 둔다 — Charlie Sans(브랜드·마케팅) / Atlassian Sans(앱 본문) / Atlassian Mono(코드).
**본문 1종 + 디스플레이 1종**이 표준 구성이다.

우리도 **랜딩 페이지에는 다른 폰트를 쓸 예정**이지만, **이 티켓에서 정하지 않는다.**
랜딩 화면이 아직 없어 정할 근거가 없다. 디스플레이 슬롯이 **하나 열려 있다**는 것만 기록한다.

→ 랜딩 티켓에서 채운다. 그때 `Pretendard` 와의 대비를 고려해 고르면 된다.

---

## 3. 확정 스케일 — 11단계

Atlassian 의 4계열 구조(heading / body / **metric** / code)를 참고했다.
`code` 는 우리 서비스에 코드 표시가 없어 만들지 않았고, 대신 **`metric`(숫자 강조)을 도입했다.**

### 3-1. Heading — 5단계, **전부 700**

| 토큰 | rem | px | line-height | 비율 | letter-spacing | 용도 |
|---|---|---|---|---|---|---|
| `h1` | 2 | 32 | 2.5rem / 40px | 1.25 | −0.02em | 페이지 제목. **화면당 1개** |
| `h2` | 1.5 | 24 | 2rem / 32px | 1.33 | −0.015em | 섹션 제목 |
| `h3` | 1.25 | 20 | 1.75rem / 28px | 1.40 | −0.01em | 카드 · 서브섹션 제목 |
| `h4` | 1.125 | 18 | 1.625rem / 26px | 1.44 | 0 | 작은 블록 제목 |
| `h5` | 1 | 16 | 1.5rem / 24px | 1.50 | 0 | 소형 컴포넌트 제목 |

**heading 굵기를 하나로 고정한 이유** — Atlassian 방식이다. **크기만으로 위계를 만들고 굵기는 건드리지 않는다.**
한글은 라틴보다 굵기 대비가 약해서, 크기와 굵기를 동시에 변주하면 위계가 오히려 흐려진다.
현재 화면이 `font-medium`(37) · `font-semibold`(13) · `font-bold`(5)를 섞어 쓰고 있어 제목 위계가 얇은 것도 같은 원인이다.

**큰 글씨일수록 line-height 비율이 작아진다**(1.25 → 1.50). 표준 관행이다 — 큰 글자는 같은 비율에서 줄이 너무 벌어져 보인다.

### 3-2. Body — 3단계, **400 기본**

| 토큰 | rem | px | line-height | 비율 | 용도 |
|---|---|---|---|---|---|
| `body-lg` | 1.125 | 18 | 1.875rem / 30px | 1.67 | 안내문 · 리드 문장 |
| **`body`** | **1** | **16** | **1.75rem / 28px** | **1.75** | **기본 본문** |
| `body-sm` | 0.875 | 14 | 1.375rem / 22px | 1.57 | 목록 · 표 · 보조 텍스트 |

**`line-height` 를 본문과 목록에서 다르게 준다.** 계획서 Q4 의 답이다.
읽는 글(`body`)은 **1.75** 로 넉넉히, 훑는 글(`body-sm`)은 **1.57** 로 조여 밀도를 지킨다.
별도 정책을 만들지 않고 **스케일 단계로 해결**했다 — 규칙이 하나 줄어든다.

한글에 1.75 를 주는 근거는 받침이다. 라틴은 x-height 위아래로 여백이 남지만 한글은 글자 상자를 꽉 채워서, 같은 값에서 훨씬 빽빽해 보인다.

### 3-3. Metric — 3단계, **700 + `tabular-nums`**

숫자 강조 전용 계열이다. 이 서비스에서 배당 · 포인트 · 확률은 **본문이 아니라 화면의 주역**이다.

| 토큰 | rem | px | line-height | 용도 |
|---|---|---|---|---|
| `metric-lg` | 2 | 32 | 2.375rem / 38px | 정산 금액 · 보유 포인트 |
| `metric-md` | 1.5 | 24 | 1.875rem / 30px | 카드 배당 · 확률 |
| `metric-sm` | 1.125 | 18 | 1.5rem / 24px | 목록 행 숫자 |

**계획서 Q3(숫자용 폰트를 따로 둘 것인가)의 답이 여기다 — 폰트를 추가하지 않고 토큰 계열을 추가한다.**
`metric` 이 있으면 "숫자를 크고 굵게 + 폭 고정" 이라는 의도가 토큰 이름에 담기므로 별도 고정폭 폰트가 필요하지 않다.
Pretendard 에 고정폭 변형이 없다는 점과도 맞는다.

### 3-4. 굵기 — 3단계

| 값 | 이름 | 용도 |
|---|---|---|
| **400** | regular | 본문 |
| **500** | medium | UI 라벨 · 버튼 · 강조 본문 |
| **700** | bold | heading · metric |

**600 을 넣지 않았다.** 한글은 라틴보다 굵기 대비가 약해 500 과 600 이 거의 구별되지 않는다.
현재 `font-semibold`(13곳)는 500 또는 700 으로 흡수된다.

Pretendard 는 **45~920 연속**이므로, 나중에 600 이 정말 필요해지면 파일 추가 없이 넣을 수 있다. **되돌릴 수 있는 결정이다.**

### 3-5. letter-spacing

| 대상 | 값 |
|---|---|
| `h1` / `h2` / `h3` | −0.02 / −0.015 / −0.01em |
| `h4` `h5` · body 전체 · metric | **0** |
| 대문자 라벨 (`ALL CAPS`) | +0.08em |

한글은 자간을 건드리면 쉽게 어색해진다. **큰 제목만 소량 좁히고 본문은 손대지 않는다.**
Atlassian 문서에도 letter-spacing 값이 없다 — 기본값을 신뢰하는 쪽이다.

---

## 4. Tailwind 4 적용 형태

`[DEV]` 티켓에서 이 블록을 `fe/src/index.css` 에 넣는다. **이 티켓에서는 적용하지 않는다.**

```css
@import "tailwindcss";

/* Pretendard Variable — dynamic subset */
@import url("https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css");

@theme {
  --font-sans: "Pretendard Variable", "Pretendard", system-ui, sans-serif;

  /* Heading — 전부 font-weight 700 */
  --text-h1: 2rem;          --text-h1--line-height: 2.5rem;
  --text-h2: 1.5rem;        --text-h2--line-height: 2rem;
  --text-h3: 1.25rem;       --text-h3--line-height: 1.75rem;
  --text-h4: 1.125rem;      --text-h4--line-height: 1.625rem;
  --text-h5: 1rem;          --text-h5--line-height: 1.5rem;

  /* Body */
  --text-body-lg: 1.125rem; --text-body-lg--line-height: 1.875rem;
  --text-body: 1rem;        --text-body--line-height: 1.75rem;
  --text-body-sm: 0.875rem; --text-body-sm--line-height: 1.375rem;

  /* Metric — font-weight 700 + tabular-nums */
  --text-metric-lg: 2rem;      --text-metric-lg--line-height: 2.375rem;
  --text-metric-md: 1.5rem;    --text-metric-md--line-height: 1.875rem;
  --text-metric-sm: 1.125rem;  --text-metric-sm--line-height: 1.5rem;
}
```

**`@import` 로 폰트를 불러오면 CSS 요청이 직렬로 걸린다.** 적용 티켓에서는
`fe/index.html` 에 `<link rel="stylesheet">` + `<link rel="preconnect">` 를 두는 쪽을 검토한다.

### 4-1. 로딩 방식 — CDN 으로 시작한다

| | 방식 | 장점 | 단점 |
|---|---|---|---|
| **(a) 채택** | jsdelivr CDN | 한 줄로 끝. 즉시 사용 | CDN 장애 시 폰트 미표시. CSP 적용 시 CDN 허용 필요 |
| (b) | npm 패키지 + Vite 번들 | 버전이 lockfile 에 고정. CSP 를 `'self'` 로 완결 | 의존성 추가. 빌드 산출물에 92개 파일 |
| (c) | 저장소에 직접 포함 | 완전 통제 | 저장소에 약 3MB. 버전 관리 수동 |

**(a) 를 채택한다.** 저장소 원칙(*"기존 도구로 해결되면 새 의존성을 추가하지 않는다"*)에 맞고,
적용 티켓에서 실측한 뒤 필요해지면 (b) 로 옮길 수 있는 **되돌릴 수 있는 결정**이다.

⚠️ **인프라 담당자에게 전달해야 할 항목** — 우리 서비스에 **CSP 헤더를 적용하는 시점에
`cdn.jsdelivr.net` 을 `font-src` · `style-src` 에 허용해야 한다.** 누락되면 폰트가 조용히 사라진다.
이 위험은 (b) 로 전환하면 없어진다.

---

## 5. 사용 원칙

1. **`h1` 은 화면당 하나.** heading 단계를 건너뛰지 않는다 (`h2` 다음에 `h4` 금지)
2. **heading 은 굵기를 바꾸지 않는다.** 위계는 크기로만 만든다
3. **숫자를 강조할 때는 `metric` 을 쓴다.** `heading` 으로 숫자를 키우지 않는다 — 의도가 토큰에 남지 않는다
4. **읽는 글은 `body`, 훑는 글은 `body-sm`.** line-height 가 이미 다르게 짝지어져 있다
5. **크기를 임의값(`text-[15px]`)으로 쓰지 않는다.** 11단계 안에서 고른다
6. **본문 자간을 건드리지 않는다**
7. **단위는 `rem`.** 사용자가 브라우저 글자 크기를 키우면 함께 커져야 한다

---

## 6. 검증 결과

### 6-1. 실제로 확인한 것

| 항목 | 방법 | 결과 |
|---|---|---|
| 저장소 폰트 선언 부재 | `index.html` · `index.css` · `src/**/*.tsx` 검색 | 폰트 선언 **0건** 확인 |
| 현재 사용 중인 크기·굵기 | Tailwind 클래스 집계 | `text-sm` 63 · `2xl` 8 · `xs` 5 · `lg` 3 / `text-base` **0** · `text-xl` **0** / `leading`·`tracking` **0** |
| 웹폰트 서브셋 구조와 용량 | CSS 다운로드 후 조각 수 집계 + 파일 크기 실측 | 3-2 표 |
| Pretendard 굵기 범위 · 라이선스 | 공식 저장소 문서 | 45~920 · SIL OFL |

### 6-2. 확인하지 못한 것 — 반드시 남는 위험

🔴 **`tabular-nums` 지원이 확인되지 않았다.**

Pretendard 공식 문서에 **`tnum`(tabular numbers) 지원이 명시되어 있지 않다.**
라틴 글자가 **Inter** 기반이고 Inter 는 `tnum` 을 지원하므로 가능성은 높지만, **확인은 아니다.**

컬러 시스템 v1.0 문서에는 *"`tabular-nums` 는 확정"* 으로 적혀 있었는데, **폰트가 지원하지 않으면 이 선언은 아무 일도 하지 않는다.**

**적용 티켓에서 반드시 눈으로 확인한다.** 미지원이면 대안 둘:
- (a) 숫자 열을 **우측 정렬**한다 — 표의 자릿수 정렬은 이것으로 해결된다
- (b) 숫자만 별도 고정폭 폰트를 쓴다 — 폰트가 하나 늘어난다

> (a) 로 대부분 해결된다는 점을 짚어둔다. `tabular-nums` 가 진짜 필요한 곳은 표 정렬이 아니라
> **실시간으로 바뀌는 숫자가 흔들리지 않게** 하는 것이다 — 배당이 `1.62` → `1.71` 로 갱신될 때
> 글자폭이 변하면 레이아웃이 덜컹거린다. 파리뮤추얼이라 이 상황이 실제로 생긴다.

🟡 **Pretendard 실물 렌더를 보지 못했다.**

> ⚠️ **이것은 검증 도구의 한계이며, 프로젝트가 Pretendard 를 쓸 수 없다는 뜻이 아니다.**
> 확인 작업에 쓴 미리보기 샌드박스가 외부 폰트 파일을 차단했을 뿐이다.
> **우리 Vite 앱에는 그런 제약이 없다.** jsdelivr CDN 도달 여부를 직접 확인했다 — HTTP 200, 폰트 조각 34KB / 0.13초.

로컬 파일을 라이브 페이지로 띄울 수단도 없어서, 아래 두 가지는 **일반적으로 알려진 것에 근거한 판단이며 실물 확인이 아니다**:

- 한글에서 500 과 600 이 거의 구별되지 않는다 → 굵기 3단계 결정의 근거
- 제안한 line-height 값이 한글에서 적절하다

**적용 티켓에서 dev 서버로 확인한다.** 둘 다 값만 바꾸면 되는 되돌릴 수 있는 결정이다.

### 6-3. 실행하지 않은 검증

이 티켓은 `docs/` 아래 문서만 추가하고 `fe/src` 를 건드리지 않는다.
**따라서 `pnpm lint` · `pnpm typecheck` 는 실행 대상이 아니다.**

---

## 7. 완료 기준 대조

| 완료 기준 | 상태 |
|---|---|
| 폰트·크기 단계·굵기 조합이 확정되었다 | ✅ Pretendard Variable · 11단계 · 굵기 3종 |
| 각 단계의 사용처(제목 / 본문 / 보조 텍스트)가 정해졌다 | ✅ 3-1 ~ 3-3 표의 용도 열 |

**두 기준 모두 충족.** 단 6-2 의 두 항목은 적용 시점에 재확인이 필요하다.

---

## 8. 이 티켓에서 정하지 않은 것

### 컴포넌트 티켓으로

- 버튼 · 뱃지 · 입력 필드의 글자 크기 배정
- 표 헤더 · 셀의 단계 배정
- 링크 밑줄 두께 · 위치

### 다른 티켓 소관

- **간격 · radius · 그림자 · 컨테이너 폭 · 본문 폭(measure)** — [-254](https://ssafy.atlassian.net/browse/S15P21A503-254)
- **디자인 시스템 문서 통합** — [-255](https://ssafy.atlassian.net/browse/S15P21A503-255)
- **폰트 로드 코드 + `text-sm` 63곳 마이그레이션** — `[DEV]` 에픽([-2](https://ssafy.atlassian.net/browse/S15P21A503-2)) 하위 별도 티켓.
  본문을 14 → 16px 로 올리는 결정 때문에 **기존 63곳이 전부 대상**이다
- **랜딩 페이지 디스플레이 폰트** — 랜딩 티켓. 슬롯만 비워 뒀다 (2-4)

## 9. 남은 위험

| 내용 | 심각도 |
|---|---|
| `tabular-nums` 지원 미확인 — 미지원이면 실시간 숫자 갱신 시 레이아웃이 흔들린다 | 🔴 |
| Pretendard 실물 렌더 미확인 — 굵기 3단계·line-height 값이 판단 근거 | 🟡 |
| 본문 16px 전환으로 `text-sm` 63곳 마이그레이션 부담 | 🟡 |
| `-254` 티켓 설명의 "375px 모바일 대응" 문구가 데스크톱 전용 결정과 어긋남 | 🟡 |
| `@import` 방식은 CSS 요청이 직렬로 걸림 — 적용 시 `<link>` 검토 | 🟢 |

## 참조

- [Atlassian Design System — Typography](https://atlassian.design/foundations/typography)
- [Pretendard](https://github.com/orioncactus/pretendard) — SIL OFL
- [`fe/docs/conventions/styling.md`](../../../fe/docs/conventions/styling.md) — `Deferred Decisions`
