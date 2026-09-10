# [S15P21A503-352] 충전·인출 원장 — 감사 원본

| 항목 | 내용 |
|---|---|
| **발견 ID** | `PT-01~07 · WD-01~08 · TS-01` |
| **감사 대상** | `be/src/modules/point-transactions/` |
| **계획서** | [S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md) |

> 이 문서는 **정제되지 않은 영역별 원본 기록**이다. 종합·우선순위·수정 순서는 계획서에 있다.
> 기준 커밋과 확인 수준, 실행하지 못한 검증은 본문 안에 적혀 있다 — 인용 전에 반드시 확인하라.

---

# 포인트 원장 감사 — 충전·인출 (develop 6b17096)

## 🔴
**[WD-01] 논스 UNIQUE 부재 → 같은 서명 2회 접수가 인덱서를 영구 정지시킨다**
- `schema.prisma:462`(좌표 UNIQUE만, `(userId,nonce)` 없음 ↔ `bets:390`에는 있다) · `withdraw.ts:86-105` · `indexer.service.ts:109-127`
- ① 더블클릭/재시도로 같은 서명 2회 → DTO·서명·만료 전부 통과(같은 값이니 당연) ② `reserveForWithdraw` 2회 성공 ③ 두 tx 모두 브로드캐스트(첫 tx 미채굴이면 estimateGas도 통과) ④ 첫 `Withdrawn` 도착 → `updateMany`가 **같은 논스 두 줄을 전부 갱신** → 두 줄에 동일 `(chainId,txHash,logIndex)` → **P2002** → 인덱서 틱 전체 롤백 → **커서 미전진** → 다음 틱 같은 실패 반복. **베팅 확정·민팅 연결·수령·마일리지 전부 정지.**
- -199 §5-5의 "REVERTED라 자가 복구" 는 **두 번째가 브로드캐스트 전에 되돌아올 때만** 성립. 첫 tx가 멤풀에 있으면 두 번째도 성공하고 `REQUESTED`로 남는다. **결말이 "잠깐 이중 차감"에서 "인덱서 정지"로 악화됐다.**
- 수정: `schema.prisma`에 `@@unique([userId, nonce])`(nonce nullable이라 CHARGE는 NULL로 자동 제외) + 마이그레이션, `withdrawals.service.ts` P2002 → 409, 방어적으로 `withdraw.ts`를 단일 행 지정으로.

**[WD-02] 전송 실패 오분류 + `restore()`의 FAILED 확정 → 나중에 소각이 확정돼도 `hardBalance`가 안 준다**
- `withdrawals.service.ts:96-99, 560-575, 615-630` · `withdraw.ts:86-92` · `rpc-relayer-tx.adapter.ts:89-91`
- ① 브로드캐스트 중 `ECONNRESET`(**노드가 받은 뒤** 끊김 포함) ② ethers가 안 감싸 `default: REVERTED` ③ `RESTORE_ON`에 REVERTED 있음 → `restore()`가 **FAILED로 확정** + 예약 해제 ④ 이미 받은 tx 채굴 → `Withdrawn` ⑤ 핸들러는 `status: REQUESTED`만 갱신 → **0건** → `consumeReservation` 미실행.
- **감사 질문 판정**: *"노드 다운이면 소각도 안 됐을 테니 해제가 맞을 수도"* → **성립하지 않는다.** ① 오분류가 덮는 집합 ≠ "안 나갔음이 확실한" 집합(`ECONNREFUSED`와 `ECONNRESET`이 **둘 다** default로) ② 예약 해제만이면 멱등이라 안전하지만 `restore()`는 **상태를 FAILED로 못 박아** 인덱서 자가 복구 경로(`status: REQUESTED` 자물쇠)를 닫는다. 되돌릴 장치 없음.
- 수정: 근본은 어댑터 default. 이 모듈 방어는 `restore()`의 FAILED를 조건부(`updateMany where status: REQUESTED`)로 + `withdraw.ts` 자물쇠를 `{in:[REQUESTED,FAILED]}`로 넓힘(단 예약 재잠금 설계 필요).

**[WD-03] `isNonceUsed`가 latest 고정 → 멤풀 인출을 "안 나갔다"로 판정해 예약을 풀어 준다**
- `withdrawals.service.ts:396-450` · `rpc-chain.adapter.ts:117-143`(blockTag 미수용 — `previewOdds`는 받는데 이쪽만 없다) · `env.schema.ts:82-91`
- ① `TIMEOUT`/`SERVER_ERROR` → `CHAIN_UNREACHABLE` → RESTORE_ON에 없어 `REQUESTED` 유지, `txHash` NULL ② 노드는 멤풀에 넣음, RLY-15 논스 공백으로 채굴 무기한 지연 ③ 30분 경과 → 후보 ④ `isNonceUsed(latest)` = **false** ⑤ `restore()` → FAILED + 해제 ⑥ 공백 풀리면 채굴 → **WD-02 결말**.
- **문서 불일치**: `env.schema.ts:85-90`이 *"논스 조회가 판정을 확정한다 … 틀려도 조용한 오작동으로 이어지지 않는다"* — `latest` 조회는 "아직 채굴 전"을 정확히 "안 나갔다"로 답한다. **그 값이 유일한 방어선이고 넘기면 조용히 오작동한다.** -199 §2-8의 *"사실로 답한다"* 도 같은 오해.
- 수정: `chain.port.ts`+어댑터에 `blockTag`(`'pending'`) 추가 또는 pending 고정.

