# [S15P21A503-248] GitLab CI 중복 파이프라인 제거 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-248](https://ssafy.atlassian.net/browse/S15P21A503-248) — `[INFRA] GitLab CI 중복 파이프라인 제거 (workflow 규칙 추가)` |
| **브랜치** | `chore/S15P21A503-248-ci-workflow-rules` · MR `!117` |
| **계획서** | [`docs/plan/infra/S15P21A503-248-ci-workflow-rules.md`](../../plan/infra/S15P21A503-248-ci-workflow-rules.md) |
| **담당** | 이예준 · SP 1 |

**한 줄 결과** — `.gitlab-ci.yml` 에 `workflow:rules` 를 넣어, MR 이 열린 브랜치에 push 할 때
생기던 **파이프라인 2개를 1개로 줄였다.** 잡 정의는 건드리지 않았다.

---

## §0 개념 — 파이프라인이 왜 2개였나

GitLab 에는 파이프라인이 생기는 **경로가 여러 개**다. 이 저장소에 관련된 것은 둘이다.

| 종류 | 언제 생기나 | `CI_PIPELINE_SOURCE` |
|---|---|---|
| **브랜치 파이프라인** | 브랜치에 push 할 때 | `push` |
| **MR 파이프라인** | MR 을 열 때, 그리고 그 MR 의 소스 브랜치에 push 할 때 | `merge_request_event` |

**둘은 서로를 모른다.** `workflow:` 블록이 없으면 GitLab 은 둘 다 만든다. 그래서 MR 이
열린 브랜치에 push 하면 **같은 커밋에 파이프라인이 2개** 붙는다.

이 저장소에서 그것이 문제가 되는 이유는 러너가 **`local-docker` 하나뿐**이기 때문이다.
두 파이프라인이 같은 러너를 두고 경합하고, 뒤로 밀린 잡은 시작도 못 한 채
`timeout: 10m` 에 걸려 죽는다.

`-232` 의 MR `!116` 에서 실물로 났다.

```
잡 475322   failure_reason: job_execution_timeout
잡 475323   failure_reason: stuck_or_timeout_failure   started_at: None
```

`started_at` 이 `None` 이다 — **잡이 실행된 적이 없는데 실패로 기록됐다.** 테스트는
멀쩡한데 CI 만 빨간불이라, 원인이 코드인지 인프라인지 가리는 데 시간이 들었다.

---

## §1 구조 — 무엇이 바뀌었나

```text
.gitlab-ci.yml    수정    맨 위에 workflow: 블록 추가 (잡 정의는 그대로)
```

**파일 하나, 추가된 규칙 3개가 전부다.** 잡의 `rules:`·`timeout`·`services` 는 한 글자도
바뀌지 않았다.

```
이전                                이후
─────────────────────────────      ─────────────────────────────
stages: [verify]                   workflow:
                                     rules: (3개)   ← 신규
backend-verify:                    stages: [verify]
  timeout: 10m
  ...                              backend-verify:   ← 그대로
                                     timeout: 10m
                                     ...
```

---

## §2 코드

```yaml
workflow:
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"

    - if: $CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS
      when: never

    - if: $CI_COMMIT_BRANCH
```

**위에서부터 처음 맞는 규칙 하나만 적용된다.** 하나도 안 맞으면 파이프라인 자체가 안 생긴다.

| 상황 | 맞는 규칙 | 결과 |
|---|---|---|
| MR 브랜치에 push (MR 열려 있음) | MR 이벤트는 1, push 는 **2(never)** | **MR 1개만** ← 중복 제거 지점 |
| MR 열기 전 브랜치에 push | 3 | 브랜치 1개 |
| `develop`·`master` 에 push | 3 | 브랜치 1개 |
| MR 을 여는 순간 | 1 | MR 1개 |

### 2-1. 왜 MR 쪽을 살리고 브랜치 쪽을 껐나

반대로도 가능했다 — MR 파이프라인을 `never` 로 두고 브랜치 파이프라인만 남기는 것.
**그렇게 하지 않은 이유는 잡의 `changes:` 규칙 때문이다.**

```yaml
backend-verify:
  rules:
  - changes:
      - "be/**/*"
      ...
```

`changes:` 는 **파이프라인 종류마다 비교 대상이 다르다.**

