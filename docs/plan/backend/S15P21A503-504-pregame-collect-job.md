# S15P21A503-504 — 경기 사전 정보 수집 잡 계획

## 1. 티켓

- 링크: [S15P21A503-504](https://ssafy.atlassian.net/browse/S15P21A503-504)
- 제목: **[BE] 경기 사전 정보 수집 잡**
- 브랜치: `feature/S15P21A503-504-pregame-collect-job` ← `develop` (`7c67ac6`)
- 담당: 조은진 · 레이블 `BE` · 우선순위 Medium · 스토리 포인트 **3** · 3주차 스프린트
- 상위 에픽: [S15P21A503-93](https://ssafy.atlassian.net/browse/S15P21A503-93) — [DEV] 1.3 사용자가 한 배팅을 선택하여, 배팅에 대한 상세 정보를 확인한다.

**티켓 원문**

> 매일 12시에 오늘 경기 중 사전 정보가 아직 없는 것을 AI 서버에서 받아 채운다. 주요 뉴스가
> 정오 무렵에 떠서 그 전에 받으면 내용이 빈약하다.
> 미리 채워두면 이벤트 생성 워커가 수집을 기다리지 않아 배팅 시작이 밀리지 않는다. 생성이
> 12시보다 이른 경기(주말 낮경기)는 생성 워커가 그 자리에서 채우므로 여기서 건너뛴다.
>
> **완료 기준: 경기당 한 번만 만들어지고, 이미 채워진 경기는 건너뛴다.**

**이슈 링크**

| 티켓 | 관계 | 상태 |
|---|---|---|
| [-488](https://ssafy.atlassian.net/browse/S15P21A503-488) KBO 경기 테이블 | blocks 504 | **머지됨** (`c64a176`) |
| [-486](https://ssafy.atlassian.net/browse/S15P21A503-486) `ai_contents` 키 구조 정리 | blocks 504 | **머지됨** (`616c0d3`) |
| [-491](https://ssafy.atlassian.net/browse/S15P21A503-491) 이벤트 생성 워커 | relates | 해야 할 일 |

선행 둘이 모두 `develop` 에 들어와 있어 **이 티켓을 지금 착수할 수 있다.**

---

## 2. 왜 이 작업이 필요한가

KBO 자동 파이프라인은 셋으로 나뉜다.

```
매일 06시   일정 수집(-490)      kbo_games 에 오늘 경기를 넣는다        ← 아직 없다
매일 12시   사전 정보 수집(-504)  ai_contents 에 PRE_INFO 를 넣는다      ← 이 티켓
경기 6h 전  이벤트 생성(-491)     온체인 이벤트를 만든다                 ← 아직 없다
```

가운데가 따로 떨어져 있는 이유가 둘이다.

**① 정오보다 일찍 받으면 내용이 빈약하다.** `GET /api/pregame` 은 네이버 뉴스에서 그날 기사를
모아 LLM 으로 요약한다. 선발 발표·라인업 기사가 정오 무렵에 뜨므로 아침에 받으면 전날 내용만
남는다. **시각이 이 잡의 존재 이유**라, "아무 때나 한 번 돌면 되는 잡" 이 아니다.

**② 이벤트 생성이 AI 를 기다리면 배팅 시작이 밀린다.** `/api/pregame` 한 번은 kbo-scraper
조회 2회(타임아웃 20초) + 순위표 조회(30초) + 네이버 뉴스 2회 + LLM 추출 2회다. 이벤트 생성
워커가 이걸 안에서 돌리면 **경기 6시간 전에 시작돼야 할 배팅이 수십 초씩 밀린다.** 미리 채워
두면 생성 워커는 이미 있는 줄을 보고 그냥 넘어간다.

그리고 **이 티켓이 백엔드에서 AI 서버를 부르는 첫 코드다.** `AI_ADAPTER` env 자리와
`ai_contents` 테이블은 이미 있는데 둘 다 쓰는 코드가 0줄이다 — `clients/ai` 포트를 여는 것이
이 티켓에 딸려 온다.

---

## 3. 현재 상태

### 3-1. 있는 것

| | 상태 |
|---|---|
| `kbo_games` 테이블 | -488 로 생김. `gameDate`(KST DATE) · `startsAt` · `awayTeam` · `homeTeam` · `status` · `bettingEventId`. **줄을 넣는 코드는 아직 없다**(-490) |
| `ai_contents` 테이블 | -486 으로 `gameId`·`gameKey` 가 생김. `@@unique([type, eventKey, gameKey])`. **넣는 코드 0줄 · 읽는 코드 0줄** |
| env `AI_ADAPTER`(`http`\|`fallback`, 필수) · `AI_BASE_URL`(선택) · `AI_TIMEOUT_MS`(기본 3000) | 스키마 검증만 받고 **읽는 코드 0줄**. `.env`·`.env.example`·`.env.test` 모두 `fallback` |
| AI 서버 `GET /api/pregame?team_a=&team_b=` | 동작함. 팀명 정규화(축약명·정식명·KBO 레거시 코드)는 AI 쪽이 이미 한다 |
| 폴링 워커·스케줄러 패턴 | `charge-mint` · `charge-recovery` · `withdrawal-recovery` · `reorg` 넷이 같은 모양 — `*.worker.ts`(`runOnce()`) + `*.scheduler.ts`(`setInterval` · `NODE_ENV=test` 면 미기동 · 부팅 1회 실행 · 중복 진입 차단 · `onModuleDestroy` 대기) |
| KST 처리 선례 | `be/src/modules/auth/wallet-challenge.ts` 의 `KST_OFFSET_MS = 9 * 60 * 60 * 1000` |

**AI 서버 응답 (2026-09-11 기준, 8필드)**

```
team_a · team_b     TeamRankInfo { team, rank?, w?, l?, d?, wpct?, gb? }  — 전부 문자열
news_summary_a/b    str
recent_form_a/b     str    ("최근 5경기 3승 2패")
head_to_head_a/b    str    ("4승 0무 2패")
```

> ⚠️ `-182` 계획서 §3-1 이 적어 둔 `key_absence_*` · `notable_facts_*` 는 **응답에 이미
> 없다.** 이 계획서는 실제 코드를 기준으로 삼는다 (CLAUDE.md 3 — 문서와 코드가 다르면 코드).

실패 응답: **404**(순위표에 없는 팀명) · **502**(순위표 조회 실패) · 연결 실패·타임아웃.

### 3-2. 없는 것

| | |
|---|---|
| `be/src/clients/ai/` | 없다. `clients/README.md` 의 `ai` 행이 *"부를 쪽이 생기면 만든다"* 로 비어 있다 |
| KBO 경기 관련 모듈 | 없다. `src/modules/` 에 `kbo-games` 가 없다 |
| `@nestjs/schedule` | **설치돼 있지 않다.** -490 티켓 본문이 "도입한다" 고 적고 있으나 -490 이 막혀 있어 **이 티켓이 먼저 도입한다** (§7-1 에서 확정) |
| `kbo_games` 의 실제 데이터 | 0행. -490 이 들어와야 생긴다 → **검증은 테스트에서 직접 심는다** (§5) |
| HTTP 클라이언트 의존성 | `axios` 등이 없다. Node 22 전역 `fetch` + `AbortSignal.timeout` 을 쓴다 |

---

## 4. 무엇을 할 것인가

### 4-1. 파일

```
be/src/clients/ai/
├── ai.port.ts                        신규  AiPort · AI_PORT 토큰 · AiError · PregameBrief 타입
├── ai.module.ts                      신규  AI_ADAPTER 로 어댑터 선택
├── ai.module.spec.ts                 신규
└── adapters/
    ├── http-ai.adapter.ts            신규  GET {AI_BASE_URL}/api/pregame
    ├── http-ai.adapter.spec.ts       신규
    ├── fallback-ai.adapter.ts        신규  AI 서버 없이 뜨게 하는 고정 응답
    └── fallback-ai.adapter.spec.ts   신규

be/src/modules/kbo-games/
├── kbo-games.module.ts               신규
├── kbo-games.constants.ts            신규  이벤트 생성 리드타임(6h) · 수집 기준 시각(KST 12시)
├── pregame-collect.worker.ts         신규  runOnce()
├── pregame-collect.worker.spec.ts    신규
└── pregame-collect.scheduler.ts      신규  @Cron('0 12 * * *', Asia/Seoul) + 부팅 보충

be/package.json                       수정  @nestjs/schedule 추가 (§7-1)
be/src/app.module.ts                  수정  ScheduleModule.forRoot() · KboGamesModule 등록
be/src/common/config/env.schema.ts    수정  AI_PREGAME_TIMEOUT_MS 추가 + http 일 때 AI_BASE_URL 필수 refine
be/.env.example                       수정  위 값 설명 · AI_BASE_URL 주석 갱신
be/src/clients/README.md              수정  포트 표의 ai 행을 채운다
be/test/pregame-collect.integration-spec.ts  신규  실 DB 로 멱등성·건너뛰기 확인
```

`@nestjs/schedule` 설치는 **루트에서 `pnpm --filter be add @nestjs/schedule`** 로 한다
(CLAUDE.md 3 — 하위 폴더에 별도 lockfile을 만들지 않는다). Node 22 고정이므로 `fnm` 환경을
적용한 셸에서 실행한다.

`docs/ARCHITECTURE.md` 는 **열려 있는 엔드포인트 표**를 담는데 이 티켓은 엔드포인트를 열지
않으므로 건드리지 않는다.

### 4-2. 포트 — 메서드 하나만 연다

```ts
export const AI_PORT = Symbol('AI_PORT');

export interface AiPort {
  fetchPregameBrief(params: { awayTeam: string; homeTeam: string }): Promise<PregameBrief>;
}

export interface PregameBrief {
  away: PregameTeamBrief;
  home: PregameTeamBrief;
}

export interface PregameTeamBrief {
  team: string;
  rank: string | null;
  wins: string | null;        // AI 의 w
  losses: string | null;      // l
  draws: string | null;       // d
  winRate: string | null;     // wpct
  gamesBehind: string | null; // gb
  newsSummary: string;
  recentForm: string;
  headToHead: string;
}
```

- **챗봇(`askQuestion`)은 넣지 않는다.** 부를 쪽이 `-182` 이고 아직 없다 (CLAUDE.md 2-2).
  `-182` 가 이 포트에 메서드를 더한다 — 그 티켓 계획서 §4-3 이 이미 그렇게 적어 두었다.
- **`a`/`b` 가 아니라 `away`/`home` 이다.** 어댑터가 `awayTeam → team_a`, `homeTeam → team_b`
  로 보내고 응답의 `*_a` → `away`, `*_b` → `home` 으로 되돌린다. `clients/README.md` 의
  *"정규화는 어댑터 안에서 끝낸다"* 그대로다 — 호출자와 `-182` 가 a/b 가 누구였는지 다시
  따지지 않게 한다.
- **값은 문자열 그대로 둔다.** AI 가 `"3"` · `"0.583"` 처럼 문자열로 준다. 숫자로 파싱하면
  BE 가 뜻을 재해석하는 것이 되고, `-182` 가 화면에 그대로 뿌릴 값이라 이득이 없다.

**실패 — `AiError` 하나로 던진다. 종류를 나누지 않는다** (§7-3 에서 확정).

연결 실패 · 타임아웃 · 404 · 5xx 가 전부 같은 `AiError` 다. **이 잡에서 넷의 대응이 전부
같기 때문이다** — 저장하지 않고 경고 로그를 남기고 다음 경기로 넘어간다. 분기하지 않는 값으로
분류를 만들지 않는다 (CLAUDE.md 2-2).

`chain` 포트에는 `failure` 필드가 있지만 그쪽은 호출자가 실제로 분기한다 — `NONCE_CONFLICT`
는 재시도하고 `REVERTED` 는 하지 않는다. 여기에는 그런 분기가 없다.

진단은 로그로 갚는다 — `AiError.message` 에 **HTTP 상태 코드와 응답 본문 앞부분**을 담아,
404(모르는 팀명)인지 502(순위표 조회 실패)인지 타임아웃인지 로그만 보고 구분되게 한다.

> `-182`(챗봇)는 같은 실패를 **HTTP 응답 코드로 바꿔야 해서** 분류가 필요해진다
> (그 계획서 §4-6 의 `AI_UNAVAILABLE` 503 · `AI_TEAM_UNKNOWN` 422). **그때 그 티켓이 더한다.**

### 4-3. 후보 경기 고르기 — 완료 기준이 여기 있다

`runOnce(now)` 가 고르는 줄:

| 조건 | 이유 |
|---|---|
| `gameDate = 오늘(KST)` | "오늘 경기". `gameDate` 가 KST 달력 DATE 라 시각 계산이 필요 없다 |
| `status = 'SCHEDULED'` | 취소·종료 경기는 사전 정보를 만들 이유가 없다 |
| `startsAt - 6시간 > now` | **"생성이 12시보다 이른 경기는 건너뛴다."** 이벤트 생성 시각이 이미 지났으면 `-491` 이 그 자리에서 채운다 |
| `ai_contents` 에 `(type='PRE_INFO', gameId=이 경기)` 가 **없다** | **"이미 채워진 경기는 건너뛴다"** |

그리고 **`now` 의 KST 시각이 12시 이전이면 아무것도 하지 않는다.** 이것이 티켓의 "매일 12시"
이고, §7-1 의 선택과 직결된다.

리드타임 6시간은 `-491` 이 쓸 값과 같아야 하므로 `kbo-games.constants.ts` 에 상수로 둔다.
같은 모듈 안이라 `-491` 이 그대로 가져다 쓴다.

**저장**

```ts
await prisma.aiContent.create({
  data: {
    type: 'PRE_INFO',
    gameId: game.id,
    gameKey: game.id,            // ⚠️ 파생 칸. 빠뜨리면 0 이 들어가 UNIQUE 가 무의미해진다
    content: JSON.stringify(brief),
  },
});
```

- **`gameKey` 를 반드시 같이 넣는다.** `-486` 결과 문서 §5-2 가 지목한 함정이고,
  `-263` 이 `eventKey` 로 실제로 밟았다. 테스트가 이 값을 직접 단언한다.
- **`eventId` 는 채우지 않는다.** 한 줄에 두 키를 다 채우면 DB 가 막지 못하고 멱등성이
  깨진다 (`-486` §5-2).
- **`content` 는 `String` 컬럼이라 JSON 문자열로 넣는다.** Json 타입이 아니다.
  이 문자열 모양이 `-182` 가 읽을 계약이 되므로 §4-2 의 타입을 그대로 직렬화한다.
- **`create` 를 쓰고 `P2002`(UNIQUE 위반)를 "이미 채워짐" 으로 삼켜 건너뛴다.**
  `upsert` 를 쓰지 않는 이유는 완료 기준이 *"경기당 한 번만"* 이기 때문이다 — 두 번째
  실행이 기존 줄을 덮으면 안 된다. 사이에 낀 경합은 DB 가 막는다.

**한 경기의 실패가 나머지를 막지 않는다.** 경기별로 try/catch 하고 다음 경기로 넘어간다.
경기는 하루 5건 안팎이고 한 건이 수십 초라, **순차로 부른다** — 병렬로 던지면 AI 서버의
LLM·뉴스 API 를 동시에 때린다.

### 4-4. 스케줄러 — `@nestjs/schedule` 로 간다 (§7-1 확정)

```ts
// kbo-games.constants.ts
export const COLLECT_HOUR_KST = 12;

// pregame-collect.scheduler.ts
@Cron(`0 ${COLLECT_HOUR_KST} * * *`, { name: 'pregame-collect', timeZone: 'Asia/Seoul' })
```

**cron 발화 시각과 §4-3 의 정오 게이트가 같은 상수 하나를 본다.** 값을 두 벌 두면 cron 은
도는데 게이트가 막아 아무 일도 안 일어나는 조합이 설정만으로 만들어진다. 수동 확인 때
**한 줄만 바꾸면 되는 것**도 여기서 온다 (§5-2).

**타임존을 `Asia/Seoul` 로 명시한다.** 주지 않으면 서버 TZ 를 따라가고, 배포 컨테이너가 UTC 면
KST 21시에 돈다. 스키마 머리말이 *"모든 시각은 `Timestamptz`"* 를 못 박은 것과 같은 함정이다.

**부팅 보충 실행** — `onModuleInit` 에서 `runOnce()` 를 한 번 부른다. 서버가 12시에 내려가
있었으면 cron 이 그날 발화를 통째로 잃기 때문이다. 보충용 분기를 따로 만들지 않는다 —
§4-3 의 정오 게이트가 그대로 답을 준다.

| 부팅 시각(KST) | 게이트 | 결과 |
|---|---|---|
| 09:00 | 막는다 | 아무것도 안 함. 12시에 cron 이 돈다 (뉴스가 안 떴으니 이게 맞다) |
| 15:00 | 통과 | **그날 몫을 지금 집는다** ← 보충이 필요한 경우 |
| 15:00 (이미 채워짐) | 통과 | 후보 0건. 멱등성이 그대로 막는다 |

**정오 판정을 스케줄러가 아니라 워커 안에 두는 이유**는 그대로 유효하다. 저장소의 스케줄러
넷은 단위 테스트가 하나도 없고(타이머라서) 워커에만 스펙이 있는데, 시각 게이트는 이 티켓에서
**가장 틀리기 쉬운 로직**이다. `runOnce(now = new Date())` 로 시각을 주입받아 테스트가 닿게
한다. cron 이 12시에 부르든 부팅이 15시에 부르든 **판단은 한 곳뿐이다.**

**테스트 환경 가드가 두 군데 필요하다.** e2e 가 `AppModule` 을 통째로 띄우므로,

- `onModuleInit` 의 보충 실행 — 기존 스케줄러 넷과 같이 `NODE_ENV=test` 면 건너뛴다.
- `@Cron` 등록 — 데코레이터는 `ScheduleModule` 이 자동 등록한다. 없으면 테스트가 하필 KST
  정오에 돌 때 e2e DB 에 줄이 생긴다.
  > 구현 중 확인: `CronOptions.disabled` 가 있어 **등록 자체를 막을 수 있다.** 핸들러 안에
  > 가드를 두는 것보다 낫다 — 아예 등록되지 않는다. `disabled: process.env.NODE_ENV === 'test'`
  > 로 두었다 (데코레이터는 DI 보다 먼저 평가돼 `ConfigService` 를 못 쓴다. `app.module.ts`
  > 의 `ignoreEnvFile` 이 같은 이유로 같은 모양이다).

중복 진입 차단(`isRunning`)과 `onModuleDestroy` 대기는 기존 넷과 같은 모양으로 둔다 —
한 실행이 수십 초라 cron 과 보충 실행이 겹칠 수 있다.

### 4-5. env 한 자리 추가 — `AI_PREGAME_TIMEOUT_MS` (기본 60000)

**기존 `AI_TIMEOUT_MS`(3000)로는 이 호출이 절대 끝나지 않는다.** `/api/pregame` 은 순위표
조회 30초 + 최근 5경기 20초 ×2 + 뉴스 2회 + LLM 2회다. 반대로 그 값을 60초로 올리면
`-182` 의 **챗봇이 60초짜리 사용자 요청**이 된다 — 두 호출의 성격이 달라 한 값으로 덮을 수
없다. "요청받지 않은 설정 옵션" 이 아니라 **다른 값이 실제로 필요한 자리**다.

함께 `AI_ADAPTER=http` 면 `AI_BASE_URL` 이 필수라는 `refine` 을 넣는다. `CHAIN_ADAPTER=rpc`
선례와 같고, 없으면 부팅은 되는데 첫 수집에서야 터진다.

### 4-6. `fallback` 어댑터

`.env`·`.env.example`·`.env.test` 의 기본값이 `AI_ADAPTER=fallback` 이다. **AI 서버 없이
백엔드가 뜨고 e2e 가 도는 것**이 목적이므로, 던지지 않고 고정 응답을 준다 — 모든 문자열이
`"정보 없음"`(AI 서버 `_recent_form` 의 폴백 문구와 같은 값), 순위 칸은 `null`.

이 고정 응답도 **그대로 저장한다** (§7-2 확정). 저장소의 `mock` 어댑터 넷이 이미 그 관행이다 —
기본 경로에서 던지지 않고(실패는 `failNext()` 로 테스트가 주입할 때만), 목이 만든 가짜
`txHash` 가 실제로 `point_transactions`·`tx_batches` 에 저장된다. `MockFinalityAdapter` 의
주석이 판단 기준을 그대로 적어 두었다 — *"기본이 `FINAL` 인 것이 mock 에서 옳다. 기본을
`PENDING` 으로 두면 로컬 개발에서 충전이 영원히 확정되지 않는다."*

워커가 내용의 품질을 판정하지도 않는다 — 그건 `-494`(*"요약 대신 안내 문구가 오면 저장하지
않는다"*)의 완료 기준이고 이 티켓의 것이 아니다.

> ⚠️ **목들과 다른 점 하나는 알고 넘어간다.** 가짜 `txHash` 는 운영 부산물이지만
> `"정보 없음"` 은 `-182` 를 거쳐 **화면에 보이는 내용**이다. `AI_ADAPTER=fallback` 인 환경
> (로컬·테스트)에서만 생기고 운영은 `http` 이므로 받아들인다.

---

## 5. 검증

### 5-1. 자동 검증

| | 단계 | 확인 방법 |
|---|---|---|
| 1 | 어댑터 선택 | `ai.module.spec.ts` — `AI_ADAPTER=http`/`fallback` 이 각각 맞는 어댑터를 주는가 |
| 2 | env 검증 | `http` 인데 `AI_BASE_URL` 이 없으면 parse 가 실패하는가 |
| 3 | HTTP 어댑터 | `http-ai.adapter.spec.ts` — ① `awayTeam→team_a`·`homeTeam→team_b` 로 나가는가 ② `*_a→away`·`*_b→home` 정규화 ③ 타임아웃·연결실패·404·502 가 모두 `AiError` 이고 **메시지에 상태 코드가 담기는가** |
| 4 | 정오 게이트 | `pregame-collect.worker.spec.ts` — KST 11:59 에는 AI 를 **부르지 않고**, 12:00 과 15:00(부팅 보충 상황)에는 부른다 |
| 5 | 후보 선별 | 같은 스펙 — ① 취소·종료 경기 제외 ② 내일 경기 제외 ③ **생성 시각(시작 6h 전)이 지난 경기 제외** ④ 이미 `PRE_INFO` 가 있으면 AI 를 부르지 않는다 |
| 6 | 실패 격리 | 같은 스펙 — 첫 경기가 `AiError` 로 실패해도 둘째 경기는 저장된다. 실패한 경기는 저장되지 않는다 |
| 7 | **완료 기준 — 멱등성** | `pregame-collect.integration-spec.ts` (실 DB) — 경기 줄을 심고 `runOnce` 를 **두 번** 돌려 `ai_contents` 가 1행인지, `gameKey = gameId` 인지, 둘째 실행이 AI 를 부르지 않는지 |
| 8 | **테스트 환경에서 cron 이 안 돈다** | 기존 e2e 전체가 통과하는지 + `pnpm test` 뒤 test DB(5443)의 `ai_contents` 가 0행인지 확인. `ScheduleModule` 을 등록하면 모든 e2e 부팅에 이 잡이 딸려 붙는다 |
| 9 | 모듈 경계 | `pnpm depcruise` — `ports-only-no-adapter-import` · `no-cross-module-import` |
| 10 | 전체 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm test` **각각 1회** |

`pnpm migrate` 는 **실행 대상이 아니다** — 이 티켓은 스키마를 바꾸지 않는다.

### 5-2. 수동 확인 — **시각을 바꿔서 실제로 들어오는지 본다** (담당자 요청, 구현 후)

자동 테스트는 `runOnce(now)` 를 직접 부른다. **cron 배선이 실제로 물렸는지는 그걸로 안 보인다.**
그런데 12시를 기다려 확인할 수 없으므로 시각을 옮겨서 본다.

**기다리지 않는 방법은 cron 이 아니라 부팅 보충 실행이다** (§4-4). `COLLECT_HOUR_KST` 를 낮은
값으로 바꾸고 서버를 재기동하면 게이트가 통과해 **즉시** 한 번 돈다. 분 단위로 cron 발화를
맞출 필요가 없다.

| | 단계 | 확인 |
|---|---|---|
| 1 | dev DB(5442)의 `kbo_games` 에 오늘(KST) 경기 한 줄을 심는다. `status='SCHEDULED'`, **`startsAt` 은 지금 + 8시간쯤** (6시간 리드타임 게이트를 통과해야 후보가 된다), 팀명은 실제 KBO 팀명 | 후보 조건 4개를 모두 만족하는 줄이 하나 |
| 2 | `COLLECT_HOUR_KST` 를 **0** 으로 임시 변경 | 게이트가 지금 시각에 열린다 |
| 3 | `AI_ADAPTER=http` · `AI_BASE_URL=http://localhost:8000` 로 두고 `ai/dev-all.sh` 로 AI 서버 + scraper 기동 | — |
| 4 | `pnpm dev` 재기동 | 부팅 로그에 수집 1건. **`ai_contents` 에 `PRE_INFO` 1행** |
| 5 | 그 행을 본다 | `gameId = gameKey = 경기 id`, `eventId IS NULL`, `content` 가 §4-2 모양으로 파싱된다 |
| 6 | **다시 재기동** | **2행이 되지 않는다** — 완료 기준(경기당 한 번)을 실제 경로로 확인 |
| 7 | 2번 상수와 3번 env 를 되돌리고 `git status` · `git diff` 로 임시 변경이 남지 않았는지 본다 | 임시 값이 커밋에 섞이지 않는다 |

**전제와 폴백**

- GMS API 키·네이버 뉴스 키가 있어야 4번에서 진짜 내용이 온다. **키가 없으면** 3번을
  `AI_ADAPTER=fallback` 으로 두고 돌린다 — `"정보 없음"` 이 저장되지만 **cron 배선 · 게이트 ·
  후보 선별 · 멱등성은 그대로 확인된다.** 확인되지 않는 것은 AI 응답 정규화뿐이고 그건
  `http-ai.adapter.spec.ts` 가 덮는다.
- **체인·인덱서는 띄우지 않아도 된다.** 이 잡은 체인을 건드리지 않는다.
- `kbo_games` 에 줄을 넣는 코드가 아직 없어서(`-490`) 1번을 손으로 한다. 심은 줄은 확인 후
  지운다 — `ai_contents.gameId` 가 `Restrict` 라 **`ai_contents` 를 먼저 지워야 한다**(`-486` §4-3(d)).
- **어디까지 했는지 결과 문서에 그대로 적는다.** 못 한 단계는 "실행하지 못한 검증" 이다.

---

## 6. 하지 않을 것

- **`kbo_games` 에 줄을 만드는 일** — `-490` 이다. 이 티켓은 이미 있는 줄만 본다.
- **이벤트 생성** — `-491`. 이 티켓은 `betting_events` 를 읽지도 쓰지도 않는다.
- **사전 정보를 읽어 주는 API** — `-182`.
- **`RESULT_SUMMARY`** — `-494`.
- **챗봇(`askQuestion`) 포트 메서드** — `-182` 가 더한다.
- **AI 서버(`ai/`) 수정** — 다른 파트 영역이다. 응답이 지금 모양 그대로라고 보고 맞춘다.
- **재수집·무효화 관리자 API** — 요청받지 않았다.
- **기존 스케줄러 넷을 `@nestjs/schedule` 로 옮기는 일** — `charge-mint` 등은 주기 폴링이라
  cron 으로 바꿀 이유가 없다. 망가지지 않은 것을 건드리지 않는다 (CLAUDE.md 2-3).
- **`ai_contents.type` 을 `@app/shared` 상수로 승격** — 값을 쓰는 쪽이 아직 이 티켓 하나뿐이다.
  `-494` 가 `RESULT_SUMMARY` 를 넣어 둘이 되면 그때 올린다 (`-486` §5-3 과 같은 판단).

---

## 7. 결정 기록 — **넷 다 확정됐다 (2026-09-11, 담당자 확인)**

### 7-1. ✅ 스케줄링 → **`@nestjs/schedule` 도입 (A안)**

"매일 12시" 는 벽시계 스케줄이다. 저장소에는 그런 잡이 아직 하나도 없다 — 기존 넷은 전부
`setInterval` 주기 폴링이다. 그리고 **`-490` 티켓 본문이 `@nestjs/schedule` 을 도입한다고
적고 있는데, `-490` 은 미착수이고 `-504` 가 먼저 간다.**

| | **A. `@nestjs/schedule` 도입 ← 채택** | B. 기존 폴링 + KST 정오 게이트 |
|---|---|---|
| 표현 | `@Cron('0 12 * * *', { timeZone: 'Asia/Seoul' })` — 의도가 한 줄 | 10분마다 깨어나 "지금 KST 12시를 넘었나" 를 본다 |
| 새 의존성 | **있음** | 없음 |
| 서버가 12시에 꺼져 있었으면 | **그날 몫이 통째로 빠진다.** `-490` 이 "부팅 시 보충 실행" 을 따로 다는 이유가 이것이다 | 13시에 떠도 다음 틱이 집는다. **보충 로직이 필요 없다** |
| 저장소 일관성 | 패턴이 둘로 갈린다 | 기존 넷과 같은 모양 |
| 중복 방지 | cron 이 하루 한 번 보장 | `PRE_INFO` 존재 여부가 그대로 중복 방지다 — **상태를 따로 들 필요가 없다** |

**→ A 로 확정.** 담당자 결정이다. `-490`(06시 일정 수집)이 막혀 있어 언제 들어올지 알 수 없는데,
**그 티켓이 도입하기로 한 라이브러리를 기다릴 이유가 없다.** 여기서 도입하면 `-490`·`-494` 는
배선만 하면 된다.

**표의 유일한 약점(다운타임)은 §4-4 의 부팅 보충 실행으로 닫는다.** 보충용 로직을 따로 만들지
않고 §4-3 의 정오 게이트를 그대로 재사용하므로, A 를 고른 대가는 **`@nestjs/schedule` 의존성
하나**로 끝난다.

> `-490` 티켓 본문의 *"`@nestjs/schedule` 을 도입한다"* 는 이 티켓이 먼저 하게 됐으니
> **그 티켓 착수 시 문구를 고친다.**

### 7-2. ✅ `fallback` 어댑터의 "정보 없음" → **그대로 저장한다**

`.env` 기본값이 `fallback` 이라, 로컬에서 이 잡이 돌면 `"정보 없음"` 뿐인 `PRE_INFO` 가 저장되고
**그 경기는 영영 다시 수집되지 않는다** (완료 기준이 "경기당 한 번" 이므로).

**→ 저장한다.** 저장소에 이미 관행이 있고, 그 관행이 이 질문에 답한다.

| 관행 | 근거 |
|---|---|
| 실제가 아닌 어댑터는 **던지지 않고 안전한 고정값**을 준다 | `MockAdminTxAdapter`·`MockChainAdapter` 의 기본 경로. 실패는 `failNext()` 로 **테스트가 명시적으로 주입할 때만** 난다 |
| 그 값이 **실제로 DB 에 저장된다** | `.env` 기본값이 `CHAIN_ADAPTER=mock` 이고, 목이 만든 가짜 `txHash` 가 `point_transactions`·`tx_batches` 에 그대로 들어간다 |
| 기본값은 **"로컬 개발이 멈추지 않는 쪽"** 이다 | `mock-finality.adapter.ts` — *"기본이 `FINAL` 인 것이 mock 에서 옳다. 기본을 `PENDING` 으로 두면 로컬 개발에서 충전이 영원히 확정되지 않는다."* |

던지는 대안은 세 번째 항목과 정면으로 어긋난다 — 로컬에서 `-182`·`-323` 이 읽을 것이 영영
생기지 않는다. 워커가 내용의 품질을 판정하는 쪽은 `-494` 의 완료 기준이지 이 티켓 것이 아니다.

### 7-3. ✅ 실패 분류 → **만들지 않는다**

원래는 AI 404(순위표에 없는 팀명)를 `TEAM_UNKNOWN` 으로 따로 세울 생각이었다. 근거가
*"팀이 신규 창단·개명되면 영구 실패가 된다"* 였는데, **담당자 판단으로 그 상황은 지금 고려
대상이 아니다.**

그 근거가 빠지면 분류가 남을 이유가 없다 — 연결 실패·타임아웃·404·5xx 의 **대응이 전부
같아진다**(저장 안 함 · 경고 로그 · 다음 경기로). 분기하지 않는 값으로 분류를 만들지 않는다
(CLAUDE.md 2-2). `AiError` 하나로 던지고 상태 코드는 메시지에 담아 로그로 갚는다 (§4-2).

분류가 실제로 필요해지는 곳은 실패를 **HTTP 응답으로 바꿔야 하는** `-182` 다. 그 티켓이 더한다.

### 7-4. ✅ `-488` 계획서 누락 → **이 티켓 커밋에 같이 올린다**

`docs/plan/backend/S15P21A503-488-kbo-game-table.md` 가 여전히 untracked 다
(`-486` 결과 문서 §5-5 가 보고한 것). `-488` MR 이 결과 문서만 커밋하고 계획서를 `git add`
하지 않아서, **담당자 로컬에만 있고 저장소에는 없다.** 그런데 `-486` 결과 문서와 `-182`
계획서가 이 파일을 링크하고 있어 clone 한 사람에게는 깨진 링크다.

**담당자 결정으로 이 티켓에서 누락분을 그대로 올린다.** 조건 둘을 지킨다.

- **파일 내용을 고치지 않는다.** 이미 끝난 티켓의 기록이고, 지금 와서 손대면 그때의 판단이
  아니게 된다. 빠진 파일을 있어야 할 자리에 놓기만 한다.
- **커밋을 분리한다** — `docs: [S15P21A503-488] 누락된 계획서 추가`. 504 의 구현 커밋과 섞지
  않는다 (`git-convention` 2 — 하나의 커밋은 하나의 목적만).
