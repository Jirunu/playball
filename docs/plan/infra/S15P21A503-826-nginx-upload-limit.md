# S15P21A503-826 — nginx 가 1MB 를 넘는 업로드를 막아 NFT 사진 발행이 실패한다

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-826](https://ssafy.atlassian.net/browse/S15P21A503-826) (버그 · High) |
| 제목 | [INFRA] nginx 가 1MB 를 넘는 업로드를 막아 NFT 사진 발행이 실패한다 |
| 브랜치 | `bugfix/S15P21A503-826-nginx-upload-limit` (`origin/develop` `df17196d` 기준) |
| 담당 | 이현우 |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |
| 관련 티켓 | [S15P21A503-827](https://ssafy.atlassian.net/browse/S15P21A503-827) [FE] NFT 발행 오류 코드를 사전에 채우고 413 을 처리한다 (relates to · 이 티켓 범위 밖) |

**완료 기준 (티켓 원문)**

- dev·prod 에서 5MB 사진 업로드가 413 없이 백엔드에 도달한다
- 두 conf 에 `client_max_body_size` 가 있고 값이 5MB + multipart 오버헤드를 덮는다
- `infra/nginx/check-drift.sh` 로 저장소와 호스트가 같은 것을 확인한다
- `infra/PROD-SETUP.md:763` 의 "파일 업로드가 없다" 서술이 실제와 맞는다
- 1MB 를 넘는 사진으로 dev 에서 실제로 재현·확인한다

> ⚠️ 뒤의 세 개 중 **호스트 반영이 필요한 것**(드리프트 확인 · 실제 재현)은 이 작업에서
> 채울 수 없다. 사유는 §6 에 적는다.

---

## 1. 왜 이 작업이 필요한가

사진 한 장에 대해 **상한을 말하는 층이 셋**인데 값이 어긋나 있다.

| 층 | 위치 | 상한 | 넘으면 |
|---|---|---|---|
| FE (화면 사전 검사) | `fe/src/features/nft-cards/model/types.ts:138` `PHOTO_MAX_BYTES` | **5MB** | 전송 전에 화면에서 안내 |
| BE (multer) | `be/src/modules/nft/nft-image-upload.ts:31` `NFT_IMAGE_MAX_BYTES`, `:92` `limits.fileSize` | **5MB** | 413 + `NFT_IMAGE_TOO_LARGE` (JSON 오류 코드) |
| nginx | **어디에도 없다** | **1MB** (`client_max_body_size` 기본값) | 413 + nginx 기본 HTML. 요청이 BE 에 **도달조차 하지 않는다** |

가장 낮은 층이 가장 낮은 값을 갖고 있고, 그 층만 오류 코드를 주지 않는다. 결과적으로
**1~5MB 구간**은 화면이 통과시키고 → nginx 가 끊고 → BE 의 `NFT_IMAGE_TOO_LARGE` 가 오지
않아 FE 는 폴백 문구로 떨어진다. 사용자에게는 "5MB 까지 된다고 해놓고 이유 없이 실패" 로 보인다.

**왜 이렇게 됐나.** `infra/PROD-SETUP.md:763` 이

> \| `client_max_body_size` \| 파일 업로드가 없다. 기본 1m 으로 충분하다 \|

라며 **일부러 뺐다.** `-535` 시점(`FileInterceptor`·`multipart`·`FormData` 0건)에는 맞는
판단이었다. 그 뒤 NFT 사진 업로드(`-758`)가 들어왔는데 이 줄이 갱신되지 않았다.
**그 줄을 고치지 않으면 다음 사람이 이 표를 근거로 또 뺀다.**

## 2. 현재 상태 — 확인한 사실

- 저장소 conf 셋(`fe/nginx.conf` · `infra/nginx/pred-block-develop.conf` ·
  `infra/nginx/pred-block-prod.conf`) 에 `client_max_body_size` **0건**
- **호스트에도 없다.** 담당자가 `sudo nginx -T | grep client_max_body_size` 로 확인(2026-09-21).
  기본값 1MB
- **dev 도 nginx 를 거친다.** `pred-block-develop.conf:15` 가 `listen 8001`,
  `/api/v1/` → `127.0.0.1:13001`, `/` → `127.0.0.1:14001`. "8001 은 컨테이너 직결" 이 아니다
- BE 에서 멀티파트를 받는 라우트는 **NFT 발행 하나뿐**이다
  (`be/src` 전체에서 `FileInterceptor` 는 `nft-image-upload.ts:87` 한 곳)
- 업로드 요청 경로: `fe/src/features/nft-cards/api/nftMintsApi.ts:110` 이 `FormData` 를 만들어
  `POST /api/v1/users/:userId/nft-mints` 로 보낸다

## 3. 판단 — 세 가지를 여기서 정한다

### 판단 ① 값은 `6m` 으로 한다

**정확히 `5m` 은 안 된다.** `client_max_body_size` 가 보는 것은 파일 크기가 아니라
**요청 본문 전체**다. `5m` = 5,242,880 바이트인데, 5MB 파일을 멀티파트로 감싸면 여기에
boundary(브라우저는 보통 70자 안팎) · `Content-Disposition` · `Content-Type` · 종료 boundary
가 더해져 **대략 300바이트가 더 붙는다.** 정확히 `5m` 이면 딱 5MB 짜리 파일이 그 300바이트
때문에 413 이 된다 — 지금 고치려는 버그와 똑같은 모양으로.

**그렇다고 `10m` 처럼 크게 벌리지도 않는다.** 이유는 오버헤드가 아니라 **오류 메시지의 질**이다.

- nginx 의 413 은 본문 없는 기본 HTML 이다. 오류 **코드가 없다**
- BE 의 multer 는 같은 상황에서 `NFT_IMAGE_TOO_LARGE` 를 준다 — 화면이 "5MB 까지예요" 를
  띄울 수 있는 유일한 경로다
- 따라서 nginx 의 선은 BE 의 선보다 **바깥에 있되 멀지 않아야** 한다. 사용자가 실제로 자주
  걸리는 "조금 넘은 파일" 은 nginx 를 통과해 **BE 까지 가서 제대로 된 오류를 받아야** 한다

`6m` = 6,291,456 바이트. 5MB 위로 약 1MB 의 여유가 있다.

- 멀티파트 오버헤드(수백 바이트)보다 **세 자릿수 배** 크다 — ① 이 다시 일어날 수 없다
- 5~6MB 파일은 nginx 를 통과해 BE 의 `NFT_IMAGE_TOO_LARGE` 를 받는다
- 6MB 를 넘는 것만 nginx 가 끊는다. 그건 화면이 이미 막은 뒤라 정상 경로에서는 오지 않는다
- nginx 는 본문을 `client_body_temp_path` 에 버퍼링하므로 바깥 상한을 필요 이상으로 크게
  둘 이유가 없다

> 값을 바꿀 일이 생기면 **FE·BE 의 5MB 를 먼저 바꾸고 이 값을 그 위로** 맞춘다. 순서가
> 뒤집히면 이 티켓과 같은 상태가 된다.

### 판단 ② `fe/nginx.conf` 에는 **넣지 않는다**

업로드 POST 가 그 conf 를 **지나지 않는다.** 확인한 근거:

1. `fe/nginx.conf` 에는 `proxy_pass` 가 하나도 없다. `root /usr/share/nginx/html` 로
   정적 번들만 서빙한다 (`location /assets/` · `location /` → `try_files`)
2. 호스트 nginx 가 `/api/v1/` 을 **백엔드로 직접** 보낸다
   (`pred-block-prod.conf:50-51` → `127.0.0.1:13000`, `pred-block-develop.conf:20-21` → `13001`).
   FE 컨테이너(`14000`/`14001`, `compose.prod.yml:6`·`compose.dev.yml:6`)로는 `/` 만 간다
3. FE 는 API 를 **같은 오리진의 상대 경로**로 부른다 — `fe/src/app/api/client.ts:7` 의
   `BASE_URL` 이 `VITE_API_BASE_URL ?? ''` 이고 배포 빌드에서 그 값이 비어 있다
   (`infra/compose/fe.build.args`). 즉 `POST /api/v1/...` 는 브라우저 → 호스트 nginx →
   백엔드이고, FE 컨테이너를 거치지 않는다

넣어도 동작은 같지만 **아무 요청도 통과하지 않는 설정이 하나 늘어난다.** 나중에 읽는 사람이
"여기도 있으니 업로드가 여길 지나나 보다" 라고 오해할 여지만 만든다. 넣지 않는다.

### 판단 ③ `location /api/v1/` 안에 넣는다 (`server` 레벨이 아니라)

업로드가 가는 곳은 `/api/v1/` 하나뿐이다.

- `location /` 는 FE 정적 번들이다. 거기로 오는 큰 본문은 정상 요청이 아니다 — 1MB 기본값을
  유지하는 편이 맞다
- prod 의 80·8000 블록은 `301` 리다이렉트 전용이라 상한을 올릴 이유가 전혀 없다
- server 레벨에 두면 위 둘까지 함께 올라간다. **고치려는 경로에만** 거는 것이 최소 변경이다

줄 수도 같다 — 어느 쪽이든 conf 당 한 줄이다.

### 판단 ④ (추가로 발견) `PROD-SETUP.md` §4-6 의 conf 사본도 함께 고친다

계획 중에 찾은 것이다. §4-6 ② "최종 형태"(`PROD-SETUP.md:1397-1482`)에 prod conf **전문 사본**이
들어 있고, 그 사본은 *"이대로 `infra/nginx/pred-block-prod.conf` 에 쓰라"* 는 지시다.
정본만 고치면 이 사본이 낡고, **§2-3 이 표까지 만들어 경고한 바로 그 드리프트**(사본이 두 번
갈라졌다)가 세 번째로 일어난다. 사본의 `location /api/v1/` 에도 같은 한 줄을 넣는다.

## 4. 무엇을 할 것인가 — 파일 단위

| 파일 | 변경 |
|---|---|
| `infra/nginx/pred-block-prod.conf` | 443 블록의 `location /api/v1/` 에 `client_max_body_size 6m;` + 근거 주석. 파일 상단 주석 헤더에 이 티켓을 한 줄 추가 |
| `infra/nginx/pred-block-develop.conf` | `location /api/v1/` 에 같은 한 줄 + 근거 주석 |
| `infra/PROD-SETUP.md` §2-3 (`:763`) | "안 넣는 것" 표의 `client_max_body_size` 줄을 **지우지 않고**, 언제·왜 뒤집혔는지를 남기는 방식으로 고친다 (선례: `fe/src/features/raffle-events/lib/validateCreateForm.ts:155-168` 이 `S15P21A503-808` 에서 쓴 "⚠️ 이 항목은 한 번 뒤집혔다" 서술) |
| `infra/PROD-SETUP.md` §4-6 ② | conf 사본의 `location /api/v1/` 에 같은 한 줄 (판단 ④) |

주석에는 **세 층의 값과 그 관계**를 적는다. 세 곳이 어긋나서 난 사고이므로, conf 만 읽는
사람도 FE·BE 의 5MB 를 알아야 한다.

## 5. 검증

| 단계 | 확인 방법 |
|---|---|
| 문법 | `nginx -t` 는 **쓰지 않는다** — 이 기기에는 호스트 nginx 설정이 없고, 있어도 호스트 전체를 읽는다. docker 로 격리 검사를 시도하되 데몬이 없으면 "확인 못 함" 으로 적는다 |
| 눈 검사 | `git diff` 로 괄호·세미콜론·들여쓰기를 직접 읽는다. 추가되는 것은 지시어 한 줄 + `#` 주석뿐이라 블록 구조가 바뀌지 않는다 |
| 값 | `6m` > 5MB + multipart 오버헤드 임을 계산으로 확인 (§3 ①) |
| 사본 일치 | `PROD-SETUP.md` §4-6 사본과 정본 conf 의 해당 블록이 같은지 대조 |
| lint·typecheck | **대상이 아니다.** 바뀌는 것은 nginx conf 와 마크다운뿐이다. 결과 문서에 그 사실을 적는다 |

## 6. 하지 않을 것

- ⚠️ **호스트에 반영하지 않는다.** SSH 도 `sudo` 도 쓰지 않는다. 저장소 변경까지만 하고,
  담당자가 호스트에 적용할 절차를 결과 문서에 적는다 (`infra/nginx/README.md` 의 절차)
- ⚠️ **FE·BE 의 5MB 를 바꾸지 않는다.** 이 티켓은 nginx 만 올린다
- `fe/nginx.conf` 를 건드리지 않는다 (판단 ②)
- `location /` · 80 · 8000 블록의 상한을 바꾸지 않는다 (판단 ③)
- FE 의 413 처리·오류 문구는 `S15P21A503-827` 이다. 손대지 않는다
- 커밋·push·MR 을 하지 않는다

## 7. 열린 질문 / 보고만 하는 것

1. **`PROD-SETUP.md` 의 코드 펜스가 깨져 있다.** §4-6 ② 의 conf 사본(`:1397`)에 **여는
   펜스가 없고** `:1483` 에 닫는 펜스만 있다. 파일 전체 ` ``` ` 개수도 197 로 홀수다.
   이 티켓과 무관한 기존 결함이므로 **보고만 하고 고치지 않는다.**
2. **dev 가 평문(8001)인 것은 그대로다.** `infra/nginx/README.md` 가 이미 별도 판단거리로
   남겨 둔 것이고 이 티켓 범위가 아니다.
