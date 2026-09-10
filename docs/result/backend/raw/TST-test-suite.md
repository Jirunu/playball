# [S15P21A503-352] 테스트 스위트 품질 — 감사 원본

| 항목 | 내용 |
|---|---|
| **발견 ID** | `TST-01~14` |
| **감사 대상** | `be/test/ · *.spec.ts · CI` |
| **계획서** | [S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md) |

> 이 문서는 **정제되지 않은 영역별 원본 기록**이다. 종합·우선순위·수정 순서는 계획서에 있다.
> 기준 커밋과 확인 수준, 실행하지 못한 검증은 본문 안에 적혀 있다 — 인용 전에 반드시 확인하라.

---

# BE 테스트 감사 (기준: `develop` HEAD `0e8b7c8`)

**기준선 정정 확인**: 지시받은 `6b17096`은 HEAD의 조상이며 그 사이 121커밋이 있다. 나는 **처음부터 HEAD `0e8b7c8` 기준으로 조사**했으므로 재작업 없음. 작업 트리 미커밋 변경은 `packages/shared/src/statuses.ts`·`statuses.spec.ts` 2개뿐(`-423`)이고, `-360` 3파일은 `f8213d7`로 이미 머지됨(확인: `git diff HEAD --stat` 공백).

**규모**: 단위 41파일 ~646건 / e2e·통합 37파일 ~580건. `it.todo` 7건, 조건부 `describe.skip` 8곳.

---

## A. 발견 사항

### 🔴 TST-01 · REJECTED 행의 `BetPlaced` 건너뛰기가 폐기된 근거로 잠겨 있다 — **여전히 유효**

**위치** `be/src/indexer/handlers/bet.spec.ts:275-285` / 구현 `be/src/indexer/handlers/bet.ts:135-141`

**근거**
```ts
it('이미 거절된 건에 확정 로그가 오면 쓰지 않는다', async () => {
  const m = setUp([betRow({ status: REJECTED })]);
  await handleBetPlaced(m.tx, placedEvent());
  // 잔액은 이미 복구됐다. 여기서 확정하면 복구와 온체인 차감이 동시에 성립한다
  // (ADR-0006 §결과 3).
  expect(m.betUpdate).not.toHaveBeenCalled();
```

**문제** 주석의 전제 *"잔액은 이미 복구됐다"* 가 **ADR-0009 이후 거짓이다.** `releaseReservation`(`ledger.ts:482-527`)은 `hardReserved`·`softReserved`만 줄이고 `hardBalance`·`softBalance`를 **건드리지 않는다** — 구현 주석이 직접 못 박았다: *"나간 적 없는 돈을 돌려줄 수는 없다. 그래서 이 자리에 '환불'이라는 말이 없다."* 복구가 없으므로 "복구와 차감이 이중 성립"할 일도 없고, 건너뛰면 `consumeReservation`(`bet.ts:180`, *"🔴 여기가 잔액이 실제로 줄어드는 유일한 지점"*)이 실행되지 않아 **온체인에서는 토큰이 나갔는데 DB `hardBalance`는 그대로**다.

**이 테스트를 믿으면 놓치는 것** 차감 누락. 통합 레벨에도 없다 — `bet-confirm-reject.integration-spec.ts` 36건 어디에도 "REJECTED 행에 BetPlaced" 시나리오가 없다.

**수정 방향** 주석의 ADR-0006 근거를 삭제하고, 단언을 뒤집는 게 아니라 **분기를 하나 더 만든다**: (a) 상태는 REJECTED로 유지하되 `consumeReservation`은 호출되어 `hardBalance`가 줄어야 한다는 단언, 또는 (b) 이 조합을 **대사 경고 + 수동 개입 대상**으로 정의하고 `expect(m.warn).toHaveBeenCalled()` 옆에 "차감이 누락된 채 남는다"를 명시적으로 적은 테스트. 어느 쪽이든 정책 결정이 먼저다.

**확인 수준** 코드로 확정. 도달 경로(BetRejected가 BetPlaced보다 먼저 처리되는 실제 조건)는 미확인.

---

### 🔴 TST-02 · `consumeReservation('BET')` 이 `users.softReserved` 를 정산하지 않는데 이를 검출하는 테스트가 없다 — **신규**

**위치** `be/src/balance/ledger.ts:435-453` / 미커버 확인 `be/test/balance-ledger.integration-spec.ts:306,314,491-492`

**문제** `consume` 과 `release` 가 **비대칭**이다.

```ts
// consumeReservation — hard 두 칸만 줄인다
SET "hardBalance"  = u."hardBalance"  - b."reservedHard",
    "hardReserved" = u."hardReserved" - b."reservedHard"
...
await tx.bet.update({ where: { id }, data: { reservedSoft: 0n, reservedHard: 0n } });
//                                                 ^^^^^^^^^^^^ 행은 0으로 만드는데

// releaseReservation — soft 도 줄인다
SET "hardReserved" = u."hardReserved" - b."reservedHard",
    "softReserved" = u."softReserved" - b."reservedSoft"   // ← consume 에는 이 줄이 없다
```

`reservedSoft > 0` 인 베팅에 `consume` 이 불리면 `bets.reservedSoft` 는 0이 되는데 `users.softReserved` 는 그대로 남는다 → 불변식 I4(`softReserved = Σ reservedSoft`)가 **영구히** 깨지고 사용자 가용 베팅액이 그만큼 영원히 준다. 조용하다.

**이 테스트를 믿으면 놓치는 것** 방어는 *"릴레이어가 `reservedSoft = 0` 인 베팅만 집는다"* 는 **호출 규약뿐**이고, 실제 호출부 `bet.ts:180` 에는 가드가 없다. ADR-0009 §결과가 인정한 *"사용자가 컨트랙트를 직접 호출하면 DB 예약을 우회한다"* 경로가 정확히 이 조합을 만든다.

