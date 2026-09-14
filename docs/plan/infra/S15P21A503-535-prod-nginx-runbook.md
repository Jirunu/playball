# [S15P21A503-535] prod Host Nginx 리버스 프록시 런북 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-535](https://ssafy.atlassian.net/browse/S15P21A503-535) `Host Nginx prod 리버스 프록시 설정` |
| **브랜치** | `docs/S15P21A503-535-prod-nginx-runbook` — **`develop` 이 아니라 [`docs/S15P21A503-534-prod-env-runbook`](./S15P21A503-534-prod-env-runbook.md) (`ea59225`) 위에서 갈라졌다.** 534 가 만든 `infra/PROD-SETUP.md` 에 이어 쓰기 때문이다 |
| **선행 / 후행** | 선행 S15P21A503-534 (`## 1. prod 환경 파일`) · 후행 S15P21A503-536 (`## 3. prod 관리자 계정`). 셋이 끝나면 S15P21A503-538 이 prod 최초 배포를 실행한다 |

> ⚠️ **이 티켓의 Jira 원문(제목·완료 기준·에픽·담당·포인트)을 읽지 않았다.** 작업 지시에
> "Jira 를 건드리지 마라" 가 있어 조회도 하지 않았다. 위 표의 티켓 제목은 작업 지시의 표현을
> 옮긴 것이고, 아래 §3 의 산출물 목록은 **완료 기준이 아니라 작업 지시가 정한 것**이다.
> 티켓 완료 기준과 대조하는 일은 사람이 한다.

> ⚠️ **EC2 에 접속할 수단이 없다.** 이 티켓이 만드는 것은 nginx 설정 그 자체가 아니라
> **사람이 EC2 에서 그대로 따라 하면 설정이 서는 런북**이다. 534 와 같은 구분이다.

---

## 1. 왜 이 작업이 필요한가

### 1-1. 8000 을 받아 주는 것이 없으면 prod 는 열리지 않는다

prod 컨테이너는 **loopback 에만** 바인딩된다.

```yaml
# infra/compose/compose.prod.yml
services:
  backend:
    ports: ["127.0.0.1:13000:3000"]
  frontend:
    ports: ["127.0.0.1:14000:80"]
```

즉 EC2 바깥에서는 두 컨테이너에 **직접 닿을 방법이 없다.** 공개 주소
`http://j15a503.p.ssafy.io:8000/` 의 8000 을 듣고 두 곳으로 나눠 주는 것은 호스트 nginx 뿐이고,
[`infra/CI-CD.md`](../../../infra/CI-CD.md) §2 가 그것이 설계라고 적어 두었다 —
*"FE/BE 서비스는 loopback에만 노출하고 Host Nginx가 외부 요청을 전달한다."*

그런데 **그 nginx 설정은 저장소 어디에도 없다.** `sites-available` · `conf.d` · `nginx -t` 로
저장소를 뒤져도 한 건도 나오지 않는다. CI-CD.md 는 한 문장으로 "전달한다" 고만 쓰고 실제
지시어를 주지 않는다. 그 한 문장을 따라 할 수 있는 형태로 바꾸는 것이 이 티켓이다.

### 1-2. `/` 와 `/api/v1/` 이 **같은 오리진**이어야 한다

FE 번들은 API 를 상대 경로로 부른다. 두 파일이 그렇게 못박혀 있다.

```ts
// fe/src/app/api/client.ts:7, 106
const BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? ''
response = await fetch(BASE_URL + path, { ... })   // 원문은 템플릿 리터럴
```

```dotenv
# infra/compose/fe.build.args
# 호스트 nginx 가 /api/v1/ 을 백엔드로 넘긴다. 프론트는 상대 경로로 부르므로 비워 둔다.
VITE_API_BASE_URL=
```

`BASE_URL` 이 빈 문자열이고 각 API 모듈이 `'/api/v1/...'` 로 시작하는 경로를 넘기므로
(`fe/src/features/*/api/*.ts`), 브라우저는 **지금 열려 있는 오리진(= `:8000`)으로** 그 요청을
보낸다. 따라서 8000 이 `/api/v1/` 을 백엔드로 넘기지 않으면 그 요청은 FE 컨테이너로 가고,
컨테이너 nginx 의 SPA 폴백이 **`index.html`(HTML, 200)** 을 돌려준다 — 404 도 아니어서
"API 가 HTML 을 뱉는다" 는 형태로 드러난다.

