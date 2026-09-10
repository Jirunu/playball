# [S15P21A503-352] 베팅 이벤트 — 감사 원본

| 항목 | 내용 |
|---|---|
| **발견 ID** | `EVT-01~11` |
| **감사 대상** | `be/src/modules/betting-events/` |
| **계획서** | [S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md) |

> 이 문서는 **정제되지 않은 영역별 원본 기록**이다. 종합·우선순위·수정 순서는 계획서에 있다.
> 기준 커밋과 확인 수준, 실행하지 못한 검증은 본문 안에 적혀 있다 — 인용 전에 반드시 확인하라.

---

## A. 발견 사항

---

### **[EVT-01] 노드 불통이 `REVERTED` 로 오분류되어 생성 대기 메타가 삭제된다 — 온체인엔 있고 DB엔 없는 이벤트** 🔴

**위치**
- `be/src/modules/betting-events/betting-events.service.ts:86-89` (`DISCARD_PENDING_ON`)
- `be/src/modules/betting-events/betting-events.service.ts:946-970` (`toSendError`)
- `be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts:89-90` (`mapEthersError` 의 `default`)
- `be/src/indexer/handlers/event-created.ts:57-67` (건너뛰는 자리)

**문제 (시나리오)**
1. 관리자가 `POST /admin/betting-events` 를 부른다 → `savePending` 이 제목·라벨·startsAt 을 **전송 전에** 넣는다 (`:234`).
2. `adminTx.createEvent` 도중 소켓 계열 오류(`ECONNRESET`·`ECONNREFUSED`·`EPIPE` 등 ethers 가 `NETWORK_ERROR`/`SERVER_ERROR`/`TIMEOUT` 으로 감싸지 않는 것)가 난다.
3. `mapEthersError` 의 `default` 가 그것을 `REVERTED` 로 분류한다.
4. `DISCARD_PENDING_ON` 이 `REVERTED` 를 포함하므로 **대기 줄이 삭제된다.**
5. 그런데 브로드캐스트는 이미 나갔을 수 있다(전송 후 응답만 유실된 경우). 채굴되면 `EventCreated` 가 뜨고, 인덱서는 `pending === null` 이라 `대기 줄이 없어 건너뜀` 경고만 남기고 **커서를 전진시킨다.**
6. 결과: 온체인에는 이벤트가 있고 베팅을 받을 수 있는데 DB 에는 없다. **제목·라벨이 지워졌으므로 replay 로도 복구되지 않는다** — 그 두 값의 유일한 출처가 방금 지운 행이다.

**근거**
```ts
// betting-events.service.ts:84-89
/** 트랜잭션이 블록체인 노드 브로드캐스트 전에 로컬에서 확실히 실패하여 대기 행(Pending)을 안전하게 삭제해야 하는 사유 목록. */
const DISCARD_PENDING_ON: ReadonlySet<AdminTxFailure> = new Set([
  'REVERTED',
  'INSUFFICIENT_GAS_FUNDS',
]);
```
```ts
// rpc-admin-tx.adapter.ts:89-90
    default:
      return new AdminTxError('REVERTED', detail);
```
```ts
// indexer/handlers/event-created.ts:60-67
  if (pending === null) {
    logger.warn(`대기 줄이 없어 건너뜀 — metadataHash=... eventId=...`);
    return;
  }
```
주석의 전제(*"브로드캐스트 전에 로컬에서 확실히 실패"*)가 `default: REVERTED` 때문에 성립하지 않는다. 같은 파일이 `CHAIN_UNREACHABLE`·`NONCE_CONFLICT` 에 대해서는 *"갔는지 알 수 없다. 지웠는데 실제로 갔으면 제목·라벨이 영영 사라진다"*(spec `:416`)라고 정확히 판단해 놓았는데, 그 판단이 적용되어야 할 케이스가 `REVERTED` 로 흘러든다.

**응답도 틀리다.** 이때 관리자가 받는 것은 422 `EVENT_CHAIN_REJECTED` + *"마감 시각과 베팅 범위를 확인해 주세요"*(`:965-969`)다. 노드가 꺼져 있는데 입력을 고치라고 안내한다.

**영향 범위** `POST /api/v1/admin/betting-events` 만. 확정·취소는 대기 줄을 만들지 않으므로 무관하다(`sendFinalization` 은 전송 성공 후에만 기록).

**수정 방향 (파일 단위)**
- 근본 수정은 `be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts` — `default` 를 `CHAIN_UNREACHABLE`(또는 `UNKNOWN` 신설)로 바꾸고 revert 는 ethers 의 `CALL_EXCEPTION`/`UNPREDICTABLE_GAS_LIMIT` 로 **명시 판정**한다. (이 파일은 다른 감사자의 영역이므로 §C에 중복 기재)
- 내 모듈 안에서만 막으려면 `be/src/modules/betting-events/betting-events.service.ts:86-89` 에서 `'REVERTED'` 를 빼고, 삭제 조건을 *"revert 사유 문자열이 컨트랙트 커스텀 에러(`InvalidClosesAt`·`InvalidOptionCount`·`InvalidBetRange`·`NotAdmin`) 중 하나일 때"* 로 좁힌다. 대기 줄을 남기는 대가는 같은 입력 재시도 시 409 하나이고, 그것은 `GET /admin/betting-events/pending` 이 이미 보여 준다.
- `be/src/modules/betting-events/betting-events.service.spec.ts:388-414` 의 `it.each` 와 그 위 주석을 함께 고쳐야 한다(EVT-06).

**확인 수준** 파일로 확인 (코드 경로·인덱서 분기·삭제 지점 전부 인용). ethers 가 소켓 오류를 감싸지 않는다는 사실 자체는 다른 에이전트의 확정 사실로 받았다.

---

