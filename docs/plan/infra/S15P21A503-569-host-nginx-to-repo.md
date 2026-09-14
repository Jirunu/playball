# [S15P21A503-569] Host Nginx 설정을 저장소로 이관 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-569](https://ssafy.atlassian.net/browse/S15P21A503-569) |
| **브랜치** | `chore/S15P21A503-569-host-nginx-to-repo` (`develop` `10075f2` 기준) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |

**완료 기준** (티켓 원문)

1. 현행 설정이 `infra/nginx/` 에 커밋되어 있다
2. 적용 절차가 문서에 있다 (`nginx -t` → reload)
3. 저장소 사본과 호스트 파일의 차이를 확인하는 스크립트가 있다
4. 민감값이 섞이지 않았음을 확인했다
5. `infra/CI-CD.md` 의 호스트 포트 표에 AI(8020)를 반영하고 prod 8000 이 비었음을 적는다

---

## 1. 왜 이 작업이 필요한가

Host Nginx 설정이 **EC2 호스트에만** 있습니다. 저장소가 볼 수 없으니 리뷰도 롤백도 안 되고,
무엇이 들어 있는지 확인하려면 매번 사람에게 물어야 합니다.

### 1-1. 같은 이유로 세 번 막혔다

| 시점 | 무엇 |
|---|---|
| `-266` | `proxy_pass` 끝 슬래시 여부를 코드로 확인 못 해 사람에게 물어봄 |
| `-483` | `X-Forwarded-For` 존재 여부를 확인 못 해 **배포 전 확인 요청** |
| **오늘** | `/etc/pred-block/dev.env` 가 2 주간 틀린 채였는데 **배포가 안 돌아서 아무도 몰랐다** |

셋 다 *"저장소가 볼 수 없는 설정은 배포 순간까지 틀린 줄 모른다"* 는 같은 계보입니다.
`.env` 는 비밀값이라 커밋할 수 없지만 **nginx 설정은 커밋할 수 있습니다.**

### 1-2. 이번 `-483` 확인에서 실제로 든 비용

`X-Forwarded-For` 한 줄이 있는지 없는지를 확인하는 데 왕복이 두 번 필요했습니다. 게다가
첫 확인이 **빈 출력을 냈고**(`2>/dev/null` 이 "경로 없음" 오류를 삼켰습니다), 그걸 믿었으면
**이미 있는 헤더를 중복으로 넣을 뻔했습니다.** 저장소에 있었으면 `grep` 한 번이었습니다.

---

## 2. 현재 상태

### 2-1. 대상 파일 — 26 줄, 비밀값 없음

`/etc/nginx/sites-enabled/pred-block-develop` 하나입니다.

```nginx
server {
    listen 8001;
    listen [::]:8001;
    server_name j15a503.p.ssafy.io;

    location /api/v1/ { proxy_pass http://127.0.0.1:13001; … }
    location /        { proxy_pass http://127.0.0.1:14001; … }
}
```

두 `location` 이 같은 헤더 넷을 붙입니다 — `Host` · `X-Real-IP` · `X-Forwarded-For` ·
`X-Forwarded-Proto`, 그리고 `proxy_http_version 1.1`.

**들어 있는 값은 공개 도메인과 loopback 포트뿐입니다.** 인증서 경로도, 자격증명도, basic-auth
해시도 없습니다 (완료 기준 4).

### 2-2. 지금 확인된 것 두 가지

- ✅ **`X-Forwarded-For $proxy_add_x_forwarded_for`** 가 두 블록 모두에 있습니다 — `-483` 의
  요청이 **이미 충족**되어 있습니다
- ✅ **`proxy_pass` 에 끝 슬래시가 없습니다** — `-266` 이 물었던 지점이고, 붙였으면
  `location` 접두사가 잘려 나가 `/api/v1/…` 이 전부 404 가 됩니다

### 2-3. prod 는 호스트에 아직 없다 — 정본이 런북이다

계획 시점에는 `sites-enabled` 에 `pred-block-develop` 과 배포판 `default` 뿐이었습니다.

> **📌 착수 후 바뀜** — 검증 중(2026-09-14 14:13) prod 사이트가 호스트에 만들어졌습니다.
> `-535` 런북대로 만들어져 **프록시 헤더가 없고**, 드리프트 스크립트가 그것을 `DRIFT` 로
> 잡았습니다. 아래 §2-4 가 예측한 그대로입니다.

