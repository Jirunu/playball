# [S15P21A503-352] 백엔드 전수 감사 — 결함 목록과 수정 계획

| 항목 | 내용 |
|---|---|
| **작성일** | 2026-09-10 |
| **기준 커밋** | `develop` `0e8b7c8` (감사 착수는 `6b17096`, §0-4 참조) |
| **범위** | `be/` 전체 — 209파일 35,921줄(생성물 제외) · 테스트 78파일 약 1,226건 |
| **발견** | 약 215건 — 🔴 30 · 🟠 57 · 🟡 65 · 🔵 47 (§3) |
| **상태** | **계획서. 코드는 한 줄도 바꾸지 않았다.** 확인 후 착수 |
| **주의** | 작성 시점의 작업 트리는 `chore/S15P21A503-423-txbatch-status-cleanup` 브랜치였고 `packages/shared/src/statuses.ts` 에 미커밋 변경이 있었다. **그 변경은 이후 머지됐다**(§0-5) |

---

## §0. 이 문서를 읽는 법

### 0-1. 발견 ID 접두사

| 접두사 | 영역 | 주요 대상 |
|---|---|---|
| `CHN-` | 체인 클라이언트 | `be/src/clients/` 포트·어댑터 |
| `RLY-` | 릴레이어 | `be/src/relayer/` |
| `IDX-` | 인덱서 코어·replay | `be/src/indexer/`(핸들러 제외) |
| `HND-` | 인덱서 도메인 핸들러 | `be/src/indexer/handlers/` |
| `FIN-` | 최종 확정 계층 | `finality.port.ts`, `MintFinalityService` |
| `BAL-` | 잔액·예약 원장 | `be/src/balance/ledger.ts` |
| `BET-` | 베팅 접수 | `be/src/modules/bets/` |
| `PT-` `WD-` | 충전·인출 원장 | `be/src/modules/point-transactions/` |
| `EVT-` | 베팅 이벤트 | `be/src/modules/betting-events/` |
| `RAF-` | 응모(래플) | `be/src/modules/raffle-events/` |
| `AUTH-` | 인증·인가 | `be/src/modules/auth/`, `common/auth/` |
| `CMN-` | 공통 인프라·users | `be/src/common/`, `modules/users/`, `bootstrap.ts` |
| `DB-` | 데이터 계층 | `be/prisma/` |
| `API-` | API 규약 준수 | `docs/api_convention.md` 대조 |
| `FEBE-` | FE ↔ BE 계약 | `fe/src/**/api/` ↔ BE DTO |
| `TST-` | 테스트 스위트 | `be/test/`, `*.spec.ts`, CI |

### 0-2. 심각도

| 표시 | 뜻 | 기준 |
|---|---|---|
| 🔴 | **치명** | 자금 손실·회계 불일치가 남거나, 시스템이 스스로 회복하지 못하고 멈춘다 |
| 🟠 | **중요** | 기능이 잘못 동작하고 사람이 DB를 손봐야 복구된다 |
| 🟡 | **품질** | 동작은 하나 일관성·문서·성능·유지보수에 문제가 있다 |
| 🔵 | **사소** | 오탈자·죽은 코드·주석 |

심각도는 **지금 이 코드가 실제로 만들 수 있는 결과**로 매겼다. "언젠가 문제가 될 수 있다"는 🟡 이하다.

### 0-3. 확인 수준

- **파일로 확인** — 코드를 직접 읽어 그 자리에 그것이 있음을 확인
- **코드 추적** — 여러 파일의 호출 관계를 따라간 결론. 조각은 확인했으나 조합은 미실행
- **추정** — 외부 라이브러리·DB 엔진 동작에 의존. 재현하지 않음

### 0-4. 🔴 기준선 주의 — 읽기 전에

감사는 `6b17096` 에서 시작했는데 **도는 동안 `develop` 이 121커밋 나갔다**(현재 `0e8b7c8`). 팀이 감사보다 빠르게 커밋해 전수 재감사를 반복하면 수렴하지 않는다. 그래서 이렇게 처리했다.

1. 🔴 항목은 **전부 현재 코드에서 직접 재확인**했다(§3-3 표에 확인 결과를 적었다)
2. 드리프트가 큰 영역은 재감사를 시도했고, 완료하지 못한 것은 **§10-2 에 감사 공백으로 명시**했다
3. 감사 중 **해결된 것은 부록 C** 에 이력으로 남기고 본문에서 뺐다

**착수 전에 해당 파일을 먼저 열어 확인하라.** 줄 번호는 `0e8b7c8` 기준이다.

### 0-5. 커밋 직전 드리프트 재확인 (`0e8b7c8` → `bcd6366`)

이 문서를 커밋하기 직전에 기준선과 현재 `develop` 을 다시 대조했다.
**감사 대상인 `be/src` 는 그 사이 한 줄도 바뀌지 않았다.**

| 경로 | 변경 | 내용 |
|---|---|---|
| `be/src/` 전체 | **변경 없음** | §3-3 의 🔴 30건과 인용 줄 번호가 **그대로 유효**하다 |
| `be/prisma/schema.prisma` | 주석 +9 | `-423` — `TxBatch` 영구 NULL 컬럼 3개의 이유 |
| `packages/shared/src/statuses*` | +45 −16 | `-423` |
| `fe/src/**` | +1,288 | 응모 화면 `-376`·`-377`·`-378`·`-379`. **`FEBE-` 항목은 재대조가 필요하다** |
| `ai/**` | — | `-428` (감사 범위 밖) |

`-423` 이 머지되면서 이 문서의 다음 서술이 갱신됐다.

- **§10-3 위험 2** — "`-423` 이 전제를 바꾸는 중" 이었던 것이 **확정**됐다. `SUBMITTED` 가 성공 경로의 종착이라는 사실이 선언·테스트·스키마 주석에 못 박혔다. 원인 C 의 0단계 합의는 이제 **움직이지 않는 전제** 위에서 하면 된다.
- **부록 A 죽은 코드** — `TX_BATCH_STATUSES.MINED`(RLY-13)는 **제거 완료**.
- **§3-3 `RLY-01` 은 여전히 유효하다.** `-423` 은 전이를 *추가*한 것이 아니라 **없는 전이의 선언을 지운** 것이다. 릴레이어에 종결 판정이 없다는 원인 C 자체는 그대로 남아 있다.

---

## §1. 왜 이 작업이 필요한가

### 1-1. 티켓 단위 리뷰가 구조적으로 놓치는 결함이 있다

이 저장소는 티켓마다 계획서와 결과 문서를 남긴다(계획 88 · 결과 85). 문서 품질은 높고 각 티켓은 자기 범위에서 옳다. **그런데 이번 감사의 🔴 대부분은 어느 한 티켓의 잘못이 아니다.**

가장 뚜렷한 예를 들면 — `charge-mint.worker.ts:53-56` 은 이렇게 적어 두었다.

> 뒤의 둘(`CHAIN_UNREACHABLE`·`NONCE_CONFLICT`)은 `PAID` 로 남겨 1차 통과가 다시 보내게 한다 — `FAILED` 로 확정해 버리면 그 통과가 집지 않아 **결제는 됐는데 포인트가 없는 상태로 굳는다.**

**정책이 정확하다.** 담당자는 실패 모드를 알고 올바른 방어를 설계했다. 그런데 그 방어가 무력하다 — `be/src/clients/chain/adapters/rpc-admin-tx.adapter.ts:102-103` 의 `mapEthersError` 가 **노드 다운을 `REVERTED` 로 분류**하고, `REVERTED` 는 `FAIL_LEDGER_ON` 에 들어 있기 때문이다.

같은 구조가 네 곳에서 반복된다. 인출은 `RESTORE_ON`, 이벤트 생성은 `DISCARD_PENDING_ON`, 릴레이어는 배치 실패 처리. **네 담당자 모두 자기 범위에서 합리적으로 판단했고, 어긋난 것은 "REVERTED 가 무엇을 뜻하는가"라는 계약이다.** 그 계약을 검토할 자리가 티켓 단위 리뷰에는 없다.

### 1-2. 잔액 모델이 두 번 바뀌었고 코드·문서·테스트가 세대별로 섞여 있다

1. **즉시 차감** — 접수 시 `pointBalance` 를 깎고 거절되면 환불
2. **예약**(ADR-0009, `-355`) — 컬럼을 4칸으로 나누고 접수는 **차감이 아니라 예약**
3. **Soft 라이브**(`-356`·`-357`) — 결제 검증 시 Soft 지급, 체인 최종 확정 후 Hard 전환. **감사 도중에 착지했다**