**수정 방향** `balance-ledger.integration-spec.ts` 에 시나리오 1건 추가: Soft 예약이 걸린 베팅(`reservedSoft > 0`)을 만들고 `consumeReservation(tx,'BET',id)` 호출 → 끝에서 기존 `expectInvariants()` 를 부르면 I4에서 **바로 걸린다** (헬퍼는 이미 있다, `:236-237`). 이 한 건이 지금 없다.

**확인 수준** SQL·호출부 직접 읽고 확정. 실행 미검증(테스트 실행 금지).

---

### 🔴 TST-03 · `listMyEntries` 가 마감 지난 응모를 `OPEN` 으로 내보내는 것을 고정 — **여전히 유효, 원인 특정됨**

**위치** 단언 `be/test/my-page-history.e2e-spec.ts:429` / 픽스처 `:248,274` / 구현 `be/src/modules/raffle-events/raffle-entries.service.ts:121-122`

**근거**
```ts
const at = (minutes: number) => new Date(Date.UTC(2026, 8, 8, 1, minutes));  // :248
closesAt: at(59),                                                            // :274 → 2026-09-08T01:59Z
...
expect(openRow?.raffleStatus).toBe('OPEN');                                  // :429
```
오늘이 2026-09-10이므로 `closesAt` 은 **이미 이틀 전 과거**다.

**문제** 같은 저장소 안에 판정이 **둘**이다.
- `raffle-events.service.ts:407` — `if (stored === OPEN && closesAt <= now) return CLOSED;` (목록·상세 API)
- `raffle-entries.service.ts:121` — `raffleStatus: row.raffleEvent.status` (**파생 없이 원본 컬럼 그대로**)

그리고 `raffleEvent.status` 에 `CLOSED` 를 쓰는 코드는 **저장소에 없다**(`raffle-draw.service.ts:180`·`raffle-events.service.ts:288` 둘 다 `DRAWN`만 쓴다). `raffle-draw.service.ts:254-255` 가 *"마감 잡을 두지 않아 `CLOSED` 는 저장되지 않는 파생값"* 이라고 스스로 적었다. 즉 `listMyEntries` 는 **영원히 CLOSED 를 내보내지 못한다.**

**이 테스트를 믿으면 놓치는 것** 같은 이벤트가 응모 목록에서는 `OPEN`, 이벤트 목록에서는 `CLOSED` 로 보인다. FE가 `raffleStatus === 'OPEN'` 으로 응모 버튼을 그리면 마감된 이벤트에 응모를 유도한다(서버는 `raffle-entries.service.ts:277-278` 의 `closesAt` 게이트로 409를 던지므로 데이터 사고는 아니고 UX 사고다).

**수정 방향** 두 가지를 함께 한다. (1) `raffle-entries.service.ts:121` 이 `raffle-events.service.ts:407` 의 `deriveStatus` 를 **공유**하도록 export 해 쓴다. (2) 테스트 픽스처를 절대 시각에서 **`now` 상대**로 바꾸고(`new Date(Date.now() + 60_000)`), 단언을 두 건으로 쪼갠다 — *"마감 전이면 OPEN"* / *"마감이 지났으면 CLOSED"*. 지금 픽스처는 시간이 지나면서 의미가 뒤집혔는데 아무도 몰랐다.

**확인 수준** 코드·픽스처·오늘 날짜로 확정.

---

### 🔴 TST-04 · `mapEthersError` 의 "모르면 REVERTED" 를 정답으로 명시 고정 (TS-01) — **여전히 유효**

**위치** `be/src/clients/chain/adapters/rpc-admin-tx.adapter.spec.ts:66-70` / 구현 `rpc-admin-tx.adapter.ts:102-104`

**근거**
```ts
it('모르는 코드는 REVERTED 로 떨어뜨린다', () => {
  expect(mapEthersError({ code: 'SOMETHING_NEW' }).failure).toBe('REVERTED');
  expect(mapEthersError(new Error('그냥 에러')).failure).toBe('REVERTED');
  expect(mapEthersError(undefined).failure).toBe('REVERTED');   // ← 이 줄
});
```
구현은 `switch(code) { ... default: return new AdminTxError('REVERTED', detail); }`.

**문제** `REVERTED` 는 *"체인이 이 트랜잭션을 거부했다"* 는 **종국적** 판정이고 호출자는 이를 근거로 되돌린다(`withdrawals.service.spec.ts:478` → `WITHDRAW_CHAIN_REJECTED` 409). 그런데 `code` 가 없는 모든 예외 — 소켓 끊김, DNS 실패, ethers 버전이 바뀌며 이름이 달라진 네트워크 오류, 심지어 `undefined` — 가 전부 여기로 떨어진다. **노드 다운을 "체인이 거부했다"로 읽는다.** `CHAIN_UNREACHABLE` 분기가 `NETWORK_ERROR`·`SERVER_ERROR`·`TIMEOUT` **문자열 3개에만** 걸려 있는 것이 위험의 크기다.

**이 테스트를 믿으면 놓치는 것** 테스트가 오분류를 *"의도된 안전한 기본값"* 으로 서술해서(주석: *"새 ethers 버전이 코드를 추가해도 호출자가 다루는 목록은 그대로여야 한다"*) 아무도 다시 보지 않는다. 정작 위험한 방향은 반대다 — 목록을 좁게 유지하는 것이 아니라, **모르는 것을 종국 판정으로 바꾸는 것**이 문제다.

**수정 방향** `AdminTxFailure` 에 `UNKNOWN` 을 추가하고 `default` 를 그쪽으로 보낸다. 호출자는 `UNKNOWN` 을 **되돌리지 않고 재시도 대상으로** 다룬다. 테스트는 `expect(mapEthersError(undefined).failure).toBe('UNKNOWN')` 으로 뒤집고, 별도로 *"`UNKNOWN` 은 인출을 되돌리지 않는다"* 를 `withdrawals.service.spec.ts` 에 추가한다.

**확인 수준** 구현·테스트 직접 확인. 실제 노드 다운 시 ethers가 어떤 `code`를 주는지는 **실측 못함**(TST-07 참조 — 그걸 볼 수 있는 유일한 테스트가 CI에서 안 돈다).

---

