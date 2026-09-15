# [S15P21A503-542] FE 전용 빌드 인자 변경이 BE CI·CD 까지 트리거하는 문제 수정 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-542](https://ssafy.atlassian.net/browse/S15P21A503-542) |
| **브랜치** | `fix/S15P21A503-542-narrow-be-change-detection` (`develop` `dc807fc` 기준) |
| **계획서** | [`S15P21A503-542-narrow-be-change-detection.md`](../../plan/infra/S15P21A503-542-narrow-be-change-detection.md) |
| **담당** | 이현우 · 보고자 임지영 |
| **레이블 · SP** | `INFRA` · 2 |

**한 줄 결과**: `has-changes.sh` 의 `be` 패턴에서 `infra/compose/` 를 통째로 보던 것을 **BE 가
실제로 읽는 세 파일로 좁혔다.** FE 전용 파일이 남의 파트 배포를 끌고 오지 않는다.

---

## §0. 무엇이 문제였나

**`-523` 에서 내가 만든 문제다.** FE 배포 빌드 인자를 담을 곳으로 `infra/compose/` 를 골랐는데,
그 디렉터리가 **BE 변경 감지 패턴에도 통째로** 들어 있었다.

```bash
# has-changes.sh:23  (수정 전)
be) pattern='^(be/|contracts/|packages/|…|infra/compose/|…)' ;;
#                                            ↑ 디렉터리 전체
```

FE 전용 파일을 **한 줄만 고쳐도** BE CI 가 돌고, `develop` push 면 **BE dev CD 까지** 예약됐다 —
마이그레이션 컨테이너가 실행되고 backend 컨테이너가 교체됐다.

### 0-1. 실제로 비용이 났다

`-523` MR 이 머지되던 날 BE dev CD 가 함께 돌았고 **헬스체크 실패로 빨간 불**이 났다. 원인은
BE 코드가 아니라 `/etc/pred-block/dev.env` 의 설정 오류였는데, **BE 파일이 하나도 안 바뀐 MR 이
BE 배포를 실패시킨 것**이라 원인을 그 MR 로 오인하기 딱 좋았다.

> 그 배포가 없었으면 2 주간 잘못돼 있던 설정을 계속 몰랐을 것이라는 점에서 결과적으로는
> 도움이 됐다. **그것이 이 동작을 정당화하지는 않는다** — 무관한 MR 이 다른 파트의 배포를
> 건드리는 것은 그 자체로 사고다.

### 0-2. 종료 코드 규칙

```bash
# has-changes.sh:31-34
while IFS= read -r path; do
  [[ "$path" =~ $pattern ]] && exit 0     # 변경 있음 → 해당 파트 실행
done <<< "$changed"
exit 1                                     # 변경 없음 → Verify stage skip
```

**0 = 실행, 1 = 스킵**이다. 아래 검증표의 숫자가 이 규칙을 따른다.

---

## §1. 코드 — 왜 이렇게 썼나

### 1-1. 빼는 대신 **쓰는 것을 열거**했다

```diff
- be) '…|infra/compose/|…'
+ be) '…|infra/compose/compose\.(yml|dev\.yml|prod\.yml)$|…'
```

**ERE 라 negative lookahead 를 쓸 수 없다.** `infra/compose/` 에서 `fe.build.args` 만 빼는
표현이 불가능하다. 그래서 반대로 **BE 가 읽는 것을 열거**했다.

근거는 배포 스크립트다.

```bash
# infra/deploy/deploy-compose.sh:50  (setup_app_target)
compose=(docker compose --env-file "$env_file" \
  -f "$root/compose/compose.yml" -f "$root/compose/compose.$1.yml")
```

`compose.yml` + `compose.dev.yml`/`compose.prod.yml` **셋뿐이다.**

### 1-2. 선례가 있었다

```bash
# :24
ai) pattern='^(ai/server/|infra/compose/compose\.ai\.yml$|…)' ;;
```

`ai` 패턴은 이미 같은 방식으로 좁혀져 있었다. 새 발명이 아니라 **한 파트만 빠져 있던 것을
맞춘 것**이다.

### 1-3. 🔴 열거의 대가를 주석에 남겼다

```bash
# 🔴 열거의 대가: BE 가 새 compose 파일을 쓰게 되면 여기에도 추가해야 한다. 빠뜨리면
#    그 파일만 바뀐 커밋에서 BE CI 가 실패가 아니라 스킵으로 조용히 안 돈다.
```

**조용히 안 도는 것이 이 방식의 유일한 위험**이다. 실패는 눈에 띄지만 스킵은 안 띈다.

