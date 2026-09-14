# [S15P21A503-569] Host Nginx 설정을 저장소로 이관 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-569](https://ssafy.atlassian.net/browse/S15P21A503-569) |
| **브랜치** | `chore/S15P21A503-569-host-nginx-to-repo` (`develop` `10075f2` 기준) |
| **계획서** | [`S15P21A503-569-host-nginx-to-repo.md`](../../plan/infra/S15P21A503-569-host-nginx-to-repo.md) |
| **담당** | 이현우 |
| **상위 에픽** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |

**한 줄 결과**: Host Nginx 설정을 저장소로 옮기고 드리프트 확인 스크립트를 붙였다.
**만들어진 첫날에 실제 결함을 하나 잡았다** — prod 설정에 `-483` 이 요구하는 프록시 헤더가
빠져 있었다.

---

## §0. 이 문서를 읽는 데 필요한 것 하나

**호스트 Nginx 설정은 EC2 에만 있었다.** 저장소가 볼 수 없으니 리뷰도 롤백도 안 되고,
무엇이 들어 있는지 확인하려면 매번 서버에 들어가 봐야 했다.

같은 이유로 세 번 막혔다.

| 시점 | 무엇 |
|---|---|
| `-266` | `proxy_pass` 끝 슬래시 여부를 코드로 확인 못 해 사람에게 물어봄 |
| `-483` | `X-Forwarded-For` 존재 여부를 확인 못 해 **배포 전 확인 요청** |
| 2026-09-14 | `/etc/pred-block/dev.env` 가 2 주간 틀린 채였는데 **배포가 안 돌아서 아무도 몰랐다** |

`.env` 는 비밀값이라 커밋할 수 없다. **nginx 설정은 커밋할 수 있다.** 이 티켓이 그것을 했다.

---

## §1. 구조 — 무엇이 어디에 생겼나

```
infra/nginx/
  README.md                  정본 선언 · 적용 절차 · prod 주의 · TLS 가 없는 이유
  pred-block-develop.conf    dev (8001 → FE 14001 · BE 13001)
  pred-block-prod.conf       prod (8000 → FE 14000 · BE 13000)
  check-drift.sh             호스트 파일과 비교. 세 상태를 구분
infra/CI-CD.md               포트 표에 AI 행 추가 + prod 8000 이 풀린 경위
```

### 1-1. 저장소 파일 ↔ 호스트 경로

| 저장소 | 호스트 | 관계 |
|---|---|---|
| `pred-block-develop.conf` | `/etc/nginx/sites-enabled/pred-block-develop` | **정본 → 사본** |
| `pred-block-prod.conf` | `/etc/nginx/sites-enabled/pred-block-prod` | 〃 |

호스트 파일에는 **확장자가 없다.** 저장소에서 `.conf` 를 붙인 것은 편집기가 nginx 문법으로
인식하게 하려는 것뿐이고, 복사할 때 뗀다. 그 대응을 README 표에 적었다.

### 1-2. 자동 적용은 없다

**저장소를 고쳐도 호스트에는 아무 일도 일어나지 않는다.** Jenkins 도 배포 스크립트도 이
파일들을 복사하지 않는다. 티켓이 자동 적용을 범위 밖으로 그었고(Jenkins 에 호스트 쓰기
권한을 주는 것은 별도 판단), 지금 필요한 것은 **리뷰·롤백 가능성**이다.

그래서 README 가 그 사실을 숨기지 않고 맨 앞에 적는다 — *"저장소만 고치고 끝냈다고 믿는
것이 이 디렉터리에서 나올 수 있는 가장 흔한 사고다."*

---

## §2. 코드 — 왜 이렇게 썼나

### 2-1. dev 는 한 글자도 바꾸지 않았다

호스트 현행 설정을 그대로 옮겼다. 이 티켓은 **이관이지 개선이 아니다.**

옮기기 전에 두 가지를 확인했고 둘 다 이미 옳았다.

- ✅ `X-Forwarded-For $proxy_add_x_forwarded_for` 가 두 `location` 모두에 있다 — `-483` 요청 충족
- ✅ `proxy_pass` 에 끝 슬래시가 없다 — 붙였으면 `/api/v1/…` 이 전부 404 다 (`-266` 지점)

### 2-2. prod 는 `-535` 런북 + 프록시 헤더 넷

prod 설정의 출처는 [`-535` 런북](./S15P21A503-535-prod-nginx-runbook.md)이다. `listen 8000` ·
`13000/14000` · `access_log`/`error_log` 분리는 런북 그대로다.

**헤더 넷과 `proxy_http_version 1.1` 은 더했다.** 런북이 뺀 것이고, 당시에는 그것이 옳았다.

> 백엔드가 클라이언트 주소를 필요로 하는지 먼저 확인했다. `be/src` 전체에 `req.ip` ·
> `x-forwarded-*` · `trust proxy` · IP 기반 rate limit 이 **한 건도 없다.**

그리고 조건을 남겼다.

