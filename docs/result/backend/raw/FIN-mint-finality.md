# [S15P21A503-352] 최종 확정 계층 — 감사 원본

| 항목 | 내용 |
|---|---|
| **발견 ID** | `FIN-01~14` |
| **감사 대상** | `finality.port.ts · MintFinalityService` |
| **계획서** | [S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md) |

> 이 문서는 **정제되지 않은 영역별 원본 기록**이다. 종합·우선순위·수정 순서는 계획서에 있다.
> 기준 커밋과 확인 수준, 실행하지 못한 검증은 본문 안에 적혀 있다 — 인용 전에 반드시 확인하라.

---

# finality 계층 · 민팅 확정 분리 감사 (develop 6b17096)

구현 커밋: `8c705ee`(-358) → `4129625`(-355 병합).

## A. 발견 사항

### [FIN-01] 🔴 재조직으로 tx가 **다른 블록에 재포함**되면 그 충전은 영구히 확정되지 않는다
- 위치: `be/src/indexer/indexer.service.ts:183-198` · `mint-finality.service.ts:159-182` · `handlers/transfer.ts:99-103`
- 시나리오: ① B1(해시 0xaaa)에서 민팅 Transfer 관측 → `chain_events` 적재, 충전 줄에 좌표 연결(PAID 유지). ② 재조직으로 **같은 tx가 B1'(다른 해시)/B2에 재포함** — 토큰은 체인에 실재. ③ 인덱서가 다시 읽지만 `createMany({skipDuplicates:true})`가 `(chainId,txHash,logIndex)` 중복으로 **버림 — blockNumber·blockHash 갱신 안 됨**. ④ `transfer.ts:99-103` `alreadyLinked`도 즉시 return. ⑤ finality는 낡은 0xaaa 기준선으로 물어 **영구 REORGED**.
- 근거: `indexer.service.ts:183-197` `createMany skipDuplicates` + `return count > 0` (갱신 경로 없음); `mint-finality.service.ts:159-168` 기준선은 `chain_events`가 유일 출처.
- 영향: 그 충전 영원히 PAID — Hard 안 옴, 인출 불가, 대기 베팅 `reservedSoft` 안 풀림, **FIN-02 대기열 슬롯 영구 점유**. 문서(-358 §6-2 위험표)는 "재조직이 우리 블록보다 깊으면 UNKNOWN"만 적었고 **재포함 케이스는 위험표에 없다 — 새 구멍**.
- 수정 방향: ① `insertIfAbsent`를 upsert로(단 ADR-0002 불변 원장과 충돌 — 결정 필요), ② `rpc-finality.adapter.ts`에 `eth_getTransactionReceipt` 재조회로 "기록 높이 해시는 다르지만 tx는 다른 블록에 살아 있다"를 FINAL/PENDING 판정, ③ 최소한 REORGED 지속 줄 경보.
- 확인: 파일로 확인(경로 3곳). 실체인 재현 불가(로컬 hardhat 재조직 없음).

### [FIN-02] 🔴 REORGED·영구 UNKNOWN 줄이 20칸 FIFO 창을 **전역으로** 막아 모든 사용자의 확정이 멈춘다
- 위치: `mint-finality.service.ts:22, 85-110`
- 문제: 후보 조회가 `orderBy:{createdAt:'asc'}, take:20`이고 **사용자별이 아니라 전역**. REORGED 줄은 PAID에서 절대 못 벗어나(되돌림 없음) 매 틱 선두 재점유. 20개 쌓이면 **이후 정상 충전 확정 전면 정지**. 사용자에겐 영원히 "처리 중".
- 근거: `SCAN_BATCH_SIZE = 20`(`:22`), `orderBy/take`(`:100-101`), REORGED 분기 `return`(`:193-201`).
- **결과 문서가 이 결함을 알고 남겼다**: `docs/result/backend/S15P21A503-358-*.md:363` — "4-A 🔴 REORGED 줄이 대기열 선두를 막는다 … **359가 그 줄을 FAILED로 걷어 가야 창이 비워진다.** 359 미구현 동안 재조직 20건이 쌓이면 이후 확정이 멈춘다".
- **확정: 359는 develop에 없다.** `clawbackSoft`가 `ledger.ts:256`에 **호출자 없이** 들어와 있고, 충전 줄을 COMPLETED/FAILED로 걷어 가는 코드 없음(`status: COMPLETED` grep → `withdraw.ts:97`, 이 서비스 `:224` 둘뿐).
- 수정 방향: 연속 실패/경과 시간 기반 임시 제외 또는 REORGED 전용 상태. **스키마 결정 필요 — 359/363 소유자와 합의 후.**