값을 바꿔 다른 호스트를 가리키게 하는 우회도 막혀 있다. 백엔드 CORS 는 `CORS_ORIGIN` 하나만
허용하고(`be/src/bootstrap.ts:52-55`), 534 가 그 값을 `http://j15a503.p.ssafy.io:8000` 으로
고정했다(`infra/PROD-SETUP.md` 1-3).

### 1-3. SPA 폴백은 **이미 컨테이너 안에 있다**

```nginx
# fe/nginx.conf:34-37
# BrowserRouter routes must fall back to the SPA entry point.
location / {
  try_files $uri $uri/ /index.html;
}
```

호스트 nginx 가 여기에 `root` · `try_files` 를 또 쓰면 **정적 파일이 호스트에 없으므로**
(번들은 컨테이너 이미지 안에 있다) 전부 404 가 된다. 런북은 이것을 주의점으로 명시해야 한다 —
"리버스 프록시 + SPA" 로 검색해서 나오는 예제는 대부분 정적 파일이 호스트에 있는 경우다.

### 1-4. `PROD-SETUP.md` 가 이 절의 자리를 비워 두고 기다린다

534 가 만든 문서의 순서 표에 `2 | Host Nginx | S15P21A503-535 | 비어 있다` 가 있고, 같은 문서
끝에 빈 `## 2. Host Nginx` 가 자리만 잡고 있다. 이어 쓰는 규칙도 534 가 "절을 이어 쓰는
사람에게" 로 적어 두었다 — 절 구성(무엇을 만드나 → 절차 → 검증 → 아직 확인하지 못한 것) ·
비밀값 금지 · 절차 복제 금지 · 값에 근거 표시 · 실행해 보지 않은 명령은 그렇다고 적기.

---

## 2. 현재 상태

### 2-1. 저장소에서 확인되는 것 (근거)

| 사실 | 근거 |
|---|---|
| prod FE `127.0.0.1:14000` · BE `127.0.0.1:13000` | `infra/compose/compose.prod.yml:1-6` · `infra/CI-CD.md:71-74` 표 |
| dev 는 8001 → 14001 · 13001 | `infra/CI-CD.md:71-74` 표 |
| 공개 주소 `http://j15a503.p.ssafy.io:8000/` · 0.1.0 은 평문 http | `infra/PROD-SETUP.md:16-17` (작업 지시로도 확정) |
| 백엔드 전역 프리픽스가 `api/v1` | `be/src/bootstrap.ts:30` |
| 헬스 엔드포인트 `/api/v1/health` 가 비인증 | `be/src/common/health/health.controller.ts:21,42-44` · `infra/compose/compose.yml:29` 가 같은 경로로 healthcheck |
| FE 가 API 를 상대 경로로 부른다 | `fe/src/app/api/client.ts:7,106` · `infra/compose/fe.build.args` |
| SPA 폴백이 컨테이너 안에 있다 | `fe/nginx.conf:28-37` |
| PostgreSQL 은 호스트에 포트를 열지 않는다 | `infra/compose/compose.yml:2-15` 에 `ports:` 가 없다 |
| **백엔드가 클라이언트 주소를 읽지 않는다** | `be/src` 전체에 `req.ip` · `x-forwarded-*` · `trust proxy` · rate limit 이 없다 (grep 0건) |
| 웹소켓·SSE·파일 업로드·쿠키가 없다 | 같은 방식의 grep — `be/src` · `fe/src` 모두 0건 |

### 2-2. 저장소에 없는 것

- **호스트 nginx 설정 일체.** dev(8001) 설정도 저장소에 없다. 즉 EC2 위에만 있다.
- nginx 설치·기동 절차. `infra/CI-CD.md` §2 는 "Host Nginx와 TLS 인증서" 를 준비물로만 적는다.

### 2-3. EC2 에 대해 확인할 수 없는 것 — 런북이 경우를 나눠야 하는 지점

접속 수단이 없으므로 아래는 **단정하지 않고 확인 명령과 분기**로 쓴다.

1. nginx 가 설치·기동돼 있는지, 배포판이 무엇인지
2. 설정 레이아웃이 `conf.d/*.conf` 인지 `sites-available` + `sites-enabled` 인지 (둘 다일 수도 있다)
3. dev(8001) 설정이 실제로 nginx 에 있는지, 있다면 어느 파일인지 · 어떤 이름 규칙인지
4. 8000 을 이미 누가 듣고 있는지
5. 보안 그룹 인바운드 8000/tcp 가 열려 있는지
6. SELinux 가 enforcing 인지 (enforcing 이면 nginx 의 로컬 프록시 연결이 기본 정책에 막힌다)

