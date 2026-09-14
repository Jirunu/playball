# Host Nginx 설정 — 정본

이 디렉터리가 **EC2 호스트 Nginx 설정의 정본**이다. `/etc/nginx/sites-enabled/` 아래 파일은
이 디렉터리의 **사본**이다. 설정을 바꿀 일이 생기면 여기를 먼저 고치고 호스트에 반영한다.

| 저장소 파일 | 호스트 경로 | 상태 |
|---|---|---|
| [`pred-block-develop.conf`](./pred-block-develop.conf) | `/etc/nginx/sites-enabled/pred-block-develop` | 적용됨 (현행 그대로 이관 후 반영 완료) |
| [`pred-block-prod.conf`](./pred-block-prod.conf) | `/etc/nginx/sites-enabled/pred-block-prod` | 🔴 **호스트가 뒤처짐 — 프록시 헤더가 빠져 있다** |

🔴 **prod 는 아직 맞춰지지 않았다.** 호스트 파일은 `-535` 런북대로 만들어져 프록시 헤더가
없다. `-483` 이 백엔드에 IP 기준 레이트리밋을 넣으면 **모든 요청의 IP 가 프록시 주소 하나로
수렴해 전원이 429** 를 맞는다. `-483` 머지 전에 이 파일을 호스트에 반영해야 한다.

호스트 파일에는 확장자가 없다. 저장소에서 `.conf` 를 붙인 것은 편집기가 nginx 문법으로
인식하게 하려는 것뿐이다. 복사할 때 확장자를 뗀다.

`sites-enabled/default` (배포판 기본 파일)는 이 디렉터리가 관리하지 않는다.

## ⚠ 자동 적용은 없다

**저장소를 고쳐도 호스트에는 아무 일도 일어나지 않는다.** Jenkins 도, 배포 스크립트도 이
파일들을 호스트에 복사하지 않는다. 고쳤으면 아래 절차로 **사람이 직접** 반영해야 한다.
저장소만 고치고 "끝냈다" 고 믿는 것이 이 디렉터리에서 나올 수 있는 가장 흔한 사고다.

## 🔴 먼저 — EC2 의 저장소 체크아웃을 건드리지 않는다

EC2 의 체크아웃은 `/srv/pred-block/develop` **하나뿐이고 그것이 배포용**이다. 거기서 브랜치를
바꾸거나 인덱스를 더럽히면 그 디렉터리를 읽는 수동 배포(`run-config-cd.sh` 등)가 엉뚱한
코드를 본다.

**이 디렉터리의 파일이 아직 `develop` 에 없다면**(머지 전) `git archive` 로 꺼내 쓴다.
인덱스도 워킹트리도 건드리지 않는다.

```bash
cd /srv/pred-block/develop
git fetch -q origin <브랜치>
TMP=$(mktemp -d)
git archive FETCH_HEAD infra/nginx | tar -x -C "$TMP"
cd "$TMP"          # 이 아래에서 아래 절차를 그대로 쓴다
```

끝나면 `rm -rf "$TMP"` 로 지운다. 배포용 체크아웃에는 아무 흔적도 남지 않는다.

> ⚠️ **`git checkout <ref> -- infra/nginx/` 를 쓰지 않는다.** 그 명령은 파일을 **인덱스에도
> 올려서** `A` 로 staged 된 채 남는다. `git checkout --` 는 인덱스에서 되돌릴 뿐이고
> `git clean` 은 추적되지 않은 것만 지우므로 **둘 다 이것을 치우지 못한다.** 이미 그렇게
> 됐다면 `git rm -r --cached infra/nginx/ && rm -rf infra/nginx/` 로 치운다.
> (S15P21A503-569 검증 중 실제로 겪었다.)

머지된 뒤에는 `develop` 에 파일이 있으므로 `cd /srv/pred-block/develop` 만 하고 바로 아래
절차로 간다.

## 적용 절차

위에서 정한 디렉터리 기준으로 실행한다.

```bash
# 1. 복사 (호스트 파일명에는 .conf 를 붙이지 않는다)
sudo cp infra/nginx/pred-block-develop.conf /etc/nginx/sites-enabled/pred-block-develop

# 2. 문법 검사 — 통과할 때만 3번으로 간다
sudo nginx -t

# 3. 무중단 반영
sudo systemctl reload nginx
```

- **`restart` 를 쓰지 않는다.** `reload` 는 마스터를 유지한 채 워커만 새로 띄워 기존 연결이
  끊기지 않는다. `restart` 는 같은 nginx 를 쓰는 다른 환경(dev 8001 / prod 8000)까지 함께
  끊는다.
