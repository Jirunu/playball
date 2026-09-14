# [S15P21A503-366] Polygon Amoy 테스트넷 스마트 컨트랙트 배포 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-366](https://ssafy.atlassian.net/browse/S15P21A503-366) — `[INFRA] Polygon Amoy 테스트넷 스마트 컨트랙트 배포` |
| **계획서** | [`docs/plan/infra/S15P21A503-366-amoy-deploy.md`](../../plan/infra/S15P21A503-366-amoy-deploy.md) |
| **브랜치** | `chore/S15P21A503-366-amoy-deploy` |
| **담당** | 이예준 (INFRA) · SP 2 |
| **결과** | Polygon Amoy(chainId: 80002)에 `PointToken`과 `PredictionMarket`을 배포하고 `setMarket` 권한을 연결했다. `contracts/deployments/80002.json` 산출물을 기록하고 온체인 배포 및 조회 일치를 검증했다. |

---

## 완료 기준 대조

| # | 티켓이 요구한 것 | 상태 | 결과 |
|---|---|---|---|
| 1 | 배포 스크립트 실행 후 `contracts/deployments/80002.json` 생성 | ✅ | 산출물 기록 완료 (PointToken, PredictionMarket 주소·블록·txHash·ABI) |
| 2 | 블록 익스플로러에서 컨트랙트 확인 | ✅ | PolygonScan Amoy 에서 두 주소 모두 **컨트랙트로 존재**하고, 생성자(`0xcA27…1606`)와 생성 tx 해시가 산출물과 일치함을 확인 |

---

## 배포 상세 내역

