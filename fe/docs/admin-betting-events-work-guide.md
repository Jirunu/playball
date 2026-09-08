# 관리자 배팅 이벤트 화면 작업 안내

에픽 **1.1 관리자가 예측 주제를 생성할 수 있다**(`S15P21A503-5`)의 남은 프론트 작업을 위한 안내다.
대상 티켓은 `-276` 과 그 뒤에 붙는 작업 5건이며, **티켓 설명은 짧게 두고 구체적인 지침은 이 문서에 모았다.**

티켓이 모두 닫히면 이 문서는 지운다. 규칙 문서가 아니라 인수인계 문서다.

---

## 1. 읽는 순서

| 순서 | 문서                                                                     | 무엇을 얻는가                                                             |
| ---- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| 1    | [`conventions/design-system.md`](./conventions/design-system.md) **§10** | 색·크기를 이름과 값으로 지시하는 빠른 참조표. 화면 작업은 여기서 시작한다 |
| 2    | [`conventions/coding.md`](./conventions/coding.md)                       | 폴더 책임, import 방향, 검증 명령                                         |
| 3    | 이 문서 4~6절                                                            | 이 도메인 특유의 함정과 티켓별 지침                                       |

[`conventions/styling.md`](./conventions/styling.md) 는 **아직 확정되지 않은 범위**(공용 컴포넌트 규격 · animation ·
아이콘 세트)의 계약이다. 확정된 토큰은 `design-system.md` 가, 그 구현은 `src/index.css` 의 `@theme` 가 원본이다.
`AGENTS.md` 와 `coding.md` 의 낡은 스타일 서술은 `-279` 에서 정리했다.

## 2. 파일 지도

```text
fe/src/features/betting-events/
├─ components/
│  ├─ AdminEventCreate.tsx        생성 폼 + 검증 + 성공 화면   ← T1·T2·T3·T4·-276
│  ├─ AdminEventList.tsx          목록 + 상태 필터 + 페이지     ← -276
│  ├─ AdminBettingEventCard.tsx   BettingEventCard 를 그대로 감싸는 10줄 래퍼
│  └─ BettingEventCard.tsx        카드 본체 (사용자 화면 1.2 와 공용)  ← -276
├─ api/adminBettingEventsApi.ts   요청 매퍼(toCreateRequest) + 응답 런타임 검증
├─ adapters/                      port + mock/http 구현 + env 로 하나 선택
└─ model/types.ts                 도메인·요청·응답·폼 타입
```

- 관리자 접근 제어는 [`src/app/components/AdminRouteGuard.tsx`](../src/app/components/AdminRouteGuard.tsx)
  가 담당한다. 로그인 검사 → 역할 검사 순서이며 **화면에서 다시 검사하지 않는다.**
- 라우트 경로 문자열은 `src/app/routePaths.ts` 의 `ROUTE_PATHS` 만 쓴다. 문자열을 직접 적지 않는다.
- 버튼 클래스는 `src/features/auth/components/buttonStyles.ts` 에 이미 있다
  (`ACCENT_BUTTON` · `PRIMARY_BUTTON` · `SECONDARY_BUTTON` · `FIELD_BUTTON`).
  **관리자 화면에서 재사용할지, 공용 위치로 올릴지는 두 번째 사용처가 생기는 이 시점에 판단한다.**
  올린다면 `src/app/` 이 아니라 두 feature 가 함께 보는 자리를 정해야 하므로, 결정 근거를 커밋에 남긴다.

> `AdminBettingEventCard` 가 아무것도 하지 않는 래퍼다. 관리자 카드에 상태·식별자가 붙으면
> 존재 이유가 생기고, 안 붙으면 지우는 게 맞다. **지금 판단하지 말고 T1 이 끝난 뒤에 본다.**

## 3. 넘지 않는 경계

이 도메인에서 실제로 사고가 나는 것만 적는다. 일반 규칙은 `coding.md` 에 있다.