- **파일 전체를 그대로 복사한다.** 파일 상단의 한국어 주석 헤더도 함께 간다. nginx 는 `#`
  줄을 무시하므로 동작에 영향이 없고, 호스트 파일만 본 사람도 정본이 어디인지 알게 된다.
  드리프트 검사도 바이트 단위 비교라 헤더를 빼면 매번 차이로 잡힌다.
- **`sites-enabled` 에 백업본을 두지 않는다.** Debian 계열의 include 는 보통
  `sites-enabled/*` 로 **확장자를 가리지 않아** `*.bak` 도 함께 읽힌다. 되돌릴 것은 git 에 있다.

## 드리프트 확인

저장소 사본과 호스트 파일이 갈라졌는지 본다.

```bash
bash infra/nginx/check-drift.sh
```

| 출력 | 뜻 | 종료 코드 |
|---|---|---|
| `OK` | 같다 | 0 |
| `DRIFT` | 다르다 — 어느 쪽이 맞는지는 사람이 판단한다 | 1 |
| `NOT APPLIED` | 호스트에 파일이 없다. 아직 적용되지 않았다는 뜻이지 드리프트가 아니다 | 2 |

**이 스크립트는 CI 에서 돌지 않는다.** Jenkins 컨테이너는 `/etc/nginx` 를 마운트하지 않기
때문이다(`infra/compose/compose.infra.yml` 이 붙이는 것은 `jenkins-home` ·
`/var/run/docker.sock` · `/etc/pred-block` 셋뿐). 마운트를 추가하면 Jenkins 에 호스트 nginx
설정 전체의 읽기 권한이 생기고 Jenkins 재기동이 따라오므로, 필요해질 때 따로 판단한다.

호스트 파일 권한 때문에 읽지 못하면 `sudo bash infra/nginx/check-drift.sh` 로 다시 돌린다.

## prod 사이트를 만들 때

`pred-block-prod.conf` 는 아직 호스트에 없다. 처음 세울 때 아래 셋을 반드시 지킨다.

1. **프록시 헤더 넷은 필수다.** `X-Forwarded-For` 없이 세우면
   [`-483`](https://ssafy.atlassian.net/browse/S15P21A503-483) 이 넣은
   `app.set('trust proxy', 1)` 과 IP 기준 로그인 10회/분 상한이 만나
   **모든 요청의 IP 가 프록시 주소 하나로 수렴해 전원이 429** 를 맞는다. 막으려던 것보다
   나쁜 장애다. 자세한 근거는 파일 상단 주석에 있다.
2. **`proxy_pass` 끝에 슬래시를 붙이지 않는다.** 붙이면 매칭된 `location` 접두사(`/api/v1/`)가
   잘려 나가 **전부 404** 가 된다.
3. **포트는 8000 이다.** 세우기 전에 `sudo ss -lntp | grep -E ':8000[[:space:]]'` 로 그 포트가
   비어 있는지 본다. 다른 프로세스가 잡고 있으면 nginx 는 뜨지 않는다
   (과거 AI 컨테이너가 `127.0.0.1:8000` 을 잡고 있어 막혔던 적이 있다 — 자세한 경위는
   [`../CI-CD.md`](../CI-CD.md) 의 포트 표를 본다).

또한 `listen`+`server_name` 이 같은 블록을 하나 더 넣으면 nginx 는 오류가 아니라
`conflicting server name` **경고만** 내고 먼저 읽은 블록만 쓴다 — 파일은 늘었는데 동작은
그대로인, 가장 알아채기 어려운 실패다. `nginx -t` 출력을 끝까지 읽는다.

되돌리기는 파일을 지우고 다시 `sudo nginx -t` → `sudo systemctl reload nginx` 다.

## TLS 가 없는 이유

**이 디렉터리의 설정은 전부 평문 HTTP 다. 빠뜨린 것이 아니라 시도했고 사용 불가로
판명됐다.** 근거는 [`-535` 런북](../../docs/result/infra/S15P21A503-535-prod-nginx-runbook.md)
에 있다.

- **Let's Encrypt HTTP-01** — 검증 트래픽이 **80 포트로만** 오는데 공개 포트가 8000 이다.
- **DNS-01** — `p.ssafy.io` 존에 대한 권한이 없다.

443 리스너가 어디에도 없고 dev·prod 모두 평문이다. **평문이면 로그인 비밀번호와 JWT 가
그대로 오간다.** 이 제약을 어떻게 다룰지는 인프라 담당 혼자 정할 일이 아니므로 팀 판단이
필요하다.
