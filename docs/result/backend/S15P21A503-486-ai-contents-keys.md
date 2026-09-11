# S15P21A503-486 — ai_contents 키 구조 정리 결과

- 링크: [S15P21A503-486](https://ssafy.atlassian.net/browse/S15P21A503-486) — **[BE] ai_contents 키 구조 정리**
- 브랜치: `feature/S15P21A503-486-ai-contents-keys` ← `develop` (`c64a176`)
- 계획서: [`docs/plan/backend/S15P21A503-486-ai-contents-keys.md`](../../plan/backend/S15P21A503-486-ai-contents-keys.md)
- 상위 에픽: [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) — [DEV] 개발 관련 기본 세팅 준비

**한 줄 결과**: `ai_contents` 에서 쓰지 않게 된 사용자 귀속 컬럼을 걷어내고 경기를 가리키는
키를 넣어, 사전 정보가 **베팅 이벤트보다 먼저** 저장될 수 있는 자리를 만들었다.
스키마와 마이그레이션만 바뀌었고 **애플리케이션 코드는 한 줄도 바뀌지 않았다.**

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

| 말 | 뜻 |
|---|---|
| `ai_contents` | AI 가 만든 글을 담는 테이블. 지금은 **넣는 코드가 아직 없고 자리만 있다** |
| `PRE_INFO` | 경기 **전** 사전 정보. 양 팀 최근 성적·선발 등 사실 정보 |
| `RESULT_SUMMARY` | 경기가 끝나고 정산된 **뒤**의 요약 |
| `kbo_games` | KBO 경기 한 줄. 베팅 이벤트보다 **먼저** 생긴다 ([S15P21A503-488](./S15P21A503-488-kbo-game-table.md)) |
| `betting_events` | 온체인 베팅 이벤트. 경기 시작 6시간 전에 만들어진다 |
| **파생 컬럼** | `eventKey` · `gameKey`. `NULL` 을 `0` 으로 바꿔 놓은 복사값. **UNIQUE 를 성립시키려고만** 존재한다 (§2-2) |

---

## 1. 무엇이 왜 필요했나

`ai_contents` 는 원래 **세 종류**의 AI 글을 담을 생각으로 설계됐다.

```
PRE_INFO        이벤트 공용   → eventId 로 매단다
RESULT_SUMMARY  이벤트 공용   → eventId 로 매단다
RETROSPECT      이벤트 + 유저 → eventId + userId 로 매단다   ← 이것 때문에 userId 가 있었다
```

여기서 두 가지가 어긋났다.

**① `RETROSPECT` 가 없어졌다.** 그 기능의 티켓
[S15P21A503-206](https://ssafy.atlassian.net/browse/S15P21A503-206) *"[BE] 배팅 이력 AI
복기·통계 API 구현"* 이 **(작업 취소)** 로 닫혔다. `userId` 를 쓸 일이 사라졌는데, 이 컬럼이
멱등성을 지키는 UNIQUE 의 **세 자리 중 한 자리**를 차지하고 있었다.

**② 사전 정보를 매달 키가 없다.** 자동 이벤트 생성 파이프라인이 들어오면서 `PRE_INFO` 가
채워지는 시점이 앞당겨졌다.

```
[12:00] 사전 정보 수집 잡(-504)이 PRE_INFO 를 넣는다   ← 이 시점에 betting_events 가 없다
[경기 6시간 전] 이벤트 생성 워커(-491)가 이벤트를 만든다
[경기 시작]
```

정오에는 `eventId` 에 넣을 값이 없다. **이벤트가 없는 동안에도 붙잡을 수 있는 것**이
`kbo_games.id` 뿐이라, 그쪽을 가리키는 키가 필요했다.

**두 일이 같은 UNIQUE 한 줄을 건드린다.** 따로 하면 같은 제약을 연달아 두 번
드롭·재생성하게 되므로 한 마이그레이션으로 묶었다 — 티켓 본문이 지시한 대로다.

---

## 2. 구조 — 무엇이 어디에 생겼나

### 2-1. 바뀐 파일

```
be/prisma/
├── schema.prisma                                     ← 3개 모델 수정
└── migrations/
    └── 20260911001309_ai_contents_keys/
        └── migration.sql                             ← 새로 생김

docs/plan/backend/
└── S15P21A503-182-pregame-brief-chatbot-api.md       ← 정정 (완료 기준 항목)
```

`be/src` 는 **바뀌지 않았다.** 왜 안 바뀌어도 되는지는 §3-4 에 있다.

### 2-2. `ai_contents` 의 키가 어떻게 바뀌었나

| | 전 | 후 |
|---|---|---|
| 매다는 칸 | `eventId` · `userId` | `eventId` · **`gameId`** |
| 파생 칸 | `eventKey` · `ownerKey` | `eventKey` · **`gameKey`** |
| UNIQUE | `(type, eventKey, ownerKey)` | **`(type, eventKey, gameKey)`** |
| 인덱스 | `(eventId, type)` · `(userId, type)` | `(eventId, type)` · **`(gameId, type)`** |
| 관계 | `event` · `user` | `event` · **`game`** |

**줄마다 키를 하나만 쓴다.** 이것이 이 테이블을 읽을 때 알아야 할 전부다.

| `type` | 채우는 칸 | 비는 칸 | UNIQUE 에 들어가는 값 | 넣을 티켓 |
|---|---|---|---|---|
| `PRE_INFO` | `gameId` | `eventId` = NULL | `('PRE_INFO', 0, 경기id)` | [-504](https://ssafy.atlassian.net/browse/S15P21A503-504) |
| `RESULT_SUMMARY` | `eventId` | `gameId` = NULL | `('RESULT_SUMMARY', 이벤트id, 0)` | [-494](https://ssafy.atlassian.net/browse/S15P21A503-494) |

### 2-3. 왜 파생 컬럼이라는 것이 있나 — 기존 구조 그대로다

이 부분은 이번에 만든 것이 아니라 **원래 있던 설계를 이름만 갈아 끼운 것**이다.
처음 보는 사람을 위해 옮겨 적는다.

"한 경기의 사전 정보는 한 줄" 을 DB 가 지키게 하려면 UNIQUE 가 필요하다. 그런데
PostgreSQL 은 UNIQUE 에서 **NULL 을 서로 다른 값으로 취급**해서, `eventId` 가 NULL 인 줄은
몇 개가 들어와도 걸리지 않는다.

원래대로면 부분 유니크 인덱스(`WHERE gameId IS NULL`)를 쓰지만 — Prisma 스키마 언어가
그것을 표현하지 못하고, raw SQL 로 넣으면 **CI 의 드리프트 검사가 실패한다**
(§4-2 의 그 검사다). 그래서 `NULL → 0` 으로 바꾼 복사값을 컬럼으로 두고 거기에 평범한
복합 UNIQUE 를 건다. `betting_events` · `kbo_games` 의 id 는 `BIGSERIAL` 이라 1 부터
시작하므로 센티널 `0` 과 부딪히지 않는다.

> ⚠️ **파생 칸은 애플리케이션이 채운다.** `gameId` 만 넣고 `gameKey` 를 빠뜨리면 기본값 `0`
> 이 들어가 UNIQUE 가 무의미해진다. 조회·JOIN 에는 쓰지 않는다 — 그건 `eventId`·`gameId` 다.

### 2-4. 테이블 사이 관계

```
kbo_games ─────┬─< ai_contents (PRE_INFO)        gameId,  ON DELETE RESTRICT  ← 이번에 생김
               └─< pending_event_metadata         gameId,  ON DELETE SET NULL  (-488)

betting_events ──< ai_contents (RESULT_SUMMARY)   eventId, ON DELETE SET NULL

users ─╳─ ai_contents                             ← 끊었다
```

---

## 3. 코드 — 파일별로 무엇을 왜

### 3-1. `be/prisma/schema.prisma` — `model AiContent`

`userId` → `gameId`, `ownerKey` → `gameKey`, UNIQUE·인덱스·관계를 그에 맞게 옮겼다.
모델 위 주석 블록도 다시 썼다 — 기존 첫 줄이
*"`PRE_INFO`·`RESULT_SUMMARY` = 이벤트 공용(userId NULL) / `RETROSPECT` = 이벤트+유저"*
였는데 **세 문장이 모두 사실이 아니게 됐기** 때문이다. 파생 컬럼의 사연(§2-3)은
여전히 유효하므로 그대로 두고 이름만 맞췄다.

**한 군데만 새로운 판단이 들어갔다 — `onDelete: Restrict`.**

```prisma
event BettingEvent? @relation(fields: [eventId], references: [id])          // SET NULL (기본값)
game  KboGame?      @relation(fields: [gameId],  references: [id], onDelete: Restrict)
```

형제 FK 두 개(`ai_contents.eventId`, `pending_event_metadata.gameId`)가 모두 `SET NULL` 인데
여기만 다르다. 실수로 보이지 않게 스키마에 이유를 적어 두었다.

`SET NULL` 은 **던지지 않는다.** 경기 줄이 지워지면 `gameId` 만 조용히 NULL 이 되고,
파생 `gameKey` 는 **옛 값을 그대로 들고 남는다** — 두 값이 어긋난 행이 생긴다.
[S15P21A503-263](./S15P21A503-263-replay-bets-fk.md) 이 `eventId`·`eventKey` 로 실제로 밟은
함정이다. 이벤트 쪽은 replay 가 진짜로 이벤트를 지우기 때문에 그 위험을 코드와 회귀
테스트로 막았지만, **`kbo_games` 를 지우는 코드는 없다.** 없는 삭제 경로를 조용히 열어
두느니 막아서 시끄럽게 터지게 했다.

### 3-2. `be/prisma/schema.prisma` — 역관계 두 줄

| 모델 | 변경 | 이유 |
|---|---|---|
| `User` | `aiContents AiContent[]` **삭제** | FK 가 사라졌다. 참조하던 코드는 원래 없었다 |
| `KboGame` | `aiContents AiContent[]` **추가** | 새 FK 의 반대쪽 |

### 3-3. `be/prisma/migrations/20260911001309_ai_contents_keys/migration.sql`

```sql
ALTER TABLE "ai_contents" DROP CONSTRAINT "ai_contents_userId_fkey";
DROP INDEX "ai_contents_type_eventKey_ownerKey_key";
DROP INDEX "ai_contents_userId_type_idx";
ALTER TABLE "ai_contents" DROP COLUMN "ownerKey", DROP COLUMN "userId",
  ADD COLUMN "gameId" BIGINT, ADD COLUMN "gameKey" BIGINT NOT NULL DEFAULT 0;
CREATE INDEX "ai_contents_gameId_type_idx" ON "ai_contents"("gameId", "type");
CREATE UNIQUE INDEX "ai_contents_type_eventKey_gameKey_key" ON "ai_contents"("type", "eventKey", "gameKey");
ALTER TABLE "ai_contents" ADD CONSTRAINT "ai_contents_gameId_fkey"
  FOREIGN KEY ("gameId") REFERENCES "kbo_games"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
```

**컬럼을 드롭하는데 데이터 이전이 없다.** 이 테이블에 넣는 코드가 아직 없어서
dev·test 양쪽 모두 0행인 것을 **드롭 전에 확인했다** (§4-1).

> 🔧 **계획서와 달라진 점 — 생성 방법.** 계획서는 `pnpm migrate`(= `prisma migrate dev`)로
> 뽑는다고 적었는데, 이 명령은 비대화형 셸을 거부한다
> (*"Prisma Migrate has detected that the environment is non-interactive"*).
> `--name` 을 줘도 마찬가지다 — UNIQUE 추가 경고를 사람에게 확인받으려 하기 때문이다.
> **SQL 을 손으로 쓰지 않고**, CI 가 드리프트 검사에 쓰는 것과 같은
> `prisma migrate diff --from-migrations … --to-schema … --script` 로 뽑아
> 마이그레이션 폴더에 넣고 `prisma migrate deploy` 로 적용했다. 엔진이 같으므로 결과 SQL 은
> `migrate dev` 가 만들었을 것과 동일하고, 드리프트 검사가 그것을 확인해 준다 (§4-2).

### 3-4. `be/src` 가 안 바뀌어도 되는 이유

착수 전에 이 테이블을 건드리는 코드를 전부 세었다. **세 곳뿐이고 셋 다 지운 컬럼을 쓰지 않는다.**

| 위치 | 쓰는 것 |
|---|---|
| [`be/src/indexer/handlers/index.ts:59`](../../../be/src/indexer/handlers/index.ts) | 고아 이벤트 삭제 조건 `aiContents: { none: {} }` — `event` 역관계만 |
| [`be/test/bet-confirm-reject.integration-spec.ts:835`](../../../be/test/bet-confirm-reject.integration-spec.ts) | -263 회귀 테스트 — `type`·`eventId`·`eventKey`·`content` 만 |
| `be/prisma/seed.ts` | `ai_contents` 를 넣지 않는다 |

`User.aiContents` 역관계를 읽는 코드도 없었다. 이 예상이 틀렸다면 `pnpm typecheck` 와
`pnpm test` 가 잡았을 것이고, 둘 다 통과했다 (§4).

### 3-5. `docs/plan/backend/S15P21A503-182-pregame-brief-chatbot-api.md`

완료 기준이 명시한 항목이다. -182 계획서는 *"사전 정보는 **경기 테이블**에 저장된다"* 전제로
쓰여 있었는데, [-488 계획서 §7-4](../../plan/backend/S15P21A503-488-kbo-game-table.md) 에서
`ai_contents` 로 되돌아왔다. **본문을 조용히 덮어쓰지 않고** 머리말에 "2차 정정" 블록을
추가해 무엇이 왜 뒤집혔는지 남기고, 본문 세 곳을 고쳤다.

| 위치 | 고친 것 |
|---|---|
| 머리말 표 | 저장 위치 → `ai_contents`(`gameId` 로) · 스키마 변경 → `gameId`·`gameKey` 추가를 추가 |
| 머리말 | **2차 정정 블록 신설** — 키 표와 "이 티켓이 읽는 곳이 바뀐다" |
| §2 | *"`ai_contents` 는 이 티켓이 쓰지 않는다"* → **"이 티켓이 처음으로 읽는다"** (쓰기는 여전히 0건) |
| §4-4 | 읽는 곳 → 이벤트 → `kbo_games` → `ai_contents.gameId` 경로 |

> 📝 **계획서가 틀렸던 부분.** 계획서 §4-5 는 고칠 줄에 `team_a`·`team_b` 출처를 설명하는
> 줄(구 67행)도 넣었는데, 실제로 보니 **그 줄은 맞다** — 팀명은 이번 변경 뒤에도 `kbo_games`
> 에서 온다. 고치지 않았다. 계획서에서 "고치지 않을 줄" 로 분류했던 나머지(12 · 90 · 310 ·
> 327행)는 예상대로 손대지 않았다.

---

## 4. 검증 결과

### 4-1. 드롭 전 데이터 확인 — 계획서 검증 1번

```
dev  (5442) app       → SELECT count(*), count("userId") FROM ai_contents;  →  0 | 0
test (5443) app_test  → SELECT count(*)                  FROM ai_contents;  →  0
```

옮길 데이터가 없다는 계획서의 전제가 사실이었다. **0 이 아니었으면 멈출 예정이었다.**

### 4-2. 마이그레이션 · 드리프트

```
prisma migrate deploy            →  Applying migration `20260911001309_ai_contents_keys`
                                    All migrations have been successfully applied.

prisma migrate diff --from-migrations prisma/migrations \
                    --to-schema prisma/schema.prisma --exit-code
                                 →  No difference detected.   (EXITCODE=0)
```

두 번째가 **CI(`infra/jenkins/Jenkinsfile.be.ci`)가 Verify 단계에서 돌리는 것과 같은 명령**이다.
마이그레이션 파일과 스키마가 어긋나지 않는다.

test DB(5443)에는 `pnpm test` 의 `db-sync` 훅이 같은 마이그레이션을 자동으로 적용했다.

### 4-3. 새 키가 실제로 성립하는지 — 계획서 검증 6번

dev DB 에서 트랜잭션을 열고 확인한 뒤 **`ROLLBACK` 했다**(끝나고 `ai_contents` 0행 재확인).

| 경우 | 기대 | 결과 |
|---|---|---|
| (a) 같은 경기에 `PRE_INFO` 두 줄 | UNIQUE 위반 | ✅ `duplicate key … (type, "eventKey", "gameKey")=(PRE_INFO, 0, 1) already exists` |
| (b) 다른 경기의 `PRE_INFO` 두 줄 | 통과 | ✅ `INSERT 0 2` |
| (c) `PRE_INFO`(gameId) + `RESULT_SUMMARY`(eventId) 공존 | 통과 | ✅ 세 줄 공존 |
| (d) 사전 정보가 달린 경기 줄 `DELETE` | `Restrict` 로 차단 | ✅ `violates foreign key constraint "ai_contents_gameId_fkey"` |

(a) 의 psql 출력에는 실패 문구가 한 줄 같이 찍혔다 — `\echo` 는 앞 문장이 실패해도 그대로
실행되기 때문이다. **바로 위의 `ERROR:` 줄이 위반이 실제로 났다는 증거다.**

(d) 는 §3-1 의 `Restrict` 판단이 의도대로 동작하는지 본 것이다.

### 4-4. 테스트 · 정적 검사

**`pnpm test`** — 완료 기준에 걸린 명령. 전부 통과했다.

| 묶음 | 결과 |
|---|---|
| `@app/shared` | Test Suites 4/4 · **Tests 53 passed** |
| `contracts` (hardhat) | **196 passing** |
| `be` 단위 | Test Suites 48/48 · **Tests 972 passed** |
| `be` e2e | Test Suites 36 passed / 3 skipped · **Tests 718 passed**, 29 skipped, 6 todo |

e2e 의 skip 3건은 **이 변경과 무관하다** — `rpc-chain` · `rpc-claim` · `rpc-withdrawal`
통합 테스트로, 실제 체인이 붙어 있지 않으면 `describe.skip` 으로 넘어가게 되어 있는 것들이다.
계획서가 핵심으로 지목한 **-263 회귀 테스트**(`bet-confirm-reject.integration-spec.ts`)는
skip 대상이 아니며 통과했다. 이 테스트가 `ai_contents` 를 `type`·`eventId`·`eventKey`·
`content` 로 직접 INSERT 하므로, 남긴 칸들이 그대로 동작한다는 확인도 된다.

**정적 검사** — MR 직전에 **각각 한 번씩만** 돌렸다.

| 명령 | 결과 |
|---|---|
| `pnpm lint` | ✅ exit 0 (`@app/shared` · `be`) |
| `pnpm typecheck` | ✅ exit 0 (`contracts` · `@app/shared` · `be` · `fe`) |
| `pnpm depcruise` | ✅ `no dependency violations found` (281 modules, 1171 dependencies) |

`pnpm typecheck` 가 §3-4 의 예상을 검증한다 — Prisma Client 가 재생성되어 `AiContent` 에서
`userId`·`ownerKey` 가 사라졌는데도 타입 오류가 하나도 나지 않았다. **그 칸을 읽는 코드가
정말 없었다는 뜻이다.**

---

## 5. 아직 안 끝난 것 · 남은 위험

### 5-1. 완료 기준 대비

| 완료 기준 | 상태 |
|---|---|
| 마이그레이션이 적용된다 | ✅ dev·test 양쪽 적용 (§4-2) |
| `pnpm test` 가 통과한다 | ✅ 전 묶음 통과 (§4-4). e2e skip 3건은 실제 체인이 필요한 기존 조건부 suite 로 이 변경과 무관하다 |
| -182 계획서의 관련 서술을 함께 고친다 | ✅ (§3-5) |

### 5-2. 남는 위험 — 넣는 쪽 티켓이 받아야 한다

- **`eventId` 와 `gameId` 를 한 줄에 둘 다 채우면 DB 가 막지 못한다.** `PRE_INFO` 가 두 칸을
  모두 채우면 같은 이벤트에 대해 `gameKey` 만 다른 줄이 여러 개 설 수 있어 멱등성이 깨진다.
  CHECK 제약으로 막고 싶었지만 Prisma 스키마가 CHECK 를 표현하지 못하고 raw SQL 은 §4-2 의
  드리프트 검사를 깨뜨린다. **스키마 주석에 규약으로 못 박았고**, 실제 INSERT 코드가 생기는
  [-504](https://ssafy.atlassian.net/browse/S15P21A503-504) ·
  [-494](https://ssafy.atlassian.net/browse/S15P21A503-494) 에서 테스트로 덮어야 한다.
- **파생 칸을 애플리케이션이 채운다.** `gameKey` 를 빠뜨리면 조용히 `0` 이 들어가 UNIQUE 가
  무의미해진다 (§2-3). `eventKey` 로 -263 이 실제로 밟았던 함정이고, 같은 티켓들에서 본다.

### 5-3. 이 티켓이 일부러 하지 않은 것

- **사전 정보를 넣거나 읽는 코드** — `-504`(넣기) · `-182`(읽기) · `-494`(`RESULT_SUMMARY`).
  이 티켓은 자리만 만들었다.
- **`type` 값을 `packages/shared` 상수로 승격** — 지금은 `VarChar(30)` 자유 문자열이다.
  쓰는 사람이 없는 상수를 미리 만들지 않았다. 값을 확정하는 티켓에서 만든다.
- **`kbo_games` 의 다른 변경** — 역관계 한 줄만 더했다.

### 5-4. 실행하지 못한 검증

- **실제 `PRE_INFO` 적재 경로로 끝까지 돌려보기.** 넣는 코드(`-504`)가 아직 없어서
  §4-3 의 수동 INSERT 로 대신했다. 실제 잡이 생기면 그쪽에서 확인한다.
- **운영·Amoy 환경 적용.** 이 티켓에서는 로컬 dev·test DB 에만 적용했다. 배포 시
  `migrate deploy` 가 기동 훅에서 적용한다 (S15P21A503-272).

### 5-5. 이 티켓과 별개로 발견한 것 (보고만)

`docs/plan/backend/S15P21A503-488-kbo-game-table.md` — **488 의 계획서가 저장소에 없다.**
488 MR 은 결과 문서(`docs/result/backend/S15P21A503-488-kbo-game-table.md`)만 커밋했고
계획서는 untracked 로 남았다. 다른 티켓들은 계획서·결과 문서를 모두 커밋해 왔다
(`docs/plan/backend/` 에 236개). 이 문서와 §3-5 의 -182 정정이 그 계획서를 **링크하고 있어
저장소 안에서는 깨진 링크가 된다.** 어느 커밋에 넣을지는 담당자 판단이 필요하다.