대신 [`-535`](https://ssafy.atlassian.net/browse/S15P21A503-535) 런북이 설정을 확정해
두었습니다(`docs/result/infra/S15P21A503-535-prod-nginx-runbook.md:156`). 그것이 prod 의
현재 정본입니다.

```nginx
server {
    listen 8000;
    server_name j15a503.p.ssafy.io;
    access_log /var/log/nginx/pred-block-prod.access.log;
    error_log  /var/log/nginx/pred-block-prod.error.log;

    location /api/v1/ { proxy_pass http://127.0.0.1:13000; }
    location /        { proxy_pass http://127.0.0.1:14000; }
}
```

### 2-4. 🔴 그 런북이 `-483` 때문에 낡았다

`-535` 는 프록시 헤더를 **하나도 넣지 않았고, 근거가 명확했습니다.**

> 백엔드가 클라이언트 주소를 필요로 하는지 먼저 확인했다. `be/src` 전체에 `req.ip` ·
> `x-forwarded-*` · `trust proxy` · IP 기반 rate limit 이 **한 건도 없다.**

그리고 단서를 남겼습니다.

> 나중에 백엔드가 클라이언트 IP 를 쓰게 되면 `X-Forwarded-For` 와 Express 의 `trust proxy` 를
> **함께** 넣는다. 한쪽만 넣으면 조용히 프록시의 주소가 기록된다.

**그 "나중에" 가 왔습니다.** [`-483`](https://ssafy.atlassian.net/browse/S15P21A503-483) 이
`bootstrap.ts:39` 에 `app.set('trust proxy', 1)` 을 넣고 로그인에 IP 기준 10회/분 상한을
겁니다. 헤더 없이 prod 를 세우면 **모든 요청의 IP 가 프록시 주소 하나로 수렴해 전원이
429** 를 맞습니다 — 막으려던 것보다 나쁜 장애입니다.

### 2-5. TLS 는 사용할 수 없다 — 근거는 `-535` 에 있다

> Let's Encrypt HTTP-01 은 검증 트래픽이 **80 포트로만** 오는데 공개 포트가 8000 이고,
> DNS-01 은 `p.ssafy.io` 존 권한이 없다.

443 리스너가 어디에도 없고 dev·prod 모두 평문 HTTP 입니다. **이 티켓에서 바꿀 수 없는
제약**이며, 저장소에 평문 설정이 들어오는 이유를 README 에 남깁니다.

### 2-4. 🔴 Jenkins 는 `/etc/nginx` 를 볼 수 없다

확인 스크립트 설계가 여기서 갈립니다.

```yaml
# compose.infra.yml:18-21 — Jenkins 가 마운트하는 것 전부
- jenkins-home:/var/jenkins_home
- /var/run/docker.sock:/var/run/docker.sock
- /etc/pred-block:/etc/pred-block:ro      # ← nginx 는 없다
```

**CI 에서 돌릴 수 없습니다.** 마운트를 추가하면 되지만, 그러면 Jenkins 에 호스트 nginx 설정
전체 읽기 권한이 생기고 `compose.infra.yml` 변경 + Jenkins 재기동이 따라옵니다.

---

## 3. 무엇을 할 것인가

### 3-1. `infra/nginx/pred-block-develop.conf` — dev 현행 설정 (신규)

호스트 파일을 **그대로** 옮깁니다. 내용을 고치지 않습니다 — 이 티켓은 이관이지 개선이
아닙니다. 지금 값이 옳다는 것은 §2-2 에서 확인했습니다.

파일 상단에 주석으로 **정본이 어디인지**와 **적용 방법**을 적습니다.

### 3-1-b. `infra/nginx/pred-block-prod.conf` — prod 설정 (신규)

`-535` 런북의 블록을 옮기되 **프록시 헤더 넷을 더합니다.** dev 와 같은 형태가 됩니다.

```nginx
proxy_http_version 1.1;
proxy_set_header Host              $host;
proxy_set_header X-Real-IP         $remote_addr;
proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
```

🔴 **이것은 `-535` 의 결정을 뒤집는 것이 아니라 그 단서를 이행하는 것입니다** (§2-4). 런북이
*"나중에 클라이언트 IP 를 쓰게 되면 함께 넣는다"* 고 조건을 적어 두었고, `-483` 이 그 조건을
만들었습니다.

**`-483` 이 아직 머지 전이어도 넣는 것이 안전합니다.** 백엔드가 안 읽으면 헤더는 무해하게
무시됩니다. 반대로 빠뜨린 채 `-483` 이 들어가면 전원 429 입니다 — **비대칭이 명확합니다.**

`access_log`·`error_log` 분리는 런북 그대로 둡니다(dev 와 같은 nginx 라 포트로 구분이 안 됩니다).

> 이 파일은 **호스트에 아직 없습니다.** 저장소가 먼저 정본을 갖는 유일한 파일이고, 드리프트
> 스크립트가 "아직 적용되지 않음" 을 구분해 알려야 합니다 (§3-3).

### 3-2. `infra/nginx/README.md` — 절차 (신규)

담을 것:

- 이 디렉터리가 **정본**이고, 호스트 파일은 그 사본이라는 선언
- 적용 절차 — 복사 → `sudo nginx -t` → `sudo systemctl reload nginx`
- 🔴 **자동 적용이 없다는 사실** — 고치면 사람이 호스트에 반영해야 한다. 숨기면 다음 사람이
  저장소만 고치고 끝냈다고 믿는다
- prod 사이트를 만들 때 주의 — `X-Forwarded-For` 필수(`-483`), `proxy_pass` 끝 슬래시 금지,
  포트는 8000(§3-4)
- TLS 가 없다는 사실과 그 의미

### 3-3. `infra/nginx/check-drift.sh` — 확인 스크립트 (신규)

**호스트에서 사람이 돌리는 스크립트**로 만듭니다. Jenkins 가 `/etc/nginx` 를 마운트하지 않아
CI 에서 못 돕니다(§2-6).

```bash
diff -u infra/nginx/pred-block-develop.conf /etc/nginx/sites-enabled/pred-block-develop
diff -u infra/nginx/pred-block-prod.conf    /etc/nginx/sites-enabled/pred-block-prod
```

**세 가지 결과를 구분합니다.**

| 상태 | 뜻 | 종료 |
|---|---|---|
| 같음 | 정상 | 0 |
| 다름 | 드리프트 — 어느 쪽이 맞는지는 사람이 판단 | ≠0 |
| **호스트에 파일 없음** | **아직 적용 안 됨** (지금 prod 가 그렇다) | ≠0, 다름과 **다른 문구** |

세 번째를 "다름" 과 뭉치면 prod 를 세우기 전까지 매번 같은 경고가 나고, 사람은 그걸 무시하는
법을 배웁니다.

**`infra/jenkins/` 가 아니라 `infra/nginx/` 에 둡니다** — CI 스크립트가 아니라는 것을 위치로
드러냅니다. `infra/jenkins/` 에 두면 다음 사람이 "CI 가 돌려 주겠지" 로 읽습니다.

### 3-4. `infra/CI-CD.md` — 포트 표 갱신

현재 표(`:73`)에 **AI 행이 없습니다.** 그리고 AI 를 8020 으로 옮기면서 **8000 이 비었습니다.**

| 환경 | 외부 Nginx | FE | BE |
|---|---:|---:|---:|
| dev | 8001 | 14001 | 13001 |
| prod | 8000 | 14000 | 13000 |

여기에 AI(호스트 8020, loopback)를 더하고, prod 8000 이 왜 비어 있었는지를 한 줄 적습니다 —
**AI 컨테이너가 `127.0.0.1:8000` 을 잡고 있어서 prod nginx 가 `listen 8000` 으로 뜰 수
없었습니다.** 이제 풀렸다는 사실을 남기지 않으면 다음 사람이 같은 벽을 만납니다.

---

## 4. 검증

| # | 단계 | 확인 |
|---|---|---|
| 1 | 저장소 사본과 호스트 파일 비교 | `check-drift.sh` 가 **차이 0** 으로 통과 (완료 기준 1·3) |
| 2 | 일부러 한 줄 바꿔서 재실행 | 차이를 잡아내고 비영점 종료 |
| 3 | 문법 | `bash -n infra/nginx/check-drift.sh` |
| 4 | 민감값 | 커밋 파일에 인증서 경로·자격증명·해시가 없다 (완료 기준 4) |
| 5 | 포트 표 | `CI-CD.md` 에 AI 8020 이 있고 prod 8000 설명이 있다 (완료 기준 5) |

**1·2 는 서버에서 돌려야 합니다** — 제가 EC2 에 접근할 수 없습니다. 명령을 드릴 테니
실행해 주시면 결과를 결과 문서에 싣겠습니다.

린트·타입체크는 **대상이 아닙니다.** `fe`·`be` 소스를 건드리지 않고 nginx 설정·셸·문서만
바뀝니다.

---

## 5. 하지 않을 것

- **nginx 설정 내용을 고치지 않는다.** 이관이지 개선이 아니다. `-483` 이 요청한 헤더는 이미 있다
- **자동 적용을 만들지 않는다** (티켓 명시). Jenkins 에 호스트 쓰기 권한을 주는 것은 별도 판단
- **`compose.infra.yml` 에 `/etc/nginx` 마운트를 추가하지 않는다** — §2-4. 필요해지면 그때
- **prod 사이트를 만들지 않는다.** 지금 없고, 만드는 것은 별도 작업이다
- **TLS 를 다루지 않는다.** 사용 불가로 판명됐다
- **`sites-enabled/default` 를 건드리지 않는다**

---

## 6. 열린 질문

1. **파일명을 `pred-block-develop.conf` 로 둘까요?** 호스트 파일에는 확장자가 없습니다
   (`sites-enabled/pred-block-develop`). 저장소에서는 `.conf` 가 있어야 편집기가 nginx 문법으로
   인식합니다. **`.conf` 를 붙이고 README 에 대응을 적는 쪽을 제안합니다.**

2. **TLS 없음을 어디까지 적을까요?** 저장소에 평문 HTTP 설정이 들어오는 것이라, 읽는 사람이
   *"TLS 를 빠뜨렸나"* 로 오해할 수 있습니다. **README 에 "시도했고 사용 불가로 판명됐다"
   한 줄을 적는 것을 제안합니다** — 판단 이력이 남습니다.

   덧붙여 **이건 제가 결정할 일이 아닙니다.** 평문이면 로그인 비밀번호와 JWT 가 그대로
   오갑니다. 팀에 공유할지는 별개로 판단해 주세요.

---

> ⛔ 여기서 멈춥니다. §6 을 확인해 주시면 파일을 만들겠습니다.
