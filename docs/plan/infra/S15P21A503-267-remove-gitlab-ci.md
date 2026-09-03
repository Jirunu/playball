# [S15P21A503-267] .gitlab-ci.yml 제거로 Jenkins 단일 CI 전환 — 계획서

| | |
|---|---|
| **티켓** | [S15P21A503-267](https://ssafy.atlassian.net/browse/S15P21A503-267) — `[INFRA] .gitlab-ci.yml 제거로 Jenkins 단일 CI 전환` |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **브랜치** | `chore/S15P21A503-267-remove-gitlab-ci` |
| **담당** | 이예준 · SP 1 · 우선순위 Medium · 라벨 INFRA |
| **연결** | `relates to` [`-245`](https://ssafy.atlassian.net/browse/S15P21A503-245) · [`-248`](https://ssafy.atlassian.net/browse/S15P21A503-248) |

**완료 기준 (티켓 원문)**

1. `.gitlab-ci.yml` 이 사라지고 MR 에 `backend-verify` pending 이 더 생기지 않는다
2. GitLab CI 전용 설정을 언급한 문서가 현실과 맞는다
3. 잃는 검증 5개가 결과 문서에 남고 인프라 담당에게 인계된다
4. MR 템플릿은 건드리지 않는다

---

## §1 왜 이 작업이 필요한가

MR 화면에 상태가 다섯 줄 올라오는데 **출처가 둘**이다.

| 이름 | 출처 | MR !152 에서 |
|---|---|---|
| `be-ci` · `fe-ci` · `contracts-ci` · `ai-ci` | **Jenkins** (`-245`·`-265`) | ✅ 전부 success |
| `backend-verify` | **GitLab CI** (`.gitlab-ci.yml`) | 🟡 **pending** |

### 1-1. pending 의 원인은 러너다

```
러너 id=2020  local-docker1
  online       True   ← 살아 있다 (마지막 접촉 2026-09-03 08:58)
  paused       True   ← 🔴 여기
  runner_type  project_type   ← 이 프로젝트 전용, 유일한 러너
```

**살아 있는데 일시정지라 잡을 가져가지 않는다.** 태그 문제가 아니다 — 잡도 러너도
태그가 비어 있고 `run_untagged=True` 다. `shared_runners_enabled` 는 True 지만 SSAFY
GitLab 에 공용 러너가 붙어 있지 않아 이 러너 하나가 전부다.

### 1-2. 그래서 이 작업은 **검증을 없애는 것이 아니다**

`backend-verify` 는 **이미 돌지 않는다.** 삭제해도 잃는 실행은 없고, 사라지는 것은
*"뭔가 돌고 있다" 는 잘못된 신호*다. 대신 **러너를 재개해 되살리는 선택지는 없어진다**
(git 이력에는 남는다).

### 1-3. 역할도 겹친다

`backend-verify` 는 이름과 달리 저장소 전체를 검사한다 — `pnpm lint`(be+shared) ·
`pnpm typecheck`(전체) · `pnpm depcruise` · `migrate diff` · `pnpm test`(shared +
contracts + be + be e2e). Jenkins 는 그것을 네 잡으로 나눠 가졌다. 겹치는 부분을
러너 하나로 두 번 돌리는 것은 낭비고, `-248` 이 GitLab **내부** 중복만 없앤 것이라
GitLab ↔ Jenkins 중복은 그대로 남아 있다 (`infra/CI-CD.md` 가 그 사실을 적어 두었다).

---

## §2 현재 상태 — 이관하면서 잃는 검증 5개

착수 전에 두 CI 의 **실제 명령을 나란히 대조**했다. 결과를 [`-245` 코멘트](https://ssafy.atlassian.net/browse/S15P21A503-245?focusedCommentId=219452)로
인계했고, 여기 요약만 둔다.

| | 빠진 것 | 근거 |
|---|---|---|
| **A** | 🔴 **백엔드 테스트를 아예 안 돌린다** (단위 339 + e2e 181) | `run-ci.sh` 의 `be` 케이스에 `test` 가 없다 |
| **B** | 🔴 Postgres 가 없어 통합·e2e 를 못 돌린다 | A 의 전제. `services:` 대체가 없다 |
| **C** | 🔴 `prisma migrate diff --exit-code` 없음 | 스키마만 고치고 마이그레이션 안 만들어도 통과 |
| **D** | 🔴 **`@app/shared` 가 어느 잡에서도 검증되지 않는다** (50건) | 네 케이스 모두 shared 는 `build` 만 |
| **E** | ⚠️ contracts 변경이 `be-ci` 를 안 깨운다 | `has-changes.sh` 의 `be` 패턴에 `contracts/` 없음 |

**다섯 개 다 이 티켓 이전부터 이미 열려 있던 구멍이다.** 러너가 멈춘 시점부터 그렇다.
이 티켓은 그것을 문서로 고정하고 인계하는 것까지 하고, **메우는 것은 인프라 담당 몫**이다.

---

## §3 무엇을 할 것인가

```text
.gitlab-ci.yml                                              삭제
be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts     주석 3줄 정정
be/src/clients/chain/adapters/rpc-admin-tx.adapter.spec.ts  주석 1줄 정정
docs/SETUP.md                                               부록 삭제 + 문장 1개 정정
infra/CI-CD.md                                              문단 1개 정정 (§5 Q1)
```

### 3-1. 살아 있는 코드 주석 둘이 **거짓이 된다**

두 스펙이 `contracts/abi/*.json` 을 읽어 백엔드 선언과 대조한다(`-151`). 그 주석이
GitLab CI 를 근거로 삼고 있다.

```ts
// 백엔드 이미지에 contracts/ 는 없다. .gitlab-ci.yml 의 changes: 에 contracts/** 가
// 있어 컨트랙트만 바뀌어도 이 잡이 돈다.
```

**삭제하면 이 문장이 틀린다.** 그리고 §2 의 **E** 때문에 *지금도* 틀리다 — Jenkins
`has-changes.sh` 의 `be` 패턴에 `contracts/` 가 없어서 컨트랙트만 바꾼 커밋은
`be-ci` 를 깨우지 않는다. **주석을 Jenkins 기준으로 고치면서 그 구멍을 함께 적는다.**

### 3-2. `docs/SETUP.md` — 죽은 부록과 틀린 문장

- **부록 「GitLab 러너를 새로 등록한다면」** — `pull_policy: if-not-present` 를
  `allowed_pull_policies` 에 넣는 트러블슈팅이다. GitLab CI 전용이라 파일이 사라지면
  쓸 데가 없다. **남기면 새로 온 사람이 러너를 설정하려 한다.**
- **본문 한 줄** — *"CI 도 같은 `pnpm test` 를 부릅니다. 그래서 컨트랙트 테스트가
  깨지면 백엔드만 고친 MR 도 막힙니다."* → **Jenkins 는 `pnpm test` 를 부르지 않는다.**
  §2 의 A·E 를 가리키도록 고친다.

### 3-3. 손대지 않을 것 — 과거 계획서·결과 문서 12개

`.gitlab-ci.yml` 을 언급하는 `docs/plan/**` · `docs/result/**` 가 12개 있다
(`-33` · `-151` · `-156` · `-166` · `-171` · `-228` · `-231` · `-248` · `-261` · `-265` · `-32`).
**그 시점의 기록이므로 고치지 않는다.** 지난 결과 문서를 나중에 고치기 시작하면
"그때 무엇을 근거로 판단했는지" 가 사라진다.

---

## §4 검증

문서·주석 위주라 검증 대상이 **"실제로 파이프라인이 안 생기는가"** 와
**"남은 참조가 거짓말을 하지 않는가"** 둘이다.

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 삭제 후 push 에 파이프라인이 생기지 않는다 | GitLab API `/pipelines?ref=<브랜치>` → 0건 |
| 2 | MR 에 `backend-verify` status 가 안 붙는다 | API `/commits/<sha>/statuses` → 그 이름 없음 |
| 3 | Jenkins 네 잡은 그대로 보고된다 | 같은 API 에 `be-ci` 등 4개 존재 |
| 4 | 살아 있는 참조가 남지 않았다 | `grep -rn gitlab-ci` 결과가 **과거 문서 12개뿐** |
| 5 | 코드는 안 깨진다 | `pnpm lint` · `pnpm typecheck` · 두 스펙 실행 |

1번은 **삭제 커밋을 push 한 뒤에만** 확인할 수 있다. MR 을 만들기 전에 실측해서 결과
문서에 적는다.

> ⚠️ **이미 pending 인 파이프라인 2개는 그대로 남는다.** 파일을 지워도 과거 파이프라인이
> 사라지지는 않는다. 그리고 **삭제 이전에 딴 브랜치의 MR** 은 소스 브랜치에 아직
> `.gitlab-ci.yml` 이 있어 파이프라인을 만든다 (지금 열린 [`-263`](https://ssafy.atlassian.net/browse/S15P21A503-263) MR !152 가 그 경우다).
> 그 MR 들이 머지·리베이스되면서 자연히 없어진다. §5 Q3 참고.

---

## §5 열린 질문 — **결정됨 (2026-09-03)**

세 건 모두 권장안. **Q1-a · Q2-a · Q3-a.**

| # | 결정 |
|---|---|
| 5-1 | **Q1-a** — `infra/CI-CD.md` 의 그 문단만 고치고 MR 본문에서 알린다 |
| 5-2 | **Q2-a** — `docs/SETUP.md` 의 러너 부록을 삭제한다 |
| 5-3 | **Q3-a** — 이미 pending 인 파이프라인은 건드리지 않는다 |

아래는 결정에 이르기까지 검토한 선택지다. **판단 근거를 남기려고 지우지 않는다.**


### 5-1. `infra/CI-CD.md` 의 문단을 내가 고칠지

이현우 님 문서에 이 문단이 있고, 삭제하면 **첫 문장부터 거짓이 된다.**

> 저장소의 `.gitlab-ci.yml`과 Jenkins는 별개다. GitLab CI는 현재 백엔드 검증을 담당하고,
> Jenkins는 파트별 검증과 배포를 담당한다. …

- **Q1-a (권장)** **그 문단만** 고치고 MR 본문에서 알린다. 거짓 문장을 남기는 쪽이 더
  나쁘고, 지우는 원인이 내 변경이므로 내가 정리하는 것이 맞다고 본다
- **Q1-b** 손대지 않고 `-245` 코멘트로만 알린다. 파트 경계는 깨끗해지지만 **문서가
  거짓인 기간이 생긴다**

### 5-2. `docs/SETUP.md` 부록을 삭제할지 표시만 할지

- **Q2-a (권장)** 삭제한다. GitLab CI 를 되살릴 일이 생기면 git 이력에서 찾는다
- **Q2-b** 남기고 *"GitLab CI 를 되살릴 때만 필요"* 로 표시한다. 되살리기가 쉬워지지만
  죽은 절차가 문서에 남는다

### 5-3. 이미 pending 인 파이프라인 2개를 취소할지

MR !152 의 `177638`(MR) · `177637`(push) 가 영원히 pending 이다.

- **Q3-a (권장)** 이 티켓에서는 **건드리지 않는다.** 저장소 밖 조작이고, `-263` 이
  머지되면 그 MR 과 함께 의미가 없어진다
- **Q3-b** API 로 취소해 MR 화면을 깨끗하게 만든다. 되돌릴 수 있는 조작이지만
  **내가 GitLab 런타임을 만지기 시작하는 선례**가 된다

### 5-4. 러너 자체는 어떻게 할지 — **하지 않는다**

`local-docker1` 을 GitLab 에서 해제하거나 컨테이너를 내리는 것은 **저장소 밖이고
인프라 담당 판단**이다. 티켓 완료 기준에도 없다. `-245` 코멘트에서 *일시정지가
의도였는지* 물어 두었고, 답에 따라 이현우 님이 정하실 일로 남긴다.

> **✅ 결정 완료.** 위 표대로 Q1-a · Q2-a · Q3-a 로 진행한다.
