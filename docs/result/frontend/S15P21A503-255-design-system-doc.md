# S15P21A503-255 디자인 시스템 문서 작성 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-255](https://ssafy.atlassian.net/browse/S15P21A503-255) [FE] 디자인 시스템 문서 작성 |
| 브랜치 | `docs/S15P21A503-251-design-system` |
| 계획서 | [S15P21A503-255-design-system-doc.md](../../plan/frontend/S15P21A503-255-design-system-doc.md) |
| 상위 에픽 | [S15P21A503-251](https://ssafy.atlassian.net/browse/S15P21A503-251) [DESIGN] 서비스 UI 디자인 |

**한 줄 결과** — 세 티켓의 결정을 [`fe/docs/conventions/design-system.md`](../../../fe/docs/conventions/design-system.md) 한 문서로 합치고,
`styling.md` 의 미확정 목록을 실제 상태에 맞췄다. 결정 전체를 [ADR-0007](../../adr/0007-design-tokens.md) 으로 남겼다.
작업 중 **radius 값을 키우는 결정 변경**이 있었다.

---

## 1. 만든 것

| 경로 | 상태 | 역할 |
|---|---|---|
| [`fe/docs/conventions/design-system.md`](../../../fe/docs/conventions/design-system.md) | **신규** | **값과 사용 규칙.** 화면 만들 때 여는 유일한 문서 |
| [`fe/docs/conventions/styling.md`](../../../fe/docs/conventions/styling.md) | 수정 | 임시 계약 → 확정 상태 반영 |
| [`docs/adr/0007-design-tokens.md`](../../adr/0007-design-tokens.md) | **신규** | 결정 하나로서의 기록 + 남는 제약 |
| [`docs/adr/README.md`](../../adr/README.md) | 수정 | ADR 목록에 0007 추가 |

### 문서 세 종류의 역할 분담

값을 **한 곳에만** 두는 것이 이 티켓의 핵심이다. 두 곳에 있으면 한쪽만 고쳐져서 갈라진다.

| 문서 | 답하는 질문 | 단위 |
|---|---|---|
| `design-system.md` | **"값이 뭔가"** | 토큰 |
| `docs/result/frontend/S15P21A503-25*.md` | "왜 그 값인가" | 티켓 |
| `docs/adr/0007` | "이 결정이 어떤 제약을 남기나" | 결정 |

`design-system.md` 는 근거를 복제하지 않고 **머리말에서 결과 문서 3개를 링크**한다.

## 2. `design-system.md` 의 구조

마스터카드 디자인 시스템 문서의 절 구성을 참고했다. **화면 만드는 사람이 위에서 아래로 읽으면 되는 순서**다.

| 절 | 내용 |
|---|---|
| 1. 시각 테마 | 산문으로 톤을 먼저 잡는다 + 핵심 특징 8개 |
| 2. 컬러 | 브랜드 2 · Navy 5 · Lime 6 · Neutral 8 · 상태색 4×3 + **의미 배정** + 구단 취급 |
| 3. 타이포그래피 | 폰트 · 굵기 3 · heading 5 · body 3 · metric 3 · letter-spacing |
| 4. 레이아웃 | 컨테이너 · spacing 8 · radius 5 · breakpoint · 여백 철학 |
| 5. 깊이와 층위 | elevation 4 · 그림자 철학 · z-index 7 |
| 6. 컴포넌트 | **미확정.** 토큰에서 도출되는 제약만 |
| 7. 해야 하는 것 · 하면 안 되는 것 | 22개 |
| 8. 반응형 | 데스크톱 전용이라 짧다 |
| 9. Tailwind 4 적용 | `@theme` 블록 전문 |
| 10. **Agent Prompt Guide** | AI 로 화면 생성할 때 쓰는 지시문 |

### 2-1. 10절을 넣은 이유

화면을 **Claude 로 뽑아가며 만들기로** 했다(2026-09-02 결정). 그러면 문서가 사람만 읽는 게 아니다.

10절은 빠른 참조 표(역할 → 지시 문구), 컴포넌트 지시 예시 3개(이벤트 카드 · 정산 결과 · 내 예측 목록), 반복 지시 요령 6개, 알려진 공백 6개로 구성했다. **색·크기를 이름과 hex 로 함께 적으면 기본값으로 새지 않는다**는 것이 요령의 핵심이다.

### 2-2. 6절을 "미확정"으로 남긴 이유

컴포넌트 규격(버튼 높이 · 카드 여백 · 뱃지 정책 · 확률 바)은 **컴포넌트 티켓** 소관이다.
대신 **토큰에서 이미 도출되는 제약**을 적었다 — 예를 들어 secondary 버튼 테두리에 쓸 수 있는 값은 `n-400`(5.42)과 `navy`(12.27) 뿐이다. `n-100`(1.29) · `n-200`(1.62) · `n-300`(2.65) · `lime-d1`(1.49) 은 WCAG 1.4.11(3:1) 미달이다.

## 3. `styling.md` 수정 — 네 군데

| 절 | 변경 |
|---|---|
| `Status` | "아직 결정되지 않았다" 목록에서 확정 5개를 빼고 `design-system.md` 로 안내. 미확정은 공용 컴포넌트 규격 · animation · 아이콘 세트 |
| `Deferred Decisions` | **5개 → 3개.** `dark mode` 는 "만들지 않는 것으로 확정"이라 미확정 목록에서 빼고 인용 블록으로 명시 |
| Deferred 마지막 문장 | *"미확정 값을 등록하지 않는다"* → **"확정된 토큰은 `design-system.md` 를 따른다. 그 문서에 없는 값을 임의로 만들지 않는다"** — 의미가 뒤집혔다 |
| `Review Checklist` | 2줄 추가 — spacing 8단계 확인, 새 값이 `design-system.md` 에 있는지 확인 |

`When Design Is Decided` 5단계는 **그대로 뒀다.** 3·4단계(코드 적용, 마이그레이션)가 아직 남아 유효하다.

### 3-1. Review Checklist 에 spacing 항목을 넣은 이유

[-254](https://ssafy.atlassian.net/browse/S15P21A503-254) 가 요청한 항목이다.
Tailwind 4 는 `--spacing: 0.25rem` **단일 배수**로 값을 생성하므로 `p-2.5` 나 `p-7` 을 쓰면 그냥 나온다.
**spacing 8단계는 설정으로 강제되지 않고 리뷰로만 지켜진다.** 체크리스트에 없으면 규칙이 사문화된다.

## 4. 작업 중 발생한 결정 변경 — radius

**최초 확정값 `2/6/8/12/full` 을 `4/16/24/32/full` 로 키웠다.**

계기는 담당자가 참고 자료로 준 마스터카드 디자인 시스템 문서의 관찰이었다.

> 대부분 시스템은 4/8/12/16 을 쓴다. 마스터카드는 그걸 건너뛰고
> **작게(≤6) / 중간-크게(20~40) / 완전 pill(99+)** 에 몰아준다.
> **8~12 의 중간지대가 없다** — 그래서 "정밀한 유틸리티" 아니면 "부드러운 에디토리얼"로 읽히고 어중간함이 없다.

**최초 확정값이 정확히 그 중간지대였다.** 새 값은 `4px` 다음이 `16px` 이라 6~12px 구간이 비어 있다.
그리고 브랜드가 네이비 + 형광 라임으로 과감한데 곡률이 관례적이면 어긋난 조합이다.

동심원 규칙(Vercel Labs, *child ≤ parent*)은 그대로 성립한다 — 모달 32 > 카드 24 > 버튼 16 > 스와치 4.

⚠️ **이 변경의 근거는 취향 판단이다.** 최초 확정값은 현재 사용 실태(`rounded-md` 23건)에서 나왔고 그것도 정당했다. [-254](https://ssafy.atlassian.net/browse/S15P21A503-254) 결과 문서 4절에 변경 이력을 남겼고, 실물 화면을 보고 재조정할 수 있다.

### 4-1. 마스터카드에서 가져오지 않은 것

형식(절 구성 · `Agent Prompt Guide`)은 가져왔지만 **시그니처 제스처는 가져오지 않았다** — 크림 캔버스, 원형 이미지 마스킹, 주황 궤도선, 위성 CTA.

그것들은 **그 브랜드의 정체성**이다. 가져오면 "AI 티"는 피하지만 "마스터카드 티"가 난다. 더 나쁘다.

radius 만 가져온 이유는 그 주장이 **우리 팔레트와 독립적으로 성립하는 관찰**이었기 때문이다.

## 5. "쓰지 않을 패턴" — 새로 추가한 규칙은 1개

티켓 설명이 요구한 절이다. 후보 10개를 검토했더니 **8개가 이미 세 문서의 사용 원칙에 있었다.**

| 후보 | 이미 어디에 |
|---|---|
| 글로우 · 네온 금지 | -254 원칙 4 (그림자는 elevation 두 값만) |
| radius 동심원 | -254 원칙 3 |
| 라임 면 오용 | -252 원칙 1 · 2 |
| 숫자는 `metric` | -253 원칙 3 |
| 가운데 정렬 금지 | -254 원칙 1 |
| 카드 층위 명시 | -254 원칙 4 |
| hit target 24px | -254 12절 (컴포넌트 티켓으로 이관) |
| 이모지 상태 표시 | -252 원칙 5 |

**새로 추가한 것은 하나다.**

```
그라데이션 배경을 쓰지 않는다. 팔레트는 단색 면으로만 쓴다.
```

값 수준 규칙이라 화면 없이 정할 수 있다. `design-system.md` 7절 11번에 들어갔다.

**면적·비율 판단은 화면 시안 단계로 넘겼다** — 네이비 면을 화면의 어디까지 덮을지, 라임 5~8% 를 화면별로 어떻게 배분할지, 미학적 리스크를 어디에 쓸지. 화면 없이 정하면 근거 없이 정하는 것이고 어차피 뒤집힌다.

## 6. ADR-0007

### 6-0. ⚠️ 번호가 0006 → 0007 로 바뀌었다

**작성 시점에는 `0006` 이었다.** 이 브랜치를 딴 시점의 저장소에는 ADR 이 `0005` 까지였다.

MR 직전 `develop` 을 당기니 그 사이에 **[-165](https://ssafy.atlassian.net/browse/S15P21A503-165) 가 `0006-chain-write-paths.md` 를 먼저 커밋**해 있었다(`8dedc26`). `README.md` 목록 표에서 양쪽이 각자 `0006` 줄을 추가해 **충돌이 났다.**

README 의 *"번호는 재사용하지 않는다"* 규칙에 따라 **먼저 머지된 쪽에 `0006` 을 양보하고 이쪽을 `0007` 로 내렸다.** 파일명 · 제목 · README 표 · 문서 내 참조 8곳을 전부 정정했다.

> **커밋 메시지 하나가 실제와 어긋난다.** `78073fa docs: [S15P21A503-255] ADR-0006 디자인 토큰 확정 기록` —
> 번호 변경이 그 뒤 머지 커밋에서 일어났기 때문이다. 커밋 메시지는 정정하지 않고 이 절로 기록을 남긴다.

**재발 방지** — ADR 번호는 **선점되지 않는다.** 여러 파트가 동시에 작업하면 같은 번호를 각자 집는 일이 반복된다.
ADR 을 쓸 때는 **작성 직전에 `git fetch` 로 `origin/develop` 의 `docs/adr/` 를 확인**하는 것이 안전하다.
이번 경우는 문서 파일이라 양보가 쉬웠지만, ADR 이 코드에서 참조되고 있었다면 정정 범위가 더 넓었을 것이다.

`styling.md` 의 `When Design Is Decided` **2단계가 요구**한다.

> 되돌리기 어렵거나 여러 영역에 영향을 주는 결정은 저장소 규칙에 따라 ADR로 남긴다.

ADR 의 역할을 **값이 아니라 제약**으로 한정했다. 값은 `design-system.md`, 근거는 결과 문서에 있으므로 중복을 피했다.

담은 것:
- 기각한 대안 **7개** — 시스템 폰트 · 레몬 · `warning` 추가 · `info` 청록 이동 · radius 최초값 · 다크 모드 · 모바일 대응
- **감수하는 한계 4개** — 1280px 미만 가로 스크롤, `info`↔링크 ΔE 4.1(밑줄 필수), `pending` 갈색(물리적 제약), spacing 미강제
- **마이그레이션 부담** 표 — `text-sm` 63 · 색 137 · `sm:` 18 · spacing 10 · `max-w` 신규
- **뒤집히는 조건 3개** — 모바일 요구 / 다크 모드 요구 / `tabular-nums` 미동작
- **인프라 전달 사항** — CSP 적용 시 `cdn.jsdelivr.net` 허용

`docs/adr/README.md` 목록 표에도 한 줄 추가했다 (README 의 "쓰는 법" 3번).

## 7. 검증 결과

### 7-1. 값 대조 — 실제 불일치를 하나 잡았다

계획서에서 **"값 옮겨 적기가 이 티켓의 유일한 실질 위험"** 이라고 적었고, 실제로 그랬다.

**HEX 대조**

```
design-system.md 의 색 32개 → 전부 결과 문서에 근거 있음 (누락 0)
결과 문서 40개 중 8개는 기각된 후보 (레몬·청록·warning 등) — 정상
```

**토큰 값 대조**

`--text-*` `--container-*` `--radius-*` `--shadow-*` `--z-*` 를 양쪽에서 추출해 diff 했다.

| | 결과 |
|---|---|
| 1차 | **radius 4개 불일치** — `-254` 결과 문서 8절 `@theme` 코드 블록이 옛 값(2/6/8/12)으로 남아 있었다. 4절 표만 고치고 코드 블록을 놓쳤다 |
| 수정 후 | **37개 토큰 완전 일치** |

이 불일치를 놓쳤다면 **`design-system.md` 와 근거 문서가 서로 다른 값을 말하는 상태**로 머지됐을 것이다.

### 7-2. 링크

`design-system.md` 머리말의 상대경로 4개, ADR-0007 의 상대경로 6개를 저장소 구조와 대조했다.
`fe/docs/conventions/` → `docs/result/frontend/` 는 `../../../`, `docs/adr/` → `fe/docs/conventions/` 는 `../../` 다.

### 7-3. 완료 기준 2 — `styling.md` 정합성

| 항목 | 실제 | 문서 |
|---|---|---|
| 컬러 | 확정 | Deferred 에서 제거 ✅ |
| 타이포 | 확정 | 제거 ✅ |
| spacing · radius · shadow · container · breakpoint | 확정 | 제거 ✅ |
| dark mode | **만들지 않음으로 확정** | 제거 + 인용 블록으로 명시 ✅ |
| 공용 variant API | 미확정 | 유지 ✅ |
| animation | 미확정 | 유지 ✅ |
| icon set | 미확정 | 유지 ✅ |

**일치한다.**

### 7-4. lint · typecheck — 통과

이 티켓은 `fe/` 를 건드리므로 실행 대상이다.

```
pnpm lint       → packages/shared Done · be Done          ✅
pnpm typecheck  → contracts Done · be Done · fe Done      ✅
```

변경분이 `.md` 뿐이라 oxlint·tsc 가 검사할 파일은 없다. 컨벤션이 MR 전 실행을 요구하므로 수행했다.

#### 실행 과정에서 드러난 로컬 환경 문제 두 개

**둘 다 이 티켓의 변경과 무관하다** — 이 브랜치의 변경 파일은 `.md` 6개뿐이고 `.ts` 는 하나도 없다.
기록으로 남기는 이유는 **다른 사람도 같은 상태에 빠질 수 있기 때문**이다.

| 증상 | 원인 | 해결 |
|---|---|---|
| `be lint` 오류 **506개** — Prisma 타입이 전부 `cannot be resolved` | **Prisma Client 미생성** | `pnpm generate` |
| 남은 오류 **24개** + `typecheck` 에서 `Cannot find module '@nestjs/jwt'` | `be/package.json` 과 lockfile 에는 있으나 **로컬 `node_modules` 에 미설치** | `pnpm install` |

BE 코드나 선언에는 문제가 없었다. `@nestjs/jwt@^11.0.0` 이 `be/package.json` 37행과 lockfile 에 정상 등록돼 있고, 로컬 설치만 낡은 상태였다.

→ **`develop` 을 최신으로 당긴 뒤에는 `pnpm install` 과 `pnpm generate` 를 함께 돌려야 한다.**
`be` 가 의존성을 추가하면 FE 담당자 환경에서도 이 두 명령이 필요하다.

## 8. 완료 기준 대조

| 완료 기준 | 상태 |
|---|---|
| 문서가 `develop` 에 머지되었다 | ⬜ **MR 대기** — 이 티켓의 마지막 단계 |
| `styling.md` 의 Deferred Decisions 가 실제 결정 상태와 일치한다 | ✅ 7-3 대조 |

## 9. 이 티켓에서 하지 않은 것

### `[DEV]` 에픽([-2](https://ssafy.atlassian.net/browse/S15P21A503-2)) 하위 별도 티켓으로

**코드 변경은 하나도 하지 않았다.** `fe/src` 를 건드리지 않았다.

| 대상 | 건수 |
|---|---|
| `fe/src/index.css` 에 `@theme` 등록 + 폰트 로드 | 신규 |
| `text-sm` → `body` | 63 |
| `slate` · `indigo` · `red` · `emerald` → 확정 토큰 | 137 |
| `sm:` 제거 | 18 |
| `p-2.5` · `p-5` 정리 | 10 |
| `max-w-content` · `max-w-prose` 도입 | 신규 — **기존 레이아웃이 실제로 바뀐다** |

폰트 적용과 함께 진행하면 `tabular-nums` 실동작 확인과 Pretendard 실물 렌더 확인을 한 번에 할 수 있다.

### 컴포넌트 티켓으로

버튼 · 뱃지 · 입력 필드 · 확률 바 · 모달 규격, 선택 상태 표현, 상호작용 상태 배정, hit target 24px, 아이콘 색, 오버레이, 라임 사용 정책, 화면별 면적 배분.

### 미정으로 남긴 것

animation · 아이콘 세트 · 랜딩 디스플레이 폰트(슬롯만 비어 있음) · 구단 공식 hex 대조.

## 10. 남은 위험

| 내용 | 심각도 |
|---|---|
| **`tabular-nums` 미확인** — Pretendard 문서에 `tnum` 명시 없음. 미동작 시 실시간 배당 갱신에서 레이아웃이 흔들린다 | 🔴 |
| **Pretendard 실물 렌더 미확인** — 굵기 3단계·line-height 값이 판단 근거이며 실측 아님 | 🟡 |
| **radius 변경 근거가 취향 판단** — 실물 화면 보고 재조정 가능 | 🟡 |
| **spacing 8단계 미강제** — 리뷰로만 지켜진다 | 🟡 |
| `max-w` 도입 시 기존 레이아웃 변화 | 🟡 |
| MR 하나가 티켓 4개를 닫는다 — 컨벤션 이탈. 본문에 명시하고 리뷰어에게 사전 공유 필요 | 🟡 |
| 구단 hex 공개 통용값 · LINE Design System 미참조 | 🟢 |

## 참조

- [Atlassian Design System](https://atlassian.design/) — [Color](https://atlassian.design/foundations/color) · [Typography](https://atlassian.design/foundations/typography) · [Spacing](https://atlassian.design/foundations/spacing) · [Elevation](https://atlassian.design/foundations/elevation)
- [Material Design 3 — Color roles](https://m3.material.io/styles/color/roles)
- [Vercel Labs — web-interface-guidelines](https://github.com/vercel-labs/web-interface-guidelines)
- 마스터카드 디자인 시스템 문서 — 담당자 제공. 절 구성과 radius 관찰을 참고
- 리메인 디자인시스템 — [브랜드 컬러](https://www.remain.co.kr/page/designsystem/brand-color.php)