**[PT-01] 노드 다운이 REVERTED로 오분류 → 충전 줄이 FAILED 확정 + 재민팅 대상에서 영구 제외**
- `point-transactions.service.ts:135-138, 421-464, 511-520` · `rpc-admin-tx.adapter.ts:89-91`
- 노드 다운 중 충전 → 원장 PAID 선INSERT → `mint` ECONNREFUSED → default REVERTED → `FAIL_LEDGER_ON` → **FAILED 확정** + 422 → 복구 후보는 `status: PAID`뿐 → **영원히 안 집힌다.**
- 같은 파일 `:79-93` 표가 REVERTED를 *"estimateGas — 서명 전, 안 갔다"* 로 적었는데 **그 전제가 어댑터에서 깨진다.**
- 결제는 됐는데 포인트 없고 자동 복구 없음. 같은 paymentId 재시도 409, 다른 paymentId면 이중 결제. **노드 재기동 중 들어온 모든 충전이 이 상태로 굳는다.**
- Soft 결합 판정: **현재는 성립 안 함**(`grantSoft` 호출자 0건). -356 착지 순간 성립.

## 🟠
**[WD-04] 브로드캐스트 성공 + 온체인 revert → 예약 영구 잠금**
- `withdrawals.service.ts:255-271, 396-402` · `rpc-relayer-tx.adapter.ts:238-250`(`send()`가 영수증을 안 기다림)
- txHash 기록 후 revert → `Withdrawn` 없음 → 인덱서 무동작, 복구는 `txHash: null`만 봄 → **`REQUESTED` + `reservedHard` 영원.** 트리거: 서명 deadline 10분 만료(Amoy 가스 낮으면 충분), WD-01 경합 패자, 지갑에서 토큰 직접 이동.
- 잠긴 `hardReserved`가 **가용 인출액+가용 베팅액 동시 감소.** 전액 인출 시도면 이후 아무것도 못 한다. **베팅은 `relayer.service.ts:213`이 영수증 확인하는데 인출만 그 경로가 없다**(`getTransactionReceipt` 소비처는 릴레이어 하나).
- 수정: `recoverStrandedWithdrawals`에 2차 후보군(`REQUESTED` + `txHash NOT NULL` + 경과) + `getTransactionReceipt`로 status 0 확인.

**[PT-02] 브로드캐스트 성공 후 민팅 revert → 영구 PAID** — WD-04와 같은 구조. `txHash` 있으면 재민팅 후보 제외, `logIndex` 없으면 finality 후보 제외 → **두 집합 사이에 낀 상태를 아무도 안 본다**(`mint-finality.service.ts:96-98`).

**[PT-03] ADR-0009 핵심 변경(결제 즉시 Soft 지급)이 아직 미구현 + 회수 호출 2곳 누락**
- `grantSoft`·`clawbackSoft` 프로덕션 호출자 **0건**(전수 grep, 통합 스펙만). `-356`·`-359` 결과 문서 없음.
- 감사 항목 답: Soft 즉시 지급 **아니오** / 한도 적용 해당없음 / `softGranted` 항상 0 / 전송 실패 시 Soft 잔존 **성립 안 함**.
- **선행 경고**: -356이 `createCharge`에 `grantSoft`만 붙이면 즉시 사고. 회수해야 할 두 지점이 상태만 바꾸고 원장을 안 부른다 — `:437-445` toSendError, `:578-583` markRemintFailure. `mint-finality.service.ts:194-201` REORGED도 -359에 미룸. **Soft 회수 코드가 저장소 어디에도 없다.**

