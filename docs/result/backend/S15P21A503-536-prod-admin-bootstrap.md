# S15P21A503-536 결과 — prod 최초 관리자는 "평범하게 가입하고 role 한 칸만 올린다"

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-536](https://ssafy.atlassian.net/browse/S15P21A503-536) prod 최초 관리자 계정 생성 경로 마련 |
| 브랜치 | `docs/S15P21A503-536-prod-admin-bootstrap` (base `origin/develop` = `fdbb481`) |
| 계획서 | [`docs/plan/backend/S15P21A503-536-prod-admin-bootstrap.md`](../../plan/backend/S15P21A503-536-prod-admin-bootstrap.md) |
| 담당 | 이현우 |

**한 줄 결과** — **코드를 한 줄도 만들지 않았다.** 관리자는 일반 사용자와 똑같이 가입 화면으로
계정을 만들고, 그 다음 prod postgres 컨테이너 안에서 `users.role` 한 칸을 `'ADMIN'` 으로
올린다. 쓰기는 **UPDATE 한 문장**뿐이라 기존 데이터를 지울 여지가 구조적으로 없다.
§4 의 런북이 명령·검증·실패 시 대응을 모두 담고 있다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것들

| 말 | 뜻 |
|---|---|
| **부트스트랩 (bootstrap)** | 빈 시스템에 "첫 번째 것" 을 넣는 일. 여기서는 **관리자가 없는 DB 에 첫 관리자를 만드는 것**이다. 관리자를 만드는 화면은 관리자만 쓸 수 있으므로, 첫 번째만은 시스템 바깥에서 넣어야 한다 |
| **`users.role`** | 권한을 담은 `VARCHAR(20)` 한 칸. 기본값 `'USER'`. 값이 정확히 `'ADMIN'` 일 때만 관리자다 |
| **마이그레이션 이미지** | `be/Dockerfile` 의 `migration` 스테이지. 배포 때 한 번 돌고 사라지는 컨테이너로, **`prisma migrate deploy` 하나만** 실행한다. 스키마만 만들고 데이터는 넣지 않는다 |
| **`seed.ts`** | 로컬 개발용 시드. **실행할 때마다 7개 테이블을 비운다.** prod 에서 쓰면 안 되는 이유가 이것이다 |
| **scrypt 해시** | 비밀번호 저장 형식. `scrypt$16384$8$1$<salt>$<hash>`. 손으로 만들 수 없다 |
| **지갑 챌린지 (wallet challenge)** | 가입 때 "이 지갑이 정말 당신 것인가" 를 확인하는 절차. 서버가 논스를 주고(5분), 지갑이 그 문구에 서명하고, 서버가 서명자를 복구해 대조한다 |

### 문제를 한 문장으로

**관리자를 만들 수 있는 것은 관리자뿐인데, prod 에는 관리자가 없다.**

그리고 관리자가 없으면 경기(베팅 이벤트)를 등록할 수 없고, 경기가 없으면 사용자가 할 수 있는
일이 하나도 없다. 서비스가 통째로 정지한다.

---

## 1. 구조 — 무엇이 어디에 있나

**새로 만든 파일은 문서 둘뿐이다.**

```
docs/
├── plan/backend/S15P21A503-536-prod-admin-bootstrap.md     ★ 신규  계획서
└── result/backend/S15P21A503-536-prod-admin-bootstrap.md   ★ 신규  이 문서 (런북 포함)
```

절차가 건드리는 것은 prod 서버에 이미 돌고 있는 컨테이너들이다.

```
EC2 (prod)
│
├─ pred-block-prod-frontend-1   ← ① 여기 가입 화면으로 계정을 만든다
│     127.0.0.1:14000 → 호스트 nginx
│
├─ pred-block-prod-backend-1    ← ② 가입 요청을 받아 scrypt 해시를 만들고 users 에 INSERT
│     127.0.0.1:13000 → /api/v1/*
│
└─ pred-block-prod-postgres-1   ← ③ 여기 들어가 role 한 칸을 UPDATE
      포트 공개 없음. compose 네트워크 안에서만 닿는다
```

| 단계 | 누가 쓰는가 | 무엇을 바꾸는가 |
|---|---|---|
| ① 가입 | 사람 (브라우저 + MetaMask) | `users` 에 행 하나가 **생긴다** (`role='USER'`) |
| ② 승격 | 사람 (`docker exec` + psql) | 그 행의 `role` 한 칸이 **바뀐다** |
| ③ 검증 | 사람 | 아무것도 바꾸지 않는다 (SELECT · GET) |

**지우는 단계가 없다.** 티켓의 "기존 데이터를 지우지 않는다" 는 절차의 성질 자체로 만족한다.

---

## 2. 왜 이 방법인가 — 근거가 된 코드

### 2-1. `role` 을 바꾸는 코드가 저장소에 하나도 없다

`be/src` 전체에서 `role` 은 **읽기(`select`)와 비교에만** 나온다. UPDATE 하는 곳이 없다.
그래서 "API 로 승격" 이라는 선택지는 존재하지 않는다 — **DB 직접 쓰기가 유일한 수단이다.**

### 2-2. 관리자 판정이 비교하는 값 — 정확히 대문자 `'ADMIN'`

| 위치 | 비교문 |
|---|---|
| `be/src/common/auth/admin.guard.ts:14,33` | `const ADMIN_ROLE = 'ADMIN'` → `request.user?.role !== ADMIN_ROLE` 이면 403 |
| `be/src/modules/kbo-games/event-creation.worker.ts:45,145` | `const ADMIN_ROLE = 'ADMIN'` → `where: { role: ADMIN_ROLE }` |
| `fe/src/app/components/AdminRouteGuard.tsx:21` | `user?.role !== 'ADMIN'` 이면 "관리자만 접근할 수 있습니다." |

셋 다 **정확히 일치 비교**다. 🔴 `admin`·`Admin`·`ADMIN ` (뒤 공백) 은 전부 통하지 않는다.
DB 에 넣을 값은 **다섯 글자 `ADMIN`** 뿐이다.

### 2-3. 관리자가 없으면 자동 이벤트 생성 워커가 회차를 통째로 버린다

`be/src/modules/kbo-games/event-creation.worker.ts:143-155`

```ts
const admin = await this.prisma.user.findFirst({
  where: { role: ADMIN_ROLE },
  orderBy: { id: 'asc' },
  select: { id: true },
});

if (admin === null) {
  this.logger.error(`관리자 계정이 없어 이벤트를 만들지 못한다 — 대상 ${games.length}경기`);
  return { created: 0, failed: games.length };
}
```

워커는 관리자 계정을 **`createdBy` FK 를 채우기 위해서만** 쓴다. `id` 오름차순으로 첫
관리자를 잡으므로, **이 절차로 만든 계정이 곧 워커가 쓰는 계정**이 된다.

> 위 로그 문구는 부트스트랩이 아직 안 됐는지 판단하는 **가장 빠른 신호**다.
> BE 로그에 이 줄이 반복되면 관리자가 없는 것이다.

### 2-4. 비밀번호는 직접 만들 수 없다 — 그래서 가입 API 를 쓴다

`be/src/modules/auth/password.ts` 가 만드는 형식은 이것이다.

```
scrypt$16384$8$1$<base64 salt>$<base64 hash>
```

bcrypt 도 argon2 도 아니라 어떤 온라인 도구로도 만들 수 없다. 손으로 INSERT 하려면
이 함수를 실행해야 하고, **포맷이 어긋나도 에러가 나지 않는다 — 가입은 성공하고
로그인만 안 된다.** (`be/prisma/seed.ts` 머리말이 같은 함정을 기록해 두었다.)

가입 API 를 태우면 서비스가 실제로 쓰는 그 함수가 그대로 돈다. 어긋날 수가 없다.

### 2-5. 지갑은 가입에 필수지만, 관리자 업무에는 쓰이지 않는다

- `SignUpRequestDto` 가 `walletAddress`·`nonce`·`walletSignature` 를 **모두 필수**로 받는다.
  `users.walletAddress` 도 `NOT NULL UNIQUE VARCHAR(42)` 다 → **지갑 없이 가입은 불가능하다**
- 반면 관리자가 경기를 등록할 때 온체인 전송은 서버가 들고 있는 `CHAIN_ADMIN_PRIVATE_KEY`
  로 나간다 (`be/src/clients/chain/admin-tx.module.ts:37`). 관리자 **본인**의 지갑은
  `createdBy` FK 외에 쓰이는 곳이 없다 (`betting-events.service.ts:908`)
- 가입 서명은 네트워크를 가리지 않는다. `SignupSignatureStep.tsx` 는 `signMessage` 만
  부르고 `networkGuard` 를 부르지 않는다 → **Amoy 가 지갑에 등록돼 있지 않아도 가입은 된다**

정리하면 **관리자에게도 지갑은 필요하다. 다만 잔액도 가스도 필요 없고, 서명 한 번만 하면 된다.**

### 2-6. 승격은 재로그인이 필요 없다. 다만 브라우저는 새로고침해야 한다

`be/src/modules/auth/auth.service.ts:335-353` 의 `authenticate()` 는 **매 요청마다 DB 에서
`role` 을 다시 읽는다.** 토큰에는 `sub` 과 `tokenVersion` 만 들어 있다
(`access-token.ts`). 그래서 UPDATE 즉시 다음 API 요청부터 관리자로 인정된다 —
토큰을 재발급할 필요가 없다.

반면 프론트는 `AuthProvider.tsx:29-56` 이 **앱이 뜰 때 한 번만** `/auth/session` 을
불러 화면 상태에 담아 둔다. 그래서 **브라우저는 새로고침(F5)이 필요하다.**

### 2-7. 컬럼 이름이 camelCase 다 — 큰따옴표가 필수다

`be/prisma/migrations/20260831060349_erd_v43/migration.sql:11-27`

```sql
CREATE TABLE "users" (
    "id" BIGSERIAL NOT NULL,
    "loginId" VARCHAR(50) NOT NULL,
    "passwordHash" VARCHAR(255) NOT NULL,
    "role" VARCHAR(20) NOT NULL DEFAULT 'USER',
    ...
```

PostgreSQL 은 **따옴표 없는 식별자를 소문자로 접는다.** `WHERE loginId = '...'` 는
`column "loginid" does not exist` 로 실패한다. 🔴 **반드시 `WHERE "loginId" = '...'` 다.**
(`role` 은 전부 소문자라 따옴표가 없어도 된다.)

### 2-8. prod postgres 는 호스트에 노출되지 않는다

`infra/compose/compose.yml` 의 `postgres` 서비스에는 `ports` 선언이 없다. 그래서 EC2
호스트에서도 `psql -h localhost` 로 닿지 않는다 — **컨테이너 안으로 들어가야 한다.**
prod 프로젝트 이름은 `pred-block-prod` 이므로(`compose.prod.yml` 의 `name:`)
컨테이너 이름은 `pred-block-prod-postgres-1` 이다.

자격증명은 컨테이너 환경변수 `POSTGRES_USER`/`POSTGRES_DB` 에 이미 들어 있다
(`compose.yml` 의 `environment:`). **아래 런북은 그 변수를 컨테이너 안에서 참조하므로
비밀번호가 호스트 셸이나 히스토리에 남지 않는다.**

---

## 3. 버린 방법과 버린 이유

| 버린 방법 | 이유 |
|---|---|
| **`pnpm seed` 실행** | 실행할 때마다 7개 테이블을 **비운다.** 게다가 관리자 지갑이 hardhat 공개 니모닉(`test test ... junk`) 0번 계정이 된다 — 개인키를 전 세계가 안다 |
| **마이그레이션으로 관리자 INSERT** | 마이그레이션 추가가 이 티켓의 금지 사항이다. 그리고 비밀번호 해시가 저장소 이력에 영구히 남는다 |
| **BE 이미지에 부트스트랩 스크립트 추가** | ① "관리자를 만들려면 먼저 BE 를 재배포해야 한다" 는 선후관계가 생긴다 ② 스크립트가 지갑 주소를 **지어내야** 하는데, 아무도 개인키를 갖지 않는 주소가 `UNIQUE` 칸에 영구히 박힌다 ③ `role` 을 쓰는 경로가 애플리케이션 안에 생기면 그 경로 자체가 권한 상승 표면이 된다 |
| **부팅 시 `ADMIN` 이 없으면 자동 생성** | 관리자 **평문 비밀번호**를 `/etc/pred-block/prod.env` 에 상시 보관해야 한다. 재시작마다 도는 자동 쓰기 경로도 부담이다 |
| **마이그레이션 이미지로 스크립트 실행** | 그 이미지는 `pnpm generate` 를 돌리지 않아 `src/generated/prisma` 가 없다 (`be/Dockerfile` 의 `migration` 스테이지는 `development-deps` + `COPY be/ be/` 뿐이고, `.dockerignore` 가 `**/generated/` 를 뺀다). **Prisma CLI 말고는 실행할 수 있는 것이 없다** |

**고른 값** — 가입 API + `UPDATE` 한 문장. 새 코드가 없어 재배포 없이 오늘 실행할 수 있고,
비밀번호·지갑·중복 검사를 서비스가 실제로 쓰는 코드가 그대로 처리한다.

---

## 4. 런북 — prod 최초 관리자 만들기

> **소요 시간** 약 10분. **필요한 것** EC2 셸 접근, 브라우저 + MetaMask, 관리자용 지갑 하나.
>
> 🔴 **이 절차는 관리자가 없을 때만 실행한다.** 0단계가 그것을 확인한다.

### 준비 — 관리자 계정 정보를 먼저 정해 둔다

가입 화면이 요구하는 값이다. 제약은 `be/src/modules/auth/dto/sign-up.request.dto.ts` 에서 온다.

| 항목 | 제약 | 권장 |
|---|---|---|
| 아이디 (`loginId`) | 1–50자, **대소문자 구분**, UNIQUE | `admin` |
| 비밀번호 | **8자 이상 + 영문 1자 이상 + 숫자 1자 이상** | 팀 비밀번호 관리소에 보관 |
| 닉네임 | 1–50자, UNIQUE | `관리자` |
| 주소 / 이메일 / 전화 | 1–255 / 이메일 형식 100자 / 1–20자. 인증 없음 | 아무 실제 값 |
| 지갑 | 이더리움 주소. **가입 후 변경 불가** | 🔴 **팀 공용 지갑을 새로 하나 만들어 쓴다.** 개인 지갑을 쓰면 그 사람이 빠질 때 회수할 수 없다 |

> 지갑에 잔액도 가스도 필요 없다. 가입 때 **서명 한 번**만 한다.
> `CHAIN_ADMIN_PRIVATE_KEY`(서버 핫월렛)의 지갑은 쓰지 않는다 — 가스비 지갑과 사용자
> 계정을 묶을 이유가 없다.

### 0단계 — 이미 관리자가 있는지 확인한다 (필수)

```bash
docker ps --filter name=pred-block-prod --format '{{.Names}}\t{{.Status}}'
```

`pred-block-prod-postgres-1` · `-backend-1` · `-frontend-1` 세 개가 보여야 한다.
이름이 다르면 아래 명령의 컨테이너 이름을 그 이름으로 바꾼다.

```bash
docker exec -i pred-block-prod-postgres-1 \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT id, "loginId", nickname, role FROM users WHERE role = 'ADMIN';
SQL
```

| 결과 | 판단 |
|---|---|
| `(0 rows)` | 관리자가 없다. **1단계로 간다** |
| 행이 하나 이상 | **이미 관리자가 있다. 여기서 끝낸다.** 더 만들지 않는다 |

### 1단계 — 가입 화면으로 계정을 만든다

1. 브라우저로 **배포된 prod 프론트엔드**를 연다
   (compose 는 `127.0.0.1:14000` 까지만 정한다. 그 앞 호스트 nginx 설정은 저장소에 없어
   공개 주소를 확인하지 못했다 — 인프라 담당에게 확인한다)
2. **회원가입** → 지갑 연결 → MetaMask 에서 관리자용 지갑 선택
3. **서명** 버튼 → MetaMask 서명 승인
   🔴 논스는 **5분**이면 만료된다. 만료되면 서명 단계를 다시 누르면 새로 발급된다
4. 준비 단계에서 정한 정보를 입력하고 제출
5. 가입 성공 후 **로그인해 본다.** 여기서 로그인이 되면 비밀번호 해시가 정상이다

DB 에 행이 생겼는지 확인한다 (`admin` 자리에 정한 아이디를 넣는다).

```bash
docker exec -i pred-block-prod-postgres-1 \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT id, "loginId", nickname, "walletAddress", role FROM users WHERE "loginId" = 'admin';
SQL
```

`role` 이 `USER` 인 행 하나가 보여야 한다.

### 2단계 — `role` 을 `ADMIN` 으로 올린다

🔴 **아래 블록을 통째로 복사해서 붙여넣는다.** `admin` 만 실제 아이디로 바꾸고
나머지는 한 글자도 고치지 않는다.

```bash
docker exec -i pred-block-prod-postgres-1 \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' <<'SQL'
BEGIN;

UPDATE users
   SET role = 'ADMIN'
 WHERE "loginId" = 'admin'
   AND role = 'USER'
RETURNING id, "loginId", nickname, role;

COMMIT;
SQL
```

**이 문장이 안전한 이유**

- `"loginId"` 는 **UNIQUE** 컬럼이다 → 이 `WHERE` 에 걸릴 수 있는 행은 **최대 하나**다
- `AND role = 'USER'` → 이미 관리자인 행은 건드리지 않는다. **다시 실행해도 안전하다**
- `RETURNING` → 무엇이 바뀌었는지 화면에 그대로 나온다
- `BEGIN`/`COMMIT` → 중간에 오류가 나면 psql 이 트랜잭션을 중단하고 `COMMIT` 은
  롤백으로 처리된다. **반쯤 적용되는 상태가 없다**
- 삭제 문장이 없다 → **기존 데이터를 지울 수 없다**

🔴 **`WHERE` 절을 손으로 고치지 않는다.** `WHERE` 를 지우거나 `AND role = 'USER'` 만 남기면
**전체 사용자가 관리자가 된다.** 그래서 통째로 복사하라고 하는 것이다.

**기대 출력**

```
 id | loginId | nickname |  role
----+---------+----------+-------
  1 | admin   | 관리자    | ADMIN
(1 row)
UPDATE 1
COMMIT
```

`UPDATE 0` / `(0 rows)` 이면 **아무것도 바뀌지 않은 것이다.** 아래 실패표를 본다.

### 3단계 — 검증한다 (세 겹)

**① DB — 관리자가 정확히 하나다**

```bash
docker exec -i pred-block-prod-postgres-1 \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT role, count(*) FROM users GROUP BY role ORDER BY role;
SQL
```

`ADMIN | 1` 이 보이고, `USER` 수가 1단계 전과 같아야 한다.
🔴 `ADMIN` 이 2 이상이면 `WHERE` 가 의도보다 넓게 걸린 것이다 — 즉시 아래 "되돌리기" 로 간다.

**② API — 관리자 전용 엔드포인트가 200 이다**

EC2 호스트에서 실행한다. 백엔드는 `127.0.0.1:13000` 에 열려 있고
(`compose.prod.yml`), 전역 프리픽스는 `/api/v1` 이다 (`be/src/bootstrap.ts:30`).

```bash
read -rsp 'admin password: ' ADMIN_PW; echo

TOKEN=$(curl -s -X POST http://127.0.0.1:13000/api/v1/auth/log-in \
  -H 'Content-Type: application/json' \
  -d "{\"loginId\":\"admin\",\"password\":\"$ADMIN_PW\"}" \
  | sed -n 's/.*"accessToken":"\([^"]*\)".*/\1/p')

unset ADMIN_PW

curl -s -o /dev/null -w 'admin API: %{http_code}\n' \
  -H "Authorization: Bearer $TOKEN" \
  http://127.0.0.1:13000/api/v1/admin/betting-events

unset TOKEN
```

| 출력 | 뜻 |
|---|---|
| `admin API: 200` | ✅ 성공 |
| `admin API: 403` | `role` 이 `ADMIN` 이 아니다 (오타·대소문자·공백) |
| `admin API: 401` | 토큰이 비었다 — 로그인 응답을 직접 확인한다 |

> `read -rs` 를 쓰는 이유는 **비밀번호가 셸 히스토리에 남지 않게** 하기 위해서다.
> `-d '{"password":"..."}'` 로 직접 적지 않는다.

**③ 화면 — 관리자 메뉴가 보인다**

브라우저에서 그 계정으로 로그인한 뒤 **새로고침(F5)** 한다.
헤더에 `이벤트 관리`·`래플 관리` 링크가 나타나고 `/admin/events` 가 열려야 한다.

🔴 **새로고침이 필요하다.** 프론트는 앱이 뜰 때 세션을 한 번만 읽어 화면 상태에 담아 둔다
(`AuthProvider.tsx:29-56`). 승격 전에 로그인해 둔 탭은 계속 일반 사용자로 보인다 —
**권한이 안 올라간 것이 아니다.**

**④ (선택) 자동 이벤트 생성 워커 로그**

```bash
docker logs --since 30m pred-block-prod-backend-1 2>&1 | grep '관리자 계정이 없어'
```

승격 이후 이 줄이 더는 나오지 않아야 한다.

### 실패 시 대응

| 증상 | 원인 | 대응 |
|---|---|---|
| `UPDATE 0` / `(0 rows)` | 아이디 오타, 또는 이미 `ADMIN` | 0단계 SELECT 로 실제 `"loginId"` 값을 확인한다. **`loginId` 는 대소문자를 구분한다** |
| `column "loginid" does not exist` | `"loginId"` 의 큰따옴표를 뺐다 | 큰따옴표를 그대로 둔 채 다시 실행한다 (§2-7) |
| `psql: error: ... password authentication failed` | 로컬 소켓 인증이 기본과 다르다 (**확인하지 못했다**) | 컨테이너 안 변수로 비밀번호를 넘긴다. 호스트에는 남지 않는다: `docker exec -i pred-block-prod-postgres-1 sh -c 'PGPASSWORD="$POSTGRES_PASSWORD" psql -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'` |
| `Error: No such container` | 컨테이너 이름이 다르다 | `docker ps --format '{{.Names}}'` 로 실제 이름을 확인해 바꾼다 |
| 가입 409 `USER_LOGIN_ID_DUPLICATED` 등 | 아이디·닉네임·지갑이 이미 쓰였다 | 다른 값으로 가입한다. **지갑 중복이면 그 지갑은 이미 다른 계정에 묶여 있다 — 되돌릴 수 없다.** 다른 지갑을 쓴다 |
| 가입 400 `NONCE_EXPIRED` | 논스 5분 만료 | 서명 단계를 다시 누른다 (논스가 새로 발급된다) |
| 가입 400 `SIGNATURE_INVALID` | MetaMask 에서 다른 계정으로 서명했다 | 연결한 계정과 서명 계정을 같게 맞춘다 |
| 가입은 됐는데 로그인 401 | 비밀번호 오타 | **해시는 되돌릴 수 없다.** 다른 아이디로 새로 가입한다. 잘못 만든 행은 그대로 두고 건드리지 않는다 |
| `ADMIN` 이 2명 이상이 됐다 | `WHERE` 를 고쳤다 | **되돌리기**(아래) |
| 관리자 API 가 계속 403 | `role` 값이 정확히 `ADMIN` 이 아니다 | `SELECT id, length(role), role FROM users WHERE role <> 'USER';` 로 길이(5여야 한다)와 대소문자를 확인한다 |

**되돌리기** — 남길 한 명만 빼고 전부 `USER` 로 내린다.

```bash
docker exec -i pred-block-prod-postgres-1 \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1' <<'SQL'
BEGIN;

UPDATE users
   SET role = 'USER'
 WHERE role = 'ADMIN'
   AND "loginId" <> 'admin'
RETURNING id, "loginId", role;

COMMIT;
SQL
```

승격 자체를 무르려면 위 문장에서 `AND "loginId" <> 'admin'` 을
`AND "loginId" = 'admin'` 으로 바꾼다.

---

## 5. 검증 결과

**문서만 바뀐 티켓이라 `pnpm lint`·`pnpm typecheck` 는 실행 대상이 아니다.** 코드 변경이 없다.

런북이 주장하는 사실은 전부 저장소에서 대조했다.

| 주장 | 근거 | 결과 |
|---|---|---|
| 배포는 마이그레이션만 실행한다 | `be/Dockerfile` migration 스테이지 `CMD` · `infra/deploy/deploy-compose.sh` 의 `docker run --rm ... "$migration_image"` | ✅ |
| `role` 기본값이 `USER` 다 | `schema.prisma` · `migration.sql:16` | ✅ |
| 관리자 판정 값이 `'ADMIN'` 이다 | `admin.guard.ts:14,33` · `event-creation.worker.ts:45,145` · `AdminRouteGuard.tsx:21` | ✅ |
| `role` 을 UPDATE 하는 코드가 없다 | `be/src` 전수 검색 — `select`/비교만 | ✅ |
| 가입에 지갑 서명이 필수다 | `sign-up.request.dto.ts` · `auth.service.ts` `signUp()` | ✅ |
| 관리자 업무에 본인 지갑이 안 쓰인다 | `admin-tx.module.ts:37` (서버 키) · `betting-events.service.ts:908` (`createdBy` 만) | ✅ |
| 가입 서명에 네트워크 제약이 없다 | `SignupSignatureStep.tsx` — `networkGuard` 호출 없음 | ✅ |
| 비밀번호가 scrypt 자체 포맷이다 | `password.ts` | ✅ |
| 컬럼이 camelCase 다 | `migration.sql:11-27` | ✅ |
| postgres 가 호스트에 노출되지 않는다 | `compose.yml` `postgres` 에 `ports` 없음 | ✅ |
| prod 컨테이너 이름 | `compose.prod.yml` 의 `name: pred-block-prod` | ✅ (실물 확인은 못 했다) |
| 전역 프리픽스가 `/api/v1` 다 | `be/src/bootstrap.ts:30` | ✅ |
| 백엔드가 `127.0.0.1:13000` 이다 | `compose.prod.yml` | ✅ |
| 승격에 재로그인이 불필요하다 | `auth.service.ts:335-353` 이 매 요청 DB 에서 `role` 을 읽는다 | ✅ |
| 브라우저는 새로고침이 필요하다 | `AuthProvider.tsx:29-56` 이 마운트 때 한 번만 세션을 읽는다 | ✅ |
| 관리자 없으면 워커가 회차를 버린다 | `event-creation.worker.ts:143-155` | ✅ |
| 관리자 목록 API 의 쿼리가 전부 선택이다 | `list-betting-events.query.dto.ts` — 모두 `@IsOptional()` | ✅ |

### 확인하지 못한 것

- **prod 에서 실제로 실행해 보지 못했다.** 티켓 제약이 EC2 접속을 금지한다.
  런북은 저장소 기준으로 작성했고, 실물과 어긋날 수 있는 지점을 §6 에 적었다
- **postgres 로컬 소켓 인증 방식.** 공식 postgres 이미지의 기본값이면
  `docker exec` 안의 `psql -U <user>` 는 비밀번호 없이 붙는다. 그것을 전제로 적었고,
  아니었을 때의 대응을 실패표에 넣었다
- **prod 프론트엔드의 공개 주소.** compose 는 `127.0.0.1:14000` 까지만 정하고
  그 앞 호스트 nginx 설정은 저장소에 없다

### HTTPS 여부는 이 절차와 무관하다

**평문 HTTP 여도 가입은 막히지 않는다.** `window.ethereum` 은 보안 컨텍스트를 요구하지
않고 평문 http 페이지에도 주입되며, 이 저장소의 지갑 감지는
`fe/src/features/wallet/lib/ethereum.ts:26` 의 `window.ethereum ?? null` 이 전부다 —
`isSecureContext` 게이트가 `fe/src` 어디에도 없다. 따라서 지갑 연결과 서명은 평문
HTTP 에서도 동작하고, 1단계 가입은 그대로 된다.

평문 HTTP 에서 실제로 깨지는 것은 보안 컨텍스트 전용 API 인 `crypto.randomUUID()` 두 곳
(`point-charge/components/ChargeConfirmPage.tsx:73` ·
`raffle-events/lib/entryRequestId.ts:52`)이고, 이는 **S15P21A503-551 이
`crypto.getRandomValues` 폴백으로 처리한 별개 문제**다. 관리자 계정 생성 절차와는 상관이 없다.

---

## 6. 남은 위험

### 🔴 사람이 이 절차를 실행할 때 가장 위험한 지점 — 2단계의 `WHERE` 절

`UPDATE users SET role = 'ADMIN'` 에서 **`WHERE` 절이 빠지거나 넓어지면 그 순간
전체 사용자가 관리자가 된다.** 관리자는 이벤트 생성·정산·취소를 **온체인으로** 보낼 수
있으므로, 되돌릴 수 없는 트랜잭션이 나갈 수 있다. DB 의 `role` 은 되돌릴 수 있어도
체인에 나간 것은 되돌릴 수 없다.

그래서 런북은 UPDATE 를 **손으로 고칠 여지가 없는 한 덩어리**로 주고, `"loginId"`(UNIQUE)
로 최대 한 행으로 묶고, `RETURNING` 으로 결과를 눈에 보이게 하고, 3단계 ①에서
`ADMIN` 개수를 세게 한다. **이 네 겹을 생략하지 않는 것이 이 절차의 핵심이다.**

### 그 밖의 위험

| 위험 | 성격 | 완화 |
|---|---|---|
| **지갑을 되돌릴 수 없다** | 가입 시 바인딩한 지갑은 변경 불가다 (`users.walletAddress` UPDATE 금지). 개인 지갑을 썼다가 그 사람이 빠지면 회수 수단이 없다 | 팀 공용 지갑을 새로 만들어 쓴다 |
| **비밀번호를 되돌릴 수 없다** | 비밀번호 변경·재설정 API 가 없다. 잊으면 그 계정은 끝이다 | 팀 비밀번호 관리소에 즉시 보관한다 |
| **가입이 누구에게나 열려 있다** | `POST /auth/sign-up` 이 `@Public()` 이고 레이트리밋이 없다 (S15P21A503-483 미구현). 다만 **role 은 요청 바디로 못 올린다** — `SignUpRequestDto` 에 `role` 이 없다 | 이 티켓 범위 밖. 483 의 몫 |
| **`ADMIN` 문자열이 세 곳에 흩어져 있다** | `admin.guard.ts` · `event-creation.worker.ts` · `AdminRouteGuard.tsx` 가 각자 상수를 들고 있다. 한 곳만 바뀌면 조용히 어긋난다 | 이번 변경과 무관하다. **보고만 하고 고치지 않았다** (CLAUDE.md 2-3) |
| **절차가 문서에만 있다** | 실행을 강제하는 것이 없어, 새 환경을 올릴 때 이 단계를 건너뛸 수 있다 | `infra/PROD-SETUP.md` 가 이 문서를 가리키면 좋겠다. **그 파일은 다른 에이전트가 작업 중이라 건드리지 않았다** — 인수인계 필요 |
| **컨테이너 이름을 실물로 확인하지 못했다** | `pred-block-prod-postgres-1` 은 compose 프로젝트 이름에서 유도한 값이다 | 0단계의 `docker ps` 가 먼저 확인하게 했다 |

### 완료 기준 대비

| 완료 기준 | 상태 |
|---|---|
| prod 에서 관리자 계정을 만들고 `role` 을 `ADMIN` 으로 올리는 절차가 있다 | ✅ §4 런북 |
| 그 절차가 기존 데이터를 지우지 않는다 | ✅ 쓰기가 `UPDATE` 한 문장뿐이고 삭제 문장이 없다. `AND role = 'USER'` 로 재실행도 안전하다 |
| 절차가 문서에 남아 있다 | ✅ 이 문서 |

**단, 절차를 prod 에서 실제로 실행해 검증하지는 못했다** (EC2 접속 금지). 첫 실행은
0단계부터 순서대로, 3단계 검증을 생략하지 말고 진행해야 한다.