### **[EVT-02] 공개·무인증 조회가 요청당 N+1 `eth_call` 을 내고 타임아웃·동시성 상한·레이트리밋이 없다** 🟠

**위치**
- `be/src/modules/betting-events/betting-events.service.ts:160-202` (`fetchOdds`)
- `be/src/modules/betting-events/betting-events.service.ts:346` · `:419` (호출 지점)
- `be/src/modules/betting-events/betting-events.controller.ts:23` (`@Public()`)
- `be/src/clients/chain/adapters/rpc-chain.adapter.ts:79-81` (프로바이더 생성 — 타임아웃 미설정)

**문제 (시나리오)**
`fetchOdds` 는 `rows × options` 개의 `previewOdds` 를 `Promise.all` 로 **한꺼번에** 던진다. 상한이 없다.

```ts
// betting-events.service.ts:170-188
const entries = await Promise.all(
  rows.flatMap((row) =>
    DECIMAL.test(row.chainEventId)
      ? row.options.map(async (option) => {
          const preview = await this.chain.previewOdds(
            this.marketAddress, BigInt(row.chainEventId), option.optionIndex, blockNumber,
          );
          ...
```

- `?size=100` × 2선택지 = **200회** (`-317` 결과 문서 §6-1 이 인정한 값). 선택지 상한이 `ArrayMaxSize(255)` 이므로 이론적 최악은 100 × 255 = 25,500회.
- ethers 6.17.0 의 `JsonRpcProvider` 가 자동 배치하므로(`batchMaxCount: 100`, `batchStallTime: 10`) HTTP 왕복은 접히지만, **호출 건수 자체는 접히지 않는다** — Alchemy/Infura 는 배치 안의 각 call 을 따로 과금·계량한다.
- 인증이 없고(`@Public()`), 저장소 어디에도 `ThrottlerModule` 이 없다(`be/package.json`·`app.module.ts` 에 `@nestjs/throttler` 없음). 외부 누구나 `GET /api/v1/betting-events?size=100` 을 반복해 RPC 쿼터를 태울 수 있다.
- **타임아웃이 없다.** `new JsonRpcProvider(rpcUrl, chainId, { staticNetwork: true })` 는 `FetchRequest` 의 기본값을 쓰고, 그 값은 `node_modules/ethers/lib.commonjs/utils/fetch.js:402` 의 `this.#timeout = 300000` — **5분**이다. 노드가 연결은 받되 응답하지 않는 상태(가장 흔한 장애 모양)에서 목록·상세 요청 하나가 5분간 워커를 붙잡는다. `fetchOdds` 의 폴백(`catch → ODDS_UNREACHABLE`)은 **실패한 뒤에만** 동작하므로 이 구간을 막지 못한다.

**영향 범위** `GET /api/v1/betting-events`, `GET /api/v1/betting-events/:id`, `GET /api/v1/admin/betting-events` 전부. 응답이 500 이 되지는 않는다(폴백 정상) — 문제는 **지연과 외부 쿼터**다.

**수정 방향 (파일 단위)**
1. `be/src/clients/chain/adapters/rpc-chain.adapter.ts` — `JsonRpcProvider` 옵션 또는 `FetchRequest.timeout` 을 수 초 단위로 낮춘다. 한 줄이고, 이것만으로 최악의 지연이 5분 → 수 초가 된다.
2. `be/src/modules/betting-events/betting-events.service.ts:160-202` — `Promise.all` 을 고정 동시성(예: 10)으로 나누거나, `Promise.race` 로 묶음 전체 마감시간을 건다. 실패 처리는 이미 "묶음 단위로 버린다"라 추가 분기가 필요 없다.
3. 레이트리밋은 이 모듈 밖 결정이라 보고만 한다.

`-317` 결과 문서 §6-1 은 **호출 수**만 인정했다. 타임아웃·동시성 상한·무인증 노출은 그 문서에 없다.

**확인 수준** 파일로 확인 (호출 코드·`@Public()`·throttler 부재·ethers 기본 타임아웃 상수까지 원문 인용). "외부 공격자가 실제로 쿼터를 태운다"는 부분만 추정(배포 환경의 RPC 요금제를 확인하지 않음).

---

### **[EVT-03] 취소한 경기를 같은 메타로 다시 만들 수 없다 — 스키마가 명시한 "취소 후 재생성 원칙"과 충돌** 🟡

**위치**
- `be/src/modules/betting-events/betting-events.service.ts:879-910` (`savePending`)
- `be/prisma/schema.prisma:185` (`metadataHash String @unique`)
- `be/prisma/schema.prisma:232-233` (원칙 선언)

**문제 (시나리오)**
`pending_event_metadata` 행은 **한 번 들어가면 아무도 지우지 않는다.** 저장소 전체에서 이 테이블을 지우는 코드는 `toSendError` 의 실패 정리 한 곳뿐이고(`:954-955`), 인덱서가 결합에 성공한 뒤에도 행은 남는다.

그래서 우천 취소된 경기를 **같은 제목·같은 라벨·같은 `startsAt`** 으로 다시 만들려 하면 `metadataHash` UNIQUE 에 걸려 409 `EVENT_METADATA_DUPLICATED` 가 영구히 돌아온다. 관리자는 제목에 " (재편성)" 같은 군더더기를 붙이는 수밖에 없다.

**근거**
```prisma
// schema.prisma:232-233 — betting_events.metadataHash 주석
// ⚠️ 온체인 커밋 후 메타데이터 수정 절대 불가 (오타 수정 불가, 취소 후 재생성 원칙).
```
스키마가 정정 수단으로 **취소 후 재생성**을 명시하는데, 그 경로를 `pending_event_metadata` 의 UNIQUE 가 막는다. 컨트랙트 `createEvent`(`PredictionMarket.sol:523-561`)에는 해시 유일성 검사가 없으므로 **체인은 허용하고 백엔드만 막는 상태**다.

