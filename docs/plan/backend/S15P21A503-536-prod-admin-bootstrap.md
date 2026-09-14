# S15P21A503-536 계획 — prod 최초 관리자 계정 생성 경로

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-536](https://ssafy.atlassian.net/browse/S15P21A503-536) prod 최초 관리자 계정 생성 경로 마련 |
| 브랜치 | `docs/S15P21A503-536-prod-admin-bootstrap` (base `origin/develop` = `fdbb481`) |
| 담당 | 이현우 |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) [DEV] 개발 관련 기본 세팅 준비 |

**완료 기준** (티켓 원문)

- prod 에서 관리자 계정 하나를 만들고 role 을 `ADMIN` 으로 올리는 절차가 있다
- 그 절차가 기존 데이터를 지우지 않는다
- 절차가 문서에 남아 있다

---

## 1. 왜 이 작업이 필요한가

prod DB 는 빈 상태로 시작한다. 배포 파이프라인이 DB 에 손대는 지점은 하나뿐이다 —
`infra/deploy/deploy-compose.sh` 가 BE 배포 때 실행하는 마이그레이션 컨테이너다.

```bash
docker run --rm --network "pred-block-${environment}_app" --env-file "$env_file" "$migration_image"
```

그 이미지의 `CMD` 는 `pnpm exec prisma migrate deploy` 하나다 (`be/Dockerfile` migration 스테이지).
**스키마만 만들고 행은 한 줄도 넣지 않는다.**

그래서 배포 직후 prod 에는 사용자가 0명이고, `users.role` 의 기본값은 `USER` 다
(`be/prisma/schema.prisma`, `migration.sql` 의 `"role" VARCHAR(20) NOT NULL DEFAULT 'USER'`).
관리자가 없으면 두 가지가 동시에 막힌다.

1. `AdminGuard` 가 걸린 모든 엔드포인트가 403 이다 — 이벤트 등록·정산·취소, 래플 등록
2. 자동 이벤트 생성 워커가 회차를 통째로 건너뛴다
   (`be/src/modules/kbo-games/event-creation.worker.ts:143-155` — 관리자가 없으면
   `관리자 계정이 없어 이벤트를 만들지 못한다` 를 로그로 남기고 `failed` 로 끝낸다)

경기가 없으면 사용자가 할 수 있는 일이 없다. **서비스가 통째로 정지 상태다.**

`be/prisma/seed.ts` 는 대안이 아니다. 머리말이 직접 밝히듯 실행할 때마다 7개 테이블을
비우고 다시 채우며, 관리자 계정의 지갑을 hardhat 공개 니모닉
(`test test test ... junk`) 0번 계정으로 만든다. prod 에서 돌리면 **데이터가 사라지고
공개된 테스트 키가 관리자 지갑이 된다.**

## 2. 현재 상태 — 조사해서 확인한 사실

### 2-1. 가입·로그인 경로

| 엔드포인트 | 인증 | 하는 일 |
|---|---|---|
| `POST /auth/wallet-nonce` | `@Public()` | 지갑 서명용 stateless 논스 발급 (TTL 5분) |
| `POST /auth/sign-up` | `@Public()` | 지갑 서명 검증 후 계정 생성 |
| `POST /auth/log-in` | `@Public()` | 액세스 토큰(7일) 발급 |

가입은 누구나 할 수 있다. 초대 코드도 레이트리밋도 없다
(`be/src/modules/auth/auth.controller.ts`).

### 2-2. 지갑은 가입에 필수다. 다만 관리자 업무에는 쓰이지 않는다

- `SignUpRequestDto` 가 `walletAddress`·`nonce`·`walletSignature` 를 모두 필수로 받고,
  `users.walletAddress` 는 `NOT NULL UNIQUE VARCHAR(42)` 다 → **지갑 없이는 가입이 불가능하다**
- FE 가입 흐름도 지갑 연결 → 서명 단계를 강제한다
  (`fe/src/features/auth/components/SignupWalletStep.tsx` · `SignupSignatureStep.tsx`)
- 반면 **관리자 업무는 관리자 본인의 지갑을 쓰지 않는다.** 온체인 전송은 서버가 들고 있는
  `CHAIN_ADMIN_PRIVATE_KEY` 로 나간다 (`be/src/clients/chain/admin-tx.module.ts:37`).
  관리자 계정의 지갑 주소는 `betting_events` 대기 줄의 `createdBy` FK 를 채우는 것 외에
  쓰이는 곳이 없다 (`betting-events.service.ts:908`)
