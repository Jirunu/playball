# [S15P21A503-700] PlayerCard 사용자 서명 기반 발행 구현 — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-700](https://ssafy.atlassian.net/browse/S15P21A503-700) |
| 제목 | [블록체인] PlayerCard 사용자 서명 기반 발행 구현 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) `[DEV-블록체인] 카드 NFT 발행` |
| 브랜치 | `feature/S15P21A503-700-player-card-mint-signature` (`develop` 기준) |
| 계획서 | [`S15P21A503-700-player-card-mint-signature.md`](../../plan/blockchain/S15P21A503-700-player-card-mint-signature.md) |
| 설계 근거 | [ADR-0015](../../adr/0015-player-card-contract.md) 결정 4·5·6 · [ADR-0014](../../adr/0014-nft-image-pin-on-mint.md) |

**한 줄 결과** — 카드 NFT 컨트랙트 `PlayerCard` 가 생겼고, 릴레이어만 부를 수 있는
`mintFor` 가 사용자 EIP-712 서명을 검증해 발행한다. 거부 경로 다섯이 테스트로 고정됐다.
**아직 배포하지 않았고, 전송 차단(`-701`)과 `tokenURI`(`-702`)는 들어 있지 않다.**

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

이 프로젝트를 처음 보는 사람을 위해 먼저 잡고 간다.

| 용어 | 뜻 |
|---|---|
| **릴레이어(relayer)** | 사용자 대신 트랜잭션을 체인에 보내는 계정. **사용자는 가스를 내지 않는다** — 서명만 하고 전송은 서비스가 대납한다. 관리자 계정과 키가 분리돼 있다 |
| **EIP-712** | 사람이 읽을 수 있는 구조체에 서명하는 이더리움 표준. 지갑 팝업에 필드 이름이 그대로 보인다. 서명 대상에 **도메인**(컨트랙트를 특정하는 값)이 섞이므로, 한 컨트랙트용 서명을 다른 컨트랙트에 넣으면 거부된다 |
| **논스(nonce)** | 같은 서명을 두 번 쓰지 못하게 하는 1회용 숫자. 이 프로젝트는 난수 uint64 를 쓴다 |
| **CID** | IPFS 에서 파일을 가리키는 주소. **내용에서 계산되므로 같은 파일이면 항상 같은 값**이다 |
| **소울바운드 / ERC-5192** | 발행된 뒤 남에게 넘길 수 없는 NFT. **이 티켓에는 아직 없다** (`-701`) |
| **거울(mirror)** | 같은 값을 쓰는 두 코드베이스를 잇는 JSON 파일. 원천은 TypeScript 쪽이고, JSON 은 그것을 옮겨 적은 뒤 **테스트에게 검사받는다** |
| **계약층 / 동작층** | 이 저장소의 컨트랙트 테스트 관례. 계약층은 *"표면(함수 목록·셀렉터·이벤트 topic0)이 이 값이다"* 를 리터럴로 못 박고, 동작층은 *"실제로 그렇게 동작한다"* 를 본다 |

**왜 거울이 필요한가.** `contracts` 워크스페이스는 `@app/shared` 를 의존성으로 갖지 않는다
(넣으면 락파일 변경과 빌드 선행이 따라온다). 그래서 상수를 `import` 하는 대신 **JSON 파일을
공유**한다. 그 파일이 세 곳을 한 줄로 묶는다.

```text
packages/shared/src/eip712.ts                          ← 사람이 고치는 곳은 여기 하나
     ↕  eip712.spec.ts 가 "같은가" 를 단언                          (@app/shared 레인)
packages/test-vectors/eip712/player-card-signing.json  ← 거울
     ↓  contracts/test/PlayerCard.ts 가 이 값으로 서명               (contracts 레인)
contracts/contracts/PlayerCard.sol 의 _MINT_CARD_TYPEHASH 가 검증한다
```

