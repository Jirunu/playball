# S15P21A503-751 · 자동 생성 이벤트 제목에서 날짜 빼기 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-751](https://ssafy.atlassian.net/browse/S15P21A503-751) · Medium · SP 2 · 4주차 스프린트 |
| **브랜치** | `feature/S15P21A503-751-event-title-without-date` (base `origin/develop` `5446fd90`) |
| **계획서** | [`docs/plan/backend/S15P21A503-751-event-title-without-date.md`](../../plan/backend/S15P21A503-751-event-title-without-date.md) |
| **결과** | 자동 생성 이벤트 제목이 `9/11 두산 vs LG` → `두산 vs LG` 가 됐다. 코드 1파일 · 테스트 2파일 · ADR 1파일, 총 4파일 |

---

## 0. 무엇을 하는 코드인가

하루에 한 번 도는 워커(`EventCreationWorker`)가 **KBO 경기 한 건마다 베팅 이벤트 하나**를
만든다. 이때 이벤트 제목을 경기 정보에서 조립하는데, 그 제목이 `M/D {원정} vs {홈}` 이었다.

제목이 중요한 이유는 **온체인 해시의 입력**이라서다. 이벤트를 만들 때 제목·설명·팀명
목록·시작 시각을 묶어 `metadataHash` 를 계산하고 그 해시만 컨트랙트로 보낸다. 그래서
**한 번 만들어진 이벤트의 제목은 나중에 고칠 수 없다** — DB 를 고치면 온체인 해시와
어긋난다(`docs/design_priority.md` 상태머신 규칙 6).

---

## 1. 구조 — 어디가 바뀌었나

```
be/
├── src/modules/kbo-games/
│   ├── event-creation.worker.ts        ← 제목 조립 (buildTitle) · createOne 파라미터
│   └── event-creation.worker.spec.ts   ← 목 기반 단위 테스트 (2줄)
└── test/
    └── event-creation.integration-spec.ts  ← 실 DB 통합 테스트 (1줄)

docs/adr/0013-team-name-notation.md     ← 본문 1줄 + 「수정 이력」 절 신설
```

| 파일 | 변경 |
|---|---|
| `event-creation.worker.ts` | `buildTitle` 이 날짜를 안 붙인다 · `gameDate` 를 안 받는다 |
| `event-creation.worker.spec.ts` | 기대 제목 2곳 |
| `event-creation.integration-spec.ts` | 기대 제목 1곳 |
| `docs/adr/0013-team-name-notation.md` | 결정 문장 수정 + 수정 이력 |