> 나중에 백엔드가 클라이언트 IP 를 쓰게 되면 `X-Forwarded-For` 와 Express 의 `trust proxy` 를
> **함께** 넣는다. 한쪽만 넣으면 조용히 프록시의 주소가 기록된다.

[`-483`](https://ssafy.atlassian.net/browse/S15P21A503-483) 이 그 조건을 만들었다 —
`bootstrap.ts:39` 에 `app.set('trust proxy', 1)` 을 넣고 로그인에 IP 기준 10회/분 상한을 건다.

**`-535` 의 결정을 뒤집는 것이 아니라 그 단서를 이행하는 것이다.** 그 근거를 파일 머리말에
적어 두어, 런북과 다른 이유를 코드에서 읽을 수 있게 했다.

`-483` 이 아직 머지 전이어도 넣는 쪽이 안전하다. **비대칭이 명확하다** — 백엔드가 안 읽으면
헤더는 무해하게 무시되고, 빠뜨린 채 `-483` 이 들어가면 전원 429 다.

### 2-3. 드리프트 스크립트 — 세 상태를 구분한다

| 출력 | 뜻 | 종료 |
|---|---|---|
| `OK` | 같다 | 0 |
| `DRIFT` | 다르다 — 어느 쪽이 맞는지는 **사람이 판단한다** | 1 |
| `NOT APPLIED` | 호스트에 파일이 없다. **드리프트가 아니다** | 2 |

셋째를 둘째와 뭉치면 아직 세우지 않은 사이트 때문에 매번 같은 경고가 나고, **사람은 그걸
무시하는 법을 배운다.** 경보를 무시하는 습관이 경보가 없는 것보다 나쁘다.

**비교는 바이트 단위다**(주석 포함). 그래서 적용할 때 파일 전체를 복사해야 하고, README 가
그 이유를 적었다 — 헤더를 빼고 복사하면 매번 차이로 잡힌다.

### 2-4. 🔴 CI 에서 돌지 않는다 — 위치로 드러냈다

```yaml
# compose.infra.yml:18-21 — Jenkins 가 마운트하는 것 전부
- jenkins-home:/var/jenkins_home
- /var/run/docker.sock:/var/run/docker.sock
- /etc/pred-block:/etc/pred-block:ro      # ← nginx 는 없다
```

Jenkins 는 `/etc/nginx` 를 볼 수 없다. 마운트를 추가하면 되지만 Jenkins 에 호스트 nginx 설정
전체의 읽기 권한이 생기고 재기동이 따라온다.

그래서 **호스트에서 사람이 돌리는 스크립트**로 만들고, `infra/jenkins/` 가 아니라
`infra/nginx/` 에 두었다. `jenkins/` 에 두면 다음 사람이 *"CI 가 돌려 주겠지"* 로 읽는다.

### 2-5. `CI-CD.md` 포트 표

AI 행이 없었고, AI 를 8020 으로 옮기면서 **8000 이 풀렸다.** 그 경위를 적었다 — AI 컨테이너가
`127.0.0.1:8000` 을 잡고 있어 prod nginx 가 `listen 8000` 으로 뜰 수 없었다.

곁가지로 확인한 것: **`AI_HOST_PORT` 를 넣은 곳이 저장소 어디에도 없다.** `compose.ai.yml:10`
의 기본값은 아직 `8000` 이고 8020 은 호스트 env 파일에만 있다 — 이 티켓이 없애려는 드리프트와
같은 종류라 문서에 남겼다.

---

## §3. 검증 결과

### 3-1. ✅ dev — 옮겨 적는 과정의 오차 0

저장소 사본과 호스트 원본(`sudo cat` 출력)을 대조했다. `server {` 이하가 **한 글자도 다르지
않다.**

서버에서 실제로 돌린 결과:

```
$ bash infra/nginx/check-drift.sh
DRIFT: ... pred-block-develop.conf 와 /etc/nginx/sites-enabled/pred-block-develop 가 다르다
  (주석 머리말 12 줄만 차이)

$ sudo cp infra/nginx/pred-block-develop.conf /etc/nginx/sites-enabled/pred-block-develop
$ sudo nginx -t && sudo systemctl reload nginx
nginx: configuration file /etc/nginx/nginx.conf test is successful

$ bash infra/nginx/check-drift.sh
OK: ... pred-block-develop.conf == /etc/nginx/sites-enabled/pred-block-develop
```

**첫 실행의 `DRIFT` 는 정상이다** — 저장소 사본에만 주석 머리말이 있었고, 적용하면서 호스트에도
함께 갔다.

### 3-2. 🔴 prod — 스크립트가 만들어진 첫날에 결함을 잡았다

검증 도중 prod 사이트가 호스트에 만들어졌다(`2026-09-14 14:13`). `-535` 런북대로 만들어져
**프록시 헤더가 없다.**

```diff
     location /api/v1/ {
         proxy_pass http://127.0.0.1:13000;
-        proxy_http_version 1.1;
-        proxy_set_header Host $host;
-        proxy_set_header X-Real-IP $remote_addr;
-        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;      ← 저장소에만 있다
-        proxy_set_header X-Forwarded-Proto $scheme;
     }
```

`-483` 이 머지되면 **prod 로그인이 전원 429** 가 된다. 저장소가 정본을 먼저 갖고 있었기에
스크립트가 이것을 `DRIFT` 로 잡아냈다.

**이 티켓의 존재 이유가 그대로 증명됐다.**

### 3-3. ✅ 스크립트 동작

- `bash -n` 통과
- 호스트 파일이 없는 환경에서 실행 → `NOT APPLIED` 두 건, 종료 2 (**드리프트와 구분됨**)
- 서버에서 실행 → dev `OK`, prod `DRIFT`

### 3-4. ✅ 민감값 없음

`infra/nginx/` 전체에 `password` · `secret` · `private_key` · `ssl_certificate` **0 건**.
들어 있는 것은 공개 도메인(`j15a503.p.ssafy.io`)과 loopback 포트뿐이다.

### 3-5. 린트·타입체크

**실행 대상이 아니다.** `fe`·`be` 소스를 건드리지 않았다 — nginx 설정 · 셸 스크립트 · 문서만
바뀌었다.

---

## §4. 검증 중에 겪은 것 — README 에 반영했다

### 4-1. 🔴 배포용 체크아웃을 더럽혔다

처음에 이렇게 안내했고 **틀렸다.**

```bash
git checkout FETCH_HEAD -- infra/nginx/    # ← 파일을 인덱스에도 올린다
git checkout -- infra/nginx/; git clean -fd infra/nginx/    # ← 둘 다 이것을 못 치운다
```

결과로 `/srv/pred-block/develop` 에 `A infra/nginx/…` 넷이 staged 된 채 남았다. **EC2 의
체크아웃은 하나뿐이고 그것이 배포용**이라, 그 디렉터리를 읽는 수동 배포가 엉뚱한 상태를 볼
수 있었다.

올바른 방법은 인덱스를 건드리지 않는 것이다.

```bash
TMP=$(mktemp -d)
git archive FETCH_HEAD infra/nginx | tar -x -C "$TMP"
cd "$TMP"
```

**README 맨 앞에 이 절을 넣었다.** 적지 않으면 다음 사람이 같은 실수를 한다.

### 4-2. 첫 실행이 `DRIFT` 로 나오는 것을 README 가 설명한다

주석 머리말 때문에 처음에는 반드시 차이가 난다. 그 사실과 해소 방법(파일 전체 복사)을 적지
않으면, 사람이 첫 경보를 *"원래 그런 것"* 으로 학습한다.

---

## §5. 아직 안 끝난 것 · 남은 위험

### 5-1. 🔴 prod 호스트 파일이 아직 뒤처져 있다

§3-2 의 헤더 누락이 **고쳐지지 않았다.** 저장소에는 올바른 버전이 있지만 호스트에 반영하는
것은 사람이 해야 한다.

```bash
sudo cp infra/nginx/pred-block-prod.conf /etc/nginx/sites-enabled/pred-block-prod
sudo nginx -t && sudo systemctl reload nginx
```

**`-483` 머지 전에 반드시 해야 한다.** README 와 `pred-block-prod.conf` 머리말 양쪽에
🔴 로 적어 두었다.

### 5-2. 자동 적용이 없다

티켓이 그은 범위다. 저장소를 고쳐도 호스트는 그대로다. **드리프트 스크립트도 사람이 돌려야
한다** — 아무도 안 돌리면 어긋난 것을 여전히 모른다.

한 단계 올리려면 Jenkins 에 `/etc/nginx` 를 읽기 마운트하고 CI 에서 돌리는 방법이 있다.
`compose.infra.yml` 변경과 Jenkins 재기동이 따라오므로 필요해질 때 따로 판단한다.

### 5-3. `sites-enabled/default` 는 관리하지 않는다

배포판 기본 사이트다. 80 포트에서 Ubuntu 기본 페이지를 공개하고 있는데, 이 티켓의 범위가
아니라 손대지 않았다.

### 5-4. TLS 가 없다

`-535` 가 확인한 제약이다 — Let's Encrypt HTTP-01 은 검증 트래픽이 **80 포트로만** 오는데
공개 포트가 8000 이고, DNS-01 은 `p.ssafy.io` 존 권한이 없다.

**dev·prod 모두 평문 HTTP 다.** 로그인 비밀번호와 JWT 가 그대로 오간다. 이 티켓에서 바꿀 수
없는 제약이며, 저장소에 평문 설정이 들어오는 이유를 README 에 적었다. **판단이 필요한
사안이라 팀에 남긴다.**

### 5-5. `AI_HOST_PORT` 가 저장소에 없다

§2-5. 8020 은 호스트 env 파일에만 있다. 같은 계보의 드리프트이고, `.env` 는 비밀값이라 같은
방법으로 풀 수 없다 — 별도 판단거리다.
