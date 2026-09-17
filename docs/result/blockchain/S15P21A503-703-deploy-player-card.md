# [S15P21A503-703] 배포 스크립트에 PlayerCard 추가 — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-703](https://ssafy.atlassian.net/browse/S15P21A503-703) |
| 제목 | [블록체인] 배포 스크립트에 PlayerCard 추가 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) `[DEV-블록체인] 카드 NFT 발행` |
| 브랜치 | `feature/S15P21A503-703-deploy-player-card` (`develop` 기준) |
| 계획서 | [`S15P21A503-703-deploy-player-card.md`](../../plan/blockchain/S15P21A503-703-deploy-player-card.md) |
| 전제 문서 | [ADR-0015](../../adr/0015-player-card-contract.md) (결정 6·7 · §근거 4) |

**한 줄 결과** — `PlayerCard` 가 `PointToken`·`PredictionMarket` 과 같은 배포 흐름에
들어왔다. 로컬(31337)에 실제로 배포해 `deployments/31337.json` 에 주소를 남겼고,
`abi/PlayerCard.json` 이 커밋 대상 산출물로 생겼다. **남은 것은 `-704` Amoy 재배포뿐이다.**

> ✅ **완료 기준 4개를 모두 채웠다.** 검증 결과는 §4.
>
> 📝 **완료 기준 1번의 "관리자 주소 주입" 을 "릴레이어 주소 주입" 으로 정정했다.**
> `PlayerCard` 에는 관리자가 없는 것이 설계다(ADR-0015 결정 6). **Jira 티켓 본문도
> 갱신했다** — §5-1.
>
> 📝 **계획서 §7 질문 2 는 제안과 다르게 결정됐다.** 배포 스크립트가
> `CHAIN_PLAYER_CARD_ADDRESS` 를 찍는다(이름 확정). 백엔드가 아직 그 키를 읽지 않는다는
> 사실을 출력 안에 함께 적었다 — §3-2 · §6-1.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것들

처음 보는 사람을 위해 넷만 잡는다.

| 말 | 뜻 |
|---|---|
| **`abi/<Contract>.json`** | **계약 정의.** 주소가 없다. 컴파일만 하면 만들어지고 노드가 필요 없다. 백엔드 테스트가 자기 선언과 대조한다 |
| **`deployments/<chainId>.json`** | **배포 결과.** 주소·배포블록·배포txHash + ABI 사본. 노드가 있어야 만들어진다 |
| **릴레이어** | 사용자 서명을 대신 체인에 제출하는 계정. 사용자가 가스를 내지 않게 한다. 관리자와 **다른 계정**이어야 한다 (논스 경합 때문 — `env.schema.ts` 가 부팅 시 강제) |
| **`setMarket`** | `PointToken` 이 잔액을 옮길 수 있는 유일한 주소를 정하는 **1회성** setter. 두 컨트랙트가 서로를 참조해야 하는데 토큰이 먼저 배포되므로 필요하다 |

**`PlayerCard` 는 위 넷 중 `setMarket` 과 무관하다.** 이 티켓의 핵심이 거기 있다 → §2.

---

## 1. 무엇이 문제였나

`-700`(발행·서명) · `-701`(전송 차단) · `-702`(`tokenURI`)가 전부 머지되어 컨트랙트
본문은 끝났는데, **배포할 방법이 없었다.** 세 파일이 이미 자기 입으로 그 사실을 적어
두고 `-703` 을 가리키고 있었다.

| 파일 | 적혀 있던 것 |
|---|---|
| `PlayerCard.sol` | *"남은 것은 배포 배선입니다 — `abi/PlayerCard.json` 과 배포 스크립트가 `-703`"* |
| `test/PlayerCard.ts` | *"`abi/PlayerCard.json` 과 대조하지 않는다. 그 파일은 아직 없다"* |
| `contracts/README.md` | 제목이 **"`PlayerCard` — 아직 배포되지 않습니다"** |

