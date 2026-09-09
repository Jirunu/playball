# S15P21A503-421 — 미사용 CD 스크립트 run-cd.sh 제거 (결과)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-421](https://ssafy.atlassian.net/browse/S15P21A503-421) |
| 브랜치 | `chore/S15P21A503-421-remove-unused-run-cd` |
| 계획서 | [S15P21A503-421-remove-unused-run-cd.md](../../plan/infra/S15P21A503-421-remove-unused-run-cd.md) |
| 결과 요약 | 호출처가 없던 `infra/jenkins/run-cd.sh`를 삭제했다. 코드 변경은 파일 삭제 하나뿐이다. |

## 0. 이 파일이 왜 남아 있었나

`run-cd.sh`와 `run-local-cd.sh`는 **같은 커밋**(`952ea03`, S15P21A503-246)에서 함께
만들어졌다. 나중에 중복으로 추가된 것이 아니고, 처음부터 배포 대상이 달랐다.

| | 사용처 | 배포 대상 | 이미지 전달 | compose 파일 전달 |
|---|---|---|---|---|
| `run-local-cd.sh` | FE·BE CD | Jenkins와 같은 Docker 데몬 (EC2) | 로컬 태그 | workspace 그대로 |
| `run-cd.sh` | **AI CD** | 원격 GPU 서버 | Registry push/pull | tar + SSH |

AI를 GPU 서버에 배포할 계획이었으므로 원격 경로가 필요했다. 합리적인 분리였다.

`3aeba40`(S15P21A503-387 `fix: AI CD EC2 로컬 배포 전환`)이 AI CD를 EC2 로컬 배포로 바꾸면서
Registry credential과 `sshagent` 블록을 지우고 호출 대상을 `run-local-cd.sh`로 교체했다.

```diff
-        usernamePassword(credentialsId: 'gitlab-registry', ...),
-        string(credentialsId: 'pred-block-gpu-host', variable: 'DEPLOY_HOST'),
-        sshagent(credentials: ['pred-block-gpu-ssh']) { sh 'bash infra/jenkins/run-cd.sh' }
+    stage('Build and Local Deploy') { steps { sh 'bash infra/jenkins/run-local-cd.sh' } }
```

그 시점부터 유일한 사용자가 사라졌고 파일만 남았다.

## 1. 구조

삭제 후 CD 스크립트 사용 관계는 이렇게 정리된다.

```text
run-local-cd.sh   → Jenkinsfile.fe.cd · be.cd · ai.cd      이미지 빌드 + 교체 배포
run-config-cd.sh  → Jenkinsfile.infra.cd                    설정만 반영 (S15P21A503-414)
```

활성 스크립트 둘, 각각 명확한 사용처가 있다.

## 2. 코드

`infra/jenkins/run-cd.sh` 삭제. **그 외 변경은 없다.**

- Jenkinsfile을 수정하지 않았다. 어느 것도 이 파일을 참조하지 않았다.
- `run-ci.sh`를 수정하지 않았다. shellcheck 대상이 `infra/jenkins/*.sh` glob이므로 파일이
  사라지면 자동으로 제외된다.
- `infra/CI-CD.md`를 수정하지 않았다. `:368`("FE/BE CD는 Registry나 EC2 SSH를 사용하지
  않는다")과 `:521`("Registry·SSH credential은 필요하지 않다")이 이미 실제와 일치한다.

복원이 필요하면 히스토리에서 가져올 수 있다.

```bash
git show 952ea03:infra/jenkins/run-cd.sh
```

## 3. 검증 결과

| 검증 | 결과 |
|---|---|
| 코드에 `run-cd.sh` 참조 잔존 | 없음 |
| 활성 CD Jenkinsfile 4개의 참조 | `fe.cd`·`be.cd`·`ai.cd` → `run-local-cd.sh`, `infra.cd` → `run-config-cd.sh`. 변화 없음 |
| `bash infra/jenkins/run-ci.sh infra` | 통과 exit 0 |
| shellcheck 대상 목록 | 6개 → **5개**. `run-cd.sh`가 빠지고 나머지는 그대로 검사됨 |
| `pnpm lint` | 통과 exit 0 |
| `pnpm typecheck` | 통과 exit 0 — contracts·shared·be·fe |

TS/JS 변경이 없어 lint·typecheck는 실질 검증 대상이 아니지만, MR 직전 규칙에 따라 각 1회
실행해 결과를 남겼다.

## 4. 아직 안 끝난 것 / 남은 위험

- **완료 기준의 "참조하는 문서가 남아 있지 않다"를 문자 그대로 충족하지 못했다.**
  S15P21A503-412·413·414의 계획서와 결과 문서에 "`run-cd.sh`는 미사용 스크립트다",
  "이 티켓에서 손대지 않는다" 같은 서술이 남아 있다. **의도적으로 남겼다.** 그 문서들은 각
  티켓 시점의 판단과 상태를 기록한 것이고, 지금 상태에 맞춰 고치면 당시 기록이 사라진다.
  코드 참조는 하나도 없다.
- **Registry 기반 원격 배포 수단이 저장소에서 사라졌다.** 나중에 GPU 서버 배포가 다시
  필요해지면 히스토리에서 참고하거나 새로 작성해야 한다. 현재 그런 계획은 없다.
- Jenkins Job 설정에 남아 있을 수 있는 Registry·GPU credential은 이 티켓의 범위가 아니다.
  `gitlab-registry`·`pred-block-gpu-host`·`pred-block-gpu-ssh` credential이 Jenkins에 등록된
  채라면 정리 대상이지만, 다른 용도로 쓰이는지 확인이 필요하다.