셋 중 하나만 고치면 어딘가가 반드시 빨개진다. **이것이 막는 사고**는 조용하다 —
서명은 정상적으로 만들어지고 컨트랙트만 거부해서, 화면에는 *"서명이 틀렸다"* 만 보인다.

---

## 1. 구조 — 무엇이 어디에 생겼는가

### 1-1. 파일

```text
contracts/
├── package.json                          M  @openzeppelin/contracts 5.6.1 추가 (저장소 최초)
├── hardhat.config.ts                     M  evmVersion: 'cancun'  ← §2-2. 계획에 없던 변경
├── README.md                             M  PlayerCard 절 · 거울 표
├── contracts/
│   └── PlayerCard.sol                    +  새 컨트랙트 (약 290줄, 주석 포함)
└── test/
    └── PlayerCard.ts                     +  계약층 + 동작층 (55개 테스트)

packages/shared/src/
├── eip712.ts                             M  PlayerCard 도메인 · MintCard 타입 추가
├── eip712.spec.ts                        M  PlayerCard 거울 대조 블록 추가
└── index.ts                              M  공개 표면에 5개 추가

packages/test-vectors/
├── eip712/player-card-signing.json       +  거울
└── README.md                             M  거울이 둘이 된 이유

pnpm-lock.yaml                            M  OZ 설치분
```

**건드리지 않은 것** — `be/` · `fe/` · `ai/` · `infra/` · `contracts/abi/` ·
`contracts/deployments/` · `contracts/scripts/` · 기존 두 `.sol`.

### 1-2. `PlayerCard` 의 표면 — 함수 16개

| 출처 | 함수 |
|---|---|
| ERC-721 + Metadata (OZ 상속) | `balanceOf` `ownerOf` `name` `symbol` `tokenURI` `approve` `getApproved` `setApprovalForAll` `isApprovedForAll` `transferFrom` `safeTransferFrom`×2 |
| ERC-165 (OZ 상속) | `supportsInterface` |
| ERC-5267 (OZ `EIP712` 가 들여옴) | `eip712Domain` |
| **우리가 쓴 것** | **`relayer`** · **`mintFor`** |

**우리가 더한 것은 둘뿐이다.** 그리고 **권한을 바꾸는 함수가 하나도 없다** —
`owner` · `transferOwnership` · `grantRole` · `setRelayer` · `burn` 이 전부 없고,
테스트가 그 이름들의 부재를 직접 단언한다.

### 1-3. 저장 변수

| 변수 | 모양 | 무엇을 지키는가 |
|---|---|---|
| `_relayer` | `address immutable` | 생성자에서 한 번 정해지고 끝. 관리자가 없다 |
| `_nextTokenId` | `uint256`, **1부터** | 0 을 비워 두어 "존재하지 않는 토큰" 과 구분이 쉽다 |
| `_usedNonces` | `mapping(address => mapping(uint256 => bool))` | 서명 재사용. **계정별**이라 남이 쓴 난수가 나를 막지 않는다 |
| `_mintedCids` | `mapping(bytes32 => bool)` | 같은 이미지 중복 발행. 키는 `keccak256(bytes(cid))` |
| `_cids` | `mapping(uint256 => string)` | 토큰별 이미지 CID. **`-702` 의 `tokenURI` 가 읽을 자리** |

### 1-4. 발행 한 번에 일어나는 일

```text
① 사용자가 "민팅" 클릭
② BE → Pinata 업로드                    ← 여기서 cid 가 처음 생긴다
③ BE → nft_mints.imageCid 기록           ← 사용자당 1회 제한의 정본 (DB 부분 유니크 인덱스)
④ BE → FE 에 { cid, nonce, deadline } 응답
⑤ FE → signTypedData (지갑 팝업)         ← 사용자가 서명하는 유일한 지점
⑥ FE → BE 에 서명 제출
⑦ BE → 릴레이어가 mintFor 전송           ← 이 티켓이 만든 것은 여기서부터다
        └─ Transfer(0x0 → owner, tokenId)  +  CardMinted(tokenId, owner, cid)
```