1. **화면은 `fetch` 를 부르지 않는다.** `adminBettingEventsAdapter` 싱글턴만 호출한다.
2. **금액과 ID 는 문자열이다.** `Number()` 로 바꾸면 uint256 값이 조용히 틀어진다.
   비교가 필요하면 `BigInt()` 로 한다 (`validate()` 가 이미 그렇게 한다).
3. **`Date` 를 거쳐 `toISOString()` 하지 않는다.** UTC 로 바뀌어 자정 근처에서 날짜가 하루 어긋난다.
   문자열을 직접 조립하고 `+09:00` 을 붙인다 (`nowLocalMinute()` · `toCreateRequest()` 참고).
4. **조회는 `AbortSignal` 을 받고 생성은 받지 않는다.** POST 를 끊어도 서버 생성이 취소되지 않아,
   실제로 만들어진 이벤트를 사용자에게 못 알려주는 상태가 된다.
5. **상태값의 원본은 `@app/shared` 다.** `model/types.ts` 가 재export 하며, 여기에 다시 적지 않는다.
   `CANCELLED` 는 L 이 두 개다. 새 상태를 화면에서 만들어 내지 않는다.
6. **생성 응답에 `eventId` 가 없다.** `{ chainId, txHash, nonce }` 뿐이다.
   목록 반영은 인덱서가 체인을 읽은 뒤에 일어나므로, 화면은 "아직 안 올라온 것"과 "실패"를
   구분해 말해야 한다. 이벤트 번호를 화면에서 추측해 만들지 않는다.

## 4. 디자인 시스템 적용 — 검증된 패턴

`-275` 에서 실제로 화면에 적용해 본 조합이다. 새로 발명하지 말고 이걸 복사한다.

| 용도          | 클래스                                                                                                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 페이지 껍데기 | `App.tsx` 가 이미 `bg-n-25 text-navy` + `max-w-content` 를 준다. 화면에서 다시 칠하지 않는다                                                   |
| 카드          | `rounded-lg border border-n-100 bg-n-0 p-6 shadow-raised`                                                                                      |
| 입력 필드     | `w-full rounded-md border border-n-400 bg-n-0 px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-navy focus-visible:ring-offset-2` |
| 라벨          | `block text-body-sm font-medium`                                                                                                               |
| 보조 설명     | `text-body-sm text-n-400`                                                                                                                      |
| 오류 문구     | `text-body-sm text-failed` + `role="alert"`                                                                                                    |
| 링크          | `font-medium text-navy-l1 underline underline-offset-4`                                                                                        |
| 주 액션       | `ACCENT_BUTTON` (lime 면 + navy 글자). **화면당 하나**                                                                                         |
| 보조 액션     | `SECONDARY_BUTTON` (n-0 면 + n-400 테두리)                                                                                                     |

**치환표** — 지금 관리자 화면에 남아 있는 값들이다.

| 지금                                                   | 바꿀 것                                                         | 이유                                                |
| ------------------------------------------------------ | --------------------------------------------------------------- | --------------------------------------------------- |
| `border-slate-300` (입력·버튼 테두리)                  | `border-n-400`                                                  | 경계가 유일한 식별 수단이라 3:1 필요                |
| `border-slate-200` (카드)                              | `border-n-100`                                                  | 장식용 구분선                                       |
| `bg-white`                                             | `bg-n-0`                                                        | —                                                   |
| `bg-slate-50`                                          | `bg-n-50`                                                       | 가라앉은 면                                         |
| `text-slate-600` · `text-slate-500`                    | `text-n-400`                                                    | `n-300` 은 본문 금지(2.65)                          |
| `text-slate-900`                                       | 지운다                                                          | `App.tsx` 의 `text-navy` 를 상속받는다              |
| `text-indigo-600` (링크)                               | `text-navy-l1`                                                  | —                                                   |
| `bg-indigo-600 text-white` / `bg-slate-900 text-white` | `ACCENT_BUTTON`                                                 | 화면당 라임 1개를 지킬 곳에서만                     |
| `text-red-700` · `text-red-600`                        | `text-failed`                                                   | —                                                   |
| `border-red-200 bg-red-50`                             | `border-failed/30 bg-failed-bg` 또는 테두리 없이 `bg-failed-bg` | 연한 배경 토큰이 이미 있다                          |
| `bg-slate-100 text-slate-700` (상태 칩)                | 상태별 `*-bg` + 같은 계열 글자 + `rounded-full`                 | `CANCELLED` 은 **`bg-n-50 text-n-500`** (빨강 금지) |
| `text-2xl font-bold`                                   | `text-h2`                                                       | 굵기가 토큰에 들어 있어 `font-bold` 불필요          |
| `text-sm`                                              | `text-body-sm`                                                  | —                                                   |
| `text-xs`                                              | `text-body-sm`                                                  | 14px 이 최소다. 더 작은 단계는 없다                 |
| `shadow-sm`                                            | `shadow-raised`                                                 | 네이비 틴트 2겹                                     |
| `rounded-md` · `rounded-lg`                            | 그대로 둔다                                                     | 토큰이 16px · 24px 로 재정의했다                    |