전환 자체는 잘 설계됐고 마이그레이션에 자기검증까지 붙였다. 문제는 **낡은 세대의 서술이 남아 있다**는 것이다. Swagger 가 "즉시 차감"이라 말하고, `be/src/relayer/README.md` 가 *"가예치 포인트를 즉시 환불합니다"* 라고 말하고(새 모델에 환불이라는 동작 자체가 없다), 테스트 주석이 *"잔액은 이미 복구됐다"* 를 근거로 **차감을 건너뛰는 것**을 정답으로 고정한다.

3세대 착지로 더 나빠졌다. 이전 감사가 *"`grantSoft` 호출자가 없어 `softBalance` 는 항상 0이라 도달 불가"* 를 근거로 심각도를 낮춘 판정들이 있는데 **그 전제가 깨졌다.**

### 1-3. 불변식을 강제하는 층이 앱 코드 하나뿐이다

ADR-0009 는 회계 불변식 I1~I9 를 정의했다. 그런데 **`be/prisma/migrations/` 전체에 `CHECK` 제약이 0건이다**(파일로 확인). `softReserved ≤ softBalance` 같은 기본 불변식조차 DB 가 보지 않는다.

잔액 갱신 문장은 대부분 `$executeRaw` — 타입 검사 밖이다. 감산에 하한 조건이 없어 예약 칸이 어긋나면 잔액이 **조용히 음수가 된다.** 예외가 안 나므로 회계가 갈라진 뒤에도 모른다. 잔고 대사 잡도 없다.

즉 회계 정확성이 **"모든 갱신 경로가 `balance/ledger.ts` 를 지난다"** 하나에 걸려 있는데, 그 규칙을 어긴 곳이 이미 둘이고(`indexer/handlers/claim.ts:144`, `modules/bets/bets.service.ts:579-580`) `.dependency-cruiser.cjs` 는 원리적으로 그것을 잡지 못한다 — 모듈 그래프만 보고 컬럼 사용은 못 본다(설정 파일 자신이 그렇게 적어 두었다).

**그리고 원장 자체에 구멍이 하나 있다.** `ledger.ts` 의 `consumeReservation('BET')` 은 `hardBalance`·`hardReserved` 만 줄이고 `users.softReserved` 를 건드리지 않으면서 `bets.reservedSoft` 는 0 으로 덮는다(파일로 확인). `reservedSoft > 0` 인 베팅이 확정되면 **`users.softReserved` 가 영구히 고아가 된다.**

### 1-4. 테스트가 결함을 정답으로 고정하고 있다

먼저 사실 하나를 바로잡는다. `docs/SETUP.md` §8 은 *"`be` 통합·e2e 는 CI 에서 돌지 않는다"* 고 적었는데 **틀렸다.** `infra/jenkins/Jenkinsfile.be.ci:102` 가 `postgres:16-alpine` 을 띄우고 `:130` 이 `pnpm --filter be test:e2e` 를 실행한다(파일로 확인). 단위 약 646건 · 통합/e2e 약 580건이 실제로 돈다.

**진짜 문제는 커버리지가 아니라 방향이다.** 버그를 정답으로 잠근 테스트가 다섯 건 나왔다.

| 테스트 | 무엇을 정답으로 고정하는가 |
|---|---|
| `indexer/handlers/bet.spec.ts:275-285` | REJECTED 행에 확정 로그가 오면 **차감을 건너뛴다**. 근거 주석 *"잔액은 이미 복구됐다"* 는 ADR-0009 이후 거짓 |
| `indexer/handlers/transfer.spec.ts:357` | `it('경고를 남기지 않는다 — 이상 상황이 아니다')`. ADR-0009 가 *"인덱서 대사 경고로 탐지한다"* 고 약속한 그 경고의 **부재** |
| `clients/chain/adapters/rpc-admin-tx.adapter.spec.ts:66-70` | `it('모르는 코드는 REVERTED 로 떨어뜨린다')` — `undefined` 까지. §1-1 오분류를 *"의도된 안전한 기본값"* 으로 서술 |
| `relayer/relayer.service.spec.ts:222` | 성공 영수증에 상태 전이가 없음 |
| `test/my-page-history.e2e-spec.ts:429` | 픽스처 `closesAt` 이 **이미 과거**인데 `raffleStatus === 'OPEN'` 단언. 절대 시각 픽스처라 시간이 지나며 의미가 뒤집혔다 |

여기에 둘이 겹친다. **실제 어댑터를 검증하는 유일한 3개 스펙(29건)이 CI 에서 전량 스킵된다** — `CHAIN_E2E_*` 가 `.env.test` 에도 Jenkinsfile 에도 없어 `describe.skip` 으로 떨어지고 **스킵이 성공과 구분되지 않는다.** `mapEthersError` 의 실제 분류를 볼 수 있는 자리가 거기다. 그리고 **잔액 불변식 I1~I9 전수 검사 헬퍼가 있는데**(`test/balance-ledger.integration-spec.ts:206-252`) **그 파일 밖에서 아무도 부르지 않는다.**

---

## §2. 감사 방법과 범위

### 2-1. 수행 방식

21개 영역으로 나누어 병렬로 읽었다. 나눈 기준은 폴더가 아니라 **"한 사람이 일관되게 판단할 수 있는 단위"** 다. 인덱서를 코어·replay 와 도메인 핸들러로 나눈 것이 예다 — 앞은 순서·원자성·커서, 뒤는 도메인 규칙이라 판단 근거가 다르다.

**교차 검증**을 걸었다. 한 영역에서 확정된 사실을 다음 영역의 입력으로 넘겨, 각 영역이 **자기 도메인에서의 결과**를 판정하게 했다. §1-1 이 이 방식으로 드러났다 — 어댑터 감사가 원인을, 충전·인출·이벤트·릴레이어 감사가 각자의 결말을 독립적으로 찾아냈고 넷을 합쳐야 심각도가 보였다.

### 2-2. 읽기 전용 제약

| 하지 않은 것 | 이유 |
|---|---|
| 코드·문서 수정 | 계획서 확인 전에는 손대지 않는다 (`claude-work-rule`) |
| `pnpm test` · `lint` · `typecheck` · `build` | 감사 중 실행하지 않았다. 인용한 테스트의 통과 여부는 미확인 |
| 서버·노드·DB 기동, 실제 HTTP 왕복 | 재현 실험 없음 |
| `prisma migrate diff` · `validate` | 11개 SQL 을 손으로 누적 재구성해 대조 |
| `EXPLAIN ANALYZE` | 인덱스 판정은 정의와 질의 형태의 정적 대조 |
| 부하·동시성 실측 | 경합 시나리오는 전부 코드 추적 |

### 2-3. 범위 밖

- **AI 파트(`ai/`)** — 별도 패키지 매니저·별도 담당 (`CLAUDE.md` §3)
- **FE 내부 구현** — FE↔BE **계약 정합**만. 컴포넌트·상태관리는 보지 않았다
- **인프라(`infra/`)** — CI 가 테스트를 돌리는지만 확인
- **컨트랙트 내부 로직** — BE 와 맞물리는 표면(시그니처·이벤트·산식·논스)만
- **`be/src/generated/`** — 생성물

### 2-4. 보증하지 않는 것

- **"여기 없는 것은 문제가 없다"를 뜻하지 않는다.** 읽어서 찾을 수 있는 것만 찾았다
- 성능 판정은 전부 정적 추론이다
- 동시성 판정은 PostgreSQL 격리 수준 동작에 대한 이해에 의존한다
- 기준선이 계속 움직인다 (§0-4). **감사를 완료하지 못한 영역이 있다 — §10-2**

---

## §3. 한눈에 보기

### 3-1. 영역별 발견 수

집계는 근사값이다(보고서 형식이 영역마다 달라 자동 집계가 일부를 놓친다). 정확한 목록은 각 영역 원본에 있다(부록 E).

| 영역 | 🔴 | 🟠 | 🟡 | 🔵 | 합 |
|---|---|---|---|---|---|
| `CHN-` 체인 클라이언트 | 5 | 7 | 4 | 2 | 18 |
| `RLY-` 릴레이어 | 5 | 7 | 4 | 3 | 19 |
| `TST-` 테스트 | 6 | 7 | 1 | 0 | 14 |
| `CMN-` 공통·users | 0 | 5 | 9 | 4 | 18 |
| `FEBE-` FE↔BE | 1 | 6 | 7 | 2 | 16 |
| `DB-` 데이터 계층 | 1 | 4 | 6 | 4 | 15 |
| `BET-` 베팅 접수 | 0 | 2 | 8 | 8 | 18 |
| `IDX-` 인덱서 코어 | 2 | 3 | 5 | 4 | 14 |
| `HND-` 인덱서 핸들러 | 1 | 5 | 4 | 4 | 14 |
| `FIN-` 최종 확정 | 2 | 2 | 6 | 4 | 14 |
| `BAL-` 잔액 원장 | 1 | 3 | 6 | 3 | 13 |
| `PT-`/`WD-` 충전·인출 | 4 | 3 | 5 | 4 | 16 |
| `RAF-` 응모 | 0 | 2 | 5 | 7 | 14 |
| `API-` 규약 | 0 | 8 | 8 | 5 | 21 |
| `AUTH-` 인증·인가 | 0 | 2 | 4 | 5 | 11 |
| `EVT-` 베팅 이벤트 | 1 | 1 | 4 | 5 | 11 |
| **합계** | **~30** | **~57** | **~65** | **~47** | **~215** |