**서명이 ② 뒤일 수밖에 없다** — 서명 대상에 `cid` 가 들어가는데 `cid` 는 핀을 해야 생긴다.

---

## 2. 그다음 코드 — 파일별로 무엇을 왜

### 2-1. `contracts/contracts/PlayerCard.sol`

#### 거부 경로가 다섯이고, 순서가 정해져 있다

```solidity
① msg.sender != _relayer                → NotRelayer
② 복원 실패 또는 recovered != owner       → InvalidSignature
③ block.timestamp > deadline             → SignatureExpired    (그 초까지 유효)
④ _usedNonces[owner][nonce]              → NonceAlreadyUsed
⑤ _mintedCids[keccak256(bytes(cid))]     → CardAlreadyMinted
```

순서를 `PredictionMarket.claimFor` 와 같게 맞췄다 — 서명 → 만료 → 논스. CID 가드만
이 컨트랙트에 새로 붙은 다섯째다.

**④⑤ 가 갈리는 이유를 테스트가 증명한다.** 논스를 재사용하는 테스트는 **CID 를 바꿔서**
보내고, CID 를 재사용하는 테스트는 **논스를 새로 뽑아서** 보낸다. 안 그러면 어느 쪽이
막았는지 알 수 없다.

#### `ECDSA.tryRecoverCalldata` 를 쓰고 우리 에러로 되돌린다

OZ 의 `ECDSA.recover` 는 자기 에러 셋(`ECDSAInvalidSignature` ·
`ECDSAInvalidSignatureLength` · `ECDSAInvalidSignatureS`)으로 revert 한다. 그대로 두면
**백엔드가 구분해야 할 에러가 셋 는다.** 호출자가 그 셋을 나눠서 할 수 있는 일이 없으므로
`InvalidSignature` 하나로 모았다 — `PredictionMarket` 이 *"복원 실패는 `address(0)`,
호출자가 대조"* 로 통일해 둔 규약과 같다.

```solidity
(address recovered, ECDSA.RecoverError err, ) = ECDSA.tryRecoverCalldata(digest, signature);
if (err != ECDSA.RecoverError.NoError || recovered != owner) revert InvalidSignature();
```

**`s` 가변성과 `v` 범위 거부는 OZ 가 맡는다.** 직접 쓰지 않는 이유가 그것이다.
`err` 를 먼저 보는 것이 중요하다 — OZ 가 *"오류 없이 `address(0)` 을 돌려주지 않는다"* 를
보장하므로, 이 검사를 통과하면 `recovered` 는 0 이 아니고 **`owner` 가 0 주소인 호출도
여기서 걸린다.**

#### `_safeMint` 가 아니라 `_mint`

수신자는 서명에서 복원한 주소라 **반드시 EOA** 다(컨트랙트는 EOA 서명을 만들 수 없다).
`-701` 이 전송을 막으면 `onERC721Received` 수신자 검사가 지켜 줄 것이 남지 않는다.

#### CID 형식을 검사하지 않는다

사용자가 그 값에 직접 서명하므로 릴레이어가 바꿔 넣을 수 없다. 길이·문자 검사를 두면
**Pinata 가 돌려주는 CID 형식을 영구히 고정**하게 된다 — CIDv1 base32 가 59자인 것은
`dag-pb`+`sha2-256` 조합일 때뿐이라, 코덱이 바뀌면 정상 CID 가 거부된다.

#### 🔴 `Transfer` 의 `topic0` 이 ERC-20 과 같다

ERC-721 과 ERC-20 의 `Transfer` 는 시그니처가 똑같이 `Transfer(address,address,uint256)`
라 **`topic0` 가 같다.** 다른 것은 세 번째 인자가 `indexed` 인지뿐이고 그것은 topic0 에
반영되지 않는다. 그래서 `CardMinted` 를 따로 둔다 — **충돌을 없애는 것이 아니라**,
인덱서가 기존 `handleTransfer` 를 고치지 않고 새 핸들러를 붙일 수 있게 하는 것이다.

