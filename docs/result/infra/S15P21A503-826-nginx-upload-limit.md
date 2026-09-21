# S15P21A503-826 결과 — nginx 업로드 본문 상한

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-826](https://ssafy.atlassian.net/browse/S15P21A503-826) (버그 · High) |
| 브랜치 | `bugfix/S15P21A503-826-nginx-upload-limit` (`origin/develop` `df17196d` 기준) |
| 계획서 | [`docs/plan/infra/S15P21A503-826-nginx-upload-limit.md`](../../plan/infra/S15P21A503-826-nginx-upload-limit.md) |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |

**한 줄 요약** — 두 정본 nginx conf 의 `location /api/v1/` 에 `client_max_body_size 6m;` 을
넣고, "업로드가 없으니 이 지시어는 안 넣는다" 고 적혀 있던 `PROD-SETUP.md` 의 근거 줄을
**지우지 않고 뒤집었다.**
🔴 **호스트에는 아직 반영되지 않았다.** 담당자가 §5 의 절차를 직접 돌려야 실제로 고쳐진다.

---

## §0 개념 정리 — 이 문서에 계속 나오는 것

| 용어 | 뜻 |
|---|---|
| **`client_max_body_size`** | nginx 가 받아 줄 **요청 본문의 최대 크기**. 넘으면 nginx 가 `413 Request Entity Too Large` 를 내고 **요청을 뒤로 보내지 않는다.** 지시어를 아예 안 적으면 기본값은 **1m** 이다 |
| **정본(定本)** | 그 설정의 "진짜" 사본. 이 저장소에서는 `infra/nginx/*.conf` 가 정본이고 EC2 호스트의 `/etc/nginx/sites-enabled/*` 는 그 복사본이다. 규칙은 [`infra/nginx/README.md`](../../../infra/nginx/README.md) |
| **드리프트(drift)** | 정본과 호스트 파일이 갈라진 상태. [`infra/nginx/check-drift.sh`](../../../infra/nginx/check-drift.sh) 가 `diff -u` 로 **주석까지 포함해 바이트 단위로** 비교한다 |
| **멀티파트(multipart)** | 파일을 HTTP 로 올릴 때 쓰는 본문 형식. 파일 바이트 앞뒤로 boundary 문자열과 헤더가 붙는다 — **본문은 파일보다 항상 크다** |

> 🔴 **저장소를 고쳐도 호스트에는 아무 일도 일어나지 않는다.** Jenkins 도 배포 스크립트도
> 이 파일들을 호스트에 복사하지 않는다. 이 문서의 §5 가 그래서 있다.

## 1. 무엇이 문제였나 — 세 층이 어긋나 있었다

사진 한 장을 올릴 때 "몇 MB 까지 되는가" 를 말하는 곳이 셋인데, 값이 서로 달랐다.

```
 브라우저                호스트 nginx                    백엔드 컨테이너
┌──────────────┐      ┌──────────────────────┐      ┌──────────────────────┐
│ FE 사전 검사  │      │ client_max_body_size │      │ multer limits        │
│    5MB       │ ──▶  │   (없음) → 기본 1MB   │ ──▶  │  .fileSize = 5MB     │
│              │      │        🔴 여기        │      │                      │
└──────────────┘      └──────────────────────┘      └──────────────────────┘
      통과                  413 으로 끊김                 도달하지 못함
```

| 층 | 위치 | 상한 | 넘었을 때 나오는 것 |
|---|---|---|---|
| FE (화면 사전 검사) | `fe/src/features/nft-cards/model/types.ts:138` `PHOTO_MAX_BYTES` | 5MB | 전송 전에 화면 안내 |
| **nginx** | **어디에도 없었다** | **1MB (기본값)** | **오류 코드 없는 413 HTML** |
| BE (multer) | `be/src/modules/nft/nft-image-upload.ts:31` `NFT_IMAGE_MAX_BYTES` · `:92` `limits.fileSize` | 5MB | 413 + `NFT_IMAGE_TOO_LARGE` (JSON 코드) |

**가장 낮은 층이 가장 낮은 값을 갖고 있었고, 그 층만 오류 코드를 주지 않는다.** 그래서
증상이 사용자에게 틀리게 보였다.

- **1~5MB 구간**: 화면은 "5MB 까지 된다" 며 통과시키고 → nginx 가 끊고 → BE 의
  `NFT_IMAGE_TOO_LARGE` 가 오지 않아 FE 가 폴백 문구로 떨어진다. 사용자에게는
  **"된다고 해놓고 이유 없이 실패"** 로 보인다
- **dev 도 똑같았다.** `:8001` 은 컨테이너 직결이 아니라 nginx 가 그 포트로 listen 한다
  (`pred-block-develop.conf` 의 `listen 8001`, `/api/v1/` → `13001`, `/` → `14001`)

**왜 이렇게 됐나.** `infra/PROD-SETUP.md` 의 "관습으로 붙이지만 안 넣는 것" 표에
*"`client_max_body_size` — 파일 업로드가 없다. 기본 1m 으로 충분하다"* 가 있었다.
`-535` 시점에는 **사실이었다**(저장소 전체에 `FileInterceptor`·`multer`·`multipart`·
`FormData` 0건). 그 뒤 NFT 사진 발행(`-758`)이 들어오면서 전제가 사라졌는데 **그 줄이
갱신되지 않았다.**

## 2. 구조 — 무엇을 어디에 넣었나

```
infra/
├── nginx/
│   ├── pred-block-prod.conf      ← 443 블록 location /api/v1/ 에 1줄 + 근거 주석
│   ├── pred-block-develop.conf   ← location /api/v1/ 에 1줄 + 근거 주석
│   ├── README.md                 (변경 없음 — 적용 절차의 출처)
│   └── check-drift.sh            (변경 없음)
└── PROD-SETUP.md                 ← §2-3 의 "안 넣는 것" 표 뒤집기 + §4-6 conf 사본 동기화

fe/nginx.conf                     ← 🔴 일부러 건드리지 않았다 (§3-3)
fe/ · be/ 의 5MB 상수              ← 건드리지 않았다 (이 티켓은 nginx 만 올린다)
```

| 파일 | 줄 | 넣은 것 |
|---|---|---|
| `infra/nginx/pred-block-prod.conf` | `:83` | `client_max_body_size 6m;` (443 블록 `location /api/v1/`) |
| `infra/nginx/pred-block-prod.conf` | `:6-7` | 파일 헤더의 변경 이력에 `-826` 추가 |
| `infra/nginx/pred-block-develop.conf` | `:38` | `client_max_body_size 6m;` |
| `infra/nginx/pred-block-develop.conf` | `:5` | 파일 헤더에 `-826` 한 줄 |
| `infra/PROD-SETUP.md` | `:765` · `:768-787` | §2-3 "안 넣는 것" 표의 해당 줄을 취소선 + "뒤집혔다" 로 바꾸고, 아래에 경위 블록 추가 |
| `infra/PROD-SETUP.md` | `:1446` | §4-6 ② "최종 형태" 의 conf 사본에도 같은 줄 |

## 3. 코드 — 왜 그렇게 썼나

### 3-1. 값은 `6m` 이다 — `5m` 도 `10m` 도 아니다

**`5m` 은 아슬아슬해서 안 된다.** `client_max_body_size` 가 보는 것은 파일 크기가 아니라
**요청 본문 전체**다. 5MB 파일을 멀티파트로 감싸면 boundary(브라우저는 보통 70자 안팎),
`Content-Disposition`, `Content-Type`, 종료 boundary 로 **대략 수백 바이트**가 더 붙는다.
`5m` = 5,242,880 바이트이므로 **딱 5MB 짜리 파일이 그 수백 바이트 때문에 413** 이 된다 —
지금 고치려던 버그와 똑같은 모양으로.

**`10m` 처럼 크게 벌리지도 않았다. 이유는 오버헤드가 아니라 오류 메시지의 질이다.**

- nginx 의 413 은 오류 코드가 없는 기본 HTML 이다
- 같은 상황에서 `NFT_IMAGE_TOO_LARGE` 를 주는 것은 **BE 의 multer 뿐**이다. 화면이
  "사진 크기는 5MB 까지예요" 를 정확히 띄울 수 있는 유일한 경로다
- 따라서 nginx 의 선은 BE 의 선보다 **바깥에 있되 멀지 않아야** 한다. 사용자가 실제로 자주
  걸리는 "조금 넘긴 파일" 은 nginx 를 통과해 **BE 까지 가서 제대로 된 오류를 받아야** 한다

`6m` = 6,291,456 바이트. 5MB 위로 약 1MB 여유다.

| 확인 | `6m` 의 결과 |
|---|---|
| 멀티파트 오버헤드(수백 바이트) | 여유가 그보다 **세 자릿수 배** 크다 — 위 실수가 다시 일어날 수 없다 |
| 5MB 짜리 정상 사진 | 통과한다. BE 까지 간다 |
| 5~6MB 사진 (화면을 우회해 API 를 직접 부른 경우) | 통과해서 **BE 의 `NFT_IMAGE_TOO_LARGE`** 를 받는다 |
| 6MB 초과 | nginx 가 끊는다. 화면이 이미 막은 뒤라 정상 경로에서는 오지 않는다 |
| 버퍼링 비용 | nginx 는 본문을 `client_body_temp_path` 에 쓴다. 바깥 상한을 필요 이상 키울 이유가 없다 |

> 이 순서는 conf 주석에도 적어 두었다 — **값을 바꿀 일이 생기면 FE·BE 의 5MB 를 먼저 바꾸고
> nginx 값을 그 위로 맞춘다.** 순서가 뒤집히면 `-826` 과 같은 상태가 된다.

### 3-2. `server` 가 아니라 `location /api/v1/` 안에 넣었다

업로드가 가는 경로가 **하나뿐**이기 때문이다.

- `be/src` 전체에서 `FileInterceptor` 는 `be/src/modules/nft/nft-image-upload.ts:87` 한 곳이다.
  다른 멀티파트 라우트가 없다
- `location /` 은 FE 정적 번들이다. 거기로 오는 큰 본문은 정상 요청이 아니므로 1MB 기본값을
  그대로 둔다
- prod 의 80·8000 블록은 `301` 리다이렉트 전용이라 상한을 올릴 이유가 전혀 없다
- server 레벨에 두면 위 셋까지 함께 올라간다. **줄 수는 똑같은데 범위만 넓어진다**

### 3-3. `fe/nginx.conf` 에는 **넣지 않았다** — 업로드가 그 파일을 지나지 않는다

계획 단계에서 실제로 경로를 따라가 확인했다.

1. **`fe/nginx.conf` 에는 `proxy_pass` 가 하나도 없다.** `root /usr/share/nginx/html` 로
   정적 번들만 서빙한다 (`location /assets/` 와 `location /` → `try_files`)
2. **호스트 nginx 가 `/api/v1/` 을 백엔드로 직접 보낸다** —
   `pred-block-prod.conf` → `127.0.0.1:13000`, `pred-block-develop.conf` → `127.0.0.1:13001`.
   FE 컨테이너(`compose.prod.yml:6` 의 `14000`, `compose.dev.yml:6` 의 `14001`)로는 `/` 만 간다
3. **FE 는 API 를 같은 오리진의 상대 경로로 부른다** — `fe/src/app/api/client.ts:7` 의
   `BASE_URL` 이 `VITE_API_BASE_URL ?? ''` 이고 배포 빌드에서 그 값이 비어 있다
   (`infra/compose/fe.build.args`). 업로드는
   `fe/src/features/nft-cards/api/nftMintsApi.ts` 가 `FormData` 로 만들어
   `POST /api/v1/users/:userId/nft-mints` 로 보낸다

즉 업로드 POST 는 **브라우저 → 호스트 nginx → 백엔드**이고 FE 컨테이너를 거치지 않는다.
넣어도 동작은 같지만 **아무 요청도 통과하지 않는 설정이 하나 늘어난다.** 나중에 읽는 사람이
"여기에도 있으니 업로드가 여길 지나나 보다" 라고 오해할 여지만 만들어서 넣지 않았다.

### 3-4. `PROD-SETUP.md` 의 근거 줄은 **지우지 않고 뒤집었다**

지우면 다음 사람이 같은 근거로 같은 판단을 처음부터 다시 한다. 그래서
`fe/src/features/raffle-events/lib/validateCreateForm.ts:155-168` 이 `S15P21A503-808` 에서 쓴
방식 — *"⚠️ 이 항목은 한 번 뒤집혔다. 그때는 맞았고, 언제·무엇 때문에 바뀌었다"* — 을 그대로 썼다.

- 표의 줄은 남기되 **취소선**을 긋고 "🔴 뒤집혔다. 지금은 `6m` 을 넣는다" 를 붙였다
- 표 아래에 경위 블록을 놓았다: `-535` 시점에는 맞는 말이었다는 사실, `-758` 이 전제를
  없앴다는 사실, 어떤 증상이 났는지, 지금 값이 어디에 있는지
- **값의 정본은 표가 아니라 conf 라는 것**을 마지막 줄에 명시했다

### 3-5. §4-6 의 conf 사본도 함께 고쳤다 (계획에 없던 것 → 계획서에 추가)

`PROD-SETUP.md` §4-6 ② "최종 형태"(`:1420-1509`)에 prod conf **전문 사본**이 들어 있다.
그 사본은 *"이대로 `infra/nginx/pred-block-prod.conf` 에 쓰라"* 는 지시다.

정본만 고치면 이 사본이 낡는다. **같은 문서의 §2-3 이 표까지 만들어 경고한 바로 그
드리프트**(문서 안 사본이 정본에 뒤처져 두 번 갈라졌다)가 세 번째로 일어나는 것이라,
사본의 `location /api/v1/` 에도 같은 한 줄과 한 줄짜리 포인터 주석을 넣었다.

## 4. 검증 결과

| 항목 | 명령 / 방법 | 결과 |
|---|---|---|
| nginx 문법 (격리) | `docker run --rm -v .../infra/nginx:/etc/nginx/sites-enabled:ro nginx:alpine nginx -t` | 🔴 **확인 못 함.** 이 기기에 docker **클라이언트만** 있고 데몬이 없다 — `failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine ... The system cannot find the file specified` |
| nginx 문법 (호스트) | `nginx -t` | **의도적으로 실행하지 않았다.** 호스트 설정 전체를 읽는 명령이고, 이 작업은 호스트에 접속하지 않는다 |
| 중괄호 균형 | 주석 제거 후 `{` / `}` 개수 비교 | dev `3 : 3`, prod `7 : 7` — 일치 |
| 세미콜론 | 주석 제거 후 `;` 로도 `{`·`}` 로도 끝나지 않는 줄 검색 | 두 파일 모두 **0건** |
| diff 눈 검사 | `git diff` 전문 확인 | 추가된 것은 지시어 **한 줄**과 `#` 주석뿐이다. 블록 구조·들여쓰기(8칸, 주변과 동일)가 바뀌지 않았다 |
| 값 계산 | 5MiB = 5,242,880 / 6MiB = 6,291,456 | 여유 1,048,576 바이트 ≫ 멀티파트 오버헤드(수백 바이트) |
| 사본 일치 | §4-6 사본과 정본 conf 의 `location /api/v1/` 대조 | 같은 위치에 같은 지시어 |
| 상한 3층 | `grep -rn client_max_body_size infra/ fe/nginx.conf` | 정본 2건 + 문서 사본 1건. `fe/nginx.conf` 0건(의도) |

**`pnpm lint` · `pnpm typecheck` 는 실행하지 않았다 — 이 티켓의 대상이 아니다.**
바뀐 파일은 nginx conf 둘과 마크다운 하나뿐이다. TypeScript 도 ESLint 대상 파일도 건드리지
않았으므로 두 명령은 이 변경에 대해 아무것도 검사하지 않는다.

## 5. 🔴 담당자가 호스트에 적용하는 절차

**여기까지는 저장소만 바뀌었다. 호스트의 nginx 는 아직 1MB 그대로다.**
아래는 [`infra/nginx/README.md`](../../../infra/nginx/README.md) 의 절차를 이 변경에 맞춰
옮긴 것이다 — **그 README 가 정본이고, 어긋나면 README 를 따른다.**

### 5-0. 저장소 체크아웃을 어디서 얻나

EC2 의 체크아웃은 `/srv/pred-block/develop` **하나뿐이고 그것이 배포용**이다. 브랜치를 바꾸거나
인덱스를 더럽히면 수동 배포가 엉뚱한 코드를 본다.

**아직 `develop` 에 머지되기 전이라면** `git archive` 로 꺼내 쓴다 (인덱스·워킹트리를 건드리지
않는다).

```bash
cd /srv/pred-block/develop
git fetch -q origin bugfix/S15P21A503-826-nginx-upload-limit
TMP=$(mktemp -d)
git archive FETCH_HEAD infra/nginx | tar -x -C "$TMP"
cd "$TMP"          # 아래 절차를 이 디렉터리에서 돌린다
```

> ⚠️ **`git checkout <ref> -- infra/nginx/` 를 쓰지 않는다.** 인덱스에 `A` 로 staged 된 채
> 남고 `git checkout --` 도 `git clean` 도 그것을 치우지 못한다 (README 가 `-569` 에서 겪은 일).

**머지된 뒤라면** `cd /srv/pred-block/develop` 만 하고 바로 5-1 로 간다.

### 5-1. 복사 → 문법 검사 → 무중단 반영

```bash
# 1. 복사 — 호스트 파일명에는 .conf 를 붙이지 않는다. 파일 전체를 그대로 옮긴다
#    (주석 헤더를 빼면 check-drift.sh 가 매번 차이로 잡는다 — 바이트 단위 비교다)
sudo cp infra/nginx/pred-block-prod.conf    /etc/nginx/sites-enabled/pred-block-prod
sudo cp infra/nginx/pred-block-develop.conf /etc/nginx/sites-enabled/pred-block-develop

# 2. 문법 검사 — 통과할 때만 3번으로 간다. 출력을 끝까지 읽는다
sudo nginx -t

# 3. 무중단 반영 — restart 금지. 같은 nginx 를 쓰는 dev(8001)·prod 가 함께 끊긴다
sudo systemctl reload nginx
```

### 5-2. 확인

```bash
# ① 반영됐는가 — 실제로 로드된 설정에서 값을 본다 (두 줄이 나와야 한다)
sudo nginx -T | grep client_max_body_size

# ② 드리프트가 없는가 — OK 두 줄이 나와야 한다
cd /srv/pred-block/develop && bash infra/nginx/check-drift.sh
#   (호스트 파일 권한 때문에 읽지 못하면 sudo 를 붙여 다시 돌린다)

# ③ 포트가 그대로인가 — 80·443·8000·8001 넷이 모두 nginx 로 나와야 한다
sudo ss -lntp | grep -E ':(80|443|8000|8001)[[:space:]]'
```

> 🔴 **`check-drift.sh` 는 주석까지 비교한다.** 이번 변경의 대부분이 주석이므로,
> 두 파일 중 하나만 복사하면 다른 하나가 `DRIFT` 로 잡힌다. **둘 다 복사한다.**
>
> 아직 머지 전에 `git archive` 로 적용했다면, `check-drift.sh` 는 `/srv/pred-block/develop`
> (= `develop` 브랜치)의 파일과 비교하므로 **머지 전까지는 `DRIFT` 가 정상**이다.
> 머지 후 `git pull` 하고 다시 돌려 `OK` 를 확인한다.

### 5-3. 실제 동작 확인 (이 작업에서 못 한 것 — §6)

dev 에서 **1MB 를 넘는(그리고 5MB 를 넘지 않는) 사진**으로 NFT 발행을 실행해
413 이 나지 않고 발행이 접수(`201`, 상태 `GENERATING`)되는지 본다. 되돌리기는
`sudo nginx -t` → `sudo systemctl reload nginx` 로 이전 파일을 다시 올리는 것이다
(되돌릴 것은 git 에 있다 — `sites-enabled` 에 `.bak` 을 두지 않는다).

## 6. 🔴 아직 안 끝난 것 / 남은 위험

| 완료 기준 | 상태 |
|---|---|
| 두 conf 에 `client_max_body_size` 가 있고 값이 5MB + 오버헤드를 덮는다 | ✅ 충족 (`6m`) |
| `PROD-SETUP.md` 의 "파일 업로드가 없다" 서술이 실제와 맞는다 | ✅ 충족 (지우지 않고 뒤집었다) |
| dev·prod 에서 5MB 업로드가 413 없이 백엔드에 도달한다 | ❌ **미충족** |
| `check-drift.sh` 로 저장소와 호스트가 같은 것을 확인한다 | ❌ **미충족** |
| 1MB 를 넘는 사진으로 dev 에서 실제 재현·확인 | ❌ **미충족** |

**못 채운 셋은 전부 같은 이유다 — 이 작업은 호스트에 접속하지 않았다.** SSH 도 `sudo` 도 쓰지
않는 것이 이 작업의 조건이었다. 저장소 변경까지만 했고, §5 가 담당자가 돌릴 절차다.

다음도 같이 남는다.

1. 🔴 **저장소를 고쳐도 호스트에는 아무 일도 일어나지 않는다.** 자동 배포가 없다.
   **§5 를 돌리기 전까지 버그는 그대로 살아 있다.** "저장소를 고쳤으니 끝났다" 고 믿는 것이
   `infra/nginx/README.md` 가 경고하는 가장 흔한 사고다
2. **nginx 문법 검사를 하지 못했다** (docker 데몬 없음 · 호스트 `nginx -t` 미사용).
   중괄호·세미콜론·들여쓰기는 눈으로 확인했고 추가된 것이 지시어 한 줄과 주석뿐이지만,
   **`sudo nginx -t` 로 통과를 확인하기 전에는 `systemctl reload` 로 넘어가지 않는다**
3. **`6m` 이 실제 브라우저 멀티파트 오버헤드를 덮는지는 계산으로만 확인했다.** 여유가
   1MB 라 실측과 어긋날 여지는 사실상 없지만, 5-3 의 실제 업로드가 그것을 확정한다
4. **1~5MB 구간의 오류 문구는 여전히 폴백이다.** nginx 를 올려도 FE 는 BE 의
   `NFT_IMAGE_TOO_LARGE` 를 아직 개별 처리하지 않는다 —
   [S15P21A503-827](https://ssafy.atlassian.net/browse/S15P21A503-827) 의 범위다
5. **보고만 하고 고치지 않은 것 — `PROD-SETUP.md` 의 코드 펜스가 깨져 있다.**
   §4-6 ② 의 conf 사본(`:1420` 부터)은 **여는 ` ``` ` 없이 시작**하고 `:1510` 에 닫는 펜스만 있다.
   파일 전체 ` ``` ` 개수도 197 로 홀수다. 렌더링이 그 아래로 어긋난다.
   **이 티켓과 무관한 기존 결함이라 손대지 않았다.** 별도 티켓이 필요하다
6. **dev(8001)는 여전히 평문이다.** `infra/nginx/README.md` 가 이미 별도 판단거리로 남겨 둔
   것이고 이 티켓 범위가 아니다