그 결과 **`-714`(BE 인덱서 ERC-721 분기)가 카드 로그를 받아낼 준비를 끝냈는데도, 정작
감시할 주소를 얻을 데가 없었다.**

---

## 2. 구조 — 무엇이 어디에 생겼는가

### 2-1. 배포 파이프라인에서 바뀐 자리

```text
deploy-local.ts ─┐                    (네트워크마다 다른 것만 들고 있다)
                 ├─→ requireNetwork → resolveContext
deploy-amoy.ts  ─┘         │
                           ↓
                  lib/deploy-common.ts  ← 실제 변경은 전부 여기
                           │
        ┌──────────────────┼──────────────────┐
        ↓                  ↓                  ↓
   deployAndWire     recordDeployment    printBackendEnv
   ① ② ③ + ④ 신규    PlayerCard 항목 추가   CHAIN_PLAYER_CARD_ADDRESS
                                              printPermissions
                                              PlayerCard.relayer() 줄 추가
```

**두 스크립트(`deploy-local.ts` · `deploy-amoy.ts`)는 로직이 바뀌지 않았다.** 변수명
(`pair` → `set`)과 헤더 주석 한 줄뿐이다. `-563` 이 공통부를 한 곳에 모아 둔 덕분이다.

### 2-2. 배포 순서 — ④ 가 붙었다

```text
① PointToken 배포            constructor(minter)                  민터 = 관리자
② PredictionMarket 배포       constructor(token, admin, relayer)
③ token.setMarket(마켓주소)    민터만 · 1회만
④ PlayerCard 배포             constructor(relayer)                 ← -703
```

**④ 는 앞의 셋과 얽히지 않는다.** 토큰·마켓 어느 쪽도 참조하지 않고 참조당하지도 않으므로
`setMarket` 같은 **연결 단계가 아예 없다.** 발행 비용(마일리지) 차감을 백엔드가 DB 에서
끝내기 때문이다(ADR-0015 결정 7). 온체인 포인트 차감은 구조적으로 불가능하기도 하다 —
`PointToken` 잔액을 움직일 수 있는 주소는 `market()` 하나이고 `setMarket` 은 1회성이라
`PlayerCard` 를 그 자리에 넣을 수 없다.

얽히지 않으므로 ③ 앞뒤 어디에 두어도 된다. **뒤에 둔 이유는 하나다** — ①②③ 이 굳어 있어야
`PointToken`·`PredictionMarket` 주소가 재현된다 (§4-2 가 실제로 확인했다).

### 2-3. 산출물

| 경로 | 이전 | 이후 |
|---|---|---|
| `abi/PointToken.json` | ✅ | ✅ (변화 없음) |
| `abi/PredictionMarket.json` | ✅ | ✅ (변화 없음) |
| `abi/PlayerCard.json` | ❌ | ✅ **신규** |
| `deployments/31337.json` | 2개 | **3개** (`PlayerCard` 추가) |
| `deployments/80002.json` | 2개 | 2개 — **건드리지 않았다** (`-704` 몫) |

### 2-4. 이 변경을 지키는 테스트 두 겹

```text
컴파일 산출물  ==  abi/PlayerCard.json  ==  deployments/31337.json 의 PlayerCard abi
└─ test/PlayerCard.ts (신규, -703) ─┘   └──── test/deployments.ts (-564, 기존) ────┘
```

**두 겹이 필요한 이유는 잡는 시점이 다르기 때문이다.** 오른쪽은 **배포를 한 뒤에야**
잡는다. `.sol` 을 고치고 `export-abi` 를 잊은 사람은 왼쪽이 즉시 잡아야 한다.
`PointToken`·`PredictionMarket` 은 이미 그 모양이었고, `PlayerCard` 만 왼쪽이 비어 있었다.

---

## 3. 코드 — 파일별로 무엇을 왜