**더블헤더는 문제가 아니다.** 해시 대상이 `title`·`description`·`labels`·`startsAt`(`packages/shared/src/metadata-hash.ts:46-56`)이고 더블헤더 2경기는 `startsAt` 이 다르므로 해시가 갈린다. 정당한 충돌은 위의 "취소 후 재생성" 하나다. (부수적으로 `category` 는 해시 대상이 아니라, 같은 경기를 다른 종목 분류로 두 번 만들 수도 없다.)

**영향 범위** `POST /api/v1/admin/betting-events` 만. 데이터 손상은 없고 운영 경로가 하나 막힌다.

**수정 방향 (파일 단위)**
스키마를 건드리지 않는 최소안: `be/src/modules/betting-events/betting-events.service.ts` 의 P2002 분기(`:898-907`)에서, 그 해시에 결합된 `betting_events` 행이 이미 `CANCELLED` 인지 확인하고 그렇다면 대기 줄을 재사용(`update`)한다. 다만 이는 "같은 해시 = 같은 온체인 이벤트" 라는 인덱서 결합 전제를 흔들 수 있으므로(같은 해시의 `EventCreated` 가 둘이 되면 두 번째가 첫 행을 갱신한다), **스키마 쪽 해결(해시에 nonce/재생성 회차를 넣거나 UNIQUE 를 부분 인덱스로 바꾸기)이 더 옳을 수 있다.** 판단을 사용자에게 넘긴다 — 두 안의 트레이드오프가 명확히 갈린다.

**확인 수준** 파일로 확인 (삭제 코드 부재를 grep 으로 확인, 컨트랙트에 해시 유일성 검사 없음을 원문으로 확인). "운영에서 실제로 재생성을 요구한다"는 부분은 스키마 주석 근거의 추정.

---

### **[EVT-04] 생성 시 `closesAt` 에 마진 검증이 없어, 만들자마자 `CLOSED` 인 이벤트를 만들 수 있다** 🟡

**위치** `be/src/modules/betting-events/betting-events.service.ts:1146-1151`

**문제 (시나리오)**
검증은 *"마감이 미래인가"* 만 본다.
```ts
// :1146-1151
if (values.closesAt.getTime() <= Date.now()) {
  details.push({ field: 'closesAt', reasons: ['closesAt must be in the future'] });
}
```
그런데 화면 마감은 `closesAt − CLOSE_MARGIN_SECONDS` 다(`:751-753`, `:424-426`). Sepolia 는 `CLOSE_MARGIN_SECONDS = 60` 이므로 `closesAt = now + 30s` 로 만들면 **생성 직후 `displayClosesAt` 이 과거**가 되어 목록·상세가 즉시 `CLOSED` 로 답하고, 릴레이어의 `closeExpiredEvents`(`be/src/relayer/relayer.service.ts:338-367`)가 다음 틱에 저장값까지 `CLOSED` 로 바꾼다. 아무도 베팅할 수 없는 이벤트가 온체인에 남고, 마감이 지나야 `settle` 할 수 있으므로 취소로만 정리된다.

**영향 범위** `POST /api/v1/admin/betting-events`. 관리자 실수(시간대 오입력 등)를 걸러 주지 못한다.

**수정 방향** 같은 함수에 `closesAt > now + CLOSE_MARGIN_SECONDS` 검사를 더한다. `closeMarginSeconds` 는 이미 서비스 필드(`:121`, `:133-135`)이므로 `assertConsistent` 에 인자로 넘기면 된다. 한 줄 + 인자 하나.

**확인 수준** 파일로 확인.

---

### **[EVT-05] 공개 상세 Swagger 설명이 풀 집계 규칙을 틀리게 적고 있다** 🟡

**위치** `be/src/modules/betting-events/betting-events.controller.ts:74-75`

**문제**
```ts
'풀은 접수(`QUEUED`)와 확정(`CONFIRMED`) 베팅의 합이라 **확정치가 아니라 추정치**다 — ' +
'접수 건 중 일부가 체인에서 거절되면 줄어든다.\n\n' +
```
실제 구현은 **`CONFIRMED` 만** 센다.
```ts
// betting-events.service.ts:81
const POOLED_BET_STATUSES = [CONFIRMED];
```
같은 저장소 안의 다른 세 곳은 모두 옳게 적혀 있다 — `BettingEventDetailOptionDto.pool`(`dto/betting-event-detail.response.dto.ts:63-65`), `BettingEventDetailDto.totalPool`(`:188-190`), `be/src/modules/README.md:27`. **컨트롤러 설명만 `-181` 시절 문구로 남았다.** `-317` 이 서비스 주석(`:65-79`)으로 좁힌 이유를 상세히 적어 두었으므로 코드가 정본이다.

**영향 범위** Swagger 문서만. 다만 FE 가 `pool` 을 "체인보다 앞선 추정치"로 오해하면 `oddsBp` 와의 어긋남을 잘못 설명하게 된다.

**수정 방향** `betting-events.controller.ts:74-75` 문구를 DTO 와 같은 문장으로 교체. `ODDS_UNAVAILABLE` 센티널 안내가 상세 설명에 없는 것도 함께 채우면 좋다.

**확인 수준** 파일로 확인.

---

### **[EVT-06] 테스트가 EVT-01 의 틀린 전제를 정답으로 고정하고 있다** 🟡

**위치** `be/src/modules/betting-events/betting-events.service.spec.ts:387-414`