### [FIN-03] 🟠 이미 COMPLETED 된 충전의 재조직 되돌림 **미구현** — 정책이 "되돌림 대상"으로 못 박은 상태가 방치
- 위치: `ledger.ts:52-62` · `mint-finality.service.ts:85-99`
- **감사 질문 답변: 구현 안 됐고 후속(359·363)에 넘어갔으며 그 후속도 develop에 없다.**
- 근거: `ledger.ts:59-61` "재조직 | hardBalance > balanceOf | 되돌림 대상 … 실제 대사 실행과 재조직 되돌림은 **358·363이 붙인다**" — **358은 끝났는데 안 붙였다**. `tick()`의 where는 `status: PAID`뿐(`:87`), `balanceOf` 읽어 대사하는 코드 **전무**(grep 전부 주석). 결과 문서 `:245`가 "COMPLETED 줄의 재조직 복원은 정책 §5-1 ⑤ → 359·363" 명시 이관.
- 영향: `CHAIN_CONFIRMATIONS` 넘는 재조직 뒤 `hardBalance > balanceOf` 영구. 그 Hard로 인출하면 revert, 온체인 전송도 실패. ADR-0002:63이 "감수하는 한계"로 수용했으나 **ADR-0009가 Hard를 인출의 유일 근거로 격상시켜 감수 비용이 커졌다**.
- 추가 미처방 케이스(결과 문서 `:441-446` 자인): 확정 Hard로 베팅 전송까지 나간 뒤 민팅 블록이 뒤집히면 `hard -= V`가 **음수 잔액**.
- 수정 방향: 문서 최소 1건 — `ledger.ts:61`의 "358·363이 붙인다"를 `363`만 남기고 정정. 구현은 363 소유.

### [FIN-04] 🟠 판정 입력이 `latest` + 확인 수 5뿐 — Polygon Amoy에서 유효하지 않다
- 위치: `rpc-finality.adapter.ts:62-65` · `env.schema.ts:39`
- 문제: `getBlockNumber()`(=latest) + `getBlock(n)` 둘뿐. **`finalized`·`safe` 태그 미사용, `eth_getTransactionReceipt` 재조회 없음.** 판정은 `depth >= CHAIN_CONFIRMATIONS`(기본 5) + 해시 일치(`finality.decision.ts:44-49`).
  - 로컬 hardhat: 정상(즉시 채굴·재조직 없음).
  - **Amoy(80002)**: 블록 2초, Heimdall 체크포인트 전까지 수십 블록 재조직이 정상 동작. `latest−5`≈10초는 최종성이 아니다 → **FIN-01·03이 평상시 발생**.
- 근거: `.env.example:114-122`가 Amoy 전환 시 `CHAIN_CONFIRMATIONS=5` 유지 안내. 결과 문서 `:365`는 "FinalityPort 인터페이스라 어댑터만 갈아 끼우면 된다"로 남김 — **포트 설계는 문제 없고**(`check(chainId,blockNumber,blockHash)`가 finalized 구현도 수용), 문제는 **현재 어댑터를 Amoy에 쓰면 안 된다는 사실이 어디에도 안 적힌 것**.
- 수정 방향: `getBlock('finalized')` 조건 추가, 또는 `.env.example` Amoy 절에 "CHAIN_CONFIRMATIONS ≥64 또는 finalized 어댑터" 명시. 체인 전환 티켓 선행 조건 등록.
- 확인: 파일로 확인 + Amoy 특성은 **추정**(Polygon PoS 확률적 최종성).

