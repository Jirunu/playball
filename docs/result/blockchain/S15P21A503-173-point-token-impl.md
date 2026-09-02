# S15P21A503-173 — 포인트 토큰 컨트랙트 구현 (결과)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-173](https://ssafy.atlassian.net/browse/S15P21A503-173) `[BE] 포인트 토큰 컨트랙트 구현` |
| 상위 에픽 | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| 브랜치 | `feature/S15P21A503-173-point-token-impl` (`develop` 기준) |
| 계획서 | [`docs/plan/blockchain/S15P21A503-173-point-token-impl.md`](../../plan/blockchain/S15P21A503-173-point-token-impl.md) |
| 설계 근거 | [ADR-0005](../../adr/0005-closed-point-token.md) (승인, `-166`) |
| 담당 (Jira) | 이정태 · 상태 `진행 중` (이미 그 상태였다) |

**한 줄 결과**
`PointToken` 의 쓰기 함수 5개를 구현하고 권한(`market`·`minter`)을 온체인에 저장했다.
**잔액을 움직일 수 있는 것은 마켓뿐이고 사용자 간 전송은 막았다.**
`PredictionMarket` 에는 `token`·`admin`·`relayer` **저장 공간과 조회만** 넣었다.
로컬 노드에 실제로 배포해 다섯 값이 기대값과 같은 것을 확인했고,
`-159` 에서 이관된 체크리스트 3개가 모두 닫혔다.

> **작업 중 결정이 한 번 바뀌었다.** 계획서 §7-3 은 `transfer`·`approve` 를 표준대로
> 구현하기로 확정했고 실제로 그렇게 만들었는데, 그 뒤 사용자가 사용자 간 포인트 거래를
> 막고 싶다고 지시해 마켓 전용으로 좁혔다. 배포 전이라 비용 없이 바꿀 수 있었다.
> 경위와 근거는 계획서 §7-3 재결정 블록과 이 문서 §2-2 에 있다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것들

블록체인 배경이 없어도 읽을 수 있도록 먼저 잡아 둔다.

| 용어 | 뜻 |
|---|---|
| **컨트랙트 주소** | 배포하면 컨트랙트가 받는 고유 주소. 서비스 전체에 `PointToken` 은 **하나**뿐이다 |
| **지갑 주소** | 사용자 개인의 주소. `PointToken` 안의 **잔액 표의 행 이름**이다 |
| `constructor` | 배포 순간 **한 번만** 실행되는 초기화 코드 |
| `immutable` | `constructor` 에서만 값을 넣을 수 있고 그 뒤로는 **쓰는 코드를 만들 수 없는** 변수 |
| `msg.sender` | 지금 이 함수를 호출한 주소. 컨트랙트가 부르면 **그 컨트랙트의 주소**다 |
| `revert` | 실행을 중단하고 **그 트랜잭션의 모든 상태 변경을 되돌린다.** 절반만 반영되는 일이 없다 |
| **고정 operator** | `approve` 없이 남의 잔액을 옮길 수 있는 주소. 우리 서비스에서는 `PredictionMarket` **하나뿐**이다 |
| **민터** | 발행 권한자. 우리는 **관리자 계정과 같다** (ADR-0005 §근거 4) |

`PointToken` 이 들고 있는 것은 **잔액 표와 총 발행량**뿐이다. 예측 이벤트·베팅·배당은
전부 `PredictionMarket` 의 장부이고 토큰 코드에는 그 개념이 없다. 연산은 세 가지다.

| 연산 | 표에서 무슨 일이 | 합계(`totalSupply`) | 이벤트 |
|---|---|---|---|
| `transfer` · `transferFrom` | 한 행 → 다른 행 (**마켓만 부를 수 있다**) | 그대로 | `Transfer(from, to, v)` |
| `mint` | 한 행이 늘어난다 | **증가** | `Transfer(0x0, to, v)` |
| `burnFrom` | 한 행이 줄어든다 | **감소** | `Transfer(from, 0x0, v)` |

