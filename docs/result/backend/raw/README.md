# 백엔드 전수 감사 원본 기록 (S15P21A503-352)

`be/` 전체를 21개 영역으로 나눠 감사한 **영역별 원본**이다. 종합·근본 원인·수정 순서는 계획서에 있다.

📄 **[S15P21A503-352-be-full-audit-plan.md](../../../plan/backend/S15P21A503-352-be-full-audit-plan.md)** ← 먼저 읽을 것

## 왜 원본을 남기는가

계획서는 🔴 30건과 🟠 묶음만 본문에 실었다. 여기에는 계획서가 싣지 못한 것이 있다.

- **🟡·🔵 약 112건의 상세** — 위치·시나리오·근거·수정 방향·확인 수준
- **각 영역의 "확인했으나 문제 없음" 절** — 무엇을 대조했고 왜 괜찮다고 판단했는지. **이번 감사 산출물의 절반이 여기다.** 다음 사람이 같은 것을 다시 조사하지 않게 하는 값이 있다
- **부록** — 엔드포인트 계약표, EIP-712 필드 대조표, 논스 소비 시점표, 잔액 6칸 생애 추적표, 쿼리↔인덱스 대조표 등

## 파일

| 파일 | 영역 | 발견 ID |
|---|---|---|
| [CHN-clients-chain.md](CHN-clients-chain.md) | 체인 클라이언트 (포트·어댑터) | `CHN-01~18` |
| [RLY-relayer.md](RLY-relayer.md) | 릴레이어 | `RLY-01~21` |
| [IDX-indexer-core-replay.md](IDX-indexer-core-replay.md) | 인덱서 코어·replay | `IDX-01~14` |
| [HND-indexer-handlers.md](HND-indexer-handlers.md) | 인덱서 도메인 핸들러 | `HND-01~14` |
| [FIN-mint-finality.md](FIN-mint-finality.md) | 최종 확정 계층 | `FIN-01~14` |
| [BAL-balance-ledger.md](BAL-balance-ledger.md) | 잔액·예약 원장 | `BAL-01~13` |
| [BET-bets.md](BET-bets.md) | 베팅 접수 | `BET-01~18` |
| [PT-WD-point-transactions.md](PT-WD-point-transactions.md) | 충전·인출 원장 | `PT-01~07` · `WD-01~08` · `TS-01` |
| [EVT-betting-events.md](EVT-betting-events.md) | 베팅 이벤트 | `EVT-01~11` |
| [RAF-raffle-events.md](RAF-raffle-events.md) | 응모(래플) | `RAF-01~14` |
| [AUTH-auth.md](AUTH-auth.md) | 인증·인가 | `AUTH-01~11` |
| [CMN-common-users.md](CMN-common-users.md) | 공통 인프라·users | `CMN-01~18` |
| [DB-prisma-data-layer.md](DB-prisma-data-layer.md) | Prisma 데이터 계층 | `DB-01~15` |
| [API-convention.md](API-convention.md) | API 규약 준수 | `API-01~21` |
| [FEBE-fe-be-contract.md](FEBE-fe-be-contract.md) | FE ↔ BE 계약 정합 | `FEBE-01~16` |
| [TST-test-suite.md](TST-test-suite.md) | 테스트 스위트 품질 | `TST-01~14` |

## 🔴 읽을 때 반드시 알아야 할 것

### 1. 기준 커밋이 문서마다 다르다

감사가 도는 동안 `develop` 이 **121커밋** 나갔다. 문서 대부분은 `6b17096` 기준이고, 뒤에 수행된 일부(`CHN-` · `TST-` · `CMN-`)는 `0e8b7c8` 기준이다. **각 문서 서두에 자기 기준선이 적혀 있다.**

계획서 §3-3 의 🔴 30건은 **전부 `0e8b7c8` 에서 직접 재확인**했다. **🟠 이하는 낡은 판정이 섞여 있다** — 인용하기 전에 해당 파일을 열어 확인하라.

### 2. 줄 번호는 밀렸을 수 있다

코드 내용으로 찾아라. 줄 번호만 믿지 마라.

### 3. 확인 수준을 보라

각 발견에 **파일로 확인** / **코드 추적** / **추정** 이 붙어 있다. 감사 중 **테스트·린트·빌드·서버 기동을 한 번도 하지 않았다.** 동시성·성능·외부 라이브러리 동작 판정은 전부 정적 추론이다.

### 4. 감사 중 해결된 항목이 섞여 있다

`6b17096 → 0e8b7c8` 사이에 팀이 고친 것이 있다(계획서 부록 C). 대표적으로 **API-01 · FEBE-01(가용 인출액 미노출)은 해결됐고, PT-03(Soft 미착지)도 해소됐다.** 원본에는 그 사실이 반영돼 있지 않은 문서가 있다.

### 5. 감사 공백

**수령·마일리지 도메인은 최신 기준선으로 감사되지 못했다.** 충전·인출도 재작성 후 재감사를 완료하지 못했다. 계획서 §10-2 에 전체 목록이 있다.

## 이 기록의 성격

정제되지 않은 원본이다. 문체·형식이 문서마다 다르고, 같은 결함이 여러 문서에 다른 ID 로 나타나기도 한다(예: `mapEthersError` 오분류는 `CHN-01` · `PT-01` · `WD-02` · `EVT-01` · `RLY-02` · `TST-04` 로 여섯 번 등장한다 — 계획서 §4 가 그것을 하나로 묶었다).

**결함을 고칠 때는 계획서를 기준으로, 배경을 알고 싶을 때 이 원본을 보라.**
