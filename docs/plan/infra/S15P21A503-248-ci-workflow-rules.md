# [S15P21A503-248] GitLab CI 중복 파이프라인 제거 — 계획

| | |
|---|---|
| **티켓** | [S15P21A503-248](https://ssafy.atlassian.net/browse/S15P21A503-248) — `[INFRA] GitLab CI 중복 파이프라인 제거 (workflow 규칙 추가)` |
| **브랜치** | `chore/S15P21A503-248-ci-workflow-rules` |
| **상위 에픽** | `S15P21A503-2` `[DEV] 개발 관련 기본 세팅 준비` |
| **담당** | 이예준 · SP 1 · Medium · `INFRA` |
| **관련** | `S15P21A503-232` (relates to — 이 문제가 실물로 드러난 MR) |

**완료 기준**

1. `workflow:rules` 로 MR 파이프라인과 브랜치 파이프라인 중 **하나만** 생성되게 한다
2. `develop`·`master` 로의 push 에서는 파이프라인이 계속 돈다
3. 실제로 MR 브랜치에 push 해서 파이프라인이 1개만 생기는 것을 확인한다

---

## 1. 왜 이 작업이 필요한가

`.gitlab-ci.yml` 에 `workflow:` 블록이 없다. GitLab 의 기본 동작은 **브랜치 파이프라인과
MR 파이프라인을 둘 다 만드는 것**이다. 그래서 MR 이 열려 있는 브랜치에 push 하면
파이프라인이 두 개 생긴다.

`-232` 의 MR !116 에서 실측한 것이다.

```
176807  running  merge_request_event  b9db2386  08:43:07
176806  success  push                 b9db2386  08:43:06
```

**1초 차이로 같은 커밋에 두 개.** 러너는 `local-docker` 하나뿐이라 둘이 같은 러너를 두고
경합한다. 위 사례는 순차로 처리돼서(49초 + 48초) 둘 다 통과했지만, 그 전날에는 이렇게 났다.

```
잡 475323  failure_reason: stuck_or_timeout_failure   started_at: None
잡 475322  failure_reason: job_execution_timeout
```

`started_at` 이 `None` 이다 — **잡이 시작조차 못 하고 죽었다.** 잡 `timeout` 이 10분인데
앞 파이프라인이 러너를 물고 있으면 뒤는 대기하다 타임아웃된다.

### 무엇이 비용인가

- **CI 성공이 머지 조건이다** (`docs/git_convention.md` 5번). 팀 전원이 영향을 받는다
- 실패할 때마다 **원인이 코드인지 인프라인지 구분해야 한다.** 어제 이 구분에 실제로
  시간을 썼다 — 처음엔 내 테스트가 깨진 줄 알았다
- 러너 사용량이 정확히 2배다

## 2. 현재 상태

```yaml
stages: [verify]

backend-verify:
  timeout: 10m
  ...
  rules:
  - changes:
      - "be/**/*"
      - "packages/**/*"
      ...
```

- **`workflow:` 블록 없음** ← 이 티켓이 채울 것
- 잡 레벨 `rules:` 는 `changes:` 하나. 백엔드와 무관한 변경에서는 잡을 만들지 않는다
- 파이프라인은 `verify` 스테이지에 `backend-verify` 잡 하나뿐이다
- CD 는 별개다 — `infra/jenkins/*.cd` 가 `develop`/`main` 에서만 돈다. **이 티켓과 겹치지 않는다**

## 3. 무엇을 할 것인가

파일 하나, 블록 하나를 추가한다.

```
.gitlab-ci.yml   수정   맨 위에 workflow: 블록 추가
```

```yaml
workflow:
  rules:
    # 1) MR 파이프라인은 항상 만든다
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    # 2) MR 이 열려 있는 브랜치의 push 파이프라인은 만들지 않는다 (중복 제거)
    - if: $CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS
      when: never
    # 3) 그 외 브랜치 push 는 만든다 (develop·master 직접 push, MR 열기 전 push)
    - if: $CI_COMMIT_BRANCH
```

**위에서부터 처음 맞는 규칙 하나만 적용된다.** 규칙이 하나도 안 맞으면 파이프라인 자체가
생성되지 않는다.

### 왜 이 순서인가

| 상황 | 맞는 규칙 | 결과 |
|---|---|---|
| MR 브랜치에 push (MR 열려 있음) | 1 (MR) / 2 (push) | **MR 1개만** |
| MR 열기 전 브랜치에 push | 3 | 브랜치 1개 |
| `develop`·`master` 에 push | 3 | 브랜치 1개 ✅ 완료 기준 2 |
| MR 을 여는 순간 | 1 | MR 1개 |

**`develop` → `master` 릴리스 MR 이 열려 있는 동안 `develop` 에 push 하면** 규칙 2 에
걸려 브랜치 파이프라인이 안 생긴다. 그래도 그 커밋은 **릴리스 MR 파이프라인이 검사한다**
(`$CI_OPEN_MERGE_REQUESTS` 는 그 브랜치가 *소스*인 MR 을 가리킨다). 검사 공백은 없다.

### 대안 — MR 파이프라인을 끄는 쪽

```yaml
- if: $CI_PIPELINE_SOURCE == "merge_request_event"
  when: never
- if: $CI_COMMIT_BRANCH
```

**채택하지 않는다.** 잡의 `changes:` 규칙 때문이다. `changes:` 의 비교 대상이 다르다.

| 파이프라인 | `changes:` 비교 대상 |
|---|---|
| MR | **타깃 브랜치(`develop`) 전체 대비** |
| 브랜치 push | 직전 커밋 대비 |

MR 파이프라인 쪽이 "이 MR 이 백엔드를 건드리는가" 라는 질문에 정확히 답한다. 브랜치
파이프라인은 마지막 커밋만 봐서, 문서 커밋으로 끝나는 MR 에서 백엔드 검사를 건너뛴다.
**지금 규칙을 유지한 채로는 MR 쪽을 살리는 것이 맞다.**

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. YAML 이 유효한가 | GitLab **CI Lint API** (`POST /ci/lint`) 로 push 전에 확인 |
| 2. MR 열기 전 push | 파이프라인 **1개** (`source: push`) — 규칙 3 |
| 3. MR 생성 | 파이프라인 **1개** (`source: merge_request_event`) — 규칙 1 |
| 4. **MR 열린 뒤 다시 push** | 파이프라인 **1개** 만 추가 — 규칙 2 가 push 를 막는지 ← **완료 기준 3** |
| 5. 잡이 실제로 돌았는가 | `backend-verify` 가 `success` 인지 트레이스로 확인 |

4단계가 이 티켓의 핵심이다. **결과 문서를 쓰는 커밋이 자연스럽게 2번째 push 가 된다** —
검증을 위해 일부러 빈 커밋을 만들 필요가 없다.

`develop` 직접 push(완료 기준 2)는 **머지 그 자체로 확인된다** — 머지 커밋이 `develop` 에
올라가면 규칙 3 에 걸려 파이프라인이 생겨야 한다.

## 5. 하지 않을 것

- **잡 레벨 `rules:`(`changes:`) 를 손대지 않는다.** 어느 변경에서 CI 를 돌릴지는 다른
  질문이고, 지금 동작에 문제가 보고된 바 없다
- **`timeout: 10m` 을 늘리지 않는다.** 중복이 사라지면 대기가 없어진다. 원인을 두고 증상을
  가리는 것이다
- **러너를 추가하지 않는다.** 저장소 밖 설정이고 이 티켓의 범위가 아니다
- **Jenkins CD(`infra/jenkins/`)를 건드리지 않는다.** 다른 사람 영역이고 겹치지 않는다
- **`develop`/`master` 브랜치 보호 설정을 바꾸지 않는다**

## 6. 열린 질문 · 보고 사항

**보고만 한다 — 이 티켓에서 고치지 않는다.** `backend-verify` 의 `rules:` 가 `changes:`
하나뿐이라, 백엔드와 무관한 변경(예: `fe/` 만 바뀐 MR)에서는 **잡이 하나도 없는
파이프라인**이 만들어진다. GitLab 은 이때 파이프라인 생성을 거부한다. 지금도 그런
상태이고 이 변경이 만들거나 악화시키는 문제가 아니라서 범위 밖으로 둔다. 실제로 문제가
되면 별도 티켓으로 다룬다.