발행·소각 전용 이벤트를 만들지 않고 `Transfer` 의 한쪽을 `0x0` 으로 두는 것이 ERC20 관례다.
지갑·탐색기가 그 규칙으로 잔액 변화를 추적한다. 티켓 완료 기준의
"표준 전송 이벤트만 사용한다" 가 이 얘기다.

---

## 1. 구조 — 무엇이 어디에 생겼나

```text
contracts/
├── contracts/
│   ├── PointToken.sol           ○ 쓰기 본문 5개 · constructor · setMarket · 상단 주석 갱신
│   └── PredictionMarket.sol     ○ constructor(token, admin, relayer) + 조회 3개 (저장만)
├── test/
│   ├── PointToken.ts            ○ ABI 계약 유지 + 동작 테스트 추가 (권한·발행·전송·소각)
│   └── PredictionMarket.ts      ○ 함수 목록 7 → 10, 배포 헬퍼, 저장 검증 2개
├── scripts/deploy-local.ts      ○ constructor 인자 · setMarket 실행 · 다섯 값 대조
├── abi/PointToken.json          ○ 재생성 — constructor 추가, NotImplemented 제거, setMarket 추가
├── abi/PredictionMarket.json    ○ 재생성 — constructor · token/admin/relayer · ZeroAddress 추가
├── deployments/31337.json       ○ 로컬 재배포 결과 (§4-3)
└── README.md                    ○ "권한은 아직 연결되지 않습니다" → 연결 상태 설명
```

`be/` · `fe/` · `ai/` 는 **한 줄도 고치지 않았다.** 백엔드가 대조하는 것은 이벤트이고,
이벤트는 늘리지도 바꾸지도 않았다.

### 1-1. 권한이 저장되는 자리

```
        ┌─────────────────────────── PointToken ───────────────────────────┐
        │  _minter  immutable   = 관리자 지갑        ← ① constructor        │
        │  _market  1회성 setter = PredictionMarket   ← ③ setMarket          │
        └──────────────────────────────────────────────────────────────────┘
                              ▲                    │
                     ③ setMarket(마켓주소)          │ ② constructor(token, …)
                              │                    ▼
        ┌──────────────────── PredictionMarket ────────────────────────────┐
        │  _token · _admin · _relayer   전부 immutable   ← ② constructor    │
        │  (저장만. onlyAdmin·onlyRelayer 검사는 후속 티켓)                  │
        └──────────────────────────────────────────────────────────────────┘
```

**방향은 둘인데 setter 는 하나다.** 토큰을 배포하는 시점에 마켓이 아직 없어서
그 방향만 배포 후에 잇는다. 반대 방향은 ② 시점에 토큰이 이미 있으므로 `constructor` 로 끝난다.

### 1-2. 배포 순서 — 이제 순서가 의미를 갖는다

```
① PointToken 배포            constructor(admin)                   민터 = 관리자
② PredictionMarket 배포       constructor(token, admin, relayer)
③ token.setMarket(마켓주소)    민터만 · 1회만 → 이후 MarketAlreadySet
④ 다섯 값을 읽어 기대값과 대조. 하나라도 다르면 배포를 실패시킨다
```

---

## 2. 코드 — 무엇을 왜 그렇게 썼나

### 2-1. `PointToken.sol` — 권한 저장

```solidity
constructor(address minter_) { ... _minter = minter_; ... }

function setMarket(address market_) external {
    if (msg.sender != _minter) revert NotMinter();
    if (market_ == address(0)) revert ZeroAddress();
    if (_market != address(0)) revert MarketAlreadySet();   // ← 1회성 잠금
    _market = market_;
}
```

`_minter` 는 `immutable` 이라 값을 쓰는 코드를 아예 만들 수 없다.
`_market` 은 배포 시점에 대상이 없어 `immutable` 이 불가능하므로 **1회성 가드**로 잠갔다.
그 잠금이 되돌려지지 않는 근거는 세 겹이다.

1. 배포된 컨트랙트의 **코드는 수정할 수 없다.** `.sol` 을 고쳐 다시 배포하면 그것은 다른 주소의 다른 컨트랙트다
2. `_market` 에 쓰는 코드 경로가 **이 함수뿐이다**
3. 프록시·`delegatecall` 같은 **업그레이드 장치를 넣지 않았다**