### 🔴 TST-05 · "임의 지갑 간 전송에 경고하지 않는다" 가 ADR-0009 의 탐지 수단과 정면 충돌 (HND-10) — **여전히 유효**

**위치** `be/src/indexer/handlers/transfer.spec.ts:357` / 구현 `be/src/indexer/handlers/transfer.ts:41-61`

**근거**
```ts
it('경고를 남기지 않는다 — 이상 상황이 아니다', async () => {
  const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  await handleTransfer(m.tx, marketTransfer());
  expect(warn).not.toHaveBeenCalled();
});
```

**문제** 구현에 **마켓 주소 검사가 없다.** `from === ZERO` → 민팅, `to === ZERO` → return, 나머지는 전부 무언 통과다(`transfer.ts:61` 주석: *"마켓 ↔ 사용자 간 정상 전송 트래픽은 … 통과"*). 테스트의 `describe` 이름도 `'마켓 전송 (from · to 둘 다 non-zero)'` 로, **"둘 다 non-zero"를 곧 "마켓"으로 정의**한다. 사용자 A→B 임의 전송이 정확히 같은 모양이다.

ADR-0009 §결과가 이 위험의 대응책을 명시했다: *"사용자가 컨트랙트를 직접 호출하면 DB 예약을 우회한다. **인덱서 대사 경고로 탐지할 뿐** 차단하지 못한다."* 그 대사 경고가 없고, 없는 것이 테스트로 잠겨 있다.

**수정 방향** 마켓 주소를 설정에서 받아 `from`/`to` 중 하나가 마켓일 때만 무언 통과시키고, **둘 다 마켓이 아니면 `logger.warn`** 한다. 테스트를 두 건으로 쪼갠다 — `'마켓이 한쪽이면 경고하지 않는다'`(현행 유지) / `'양쪽 다 사용자면 경고한다 — DB 예약을 우회한 전송이다'`(신규).

**확인 수준** 구현·ADR 대조로 확정.

---

### 🔴 TST-06 · 실제 어댑터를 검증하는 유일한 3개 스펙이 CI에서 **전부 조용히 건너뛴다** — 신규

**위치** `be/test/rpc-chain.integration-spec.ts:177,591` · `rpc-claim.integration-spec.ts:143` · `rpc-withdrawal.integration-spec.ts:105` / `infra/jenkins/Jenkinsfile.be.ci` / `be/.env.test`

**근거**
```ts
const READY = RPC_URL !== '' && MARKET_ADDRESS !== '' && TOKEN_ADDRESS !== ''
           && ADMIN_KEY !== '' && RELAYER_KEY !== '';
const maybe = READY ? describe : describe.skip;
```
값은 전부 `process.env.CHAIN_E2E_*` 에서 온다. **`.env.test` 에 `CHAIN_E2E_*` 가 하나도 없고**(`CHAIN_ADAPTER=mock`), Jenkinsfile 이 주입하는 것은 `POSTGRES_*`·`DATABASE_URL`·`SHADOW_DATABASE_URL` 뿐이며 **체인 컨테이너를 띄우지 않는다**(postgres:16-alpine 하나).

**이 테스트를 믿으면 놓치는 것** 이 3파일(29건)이 `mapEthersError` 실분류, `isNonceUsed`, 실제 revert 동작을 보는 **유일한** 자리다. `rpc-claim.integration-spec.ts:33` 이 그 목적을 직접 적었다: *"되돌림이 `RelayerTxError('REVERTED')` 로 **분류되는가** — `mapEthersError` 는…"*. CI는 이걸 초록으로 통과시키면서 실제로는 한 줄도 실행하지 않는다. TST-04의 오분류가 영영 드러나지 않는 이유다.

**수정 방향** 둘 중 하나. (a) Jenkinsfile `Start Test Database` 옆에 Hardhat 노드 컨테이너를 띄우고 `pnpm chain:deploy:local` 후 `CHAIN_E2E_*` 를 주입한다. (b) 최소한 **스킵을 소리나게** 만든다 — `READY` 가 거짓이면 `it('CHAIN_E2E 미설정으로 실어댑터 검증을 건너뛴다', () => { throw ... })` 대신, CI에서만 실패하도록 `if (process.env.CI && !READY) throw new Error(...)` 를 파일 상단에 둔다. 지금은 스킵이 **성공과 구분되지 않는다.**

**확인 수준** Jenkinsfile·`.env.test`·READY 조건 전부 직접 읽고 확정.

---

### 🟠 TST-07 · `SUBMITTED` 가 종착임을 고정 (RLY-01/RLY-16) — **여전히 유효, 단 `-423` 이 이를 설계로 승격 중**

**위치** `be/src/relayer/relayer.service.spec.ts:222-233`

```ts
it('영수증 status가 1(정상 채굴)인 경우 배치를 실패 처리하지 않고 유지한다', ...
  expect(count).toBe(0);
  expect(mockTxBatchUpdate).not.toHaveBeenCalled();
```

**문제** 성공 영수증에 아무 상태 전이가 없다. 미커밋 `-423` 변경분이 `TX_BATCH_STATUSES` 에서 `MINED`·`CONFIRMED` 를 **제거**하고 *"`SUBMITTED` 가 성공 경로의 종착"* 이라고 문서화하므로, 이건 이제 의도된 설계다. 남는 실질 위험은 두 가지이고 **둘 다 잠기지 않았다**:
1. `recoverStaleSubmittedBatches` 가 성공한 배치를 **매 틱마다 다시 집어 영수증을 재조회**한다(상태가 안 바뀌므로 `staleThreshold` 조건에 영원히 걸린다). 배치가 쌓일수록 매 틱 RPC 호출이 선형으로 는다.
2. `relayer.integration-spec.ts` 10건에 **성공 영수증 경로 자체가 없다**(:525는 `null` 영수증만).

**수정 방향** 단언을 뒤집기보다 **테스트를 하나 추가**한다: *"성공 영수증을 받은 배치는 다음 틱의 복구 대상에서 빠진다"* — 같은 배치로 `recoverStaleSubmittedBatches` 를 두 번 부르고 두 번째 `getTransactionReceipt` 호출 수가 늘지 않음을 단언. 지금 구현은 이 테스트에서 **실패한다**(=버그가 드러난다).