### 1-4. `fe.build.args` 주석을 사실에 맞췄다

수정 전 주석은 FE 트리거만 적고 **BE 쪽을 빠뜨리고 있었다.** 이제 BE 가 왜 안 도는지까지
적어, 다음 사람이 `be` 패턴을 다시 넓히지 않게 했다.

> BE CI·CD 는 돌지 않는다. be 패턴은 `infra/compose/` 를 통째로 보지 않고, BE 배포가 실제로
> 읽는 `compose.yml` · `compose.dev.yml` · `compose.prod.yml` 만 열거하기 때문이다. FE 전용
> 파일이 남의 파트 배포를 끌고 오지 않게 하는 장치이니 be 패턴을 다시 넓히지 않는다.

---

## §2. 검증 결과 — 7 항목 전부 실측

`has-changes.sh` 는 `git diff --name-only <base>...HEAD` 로 판정하므로 **임시 커밋을 만들어
실제로 돌렸다.** 에이전트 보고를 믿지 않고 직접 재현했다.

| # | 상황 | 기대 | 실측 |
|---|---|---:|---:|
| 1 | `fe.build.args` 만 바꾼 커밋 → `be` | 1 (스킵) | **1** ✅ |
| 2 | 같은 커밋 → `fe` | 0 (실행) | **0** ✅ |
| 3 | `compose.yml` 만 → `be` | 0 | **0** ✅ |
| 4 | `compose.dev.yml` 만 → `be` | 0 | **0** ✅ |
| 5 | `compose.ai.yml` 만 → `be` | 1 | **1** ✅ |
| 6 | `be/` 파일을 바꾼 커밋 → `be` | 0 | **0** ✅ |
| 7 | `bash -n infra/jenkins/has-changes.sh` | 통과 | **통과** ✅ |

1 이 완료 기준 1, 3·4 가 완료 기준 2, `fe.build.args` 주석이 완료 기준 3 이다.

**5 번이 이 변경의 부수 효과를 보여준다** — `compose.ai.yml` 은 전에도 BE 를 돌렸는데 이제
안 돈다. BE 가 읽지 않는 파일이므로 옳은 방향이다.

### 2-1. 검증용 임시 커밋은 남기지 않았다

별도 임시 브랜치(`tmp-542-verify`)에서 돌리고 지웠다. 작업 브랜치에는 커밋이 없고
(`git log develop..HEAD` 비어 있음) 변경은 워킹트리에 그대로다.

### 2-2. 린트·타입체크

**대상이 아니다.** `fe`·`be` 소스를 건드리지 않았다 — 셸 스크립트 정규식 한 줄과 주석뿐이다.

---

## §3. 아직 안 끝난 것 · 남은 위험

### 3-1. 🔴 새 compose 파일을 빠뜨리면 조용히 안 돈다

§1-3 의 대가다. BE 가 `compose.*.yml` 을 하나 더 쓰게 되면 이 패턴에도 추가해야 하고,
빠뜨리면 **그 파일만 바뀐 커밋에서 BE CI 가 스킵된다.** 실패가 아니라 스킵이라 눈에 띄지
않는다.

주석으로 경고했지만 **기계적 장치는 없다.** `deploy-compose.sh` 가 쓰는 파일 목록과 이 패턴을
대조하는 검사를 만들 수 있지만, 이 티켓의 범위가 아니다.

### 3-2. `fe` 패턴은 그대로 넓다

```bash
fe) pattern='^(fe/|…|infra/compose/|…)' ;;
```

`compose.ai.yml` 을 고쳐도 FE CI 가 돈다. **같은 종류의 과잉**이지만 이 티켓의 완료 기준에
없어 손대지 않았다. FE 가 읽는 것은 `compose.yml`·`compose.dev.yml`·`compose.prod.yml` ·
`fe.build.args` 넷이므로 같은 방식으로 좁힐 수 있다 — **별도 티켓거리다.**

### 3-3. `packages/` 전체가 `be` 패턴에 있다

`packages/test-vectors` 는 contracts 전용인데도 BE 를 돌린다. 같은 계보의 과잉이고 범위
밖이다. 다만 `packages/shared` 는 BE 가 실제로 쓰므로 **단순히 좁힐 수는 없다** — 열거가
필요하다.

### 3-4. `infra` 패턴은 의도적으로 넓게 두었다

`verify-compose.sh` 가 모든 compose 조합을 검사하므로 `infra/compose/` 전체를 보는 것이 맞다.
건드리지 않았다.