**FE 는 건드리지 않았다.** 이벤트 카드는 제목과 별개로 `event.startsAt` 을 받아 자기가
포맷해 찍는다([BettingEventCard.tsx:566](../../../fe/src/features/betting-events/components/BettingEventCard.tsx#L566)).
제목에서 날짜가 빠져도 화면에서 날짜가 사라지지 않는다 — 오히려 중복이 사라진다.

---

## 2. 코드

### 2-1. `buildTitle` — 날짜를 안 붙인다

```ts
function buildTitle(game: { awayTeam: string; homeTeam: string }): string {
  return `${game.awayTeam} vs ${game.homeTeam}`;
}
```

이전에는 `gameDate` 를 `getUTCMonth()` · `getUTCDate()` 로 읽어 `M/D` 를 앞에 붙였다.
`gameDate` 가 KST 달력 `DATE` 라 UTC 자정으로 저장된다는 사정 때문에 `getUTC*` 를 써야
했고, 그 이유를 적은 주석이 함수 위에 있었다. **날짜를 안 쓰게 되면서 그 주석도 지웠다** —
읽지 않는 값의 시간대 설명은 다음 사람을 헷갈리게 하는 잔해가 된다.

대신 **왜 날짜가 없는지**를 주석에 남겼다. 그냥 지우면 다음 사람이 "날짜가 있어야 하는데
빠졌다"고 판단해 되살릴 수 있기 때문이다.

```ts
 * **날짜를 넣지 않는다** (S15P21A503-751). 예전에는 `M/D` 로 시작했는데, 화면이
 * 제목 아래에 경기 일시를 따로 찍어 같은 날짜가 두 번 나왔다. 그전에 만들어진 이벤트는
 * 위 규칙대로 `M/D ...` 로 남는다 — 두 형식의 공존을 감수한 결정이다 (ADR-0013).
```

`metadataHash` 관련 경고 문단과 팀명 문단은 그대로 뒀다. 지금도 맞는 말이다.

### 2-2. `createOne` 파라미터에서 `gameDate` 제거

`createOne` 이 받던 경기 객체 타입에서 `gameDate: Date;` 를 지웠다. `buildTitle` 이
유일한 소비자였다.

조회 쿼리(`runOnce` 의 `findMany`)는 **손대지 않았다.** `select` 없이 행 전체를 읽는
형태라 `gameDate` 는 어차피 딸려 오고, 여기서 `select` 를 새로 도입하면 이 티켓과
무관한 변경이 된다.

### 2-3. 테스트 3줄

목 기반 단위 테스트는 워커가 계산할 해시를 스스로 다시 계산해 전송 내용을 대조하는데,
그 계산에 제목이 들어간다. 그래서 **기대 제목이 틀리면 해시 대조까지 연쇄로 깨진다** —
실제로 이 세 줄만 고치면 나머지는 그대로 통과했다.

```
event-creation.worker.spec.ts:107  hashOf() 안의 제목      `9/11 ${away} vs ${home}` → `${away} vs ${home}`
event-creation.worker.spec.ts:247  제목 단언                '9/11 두산 vs LG' → '두산 vs LG'
event-creation.integration-spec.ts:232  대기 줄 제목 단언   `9/11 ${AWAY} vs ${HOME}` → `${AWAY} vs ${HOME}`
```

247번 줄 위에 있던 주석(*"gameDate(KST 달력)에서 뽑는다. startsAt 을 쓰면 UTC 변환에서
날짜가 밀린다"*)도 함께 갱신했다. 코드가 더 이상 하지 않는 일을 설명하고 있었다.

단위 테스트의 가짜 경기 객체에는 `gameDate` 를 **남겨 뒀다.** 이것은 워커의 파라미터가
아니라 **DB 행을 흉내 낸 값**이고, 실제 `findMany` 도 그 칸을 돌려준다.

### 2-4. ADR-0013 — 본문을 고치고 이력을 남겼다

이 문서는 2026-09-16 에 *"이벤트 제목 형식은 바꾸지 않는다. 지금대로 `M/D {원정} vs {홈}`"*
이라고 못 박아 둔 결정 기록이다. 그대로 두면 **문서가 거짓말을 한다.**

본문 문장을 지금 결정으로 다시 쓰고, 문서 끝에 `## 수정 이력` 절을 만들어 **원래 문장 ·
바꾼 이유 · 대가**를 적었다. 본문만 고치면 "왜 말이 바뀌었나"가 사라지고, 이력만 붙이면
본문이 계속 틀린 말을 한다.

축약명 결정과 「기각한 대안」 표는 **건드리지 않았다.** 이번에 바뀐 것은 날짜 앞자리
하나뿐이고, *"제목을 정식명으로 통일하는 길이 막혀 있다"* 는 지금도 맞다.

---

## 3. 검증 결과

전부 `fnm` Node 22.23.2 에서 실행했다.

| 명령 | 결과 |
|---|---|
| `pnpm --filter be test -- event-creation.worker.spec` | **19 passed** — 로그에도 `"두산 vs LG"` 로 찍힌다 |
| `pnpm --filter be test:e2e -- event-creation.integration-spec` | **8 passed** (실 DB `db-test:5443`) |
| `pnpm test` | shared **98** · contracts **329** · be 단위 **1634** · be e2e **973 passed / 44 skipped** — 실패 0 |
| `pnpm lint` | 통과 (shared · be · fe) |
| `pnpm typecheck` | 통과 (shared · contracts · be · fe) |

`pnpm test` 를 통째로 돌린 이유는 **제목 문자열을 박아 둔 테스트가 이 셋 말고 더 없다는
것을 실제로 확인**하기 위해서다. grep 으로 찾은 결과와 일치했다.

e2e 의 44 skipped 는 `CHAIN_E2E_*` 미설정으로 항상 건너뛰는 실체인 스펙이다. 이번 변경과
무관하다.

---

## 4. 남은 위험

### 4-1. 두 형식이 영구히 공존한다 (의도된 것)

2026-09-18 이전에 만들어진 이벤트는 `9/11 두산 vs LG` 로 **영원히 남는다.** 제목이 온체인
해시의 입력이라 고칠 방법이 없다. 시연 데이터를 새로 만들면 체감되지 않지만, 기존 데이터를
그대로 쓰면 목록에 두 형식이 섞여 보인다. **대가를 알고 진행한 결정이다**(계획서 §1).

### 4-2. 마일리지 적립 내역에서는 경기 날짜가 사라질 수 있다

마이페이지 화면들은 응답에 경기 일시를 받지 않는다(`my-bets` · `my-claims` ·
`my-mileage-grants` DTO 에 `startsAt` 없음). 계획서 §6 에서 세 화면을 확인한 결과는
이렇다.

- **베팅 내역은 안전하다.** 함께 찍히는 `bet.createdAt`(참가한 시각)의 날짜가 곧 경기
  날짜다 — 베팅 창이 경기 시작 **6시간 전 ~ 30분 전**이고 KBO 최조기 편성이 14시라
  자정을 넘길 수 없다.
- **마일리지 적립 내역은 흔들릴 수 있다.** 찍히는 값이 `grant.createdAt`(정산 후 적립
  시각)이라 늦은 경기가 밀리면 다음 날짜로 보인다.
- **수령 화면은 원래 시각 표시가 없다.** 목록에서 한 건을 골라 들어오는 단일 이벤트
  화면이라 맥락이 유지된다.

**후속 티켓을 내지 않았다.** 마일리지 화면은 "언제 얼마 받았나"를 보는 곳이지 어느
경기였는지를 날짜로 짚는 곳이 아니라고 판단했다. 필요해지면 그때 응답에 경기 일시를 더한다.

### 4-3. 실행하지 못한 검증

- **실체인 경계**(`CHAIN_E2E_*`)는 확인하지 않았다. 이 변경은 체인 호출 형태를 바꾸지
  않으므로(해시 값만 달라진다) 영향받는 경로가 아니다.
- **운영 데이터에서의 실제 표시**는 확인하지 않았다. 배포 후 새로 생성되는 이벤트부터
  적용되므로, 다음 워커 실행(경기 시작 6시간 전) 이후에야 눈으로 볼 수 있다.