---

## 3. 무엇을 할 것인가

### 3-1. 파일 단위

| 파일 | 무엇을 |
|---|---|
| `docs/plan/infra/S15P21A503-535-prod-nginx-runbook.md` | 이 계획서 (신규) |
| `infra/PROD-SETUP.md` | **`## 2. Host Nginx` 절만 채운다.** 1 절은 한 글자도 고치지 않는다. 머리말 순서 표 2행의 상태 칸(`비어 있다` → `이 문서에 있다`)은 §1 바깥이므로 함께 고친다 |
| `docs/result/infra/S15P21A503-535-prod-nginx-runbook.md` | 결과 문서 (신규) |

### 3-2. `## 2. Host Nginx` 의 구성 — 534 의 절 구성을 그대로 따른다

```text
2-0  선행 조건
2-1  무엇을 만드나                  ← 경로 → 대상 표 · 같은 오리진이어야 하는 이유
2-2  먼저 EC2 의 현재 상태를 읽는다   ← 확인 명령 + 레이아웃 분기 + dev 설정 찾기
2-3  server 블록                    ← 전문 + 지시어별 근거 + 넣지 않은 것의 이유
2-4  파일을 놓고 활성화한다           ← 경우 A(conf.d) / 경우 B(sites-available)
2-5  문법 검사와 무중단 반영
2-6  적용됐는지 확인한다              ← 업스트림 직접 · 호스트 8000 · 외부 도메인 · SPA 딥링크 · dev 무사한지
2-7  되돌린다
2-8  PostgreSQL 이 호스트에 노출되지 않았는지
2-9  나중에 TLS 를 얹을 때 바뀌는 것   ← 한두 줄. 발급 절차는 S15P21A503-552
2-10 아직 확인하지 못한 것
```

### 3-3. server 블록 초안

```nginx
server {
    listen 8000;
    server_name j15a503.p.ssafy.io;

    access_log /var/log/nginx/pred-block-prod.access.log;
    error_log  /var/log/nginx/pred-block-prod.error.log;

    location /api/v1/ {
        proxy_pass http://127.0.0.1:13000;
    }

    location / {
        proxy_pass http://127.0.0.1:14000;
    }
}
```

**지시어를 이렇게 쓰는 근거**

| 지시어 | 근거 |
|---|---|
| `listen 8000` | 공개 주소의 포트 (`infra/CI-CD.md:71-74` · `infra/PROD-SETUP.md:16`). dev 는 8001 이라 포트로 갈린다 |
| `server_name j15a503.p.ssafy.io` | 공개 주소의 호스트. 8000 에 server 블록이 이것 하나뿐이면 그 포트의 기본 서버도 겸하므로 IP 로 들어와도 이 블록이 받는다 |
| `access_log` · `error_log` 분리 | dev 와 **같은 nginx** 를 쓴다. 기본 `combined` 포맷에는 수신 포트가 없어 사후에 dev/prod 를 갈라낼 수 없다. 빼도 동작은 한다 |
| `location /api/v1/` 가 `location /` 보다 우선한다 | nginx 의 prefix 매칭은 **가장 긴 것**이 이긴다. 파일에 쓰는 순서와 무관하지만 읽는 사람을 위해 먼저 쓴다 |
| `proxy_pass http://127.0.0.1:13000` — **끝에 `/` 없음** | `/` 를 붙이면 nginx 가 매칭된 `/api/v1/` 을 잘라내고 넘긴다. 백엔드 전역 프리픽스가 `api/v1` 이므로(`be/src/bootstrap.ts:30`) 전부 404 가 된다 |
| `location /` → 14000 | 나머지 전부 FE 컨테이너. 정적 파일과 SPA 폴백은 `fe/nginx.conf:28-37` 가 이미 한다 |

**넣지 않는 것과 그 이유** (관습으로 붙이지 않는다)