## 🟡
- **[PT-04]** 재민팅 ↔ 인덱서 연결 경합 → 체인 좌표 섞임(`recordSentTx`가 chainId·txHash만 무조건 덮어씀 `:405-408`) → finality가 `chain_events` 조인 실패 → **매 틱 unknown, 영구 미확정.** 수정: `updateMany({where:{id, txHash:null}})`.
- **[PT-05]** ethers 원문이 4xx 응답·원장에 그대로 — `all-exceptions.filter.ts:65-80`이 `details`를 4xx도 마스킹 안 함. `connect ECONNREFUSED 127.0.0.1:8545` 류 내부 호스트·포트 노출. **Amoy 전환 시 RPC URL의 API 키 노출 위험(추정).**
- **[WD-05]** Swagger·JSDoc이 "즉시 차감"으로 남음(`withdrawals.controller.ts:88-89,101`, `RESTORE_ON` JSDoc, 함수명 `deductAndInsert`) — 실제는 예약. **한 파일 안에 두 모델이 섞여 있다**(`restore()` 본문 주석만 "해제"로 갱신).
- **[WD-06]** 인출 예약이 **가용 베팅액까지** 줄인다. ADR-0009는 베팅→인출 방향만 감수 사항으로 적었고 **반대 방향은 문서에 없다.** WD-04로 잠기면 그 사용자는 베팅도 영구 차단 — 한도 부재(§5-4)가 피해 범위를 "일부"에서 "전부"로 키운다.
- **[WD-07]** `BURNED` 미저장 재판정 — 새 모델에서 고치기 **더 어려워졌다**(자물쇠·소비 시점·복구 후보 조건 **세 곳** 동시 수정 필요).

## 🔵
- **[PT-06]** 재민팅 성공 경로 반복 상한 없음 — `recordSentTx` 실패를 삼켜(`:544`) `txHash`도 `updatedAt`도 안 바뀌면 **다음 틱에 또 민팅.** 시도 횟수 컬럼 없어 상한 수단도 없음.
- **[PT-07]** `-205` 목록의 `findMany`+`count`가 한 트랜잭션 아님(`:695-707`, `listMyWithdrawals:293-305`도).
- **[WD-08]** `CreateWithdrawalResponseDto`의 chainId·txHash가 nullable인데 실제로는 항상 채워짐(전송 실패면 예외).
- **[TS-01]** 테스트가 위 경합·오분류를 **하나도 안 잠근다.** 잠긴 것: 재민팅 후보 선정·재전송 후 재집힘 방지·민팅 확정 순서·같은 금액 두 건·논스별 복구 분기·서명 금액 동일. **안 잠긴 것: 오분류 결과(스펙이 `AdminTxError('REVERTED')`를 직접 주입 — 정책은 잠그지만 매핑은 안 잠금)·같은 논스 두 줄·브로드캐스트 후 revert·멤풀 isNonceUsed·베팅+인출 동시 예약·복구↔인덱서 경합.**

## B. 문제 없음 (핵심)
- 잔액 4칸 직접 접근 **없음**(이 모듈 프로덕션 코드 전수 grep — 주석 1건뿐)
- 금액이 서명·전송에 **같은 값 하나**(`:223` `toAmount` → `:231` message.amount → `:259` withdrawFor)
- 접수=예약, `reserveForWithdraw`는 Hard만 조건부 한 문장. 베팅 예약(FOR UPDATE+CTE)과 **같은 `users` 행을 잠가** 초과 예약 없음
- 민팅 확정 분리 중간 상태에서 **인출 자동 차단**(`hardBalance` 그대로 → `availableForWithdraw`가 막음, 별도 가드 불필요)
- 재민팅 두 건 확정돼도 Hard 두 배 **안 됨**(`findCharge`의 `logIndex: null`이 이미 연결된 줄 제외) — **과소 반영(고아 토큰)**이지 이중 지급 아님
- 복구 ↔ finality 후보 집합 배타(`txHash null` vs `not null`)
- 스케줄러 `isRunning`·`NODE_ENV=test`·`onModuleDestroy` (단 **다중 인스턴스에선 무력** — 프로세스 로컬)
- 소유권 404·int64 가드 e2e 잠금, `-205` 방향별 상태 혼입 없음, 상태 리터럴 전부 `@app/shared`, `forbidNonWhitelisted` 하 FE 정합(`asset`·`q` 미리 수용), paymentId UNIQUE 409 경합 정확, 거절 결제는 민팅 미전송, amount DTO 검증(충전 400 / 인출 422 의도적 차이)

## C. 넘길 것
어댑터 `default: REVERTED`(PT-01·WD-02 근본) · `isNonceUsed` blockTag(WD-03 근본) · NonceManager 공유(WD-03 논스 공백 출처) · `withdraw.ts` updateMany 단일화(WD-01 2차 방어) · REORGED가 -359 대기 · `getTransactionReceipt` 소비처 확대(PT-02·WD-04) · 논스 UNIQUE 마이그레이션(BE 스키마 조율) · 문서 갱신(-199 §2-8·§5-5, env.schema 주석)

## 우선순위
1. **WD-01**(인덱서 정지) — 파급 최대
2. **WD-02/WD-03/PT-01** — 전부 어댑터 두 곳(`mapEthersError` default, `isNonceUsed` blockTag)에서 갈라짐. **그 두 줄 수정이 비용 대비 효과 최대.** 이 모듈 최소 방어는 `restore()` FAILED 조건부화
3. **WD-04/PT-02** — 영수증 확인 경로 신설(사용자가 스스로 못 푼다)
4. **PT-03** — 코드 결함 아니나 ADR-0009 핵심 약속 미구현 + -356 회수 누락 2곳을 계획서에 명시