**확인 수준** spec·구현 읽고 확정. 실제 틱당 비용은 미측정.

---

### 🟠 TST-08 · `replay.integration-spec.ts` 는 여섯 항목 전부 `it.todo`, 실테스트 0건 (IDX-01)

**위치** `be/test/replay.integration-spec.ts:19-26` (파일 전체 26줄)

**문제** *"커서를 건드리지 않는다"*, *"원장이 블록 역순으로 쌓여 있어도 블록 순서대로 재생한다"* 가 없다. 후자가 없으면 `orderBy` 를 **지워도 통과한다** — 폴러가 만든 원장은 항상 정렬돼 있어서 정상 경로로는 정렬 버그가 드러나지 않는다(파일 자신이 `:13-14` 에서 이 트릭을 적어 두고 안 썼다).

**보강 우선순위 1위 — 그리고 "쓸 수 없다"는 변명은 이미 반증됐다.** 같은 저장소의 `indexer.integration-spec.ts:278-292` 가 정확히 같은 종류의 `it.todo`("실패시킬 방법이 없다")를 **되살려 실테스트로 만들었다**:
```ts
HANDLERS['BoomEvent'] = () => Promise.reject(new Error('boom'));
try { ... await expect(advanceAndTick()).rejects.toThrow('boom'); }
finally { delete HANDLERS['BoomEvent']; }
```
`HANDLERS` 레지스트리 변경 + 원장 직접 INSERT 두 기법이면 여섯 항목 중 최소 넷은 지금 쓸 수 있다.

**확인 수준** 파일 전문 확인.

---

### 🟠 TST-09 · 잔액 불변식 검사가 파일 하나 안에만 산다

**위치** `be/test/balance-ledger.integration-spec.ts:206-252` (`expectInvariants`)

**문제** I1~I9 전수 검사 헬퍼가 있고 품질이 좋은데(네 칸 + 건별 합계 대조), **이 파일 밖에서 아무도 부르지 않는다.** 잔액을 만지는 다른 12개 테스트 파일은 이 안전망 밖이다. 그리고 런타임·DB 어디에도 대응물이 없다 — 마이그레이션에 CHECK 제약 0건, 프로덕션 코드에 검사 없음. `schema.prisma:98,100` 의 `0 ≤ softReserved ≤ softBalance` 는 **주석일 뿐**이다(DB-01과 직결).

**수정 방향** `expectInvariants` 를 `be/test/fixtures/` 로 옮겨 export 하고, 잔액을 움직이는 통합 스펙(`bet-confirm-reject`, `withdrawal`, `charge-soft-grant`, `charge-mint`, `mint-confirm`, `relayer`)의 `afterEach` 에 붙인다. 이 한 수가 TST-02를 포함한 다수의 조용한 위반을 자동으로 잡는다.

**확인 수준** 헬퍼 내용·호출처 검색으로 확정.

---

### 🟠 TST-10 · 동시성 테스트는 **있다**(전수 검색 완료) — 그러나 순차 실행으로도 전부 통과한다

`Promise.all` 로 실제 동시 요청을 던지는 테스트 **10곳**을 찾았다. 과제 전제("있는지 전수 검색하라")에 대한 답은 **있다**이다.

| 위치 | 무엇을 경합시키는가 | 순차로도 통과? |
|---|---|---|
| `bet-placement.e2e-spec.ts:900` | 잔액 10000에 8000 베팅 2건 (다른 경기) | ✅ 통과 |
| `charge-soft-grant.e2e-spec.ts:227` | 충전 2건 중복 지급 | ✅ |
| `charge-soft-grant.e2e-spec.ts:291` | Soft 총액 상한 경합 | ✅ |
| `balance-ledger.integration-spec.ts:425` | 예약 2건이 같은 Hard | ✅ |
| `balance-ledger.integration-spec.ts:446` | **베팅 + 인출 동시 예약** | ✅ |
| `indexer-invariants.integration-spec.ts:194,213,220` | 인덱서 틱 재진입 | ❌ (진짜 경합) |
| `app.e2e-spec.ts:343,358` | requestId 격리 | ❌ |

**문제** 잔액 계열 5건은 겹침 강제 장치(배리어·advisory lock·`pg_sleep`)도, 반복도, 승자 지정도 없다. 순차로 돌려도 `filter(Boolean).length === 1` 이 그대로 만족되므로 실제로 검증하는 것은 **"잔액 초과 예약이 거부된다"** 뿐이다. 격리 수준은 명시 설정 없음(= READ COMMITTED), `SELECT … FOR UPDATE` 는 `reserveForBet`(`ledger.ts:362`) 한 곳뿐이고, `ledger.ts:336-339` 자신이 *"READ COMMITTED 에서도 EvalPlanQual 이 대개 옳게 동작"* 한다고 적었다 — 즉 이 테스트들은 **`FOR UPDATE` 를 지워도 통과할 개연성이 크다.** 검출하는 것은 `WHERE` 조건 제거뿐이다.

**여전히 없는 조합**: 같은 논스 인출 2건, REJECTED 행 하나에 재참여 2건(동시 재활용), 복구 잡 ↔ 인덱서 경합. 동시 추첨은 **단위 목 레벨로만** 있다(`raffle-draw.service.spec.ts:315`, `updateMany count === 0` 주입) — 실 DB 경합은 없다.

**수정 방향** 잔액 경합 5건에 반복(`for (let i=0;i<20;i++)`)을 두르고 승자·패자를 **명시적으로** 단언한다. `FOR UPDATE` 제거를 검출하려면 advisory lock 이나 트랜잭션 사이 배리어로 겹침을 강제해야 한다.

**확인 수준** 10곳 전부 코드 확인. "순차로도 통과"는 코드 추론이며 **실행 미검증**.

---

### 🟠 TST-11 · 목 체인 어댑터는 **절대 실패하지 않는다**

**위치** `be/src/clients/chain/adapters/mock-chain.adapter.ts`