**문제**
```ts
describe('전송이 실패하면', () => {
  // 브로드캐스트 전에 걸린 것이 확실한 사유다. 대기 줄을 남기면 같은 입력으로
  // 다시 시도할 때 UNIQUE 에 걸려 409 가 된다.
  it.each<[AdminTxFailure, string, number]>([
    ['REVERTED', ERROR_CODES.EVENT_CHAIN_REJECTED, HttpStatus.UNPROCESSABLE_ENTITY],
    ...
  ])('%s 이면 대기 줄을 지운다', ...)
```
주석의 *"브로드캐스트 전에 걸린 것이 확실한 사유"* 가 `mapEthersError` 의 `default: REVERTED` 때문에 거짓이다. 이 테스트는 정확히 EVT-01 의 위험 동작을 회귀 테스트로 잠그고 있어서, 고치려는 사람이 "테스트가 이걸 요구한다"고 읽고 물러서게 된다.

바로 아래 형제 테스트(`:416-433`)는 *"갔는지 알 수 없다. 지웠는데 실제로 갔으면 제목·라벨이 영영 사라진다"* 라고 옳은 판단을 적어 두었다 — 같은 파일 안에서 두 전제가 충돌한다.

**수정 방향** EVT-01 수정과 **같은 커밋에서** 이 `it.each` 를 옮긴다(`REVERTED` → "대기 줄을 남긴다" 쪽). 주석도 함께 고쳐야 다음 사람이 같은 오해를 하지 않는다.

**확인 수준** 파일로 확인.

---

### **[EVT-07] 확정·취소에 중복 요청 차단이 없다 — 두 번째 트랜잭션이 가스를 태운다** 🔵

**위치**
- `be/src/modules/betting-events/betting-events.service.ts:613-637` (`sendFinalization`)
- `be/src/modules/betting-events/betting-events.service.ts:658-689` (`recordFinalizationRequest`)

**문제 (시나리오)**
기록은 **전송 성공 뒤**에 일어나고, 전송 전에 기존 요청 행을 보지 않는다. 관리자 두 명이 동시에(또는 한 명이 두 번) `POST /:id/settlement` 을 누르면 트랜잭션 두 개가 모두 나간다. 두 번째는 첫 번째가 채굴된 뒤 `AlreadySettled` 로 되돌려지고 가스만 태운다. DB 는 UNIQUE(P2002)를 조용히 삼켜 첫 행을 유지한다.

**이것은 의도된 설계다.** 컨트롤러 Swagger(`admin-betting-events.controller.ts:176-178`)가 *"두 번 보내도 서버가 막지는 않지만"* 이라고 명시하고, e2e(`be/test/admin-settle-cancel.e2e-spec.ts:355-364`)가 그 동작을 잠근다. 결과 정합성은 깨지지 않는다 — `NonceManager` 가 논스를 순차 배정하므로 언제나 첫 트랜잭션이 결과를 정한다.

**보고하는 이유** `loadFinalizable` 이 이미 대상 행을 읽고 있으므로, 그 자리에서 `eventFinalizationRequest.findUnique({ where: { chainEventId } })` 한 번을 더 읽어 409 로 되돌리면 가스 낭비가 사라진다. 다만 "죽은 트랜잭션 때문에 영영 재시도 못 하는" 새 문제가 생기므로(EVT-08 참조) **지금 고치라고 권하지 않는다.** 트레이드오프만 드러낸다.

**확인 수준** 파일로 확인.

---

### **[EVT-08] `event_finalization_requests` 의 UNIQUE 가 `chainEventId` 뿐이라, 확정 요청 뒤 취소 요청은 기록이 사라진다** 🔵

**위치**
- `be/prisma/migrations/20260908081638_event_finalization_request/migration.sql` (`UNIQUE (chainEventId)`)
- `be/src/modules/betting-events/betting-events.service.ts:677-688` (P2002 무시)

**문제 (시나리오)**
관리자가 실수로 `settle` 을 보낸 뒤 곧바로 `cancel` 을 보내면, `cancel` 행 INSERT 가 P2002 로 조용히 버려진다. 관리자 목록의 `pendingFinalization` 은 계속 `kind: 'SETTLE'` 을 보여 준다.

**결과 정합성은 유지된다** — 논스 순서상 `settle` 이 먼저 박히고 `cancel` 은 `AlreadySettled` 로 되돌려지므로, 실제로 일어나는 일은 `SETTLE` 이 맞다. 그래서 🔵다.

**남는 위험**: `settle` 트랜잭션이 채굴되지 못하고 죽으면(가스 언더프라이스 등) 그 행이 영구히 남아 `pendingFinalization` 이 절대 `null` 이 되지 않는다. 상태가 `SETTLED`/`CANCELLED` 가 되어야만 응답에서 빠지기 때문이다(`:815-821`). DTO 주석(`dto/admin-betting-events-page.response.dto.ts:100-102`)이 이 한계를 이미 인정하고 있으므로 새 사실은 아니다.

**수정 방향** 지금은 두지 않는 편이 낫다. 필요해지면 요청 행을 지울 운영 경로(관리자 재요청 시 덮기)를 먼저 정하고 UNIQUE 를 `(chainEventId, kind)` 로 넓히는 것이 순서다.

**확인 수준** 파일로 확인.

---

### **[EVT-09] 같은 마감 파생 계산이 세 곳에 복제돼 있다** 🔵

**위치**
- `be/src/modules/betting-events/betting-events.service.ts:314-316` (`queryEventPage` 의 `closingThreshold`)
- `be/src/modules/betting-events/betting-events.service.ts:421-426` (`getEvent` 의 `closingThreshold` + `displayClosesAt`)
- `be/src/modules/betting-events/betting-events.service.ts:751-753` (`toItem` 의 `displayClosesAt`)
- (모듈 밖) `be/src/relayer/relayer.service.ts:339-341`

**문제** 네 곳 모두 `now ± closeMarginSeconds * 1000` 을 손으로 쓴다. **현재는 값이 일치한다** — 전부 같은 부호·같은 상수를 쓴다는 것을 줄 단위로 확인했다. 판정 자체(`deriveStatus`·`buildStatusFilter`)는 함수 하나로 모여 있어 문제가 없다.