남는 위험은 ①②③ 사이의 짧은 틈에 관리자 키로 엉뚱한 주소를 넣는 경우다. 되돌릴 수 없으므로
토큰을 다시 배포해야 한다. 그래서 배포 스크립트가 설정 직후 값을 읽어 대조한다 (§2-4).

`setMarket` 에 이벤트를 만들지 않았다. 이벤트를 늘리지 않는 것이 완료 기준이고,
배포 직후 한 번 일어나는 일이라 인덱서가 추적할 대상이 아니다.

### 2-2. `PointToken.sol` — 쓰기 함수 5개

**규칙 한 줄: 잔액을 움직일 수 있는 것은 `market()` 뿐이다.**

| 함수 | 부를 수 있는 주소 | 핵심 | 쓰는 곳 |
|---|---|---|---|
| `mint` | 민터(= 관리자) | 발행. `Transfer(0x0 → to)` | 충전 `-174` |
| `transferFrom` | **마켓만** | 남의 잔액을 걷어 간다. allowance 를 보지 않는다 | 베팅 예치 `-184` |
| `transfer` | **마켓만** | 마켓 잔액에서 지급한다 | 배당·환불 `-195` |
| `burnFrom` | **마켓만** | 소각. `Transfer(from → 0x0)` | 인출 `-198` |
| `approve` | — | 항상 `TransfersDisabled` | 없음 |

```solidity
function transfer(address to, uint256 value) external returns (bool) {
    if (msg.sender != _market) revert NotMarket();
    _transfer(msg.sender, to, value);
    return true;
}

function approve(address spender, uint256 value) external virtual returns (bool) {
    spender; value;
    revert TransfersDisabled();
}

function transferFrom(address from, address to, uint256 value) external returns (bool) {
    if (msg.sender != _market) revert NotMarket();   // ← 승인 검사가 아예 없다
    _transfer(from, to, value);
    return true;
}
```

**왜 승인을 없앴나.** 사용자는 가스를 내지 않는다 — EIP-712 서명만 하고 릴레이어가 대납한다.
그런데 `approve` 는 **사용자 자신이 보내야 하는 트랜잭션이라 대납할 수 없다.**
표준 allowance 흐름을 유지하면 "가스 없는 UX" 가 베팅마다 무너진다 (ADR-0005 §근거 2).

**왜 사용자 간 전송을 막았나.** 클로즈드 포인트는 서비스 밖으로 나가지 않는다는 것이
ADR-0005 의 전제이고, 사용자끼리 주고받을 요구가 기획에 없다. 그리고 **막는 것은
컨트랙트에서만 가능하다** — 사용자는 자기 지갑으로 노드에 직접 트랜잭션을 보낼 수 있어서
백엔드·화면에서 막는 것은 효과가 없다.

**세 함수를 함께 좁혀야 한다.** `transfer` 만 막으면 우회로가 남는다.

```text
transfer 만 막은 경우
  ① 사용자 A: approve(친구, 100)        ← 표준 approve 가 살아 있으면 가능
  ② 친구: transferFrom(A, 친구, 100)    ← 결국 A → 친구 이전이 성립
```

`approve` 를 `revert` 로 만든 뒤에도 `allowance()` 표면은 남긴다 — 지갑·탐색기가 이 토큰을
ERC20 으로 인식해야 한다. 그 값은 항상 0 이고, **이제 실제 권한과도 일치한다**
(표준 구현이었을 때는 "0 인데 마켓은 옮긴다" 는 불일치가 있었다).

`approve` 에 `virtual` 을 붙인 이유는 `decimals()` 와 같다 — 본문이 `revert` 뿐이라 컴파일러가
`pure` 로 좁히라고 권하는데, 그러면 `stateMutability` 가 `nonpayable` 에서 바뀌어 커밋된 ABI 가
거짓이 된다. `virtual` 은 ABI 에 나타나지 않는다.

