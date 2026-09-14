# [S15P21A503-535] prod Host Nginx 리버스 프록시 런북 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-535](https://ssafy.atlassian.net/browse/S15P21A503-535) `Host Nginx prod 리버스 프록시 설정` |
| **브랜치** | `docs/S15P21A503-535-prod-nginx-runbook` — **`develop` 이 아니라 `docs/S15P21A503-534-prod-env-runbook`(`ea59225`) 위**에서 갈라졌다. 534 가 만든 `infra/PROD-SETUP.md` 에 이어 쓴다 |
| **계획서** | [`docs/plan/infra/S15P21A503-535-prod-nginx-runbook.md`](../../plan/infra/S15P21A503-535-prod-nginx-runbook.md) |
| **결과** | [`infra/PROD-SETUP.md`](../../../infra/PROD-SETUP.md) 에 `## 2. Host Nginx` 절(386줄)을 더했다. **EC2 의 nginx 설정은 아직 만들어지지 않았다** — 이 티켓은 그 절차를 문서로 남기는 데까지다 |

---

## 0. 먼저 — 이 티켓이 만든 것은 설정이 아니라 런북이다

작성자(Claude)에게 **EC2 접속 수단이 없다.** 호스트 nginx 설정은 EC2 의 `/etc/nginx` 아래에
있고 저장소에 없다 (dev 설정도 마찬가지다).