`CLAUDE.md` §2-3(최소 변경)에 따라 **리팩터링을 권하지 않는다.** 다음에 이 근처를 고칠 때 `displayClosesAt(closesAt)` · `closingThreshold()` 두 헬퍼로 접는 정도가 적당하다.

**확인 수준** 파일로 확인.

---

### **[EVT-10] `GET /admin/betting-events/pending` 이 무제한 조회다** 🔵

**위치** `be/src/modules/betting-events/betting-events.service.ts:831-869`

**문제** `findMany` 에 `take` 가 없다. 인덱서가 오래 멈춰 있거나 EVT-01 이 반복되면 대기 줄이 쌓이고, 그 전부를 한 응답에 싣는다. 두 번째 쿼리(`bettingEvent.findMany({ where: { metadataHash: { in: [...] } } })`, `:850-853`)의 `IN` 목록도 함께 커진다.

정상 운영이면 0건이어야 하는 진단용 엔드포인트라 심각도는 낮다. `staleMinutes` 검증(1~10080)은 정상이다(`dto/stale-pending-events.query.dto.ts:259-266`).

**수정 방향** `take: 200` 정도의 상한과 절단 사실을 알리는 필드. 필요해지면.

**확인 수준** 파일로 확인.

---

### **[EVT-11] 문서 3건이 코드와 어긋난다** 🔵

| 위치 | 문서 | 코드 | 
|---|---|---|
| `be/src/modules/README.md:26-31` | betting-events 엔드포인트 목록에 **`GET /api/v1/admin/betting-events` 가 없다** (`/pending` 만 있다) | `-285` 가 추가했고 `-325` 가 `pendingFinalization` 을 얹었다 (`admin-betting-events.controller.ts:104-130`) |
| `docs/api_convention.md:107` | `201 \| 리소스 생성 (베팅, 응모, **이벤트 생성**)` | 이벤트 생성·확정·취소는 **202** (`-191` 에서 정정, `be/src/modules/README.md:33-35` 가 근거를 적어 뒀다) |
| `be/src/clients/chain/admin-tx.port.ts:22` | `0x 접두사 64자리 메타데이터 **SHA-256** 해시` | `computeMetadataHash` 는 **keccak256** (`packages/shared/src/metadata-hash.ts:1`, `:56`) |

`CLAUDE.md` §3 *"문서와 실제 설정이 다르면 코드와 설정을 먼저 믿고 차이를 보고한다"* 에 따라 보고만 한다.

**확인 수준** 파일로 확인.

---

## B. 확인했으나 문제 없음

