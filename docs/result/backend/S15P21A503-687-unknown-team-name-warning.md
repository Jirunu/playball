# [S15P21A503-687] 경기 수집 워커에 모르는 팀명 경고 추가 — 결과

| | |
|---|---|
| 티켓 | [S15P21A503-687](https://ssafy.atlassian.net/browse/S15P21A503-687) `[BE] 경기 수집 워커에 모르는 팀명 경고 추가` |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| 브랜치 | `feature/S15P21A503-687-unknown-team-name-warning` (base `develop` = `1c464f0b`) |
| 계획서 | [`docs/plan/backend/S15P21A503-687-unknown-team-name-warning.md`](../../plan/backend/S15P21A503-687-unknown-team-name-warning.md) |
| 담당 | 조은진 (BE) |

**한 줄 결과** — 경기 일정 수집 워커가 `KBO_TEAMS` 에 없는 팀명을 만나면 경고 로그를 남긴다. **저장은 그대로 한다.** 파일 2개 · 실질 15줄.

---

## 0. 개념 정리

처음 보는 사람을 위해 용어부터 잡는다.

| 말 | 뜻 |
|---|---|
| **경기 일정 수집 워커** | `ScheduleCollectWorker`. 매일 KST 06시에 AI 서버에서 그날 경기 일정을 받아 `kbo_games` 테이블에 넣는 배치다 |
| **`kbo_games.awayTeam` · `homeTeam`** | 원정팀 · 홈팀 이름. AI 스크래퍼가 KBO 페이지에서 긁어 준 **문자열 원본**이 그대로 들어간다 |
| **`KBO_TEAMS`** | `packages/shared/src/teams.ts` 의 10구단 목록. `code` 가 **한글 축약명**(`'두산'`·`'LG'`)이고 `name` 이 정식명(`'두산 베어스'`)이다 |
| **축약명이 열쇠** | 저장·조회·매칭에는 축약명을 쓰고 정식명은 화면 표시에만 쓴다는 저장소 규칙 ([ADR-0013](../../adr/0013-team-name-notation.md)) |
| **이벤트 생성 워커(-491)** | `kbo_games` 를 읽어 경기 시작 6시간 전에 온체인 베팅 이벤트를 만드는 배치. 선택지 라벨로 **위 팀명을 그대로 쓴다** |

## 1. 무엇이 문제였나

`kbo_games` 의 팀명은 **아무도 검사하지 않았다.** 컬럼이 `VarChar(50)` 이라 DB 도 막지 않는다. KBO 가 표기를 바꾸면 저장은 성공하고 오류도 로그도 나지 않는다 — 조용한 실패다.

같은 워커가 `status` 는 이미 모르는 값을 걸러 경고를 남기고 있었다. 팀명만 그 검사가 없었던 이유는 **비교할 목록이 BE 에 없었기 때문**이고, S15P21A503-617 이 `@app/shared` 에 `KBO_TEAMS` 를 올리면서 전제가 사라졌다.

### 1-1. ⚠️ 티켓 본문의 근거는 틀렸다

티켓과 `teams.ts` 머리말은 *"내 구단 경기 조인이 0건이 된다"* 를 근거로 들었지만, **그 기능은 코드에 없다.** `users.supportedTeam` 을 읽는 곳은 셋뿐이고 어느 것도 `kbo_games` 와 조인하지 않는다.

| 소비자 | 하는 일 |
|---|---|
| 프로필 조회·수정, 가입 DTO | 저장 · 표시 · `@IsIn` 검증 |
| `be/src/modules/nft/nft-team-key.ts` | GPU 에 보낼 `team_key` 판정 |
| `fe/.../MyBetsPage.tsx` | 화면 강조색 |

그 문장은 축약명을 `code` 로 고른 **이유**(나중에 만들 때 변환표가 없도록)이지 현재 사실이 아니다.

### 1-2. 실제로 깨지는 것 — 온체인 라벨이다

```ts
// event-creation.worker.ts:181 — 수집한 팀명이 그대로 선택지 라벨이 된다
const labels = [game.awayTeam, game.homeTeam];
const title = buildTitle(game);          // `${awayTeam} vs ${homeTeam}`
```

1. **화면에서 구단색이 빠진다.** FE `teamColorOf` 는 축약명을 열쇠로 색을 찾는다. 표기가 바뀌면 `undefined` 가 나와 비율 바가 회색으로 떨어진다. 가정이 아니라 S15P21A503-684 에서 **실제로 터진 경로**다.
2. 🔴 **그 라벨은 나중에 못 고친다.** `title` 이 온체인 메타데이터 해시의 입력이라 이벤트가 열린 뒤에는 표기를 정정할 수 없다. **그날 안에 알아야 하는 이유가 이것이다.**
3. **같은 경기로 이벤트가 두 번 열릴 수 있다.** 유니크 키가 `(gameDate, awayTeam, homeTeam)` 이라, 표기가 그날 실행 사이에 바뀌면 upsert 가 기존 줄을 못 찾고 새 줄을 만든다. 그 줄은 `bettingEventId` 가 null 이라 -491 의 후보에 다시 든다.

## 2. 구조 — 무엇이 어디에 생겼나

```
be/src/modules/kbo-games/
├── schedule-collect.worker.ts          ← 경고 추가 (+50줄, 대부분 주석)
│   ├── runOnce()                       ← warnOnUnknownTeams 호출 1줄 추가
│   ├── warnOnUnknownTeams()  [신규]    ← 관측 전용. 저장 판정을 건드리지 않는다
│   └── KBO_TEAM_CODES        [신규]    ← 모듈 상수 (Set)
└── schedule-collect.worker.spec.ts     ← describe('모르는 팀명') 3건 추가
```

워커의 검사 4종을 나란히 두면 이번 것의 자리가 보인다.

| 검사 | 어디서 | 걸리면 | 저장 |
|---|---|---|---|
| `status` 가 `KBO_GAME_STATUSES` 밖 | `saveOne` 첫 가드 | 경고 | ❌ 안 함 |
| `startsAt` 이 없는 신규 경기 | `saveOne` | 경고 | ❌ 안 함 |
| 같은 (원정, 홈) 조합 중복 | `runOnce` 의 관측 패스 | 경고 | ⭕ 함 |
| **팀명이 `KBO_TEAMS` 밖** | **`runOnce` 의 관측 패스** | **경고** | **⭕ 함** |

**아랫줄 둘이 같은 성격이다** — 저장 여부를 바꾸지 않고 로그만 남기는 패스다. 그래서 새 검사를 `saveOne` 이 아니라 `warnOnDuplicateKeys` 옆에 두었다.

## 3. 코드 — 무엇을 왜 그렇게 썼나

### 3-1. `schedule-collect.worker.ts`

**(a) 비교용 집합** — 모듈 상수로 한 번만 만든다.

```ts
const KBO_TEAM_CODES: ReadonlySet<string> = new Set(
  KBO_TEAMS.map((team) => team.code),
);
```

`name`(정식명)이 아니라 `code`(축약명)로 만든다. 수집한 팀명이 축약명이라 **변환표 없이 그대로 비교된다**(ADR-0013). 정식명으로 비교했다면 10건 중 한 건도 안 맞는다.

**(b) 경고 패스**

```ts
private warnOnUnknownTeams(games: ScheduleGame[], date: string): void {
  for (const game of games) {
    const unknown = [game.awayTeam, game.homeTeam].filter(
      (team) => !KBO_TEAM_CODES.has(team),
    );
    if (unknown.length === 0) continue;

    this.logger.warn(
      `모르는 팀명 — ${date} ${game.awayTeam} vs ${game.homeTeam} ` +
        `unknown=${unknown.join(',')} (그대로 저장한다 — KBO_TEAMS 갱신이 필요하다)`,
    );
  }
}
```

**저장을 거부하지 않는 이유.** `status` 가드와 판단이 정반대다. 모르는 상태값은 저장해도 -491 이 그 경기를 못 보므로 거르는 편이 낫지만, **팀명이 틀려도 경기 자체는 유효하다.** 여기서 거부하면 표기가 하나 바뀐 날 경기가 통째로 안 들어와 그날 베팅이 하나도 안 열린다 — 조용한 실패를 고치려다 서비스를 멈추는 실패로 바꾸는 셈이다.

**`saveOne` 안이 아닌 이유.** `saveOne` 은 *저장할지 말지*를 정하는 함수이고 이 검사는 그 판정을 건드리지 않는다. 게다가 그 함수는 모르는 상태값에서 먼저 빠져나가므로, 그 뒤에 두면 **상태값과 팀명이 동시에 이상한 날 팀명 신호가 묻힌다** — 가장 알고 싶은 경우에 로그가 사라진다.

**양쪽 팀을 한 줄로 묶은 이유.** 원정·홈이 둘 다 이상할 때 같은 경기에 두 줄이 나는 것보다 `unknown=A,B` 한 줄이 읽기 낫다.

**중복 억제를 넣지 않은 이유.** 한 구단이 개명하면 그 팀의 그날 경기 1건에서만 뜬다(하루 5경기, 팀당 1경기). 억제 장치를 만들 양이 아니다.

### 3-2. `schedule-collect.worker.spec.ts`

`describe('모르는 팀명')` 3건. 완료 기준에 1:1로 붙는다.

| 스펙 | 완료 기준 |
|---|---|
| `KBO_TEAMS` 밖의 팀명은 경고를 남기고도 그대로 저장된다 | 1 |
| 원정·홈이 둘 다 모르는 값이면 한 줄에 둘 다 적는다 | 1 |
| 알려진 팀명에는 경고하지 않는다 | 2 |

첫 스펙이 `warn` 뿐 아니라 **`upsert` 가 불렸는지와 `saved: 1` 을 같이 단언한다.** 경고가 남는 것보다 **경고를 남기고도 저장이 진행되는 것**이 이 티켓의 핵심이라서다 — 거르는 구현으로 잘못 바뀌면 여기서 걸린다.

## 4. 검증 결과

| # | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm --filter be exec jest schedule-collect.worker` | ✅ **24 passed** (기존 21 + 신규 3) |
| 2 | `pnpm test` | ✅ **1063 passed** · 44 skipped · 1 todo (54/59 suites) |
| 3 | `pnpm lint` | ✅ Done (be · fe · packages/shared) |
| 4 | `pnpm typecheck` | ✅ Done (be · fe · contracts · packages/shared) |

**2번의 스킵 5개 스위트는 이번 변경과 무관하다** — `CHAIN_E2E_*` 환경변수가 없어 실체인 통합 스펙이 건너뛰어진 것이고, `develop` 에서도 같은 상태다.

**회귀에서 특히 본 것** — `더블헤더 감지 › 다른 경기들끼리는 경고하지 않는다` 가 `expect(warn).not.toHaveBeenCalled()` 로 단언한다. 기존 픽스처 팀명(`두산`·`LG`·`KIA`·`삼성`)이 전부 `KBO_TEAMS` 안에 있어 새 경고가 끼어들지 않았다. 나중에 픽스처에 상수 밖 팀명을 넣으면 그 스펙이 먼저 깨진다.

**lint 에서 한 번 걸렸다** — 새로 넣은 import 와 단언 한 줄이 prettier 규칙에 안 맞았다. 두 곳을 고치고 다시 돌려 통과시켰다. 포맷 수정 뒤 1번 스펙을 한 번 더 돌려 24건 통과를 확인했다.

## 5. 🔴 아직 안 끝난 것 / 남은 위험

### 5-1. 이 경고를 자동으로 보는 사람은 없다

**완료 기준 3개는 전부 채웠지만, 그것이 "문제를 알게 된다" 를 뜻하지는 않는다.**

| 층 | 있는가 |
|---|---|
| 로그 수집·집계 (Loki · ELK) | 없다 |
| 오류 추적 (Sentry) | 없다 |
| 알림 (메일 · 웹훅) | 없다 |
| 관리자 화면 노출 | 없다 |
| **실제 경로** | EC2 컨테이너 stdout → `docker logs` 를 `grep` — **SSH 가 필요하다** |

가정이 아니다 — 2026-09-18 prod 결산 장애 조사에서 **BE 로그에만 원인이 있는데 SSH 가 없어 못 좁힌** 선례가 있다.

따라서 이 작업이 주는 것은 **사전 감지가 아니라 사후 진단**이다. 감지는 여전히 사람이 한다("카드 색이 왜 회색이죠?"). 그때 `grep '모르는 팀명'` 한 줄로 갈린다.

**이 티켓에서 풀지 않은 이유** — 도달 문제는 이 경고만의 것이 아니다. BE 의 `logger.warn` 120개 · `logger.error` 63개가 전부 같은 처지다. 183개 중 하나만 특별 대우할 일이 아니고, 알림 체계는 이 티켓의 15줄과 규모가 다르다.

### 5-2. 경고는 사후다 — 이미 열린 이벤트는 못 고친다

경고가 뜬 시점에 그날 이벤트가 이미 만들어졌다면 **그 이벤트의 표기는 영구적이다**(1-2의 2번). 이 작업은 그것을 막지 못하고, 다음 날부터 사람이 `KBO_TEAMS` 를 고치게 할 뿐이다. 막으려면 -491 에서 멈춰야 하는데 그건 다시 "그날 베팅이 안 열린다" 와 같은 문제라 하지 않았다.

### 5-3. 고치지 않고 남긴 문서 오류 2건

1-1 의 오류가 두 곳에 그대로 있다. **결론은 바뀌지 않아** 이 티켓에서 건드리지 않았다.

- 티켓 S15P21A503-687 본문: *"팀명 조인이 0건이 된다"*
- `packages/shared/src/teams.ts` 머리말: *"'내 구단 경기' 를 찾을 때 변환 없이 그대로 비교된다"* — 현재형인데 그 조회가 없다

고친다면 `teams.ts` 는 `@app/shared` 라 BE 단독 변경이 아니다.

### 5-4. 🔴 관리자 생성 이벤트에는 적용되지 않는다 — 그리고 그게 맞다

두 생성 경로가 만나지 않는다.

```
관리자 생성   POST /admin/betting-events → CreateBettingEventRequestDto
              → betting-events.service.ts createEvent()
              → pendingEventMetadata → 체인          ❌ kbo_games 를 지나지 않는다

자동 생성     ScheduleCollectWorker (06시) → kbo_games   ← 경고는 여기에만 있다
              → EventCreationWorker (-491) → 체인
```

`createEvent` 는 `kbo_games` 를 읽지도 쓰지도 않으므로, 관리자가 `aaa vs bbb` 로 만들어도 이 경고는 나지 않는다.

**의도된 것이다.** 관리자 생성 DTO 의 `labels` 검증에는 `@IsIn` 이 없다 — 길이(1~100)와 중복 금지뿐이다. 구단명이 아닌 선택지를 일부러 허용하는 칸이고, FE `teamColorOf` 도 *"모르는 팀에는 색을 지어내지 않는다"* 로 그 경우를 이미 받는다.

⚠️ **그러니 이 검사를 관리자 경로로 옮겨 붙이지 말 것.** 두 경로는 값의 출처가 다르다 — 하나는 스크래퍼가 준 값이라 *틀릴 수 있는* 것이고, 다른 하나는 사람이 고른 값이라 *자유로워야* 하는 것이다.

### 5-5. 다른 워커는 손대지 않았다

복기 수집(-546) · 사전 정보(-504) 도 팀명을 받지만 티켓 범위 밖이다. 다만 **`kbo_games` 에 값을 쓰는 것은 이 워커뿐**이라, 저장되는 값에 대한 검사는 이번으로 덮인다.
