# [S15P21A503-352] 릴레이어 — 감사 원본

| 항목 | 내용 |
|---|---|
| **발견 ID** | `RLY-01~21` |
| **감사 대상** | `be/src/relayer/` |
| **계획서** | [S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md) |

> 이 문서는 **정제되지 않은 영역별 원본 기록**이다. 종합·우선순위·수정 순서는 계획서에 있다.
> 기준 커밋과 확인 수준, 실행하지 못한 검증은 본문 안에 적혀 있다 — 인용 전에 반드시 확인하라.

---

# 릴레이어 재감사 (develop 6b17096)

`e0ae57b..develop` 사이 릴레이어를 건드린 커밋은 **`27504c2`(-355) 하나**. 바뀐 것: 만료 시 `pointBalance` 증액 → `releaseReservation` 교체, `drain`·`plan`에 `reservedSoft: 0` 추가. 파이프라인 구조는 동일.

## A. 신규 발견

### [RLY-16] 🔴 `batchId ≠ null`인 QUEUED 베팅을 회수하는 경로가 없다 — 예약 영구 동결
- 위치: `relayer.service.ts:289-296`(만료 쿼리), `:186-196`(복구), `bets.service.ts:584`
- 만료 판정은 `batchId: null`만 집는다. `batchId`를 `null`로 되돌리는 코드는 셋뿐 — `failBatchAndRestoreBets`(`:272`), 부팅 복구(`:161`), 재활용(`bets.service.ts:584`, `status=REJECTED`인 행만). **QUEUED인 채 배치에 묶인 베팅을 자동 회수하는 경로가 없다.**
- 진입: ① RLY-01 결과(`CONFIRMED` 전이 없음 → `grep CONFIRMED be/src/relayer/` 0건, `take:20` `orderBy` 없음) → 20개 쌓이면 그 뒤 배치는 영원히 미검사. ② 인덱서가 로그를 못 붙이는 경우(`bet.ts:155-161` 불일치 `return`, `:104-108` `none`/`ambiguous`).
- **새 모델에서 이것이 자금 동결**: 옛 모델은 접수 시 이미 차감돼 안 띄었지만, 지금은 `users.hardReserved`가 영구히 높게 남아 **가용 베팅액·가용 인출액 동시 감소**. 게다가 **I4·I5는 여전히 성립**하므로 대사 잡으로도 안 잡힌다.
- 수정: ① `receipt.status === 1` → `CONFIRMED` 전이(RLY-01), ② `orderBy: {submittedAt:'asc'}`, ③ `status=QUEUED AND batchId IS NOT NULL AND batch.status IN (CONFIRMED,FAILED)` 회수기 + `ChainPort.isNonceUsed` 판별.