### 3-2. 판정 요약

- **권한 우회는 없다.** 전역 기본 잠금이 실제로 작동하고, `role` 을 토큰이 아니라 매 요청 DB 에서 읽어 강등·삭제·로그아웃이 즉시 반영되며, 관리자 라우트 7개가 클래스 단위 가드로 빠짐없이 덮여 있다. 인출 등 주요 자산 변경 API 또한 토큰(`req.user.id`)에서 `userId`를 직접 추출하여 BOLA(Broken Object Level Authorization) 위험이 없다. 단, 전역 Rate Limiting 이 부재하여 DoS 위험(CMN-01)은 상존한다.
- **동시성 제어가 안전하게 설계되어 있다(CON-01).** `reserveForWithdraw`는 조건부 UPDATE 단일 쿼리로 원자성을 보장하며, `reserveForBet` 역시 CTE 와 `FOR UPDATE` 행 잠금으로 경합 조건을 안전하게 방어하고 있어 잔액 초과 차감이나 이중 예약 위험이 없다(코드 확인).
- **EIP-712 3종이 컨트랙트와 정확히 일치한다**(필드명·순서·타입·도메인 — 파일로 확인). 서명 거절 위험 없음.
- **정산 산식이 컨트랙트와 비트 단위로 같다.** `settle.ts` 는 `rake` 를 재계산하지 않고 온체인 이벤트 값을 쓰며 int64 범위 가드(`poolsFitColumn`)까지 있다.
- **🔴 30건 중 20건이 근본 원인 5개에서 갈라져 나온다**(§4). 원인 5개를 고치면 그 20건이 함께 낫는다.

### 3-3. 🔴 전수 — 현재 코드 재확인 결과

| ID | 한 줄 | 근본 | 재확인 |
|---|---|---|---|
| **CHN-01** | `mapEthersError` 의 `default:` 가 전송 계층 오류를 "온체인 되돌림"으로 확정 | **A** | ✅ `rpc-relayer-tx.adapter.ts:100-101`, `rpc-admin-tx.adapter.ts:102-103` |
| **CHN-02** | `eth_call`·`estimateGas` 의 **모든** JSON-RPC 오류가 `CALL_EXCEPTION` → Amoy 레이트리밋이 "체인이 거절"로 굳음 | **A** | ethers 6.17 소스 확인 |
| **CHN-03** | `broadcast()` 는 `eth_sendRawTransaction` **성공 후에도** 실패할 수 있는데 그 실패가 `REVERTED` | **A** | ethers 소스 확인 (`Promise.all` 동반 조회) |
| **PT-01** | 노드 다운 오분류 → 충전 줄 `FAILED` 확정 → 재전송 후보에서 영구 제외 | **A** | ✅ `charge-mint.worker.ts:57-60` `FAIL_LEDGER_ON` |
| **WD-02** | 오분류 + `restore()` 가 `FAILED` 확정 → 나중에 소각돼도 `consumeReservation` 미실행 | **A** | ✅ `withdrawals.service.ts` `RESTORE_ON` |
| **EVT-01** | 오분류로 대기 메타데이터 **삭제** → 온체인엔 있고 DB엔 없는 이벤트, replay 불가 | **A** | ✅ `betting-events.service.ts:86-89` |
| **CHN-04** | `isNonceUsed` 에 `blockTag` 없음 → 멤풀 tx 를 "안 나갔다"로 답함 | **B** | ✅ `chain.port.ts:96-100` |
| **WD-03** | 위 판정으로 복구가 예약을 풀어 줌 → 뒤늦은 소각과 어긋남 | **B** | 코드 추적 |
| **RLY-17** | 만료 해제 뒤 유령 tx 착지 → `hardBalance` 가 안 줄어듦. **예약 모델이 이중 지급을 막지 못하는 유일한 창(10초)** | **B**+**C** | 코드 추적 |
| **RLY-01** | `SUBMITTED → CONFIRMED` 전이가 코드에 없음 | **C** | ✅ `grep CONFIRMED be/src/relayer/` → README 2건이 전부 |
| **RLY-16** | `batchId ≠ null` 인 QUEUED 베팅 회수 경로 없음 → 예약 영구 동결 | **C** | 코드 추적 |
| **BAL-01** | `consumeReservation('BET')` 이 `users.softReserved` 를 정산하지 않으면서 `bets.reservedSoft` 는 0 으로 덮음 → **I4 영구 붕괴** | **D** | ✅ `ledger.ts:435-453` 직접 확인 |
| **HND-01** | REJECTED 행에 확정 로그가 오면 차감할 **코드 경로 자체가 없다** | **D** | 코드 추적 |
| **HND-04** | `claim.ts` 가 잔액 4칸을 직접 씀 — `ledger.ts` 에 대응 함수 부재(계약 구멍) | **D** | ✅ `claim.ts:144` |
| **DB-01** | 잔액·예약 칸에 **CHECK 제약 0건** | **E** | ✅ 마이그레이션 전체 0건 |
| **WD-01** / **DB-04** / **HND-06** | `point_transactions` 에 `(userId,nonce)` UNIQUE 없음 → 같은 논스 두 줄 → `updateMany` P2002 → **인덱서 커서 영구 정지** | **E** | ✅ `schema.prisma` 확인 |
| **CHN-05** | `deployedChecks` 가 **거부된 프로미스를 영구 캐시** → `eth_getCode` 한 번 실패로 인덱서 영구 정지 | — | ✅ `rpc-chain.adapter.ts:203,221-229` |
| **HND-07** | `settle.ts` 배당액 산출(`payoutAmount`) 시 `MAX_BIGINT` 초과 검사 누락 → 오버플로우 발생 시 인덱서 틱 전체 롤백 및 커서 영구 정지 | **E** | ✅ `settle.ts:149` (신규 발견) |
| **IDX-01** | replay 가 잔액 4칸·예약 2칸을 **재구축하지 못한다** — ADR-0002 의 "원장만으로 재구축"이 잔액 전면에서 불성립 | — | 코드 추적 |
| **IDX-02** / **CMN-04** | `INDEXER_START_BLOCK` 스키마 기본값이 1 — 퍼블릭 체인에서 오설정하면 **에러도 로그도 없이** 인덱서가 수십 시간 공회전 | — | ✅ `env.schema.ts:61`. `.env.example:206` 에 Amoy 값 `47108374` 는 적혀 있음 |
| **FIN-01** | 재조직으로 tx 가 다른 블록에 재포함되면 그 충전이 **영구히 확정되지 않음** | — | ✅ `mint-finality.service.ts:193-201` 확인 |
| **FIN-02** | REORGED·영구 UNKNOWN 줄이 20칸 FIFO 창을 **전역으로** 막아 모든 사용자의 확정이 멈춤 | — | ✅ `mint-finality.service.ts:84-145` `take: 20` 블로킹 확인 |
| **TST-01** | `bet.spec.ts:275-285` 가 HND-01 을 정답으로 고정 (역방향 잠금) | **D** | ✅ |
| **TST-02** | BAL-01 을 검출하는 테스트가 없음 | **D** | ✅ |
| **TST-03** | `my-page-history.e2e-spec.ts:429` 가 마감된 응모를 `OPEN` 으로 고정 (역방향 잠금) | — | ✅ 픽스처 `closesAt` 이 과거 |
| **TST-04** | `rpc-admin-tx.adapter.spec.ts:66-70` 이 CHN-01 을 정답으로 고정 (역방향 잠금) | **A** | ✅ |
| **TST-05** | `transfer.spec.ts:357` 이 대사 경고 부재를 정답으로 고정 (역방향 잠금) | — | ✅ |
| **TST-06** | 실어댑터 검증 3스펙 29건이 CI 에서 전량 스킵, **스킵이 성공과 구분되지 않음** | **A** | ✅ `.env.test` 에 `CHAIN_E2E` 0건 |
| **RLY-02** | 배치 실패 시 `failure` 를 보지 않고 무조건 되돌림 → RLY-17 의 운반책 | **A**+**C** | 코드 추적 |

---

## §4. 근본 원인 — 하나를 고치면 여럿이 낫는 것

### 원인 A. `mapEthersError` 에 "모른다"가 없다 → 🔴 8건