`throw`·`reject`·`Error` 가 **0건**이다(grep 결과 공백). `.env.test` 가 `CHAIN_ADAPTER=mock` 이므로 모든 통합·e2e 가 이 어댑터로 돈다. 따라서 인덱서의 `getLogs` 실패 경로는 CI에서 한 번도 실행되지 않는다.

**단 공정하게 적는다**: 재조직(reorg)은 **잘 덮여 있다** — 목 어댑터가 아니라 `FinalityPort` 층에서 모사한다(`mint-confirm.integration-spec.ts:513-551`, `finality.decision.spec.ts` 7건, `mint-finality.service.spec.ts:174`). 공백은 **RPC 전송 실패**에 한정된다.

**수정 방향** `mock-admin-tx.adapter` 의 `failNext()` 패턴(`:70-80`)을 `mock-chain.adapter` 에도 넣어 `getLogs` 를 1회 실패시키고, 인덱서가 커서를 전진시키지 않은 채 다음 틱에 복구하는지 단언한다.

---

### 🟠 TST-12 · 스케줄러 `NODE_ENV=test` 게이트 5개 중 **3개가 미잠금**

| 스케줄러 | 게이트 | 테스트 |
|---|---|---|
| `indexer.scheduler.ts:38` | ✅ | ✅ `indexer.scheduler.spec.ts:95` |
| `relayer.scheduler.ts:32` | ✅ | ✅ `relayer.scheduler.spec.ts:46` |
| `mint-finality.scheduler.ts:46` | ✅ | ❌ **spec 파일 없음** |
| `charge-mint.scheduler.ts:59` | ✅ | ❌ **spec 파일 없음** |
| `withdrawal-recovery.scheduler.ts:56` | ✅ | ❌ **spec 파일 없음** |

게이트가 빠지면 e2e 중 백그라운드 잡이 돌아 **다른 스펙이 산발적으로 깨진다** — 원인 추적이 가장 어려운 종류의 실패다. 기존 두 spec을 복제하면 되는 저비용 작업이다.

---

### 🟠 TST-13 · `-424` 가 만든 격리 장치 자체가 잠기지 않았다

**위치** `be/src/app.module.ts:51` · `be/src/indexer/replay/replay.module.ts:23`

```ts
ignoreEnvFile: process.env.NODE_ENV === 'test',
```

**격리는 실제로 고쳐졌다** — 지시받은 "테스트 격리" 항목을 현재 코드로 재판정한 결과, `be/.env` 유출 경로는 막혀 있고 `.env.test` 가 유일한 파일 출처다. 다만 `-424` 는 **회귀 테스트를 남기지 않았다**(커밋 stat에 신규 spec 없음, 기존 스펙을 `testConfigModule` 로 바꾼 것이 전부). 누가 이 한 줄을 지우면 `-368` 때의 *"인덱서 통합 14건 중 12건이 코드는 멀쩡한데 깨지는"* 사고가 그대로 재발하고, 아무 테스트도 잡지 못한다.

**수정 방향** `env.schema.spec.ts` 옆에 단위 테스트 1건: `NODE_ENV=test` 일 때 `ignoreEnvFile` 이 참인지. 또는 통합 스펙 하나에서 `.env` 에만 있을 법한 키가 `ConfigService` 에 없음을 단언.

**부수 발견 🔵** `bet-confirm-reject.integration-spec.ts:219-221` 주석 *"`.env.test` 가 `CHAIN_CONFIRMATIONS` 를 정하지 않아 기본값 5 다"* 는 `-424` 가 그 키를 명시하면서 **낡았다.**

---

### 🟡 TST-14 · 지목된 커버리지 공백 — 재확인 결과

| 항목 | 판정 |
|---|---|
| `bets.service.spec.ts` 가 `getPayoutQuote` 만 | ✅ **사실**. 13건 전부 `describe('BetsService.getPayoutQuote')` 하위. 재활용·예약·서명·동시성 0건 |
| `raffle-entries.service.spec.ts` 에 `listMyEntries` 0건 | ✅ **사실**. 12건 전부 `createEntry`. TST-03의 버그가 여기서 안 잡힌 이유 |
| `args.spec.ts` 가 9종 중 5종만 | ✅ **사실**. 커버: `parseEventCreated`·`parseBetPlaced`·`parseBetRejected`·`parseEventSettled`·`parseEventCancelled`. **미커버: `parseTransfer`·`parseClaimed`·`parseRefunded`·`parseWithdrawn`**. `parseWithdrawn` 논스 정규화 단정 없음 확인 |
| `be/src/common/auth/` 에 spec 없음 | ⚠️ **낡음**. `self-only.guard.spec.ts`(10건)가 9월 9일 추가됐다. `AdminGuard` **단위** 테스트는 여전히 없지만, **e2e 5곳에서 403이 잠겨 있다**(`admin-create-event:200`, `admin-settle-cancel:255`, `admin-raffle-event-create:186`, `admin-betting-events-list:235`, `raffle-draw:232`). 실제 공백은 **`admin.guard.ts:31-33` 의 `@Public()` 분기 하나** — `request.user` 가 `undefined` 일 때 통과시키지 않는다는 성질이 어디에도 없다 |
| 경계값 (int64 / 마감 / `deadline` 상한) | ⚠️ **대체로 잘 덮였다**. int64 초과 → `bet-placement:545,558`, `point-charge:580`, `admin-settle-cancel:484`, `point-transactions.service.spec:491,505`. `deadline` 상한 → `bet-placement:467`. uint256 최대 논스 → `args.spec:209`. **공백은 ledger 함수 직접 호출의 0·음수·오버플로** — 방어가 전부 DTO 계층에 있고 `reserveForBet(tx,u,id,0n)`/음수를 넣는 테스트가 없다. 음수를 넣으면 `LEAST(음수, …)` 로 `hardReserved` 가 **감소**할 수 있다 |
| 잔액 4칸 개별 단언 vs 파생값 | ⚠️ **혼재**. 네 칸 전부 단언: `balance-ledger`, `mint-confirm:678-745`, `relayer.integration:775-778`, `users.service.spec:194-200` **넷뿐**. **파생값만**: `charge-mint.integration:358`, `claim.e2e:395`, `rpc-chain`, `my-profile`. 가장 약한 축은 `point-charge`·`charge-soft-grant` 가 `*Reserved` 두 칸을 **전혀** 안 보는 것 |

