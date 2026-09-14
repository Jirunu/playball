# S15P21A503-508 — 배포 번들이 로드 중 죽는 문제 (계획서)

| | |
|---|---|
| 티켓 | [S15P21A503-508](https://ssafy.atlassian.net/browse/S15P21A503-508) |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| 브랜치 | `fix/S15P21A503-508-deploy-adapter-arg` |
| 담당 | 임지영 · High · SP 1 |
| 완료 기준 | 배포 이미지와 같은 조건으로 번들을 빌드했을 때 화면이 뜨고 콘솔에 오류가 없다. `fe/.env.example` 의 `VITE_` 키 목록과 `fe/Dockerfile` 의 ARG 목록이 서로 같다 |

> ⚠️ **절차를 뒤집어 썼다.** 이 계획서는 구현·검증 뒤에 쓴다. `-434` 를 실서버로 검증하다
> 원인을 찾고 그 자리에서 한 줄을 고쳐 이미지까지 빌드해 확인했기 때문이다. 두 줄짜리
> 변경이라 손실은 없지만 순서가 규칙과 다르므로 남긴다.

---

## 1. 왜 이 작업이 필요한가

프론트의 어댑터 분기는 **알 수 없는 env 값을 만나면 던진다.** 오타가 조용히 목업으로 떨어져
"백엔드를 붙였는데 가짜 데이터가 나오는" 상황을 한나절 헤매지 않으려고 일부러 그렇게 뒀다.

문제는 그 판정이 **모듈 로드 시점**에 일어나고, 그 모듈을 `routes.tsx` 가 import 한다는 것이다.
값이 없으면 라우트 전체가 죽어 **화면이 백지가 된다.** 런타임 환경변수로는 고칠 수 없다 —
Vite 가 빌드 시점에 인라인한다.

`fe/.env.example` 에는 응모 어댑터 키가 추가됐는데 `fe/Dockerfile` 의 ARG 목록에는 들어가지
않았다. 그래서 **배포 번들만 그 상태다.**

## 2. 현재 상태

`fe/Dockerfile` 주석이 이미 이 위험을 경고하고 있었다.

> *"Keep this list in sync with `fe/.env.example`. … a missing ARG here does not degrade
> gracefully: the variable is inlined as `undefined` and the deployed bundle fails while loading,
> leaving a blank page."*

경고는 있었고 **목록 동기화만 빠졌다.**

## 3. 무엇을 할 것인가

| 파일 | 변경 |
|---|---|
| `fe/Dockerfile` | `ARG VITE_RAFFLE_EVENTS_ADAPTER=http` 한 줄, `ENV` 전달 한 줄 |

기본값을 `http` 로 두는 것은 다른 어댑터와 같다 — 배포본은 실서버에 붙는 것이 정상이다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 1. 목록이 어긋나지 않는다 | `.env.example` 의 `VITE_` 키와 Dockerfile ARG 를 `comm` 으로 대조해 차집합이 비는지 |
| 2. 배포와 같은 조건으로 빌드된다 | `docker build -f fe/Dockerfile --target runtime` — **build-arg 를 넘기지 않는다** (CD 와 같게) |
| 3. 화면이 뜬다 | 컨테이너를 8080 에 띄워 헤더·본문이 그려지고 콘솔 오류가 0건인지 |

## 5. 하지 않을 것

* **`VITE_CHAIN_ID` 기본값을 바꾸지 않는다.** 지금 `31337` 인데 배포 백엔드가 Amoy(80002)면
  지갑 검사가 막는다. 그러나 **어디에 맞출지는 배포 환경이 확정된 뒤 정할 일**이고, 잘못
  고정하면 반대 방향으로 틀린다
* **`infra/jenkins/run-local-cd.sh` 를 건드리지 않는다.** 그 스크립트가 `--build-arg` 를
  하나도 넘기지 않는 것이 더 큰 문제이지만 인프라 파일이다
* `fe/nginx.conf` 에 `/api` 프록시를 넣지 않는다 — 호스트 Nginx 가 이미 `/api/v1/` 를
  백엔드로 넘긴다(`infra/CI-CD.md`). 넣으면 이중 프록시다

## 6. 열린 질문

1. **`VITE_CHAIN_ID` 를 언제 어떻게 정할까.** 배포 환경이 Amoy 로 고정이면 기본값을 80002 로
   바꾸는 것이 맞고, 환경마다 다르면 build-arg 로 넘겨야 한다 — 후자는 인프라 몫이다
2. **누적 방지 장치를 둘까.** 지금은 사람이 두 목록을 맞춰야 하고 어긋나도 빌드가 통과한다.
   CI 에서 `.env.example` 과 Dockerfile ARG 를 대조하는 검사를 넣으면 다음에 또 빠지는 것을
   막을 수 있다 — 이 티켓 범위로 넣을지 별도로 뺄지 판단이 필요하다