### [RLY-17] 🔴 만료 해제 뒤 유령 tx가 착지하면 `consumeReservation`이 실행되지 않아 `hardBalance`가 안 준다 — **예약 모델이 이중 지급을 막지 못한다**
- 위치: `relayer.service.ts:302-321` × `:604-617` × `:217-226` × `indexer/handlers/bet.ts:134-140`
- 경로: ① `placeBetBatch` 전송, 노드는 받았는데 응답 유실(CHAIN_UNREACHABLE) 또는 180초 미채굴 → ② `:604-608`/`:217-226`이 실패 종류 무관하게 `failBatchAndRestoreBets` → `batchId=null`, 예약 유지(**여기까지 옳다**) → ③ `deadline ≤ now+10s` → `REJECTED` + `releaseReservation`(`hardReserved −= A`, **`hardBalance` 그대로**, `bets.reservedHard=0`) → ④ 유령 tx가 deadline **이전에** 채굴 → 컨트랙트 수용(`sol:731`), A 토큰 실제 유출 → ⑤ `bet.ts:134-140` `status !== QUEUED` → `warn` 후 **`return`**, `:180` `consumeReservation` **미실행**.
- 결과: 체인 `balanceOf` −A, DB `hardBalance` ±0 → **사용자가 A를 한 번 더 쓸 수 있다.**
- 통합 테스트 `relayer.integration-spec.ts:376-388` 주석이 *"여기서 예약을 놓아 주면 그 트랜잭션이 실제로 채굴됐을 때 같은 Hard를 두 번 쓰게 된다"*고 정확히 이 위험을 적어 놓고도 **만료 경로가 바로 그 해제를 한다.**
- **누수 창 = `RELAYER_EXPIRY_MARGIN_SECONDS`(기본 10초)**. deadline 이후 채굴은 컨트랙트가 거절(`sol:731-733`)하고 인덱서가 멱등 스킵(`bet.ts:213-215`)해 무해. **RLY-06의 10초 마진이 새 모델에 남은 유일한 자금 누수 창.**
- 파생: ④로 체인에 참가 기록이 남아, 재활용(-315)으로 다시 걸면 `ALREADY_PARTICIPATED`(`sol:1306`) → **그 경기에 영영 참가 불가한데 DB 잔액만 부풀어 있다.**
- 탐지 불가: 대사 잡 없음(`grep reconcil` → `ledger.ts` 주석뿐).
- **수정(최소)**: 만료 판정 직전 `isNonceUsed`로 체인에 묻는다. 인출이 이미 같은 일을 한다(`withdrawals.service.ts:424`). `_tryUseNonce`(`sol:737`)가 `_checkBet`보다 **먼저** 실행되므로 성사·거절 어느 쪽이든 `true` → 판정으로 쓸 수 있다.

### [RLY-18] 🟠 `buildAndSubmitBatch`가 바인딩 결과를 무시하고 스냅숏 전체를 전송 (RLY-09의 예약 모델 확장)
- `:558-566` `updateMany`의 `count` 미검증, `:572-580`이 스냅숏 `bets`로 `requests` 생성.
- **재활용(-315)이 같은 행 id를 재사용**하므로(`bets.service.ts:560-590`) 조회~바인딩 사이에 재활용되면 `where` 조건에 그대로 매칭 → **낡은 서명 전송**. 낡은 논스는 미사용이라 컨트랙트가 받아들일 수 있고(참가 기록도 없음) → 인덱서 `findBet(bettor, 낡은논스)` `none` → 스킵 → RLY-17 누수 + 그 행은 `batchId ≠ null` QUEUED로 RLY-16 동결.
- 수정: `count` 확인 후 불일치 시 **바인딩 성공 행을 다시 읽어** `requests` 구성(`updateManyAndReturn` — 재활용 경로가 이미 사용). 최소안은 배치 폐기 후 재시도.

### [RLY-19] 🟠 `expireStaleBets`만 상한이 없다 — Soft 백로그가 정상이 되면서 틱 전체가 멈춘다
- `:289-296` `findMany`에 `take`·`select` 없음, `:299-330` 건당 트랜잭션.
- 다른 네 단계는 전부 상한 있음(`take: batchSize` `:418,:484`, `take:20` `:195`, `MAX_DRAIN_ITERATIONS=50` `:393`).
- **예약 모델이 새로 만든 위험**: 체인/민팅 지연 시 Soft 베팅이 편성에서 제외된 채 쌓이는 것이 **설계상 정상**이고, 그 전부가 `closesAt` 근처에서 한꺼번에 만료 대상.
- 비용: 건당 `releaseReservation`이 `findUniqueOrThrow`+raw+`bet.update`+`rebalanceReservations`, 후자는 **그 사용자 대기 Soft 전체 재스캔 + 건별 update** → 한 사용자 k건이면 O(k²). 그동안 `isProcessing=true`(`:88`)라 **마감 플러시·편성·복구 전부 정지.**
- 부수(정확성 유지): `rebalanceReservations`가 `deadline asc` 정렬이라 만료 루프가 놓아 준 Hard를 그 스냅숏의 **다음 만료 대상**에게 먼저 얹는다 → 매 건 쓸모없는 이동 1회.
- 수정: `take` + `select`(id·userId·amount).

