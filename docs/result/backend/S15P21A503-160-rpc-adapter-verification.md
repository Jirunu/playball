# [S15P21A503-160] 실제 체인 어댑터 전환 검증 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-160](https://ssafy.atlassian.net/browse/S15P21A503-160) — `[BE] 실제 체인 어댑터 전환 검증` |
| **브랜치** | `feature/S15P21A503-160-rpc-adapter-verification` |
| **계획서** | [`docs/plan/backend/S15P21A503-160-rpc-adapter-verification.md`](../../plan/backend/S15P21A503-160-rpc-adapter-verification.md) |
| **담당** | 이예준 · SP 3 |

**한 줄 결과** — 실제 로컬 노드에 배포된 컨트랙트(`PointToken`, `PredictionMarket`)로
트랜잭션을 보내 로그 수신과 프로젝션 생성을 검증했다. **목 픽스처와 내용이 100%
일치**함을 확인했고, 배포되지 않은 빈 주소 감시 시 **조용히 멈추는 대신 즉시 에러를
던지는 가드**를 세웠다.

---

## §0 무엇이 문제였나

착수 전 실측에서 **커밋된 배포 기록(`contracts/deployments/31337.json`)의 주소에
실제 컨트랙트 코드가 없는 상태**를 발견했다 (노드가 재시작되어 초기화됨).

`eth_getLogs` 는 코드가 없는 주소를 조회해도 **에러를 내지 않고 빈 배열(`[]`)만
반환**한다. 따라서 `.env` 에 잘못된 주소가 들어가면:

```text
eth_getLogs(잘못된 주소)  →  []       (에러 아님)
인덱서                    →  커서만 전진, 원장 0건, 프로젝션 0건
로그                      →  아무 경고도 없음
```

**화면은 비어 있는데 서버는 에러 없이 건강해 보이는 치명적인 침묵 버그**가 일어난다.
`-257` 이 배선(어댑터 선택)을 검증했지만, **"주소에 진짜 컨트랙트가 있는가"** 는
어디서도 확인하지 않고 있었다.

---

## §1 구조 — 무엇이 생겼나

```text
be/src/clients/chain/adapters/rpc-chain.adapter.ts   수정   코드 존재 확인 가드 + close()
be/test/rpc-chain.integration-spec.ts                신규   opt-in 실체인 통합 스펙 (10건)
docs/SETUP.md                                        수정   실제 체인 전환 및 검증 절차 (§9)
```

### 1-1. 완료 기준의 조정 (계획서 §2-1, §5-3 C-1)

`PredictionMarket.sol` 의 `placeBetBatch` 가 스텁(`-184` 미착수)이고
릴레이어(`-186` 미착수)가 없어, 배치 제출 및 거절 로그는 물리적으로 발생시킬 수 없다.
따라서 **읽기·민팅·이벤트 생성 검증(3건)** 을 이번 티켓에서 완결하고, 배치·거절 검증은
후속 티켓으로 분리했다.

| 완료 기준 | 결과 |
|---|---|
| 로그 파싱 (`EventCreated`, `Transfer`) | ✅ 검증 완료 |
| 커서 전진 | ✅ 검증 완료 (`latest - 5`) |
| 목 환경과 결과 일치 | ✅ 프로젝션 내용 100% 일치 |
| 배치 제출 · 거절 처리 | ⚠️ 후속 티켓 분리 (`-184`·`-186` 완료 후) |

---

## §2 코드

### 2-1. `assertContractDeployed` — 코드 없는 주소에서 즉시 던진다

`RpcChainAdapter.getEvents()` 첫 호출 시 `eth_getCode` 로 바이트코드를 검사한다.
코드가 `'0x'`(빈 주소)이면 즉시 명확한 해결 가이드와 함께 에러를 던진다.

```typescript
private async assertContractDeployed(address: string): Promise<void> {
  if ((await this.provider.getCode(address)) !== '0x') return;

  throw new Error(
    `감시 주소에 컨트랙트 코드가 없습니다: ${address} — ` +
      '로컬 체인을 다시 띄웠다면 주소가 바뀝니다. `pnpm chain:deploy:local` 로 재배포한 뒤 ' +
      '출력된 CHAIN_MARKET_ADDRESS · CHAIN_POINT_TOKEN_ADDRESS 를 be/.env 에 넣으세요.',
  );
}
```

* **주소별 `Map` 캐싱:** 폴러가 주소를 하나씩 넘기므로(`[watched.address]`), 단일 캐시가
  아닌 `Map<string, Promise<void>>` 로 주소마다 독립 검사한다.