---

## B. 잘 잠겨 있는 것 — 다른 테스트를 고칠 때 본보기

1. **`indexer.integration-spec.ts:258-292`** — `it.todo`("실패시킬 방법이 없다")를 되살려 실테스트로 만든 사례. `HANDLERS` 레지스트리를 `try/finally` 로 오염 없이 조작하고, 롤백이 **왜** 중요한지("커서만 전진하고 원장이 비면 그 구간은 영영 유실된다")를 주석에 남겼다. **TST-08의 직접적 처방전이다.**

2. **`bet-confirm-reject.integration-spec.ts:299-318`** — 파생값과 개별 칸을 **둘 다** 단언하고 그 관계를 설명한다: *"위 '잔액이 그대로다' 는 가용액을 본다 … 여기서는 그것을 만드는 두 칸을 직접 본다."* 나는 처음에 `:340`("돌아온다")과 `:363`("잔액은 움직이지 않는다")이 모순이라고 의심했으나, 재검증 결과 전자는 `availableForBet`(700→1000), 후자는 `hardBalance`(1000 불변)로 **둘 다 정확**하다. 파생값만 보는 파일들이 따라야 할 형태다.

3. **`balance-ledger.integration-spec.ts:206-252` `expectInvariants()`** — I1~I9를 네 칸 + 건별 합계로 전수 검사하고, 빠진 I6·I7을 `:204` 에서 **명시적으로 밝힌다**. 헬퍼 자체는 모범이고 문제는 전파 범위뿐이다(TST-09).

4. **`bet-confirm-reject.integration-spec.ts:269-277`** — *"정확한 값을 본다 — `not.toBeNull()` 만 보면 좌표가 뒤섞여도 통과한다"* 며 `chainId`·`txHash`·`logIndex` 를 개별 단언.

5. **`user-scoped-paths.e2e-spec.ts:202-204`** — 가드와 파이프의 **실행 순서**를 단언으로 잠갔다: *"형식이 틀린 ID 는 403 이 아니라 400 이다 … 뒤집히면 여기서 403 이 나온다."*

6. **`bet-placement.e2e-spec.ts:889-891`** — 동시성 테스트에서 *"서로 다른 경기여야 한다. 같은 경기면 1인 1이벤트 UNIQUE 가 먼저 걸려 차감 경합을 보지 못한다"* 며 **테스트가 의도한 것을 실제로 보고 있는지**를 설계했다.

7. **`point-charge.e2e-spec.ts:589-603`** — *"403 이면 '그 번호의 결제가 존재한다' 가 새어 나간다"* — 정보 누출을 404로 잠갔다.

---

## C. 다른 영역에 넘길 의심점

| # | 내용 | 넘길 곳 |
|---|---|---|
| C-1 | **`consumeReservation('BET')` 의 `softReserved` 미정산**(TST-02) — 테스트 공백이 아니라 **구현 결함**이다. 잔액/원장 영역이 판정해야 한다 | 잔액·원장 |
| C-2 | **`listMyEntries` 와 이벤트 목록 API 의 `raffleStatus` 불일치**(TST-03) — `deriveStatus` 공유 여부는 응모 도메인 결정 | 래플 |
| C-3 | **`mapEthersError` 에 `UNKNOWN` 실패 유형 신설**(TST-04) — 호출자 4곳(충전·인출·수령·정산)의 되돌림 정책이 함께 바뀐다 | 체인 어댑터 + 각 도메인 |
| C-4 | **`recoverStaleSubmittedBatches` 가 성공 배치를 영구 재조회**(TST-07) — `-423` 이 `SUBMITTED` 종착을 확정하면서 생긴 부작용. `-423` 범위에서 같이 볼 문제 | 릴레이어 / `-423` |
| C-5 | **`transfer.ts` 에 마켓 주소 검사 부재**(TST-05) — ADR-0009 가 약속한 대사 경고가 미구현 | 인덱서 |
| C-6 | **잔액 4칸에 DB CHECK 제약 0건**(DB-01) — `schema.prisma:98,100` 주석이 제약인 척한다 | DB 스키마 |
| C-7 | **격리 수준 미설정 + `FOR UPDATE` 한 곳**(TST-10) — READ COMMITTED 에서 예약 경합이 정말 안전한지는 부하 실측이 필요 | 잔액·원장 |
| C-8 | **`docs/SETUP.md` §8 표가 사실과 다르다** — *"`be` 통합·e2e (`test:e2e`) ❌ **없습니다**"* 라고 적혀 있으나 `Jenkinsfile.be.ci` 는 Postgres 16 컨테이너를 띄우고 `pnpm --filter be test:e2e` 를 **실행한다**(`b380fa5`, `-266` 이후 계속). `-405`(`f938968`)가 `run-ci.sh` 만 보고 "정정"하면서 Jenkinsfile 을 읽지 않아 생긴 오류다. CLAUDE.md §3에 따라 **코드·설정이 정본**이고 문서를 고쳐야 한다 | 문서 / 인프라 |

---

## D. 부록 — 테스트 파일 전수표

**설정**: 단위는 `be/package.json` 의 `jest` 블록(`rootDir: src`, `testRegex: .*\.spec\.ts$`). 통합·e2e 는 `be/test/jest-e2e.json`(`testRegex: .(e2e|integration)-spec.ts$`, **`maxWorkers: 1`**, `setupFiles: setup-env.ts`). 별도 `jest.config*` 파일은 **없다**.

### D-1. `be/test/**` (37파일, ~580건) — 전원 `CHAIN_ADAPTER=mock`