| 파이프라인 | `changes:` 비교 대상 |
|---|---|
| MR | **타깃 브랜치(`develop`) 전체 대비** |
| 브랜치 push | **직전 커밋 대비** |

브랜치 쪽만 남기면, 백엔드를 고친 뒤 **문서 커밋으로 끝나는 MR** 에서 마지막 커밋만 보고
`backend-verify` 를 통째로 건너뛴다. MR 쪽은 브랜치 전체를 보므로 그 구멍이 없다.

**이 판단의 근거를 파일 주석에 남겼다** — 나중에 누가 반대로 뒤집으려 할 때 읽을 자리가
거기이기 때문이다.

**그리고 이 MR 에서 그 구멍이 실증됐다.** 마지막 커밋 `2cbdacb` 는 **문서 한 개만 바꿨는데**
`backend-verify` 가 정상적으로 돌았다(§3-4). MR 파이프라인이 `develop` 전체와 비교해
`.gitlab-ci.yml` 이 바뀐 것을 보기 때문이다. 브랜치 파이프라인만 남겼다면 직전 커밋만 보고
**그 검사를 건너뛰었을 것이다.**

### 2-2. 릴리스 MR 에 검사 공백이 생기지 않는가

규칙 2 는 "MR 이 열린 브랜치의 push 를 막는다" 이다. 그러면 **`develop` → `master`
릴리스 MR 이 열려 있는 동안 `develop` 에 push 하면** 브랜치 파이프라인이 안 생긴다.

**공백은 없다.** `$CI_OPEN_MERGE_REQUESTS` 는 그 브랜치가 **소스**인 MR 을 가리키므로,
그 커밋은 릴리스 MR 파이프라인이 검사한다. 검사 주체가 바뀔 뿐 검사가 사라지지 않는다.

---

## §3 검증 결과

### 3-1. push 전에 YAML 을 확인했다

깨진 YAML 을 push 하면 **파이프라인이 아예 안 생겨서** 문제를 못 볼 수 있다. 그래서
GitLab CI Lint API 로 먼저 봤다.

```
POST /api/v4/projects/.../ci/lint    →   valid: True   errors: []   warnings: []
```

### 3-2. 파이프라인 개수를 단계마다 셌다

**이 MR 자체가 검증 시나리오다.** 각 단계에서 API 로 파이프라인 목록을 세었다.

| 단계 | 적용 규칙 | 기대 | 실측 |
|---|---|---|---|
| MR 열기 전 push (`6f96b29`) | 3 | 브랜치 1개 | ✅ `176816 push` |
| MR 생성 (`!117`) | 1 | MR 1개 추가 | ✅ `176818 merge_request_event` |
| **MR 열린 뒤 다시 push** | 2 (never) | **MR 1개만 추가, push 없음** | ✅ (§3-3) |

### 3-3. 완료 기준 3 — 이 문서의 커밋이 그 검증이다

결과 문서를 커밋해 push 하는 것이 **MR 이 열린 상태에서의 두 번째 push** 다. 검증을 위해
빈 커밋을 만들 필요가 없었다.

`9d78ff7` 을 push 한 직후 이 브랜치의 파이프라인 전체를 API 로 다시 세었다.

```
누적: 3 개
  176819  running  merge_request_event  9d78ff7   08:52:42   ← 이번 push
  176818  success  merge_request_event  6f96b29   08:51:20   ← MR 생성
  176816  success  push                 6f96b29   08:49:46   ← MR 열기 전 push
```

**이번 push 에서 늘어난 것은 1개다.** `source: push` 인 파이프라인이 생기지 않았다 —
규칙 2 의 `when: never` 가 실제로 걸렸다.

`-232` 의 MR `!116` 에서 같은 상황이 어떻게 보였는지와 비교하면 차이가 분명하다.

```
이전 (!116, workflow 블록 없음)        이후 (!117, 이 변경)
──────────────────────────────       ──────────────────────────────
176807  merge_request_event  08:43:07   176819  merge_request_event  08:52:42
176806  push                 08:43:06
       ^ 1초 차이로 2개                        ^ 1개
```

### 3-4. 잡이 실제로 돌았는지도 확인했다 — 개수만 세면 반쪽이다