### [FIN-05] 🟡 `.env.example`·계획은 Polygon Amoy, **ADR-0003은 Sepolia** — 정본 분기
- `docs/adr/0003:30-40`(Sepolia 11155111) vs `.env.example:111-122`(Amoy 80002, 그런데 ADR-0003을 인용) vs `schema.prisma:207` 주석(아직 Sepolia) vs `contracts/scripts/deploy-amoy.ts`·`hardhat.config.ts`(Amoy).
- 영향: FIN-04의 판정 파라미터를 어느 체인 기준으로 잡을지가 정본에서 미결.
- 수정: 코드·설정(Amoy)을 믿고 ADR-0003 갱신 또는 ADR-0010 대체.

### [FIN-06] 🟡 `confirmToHard` 호출 계약 위반 — 문서는 "체인 로그가 말한 민팅액", 실제로는 원장 줄 `amount`
- `ledger.ts:207` JSDoc "체인 로그가 말한 민팅액. 원장 줄의 amount가 아니라 **실제 이동한 값**" vs `mint-finality.service.ts:229` `confirmToHard(tx, row.userId, row.id, row.amount)`.
- 지금은 값이 같다 — `transfer.ts:177-184`가 해시 경로에서 금액 불일치 시 연결 거부, FIFO는 `amount: args.value`로 조회. **두 값을 같게 유지하는 불변식이 다른 파일에 산다.**
- 위험: 부분 민팅·수수료 차감을 허용하면 신청액이 조용히 Hard로 들어간다. 수정: 최소는 `@param` 정정 + 대조 위치 링크.

### [FIN-07] 🟡 `onModuleDestroy`가 진행 중 판정을 못 기다린다 — `inFlight`가 no-op 틱으로 덮임
- `mint-finality.scheduler.ts:49-51, 58-61, 66-67`. 긴 틱 P1 진행 중 타이머 재발화 → `safeTick()`이 `isRunning`으로 즉시 resolve된 P2 반환 → `inFlight = P2`로 덮임 → 종료 시 P2만 기다리고 **P1이 DB 트랜잭션 중인 채 Prisma 다운**.
- 영향: 트랜잭션 롤백되므로 잔액은 안 깨짐(🟡). 클래스 docstring `:20` 약속과 어긋남.
- **복제된 결함**: `indexer.scheduler.ts:41-43`, `charge-recovery.scheduler.ts:56-58` 동일 패턴.
- 수정: 타이머 콜백에서 `if (!this.isRunning) this.inFlight = this.safeTick();`

### [FIN-08] 🟡 finality 계층에 **어댑터 스펙·모듈 스펙이 둘 다 없다** — 형제 포트는 모두 보유
| 포트 | 모듈 spec | rpc spec | mock spec |
|---|---|---|---|
| chain / admin-tx / relayer-tx | ✅ | ✅ | ✅ |
| **finality** | ❌ | ❌ | ❌ |
- 존재하는 건 `finality.decision.spec.ts`(순수 함수)뿐.
- 미검증: `rpc-finality.adapter.ts:54-59` 체인 ID 불일치→UNKNOWN, `:67-72` null 블록→UNKNOWN, **`:81-86` 조회 예외→UNKNOWN(이 티켓의 핵심 주장이 실코드 위에서 한 번도 검증 안 됨)**, `finality.module.ts:25-38` 어댑터 스위치.
- **mock으로만 통과 위험**: `MockFinalityAdapter.check()`가 **인자를 아예 선언하지 않는다**(`:42`, 의도적). 그 대가로 chainId·blockNumber·blockHash를 **잘못 넘겨도** 통합 28건이 전부 통과.