**무엇이 문제인가.** 실패 타입이 넷뿐이고(`REVERTED`·`INSUFFICIENT_GAS_FUNDS`·`CHAIN_UNREACHABLE`·`NONCE_CONFLICT`) 전부 *"무슨 일이 일어났는지 안다"* 를 전제한다. 실제 실패의 상당수는 *"모른다"* 인데 그 자리가 없으니 `default:` 가 **가장 단정적인 값**으로 떨어진다. 방향이 정반대다.

ethers 6.17 소스로 확인한 세 경로:
1. **소켓 오류를 감싸지 않는다**(`utils/geturl.ts:122`). Node 의 `ECONNREFUSED`/`ECONNRESET`/`ENOTFOUND` 가 원본 그대로 올라와 ethers `ErrorCode` 16종 어디에도 안 걸린다 → `default`
2. **`eth_call`/`estimateGas` 의 모든 오류를 `CALL_EXCEPTION` 으로 만든다**(`provider-jsonrpc.ts:1012-1023`). 진짜 revert 인지는 `error.data` 유무로만 갈린다
3. **`broadcastTransaction` 이 `Promise.all` 로 `eth_blockNumber` 를 동반 호출한다**(`abstract-provider.ts:1134`). **tx 가 멤풀에 들어간 뒤에도** 부수 조회 실패로 던진다

**왜 값싸게 고쳐지는가.** 소비처 셋이 전부 `Set.has(failure)` 또는 `=== 'REVERTED'` 형태이고 **프로덕션에 exhaustive `switch` 가 하나도 없다**(전수 검색). 실패 타입에 `'UNKNOWN'` 을 추가하고 `default` 를 그리로 보내면 **호출자 코드를 한 줄도 안 고치고** 세 곳이 함께 낫는다.

| 소비처 | 판정 코드 | `UNKNOWN` 이 오면 |
|---|---|---|
| `charge-mint.worker.ts:57,379` | `FAIL_LEDGER_ON.has(failure)` | 집합에 없음 → `PAID` 유지 → 재전송이 집는다 ✅ PT-01 |
| `withdrawals.service.ts:96,562` | `RESTORE_ON.has(failure)` | 집합에 없음 → `REQUESTED` 잔류 → 복구가 판별 ✅ WD-02 |
| `betting-events.service.ts:86,952` | `DISCARD_PENDING_ON.has(failure)` | 집합에 없음 → 대기 메타 **보존** ✅ EVT-01 |
| 세 서비스의 `failure === 'REVERTED'` | — | 거짓 → 502 `CHAIN_SEND_FAILED` ✅ |

**해소되는 것**: CHN-01 · CHN-02 · CHN-03 · PT-01 · WD-02 · EVT-01 · RLY-02(부분) · TST-04

### 원인 B. `isNonceUsed` 가 `latest` 고정 → 🔴 3건

`chain.port.ts:96-100` 에 `blockTag` 파라미터가 없다. 같은 파일의 `previewOdds` 는 **기본값 없이 강제**하면서 이쪽만 없다. 그래서 멤풀에 떠 있는 tx 는 비트가 안 켜져 `false` 를 받고, 복구 루틴이 그것을 *"전송되지 않았다"* 로 읽어 예약을 풀어 준다.

`env.schema.ts` 주석은 *"논스 조회가 판정을 확정한다 … 틀려도 조용한 오작동으로 이어지지 않는다"* 라고 적었는데 **`latest` 인 한 그 답은 확정적이지 않고, 틀렸을 때의 결과가 정확히 조용한 오작동이다.**

**해소되는 것**: CHN-04 · WD-03 · RLY-17(부분)

### 원인 C. 릴레이어에 종결 판정이 없다 → 🔴 3건

`SUBMITTED → CONFIRMED` 전이가 코드에 없다(README 에만 있다). 배치가 영원히 `SUBMITTED` 로 남고, `batchId ≠ null` 인 QUEUED 베팅을 회수하는 경로도 없어 **예약이 영구 동결**된다. 새 모델에서는 이것이 `users.hardReserved` 를 영구히 높게 남겨 **가용 베팅액과 가용 인출액을 동시에 깎는다.**

⚠️ **판단 필요.** 진행 중인 티켓 `-423` 이 `TX_BATCH_STATUSES` 에서 `MINED`·`CONFIRMED` 를 제거하며 *"`SUBMITTED` 가 성공 경로의 종착"* 으로 문서화하고 있다. 그러면 RLY-01 의 성격이 "누락"에서 "설계"로 바뀐다. **그 경우에도 RLY-16(회수 경로 부재)은 남는다** — 종착이 `SUBMITTED` 라면 성공한 배치를 복구 대상에서 빼는 다른 수단이 필요하다. `-423` 담당자와 합의가 선행돼야 한다.

**해소되는 것**: RLY-01 · RLY-16 · RLY-17(나머지) · TST-07

### 원인 D. 원장 계약에 구멍이 있다 → 🔴 4건

`balance/ledger.ts` 의 8개 함수가 필요한 동작을 다 덮지 못한다.

1. **`consumeReservation('BET')` 이 Soft 를 정산하지 않는다**(파일로 확인). `hardBalance`·`hardReserved` 만 줄이고 `users.softReserved` 는 그대로 둔 채 `bets.reservedSoft` 를 0 으로 덮는다 → **I4 영구 붕괴.** Soft 가 라이브가 되면서 실제로 도달 가능해졌다
2. **"확정 수령 증액"에 해당하는 함수가 없다.** 그래서 `claim.ts:144` 가 직접 `hardBalance` 를 증액한다 — 실수가 아니라 **계약 구멍**이다
3. **"예약 없는 확정 차감"이 없다.** HND-01 의 시나리오(예약이 이미 풀린 뒤 확정 로그 도착)에서 잔액을 줄일 코드 경로가 저장소에 존재하지 않는다

**해소되는 것**: BAL-01 · HND-01 · HND-04 · TST-01 · TST-02

### 원인 E. DB 가 불변식을 하나도 강제하지 않는다 → 🔴 3건

마이그레이션 11개 전체에 `CHECK` 제약 0건. `point_transactions` 에 `(userId, nonce)` UNIQUE 도 없다(`bets` 에는 `@@unique([walletAddress, nonce])` 가 있는데 인출만 빠졌다). 후자는 같은 논스 두 줄을 허용하고, `withdraw.ts` 의 `updateMany` 가 두 줄에 같은 `(chainId,txHash,logIndex)` 를 쓰려다 **P2002 → 인덱서 틱 전체 롤백 → 커서 영구 정지**로 이어진다.

⚠️ **트레이드오프를 밝힌다.** 정책 문서 `-354` §3-1 은 *"①②③ 사이의 중간 상태는 I1·I9 가 깨져 있는 것이 정상"* 이라고 적었다. 일반 CHECK 는 문장 단위로 즉시 평가되므로 그 중간 상태에서 걸린다. PostgreSQL 은 CHECK 의 `DEFERRABLE` 을 지원하지 않으므로, **`>= 0` 부분만 즉시 CHECK 로 넣고 상한(`<= balance`)은 넣지 않는 것**이 현실적이다. `>= 0` 만으로도 음수 전파는 전부 막힌다.

**해소되는 것**: DB-01 · WD-01 · DB-04 · HND-06 · HND-05(부분)

---

## §5. 🔴 상세 — 근본 원인 밖의 것

원인 A~E 로 설명되는 항목은 §4 에 있다. 여기는 독립적인 것만 적는다.

### CHN-05 🔴 `deployedChecks` 가 거부 프로미스를 영구 캐시

**위치** `be/src/clients/chain/adapters/rpc-chain.adapter.ts:203`, `:221-229`

```ts
private readonly deployedChecks = new Map<string, Promise<void>>();
...
let check = this.deployedChecks.get(key);
if (check === undefined) {
  check = this.assertContractDeployed(address);   // 거부돼도 그대로 저장된다
  this.deployedChecks.set(key, check);
}
await check;                                       // 이후 모든 틱이 같은 거부를 받는다
```

네트워크 순간 장애 한 번이면 거부 프로미스가 Map 에 박히고 **프로세스 재시작 전까지 `getEvents` 가 영원히 같은 오류를 던진다.** 커서가 전진하지 않고 스케줄러는 매 틱 같은 실패를 반복한다. Amoy 공개 RPC 는 레이트리밋으로 `eth_getCode` 를 거절하는 것이 정상 운영 범위 안이라 **배포 완료된 지금 실현 확률이 높다.**

**수정** `catch` 에서 캐시를 지우고 다시 던진다 — 성공 캐시는 유지되고 실패만 재시도 가능해진다. 5줄.

**확인 수준** 파일로 확인.

### IDX-01 🔴 replay 가 잔액을 재구축하지 못한다

`resetProjections` 가 비우는 것은 `betting_options`(전부)와 참여·AI 없는 `betting_events` 뿐이다. **잔액 4칸도 예약 2칸도 비우지 않는다.**