### [RLY-20] 🟡 만료 조건부 갱신에 `deadline` 가드 없음 — ABA로 **살아 있는 새 베팅**이 만료 처리
- `:302-312` `where: {id, status:'QUEUED', batchId:null}` — `deadline` 없음. 스냅숏(`:289`)과 갱신 사이 REJECTED→재활용되면 세 조건이 모두 다시 참.
- 현재 창은 매우 좁다(동시 기록자가 인덱서 `handleBetRejected`뿐이고 대상은 대개 `batchId ≠ null`). 다만 `ledger.ts:243-262` `clawbackSoft`(QUEUED → `SOFT_CLAWBACK` REJECTED)가 **호출자 없이 먼저 들어와 있고**(-359 예정) 그것이 붙으면 활성화.
- 수정: `where`에 `deadline: {lte: expiryThreshold}` 한 줄.

### [RLY-21] 🟡 README가 예약 모델을 전혀 반영하지 않음
- 기존 오류 그대로: 폴링 "1초"(실제 3000ms `env.schema.ts:52`), `PENDING`·`EXPIRED`(실제 `QUEUED`·`REJECTED`), `relayer_batches`(실제 `tx_batches`), `MATCHED`(실제 `CONFIRMED`).
- **새로 틀려진 것**: ① *"가예치 포인트를 즉시 환불합니다"*, ④ *"포함된 베팅들을 환불 처리합니다"* — **새 모델에 환불이 없다.** 만료는 예약 해제(`:320`), 배치 실패는 예약 유지 대기열 반환(`:266-273`). **정반대 방향으로 읽힌다.**
- ③ 상태표 `CONFIRMED` 행 *"복구기가 status 1 확인"* 은 **미구현 동작을 구현된 것처럼** 적었다(RLY-01). 이 문서를 믿으면 RLY-16을 못 본다.
- 수정: README를 코드에 맞추되 **`CONFIRMED` 행은 문서가 옳고 코드가 빠진 경우**이므로 코드를 고친다.

## B. 확인했으나 문제 없음
| 관점 | 결과 |
|---|---|
| **관점 2 — `reservedSoft` 필터** | ✅ **두 편성 쿼리 모두 있다**(`:471` plan, `:405` drain). 통합 스펙 `:586`이 *"🔴 reservedSoft>0인 베팅은 배치에 실리지 않는다"*로 잠금(더 오래된 Soft 건을 심어 `orderBy` 우회 방지). 주석이 *"컨트랙트 방어의 대체가 아니라 가스 최적화"*로 성격까지 정확히 기술 |
| 관점 3 — 만료 시 해제 | ✅ `:320` `releaseReservation`, 잔액 4칸 직접 미접근, 멱등, 상태 전이와 **같은 `$transaction`**(`:301`) |
| 관점 3 — 실패 시 예약 유지 | ✅ `failBatchAndRestoreBets`(`:253-275`)·부팅 복구(`:143-165`) 둘 다 `batchId`만 되돌림 — **맞는 동작**. 통합 스펙 `:384-388`이 `reservedHard===1000n` 잠금 |
| 관점 4 — 재배정 연쇄 | ✅ `releaseReservation` 내부가 끝에서 `rebalanceReservations`(`ledger.ts:441`). 통합 스펙 `:680-772`이 A만료 → B의 `reservedSoft 300→0`, `reservedHard 400→700` 검증 |
| 관점 5 — 재활용 경합(일부) | ✅ 재활용이 `reservedSoft:0, reservedHard:0, batchId:null` 명시 덮기(`bets.service.ts:576-585`), 조건부 `updateManyAndReturn(where:{id,status:REJECTED})`로 동시 재활용 하나만 통과. 만료도 `batchId:null`을 봐서 **이미 배치에 실린 건은 만료 안 함**. 남은 구멍 RLY-20·18 |
| 드레인 Soft 제외가 자금을 오래 묶는가 | ✅ 아니다. `assertDeadline`(`bets.service.ts:844-853`)이 `deadline ≤ closesAt` 강제, 화면 마감은 `closesAt − CLOSE_MARGIN` → CLOSED 이벤트의 Soft 건은 **최대 CLOSE_MARGIN(로컬 15초/Sepolia 60초) 안에** 만료 대상 |
| 스케줄러 게이트 | ✅ `isProcessing`(`:76-88`), `NODE_ENV=test`(`scheduler.ts:33`), `safeTick` 예외 삼킴 |
| 드레인 무한 루프 | ✅ `MAX_DRAIN_ITERATIONS=50`(`:393`) + 실패 `break`(`:435`) + 실패 후 `plan` 건너뜀(`:104`) |