파이프라인이 1개로 줄었어도 **그 1개가 아무 잡도 안 돌렸으면 검사가 사라진 것**이다.
그래서 4개 파이프라인 전부의 잡 상태를 확인했다.

```
176816  backend-verify  success  49s     MR 열기 전 push
176818  backend-verify  success  53s     MR 생성
176819  backend-verify  success  50s     push 2
176821  backend-verify  success  50s     push 3 (문서 1개만 바뀐 커밋)
```

마지막 줄이 §2-1 의 근거를 실증한다. `2cbdacb` 는 `docs/result/...md` **하나만** 바꾼
커밋인데도 잡이 돌았다.

```
✔ no dependency violations found (109 modules, 297 dependencies cruised)
Tests:  50 passed        (shared)
Tests:  185 passed       (be unit)
Tests:  8 todo, 82 passed (be e2e)
Job succeeded
```

MR 파이프라인의 `changes:` 가 **타깃 브랜치 대비**로 평가되어 `.gitlab-ci.yml` 변경을
보았기 때문이다. 반대 방향(브랜치 파이프라인만 남기는 안)을 택했다면 직전 커밋만 보고
백엔드 검사를 통째로 건너뛰었을 것이다.

### 3-5. 실행하지 않은 것 — 린트·타입체크

**코드가 한 줄도 바뀌지 않았다.** `.gitlab-ci.yml` 은 `pnpm lint`(`eslint`) 와
`pnpm typecheck`(`tsc`) 의 대상이 아니다. 대신 CI Lint API 로 검증했다(§3-1).

`backend-verify` 잡 자체는 `changes:` 에 `.gitlab-ci.yml` 이 들어 있어 이 MR 에서 그대로
돌았고, 그것이 잡 정의를 깨뜨리지 않았다는 증거다.

---

## §4 아직 안 끝난 것 · 남은 위험

### 4-1. 완료 기준 2 — 머지로 확인됐다

> `develop`·`master` 로의 push 에서는 파이프라인이 계속 돌아야 한다

`develop` 에 직접 push 할 방법이 없어서(브랜치 보호) **이 MR 의 머지 커밋이 곧 그 push**
였다. 머지 후 확인했다.

```
176822  success  push  a89c1bb  08:54:26      ← 머지 커밋
```

규칙 3 이 걸려 파이프라인이 1개 생겼고 통과했다. **세 완료 기준이 모두 실측으로 닫혔다.**

머지 방식도 확인했다 — `a89c1bb` 의 부모가 2개이고 커밋 3개가 보존됐다. Squash 가 해제된
merge commit 이다(`docs/git_convention.md` 4번).

### 4-2. 남은 위험

| 위험 | 내용 |
|---|---|
| **`$CI_OPEN_MERGE_REQUESTS` 갱신 지연** | MR 을 닫은 직후의 push 에서 이 변수가 아직 값을 갖고 있으면 파이프라인이 안 생길 수 있다. 그때는 다시 push 하거나 수동 실행하면 된다 |
| **MR 이 여러 개인 브랜치** | 한 브랜치가 두 MR 의 소스이면 MR 파이프라인이 그 수만큼 생긴다. 규칙 2 로는 못 막는다. 현재 그런 브랜치는 없다 |
| **`changes:` 의 기준이 바뀐다** | 이제 검사 주체가 MR 파이프라인이므로 `changes:` 는 타깃 브랜치 전체 대비로 평가된다. **범위가 넓어지는 쪽**이라 검사가 줄지는 않지만, "왜 이 MR 에서 백엔드 잡이 도는가" 의 답이 이전과 달라진다 |

### 4-3. 범위 밖 — 보고만 한다

`backend-verify` 의 `rules:` 가 `changes:` 하나뿐이라, **백엔드와 무관한 변경만 있는
MR**(예: `fe/` 만 바뀐 경우)에서는 잡이 하나도 없는 파이프라인이 만들어진다. GitLab 은
이때 파이프라인 생성을 거부한다.

**이 변경이 만든 문제도, 악화시킨 문제도 아니다** — 이전에도 같았다. 실제로 문제가 되면
별도 티켓으로 다룬다.

러너 증설과 `timeout` 조정도 하지 않았다. 중복이 사라지면 대기가 없어지므로, 지금
증상만 가리는 조정을 할 이유가 없다.