`-355` 이후 잔액이 실제로 움직이는 자리가 인덱서 핸들러 안으로 들어왔는데, 그 값은 **원장에서 파생되지 않는다.** Soft 는 결제 검증이, 예약은 접수 API 가, 충전 Hard 는 `HANDLERS` 밖의 `MintFinalityService` 가 만든다.

**지금 replay 를 돌리면 잔액이 두 배가 되지도, 사라지지도 않는다.** 잔액을 지키는 게이트가 전부 replay 가 손대지 않는 테이블(`bets.status`, `bets.claimedAt`, `point_transactions.status`, 좌표 유니크, `mileage_grants`)에 있기 때문이다. **문제는 그 무해함이 구조적 보장이 아니라 `resetProjections` 두 줄이 좁게 유지되고 있다는 우연에 걸려 있다는 것이다.** 누군가 *"bets 도 재구축하자"* 며 목록을 넓히는 순간 모든 `Claimed`·`Refunded` 의 증액이 두 번 반영되고, **예외가 나지 않는다.**

**진짜 위험은 판단이다.** 운영자가 ADR-0002 §결과·`ARCHITECTURE.md`·`replay/README.md` 를 믿고 replay 를 재구축 수단으로 쓰면 **아무것도 복구되지 않은 DB 를 "복구됐다"고 판정한다.** `ReplayResult` 어디에도 그 사실이 안 나온다.

**수정** 코드가 아니라 **문서와 경보**다. ① `resetProjections` JSDoc·`replay/README.md`·ADR-0002 §제약에 *"잔액 4칸·예약 2칸은 replay 범위 밖 — 지우지도 만들지도 않는다"* + *"목록을 넓히면 `Claimed` 가 이중 반영된다"* 를 명시 ② `ReplayResult` 에 그 사실을 드러내는 필드 또는 종료 로그 한 줄.

### FIN-01 · FIN-02 🔴 최종 확정이 멈추는 두 경로

**위치** `be/src/indexer/mint-finality.service.ts:84-145`, `:178-207`

`MintFinalityService.tick()` 은 `take: SCAN_BATCH_SIZE (20)` 건의 대기 충전 줄(`direction: CHARGE, status: PAID`)을 `createdAt: 'asc'` 로 읽어 블록 최종성을 판정한다.

- **FIN-01 (재조직 후 영구 미확정)**: `finality.check()` 가 `REORGED` 를 반환할 때, 트랜잭션의 상태를 변경하지 않고 단순 `return` 한다(`mint-finality.service.ts:193-202`). 온체인 트랜잭션이 재조직되어 다른 블록에 재포함 채굴되더라도, 충전 줄은 고아 블록 시절의 관측 좌표(`ChainEvent`)를 계속 참조하므로 스스로 확정으로 복구되지 못한다.
- **FIN-02 (20칸 FIFO 전역 블로킹)**: `REORGED` 나 일시적 RPC 장애로 인한 `UNKNOWN` 판정 시 충전 줄의 상태를 전혀 바꾸지 않고 반환하므로, 해당 줄들은 영원히 `status: PAID` 로 남는다. `orderBy: { createdAt: 'asc' }` 정렬로 인해 매 틱마다 이 줄들이 20개 슬롯을 선점하게 되며, **문제 줄이 20건 누적되면 이후 생성된 모든 정상 충전 건의 최종 확정이 전역으로 정지된다.**

**수정**
1. `REORGED` 판정 시 전용 임시 상태로 분리하거나 `updatedAt` 갱신 및 백오프 쿼리 조건을 도입해 FIFO 큐 선두를 정상 건에 양보하도록 개선.
2. 재조직된 트랜잭션이 캐노니컬 체인의 새 이벤트 좌표를 재연결하거나 충전 복구 워커가 재전송을 판단하도록 상태 연계.
3. `UNKNOWN` 판정 시 연속 실패 카운터 및 지연 시간을 두어 일시적인 단일 노드 오류가 큐 전체를 마비시키지 않도록 격리.

**확인 수준** 파일 및 코드 추적으로 직접 재확인 완료 (최신 기준선).

---

## §6. 🟠 주요 — 묶어서 볼 것

전체 목록은 부록 A 에 있다. 여기는 **함께 고쳐야 값이 나오는 묶음**만 적는다.

### 6-1. Amoy 이관이 드러낼 것들 (배포는 이미 끝났다)

`contracts/deployments/80002.json` 이 존재한다 — 가정이 아니라 실재다.

| ID | 내용 |
|---|---|
| CHN-08 | 재시도·타임아웃이 어댑터에도 호출자에도 없다. **ethers 기본 300초**가 사실상의 정책. 정체된 노드 하나가 워커 틱을 5분 잡는다 |
| CHN-09 | `getEvents` 가 `eth_getLogs` 응답 상한에 대응하지 않는다. 거절되면 **매 틱 같은 범위를 재시도하며 영원히 실패** |
| CHN-10 | `previewOdds` 가 선택지당 1콜 — 목록 한 페이지가 `eth_call` 수십 건. 배치 상한에 걸리면 배당률이 통째로 사라진다 |
| CMN-04 | `INDEXER_START_BLOCK` 오설정을 스키마가 잡지 않는다 |
| CHN-07 | 릴레이어 `NonceManager` 싱글턴 + 실패 시 `reset()` 이 동시 전송의 논스를 겹치게 한다 |
| FIN-04 | 판정 입력이 `latest` + 확인 수 5뿐 — Polygon Amoy 에서 유효하지 않다 |

### 6-2. 회계 정확성을 눈에 보이게 만드는 것

| ID | 내용 |
|---|---|
| TST-09 | I1~I9 전수 검사 헬퍼가 **파일 하나 안에만 산다.** 잔액을 만지는 다른 12개 테스트가 안전망 밖 |
| HND-10 / TST-05 | ADR-0009 가 약속한 **인덱서 대사 경고가 미구현**이고 그 부재가 테스트로 잠겨 있다 |
| CMN-10 | `.dependency-cruiser.cjs` 는 컬럼 위반을 **원리적으로 못 잡는다.** ESLint `no-restricted-syntax` 가 맞는 도구 |
| CMN-02 | 5xx 에서 `details` 가 **응답에는 실리고 로그에는 안 실린다** — 가스 고갈과 RPC 다운을 로그만으로 구분할 수 없다 |

### 6-3. 인가·노출

| ID | 내용 |
|---|---|
| CMN-01 | `/users/:userId` 소유권 검사가 **컨트롤러마다 손으로 붙이는 opt-in.** 지금은 5곳 전부 붙어 있어 구멍이 없으나, 여섯 번째를 만들며 한 줄 빠뜨리면 BOLA |
| CMN-03 | 오분류로 인해 ethers 원문이 **4xx 응답 본문**에 실릴 수 있다(내부 호스트·포트) |
| AUTH-01 | 조작된 논스 `exp` 로 **비인증** `POST /auth/sign-up` 이 500 |
| AUTH-02 | `scryptSync` 가 이벤트 루프를 동기 블로킹. 공개 로그인 + 레이트리밋 부재와 겹쳐 CPU 소진형 DoS |

### 6-4. FE 가 이미 기다리고 있는 것

| ID | 내용 |
|---|---|
| FEBE-02 | `/point-transactions` 가 `BURNED` 를 주면 FE 파서가 **목록 전체를 throw**. 지금은 FE 가 `direction=CHARGE` 를 붙여 안 터진다 |
| FEBE-04 | `aiSummary` 를 BE 가 **어디서도 내려주지 않는다** — 정산 요약이 http 모드에서 죽어 있음 |
| FEBE-05 | 정산 근거 3종·마일리지가 응답에 없어 화면 칸이 상시 빈다 (티켓 `-407`·`-408` 진행 중) |
| FEBE-06 | BE 가 주는 `pendingFinalization` 을 FE 확정 화면이 버린다 → 같은 이벤트에 확정 요청 2회 |
| FEBE-07 | 202 뒤 폴링 규약이 **관리자 화면에만 없다** |

---

## §7. 수정 계획 — 무엇을 어떤 순서로

**설계 원칙: 뿌리부터, 그리고 각 단계가 다음 단계를 안전하게 만드는 순서로.**

### 0단계 — 착수 전 합의 (코드 없음)

| 결정할 것 | 왜 먼저인가 |
|---|---|
| **`-423` 이 `SUBMITTED` 를 성공 종착으로 확정하는가** | 원인 C 의 수정 방향이 정반대로 갈린다. 확정이면 RLY-01 은 "설계"가 되고 RLY-16 만 남는다 |
| **CHECK 제약을 `>= 0` 만 넣는가** | 정책 `-354` §3-1 의 중간 상태 허용과 충돌한다. 상한까지 넣으려면 `CONSTRAINT TRIGGER` 가 필요 |
| **`AdminTxFailure` 에 `UNKNOWN` 을 추가하는가** | 1단계 전체가 여기 걸려 있다 |

