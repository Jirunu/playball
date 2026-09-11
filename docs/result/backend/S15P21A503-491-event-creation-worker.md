# S15P21A503-491 — 경기 시작 6시간 전 베팅 이벤트 생성 워커 (결과)

| | |
|---|---|
| **티켓** | [S15P21A503-491](https://ssafy.atlassian.net/browse/S15P21A503-491) [BE] 경기 시작 6시간 전 베팅 이벤트 생성 워커 |
| **브랜치** | `feature/S15P21A503-491-event-creation-worker` |
| **계획서** | [`docs/plan/backend/S15P21A503-491-event-creation-worker.md`](../../plan/backend/S15P21A503-491-event-creation-worker.md) |
| **결과** | KBO 경기를 읽어 **5분마다** 베팅 이벤트를 온체인에 만드는 백그라운드 잡을 넣었다. 스키마 변경 없음. 새 환경변수 없음 |

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것들

### 베팅 이벤트는 DB 가 아니라 체인이 만든다

이 프로젝트에서 *"이벤트를 만든다"* 는 **`betting_events` 에 INSERT 하는 일이 아니다.**
이벤트 번호는 온체인 컨트랙트가 채굴 시점에 정하고, DB 의 줄은 그 로그를 인덱서가 받아서
만든다. 그래서 만드는 쪽은 **번호를 모른 채** 트랜잭션만 보낸다.

```text
① 대기소에 메타데이터 저장     pending_event_metadata  (제목·라벨·시작시각 + 해시)
② 온체인 createEvent 전송      해시만 체인에 올라간다
         ↓ 채굴 → EventCreated 로그
③ 인덱서가 해시로 짝을 찾아    betting_events · betting_options 생성
```

| 용어 | 뜻 |
|---|---|
| **대기 줄** | `pending_event_metadata` 의 한 행. ①에서 넣고 ③ 이후에도 **지워지지 않는다** |
| **`metadataHash`** | 제목 + 설명 + 라벨 + 시작시각을 keccak256 한 값. ①과 ③을 잇는 **유일한 결합 키** |
| **장기 잔류 줄** | 대기 줄은 있는데 `betting_events` 에 짝이 없는 상태 = **전송이 실패했다는 신호**. `GET /admin/betting-events/pending` 이 보여준다 |

### `kbo_games` 와 `betting_events` 는 다른 축이다

`kbo_games` 는 **실제 야구 경기**(예정/종료/취소)이고 `betting_events` 는 **베팅 상품**이다.
경기가 취소돼도 이벤트는 `OPEN` 인 채로 남을 수 있다 — 그 조합을 찾는 것은 별도 티켓(-495)이다.

이 워커가 하는 일은 **둘을 잇는 것**이다. 잇는 방법은 `pending_event_metadata.gameId` 에
경기 번호를 적어 두는 것이고, 인덱서가 ③에서 그 값을 따라가 `kbo_games.bettingEventId` 를
채운다. 그 칸은 -488 이 **이 워커를 위해 미리 뚫어 둔 것**이라 지금까지 쓰는 코드가 없었다.

---

## 1. 구조 — 무엇이 어디에 생겼나

### 1-1. 파일

```text
be/src/modules/kbo-games/
├── kbo-games.constants.ts          ← 고침  상수 5개 추가
├── kbo-games.module.ts             ← 고침  AdminTxModule + 생성 잡 배선
├── pregame-collect.worker.ts       ← 고침  collectOne 을 공개로
├── pregame-collect.scheduler.ts             (기존, 건드리지 않음)
├── schedule-collect.worker.ts               (-490, 건드리지 않음)
├── schedule-collect.scheduler.ts            (-490, 건드리지 않음)
├── event-creation.worker.ts        ← 새로  후보 선별 · 생성 절차 · 실패 처리
├── event-creation.scheduler.ts     ← 새로  5분 cron
└── event-creation.worker.spec.ts   ← 새로  유닛 19개

be/test/
└── event-creation.integration-spec.ts  ← 새로  실 DB 통합 8개
```

> **작업 중 -490(일정 수집 잡)이 `develop` 에 머지됐다.** 브랜치를 767920c 로 올려 받고
> `kbo-games.module.ts` 충돌을 합쳐서 해결했다 — 잡이 둘에서 **셋**이 됐고, `AdminTxModule`
> 은 이 티켓만 쓴다. 그 뒤 모든 검증을 다시 돌렸다(§3).

**컨트롤러가 없다.** 이 모듈이 여는 HTTP 경로는 없고 백그라운드 잡뿐이다.

### 1-2. 파이프라인에서의 자리

```text
[06:00] -490 일정 수집       kbo_games 에 줄 생성                     ← 있다 (작업 중 머지됨)
[12:00] -504 사전 정보 수집   ai_contents 에 gameId 로 매달아 넣는다     ← 있다
[5분마다] ★ -491 이벤트 생성  ① 후보 경기를 훑는다
                            ② 사전 정보가 없으면 먼저 채운다
                            ③ 대기 줄 INSERT — gameId 를 함께 적는다   ★ 이 티켓의 핵심
                            ④ 온체인 createEvent 전송
        인덱서              해시로 결합 → kbo_games.bettingEventId 기록  ← 있다
```

### 1-3. 완료 기준 넷을 무엇이 지키는가

| 완료 기준 | 지키는 것 | 확인한 곳 |
|---|---|---|
| 경기당 이벤트가 하나만 | 후보 조건 `pendingMetadata: { none: {} }` | **통합** — 두 번 돌려 행 수를 센다 |
| 취소된 경기는 건너뛴다 | 후보 조건 `status: 'SCHEDULED'` | 유닛 + 통합 |
| 마감이 지난 경기는 건너뛴다 | 후보 조건 `startsAt > now + 30분` | 유닛 + 통합 |
| 한 경기 실패가 나머지를 막지 않는다 | 경기마다 try/catch | 유닛 |

### 1-4. 후보 조건 다섯 줄

이 다섯 줄이 이 티켓의 절반이다.

```ts
where: {
  status: 'SCHEDULED',                                    // 취소·종료 제외
  startsAt: {
    lte: new Date(now.getTime() + EVENT_CREATION_LEAD_MS), // 6시간 안으로 들어왔다
    gt:  new Date(now.getTime() + EVENT_CLOSE_LEAD_MS),    // 마감이 아직 안 지났다
  },
  bettingEventId: null,                                   // 아직 이벤트가 없다
  pendingMetadata: { none: {} },                          // 보낸 적도 없다
}
```

**`FINISHED` 를 따로 막지 않아도 된다.** 이미 끝난 경기는 `startsAt > now + 30분` 을
통과하지 못한다. 상태 조건 하나가 취소·종료를 함께 거른다.

---

## 2. 그다음 코드 — 파일별로

### 2-1. `event-creation.worker.ts` — 왜 관리자 API 를 재사용하지 않았나

똑같은 절차가 `modules/betting-events/betting-events.service.ts` 의 `createEvent()` 에 이미
있다. 그런데 **부를 수가 없다.**

저장소에 이 규칙이 걸려 있다 ([`be/.dependency-cruiser.cjs`](../../../be/.dependency-cruiser.cjs)):

```text
src/modules/A/  →  src/modules/B/     ❌ no-cross-module-import
```

| 워커를 어디 두든 | 못 부르는 것 |
|---|---|
| `modules/kbo-games` | `betting-events` 의 `createEvent` |
| `modules/betting-events` | `kbo-games` 의 사전 정보 수집 |

**어느 쪽에 둬도 한쪽은 못 부른다.** `kbo-games.module.ts` 머리말이 -491 의 자리를 이쪽으로
이미 명시해 뒀으므로 그대로 두고, 모듈 바깥에 있는 셋을 직접 부른다.

| 부르는 것 | 어디 | 모듈인가 |
|---|---|---|
| `computeMetadataHash` | `packages/shared` | 아니다 |
| `AdminTxPort` | `be/src/clients/chain` | 아니다 |
| `PrismaService` | `be/src/common` | 아니다 |

겹치는 코드는 *대기 줄 INSERT → 전송 → txHash 기록* 약 40줄이다. 🔴 **두 경로가 같은 해시
규약을 쓴다** — 한쪽의 해시 입력이 바뀌면 다른 쪽도 함께 바꿔야 인덱서가 양쪽을 같은 방식으로
결합한다. 양쪽 주석에 이 사실을 적어 뒀다.

갈라지는 부분도 실제로 있다. 이 워커만 `gameId` 를 적고, HTTP 4xx 매핑이 없으며, 입력
검증(`assertConsistent`)도 없다 — 값을 사람이 아니라 코드가 만들기 때문이다.

### 2-2. 경기당 하나를 지키는 것은 `bettingEventId` 가 아니다

가장 틀리기 쉬운 자리다. *"이벤트가 없는 경기"* 를 `bettingEventId IS NULL` 로만 읽으면
안 된다 — **전송 직후부터 인덱서 결합까지 그 칸은 계속 `NULL`** 이기 때문이다.

```text
12:30:00  워커가 전송        bettingEventId = NULL
12:35:00  다음 틱           bettingEventId = NULL  ← 또 만든다!
12:35:04  인덱서가 결합      bettingEventId = 8
```

그래서 *"대기 줄이 없다"* 를 함께 건다. **-488 이 이 티켓으로 미뤄 둔 결정**이었고,
*"먼저 붙은 것을 유지"* 로 정했다.

| 전송 결과 | 대기 줄 | 다음 틱 |
|---|---|---|
| 성공 | 남는다 → 인덱서가 결합 | 후보 아님 |
| `REVERTED` · 가스 부족 | **지운다** (체인에 안 갔음이 확실) | 다시 시도한다 |
| `CHAIN_UNREACHABLE` · `NONCE_CONFLICT` · `UNKNOWN` | 남긴다 (갔는지 모른다) | 후보 아님 — 장기 잔류 목록에 뜬다 |

🔴 **`UNKNOWN` 을 지우는 목록에 넣으면 안 된다.** 갔는지 모르는 트랜잭션의 대기 줄을 지우면,
그것이 뒤늦게 채굴됐을 때 인덱서가 결합할 짝을 잃는다. `betting-events.service.ts` 의
`DISCARD_PENDING_ON` 과 **같은 이유로 같은 목록**이다.

### 2-3. 제목은 한 번 정하면 못 고친다

```ts
`${month}/${day} ${game.awayTeam} vs ${game.homeTeam}`   // "9/11 두산 vs LG"
```

`title` 은 `metadataHash` 대상이라 **생성 후 수정 불가**다(상태머신 규칙 6). 형식을 바꾸면
그 뒤 경기부터 다른 해시가 나오고, 이미 만들어진 이벤트의 제목은 고칠 방법이 없다.

날짜를 `gameDate` 에서 뽑고 `startsAt` 에서 뽑지 않는다. `gameDate` 는 KST 달력 `DATE` 라
UTC 자정으로 저장되므로 `getUTC*` 로 읽으면 시간대 보정 없이 그 날짜가 나온다. `startsAt`
(KST 18:30 = UTC 09:30)을 쓰면 경기에 따라 **날짜가 하루 밀린다.**

팀명은 스크래퍼 값을 그대로 쓴다. BE 는 형식을 바꾸지 않는다 — AI 서버가 축약명·정식명·
레거시 코드를 모두 받아 정규화한다.

### 2-4. 생성자(`createdBy`)를 DB 에서 찾는다

대기 줄의 `createdBy` 는 `users` FK 이고 NOT NULL 인데 **워커에는 요청자가 없다.**

```ts
const admin = await this.prisma.user.findFirst({
  where: { role: 'ADMIN' },
  orderBy: { id: 'asc' },
  select: { id: true },
});
```

관리자가 하나도 없으면 **회차를 통째로 건너뛴다.** 경기마다 같은 실패를 반복해 봐야 로그만
늘어난다. 손으로 만든 이벤트와의 구분은 `gameId` 유무가 이미 해 주므로 전용 계정을 만들지
않았다.

### 2-5. 사전 정보를 이벤트보다 **먼저** 채운다

티켓의 *"사전 정보가 아직 없으면 먼저 수집한 뒤 만든다"* 다. 순서가 요구사항인 이유는
**수집이 경기당 한 번뿐**이기 때문이다 — 이벤트만 먼저 만들고 넘어가면, 정오 수집을 놓친
경기(서버가 내려가 있었거나 일정이 늦게 들어온 경우)는 사전 정보를 영영 못 받는다.

`PregameCollectWorker.collectOne` 을 `private` 에서 공개로 바꿔 부른다. 같은 모듈이라
depcruise 와 무관하다.

**반환값을 보지 않는다.** `collectOne` 은 실패를 스스로 삼키고 `'failed'` 를 돌려주므로,
AI 가 불통이어도 이벤트 생성이 이어진다. 그게 맞는 동작이다 — **정보가 비는 것보다 베팅
자체가 안 열리는 쪽이 나쁘고**, 여기서 멈추면 다음 틱에 다시 시도하다 마감을 넘겨 영영
안 만들어진다.

> 계획서를 쓸 때는 이 부분을 *"실패해도 막지 않는다"* 고 적어 놓고 코드는 같은 `try` 안에
> 뒀다. 테스트를 쓰다 어긋남을 발견해 주석을 사실대로 고쳤다.

### 2-6. `event-creation.scheduler.ts` — 형제보다 짧은 이유

| | `PregameCollectScheduler` (-504) | `EventCreationScheduler` (이 티켓) |
|---|---|---|
| 주기 | 매일 정오 (KST) | **5분마다** |
| 부팅 보충 실행 | **있다** | 없다 |
| 중복 진입 차단 | 있다 (`isRunning`) | 없다 |
| 종료 대기 | 있다 (`onModuleDestroy`) | 없다 |

그쪽은 하루 한 번이라 그 시각에 서버가 내려가 있으면 **그날 몫을 통째로 잃는다.** 그래서
부팅 때 한 번 더 부르고, 그 호출이 cron 과 겹칠 수 있어 차단과 종료 대기가 따라붙는다.

이쪽은 **부팅 직후 늦어도 5분이면 첫 회차가 돈다.** 6시간 리드타임에 5분은 의미가 없으므로
보충 실행을 두지 않았고, 그러면 진입 지점이 cron 하나뿐이라 `waitForCompletion: true` 가
겹침을 막아 준다.

`disabled: process.env.NODE_ENV === 'test'` 는 `ConfigService` 를 쓸 수 없어서다 — 크론 등록이
DI 보다 먼저 일어난다. **이게 없으면 e2e 가 도는 중에 테스트 DB 로 대기 줄이 들어가고 체인에
트랜잭션까지 나간다.**

### 2-7. 상수 (`kbo-games.constants.ts`)

| 상수 | 값 | 비고 |
|---|---|---|
| `EVENT_CREATION_LEAD_MS` | 6시간 | **-504 가 이미 넣어 뒀다.** 새로 만들지 않고 그대로 썼다 |
| `EVENT_CLOSE_LEAD_MS` | 30분 | `closesAt = startsAt − 이 값` |
| `EVENT_MIN_BET` / `EVENT_MAX_BET` | `1_000n` / `100_000n` | 시드가 손으로 넣는 이벤트와 같은 값 |
| `EVENT_CATEGORY` | `'KBO'` | 표시용. 해시 대상이 아니다 |
| `EVENT_CREATION_POLL_CRON` | `'*/5 * * * *'` | **환경변수로 빼지 않았다** (§4) |

> 화면 마감은 여기서 `CLOSE_MARGIN_SECONDS`(로컬 15초 · Amoy 45초)만큼 더 앞선다.
> 30분 대비 무시할 수준이라 보정하지 않았다.

---

## 3. 검증 결과 — 실제로 돌린 것

| 명령 | 결과 |
|---|---|
| `jest src/modules/kbo-games` | ✅ 3 suites · **41 tests** (새 유닛 19 + 사전정보 8 + 일정수집 14) |
| `jest --config test/jest-e2e.json event-creation.integration-spec.ts` | ✅ **8 tests** — 실 DB(`db-test`, 5443) |
| `pnpm --filter be exec jest` (전체 유닛) | ✅ 61 suites · **1183 tests** |
| `pnpm --filter be test:e2e` (전체) | ✅ 41 suites · 778 passed (29 skipped · 6 todo) |
| `pnpm depcruise` | ✅ **위반 0** (328 modules · 1364 dependencies) |
| `pnpm typecheck` | ✅ be · fe · shared · contracts 전부 |
| `pnpm lint` | ✅ be · shared |

전체 e2e 를 돌린 이유는 **DI 배선 때문**이다. `KboGamesModule` 이 `AdminTxModule` 을 새로
import 하는데, 그게 잘못되면 유닛 테스트는 전부 통과하고 **앱 부팅에서만** 터진다.


### 수동 검증 — 로컬 스택을 실제로 흘려 봤다

**띄운 것** — `infra` DB(5442) · 로컬 체인(`pnpm chain:node` + `chain:deploy:local`) ·
백엔드(`pnpm dev`, `CHAIN_ADAPTER=rpc` · `AI_ADAPTER=fallback`). 일정 수집(-490)은
`fallback` 이 `games: []` 를 주므로(= 매일이 휴식일) **`kbo_games` 줄은 손으로 넣었다.**

> ⚠️ 체인을 새로 띄우면 `indexer_cursors` 에 **옛 체인의 블록 번호가 남아 인덱서가 조용히
> 멈춘다.** 커서 행을 지우면 `INDEXER_START_BLOCK` 부터 다시 읽는다 —
> [`infra/README.md`](../../../infra/README.md) 의 *"데이터가 남는 것과 안 남는 것"* 에
> 적혀 있고, 자동 감지는 [S15P21A503-65](https://ssafy.atlassian.net/browse/S15P21A503-65)
> 가 맡는다. **로컬 전용 함정이다** — 배포 환경은 Sepolia(ADR-0003)라 블록 번호가 뒤로
> 가지 않는다.

#### 전 구간 — 경기 한 줄에서 온체인 이벤트까지

| 단계 | 확인한 값 |
|---|---|
| ① `kbo_games` 에 경기 삽입 | `id=8` · 한화 vs 롯데 · `startsAt` KST 18:30 · `bettingEventId` NULL |
| ② 5분 cron 발화 | `15:25:00` 정각 — `베팅 이벤트 생성 — created=1 failed=0` |
| ③ 사전 정보 선행 수집 | `ai_contents` `PRE_INFO` 1줄 · `gameId=8` · **`gameKey=8`** · `eventId` NULL · `eventKey=0` |
| ④ 대기 줄 | `gameId=8` · `createdBy=1`(시드 관리자) · `title` `"9/11 한화 vs 롯데"` · `labels` `["한화","롯데"]` · `category` `KBO` |
| ⑤ 온체인 전송 | `chainId=31337` · `txHash=0xa22a81…` 기록됨 |
| ⑥ 인덱서 결합 | `betting_events.id=11` · `chainEventId=1` · `kbo_games(8).bettingEventId=11` |
| ⑦ 생성된 이벤트 | `closesAt` = `startsAt − 30분` · `minBet 1000` · `maxBet 100000` · `status OPEN` · 선택지 `0=한화 · 1=롯데` |
| ⑧ 공개 상세 API | `GET /betting-events/11` 이 `game` 블록(-492)까지 채워 돌려줬다 — **티켓 넷(-488·-504·-491·-492)이 함께 도는 것을 확인** |

#### 완료 기준 넷 — 한 틱에서 갈리는 것을 봤다

경기 셋을 더 넣고 `15:30:00` 틱 하나를 관찰했다.

| 경기 | 조건 | 결과 |
|---|---|---|
| `id=8` 한화 (이미 생성됨) | 대기 줄 있음 | **대기 줄 1건 그대로 · 두 번째 이벤트 없음** ← 완료기준 1 |
| `id=9` NC (정상 후보) | 6시간 창 안 | 생성 → `bettingEventId=12` |
| `id=10` SSG (`CANCELLED`) | 취소 경기 | **건너뜀** (대기 줄 0) ← 완료기준 2 |
| `id=11` 고양 (시작 22분 전) | 마감 지남 | **건너뜀** (대기 줄 0) ← 완료기준 3 |

#### 전송 실패와 재시도 정책 — 체인을 내리고 확인했다

가장 위험한 결정(§2-2)이라 실제로 재현했다.

| 시각 | 한 일 | 결과 |
|---|---|---|
| `15:35:00` | 체인을 내린 채 경기 `id=12` 투입 | `CHAIN_UNREACHABLE: connect ECONNREFUSED` · `created=0 failed=1` |
| — | 대기 줄 확인 | **남아 있다** — `chainId` · `txHash` 둘 다 NULL (전송이 안 나갔다) |
| — | `GET /admin/betting-events/pending?staleMinutes=1` | **뜬다** — 장기 잔류 목록에서 사람이 볼 수 있다 |
| `15:40:00` | 다음 틱 (경기 `id=13` 을 넣어 틱 발화를 증명) | `failed=**1**` — `id=13` 만 시도했고 **`id=12` 는 재시도하지 않았다** |

`failed=2` 가 아니라 `failed=1` 이라는 것이 *"먼저 붙은 것을 유지"* 정책이 실제로 도는
증거다. 같은 표의 마지막 줄이 **이 정책의 대가**이기도 하다 — 갇힌 경기는 사람이 대기 줄을
지워야 풀린다 (§4).


#### -490 부터의 연결 — AI 서버를 실제로 붙여 확인했다

위 검증은 `kbo_games` 줄을 손으로 넣었다. 이번에는 **일정 수집(-490)이 넣은 줄**을
생성 워커가 집는지 봤다.

**스텁은 스크래퍼 자리 하나뿐이다.** 진짜 `kbo-scraper` 는 Selenium + Chrome 으로
koreabaseball.com 을 긁는데 그 의존성이 이 환경에 없다(`bs4` 미설치). 확인하려던 것은
*"스크래퍼가 잘 긁는가"*(AI 파트 몫)가 아니라 *"-490 이 넣은 줄이 -491 로 흘러가는가"* 라,
**HTML 스크래핑만** 흉내내고 나머지는 전부 실물로 돌렸다.

| 구간 | 실물인가 |
|---|---|
| kbo-scraper `GET /schedule/{date}` | ❌ 스텁 (스크래치패드. 저장소·`ai/` 를 건드리지 않았다) |
| **`ai/server` `GET /api/schedule`** | ✅ **실물** — 이미 8000 번에 떠 있던 것 |
| BE `HttpAiAdapter` (`AI_ADAPTER=http`) | ✅ 실물 — `be/.env` 는 고치지 않고 환경변수로 덮었다 |
| BE `ScheduleCollectWorker` (-490) | ✅ 실물 |
| BE `EventCreationWorker` (-491) | ✅ 실물 |
| 로컬 체인 · 인덱서 | ✅ 실물 |

**① 상태값 변환은 AI 가 한다** — 스텁이 한글(`예정`·`취소`·`완료`)을 주고 실물 `ai/server` 가
`SCHEDULED`·`CANCELLED`·`FINISHED` 로 바꿔 내보냈다. 취소 경기는 `starts_at` 이 `null` 이었다.

**② -490 부팅 실행** `16:41:33` — `경기 일정 수집 — saved=2 skipped=1`

| 경기 | AI 응답 | `kbo_games` |
|---|---|---|
| 한화 vs 롯데 | `SCHEDULED` · KST 19:40 | `id=14` 저장 |
| 두산 vs KT | `FINISHED` | `id=15` 저장 |
| SSG vs 키움 | `CANCELLED` · `starts_at: null` | **저장 안 함** — `시작 시각 없는 신규 경기 … (저장하지 않는다)` |

**③ -491 틱** `16:45:02` — `베팅 이벤트 생성 — created=1 failed=0`

| 경기 | 결과 |
|---|---|
| `id=14` 한화 vs 롯데 | 생성 → 대기 줄 1건(`gameId=14`) → `betting_events.id=13` · `chainEventId=1` · 선택지 `0=한화 1=롯데` · `closesAt` = `startsAt − 30분` · `OPEN` |
| `id=15` 두산 vs KT (`FINISHED`) | **건너뜀** (대기 줄 0) |

**④ 뜻밖의 소득 — 진짜 AI 실패로 §2-5 를 확인했다.** 스텁이 `/api/schedule` 만 덮으므로
사전 정보 호출은 실물 AI 서버에서 **502** 가 났다.

```
WARN [PregameCollectWorker] 사전 정보 수집 실패 — gameId=14 한화 vs 롯데
     AI 사전 정보 호출 실패 — HTTP 502 {"detail":"팀 순위 조회 실패: HTTPStatusError"}
LOG  [EventCreationScheduler] 베팅 이벤트 생성 — created=1 failed=0
```

`ai_contents` 는 0줄인데 **이벤트는 만들어졌다.** *"정보가 비는 것보다 베팅이 안 열리는 쪽이
나쁘다"* 는 판단이 목이 아니라 **실제로 죽어 있는 AI 서버** 상대로 확인됐다.

#### 뒷정리

두 회차가 만든 것만 지웠다 — `kbo_games` 8줄(`id` 8~15) · 대기 줄 5건 · `ai_contents` 4건 ·
`betting_events` 3건(`id` 11·12·13)과 그 선택지. 지운 뒤 `kbo_games` 는 원래 있던 2줄
(`id` 6·7)만 남았고 다른 테이블은 건드리지 않았다. 죽은 체인을 가리키던 `indexer_cursors`
도 비웠다.

검증용으로 띄운 백엔드·체인·스크래퍼 스텁은 내렸고 스텁 파일도 지웠다. **8000 번
`ai/server` 는 원래 사용자가 띄워 둔 것이라 그대로 뒀다.** `be/.env` 는 고치지 않았다
(`AI_ADAPTER` 는 셸 환경변수로 덮었다 — `@nestjs/config` 가 `process.env` 를 우선한다).

### 완료 기준 대조

| 완료 기준 | 확인 |
|---|---|
| 경기당 이벤트가 하나만 생성된다 | ✅ 통합(`runOnce` 두 번 → 대기 줄 1건) + **수동**(연속 두 틱) |
| 취소된 경기는 건너뛴다 | ✅ 유닛 + 통합 + **수동**(`id=10`) |
| 마감 시각이 이미 지난 경기는 건너뛴다 | ✅ 유닛 + 통합 + **수동**(`id=11`) |
| 한 경기가 실패해도 나머지는 진행된다 | ✅ 유닛 — 첫 경기를 `CHAIN_UNREACHABLE` 로 실패시키고 둘째 전송 확인 |

### 유닛에서 값으로 직접 못 박은 것

조회 조건을 통째로 비교한다. 조건 하나가 빠져도 **목 DB 는 아무 말 없이 후보를 돌려주기**
때문이다. 특히 `pendingMetadata: { none: {} }` 가 빠지면 온체인에 이벤트가 하나 더 생기고
되돌릴 수 없다.

전송 실패 사유 6종(`REVERTED` · `INSUFFICIENT_GAS_FUNDS` · `CHAIN_UNREACHABLE` ·
`NONCE_CONFLICT` · `UNKNOWN`)을 `it.each` 로 나눠 **대기 줄을 지우는 둘과 남기는 셋**을
각각 확인했다.

---

## 4. 아직 안 끝난 것 · 남은 위험

| | |
|---|---|
| **진짜 KBO 일정으로는 못 돌려 봤다** | -490 → -491 연결은 실물 `ai/server` 를 붙여 확인했지만(§3), **kbo-scraper 는 스텁**이었다 — Selenium + Chrome 의존성이 이 환경에 없다(`bs4` 미설치). 즉 *"koreabaseball.com 의 실제 HTML 이 제대로 파싱되는가"* 는 확인 못 했고, 그 구간은 -490 의 몫이다 |
| **사전 정보가 실제로 실린 이벤트는 못 만들어 봤다** | 수동 검증 두 회차 모두 사전 정보가 비었다 — 1회차는 `AI_ADAPTER=fallback`(빈 값), 2회차는 실물 AI 의 502. 이벤트 생성이 막히지 않는 것은 확인했지만(§3 ④), 내용이 채워진 `PRE_INFO` 와 함께 도는 것은 못 봤다 |
| **-490 이 `startsAt = null` 인 경기는 새로 만들지 않는다** | 취소·시각 미정이면 AI 가 `null` 을 주는데 컬럼이 `NOT NULL` 이라, 그 경기는 **이미 줄이 있을 때만 상태가 갱신된다.** 즉 처음부터 시각 미정으로 올라온 경기는 `kbo_games` 에 없고, 따라서 이 워커의 후보도 되지 않는다. 시각이 정해져 다음 06시 회차에 들어오면 그때 정상 후보가 된다 |
| 🔴 **전송 결과를 모를 때 자동 복구가 없다** | `CHAIN_UNREACHABLE` · `UNKNOWN` 이면 대기 줄이 남아 **그 경기는 다시 시도되지 않는다.** 의도한 동작이지만(중복 생성보다 낫다) 복구는 사람 몫이다 — `GET /admin/betting-events/pending` 에 뜨고, 관리자가 대기 줄을 지우면 다음 틱이 다시 만든다. **그 삭제 수단이 API 에 없다** (지금은 DB 를 직접 봐야 한다) |
| **서버가 오래 내려가면 그 경기는 영영 안 만들어진다** | 후보 창은 *시작 6시간 전 ~ 30분 전* 이다. 그 사이 5시간 30분 내내 서버가 떠 있지 않으면 창을 놓치고, 다시 열리지 않는다. 부팅 보충 실행이 있어도 마찬가지다 — 조건 자체가 시각이라서다. 5분 주기라 현실적으로는 넓은 창이지만 **보증은 아니다** |
| **`ADMIN` 문자열이 두 곳에 있다** | `common/auth/admin.guard.ts` 의 파일 지역 상수와 이 워커. 합치는 것은 인가 계층을 건드리는 일이라 이 티켓의 범위 밖으로 뒀다 (CLAUDE.md 2-3) |
| **생성 절차 40줄이 두 곳에 있다** | §2-1. 특히 **해시 입력이 갈라지면 인덱서 결합이 한쪽에서만 깨진다.** 양쪽 주석에 적어 뒀지만 테스트가 두 경로를 함께 묶어 보지는 않는다 |
| **한 회차가 길어질 수 있다** | 사전 정보가 없는 경기가 섞이면 AI 호출이 경기당 수십 초다. 5경기면 몇 분. `waitForCompletion: true` 가 겹침은 막지만 그동안 다음 발화가 밀린다 |
| **폴링 주기를 운영 중에 못 바꾼다** | 코드 상수다. 바꿔야 할 이유가 생기면 별도 티켓에서 환경변수로 뺀다 — 그때 바뀌는 것은 상수와 스케줄러뿐이고 **워커는 손대지 않는다** (시각 판정이 워커에 있다) |
| **FE 연동 없음** | 이 잡은 HTTP 경로를 열지 않는다. 관리자 화면에는 기존 목록 API 로 자동 생성 이벤트가 그대로 실린다 |