- 가입 시 지갑 서명은 네트워크를 가리지 않는다. `SignupSignatureStep` 은 `signMessage` 만
  부르고 `networkGuard` 를 부르지 않는다 → **Amoy 가 지갑에 등록돼 있지 않아도 가입은 된다**

### 2-3. `role` 을 쓰는 코드는 저장소 어디에도 없다

`be/src` 전체에서 `role` 은 `select` 와 비교에만 나온다. **`role` 을 UPDATE 하는 코드가
하나도 없다.** 즉 `ADMIN` 으로 올리는 방법은 DB 직접 쓰기뿐이다.

### 2-4. 관리자 판정이 비교하는 값 — 정확히 대문자 `'ADMIN'`

| 위치 | 코드 |
|---|---|
| `be/src/common/auth/admin.guard.ts:14,33` | `const ADMIN_ROLE = 'ADMIN'` · `request.user?.role !== ADMIN_ROLE` |
| `be/src/modules/kbo-games/event-creation.worker.ts:45,145` | `const ADMIN_ROLE = 'ADMIN'` · `where: { role: ADMIN_ROLE }` |
| `fe/src/app/components/AdminRouteGuard.tsx:21` | `user?.role !== 'ADMIN'` |

세 곳 모두 **정확히 일치(`!==`) 비교**다. `admin`·`Admin` 은 통하지 않는다.

### 2-5. 비밀번호 저장 방식 — scrypt 자체 포맷

`be/src/modules/auth/password.ts` 가 `scrypt$N$r$p$<base64 salt>$<base64 hash>` 형식을 만든다
(N=16384, r=8, p=1, keyLength=64). bcrypt 도 argon2 도 아니라서 **DB 에 직접 INSERT 하려면
이 함수를 실행해 해시를 만들어야 한다.** 손으로 만들 수 있는 값이 아니다.

### 2-6. prod DB 접근 경로

`infra/compose/compose.yml` 의 `postgres` 서비스는 `ports` 를 선언하지 않는다 —
호스트에도 외부에도 노출되지 않고 compose 네트워크 안에서만 닿는다.
prod 프로젝트 이름은 `pred-block-prod` (`compose.prod.yml` 의 `name:`)이라
컨테이너는 `pred-block-prod-postgres-1` 이고, 자격증명은 컨테이너 안 환경변수
`POSTGRES_USER`/`POSTGRES_DB` 로 이미 들어가 있다.

### 2-7. 컬럼 이름이 camelCase 다 — 따옴표가 필수다

`be/prisma/migrations/20260831060349_erd_v43/migration.sql:11-27` 의 DDL 은
`"loginId"`·`"passwordHash"`·`"walletAddress"` 처럼 camelCase 식별자를 쓴다.
PostgreSQL 은 따옴표 없는 식별자를 소문자로 접으므로, `WHERE loginId = ...` 는
`column "loginid" does not exist` 로 실패한다. **`WHERE "loginId" = ...` 여야 한다.**

## 3. 무엇을 할 것인가

### 3-1. 방법 선택 — 코드를 만들지 않는다

**기존 가입 API 로 계정을 만들고, `role` 만 SQL 한 줄로 올린다.**

근거:

- 비밀번호 해시·지갑 바인딩·중복 검사를 **서비스가 실제로 쓰는 코드 경로가 그대로 수행한다.**
  직접 INSERT 하면 scrypt 포맷을 재현해야 하고, 어긋나도 에러가 나지 않는다 —
  가입은 성공하고 로그인만 안 된다 (`seed.ts` 머리말이 같은 함정을 기록해 두었다)
- 관리자가 **실제로 소유한 지갑**을 갖는다. 부트스트랩 스크립트가 지갑 주소를 지어내면
  아무도 개인키를 갖지 않는 주소가 `UNIQUE` 칸에 영구히 박힌다
- 새 코드가 없으니 **BE 재배포 없이 오늘 바로 실행할 수 있다.** 스크립트를 이미지에
  넣는 방법은 "관리자를 만들려면 먼저 배포해야 한다" 는 선후관계를 만든다
- 쓰기가 **UPDATE 한 줄**이라 기존 데이터를 지울 여지가 구조적으로 없다

### 3-2. 산출물

