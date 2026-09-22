# [S15P21A503-760] NFT 민팅 API (관문·마일리지 차감·핀) — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-760](https://ssafy.atlassian.net/browse/S15P21A503-760) |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) |
| 브랜치 | `feature/S15P21A503-760-nft-mint-api` (`develop` 기준) |
| 계획서 | [`S15P21A503-760-nft-mint-api.md`](../../plan/backend/S15P21A503-760-nft-mint-api.md) |
| SP · 우선순위 | 5 · High |

**한 줄 결과** — `-714`~`-717` 이 만든 재료(표·관문·Pinata 클라이언트·비용 결정)를 **처음으로
이어 붙였다.** 업로드 → 관문(차감 + `imageCid`) → 실패 시 `unpin` 순서를 지키는 API 가 생겼고,
그 과정에서 **`PinataModule` 에 목 갈래를 붙여야 했다**(§3-4).

---

## 0. 먼저 알아야 할 것

| 용어 | 뜻 |
|---|---|
| **관문** | 발행 절차의 **되돌릴 수 있는 마지막 지점.** `nft_mints` 행에 `imageCid` 를 쓰는 순간이고, 부분 유니크 인덱스가 여기서 1인 1민팅을 강제한다 |
| **핀(pin)** | IPFS 에 파일을 올려 유지하는 것. **한 번 퍼지면 회수할 수 없다** |
| **마일리지** | 베팅 정산으로 쌓이는 오프체인 포인트. 발행 비용으로 쓴다 |
| **릴레이어** | 사용자 대신 체인에 트랜잭션을 보내고 가스를 내주는 서버 계정 |

---

## 1. 이 API 가 지키는 것은 **순서**다

```text
① 선검사 (비차감)         이미 발행했나 · 결정 대기 상태인가 · 잔액은 있나
      ↓                    🔴 편의 장치다. 보증은 ③ 이 한다
② Pinata 업로드            🔴 외부 HTTP — 트랜잭션 밖
      ↓
③ [ 마일리지 차감 + imageCid·pinataFileId·spentMileage 기록 ]   한 트랜잭션 = 관문
      ↓
④ 실패하면 unpin           유니크 위반이든 잔액 부족이든
```

**②를 트랜잭션에 넣으면 안 된다.** 수 MB 전송이 끝날 때까지 DB 커넥션을 잡고, 커넥션 풀이
마른다. 그래서 ③ 이 **트랜잭션 경계로 쓸 수 있는 첫 지점**이다.

---

## 2. 🔴 설계에서 먼저 푼 문제 — 서명이 CID 를 요구한다

착수 전에 ADR 두 개가 맞물려 만든 모순을 찾았다.

[ADR-0015 §결정 4](../../adr/0015-player-card-contract.md) 의 서명 구조:

```
MintCard(address owner, string cid, uint256 nonce, uint64 deadline)
                        ^^^^^^^^^^
```

그런데 [`pinata_integration.md` §5](../../pinata_integration.md) 의 순서는 **업로드가 끝나야
CID 가 존재한다.** → **사용자는 아직 없는 값에 서명할 수 없다.**

**담당자 결정으로 A 를 택했다** — 발행을 **두 단계**로 나눈다.

```text
생성 완료(DECIDING) → 알림 → 사용자가 민팅 선택
                                  ↓
                  이 API: 업로드 · 관문 · 차감  →  cid 반환
                                  ↓
                  사용자가 그 cid 로 서명       →  -761 이 받아 전송
```

기각한 대안: **B**(BE 가 CID 를 미리 계산) 는 Pinata 가 매기는 값과 한 글자라도 다르면 서명이
통째로 무효가 되는데 그것을 미리 검증할 방법이 없었다. **C**(서명에서 `cid` 제거) 는 컨트랙트
재배포라 `-700`~`-703` 을 다시 여는 일이다.

**그래서 이 API 의 범위는 관문 통과까지다.** 체인 전송은 `-761` 이 한다.

---

## 3. 구조 — 무엇이 어디에 생겼나

```
packages/shared/src/
└── nft-mint.ts                        ← 상태 6값 + 비용 상수 (FE·BE 공용)

be/src/modules/nft/                    ← 신규 모듈
├── nft.module.ts
├── nft-mints.service.ts               ← 순서를 지키는 곳
├── nft-mints.controller.ts
├── nft-mints.service.spec.ts
└── dto/mint-nft.response.dto.ts

be/src/clients/pinata/adapters/
└── mock-pinata.adapter.ts             ← 🔴 §3-4 때문에 필요해졌다
```

