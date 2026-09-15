# S15P21A503-464 계획 — 릴레이어 README 의 환불 서술 정정

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-464](https://ssafy.atlassian.net/browse/S15P21A503-464) |
| 제목 | [BE] 릴레이어 README 의 환불 서술 정정 |
| 브랜치 | `docs/S15P21A503-464-relayer-readme-reserve-model` (base `develop` = `ee96031`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) [DEV-BE] 백엔드 전수 감사 결함 수정 |
| SP · 우선순위 | 1 · Low |

**완료 기준 (티켓 원문)**
> README 의 환불·차감 서술이 현재 원장 모델(예약/해제)과 일치한다. **코드를 근거로 각 문장을 대조했음을 결과 문서에 남긴다.**

---

## 1. 🔴 티켓이 지목한 것보다 오류가 많다

티켓은 *"환불 서술이 정반대"* 하나를 말한다. 코드와 대조해 보니 **한 문장에 오류가 셋**이고, 다른 문장에 하나가 더 있다.

### 1-1. `README.md:23` — 세 군데가 틀렸다

> 1. **`expireStaleBets`**: 서명 만료일시가 지나도록 제출되지 못하고 장기 방치된 **`PENDING`** 베팅을 **`EXPIRED`로 처리**하고 **가예치 포인트를 즉시 환불**합니다.

| # | 문서 | 코드 | 근거 |
|---|---|---|---|
| ① | `PENDING` 베팅 | **`QUEUED`** | `relayer.service.ts:747` `where: { status: 'QUEUED' }` |
| ② | `EXPIRED` 로 처리 | **`REJECTED`** + `failReason: 'DEADLINE_EXPIRED'` | 같은 파일 `:826-828` |
| ③ | 가예치 포인트를 즉시 **환불** | **예약 해제**(`releaseReservation`) | 같은 파일 `:838` |

🔴 **③ 은 코드 주석이 같은 말을 이미 적어 두었다.**

```ts
// relayer.service.ts:833
// 증액이 아니라 **해제**다. 전송된 적이 없으므로 토큰이 나간 적도 없다.
await releaseReservation(tx, 'BET', bet.id);
```

**코드가 "증액이 아니다" 라고 적어 둔 그 자리를, README 는 "환불" 이라고 부른다.**

그리고 ①·② 는 **존재하지 않는 상태값을 말한다** — `PENDING`·`EXPIRED` 는 `bets.status` 에 없다. 이 문서를 믿고 DB 를 조회하면 0건이 나온다.

### 1-2. `README.md:26` — 환불도 아니고, 방향이 반대다

> 4. **`recoverStaleSubmittedBatches`**: … Revert된 경우 `FAILED`로 전이하고 **포함된 베팅들을 환불 처리**합니다.

실제 동작은 `failBatchAndRestoreBets`(`:679-702`)다.

```ts
await tx.txBatch.update({ where: { id: batchId }, data: { status: 'FAILED', failReason } });
await tx.bet.updateMany({
  where: { batchId, status: 'QUEUED' },
  data: { batchId: null },          // ← 배치에서 떼어 **대기열로 되돌린다**
});
```

**환불하지 않는다.** 베팅은 `QUEUED` 그대로이고 `batchId` 만 비워져 **다음 틱에 다시 편성된다.** 예약도 그대로 잡혀 있다 — 그래야 재전송할 수 있다.

🔴 **문서를 믿으면 "돈이 돌아왔다" 로 읽지만 실제로는 "재시도 대기" 다.** 사용자 문의를 받았을 때 정반대의 답을 하게 되는 종류의 오류다.

### 1-3. `README.md:16` — 요약 줄도 같이 틀렸다

> ① expireStaleBets   접수 후 장기 방치된 베팅 만료 및 **환불**

§1-1 ③ 과 같은 오류가 그림 설명 줄에 한 번 더 있다. **같은 오류가 두 곳에 있으므로 한 곳만 고치면 남는다** — S15P21A503-589 에서 겪은 모양이다.

### 1-4. 틀리지 않은 것 — 확인했다

| 줄 | 서술 | 판정 |
|---|---|---|
| `:51` | `FAILED` (베팅 실패/환불) | ⚠️ 다이어그램 주석. **"환불" 은 여기서도 부정확**하지만 §1-2 와 같은 자리다 |
| `:79` | *"유저 포인트 잔액 **차감**… 온체인 유래 원장 DB 쓰기는 오직 인덱서만"* | ✅ **옳다.** 예약 모델에서 실제 차감은 온체인 확정 때 인덱서가 한다 (ADR-0009) |
| `:40` | `BUILDING` → 베팅 대기열 **환원** | ✅ 옳다. 부팅 복구가 `batchId` 를 비운다 |
| `:59-60` | `CONFIRMED`·`FAILED` 전이 조건 | ✅ 코드와 일치 |

**`:79` 를 고치지 않는 것이 중요하다.** *"차감"* 이라는 단어만 보고 고치면 **맞는 문장을 틀리게 만든다.**

---

## 2. 무엇을 할 것인가

`be/src/relayer/README.md` 의 오류 6곳을 일괄 정정한다.

| 위치 | 바꿀 것 |
|---|---|
| `:16` | *"만료 및 환불"* → *"만료 및 예약 해제"* |
| `:23` | `PENDING` → `QUEUED` · `EXPIRED` → `REJECTED (DEADLINE_EXPIRED)` · *"가예치 포인트를 즉시 환불"* → *"예약 포인트를 즉시 해제"* |
| `:26` | *"포함된 베팅들을 환불 처리합니다"* → *"포함된 베팅들을 배치에서 분리해 대기열(QUEUED)로 환원합니다(예약 유지)"* |
| `:36` | 다이어그램 `[ 대기열 PENDING 베팅들 ]` → `[ 대기열 QUEUED 베팅들 ]` |
| `:51` | 다이어그램 주석의 `(베팅 실패/환불)` → `(배치 실패 / 대기열 환원)` |
| `:69` | 부팅 복구 설명의 `대기 상태(PENDING)` → `대기 상태(QUEUED)` |

### 2-1. 왜 "예약 해제" 와 "대기열 환원" 을 구분하는가

둘은 **다른 일**이고 문서가 지금 둘 다 *"환불"* 로 부른다.

| | 만료 (`expireStaleBets`) | 배치 실패 (`failBatchAndRestoreBets`) |
|---|---|---|
| 베팅 상태 | `REJECTED` — **끝난다** | `QUEUED` 유지 — **다시 시도한다** |
| 예약 | **해제** | **그대로 잡혀 있다** |
| 사용자에게 | 가용액이 돌아온다 | 아무 변화 없다 |

**한 단어로 뭉개면 이 표가 사라진다.** 정정하면서 이 구분을 문서에 남기는 것이 이 티켓의 실질이다.

### 2-2. 🔴 ⟲ 표기를 쓰지 않는다

`docs/api_convention.md` 는 `⟲ 원문 정정` 관례가 있지만 **`src/**/README.md` 에는 그 관례가 없다.** 여기서 새로 만들면 이 파일에만 있는 표기가 된다. 코드 옆 문서는 **지금 맞는 것**을 적는 자리이고, 왜 고쳤는지는 결과 문서와 커밋이 갖는다.

---

## 3. 검증

문서만 바뀌므로 `pnpm lint`·`typecheck`·`test` 는 **실행 대상이 아니다**(결과 문서에 적는다).

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 잔존 검색 | `grep -nE "환불\|가예치\|PENDING\|EXPIRED" be/src/relayer/README.md` → 0건 확인 |
| 2 | **상태값이 실재하는지** | 고친 뒤 쓴 상태값(`QUEUED`·`REJECTED`·`DEADLINE_EXPIRED`)을 `packages/shared` 와 `relayer.service.ts` 에서 문자열로 확인 |
| 3 | **각 문장 ↔ 코드 줄 대조표** | 완료 기준이 요구한 것. 결과 문서에 표로 남긴다 |
| 4 | 옳은 문장을 건드리지 않았는지 | `git diff` 로 `:79`·`:40`·`:59-60` 이 변경분에 없는지 확인 |

**2번을 넣는 이유**: 지금 오류가 *"존재하지 않는 상태값"* 이다. 고치면서 또 다른 존재하지 않는 값을 적으면 같은 결함을 되풀이한다. 문자열을 직접 확인한다.

---

## 4. 하지 않을 것

- **`:79` 를 고치지 않는다.** *"차감"* 이 들어 있지만 **옳은 문장**이다 (§1-4).
- **코드를 고치지 않는다.** 문서가 틀렸고 코드가 맞다.
- **다른 README 를 손대지 않는다.** 같은 오류가 다른 곳에도 있으면 **보고만** 한다.
- **`⟲` 정정 표기를 도입하지 않는다** (§2-2).
- **다이어그램 이미지(`relayer_pipeline_lifecycle.png`)를 손대지 않는다** — §6 Q1 에서 실물 확인 완료.

---

## 5. 변경 대상 파일

| 구분 | 파일 | 변경 내용 |
|---|---|---|
| `NEW` | `docs/plan/backend/S15P21A503-464-relayer-readme-reserve-model.md` | 계획서 (이 문서) |
| `MODIFY` | `be/src/relayer/README.md` | `PENDING`/`EXPIRED` 오기 정정 및 환불 서술을 예약 해제/대기열 환원으로 분리 정정 |
| `NEW` | `docs/result/backend/S15P21A503-464-relayer-readme-reserve-model.md` | 결과 문서 (문장 ↔ 코드 줄 대조표 포함) |

---

## 6. 열린 질문 및 결정 사항

### Q1. 다이어그램 이미지에도 같은 오류가 있는가 → **확인 완료: 오류 없음 (종결)**

README `:9` 에 삽입된 `docs/assets/architecture/relayer_pipeline_lifecycle.png` 이미지를 직접 확인했다.
- 상단 5단계: 영문 단계명(`1. Expire` → `2. Close` → `3. Drain` → `4. Recover` → `5. Submit`)
- 하단 상태머신: 영문 배치 상태(`BUILDING` → `SUBMITTED` → `CONFIRMED` / `FAILED`)
- **결과**: "환불", "가예치", "PENDING" 등의 한글 설명이나 상태 오기재가 전혀 없는 고수준 영문 다이어그램이다. 따라서 **이미지 수정은 불필요**함을 확인했다.

### Q2. 같은 오류가 다른 README 에도 있으면 → **결정: 릴레이어 README 로 한정한다**

- 티켓 원문이 지정한 `be/src/relayer/README.md` 에 집중하여 SP 1 범위를 엄격히 지킨다.
- 다른 모듈 README 에서 유사한 서술이 발견되면 결과 문서의 '남은 과제'에 기록하고 별도 티켓으로 처리한다.

---

## 7. 커밋 계획

`codex-work-rule` 에 따라 결과 문서 작성 후 개별 지정하여 커밋 허락을 받는다.

- **브랜치**: `docs/S15P21A503-464-relayer-readme-reserve-model`
- **커밋 메시지**: `docs: [S15P21A503-464] 릴레이어 README 의 만료·배치 실패 서술을 예약 모델로 정정`
- **스테이징 명령어**:
  ```bash
  git add docs/plan/backend/S15P21A503-464-relayer-readme-reserve-model.md
  git add be/src/relayer/README.md
  git add docs/result/backend/S15P21A503-464-relayer-readme-reserve-model.md
  git commit -m "docs: [S15P21A503-464] 릴레이어 README 의 만료·배치 실패 서술을 예약 모델로 정정"
  ```

