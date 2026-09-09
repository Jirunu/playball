# S15P21A503-421 — 미사용 CD 스크립트 run-cd.sh 제거 (계획서)

| 항목 | 내용 |
|---|---|
| 티켓 | [S15P21A503-421](https://ssafy.atlassian.net/browse/S15P21A503-421) |
| 제목 | 미사용 CD 스크립트 run-cd.sh 제거 |
| 브랜치 | `chore/S15P21A503-421-remove-unused-run-cd` |
| 담당 | 이현우 |
| 상위 에픽 | [S15P21A503-2 — [DEV] 개발 관련 기본 세팅 준비](https://ssafy.atlassian.net/browse/S15P21A503-2) |
| 완료 기준 | `run-cd.sh`가 삭제되고, 이를 참조하는 코드·문서가 남아 있지 않으며, infra CI가 통과한다. |

## 왜 이 작업이 필요한가

`infra/jenkins/run-cd.sh`는 Registry에 이미지를 push하고 원격 GPU 서버로 SSH·tar 배포하는
스크립트다. `run-local-cd.sh`와 **같은 커밋**(`952ea03`, S15P21A503-246)에서 함께 만들어졌고,
당시 용도가 갈려 있었다.

| | 사용처 | 배포 대상 |
|---|---|---|
| `run-local-cd.sh` | FE·BE CD | Jenkins와 같은 Docker 데몬 (EC2) |
| `run-cd.sh` | **AI CD** | 원격 GPU 서버 (Registry + SSH) |

`3aeba40`(S15P21A503-387 `fix: AI CD EC2 로컬 배포 전환`)이 AI CD를 로컬 배포로 바꾸면서
`sshagent`·Registry credential 블록과 함께 `run-cd.sh` 호출을 제거했다. **그 시점부터 유일한
사용자가 사라졌고 파일만 남았다.**

죽은 코드로 남겨두는 비용이 실제로 발생했다. 이 스크립트의 tar·SSH 코드를 읽고 "compose
파일이 이 경로로 서버에 전달된다"고 판단해, 존재하지 않는 `/srv/pred-block/deploy`를 확인
대상으로 안내한 오진이 있었다. 문서와 코드를 함께 읽고도 틀린 결론에 도달했다.

## 현재 상태

- `run-cd.sh`를 호출하는 곳이 없다. 저장소 전체 검색 결과 참조는 **계획서·결과 문서에서
  "미사용"이라고 언급한 것뿐**이다.
- 현재 CD 스크립트 사용 관계는 이렇다.

```text
run-local-cd.sh   → Jenkinsfile.fe.cd · be.cd · ai.cd      (활성)
run-config-cd.sh  → Jenkinsfile.infra.cd                    (활성, S15P21A503-414)
run-cd.sh         → 없음                                     (죽은 코드)
```

- 문서는 이미 실제와 일치한다. `infra/CI-CD.md:368`은 "FE/BE CD는 Registry나 EC2 SSH를
  사용하지 않는다", `:521`은 "Registry·SSH credential은 필요하지 않다"고 적고 있다.
  **고칠 문서 서술이 없다.**
- `run-ci.sh:40`의 shellcheck 대상은 `infra/jenkins/*.sh` glob이다. 파일이 사라지면 자동으로
  제외되므로 CI 수정이 필요하지 않다.

## 무엇을 할 것인가

### 1. `infra/jenkins/run-cd.sh` 삭제

파일 하나를 지운다. 그 외 변경은 없다.

복원이 필요해지면 히스토리에서 가져올 수 있다.

```bash
git show 952ea03:infra/jenkins/run-cd.sh
```

## 검증

1. `grep`으로 저장소에 `run-cd.sh` 참조가 남았는지 확인한다 → 문서 언급 외에 없어야 한다.
2. `bash infra/jenkins/run-ci.sh infra` → exit 0. shellcheck 대상 목록에서 `run-cd.sh`가
   빠지고 나머지 5개가 검사되는지 확인한다.
3. 활성 CD Jenkinsfile 4개가 참조하는 스크립트가 그대로인지 확인한다.
4. MR 직전 루트 `pnpm lint`·`pnpm typecheck`를 각각 한 번 실행한다.

## 하지 않을 것

- `run-local-cd.sh`·`run-config-cd.sh`·`deploy-compose.sh`를 수정하지 않는다.
- Jenkinsfile을 수정하지 않는다.
- `infra/CI-CD.md`의 Registry·SSH 서술을 고치지 않는다. 이미 실제와 일치한다.
- Registry 기반 배포를 다시 도입하지 않는다. 필요해지면 별도 티켓이다.
- 다른 미사용 파일을 찾아 함께 지우지 않는다. 이 티켓은 `run-cd.sh` 하나만 다룬다.

## 열린 질문

없다. 삭제 여부는 사용자가 확인했고, 조사 결과 참조도 문서 서술도 손댈 것이 없어 범위가
파일 하나로 확정됐다.