**이 권한을 갖는 것은 사람이 아니라 마켓의 코드다.** 토큰이 보는 `msg.sender` 는 마켓 주소이고,
마켓은 자기 코드에 적힌 것만 한다. 따라서 실제 안전성은 마켓 쪽 두 겹에 달려 있다 —
함수 진입 제한(`onlyAdmin`·`onlyRelayer`)과 **항목별 사용자 서명 검증**(금액이 서명 대상에
포함되고, 논스로 재사용을 막고, `deadline` 으로 만료시킨다). 그래서
`-184`·`-195`·`-198` 에서 서명 검증은 타협 불가 항목이다. 이 사실을 소스 상단 주석에 적었다.

`_transfer` 는 `to == 0` 을 막는다 — **소각 경로를 `burnFrom` 하나로 좁혀야** 소각 권한이 실제로 지켜진다.

### 2-3. 조회 함수를 `view` 로 유지한 방법

`stateMutability` 는 **JSON ABI 의 일부**다. `pure` 로 좁히면 `-151` 이 커밋한 ABI 가 거짓이 되고,
그 ABI 로 만든 백엔드 목 어댑터가 틀리게 동작한다. 그런데 상수를 돌려주는 `view` 함수에는
컴파일러가 "`pure` 로 좁혀라"(경고 2018)라고 권한다. 스텁은 `_touch()` 라는 장치로 상태를
한 번 읽어 그 경고를 피했는데, 이번에 그 장치를 지우고 두 방법으로 대체했다.

| 함수 | 방법 | 비고 |
|---|---|---|
| `name()` · `symbol()` | **저장된 문자열**을 읽는다 | OpenZeppelin ERC20 과 같은 모양. `-151` 주석이 예고한 경로다 |
| `decimals()` | `public view virtual` | `virtual` 이면 컴파일러가 경고하지 않는다. **`virtual` 은 ABI 에 나타나지 않는다** |

컴파일 결과 **경고 0건**이고, ABI 의 `stateMutability` 는 14개 함수 전부 그대로다
(테스트가 값을 하나씩 고정한다).

### 2-4. `deploy-local.ts` — 권한 연결과 대조

```ts
const token  = await deployOne('PointToken',       [admin.address]);
const market = await deployOne('PredictionMarket', [token.address, admin.address, relayer.address]);

const tokenAsMinter = await ethers.getContractAt('PointToken', token.address, admin);
await (await tokenAsMinter.setMarket(market.address)).wait();

assertAddress('PointToken.market()',        await tokenView.market(),   market.address);
assertAddress('PointToken.minter()',        await tokenView.minter(),   admin.address);
assertAddress('PredictionMarket.token()',   await marketView.token(),   token.address);
assertAddress('PredictionMarket.admin()',   await marketView.admin(),   admin.address);
assertAddress('PredictionMarket.relayer()', await marketView.relayer(), relayer.address);
```

`assertAddress` 는 다르면 **던진다.** `decimals !== 0` 을 배포 실패로 치는 것과 같은 판단이다 —
어긋난 주소를 성공으로 보고하면 그 값이 백엔드 `.env` 로 들어간다.

계정 요구를 **3개 → 2개**로 줄이고 `(minter 예정 — 아직 쓰이지 않음) Account #2` 줄을 지웠다.
ADR-0005 가 민터 = 관리자로 확정했으므로 그 예약은 낡은 흔적이었다 (ADR `결과` 절이 `-173` 에 맡긴 항목).

### 2-5. `PredictionMarket.sol` — 저장까지만

```solidity
constructor(address token_, address admin_, address relayer_) { ... }   // 셋 다 immutable
function token()   external view returns (address) { return _token; }
function admin()   external view returns (address) { return _admin; }
function relayer() external view returns (address) { return _relayer; }
```

**권한 검사와 토큰 호출은 넣지 않았다.** `onlyAdmin` 은 `-176`·`-190`, `onlyRelayer` 는
`-184`·`-195`·`-198` 의 몫이다. 이 티켓이 여기까지 온 이유는 `-159` 의 이관 항목 3
("릴레이어와 관리자 계정 **온체인 저장**")이 이 컨트랙트에만 들어갈 수 있기 때문이다.
조회를 노출한 이유는 배포 스크립트가 연결을 **읽어서 검증**해야 하기 때문이다.