**금액·건수 표시**

```tsx
<span className="text-metric-sm tabular-nums">{event.minBet}</span>
```

`--text-metric-*` 토큰은 **크기와 굵기만** 담는다. `tabular-nums` 는 자동으로 붙지 않으므로 직접 쓴다.
빠뜨리면 숫자마다 자릿수 폭이 달라 목록에서 세로줄이 어긋난다 (`-274` 실측: `111`/`999` 가 21.0px vs 29.4px).

**지키기 쉬운 것부터 틀리는 규칙**

- 화면당 라임 면 **1개.** 두 번째 액션은 `PRIMARY_BUTTON` 또는 `SECONDARY_BUTTON` 으로 내린다
- 색만으로 상태를 전달하지 않는다 — 칩에 텍스트를 같이 넣는다
- 포커스 링은 `navy` 3px (`focus-visible:ring-3 focus-visible:ring-navy`)
- radius 는 16 / 24 / 32 뿐. 6~12px 은 쓰지 않는다
- **문서만 보고 일괄 치환하지 않는다.** 한 화면 바꾸고 브라우저에서 눈으로 확인한다

> 관리자 화면에 `sm:grid-cols-2` 같은 breakpoint 접두사가 남아 있다. 데스크톱 전용이고 컨테이너가
> 1200px 고정이라 이 접두사는 **항상 참이어서 동작에 영향이 없다** (`design-system.md` §8).
> 눈에 걸리면 손대는 줄에서만 지우고, 이걸 목적으로 파일을 훑지는 않는다.

## 5. 티켓별 지침

### `-276` 관리자 이벤트 화면을 디자인 시스템 토큰으로 교체

대상 4개 파일 중 `BettingEventCard` 는 **사용자 화면(1.2)과 공용**이다. 관리자 전용 문구를 넣지 않는다.
4절 치환표대로 한 화면씩 바꾸고 `pnpm fe:dev` 로 확인한다.
`AdminEventList` 의 오류·빈 결과·페이지 영역이 가장 손이 많이 간다.

### T1 생성 성공 화면에 입력 요약 표시

지금은 `txHash` 만 보여준다. 제목 · 선택지 2개 · 경기 시작 · 참가 마감 · 최소/최대 포인트를 요약한다.
`created` 상태에서 `form` 이 그대로 남아 있으므로 새 요청 없이 그릴 수 있다 —
**목록을 다시 조회해서 방금 만든 건을 찾으려 하지 않는다.** 인덱서 반영 전이라 없다.
식별자는 `txHash` 다(3절 6번). "번호는 반영 후 목록에서 확인" 문구를 함께 둔다.

### T2 생성 실패 시 재시도 처리

`AdminEventList` 의 오류 블록에 이미 재시도 버튼이 있다. **같은 모양으로 맞춘다.**
재시도 가능(네트워크·5xx)과 불가(400 검증 실패·403)를 구분한다 — 구분 근거는
`src/app/api/errorView.ts` 와 `client.ts` 의 오류 코드를 본다.
입력값은 지운다: 관리자가 열 칸을 다시 채우게 하면 안 된다. 연속 클릭 잠금(`submitLockRef`)은 그대로 둔다.