| 파일 | 변경 |
|---|---|
| `packages/shared/src/nft-mint.ts` · `index.ts` | 신규 · export |
| `be/src/modules/nft/` (5개) | 신규 |
| `be/src/clients/pinata/adapters/mock-pinata.adapter.ts` | 신규 |
| `be/src/clients/pinata/pinata.module.ts` · `pinata.module.spec.ts` | 어댑터 스위치 |
| `be/src/common/config/env.schema.ts` | `PINATA_ADAPTER` + refine |
| `be/src/common/errors/codes.ts` | 에러 코드 3개 |
| `be/src/app.module.ts` · `be/.env.example` | 모듈 등록 · 설정 설명 |

### 3-1. 상수를 `packages/shared` 에 뒀다

[ADR-0016](../../adr/0016-nft-mint-mileage-deduction.md) 이 위치 결정을 이 티켓에 넘기며
*"FE 가 화면에 비용을 보여줘야 하면 공용"* 이라는 기준을 줬다. FE 티켓
[-766](https://ssafy.atlassian.net/browse/S15P21A503-766)·[-767](https://ssafy.atlassian.net/browse/S15P21A503-767)
이 **비용과 상태를 모두 화면에 보여준다.** 그래서 공용이다.

상태는 6값이다 — `GENERATING → DECIDING → MINTING → MINTED / FAILED`, 그리고 만료가
`EXPIRED`. 계획 단계의 5값에 `EXPIRED` 를 더했다(`-763` 이 쓴다).

### 3-2. 차감은 판정과 **한 문장**이다

```ts
const deducted = await tx.user.updateMany({
  where: { id: userId, mileageBalance: { gte: NFT_MINT_COST } },
  data: { mileageBalance: { decrement: NFT_MINT_COST } },
});
if (deducted.count === 0) throw /* 422 */;
```

읽고 비교한 뒤 쓰면 동시 요청 둘이 같은 잔액을 읽어 **둘 다 통과한다.**
`raffle-entries.service.ts:209-226` 이 이미 쓰는 모양을 그대로 빌렸다.

### 3-3. 차감이 기록보다 **먼저**다

같은 트랜잭션 안에서도 순서를 뒀다. 잔액이 모자라면 `imageCid` 를 쓰기 전에 끝나 **관문을
소모하지 않는다.** 반대로 하면 되감기더라도 그 사이 다른 요청이 관문에서 막힌다.

`nftMint.updateMany` 의 `where` 에 `status: DECIDING, imageCid: null` 을 실어 **낙관적 잠금**
역할을 시켰다 — 같은 행에 두 요청이 들어오면 뒤엣것은 0행을 갱신하고 차감도 함께 되감긴다.

### 3-4. 🔴 `PinataModule` 에 목 갈래를 붙였다 — 예고됐던 일이다

[-716 결과 문서](./S15P21A503-716-pinata-client.md) 가 이렇게 적어 뒀다.

> **인계**: 파이프라인 티켓이 `PinataModule` 을 import 하는 순간, **토큰이 없는 환경의 부팅이
> 그때 깨진다.** 그 티켓에서 목 어댑터가 필요한지 판단해야 한다.

**이 티켓이 그 순간이었다.** 확인해 보니 `be/.env.test` 에 `PINATA_JWT` 가 **없다** — 목이
없으면 `NftModule` 을 `AppModule` 에 넣는 순간 **e2e 와 CI 부팅이 통째로 깨진다.**

그래서 `CHAIN_ADAPTER`·`AI_ADAPTER` 와 **같은 모양**으로 `PINATA_ADAPTER` 를 뒀다.

| | |
|---|---|
| 기본값 | `mock` — 토큰 없이 로컬·CI 가 돈다 |
| 운영 | `http` 를 **명시**해야 한다 |
| 안전장치 | `http` 인데 토큰이 없으면 **env 검증이 부팅을 막는다**(refine) |

🔴 **운영에 `mock` 이 올라가면 조용히 망가진다** — 발행이 "성공" 하고 **열리지 않는 CID 가
체인에 박힌다.** 그래서 목이 돌려주는 값은 `mock-bafy-...` 로 **한눈에 가짜인 형태**로 뒀고,
env 주석과 모듈 주석 양쪽에 🔴 로 적었다.

---

## 4. 검증 결과

| 대상 | 명령 | 결과 |
|---|---|---|
| NFT · Pinata 스펙 | `npx jest src/modules/nft src/clients/pinata` | **34 passed** |
| 백엔드 단위 전체 | `npx jest` (be) | **1696 passed** / 77 suites |
| 모듈 경계 | `pnpm depcruise` | **위반 0** (396 모듈 · 1687 의존성) |
| 린트 | `pnpm lint` | **통과** (14건 → 수정 → 통과) |
| 타입체크 | `pnpm typecheck` | **통과** (be · fe · shared · contracts) |

### 완료 기준 대조

| # | 기준 | 어떻게 지켰나 |
|---|---|---|
| 1 | 선검사 → 업로드 → [차감 + `imageCid`] 순서 | 스펙이 **업로드 호출 순서가 트랜잭션보다 앞**인지 `invocationCallOrder` 로 단언 |
| 2 | 차감이 `updateMany` + `where` 한 문장 | 스펙이 인자를 통째로 단언 |
| 3 | 관문 실패 시 `unpin` | 잔액 부족 · P2002 · 0행 갱신 **세 경로 모두** 단언 |
| 4 | `spentMileage` 스냅샷 + 비용 상수 | `NFT_MINT_COST = 1_000n` (공용) · 기록 인자 단언 |

**특히 본 것** — `unpin` 이 실패해도 **원래 오류가 그대로 올라온다.** 사용자가 받아야 할 것은
*"왜 발행이 실패했나"* 이지 *"정리에 실패했다"* 가 아니다.

---

## 5. 아직 안 끝난 것 · 남은 위험

### 5-0. 🔴 e2e 가 단위 테스트로는 못 잡는 결함을 잡았다

`-763` 까지 끝낸 뒤 e2e 를 돌렸더니 **48개 스위트 중 30개가 깨졌다** — 672건 실패.
원인은 `prisma.user` 가 `undefined` 였고, 진짜 이유는 이것이다.

> **`NftModule` 이 `PrismaModule` 을 import 하지 않았다.**

이 저장소의 `PrismaModule` 은 **전역이 아니다.** 머리말이 *"각 도메인 모듈에서 개별적으로
import 하여 DB 의존성을 명시적으로 드러낸다"* 로 그렇게 정해 뒀고, 빠뜨리면 `PrismaService`
주입이 실패해 **앱 부팅이 통째로 깨진다.**

🔴 **단위 테스트로는 절대 잡을 수 없었다.** 스펙이 `new NftMintsService(prisma, pinata)` 로
서비스를 직접 만들기 때문에 **DI 배선을 타지 않는다.** 1696건이 전부 통과하는 동안 앱은
부팅조차 못 하는 상태였다.

고친 뒤 **e2e 980건 전부 통과**했다. 모듈 주석에 이유를 남겨 뒀다.

### 5-1. 실행하지 않은 것

- **실 Pinata 로 이 경로를 태우지 않았다.** e2e 는 `PINATA_ADAPTER=mock` 으로 돌았다 —
  `.env.test` 에 토큰이 없어서이고, 그것이 목을 만든 이유이기도 하다.
  `-716` 이 클라이언트 자체는 실 계정으로 확인했다.
- **동시 요청 경합을 실제로 재현하지 않았다.** 관문이 실제로 막는지는
  `db-constraints.integration-spec.ts`(`-715`)가 DB 수준에서 이미 보고 있고, 앱이 그 판정을
  어떻게 다루는지는 단위 스펙이 본다. **둘을 잇는 "같은 사용자로 동시에 두 번 민팅" 테스트는
  없다.**

### 5-2. 남은 위험

- 🔴 **운영 `PINATA_ADAPTER` 를 `http` 로 바꾸는 것을 잊으면 조용히 망가진다.** 발행이
  성공하고 열리지 않는 CID 가 체인에 박힌다. **배포 체크리스트에 들어가야 한다.**
- 🔴 **차감 후 서명 전에 사용자가 이탈하면 마일리지가 빠진 채 남는다.** A 안의 대가다 —
  `MINTING` 상태로 멈춘 행이 생긴다. **`-762`(환불 경로)가 이 경우를 다뤄야 하고, 그 티켓의
  범위가 계획보다 넓어졌다.**
- 🟡 **`NFT_MINT_COST` 1,000 은 실사용 검증이 없다.** 시연에서 아무도 못 모으면 낮춰야 한다.
  스냅샷 덕에 바꿔도 과거는 왜곡되지 않는다.
- 🟡 **상태 전이가 이 API 가 쓰는 것(`DECIDING → MINTING`)만 있다.** 나머지 전이는 `-759`·
  `-761`·`-762`·`-763` 이 각자 만든다 — 한곳에 모으는 편이 나을 수 있다.

### 5-3. 이어지는 것

| 티켓 | 이 티켓이 넘기는 것 |
|---|---|
| [-761](https://ssafy.atlassian.net/browse/S15P21A503-761) | **서명 제출 API 가 여기로 간다** (§2 의 A 안) |
| [-762](https://ssafy.atlassian.net/browse/S15P21A503-762) | 차감 후 이탈한 `MINTING` 행의 환불 (§5-2) |
| [-763](https://ssafy.atlassian.net/browse/S15P21A503-763) | 이 티켓이 정의한 상태 상수를 쓴다 |
| [-765](https://ssafy.atlassian.net/browse/S15P21A503-765) | 🔴 **이 티켓보다 먼저 머지돼야 한다** |
