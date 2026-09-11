# S15P21A503-486 — ai_contents 키 구조 정리 계획

> ⏳ **아직 착수 전이다.** 488(`feature/S15P21A503-488-kbo-game-table`) 작업 중에
> 미리 세운 계획서다. 티켓 상태는 `해야 할 일` 그대로 두었고, 브랜치도 아직 없다.
> **488 이 `develop` 에 머지된 뒤** 브랜치를 따고 상태를 `진행 중` 으로 바꾼다 (§7-1).

## 1. 티켓

- 링크: [S15P21A503-486](https://ssafy.atlassian.net/browse/S15P21A503-486)
- 제목: **[BE] ai_contents 키 구조 정리**
- 브랜치(예정): `feature/S15P21A503-486-ai-contents-keys` ← `develop`
- 담당: 조은진 · 우선순위 **High** · 레이블 `BE` · 스토리 포인트 미지정
- 상위 에픽: [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) — [DEV] 개발 관련 기본 세팅 준비
- 상태: **`해야 할 일`** (계획서만 먼저 씀, 2026-09-10)

**티켓 원문 — 범위와 완료 기준**

> 유저 통계 기능을 만들지 않기로 해 `userId`·`ownerKey`·User 역관계·`userId` 인덱스를 지우고,
> 사전 정보를 담을 수 있게 경기를 가리키는 `gameId`·`gameKey` 를 더해
> UNIQUE 를 `(type, eventKey, gameKey)` 로 바꾼다.
> 사전 정보는 이벤트보다 먼저 필요해 `eventId` 로는 달 수 없다.
> 키를 한 번에 고치려고 두 일을 한 마이그레이션으로 묶는다.
>
> 완료 기준: 마이그레이션이 적용되고 `pnpm test` 가 통과한다.
> **S15P21A503-182 계획서의 관련 서술을 함께 고친다.**

**앞뒤 티켓**

| 관계 | 티켓 | 왜 |
|---|---|---|
| ⛔ 이 티켓을 막는 것 | [-488](https://ssafy.atlassian.net/browse/S15P21A503-488) KBO 경기 테이블 신설 | `ai_contents.gameId` 가 `kbo_games.id` 를 참조한다. 대상 테이블이 먼저 있어야 한다 |
| ➡️ 이 티켓이 막는 것 | [-504](https://ssafy.atlassian.net/browse/S15P21A503-504) 경기 사전 정보 수집 잡 | `PRE_INFO` 를 `gameId` 로 매달아 **넣는다** |
| (연쇄) | [-182](https://ssafy.atlassian.net/browse/S15P21A503-182) 사전 정보·챗봇 API | 그 줄을 **읽는다** |
| (연쇄) | [-494](https://ssafy.atlassian.net/browse/S15P21A503-494) 정산 완료 AI 요약 워커 | `RESULT_SUMMARY` 를 `eventId` 로 매달아 넣는다 |

**순서**: `488` → **`486`** → `504` → `182` · `494`.

---

## 2. 왜 이 작업이 필요한가

`ai_contents` 는 **스키마만 있고 쓰는 코드가 0줄인 테이블**이다. 지금 키 구조를 고치는
이유는 두 가지가 한 자리에서 만나기 때문이다.

**① `userId` 가 가리키던 기능이 없어졌다.**
`RETROSPECT`(유저별 베팅 복기)를 담으려고 `userId`·`ownerKey`·User 역관계·`userId` 인덱스를
두었는데, 그 기능의 티켓 [-206](https://ssafy.atlassian.net/browse/S15P21A503-206)
*"[BE] 배팅 이력 AI 복기·통계 API 구현"* 이 **(작업 취소)** 로 닫혔다.
쓰지 않을 컬럼이 UNIQUE 의 한 자리를 차지하고 있다.

**② 사전 정보를 매달 키가 없다.**
`ai_contents` 는 `eventId` 로만 매달리는데, 사전 정보(`PRE_INFO`)는 **베팅 이벤트가 생기기
전에** 채워진다 — 정오에 수집 잡(-504)이 넣고, 6시간 전에 이벤트 생성 워커(-491)가 이벤트를
만든다. 이벤트가 없는 시점에는 `eventId` 에 넣을 값이 없다.
[-488 계획서 §7-4](./S15P21A503-488-kbo-game-table.md) 에서 *"사전 정보는 `kbo_games` 에
칸을 만들지 말고 `ai_contents` 로 보낸다"* 로 결정하면서, 매달 키를 만드는 일이 이 티켓으로 왔다.

**왜 한 마이그레이션으로 묶나.** 둘 다 **같은 UNIQUE 한 줄**(`(type, eventKey, ownerKey)`)을
건드린다. 따로 하면 같은 제약을 이틀 사이에 두 번 드롭·재생성하게 되고, 그 중간 상태
(`(type, eventKey)` 만 남은 시점)에는 `PRE_INFO` 를 경기별로 여러 줄 넣을 수 없다.
티켓 본문이 *"키를 한 번에 고치려고 두 일을 한 마이그레이션으로 묶는다"* 고 적은 이유다.

---

## 3. 현재 상태

### 3-1. 지금 스키마 (`be/prisma/schema.prisma`, `model AiContent`)

```prisma
model AiContent {
  id      BigInt  @id @default(autoincrement())
  type    String  @db.VarChar(30)
  eventId BigInt?
  userId  BigInt?          // ← 지운다
  content String

  eventKey BigInt @default(0)
  ownerKey BigInt @default(0)   // ← 지운다

  createdAt DateTime @default(now()) @db.Timestamptz(3)
  updatedAt DateTime @updatedAt @db.Timestamptz(3)

  event BettingEvent? @relation(fields: [eventId], references: [id])
  user  User?         @relation(fields: [userId], references: [id])   // ← 지운다

  @@unique([type, eventKey, ownerKey])   // ← (type, eventKey, gameKey) 로
  @@index([eventId, type])
  @@index([userId, type])                // ← 지운다
  @@map("ai_contents")
}
```

`eventKey`·`ownerKey` 는 **NULL 을 0 으로 치환한 파생 컬럼**이다. PostgreSQL 이 UNIQUE 에서
NULL 을 서로 다른 값으로 보기 때문에, 부분 유니크 인덱스 대신 이 방식을 쓴다
(부분 인덱스는 Prisma 스키마 언어로 표현할 수 없고, raw SQL 로 넣으면 CI 의
`migrate diff` 드리프트 검사가 깨진다). 모델 위 주석 블록이 그 사연을 적고 있다.

### 3-2. 이 테이블을 건드리는 코드 — 전부 다

| 위치 | 무엇 | 이 티켓의 영향 |
|---|---|---|
| [`be/src/indexer/handlers/index.ts:59`](../../../be/src/indexer/handlers/index.ts) | 고아 이벤트 삭제 조건 `aiContents: { none: {} }` | **없음.** `event` 역관계만 쓴다 |
| [`be/test/bet-confirm-reject.integration-spec.ts:835`](../../../be/test/bet-confirm-reject.integration-spec.ts) | -263 회귀 테스트 — `type`·`eventId`·`eventKey`·`content` 로 `create` | **없음.** 지우는 컬럼을 쓰지 않는다 |
| `be/prisma/seed.ts` | — | `ai_contents` 를 넣지 않는다 |

**애플리케이션 코드가 `userId`·`ownerKey` 를 쓰는 곳은 0곳이다.**
`User` 모델의 역관계 `aiContents AiContent[]` 도 참조하는 코드가 없다.

### 3-3. 데이터

**모든 환경에서 이 테이블은 비어 있다** — 넣는 코드가 없다. 통합 테스트가 자기 행을
만들고 `afterEach` 에서 지운다. 따라서 **컬럼을 드롭해도 옮길 데이터가 없다.**
(⚠️ 실행 전에 실제로 확인한다 — §5 검증 1번.)

### 3-4. 488 이 남겨 둔 것

488 이 `kbo_games` 를 만들면서 **이 티켓을 가리키는 주석을 이미 심어 두었다.**

```text
// (model KboGame 위)
// ## 사전 정보는 여기 없다
// ai_contents 가 PRE_INFO 를 담는다(S15P21A503-486). 이벤트가 생기기 전에 채워지므로
// 그쪽 줄은 eventId 가 아니라 이 테이블의 id 로 매달린다.
```

`KboGame` 에는 아직 `aiContents` 역관계가 없다. 이 티켓이 넣는다.

---

## 4. 무엇을 할 것인가

### 4-1. `be/prisma/schema.prisma` — `model AiContent`

```prisma
model AiContent {
  id      BigInt  @id @default(autoincrement())
  type    String  @db.VarChar(30)
  eventId BigInt?
  gameId  BigInt?
  content String

  // eventId ?? 0 / gameId ?? 0 — UNIQUE 성립용 파생값.
  eventKey BigInt @default(0)
  gameKey  BigInt @default(0)

  createdAt DateTime @default(now()) @db.Timestamptz(3)
  updatedAt DateTime @updatedAt @db.Timestamptz(3)

  event BettingEvent? @relation(fields: [eventId], references: [id])
  game  KboGame?      @relation(fields: [gameId], references: [id], onDelete: Restrict)

  @@unique([type, eventKey, gameKey])
  @@index([eventId, type])
  @@index([gameId, type])
  @@map("ai_contents")
}
```

**한 줄은 키를 하나만 쓴다.**

| `type` | 매다는 키 | UNIQUE 로 들어가는 값 | 넣는 티켓 |
|---|---|---|---|
| `PRE_INFO` | `gameId` (`eventId` 는 NULL) | `('PRE_INFO', 0, 경기id)` | -504 |
| `RESULT_SUMMARY` | `eventId` (`gameId` 는 NULL) | `('RESULT_SUMMARY', 이벤트id, 0)` | -494 |

`RETROSPECT` 는 없어진다 ([-206](https://ssafy.atlassian.net/browse/S15P21A503-206) 취소).

**`gameId` FK 는 `onDelete: Restrict`.** `eventId` 쪽은 `SET NULL` 인데 여기만 다르게 간다.
이유는 [-263](./S15P21A503-263-replay-bets-fk.md) 이다 — `SET NULL` 은 던지지 않으므로,
경기 줄이 지워지면 `gameId` 만 NULL 이 되고 **파생 `gameKey` 는 옛 값을 그대로 들고 남는다.**
`eventId` 쪽은 replay 가 실제로 이벤트를 지우므로 그 위험을 코드로 막았지만
(-263 회귀 테스트), `kbo_games` 를 지우는 코드는 **지금도 앞으로도 없다.**
없는 삭제 경로에 조용한 손상을 열어 두느니, 시끄럽게 막는다.

### 4-2. `be/prisma/schema.prisma` — 모델 위 주석 블록

지금 주석은 *"`PRE_INFO`·`RESULT_SUMMARY` = 이벤트 공용 (userId NULL) / `RETROSPECT` = 이벤트+유저"*
로 시작한다. **그 세 문장이 전부 틀리게 된다.** 다시 쓴다. 담을 내용:

1. 이 테이블이 AI 산출물 두 종류를 담고, **줄마다 매다는 키가 다르다**는 것 (§4-1 표)
2. NULL 센티널 파생 컬럼을 쓰는 이유 — **기존 설명을 유지한다.** 여전히 유효하다
3. `PRE_INFO` 가 왜 `eventId` 가 아닌지 (이벤트보다 먼저 존재한다)

### 4-3. `be/prisma/schema.prisma` — 역관계 두 곳

| 모델 | 변경 |
|---|---|
| `User` | `aiContents AiContent[]` **삭제** (`be/prisma/schema.prisma:124`) |
| `KboGame` | `aiContents AiContent[]` **추가** |

### 4-4. 마이그레이션 — `pnpm migrate` 가 생성

`be/prisma/migrations/<타임스탬프>_ai_contents_keys/migration.sql`.
**직접 쓰지 않고 Prisma 가 뽑게 한다.** 나올 내용:

```sql
DROP INDEX "ai_contents_userId_type_idx";
DROP INDEX "ai_contents_type_eventKey_ownerKey_key";
ALTER TABLE "ai_contents" DROP CONSTRAINT "ai_contents_userId_fkey";
ALTER TABLE "ai_contents" DROP COLUMN "userId", DROP COLUMN "ownerKey",
  ADD COLUMN "gameId" BIGINT,
  ADD COLUMN "gameKey" BIGINT NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX "ai_contents_type_eventKey_gameKey_key" ON "ai_contents"("type", "eventKey", "gameKey");
CREATE INDEX "ai_contents_gameId_type_idx" ON "ai_contents"("gameId", "type");
ALTER TABLE "ai_contents" ADD CONSTRAINT "ai_contents_gameId_fkey"
  FOREIGN KEY ("gameId") REFERENCES "kbo_games"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
```

생성된 SQL 이 이것과 다르면 **SQL 을 손대지 말고 스키마 쪽을 고쳐 다시 뽑는다** —
손으로 고치면 CI 의 드리프트 검사가 깨진다.

`pnpm migrate` 다음 `pnpm generate` 순서를 지킨다 (루트 `CLAUDE.md` §7).
`be/src/generated/` 는 `.gitignore` 대상이라 커밋에 들어가지 않는다.

### 4-5. `docs/plan/backend/S15P21A503-182-pregame-brief-chatbot-api.md` 정정

완료 기준이 명시한 항목이다. -182 계획서는 **"사전 정보는 경기 테이블에 저장된다"** 전제로
쓰여 있는데, -488 §7-4 에서 뒤집혔다. 고칠 줄:

| 줄 | 지금 | 고칠 방향 |
|---|---|---|
| 11 | 범위 변경 표 — 어디에 저장하나: `경기 테이블(-488)` | `ai_contents` — 단 **`gameId` 로 매달린다(-486)**. "이벤트보다 먼저 존재해야 해서" 라는 이유는 유지 |
| 67 | *"그 값은 경기 테이블(-488)에 저장되고"* | `ai_contents` 로 |
| 75 | *"사전 정보는 경기 테이블(-488)로 가고, `ai_contents` 는 정산 후 요약(-494)이 쓴다"* | 둘 다 `ai_contents` 다. 나뉘는 것은 **키**(`gameId` / `eventId`) |
| 218 | *"경기 테이블(-488)의 사전 정보 칸을 -504·-491 이 채워 두고"* | `ai_contents` 의 `PRE_INFO` 줄로 |
| 232 | *"`ai_contents` 는 이 티켓에서 쓰지 않는다"* | **반대가 됐다.** -182 는 `ai_contents` 를 **읽는다** |

**고치지 않는 줄**: 12 · 90 (팀명은 여전히 `kbo_games` 에서 온다) · 310 · 327
(`-486`·`-488` 이 스키마를 맡는다 — 그대로 맞다).

> 이 정정은 **계획서 본문을 조용히 덮어쓰지 않고**, -182 머리말의 "범위 변경" 블록과 같은
> 방식으로 어느 줄이 왜 바뀌었는지 남긴다. 판단 근거가 사라지지 않게 한다.

### 4-6. 하지 않는 코드 변경

`be/src` 는 **한 줄도 바꾸지 않는다.** §3-2 대로 `userId`·`ownerKey` 를 읽는 코드가 없다.
Prisma Client 재생성으로 타입이 좁아질 뿐이고, 좁아진 타입을 쓰는 곳이 없다.
(⚠️ 이 예상이 틀리면 `pnpm typecheck` 가 잡는다 — §5 검증 4번.)

---

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 데이터가 정말 없는지 | 마이그레이션 **전에** `SELECT count(*), count("userId") FROM ai_contents;` → 둘 다 `0`. 0 이 아니면 **멈추고 보고한다** (드롭 계획이 무효다) |
| 2 | 마이그레이션 적용 | `pnpm migrate` → 새 폴더 1개 생성, 에러 없음 |
| 3 | 스키마·DB 드리프트 없음 | `pnpm generate` 후 CI 가 도는 `prisma migrate diff` 검사와 같은 명령으로 확인 → 차이 없음 |
| 4 | 타입 | `pnpm typecheck` — `userId`·`ownerKey` 를 쓰던 곳이 있었다면 여기서 터진다 |
| 5 | **완료 기준** | `pnpm test` (백엔드 단위 + e2e) 통과. 특히 -263 회귀 테스트 3건 (`bet-confirm-reject.integration-spec.ts`) |
| 6 | 새 키가 실제로 성립하는지 | psql 수동 확인: 같은 경기에 `PRE_INFO` 두 줄 INSERT → **UNIQUE 위반**. 다른 경기면 통과. `PRE_INFO`(gameId)·`RESULT_SUMMARY`(eventId) 공존 → 통과. **테스트 코드로 남기지 않는다** (§6) |
| 7 | 모듈 경계 | `pnpm depcruise` — 스키마만 바꿔 영향 없을 것이나 한 번 돈다 |
| 8 | MR 직전 | `pnpm lint` · `pnpm typecheck` **각각 1회** |

---

## 6. 하지 않을 것

- **사전 정보를 넣거나 읽는 코드.** -504(넣기) · -182(읽기) · -494(`RESULT_SUMMARY`) 의 몫이다.
  이 티켓은 **자리만 만든다.**
- **`type` 값을 상수로 승격.** 지금 `type` 은 `VarChar(30)` 자유 문자열이고
  `packages/shared` 에 AI 콘텐츠 타입 상수가 없다. 실제로 쓰는 티켓이 값을 확정할 때
  거기서 만든다. 쓰는 사람이 없는 상수를 미리 만들지 않는다.
- **`eventId` XOR `gameId` 를 DB 로 강제하는 CHECK 제약.** Prisma 스키마가 CHECK 를 표현하지
  못하고, raw SQL 로 넣으면 §5-3 의 드리프트 검사가 깨진다. **규약으로 두고 주석에 적는다**
  (§7-2 의 남는 위험).
- **`kbo_games` 변경.** 역관계 한 줄만 더한다. 칸 추가·삭제는 488 의 영역이다.
- **-182 계획서의 §4-7·§4-8·§7 손대기.** 챗봇·fallback 부분은 이 변경과 무관하다.
- **`ai_contents` 용 새 인덱스·파티션·정리 잡.** 요청받지 않았고 행이 0개다.
- **FE·AI 폴더.** 이 테이블은 아직 어느 응답에도 노출되지 않는다.

---

## 7. 열린 질문

### 7-1. 488 머지를 기다릴 것인가, 488 브랜치 위에 쌓을 것인가

`ai_contents.gameId` 가 `kbo_games.id` 를 참조하므로 **488 의 마이그레이션이 먼저** 있어야 한다.
두 갈래가 있다.

| | 방법 | 좋은 점 | 나쁜 점 |
|---|---|---|---|
| **A (추천)** | 488 이 `develop` 에 머지된 뒤 `develop` 에서 브랜치 | 마이그레이션 순서가 저장소 시간 순서와 일치한다. MR 이 독립적이다 | 488 MR 이 머지될 때까지 시작 못 한다 |
| **B** | `feature/S15P21A503-488-kbo-game-table` 위에 브랜치 | 지금 바로 이어서 할 수 있다 | 488 MR 에 리뷰 수정이 들어오면 재정렬해야 한다. MR 두 개가 엮인다 |

**추천은 A.** 488 은 지금 검증 단계라 곧 머지된다. B 로 벌 수 있는 시간이 며칠 치인데
마이그레이션 폴더 이름이 타임스탬프라 순서가 꼬이면 되돌리기가 번거롭다.
→ **결정 필요.**

### 7-2. 남는 위험 (결정이 아니라 기록)

- **`eventId` 와 `gameId` 가 둘 다 채워진 줄**을 DB 가 막지 못한다. 그런 줄이 생기면
  같은 `(type, eventId)` 조합이 `gameKey` 만 다르게 여러 줄 존재할 수 있어 멱등성이 깨진다.
  넣는 쪽(-504 · -494)이 **하나만 채우는 것**을 지켜야 한다. 스키마 주석에 못 박고,
  실제 INSERT 코드가 생기는 티켓에서 테스트로 덮는다.
- **파생 컬럼을 애플리케이션이 채운다.** `gameKey` 를 빠뜨리고 `gameId` 만 넣으면
  `gameKey` 가 기본값 0 으로 들어가 UNIQUE 가 무의미해진다. `eventKey` 와 같은 함정이고
  -263 이 실제로 밟은 적이 있다. 넣는 티켓에서 같이 본다.