## C. 다른 영역
1. **인덱서 `bet.ts:134-140`** — `status !== QUEUED`로 확정 로그를 버릴 때 `warn`만. **RLY-17 누수의 마지막 관문인데 경보도 대사 표식도 없다.**
2. **잔액 대사 잡 부재(-358/-363)** — `hardBalance > balanceOf` 검출 코드 없음. `ledger.ts:52-64`가 대사 기준(정지 상태 정의)까지 적어 두었으므로 구현만 남았다.
3. **`RelayerTxModule` 싱글턴 `NonceManager` 공유(RLY-15)** — 릴레이어 범위 밖. RLY-03의 재전송이 트리거.
4. **`TX_BATCH_STATUSES.MINED`** — 저장소 미사용(죽은 상태). 공용 패키지라 합의 필요.

## D. 기존 RLY-01~15 재판정
| ID | 판정 | 근거 |
|---|---|---|
| RLY-01 🔴 | **유효 + 악화** | `grep CONFIRMED be/src/relayer/` **0건**, `take:20`(`:195`) `orderBy` 없음. 새 모델에선 **예약 영구 동결** → RLY-16 |
| RLY-02 🔴 | **유효(자금 위험은 RLY-17로 이전)** | `catch`(`:604-617`)가 `failure` 미확인. `withdrawals.service.ts:96-99` `RESTORE_ON`이 올바른 관용구를 이미 보여 준다. 재전송 자체는 논스 비트맵(`sol:737`)이 막아 단독 🟠, **RLY-06 10초 창과 결합하면 🔴** |
| RLY-03 🟠 | 유효 | `:217-226` 영수증 null 180초 → 드롭 확정. 재전송은 안전하나 대기열 복귀 후 만료로 이어지면 RLY-17 |
| RLY-04 🟠 | **변형 — 자금 위험 해소, 낭비만** | 이중 전송은 여전하나 두 번째가 `NONCE_ALREADY_USED`, 인덱서가 `CONFIRMED` 멱등 스킵(`bet.ts:118-132`) → **잔액 안 어긋남**. 🟠→🔵 |
| RLY-05 🟠 | 유효 | `:549-556`,`:604-617` 틱마다 `FAILED` 행 무한 생성, 백오프·상한·경보 없음 |
| RLY-06 🟠 | **유효 — 이번 재감사 최중요** | `:285-287`, `env.schema.ts:58`. **새 모델에 남은 유일한 자금 누수 창이 정확히 이 10초** → RLY-17 |
| RLY-07 🟡 | 유효 | `:360-368` `bettingEvent.updateMany({status:'CLOSED'})` ↔ ADR-0006 §결정 2(`0006:83-85`) |
| RLY-08 🟡 | 유효 | `:132,147,150,188,261,309,366,407,552,589` 등 20여 곳 리터럴. **`ledger.ts:79-82`는 이미 `@app/shared`를 쓴다** — 같은 저장소에서 관용구가 갈림 |
| RLY-09 🟠 | **유효 + 확대** | `:558-566` count 미검증. 재활용이 같은 행 id를 재사용해 **낡은 서명 전송**이라는 새 결과 → RLY-18 |
| RLY-10~12 🔵 | **유효 + 추가** | 환불 서술 2곳이 새로 틀림 → RLY-21 |
| RLY-13 🔵 | 유효 | `statuses.ts:100` `MINED` 미사용 |
| RLY-14 🔵 | 유효 | `.env.example`에 릴레이어 env **4종 모두 없음**(grep 0건) |
| RLY-14(테스트) 🟡 | **부분 해소** | CHAIN_UNREACHABLE 테스트가 **예약 유지 검증으로 바뀌어 옳아졌다**(`:376-388`). 다만 "무조건 대기열 복귀"는 여전히 정답 고정이고, `service.spec.ts:222` *"영수증 status 1이면 배치를 실패 처리하지 않고 유지"*는 **RLY-01을 정답으로 잠근다** |
| RLY-15 🟠 | 미재검증 | `clients/chain` 범위 |

