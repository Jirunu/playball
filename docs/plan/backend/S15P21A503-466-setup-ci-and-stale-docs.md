# S15P21A503-466 계획 — SETUP 문서의 CI 서술 정정

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-466](https://ssafy.atlassian.net/browse/S15P21A503-466) |
| 제목 | [BE] SETUP 문서의 CI 서술 정정 |
| 브랜치 | `docs/S15P21A503-466-setup-ci-and-stale-docs` (base `develop`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 1 · Low |

**완료 기준 (티켓 원문)**
> SETUP §8 이 `.gitlab-ci.yml` 의 실제 잡·단계와 일치한다. 함께 **common README** 와 **ADR-0002 제약 절**, **`schema.prisma` 머리말의 "13테이블" 표기**도 실제와 대조해 정정한다.

---

## 1. 🔴 첫 항목은 이미 해소됐다

티켓이 지목한 네 항목 중 **첫 번째는 손댈 것이 없다.**

### 1-1. SETUP §8 은 [S15P21A503-405](https://ssafy.atlassian.net/browse/S15P21A503-405)가 이미 고쳤다

405 결과 문서가 이렇게 적는다.

> `docs/SETUP.md` §8 의 *"CI 는 테스트를 돌리지 않는다"* 가 사실과 달라 정정했다. **CI 가 덮는 범위와 덮지 않는 범위를 표로 갈랐다.**

현재 §8 의 주석을 `infra/jenkins/run-ci.sh` 와 대조했고 **일치한다.**

| 문서가 말하는 것 | `run-ci.sh` |
|---|---|
| `@app/shared` 단위 · `be` 단위 (`be-ci` 잡) ✅ | `pnpm --filter @app/shared test` · `pnpm --filter be test` |
| `contracts` (`contracts-ci` 잡) ✅ | `pnpm --filter contracts compile` … |
| **`be` 통합·e2e ❌ 없음** | `test:e2e` 호출이 **없다** |

**그대로 둔다.**

### 1-2. 🔴 그리고 `.gitlab-ci.yml` 은 존재하지 않는다

티켓은 *"`.gitlab-ci.yml` 의 실제 잡·단계"* 라고 적었지만 저장소에 그 파일이 없다. CI 는 **Jenkins** 다 — `infra/jenkins/` 에 Jenkinsfile 9개와 `run-ci.sh` 가 있다.

티켓이 쓰인 시점의 착각으로 보인다. **완료 기준의 문구를 그대로 만족시킬 수는 없고**, 뜻(*"SETUP 이 실제 파이프라인과 일치한다"*)은 이미 충족돼 있다.

---

## 2. 그래서 실제로 고칠 것은 셋이다

### 2-1. 🔴 ADR-0002 제약 2 — **어제까지 사실이었다가 오늘 아니게 됐다**

```text
docs/adr/0002-indexer-single-writer.md:20-26
잔액 복구는 replay 가 아니라 **대사(reconciliation)** 의 몫이고 **그 도구는 아직 없다.**
```

**[S15P21A503-586](https://ssafy.atlassian.net/browse/S15P21A503-586) 이 그 도구를 만들었다** — `pnpm reconcile`, `be/src/reconcile/`. 어제 머지됐다.

ADR 은 *"되돌리기 어려운 결정"* 을 적는 자리이고, **없는 도구를 없다고 적어 둔 문장이 남아 있으면 다음 사람이 또 만든다.** 도구가 생겼다는 사실과 부르는 법을 한 줄 더한다.

### 2-2. `schema.prisma:1` — 숫자가 틀렸다

```prisma
// ERD v4.3 — 13테이블 + 기구축 원장 2테이블
```

13 + 2 = **15** 인데 실제 `model` 은 **17개**다.

```text
ChainEvent · IndexerCursor          ← "기구축 원장 2"
User · AiContent · PendingEventMetadata · BettingEvent · BettingOption · Bet ·
PointTransaction · TxBatch · MileageGrant · RaffleEvent · RafflePrize ·
RaffleEntry · RaffleWinner · EventFinalizationRequest · KboGame   ← 15개
```

**"13" 을 "15" 로** 고친다.

⚠️ *"ERD v4.3"* 은 그대로 둔다 — 그 문서의 판 번호이고 이 티켓이 판단할 것이 아니다. 숫자만 실제와 맞춘다.

### 2-3. `common/README.md` — 5줄인데 절반이 빠졌다

```md
응답 봉투, 예외 필터, PrismaService, env 스키마.
```

실제 `be/src/common/` 하위는 **12개**다.

| 적혀 있는 것 | 빠진 것 |
|---|---|
| `interceptors/`(봉투) · `filters/` · `prisma/` · `config/` | `auth/` · `guards/` · `health/` · `observability/` · `swagger/` · `errors/` · `bigint-range.ts` · `ai-content-types.ts` |

**목록을 실제와 맞춘다.** 다만 이 README 의 핵심은 두 번째 문장이다.

> 도메인 지식이 들어오면 안 되는 자리다. 특정 기능 이름이 여기 등장하면 잘못된 것.

그 원칙은 그대로 두고 목록만 채운다.

---

## 3. 🔴 조사하다 발견한 것 — 고치지 않고 보고만 한다

`be/src/common/ai-content-types.ts` 는 **파일명에 기능 이름(`ai-content`)이 들어 있다.** 위 원칙(*"특정 기능 이름이 여기 등장하면 잘못된 것"*)과 정면으로 부딪힌다.

**이 티켓에서 판단하지 않는다** — 파일을 옮기는 것은 문서 정정이 아니라 구조 변경이고, `ai_contents` 가 여러 모듈에서 쓰이는지 확인해야 한다. 결과 문서에 보고하고 후속 판단에 넘긴다.

---

## 4. 검증

문서·주석만 바뀌므로 `pnpm lint`·`typecheck`·`test` 는 **실행 대상이 아니다.** 다만 `schema.prisma` 는 Prisma 가 읽는 파일이라 **주석 한 줄이어도 파싱을 확인한다**(§4 2번).

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | **테이블 수가 맞는가** | `grep -c "^model " be/prisma/schema.prisma` = 17, 그중 원장 2를 뺀 15가 문서 숫자와 일치 |
| 2 | 🔴 **schema.prisma 가 여전히 유효한가** | `pnpm --filter be exec prisma validate` — 주석만 고쳐도 파일이 깨질 수 있다 |
| 3 | **common README 목록이 실제와 같은가** | `ls be/src/common/` 과 집합 비교 |
| 4 | **ADR-0002 가 586 을 정확히 가리키는가** | 적은 명령(`pnpm reconcile`)이 실제로 존재하는지 `package.json` 에서 확인 |
| 5 | **SETUP 을 건드리지 않았는지** | `git diff` 에 `docs/SETUP.md` 가 없어야 한다 (§1-1) |

**2번을 넣는 이유**: `schema.prisma` 는 마이그레이션·클라이언트 생성의 입력이다. 주석 한 줄이라도 파일을 건드렸으면 파싱을 확인하는 것이 맞다.

**5번을 넣는 이유**: 티켓 제목이 *"SETUP 문서"* 라 **습관적으로 열어 고치기 쉽다.** 이미 옳은 문장을 건드리면 405 의 작업을 되돌리게 된다.

---

## 5. 하지 않을 것

- **`docs/SETUP.md` 를 고치지 않는다** (§1-1).
- **`ai-content-types.ts` 를 옮기지 않는다** — 보고만 (§3).
- **"ERD v4.3" 판 번호를 바꾸지 않는다** (§2-2).
- **ADR-0002 의 결정·근거·기각 절을 손대지 않는다.** 제약 2 의 마지막 문장만 갱신한다.
- **Jenkinsfile 이나 CI 설정을 손대지 않는다.**

---

## 6. 열린 질문

### Q1. 티켓 제목이 내용과 어긋나게 된다

첫 항목이 해소돼서 실제 작업은 *"낡은 문서 셋 정정"* 인데 제목은 *"SETUP 문서의 CI 서술 정정"* 이다.

- **권고: 티켓을 고치지 않고, 결과 문서에 "첫 항목은 405 가 이미 고쳤다" 를 §1 로 기록한다.** 티켓을 고치면 감사 코드와의 연결이 흐려지고, **405 가 이미 고쳤다는 사실 자체가 남는 편이 낫다.**
- 대신 Jira 에 코멘트로 현황을 남긴다 — 589 에서 같은 상황에 쓴 방법이다.

---

## 7. 커밋 계획 (참고 — 결과 문서 후 다시 허락을 받는다)

- **커밋 메시지**: `docs: [S15P21A503-466] ADR-0002·schema.prisma·common README 의 낡은 서술 정정`