| 항목 | 주소 / 값 | 비고 |
|---|---|---|
| **네트워크** | Polygon Amoy (chainId: 80002) | RPC: `https://polygon-amoy-bor-rpc.publicnode.com` |
| | | ⚠️ 이 줄은 처음 `rpc-amoy.polygon.technology` 로 잘못 적혀 있었다. 실제 배포에 쓴 것은 위 호스트다 ([425](https://ssafy.atlassian.net/browse/S15P21A503-425) 정정) |
| **PointToken** | `0x06413d17171006eE42cA2948a62983c111f4bc5B` | Block 47108374 |
| **PredictionMarket** | `0x86B21106779D0A24317bb338A0e8fbfd0e3c8438` | Block 47108377 |
| **setMarket Tx** | `0xc66ffa70f72536a3375fa43793cd23ac258d5343cc5bf5e9f2e0c551217efe89` | 토큰 고정 operator 연결 완료 |
| **Admin (= Minter)** | `0xcA275A44DA0E129632Aa0C8916575503C4661606` | 충전 민팅 권한 계정 |
| **Relayer** | `0x3f75668c8bce20C21C0a43B393b08010C1D6D915` | 논스 경합 방지용 분리 계정 (베팅 배치 전송) |

익스플로러 확인 링크:
- PointToken: https://amoy.polygonscan.com/address/0x06413d17171006eE42cA2948a62983c111f4bc5B
- PredictionMarket: https://amoy.polygonscan.com/address/0x86B21106779D0A24317bb338A0e8fbfd0e3c8438
- setMarket Tx: https://amoy.polygonscan.com/tx/0xc66ffa70f72536a3375fa43793cd23ac258d5343cc5bf5e9f2e0c551217efe89

---

## 온체인 권한 대조 검증

배포 직후 스크립트가 온체인 상태를 직접 읽어 대조했다.

- `PointToken.market()` = `0x86B21106779D0A24317bb338A0e8fbfd0e3c8438` (일치)
- `PointToken.minter()` = `0xcA275A44DA0E129632Aa0C8916575503C4661606` (일치)
- `PointToken.decimals()` = `0` (일치)
- `PredictionMarket.token()` = `0x06413d17171006eE42cA2948a62983c111f4bc5B` (일치)
- `PredictionMarket.admin()` = `0xcA275A44DA0E129632Aa0C8916575503C4661606` (일치)
- `PredictionMarket.relayer()` = `0x3f75668c8bce20C21C0a43B393b08010C1D6D915` (일치)
- `PredictionMarket.isNonceUsed(admin, 0)` = `false` (일치)

---

## 후속 작업 연결 (백엔드 및 프론트엔드 환경변수)

배포된 컨트랙트 주소는 후속 연동 작업(`be/.env` 및 `fe/.env`)에 다음과 같이 반영된다.

```env
# be/.env
CHAIN_ADAPTER=rpc
CHAIN_RPC_URL=https://polygon-amoy-bor-rpc.publicnode.com
CHAIN_ID=80002
CHAIN_POINT_TOKEN_ADDRESS=0x06413d17171006eE42cA2948a62983c111f4bc5B
CHAIN_MARKET_ADDRESS=0x86B21106779D0A24317bb338A0e8fbfd0e3c8438
CHAIN_ADMIN_PRIVATE_KEY=<0xcA275A44DA0E129632Aa0C8916575503C4661606 의 개인키>
CHAIN_RELAYER_PRIVATE_KEY=<0x3f75668c8bce20C21C0a43B393b08010C1D6D915 의 개인키>

# fe/.env  — 367 에서 반영한다
VITE_CHAIN_ID=80002
VITE_CHAIN_RPC_URL=https://polygon-amoy-bor-rpc.publicnode.com
# 아래 둘은 fe/.env.example 에 이름만 예약돼 있고 **읽는 FE 코드가 아직 없다**(주석 상태).
# 값을 넣어도 지금은 아무 일도 일어나지 않는다 — 367 이 소비 코드를 만들 때 함께 푼다.
# VITE_POINT_TOKEN_CONTRACT_ADDRESS=0x06413d17171006eE42cA2948a62983c111f4bc5B
# VITE_MARKET_CONTRACT_ADDRESS=0x86B21106779D0A24317bb338A0e8fbfd0e3c8438
```

---

## 검증

| # | 확인한 것 | 방법 | 결과 |
|---|---|---|---|
| 1 | 배포 3트랜잭션 성공 | `pnpm chain:deploy:amoy` | PointToken(47108374) · PredictionMarket(47108377) · setMarket |
| 2 | 배포 코드가 커밋된 ABI 와 같다 | 스크립트가 view 함수 7개를 실제 호출 | 전부 기대값 일치 (위 절) |
| 3 | **체인에 실재한다** | PolygonScan Amoy 독립 조회 | 두 주소 모두 컨트랙트, 생성자·생성 tx 해시가 산출물과 일치 |
| 4 | 코드 변경분 정적 검사 | `pnpm lint` · `pnpm typecheck` · `contracts test`(196) | 배포 전 커밋(`d70b4eb`) 시점에 통과 |

### 실행하지 못한 검증

- **RPC 직접 조회(`eth_getCode` · `eth_call`)** — 확인 셸에 외부 네트워크가 없어 수행하지 못했다.
  PolygonScan 조회(#3)로 대체했다. 배포 스크립트의 view 함수 호출(#2)이 같은 사실을
  다른 경로로 뒷받침한다.

---

## 아직 안 끝난 것 · 남은 위험

| # | 항목 | 왜 지금 안 하나 | 어디서 |
|---|---|---|---|
| 1 | **컨트랙트 소스 verify** | 티켓 완료 기준은 "익스플로러에서 컨트랙트 확인"까지다. 지금 PolygonScan 은 바이트코드만 보여 준다 | 별도 판단 (계획서 §5) |
| 2 | **전환 데이터 방침 미정** | 🔴 `be/.env` 를 지금 Amoy 로 바꾸면 기존 DB 의 `hardBalance` 가 **새 체인의 `balanceOf` 와 무관한 값**이 되어 불변식 I7 이 그 자리에서 깨진다. `indexer_cursors` 도 이전 체인 블록 번호를 들고 있다 | **372 — 368 보다 먼저 결정돼야 한다** |
| 3 | Amoy 용 `CLOSE_MARGIN_SECONDS` · `CHAIN_CONFIRMATIONS` 미정 | 로컬 값(15 / 5)을 그대로 쓰면 안 된다. 실측이 필요하다 | 370 |
| 4 | 릴레이어 계정이 아직 트랜잭션을 보낸 적 없다 | 배포는 관리자만 사용한다. 대납 경로는 이번 티켓 범위 밖 | 368 · 369 |
| 5 | FE 주소 환경변수를 읽는 코드가 없다 | `fe/.env.example` 에 이름만 예약돼 있다 | 367 |
| 6 | 두 계정의 POL 잔액 관리 | faucet 수령분이 소진되면 재수령해야 한다. 배포 실측 소요는 2,487,839 가스(30 gwei 기준 약 0.075 POL) | 운영 중 대응 |