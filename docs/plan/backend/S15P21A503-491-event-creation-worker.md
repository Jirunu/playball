# S15P21A503-491 — 경기 시작 6시간 전 베팅 이벤트 생성 워커

| | |
|---|---|
| **티켓** | [S15P21A503-491](https://ssafy.atlassian.net/browse/S15P21A503-491) [BE] 경기 시작 6시간 전 베팅 이벤트 생성 워커 |
| **상위 에픽** | [S15P21A503-5](https://ssafy.atlassian.net/browse/S15P21A503-5) [DEV] 1.1 관리자가 예측 주제를 생성할 수 있다 |
| **브랜치** | `feature/S15P21A503-491-event-creation-worker` (`develop` 기준) |
| **담당** | 조은진 · 우선순위 High · 레이블 BE |
| **상태** | 진행 중 |

**티켓 본문**

> 경기 시작 6시간 전이 지났는데 아직 이벤트가 없는 경기를 찾아 베팅 이벤트를 생성한다.
> 사전 정보가 아직 없으면 먼저 수집한 뒤 만든다.
> 최소·최대 베팅액과 생성 리드타임(6시간), 마감 리드타임(경기 30분 전)은 코드 상수로 둔다.
> 배팅 시작은 이벤트가 생성되는 시점이다.

**완료 기준**

1. 경기당 이벤트가 하나만 생성된다
2. 취소된 경기는 건너뛴다
3. 마감 시각이 이미 지난 경기는 건너뛴다
4. 한 경기가 실패해도 나머지는 진행된다

---

## 1. 왜 이 작업이 필요한가

지금 베팅 이벤트를 만드는 길은 **관리자가 손으로 `POST /admin/betting-events` 를 부르는 것
하나뿐이다.** 제목·선택지 라벨·마감 시각·최소/최대 베팅액을 사람이 매 경기 입력한다.
KBO 정규시즌은 하루 5경기라 그 입력이 매일 다섯 번 반복되고, **6시간 전이라는 시각을
사람이 지켜야 한다.**

`kbo_games` 테이블(-488)과 사전 정보 수집 잡(-504)은 이미 들어와 있다. 파이프라인에서
빠진 칸이 이 티켓이다.

```text
[06:00] -490 일정 수집       kbo_games 에 줄 생성 (bettingEventId = null)      ← 아직 없다
[12:00] -504 사전 정보 수집   ai_contents 에 gameId 로 매달아 넣는다             ← 있다
[ 6h전] -491 이벤트 생성      대기 줄 INSERT(gameId 포함) → 온체인 createEvent   ← 이 티켓
        인덱서              EventCreated 결합 → kbo_games.bettingEventId 기록   ← 있다
```

`pending_event_metadata.gameId` 칸은 -488 이 **이 워커를 위해 미리 뚫어 둔 칸**이다.
지금 그 칸에 **쓰는** 코드가 저장소에 하나도 없다 — 인덱서는 읽기만 하고 있고
([`event-created.ts:160`](../../../be/src/indexer/handlers/event-created.ts#L160)),
쓰는 쪽이 이 티켓이다.

**-488 이 이 티켓으로 미룬 결정이 하나 있다.** *"한 경기에 이벤트가 둘 생기는 경우"* —
전송이 실패해 다시 만들 때 *"먼저 붙은 것을 유지"* 와 *"마지막 시도를 채택"* 중 무엇인지.
재시도를 만드는 것이 이 워커라 여기서 정해야 한다 (§6-2).

## 2. 현재 상태 — 무엇이 있고 무엇이 없나

### 2-1. 있는 것

| 자리 | 내용 |
|---|---|
| `kbo_games` 테이블 | `gameDate` · `startsAt` · `awayTeam` · `homeTeam` · `status` · `bettingEventId?`. `@@index([status, startsAt])` 가 **이 워커의 조회 축**으로 이미 잡혀 있다 |
| `pending_event_metadata.gameId` | 이 워커가 적을 칸. `@unique` 없음 — 재시도 시 줄이 둘 이상 생기는 것이 대기소의 설계다 |
| 인덱서 결합 | `pending.gameId` 를 따라가 `kbo_games.bettingEventId` 를 채운다 — **완성돼 있다** |
| `AdminTxPort.createEvent()` | `{ metadataHash, closesAt, optionCount, minAmount, maxAmount }` → `SentTx`. mock · rpc 어댑터 둘 다 있다 |
| `computeMetadataHash()` | `@app/shared`. 해시 대상은 제목 + 설명 + 라벨 배열 + `startsAt` |
| `PregameCollectWorker` | 같은 모듈(`modules/kbo-games`). 사전 정보를 AI 에서 받아 `ai_contents` 에 넣는다 |
| `PregameCollectScheduler` | `@nestjs/schedule` 의 `@Cron`. **부팅 보충 실행 + 중복 진입 차단 + 종료 대기** 패턴의 본보기 |
| `EVENT_CREATION_LEAD_MS` | `kbo-games.constants.ts` 에 **이미 있다**(6시간). -504 가 "생성 시각이 지난 경기 제외" 에 쓰려고 먼저 넣어 뒀고, 머리말에 *"생성 워커가 들어오면 같은 값을 쓴다"* 고 적혀 있다 |
| **일정 수집 잡 (-490)** | 2026-09-11 `develop` 에 머지됐다. `ScheduleCollectWorker` 가 매일 06시(KST)에 `kbo_games` 를 채운다 — **파이프라인 앞칸이 메워졌다** |

### 2-2. 없는 것

| 빠진 것 | 영향 |
|---|---|
| 마감 리드타임 상수 | 30분. 없다 |
| 최소·최대 베팅액 상수 | 없다. 시드는 `1_000n` / `100_000n` 을 쓴다 |
| 워커가 쓸 생성자(`createdBy`) | 대기 줄의 `createdBy` 는 `users` FK 라 실재하는 사용자가 필요한데, 워커에는 요청자가 없다 (§6-1) |

### 2-3. 🔴 제약 — 워커가 `BettingEventsService.createEvent()` 를 부를 수 없다

depcruise 규칙 `no-cross-module-import` 가 `src/modules/<A>/` → `src/modules/<B>/` 를 막는다
([`.dependency-cruiser.cjs:4`](../../../be/.dependency-cruiser.cjs#L4)). 워커의 자리는
`modules/kbo-games` 이고(모듈 머리말이 *"이벤트 생성 워커(-491)가 같은 자리에 들어온다"* 고
못 박아 뒀다), `createEvent` 는 `modules/betting-events` 에 있다.

**그래서 생성 절차를 워커가 직접 쓴다.** 공유되는 것은 모듈 바깥에 있는 것들뿐이다 —
`computeMetadataHash`(`@app/shared`) · `AdminTxPort`(`clients/chain`) · `PrismaService`(`common`).
겹치는 코드는 *대기 줄 INSERT → 전송 → txHash 기록* 약 40줄이다. 대안은 §6-5 에 적었다.

## 3. 무엇을 할 것인가 — 파일 단위

### 3-1. 새로 만드는 파일

| 파일 | 내용 |
|---|---|
| `be/src/modules/kbo-games/event-creation.worker.ts` | 후보 조회 → 사전 정보 확인/수집 → 해시 계산 → 대기 줄 INSERT(`gameId` 포함) → `adminTx.createEvent()` → txHash 기록. 경기마다 try/catch |
| `be/src/modules/kbo-games/event-creation.scheduler.ts` | `@Cron` 주기 발화 + 부팅 실행. `PregameCollectScheduler` 의 중복 진입 차단·종료 대기 패턴을 그대로 따른다 |
| `be/src/modules/kbo-games/event-creation.worker.spec.ts` | 목 기반 유닛 — 조회 조건 · 건너뛰기 · 한 건 실패 격리 · 해시 입력 |
| `be/test/event-creation.integration-spec.ts` | 실 DB — **경기당 이벤트 하나**(두 번 돌려 대기 줄 수를 센다) · `gameId` 가 실제로 적히는지 |

### 3-2. 고치는 파일

| 파일 | 변경 |
|---|---|
| `be/src/modules/kbo-games/kbo-games.constants.ts` | `EVENT_CLOSE_LEAD_MS`(30분) · `EVENT_MIN_BET` · `EVENT_MAX_BET` · `EVENT_CATEGORY` 추가. `EVENT_CREATION_LEAD_MS` 는 **그대로 쓴다** |
| `be/src/modules/kbo-games/kbo-games.module.ts` | `AdminTxModule` import + 새 워커·스케줄러 provider. 머리말의 *"-491 이 같은 자리에 들어온다"* 를 현재형으로 |
| `be/src/modules/kbo-games/pregame-collect.worker.ts` | `collectOne` 을 `private` → 공개 메서드로. 티켓의 *"사전 정보가 아직 없으면 먼저 수집한 뒤 만든다"* 가 이것을 요구한다. 같은 모듈이라 경계 위반이 아니다 |

**스키마 변경은 없다 — 마이그레이션도 없다.** -488 이 `pending_event_metadata.gameId` 를
이미 뚫어 뒀다.

### 3-3. 워커 한 회차

```text
runOnce(now)
 ├ 후보 조회  kbo_games WHERE
 │     status          = 'SCHEDULED'                ← 완료기준 2 (취소 경기 제외)
 │     startsAt       <= now + 6h                   ← 생성 리드타임이 지났다
 │     startsAt        > now + 30m                  ← 완료기준 3 (마감이 아직 안 지났다)
 │     bettingEventId IS NULL                       ← 아직 이벤트가 없다
 │     pendingMetadata NONE                         ← 완료기준 1 (§6-2)
 │   ORDER BY startsAt ASC
 │
 └ 경기마다 (try/catch — 완료기준 4)
     ① 사전 정보 확인 → 없으면 pregameCollect.collectOne(game)
     ② closesAt  = startsAt − 30m
        labels   = [awayTeam, homeTeam]
        title    = "M/D {awayTeam} vs {homeTeam}"   ← 해시 대상. 한 번 정하면 못 고친다
        hash     = computeMetadataHash({ title, description: null, labels, startsAt })
     ③ pendingEventMetadata.create({ …, gameId: game.id, createdBy: 관리자 })
     ④ adminTx.createEvent({ hash, closesAt, optionCount: 2, minAmount, maxAmount })
     ⑤ 대기 줄에 chainId · txHash 기록
```

**`FINISHED` 도 자동으로 걸러진다** — 이미 끝난 경기는 `startsAt > now + 30m` 을 통과하지
못한다. 상태 조건 `SCHEDULED` 하나가 취소·종료를 함께 막는다.

**`startsAt` 은 `kbo_games` 값을 그대로 해시에 넣는다.** DTO 경로처럼 문자열을 파싱하지
않으므로 `UTC_OFFSET_SUFFIX` 검사가 필요 없다 — 이미 `Timestamptz` 다.

### 3-4. 상수 값 (제안)

| 상수 | 값 | 근거 |
|---|---|---|
| `EVENT_CREATION_LEAD_MS` | 6h | **이미 있다.** 티켓 본문 |
| `EVENT_CLOSE_LEAD_MS` | 30m | 티켓 본문 |
| `EVENT_MIN_BET` | `1_000n` | [`seed.ts:288`](../../../be/prisma/seed.ts#L288) 과 맞춘다 |
| `EVENT_MAX_BET` | `100_000n` | [`seed.ts:289`](../../../be/prisma/seed.ts#L289) |
| `EVENT_CATEGORY` | `'KBO'` | `CreateBettingEventRequestDto` 의 예시값 |
| `EVENT_CREATION_POLL_CRON` | `'*/5 * * * *'` | **확정** — §6-4 |

> 화면 마감은 `closesAt − CLOSE_MARGIN_SECONDS`(로컬 15초 / Amoy 45초)라 실제로는 경기 시작
> 30분 15초 전쯤 닫힌다. 30분 대비 무시할 수준이라 보정하지 않는다.

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 후보 조회 조건 | 유닛 — 취소(`CANCELLED`) · 종료(`FINISHED`) · 이벤트 있음 · 6시간 아직 안 됨 · 마감 지남 다섯 경기를 넣고 **후보가 0건**인지 |
| 2 | 완료기준 1 (경기당 하나) | 통합 — `runOnce` 를 **두 번** 돌리고 `pending_event_metadata` 행 수가 1인지 |
| 3 | 완료기준 4 (실패 격리) | 유닛 — 첫 경기의 `adminTx.createEvent` 를 throw 시키고 둘째 경기가 전송되는지 |
| 4 | 사전 정보 선행 수집 | 유닛 — 사전 정보 없는 경기에서 `collectOne` 이 **먼저** 불리는지 (호출 순서) |
| 5 | `gameId` 기록 | 통합 — 대기 줄의 `gameId` 가 실제 `kbo_games.id` 인지 (인덱서가 따라갈 수 있는 값인지) |
| 6 | 해시 입력 | 유닛 — `computeMetadataHash` 에 넘어간 `{ title, labels, startsAt }` 가 기대와 같은지 |
| 7 | 모듈 경계 | `pnpm depcruise` — `no-cross-module-import` 위반 0 |
| 8 | MR 직전 1회 | `pnpm lint` · `pnpm typecheck` |

> **2026-09-11 갱신** — 계획 당시 *"-490 이 없어 운영 경로를 검증할 수 없다"* 고 적었으나,
> 작업 중 -490 이 `develop` 에 머지됐다. 브랜치를 `develop` 767920c 로 올려 받았고
> `kbo-games.module.ts` 충돌(잡이 셋이 됨)을 합쳐서 해결했다. 테스트는 여전히 줄을 직접
> 넣지만, **운영에서 `kbo_games` 가 비어 있지는 않게 됐다.**

## 5. 하지 않을 것

| 항목 | 이유 |
|---|---|
| 일정 수집 잡 (-490) | 별도 티켓. 이 워커는 `kbo_games` 를 **읽기만** 한다 |
| 생성 후 취소된 경기 감지 | -495(조회 API) · -503(FE) · -191(취소 API, 이미 있음) 몫. 이 티켓의 완료 기준은 **생성 시점**만 다룬다 |
| 사후 요약 생성 (-494) | 별도 티켓 |
| `BettingEventsService.createEvent` 리팩터링 | 관리자 수동 생성 경로는 지금 정상이다. 망가지지 않은 것을 건드리지 않는다 (CLAUDE.md 2-3) |
| 워커 수동 실행 API | 요청받지 않았다 |
| 스키마 변경 · 마이그레이션 | -488 이 칸을 이미 뚫어 뒀다 |
| FE · 인덱서 | 인덱서는 완성돼 있고 FE 는 이 워커를 모른다 |

## 6. 열린 질문 — 결정이 필요하다

### 6-1. ✅ 워커가 쓸 `createdBy` — **A 안 확정** (2026-09-11)

`pending_event_metadata.createdBy` 는 `users` FK 이고 NOT NULL 이다. 워커에는 요청자가 없다.

| 안 | 방법 | 대가 |
|---|---|---|
| **A (권장)** | 매 회차 `users WHERE role='ADMIN' ORDER BY id ASC LIMIT 1` 을 찾아 쓴다. 없으면 **그 회차를 통째로 건너뛰고 경고 로그** | 새 설정이 없다. 시드의 `loginId='admin'` 이 자연히 잡힌다 |
| B | `EVENT_WORKER_ADMIN_LOGIN_ID` 환경변수 | 운영자가 지정할 수 있지만 **요청받지 않은 설정 옵션**이다 (CLAUDE.md 2-2) |
| C | 워커 전용 시스템 계정을 만든다 | 마이그레이션·시드 변경이 따라온다. 범위가 커진다 |

A 를 권한다. 관리자 목록에 생성자가 관리자로 찍히는 것이 자연스럽고, 손으로 만든 이벤트와의
구분은 `gameId` 유무가 이미 해 준다.

### 6-2. ✅ 재시도 정책 — **A 안 "먼저 붙은 것을 유지" 확정** (2026-09-11)

-488 이 이 티켓으로 미룬 결정이다.

전송 직후부터 인덱서 결합까지 `bettingEventId` 는 계속 `NULL` 이다. 조건이 그것뿐이면
**다음 틱(5분 뒤)이 같은 경기로 이벤트를 하나 더 만든다** — 완료기준 1 위반이다.

| 안 | 후보 조건 | 결과 |
|---|---|---|
| **A (권장) — "먼저 붙은 것을 유지"** | `bettingEventId IS NULL` **AND 대기 줄이 없다** | 경기당 시도 1회. 전송이 되돌려지면(`REVERTED`·가스 부족) 기존 코드처럼 대기 줄을 지우므로 **다음 틱이 다시 시도한다.** `CHAIN_SEND_FAILED` 면 대기 줄이 남아 재시도가 막히고, 대신 `GET /admin/betting-events/pending` 장기 잔류 목록에 뜬다 |
| B — "N분 지나면 재시도" | 대기 줄이 N분 이상 묵었으면 다시 만든다 | 전송이 실제로는 성공했는데 늦게 채굴되는 경우 **이벤트가 둘 생긴다.** 온체인이라 되돌릴 수 없다 |

A 를 권한다. 완료기준 1 을 문자 그대로 지키고, 막힌 경우가 조용히 묻히지 않고 이미 있는
관리자 화면에 드러난다. **B 는 온체인에 중복을 만들 수 있어 위험이 비대칭이다.**

### 6-3. ✅ 제목 형식 — **`M/D {away} vs {home}` 확정** (2026-09-11)

`title` 은 `metadataHash` 대상이라 **생성 후 수정 불가**다 (상태머신 규칙 6).

- 제안: `"9/11 두산 베어스 vs LG 트윈스"` — `M/D {away} vs {home}`, 날짜는 **KST 달력**(`gameDate`)
- `CreateBettingEventRequestDto` 의 예시값과 같은 모양이다
- 팀명은 스크래퍼 값 그대로 쓴다 (`kbo_games` 머리말: BE 는 형식을 바꾸지 않는다)

`gameDate` 가 KST 달력 DATE 라 `M/D` 는 시각 계산 없이 나온다.

### 6-4. ✅ 폴링 주기 — **5분 고정으로 결정** (2026-09-11)

`@Cron('*/5 * * * *')`. 값은 `EVENT_CREATION_POLL_CRON` 상수 **하나**에 담는다.

티켓이 *"리드타임은 코드 상수로 둔다"* 고 했고 새 환경변수는 요청받지 않았다.
6시간 리드타임에 5분 오차는 무의미하다 — 베팅 창이 5시간 25~30분 열린다.

**주기를 조절 가능하게 만드는 것은 별도 티켓으로 미룬다.** 지금 구조에서 그 티켓이 건드릴
곳은 셋뿐이다 — `env.schema.ts` · `.env.example` · 스케줄러의 `@Cron` → `setInterval`.
**워커(`runOnce`)는 손대지 않는다.** 시각 판정을 스케줄러가 아니라 워커에 두기 때문이고,
-504 가 같은 이유로 같은 모양이다 (`pregame-collect.worker.ts` 머리말).

> `SchedulerRegistry` 로 런타임에 크론을 다시 등록하는 길도 있다(6.1.3 에 있다). 주기를
> 운영 중에 바꿔야 할 이유가 실제로 생긴 뒤에 한다 — 지금은 요청받지 않은 유연성이다
> (CLAUDE.md 2-2).

**남는 트레이드오프** — 저장소에 폴러 방식이 두 가지가 된다. `setInterval` + 환경변수
(인덱서 · 릴레이어 · `charge-mint` 등 넷)와 `@Cron` + 코드 상수(-504 · 이 티켓).
-504 가 이미 갈라 놨고 그 파일 머리말이 이유를 적어 뒀다.

### 6-5. ✅ 생성 절차 40줄 중복 — **A 안 수용 확정** (2026-09-11)

§2-3 의 depcruise 제약 때문에 *대기 줄 INSERT → 전송 → txHash 기록* 이 두 곳에 생긴다.

| 안 | 내용 | 대가 |
|---|---|---|
| **A (권장)** | 중복을 받아들인다 | 두 경로가 어긋날 수 있다. 다만 갈라지는 부분이 실제로 있다 — 워커는 `gameId` 를 쓰고 HTTP 4xx 매핑이 없다 |
| B | 공용 서비스를 `common/` 이나 `clients/` 로 뺀다 | 도메인 로직이 도메인 없는 층으로 내려간다 |
| C | 워커를 `modules/betting-events` 에 둔다 | 경계 문제가 방향만 바뀐다 — 사전 정보 수집(`kbo-games`)을 못 부른다. 그리고 `kbo-games.module.ts` 머리말이 -491 의 자리를 여기로 명시해 뒀다 |

A 를 권한다. 다만 **두 경로가 같은 해시 규약을 쓴다는 사실**을 양쪽 주석에 남긴다.

---

> ✅ **열린 질문 다섯 개 전부 확정됐다** (2026-09-11). 구현을 시작한다.