### [FIN-09] 🟡 확정이 영원히 안 나는 건에 대한 **탐지·경보 없음**
- 관측 수단은 3초마다 `log` 한 줄(`scheduler.ts:71-83`). **줄 단위 경과 시간을 아무도 안 본다.** REORGED·UNKNOWN은 같은 warn 무한 반복(FIN-02).
- **사각지대**: `PAID` + `txHash` 있음 + `logIndex` **없음**(멤풀 드롭) — finality는 `logIndex not null`만(`:98`), 충전 복구는 `txHash: null`만(`point-transactions.service.ts:517`) → **어느 루틴도 소유하지 않는다**. 결과 문서 `:456`이 인지.
- 사용자에겐 `PAID`="처리 중" 한 문자열(`charge-detail.response.dto.ts:30`), `failReason`도 안 채워짐.

### [FIN-10] 🟡 코드 주석 3곳이 -358 이전 계약을 서술 — 능동적으로 오해를 부른다
- `point-transactions.service.ts:123`("인덱서가 (userId,CHARGE,PAID,amount)로 짝을 찾아 COMPLETED — 자가 복구"), `:174`("⑤ 인덱서가 Transfer 보고 COMPLETED + 잔액 증가"), `:400`("그쪽은 (userId,CHARGE,PAID,amount)로 찾지 해시로 안 찾는다").
- 셋 다 지금 틀리다. ⑤는 두 단계로 쪼개졌고 매칭은 `transfer.ts:164-186`이 **txHash 먼저**.
- **무해하지 않은 이유**: `:400`이 `recordSentTx`가 해시 기록 실패를 삼켜도 되는 **근거**로 쓰였는데 -358 이후 약해졌다 — 해시 없으면 FIFO 폴백, 폴백은 어느 줄에 붙을지 임의.

### [FIN-11] 🔵 판정 스캔 질의 인덱스 없음 — 3초마다 전수 스캔 + 정렬
- `point_transactions` 인덱스는 `@@unique([chainId,txHash,logIndex])`·`@@index([userId,createdAt])`뿐. 질의는 `direction=CHARGE AND status=PAID AND chainId=? AND txHash IS NOT NULL AND logIndex IS NOT NULL ORDER BY createdAt LIMIT 20`.
- **지금 넣지 말 것 권고** — 측정 전 최적화, CLAUDE.md §2-2 위반. 부하 보이면 `@@index([status,direction,createdAt])`.

### [FIN-12] 🔵 `complete()`이 Prisma 기본 트랜잭션 타임아웃(5s) — 인덱서는 60s 명시
- `mint-finality.service.ts:221-232`(옵션 없음) vs `indexer.service.ts:127`(`timeout: 60_000, maxWait: 10_000`). 안에서 raw UPDATE + update + `rebalanceReservations`.
- 타임아웃 시 롤백 → PAID 유지 → 재시도. 잔액 안 깨짐(🔵). 다만 원인이 로그에서 구분 안 됨.

### [FIN-13] 🔵 `RpcFinalityAdapter`의 체인 ID 불일치 분기는 도달 불가(죽은 분기)
- 서비스가 `where:{chainId:this.chainId}`로 이미 거르고(`:94`), 둘 다 같은 `CHAIN_ID`에서 나옴(`finality.module.ts:36`, `:76`). **지우지 않는다**(CLAUDE.md §2-3 — 보고만).

### [FIN-14] 🔵 `getBlockNumber()`를 줄마다 재호출 — 한 틱의 20개가 서로 다른 latest로 판정
- 한 틱에 RPC 왕복 `20×2=40`회 순차. Amoy(2초)에서는 틱 중 latest가 실제로 움직임. 판정이 틀리진 않음(PENDING→FINAL 방향만). **지금 고치지 말 것** — 포트 배치화하면 목/실 어댑터·스펙 전부 따라 바뀜.