인자 셋 중 하나라도 `0` 이면 배포를 거부한다. `immutable` 이라 나중에 고칠 수 없고,
그 경로가 영구히 죽은 컨트랙트를 배포하게 된다.

### 2-6. ABI 변화 — 백엔드에 영향이 있나

| 파일 | 무엇이 바뀌었나 | 백엔드 영향 |
|---|---|---|
| `abi/PointToken.json` | `constructor(minter_)` · `setMarket` 추가 · 에러 교체(`NotImplemented`·`InsufficientAllowance` 제거, `MarketAlreadySet`·`TransfersDisabled` 추가) | **없다.** 백엔드가 읽는 것은 이벤트뿐이고 `Transfer`·`Approval` 은 그대로다. 함수 목록도 14개로 동일하다 |
| `abi/PredictionMarket.json` | `constructor(token_, admin_, relayer_)` · `token()`·`admin()`·`relayer()` · `ZeroAddress` 추가 | **없다.** 관리자 함수 셀렉터 3개와 이벤트 8종 `topic0` 이 그대로다 |

---

## 3. 검증

### 3-1. 실행한 명령과 결과

| 명령 | 결과 |
|---|---|
| `pnpm --filter contracts compile` | 성공 · **경고 0건** |
| `pnpm --filter contracts export-abi` | `abi/PointToken.json` · `abi/PredictionMarket.json` 재생성 |
| `pnpm --filter contracts test` | **92 passing** (실패 0) |
| `pnpm --filter be test -- rpc-chain.adapter.spec.ts` | **35 passed** — 커밋된 ABI 와 인덱서 이벤트 대조 |
| `pnpm test` (백엔드 단위 + e2e) | **66 passed, 8 todo** (실패 0) |
| `pnpm lint` | 통과 |
| `pnpm typecheck` | 통과 (be · fe · contracts · shared) |
| `pnpm chain:node` + `pnpm chain:deploy:local` | 성공 — §3-3 |

> **전송 차단(계획서 §7-3 재결정)을 반영한 뒤 이 표의 명령을 전부 다시 돌렸다.**
> 여기 적힌 결과는 최종 코드 기준이다. `lint`·`typecheck` 는 "MR 직전 각각 한 번" 규칙에 따라
> 작업 중에는 돌리지 않았고, 1차 구현 완료 시점과 재결정 반영 후 두 번 실행했다.

### 3-2. 새로 추가한 테스트가 지키는 것

| 무엇 | 왜 중요한가 |
|---|---|
| `constructor` 가 민터 저장 · `market()` 은 아직 `0` | 권한이 실제로 들어갔는지 |
| 민터가 `0` 이면 배포 거부 | `immutable` 이라 나중에 고칠 수 없다 |
| `setMarket` — 민터만 · `0` 거부 · 두 번째는 `MarketAlreadySet` · **실패 후에도 첫 값 유지** | "고정 operator" 가 정말 고정인지 |
| `mint` — 민터만 · `Transfer(0x0 → to)` · `totalSupply` 증가 · `0` 주소 거부 | 뚫리면 **누구나 포인트를 무한 발행**한다 |
| **사용자 `transfer` 차단** · 관리자 `transfer` 도 차단 · `approve` 는 `TransfersDisabled` · 제3자 `transferFrom` 차단 | **사용자 간 거래 차단.** 하나라도 뚫리면 "서비스 밖으로 나가지 않는다" 가 깨진다 |
| `approve` 실패 후 `allowance()` 가 0 | 승인이 저장되지 않는다는 것 |
| **마켓이 `approve` 없이 `transferFrom`** (allowance 는 0 그대로) | **이탈 2의 본체.** 깨지면 베팅이 성립하지 않는다 |
| 마켓 `transfer` 로 지급 | 배당·환불 경로(`-195`)가 열려 있는지 |
| 마켓이어도 잔액 초과·`0` 주소는 실패 | 무제한 권한이 "무한 발행" 도 "임의 소각" 도 아니라는 것 |
| `burnFrom` — 마켓만 · **민터도 못 한다** · `market` 설정 전엔 아무도 못 한다 · 잔액 초과 실패 | 완료 기준 "마켓이 소각 권한자" |
| `PredictionMarket` — 세 주소 저장 · 하나라도 `0` 이면 배포 거부 | 이관 항목 3 |
| (기존 유지) 함수 14개 목록 · `stateMutability` · 이벤트 2종 `topic0` · `decimals() == 0` | ABI 계약. 이벤트가 늘면 여기서 잡힌다 |