### 3-1. `contracts/scripts/lib/deploy-common.ts` — 변경의 본체

**(가) `DeployedPair` → `DeployedSet`, `card` 추가**

```ts
export interface DeployedSet {
  readonly token: DeployedContract;
  readonly market: DeployedContract;
  readonly card: DeployedContract;
}
```

이름을 바꾼 이유는 하나다 — **`Pair` 가 세 개를 담으면 읽는 사람이 틀린다.** 참조가
`contracts/scripts/` 안 6곳뿐이고 백엔드·테스트 어디서도 쓰지 않아 비용이 없었다.

**(나) `deployAndWire()` 에 ④ 추가**

```ts
const card = await deployOne(prefix, 'PlayerCard', [relayer.address]);
…
assertAddress(prefix, 'PlayerCard.relayer()', await cardView.relayer(), relayer.address);
```

- **연결 단계가 없으므로 배포하고 릴레이어만 대조한다.** 대조는 기존 다섯 값과 **같은
  헬퍼**(`assertAddress`)를 쓴다. 새 헬퍼를 만들지 않았다.
- `PointToken.decimals() !== 0` 같은 **추가 불변식 검사는 넣지 않았다.** `PlayerCard` 에는
  그에 해당하는 *"틀리면 FE·BE·DB 가 동시에 깨지는 상수"* 가 없다.
- `PlayerCardView` 인터페이스는 함수가 **하나뿐**이다 — 관리자가 없으니 읽어 볼 권한도
  그것 하나다.

**(다) `recordDeployment()` · `printPermissions()`**

기존 로직이 이미 `Record<string, …>` 순회라 항목 하나를 더하는 것으로 끝났다. 주소 충돌
경고도 그대로 동작한다.

### 3-2. `printBackendEnv()` — 계획서 §7 질문 2 의 결과

```text
[deploy-local]   CHAIN_PLAYER_CARD_ADDRESS=0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9
[deploy-local]   INDEXER_START_BLOCK=1
[deploy-local]   ⚠️  CHAIN_PLAYER_CARD_ADDRESS 는 백엔드가 아직 읽지 않습니다 (S15P21A503-704 에서 사용).
```

**주소를 찍기로 했지만, 안내가 실물보다 앞서 있다는 사실을 함께 찍는다.**
`be/src/common/config/env.schema.ts` 에 그 키가 아직 없어서 지금 `be/.env` 에 넣으면
**조용히 무시된다.** 경고가 없으면 "넣었는데 왜 안 되지" 가 그대로 발생한다.

`INDEXER_START_BLOCK` 은 세 컨트랙트 배포블록의 최솟값으로 바꿨다. 지금 값은 그대로
`1` 이지만(카드가 가장 늦게 배포되므로), 배포 순서가 바뀌어도 의미가 유지된다.

> ✅ **키 이름은 `CHAIN_PLAYER_CARD_ADDRESS` 로 확정됐다.** 백엔드가 이 키를 읽고 카드를
> 감시 주소에 올리는 것은 `-704` 재배포 때다. 경위는 §6-1.

### 3-3. `contracts/scripts/export-abi.ts`

```ts
const CONTRACTS = ['PointToken', 'PredictionMarket', 'PlayerCard'] as const;
```

한 줄이다. 이 파일의 기준은 *"백엔드가 대조하는 대상만 넣는다"* 인데, `-714` 가 이미
`PlayerCard` 의 `Transfer` 를 `PointToken` 것과 구분하고 있으므로 기준에 맞는다.

### 3-4. `contracts/test/PlayerCard.ts`

`it('abi/PlayerCard.json 이 컴파일 산출물과 같다')` 하나를 계약층 맨 앞(`§0`)에 넣었다.
`test/PointToken.ts` · `test/PredictionMarket.ts` 와 같은 모양이다.