| 파일 | 실DB/목 | it | todo/skip |
|---|---|---|---|
| `bet-placement.e2e-spec.ts` | 실DB | 44 | 0 |
| `claim.e2e-spec.ts` | 실DB | 43 | 0 |
| `bet-confirm-reject.integration-spec.ts` | 실DB | 36 | 0 |
| `mint-confirm.integration-spec.ts` | 실DB | 33 | 0 |
| `withdrawal.e2e-spec.ts` | 실DB | 26 | 0 |
| `point-charge.e2e-spec.ts` | 실DB | 23 | 0 |
| `fixtures/chain-events.integration-spec.ts` | 목(픽스처 자체 검증) | 23 | 0 |
| `admin-settle-cancel.e2e-spec.ts` | 실DB | 20 | 0 |
| `app.e2e-spec.ts` | 목 | 19 | 0 |
| `my-point-transactions.e2e-spec.ts` | 실DB | 19 | 0 |
| `admin-betting-events-list.e2e-spec.ts` | 실DB | 17 | 0 |
| `raffle-entry.e2e-spec.ts` | 실DB | 16 | 0 |
| `charge-mint.integration-spec.ts` | 실DB | 15 | 0 |
| `event-created.integration-spec.ts` | 실DB | 15 | 0 |
| `raffle-event-list.e2e-spec.ts` | 실DB | 15 | 0 |
| **`rpc-chain.integration-spec.ts`** | **실DB+실체인** | 15 | **3 (CI 전량 스킵)** |
| `auth-guard.e2e-spec.ts` | 실DB | 14 | 0 |
| `charge-soft-grant.e2e-spec.ts` | 실DB | 14 | 0 |
| `indexer.integration-spec.ts` | 실DB | 14 | 1(주석 내 언급) |
| `admin-create-event.e2e-spec.ts` | 실DB | 13 | 0 |
| `balance-ledger.integration-spec.ts` | 실DB | 12 | 0 |
| `betting-event-detail.e2e-spec.ts` | 실DB | 12 | 0 |
| `my-page-history.e2e-spec.ts` | 실DB | 12 | 0 |
| `admin-raffle-event-create.e2e-spec.ts` | 실DB | 11 | 0 |
| `user-scoped-paths.e2e-spec.ts` | 실DB | 11 | 0 |
| `payout-quote.e2e-spec.ts` | 실DB | 10 | 0 |
| `relayer.integration-spec.ts` | 실DB | 10 | 0 |
| `betting-events-list.e2e-spec.ts` | 실DB | 9 | 0 |
| `my-profile.e2e-spec.ts` | 실DB | 9 | 0 |
| `raffle-result.e2e-spec.ts` | 실DB | 9 | 0 |
| `auth-login.e2e-spec.ts` | 실DB | 8 | 0 |
| `indexer-invariants.integration-spec.ts` | 실DB | 8 | 0 |
| `raffle-draw.e2e-spec.ts` | 실DB | 8 | 0 |
| **`rpc-withdrawal.integration-spec.ts`** | **실체인** | 8 | **2 (CI 전량 스킵)** |
| **`rpc-claim.integration-spec.ts`** | **실체인** | 6 | **2 (CI 전량 스킵)** |
| `settle.integration-spec.ts` | 실DB | 3 | 0 |
| **`replay.integration-spec.ts`** | — | **0** | **7 (`it.todo` 6)** |

### D-2. `be/src/**/*.spec.ts` (41파일, ~646건) — 전원 목 기반, `it.todo`/`skip` **0건**

상위: `betting-events.service.spec.ts` 79 · `claims.service.spec.ts` 40 · `auth.service.spec.ts` 35 · `args.spec.ts` 35 · `raffle-events.service.spec.ts` 33 · `bet.spec.ts` 31 · `wallet-challenge.spec.ts` 24 · `env.schema.spec.ts` 23 · `point-transactions.service.spec.ts` 23 · `withdrawals.service.spec.ts` 23 · `charge-mint.worker.spec.ts` 18 · `settle.spec.ts` 15 · `transfer.spec.ts` 15 · `rpc-admin-tx.adapter.spec.ts` 15 · `mock-admin-tx.adapter.spec.ts` 14 · `relayer.service.spec.ts` 14 · `users.service.spec.ts` 14 · `bets.service.spec.ts` 13 · `raffle-draw.service.spec.ts` 13 · `jwt-auth.guard.spec.ts` 12 · `raffle-entries.service.spec.ts` 12 · `rpc-chain.adapter.spec.ts` 11 · `claim.spec.ts` 10 · `password.spec.ts` 10 · `payout-quote.spec.ts` 10 · `self-only.guard.spec.ts` 10 · 나머지 2~9건.

**부재 spec**: `admin.guard.spec.ts` · `mint-finality.scheduler.spec.ts` · `charge-mint.scheduler.spec.ts` · `withdrawal-recovery.scheduler.spec.ts` · `replay.service.spec.ts`

### D-3. `it.todo` / `skip` 전수 목록

| 위치 | 종류 |
|---|---|
| `replay.integration-spec.ts:20-25` | `it.todo` ×6 |
| `rpc-chain.integration-spec.ts:177,591` | 조건부 `describe.skip` ×2 (`READY`/`READY_BATCH`) |
| `rpc-claim.integration-spec.ts:143` | 조건부 `describe.skip` |
| `rpc-withdrawal.integration-spec.ts:105` | 조건부 `describe.skip` |

`.only(`·`xit(`·`xdescribe` **0건**. `it.skip` 무조건 스킵 **0건**.

### D-4. CI가 실제로 돌리는 것 (확정)

`infra/jenkins/Jenkinsfile.be.ci` → `run-ci.sh be` + Verify 스테이지:
```
pnpm --filter @app/shared test      ✅
pnpm --filter be test               ✅  (단위 646건)
pnpm --filter be test:e2e           ✅  (통합·e2e — Postgres 16 컨테이너를 띄운다)
  └ rpc-* 3파일 29건                ❌  CHAIN_E2E_* 미주입으로 전량 스킵
prisma migrate deploy / migrate diff --exit-code  ✅
```
**`docs/SETUP.md` §8 의 "`be` 통합·e2e ❌ 없습니다" 는 틀렸다.**

---

## E. 부록 — 🔴/🟠 발견 × 그것을 잠글 테스트가 있는가

