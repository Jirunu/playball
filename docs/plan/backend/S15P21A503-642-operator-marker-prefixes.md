# S15P21A503-642 · 운영자용 표식 접두사 세 개를 `common` 으로 모으기

| | |
|---|---|
| **티켓** | [S15P21A503-642](https://ssafy.atlassian.net/browse/S15P21A503-642) |
| **브랜치** | `chore/S15P21A503-642-operator-marker-prefixes` (base `develop`) |
| **담당** | 이예준 · SP 2 · Low · `BE` · 에픽 [440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| **완료 기준** | 세 접두사가 `be/src/common/` 한 곳에서 선언되고 사용처가 그것을 참조한다. 값이 바뀌지 않았음을 기존 테스트가 보장한다. `reject-reasons.ts` 의 *"여기 넣지 마라"* 문단이 새 위치를 가리키도록 함께 갱신한다 |
| **출처** | S15P21A503-470 결과 문서 §5 |

---

## 1. 🔴 티켓에 적은 근거가 정확하지 않았다 — 실제는 다르고, 더 낫다

티켓 설명에 *"한 곳에서 문구를 바꾸면 다른 곳의 조회와 필터가 조용히 어긋난다"* 고 적었다.
착수 전에 코드를 훑어 보니 **값이 복사돼 있지는 않다** — 세 접두사는 각각 한 번만 선언되고
자기 모듈 안에서만 참조된다. 그 문장대로라면 이 티켓은 값어치가 약하다.

그런데 훑다가 **세 가지를 찾았고, 그것이 진짜 근거다.**

### ① `modules/` 가 이미 `reorg/` 를 import 하고 있다

```ts
// modules/point-transactions/charge-fail-reason.ts:130 · 142
REORG_RESTORED: REORG_REASON.RESTORED,
REORG_UNRECOVERABLE: REORG_REASON.UNRECOVERABLE,
```

`depcruise` 는 통과한다(`reorg/` 는 `modules/` 밖의 형제 폴더라 `no-cross-module-import`
에 안 걸린다). 하지만 **충전 실패 사유 표가 재조직 모듈의 값을 가져다 쓰는 모양**은
우연이고, 그 값들이 원래 공용이어야 했다는 신호다.

### ② Swagger 설명이 접두사 텍스트를 손으로 베껴 적었다

```ts
// modules/claims/dto/my-claims.response.dto.ts:221
'🔴 `bets.failReason` 에는 운영자용 표식(`STRANDED_MANUAL_REVIEW:` · ' +
```

**여기가 유일한 진짜 복사본이다.** 상수에서 유도되지 않으므로 접두사를 바꾸면 이 문서
문자열만 조용히 낡는다. 사용자에게 나가는 API 문서다.

### ③ `packages/shared` 가 세 번째로 그것들을 나열한다

`reject-reasons.ts:72` 가 *"여기 넣지 마라"* 는 경고로 두 접두사를 적고 있다. **금지
목록을 유지하려고 이름을 옮겨 적는 것 자체가** 공용 자리가 없다는 증거다.

### 그래서 이 티켓의 값은 "값 갈라짐 방지" 가 아니다

**흩어진 개념 하나를 찾을 수 있게 만드는 것**이다 — 운영자가 *"사람이 봐야 하는 표식이
뭐가 있지"* 를 물었을 때 볼 파일이 지금은 없다.

⚠️ **이것은 약한 근거다.** CLAUDE.md §2-3 *"망가지지 않은 것을 리팩터링하지 않는다"* 에
비추면 경계선에 있다. §7 에서 다시 묻는다.

---

## 2. 무엇을 할 것인가

### 2-1. `be/src/common/` 에 새 파일

```ts
// be/src/common/manual-review-markers.ts (이름은 구현 때 확정)
export const MANUAL_REVIEW_MARKERS = {
  STRANDED: 'STRANDED_MANUAL_REVIEW:',
  REORG: 'REORG_MANUAL_REVIEW:',
  MINT_DELAY: 'MINT_DELAY_MANUAL_REVIEW:',
} as const;
```

**왜 `packages/shared` 가 아닌가** — `reject-reasons.ts:72` 가 직접 거부한다. 그 표는
화면 문구로 번역되는 표이고, 이 값들은 **FE 가 절대 보지 않는다**(`claims` 가 `REJECTED`
가 아닌 행의 `failReason` 을 내보내지 않는다). S15P21A503-466 이 정리한
`common/README.md` 의 기준 — *"두 모듈 이상이 공유하는 타입·상수, 백엔드 안에서만"* — 에
정확히 맞는다.

### 2-2. 세 선언을 그 파일을 가리키게 바꾼다

기존 이름(`STRANDED_MANUAL_REVIEW` · `REORG_REASON.MANUAL_REVIEW` ·
`CHARGE_FAIL_REASON.MINT_DELAY_MANUAL_REVIEW`)은 **그대로 둔다.** 값만 공용 상수에서
가져온다 — 호출부를 건드리지 않아 변경 범위가 선언 세 줄로 줄어든다.

### 🔴 이름을 지우면 스펙이 깨진다 (보강 — 착수 전 확인)

`reorg-reason.spec.ts` 가 **`Object.values(REORG_REASON)` 를 세 번** 훑는다.

```ts
for (const prefix of Object.values(REORG_REASON)) { … }   // :28 · :47
const known: readonly string[] = Object.values(REORG_REASON);  // :40
```

그 스펙이 지키는 규칙이 파일 주석에 적혀 있다 — *"접두사를 추가하고 어느 분류에도 안 넣으면
`reorg-reason.spec.ts` 가 잡는다."* 즉 **`REORG_REASON` 의 키 집합이 곧 검사 대상**이다.

`MANUAL_REVIEW` 키를 없애고 공용 상수를 직접 쓰게 바꾸면 **그 그물에서 빠진다** — 테스트는
초록으로 통과하고 보호만 사라진다. 그래서 §2-2 의 *"이름은 그대로, 값만 바꾼다"* 가
선택이 아니라 **요건**이다. `charge-fail-reason.ts` 의 `MANUAL_ACTION_REQUIRED` 목록도
같은 성질이라 같은 판단을 적용한다.

### 2-3. Swagger 설명을 상수에서 유도

`my-claims.response.dto.ts:221` 의 하드코딩을 템플릿으로 바꾼다. **§1 ②가 이 티켓에서
유일하게 실제 결함을 고치는 부분이다.**

### 🔴 2-3-b. 그 문장은 셋 중 **둘만** 나열한다 (보강 — 착수 전 확인)

```ts
'🔴 `bets.failReason` 에는 운영자용 표식(`STRANDED_MANUAL_REVIEW:` · ' +
'`REORG_MANUAL_REVIEW:`)도 들어가지만 …'
```

**`MINT_DELAY_MANUAL_REVIEW:` 가 없다. 빠진 것이 아니라 맞는 것이다** — 그 표식은
`point_transactions.failReason` 에 붙고, 이 문장의 주어는 `bets.failReason` 이다.

⚠️ 그래서 `Object.values(MANUAL_REVIEW_MARKERS)` 로 **통째로 유도하면 안 된다.** 그러면
문서가 *"베팅 거절 사유 컬럼에 민팅 지연 표식이 들어간다"* 고 말하게 된다 — 포맷이
어긋나는 정도가 아니라 **뜻이 틀린다.** 테스트는 통과한다.

**둘을 명시적으로 보간한다.** 값은 상수에서 오고(접두사를 바꾸면 문서가 따라온다),
*어느 둘인지* 는 그 문장이 있는 자리에 남는다 — 그 선택이 곧 이 문장의 뜻이다.

### 2-4. `reject-reasons.ts:72` 문단 갱신

*"여기 넣지 마라"* 뒤에 **어디에 있는지**를 적는다. 금지만 하고 대안을 안 적으면 다음
사람이 또 후보로 올린다.

---

## 3. 검증

| 단계 | 확인 방법 |
|---|---|
| ① 값 불변 | `pnpm --filter be test` · `test:e2e` — **건수 불변**. 접두사가 바뀌면 `relayer.service.spec.ts` 와 `reorg-reason.spec.ts` · `charge-fail-reason.spec.ts` 가 깨진다 |
| ② 🔴 Swagger 문자열 | 렌더된 OpenAPI 의 그 설명이 **이전과 글자 단위로 같은지** 대조. 594 가 쓴 방법(`SwaggerModule.createDocument()` 로 JSON 덤프)을 쓴다 |
| ③ 재-grep | `'STRANDED_MANUAL_REVIEW:'` 등 리터럴이 **공용 파일 한 곳에만** 남는지 |
| ④ 경계 | `depcruise` — `common/` 은 모두가 쓰는 바닥이라 새 위반이 없어야 한다 |
| ⑤ 린트·타입체크 | MR 직전 1회 |

**②를 빠뜨리면 안 된다.** 2-3 은 문자열 조립 방식을 바꾸는 것이라, 붙이는 자리가 한 칸
어긋나면 API 문서가 미묘하게 달라지고 테스트는 통과한다.

---

## 4. 하지 않을 것

- **`charge-fail-reason.ts` → `reorg-reason.ts` import 제거** — §1 ① 은 *근거*로 든
  것이지 고칠 대상이 아니다. `REORG_RESTORED`·`REORG_UNRECOVERABLE` 은 표식이 아니라
  **자동 처방 사유**라 성격이 다르고, 옮기면 범위가 배로 는다
- **호출부 리네이밍** — §2-2
- **표식 문구 변경** — 운영자가 SQL 로 찾는 값이다

---

## 5. 열린 질문 — 이 티켓을 지금 할 가치가 있나

§1 에 적었듯 **원래 근거가 약했고**, 실제 결함은 §1 ② 하나(Swagger 설명 하드코딩)다.

| | |
|---|---|
| **그대로 한다** (권고) | ②가 실제 결함이고, ①③이 *"공용 자리가 없다"* 를 뒷받침한다. SP 2 이고 동작을 안 바꾼다 |
| 범위를 ②로 줄인다 | Swagger 하드코딩만 고치고 세 선언은 그대로 둔다. SP 1 |
| 접는다 | 망가진 것이 ② 하나뿐이고 그 영향이 "API 문서가 낡는다" 라면 지금 안 해도 된다 |

### 🔴 이 표에 적었던 근거가 틀렸다 (착수 전 정정)

가운데 칸에 *"`claims` 가 `relayer` 를 import 하는 것뿐인데 **그건 금지다**"* 라고 적었다.
**틀렸다.** `be/.dependency-cruiser.cjs` 를 실제로 열어 보니 규칙은 넷뿐이고
(`no-cross-module-import` · `modules-cannot-touch-indexer` · `balance-must-stay-leaf` ·
`ports-only-no-adapter-import`), **`modules/ → relayer/` 를 막는 규칙이 없다.**
`relayer/` 는 `modules/` 밖의 형제 폴더라 §1 ①의 `reorg/` 와 사정이 같다.

권고 자체는 유지하지만 **근거를 바꾼다.**

1. **그 상수는 `export` 되지 않는다** — `relayer.service.ts:142` 는
   `const STRANDED_MANUAL_REVIEW = …` 다. 쓰려면 릴레이어를 먼저 고쳐야 한다.
2. **응답 DTO 가 릴레이어 서비스 파일을 import 하는 모양이 된다.** depcruise 는
   `tsPreCompilationDeps: true` 라 그 그래프가 그대로 딸려 온다. 규칙이 안 막는다는 것과
   해도 된다는 것은 다르다.
3. 🔴 **저장소가 이미 이 정리를 요청해 뒀다** — 이게 원래 §1 에 적었어야 할 근거다.

```ts
// relayer.service.ts:136-141
// ⚠️ **같은 관용구를 쓰는 표식이 하나 더 있다** — reorg/reorg-reason.ts 의
// REORG_MANUAL_REVIEW:(S15P21A503-431). … S15P21A503-458 이 베팅 거절 사유를 공용
// 카탈로그로 정리할 때 **이 값과 그 파일을 함께 봐야 한다** — 접두사가 두 파일에
// 흩어져 있으면 운영 질의가 절반을 놓친다
```

*"운영 질의가 절반을 놓친다"* 는 §1 의 *"찾을 수 있게 만든다"* 보다 구체적이고, **내가 쓴
말이 아니라 코드에 이미 있던 말이다.** `charge-fail-reason.ts` 도 같은 경고를 적어 뒀다.

**권고는 그대로 "그대로 한다"** 이지만, 판단의 근거가 바뀌었으므로 사용자에게 보고한다.