**나머지 계약층은 그대로 컴파일 산출물을 읽는다.** 두 파일이 같다는 것을 이 `it` 이
보장하므로 읽는 쪽을 바꿀 이유가 없고, 바꾸면 diff 만 커진다.

파일 헤더의 ⚠️ 문단(*"그 파일은 아직 없다"*)은 이제 거짓이라 ✅ 로 교체했다.

### 3-5. `contracts/README.md`

| 위치 | 바뀐 것 |
|---|---|
| §도메인 컨트랙트 표 | `PlayerCard` 배포 배선 행 추가 (`-703` ✅) |
| §`PlayerCard` 제목 | **"아직 배포되지 않습니다"** → **"로컬에만 배포돼 있습니다"** |
| §로컬 배포 도입부 | 배포 대상에 `PlayerCard` 추가 |
| §로컬 배포 `be/.env` 블록 | `CHAIN_PLAYER_CARD_ADDRESS` 경고 인용구 추가 |
| §권한 연결 | ④ 단계 + *"관리자가 없다"* 🔴 인용구. 대조값 **다섯 → 여섯** |
| §권한 출력 예시 | `PlayerCard.relayer()` 줄 추가 |
| §`abi/` 와 `deployments/` | `export-abi` 를 잊으면 잡는 테스트 목록에 `test/PlayerCard.ts` 추가 |
| §Amoy 배포 | 순서에 `PlayerCard` · 대조값 여섯 · **"아직 실행하지 않았다"** 경고 |
| §배포 산출물 JSON 예시 | `"PlayerCard"` 항목 추가 |

---

## 4. 검증 결과 — 실제로 돌린 것

### 4-1. ABI 내보내기

```powershell
pnpm --filter contracts export-abi
```

```text
[export-abi] PointToken → …\contracts\abi\PointToken.json
[export-abi] PredictionMarket → …\contracts\abi\PredictionMarket.json
[export-abi] PlayerCard → …\contracts\abi\PlayerCard.json
```

`git status` 로 확인한 결과 **기존 두 파일은 바이트가 바뀌지 않았다** (`?? abi/PlayerCard.json`
하나만 새로 나타났다). 둘은 이미 최신이었다는 뜻이다.

### 4-2. 로컬 배포 — 완료 기준 2

```powershell
pnpm chain:node          # 터미널 A (작업 후 종료)
pnpm chain:deploy:local  # 터미널 B
```

```text
[deploy-local] PointToken       0x5FbDB2315678afecb367f032d93F642f64180aa3  (block 1)
[deploy-local] PredictionMarket 0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512  (block 2)
[deploy-local] setMarket 완료 (tx 0x72503d1e…)
[deploy-local] PlayerCard       0xCf7Ed3AccA5a467e9e704C703E8D87F634fB0Fc9  (block 4)
[deploy-local] 조회 함수 응답 확인 — 커밋된 ABI 와 배포 코드가 일치합니다.
…
[deploy-local]   PredictionMarket.relayer() = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8
[deploy-local]   PlayerCard.relayer()       = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8
```

🔴 **앞 두 주소가 정확히 재현됐다.** 계획서가 예측한 대로다 — 주소는 배포자 논스로만
정해지고 두 컨트랙트가 여전히 1·2 번째이므로, **`be/.env` 를 고칠 필요가 없다.**
`deployments/31337.json` 에서 실제로 바뀐 것은 `deployedAt` · 두 `deploymentTxHash`
(체인 세션이 달라 새로 채굴됐다) · **새 `PlayerCard` 항목**뿐이다.

### 4-3. 테스트

```powershell
pnpm --filter contracts test
```

```text
  deployments 산출물
      √ PlayerCard 의 ABI 가 abi/PlayerCard.json 과 같다 (161ms)
  PlayerCard
    √ abi/PlayerCard.json 이 컴파일 산출물과 같다 (155ms)
  316 passing (6s)      ← 0 failing
```

