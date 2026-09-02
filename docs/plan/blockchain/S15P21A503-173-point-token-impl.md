# S15P21A503-173 — 포인트 토큰 컨트랙트 구현 (계획서)

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-173](https://ssafy.atlassian.net/browse/S15P21A503-173) |
| 제목 | `[BE] 포인트 토큰 컨트랙트 구현` |
| 유형 · 우선순위 | 작업 · High |
| 상위 에픽 | [S15P21A503-92](https://ssafy.atlassian.net/browse/S15P21A503-92) `[DEV] 1.0 사용자가 포인트를 충전한다. (모킹 PG)` |
| 담당 (Jira) | 이정태 |
| 상태 | 진행 중 (이미 그 상태였다 — 변경하지 않았다) |
| 브랜치 | `feature/S15P21A503-173-point-token-impl` (`develop` 기준) |
| 파트 폴더 | `blockchain` (대상이 `contracts/` 다. 티켓 라벨은 `BE` 지만 바뀌는 파일은 전부 컨트랙트 쪽이다) |

**티켓 완료 기준 (원문)**

> Slice 1.0.1. 클로즈드 포인트 토큰을 구현한다. 완료 기준: 소수점 0으로 화면·DB·컨트랙트 값이
> 동일하고, 마켓이 고정 operator이자 소각 권한자이며, 표준 전송 이벤트만 사용한다.
> 관례를 비트는 지점은 소스 상단에 주석으로 남긴다.

**`-159` 에서 이관된 항목 (티켓 본문)**

| # | 이관 항목 | 이 계획서에서 |
|---|---|---|
| 1 | Market 에 소각 권한 부여 | §4-1 `_market` + `onlyMarket` `burnFrom` |
| 2 | 고정 operator 지정 | §4-1 `setMarket` 1회성 설정 + `transferFrom` 우회 |
| 3 | 릴레이어와 관리자 계정 **온체인 저장** | **§7-1 열린 질문** — `PredictionMarket` 표면을 건드려야 한다 |

---

## 1. 왜 이 작업이 필요한가

### 1-1. 지금 포인트 토큰은 아무것도 못 한다

[`contracts/contracts/PointToken.sol`](../../../contracts/contracts/PointToken.sol) 은 `-151` 이
커밋한 **스텁**이다. 조회 함수는 값을 돌려주지만 쓰기 함수 5개는 전부 `NotImplemented()` 로
되돌린다. 그래서 충전(`mint`)·베팅 예치(`transferFrom`)·인출 소각(`burnFrom`) 중 어느 것도
체인에서 일어날 수 없다.

에픽 `-92`(포인트 충전)의 나머지 티켓이 전부 이 컨트랙트 위에 얹힌다.

| 후속 티켓 | 이 티켓의 무엇에 기대나 |
|---|---|
| [`-174`](https://ssafy.atlassian.net/browse/S15P21A503-174) 모킹 PG 충전 | `mint(to, amount)` 가 실제로 발행하고 `Transfer(0x0 → to)` 를 남긴다 |
| [`-184`](https://ssafy.atlassian.net/browse/S15P21A503-184) 베팅 배치 | 마켓이 `approve` 없이 `transferFrom` 으로 예치를 걷어 간다 |
| [`-195`](https://ssafy.atlassian.net/browse/S15P21A503-195) 수령·환불 | 마켓이 배당을 `transfer` 로 돌려준다 |
| [`-198`](https://ssafy.atlassian.net/browse/S15P21A503-198) 인출 | 마켓이 `burnFrom` 으로 소각한다 |

### 1-2. 권한을 담을 공간이 없어서 `-159` 가 체크리스트 3개를 못 채웠다

[`docs/result/blockchain/S15P21A503-159-local-deploy-script.md`](../../result/blockchain/S15P21A503-159-local-deploy-script.md) §5-1 이
그 사실을 남겼다. 사유는 하나다 — **두 컨트랙트에 constructor 도 setter 도 없다.**

```solidity
address private _market;    // ← private. 값을 넣을 경로가 존재하지 않는다
address private _minter;
```

그래서 지금 로컬 체인에 배포하면 `market()` · `minter()` 가 둘 다 `0x000…0` 이다.
배포 스크립트는 그 값을 읽어 출력하고 "권한은 연결되지 않았습니다" 를 찍는다.
**권한 저장 공간이 쓰기 함수 본문과 같은 티켓(이 티켓)에 묶여 있다.**

### 1-3. 설계는 이미 확정돼 있다 — 이 티켓은 그대로 옮겨 쓰는 일이다

[`docs/adr/0005-closed-point-token.md`](../../adr/0005-closed-point-token.md)(승인, `-166`)가
이탈 3개와 그 근거·한계를 확정했다. 이 계획서는 **새 결정을 하지 않는다.** ADR이 정한 것을
코드로 옮기고, ADR이 `-173` 에 넘긴 두 가지만 정한다.

| ADR이 이 티켓에 넘긴 것 | 어디서 정하나 |
|---|---|
| `market` · `minter` 를 담을 **저장 경로**(constructor 또는 setter)와 **배포 순서** | §4-1 · §7-2 |
| `deploy-local.ts` 의 `(minter 예정 — 아직 쓰이지 않음) Account #2` 줄 정리 | §4-4 |

---

## 2. 현재 상태 — 무엇이 있고 무엇이 없나

### 2-1. 있는 것

| 항목 | 상태 |
|---|---|
| `PointToken.sol` | 스텁. 조회 7개는 실제 값, 쓰기 5개는 `NotImplemented()` |
| ABI 계약 | [`contracts/abi/PointToken.json`](../../../contracts/abi/PointToken.json) 커밋됨. 함수 13개 · 이벤트 2종 |
| ABI 계약 테스트 | [`contracts/test/PointToken.ts`](../../../contracts/test/PointToken.ts) — 함수 13개·`stateMutability`·이벤트 `topic0`·`decimals() == 0` 고정 |
| 설계 근거 | ADR-0005 (승인). 소스 상단 주석에 이탈 3개 서술 |
| 배포 스크립트 | [`deploy-local.ts`](../../../contracts/scripts/deploy-local.ts) — 배포·검증·안내는 하고 **권한 연결은 비어 있다** |
| 백엔드 쪽 대조 | [`rpc-chain.adapter.spec.ts`](../../../be/src/clients/chain/adapters/rpc-chain.adapter.spec.ts) 가 `abi/PointToken.json` 의 **이벤트만** 읽는다 (`Transfer` topic0·indexed 배치, `Approval` 은 의도적 제외) |

### 2-2. 없는 것

- **쓰기 함수 본문 5개** — `transfer` · `approve` · `transferFrom` · `mint` · `burnFrom`
- **권한 저장 경로** — `_market` · `_minter` 에 값을 넣을 constructor·setter
- **기능 테스트** — 지금 테스트는 ABI 계약만 본다. 잔액이 실제로 움직이는지 보는 테스트가 없다
- **`PredictionMarket` 의 `admin` · `relayer` · `token`** — 변수 자체가 없다 (§7-1)

### 2-3. 순환 참조는 아직 살아 있지 않다

`-159` 결과 문서가 "순환 참조 때문에 constructor 추가만으로 끝나지 않는다" 고 적었다.
그 말은 맞지만, **지금 시점에는 한쪽 방향만 필요하다.**

| 방향 | 지금 필요한가 |
|---|---|
| `PointToken` → 마켓 주소 | **필요하다.** `transferFrom` 우회·`burnFrom` 권한 판정에 쓴다 |
| `PredictionMarket` → 토큰 주소 | **아직 아니다.** 마켓의 쓰기 함수 본문이 전부 스텁이라 토큰을 부를 코드가 없다 |

그래서 "토큰이 마켓 주소를 나중에 받는" 경로 하나만 만들면 순환이 풀린다 (§4-1 · §7-2).

---

## 3. 이 티켓이 지켜야 하는 제약

| # | 제약 | 근거 |
|---|---|---|
| 1 | **이벤트를 늘리지 않는다.** `Transfer` · `Approval` 두 종뿐 | 티켓 완료 기준 "표준 전송 이벤트만" · `watched-events.ts` 가 이벤트 목록을 대조한다 |
| 2 | **조회 함수의 `stateMutability` 를 `view` 로 유지한다** | ABI 의 일부다. `pure` 로 바뀌면 `-151` 이 커밋한 ABI 가 거짓이 된다 |
| 3 | **`decimals()` 는 `0`** | 화면·DB·컨트랙트가 같은 숫자를 쓴다. 배포 스크립트가 `0` 이 아니면 배포를 실패시킨다 |
| 4 | **`.sol` 을 고치면 `export-abi` 를 다시 돌린다** | `abi/*.json` 이 커밋 대상이고 테스트가 대조한다 |
| 5 | **다른 파트 파일을 건드리지 않는다** | `be/` · `fe/` 는 이 티켓 범위 밖. BE가 읽는 것은 ABI 파일뿐이고 이벤트는 그대로다 |

---

## 4. 무엇을 할 것인가 — 파일 단위

```text
contracts/
├── contracts/PointToken.sol          ○ 수정 — 쓰기 본문 5개 + 권한 저장 + setMarket
├── contracts/PredictionMarket.sol    ○ 수정 여부는 §7-1 (열린 질문)
├── test/PointToken.ts                ○ 수정 — ABI 목록 갱신 + 기능 테스트 추가
├── test/PredictionMarket.ts          ○ §7-1 을 A로 가면 함수 목록 갱신
├── scripts/deploy-local.ts           ○ 수정 — constructor 인자 · 권한 연결 · Account #2 정리
├── abi/PointToken.json               ○ 재생성 (constructor 추가 · NotImplemented 제거)
├── abi/PredictionMarket.json         ○ §7-1 을 A로 가면 재생성
├── deployments/31337.json            ○ 재생성 (§6-3 에서 커밋 여부를 묻는다)
└── README.md                         ○ 수정 — "권한은 아직 연결되지 않습니다" 절 갱신
docs/
├── plan/blockchain/S15P21A503-173-point-token-impl.md    ★ 이 문서
└── result/blockchain/S15P21A503-173-point-token-impl.md  ★ 신규
```

### 4-1. `PointToken.sol` — 권한 저장 경로

**§7-2 의 A안(권장)을 전제로 적는다.** B·C안을 고르면 이 절을 고쳐 다시 확인받는다.

```solidity
/// 배포 순서:  ① PointToken(minter)  ② PredictionMarket  ③ token.setMarket(market)
constructor(address minter_)                 // minter_ = 관리자 지갑 (ADR-0005 §근거 4)
function setMarket(address market_) external // onlyMinter · 1회만 · 0 거부
```

| 저장 | 어떻게 |
|---|---|
| `_minter` | `immutable`. constructor 에서 받는다. 바꿀 경로를 만들지 않는다 |
| `_market` | 일반 상태 변수. `setMarket` 이 **한 번만** 채운다. 두 번째 호출은 `MarketAlreadySet()` |

`_market` 을 `immutable` 로 만들 수 없는 이유가 순환 참조다 (§2-3). 대신 **1회성**으로 잠가서
"배포 후 바뀌지 않는 고정 operator"(ADR-0005 결정 2)라는 성질을 지킨다.

- 새 에러 1개: `MarketAlreadySet()`
- 없어지는 에러 1개: `NotImplemented()` (ABI 에서 빠진다)
- 함수 13개 → **14개** (`setMarket`). `test/PointToken.ts` 의 "13개뿐" 목록을 갱신한다

### 4-2. `PointToken.sol` — 쓰기 함수 본문 5개

> ⚠️ 이 표는 §7-3 이 **A(표준대로)** 였을 때의 계획이다. 구현 중 사용자 지시로 B 계열
> (사용자 간 전송 차단)으로 바뀌었다. 최종 규칙은 §7-3 의 재결정 블록에 있다 —
> `transfer`·`transferFrom` 은 마켓만, `approve` 는 항상 거부.

| 함수 | 권한 | 동작 | 이벤트 |
|---|---|---|---|
| `transfer(to, value)` | ~~누구나~~ → **마켓만** | `msg.sender` → `to`. `to != 0`, 잔액 검사 | `Transfer(msg.sender, to, value)` |
| `approve(spender, value)` | ~~누구나~~ → **없음** | ~~`_allowances` 저장~~ → 항상 `TransfersDisabled` | 없음 |
| `transferFrom(from, to, value)` | ~~누구나~~ → **마켓만** | ~~마켓이면 allowance 검사 우회~~ → allowance 경로 삭제 | `Transfer(from, to, value)` |
| `mint(to, amount)` | `onlyMinter` | `_totalSupply` · 잔액 증가. `to != 0` | `Transfer(address(0), to, amount)` |
| `burnFrom(from, amount)` | `onlyMarket` | 잔액·`_totalSupply` 감소 | `Transfer(from, address(0), amount)` |

`transferFrom` 의 한 줄이 **이 컨트랙트에서 가장 중요한 이탈**이다 (ADR-0005 결정 2).
사용자는 가스를 못 내므로 `approve` 트랜잭션을 보낼 수 없고, 그래서 마켓이 승인 없이 걷어 간다.
그 대가(제3자 잔액 탈취 가능 · `allowance()` 가 실제 권한과 다름)는 ADR `결과` 절에 이미 적혀 있다.
소스 상단 주석의 이탈 3개 서술을 **구현 후 실제 동작에 맞게** 손본다 (티켓 완료 기준 마지막 문장).

**조회 함수를 `view` 로 유지하는 방법** (제약 2)

| 함수 | 지금 | 바꿀 것 |
|---|---|---|
| `name()` · `symbol()` | 상수 반환 + `_touch()` 로 억지 `view` | **저장된 문자열**을 읽는다 (OpenZeppelin ERC20 과 같은 모양). `-151` 주석이 예고한 경로다 |
| `decimals()` | 상수 `0` + `_touch()` | `view` 유지. 상태를 읽지 않으면 컴파일러가 `pure` 로 좁히라고 경고(2018)하므로 `virtual` 을 붙여 억제한다. **`virtual` 은 ABI 를 바꾸지 않는다.** 억제되지 않으면 경고를 남긴 채 `view` 를 지키고 결과 문서에 적는다 |

`_touch()` · `_stub()` 은 삭제한다 (스텁 전용 장치).

### 4-3. `test/PointToken.ts` — ABI 계약 유지 + 기능 검증 추가

ABI 계약 절(함수 목록·`stateMutability`·이벤트 `topic0`·`decimals`)은 **그대로 둔다.**
`setMarket` 을 목록에 넣고, `NotImplemented` 를 확인하는 마지막 테스트를 기능 테스트로 바꾼다.

| 무엇을 | 왜 |
|---|---|
| `minter()` = constructor 인자, `market()` = 0 | 권한이 실제로 저장된다 |
| `setMarket` — 민터만 · 0 거부 · 두 번째 호출 `MarketAlreadySet` | "고정 operator" 가 고정인지 |
| `mint` — 민터만(`NotMinter`) · `Transfer(0x0 → to)` · `totalSupply` 증가 | 충전 경로(`-174`) |
| `transfer` — 성공 · `InsufficientBalance` · `ZeroAddress` | 표준 경로 |
| `approve` → `transferFrom` — allowance 차감 · `InsufficientAllowance` | 표준 경로 |
| **마켓이 `approve` 없이 `transferFrom`** | **이탈 2의 본체.** 이게 깨지면 베팅이 성립하지 않는다 |
| `burnFrom` — 마켓만(`NotMarket`) · `Transfer(from → 0x0)` · `totalSupply` 감소 | 인출 경로(`-198`) · 완료 기준 "마켓이 소각 권한자" |

### 4-4. `deploy-local.ts` — 권한 연결

| 지금 | 바꿀 것 |
|---|---|
| `deployOne(name)` — 인자 없이 배포 | constructor 인자를 받는다 |
| 배포만 하고 권한은 비워 둠 | 배포 후 `token.setMarket(market)` 을 **관리자 서명자로** 실행 |
| `market()` · `minter()` 가 0 인지 출력 | **0 이 아닌 값이 기대값과 같은지 검증하고, 다르면 배포를 실패시킨다** (`decimals` 검사와 같은 방식) |
| `(minter 예정 — 아직 쓰이지 않음) Account #2` | **삭제.** 민터 = 관리자다 (ADR-0005 §근거 4). 계정 3개 요구도 2개로 줄인다 |
| "⚠️ 권한은 연결되지 않았습니다" 블록 | 연결 결과 출력으로 교체 |

### 4-5. `contracts/README.md`

- `### ⚠️ 권한은 아직 연결되지 않습니다` 절 → **연결된 상태**의 설명으로 바꾼다 (배포 순서 3단계 포함)
- "검증할 수 있다 / 없다" 표를 실제에 맞게 갱신한다 (권한 검사·이벤트 방출은 이제 검증된다)
- 스텁 표에서 `PointToken` 행을 정리한다 (`PredictionMarket` 은 여전히 스텁)

---

## 5. 작업 순서

1. 브랜치 생성 — **완료**
2. 이 계획서 — **완료**
3. ⛔ **사용자 확인** (§7)
4. `PointToken.sol` 구현 (§4-1 · §4-2)
5. (§7-1 A안이면) `PredictionMarket.sol` 표면 추가
6. `test/PointToken.ts` 갱신 · 기능 테스트 (§4-3)
7. `pnpm --filter contracts export-abi` → `abi/*.json` 재생성
8. `pnpm --filter contracts test`
9. `deploy-local.ts` (§4-4) → 로컬 노드에 실제 배포로 확인 (§6-3)
10. `README.md` (§4-5)
11. `pnpm lint` · `pnpm typecheck` **각각 한 번**
12. 결과 문서
13. ⛔ **커밋 계획 제시 → 허락 → 커밋**. push·MR은 **따로** 허락받는다

커밋 메시지 (예정)

```text
feat: [S15P21A503-173] 포인트 토큰 쓰기 함수와 권한 연결 구현
```

---

## 6. 검증

### 6-1. 컨트랙트 테스트 (노드 불필요 · 인메모리 체인)

| 단계 | 확인 방법 |
|---|---|
| ABI 파일이 컴파일 산출물과 같다 | `pnpm --filter contracts test` — 기존 "ABI 가 컴파일 산출물과 같다" |
| 함수 표면이 14개 · `stateMutability` 유지 | 같은 테스트의 목록 비교 |
| 이벤트가 `Transfer` · `Approval` 두 종 · `topic0` 표준값 | 기존 테스트 그대로 통과해야 한다 (**늘어나면 실패한다**) |
| `decimals() == 0` | 기존 테스트 |
| 권한·전송·발행·소각 동작 | §4-3 의 새 테스트 |
| `PredictionMarket` ABI 계약 | `test/PredictionMarket.ts` — §7-1 A안이면 함수 목록을 갱신하고, 이벤트 8종 `topic0` 은 **그대로 통과**해야 한다 |

### 6-2. 백엔드 대조 테스트

`be/.../rpc-chain.adapter.spec.ts` 가 `abi/PointToken.json` 의 이벤트를 읽는다.
이벤트를 안 늘렸으므로 통과해야 한다. `pnpm test` 로 확인한다 (BE 파일은 안 고친다).

### 6-3. 로컬 체인 실제 배포 — 이관 항목 1·2·3의 최종 확인

```powershell
pnpm chain:node          # 터미널 A
pnpm chain:deploy:local  # 터미널 B
```

`market()` 이 마켓 주소, `minter()` 가 Account #0 으로 출력되면 이관 항목 1·2가 닫힌다.

> ⚠️ 이 실행은 `contracts/deployments/31337.json`(커밋 대상)을 다시 쓴다. 주소는 배포
> 순서가 같으면 재현되지만 `deployedAt` · `deploymentTxHash` · `abi` 는 바뀐다.
> **§7-3 에서 커밋 여부를 묻는다.**

### 6-4. 린트·타입체크

`pnpm lint` · `pnpm typecheck` 를 **MR 직전에 각각 한 번.** `.sol` 은 lint 대상이 아니지만
`scripts/deploy-local.ts` · `test/*.ts` 가 바뀌므로 실행 대상이다.

---

## 7. 열린 질문 — **사용자 확인 완료 (2026-09-01)**

네 건 모두 닫혔다. 전부 권장안(A)으로 확정했다.

| 질문 | 결정 |
|---|---|
| 7-1 `PredictionMarket` 표면까지 건드릴까 | **A** — `constructor(token, admin, relayer)` + 조회 3개를 표면만 추가 |
| 7-2 권한 저장 경로 | **A** — 토큰 `constructor(minter)` + 1회성 `setMarket` |
| 7-3 표준 표면(`transfer`·`approve`) 실동작 | **A → B 로 변경** (구현 중 재결정, 아래) |
| 7-4 `deployments/31337.json` 재생성분 | **A** — 커밋한다 |

> 7-2 는 블록체인 배경 지식이 필요한 질문이라 결정 전에 별도 설명을 주고받았다.
> 요지: **방향이 둘인데 setter 는 하나면 된다.** 마켓 → 토큰 주소는 마켓 배포 시점에
> 토큰이 이미 존재하므로 `constructor` + `immutable` 로 끝난다. 토큰 → 마켓 주소만
> 배포 시점에 대상이 없어서 `setMarket` 이 필요하고, 1회성 가드로 잠근다.
> 배포된 컨트랙트의 코드는 수정할 수 없고 `_market` 에 쓰는 경로가 `setMarket` 하나뿐이므로
> 그 잠금은 되돌릴 수 없다 (프록시·`delegatecall` 같은 업그레이드 장치를 넣지 않는다).

### 7-1. `PredictionMarket` 에 `admin` · `relayer` · `token` 을 이 티켓에서 저장할까? → **A**

이관 항목 3(릴레이어·관리자 계정 **온체인 저장**)이 이 티켓에 붙어 있는데, 그 값이 들어갈 곳은
`PointToken` 이 아니라 `PredictionMarket` 이다. 마켓에 손을 대야 한다.

| 안 | 내용 | 장 | 단 |
|---|---|---|---|
| **A (권장)** | `PredictionMarket` 에 `constructor(token, admin, relayer)` + 조회 3개(`token()`·`admin()`·`relayer()`)를 **표면만** 추가한다. 권한 검사(`onlyAdmin`)와 본문 로직은 그대로 `-176`·`-184` 에 남긴다 | 이관 항목 3이 닫힌다. 배포 스크립트가 권한 연결을 전부 끝내고 README를 확정형으로 쓸 수 있다. ABI 재커밋이 **한 번**에 끝난다 | 이 티켓이 `PredictionMarket.sol` 과 `test/PredictionMarket.ts`(함수 7개 → 10개)를 건드린다. 제목("포인트 토큰")보다 범위가 넓다 |
| B | `PointToken` 만 한다. 이관 항목 3은 `-176` 으로 다시 넘긴다 | 범위가 제목과 정확히 맞는다. 마켓 ABI 를 안 건드린다 | `-159` → `-173` → `-176` 으로 **두 번 이관된 항목**이 된다. 배포 스크립트·README 에 "아직 안 됨" 이 남는다. 나중에 ABI 를 또 재커밋한다 |

**A를 권한다.** 이관을 받은 티켓이 다시 이관하는 것은 피하고 싶고, 백엔드가 대조하는 ABI 파일이
두 번 흔들리는 것보다 한 번에 끝나는 편이 낫다. 다만 **범위가 티켓 제목을 넘는 것은 사실**이라
사용자 판단이 필요하다.

### 7-2. 권한 저장 경로 — 어느 형태로?

| 안 | 형태 | 배포 순서 | 판단 |
|---|---|---|---|
| **A (권장)** | 토큰: `constructor(minter)` + **1회성 `setMarket`** | 토큰 → 마켓 → `setMarket` | 순환 참조가 **영구히** 풀린다. 나중에 마켓이 토큰 주소를 constructor 로 받아도 순서가 그대로다. 대가는 setter 함수 1개(ABI 14개) |
| B | 토큰: `constructor(market, minter)` — 둘 다 `immutable`, setter 없음 | **마켓 → 토큰** (순서를 뒤집는다) | 토큰이 완전히 불변이라 더 안전하다. 그러나 마켓이 토큰 주소를 알아야 하는 순간(`-184`) 순환이 되살아나고, 그때 **마켓 쪽에** setter 를 넣어야 한다 — 문제를 다른 티켓·다른 파일로 미루는 것이다. 배포 순서 상수도 뒤집힌다 |
| C | `CREATE2` 로 마켓 주소를 미리 계산해 양쪽 `immutable` | 둘 다 예측 주소 | setter 가 없고 순환도 없다. 대신 배포 스크립트가 salt·initCode 해시를 다루게 되고 이해·디버깅 비용이 커진다. 프로토타입에 과하다 |

**A를 권한다.** setter 하나로 순환을 이 파일 안에서 끝내고, 1회성 잠금으로 "고정 operator" 성질을
지킨다. C는 `-159` 계획서가 해법으로 언급했지만 지금 순환이 한쪽뿐이라(§2-3) 값을 못 한다.

### 7-3. 표준 표면(`transfer` · `approve`)의 실동작을 표준대로 구현할까? → **A 로 시작했다가 B 계열로 변경**

> **구현 중 재결정 (사용자 지시).** 처음에는 A(표준대로)로 확정해 그렇게 구현했다.
> 그 뒤 사용자가 **사용자 간 포인트 거래를 막고 싶다**고 지시해 바꿨다. 커밋 전이고
> 아직 배포하지 않았으므로 지금 바꾸는 것이 가장 싸다 — 배포 후에는 코드를 고칠 수 없어
> 토큰을 다시 배포해야 한다.
>
> **확정한 규칙: 잔액을 움직일 수 있는 것은 `market()` 뿐이다.**
>
> | 함수 | 동작 |
> |---|---|
> | `transfer` | 마켓만. 그 밖에는 `NotMarket` — 마켓의 배당·환불 지급 경로다 |
> | `transferFrom` | 마켓만. allowance 경로를 삭제했다 |
> | `approve` | 항상 `TransfersDisabled` |
> | `allowance()` | 항상 0 (표면 유지) |
>
> **세 함수를 함께 막아야 하는 이유**: `transfer` 만 막으면 `approve` → 제3자 `transferFrom`
> 으로 같은 이전이 성립한다. 그리고 **차단은 컨트랙트에서만 가능하다** — 사용자는 자기
> 지갑으로 노드에 직접 트랜잭션을 보낼 수 있어서 백엔드·화면에서 막는 것은 효과가 없다.
>
> 서비스 흐름은 그대로 성립한다 (충전 = 민터 `mint`, 예치 = 마켓 `transferFrom`,
> 배당 = 마켓 `transfer`, 인출 = 마켓 `burnFrom`). **ABI 함수 목록도 그대로 14개**이고
> 커스텀 에러만 바뀐다 (`InsufficientAllowance` 제거, `TransfersDisabled` 추가).
>
> ADR-0005 §근거 2 는 "`approve`·`allowance` 표면 자체는 남긴다" 까지만 정하고 실동작을
> `-173` 에 넘겼으므로 ADR과 충돌하지 않는다. 오히려 ADR 부록(ETH 교환 확장 시 WETH 형,
> 사용자 간 전송 금지)이 예고한 방향과 같다. 다만 ADR 본문에 한 줄 보강이 필요할 수 있어
> 결과 문서에 남긴다 (ADR 소유는 `-166`).

아래는 처음 결정 당시의 기록이다 — B 는 "둘을 `revert` 로 막는다" 였고, 실제로 택한 것은
그 취지를 살리면서 마켓 경로만 열어 둔 형태다.

ADR은 두 함수의 **표면을 남기는 이유**(지갑·탐색기가 ERC20 으로 인식)만 정했고, 실동작은
`-173` 이 정한다고 적었다. 지금 서비스 흐름에는 사용자 간 전송도, 사용자 `approve` 도 없다.

| 안 | 내용 | 판단 |
|---|---|---|
| **A (권장)** | 표준대로 구현한다 (`transfer` 는 잔액 이동, `approve` 는 allowance 저장) | 각 5줄이고 ERC20 으로서 거짓이 없다. `-195` 의 배당 지급이 마켓 → 사용자 `transfer` 를 쓸 수 있다 |
| B | 둘을 `revert` 로 막는다 (전송 금지 토큰) | ADR 부록의 확장(WETH 형, 사용자 간 전송 금지)에 미리 맞춘다. 그러나 부록은 **아직 결정이 아니고**, 지금 막으면 마켓의 배당 지급 경로까지 특수화해야 한다 |

**A를 권한다.** 지금 결정되지 않은 미래를 위해 표준 동작을 막는 것은 예상에 근거한 설계다.

### 7-4. `deployments/31337.json` 재생성분을 커밋할까?

§6-3 을 실행하면 파일이 바뀐다 (`abi` 에 constructor 가 들어가고 `deployedAt`·txHash 가 갱신된다).

| 안 | 내용 |
|---|---|
| **A (권장)** | 커밋한다. 파일에 담긴 ABI 가 실제 컨트랙트와 어긋난 상태로 남는 것이 더 나쁘다 |
| B | 검증만 하고 `git checkout` 으로 되돌린다. 커밋에 코드만 담긴다 |

---

## 8. 하지 않을 것

- **`PredictionMarket` 의 쓰기 함수 본문을 구현하지 않는다.** `createEvent`(`-176`) ·
  `placeBetBatch`(`-184`) · `settle`·`cancel`(`-190`) · `claimFor`(`-195`) · `withdrawFor`(`-198`)는
  각자의 티켓이다. §7-1 A안을 택해도 **표면(constructor·조회)까지**다
- **권한 검사 로직(`onlyAdmin`·`onlyRelayer`)을 마켓에 넣지 않는다.** 주소를 저장할 뿐이다.
  검사는 그 주소를 쓰는 함수를 구현하는 티켓의 몫이다
- **이벤트를 추가하지 않는다.** 충전·소각도 `Transfer` 로 표현한다 (완료 기준)
- **`be/` · `fe/` · `ai/` 파일을 고치지 않는다.** BE가 읽는 것은 ABI 파일이고 이벤트는 안 바뀐다
- **`decimals` 를 바꾸지 않는다.** ADR-0005 가 확정한 값이다
- **발행 상한(cap)·일시정지(pause)·operator 교체 경로를 만들지 않는다.** ADR이 "실서비스 전환 시"
  로 미룬 항목이고, 지금 넣으면 요청받지 않은 유연성이다
- **테스트 픽스처를 `packages/test-vectors` 로 옮기지 않는다.** 아직 컨트랙트·백엔드가 공유할
  벡터가 없다. 이 티켓의 테스트는 컨트랙트 안에서 끝난다
- **ADR-0005 를 고치지 않는다.** 이 티켓은 그 결정의 구현이다. 구현하며 ADR과 어긋나는 것이
  발견되면 **멈추고 보고한다**
