# S15P21A503-673 · KST 헬퍼 두 벌을 common/time 한 곳으로 합치기

| | |
|---|---|
| **티켓** | [S15P21A503-673](https://ssafy.atlassian.net/browse/S15P21A503-673) |
| **제목** | [BE] KST 헬퍼 두 벌을 common/time 한 곳으로 합치기 |
| **브랜치** | `chore/S15P21A503-673-kst-helper-merge` (base `develop` = `105b7259`) |
| **담당** | 이예준 · SP 2 · Medium · 레이블 `BE` |
| **상위 에픽** | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) [DEV-BE] 백엔드 전수 감사 결함 수정 |
| **완료 기준** | ① `kst-day.ts` 의 두 함수가 `common/time/kst.ts` 로 옮겨지고 `KST_OFFSET_MS` 선언이 한 벌만 남는다 ② 호출자 3곳과 `ledger.ts` 의 JSDoc 경로 표기가 함께 갱신된다 ③ `common/README.md` 가 합쳐진 뒤 구조와 일치한다 ④ 기존 스펙을 고치지 않고 통과한다 |

---

## 1. 왜 이 작업이 필요한가

[S15P21A503-593](https://ssafy.atlassian.net/browse/S15P21A503-593) 의 제목이
**"KST 시각 헬퍼를 공용 모듈로 통합"** 이다. 그 작업이 `be/src/common/time/kst.ts` 를 만드는
동안, [648](https://ssafy.atlassian.net/browse/S15P21A503-648) 이 같은 성격의
`be/src/common/kst-day.ts` 를 **따로** 만들었다. 두 브랜치가 병행돼 서로를 못 봤다.

그 결과 **593 의 목적이 절반만 달성된 상태**다.

- `KST_OFFSET_MS` 가 **두 곳에 각각 선언**돼 있다
- KST 유틸이 필요한 사람이 **어디를 봐야 할지 알 수 없다**
- `common/README.md` 는 *"KST 달력 좌표 헬퍼(`time/`)"* 라고만 적어 `kst-day.ts` 를 빠뜨린다 —
  **문서와 실제가 어긋나 있다**

> 상수가 두 벌이라 당장 깨지는 것은 없다(둘 다 `9 * 60 * 60 * 1000`). 문제는 **다음 사람**이다.

## 2. 현재 상태 — 실측

### 2-1. 기능은 겹치지 않는다

| 파일 | 내보내는 것 | 성격 |
|---|---|---|
| `common/time/kst.ts` (593) | `KST_OFFSET_MS` · `kstHour` · `kstDateString` · `kstCalendarDate` | **달력 좌표 읽기** |
| `common/kst-day.ts` (648) | `kstDayStart` · `kstNextDayStart` | **하루의 경계** |

**합치면서 함수를 지우거나 바꾸지 않는다.** 이름도 그대로다 — 이 티켓은 *자리 옮기기*다.

### 2-2. 갱신 대상 (실측)

| 종류 | 대상 |
|---|---|
| `kst-day` 를 **import** | `modules/point-transactions/point-transactions.service.ts` · `modules/users/users.service.ts` · `test/balance-ledger.integration-spec.ts` |
| **JSDoc 경로 표기** | `balance/ledger.ts` 2곳 (import 는 없다) |
| 스펙 | `common/kst-day.spec.ts` → `common/time/kst.spec.ts` 로 합침 |
| 문서 | `common/README.md` 6행 |

⚠️ `docs/plan/` · `docs/result/` 의 648·649·621 문서도 `kst-day.ts` 를 언급하지만
**고치지 않는다** — 그 시점의 기록이라 지금 경로로 바꾸면 사실이 아니게 된다.

## 3. 무엇을 할 것인가

```text
be/src/common/
├── kst-day.ts          ❌ 삭제 (두 함수를 time/kst.ts 로 옮긴다)
├── kst-day.spec.ts     ❌ 삭제 (스펙을 time/kst.spec.ts 로 옮긴다)
├── time/
│   ├── kst.ts          ✏️ kstDayStart · kstNextDayStart 추가
│   └── kst.spec.ts     ✏️ 옮겨 온 스펙 추가
└── README.md           ✏️ 6행

be/src/
├── balance/ledger.ts                              ✏️ JSDoc 경로 2곳
└── modules/{point-transactions,users}/*.service.ts ✏️ import 경로
be/test/balance-ledger.integration-spec.ts          ✏️ import 경로
```

**`DAY_MS` 도 함께 옮긴다.** `kstNextDayStart` 가 쓰는 내부 상수라 남겨 둘 이유가 없다.

`KST_OFFSET_MS` 는 `time/kst.ts` 쪽 것을 쓴다 — 이미 `export` 돼 있고 스펙이 값을 고정한다.

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | `KST_OFFSET_MS` 선언이 한 벌이다 | `git grep -c "KST_OFFSET_MS ="` → 1 (완료 기준 ①) |
| 2 | `kst-day` 를 가리키는 곳이 없다 | `git grep "kst-day"` 가 `docs/` 말고는 안 나온다 (완료 기준 ②) |
| 3 | **동작이 안 바뀌었다** | 옮겨 온 스펙 5개가 **단언을 고치지 않고** 통과 (완료 기준 ④) |
| 4 | 호출자가 그대로 돈다 | 단위 전체 + `balance-ledger` · `charge-soft-grant` 통합 |
| 5 | 문서가 실제와 맞다 | `common/README.md` 6행이 합쳐진 구조를 가리킨다 (완료 기준 ③) |
| 6 | 모듈 경계 | `pnpm depcruise` |
| 7 | 경계 검사 | `pnpm lint` · `pnpm typecheck` **각각 1회** |

> #3 이 이 티켓의 안전망이다. **단언을 한 글자도 안 고치고 통과해야** 자리만 옮긴 것이 된다.

## 5. 함정과 대응

### 5-1. 🟡 스펙을 합치면서 기대를 건드리기 쉽다

두 스펙 파일이 각자 `describe` 를 갖고 있다. 합칠 때 **단언은 그대로 두고 `describe` 만
중첩**한다. 옮긴 뒤 테스트 개수가 5 + 기존 개수인지 확인한다.

### 5-2. 🟡 `docs/` 의 옛 문서는 고치지 않는다

§2-2. 지난 기록을 지금 경로로 바꾸면 *"그때 그렇게 했다"* 가 거짓이 된다. 673 결과 문서가
경로 변경을 남기는 것으로 충분하다.

### 5-3. 🟢 동작 변화가 없어야 정상이다

이 티켓은 파일 위치와 import 경로만 바꾼다. **테스트가 하나라도 고쳐져야 한다면 그것은
자리 옮기기가 아니라 다른 변경이 섞인 것이다** — 그때 멈추고 확인한다.

## 6. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| 함수 이름·시그니처 변경 | 자리 옮기기에 섞으면 리뷰가 어려워진다 |
| `docs/plan` · `docs/result` 옛 문서 수정 | §5-2 |
| 다른 `common/` 파일 재배치 | 요청받지 않았다. `bigint-range.ts` 등은 그대로 |

## 7. 열린 질문

없다. 경로 이동이라 설계가 갈리는 지점이 없고, §2-2 로 대상도 전수 확인했다.