### 4-4. 대조가 실제로 잡는지 — 고의 훼손 시험

`abi/PlayerCard.json` 의 `"relayer"` 를 `"relayerX"` 로 한 글자 고치고 다시 돌렸다.

```text
  314 passing
  2 failing
    AssertionError: deployments/31337.json 의 PlayerCard ABI 가 낡았다. …
    AssertionError: abi/PlayerCard.json 이 낡았다. pnpm --filter contracts export-abi 를 실행하라.
```

**두 겹이 모두 울었다** (§2-4). 시험 후 파일을 원래대로 되돌렸고, 끝 개행까지 동일함을
바이트로 확인했다.

### 4-5. 린트 · 타입체크 — MR 직전 각 1회

```powershell
pnpm lint       # be · @app/shared · fe — 전부 Done
pnpm typecheck  # contracts 포함 4개 워크스페이스 — 전부 Done
```

> 📝 **`pnpm typecheck` 와 컨트랙트 테스트는 두 번 돌았다.** 리뷰 중 `-714` 가 이미
> 머지된 사실이 확인돼(§6-1) 배포 스크립트의 안내 문구를 고쳤고, **코드가 바뀐 뒤 검증을
> 다시 했다.** 로컬 배포도 다시 돌려 위 §4-2 의 출력이 최종 코드의 것이 되게 했다.
> 두 번 모두 통과했고 주소는 세 번 다 같았다.
>
> ⚠️ **`pnpm lint` 는 `contracts/` 를 포함하지 않는다** (`be`·`@app/shared`·`fe` 만 돈다).
> 이 티켓의 TypeScript 변경은 전부 `contracts/` 안이므로, 실제로 검사한 것은
> `pnpm typecheck` 쪽의 `hardhat compile && tsc --noEmit` 이다. 기존 구성이며 이 티켓이
> 만든 상태가 아니다.

### 4-6. 돌리지 않은 것

- **`pnpm chain:deploy:amoy`** — 실행은 `-704` 이고 `-606` 결정에 막혀 있다. 스크립트
  변경은 공통부에 있으므로 Amoy 경로도 함께 바뀌었지만, **Amoy 에서 실증되지 않았다.**
- **`pnpm test`(백엔드)** · **`pnpm fe:build`** — 변경 범위 밖이다. 백엔드·프론트 소스를
  건드리지 않았다.

---

## 5. 범위 밖으로 나간 두 가지 — 사용자 확인을 받고 했다

### 5-1. Jira 티켓 본문 수정

완료 기준 1번의 **"릴레이어·관리자 주소 주입"** 을 **"릴레이어 주소 주입"** 으로 고쳤다.
`PlayerCard` 의 생성자 인자는 릴레이어 하나뿐이고 **관리자를 두지 않은 것이 설계**이기
때문이다(ADR-0015 결정 6 — 관리 권한이 유출될 표면 자체를 없애는 것이 근거였다).
티켓 본문에 정정 사유와 계획서 링크를 함께 남겼다.

### 5-2. `test/PlayerCard.ts` 의 ABI 대조 `it`

티켓 완료 기준에 없다. 그 파일이 **자기 주석으로 `-703` 에 넘겨 두었고**, 넣지 않으면
`export-abi` 를 잊은 사람을 배포 전에 잡을 장치가 없어진다(§2-4). 사용자 확인을 받고 넣었다.

---

## 6. 남은 위험 · 아직 안 끝난 것

### 6-1. `CHAIN_PLAYER_CARD_ADDRESS` — 이름은 확정, 백엔드 연결은 `-704`

**키 이름은 `CHAIN_PLAYER_CARD_ADDRESS` 로 확정됐다.** 처음에는 `-714` 가 다른 이름을
고를 위험을 남은 위험으로 적었지만, 확인 결과 **그 위험은 닫혔다.**

