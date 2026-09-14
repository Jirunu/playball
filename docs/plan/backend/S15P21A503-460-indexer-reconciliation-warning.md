# S15P21A503-460 계획 — 인덱서 대사 경고

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-460](https://ssafy.atlassian.net/browse/S15P21A503-460) |
| 제목 | [BE] 인덱서 대사 경고 구현 |
| 브랜치 | `feature/S15P21A503-460-indexer-reconciliation-warning` (base `develop` = `53bd3e4`) |
| 담당 | 이예준 |
| 상위 에픽 | [S15P21A503-440](https://ssafy.atlassian.net/browse/S15P21A503-440) |
| SP · 우선순위 | 3 · Medium |
| 해소 | `HND-10` · `TST-05` (역방향 잠금 해소) |

**완료 기준 (티켓 원문)**
> `transfer.ts` 가 마켓 주소를 검사해 양쪽 다 사용자면 warn 을 남긴다. 그 부재를 정답으로 고정한 `transfer.spec` 의 단정을 함께 뒤집는다 — 지금 테스트가 깨지는 것이 정상이고, 그 실패가 수정이 유효하다는 증거다.

---

## 0. 🔴 착수 전 확인 — 티켓의 전제가 컨트랙트로 불가능하다

티켓은 *"양쪽이 모두 사용자인 전송을 그냥 지나친다"* 를 결함으로 적었다. **그런 전송은 정상적인 계약 호출로는 일어날 수 없다.**

### 0-1. 토큰이 사용자 간 이동을 막는다

`contracts/contracts/PointToken.sol`

```solidity
function transfer(address to, uint256 value) external returns (bool) {
    if (msg.sender != _market) revert NotMarket();      // :222-223
}
function approve(address spender, uint256 value) external virtual returns (bool) {
    revert TransfersDisabled();                          // :242
}
function transferFrom(address from, address to, uint256 value) external returns (bool) {
    if (msg.sender != _market) revert NotMarket();      // :249-250
}
```

주석이 의도를 그대로 적어 두었다 — *"사용자끼리 포인트를 주고받는 것은 허용하지 않습니다"*, 그리고 `approve` 를 막은 이유가 *"열어 두면 사용자 간 전송의 우회로가 됩니다"* 다.

### 0-2. 마켓이 옮기는 세 곳도 전부 한쪽이 마켓이다

`contracts/contracts/PredictionMarket.sol`

| 줄 | 호출 | 방향 |
|---|---|---|
| `:763` | `transferFrom(request.bettor, address(this), amount)` | 사용자 → **마켓** (베팅 예치) |
| `:861` | `transfer(bettor, staked)` | **마켓** → 사용자 (환불) |
| `:909` | `transfer(bettor, payout)` | **마켓** → 사용자 (배당금 지급) |

민팅(`from = 0`)·소각(`to = 0`)을 빼면 **정상적인 모든 Transfer 로그의 한쪽은 반드시 마켓이다.**

### 0-3. 그래서 이 티켓은 단순 "결함 수정" 이 아니라 "이상 징후 탐지(카나리아)" 다

감사 `HND-10` 이 지목한 것은 ADR-0009 의 이 문장이다.

> **사용자가 컨트랙트를 직접 호출하면 DB 예약을 우회한다.** 인덱서 대사 경고로 탐지할 뿐 차단하지 못한다.

그런데 사용자가 직접 부를 수 있는 경로가 실제로는 닫혀 있다 — 토큰 전송은 위 0-1, 베팅 투입은 `placeBetBatch` 릴레이어 전용(`PredictionMarket.sol:700`, [444](./S15P21A503-444-ledger-missing-paths.md) 에서 확인).

따라서 이 경고는 단순 버그 수정이 아니라, 컨트랙트 권한 탈취나 비정상 컨트랙트 배포 등으로 **"일어나서는 안 될 사용자 간 이동이 온체인에서 발생했을 때 시스템에 즉시 사이렌을 울리는 카나리아(탐지기)"** 역할을 한다.

---

## 1. 그래도 만드는 이유 — 드리프트 카나리아와 역방향 잠금 해소

경고를 *"사용자끼리 주고받았다"* 가 아니라 **"우리 마켓으로 귀속되지 않는 Transfer 를 봤다"** 로 정의하면, 오늘 실재하는 위험을 잡는다.

| 상황 | 왜 생기나 | 지금은 |
|---|---|---|
| `CHAIN_MARKET_ADDRESS` 설정이 실제 배포와 다르다 | 배포 스크립트·환경변수 불일치 | 조용히 지나간다 |
| 토큰의 `_market` 이 우리가 아는 주소와 다르다 | `setMarket` 은 **한 번만** 되고 되돌릴 수 없다 (`PointToken.sol:204-209`) | 조용히 지나간다 |
| 앞으로 컨트랙트가 전송을 열어 준다 | 요구사항 변경 | 조용히 지나간다 |

셋 다 **베팅·배당이 우리가 모르는 주소로 흐르고 있다**는 뜻인데, 지금 코드는 `from`·`to` 가 둘 다 non-zero 이면 아무 말 없이 넘어간다.

### 1-1. 역방향 잠금(Inverse Lock)이 그 부재를 정답으로 고정하고 있다

[`be/src/indexer/handlers/transfer.spec.ts:338-365`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/indexer/handlers/transfer.spec.ts#L338-L365) 의 블록 이름이 *"마켓 전송 (from · to 둘 다 non-zero)"* 인데, 픽스처는 `WALLET → OTHER` 로 **양쪽 다 사용자 지갑**이다. 그리고 *"경고를 남기지 않는다 — 이상 상황이 아니다"* 를 단정하고 있다.

블록의 산문 근거(*"베팅 한 건마다 이 경로로 오므로 경고를 두면 정상 트래픽에 쏟아진다"*)는 **맞다.** 틀린 것은 **픽스처가 그 경우가 아니라는 것**이다 — 마켓이 한쪽에 없다. 이 잘못된 단정을 뒤집어야 한다.

---

## 2. 조사한 것 — 함정과 대응

### 2-1. 🔴 핸들러는 마켓 주소를 모른다 — 계약이 `(tx, event)` 뿐이다

```ts
export type ProjectionHandler = (
  tx: Prisma.TransactionClient,
  event: NormalizedChainEvent,
) => Promise<void>;
```

불변식 1·3 이 *"순수 DB 프로젝션 함수"* 와 *"Service 의존성 주입 금지"* 를 못 박고 있다. 핸들러 시그니처를 뜯어고치거나 `process.env` 를 몰래 읽는 대신, **핸들러가 이미 들고 있는 `tx` 로 DB 의 `users` 테이블을 조회하여 판정**한다 (6장 Q1 확정).

### 2-2. 경고가 정상 트래픽에 쏟아지면 안 된다

베팅 예치(`사용자 → 마켓`)와 배당 지급(`마켓 → 사용자`)이 이 경로로 온다.
마켓 주소는 `users` 테이블에 사용자로 등록되어 있지 않으므로, **`from` 과 `to` 가 둘 다 `users` 에 매칭될 때만(`matchedUsers.length === 2`) 경고**하면 정상 트래픽에서는 경고가 0건이다.

### 2-3. 주소 대소문자 (소문자 정규화)

체인 이벤트 로그는 체크섬 혼합 주소(EIP-55)를 줄 수 있다. 반면 DB(`users.walletAddress`)는 티켓 445 에 의해 소문자 CHECK 가 걸려 있다.
따라서 **비교 전에 `from.toLowerCase()`, `to.toLowerCase()` 로 변환**해야 한다. 변환하지 않으면 소문자/대문자 불일치로 경고가 누락될 수 있다.

---

## 3. 무엇을 할 것인가

### 3-1. `transfer.ts` — 양쪽 모두 사용자 지갑인 전송에 경고 로깅

[`be/src/indexer/handlers/transfer.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/indexer/handlers/transfer.ts)

```ts
// be/src/indexer/handlers/transfer.ts:60 라인 이후 추가 (Before / After)

// [Before]
// 마켓 ↔ 사용자 간 정상 전송 트래픽은 개별 도메인 핸들러(BetPlaced, Claimed 등)에서 처리되므로 통과
return;

// [After]
// 🔴 S15P21A503-460: 양쪽 모두 등록된 사용자인 비인가 전송 탐지 (HND-10)
// PointToken 정책상 사용자 간 직접 전송은 금지되어 있으므로,
// from 과 to 가 둘 다 DB 사용자 지갑이면 비정상적인 전송(드리프트 카나리아)이다.
const fromLower = args.from.toLowerCase();
const toLower = args.to.toLowerCase();

const matchedUsers = await tx.user.findMany({
  where: { walletAddress: { in: [fromLower, toLower] } },
  select: { id: true, walletAddress: true },
});

if (matchedUsers.length === 2) {
  logger.warn(
    `[RECONCILIATION_WARNING] 사용자 간 비인가 포인트 전송 감지: from=${args.from}, to=${args.to}, value=${args.value}, txHash=${event.txHash}#${event.logIndex}`,
  );
}
```

🔴 **원장과 잔액은 건드리지 않는다.** 경고만 남긴다 — 예치·배당은 각자의 핸들러가 처리하므로 여기서 원장을 만지면 이중 반영이다.

### 3-2. `transfer.spec.ts` — 역방향 잠금 정정 및 단위 테스트 추가

[`be/src/indexer/handlers/transfer.spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/indexer/handlers/transfer.spec.ts)

```ts
describe('마켓 전송 및 비인가 전송 경고 (S15P21A503-460)', () => {
  const MARKET_ADDR = '0x1111111111111111111111111111111111111111';

  it('마켓 ↔ 사용자 전송(정상 트래픽)에는 경고를 남기지 않는다', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const m = setUp();
    // 한쪽만 사용자 DB 에 매칭됨
    m.tx.user.findMany = jest.fn().mockResolvedValue([{ id: 1n, walletAddress: WALLET.toLowerCase() }]);

    const normalEvent = chainEvent({
      from: WALLET,
      to: MARKET_ADDR,
      value: VALUE.toString(),
    });

    await handleTransfer(m.tx, normalEvent);
    expect(warn).not.toHaveBeenCalled();
  });

  it('양쪽 모두 등록된 사용자 간 전송(비인가 전송)에는 warn 경고를 남긴다 (역방향 잠금 해소)', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const m = setUp();
    // 양쪽 모두 사용자 DB 에 매칭됨
    m.tx.user.findMany = jest.fn().mockResolvedValue([
      { id: 1n, walletAddress: WALLET.toLowerCase() },
      { id: 2n, walletAddress: OTHER.toLowerCase() },
    ]);

    const peerTransfer = chainEvent({
      from: WALLET,
      to: OTHER,
      value: VALUE.toString(),
    });

    await handleTransfer(m.tx, peerTransfer);

    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('[RECONCILIATION_WARNING] 사용자 간 비인가 포인트 전송 감지'),
    );
    // 원장·잔액은 건드리지 않아야 함
    expect(m.ptUpdate).not.toHaveBeenCalled();
    expect(m.userUpdate).not.toHaveBeenCalled();
  });
});
```

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | **재현 (Red)** | `transfer.spec.ts` 에 `WALLET → OTHER` 경고 단정을 **먼저** 넣는다 → 실패해야 한다 (`warn` 미호출) |
| 2 | **적용 (Green)** | 3-1 수정 적용 후 단위 테스트 통과 |
| 3 | 🔴 **정상 트래픽에 안 쏟아지는가** | 마켓 ↔ 사용자 전송(`WALLET → MARKET`, `MARKET → WALLET`)에서 경고 0건 검증 (2-2) |
| 4 | **대소문자 무결성** | 체크섬 대문자 주소(`WALLET.toUpperCase()`) 전송 시에도 소문자 매칭으로 정상 감지되는지 검증 |
| 5 | **원장 불변식** | 경고 발생 시에도 `users`, `point_transactions` 테이블 갱신이 전혀 발생하지 않음을 검증 |
| 6 | 전체 스위트 | `pnpm test` (특히 인덱서 및 충전/수령 테스트 스위트 무회귀 확인) |
| 7 | 정적 검사 | MR 직전 `pnpm lint` · `pnpm typecheck` · `pnpm depcruise` **각 1회** 실행 |

---

## 5. 하지 않을 것

- **원장·잔액을 건드리지 않는다.** 경고만 남긴다 — 예치·배당은 각자의 핸들러 몫이고 여기서 만지면 이중 반영이다.
- **핸들러 계약 시그니처 `(tx, event)` 를 바꾸지 않는다.**
- **`ConfigService` 나 `process.env` 를 핸들러 내부에서 직접 읽지 않는다.** (아키텍처 레이어 위반 방지).
- **컨트랙트 코드를 손대지 않는다.** 컨트랙트의 전송 제한은 이미 올바르다.
- **미등록 주소로의 전송까지 과도하게 추측하여 DB 밖으로 잡으려 하지 않는다.**

---

## 6. 열린 질문 및 확정 사항

### Q1. 마켓 주소를 핸들러에 어떻게 줄 것인가
- **결정: 안 C (DB 로 판정) 확정.**
- **근거**:
  1. 핸들러 계약(순수 프로젝션, 서비스 주입 금지)을 100% 지킨다.
  2. 티켓의 완료 기준 문구(*"양쪽 다 사용자면 warn 을 남긴다"*)와 완벽히 일치한다.
  3. 마켓 주소는 사용자로 등록될 수 없으므로 `matchedUsers.length === 2` 판정이 가장 안전하고 구현이 깔끔하다.

### Q2. 로그 레벨을 `warn` 으로 할까 `error` 로 할까
- **결정: `warn` 확정.**
- **근거**: 티켓 원문 및 감사 `HND-10` 이 명시적으로 `warn` 을 지정하고 있음. 접두사 `[RECONCILIATION_WARNING]` 을 부여하여 모니터링 시스템에서 필터링 가능하게 함.

---

## 7. 변경 대상 파일

| 구분 | 파일 경로 | 역할 |
|---|---|---|
| `MODIFY` | [`be/src/indexer/handlers/transfer.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/indexer/handlers/transfer.ts) | 양쪽 모두 사용자 지갑인 경우 대사 경고(`logger.warn`) 로직 추가 |
| `MODIFY` | [`be/src/indexer/handlers/transfer.spec.ts`](file:///c:/Users/SSAFY/ssafy/S15P21A503/be/src/indexer/handlers/transfer.spec.ts) | 역방향 잠금 해소 및 사용자 간 전송 경고 단위 테스트 추가 |
| `NEW` | [`docs/result/backend/S15P21A503-460-indexer-reconciliation-warning.md`](file:///c:/Users/SSAFY/ssafy/S15P21A503/docs/result/backend/S15P21A503-460-indexer-reconciliation-warning.md) | 결과 문서 (구현 완료 후 작성) |

---

## 8. 커밋 계획

`codex-work-rule` 에 따라 구현 완료 및 검증 통과 후 사용자 허락을 받고 아래와 같이 커밋한다.

- **커밋 메시지**: `feat: [S15P21A503-460] 인덱서 비인가 사용자 간 전송 대사 경고 구현`
- **스테이징 파일 목록**:
  ```bash
  git add be/src/indexer/handlers/transfer.ts
  git add be/src/indexer/handlers/transfer.spec.ts
  git add docs/plan/backend/S15P21A503-460-indexer-reconciliation-warning.md
  git add docs/result/backend/S15P21A503-460-indexer-reconciliation-warning.md
  ```