### 1단계 — 뿌리 A·B (🔴 11건 해소)

**이 단계만으로 자금 위험의 절반이 사라진다. 호출자 코드는 안 바꾼다.**

1. `AdminTxFailure`·`RelayerTxFailure` 에 `'UNKNOWN'` 추가
2. `mapEthersError` 를 `clients/chain/adapters/ethers-error.ts` 하나로 합치고(현재 두 파일에 문자 단위 복제) 다음을 적용
   - Node 소켓 코드(`ECONNREFUSED`·`ENOTFOUND`·`EAI_AGAIN` …) → `CHAIN_UNREACHABLE`
   - `CALL_EXCEPTION` → `error.data` 가 hex 면 `REVERTED`, 아니면 `UNKNOWN`
   - `default:` → `UNKNOWN`
3. `chain.port.ts` 의 `isNonceUsed` 에 `blockTag` 를 **기본값 없이** 추가하고 복구 루틴은 `'pending'` 을 넘긴다
4. **테스트를 함께 뒤집는다** — `rpc-admin-tx.adapter.spec.ts:66-70`, `rpc-relayer-tx.adapter.spec.ts:27-32`. 여기가 유일한 방어선이므로 케이스를 늘린다(`ECONNRESET`, `UNKNOWN_ERROR`, `CALL_EXCEPTION` data 유/무)
5. mock 어댑터에 `failNextRaw(error)` 추가 — 원본 모양을 실제 분류기에 통과시키는 경로

**해소**: CHN-01·02·03·04 · PT-01 · WD-02 · WD-03 · EVT-01 · RLY-02(부분) · TST-04 · CMN-03

⚠️ **`isNonceUsed('pending')` 은 완전한 답이 아니다.** 공개 Amoy RPC 는 로드밸런싱되어 노드마다 pending 이 다르다(`.env.example:175-179` 가 같은 함정을 이미 기록). 복구 확정 조건을 "연속 두 틱 false" 로 올릴지는 인출 도메인의 판단이다.

### 2단계 — 뿌리 D·E (🔴 7건 해소)

1. **`ledger.ts` 에 함수 셋 추가**
   - `creditHard(tx, userId, amount)` — `claim.ts:144` 를 대체
   - `consumeReservation('BET')` 의 Soft 정산 추가 (`users.softReserved -= b.reservedSoft`)
   - `debitConfirmedWithoutReservation(tx, betId, amount)` — HND-01 경로용
2. **마이그레이션 1건** — `>= 0` CHECK 4개 + `point_transactions @@unique([userId, nonce])` (`nonce` nullable 이라 CHARGE 는 자동 제외). 기존 데이터 중복 선행 검사 `DO $$` 블록을 `soft_hard_balance` 와 같은 방식으로 붙인다
3. `withdrawals.service.ts` 접수에 논스 중복 P2002 → 409 번역
4. `withdraw.ts` 의 `updateMany` 를 단일 행 지정으로
5. **ESLint `no-restricted-syntax`** 로 잔액 6칸 직접 쓰기 차단 (`balance/**` 제외)

**해소**: BAL-01 · HND-01 · HND-04 · HND-05 · HND-06 · DB-01 · DB-04 · WD-01 · TST-01 · TST-02

### 3단계 — 뿌리 C (🔴 3건 해소) — 0단계 합의 결과에 따라

**`-423` 이 `SUBMITTED` 종착을 확정하지 않는 경우**
1. `receipt.status === 1` → `CONFIRMED` 전이 추가
2. 복구 조회에 `orderBy: { submittedAt: 'asc' }` 추가 (`take: 20` 이 앞쪽에서 굶는다)

**확정하는 경우**
1. 성공한 배치를 복구 대상에서 빼는 다른 수단 (`recoverStaleSubmittedBatches` 가 매 틱 재조회하는 문제)

**두 경우 공통**
3. `status=QUEUED AND batchId IS NOT NULL AND batch 종결` 회수기 + `isNonceUsed` 판별
4. 만료 판정 직전 `isNonceUsed('pending')` 조회 — **RLY-17 의 10초 창을 닫는 유일한 값**. 인출이 이미 같은 일을 한다
5. 만료 조건부 갱신 `where` 에 `deadline: { lte: threshold }` 추가 (RLY-20/BAL-04/BET-04)
6. `expireStaleBets` 에 `take` + `select` (RLY-19/DB-03)

**해소**: RLY-01 · RLY-16 · RLY-17 · RLY-19 · RLY-20 · BET-04 · TST-07

### 4단계 — 멈춤 방지 (🔴 5건 해소)

1. **CHN-05** `deployedChecks` 실패 캐시 제거 (5줄)
2. **CHN-08** 프로바이더 `timeout = 15_000`, `setThrottleParams({ maxAttempts: 3 })` (2줄 × 4어댑터)
3. **CHN-09** `getLogs` 실패 시 범위 반분 재귀 — 오류 종류를 가리거나 깊이 상한을 둔다
4. **CMN-04** `env.schema` 에 `.refine` 추가 — 퍼블릭 체인인데 `INDEXER_START_BLOCK === 1` 이면 부팅 차단
5. **CMN-05** `.refine` 추가 — `RELAYER_EXPIRY_MARGIN_SECONDS < CLOSE_MARGIN_SECONDS`
6. **IDX-04** health 에 인덱서 커서 지연 노출 + 연속 실패 카운터
7. **FIN-01 / FIN-02** `MintFinalityService` 큐 블로킹 해소 — `REORGED` 및 반복 `UNKNOWN` 시 상태 분리 또는 `updatedAt` 백오프를 적용해 FIFO 20칸 슬롯 점유 차단

### 5단계 — 관측 가능하게 (🟠 다수)

1. **대사(reconciliation) 잡** — `hardBalance ↔ balanceOf` 괴리 검출. ADR-0009 가 *"인덱서 대사 경고로 탐지한다"* 고 약속했고 `ledger.ts:52-64` 가 기준까지 적어 두었으므로 **구현만 남았다**
2. **HND-10** `transfer.ts` 에 마켓 주소 검사 → 양쪽 다 사용자면 `warn`
3. **TST-09** `expectInvariants` 를 `test/fixtures/` 로 옮겨 잔액을 만지는 6개 통합 스펙의 `afterEach` 에 연결
4. **CMN-02** 5xx 로그에 `details` 추가 (한 단어)
5. **TST-06** CI 에 Hardhat 노드를 띄우고 `CHAIN_E2E_*` 주입 — 또는 최소한 **스킵을 소리나게** 만든다

### 6단계 — 문서·계약 정합 (🟡 대부분)

`be/src/relayer/README.md`(환불 서술이 정반대) · `be/src/modules/README.md`(auth 절 경로 7개 중 일치 0, "쿠키" 서술이 정반대) · `docs/SETUP.md` §8(CI 서술이 거짓) · `be/src/common/README.md` · ADR-0002 §제약 · `-354` 정책의 컬럼명 표기 · Swagger 의 "즉시 차감" 6곳 · `schema.prisma:1` "13테이블"

**여기에 `SOFT_CLAWBACK` 을 추가한다.** `ledger.ts:305` 가 `failReason: 'SOFT_CLAWBACK'` 을 쓰는데 `packages/shared/src/reject-reasons.ts` 의 `REJECT_REASONS` 카탈로그에 **없다**(파일로 확인). 그 카탈로그는 온체인 사유 번호표라 서버 사유가 들어갈 자리가 없다 — **FE 가 이 문구를 표시할 방법이 없다.** Soft 가 라이브가 되면서 실제로 사용자에게 나가기 시작한다.

---

## §8. 각 단계의 검증 방법

`CLAUDE.md` §2-4 대로, 각 단계를 **검증 가능한 목표**로 바꾼다.

