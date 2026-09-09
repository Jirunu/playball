# [S15P21A503-368] Amoy 네트워크 환경변수 갱신 및 연동 테스트 — 계획서

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-368](https://ssafy.atlassian.net/browse/S15P21A503-368) — `[BE] Polygon Amoy 네트워크 환경변수 갱신 및 연동 테스트` |
| **브랜치** | `feature/S15P21A503-368-amoy-backend-integration` (기준 `e765115`) |
| **담당** | 이예준 · SP 2 → **3 제안** ([Q3](#7-열린-질문)) · 우선순위 **High** · 레이블 `BE` |
| **에픽** | ⚠️ **없다** ([Q4](#7-열린-질문)) |
| **선행** | [366](https://ssafy.atlassian.net/browse/S15P21A503-366) 배포 완료 · [372](https://ssafy.atlassian.net/browse/S15P21A503-372) [**방침 확정**](../../result/infra/S15P21A503-372-amoy-migration-data-policy.md) · [420](https://ssafy.atlassian.net/browse/S15P21A503-420) `.env.example` 정비 |

### 완료 기준 (티켓 원문)

> 백엔드가 Amoy 네트워크의 이벤트를 정상적으로 인덱싱하고, **TxBatch 를 성공적으로 전송(Relay)하여 DB 에 반영**해야 함.

---

## 1. 완료 기준을 해부하면 — 이건 설정 변경 티켓이 아니다

제목은 *"환경변수 갱신"* 이지만 완료 기준은 **실제 온체인 왕복**을 요구한다. 최소 경로를 풀어 쓰면 이렇다.

| # | 단계 | 필요한 것 | 비고 |
|---|---|---|---|
| 1 | Amoy DB 준비 | 372 방침 §5 (`app_amoy` 생성 → `migrate deploy`) | `INDEXER_START_BLOCK` 덕분에 수동 커서 시드는 선택 사항 |
| 2 | `be/.env` 를 Amoy 로 | **개인키 2개** — 관리자·릴레이어 | `80002.json` 주소 및 `INDEXER_START_BLOCK=47108374` 적용 |
| 3 | 관리자로 이벤트 생성 | 관리자 계정 POL | 온체인 `createEvent` 트랜잭션 발생 |
| 4 | 인덱서가 `EventCreated` 를 잡는지 | 인덱서 커서가 배포 블록 부근에서 시작해야 함 (§4-1) | `INDEXER_START_BLOCK` 첫 틱 동작 확인 |
| 5 | 사용자 가입 → 충전 → 민팅 → Hard 전환 | 관리자 POL, 실제 지갑 서명 | **필수 선행**: 6번 온체인 배치가 성공하려면 사용자의 온체인 `balanceOf` 가 먼저 채워져야 함 |
| 6 | 베팅 서명 → **TxBatch 전송** → `BetPlaced` 인덱싱 | 릴레이어 POL | 릴레이어가 `placeBetBatch` 대납 (`token.burnFrom` 성공) |

**2·3·5·6 은 개인키와 가스를 쓴다. 나는 개인키를 받을 수 없다** — 366 과 같은 이유다(키가 곧 컨트랙트 권한이다). 그래서 이 티켓도 **코드·설정·절차는 내가, 실행은 담당자가** 한다 (§5).

---

## 2. 현재 상태

| 항목 | 상태 |
|---|---|
| Amoy 컨트랙트 | ✅ 배포·검증 완료 (366) — `PointToken`(47,108,374) · `PredictionMarket`(47,108,377) |
| 전환 데이터 방침 | ✅ 확정 및 머지 완료 (372, `e765115`) — 체인별 DB 분리, 커서 시드, `pnpm seed` 금지 |
| `be/.env.example` Amoy 절 | ✅ 정비 완료 (420) — `CHAIN_CONFIRMATIONS=5` 줄과 370 자리까지 마련됨 |
| **인덱서 시작 블록** | ❌ **코드에 경로가 없다** (§4-1) ← 이 티켓에서 해결 |
| `be/.env` 실값 | ❌ 담당자만 채울 수 있다 (개인키 보안) |

---

## 3. 🔴 함정과 대응

### 3-1. 시작 블록이 없으면 인덱서가 3.3일 헛돈다 — 이 티켓에서 코드로 고친다

```ts
// be/src/indexer/indexer.service.ts:156-161
const cursor = byKey.get(cursorKey) ?? 0n;   // ← 커서가 없으면 0
return { watched, cursorKey, from: cursor + 1n, … };
```

Amoy 배포 블록은 `PointToken` 47,108,374, `PredictionMarket` 47,108,377 이다. 커서가 없으면 블록 1부터 훑는다.

| 항목 | 값 |
|---|---|
| 필요한 틱 | 94,217 |
| 소요 시간 | **약 78.5 시간 (3.3일)** |
| `eth_getLogs` 호출 | **188,434 회** — 공개 RPC 가 먼저 차단한다 |

372 방침은 이 문제를 **수동 SQL 시드**로 덮었다. 이 티켓에서 **코드로** 해결한다(사용자 결정).

> **💡 두 컨트랙트의 배포 블록이 3개 다른 점에 대해:**  
> 둘 중 더 앞선 블록인 `INDEXER_START_BLOCK=47108374` 하나만 환경변수로 제공하면 충분하다. `PredictionMarket` 은 47,108,374~47,108,376 블록 구간에서 로그가 0건(`[]`) 반환되므로 오류 없이 47,108,377 블록의 이벤트를 자연스럽게 수집한다. 컨트랙트별로 환경변수를 나눌 필요가 없다.

### 3-2. 🔴 새 환경변수가 되돌리기를 망가뜨릴 수 있다 — 372 방침에 항목을 추가해야 한다

`INDEXER_START_BLOCK=47108374` 를 넣은 채 **로컬(hardhat)로 되돌리면** 이렇게 된다.

```
cursor   = 47108373        (로컬 커서가 없으므로 시작값 적용)
safeHead = 몇 십          (로컬 hardhat 최신 블록)
cursor >= safeHead  →  to = null  →  아무것도 인덱싱하지 않는다
```

**에러도 로그도 없이 조용히 멈춘다.** 420 에서 고친 `CHAIN_CONFIRMATIONS` 와 정확히 같은 성질의 무증상 함정이다.

**대응 두 가지를 함께 넣는다.**

1. 372 방침 §3-6(되돌리기 절차)의 원복 목록에 `INDEXER_START_BLOCK` 을 **추가한다** (미설정 또는 1로 원복).
2. 커서 시작값이 `safeHead` 이상이어서 인덱싱이 멈춰 있을 때 **진단 경고 로그를 남긴다.** 침묵이 문제의 본질이므로 원인을 콘솔에 즉각 드러낸다:
   ```ts
   // indexer.service.ts
   if (cursor >= safeHead && cursor > 0n) {
     this.logger.warn(`인덱서 초기 커서(${cursor + 1n})가 safeHead(${safeHead}) 이상이어서 대기 중입니다. INDEXER_START_BLOCK 환경변수를 확인하세요.`);
   }
   ```

### 3-3. 한 사용자는 이벤트당 한 번만 베팅할 수 있다 — 시연 시나리오에 영향

가스 측정 중 발견했다. 같은 지갑으로 같은 이벤트에 5건을 넣으니 **5건 전부 거절**됐다.

```
placeBetBatch 5건  →  BetPlaced 0  BetRejected 5  reason=5
```

사유 5 는 `ALREADY_PARTICIPATED`(`packages/shared/src/reject-reasons.ts:26-30`) 다. 컨트랙트가 강제하는 도메인 규칙이다.

**→ 배치가 여러 건 담긴 상태를 검증하려면 지갑이 여러 개 필요하다.** 지갑 하나로는 배치 크기 1 만 검증된다.  
하지만 백엔드 릴레이어 설정에는 `RELAYER_MAX_WAIT_MS=5000`(5초) 타이머가 작동한다. `RELAYER_BATCH_SIZE=20` 에 미달하더라도 5초만 대기하면 단 1건의 대기 베팅도 즉시 온체인 배치로 조립되어 전송된다.  
따라서 완료 기준인 *"TxBatch 를 성공적으로 전송하여 DB 에 반영"* 은 **1건 배치로도 5초 이내에 100% 충족**된다 ([Q2](#7-열린-질문)).

### 3-4. 가스는 제약이 아니다 — 실측했다

로컬 hardhat 에서 실제 트랜잭션을 보내 측정했다.

| 트랜잭션 | 가스 | @30 gwei |
|---|---|---|
| `createEvent` (관리자) | 139,095 | 0.00417 POL |
| `mint` 1건 (관리자) | 68,393 | 0.00205 POL |
| `placeBetBatch` **1건** (릴레이어) | 172,197 | 0.00517 POL |
| `placeBetBatch` **5건** (릴레이어) | 408,505 | 0.01226 POL |
| `settle` (관리자) | 36,706 | 0.00110 POL |

베팅 1건당 한계비용 ≈ **59,077 가스** ((408,505 − 172,197) / 4).

**전체 왕복 1회 예산**

| 계정 | 쓰는 것 | 합계 |
|---|---|---|
| 관리자 | `createEvent` + `mint` + `settle` | 244,194 가스 ≈ **0.0073 POL** |
| 릴레이어 | `placeBetBatch` 1건 | 172,197 가스 ≈ **0.0052 POL** |

**시행착오를 10배로 잡아도 0.13 POL 이다.** 366 배포가 0.075 POL 이었으니, faucet 한 번 받은 잔액으로 충분하다. 잔액 확인만 하고 넘어간다.

### 3-5. `pnpm seed` 를 돌리면 안 된다 (372 방침 §4-1)

Amoy DB 초기화는 `prisma migrate deploy` 까지만이다. `seed.ts` 는 `hardBalance` 를 임의 값(50,000 등)으로 꽂아 **I7 을 즉시 깨뜨린다.**

---

## 4. 무엇을 할 것인가

### 4-1. 내가 하는 것 — 코드·설정·문서

| # | 파일 | 변경 내용 |
|---|---|---|
| 1 | `be/src/common/config/env.schema.ts` | `INDEXER_START_BLOCK` 추가. `z.coerce.number().int().min(1).default(1)` — **기본값 1 은 현재 동작과 정확히 일치**하여 기존 로컬 및 CI 환경에 100% 하위 호환 |
| 2 | `be/src/indexer/indexer.service.ts` | `planAddresses` 에서 커서가 없을 때 환경변수 시작값을 적용: `byKey.get(cursorKey) ?? (BigInt(this.startBlock) - 1n)`. 커서 행이 DB 에 저장된 이후로는 **환경변수가 자동으로 무력화**됨 |
| 3 | `be/src/indexer/indexer.service.ts` | `cursor >= safeHead && cursor > 0n` 조건일 때 조용한 침묵을 방지하기 위한 **진단 경고 로그(warn)** 추가 (§3-2) |
| 4 | `be/test/indexer.integration-spec.ts` | 신규 통합 테스트 3종 추가: ① 커서 없을 때 `INDEXER_START_BLOCK` 시작값 적용 ② 커서 이미 존재할 때 환경변수 무시 ③ 기본값(1) 미설정 시 기존 동작(`from=1`)과 동일 |
| 5 | `be/.env.example` | `INDEXER_START_BLOCK` 항목 추가 + **Amoy 절에 `INDEXER_START_BLOCK=47108374`** 명시 및 로컬 되돌릴 때 원복 주의사항 기재 |
| 6 | `docs/result/infra/…-372-amoy-migration-data-policy.md` | 되돌리기 원복 목록에 `INDEXER_START_BLOCK` 추가 반영 (§3-2) |
| 7 | `docs/result/backend/S15P21A503-368-amoy-backend-integration.md` | 담당자용 **실행 결과 보고서 및 상세 절차서** 작성 |

### 4-2. 담당자가 하는 것 — 온체인 왕복 실행 (Playbook)

온체인 왕복 검증 시 아래 순서대로 실제 API 를 호출하여 수행한다.

```text
[1] 사전 준비
    - 두 계정(관리자 0xcA27..., 릴레이어 0x3f75...)의 Amoy POL 잔액 확인 (각 0.1 POL 이상)
    - 로컬 PostgreSQL 에서 app_amoy 생성 및 스키마 배포:
      CREATE DATABASE app_amoy;
      DATABASE_URL="postgresql://dev:dev@localhost:5442/app_amoy" pnpm prisma migrate deploy
    - be/.env 를 Amoy 값으로 갱신 (INDEXER_START_BLOCK=47108374, 두 개인키 포함)

[2] 백엔드 기동 & 인덱서 초기화 확인
    - pnpm dev 기동
    - 로그 확인: "커서 전진 [market 47108373→... token 47108373→...]" (블록 1부터 스캔하지 않음을 확인)

[3] 유저 생성 및 관리자 승격
    - 실제 메타마스크 지갑으로 서명하여 가입: POST /api/v1/auth/sign-up
    - DB 에서 관리자 승격: UPDATE users SET role = 'ADMIN' WHERE login_id = '<가입아이디>';

[4] 이벤트 생성 (관리자)
    - POST /api/v1/admin/betting-events (closesAt: 현재 + 1시간)
    - 온체인 createEvent 발생 → 인덱서 EventCreated 수집 → DB betting_events 상태 OPEN 확인

[5] 포인트 충전 (민팅) — 필수 선행 단계
    - POST /api/v1/point-transactions/charges (10,000 포인트 신청)
    - 관리자 계정이 PointToken.mint 트랜잭션 전송 → 채굴 완료
    - 인덱서 Transfer 감지 → DB users.hardBalance = 10000 갱신 확인 (온체인 balanceOf 확보)

[6] 베팅 신청 & 릴레이어 TxBatch 전송 (★ 티켓 완료 기준)
    - POST /api/v1/bets/intents 로 EIP-712 도메인/메시지 수신
    - 메타마스크로 eth_signTypedData_v4 서명
    - POST /api/v1/bets 로 서명 제출 (DB bets.status = 'QUEUED' 저장)
    - 5초(RELAYER_MAX_WAIT_MS) 후 릴레이어 워커가 placeBetBatch 자동 전송
    - PolygonScan 에서 placeBetBatch 트랜잭션 성공 및 BetPlaced 이벤트 확인
    - 인덱서가 BetPlaced 수집 → DB bets.status = 'CONFIRMED' 및 tx_batches = 'CONFIRMED' 반영 확인!
```

---

## 5. 검증

### 5-1. 코드 및 자동화 검증 (내가 수행)

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 새 환경변수 스키마 통과 | 예시 파일을 `envSchema.parse()` 로 단위 검증 |
| 2 | **기본값 하위 호환성** | `INDEXER_START_BLOCK` 미설정 시 `from=1` — 기존 인덱서 테스트 통과 |
| 3 | 커서 부재 시 시작값 적용 | `be/test/indexer.integration-spec.ts` 신규 테스트 |
| 4 | 커서 존재 시 시작값 무시 | 신규 테스트 (이미 DB 에 커서가 있으면 환경변수 시작값 무시) |
| 5 | **변이 검사** | 시작값 적용 코드를 롤백했을 때 신규 테스트가 실패하는지 확인 |
| 6 | 전체 백엔드 회귀 테스트 | `pnpm test` (기존 단위 + 통합 테스트 전수 통과) |
| 7 | 정적 분석 및 린트 | `pnpm lint` · `pnpm typecheck` 각 1회 통과 · `pnpm depcruise` 경계 검사 |

### 5-2. 실제 온체인 왕복 검증 (담당자가 수행)

| # | 완료 조건 | 확인 지표 |
|---|---|---|
| 8 | 인덱서 시작 블록 | 배포 블록(47,108,374)부터 정상 폴링 시작 확인 (RPC rate-limit 차단 없음) |
| 9 | **TxBatch 온체인 릴레이** | 릴레이어가 Amoy 에 `placeBetBatch` 전송 성공 (TxHash 발급) |
| 10 | **DB 최종 반영** | `BetPlaced` 이벤트 인덱싱 후 `bets.status = 'CONFIRMED'`, `tx_batches.status = 'CONFIRMED'` 확인 |

⚠️ 8~10번은 실제 개인키와 가스(POL)가 필요한 수동 실행 영역이다. **실제 왕복 완료 결과를 수령하기 전까지 티켓은 `진행 중` 상태를 유지한다.**

---

## 6. 하지 않을 것

| 안 하는 것 | 이유 |
|---|---|
| `be/.env` 실값 채우기 | 개인키가 들어간다. 커밋 대상도 아니다 |
| 개인키를 받아서 내가 실행 | 366 과 같다. 키가 곧 컨트랙트 권한이다 |
| 잔액 4칸에 `chainId` 추가 | 372 가 "한 DB = 한 체인" 으로 우회하기로 결정했다 |
| `balanceOf` 대사 루틴 구현 | 372 방침이 수동 대사로 덮었다 |
| Amoy 용 `CLOSE_MARGIN_SECONDS` · `RELAYER_EXPIRY_MARGIN_SECONDS` 결정 | [370](https://ssafy.atlassian.net/browse/S15P21A503-370) 의 담당 범위다 |
| 인덱서 재조직(reorg) 롤백 구현 | 저장소가 `CHAIN_CONFIRMATIONS` 마진으로 대체하기로 한 아키텍처다 |
| `deployments/<chainId>.json` 을 백엔드가 직접 읽게 하기 | `be` → `contracts` 워크스페이스 의존이 생기고, 배포 컨테이너에 그 파일이 없다. 환경변수가 훨씬 단순하다 |

---

## 7. 열린 질문

### Q1. 환경변수 이름과 의미

| 안 | 이름 | 의미 | 평가 |
|---|---|---|---|
| **A (권고)** | `INDEXER_START_BLOCK` | **첫 조회 대상 블록**(inclusive). 기본값 1 | 기존 `INDEXER_POLL_MS` · `INDEXER_BATCH_BLOCKS` 와 네이밍 통일. 기본값 1 이 현재 동작과 **정확히** 같아 회귀 위험이 없음 |
| B | `CHAIN_START_BLOCK` | 같음 | `CHAIN_*` 는 체인 접속 정보(RPC, 주소, 키) 묶음이다. 인덱서 튜닝은 `INDEXER_*` 가 적합함 |
| C | `INDEXER_START_CURSOR` | `lastProcessedBlock` 값 그대로(= 배포블록 − 1) | 오프바이원(off-by-one) 계산을 사용자에게 떠넘김. 47108373 을 손으로 계산해야 하는 불편함 |

### Q2. 배치 크기를 몇으로 검증하나 (§3-3)

| 안 | 내용 | 평가 |
|---|---|---|
| **A (권고)** | **1건 배치로 완료 기준을 충족**시키고, 복수 건 집계는 371 인수 검증으로 넘김 | 완료 기준이 *"TxBatch 를 성공적으로 전송하여 DB 에 반영"* 이다. 릴레이어가 5초(`RELAYER_MAX_WAIT_MS`) 후 1건도 즉시 전송하므로 단일 지갑으로 충분히 충족됨 |
| B | 지갑 2~3개를 만들어 복수 건 배치 확인 | 더 확실하지만 메타마스크 계정을 여러 개 준비해야 하고 서명 번거로움 증가 |

### Q3. SP 를 2 → 3 으로 올릴까

원래 2 는 "단순 환경변수 갱신 + 연동 테스트" 기준이었다.  
하지만 실제로는 **인덱서 시작 블록 스키마 및 서비스 코드 구현 + 신규 통합 테스트 3종 + 372 방침 문서 수정 + 실전 온체인 왕복 플레이북 작성 및 결과 판정**이 포함된다. 티켓 볼륨상 **SP 3** 이 타당하다.

### Q4. 에픽을 어디에 붙일까

368 에 에픽이 누락되어 있다(`jira-convention` 필수 규칙).

| 안 | 에픽 | 평가 |
|---|---|---|
| **A (권고)** | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` | 352·405·420 이 속해 있으며, Amoy 연동 및 환경 설정 성격에 가장 부합함 |
| B | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) `[DEV] 1.0 사용자가 포인트를 충전한다` | 369·370·371 이 속해 있으나, 368 은 충전 기능 구현 자체가 아님 |

---

---

## 8. 결정 기록 (2026-09-09)

전부 권고안으로 확인받았다.

| Q | 결정 |
|---|---|
| Q1 | **A** — `INDEXER_START_BLOCK`, 첫 조회 대상 블록(inclusive), 기본값 1 |
| Q2 | **A** — 1건 배치로 완료 기준 충족. 복수 건 집계는 371 |
| Q3 | **A** — SP 2 → **3** |
| Q4 | **A** — 에픽 `S15P21A503-2` `[DEV] 개발 관련 기본 세팅 준비` |

산출물: [`docs/result/backend/S15P21A503-368-amoy-backend-integration.md`](../../result/backend/S15P21A503-368-amoy-backend-integration.md)

### 8-1. 계획서 §3-2 의 경고 조건은 그대로 쓸 수 없었다

계획서가 제시한 조건은 이랬다.

```ts
if (cursor >= safeHead && cursor > 0n) { … }
```

**정상 운영 중에도 매 틱 경고를 뿜는다.** 인덱서가 체인 머리를 따라잡으면 `cursor === safeHead` 가 되고 `cursor > 0n` 도 참이므로, **가장 건강한 상태에서 가장 시끄러워진다.**

`stored === undefined`(커서 행이 없다)를 조건에 추가해 오설정만 잡도록 바꿨다. 이 판단은 테스트 *"정상 운영 중 커서가 머리를 따라잡아도 경고하지 않는다"* 로 고정했다.

### 8-2. 계획서에 없던 정정 — 372 방침 문서의 SQL 컬럼명

372 방침 §4-2 가 `UPDATE users SET role = 'ADMIN' WHERE login_id = …` 로 적혀 있었다. 실제 컬럼은 **`loginId`**(camelCase)여서 그대로 실행하면 `column "login_id" does not exist` 가 난다. 실 DB 의 `information_schema` 로 확인하고 정정했다 — 420 에서 밟은 `"lastProcessedBlock"` 인용부호 문제와 같은 종류다.

### 8-3. 계획서 §4-2 플레이북 검증 결과

계획서가 적어 둔 API 경로 5개를 실제 컨트롤러와 대조했다. **전부 일치했다** (`auth/sign-up`, `admin/betting-events`, `point-transactions/charges`, `bets/intents`, `bets`, 글로벌 프리픽스 `api/v1`). 409·415 가 최근 경로를 사용자 ID 기반으로 바꿨지만 이 다섯은 영향이 없었다.

§3-3 의 릴레이어 주장(`RELAYER_MAX_WAIT_MS` 로 1건도 전송된다)도 `relayer.service.ts:495-506` 에서 확인했다. 다만 **"5초 이내" 는 부정확하다** — 폴링이 3초라 실제 전송은 5초 경과 후 다음 틱, 최악 약 8초다. 결과 문서에는 그렇게 적었다.