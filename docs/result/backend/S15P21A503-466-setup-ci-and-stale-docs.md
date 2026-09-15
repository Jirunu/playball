# S15P21A503-466 결과 — SETUP 문서의 CI 서술 정정

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-466](https://ssafy.atlassian.net/browse/S15P21A503-466) |
| 제목 | [BE] SETUP 문서의 CI 서술 정정 |
| 브랜치 | `docs/S15P21A503-466-setup-ci-and-stale-docs` (base `develop` = `10c547a`) |
| 계획서 | [`docs/plan/backend/S15P21A503-466-setup-ci-and-stale-docs.md`](../../plan/backend/S15P21A503-466-setup-ci-and-stale-docs.md) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 1 · Low |

**한 줄 결과** — 티켓이 지목한 네 항목 중 **첫 번째는 [405](https://ssafy.atlassian.net/browse/S15P21A503-405)가 이미 고쳐 손대지 않았고**, 나머지 셋을 정정했다. 그중 하나는 **어제까지 사실이었다가 586 으로 거짓이 된 문장**이다.

---

## 1. 🔴 첫 항목은 이미 해소돼 있었다

### 1-1. SETUP §8 은 405 가 이미 고쳤다

405 결과 문서가 이렇게 적는다.

> `docs/SETUP.md` §8 의 *"CI 는 테스트를 돌리지 않는다"* 가 사실과 달라 정정했다. **CI 가 덮는 범위와 덮지 않는 범위를 표로 갈랐다.**

현재 §8 의 주석을 `infra/jenkins/run-ci.sh` 와 대조했고 **일치한다.**

| 문서가 말하는 것 | `run-ci.sh` 의 실제 |
|---|---|
| `@app/shared` 단위 · `be` 단위 (`be-ci` 잡) ✅ | `pnpm --filter @app/shared test` · `pnpm --filter be test` |
| `contracts` (`contracts-ci` 잡) ✅ | `pnpm --filter contracts compile` … |
| **`be` 통합·e2e ❌ 없음** | `test:e2e` 호출이 **없다** |

**그래서 `docs/SETUP.md` 를 한 글자도 건드리지 않았다.** 열어서 고쳤다면 405 의 작업을 되돌렸을 것이다.

### 1-2. 🔴 그리고 `.gitlab-ci.yml` 은 존재하지 않는다

티켓은 완료 기준을 *"`.gitlab-ci.yml` 의 실제 잡·단계와 일치한다"* 로 적었지만 **저장소에 그 파일이 없다.** CI 는 **Jenkins** 다 — `infra/jenkins/` 에 Jenkinsfile 9개(`be.ci`·`be.cd`·`fe.*`·`ai.*`·`contracts.ci`·`infra.*`)와 `run-ci.sh` 가 있다.

완료 기준의 **문구**를 그대로 만족시킬 수는 없고, **뜻**(*"SETUP 이 실제 파이프라인과 일치한다"*)은 이미 충족돼 있다.

---

## 2. 구조 — 무엇이 바뀌었나

```text
docs/adr/0002-indexer-single-writer.md   제약 2 의 마지막 문장 (+4 / −1)
be/prisma/schema.prisma                  머리말 한 줄 (+1 / −1)
be/src/common/README.md                  전면 재작성 (5줄 → 24줄)
```

**`docs/SETUP.md` 는 변경분에 없다** (§1-1).

---

## 3. 코드 — 왜 그렇게 썼나

### 3-1. 🔴 ADR-0002 — 어제까지 사실이었다가 오늘 거짓이 된 문장

```text
잔액 복구는 replay 가 아니라 **대사(reconciliation)** 의 몫이고 **그 도구는 아직 없다.**
```

**[S15P21A503-586](https://ssafy.atlassian.net/browse/S15P21A503-586) 이 그 도구를 만들었다** — `pnpm reconcile`, `be/src/reconcile/`. 어제 머지됐다.

ADR 은 *"되돌리기 어려운 결정"* 을 적는 자리다. **없는 도구를 없다고 적어 둔 문장이 남아 있으면 다음 사람이 또 만든다.** 도구가 생겼다는 사실과 **부르는 법**, 그리고 **자동으로 고치지 않는다**는 성질까지 적었다 — 마지막 것이 없으면 *"대사가 알아서 맞춰 주겠지"* 로 읽힌다.

### 3-2. `schema.prisma` — 숫자를 세어 고쳤다

```diff
- // ERD v4.3 — 13테이블 + 기구축 원장 2테이블
+ // ERD v4.3 — 15테이블 + 기구축 원장 2테이블 (chain_events · indexer_cursors)
```

실제 `model` 이 **17개**이고 원장 둘을 빼면 **15**다. *"기구축 원장 2"* 가 무엇인지 추측하게 두지 않으려고 이름을 괄호로 붙였다.

⚠️ **"ERD v4.3" 판 번호는 그대로 뒀다** — 그 문서의 판 번호이고 이 티켓이 판단할 것이 아니다.

### 3-3. 🔴 `common/README.md` — 목록을 채우다 규칙의 결함을 발견했다

원래 5줄이었고 하위 12개 중 **4개만** 적혀 있었다. 목록을 채우는 것은 쉬웠는데, 채우다 보니 **README 자신의 규칙이 코드와 충돌**했다.

> 도메인 지식이 들어오면 안 되는 자리다. **특정 기능 이름이 여기 등장하면 잘못된 것.**

`ai-content-types.ts` 가 `PRE_INFO` · `RESULT_SUMMARY` 라는 **기능 이름**을 갖는다. 규칙대로면 잘못된 배치다.

**그런데 옮길 수 없다.** 사용처를 보면 드러난다.

```text
modules/betting-events/betting-event-ai.service.ts
modules/kbo-games/event-creation.worker.ts
modules/kbo-games/pregame-collect.worker.ts
modules/kbo-games/result-summary-collect.worker.ts
```

**두 모듈이 함께 쓴다.** `.dependency-cruiser.cjs` 의 `no-cross-module-import` 가 `modules/A → modules/B` 를 막으므로, 이 계약은 `common/` 이나 `@app/shared` 말고는 갈 곳이 없다.

즉 **파일 위치가 틀린 것이 아니라 규칙 문장이 예외를 못 담고 있었다.** 그래서 규칙을 *"이름"* 이 아니라 **"내용"** 기준으로 다시 썼다.

| 여기 둬도 되는 것 | 두면 안 되는 것 |
|---|---|
| 두 모듈 이상이 공유하는 **타입·상수·스키마** | 한 모듈만 쓰는 것 |
| 판정 없이 모양만 정하는 것 | **판정·계산·상태 전이** |

⚠️ 계획서 §3 은 이것을 *"보고만 하고 후속 티켓"* 으로 두려 했으나, **파일을 옮기지 않는 쪽이 옳다는 결론이 조사로 나왔으므로** 이번에 문서를 고쳤다. 남길 이유가 없었다.

---

## 4. 검증 결과

| # | 확인한 것 | 결과 |
|---|---|---|
| 1 | 테이블 수 | `grep -c '^model '` = **17**, 원장 2 제외 **15** — 머리말과 일치 |
| 2 | 🔴 **schema.prisma 가 유효한가** | `prisma validate` → **`The schema at prisma\schema.prisma is valid 🚀`** |
| 3 | common README 목록이 실제와 같은가 | `ls be/src/common/` 의 12개가 모두 언급됨 |
| 4 | ADR 이 가리키는 명령이 실재하는가 | `package.json:19` · `be/package.json:21` 에 `reconcile` 존재 |
| 5 | 🔴 **SETUP 을 건드리지 않았는가** | `git status` 에 `docs/SETUP.md` **없음** |

**2번이 형식이 아닌 이유**: `schema.prisma` 는 마이그레이션·클라이언트 생성의 입력이다. 주석 한 줄이라도 파일을 건드렸으면 파싱을 확인하는 것이 맞다.

**5번이 형식이 아닌 이유**: 티켓 제목이 *"SETUP 문서"* 라 **습관적으로 열어 고치기 쉽다.**

### 4-1. 실행하지 않은 검증

**`pnpm test` 는 실행 대상이 아니다** — 문서와 주석만 바뀌었다. `pnpm lint` · `pnpm typecheck` 는 세 티켓(594 · 465 · 466) 묶음의 마지막에 각각 1회 실행한다.

---

## 5. 완료 기준 대조

| 완료 기준 | 결과 |
|---|---|
| SETUP §8 이 실제 파이프라인과 일치 | ✅ **405 가 이미 달성** — 대조로 확인, 손대지 않음 (§1-1) |
| common README 를 실제와 대조해 정정 | ✅ 목록 + 규칙 결함까지 (§3-3) |
| ADR-0002 제약 절을 실제와 대조해 정정 | ✅ 586 반영 (§3-1) |
| `schema.prisma` "13테이블" 표기 정정 | ✅ 15 로 (§3-2) |

**못 채운 완료 기준은 없다.** 다만 티켓 문구의 `.gitlab-ci.yml` 은 **존재하지 않는 파일**이라 그 문구 자체를 만족시킬 수 없었다 (§1-2).

---

## 6. 하지 않은 것 · 남은 위험

### 6-1. 하지 않은 것

- **`docs/SETUP.md` 를 고치지 않았다** (§1-1).
- **`ai-content-types.ts` 를 옮기지 않았다** — 옮기면 depcruise 가 깨진다 (§3-3).
- **"ERD v4.3" 판 번호를 바꾸지 않았다** (§3-2).
- **ADR-0002 의 결정·근거·기각 절을 손대지 않았다.** 제약 2 의 마지막 문장만 갱신했다.
- **Jenkinsfile 이나 CI 설정을 손대지 않았다.**

### 6-2. 남은 위험

| # | 내용 |
|---|---|
| 1 | 🔴 **문서의 숫자·목록이 코드와 어긋나는 것을 막는 장치가 없다.** 테이블 수, common 하위 목록, ADR 의 *"도구가 없다"* — 셋 다 코드가 바뀔 때 조용히 뒤처진다. 이번에도 사람이 세어서 찾았다 |
| 2 | **`ERD v4.3` 이 가리키는 원본 문서를 확인하지 않았다.** 그 문서가 13테이블 시절의 것이면 숫자가 또 어긋난다 — 저장소 밖(노션)에 있어 이 티켓에서 볼 수 없었다 |
| 3 | **티켓 제목이 내용과 어긋난 채 닫힌다** — 실제 작업은 *"낡은 문서 셋 정정"* 이다. 티켓을 고치는 대신 이 문서 §1 에 기록하고 Jira 에 코멘트를 남긴다 |