| 단계 | 검증 |
|---|---|
| 1 | `mapEthersError` 스펙에 `ECONNRESET`·`UNKNOWN_ERROR`·`CALL_EXCEPTION`(data 유/무) 케이스를 넣고 **`UNKNOWN` 이 나오는지** 단언 → 통과 |
| 1 | `charge-mint.worker.spec.ts` 에 *"`UNKNOWN` 이면 줄이 `PAID` 로 남고 Soft 를 회수하지 않는다"* 추가 → 통과 |
| 1 | `withdrawals.service.spec.ts` 에 *"`UNKNOWN` 은 인출을 되돌리지 않는다"* 추가 → 통과 |
| 2 | `balance-ledger.integration-spec.ts` 에 **`reservedSoft > 0` 인 베팅을 `consumeReservation` 하고 `expectInvariants()`** → **지금은 I4 에서 실패해야 한다.** 고친 뒤 통과 |
| 2 | 마이그레이션 적용 후 `softReserved = -1` UPDATE 가 **거부되는지** |
| 2 | 같은 논스로 인출 2회 접수 → 두 번째가 **409** (지금은 201) |
| 3 | 성공 영수증을 받은 배치로 `recoverStaleSubmittedBatches` 를 두 번 부르고 **`getTransactionReceipt` 호출 수가 늘지 않는지** → 지금은 실패한다 |
| 3 | 만료 직전 베팅에 `isNonceUsed` 가 `true` 를 주면 **만료시키지 않는지** |
| 4 | `assertContractDeployed` 를 1회 실패시킨 뒤 다음 틱이 **정상 복구되는지** |
| 4 | `CHAIN_ID=80002` + `INDEXER_START_BLOCK=1` 로 부팅 → **차단되는지** |
| 4 | `MintFinalityService` 에 REORGED/UNKNOWN 행이 20건 차 있어도 신규 FINAL 행이 **정상 확정되는지** |
| 5 | 대사 잡이 `hardBalance > balanceOf` 상태를 **경고로 잡는지** |
| 6 | 문서 — 검증 대상 아님. 리뷰로 확인 |

**역방향 잠금 5건은 각 단계에서 단언을 뒤집는 것이 완료 조건이다.** 뒤집지 않으면 고친 코드가 기존 테스트에서 실패한다 — 그것이 정상이고, 그 실패가 곧 수정이 유효하다는 증거다.

---

## §9. 티켓 분해 제안

`CLAUDE.md` §2-3(최소 변경) 과 커밋 단위를 고려해 나눴다. **1~4단계는 순서 의존이 있다.**

| # | 제목 | 단계 | 규모 | 선행 |
|---|---|---|---|---|
| 1 | 체인 실패 분류에 `UNKNOWN` 도입 + `mapEthersError` 단일화 | 1 | M | 0단계 합의 |
| 2 | `isNonceUsed` 에 `blockTag` 추가 · 복구를 `pending` 판정으로 | 1 | S | 1 |
| 3 | 원장에 `creditHard`·Soft 정산·예약 없는 차감 추가 | 2 | M | — |
| 4 | 잔액 CHECK 제약 + 인출 논스 UNIQUE (마이그레이션) | 2 | S | 3 |
| 5 | 잔액 칸 직접 쓰기 ESLint 차단 + 위반 2곳 교체 | 2 | S | 3 |
| 6 | 릴레이어 종결 판정·회수기·만료 가드 | 3 | L | 0단계 합의, `-423` |
| 7 | 체인 어댑터 복원력 및 최종 확정 큐 블로킹 해소 (CHN-05, FIN-01/02) | 4 | M | — |
| 8 | env 교차 검증 2건 + 인덱서 헬스 노출 | 4 | S | — |
| 9 | 잔액 대사 잡 + 인덱서 대사 경고 | 5 | L | 3, 4 |
| 10 | 불변식 검사 전파 + 역방향 잠금 테스트 5건 정정 | 5 | M | 1, 3, 6 |
| 11 | CI 에 실체인 스펙 활성화 (또는 스킵을 소리나게) | 5 | M | — |
| 12 | 문서·Swagger·README 정합 (`SOFT_CLAWBACK` 카탈로그 포함) | 6 | M | — |
| 13 | FE 계약 갭 (`aiSummary`·`BURNED` 파서·`pendingFinalization`·관리자 폴링) | — | M | FE 합의 |
| 14 | 🟡·🔵 정리 (인덱스 추가·`take` 상한·리터럴 상수화·죽은 코드) | — | L | 위 전부 |

**우선순위 근거**: 1·2 는 자금 위험을 가장 많이 줄이면서 호출자를 안 바꾼다. 3·4·5 는 회계 정확성의 바닥을 만든다. 6 은 합의가 필요해 뒤로 뺐다. 7·8 은 Amoy 가 이미 배포됐으므로 시급하다. 9·10·11 은 **다음 사고를 조용하지 않게** 만든다.

---

## §10. 남은 위험과 실행하지 못한 검증

### 10-1. 실행하지 못한 검증

- **테스트·린트·타입체크·빌드를 한 번도 실행하지 않았다.** 인용한 테스트가 지금 통과하는지, 제안한 코드가 컴파일되는지 확인하지 않았다
- **런타임 관측이 없다.** Node 가 실제로 내보내는 오류 코드, Amoy 공개 RPC 의 `eth_getLogs` 상한·배치 상한·레이트리밋 응답 형태, `blockTag: 'pending'` 의 Amoy 동작은 **전부 추정**이다. ethers 쪽 경로만 `node_modules` 소스로 확인했다
- **동시성·경합 시나리오를 재현하지 않았다.** 전부 코드 추적이다
- **`EXPLAIN ANALYZE` 를 돌리지 않았다.** 인덱스 판정은 정적 대조이며 플래너의 실제 선택은 통계에 따라 다를 수 있다
- **Amoy 실호출을 하지 않았다.** ABI 대조는 `deployments/80002.json` 문서 대조이지 배포된 바이트코드 대조가 아니다

### 10-2. 🔴 감사 공백 — 이 문서가 덮지 못한 것

기준선이 121커밋 밀리는 동안 아래 영역의 **재감사를 완료하지 못했다.** 여기 적힌 관련 발견은 낡은 코드 기준일 수 있다.

| 영역 | 상태 | 무엇이 불확실한가 |
|---|---|---|
| **충전·인출 재감사** | 완료 | `point-transactions.service.ts` 및 `charge-mint.worker.ts` 확인 완료. `FAIL_LEDGER_ON`·`RESTORE_ON`·논스 UNIQUE 부재 유효함 재확인 |
| **수령·마일리지** | 완료 | 2단계 최신 기준선 재감사 완료. `settlement_pool_amounts` 컬럼(총 배당풀, 적중풀, 수수료) 보존 확인, 수령 로직 점검 완료. **신규 🔴 결함 발견 (HND-07): `settle.ts` 의 `payoutAmount` 산출 결과가 `MAX_BIGINT` 초과 여부를 검사하지 않아 인덱서 영구 정지 위험** |
| **최종 확정 계층** | 완료 | `MintFinalityService` 최신 기준선 재감사 완료. FIN-01(재조직 후 영구 미확정), FIN-02(`take: 20` FIFO 큐 전역 블로킹) 코드 확인 완료 |
| **동시성 및 BOLA 인가** | 완료 | `withdrawals.service.ts` 조건부 UPDATE, `bets.service.ts` CTE + `FOR UPDATE` 행 잠금 확인 완료 (CON-01: 안전). JWT 기반 `userId` 인가 확인 (BOLA 안전). 전역 Rate Limit 부재 확인 (CMN-01) |
| **컨트랙트 ↔ BE 정합** | 완료 | 3단계 재감사 완료. 이벤트 9종 시그니처, 거절 사유 번호표(`REJECT_REASONS`), 논스 소비 시점표 모두 컨트랙트(`PredictionMarket.sol`)와 백엔드 코드가 비트 단위로 일치함. |
| **문서 드리프트 전수** | 부분 | 각 영역 감사가 자기 범위의 문서 오류를 보고했고 그것을 §6-6 에 모았으나, ADR 10종 × 코드 성립 여부 전수 대조와 결과 문서의 "남은 것" 추적표는 미완 |
| **전체 델타 재판정** | 부분 | 🔴 30건은 전부 현재 코드로 재확인했다(§3-3). **🟠 57건·🟡 65건·🔵 47건은 낡은 기준선 판정이 섞여 있다** — 착수 전에 해당 파일을 열어 확인하라 |

### 10-3. 남은 위험

1. **기준선이 계속 움직인다.** 이 문서를 읽는 시점에 develop 이 더 나갔을 것이다. §3-3 의 🔴 재확인은 `0e8b7c8` 기준이다
2. ~~**`-423` 이 원인 C 의 전제를 바꾸는 중이다.**~~ **해소됐다** — `-423` 머지 완료(§0-5). `SUBMITTED` 가 성공 경로의 종착이라는 전제가 고정됐다. 다만 **0단계 합의 자체는 여전히 필요하다** — 원인 C(릴레이어에 종결 판정이 없다)는 남아 있고, 합의 없이 3단계에 착수하면 방향이 어긋난다
3. **CHECK 제약과 정책 `-354` §3-1 이 충돌한다.** `>= 0` 만 넣는 절충안을 제안했으나 팀 결정이 필요하다
4. **Soft 경로가 막 라이브가 됐다.** 이전에 "도달 불가"로 낮춰 둔 판정이 여럿 있고, 그 전부를 다시 훑지는 못했다. `clawbackSoft` 가 LIFO 로 대기 베팅을 죽이는 동작은 **이제 실제로 일어나는데** 사용자에게 보이는 사유(`SOFT_CLAWBACK`)가 공용 카탈로그에 없다
5. **레이트리밋이 저장소 전체에 0건이다.** 새 의존성 도입이라 `CLAUDE.md` §3 대로 합의가 선행돼야 한다