- **`-714` 는 이미 머지돼 있다** (`4cd70da0`). Jira 상태가 `진행 중` 으로 남아 있어
  착수 시점 판단이 어긋났다 — **티켓 상태가 실제 진행과 다른 사례다.**
- **`-714` 가 한 일은 env 키 추가가 아니다.** 인덱서가 ERC-721 `Transfer` 를 **가려내게**
  한 것까지다. ERC-20 과 `topic0` 가 같아 카드가 감시 주소가 되면 ethers 가 ERC-20 조각으로
  디코딩하다 `BUFFER_OVERRUN` 으로 던지고, 커서가 전진하지 않아 영구 정지가 된다.
  **즉 `-714` 는 `-703`·`-704` 를 받을 준비를 한 방어 작업이다.**

**그래서 지금도 `env.schema.ts` 에는 이 키가 없다** (`origin/develop` 에서 확인).
지금 `be/.env` 에 넣으면 조용히 무시되므로, 그 사실을 배포 출력과 README 에 남겼다.
**키를 넣고 카드를 감시 주소에 올리는 것은 `-704` 재배포 때다.**

### 6-2. Amoy(80002)에는 아직 `PlayerCard` 가 없다

`-704` 몫이고, 그 앞에 `-606`(재배포 방침 결정)과 `-713`(OZ 이관)이 있다.
`deployments/80002.json` 은 `test/deployments.ts` 의 `ACCEPTED_DRIFT` 에 이미 선언돼
있어 이 티켓의 영향을 받지 않았다.

> ⚠️ **Amoy 경로는 코드만 바뀌고 실증되지 않았다.** 변경이 공통부에 있어 로컬에서 돈 것과
> 같은 코드지만, `deploy-amoy.ts` 를 실제로 돌린 것은 아니다.

### 6-3. 로컬 노드를 리셋했으면 백엔드 DB 도 리셋해야 한다 (기존 사항)

이 티켓이 노드를 새로 띄워 배포했으므로 해당된다. 주소는 재현되지만 **인덱서 커서는
Postgres 에 남는다** — 체인만 0 으로 돌아가면 인덱서가 읽지 못하는 구간이 생긴다.
절차는 `contracts/README.md` §노드를 리셋했으면 백엔드 DB 도 리셋하세요 에 있다.
**이 티켓은 DB 를 건드리지 않았다.**

### 6-4. Node 버전이 22.x 가 아니다 (기존 환경 사항)

모든 명령이 `WARN Unsupported engine: wanted {"node":">=22 <23"} (current: v24.18.0)` 를
찍는다. 저장소 규칙은 Node 22.x 고정(`.nvmrc` + `engines`)이다. **경고일 뿐 실패하지
않았고 이 티켓이 만든 상태도 아니지만**, 위 검증 결과가 22.x 가 아닌 런타임에서 나왔다는
점은 남긴다.

---

## 7. 변경 파일

| 파일 | 성격 |
|---|---|
| `contracts/scripts/lib/deploy-common.ts` | 수정 — ④ 단계 · 타입 확장 · env 출력 |
| `contracts/scripts/deploy-local.ts` | 수정 — 변수명 · 주석. **로직 변경 없음** |
| `contracts/scripts/deploy-amoy.ts` | 수정 — 변수명 · 주석. **로직 변경 없음** |
| `contracts/scripts/export-abi.ts` | 수정 — 목록 한 줄 |
| `contracts/abi/PlayerCard.json` | **신규** (생성물, 커밋) |
| `contracts/deployments/31337.json` | 갱신 (생성물, 커밋) |
| `contracts/test/PlayerCard.ts` | 수정 — ABI 대조 `it` 1개 · 헤더 주석 |
| `contracts/README.md` | 수정 — §3-5 표 |
| `docs/plan/blockchain/S15P21A503-703-deploy-player-card.md` | 신규 |
| `docs/result/blockchain/S15P21A503-703-deploy-player-card.md` | 신규 (이 문서) |