| 관점 | 판정 | 근거 |
|---|---|---|
| **`settle` 의 `winningOptionIndex` 0-based** (확정 사실 2) | ✅ **버그 없음** | 인덱서가 `labels.entries()` 로 0부터 넣고(`indexer/handlers/event-created.ts:142`), 서비스는 `betting_options.optionIndex` 에 그 번호가 실제로 있는지 확인한 뒤(`:488-497`) 그대로 `adminTx.settle` 에 넘긴다(`:500`). 컨트랙트는 `winningOption >= optionCount` 로 받는다(`PredictionMarket.sol:599`). 세 층이 모두 0-based. DTO 도 `@Min(0)` + *"0 부터 시작한다"*(`dto/settle-betting-event.request.dto.ts:122-127`). e2e 가 `winningOptionIndex: 2` 를 2선택지 이벤트에 보내 422 를 확인한다(`be/test/admin-settle-cancel.e2e-spec.ts:416`). |
| **수수료 이중 차감** | ✅ **없음** | `toOddsBp`(`:1084-1092`)는 `netPool * 10000 / optionPool` 나눗셈만 한다. 서버 수수료 상수는 `-317` 이 이 파일에서 **삭제했다**(`docs/result/backend/S15P21A503-317-preview-odds-api.md:47-50` 이 삭제된 `NET_POOL_NUMERATOR = 95n` 을 명시). grep 으로 `betting-events/` 전체에 잔존 없음 확인. |
| **블록태그 고정** | ✅ | `getLatestBlockNumber()` 를 한 번 부르고 그 값을 모든 `previewOdds` 에 넘긴다(`:168-179`). 어댑터가 `{ blockTag: Number(blockTag) }` 로 실어 보낸다(`rpc-chain.adapter.ts:175-179`). 목록·상세 모두 `oddsBlockNumber` 로 그 블록을 응답에 싣는다. 포트가 `blockTag` 를 기본값 없는 필수 인자로 만들어 빠뜨릴 수 없게 했다(`chain.port.ts:102-125`). 테스트가 잠근다(`spec:712-724`, `:1103`). |
| **`available === false` 센티널** | ✅ | `toOddsBp` 가 `available` 이 거짓이면 함께 온 숫자를 쓰지 않고 `'0'` 을 돌려준다(`:1086`). 0 나누기는 불가능하다 — 컨트랙트가 `pool == 0` 과 `net == 0` 을 모두 `(false,0,0)` 으로 먼저 걸러 낸다(`PredictionMarket.sol:1077`, `:1081`). |
| **RPC 실패 폴백** | ✅ | 500 이 되지 않는다. `fetchOdds` 의 `catch` 가 `ODDS_UNREACHABLE` 을 돌려주고 `oddsBlockNumber: null` + 모든 `oddsBp` 센티널로 응답한다(`:194-201`). "못 물어봤다"와 "배당이 없다"가 `oddsBlockNumber` 로 구분되며 DTO 가 그 계약을 문서화한다. e2e·spec 양쪽이 확인한다. (지연 문제는 EVT-02.) |
| **부분 실패 처리** | ✅ | 한 건이라도 실패하면 묶음 전체를 버린다 — 일부만 살리면 센티널의 뜻이 갈라지기 때문(`:149-152`). 온체인 번호가 아닌 행(`seed-1`)은 **묻지 않고** 그 선택지만 센티널이 된다(`:172`, `:186`) — 조회 실패로 오염시키지 않는다. `spec:1163` 이 잠근다. |
| **mock 어댑터** | ✅ | 심은 값만 돌려주고 없으면 `UNAVAILABLE`(`mock-chain.adapter.ts:128-136`). 수수료 산식을 재현하지 않고 세 값을 그대로 받는다 — *"목이 자기 산식을 가지면 컨트랙트가 바뀌어도 목 위의 테스트는 계속 통과한다"*(`:41-43`). 정답은 `packages/test-vectors/payout/preview.json` 한 곳. |
| **저장 `CLOSED` vs 파생 `CLOSED`** (확정 사실 3) | ✅ **어긋나지 않는다** | `deriveStatus` 는 `stored === OPEN && closesAt <= threshold` 일 때만 `CLOSED` 로 바꾸고 나머지는 저장값 그대로다(`:1030-1039`). `buildStatusFilter(CLOSED)` 는 `OR [ status=CLOSED, status=OPEN AND closesAt <= threshold ]` 로 **두 경우를 모두** 잡는다(`:1120-1127`). `status=OPEN` 은 `closesAt > threshold` 를 더해 파생과 정확히 대칭이다(`:1116-1118`). 릴레이어의 `closeExpiredEvents` 도 `now + margin` · `closesAt <= threshold` 로 **같은 계산**을 쓴다(`relayer.service.ts:338-346`). 필터·응답·릴레이어 셋이 일치한다. e2e 4건이 잠근다(`admin-betting-events-list.e2e-spec.ts:332-403`). *(릴레이어가 `betting_events.status` 를 쓰는 것 자체는 ADR-0006 위반이지만 그 결과가 내 모듈에서 불일치를 만들지는 않는다.)* |
| **`SETTLED` 는 마감이 지나도 그대로** | ✅ | `deriveStatus` 가 `OPEN` 만 건드린다. e2e `:358` 이 확인. |
| **라우트 선언 순서** | ✅ | 관리자 컨트롤러에 `@Get(':id')` 가 아예 없다 — `@Get('pending')`(`:138`)과 충돌할 상대가 없다. `@Post(':id/settlement')`·`@Post(':id/cancellation')` 는 메서드·접미사가 달라 무관. 공개 컨트롤러는 `@Get()`(`:33`) → `@Get(':id')`(`:68`) 순서이고 그 이유를 주석으로 남겼다(`:63`). |
| **인증 — 전 핸들러** | ✅ | `AdminBettingEventsController` 는 클래스 단위 `@UseGuards(AdminGuard)`(`:40`)라 5개 핸들러 전부 덮인다. `AdminGuard` 는 `request.user?.role !== 'ADMIN'` 이면 403 이고, `@Public()` 라우트에서 `user` 가 비어 있어도 통과시키지 않는다(`common/auth/admin.guard.ts:31-40`). 전역 `JwtAuthGuard` 는 `APP_GUARD`(`app.module.ts:49`). 공개 컨트롤러는 클래스 단위 `@Public()`(`:23`). e2e 가 401/403 을 두 컨트롤러 모두에서 확인. |
| **페이지네이션** | ✅ | `page` 기본 1·`@Min(1)`, `size` 기본 20·`@Max(100)`(`dto/list-betting-events.query.dto.ts:53-87`). `totalPages = Math.ceil(total/size)` 로 0건이면 0(`:356`, `spec:837`). 정렬 `createdAt: 'desc'` 고정, `sort` 파라미터 없음(`:323`). `forbidNonWhitelisted: true`(`be/src/bootstrap.ts:36`)라 `pageSize` 같은 오타는 400 — `docs/api_convention.md:269-298` 과 정확히 일치. |
| **신규 `admin-betting-events-page.response.dto.ts` 가 공개 응답과 갈라졌는가** | ✅ **갈라지지 않았다** | `AdminBettingEventItemDto extends BettingEventItemDto` + 한 칸, `AdminBettingEventsPageDto extends BettingEventsPageDto` + `declare items` 재선언뿐(`:94-117`). 서비스도 `toAdminItem` 이 `...this.toItem(...)` 을 그대로 편다(`:818`). e2e 가 *"그 칸을 빼면 두 경로의 본문이 같다"* 를 실제로 비교한다(`betting-events-list.e2e-spec.ts:296`). 공개 응답에 `pendingFinalization` 이 없음도 확인(`:332`, `:504`). |
| **ID 파싱** | ✅ | `@Matches(/^[1-9]\d*$/)` 로 음수·`0`·앞자리 0 을 400 으로 막고(`dto/betting-event-id.param.dto.ts:37`), int64 초과는 `MAX_BIGINT` 비교로 쿼리 전에 404(`:377`, `:567`) — `be/src/common/bigint-range.ts` 의 공용 상수를 쓴다(복제 없음). 상세·확정·취소 **세 경로 모두** 가드가 있다. e2e 3건이 잠근다. |
| **응답 DTO 규약** | ✅ | 금액·ID·`nonce`·`oddsBp`·`oddsBlockNumber` 전부 문자열, `~At` 는 `toISOString()`, 모든 필드에 `@ApiProperty`, 봉투는 `@ApiEnvelope`/`@ApiErrorEnvelope`(ADR-0004). `docs/api_convention.md:191-207` 과 일치. |
| **확정·취소가 DB 를 쓰지 않는가** (ADR-0002) | ✅ | `settleEvent`·`cancelEvent` 는 `betting_events` 를 읽기만 하고, 쓰는 것은 `event_finalization_requests` 한 줄뿐이다 — 그것은 인덱서 소유가 아니라 *"우리가 보낸 값"* 이라 `pending_event_metadata.txHash` 와 같은 판단이다. spec `:1294`·`:1458`, e2e `:275`·`:297` 이 "상태를 바꾸지 않는다"를 확인. |
| **`chainEventId` vs DB `id`** | ✅ | 컨트랙트에 넘기는 것은 **`chainEventId`** 다(`:500`, `:527`). spec `:1284` *"DB 의 id 가 아니라 온체인 ID 로 전송한다"* 가 잠근다. 십진수가 아니면 409 `EVENT_NOT_ON_CHAIN` 으로 `BigInt()` 예외를 막는다(`:589-596`) — 로컬 시드 `seed-1` 에서 실제로 500 이 났던 자리. |
| **생성 검증 vs 컨트랙트** | ✅ 백엔드 규칙이 컨트랙트의 부분집합 | 컨트랙트: `closesAt > block.timestamp`, `optionCount >= 2`, `minAmount != 0`, `maxAmount >= minAmount`(`PredictionMarket.sol:532-534`). DTO/서비스: `ArrayMinSize(2)`·`ArrayMaxSize(255)`(uint8 상한과 일치)·`^[1-9][0-9]*$`(0 배제)·`maxBet >= minBet`·`closesAt` 미래. 백엔드가 체인이 허용하는 것을 거부하는 경우는 EVT-04 뿐. |
| **`-311` BIGINT 상한** | ✅ | `minBet`·`maxBet` 을 **각각** 검사해 필드별로 알린다(`:1175-1182`). 경계값 자체는 통과(`spec:515`). `assertConsistent` 가 pending INSERT·전송보다 **먼저** 돌아 실패 시 아무것도 남기지 않는다(`spec:490-491`). |
| **`-278` 시간 오프셋** | ✅ | `@IsISO8601()` + `@Matches(/(?:Z|[+-]\d{2}:\d{2})$/)` 를 `startsAt`·`closesAt` 양쪽에(`dto/create-betting-event.request.dto.ts:196-211`). `docs/api_convention.md:194` 규칙과 일치. |
| **`-271`/`-325` tx 해시 기록 순서** | ✅ | 생성은 pending INSERT → 전송 → `recordSentTx`(nullable 컬럼). 확정·취소는 전송 → INSERT(NOT NULL). 두 순서가 다른 이유가 코드(`:604-606`)와 스키마(`schema.prisma:654-655`) 양쪽에 적혀 있고, 서로 일치한다. 둘 다 기록 실패 시 던지지 않고 경고만 남긴다 — 전송은 이미 끝났으므로 502 를 주면 관리자가 다시 누른다(`:649-653`). `spec:1594`, e2e `:366` 이 잠근다. |
| **테스트 커버리지** | ✅ 매우 촘촘하다 | spec 78건 + e2e 5파일. 경계 대부분이 잠겨 있다 — 파생 상태·필터·페이지 기본값/상한/올림/0건·정렬·같은 블록·조회 실패 폴백·센티널·BIGINT 초과 404·비십진 `chainEventId` 409·마감 전 409·잘못된 선택지 422·중복 요청·공개/관리자 응답 차이. **결함을 고정한 것은 EVT-06 하나.** |