## F. 관점 6 결론 — 예약 모델이 이중 지급을 막는가
**부분적으로만. RLY-06의 10초 마진이 뚫려 있고, 새는 방향이 옛 모델과 반대다.**

**막힌 것**: 만료가 증액에서 해제로 바뀌어(`27504c2` diff `:313-321`) 멱등이 됐고 `hardBalance`를 늘리는 코드는 `confirmToHard` 하나뿐(`ledger.ts:213-222`)인데 릴레이어는 그것을 안 부른다.
- **RLY-04**: 자금 위험 **해소**(두 번째 tx는 `NONCE_ALREADY_USED`, 인덱서 멱등 스킵). 🟠→🔵
- **RLY-02·03의 재전송 자체**: 자금 위험 **해소**(예약 유지 재편성 → 어느 하나 성사 시 `consumeReservation`이 정확히 1회). 🔴→🟠

**안 막힌 것**: 새는 지점이 "잔액을 두 번 늘린다"에서 **"줄여야 할 때 안 줄인다"**로 옮겼을 뿐.
```
① 전송 → 응답 유실(RLY-02) 또는 180초 미채굴(RLY-03)
② failBatchAndRestoreBets → batchId=null, 예약 유지          [옳다]
③ deadline − 10초(RLY-06) → REJECTED + releaseReservation
     users.hardReserved −= A ,  hardBalance 그대로
④ 유령 tx가 deadline 이전 채굴 → 체인에서 A 유출 (sol:731 아직 거짓)
⑤ handleBetPlaced: bet.status !== QUEUED → return
     consumeReservation 미실행  ← 새는 지점
──────────────────────────────────────
   체인 −A  ·  DB ±0  →  A를 한 번 더 쓸 수 있다
```
**②가 반드시 필요하다.** 정상 `SUBMITTED` 동안은 `batchId ≠ null`이라 만료가 안 집는다. 즉 RLY-02·03은 자체로는 무해해졌지만 **RLY-06의 창으로 베팅을 밀어 넣는 운반책**이고, 셋이 합쳐질 때만 샌다. RLY-06은 이제 **뿌리가 아니라 유일한 출구다.**

**창 = 10초.** deadline 이후 채굴은 컨트랙트 거절(`sol:731-733`, `_tryUseNonce` 전이라 논스도 안 태움) + 인덱서 멱등 스킵 → 무해. **Sepolia 12초 블록 기준 약 1블록** — 무시 불가.

**막는 값 두 개**: ① 만료 판정 직전 `ChainPort.isNonceUsed`(`chain.port.ts:96`) — `_tryUseNonce`(`sol:737`)가 `_checkBet`보다 먼저라 성사·거절 어느 쪽이든 `true`. **인출이 이미 똑같이 한다**(`withdrawals.service.ts:424`) — 규약도 코드도 저장소 안에 있다. ② RLY-16 회수기 + RLY-01 `CONFIRMED` 전이(없으면 ⑤ 대신 "영원히 QUEUED + 예약 동결"로 떨어질 뿐 결과는 동일).

**이 누수는 현재 탐지 불가.** 대사 잡 없고, I4·I5는 `users.hardReserved = Σ bets.reservedHard`만 보므로 **`hardBalance` ↔ `balanceOf` 괴리를 정의상 볼 수 없다.**