### 3-3. 로컬 노드 실제 배포 — 이관 항목이 닫힌 자리

```text
[deploy-local] PointToken       0x5FbDB2315678afecb367f032d93F642f64180aa3  (block 1)
[deploy-local] PredictionMarket 0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512  (block 2)
[deploy-local] setMarket 완료 (tx 0x85822486…74f2)
[deploy-local] ── 온체인 권한 (읽어서 대조 완료) ──
[deploy-local]   PointToken.market()        = 0xe7f1725E…0512
[deploy-local]   PointToken.minter()        = 0xf39Fd6e5…2266   (Account #0)
[deploy-local]   PredictionMarket.token()   = 0x5FbDB231…0aa3
[deploy-local]   PredictionMarket.admin()   = 0xf39Fd6e5…2266
[deploy-local]   PredictionMarket.relayer() = 0x70997970…79C8   (Account #1)
[deploy-local]   → 잔액을 옮기고 소각할 수 있는 것은 market 뿐이고, 다시 바꿀 수 없습니다.
[deploy-local]   → 사용자 간 전송은 막혀 있습니다 (transfer·transferFrom·approve).
```

| `-159` 체크리스트 | 이전 | 지금 |
|---|---|---|
| 1. Market 에 소각 권한 부여 | ❌ | ✅ `burnFrom` 이 `onlyMarket` 이고 `market()` 이 채워졌다 |
| 2. 고정 operator 지정 | ❌ | ✅ `setMarket` 으로 지정 후 잠금 |
| 3. 릴레이어·관리자 계정 온체인 저장 | ◐ 절반 | ✅ `admin()`·`relayer()` 에 저장 |

**`deployments/31337.json` 의 주소가 바뀌었다.** 이번 노드 세션에서는 `PointToken` 이
첫 배포(block 1)라 이전 기록과 주소가 다르다. 스크립트가 `DemoEmitter` 와 주소가 겹친다고
경고했고, 같은 노드에서 `pnpm chain:deploy:demo` 를 함께 돌려 파일을 정합하게 맞췄다
(`DemoEmitter` block 4, 주소 겹침 없음). **이전 `.env` 를 쓰던 사람은 주소를 갱신해야 한다.**

### 3-4. 실행하지 못한 검증

- **백엔드를 `CHAIN_ADAPTER=rpc` 로 붙여 실제 `mint` 를 보내 보지 않았다.** DB·인덱서 기동이
  필요하고, 그 경로는 `-174`(모킹 PG 충전)의 범위다. 컨트랙트 쪽은 인메모리 체인에서
  같은 호출을 전부 통과시켰다
- **`pnpm lint` 는 `contracts` 를 보지 않는다.** 루트 `lint` 가
  `--filter be --filter @app/shared` 로 한정돼 있다. `contracts/**/*.ts` 는 `typecheck`(tsc)만
  거친다 — 이 티켓에서 고치지 않았다 (범위 밖, 루트 스크립트 변경)
- **가스 사용량·최적화를 측정하지 않았다.** 티켓 완료 기준에 없다

---

## 4. 남은 것 · 위험

### 4-1. 완료 기준 대조

| 완료 기준 | 상태 |
|---|---|
| 소수점 0으로 화면·DB·컨트랙트 값이 동일 | ✅ `decimals() == 0`, 테스트·배포 스크립트가 각각 검사 |
| 마켓이 고정 operator이자 소각 권한자 | ✅ `transfer`·`transferFrom`·`burnFrom` 이 모두 마켓 전용, 로컬 배포로 확인 |
| (추가 지시) 사용자 간 포인트 거래 차단 | ✅ 세 함수를 함께 좁혔다. 우회로(`approve` → 제3자 `transferFrom`)까지 테스트로 고정 |
| 표준 전송 이벤트만 사용 | ✅ `Transfer`·`Approval` 두 종. 테스트가 목록과 `topic0` 을 고정 |
| 관례를 비트는 지점을 소스 상단 주석에 | ✅ 이탈 3개 + 권한 저장 경로·배포 순서를 `PointToken.sol` 상단에 |

