# [S15P21A503-703] 배포 스크립트에 PlayerCard 추가 — 계획서

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-703](https://ssafy.atlassian.net/browse/S15P21A503-703) |
| 제목 | [블록체인] 배포 스크립트에 PlayerCard 추가 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) `[DEV-블록체인] 카드 NFT 발행` |
| 브랜치 | `feature/S15P21A503-703-deploy-player-card` (`develop` 기준) |
| 담당 | 이정태 (티켓 담당자) |
| 우선순위 | Medium |
| 전제 문서 | [`ADR-0015`](../../adr/0015-player-card-contract.md) (결정 6 · 부수확정) · [`ADR-0014`](../../adr/0014-nft-image-pin-on-mint.md) |
| 앞 티켓 | [-700](https://ssafy.atlassian.net/browse/S15P21A503-700) · [-701](https://ssafy.atlassian.net/browse/S15P21A503-701) · [-702](https://ssafy.atlassian.net/browse/S15P21A503-702) — **셋 다 `develop` 에 머지됨** |
| 뒤 티켓 | [-704](https://ssafy.atlassian.net/browse/S15P21A503-704) Amoy 재배포 (`-606` · `-713` 에 막혀 있음) · [-714](https://ssafy.atlassian.net/browse/S15P21A503-714) 인덱서 ERC-721 분기 (**진행 중**) |

**완료 기준 (티켓 원문)**

1. `deploy-common.ts` 에 PlayerCard 배포와 **릴레이어·관리자 주소 주입**이 들어가 있다
2. `pnpm chain:deploy:local` 실행 후 `deployments/31337.json` 에 PlayerCard 주소가 기록된다
3. `export-abi` 가 `abi/PlayerCard.json` 을 만든다
4. `contracts/README.md` 의 배포 순서와 권한 설명이 갱신되어 있다

> ⚠️ **1번의 "관리자 주소 주입" 은 이 컨트랙트에 해당되지 않는다.**
> `PlayerCard` 의 생성자 인자는 **릴레이어 하나뿐**이고, 그것이 설계다
> ([`PlayerCard.sol:211-218`](../../../contracts/contracts/PlayerCard.sol#L211-L218),
> ADR-0015 결정 6 — *"관리자가 없습니다"*). 관리자 주소를 넣을 자리를 만들지 않는다.
> 티켓 원문이 기존 두 컨트랙트(`constructor(token, admin, relayer)`)의 문구를 그대로
> 가져온 것으로 읽힌다. §7 열린 질문 1.

---

## 1. 왜 이 작업이 필요한가

**`PlayerCard` 는 완성됐는데 배포할 방법이 없다.**

`-700`(발행·서명) · `-701`(전송 차단) · `-702`(`tokenURI`)가 전부 머지되어 컨트랙트
본문은 끝났다. 그런데 배포 배선이 없어서 지금 상태로는 다음 셋이 전부 막혀 있다.

| 막혀 있는 것 | 왜 |
|---|---|
| **`-714` BE 인덱서 ERC-721 분기** (진행 중) | 감시할 `PlayerCard` 주소가 어디에도 없다 |
| **`-704` Amoy 재배포** | 로컬에서 한 번도 배포해 본 적 없는 스크립트를 테스트넷에 돌릴 수 없다 |
| **`test/PlayerCard.ts` 의 ABI 대조** | `abi/PlayerCard.json` 이 없어 계약층이 커밋본 대신 컴파일 산출물을 읽는다 |

세 파일이 이미 자기 입으로 *"`-703` 이 채운다"* 고 적어 두었다.

- [`PlayerCard.sol:27-29`](../../../contracts/contracts/PlayerCard.sol#L27-L29)
  — *"남은 것은 배포 배선입니다 — `abi/PlayerCard.json` 과 배포 스크립트가 `-703`"*
- [`test/PlayerCard.ts:24-30`](../../../contracts/test/PlayerCard.ts#L24-L30)
  — *"`abi/PlayerCard.json` 과 대조하지 않는다. 그 파일은 아직 없다"*
- [`contracts/README.md`](../../../contracts/README.md) §`PlayerCard` — 제목이
  **"아직 배포되지 않습니다"** 이고 *"남은 배포 전 조건은 이것 하나뿐입니다"*

**즉 이 티켓은 새 설계를 하지 않는다.** 세 곳에 이미 적혀 있는 빈칸을 메우는 일이다.

---

## 2. 현재 상태

### 2-1. 배포 스크립트

`-563` 이 공통부를 [`scripts/lib/deploy-common.ts`](../../../contracts/scripts/lib/deploy-common.ts)
한 곳에 모아 두었다. 두 스크립트는 **네트워크마다 다른 것만** 들고 있다.

```text
deploy-local.ts ─┐
                 ├─→ requireNetwork → resolveContext → deployAndWire
deploy-amoy.ts  ─┘                  → recordDeployment → printBackendEnv → printPermissions
```

`deployAndWire()` 가 하는 일이 지금은 **정확히 두 컨트랙트**에 묶여 있다.

```text
① PointToken 배포          constructor(minter = admin)
② PredictionMarket 배포    constructor(token, admin, relayer)
③ token.setMarket(마켓)    민터만 · 1회만
   → 다섯 값(market·minter·token·admin·relayer)을 읽어 대조, 하나라도 다르면 실패
```

반환 타입이 `DeployedPair { token, market }` 이고, 이 이름은 **`scripts/` 밖으로 나가지
않는다** (백엔드·테스트 어디서도 참조하지 않는다 — 확인함).

### 2-2. 산출물

| 경로 | PointToken | PredictionMarket | PlayerCard |
|---|---|---|---|
| `abi/*.json` | ✅ | ✅ | ❌ **없음** |
| `deployments/31337.json` | ✅ `0x5FbD…0aa3` (블록 1) | ✅ `0xe7f1…0512` (블록 2) | ❌ **없음** |
| `deployments/80002.json` | ✅ | ✅ | ❌ (여기는 `-704` 몫) |

`export-abi.ts` 의 대상 목록이 `const CONTRACTS = ['PointToken', 'PredictionMarket']` 로
고정돼 있다. 여기에 없는 컨트랙트는 내보내지 않는다.

### 2-3. 이 변경을 지켜보는 테스트

[`test/deployments.ts`](../../../contracts/test/deployments.ts) 가
**`deployments/*.json` 안의 ABI 사본 == `abi/*.json`** 을 대조한다 (`-564`, 감사 `ART-01`).
`31337.json` 에 `PlayerCard` 항목이 생기는 순간 이 테스트가 `abi/PlayerCard.json` 을
읽으므로, **두 산출물은 같은 MR 에서 함께 생겨야 한다.** 한쪽만 넣으면 테스트가 깨진다.

`80002.json` 은 `ACCEPTED_DRIFT` 에 선언돼 있어 이 티켓의 영향을 받지 않는다.

### 2-4. PlayerCard 가 필요로 하는 것

```solidity
constructor(address relayer_) ERC721("PlayerCard", "CARD") EIP712("PlayerCard", "1") {
    if (relayer_ == address(0)) revert ZeroAddress();
    _relayer = relayer_;
}
```

**인자 하나.** 기존 릴레이어를 재사용한다 (ADR-0015 §근거 4 — 새 지갑·새 시크릿·새 env
변수가 0개인 것이 결정의 근거였다). 조회 함수는 `relayer()` 하나뿐이고, 권한을 바꾸는
함수도 태우는 함수도 없다.

---

## 3. 무엇을 할 것인가

### 3-1. `contracts/scripts/lib/deploy-common.ts`

**① 타입을 셋으로 넓힌다.**

```ts
// DeployedPair → DeployedSet (항목이 셋이 되므로 "Pair" 가 거짓이 된다)
export interface DeployedSet {
  readonly token: DeployedContract;
  readonly market: DeployedContract;
  readonly card: DeployedContract;
}
```

이름을 바꾸는 이유는 하나다 — **`Pair` 가 세 항목을 담으면 읽는 사람이 틀린다.**
참조가 `scripts/` 안 6곳뿐이라 비용이 거의 없다 (§2-1).

**② `deployAndWire()` 에 ④ 단계를 붙인다.**

```text
① PointToken 배포
② PredictionMarket 배포
③ token.setMarket(마켓)        ← 기존 ①②③ 은 건드리지 않는다
④ PlayerCard 배포              constructor(relayer)
   → card.relayer() 를 읽어 relayer.address 와 대조
```

- **③ 뒤에 붙인다.** `PlayerCard` 는 다른 둘과 아무 의존이 없으므로 순서 자유도가 있는데,
  기존 ①②③ 의 서사(문서·주석·`PointToken` 주소 재현)를 흔들지 않는 자리가 뒤다.
- 대조는 **기존 다섯 값과 같은 방식**으로 붙인다 (`assertAddress`). 새 헬퍼를 만들지 않는다.
- `decimals !== 0` 같은 추가 불변식 검사는 넣지 않는다. `PlayerCard` 에는 그에 해당하는
  *"틀리면 FE·BE·DB 가 동시에 깨지는 상수"* 가 없다.

**③ `recordDeployment()` · `printPermissions()` 에 항목을 더한다.**

- `recordDeployment` — `deployed` 맵에 `PlayerCard: set.card` 추가. 파일 병합·주소 충돌
  경고 로직은 그대로 쓴다 (이미 `Record<string, …>` 순회라 항목 수에 열려 있다).
- `printPermissions` — `PlayerCard.relayer()` 한 줄 추가 + *"관리자가 없다 · 전송이 막혀
  있다"* 한 줄. 지금 찍는 *"쓰기 함수 6개"* 안내에 `mintFor` 를 더한다.

**④ `printBackendEnv()` 에 `CHAIN_PLAYER_CARD_ADDRESS` 를 더한다** (§7 결정 2).
주소 줄 하나와, **백엔드가 아직 그 키를 읽지 않는다**는 경고 한 줄을 함께 찍는다.

### 3-2. `contracts/scripts/export-abi.ts`

```ts
const CONTRACTS = ['PointToken', 'PredictionMarket', 'PlayerCard'] as const;
```

한 줄이다. 파일 상단 주석에 *"백엔드가 대조하는 대상만 넣는다"* 는 기준이 적혀 있는데,
`-714` 가 `PlayerCard` 의 `Transfer` 를 구분해야 하므로 기준에 맞는다.

### 3-3. `contracts/abi/PlayerCard.json` · `contracts/deployments/31337.json` (생성물, 커밋)

- `pnpm --filter contracts export-abi` 로 `abi/PlayerCard.json` 생성
- `pnpm chain:node` + `pnpm chain:deploy:local` 로 `31337.json` 갱신 → §7 열린 질문 3

`PointToken` · `PredictionMarket` 의 주소는 **바뀌지 않는다.** 주소는 배포자 논스로만
정해지고 두 컨트랙트가 여전히 1·2 번째이기 때문이다. `be/.env` 를 고칠 필요가 없다.

### 3-4. `contracts/test/PlayerCard.ts` — ABI 대조 한 겹 (§7 열린 질문 4)

파일이 스스로 *"이 한 겹만 `-703` 으로 미뤄진 것"* 이라고 적어 두었다. 대상은 둘이다.

- 헤더 주석 `24-30행` 의 ⚠️ 문단 교체
- `it('abi/PlayerCard.json 이 컴파일 산출물과 같다')` 추가
  — `test/PointToken.ts:43-50` 과 같은 모양

### 3-5. `contracts/README.md`

| 위치 | 바꿀 것 |
|---|---|
| §도메인 컨트랙트 표 | `PlayerCard` 세 줄 뒤에 배포 상태 반영 |
| §`PlayerCard` — **"아직 배포되지 않습니다"** | 제목과 첫 불릿을 갱신. `abi/`·스크립트가 생겼고 **남은 것은 `-704`(Amoy)** 뿐 |
| §`abi/` 와 `deployments/` | 백엔드가 읽는 파일 목록에 변화 없음 — 그대로 둠 |
| §권한 연결 — 배포 순서 | ①②③ 아래 **④ PlayerCard** 추가. *"관리자가 없다"* 를 여기서 한 번 더 못 박는다 |
| §권한 출력 예시 블록 | `PlayerCard.relayer()` 줄 추가 |
| §배포 산출물 JSON 예시 | `"PlayerCard": { … }` 추가 |
| §Amoy — 배포 | *"`PointToken` → `PredictionMarket` → `setMarket` 순서"* 문장에 ④ 반영 |

---

## 4. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | `export-abi` 에 PlayerCard 추가 | `pnpm --filter contracts export-abi` → `abi/PlayerCard.json` 생성 확인 |
| 2 | 배포 스크립트에 ④ 추가 | `pnpm chain:node` 띄우고 `pnpm chain:deploy:local` → 출력에 `PlayerCard 0x… (block N)` · `PlayerCard.relayer() = <Account #1>` |
| 3 | 산출물 기록 | `deployments/31337.json` 에 `PlayerCard` 키 · 주소 · `deploymentBlock` · abi 존재 |
| 4 | 산출물 ABI 가 커밋본과 같다 | `pnpm --filter contracts test` → `deployments 산출물 › 31337.json › PlayerCard 의 ABI 가 abi/PlayerCard.json 과 같다` 통과 |
| 5 | 대조 실패가 실제로 잡히는가 | `abi/PlayerCard.json` 을 일부러 한 글자 고쳐 4번이 **실패**하는지 보고 되돌린다 |
| 6 | 기존 테스트 무손상 | `pnpm --filter contracts test` 전체 초록 (`PointToken` · `PredictionMarket` · `PlayerCard` · `deployments`) |
| 7 | 린트·타입체크 | MR 직전 `pnpm lint` · `pnpm typecheck` **각 1회** |

> `pnpm chain:deploy:amoy` 는 **돌리지 않는다.** 실행은 `-704` 이고 `-606` 결정에 막혀 있다.

---

## 5. 하지 않을 것

- **Amoy 에 배포하지 않는다.** `deployments/80002.json` 은 손대지 않는다 (`-704`, `-606` blocks).
- **`PlayerCard.sol` 을 고치지 않는다.** 컨트랙트 본문은 `-700`·`-701`·`-702` 로 끝났다.
- **백엔드를 건드리지 않는다.** `env.schema.ts` 에 `CHAIN_PLAYER_CARD_ADDRESS` 를 넣는 것도,
  인덱서에 세 번째 감시 주소를 붙이는 것도 **`-714` 의 범위**다 (ADR-0015 §뒤따르는 결정).
- **`PointToken` · `PredictionMarket` 의 배포 순서·권한 연결을 바꾸지 않는다.**
- **OpenZeppelin 이관(`-713`)을 하지 않는다.** 두 스타일 공존은 그대로 둔다.
- **`PlayerCard` 에 관리자·권한 변경 함수를 만들지 않는다** (ADR-0015 결정 6).
- **`hardhat.config.ts` 의 `evmVersion`(cancun) 을 건드리지 않는다.** 탐색기 검증은 `-565`.

---

## 6. 예상 변경 파일

| 파일 | 성격 |
|---|---|
| `contracts/scripts/lib/deploy-common.ts` | 수정 — ④ 단계 · 타입 확장 |
| `contracts/scripts/deploy-local.ts` · `deploy-amoy.ts` | 수정 — 변수명(`pair` → `set`) · 주석 한 줄. **로직 변경 없음** |
| `contracts/scripts/export-abi.ts` | 수정 — 목록 한 줄 |
| `contracts/abi/PlayerCard.json` | **신규 (생성물, 커밋)** |
| `contracts/deployments/31337.json` | 갱신 (생성물, 커밋) |
| `contracts/test/PlayerCard.ts` | 수정 — ABI 대조 `it` 1개 (열린 질문 4 승인 시) |
| `contracts/README.md` | 수정 — §3-5 표 |
| `docs/plan/blockchain/…` · `docs/result/blockchain/…` | 신규 |

---

## 7. 열린 질문 — 착수 전 결정이 필요하다

> ✅ **네 질문 모두 2026-09-17 사용자 확인으로 닫혔다.** 각 항목 아래 `결정` 줄이 답이다.
> 질문 2 는 제안과 **다르게** 결정됐다.

### 질문 1. 완료 기준의 "관리자 주소 주입" 을 어떻게 읽을까

`PlayerCard` 에는 관리자가 **없다** (ADR-0015 결정 6 — 권한 유출 표면 자체를 없애는 것이
결정의 근거였다). 티켓 문구를 그대로 따르려면 컨트랙트를 고쳐야 하는데, 그것은 `-700`~`-702`
가 끝낸 설계를 뒤집는 일이다.

> **제안: 릴레이어만 주입한다.** 티켓 문구는 기존 두 컨트랙트의 표현이 옮겨 붙은 것으로
> 보고, 완료 기준 1번을 *"PlayerCard 배포와 **릴레이어** 주소 주입"* 으로 읽는다.
> 승인되면 **Jira 티켓 본문도 함께 고친다** (`-702` 에서 같은 방식으로 처리한 선례가 있다).
>
> ✅ **결정 — 제안대로.** 릴레이어만 주입하고 **Jira 티켓 본문의 완료 기준 1번을 수정**한다.
> `PlayerCard.sol` 은 건드리지 않는다.

### 질문 2. `printBackendEnv` 에 `CHAIN_PLAYER_CARD_ADDRESS` 를 찍을까

`be/src/common/config/env.schema.ts` 에 그 키가 **아직 없다.** 지금 찍으면 안내가 실물보다
앞서고, 그 상태로 `.env` 에 적은 사람은 조용히 무시되는 값을 갖게 된다.
반대로 안 찍으면 `-714` 담당자가 주소를 `deployments/31337.json` 에서 직접 찾아야 한다.

> **제안: 찍지 않는다.** 대신 `printPermissions` 가 `PlayerCard` 주소와
> `relayer()` 를 찍고, 백엔드 안내 블록 끝에 *"카드 주소는 `-714` 가 env 키를 정한
> 뒤에 넣는다"* 한 줄만 남긴다. env 키의 이름·필수 여부는 인덱서를 만드는 쪽이 정하는 게
> 맞다 (ADR-0015 가 세 번째 감시 주소를 **BE 파트의 뒤따르는 결정**으로 넘겼다).
>
> 🔴 **`-714` 가 진행 중이므로 이 결정은 그쪽 담당자와 겹칠 수 있다.** 지금 합의해 두는 편이 낫다.
>
> ✅ **결정 — 제안과 다르다. `CHAIN_PLAYER_CARD_ADDRESS` 를 찍는다.**
> `-714` 담당자가 주소를 산출물에서 찾아다니지 않게 하는 쪽을 택했다.
> 대신 **안내가 실물보다 앞서 있다는 사실을 출력 안에 적는다** — 그 키를 지금 `be/.env` 에
> 넣어도 `env.schema.ts` 가 읽지 않아 조용히 무시된다는 한 줄을 붙인다.
> 키 이름을 여기서 먼저 못 박는 셈이므로, `-714` 가 다른 이름을 고르면 이 출력을 고쳐야 한다.
>
> ✅ **추가 확인 (작업 중).** 사용자가 **`CHAIN_PLAYER_CARD_ADDRESS` 로 확정**했고,
> **`-714` 는 이미 머지됐다** (Jira 상태는 `진행 중` 으로 남아 있어 착수 시점 판단이
> 어긋났다). `-714` 가 한 일은 인덱서가 ERC-721 `Transfer` 를 **가려내게** 한 것까지이고,
> `env.schema.ts` 에 키를 넣고 카드를 감시 주소로 올리는 것은 **`-704` 재배포 때**다.
> 이름 충돌 위험은 닫혔다.

### 질문 3. 로컬 체인을 띄워 실제 배포를 돌려도 되는가

완료 기준 2번은 **실제 실행**을 요구한다. `pnpm chain:node` 를 백그라운드로 띄우고
`pnpm chain:deploy:local` 을 돌려야 `deployments/31337.json` 이 갱신된다.

- 기존 `PointToken` · `PredictionMarket` **주소는 그대로 재현된다** (배포 논스가 같다)
- 바뀌는 것은 `deployedAt` · `deploymentTxHash` · `PlayerCard` 항목
- 작업이 끝나면 노드를 내린다

> **제안: 돌린다.** 안 돌리면 완료 기준 2번을 채울 수 없다.
> 다만 **다른 팀원이 로컬 노드를 쓰고 있다면 8545 포트가 충돌**하므로, 지금 띄워도
> 되는지 확인이 필요하다.
>
> ✅ **결정 — 제안대로.** 노드를 띄워 실제로 배포하고, 끝나면 내린다.

### 질문 4. `test/PlayerCard.ts` 에 ABI 대조 테스트를 넣을까

티켓 완료 기준에는 없다. 다만 그 파일이 **자기 주석으로 `-703` 에 넘겼고**, 넣지 않으면
`abi/PlayerCard.json` 이 생긴 뒤에도 *"커밋된 ABI 가 낡았다"* 를 잡는 장치가
`test/deployments.ts` 의 간접 경로 하나뿐이 된다 — 그쪽은 **배포를 한 뒤에야** 잡는다.

> **제안: 넣는다.** `it` 하나 + 주석 한 문단이고, `PointToken`·`PredictionMarket` 과
> 모양이 같아진다. 범위를 넓히는 것이 부담이면 별도 티켓으로 빼도 된다.
>
> ✅ **결정 — 제안대로.** `test/PlayerCard.ts` 에 ABI 대조 `it` 을 넣는다.

---

## 8. 진행 순서

1. **열린 질문 4개 확인** ← 여기서 멈춘다
2. `export-abi.ts` + `pnpm --filter contracts export-abi` → `abi/PlayerCard.json`
3. `deploy-common.ts` ④ 단계 · 타입 확장 → 두 스크립트 변수명 정리
4. `pnpm chain:node` (백그라운드) → `pnpm chain:deploy:local` → `31337.json` 확인 → 노드 종료
5. `test/PlayerCard.ts` ABI 대조 (질문 4 승인 시) → `pnpm --filter contracts test`
6. `contracts/README.md` 갱신
7. `pnpm lint` · `pnpm typecheck` 각 1회
8. `docs/result/blockchain/S15P21A503-703-deploy-player-card.md`
9. **커밋 계획 제시 → 허락 후 커밋**