**해결은 BE 파트 몫이다** (§5). 이 티켓은 그 사실을 테스트로 저장소에 남겼다.

### 2-2. `contracts/hardhat.config.ts` — 계획에 없던 변경

**OZ 5.6.1 의 `utils/Bytes.sol` 이 `mcopy`(EIP-5656, Cancun 명령)를 쓰는데 Hardhat 이
solc 에 넘기는 기본 `evmVersion` 이 `paris` 라 컴파일 자체가 실패했다.**

```text
TypeError: The "mcopy" instruction is only available for Cancun-compatible VMs
           (you are currently compiling for "paris")
```

**실행 환경은 막고 있지 않았다.** 테스트용 인메모리 체인의 기본 하드포크는 `osaka` 이고,
Polygon Amoy 는 Napoli 업그레이드(2024)로 `mcopy` 를 이미 지원한다. 막고 있던 것은
**컴파일 타깃 설정 하나**였다.

**`PlayerCard` 만 따로 올리는 것은 안 됐다.** `solidity.overrides` 로
`contracts/PlayerCard.sol` 만 지정해 봤으나, Hardhat 2 는 **의존 파일마다 그 파일의
설정으로 컴파일 작업을 따로 만들어** `@openzeppelin/**` 이 여전히 기본값 작업에 들어갔다 —
같은 에러가 났다. OZ 파일 전부를 열거하는 것은 현실적이지 않다. 그래서 전역으로 켰다.