---

## C. 다른 영역에 넘길 의심점

| # | 대상 | 내용 |
|---|---|---|
| C-1 | `be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts:89-90` | **EVT-01 의 근본 원인.** `mapEthersError` 의 `default: REVERTED`. 이 파일은 이미 다른 감사자가 🔴로 보고했다 — 내 모듈에서의 결과가 EVT-01 이다. 고치는 쪽에서 `betting-events.service.spec.ts:387-414` 도 함께 봐야 한다는 점을 전달해 달라. |
| C-2 | `be/src/clients/chain/adapters/rpc-chain.adapter.ts:157-182` | `previewOdds` 호출마다 `new Contract(marketAddress, PREVIEW_ODDS_ABI, provider)` 를 만든다 — 목록 한 페이지에 최대 200개의 `Interface` 를 human-readable ABI 문자열에서 새로 파싱한다. 어댑터 필드로 한 번만 만들면 된다. `isNonceUsed` 는 *"틱당 최대 20건이라 캐시할 이유가 없다"* 는 근거로 같은 패턴을 택했는데, `previewOdds` 는 호출 빈도가 한 자릿수 배 다르다. |
| C-3 | `be/src/clients/chain/adapters/rpc-chain.adapter.ts:79-81` | `JsonRpcProvider` 에 타임아웃 미설정 → ethers 기본 300초. EVT-02 의 절반이 여기서 한 줄로 해결된다. |
| C-4 | `be/src/modules/bets/payout-quote.ts:17-18` | **`PAYOUT_NUMERATOR = 95n` 이 서버에 남아 있다.** `-317` 결과 문서는 *"이제 서버는 수수료율을 알지 못한다"* 라고 선언했는데, `-319`(견적)가 DB 집계 위에서 같은 산식을 재현한다. **이중 차감은 아니다** — `previewOdds` 의 `netPool` 에 다시 곱하는 것이 아니라 DB `totalPool` 에서 독자적으로 계산하고, `overpromisesAgainstChain`(`:111-116`)으로 체인 값과 한 방향 대조까지 한다. 그래도 ADR-0001 규칙 1(*"도메인 규칙을 백엔드에서 재구현하지 않는다"*)에 정면으로 걸리는 유일한 잔존 지점이고, 컨트랙트 `_rake` 가 바뀌면 조용히 갈라진다. `bets` 모듈 감사자에게 넘긴다. |
| C-5 | `be/src/modules/bets/payout-quote.ts:10-14` | `BASIS_POINT_SCALE = 10_000n` 이 `betting-events/dto/betting-event-detail.response.dto.ts:48` 과 중복이다. 주석이 `no-cross-module-import` 때문이라고 밝히고 있다 — `packages/shared` 나 `be/src/common/` 으로 올릴 후보. `MAX_BIGINT` 가 이미 그렇게 옮겨진 선례가 있다(`common/bigint-range.ts` 머리말). |
| C-6 | `be/src/relayer/relayer.service.ts:358-367` | 릴레이어가 `betting_events.status` 를 `CLOSED` 로 쓴다 (ADR-0006 §결정 2). **다른 에이전트가 이미 보고한 건이고, 내 모듈에서는 불일치를 만들지 않는다**(§B 참조). 다만 이 쓰기를 없애더라도 `deriveStatus`·`buildStatusFilter` 는 그대로 동작한다는 사실을 그쪽에 전달하면 제거 판단이 쉬워진다 — 파생 경로가 저장 `CLOSED` 없이도 완결되어 있다. |
| C-7 | `be/src/clients/chain/admin-tx.port.ts:22` | 주석의 `SHA-256` → 실제는 keccak256 (EVT-11). |

