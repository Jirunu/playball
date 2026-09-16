# S15P21A503-673 · KST 헬퍼 두 벌을 common/time 한 곳으로 합치기 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-673](https://ssafy.atlassian.net/browse/S15P21A503-673) |
| **브랜치** | `chore/S15P21A503-673-kst-helper-merge` (base `develop` = `105b7259`) |
| **계획서** | [`docs/plan/backend/S15P21A503-673-kst-helper-merge.md`](../../plan/backend/S15P21A503-673-kst-helper-merge.md) |
| **결과** | KST 헬퍼가 `common/time/kst.ts` 한 곳으로 모였다. `KST_OFFSET_MS` 선언이 **1벌**이고 동작은 안 바뀌었다 |

---

## 0. 먼저 알아야 할 것

### 0-1. 왜 두 벌이 됐나

[S15P21A503-593](https://ssafy.atlassian.net/browse/S15P21A503-593) 의 제목이 **"KST 시각
헬퍼를 공용 모듈로 통합"** 이다. 그 작업이 `common/time/kst.ts` 를 만드는 동안,
[648](https://ssafy.atlassian.net/browse/S15P21A503-648) 이 같은 성격의 `common/kst-day.ts` 를
**따로** 만들었다. **두 브랜치가 병행돼 서로를 못 봤다.**

결과적으로 593 의 목적이 절반만 달성돼 있었다 — `KST_OFFSET_MS` 가 두 곳에 각각 선언됐고,
`common/README.md` 는 `time/` 만 적어 `kst-day.ts` 를 빠뜨렸다.

### 0-2. 이 티켓은 **자리 옮기기**다

함수를 지우거나 이름·시그니처를 바꾸지 않았다. **동작이 하나도 안 바뀌는 것이 성공 조건**이고,
그것을 §3-1 의 방식으로 확인했다.

---

## 1. 구조

```text
be/src/common/
├── kst-day.ts        ❌ 삭제
├── kst-day.spec.ts   ❌ 삭제
├── time/
│   ├── kst.ts        ✏️ kstDayStart · kstNextDayStart · DAY_MS 를 받아들임
│   └── kst.spec.ts   ✏️ 옮겨 온 스펙 5개 (단언 그대로)
└── README.md         ✏️ "KST 달력 좌표 헬퍼" → "KST 달력 좌표와 하루 경계 헬퍼"
```

합친 뒤 `common/time/kst.ts` 가 가진 것.

| 묶음 | 함수 | 목적 |
|---|---|---|
| 달력 좌표 (593) | `kstHour` · `kstDateString` · `kstCalendarDate` | *"이 시각을 한국 달력으로 읽으면 몇 시·며칠인가"* |
| **하루 경계 (648)** | `kstDayStart` · `kstNextDayStart` | *"그 하루가 언제 시작하고 끝나는가"* |
| 공통 | `KST_OFFSET_MS` | **이제 한 벌** |

파일 안에서 두 묶음을 구분선과 주석으로 갈라 놓았다 — 목적이 다르다는 사실이 합친 뒤에도
보여야 한다.

### 1-1. 갱신한 참조

| 종류 | 대상 |
|---|---|
| import 경로 | `point-transactions.service.ts` · `users.service.ts` · `test/balance-ledger.integration-spec.ts` |
| JSDoc 경로 표기 | `balance/ledger.ts` 2곳 (import 는 원래 없다 — 값을 호출자에게 받는 구조라서) |
| 문서 | `common/README.md` 6행 |

---

## 2. 하지 않은 것과 그 이유

### 2-1. `docs/` 의 옛 문서는 고치지 않았다

648·649·621 의 계획서·결과 문서가 `kst-day.ts` 를 언급한다. **그 시점의 기록**이라 지금
경로로 바꾸면 *"그때 그렇게 했다"* 가 거짓이 된다. 경로 변경은 이 문서가 남긴다.

### 2-2. 함수 이름·시그니처를 안 바꿨다

자리 옮기기에 다른 변경이 섞이면 리뷰에서 *"이건 이동인가 수정인가"* 를 가릴 수 없다.

### 2-3. 다른 `common/` 파일은 재배치하지 않았다

`bigint-range.ts` 등도 같은 질문을 받을 수 있지만 요청받지 않았다.

---

## 3. 검증 결과

Node 22.23.2.

| # | 검증 | 결과 |
|---|---|---|
| 1 | `KST_OFFSET_MS` 선언이 한 벌 | ✅ `be/src/common/time/kst.ts:1` — 그 외 0 |
| 2 | `kst-day` 를 가리키는 코드가 없다 | ✅ `be/src` · `be/test` 에서 사라짐 (남은 2건은 *"원래 여기 있었다"* 는 이력 주석) |
| 3 | **동작이 안 바뀌었다** | ✅ §3-1 |
| 4 | 호출자가 그대로 돈다 | ✅ 단위 67 suites · **1394 tests** · e2e 46 suites · **890 tests** |
| 5 | 문서가 실제와 맞다 | ✅ `common/README.md` 6행 |
| 6 | 모듈 경계 | ✅ `no dependency violations (351 modules, 1490 dependencies)` |
| 7 | 경계 검사 | ✅ `pnpm lint` · `pnpm typecheck` |

### 3-1. 🔴 안전망은 "단언을 안 고쳤다" 는 사실이다

옮겨 온 스펙 5개의 **단언을 한 글자도 바꾸지 않았다.** `describe` 를 기존 파일 안으로
중첩하고 import 만 늘렸다.

```text
합치기 전:  time/kst.spec.ts 18개  +  kst-day.spec.ts 5개
합친 뒤  :  time/kst.spec.ts 23개   ← 전부 통과
```

**하나라도 고쳐야 했다면 그것은 자리 옮기기가 아니라 다른 변경이 섞인 것이다.** 고칠 일이
없었다.

### 3-2. 완료 기준 대조

| 완료 기준 | 상태 |
|---|---|
| ① 두 함수가 `time/kst.ts` 로 옮겨지고 `KST_OFFSET_MS` 가 한 벌 | ✅ 검증 #1 |
| ② 호출자 3곳 + `ledger.ts` JSDoc 갱신 | ✅ 검증 #2 · §1-1 |
| ③ `common/README.md` 가 구조와 일치 | ✅ 검증 #5 |
| ④ 기존 스펙을 고치지 않고 통과 | ✅ §3-1 |

---

## 4. 남은 위험

### 4-1. 🟡 같은 사고가 다시 날 수 있다

원인은 **병행 브랜치가 서로를 못 본 것**이고, 이 티켓은 결과만 치웠다. 막는 장치는 없다 —
`common/` 에 파일을 추가할 때 기존 구조를 보는 것은 여전히 사람의 몫이다.

`common/README.md` 가 그 역할을 조금 한다(무엇이 어디 있는지 적혀 있다). 이번에 그 줄을
갱신해 다음 사람이 `time/` 을 먼저 보게 했다.

### 4-2. 🟢 동작 변화 없음 — 회귀 위험이 낮다

import 경로와 파일 위치만 바뀌었다. 계산 코드는 그대로 옮겼고 스펙이 그것을 고정한다.

### 4-3. 이 티켓 범위 밖에 남아 있는 것

- `docs/` 옛 문서의 경로 표기 (§2-1 — 의도적)
- `bigint-range.ts` 등 다른 `common/` 파일의 배치 (§2-3)