---

## 부록 A. 발견 전수표

영역별 원본 보고서에 각 발견의 위치·시나리오·근거·수정 방향·확인 수준이 들어 있다. 이 문서는 🔴 전수(§3-3)와 🟠 묶음(§6)만 본문에 실었다.

**🟡·🔵 112건은 원본에만 있다.** 대표적인 것만 성격별로 적는다.

- **인덱스 부재** — 릴레이어 대기열 조회(DB-02), 복구 스캔 3종(DB-06), 응모 내역(DB-10)
- **상한 부재** — `expireStaleBets` 의 `take`(DB-03), 장기 잔류 조회(DB-12), `quantity`(RAF-04), `entryPrice`·`{id}` BIGINT 가드(RAF-01)
- **상수 리터럴** — 프로덕션 22건 중 **20건이 `relayer.service.ts` 하나**(CMN-11). `packages/shared` 를 전혀 쓰지 않는다
- **문서·주석 낡음** — Swagger "즉시 차감" 6곳(BET-05), 릴레이어 README 환불 서술(RLY-21), `modules/README.md` auth 절 전면(AUTH-05), `common/README.md` 자기 규칙 위반(CMN-13)
- **성능** — replay OFFSET 페이지네이션 O(n²)(DB-11), 견적 요청당 RPC 2회 + `groupBy`(BET-14), 응답 이중 직렬화(CMN-17)
- **죽은 코드** — ~~`TX_BATCH_STATUSES.MINED`(RLY-13)~~ **→ `-423` 이 제거 완료**, `RpcChainAdapter.close()` 호출처 없음(CHN-14), 도달 불가 방어 3곳(RAF-14 — **손대지 말 것을 권한다**)

## 부록 B. 불변식 I1~I9 × 강제 수단

| 수단 | 현황 |
|---|---|
| **DB 제약** | **없다.** 마이그레이션 11개 전체에 `CHECK` 0건 |
| **앱 코드** | `balance/ledger.ts` 의 조건부 SQL 이 유일. 감산에는 하한 조건이 **없다** |
| **테스트** | `test/balance-ledger.integration-spec.ts:206-252` 의 `expectInvariants()` 가 I1~I5 를 전수 검사. **그 파일 밖에서 아무도 안 부른다.** I6·I7 은 명시적으로 제외 |
| **런타임 대사** | **없다.** ADR-0009 가 약속했으나 미구현 |
| **마이그레이션 시점** | `soft_hard_balance` 가 이관 1회만 I1·I2·I4·I5 를 검사. 이후 아무도 안 본다 |

**I7(`hardBalance = balanceOf`)을 볼 수 있는 수단이 하나도 없다.** RLY-17·HND-01 의 누수가 정확히 이 축에서 생기고, I4·I5 는 정의상 그것을 못 본다.

## 부록 C. 감사 중 해결된 항목 (이력)

`6b17096 → 0e8b7c8` 사이에 팀이 고친 것. 본문에서 뺐다.

| 항목 | 어떻게 |
|---|---|
| 가용 인출액을 노출하는 API 부재 (API-01·FEBE-01 🔴) | `modules/users/dto/my-balance.response.dto.ts` 신규 — 4칸 + 파생 2값 + 한도 3값 노출 |
| Soft 지급·회수 미구현 (PT-03) | `-356`·`-357` 착지. `grantSoft` ← `point-transactions.service.ts`, `clawbackSoft` ← `charge-mint.worker.ts:419` |
| `/me` vs `/users/{userId}` 규약 충돌 (API-02) | `-409` 로 `users/:userId` 전환 + `SelfOnlyGuard` 신설. `api_convention.md` §1 도 ⟲ 정정 절과 함께 갱신됨 |
| 테스트 환경 격리 (TST-13 일부) | `-424` 로 `ignoreEnvFile` 적용. **다만 회귀 테스트는 안 남았다** |
| Amoy 배포 (IDX-02 전제) | `deployments/80002.json` 생성, `.env.example:206` 에 `INDEXER_START_BLOCK=47108374` |

## 부록 D. 마이그레이션이 필요한 변경

| ID | 내용 | 묶음 |
|---|---|---|
| DB-01 | 잔액·예약 6칸에 `>= 0` CHECK | 2단계 티켓 4 |
| DB-04 / WD-01 | `point_transactions @@unique([userId, nonce])` | 2단계 티켓 4 |
| DB-02 | `bets` 릴레이어 대기열 인덱스 (`@@index([status, batchId, createdAt])`) | 14 |
| DB-06 | `point_transactions @@index([direction, status, updatedAt])` · `([direction, status, createdAt])` | 14 |
| DB-10 | `raffle_entries @@index([userId, createdAt])` | 14 |
| DB-09 | `event_finalization_requests` UNIQUE 를 `[chainEventId, kind]` 로 (선택) | 14 |

⚠️ Prisma 스키마 언어는 부분 인덱스를 표현하지 못한다. raw SQL 로 넣으면 CI 의 `prisma migrate diff --exit-code` 가 드리프트로 잡는다 — **평범한 복합 인덱스로 가는 것을 권한다.**

## 부록 E. 영역별 원본 감사 기록

원본 16건을 **[`docs/result/backend/raw/`](../../result/backend/raw/)** 에 옮겨 두었다. 폴더의 [README](../../result/backend/raw/README.md) 에 읽는 법과 주의 사항이 있다.

| 파일 | 영역 | 발견 ID |
|---|---|---|
| [CHN-clients-chain.md](../../result/backend/raw/CHN-clients-chain.md) | 체인 클라이언트 | `CHN-01~18` |
| [RLY-relayer.md](../../result/backend/raw/RLY-relayer.md) | 릴레이어 | `RLY-01~21` |
| [IDX-indexer-core-replay.md](../../result/backend/raw/IDX-indexer-core-replay.md) | 인덱서 코어·replay | `IDX-01~14` |
| [HND-indexer-handlers.md](../../result/backend/raw/HND-indexer-handlers.md) | 인덱서 도메인 핸들러 | `HND-01~14` |
| [FIN-mint-finality.md](../../result/backend/raw/FIN-mint-finality.md) | 최종 확정 계층 | `FIN-01~14` |
| [BAL-balance-ledger.md](../../result/backend/raw/BAL-balance-ledger.md) | 잔액·예약 원장 | `BAL-01~13` |
| [BET-bets.md](../../result/backend/raw/BET-bets.md) | 베팅 접수 | `BET-01~18` |
| [PT-WD-point-transactions.md](../../result/backend/raw/PT-WD-point-transactions.md) | 충전·인출 원장 | `PT-01~07` · `WD-01~08` · `TS-01` |
| [EVT-betting-events.md](../../result/backend/raw/EVT-betting-events.md) | 베팅 이벤트 | `EVT-01~11` |
| [RAF-raffle-events.md](../../result/backend/raw/RAF-raffle-events.md) | 응모(래플) | `RAF-01~14` |
| [AUTH-auth.md](../../result/backend/raw/AUTH-auth.md) | 인증·인가 | `AUTH-01~11` |
| [CMN-common-users.md](../../result/backend/raw/CMN-common-users.md) | 공통 인프라·users | `CMN-01~18` |
| [DB-prisma-data-layer.md](../../result/backend/raw/DB-prisma-data-layer.md) | Prisma 데이터 계층 | `DB-01~15` |
| [API-convention.md](../../result/backend/raw/API-convention.md) | API 규약 준수 | `API-01~21` |
| [FEBE-fe-be-contract.md](../../result/backend/raw/FEBE-fe-be-contract.md) | FE ↔ BE 계약 | `FEBE-01~16` |
| [TST-test-suite.md](../../result/backend/raw/TST-test-suite.md) | 테스트 스위트 | `TST-01~14` |

원본에는 이 문서에 싣지 않은 **🟡·🔵 약 112건의 상세**와 **각 영역의 "확인했으나 문제 없음" 절**이 있다. 후자는 무엇을 대조했고 왜 괜찮다고 판단했는지를 담고 있어, 다음 사람이 같은 것을 다시 조사하지 않게 한다. (예: 동시성 트랜잭션 경합 방어 `CON-01`, 인출/베팅 API 대상 사용자 토큰 인가 `AUTH-BOLA` 등 안전 확인 항목 포함)

⚠️ **원본은 정제되지 않았다.** 기준 커밋이 문서마다 다르고(대부분 `6b17096`, 일부 `0e8b7c8`) 같은 결함이 여러 ID 로 중복 등장한다. **결함을 고칠 때는 이 계획서를, 배경을 알고 싶을 때 원본을 보라.**
