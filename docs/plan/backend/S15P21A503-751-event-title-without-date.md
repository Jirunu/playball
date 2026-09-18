# S15P21A503-751 · 자동 생성 이벤트 제목에서 날짜 빼기

> **기준 커밋**: `5446fd90` (`origin/develop`, 2026-09-18 대조 완료). 아래 경로·줄번호는 전부 이 커밋 기준이다.

| | |
|---|---|
| **티켓** | [S15P21A503-751](https://ssafy.atlassian.net/browse/S15P21A503-751) · Medium · SP 2 · 4주차 스프린트 |
| **브랜치** | `feature/S15P21A503-751-event-title-without-date` (base `origin/develop` `5446fd90`) |
| **담당** | 조은진 · `BE` |
| **상위 에픽** | [5 · \[DEV\] 1.1 관리자가 예측 주제를 생성할 수 있다.](https://ssafy.atlassian.net/browse/S15P21A503-5) |
| **완료 기준** | 새로 생성되는 이벤트 제목이 `{원정} vs {홈}` 이다 · 워커 단위 테스트와 `event-creation.integration-spec` 의 제목 기대값이 맞춰졌다 · ADR-0013 의 제목 형식 문장이 갱신됐다 |

---

## 1. 왜 이 작업이 필요한가

**같은 날짜가 화면에 두 번 나온다.** 이벤트 카드는 제목 아래에 경기 일시를 따로 찍는다
([BettingEventCard.tsx:566](../../../fe/src/features/betting-events/components/BettingEventCard.tsx#L566)
의 `formatGameDateTime(event.startsAt)`). 그런데 제목 자체가 `9/11 두산 vs LG` 로 시작하니
카드 한 장에 `9/11` 과 `9월 11일 …` 이 나란히 놓인다.

날짜를 제목에서 빼면 카드에서 중복이 사라지고, 제목은 대진만 말하는 짧은 줄이 된다.

### 대가 — 두 형식이 영구 공존한다 (사용자 확인 완료)

제목은 `computeMetadataHash` 의 입력이고 그 해시가 온체인에 올라간다. **이미 만들어진
이벤트의 제목은 고칠 방법이 없다**(`docs/design_priority.md` 상태머신 규칙 6). 그래서 이
변경은 *전환*이 아니라 **분기**다 — 기존 이벤트는 `9/11 두산 vs LG` 로 영원히 남고, 이후
생성분만 `두산 vs LG` 가 된다.

ADR-0013 이 "제목을 정식명으로 통일" 안을 기각한 이유가 정확히 이것이었다. 2026-09-18 에
**그 대가를 알고도 진행하기로 확인받았다.** 시연 데이터를 새로 만들면 체감되지 않는다.

---

## 2. 현재 상태

날짜를 붙이는 자리는 **한 곳뿐이다.**

| 확인한 것 | 결과 | 근거 |
|---|---|---|
| 제목 조립 지점 | 자동 생성 워커 **1곳** | [event-creation.worker.ts:314-323](../../../be/src/modules/kbo-games/event-creation.worker.ts#L314-L323) `buildTitle` |
| 관리자 수동 생성 | **무관** | 제목이 자유 입력이다 — [betting-events.service.ts:677](../../../be/src/modules/betting-events/betting-events.service.ts#L677) `request.title` |
| FE 가 제목에서 날짜를 읽는가 | **안 읽는다** | 날짜는 `startsAt` 에서 따로 온다 |
| FE 홈 배지 | **영향 없음** | `title.lastIndexOf(game.homeTeam)` 로 홈 팀 위치만 찾는다 — [BettingEventCard.tsx:190-207](../../../fe/src/features/betting-events/components/BettingEventCard.tsx#L190-L207) |
| 챗봇 이동 라벨 | **영향 없음** | 제목을 길이로만 자른다 — [chatbot.questions.ts:96-100](../../../be/src/modules/chatbot/chatbot.questions.ts#L96-L100) |
| 해시 유일성 | **유지된다** | `metadataHash` 는 `startsAt` 도 함께 먹는다. 날짜가 빠져도 경기마다 다른 해시다 |
| 고정된 해시 픽스처 | **없다** | `packages/test-vectors` 에 제목·해시 벡터가 없다. e2e 는 각자 `TITLE` 상수를 쓴다 |

제목 기대값을 박아 둔 테스트는 **세 줄**이다.

```
be/src/modules/kbo-games/event-creation.worker.spec.ts:107   title: `9/11 ${g.awayTeam} vs ${g.homeTeam}`
be/src/modules/kbo-games/event-creation.worker.spec.ts:247   expect(data.title).toBe('9/11 두산 vs LG')
be/test/event-creation.integration-spec.ts:232               expect(row?.title).toBe(`9/11 ${AWAY_TEAM} vs ${HOME_TEAM}`)
```

---

## 3. 무엇을 할 것인가

### 3-1. `be/src/modules/kbo-games/event-creation.worker.ts`

- `buildTitle` 이 `` `${awayTeam} vs ${homeTeam}` `` 을 반환한다. `gameDate` 를 안 받는다.
- 주석에서 **`getUTC*` 문단을 지운다.** `gameDate` 를 안 읽으면 그 설명은 근거 없는 잔해가 된다.
  형식 변경 불가(규칙 6) 문단과 팀명 문단은 남긴다 — 여전히 맞는 말이다.
- `createOne` 파라미터 타입([:171-179](../../../be/src/modules/kbo-games/event-creation.worker.ts#L171-L179))에서
  `gameDate: Date;` 를 지운다. 이 변경으로 쓰이지 않게 되는 값이다.
  (`runOnce` 의 `findMany` 는 `select` 가 없어 행 전체를 읽으므로 쿼리는 손대지 않는다.)

### 3-2. 테스트 세 줄

위 §2 의 세 줄에서 `9/11 ` 접두사를 뺀다. 그 외 단언은 건드리지 않는다.

### 3-3. `docs/adr/0013-team-name-notation.md`

**본문을 고치고, 문서 끝에 `## 수정 이력` 을 붙인다.**

- 50번째 줄 `**이벤트 제목 형식은 바꾸지 않는다.**` → 지금 결정(`{원정} vs {홈}`)으로 다시 쓴다.
  그대로 두면 **문서가 거짓말을 한다** — 다음 사람이 이 줄을 근거로 날짜를 되살릴 수 있다.
- 문서 끝에 수정 이력 절을 만들어 **원래 문장과 바꾼 이유, 그 대가(두 형식 공존)** 를 적는다.
  본문만 고치면 "왜 말이 바뀌었나" 가 사라진다.
- **축약명 결정과 「기각한 대안」 표는 건드리지 않는다.** 이번에 바뀐 것은 날짜 앞자리뿐이고,
  60-62줄의 *"제목을 정식명으로 통일하는 길이 막혀 있다"* 는 지금도 맞는 말이다.

---

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 제목 형식 | `pnpm --filter be test -- event-creation.worker.spec` — `'두산 vs LG'` 단언 통과 |
| 워커 전체 경로 | `be/test/event-creation.integration-spec.ts` 통과 (대기 줄 행의 제목) |
| 회귀 | `pnpm test` 한 번 — 제목 문자열을 박아 둔 다른 테스트가 없다는 것을 실제로 확인 |
| 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` 각각 한 번. `gameDate` 제거가 타입 에러를 남기지 않았는지 본다 |

---

## 5. 하지 않을 것

- **기존 이벤트의 제목 마이그레이션.** 불가능하다(§1). `betting_events.title` 을 DB 에서
  직접 UPDATE 하는 것은 상태머신 규칙 6 위반이고 온체인 해시와 어긋난다.
- **관리자 수동 생성 제목에 형식 강제.** 자유 입력이 설계다.
- **FE 변경.** 카드·상세는 날짜를 `startsAt` 에서 따로 받는다. 고칠 것이 없다.
- **마이페이지 3개 화면의 날짜 보강.** 아래 §6.
- **`kbo_games` · 다른 워커의 로그 문구.** `pregame-collect` · `result-summary-collect` ·
  `schedule-collect` 가 쓰는 `{away} vs {home}` 은 **로그 라벨**이지 이벤트 제목이 아니다.

---

## 6. 열린 질문 — 확인 결과 남기지 않는다

마이페이지 화면들이 경기 일시를 안 받는 것은 맞다(`my-bets` · `my-claims` ·
`my-mileage-grants` DTO 에 `startsAt` 이 없다). 그래서 날짜가 제목에서 빠지면 그 화면들이
경기 날짜를 잃는지 확인했다. **베팅 내역은 잃지 않는다.**

| 화면 | 찍히는 시각 | 정체 | 경기 날짜가 남는가 |
|---|---|---|---|
| [MyBetsPage.tsx:895](../../../fe/src/features/bets/components/MyBetsPage.tsx#L895) | `bet.createdAt` | 참가한 시각 ([my-claims.response.dto.ts:190](../../../be/src/modules/claims/dto/my-claims.response.dto.ts#L190)) | **남는다** — 아래 |
| [MileageHistory.tsx:137](../../../fe/src/features/mileage/components/MileageHistory.tsx#L137) | `grant.createdAt` | 적립된 시각(정산 후) | 대개 같은 날. 늦은 경기가 밀리면 다음 날로 넘어갈 수 있다 |
| [ClaimPage.tsx:335](../../../fe/src/features/claims/components/ClaimPage.tsx#L335) | 없음 | — | 시각 표시가 원래 없다. 목록에서 한 건 골라 들어온 단일 이벤트 화면이다 |

**참가 시각의 날짜 = 경기 날짜다.** 베팅 창이 경기 시작 **6시간 전 ~ 30분 전**으로 닫혀
있고([kbo-games.constants.ts:51](../../../be/src/modules/kbo-games/kbo-games.constants.ts#L51) ·
[:59](../../../be/src/modules/kbo-games/kbo-games.constants.ts#L59)), KBO 경기는 가장 이른
편성이 14시라 6시간을 빼도 같은 날 08시다. 자정을 넘길 수 없다.

그래서 **후속 티켓을 내지 않는다.** 실제로 날짜 표시가 흔들릴 수 있는 곳은 마일리지 적립
내역 한 곳이고, 그 화면은 "언제 얼마 받았나"를 보는 곳이지 어느 경기였나를 날짜로 짚는
곳이 아니다. 필요해지면 그때 응답에 경기 일시를 더한다.