| 흔히 붙이는 것 | 왜 안 넣나 |
|---|---|
| `proxy_set_header X-Forwarded-For` · `X-Real-IP` | 백엔드가 클라이언트 주소를 **어디서도 읽지 않는다.** `req.ip` · `x-forwarded-*` · `trust proxy` · rate limit 이 `be/src` 전체에 없다. 읽는 곳이 없는 헤더는 붙여도 맞는지 확인할 방법이 없다 |
| `proxy_set_header X-Forwarded-Proto` | 같은 이유. 0.1.0 은 평문 http 하나뿐이라 값도 항상 `http` 다 |
| `proxy_set_header Host` | 백엔드가 Host 를 쓰지 않는다 — 리다이렉트가 없고, Swagger 도 `addServer()` 없이 문서를 만들어(`be/src/main.ts:29-43`) 브라우저의 현재 오리진을 쓴다. CORS 는 Host 가 아니라 브라우저가 붙이는 `Origin` 을 보고, 그 헤더는 프록시가 그대로 넘긴다. FE 컨테이너도 `server_name _;`(`fe/nginx.conf:23`) 라 Host 로 가리지 않는다 |
| `proxy_set_header Upgrade` · `Connection` | 웹소켓·SSE 가 없다 (grep 0건) |
| `client_max_body_size` | 파일 업로드가 없다 (`FileInterceptor` · `multipart` 0건). 기본 1m 으로 충분하다 |
| `proxy_read_timeout` | 요청을 처리하는 중에 체인 확정을 기다리는 경로가 없다 — 인덱싱과 확정 판정은 백그라운드다(`be/src/indexer/indexer.service.ts`). 기본 60초로 충분하다 |
| `root` · `try_files` | **넣으면 망가진다.** 번들이 호스트에 없다 (1-3) |

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 문서가 말하는 포트가 실제 설정과 같다 | `infra/compose/compose.prod.yml` · `infra/CI-CD.md:71-74` 와 대조 |
| `/api/v1/` 경로가 백엔드 프리픽스와 같다 | `be/src/bootstrap.ts:30` |
| 링크가 깨지지 않았다 | `PROD-SETUP.md` 안의 상대 경로는 `infra/` 기준 — 1 절이 쓰는 형태(`./CI-CD.md` · `../be/...`)를 그대로 쓴다 |
| 1 절이 안 바뀌었다 | `git diff` 로 `## 1.` 범위에 변경이 없음을 확인 |
| 비밀값이 없다 | 이 절은 비밀값을 다루지 않는다. 자리 표시자만 쓴다 |

**실행하지 않는 것**: `pnpm lint` · `pnpm typecheck` — 문서만 바뀐다. `.md` 는 두 명령의
대상이 아니다. 결과 문서에 그렇게 적는다.

---

## 5. 하지 않을 것

- **EC2 에 접속하지 않는다.** 수단이 없다. 모든 명령은 "사람이 실행한다" 로 쓴다
- **TLS 인증서 발급·갱신을 다루지 않는다.** S15P21A503-552 의 몫이다. 2-9 에서 한두 줄로만 짚는다
- **`infra/CI-CD.md` 를 고치지 않는다**
- **`infra/PROD-SETUP.md` 의 1 절을 고치지 않는다**
- **`fe/nginx.conf` 를 고치지 않는다.** 컨테이너 안 설정이고 이 티켓과 다르다
- **dev(8001) 설정을 바꾸는 절차를 쓰지 않는다.** 나란히 두는 형태로만 쓴다
- 커밋·push·MR 을 하지 않는다. Jira 를 건드리지 않는다
- **EC2 에 무엇이 깔려 있는지 단정하지 않는다.** 확인 명령과 분기로 쓴다

---

## 6. 열린 질문

### 6-1. 설정 파일 이름을 `pred-block-prod` 로 제안한다 — dev 이름을 모른다

dev 설정 파일이 EC2 에 어떤 이름으로 있는지 확인할 수 없다. 런북은 `pred-block-prod` 를
**제안**으로 두고, 2-2 ④ 에서 dev 파일을 찾아 그 이름 규칙에 맞추라고 쓴다. 사람이 EC2 에서
확인해 실제 이름이 정해지면 그때 이 문서를 고치는 편이 낫다.

### 6-2. `access_log` 를 나누는 것이 과한가

dev 와 prod 가 같은 nginx 를 쓰고 기본 포맷에 수신 포트가 없어 사후 구분이 불가능하다는 것이
근거다. 두 줄이 늘어나는 대신 로그 파일이 두 개 더 생긴다 (로테이션은 배포판 기본 `logrotate`
가 `/var/log/nginx/*.log` 를 잡는 것이 보통이지만 **확인하지 못했다**). 불필요하다고 판단되면
이 두 줄만 빼면 된다 — 런북에도 그렇게 적는다.
