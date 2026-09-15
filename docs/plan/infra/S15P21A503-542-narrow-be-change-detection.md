# [S15P21A503-542] FE 전용 빌드 인자 변경이 BE CI·CD 까지 트리거하는 문제 수정 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-542](https://ssafy.atlassian.net/browse/S15P21A503-542) |
| **브랜치** | `fix/S15P21A503-542-narrow-be-change-detection` (`develop` `dc807fc` 기준) |
| **담당** | 이현우 · 보고자 임지영 |
| **레이블 · SP** | `INFRA` · 2 |

**완료 기준** (티켓 원문)

1. `infra/compose/fe.build.args` 만 바뀐 커밋에서 `has-changes.sh be` 가 **1** 을 반환한다
2. BE 가 쓰는 compose 파일이 바뀐 커밋에서는 여전히 **0** 을 반환한다
3. `fe.build.args` 주석이 어느 CI 와 CD 가 도는지 실제와 일치한다

---

## 1. 왜 이 작업이 필요한가

**제가 `-523` 에서 만든 문제입니다.** FE 배포 빌드 인자를 담을 곳으로 `infra/compose/` 를
골랐는데, 그 디렉터리가 **BE 변경 감지 패턴에도 통째로** 들어 있습니다.

```bash
# infra/jenkins/has-changes.sh:23
be) pattern='^(be/|contracts/|packages/|…|infra/compose/|…)' ;;
#                                            ↑ 디렉터리 전체
```

그래서 FE 전용 파일을 **한 줄만 고쳐도** BE CI 가 돌고, `develop` push 면 **BE dev CD 까지**
예약됩니다 — 마이그레이션 컨테이너가 실행되고 backend 컨테이너가 교체됩니다.

### 1-1. 실제로 비용이 발생했다

`-523` MR 이 머지되던 날 BE dev CD 가 함께 돌았고 **헬스체크 실패로 빨간 불**이 났습니다.
원인은 BE 코드가 아니라 `/etc/pred-block/dev.env` 의 설정 오류였는데, **BE 파일이 하나도 안
바뀐 MR 이 BE 배포를 실패시킨 것**이라 원인을 그 MR 로 오인하기 딱 좋았습니다.

> 그 배포가 없었으면 2 주간 잘못돼 있던 설정을 계속 몰랐을 것이라는 점에서 결과적으로는
> 도움이 됐지만, **그것이 이 동작을 정당화하지 않습니다.** 무관한 MR 이 다른 파트의 배포를
> 건드리는 것은 그 자체로 사고입니다.

### 1-2. 종료 코드 규칙

```bash
# has-changes.sh:31-34
while IFS= read -r path; do
  [[ "$path" =~ $pattern ]] && exit 0     # 변경 있음 → 해당 파트 실행
done <<< "$changed"
exit 1                                     # 변경 없음 → Verify stage skip
```

**0 = 실행, 1 = 스킵**입니다. 완료 기준의 숫자가 이 규칙을 따릅니다.

---

## 2. 현재 상태

### 2-1. BE 가 실제로 쓰는 compose 파일은 셋뿐이다

```bash
# infra/deploy/deploy-compose.sh:50  (setup_app_target)
compose=(docker compose --env-file "$env_file" \
  -f "$root/compose/compose.yml" -f "$root/compose/compose.$1.yml")
```

| 파일 | BE 가 쓰나 |
|---|---|
| `compose.yml` | ✅ `backend` 서비스 정의 |
| `compose.dev.yml` · `compose.prod.yml` | ✅ backend 포트 |
| `compose.ai.yml` · `compose.ai-data.yml` · `compose.scraper.yml` | ❌ AI 스택 |
| `compose.infra.yml` | ❌ Jenkins |
| `fe.build.args` | ❌ **FE 전용** |
| `*.env.example` · `init-ai-pgvector.sql` | ❌ |

### 2-2. `ai` 패턴은 이미 좁혀져 있다

```bash
# :24
ai) pattern='^(ai/server/|infra/compose/compose\.ai\.yml$|…)' ;;
```

**선례가 있습니다.** 같은 방식으로 `be` 를 좁히면 됩니다.