* **로그가 아닌 던지기(throw):** 에러를 던져야 인덱서 `tick()` 이 실패하여 커서가
  헛돌지 않고 스케줄러 로그에 에러가 명확히 남는다.
* **`close()` 메서드 추가:** `JsonRpcProvider` 의 내부 타이머를 정리하여 테스트 종료 후
  프로세스가 남는 현상(`Jest did not exit...`)을 해결했다.

### 2-2. 실체인 통합 스펙 (`rpc-chain.integration-spec.ts`)

실제 하드햇 노드와 DB 가 필요하므로 **환경변수 기반 opt-in**(`describe.skip`)으로 구성했다.
일반 `pnpm test` 환경을 깨뜨리지 않는다.

* **실제 트랜잭션 전송:** `token.mint()`, `market.createEvent()` 를 관리자 키로 실행.
* **내용 기반 프로젝션 비교:** 좌표(`txHash`, `blockNumber`)나 자동증가 `id` 등 체인마다
  다를 수밖에 없는 값을 제외하고, **순수 비즈니스 데이터(제목, 카테고리, 상태, 배팅금액 범위,
  옵션 라벨, 잔액 등)** 가 목 픽스처 실행 결과와 완벽히 동일함을 단정(`toEqual`).
* **빈 주소 감시 시 에러 단정:** 유령 주소 주입 시 `컨트랙트 코드가 없습니다` 예외가
  터지는지 검증 (3건).

---

## §3 검증 결과

### 3-1. 실체인 통합 스펙 (Opt-in 실행)

```powershell
$env:CHAIN_E2E_RPC_URL="http://127.0.0.1:8545"
$env:CHAIN_E2E_CHAIN_ID="31337"
$env:CHAIN_E2E_MARKET_ADDRESS="0xB0D4afd8879eD9F52b28595d31B441D079B2Ca07"
$env:CHAIN_E2E_POINT_TOKEN_ADDRESS="0x1429859428C0aBc9C2C47C8Ee9FBaf82cFA0F20f"
$env:CHAIN_E2E_ADMIN_PRIVATE_KEY="0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
pnpm --filter be exec jest --config ./test/jest-e2e.json test/rpc-chain
```

```text
PASS test/rpc-chain.integration-spec.ts
  실제 체인 어댑터 (통합)
    실제 컨트랙트가 낸 로그로 프로젝션이 만들어진다
      √ 원장에 실제 로그가 적재된다
      √ 이번 실행의 민팅 블록이 원장에 그대로 담긴다
      √ 커서가 확정 머리 뒤를 따라간다
      √ 이벤트 프로젝션이 로그 값으로 만들어진다
      √ 선택지가 라벨 순서대로 만들어진다
      √ 민팅이 원장 줄을 완료 처리하고 잔액을 늘린다
      √ 같은 시나리오를 목 어댑터로 돌리면 프로젝션이 같다
    감시 주소에 컨트랙트가 없으면 던진다
      √ 빈 주소를 감시하면 tick 이 실패한다
      √ 실패 메시지가 무엇을 해야 하는지 알려준다
      √ 여러 주소 중 하나만 비어 있어도 잡는다 — 주소별로 확인한다

Test Suites: 1 passed, 1 total
Tests:       10 passed, 10 total
```

### 3-2. 전체 스위트 및 정적 분석

```powershell
pnpm --filter be test        # 339 passed (17 suites)
pnpm --filter be test:e2e    # 181 passed · 6 todo · 10 skipped (1 skipped suite: rpc-chain 기본 스킵)
pnpm lint                    # 통과
pnpm typecheck               # 통과
pnpm depcruise               # no violations
```

---

## §4 아직 안 끝난 것 · 남은 위험

1. **배치 제출 및 거절 처리 검증 후속 분리**
   * `-184`(PredictionMarket.placeBetBatch 구현)와 `-186`(릴레이어)이 머지된 후,
     본 `rpc-chain.integration-spec.ts` 에 배치 제출 및 거절 시나리오를 추가하는
     후속 티켓을 연계한다.
2. **`contracts/deployments/31337.json` 미커밋 (결정 D-1)**
   * 로컬 체인은 기동마다 리셋되는 휘발성 환경이므로 재배포 결과 파일은 커밋하지 않았다.
   * `assertContractDeployed` 가 주소 불일치를 시끄럽게 잡아내므로 안전하다.
