# [S15P21A503-267] .gitlab-ci.yml 제거로 Jenkins 단일 CI 전환 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-267](https://ssafy.atlassian.net/browse/S15P21A503-267) — `[INFRA] .gitlab-ci.yml 제거로 Jenkins 단일 CI 전환` |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| **브랜치** | `chore/S15P21A503-267-remove-gitlab-ci` |
| **계획서** | [`docs/plan/infra/S15P21A503-267-remove-gitlab-ci.md`](../../plan/infra/S15P21A503-267-remove-gitlab-ci.md) |
| **담당** | 이예준 · SP 1 |

**한 줄 결과** — `.gitlab-ci.yml` 을 지워 CI 를 Jenkins 하나로 정리했다. **실측으로
확인했다** — 이 브랜치 push 에 GitLab CI 파이프라인이 생기지 않고 `backend-verify`
상태도 붙지 않으며, Jenkins 네 잡은 그대로 보고된다. 이관으로 **비게 된 검증 5개**를
[`-245`](https://ssafy.atlassian.net/browse/S15P21A503-245) 에 인계했다.

---

## §0 개념 정리 — 왜 상태가 다섯 줄이었나

MR 화면의 상태 줄은 **한 시스템에서 오지 않는다.**

```
GitLab MR 화면
├── 파이프라인          .gitlab-ci.yml 이 만든다   → backend-verify
└── 커밋 상태(status)   외부 시스템이 API 로 올린다 → be-ci · fe-ci · contracts-ci · ai-ci
                                                     (Jenkins, S15P21A503-265)
```

둘이 나란히 보여서 하나처럼 읽혔다. **"파이프라인이 pending 인데 Jenkins 는 왜 안
도나" 라는 질문의 답은 "Jenkins 는 돌고 있고, 멈춘 것은 GitLab CI 다" 였다.**

---

## §1 구조 — 무엇이 바뀌었나

```text
.gitlab-ci.yml                                              삭제 (106줄)
be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts     주석 정정 + 구멍 경고
be/src/clients/chain/adapters/rpc-admin-tx.adapter.spec.ts  주석 정정
docs/SETUP.md                                               부록 삭제(36줄) + 문장 정정
infra/CI-CD.md                                              문단 정정 + 빈 검증 명시
```

**단순 삭제가 아니었다.** 지우면 **거짓이 되는 살아 있는 문장이 4곳** 있었다.

---

## §2 착수 전 진단 — pending 의 원인

```
러너 id=2020  local-docker1
  online       True   ← 살아 있다 (마지막 접촉 2026-09-03 08:58)
  paused       True   ← 🔴 원인
  active       False
  runner_type  project_type   ← 이 프로젝트 전용, 유일한 러너
  tag_list     []  ·  run_untagged  True
```

**살아 있는데 일시정지라 잡을 가져가지 않는다.** 태그 불일치가 아니다 — 잡도 러너도
태그가 비어 있고 `run_untagged` 가 True 다. `shared_runners_enabled` 는 True 지만
SSAFY GitLab 에 공용 러너가 붙어 있지 않아 이 러너 하나가 전부였다.

즉 **`backend-verify` 는 이미 돌지 않고 있었다.** 이 티켓은 검증을 없앤 것이 아니라
*"뭔가 돌고 있다" 는 잘못된 신호*를 없앤 것이다.

### 2-1. 파이프라인이 두 개 생기는 것도 확인했다

```
177638  source=merge_request_event  pending
177637  source=push                 running
```

`-248` 이 넣은 규칙은 `$CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS → never` 인데,
**push 시점에는 MR 이 아직 없어서** 그 조건이 안 맞는다. `push → MR 생성` 순서에서는
중복이 남는다. 이번 삭제로 함께 사라졌다.

---

## §3 코드·문서 — 무엇을 왜 그렇게 썼나

### 3-1. 🔴 두 스펙 주석은 **정정에 그치지 않았다**

`contracts/abi/*.json` 을 읽어 백엔드 선언과 대조하는 두 스펙(`-151`)이 이렇게 적어
두었다.

```ts
// 백엔드 이미지에 contracts/ 는 없다. .gitlab-ci.yml 의 changes: 에 contracts/** 가
// 있어 컨트랙트만 바뀌어도 이 잡이 돈다.
```

**그 보장이 Jenkins 로 오면서 이미 깨져 있었다.** `has-changes.sh` 의 `be` 패턴에
`contracts/` 가 없다(`contracts/deployments/` 만 있다). 그래서 파일 이름만 바꾸는
정정이 아니라 **구멍을 적는 경고로 바꿨다.**

```ts
// ⚠️ **컨트랙트만 바뀐 커밋에서는 이 검사가 CI 에서 돌지 않는다** (S15P21A503-267).
// GitLab CI 시절에는 `.gitlab-ci.yml` 의 changes: 에 contracts/**/* 가 있어 돌았지만
// (S15P21A503-261), Jenkins 로 이관하면서 infra/jenkins/has-changes.sh 의 be 패턴에
// contracts/ 가 없어 be-ci 가 깨어나지 않는다. 그 커밋은 contracts-ci 만 돈다.
// 인계: S15P21A503-245 코멘트의 구멍 E.
```

### 3-2. `docs/SETUP.md` — 거짓 문장을 경고로 바꿨다

전: *"CI 도 같은 `pnpm test` 를 부릅니다. 그래서 컨트랙트 테스트가 깨지면 백엔드만
고친 MR 도 막힙니다."*

**Jenkins `be-ci` 는 `pnpm test` 를 부르지 않는다.** 그래서 이렇게 바꿨다.

> ⚠️ **CI 는 이 `pnpm test` 를 부르지 않습니다.** … 그래서 **로컬에서 `pnpm test` 를
> 돌리는 것이 지금은 유일한 방어**입니다.

부록 **「GitLab 러너를 새로 등록한다면」**(36줄)은 삭제했다. `pull_policy` 를
`allowed_pull_policies` 에 넣는 트러블슈팅이라 파일이 사라지면 쓸 데가 없고,
**남기면 새로 온 사람이 러너를 설정하려 한다.** 되살릴 일이 생기면 git 이력에 있다.

### 3-3. `infra/CI-CD.md` — 다른 파트 문서를 고친 이유

이현우 님 문서에 이 문단이 있었다.

> 저장소의 `.gitlab-ci.yml`과 Jenkins는 별개다. GitLab CI는 현재 백엔드 검증을 담당하고…

**첫 문장부터 거짓이 된다.** 계획서 §5 Q1 에서 두 갈래를 놓고 **고치는 쪽**을 택했다 —
거짓 문장을 남기는 쪽이 더 나쁘고, 거짓이 되는 원인이 내 변경이다. **그 한 문단만**
고치고 빈 검증 5개를 그 자리에 적었다. MR 본문에서 알린다.

### 3-4. 손대지 않은 것 — 과거 계획서·결과 문서 12개

`.gitlab-ci.yml` 을 언급하는 `docs/plan/**` · `docs/result/**` 가 12개다
(`-32` · `-33` · `-151` · `-156` · `-166` · `-171` · `-228` · `-231` · `-248` · `-261` · `-265`).
**그 시점의 기록이므로 고치지 않았다.** 지난 결과 문서를 나중에 고치기 시작하면
"그때 무엇을 근거로 판단했는지" 가 사라진다.

---

## §4 검증 결과 — 실측

### 4-1. 파이프라인이 생기지 않는다 (완료 기준 1)

push 후 GitLab API 로 확인했다. 커밋 `a1c687b`.

```
GET /projects/:id/pipelines?ref=chore/S15P21A503-267-remove-gitlab-ci
  → 파이프라인 1개
     id=177655  status=success  source=external
```

**`source=external` 이다.** GitLab CI 가 만든 것이 아니라 **Jenkins 가 올린 커밋 상태를
GitLab 이 external 파이프라인으로 묶어 보여주는 것**이다. `.gitlab-ci.yml` 이 만드는
파이프라인(`source=push` · `merge_request_event`)은 **0개**다.

### 4-2. `backend-verify` 가 붙지 않고 Jenkins 넷은 그대로다 (완료 기준 1)

```
GET /projects/:id/repository/commits/a1c687b/statuses

  name=be-ci          status=success   finished=2026-09-03T09:24:17+09:00
  name=fe-ci          status=success   finished=2026-09-03T09:24:20+09:00
  name=contracts-ci   status=success   finished=2026-09-03T09:24:20+09:00
  name=ai-ci          status=success   finished=2026-09-03T09:24:23+09:00

  총 4개 · backend-verify 존재: False
```

**전에는 여기 `backend-verify pending` 이 두 줄 있었다.** (MR !152 실측:
`backend-verify pending` ×2 + Jenkins 4개 success.) 이제 Jenkins 넷만 남는다.

### 4-3. 살아 있는 참조가 남지 않았다 (완료 기준 2)

```
grep -rn 'gitlab-ci' (과거 plan/result 제외)
  → 1건: rpc-chain.adapter.spec.ts:146
         "GitLab CI 시절에는 .gitlab-ci.yml 의 changes: 에 …"
```

**남은 한 줄은 내가 새로 쓴 이력 서술**이라 사실이다. `backend-verify` 참조도
`infra/CI-CD.md` 의 이력 문장 하나뿐이다.

### 4-4. 코드가 깨지지 않는다

```
pnpm lint       Done (be · @app/shared)
pnpm typecheck  Done (be · fe · contracts · @app/shared)
두 ABI 대조 스펙  58건 통과
```

`.gitlab/merge_request_templates/default.md` 는 **변경 0** — MR 템플릿은 CI 와 무관하다
(완료 기준 4).

### 4-5. 실행하지 않은 것 — 전체 테스트

주석과 문서만 바뀌어서 `pnpm test` 를 전부 돌리지 않았다. 대신 **주석을 고친 두 스펙만**
실행했다. 삭제한 것은 CI 설정이라 런타임 코드에 영향이 없다.

---

## §5 아직 안 끝난 것 · 남은 위험

### 5-1. 🔴 Jenkins `be-ci` 에 빠진 검증 5개 — 인계했다 (완료 기준 3)

착수 전에 두 CI 의 **실제 명령을 나란히 대조**한 결과다. 전문과 제안 diff 는
[`-245` 코멘트](https://ssafy.atlassian.net/browse/S15P21A503-245?focusedCommentId=219452)에 있다.

| | 빠진 것 | 근거 |
|---|---|---|
| **A** | 🔴 **백엔드 테스트를 아예 안 돌린다** — 단위 339 + e2e 181 | `run-ci.sh` 의 `be` 케이스에 `test` 가 없다 |
| **B** | 🔴 Postgres 가 없어 통합·e2e 를 못 돌린다 | GitLab CI 의 `services:` 를 대체한 것이 없다 |
| **C** | 🔴 `prisma migrate diff --exit-code` 없음 | 스키마만 고치고 마이그레이션을 안 만들어도 통과한다 |
| **D** | 🔴 **`@app/shared` 가 어느 잡에서도 검증되지 않는다** — 50건 | 네 케이스 모두 shared 는 `build` 만 한다 |
| **E** | ⚠️ contracts 변경이 `be-ci` 를 안 깨운다 | `has-changes.sh` 의 `be` 패턴에 `contracts/` 없음 |

**다섯 개 다 이 티켓 이전부터 열려 있었다** — 러너가 멈춘 시점부터다. 이 티켓은 그것을
문서·주석으로 고정하고 인계하는 것까지 했고, **메우는 것은 인프라 담당 몫**이다.

A 의 무게를 적어 둔다. 그 안에 **인덱서 불변식(`-258`) · 베팅 확정·거절 잔액 복구
(`-189`) · 민팅 멱등(`-175`) · replay 재구축(`-263`)** 이 있다. 깨지면 포인트가 새로
생겨나거나 사라지는 종류다.

D 도 가볍지 않다. 그 50건에 `metadata-hash` · `nonce` · `eip712` 가 있고, **컨트랙트와
백엔드가 같은 해시·서명 규약을 쓰는지**를 보는 테스트다.

### 5-2. 남은 위험

| 위험 | 내용 |
|---|---|
| **되살리는 선택지가 사라졌다** | 러너를 재개해 `backend-verify` 를 부활시키는 길이 없어졌다. git 이력(`eda558c^`)에 원본이 그대로 있으니 복구는 `git show` 한 번이지만, **선택지가 있다는 사실 자체를 아는 사람이 줄어든다** |
| **이미 pending 인 파이프라인 2개는 남는다** | MR !152 의 `177638`·`177637`. 계획서 §5 Q3 대로 건드리지 않았다 — `-263` 이 머지되면 함께 의미가 없어진다 |
| **삭제 이전에 딴 브랜치의 MR 은 여전히 파이프라인을 만든다** | 소스 브랜치에 아직 `.gitlab-ci.yml` 이 있다. 지금 열린 `-263` MR !152 가 그 경우다. 머지·리베이스되면서 없어진다 |
| **러너는 그대로 일시정지 상태다** | 저장소 밖이고 인프라 담당 판단이라 손대지 않았다. `-245` 코멘트에서 *일시정지가 의도였는지* 물어 두었다. **의도가 아니었다면 이 삭제의 전제가 달라지므로 답을 받아 확인해야 한다** |
| **로컬 `pnpm test` 가 유일한 방어다** | A 가 메워질 때까지 그렇다. `docs/SETUP.md` 에 경고로 적었지만 **강제하는 장치는 없다** |

### 5-3. 하지 않은 것

- **러너를 재개·해제하지 않았다.** 누가 왜 내렸는지 모르는 스위치를 임의로 올리지 않았다.
- **pending 파이프라인을 취소하지 않았다** (계획서 §5 Q3-a).
- **`has-changes.sh` · `run-ci.sh` 를 고치지 않았다.** 구멍 A~E 를 메우는 것은 인프라
  담당 영역이고, 제안 diff 만 `-245` 에 남겼다.
- **과거 계획서·결과 문서 12개를 고치지 않았다** (§3-4).
- **MR 템플릿을 건드리지 않았다** (완료 기준 4).