## B. 확인했으나 문제 없음 (핵심만)
- **멱등 자물쇠**: `:222-226` `updateMany({where:{id,status:PAID}})` + `count===0` 검사. 조건부 갱신 한 문장. 유닛(`:147-167`)·통합 둘 다 잠금.
- **Soft→Hard가 한 트랜잭션**: 상태 전이 + `confirmToHard`(soft↓·hard↑·softGranted=0·rebalance) 전부. 실패 시 통째 롤백 → PAID 재시도.
- **이중 지급 (a) 로그 재처리·replay**: 3중 방어 — `chain_events` 유니크+skipDuplicates, `transfer.ts:99-103` alreadyLinked, `point_transactions @@unique([chainId,txHash,logIndex])`. replay는 `resetProjections`가 `point_transactions` 미포함. 통합 스펙이 잠금.
- **(b) finality ↔ 인덱서 동시**: 겹치지 않음 — 인덱서는 `logIndex: null`만 연결(`transfer.ts:171,197`), finality는 `logIndex not null`만(`:98`). 잔액 쓰는 쪽은 finality 하나.
- **(c) 재민팅 후 두 tx 확정**: Hard 두 배 **안 됨**. tx1은 FIFO 폴백으로 연결, tx2는 해시 경로가 `logIndex:null` 조건에 걸려 실패 + FIFO도 미연결 줄 없어 실패 → warn. 결과는 **과소 반영**(토큰 좌초)이지 이중 지급 아님.
- **충전 복구 ↔ finality lost update**: 겹치지 않음 — 복구는 `txHash: null`만, finality는 `txHash not null`만.
- **`mapEthersError` 오분류 전염 없음**: `rpc-finality.adapter.ts`는 그것을 import 안 하고 catch에서 **UNKNOWN** 반환(`:81-86`). ECONNREFUSED를 "확정 안 됨"으로 단정하지 않는다 — **옳은 선택**. `finality.port.ts:35-37`이 이유 명시.
- **NonceManager 무관**: `RpcFinalityAdapter`는 Wallet/Signer 없이 provider만(`:26-28`). 순수 읽기.
- **포트 경계**: `finality.module.ts:14-19`가 ChainModule과 분리 이유 명시, `clients/README.md:15` 포트 표 등록, 같은 `CHAIN_ADAPTER` 스위치, 목이 rpc와 같은 타입 반환.
- **판정 우선순위**: `finality.decision.ts:44-49` 해시 불일치 → 즉시 REORGED, 그다음 깊이. `finality.decision.spec.ts:60-66`이 경계 잠금. `Exclude<Finality,'UNKNOWN'>` 타입으로 "조회 실패는 판정이 아니다"를 강제 — 좋은 설계.
- **스케줄러 게이트**: NODE_ENV=test(`:46`), isRunning(`:67`), 예외 삼킴 후 루프 유지(`:79-86`). `MINT_FINALITY_POLL_MS` min(500) default(3000).
- **transfer.ts 상태 누수 없음**: 좌표를 단일 update로 한 번에(`:118-121`), 인덱서 단일 트랜잭션 안.
- **매칭 오매칭 방지**: txHash 우선 + 금액 대조(`:164-186`), FIFO 폴백에 `logIndex: null`(`:191-198`) — -358이 확정을 미루며 새로 필요해진 조건, 이유가 주석 `:188-190`에 있음.
- **테스트**: `mint-confirm.integration-spec.ts`(863줄)가 확정 대기·확정·조회 실패·재조직·중복 틱·replay·다른 체인 선두 막힘·같은 금액 두 건·역순 도착·예약 이동까지 실 DB로 덮음. **결함을 정답으로 고정한 테스트 없음.**

## C. 다른 영역에 넘길 의심점
1. **C-1** `rebalanceReservations`가 finality 트랜잭션에서 `bets`를 갱신 — 릴레이어가 같은 행을 잠글 때 대기·데드락 미확인. → 원장·릴레이어 감사
2. **C-2** `confirmToHard`의 `$executeRaw`(`ledger.ts:215-221`)가 users+point_transactions 조인 갱신 — 잠금 순서 데드락 가능. → 원장 감사
3. **C-3** `PAID` + txHash 있음 + logIndex 없음 = **소유자 없는 사각지대**(멤풀 드롭). → 충전 복구 감사 · 359
4. **C-4** `MintFinalityService`가 `IndexerModule.exports`에 있음(`indexer.module.ts:26`) — 다른 모듈이 주입받아 `tick()`을 부르면 `isRunning` 가드 **밖에서** 동시 실행.
5. **C-5** 선지급(`grantSoft`, -356)이 아직 없다 — `point-transactions.service.ts:188`이 예고만. **운영 경로에서 `softGranted`는 항상 0**이고 `confirmToHard`는 실질 `hard += amount` 순증. Soft 게이트의 절반이 생산자 없이 서 있다.
6. **C-6** `.env.test:20` `CHAIN_CONFIRMATIONS=5` vs `.env.example:17` 로컬 권고 0. 목 어댑터라 테스트 무영향이나 rpc+로컬 수동 검증 시 `safeHead` 음수로 인덱서 정지.