> ⚠️ **감수한 것: 기존 두 컨트랙트의 산출 바이트코드가 달라진다.** `paris` 는 `push0`
> 조차 쓰지 않으므로 같은 소스라도 결과가 바뀐다. `PointToken`·`PredictionMarket` 은
> **이미 Amoy 에 배포돼 있어**, 지금 소스에서 다시 컴파일해도 배포분이 재현되지 않는다.
>
> - **ABI 는 바뀌지 않는다.** 함수 표면·동작도 그대로다. 기존 273개 테스트가
>   (`abi/*.json` · `deployments/*.json` 대조 포함) 전부 통과한 것이 그 증거다.
> - 영향이 가는 곳은 **탐색기 소스 검증**([-565](https://ssafy.atlassian.net/browse/S15P21A503-565))
>   하나다. 아직 배포된 그 둘을 검증하려면 `evmVersion: 'paris'` 를 명시해야 한다.
> - [-704](https://ssafy.atlassian.net/browse/S15P21A503-704) 가 세 컨트랙트를 한 번에
>   재배포하면 그 차이도 사라진다.
>
> **이것이 이 MR 에서 유일하게 기존 두 컨트랙트에 닿는 변경이다.** 대안이 없어서 택했다.

### 2-3. `packages/shared/src/eip712.ts` — 두 번째 도메인을 **추가**했다

ADR-0015 가 *"상수·빌더를 도메인별로 나누는 변경이 필요하다"* 고만 적고 형태는 이 티켓에
넘겼다. **기존 것을 건드리지 않고 나란히 놓는 쪽**을 골랐다.

```ts
PLAYER_CARD_EIP712_DOMAIN_NAME     = 'PlayerCard'
PLAYER_CARD_EIP712_DOMAIN_VERSION  = '1'
buildPlayerCardEip712Domain(chainId, verifyingContract)
MINT_CARD_EIP712_TYPES  = { MintCard: [owner, cid, nonce, deadline] }
MintCardSignaturePayload
```

**왜 이름을 통일하지 않았나.** 기존 `EIP712_DOMAIN_NAME` · `buildEip712Domain` 을
**BE 11곳 · FE 3곳이 이미 쓴다.** 대칭을 맞추려면 다른 파트의 파일을 한꺼번에 건드려야
하고, 그것은 CLAUDE.md §3(*"다른 파트의 영역을 요청 없이 건드리지 않는다"*)에 걸린다.

**남는 문제** — 이름에 `PredictionMarket` 이 없는데 값은 `'PredictionMarket'` 이다.
**읽는 사람이 한 번은 멈칫한다.** 파일 상단에 그 비대칭을 명시해 뒀고, 이름 통일은
별도 티켓으로 떼는 것이 맞다고 본다 (§5).

**빌더를 함수로 나눈 이유**는 호출부가 **함수 이름으로** 도메인을 고르게 하기 위해서다.
`buildEip712Domain('playerCard', …)` 처럼 문자열 키를 넘기면 오타를 타입이 못 잡는다.

### 2-4. `packages/test-vectors/eip712/player-card-signing.json` — 거울을 **합치지 않았다**

`signing.json` 을 확장하지 않고 파일을 하나 더 뒀다.

| | 새 파일 (택함) | `signing.json` 확장 |
|---|---|---|
| 사실에 가까운가 | ✅ 도메인이 다르면 서명이 호환되지 않는다 | 한 파일에 섞여 그 사실이 흐려진다 |
| 건드리는 파일 | 새 파일 하나 | + `contracts/test/PredictionMarket.ts` 의 로더, `eip712.spec.ts` 의 *"타입이 정확히 세 종류다"* 단언 |

모양을 `signing.json` 과 같게(최상위 `domain` + `types`) 맞춰서, 기존 `loadVector()` 가
그대로 붙는다.

### 2-5. `contracts/test/PlayerCard.ts` — 55개

**계약층 (33개)**

- 함수 16개 목록 + 각각의 `stateMutability`
- **권한 변경 함수 7개 이름의 부재** — 완료 기준 *"관리자 권한을 두지 않는다"* 를 못 박는다
- 이벤트 5종 목록 + `topic0`
- 🔴 `Transfer` 의 `topic0` 이 **`abi/PointToken.json` 의 것과 같은지** 직접 대조
- `CardMinted` 의 `indexed` 배치 (`cid` 는 indexed 가 아니어야 원문이 실린다)
- 커스텀 에러 6종의 셀렉터
- `eip712Domain()` 이 돌려주는 name·version 이 **거울과 같은지**
- 도메인 이름이 `PredictionMarket` 과 **다른지**

**동작층 (22개)** — 발행 성공 경로 5개, 거부 경로 다섯 각각, CID 가드의 성질 3개
(소유자가 달라도 막는다 / 다른 CID 로는 또 된다 / 논스는 계정별이다), 실패가 상태를
소비하지 않는지 1개.

> ⚠️ **`abi/PlayerCard.json` 과 대조하지 않는다.** 그 파일을 만드는 것은 `-703` 의
> 완료 기준이고, `-701`·`-702` 가 표면을 두 번 더 바꾼다. 지금 커밋하면 같은 파일이
> 세 MR 에 걸쳐 흔들린다. 그래서 계약층이 `artifacts.readArtifact('PlayerCard')` 를
> 읽는다. 셀렉터·`topic0`·mutability 고정이라는 목적은 그대로 달성되고,
> *"커밋된 ABI 가 컴파일 산출물과 같다"* 한 겹만 `-703` 으로 미뤄졌다.

**테스트 안에 도메인·타입을 리터럴로 적지 않았다.** 적는 순간 `packages/shared` 가 혼자
바뀌어도 이 테스트는 초록인 채로 실서비스 서명만 깨진다.

---

## 3. 완료 기준 대조

| # | 완료 기준 | 상태 | 어디서 확인 |
|---|---|---|---|
| 1 | OZ 의존성이 정확한 버전으로 고정 | ✅ | `contracts/package.json` `"5.6.1"` (캐럿 없음) |
| 2 | `mintFor` 가 호출자·서명·만료·논스를 거부 | ✅ | 동작층 ①~④ + 서명 변형 3종 |
| 3 | 서명 구조 `MintCard(...)` · 도메인 `PlayerCard`/`1` | ✅ | `.sol` typehash · 거울 · `eip712Domain()` 대조 |
| 4 | `packages/shared` 가 두 번째 도메인 표현 · 거울 픽스처 | ✅ | §2-3 · §2-4 |
| 5 | 같은 CID 재발행 거부 · 1회 제한은 DB | ✅ | 동작층 ⑤ 3개 (*"같은 사람이 다른 CID 로는 또 발행된다"* 포함) |
| 6 | `Transfer(0x0→owner)` 와 `CardMinted` 방출 | ✅ | 동작층 이벤트 2개 |
| 7 | 관리자 권한 없음 · 생성자 인자 하나 | ✅ | 계약층 *"소유자·권한을 바꾸는 함수가 하나도 없다"* |
| 8 | 계약층·동작층 테스트가 기존 구조로 통과 | ⚠️ | 통과했으나 **커밋된 ABI 대신 컴파일 산출물과 대조** (§2-5 의 ⚠️) |

**8번만 완전하지 않다.** 구조(2층·리터럴 고정·거울 사용)는 기존과 같지만, 대조 대상이
`abi/PlayerCard.json` 이 아니라 컴파일 산출물이다. 그 파일을 만드는 것이 `-703` 의
완료 기준이라 의도적으로 미뤘다.

---

## 4. 검증 결과 — 실제로 돌린 명령

| 명령 | 결과 |
|---|---|
| `pnpm --filter contracts compile` | ✅ `Compiled 24 Solidity files successfully (evm target: cancun)` |
| `pnpm --filter contracts test` | ✅ **273 passing** (PlayerCard **55** 신규, 기존 218 그대로) |
| `pnpm --filter @app/shared test` | ✅ 7 suites / **93 tests** (PlayerCard 거울 대조 8개 포함) |
| `pnpm --filter be test` | ✅ 69 suites / **1437 tests** |
| `pnpm --filter be test:e2e` | ✅ 46/51 suites / **926 passed**, 44 skipped, 1 todo |
| `pnpm lint` | ✅ `be` · `@app/shared` · `fe` 전부 통과 |
| `pnpm typecheck` | ✅ `be` · `fe` · `contracts` · `@app/shared` 전부 통과 |

**기존 두 컨트랙트의 ABI 대조가 통과한 것이 `evmVersion` 변경의 안전성 근거다** —
`abi/*.json` 이 컴파일 산출물과 같다는 테스트와 `deployments/*.json` 드리프트 테스트가
모두 초록이다.

### 검증 중 마주친 환경 문제 둘 (코드와 무관)

**① `packages/shared/dist` 가 낡아 있었다.** `teams.d.ts` · `charge-amount.d.ts` 가 없어
`pnpm lint` 가 `be` 의 `KBO_TEAMS` 사용처에서 17개 에러를 냈다. **`develop` 에서부터
그런 상태**였고 — `dist/` 는 gitignore 대상이다 — `pnpm build` 로 해소됐다.
`pnpm lint` · `pnpm typecheck` 둘 다 빌드를 선행하지 않으므로, **`packages/shared` 를
고친 뒤에는 `pnpm build` 를 먼저 돌려야 한다.**

**② 셸이 Node v24 로 떠 있었다** (저장소는 `.nvmrc` + `engines` 로 22.x 고정).
`pnpm --filter be test` 가 내부에서 `pnpm --filter @app/shared build` 를 부르는데 그것이
`ERR_PNPM_UNSUPPORTED_ENGINE` 로 하드 실패했다. `fnm use 22` 로 전환한 뒤 통과했다.
위 표의 BE 두 줄은 **Node 22.23.2 에서 돌린 결과**다.

---

## 5. 아직 안 끝난 것 / 남은 위험

### 🔴 이 시점의 `PlayerCard` 는 전송할 수 있다

ADR-0015 결정 1 은 전송 불가(ERC-5192)를 정했지만 구현은 `-701` 이다. 상속받은 ERC-721 의
전송·승인이 그대로 열려 있다. **배포하지 않으므로 실제 위험은 없지만**, 이 구간에 누가
배포하면 결정이 깨진 컨트랙트가 올라간다. `.sol` 상단과 `contracts/README.md` 에 경고를
남겼고, 배포 티켓(`-703`·`-704`)은 `-701`·`-702` 뒤에 있다.

### 뒤따르는 티켓이 이어받는 것

| 남은 것 | 티켓 |
|---|---|
| `_update` 오버라이드 · `approve` 계열 거부 · `locked()` · `Locked` · `supportsInterface` 고정 | [-701](https://ssafy.atlassian.net/browse/S15P21A503-701) |
| `tokenURI` · `Base64`/`Strings` · `NonexistentToken` — **`_cids` 를 읽을 자리는 만들어 뒀다** | [-702](https://ssafy.atlassian.net/browse/S15P21A503-702) |
| `export-abi` 에 `PlayerCard` 추가 · `abi/PlayerCard.json` · 배포 스크립트 · README 배포 절 | [-703](https://ssafy.atlassian.net/browse/S15P21A503-703) |
| Amoy 재배포 (전제: [-606](https://ssafy.atlassian.net/browse/S15P21A503-606) 의 방침 결정) | [-704](https://ssafy.atlassian.net/browse/S15P21A503-704) |
| 기존 둘의 OZ 이관 — **그때 `evmVersion` 주석도 정리 대상이 된다** | [-713](https://ssafy.atlassian.net/browse/S15P21A503-713) |

### BE 파트에 넘어가는 것

🔴 **인덱서의 `Transfer` 충돌.** ERC-721 의 `Transfer` 가 ERC-20 과 `topic0` 가 같은데
현재 인덱서가 그것을 걸러 내지 못한다 — `getLogs` 는 주소로만 거르고, 파싱은 ERC-20
프래그먼트 하나뿐인 공용 `Interface` 로 하며, 핸들러는 이름만 보고 분기하고,
`from === 0x0` 분기가 포인트 충전 줄에 연결을 시도한다. **`CardMinted` 는 이 충돌 자체를
없애지 못한다.** `PlayerCard` 주소의 `Transfer` 를 무시하게 만드는 변경이 반드시 필요하고,
해결 방식은 BE 가 정한다 (ADR-0015 §결과).

그 밖에 **세 번째 감시 주소 추가**(`chain.port.ts` 의 `label` 이 닫힌 유니온이다)와
**마일리지 차감 설계**(BE·기획)가 열려 있다.

### 이 티켓이 만든 부채

| 부채 | 크기 | 해소 |
|---|---|---|
| `evmVersion` 변경으로 기존 둘의 배포 바이트코드가 재현되지 않는다 | 탐색기 검증 하나 | `-565` 에서 `paris` 명시, 또는 `-704` 재배포 |
| 도메인 상수 이름의 비대칭 (`EIP712_DOMAIN_NAME` ↔ `PLAYER_CARD_…`) | 읽는 사람이 멈칫 | 별도 chore 티켓 (BE·FE 14곳 동반) |
| 저장소에 두 스타일 공존 (OZ ↔ 직접 구현) | 읽는 사람이 둘 다 알아야 함 | `-713` |
| `abi/PlayerCard.json` 부재로 대조 한 겹이 빈다 | BE 가 아직 안 봄 | `-703` |

### 실행하지 못한 검증

- **실제 체인 배포·발행을 해 보지 않았다.** 로컬 노드에도 Amoy 에도 올리지 않았다 —
  배포는 `-703`·`-704` 의 범위다. 검증은 전부 인메모리 체인 위다.
- **지갑에서 실제 서명 팝업을 띄워 보지 않았다.** `signTypedData` 로 만든 서명이
  컨트랙트를 통과하는 것까지는 확인했지만, MetaMask 가 `MintCard` 필드를 어떻게 보여
  주는지는 FE 연동 시점에 봐야 한다.
- **가스 측정을 하지 않았다.** ADR 이 추정한 값(CID 슬롯 20,000 · `CardMinted` 약 2,500)을
  실측으로 확인하지 않았다.