---

## D. 부록 — 엔드포인트별 요약

| 엔드포인트 | 인증 | 요청 DTO (검증) | 주요 응답 필드 | 성공 | 에러 코드 → 상태 |
|---|---|---|---|---|---|
| `GET /api/v1/betting-events` | `@Public()` | `ListBettingEventsQueryDto` — `page ≥ 1`(기본 1) · `1 ≤ size ≤ 100`(기본 20) · `status ∈ BETTING_EVENT_STATUSES` · `forbidNonWhitelisted` | `items[]{id, title, description, category, options[]{optionIndex, label, oddsBp}, status, startsAt, closesAt, displayClosesAt, minBet, maxBet, createdAt}`, `page`, `size`, `totalElements`, `totalPages`, `oddsBlockNumber` | 200 | `VALIDATION_FAILED` → 400 |
| `GET /api/v1/betting-events/:id` | `@Public()` | `BettingEventIdParamDto` — `^[1-9]\d*$` | 위 항목 + `options[].pool`·`poolShareBp`, `totalPool`, `oddsBlockNumber` | 200 | `VALIDATION_FAILED` → 400 · `NOT_FOUND` → 404 (BIGINT 초과 포함) |
| `POST /api/v1/admin/betting-events` | `AdminGuard` | `CreateBettingEventRequestDto` — `title(1~200)` · `category(1~50)` · `labels(2~255, 각 1~100, trim 유니크)` · `startsAt`/`closesAt`(ISO8601 + UTC 오프셋 필수) · `minBet`/`maxBet`(`^[1-9][0-9]*$`). 서비스 `assertConsistent`: `closesAt > now` · `closesAt < startsAt` · `maxBet ≥ minBet` · 둘 다 `≤ MAX_BIGINT` | `chainId`, `txHash`, `nonce`(문자열) | **202** | `VALIDATION_FAILED` → 400 · 401 · `FORBIDDEN` → 403 · `EVENT_METADATA_DUPLICATED` → 409 · `EVENT_CHAIN_REJECTED` → **422** · `CHAIN_SEND_FAILED` → 502 |
| `GET /api/v1/admin/betting-events` | `AdminGuard` | `ListBettingEventsQueryDto` (공개와 동일) | 공개 목록 + `items[].pendingFinalization{kind, winningOptionIndex, chainId, txHash, nonce, requestedAt} \| null` | 200 | `VALIDATION_FAILED` → 400 · 401 · `FORBIDDEN` → 403 |
| `GET /api/v1/admin/betting-events/pending` | `AdminGuard` | `StalePendingEventsQueryDto` — `1 ≤ staleMinutes ≤ 10080`(기본 10) | `items[]{metadataHash, title, category, startsAt, createdAt, chainId, txHash}` (오래된 순, **상한 없음** — EVT-10) | 200 | `VALIDATION_FAILED` → 400 · 401 · `FORBIDDEN` → 403 |
| `POST /api/v1/admin/betting-events/:id/settlement` | `AdminGuard` | `BettingEventIdParamDto` + `SettleBettingEventRequestDto` — `winningOptionIndex` 정수 `≥ 0` (**0-based**, 상한은 서비스가 `betting_options` 로 판정) | `chainId`, `txHash`, `nonce`(문자열) | **202** | `VALIDATION_FAILED` → 400 · 401 · `FORBIDDEN` → 403 · `NOT_FOUND` → 404 · `EVENT_ALREADY_FINALIZED` / `EVENT_NOT_CLOSED`(**온체인** `closesAt` 기준) / `EVENT_NOT_ON_CHAIN` / `EVENT_CHAIN_REJECTED` → **409** · `EVENT_INVALID_OPTION` → 422 · `CHAIN_SEND_FAILED` → 502 |
| `POST /api/v1/admin/betting-events/:id/cancellation` | `AdminGuard` | `BettingEventIdParamDto` (본문 없음) | `chainId`, `txHash`, `nonce`(문자열) | **202** | `VALIDATION_FAILED` → 400 · 401 · `FORBIDDEN` → 403 · `NOT_FOUND` → 404 · `EVENT_ALREADY_FINALIZED` / `EVENT_NOT_ON_CHAIN` / `EVENT_CHAIN_REJECTED` → 409 · `CHAIN_SEND_FAILED` → 502. **마감 여부를 보지 않는다** |

---

## 실행하지 못한 검증

- **읽기 전용 지시에 따라** `pnpm lint`·`pnpm typecheck`·`pnpm test`·prisma 명령을 일절 실행하지 않았다. 모든 판정은 정적 읽기 근거다.
- EVT-01 의 6단계(브로드캐스트는 나갔는데 응답만 유실) 실제 재현은 하지 않았다. 코드 경로가 성립함은 확인했고, ethers 가 소켓 오류를 감싸지 않는다는 전제는 다른 에이전트의 확정 사실을 그대로 받았다.
- EVT-02 의 실제 지연·쿼터 소모량은 측정하지 않았다. ethers 기본 타임아웃 300초와 배치 상한 100은 `node_modules` 원문으로 확인했다.