`API-01`/`FEBE-01` 은 `my-balance.response.dto.ts` 신설로 해결되어 제외했다.

| ID | 내용 | 잠그는 테스트 | 판정 |
|---|---|---|---|
| **HND-01** | REJECTED 행의 `BetPlaced` 를 건너뛰어 차감 누락 | `bet.spec.ts:275-285` 가 **반대로** 잠금. 통합 레벨 0건 | 🔴 **역방향 잠금** |
| **WD-01** | `point_transactions` `(userId,nonce)` UNIQUE 부재 → 논스 충돌로 인덱서 정지 | 동시 인출 2건 테스트 **없음**. `withdrawal.e2e-spec.ts` 26건에 `Promise.all` 0건 | 🔴 **미잠금** |
| **WD-02** | `mapEthersError` 오분류로 인출 오되돌림 | `withdrawals.service.spec.ts:478` 이 `REVERTED` 를 **직접 주입** — 정책만 잠그고 분류는 안 잠금 | 🔴 **부분(정책만)** |
| **WD-03** | `isNonceUsed` 에 `blockTag` 없음 | `rpc-withdrawal.integration-spec.ts` 가 유일한 실검증인데 **CI 전량 스킵**(TST-06) | 🔴 **실질 미잠금** |
| **PT-01** | 충전 민팅의 `REVERTED` 오분류 | `charge-mint.integration-spec.ts:414,445` 가 `adminTx.signFailure='REVERTED'` **직접 주입** | 🔴 **부분(정책만)** |
| **EVT-01** | 이벤트 생성의 `REVERTED` 오분류 | `betting-events.service.spec.ts:1402,1438` `adminTx.failNext('REVERTED')` **직접 주입** | 🔴 **부분(정책만)** |
| **RLY-01** | `SUBMITTED → CONFIRMED` 전이 부재 | `relayer.service.spec.ts:222` 가 **반대로** 잠금 | 🟠 **역방향 잠금**(`-423` 이 설계로 승격 중) |
| **RLY-16** | 배치 성공을 판정할 수단 없음 | `relayer.integration-spec.ts` 10건에 성공 영수증 경로 **없음** | 🟠 **미잠금** |
| **RLY-17** | `isNonceUsed` `blockTag` (릴레이어 측) | WD-03과 동일 — CI 스킵 | 🔴 **실질 미잠금** |
| **RLY-02** | `mapEthersError` (릴레이어 어댑터) | `rpc-relayer-tx.adapter.spec.ts` 5건 + `rpc-claim.integration` (CI 스킵) | 🟠 **부분** |
| **IDX-01** | replay 가 잔액을 재구축하지 못함 | `replay.integration-spec.ts` **전부 `it.todo`** | 🟠 **완전 미잠금** |
| **DB-01** | 잔액 4칸에 CHECK 제약 0건 | `expectInvariants()` 가 테스트 레벨에서만, **파일 하나 안에서만** 검사 | 🟠 **부분(1파일)** |
| **RAF-02** | 마감 지난 응모가 `OPEN` 으로 나감 | `my-page-history.e2e-spec.ts:429` 가 **반대로** 잠금 | 🔴 **역방향 잠금** |
| **HND-10** | 대사 경고 부재 | `transfer.spec.ts:357` 이 **반대로** 잠금 | 🔴 **역방향 잠금** |
| **TS-01** | `mapEthersError` 오분류 자체 | `rpc-admin-tx.adapter.spec.ts:68-70` 이 **반대로** 잠금 | 🔴 **역방향 잠금** |
| **TST-02**(신규) | `consume` 의 `softReserved` 미정산 | 시나리오 **없음**. `expectInvariants` 가 잡을 수 있으나 유도 케이스 부재 | 🔴 **미잠금** |

**요약**: 역방향 잠금 **5건**(HND-01·RAF-02·HND-10·TS-01 🔴, RLY-01 🟠) — 지시받은 5건이 **전부 여전히 유효**하다. 여기에 신규 🔴 2건(TST-02 구현 결함, TST-06 CI 스킵)을 더한다.

---

## 실행하지 못한 검증

1. **테스트를 한 건도 실행하지 않았다**(지시). 따라서 "이 테스트는 지금 통과한다/실패한다", "순차 실행으로도 통과한다"(TST-10), "`FOR UPDATE` 를 지워도 통과한다"는 **전부 코드 추론**이며 실측이 아니다.
2. **`pnpm lint`·`typecheck` 미실행** — 읽기 전용 감사이고 코드를 바꾸지 않았다.
3. **CI 실제 실행 로그를 보지 못했다.** `rpc-*` 3파일이 CI에서 스킵된다는 판정은 `.env.test`·Jenkinsfile·`READY` 조건의 **정적 대조**다. Jenkins 전역 환경변수나 크리덴셜로 `CHAIN_E2E_*` 가 주입될 가능성은 배제하지 못했다 — Jenkinsfile 본문에는 없다.
4. **DB 커넥션 풀 크기 미확인.** 풀이 1이면 TST-10의 동시성 테스트가 완전 직렬화되어 더 무의미해지는데, `DATABASE_URL` 에 `connection_limit` 이 없어 어댑터 기본값이며 실측하지 않았다.
5. **`consumeReservation` 의 `reservedSoft > 0` 도달 가능성**(TST-02)을 실제 시나리오로 재현하지 못했다. 코드상 가드가 없음은 확정했으나, 운영에서 정말 도달하는지는 릴레이어 필터의 완전성에 달려 있고 그것까지는 추적하지 않았다.
6. **`fe` 쪽이 `raffleStatus` 를 어떻게 쓰는지 확인하지 않았다**(TST-03의 영향 범위). FE는 이 감사 범위 밖이다.
7. 병렬로 돌린 파일 분류 에이전트 하나가 아직 회신 전이라, **부록 D의 수치는 내가 직접 센 값**이다(`grep -c "^\s*it(\|^\s*it\.each\|^\s*test("`). `it.each` 는 1건으로 세었으므로 **실제 실행 케이스 수는 이보다 많다**.