그래서 이 티켓이 할 수 있는 일은 하나다. **사람이 EC2 에서 그대로 따라 하면 prod 리버스
프록시가 서는 문서를 쓰는 것.** 실제 적용과 그 검증은 사람이 하고, 최종 결과는
[S15P21A503-538](https://ssafy.atlassian.net/browse/S15P21A503-538) `prod 최초 배포 실행` 에서
드러난다. 534 와 같은 구분이다.

한 가지 더. **이 티켓의 Jira 원문을 읽지 않았다.** 작업 지시에 "Jira 를 건드리지 마라" 가
있어 조회도 하지 않았다. 아래에 적힌 산출물은 **티켓 완료 기준이 아니라 작업 지시가 정한
것**이고, 완료 기준과의 대조는 사람이 해야 한다 (§6-1).

### 용어

| 말 | 뜻 |
|---|---|
| **Host Nginx** | EC2 **호스트에 직접 설치된** nginx. 컨테이너가 아니다. 외부에서 오는 8000(prod) · 8001(dev)을 받는다 |
| **컨테이너 nginx** | FE 이미지 안에서 도는 nginx. 정적 번들을 서빙하고 SPA 폴백을 한다 ([`fe/nginx.conf`](../../../fe/nginx.conf)). **이 티켓은 이쪽을 건드리지 않는다** |
| **loopback 바인딩** | `127.0.0.1:14000` 처럼 **호스트 안에서만** 닿는 주소. 바깥에서는 접근 불가 |
| **업스트림** | 리버스 프록시가 요청을 넘기는 대상. 여기서는 두 컨테이너 |
| **같은 오리진** | 스킴·호스트·포트가 모두 같은 것. `http://j15a503.p.ssafy.io:8000` 하나가 FE 와 API 를 모두 내보내야 한다 |

---

## 1. 구조 — 무엇이 어디에 생겼나

```text
docs/
├── plan/infra/S15P21A503-535-prod-nginx-runbook.md    ← 신규 (계획서)
└── result/infra/S15P21A503-535-prod-nginx-runbook.md  ← 신규 (이 문서)

infra/
└── PROD-SETUP.md          ← 534 가 만든 파일. ## 2 절만 채웠다 (+386줄)
    ├── 순서 표 2행 상태     ← "비어 있다" → "이 문서에 있다" (§1 바깥)
    ├── ## 1. prod 환경 파일  ← 534. 한 글자도 고치지 않았다
    ├── ## 2. Host Nginx      ← 이 티켓 (535)
    └── ## 3. prod 관리자 계정 ← 536 이 쓴다 (자리만 있다)
```

**저장소에 새 nginx 설정 파일을 만들지 않았다.** 호스트 nginx 설정은 EC2 에만 있고 dev 설정도
저장소에 없다. 저장소에 `.conf` 를 두면 "커밋된 것과 EC2 에 있는 것" 이 조용히 갈라지는 자리가
하나 더 생긴다 — 런북 안의 코드 블록으로만 둔다.

### 런북이 문서로 만든 것

```text
브라우저 ──▶ j15a503.p.ssafy.io:8000  (호스트 nginx ← 이 절이 세우는 것)
                     │
                     ├─ /api/v1/ ──▶ 127.0.0.1:13000   backend 컨테이너 (NestJS)
                     └─ /        ──▶ 127.0.0.1:14000   frontend 컨테이너 (nginx + 정적 번들)
```

prod 컨테이너는 loopback 에만 바인딩된다 (`infra/compose/compose.prod.yml`). 8000 을 받아
갈라 주는 것이 없으면 **바깥에서 닿을 방법이 아예 없다.**

---

## 2. `## 2. Host Nginx` 가 담은 것

534 가 정한 절 구성(무엇을 만드나 → 절차 → 검증 → 아직 확인하지 못한 것)을 그대로 따랐다.

| 소절 | 무엇을 |
|---|---|
| 2-0 | 선행 조건 — nginx 설치 여부 · 보안 그룹 8000 · 컨테이너가 없어도 진행 가능하다는 것 |
| 2-1 | 무엇을 만드나 — 경로 표 · **같은 오리진이어야 하는 이유** · **SPA 폴백을 호스트에서 다시 하지 말 것** |
| 2-2 | **먼저 EC2 의 현재 상태를 읽는다** — nginx 존재 · 8000/8001 리스너 · 설정 레이아웃 · dev 설정 위치 |
| 2-3 | server 블록 전문 + 각 줄의 근거 + **틀리기 쉬운 세 가지** |
| 2-4 | 파일을 놓고 활성화한다 — 경우 A(`conf.d`) / 경우 B(`sites-available`) |
| 2-5 | `nginx -t` → `reload` (무중단). `restart` 금지 |
| 2-6 | 확인 — 업스트림 직접 · 호스트 8000 · SPA 딥링크 · **외부 도메인** · dev 무사 · 증상별 원인 표 |
| 2-7 | 되돌리기 |
| 2-8 | PostgreSQL 이 호스트에 노출되지 않았는지 |
| 2-9 | 나중에 TLS 를 얹을 때 바뀌는 것 (S15P21A503-552) |
| 2-10 | 아직 확인하지 못한 것 |

### 2-1. 왜 "같은 오리진" 이 이 절의 핵심인가

FE 번들은 API 를 **상대 경로로** 부른다.

```ts
// fe/src/app/api/client.ts:7, 106
const BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? ''
response = await fetch(`${BASE_URL}${path}`, { ... })
```

```dotenv
# infra/compose/fe.build.args
# 호스트 nginx 가 /api/v1/ 을 백엔드로 넘긴다. 프론트는 상대 경로로 부르므로 비워 둔다.
VITE_API_BASE_URL=
```

`BASE_URL` 이 빈 문자열이므로 브라우저는 `/api/v1/...` 을 **지금 열려 있는 오리진**으로 보낸다.
8000 이 그 경로를 백엔드로 넘기지 않으면 요청은 FE 컨테이너로 가고, 컨테이너의 SPA 폴백이
`index.html` 을 **200 으로** 돌려준다. 404 조차 아니라서 "API 가 HTML 을 뱉는다" 는 모양으로만
드러난다 — 런북은 이 증상을 2-6 의 증상 표에 그대로 적어 두었다.

우회도 막혀 있다. 백엔드 CORS 는 `CORS_ORIGIN` 하나만 허용하고
(`be/src/bootstrap.ts:52-55`), 534 가 그 값을 `http://j15a503.p.ssafy.io:8000` 으로 고정했다.

### 2-2. SPA 폴백은 컨테이너 안에서 이미 끝난다

```nginx
# fe/nginx.conf:34-37
location / {
  try_files $uri $uri/ /index.html;
}
```

호스트 nginx 에 `root` · `try_files` 를 또 쓰면 **전부 404 가 된다.** 번들은 컨테이너 이미지
안에 있고 호스트 파일시스템에는 없기 때문이다. "리버스 프록시 + SPA" 예제는 대부분 정적
파일이 호스트에 있는 경우라 그대로 베끼면 여기서 깨진다 — 런북이 2-1 과 2-3 ② 에서 두 번
경고한다.

### 2-3. EC2 를 단정하지 않는다 — 2-2 가 현재 상태를 먼저 읽는다

접속 수단이 없으므로 "이미 이렇게 돼 있다" 를 하나도 쓰지 않았다. 대신 확인 명령과 분기다.

- `command -v nginx` · `systemctl is-active nginx` — 있는지부터
- `sudo ss -lntp | grep -E ':(8000|8001)[[:space:]]'` — 8001 만 있으면 기대 상태,
  **8000 이 이미 있으면 멈춘다** (같은 `listen`+`server_name` 블록을 하나 더 넣으면 nginx 는
  오류가 아니라 `conflicting server name` 경고만 내고 먼저 읽은 블록만 쓴다 — 파일은 늘었는데
  동작은 그대로인, 가장 알아채기 어려운 실패다)
- `grep -nE '^[[:space:]]*include' /etc/nginx/nginx.conf` — `conf.d` 레이아웃인지
  `sites-available`/`sites-enabled` 레이아웃인지. **둘 다인 경우까지 표로 나눴다**
- `sudo nginx -T | grep -nE 'listen[[:space:]]+8001|14001|13001'` — dev 설정이 실제로 어디
  있는지. 찾으면 그 디렉터리와 이름 규칙에 맞춘다. `pred-block-prod` 라는 이름은 **제안**이다

### 2-4. 무중단 반영과 되돌리기

`sudo nginx -t` 로 문법을 먼저 보고, 통과할 때만 `sudo systemctl reload nginx` 를 한다.
`reload` 는 마스터를 유지한 채 워커를 새로 띄우므로 기존 연결이 끊기지 않는다.
**`restart` 를 금지했다** — dev(8001)까지 함께 끊긴다.

되돌리기는 파일(경우 A) 또는 심링크(경우 B)를 지우고 다시 `nginx -t` → `reload` 다.
되돌린 뒤 8000 은 연결 거부, 8001 은 200 이어야 한다는 확인까지 적었다.

`sites-enabled` 에 백업본을 두지 말라는 경고도 넣었다 — Debian 계열의 include 는 보통
`sites-enabled/*` 로 **확장자를 가리지 않아** `*.bak` 도 함께 읽힌다.

### 2-5. PostgreSQL 노출 확인 (2-8)

`infra/compose/compose.yml` 의 `postgres` 서비스에는 `ports:` 가 없다. 그 전제가 깨지지
않았는지 두 명령으로 본다.

```bash
sudo ss -lntp | grep -E ':5432[[:space:]]' || echo "5432 리스너 없음 — 기대한 상태"
docker ps --format '{{.Names}}\t{{.Ports}}' | grep -i postgres
```

둘째 명령의 출력에 `->` 가 있으면(예: `0.0.0.0:5432->5432/tcp`) 어딘가에서 포트를 열어 준
것이다. `5432/tcp` 만 보이는 것이 기대 상태다.

---

## 3. server 블록 — 각 지시어를 그렇게 쓴 근거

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

| 지시어 | 근거 (저장소 파일·줄) |
|---|---|
| `listen 8000` | `infra/CI-CD.md:71-74` 포트 표 (prod 외부 Nginx 8000) · `infra/PROD-SETUP.md:16` |
| `server_name j15a503.p.ssafy.io` | `infra/PROD-SETUP.md:16` 의 공개 주소. 8000 에 이 블록 하나뿐이면 그 포트의 기본 서버도 겸한다 |
| `access_log` · `error_log` 분리 | dev 와 **같은 nginx** 를 쓴다 (`infra/CI-CD.md:69-76`). 기본 `combined` 포맷에 수신 포트가 없어 사후에 dev/prod 를 갈라낼 수 없다. **빼도 동작한다** — 런북에도 그렇게 적었다 |
| `location /api/v1/` | 백엔드 전역 프리픽스가 `api/v1` (`be/src/bootstrap.ts:30`). Swagger 문서 `/api/v1/docs` 도 이 안에 들어온다 (`be/src/main.ts:15,39`) |
| `proxy_pass http://127.0.0.1:13000` (**끝에 `/` 없음**) | `infra/compose/compose.prod.yml:3-4`. `/` 를 붙이면 매칭된 `/api/v1/` 이 잘려 나가 전부 404 가 된다 |
| `location /` → `127.0.0.1:14000` | `infra/compose/compose.prod.yml:5-6`. SPA 폴백은 `fe/nginx.conf:34-37` 가 이미 한다 |

### 넣지 않은 것과 그 근거

작업 지시대로 **백엔드가 클라이언트 주소를 필요로 하는지 먼저 확인했다.** `be/src` 전체에
`req.ip` · `x-forwarded-*` · `trust proxy` · IP 기반 rate limit 이 **한 건도 없다.** 그래서
프록시 헤더를 하나도 넣지 않았다.

| 흔히 붙이는 것 | 왜 뺐나 (확인한 것) |
|---|---|
| `X-Forwarded-For` · `X-Real-IP` | 읽는 곳이 없다. `be/src` grep 0건. `bootstrap.ts`(전체 56줄)에 `app.set('trust proxy')` 도 없다 |
| `X-Forwarded-Proto` | 같은 이유 + 0.1.0 은 평문 http 뿐이라 값이 늘 `http` 다 |
| `Host` | 백엔드가 Host 를 쓰지 않는다 — 리다이렉트를 내는 곳이 없고, Swagger 도 `addServer()` 없이 문서를 만들어(`be/src/main.ts:29-37`) 브라우저의 현재 오리진을 쓴다. CORS 가 보는 것은 Host 가 아니라 브라우저가 붙이는 `Origin` 이고 그 헤더는 프록시가 그대로 넘긴다. FE 컨테이너도 `server_name _;`(`fe/nginx.conf:23`) 라 Host 로 가리지 않는다 |
| `Upgrade` · `Connection` | 웹소켓·SSE 가 없다. `be/src`·`fe/src` grep 0건 (`@Sse` · `EventSource` · `WebSocket` · `event-stream`) |
| `client_max_body_size` | 파일 업로드가 없다. `FileInterceptor` · `multer` · `multipart` · `FormData` 0건. 기본 1m 으로 충분하다 |
| `proxy_read_timeout` | 요청 처리 중에 체인 확정을 기다리는 경로가 없다 — 인덱싱·확정 판정은 백그라운드 잡이다(`be/src/indexer/indexer.service.ts`). 기본 60초로 충분하다 |
| `root` · `try_files` | 넣으면 망가진다 (§2-2) |

> 런북에는 "나중에 백엔드가 클라이언트 IP 를 쓰게 되면 `X-Forwarded-For` 와 Express 의
> `trust proxy` 를 **함께** 넣는다. 한쪽만 넣으면 조용히 프록시의 주소가 기록된다" 는 한 줄을
> 남겼다.

### TLS 는 다루지 않았다

인증서 발급·갱신은 [S15P21A503-552](https://ssafy.atlassian.net/browse/S15P21A503-552) 의
몫이다. 2-9 에 **맞물려 바뀌는 것만** 두 줄로 적었다 — `listen 8000` 이 TLS 리스너로 바뀌고
인증서 지시어가 붙는 것, 공개 주소가 https 로 바뀌면 §1-3 의 `CORS_ORIGIN` 도 같이 맞춰야
한다는 것. FE 는 상대 경로를 쓰므로 재빌드는 필요 없다.

---

## 4. 확인하지 못해 경우를 나눠 쓴 지점

EC2 에 접속할 수 없으므로 아래는 **단정하지 않고** 확인 명령 + 분기로 썼다. 런북 2-10 에도
같은 목록이 있다.

| # | 확인 못 한 것 | 런북이 한 처리 |
|---|---|---|
| 1 | nginx 가 설치·기동돼 있는지 | 2-2 ① 이 `command -v nginx` · `systemctl is-active` 로 확인. 없으면 이 런북 범위 밖이라고 명시 |
| 2 | 설정 레이아웃 (`conf.d` vs `sites-available`) | 2-2 ③ 이 `nginx.conf` 의 include 를 읽어 **경우 A / 경우 B / 둘 다**로 표를 나눔. 2-4 가 경우별 절차를 따로 제공 |
| 3 | dev(8001) 설정이 실제로 있는지·어느 파일인지 | 2-2 ④ 가 `nginx -T` 로 찾게 함. 찾으면 그 디렉터리·이름 규칙에 맞추고, 못 찾으면 흉내 내지 말고 ③ 이 정한 쪽으로 가라고 씀. `pred-block-prod` 는 **제안**임을 명시 |
| 4 | 8000 을 이미 누가 듣고 있는지 | 2-2 ② 가 `ss -lntp` 로 확인. 이미 있으면 **멈추라**고 하고, 중복 server 블록이 조용히 무시되는 이유까지 설명 |
| 5 | 보안 그룹 8000 인바운드가 열려 있는지 | 2-0 에 전제로 적고, 2-6 증상 표에 "호스트 안에서는 되는데 외부만 실패 → 보안 그룹·DNS" 를 넣음 |
| 6 | SELinux 가 enforcing 인지 | 2-10 에 `getenforce` 와 `setsebool -P httpd_can_network_connect 1` 을 넣고, 증상이 **502 + `Permission denied`** 임을 적음 |
| 7 | IPv6 가 필요한지 | 2-10 에 "`listen 8000` 은 IPv4 만 받는다. AAAA 를 주는 환경이면 `listen [::]:8000;` 이 더 필요하다 — 확인하지 못했다" 로 남김 |
| 8 | 로그 로테이션이 새 로그 파일을 잡는지 | 2-10 에 적고, 2-3 주석에 "이 두 줄은 빼도 동작한다" 를 넣음 |
| 9 | prod 컨테이너가 떠 있는지 | 2-0 · 2-6 ① 에 "컨테이너를 아직 올리지 않았다면 여기서 실패하는 것이 정상" 이라고 씀 (컨테이너 기동은 S15P21A503-538) |

---

## 5. 검증 결과

### 실제로 한 것

| 확인 | 결과 |
|---|---|
| 포트가 실제 설정과 같은가 | `infra/compose/compose.prod.yml` — FE `127.0.0.1:14000` · BE `127.0.0.1:13000`. `infra/CI-CD.md:71-74` 표와 일치 |
| `/api/v1/` 이 백엔드 프리픽스와 같은가 | `be/src/bootstrap.ts:30` `setGlobalPrefix('api/v1')`. `compose.yml:29` 의 healthcheck 도 `/api/v1/health` 를 쓴다 |
| FE 가 상대 경로로 부르는가 | `fe/src/app/api/client.ts:7,106` + `infra/compose/fe.build.args` 의 `VITE_API_BASE_URL=` (빈 값) |
| SPA 폴백이 컨테이너에 있는가 | `fe/nginx.conf:34-37` |
| 백엔드가 클라이언트 주소를 읽는가 | **읽지 않는다.** `req.ip` · `x-forwarded` · `trust proxy` · rate limit grep 0건 |
| 웹소켓·SSE·업로드·쿠키가 있는가 | 전부 0건 |
| PostgreSQL 이 포트를 여는가 | `infra/compose/compose.yml` 의 `postgres` 에 `ports:` 없음 |
| §1 을 건드리지 않았는가 | `git diff -U0 infra/PROD-SETUP.md` → 변경 헝크가 **2개뿐**이다 — 25행(순서 표 상태 칸)과 488행 이후(2절 추가). 44~483행(§1)에 변경 없음 |
| 삭제된 줄 | 4줄 — 순서 표 2행과 2절 자리 표시자 3줄. 그 외 삭제 없음 |

### 실행하지 않은 것

- **`pnpm lint` · `pnpm typecheck`** — 변경이 `.md` 세 개뿐이라 두 명령의 대상이 아니다.
  `pnpm test` · `pnpm fe:build` 도 같은 이유로 실행하지 않았다.
- **런북의 명령 전부.** EC2 에 접속할 수단이 없다. nginx 문법 검사(`nginx -t`)도 해 보지
  못했다 — **server 블록의 문법은 눈으로만 확인한 것이다.** 2-5 ① 이 사람에게 그 검사를
  먼저 시키는 이유다.

---

## 6. 아직 안 끝난 것 · 남은 위험

### 6-1. 티켓 완료 기준과 대조하지 못했다

작업 지시의 "Jira 를 건드리지 마라" 를 따라 티켓 원문을 읽지 않았다. 이 문서의 산출물은
**작업 지시가 정한 것**이다. 완료 기준에 여기 없는 항목이 있으면 사람이 확인해야 한다.
534 에서도 *"완료 기준만 체크리스트로 쓰면 빠지는 것이 있다"* 는 일이 실제로 있었다.

### 6-2. EC2 에는 아직 아무것도 적용되지 않았다

이 티켓이 끝나도 `http://j15a503.p.ssafy.io:8000/` 은 열리지 않는다. 사람이 2-2 → 2-5 를
수행해야 하고, 화면이 실제로 뜨는 것은 컨테이너까지 올라간 뒤(S15P21A503-538)다.

### 6-3. 설정 파일 이름과 위치가 확정되지 않았다

`pred-block-prod` 는 제안이다. EC2 의 dev 설정을 본 뒤 실제 이름·위치가 정해지면 **런북의
2-4 를 그 값으로 고치는 것이 좋다.** 지금은 경우 A/B 두 벌이 남아 있다.

### 6-4. `access_log` 두 줄은 판단이 갈릴 수 있다

dev 와 prod 가 같은 nginx 를 쓰고 기본 포맷에 수신 포트가 없어 사후 구분이 불가능하다는 것이
근거다. 로테이션이 잡히는지 확인하지 못했으므로(§4 #8), 불필요하다고 판단되면 두 줄만 빼면
된다. 런북에도 "빼도 동작한다" 로 적어 두었다.

### 6-5. 502 가 났을 때 SELinux 를 먼저 의심해야 할 수 있다

배포판을 모른다. SELinux 가 enforcing 이면 설정이 완전히 맞아도 nginx 의 로컬 프록시 연결이
막혀 502 가 난다. 2-10 에 `getenforce` 와 해제 명령을 넣었지만 **이 환경에 해당하는지는
확인하지 못했다.**

### 6-6. 커밋하지 않았다

작업 지시대로 커밋·push·MR 을 하지 않았다. Jira 상태도 바꾸지 않았다.