**못 채운 완료 기준은 없다.**

### 4-2. 남은 위험

- **마켓은 모든 사용자 잔액에 무제한 권한을 갖는다.** 마켓 쪽에 서명 검증을 빠뜨린 함수가
  하나라도 생기면 그 함수가 전체 잔액의 인출구가 된다. 배포 후 코드를 고칠 수 없으므로
  `-184`·`-195`·`-198` 의 서명·논스·만료 검증이 마지막 방어선이다
- **관리자 키 하나가 새면 무한 발행이 가능하다.** 민터 = 관리자이고 발행 상한이 없다.
  ADR-0005 가 위험을 알고 미룬 결정이다 (실서비스 전환 시 민터 키 분리 + cap)
- **`setMarket` 전의 짧은 틈.** 그 사이에 관리자 키로 엉뚱한 주소를 넣으면 되돌릴 수 없다.
  배포 스크립트가 세 단계를 한 번에 실행하고 직후 대조하므로 실질 노출은 없다
- **ERC20 처럼 보이지만 전송되지 않는다.** 지갑이 이 토큰을 인식하고 잔액도 보여 주지만
  사용자가 보내기를 누르면 실패한다. 사용자 간 전송을 막은 대가다. ADR-0005 가 적은
  "DEX 상장·브리지·외부 컨트랙트 예치 금지" 는 이제 컨트랙트로 강제된다 —
  **제3자가 포인트를 받을 수 없으므로 제3자 잔액 탈취 위험도 사라졌다**
- **ADR-0005 를 이 티켓에서 함께 갱신했다** (사용자 지시). 계획서 §8 은 "ADR-0005 를
  고치지 않는다" 였는데, 실동작 확정이 ADR이 열어 둔 자리를 채우는 일이라 그 예외를 받았다.
  고친 곳: 머리말 `갱신` 줄 · §결정 2 · §근거 2(실동작 표 + 차단 근거) · §결과(감수하는 한계 2개) ·
  §이 결정을 실제로 구현하는 곳(배포 순서·setter 근거) · `deploy-local.ts` 흔적 항목을 해소로 표시.
  **결정 자체(이탈 3개)는 바꾸지 않았다** — 그것을 바꾸려면 새 번호의 ADR이 필요하다
- **`decimals = 0` 이라 비율 정산에서 나머지가 버려진다.** 반올림 정책은 `-190`·`-195` 가 정한다

### 4-3. 보고만 하고 고치지 않은 것

- **로컬 Node 버전이 22.x 가 아니다.** 모든 pnpm 명령이
  `Unsupported engine: wanted {"node":">=22 <23"} (current: v24.18.0)` 를 찍는다.
  `.nvmrc` · `engines` 는 22.x 를 요구한다. 검증은 전부 통과했지만 **CI 와 다른 런타임에서
  돌린 결과**라는 점을 남긴다. 저장소 설정을 고칠 사안이 아니라 로컬 환경 문제다
- **`contracts` 가 루트 `lint` 대상이 아니다** (§3-4)
- **`DemoEmitter` 는 여전히 남아 있다.** `-178` 이 삭제 예정이다

### 4-4. 다음 티켓이 이어받는 것

| 티켓 | 이 티켓이 넘긴 것 |
|---|---|
| `-174` 모킹 PG 충전 | `mint(to, amount)` — 관리자 키로 보낸다 |
| `-176` `createEvent` | `admin()` 은 저장돼 있다. `onlyAdmin` 검사를 넣어야 한다 |
| `-184` 베팅 배치 | `relayer()` · `token()` 저장됨. `transferFrom` 으로 예치를 걷고 **서명을 검증**해야 한다 |
| `-195` 수령·환불 | 마켓 → 사용자 `transfer` |
| `-198` 인출 | `burnFrom` — 마켓만 부를 수 있다 |