## D. 충전 한 건의 생애 타임라인 (금액 V, **356 미구현 = 현재 develop 실제 동작**)
| # | 단계 | 주체 | status | 체인 4칸 | 6칸 변화 | 실패 시 |
|---|---|---|---|---|---|---|
| ① | 결제 검증 → 원장 INSERT | `point-transactions.service.ts:243-247` | PAID | NULL | 변화 없음 (356: `soft+=V`, `softGranted=V`) | paymentId 충돌 409 |
| ② | `adminTx.mint` 전송 | `:254` | PAID | — | 없음 | UNREACHABLE·NONCE_CONFLICT → PAID+txHash NULL → 복구 재민팅. 그 외 FAILED |
| ③ | chainId·txHash 기록 | `:405-408` | PAID | chainId,txHash | 없음 | **예외를 삼킨다** → 해시 없는 PAID → ⑤ FIFO 폴백 |
| ④ | 즉시 응답 | 컨트롤러 | PAID | — | — | — |
| ⑤ | Transfer 관측 → chain_events | `indexer.service.ts:183-198` | — | — | — | skipDuplicates. **여기서 blockHash 고정, 이후 절대 갱신 안 됨 = FIN-01 뿌리** |
| ⑥ | 민팅을 충전 줄에 **연결만** | `transfer.ts:87-122` | **PAID 유지** | 4칸 완성 | **없음** | 불일치 → warn 후 건너뜀 |
| ⑦ | **최종 확정 판정**(3초) | `mint-finality.service.ts:84-208` | PAID | — | 없음 | PENDING→다음 틱 · UNKNOWN→무한 · **REORGED→영구 정체(FIN-01·02)** |
| ⑦-a | 기준선 조회 | `:159-168` chain_events 조인 | — | — | — | 줄 없음 → UNKNOWN+warn |
| ⑦-b | 판정 | `rpc-finality.adapter.ts:49-87` → `finality.decision.ts:37-50` | — | — | — | 예외·null·체인불일치 → **UNKNOWN**(안 던짐) |
| ⑧ | **Soft→Hard 전환**(한 트랜잭션) | `:220-232` → `ledger.ts:209-229` | PAID→**COMPLETED**(조건부) | — | `hard+=V`; `soft-=softGranted`(현재 0); `softGranted=0`; rebalance가 softReserved→hardReserved | count===0 → 이미 확정 → 아무것도 안 함. 예외 → 롤백·재시도 |
| ⑨ | 대기 베팅 해방 | `ledger.ts:228` | — | — | `bets.reservedSoft→reservedHard` | — |
| ⑩ | *(미구현)* 확정 후 재조직 되돌림 | **없음 (FIN-03)** | — | — | — | `hard > balanceOf` 영구 |

**정지 상태 불변식**: ⑧ 이후 `hardBalance == balanceOf`. ⑥~⑦ 구간은 `hardBalance < balanceOf`가 정상. **그 구간 길이 = CHAIN_CONFIRMATIONS×블록타임 + MINT_FINALITY_POLL_MS** — 로컬 ≈0, Amoy 10~15초, FIN-01/02 발동 시 무한.

## 실행하지 못한 검증
- lint·typecheck·test 미실행(읽기 전용). FIN-01·02는 코드 경로로만 확증(로컬 hardhat에 재조직 없어 재현 불가). FIN-04의 Amoy 재조직 깊이는 추정. Jira 359·363 상태는 저장소 코드로만 판단.