| 파일 | 내용 |
|---|---|
| `docs/plan/backend/S15P21A503-536-prod-admin-bootstrap.md` | 이 문서 |
| `docs/result/backend/S15P21A503-536-prod-admin-bootstrap.md` | 결과 문서. **런북(명령·검증·실패 시 대응)을 이 안에 담는다** |

**코드 변경은 없다.**

## 4. 검증

문서 티켓이라 prod 에서 실제로 실행해 보는 것은 이 브랜치의 범위 밖이다
(제약: EC2 접속 금지). 대신 런북에 적는 모든 사실을 저장소에서 대조한다.

| 단계 | 확인 방법 |
|---|---|
| 관리자 판정 값이 `'ADMIN'` 이다 | `admin.guard.ts` · `event-creation.worker.ts` · `AdminRouteGuard.tsx` 세 곳의 비교문 |
| `role` 을 쓰는 애플리케이션 코드가 없다 | `be/src` 전수 검색 |
| 컬럼이 camelCase 다 | `migration.sql` 의 `CREATE TABLE "users"` |
| postgres 가 호스트에 노출되지 않는다 | `compose.yml` 의 `postgres` 서비스에 `ports` 없음 |
| prod 프로젝트·컨테이너 이름 | `compose.prod.yml` 의 `name: pred-block-prod` |
| role 변경이 재로그인 없이 반영된다 | `auth.service.ts` `authenticate()` 가 매 요청 DB 에서 `role` 을 읽는다 |
| 브라우저는 새로고침이 필요하다 | `AuthProvider.tsx:29-56` 이 세션을 마운트 때 한 번만 복원한다 |
| 문서만 바뀌었다 | `pnpm lint` · `pnpm typecheck` 는 실행 대상이 아니다 |

## 5. 하지 않을 것

- **`infra/PROD-SETUP.md` · `infra/CI-CD.md` 를 건드리지 않는다.** 다른 에이전트가 작업 중이다
- **`be/prisma/seed.ts` 를 고치지 않는다.** 로컬 개발용이고 prod 와 무관하다
- 스키마를 바꾸지 않는다. 마이그레이션을 새로 만들지 않는다
- 부팅 시 관리자를 자동 생성하는 경로를 만들지 않는다 (§6 참고)
- EC2 에 접속하지 않는다. 커밋·push·MR 을 하지 않는다
- `pnpm install`·`pnpm lint`·`pnpm typecheck` 를 실행하지 않는다

## 6. 버린 방법과 버린 이유

| 방법 | 버린 이유 |
|---|---|
| `be/prisma/seed.ts` 실행 | 7개 테이블을 비운다. 공개 니모닉 키가 관리자 지갑이 된다 |
| 마이그레이션으로 관리자 INSERT | 마이그레이션 추가 금지. 비밀번호 해시가 저장소에 영구히 남는다 |
| BE 이미지에 부트스트랩 스크립트 추가 | 관리자 생성 전에 BE 재배포가 필요해진다. 지갑 주소를 지어내야 하고, 아무도 개인키를 갖지 않는 주소가 `UNIQUE` 칸에 남는다 |
| 부팅 시 `ADMIN` 이 없으면 자동 생성 | 관리자 평문 비밀번호를 `/etc/pred-block/prod.env` 에 상시 보관해야 한다. 부팅마다 도는 자동 쓰기 경로가 생긴다 |
| 마이그레이션 이미지로 스크립트 실행 | 그 이미지에는 `pnpm generate` 가 돌지 않아 `src/generated/prisma` 가 없다. Prisma CLI 외에는 실행할 수 없다 |

## 7. 열린 질문

1. **관리자 계정의 지갑을 누구 것으로 할 것인가.** 실제로 소유한 지갑이어야 하고, 가입 후
   바꿀 수 없다 (`users.walletAddress` UPDATE 금지). 팀 공용 지갑 하나를 새로 만들어
   쓰는 편을 권한다 — 개인 지갑을 쓰면 그 사람이 빠질 때 회수할 방법이 없다
2. **`CHAIN_ADMIN_PRIVATE_KEY` 의 지갑을 관리자 계정에 바인딩하지 않는 것이 맞는가.**
   서버 핫월렛이고 가스비 지갑이라 사용자 계정과 묶지 않는 편이 낫다고 판단했다
3. **prod 프론트엔드의 공개 주소를 확인하지 못했다.** compose 는 `127.0.0.1:14000` 까지만
   정하고 그 앞의 호스트 nginx 설정은 저장소에 없다. 런북은 "배포된 prod 프론트엔드"로 적는다
