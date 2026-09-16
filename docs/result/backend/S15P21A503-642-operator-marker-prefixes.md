# S15P21A503-642 결과 · 운영자용 표식 접두사 세 개를 `common` 으로 모으기

| | |
|---|---|
| **티켓** | [S15P21A503-642](https://ssafy.atlassian.net/browse/S15P21A503-642) |
| **브랜치** | `chore/S15P21A503-642-operator-marker-prefixes` |
| **계획서** | [`docs/plan/backend/S15P21A503-642-operator-marker-prefixes.md`](../../plan/backend/S15P21A503-642-operator-marker-prefixes.md) |
| **한 줄 결과** | 세 접두사가 `be/src/common/manual-review-markers.ts` 한 곳에서 나온다. **Swagger 출력이 9,731바이트 글자 단위로 동일함을 렌더해 확인했다** |

---

## §0 이 문서에 계속 나오는 것

- **운영자용 표식(marker)** — `failReason` 컬럼 앞에 붙는 `STRANDED_MANUAL_REVIEW:` 같은
  접두사. **상태를 바꾸지 않는다.** 자동 재시도·회수를 멈추고 *"여기부터는 사람이 본다"*
  를 표시할 뿐이고, 운영자가 SQL `LIKE 'X:%'` 로 찾는다.
- **사용자에게 안 나간다** — `claims` 가 `REJECTED` 가 아닌 행의 `failReason` 을
  내보내지 않으므로 화면에 도달할 경로가 없다.

---

## §1 구조

```
be/src/
├── common/manual-review-markers.ts              ★ 새 파일 — 세 리터럴의 유일한 자리
│
├── relayer/relayer.service.ts:142               STRANDED_MANUAL_REVIEW  = …STRANDED
├── reorg/reorg-reason.ts:62                     MANUAL_REVIEW           = …REORG
├── modules/point-transactions/
│   └── charge-fail-reason.ts:85                 MINT_DELAY_MANUAL_REVIEW= …MINT_DELAY
├── modules/claims/dto/
│   └── my-claims.response.dto.ts:221            Swagger 설명을 상수에서 유도  ← 유일한 결함 수정
│
packages/shared/src/reject-reasons.ts:72         "여기 넣지 마라" 뒤에 새 자리를 적음
```

**세 이름은 그대로 두고 값만 가져온다.** 호출부는 한 곳도 안 바뀌었다 — §3 에 이유가 있다.

---

## §2 🔴 계획서 §5 의 근거가 틀렸다

계획서는 이 티켓을 할지 말지를 열어 두고, *"그대로 한다"* 를 권고하면서 이렇게 적었다.

> 상수가 없으면 ②를 고칠 방법이 `claims` 가 `relayer` 를 import 하는 것뿐인데 **그건
> 금지다**

**틀렸다.** `be/.dependency-cruiser.cjs` 를 실제로 열어 보니 규칙은 넷뿐이고
(`no-cross-module-import` · `modules-cannot-touch-indexer` · `balance-must-stay-leaf` ·
`ports-only-no-adapter-import`), **`modules/ → relayer/` 를 막는 규칙이 없다.**
`relayer/` 는 `modules/` 밖의 형제 폴더라 계획서 §1 ①이 든 `reorg/` 와 사정이 같다.

### 결론은 유지하되 근거를 바꾼다

| | |
|---|---|
| ① 그 상수는 `export` 되지 않는다 | `relayer.service.ts:142` 가 파일 지역 `const` 다. 쓰려면 릴레이어를 먼저 고쳐야 한다 |
| ② 응답 DTO 가 릴레이어 **서비스 파일**을 물게 된다 | depcruise 가 `tsPreCompilationDeps: true` 라 그 그래프가 그대로 딸려 온다. **규칙이 안 막는 것과 해도 되는 것은 다르다** |
| ③ 🔴 저장소가 이미 이 정리를 요청해 뒀다 | 아래 |

```ts
// relayer.service.ts:136-141 — 내가 쓴 말이 아니라 원래 있던 말이다
// ⚠️ 같은 관용구를 쓰는 표식이 하나 더 있다 — reorg/reorg-reason.ts 의 REORG_MANUAL_REVIEW:.
//    S15P21A503-458 이 … 정리할 때 이 값과 그 파일을 함께 봐야 한다 —
//    접두사가 두 파일에 흩어져 있으면 운영 질의가 절반을 놓친다
```

*"운영 질의가 절반을 놓친다"* 는 계획서 §1 의 *"찾을 수 있게 만든다"* 보다 구체적인
피해다. `charge-fail-reason.ts` 도 같은 경고를 따로 적어 뒀다 — **두 파일이 각자 상대를
가리키며 경고하고 있었다는 것 자체가** 공용 자리가 없다는 증거다.

⚠️ 그래도 이 티켓은 **약한 티켓**이다. 실제로 망가져 있던 것은 §4 하나뿐이다.

---

## §3 코드 — 이름을 지우지 않은 것이 요건이다

```ts
// 하지 않은 것
- MANUAL_REVIEW: 'REORG_MANUAL_REVIEW:',
+ (키를 없애고 호출부가 MANUAL_REVIEW_MARKERS.REORG 를 직접 쓰게)

// 한 것
- MANUAL_REVIEW: 'REORG_MANUAL_REVIEW:',
+ MANUAL_REVIEW: MANUAL_REVIEW_MARKERS.REORG,
```

`reorg-reason.spec.ts` 가 **`Object.values(REORG_REASON)` 를 세 번** 훑는다(:28 · :40 ·
:47). 그 스펙이 지키는 규칙은 파일 주석에 있다 — *"접두사를 추가하고 어느 분류에도 안
넣으면 `reorg-reason.spec.ts` 가 잡는다."* 즉 **키 집합이 곧 검사 대상**이다.

`MANUAL_REVIEW` 키를 없애면 **그 그물에서 빠진다. 테스트는 초록으로 통과하고 보호만
사라진다.** `charge-fail-reason.ts` 의 `MANUAL_ACTION_REQUIRED` 목록도 같은 성질이라 같은
판단을 적용했다.

그래서 *"이름은 그대로, 값만 바꾼다"* 는 취향이 아니라 **요건**이다. 덤으로 호출부가 한
곳도 안 바뀌어 변경 범위가 선언 세 줄로 줄었다.

---

## §4 🔴 실제로 고친 결함 — 그리고 함정

`my-claims.response.dto.ts:221` 이 접두사 텍스트를 **손으로 베껴 적고 있었다.** 상수에서
유도되지 않으므로 접두사를 바꾸면 이 문서 문자열만 조용히 낡는다. **사용자에게 나가는 API
문서다.**

### 통째로 펼치면 문서가 틀린 말을 한다

원문은 셋 중 **둘만** 나열한다.

```
🔴 `bets.failReason` 에는 운영자용 표식(`STRANDED_MANUAL_REVIEW:` · `REORG_MANUAL_REVIEW:`)도 …
```

`MINT_DELAY_MANUAL_REVIEW:` 가 없다. **빠진 것이 아니라 맞는 것이다** — 그 표식은
`point_transactions.failReason` 에 붙고, 이 문장의 주어는 `bets.failReason` 이다.

⚠️ `Object.values(MANUAL_REVIEW_MARKERS)` 로 유도했으면 문서가 *"베팅 거절 사유 컬럼에
민팅 지연 표식이 들어간다"* 고 말하게 된다 — **포맷이 어긋나는 정도가 아니라 뜻이
틀리고, 테스트는 통과한다.**

그래서 **둘을 명시적으로 보간했다.** 값은 상수에서 오고(접두사를 바꾸면 문서가 따라온다),
*어느 둘인지* 는 그 문장이 있는 자리에 남는다 — 그 선택이 곧 이 문장의 뜻이기 때문이다.

새 파일에 **컬럼별 대응표**를 넣은 이유도 같다. 셋을 한 파일에 묶었다고 셋이 같은 곳에
붙는다는 뜻이 아니고, 그 오해가 바로 이 함정이다.

---

## §5 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| ① 🔴 **Swagger 글자 단위 대조** | 변경 전/후 렌더 메타데이터 `diff` | ✅ **9,731바이트 완전 동일** |
| ② 🔴 **변이 — 유도가 살아 있는가** | `STRANDED` 를 `'MUTATED_MARKER:'` 로 | ✅ **그 문자열이 Swagger 설명에 나타남** |
| ③ 원복 | 변이 · 임시 스펙 | ✅ 값 복구 · `tmp642.spec.ts` 삭제 확인 |
| ④ 재-grep | 세 리터럴이 **공용 파일 한 곳에만** 남았는지 | ✅ 3건 전부 `manual-review-markers.ts` |
| ⑤ 값 불변 (단위) | `pnpm --filter be test` | ✅ **65 suites / 1,316 passed** — 건수 불변 |
| ⑥ 값 불변 (e2e) | `pnpm --filter be test:e2e` | ✅ **45 suites / 857 passed** — 건수 불변 |
| ⑦ shared | `pnpm --filter @app/shared test` | ✅ **80 passed** (주석만 바뀜) |
| ⑧ 경계 | `pnpm depcruise` | ✅ 위반 0 (모듈 343 → 344, 새 파일 하나) |
| ⑨ 린트·타입체크 | MR 직전 1회 | §6 |

### 🔴 ①과 ②는 짝이다

①만 보면 *"아무것도 안 바뀌었다"* 이고, 그것만으로는 **유도가 죽어 있어도 같은 결과**다.
②가 *"살아 있는데 결과가 같다"* 를 말한다.

**대조 방법** — `reflect-metadata` 로 `swagger/apiModelProperties` 를 직접 읽어
`description`·`enum`·`example` 을 덤프하는 임시 스펙을 만들고, 같은 스펙을 DTO 만 `HEAD`
로 되돌린 상태에서 한 번 더 돌려 `diff` 했다. **임시 스펙은 지웠다.**

⑤⑥의 건수 불변이 값 불변의 증거다 — 접두사가 바뀌면 `relayer.service.spec.ts:806` ·
`charge-recovery.service.spec.ts:371`(정규식 `/^MINT_DELAY_MANUAL_REVIEW: /`) ·
`reorg.service.spec.ts:473` 이 먼저 깨진다.

---

## §6 아직 안 한 것 / 남은 위험

- **`pnpm lint` · `pnpm typecheck`** — 이 배치(624·643·644·642)의 **마지막에 각각 한 번**
  돌린다. 미실행 상태로 이 문서를 쓴다.
- **이 티켓은 규칙을 강제하지 않는다.** 새 표식을 만들면서 `common/` 을 안 거쳐도 아무도
  막지 않는다. 새 파일의 주석이 *"여기에 둬라"* 를 말할 뿐이다.
- **`charge-fail-reason.ts` → `reorg-reason.ts` import 는 그대로 뒀다.**
  `REORG_RESTORED`·`REORG_UNRECOVERABLE` 은 표식이 아니라 **자동 처방 사유**라 성격이
  다르다. 계획서 §1 ①이 그것을 *근거*로 든 것이지 고칠 대상으로 든 것이 아니다.
- ⚠️ **접두사 문구는 이미 저장된 행에 박혀 있다.** 이제 한 곳만 고치면 세 곳이 따라가므로
  **바꾸기가 쉬워졌는데, 바꾸면 안 되는 값이다** — 과거 행은 옛 문구로 남아 운영 질의가
  절반을 놓친다. 새 파일 주석에 이 경고를 적었다.