---

## 3. 무엇을 할 것인가

### 3-1. `has-changes.sh` 의 `be` 패턴을 좁힌다

```diff
- be) pattern='^(be/|contracts/|packages/|…|infra/compose/|…)' ;;
+ be) pattern='^(be/|contracts/|packages/|…|infra/compose/compose\.(yml|dev\.yml|prod\.yml)$|…)' ;;
```

**ERE 라 negative lookahead 를 쓸 수 없습니다.** `infra/compose/` 에서 `fe.build.args` 만
빼는 표현이 불가능하므로 **쓰는 것을 열거**합니다. 티켓 설명이 지적한 그대로입니다.

> 열거의 대가: BE 가 새 compose 파일을 쓰게 되면 여기도 추가해야 합니다. 빠뜨리면 **CI 가
> 조용히 안 돕니다.** 그 위험을 주석에 적습니다.

### 3-2. `fe.build.args` 주석을 사실에 맞춘다

지금 17 행이 FE 트리거만 적고 **BE 쪽을 빠뜨리고 있습니다.**

```
⚠️ 이 파일이 바뀌면 FE CI 와 dev CD 가 자동으로 돈다 …
```

수정 후에는 그것이 참이 되지만, **왜 BE 는 안 도는지**까지 적어야 다음 사람이 `be` 패턴을
다시 넓히지 않습니다.

### 3-3. `fe` 패턴은 건드리지 않는다

`fe` 패턴에도 `infra/compose/` 가 통째로 있어 **`compose.ai.yml` 변경이 FE CI 를 돌립니다.**
같은 종류의 과잉이지만 **이 티켓의 범위가 아닙니다**(완료 기준에 없음). §5 에 적어 둡니다.

---

## 4. 검증

`has-changes.sh` 는 `git diff --name-only <base>...HEAD` 로 판정하므로, **임시 커밋을 만들어
실제로 돌려볼 수 있습니다.**

| # | 상황 | 기대 | 완료 기준 |
|---|---|---|---|
| 1 | `fe.build.args` 만 바꾼 커밋 → `has-changes.sh be` | **1** (스킵) | 1 |
| 2 | 같은 커밋 → `has-changes.sh fe` | **0** (실행) | — |
| 3 | `compose.yml` 만 바꾼 커밋 → `be` | **0** | 2 |
| 4 | `compose.dev.yml` 만 바꾼 커밋 → `be` | **0** | 2 |
| 5 | `compose.ai.yml` 만 바꾼 커밋 → `be` | **1** | — |
| 6 | `be/` 파일을 바꾼 커밋 → `be` | **0** | 회귀 |
| 7 | `bash -n infra/jenkins/has-changes.sh` | 통과 | — |

검증용 임시 커밋은 **작업 브랜치에 남기지 않습니다.** 별도 임시 브랜치에서 돌리고 지웁니다.

린트·타입체크는 대상이 아닙니다 — 셸 스크립트와 주석만 바뀝니다.

---

## 5. 하지 않을 것

- **`fe` 패턴을 좁히지 않는다** (§3-3). 같은 과잉이지만 완료 기준 밖이다
- **`infra` 패턴을 건드리지 않는다.** `verify-compose.sh` 가 모든 compose 조합을 검사하므로
  그쪽은 넓은 것이 맞다
- **Jenkinsfile 을 건드리지 않는다**
- **`fe.build.args` 의 값을 바꾸지 않는다.** 주석만 고친다

---

## 6. 열린 질문

1. **`contracts/` 가 `be` 패턴에 있는 것은 의도인가?** BE 는 컨트랙트 ABI 를 쓰므로 맞아
   보이지만, 확인만 하고 **건드리지 않겠습니다.**
2. **`packages/` 전체가 `be` 패턴에 있다.** `packages/test-vectors` 는 contracts 전용인데도
   BE 를 돌립니다. 같은 계보의 과잉이지만 범위 밖이라 **§5 로 넘깁니다.**

---

> ⛔ 여기서 멈춥니다. 확인해 주시면 구현을 시작하겠습니다.