### T3 종목을 야구 고정 표시로 변경

항목이 하나뿐인 `<select>` 를 고정 표기로 바꾼다. 요청 바디의 `category` 는 그대로 `'KBO'` 로 보낸다.
`EVENT_CATEGORIES` 상수는 남긴다 — 종목이 늘면 다시 셀렉트가 된다.

### T4 같은 팀명 입력 차단

`validate()` 가 선택지 문구 비교만 한다. 팀 A·B 칸 자체를 비교하는 규칙을 추가한다(공백 정규화 후).
오류 키를 `FormErrors` 와 `FIELD_ORDER` 에 함께 넣어야 초점 이동이 동작한다.
팀 칸은 서버로 보내지 않는 입력 편의 기능이라는 기존 동작을 바꾸지 않는다.

### T5 관리자 생성 흐름 수동 검증 기록

`.env` 의 `VITE_BETTING_EVENTS_ADAPTER` 를 `mock` / `http` 로 바꿔 각각 확인한다.
**값을 바꾸면 dev 서버를 재시작해야 한다** — Vite 가 빌드 시점에 인라인한다.
성공 · 검증 실패 · 네트워크 실패 · 권한 없음 4개 경로를 훑고 `docs/result/frontend/` 에 남긴다.

### 관리자 결과 확정 목업 (S15P21A503-326)

`CLOSED` 이벤트 카드에서 승자 하나를 선택하고 최종 확인을 거쳐 `adminBettingEventsAdapter.settle`을 호출한다. 목업은 문자열 이벤트 ID와 0부터 시작하는 `winningOptionIndex`를 검증하고 이벤트별 중복 요청을 막는다. 요청 중에는 재클릭을 막고 접수 성공 뒤에는 `chainId`·`txHash`·`nonce`를 보여준다. 요청 접수 후에는 인덱서 반영을 기다리며 화면에서 곧바로 `SETTLED`로 바꾸지 않는다. HTTP 어댑터는 `/api/v1/admin/betting-events/:id/settlement`을 호출한다.

## 6. 검증

저장소 루트에서 실행한다. **작업 중 반복하지 말고 MR 직전에 각각 한 번씩.**

```bash
pnpm fe:dev
```

```bash
pnpm --filter fe lint
```

```bash
pnpm --filter fe typecheck
```

- 라우팅·Vite 설정·환경 변수를 건드렸으면 `pnpm fe:build` 까지 돌린다
- dev 서버는 **5173 고정.** 충돌하면 포트를 바꾸지 말고 원인을 없앤다 (백엔드 CORS 가 이 포트만 허용한다)
- 디자인 시스템은 **라이트 모드 · 데스크톱 전용**이다. 다크 모드와 모바일 레이아웃은 확인 대상이 아니다
- 브라우저에서 볼 것: 라임 면이 화면당 1개인지 · 금액 자릿수가 세로로 맞는지 · 포커스 링이 보이는지 ·
  긴 제목과 긴 오류 문구에서 레이아웃이 깨지지 않는지

## 7. 아직 정해지지 않은 것

- **`-235`(반영 대기 중인 이벤트 확인 화면)는 착수 조건이 안 됐다.** 백엔드가 대기 건 조회 방식을
  별도 엔드포인트로 낼지, 목록 응답에 pending 을 섞을지 확정해야 한다 (`-271`·`-278` 참고)
- **`category` 값 집합이 계약에 없다.** 스키마가 `VarChar(50)` 이고 공유 패키지에도 상수가 없어
  시드가 쓰는 `'KBO'` 하나를 따르고 있다. 종목이 늘면 `@app/shared` 로 올려야 한다
- **컴포넌트 규격 미확정** — 버튼 높이 · 카드 내부 여백 · 뱃지 정책은 `design-system.md` §6 이
  컴포넌트 티켓으로 미뤄 뒀다. 그 안에서 정한 값은 근거를 커밋에 남긴다
- **`buttonStyles.ts` 의 자리** — 관리자 화면이 두 번째 사용처가 되면 공용 위치를 정해야 한다 (2절)
