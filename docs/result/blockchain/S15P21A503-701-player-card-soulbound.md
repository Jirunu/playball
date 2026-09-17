# [S15P21A503-701] PlayerCard 전송 차단(ERC-5192) 구현 — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-701](https://ssafy.atlassian.net/browse/S15P21A503-701) |
| 제목 | [블록체인] PlayerCard 전송 차단(ERC-5192) 구현 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) `[DEV-블록체인] 카드 NFT 발행` |
| 브랜치 | `feature/S15P21A503-701-player-card-soulbound` (`develop` 기준) |
| 계획서 | [`S15P21A503-701-player-card-soulbound.md`](../../plan/blockchain/S15P21A503-701-player-card-soulbound.md) |
| 설계 근거 | [ADR-0015](../../adr/0015-player-card-contract.md) 결정 1·2 |

**한 줄 결과** — `PlayerCard` 가 소울바운드가 됐다. 전송 3경로와 승인 2경로가 전부
`Soulbound()` 로 되돌아가고, `locked()` 는 항상 `true` 이며 `supportsInterface` 가 ERC-5192 를
신고한다. **`tokenURI`(`-702`)가 아직 없어 배포하면 안 된다.**

---

## 0. 개념 정리 — 이 문서에 계속 나오는 말

| 용어 | 뜻 |
|---|---|
| **소울바운드 / ERC-5192** | 발행된 뒤 남에게 넘길 수 없는 NFT. "영혼에 묶였다"는 뜻이다. `locked(tokenId)` 가 잠금 여부를 알려주는 것이 표준의 전부다 |
| **`_update`** | OpenZeppelin ERC-721 v5 의 내부 훅. **소유권이 바뀌는 모든 경로가 이 함수 하나를 지난다.** 발행·전송·소각이 전부 여기로 모인다 |
| **승인(approve)** | "내 토큰을 대신 옮겨도 좋다"고 남에게 권한을 주는 것. **소유권을 옮기지 않으므로 `_update` 를 지나지 않는다** — 이 티켓의 핵심 함정 |
| **ERC-165 / 인터페이스 ID** | "나는 이 표준을 구현한다"고 컨트랙트가 신고하는 방법. ID 는 **그 인터페이스 함수 셀렉터들의 XOR** 이다. 지갑·마켓플레이스가 이 신고를 보고 무엇을 부를지 정한다 |
| **셀렉터(selector)** | 함수 시그니처 keccak 해시의 앞 4바이트. `locked(uint256)` → `0xb45a3c0e` |
| **계약층 / 동작층** | 이 저장소의 컨트랙트 테스트 관례. 계약층은 *"표면이 이 값이다"* 를 리터럴로 못 박고, 동작층은 *"실제로 그렇게 동작한다"* 를 본다 |

### 이 티켓을 이해하는 데 필요한 사실 하나

**막아야 할 경로가 다섯인데 `_update` 는 셋만 닫는다.**

```
_update 를 지난다          transferFrom
                           safeTransferFrom(address,address,uint256)
                           safeTransferFrom(address,address,uint256,bytes)

_update 를 지나지 않는다   approve              ← 따로 막아야 한다
                           setApprovalForAll    ← 따로 막아야 한다
```

빠뜨리면 **승인은 성공하고 전송만 실패하는 어중간한 상태**가 된다. 지갑·마켓플레이스 UI 는
승인 성공을 보고 "전송 가능"으로 표시하므로, 사용자는 판매 목록에 올린 뒤에야 실패를 본다.

---

## 1. 구조 — 무엇이 어디에 생겼나

### 파일

```text
contracts/contracts/
├── IERC5192.sol      ← 신규. EIP-5192 원문 인터페이스 (함수 1 · 이벤트 2)
├── PlayerCard.sol    ← 수정. IERC5192 를 구현하고 §전송 차단 블록이 붙었다
├── PointToken.sol       (변경 없음)
└── PredictionMarket.sol (변경 없음)

contracts/test/
└── PlayerCard.ts     ← 수정. 계약층 고정값 갱신 + §5 · §9 · §10 신설

docs/plan/blockchain/S15P21A503-701-player-card-soulbound.md    ← 신규
docs/result/blockchain/S15P21A503-701-player-card-soulbound.md  ← 이 문서
```

**다른 파트에 닿지 않았다.** `be` · `fe` · `ai` · `packages/*` · `infra` 는 한 글자도 바뀌지
않았다. 배포 스크립트와 `contracts/abi/` 도 그대로다 — 그쪽은 `-703`·`-704` 다.

### `PlayerCard` 의 표면이 어떻게 바뀌었나

| | `-700` 이후 | `-701` 이후 |
|---|---|---|
| external 함수 | 16개 | **17개** (`locked(uint256)` 추가) |
| 이벤트 | 5종 | **7종** (`Locked` · `Unlocked` 추가) |
| 커스텀 에러 | 6종 | **7종** (`Soulbound` 추가) |
| 신고하는 인터페이스 | ERC-165 · ERC-721 · ERC-721Metadata | **+ ERC-5192** |

**함수 개수만 하나 늘었는데 `stateMutability` 가 넷 바뀌었다.** 승인 계열을 오버라이드하면서
상태를 전혀 읽지 않게 됐기 때문이다. ABI 에 드러나는 변화라 계약층 테스트에 고정했다.

| 함수 | 이전 | 이후 | 왜 |
|---|---|---|---|
| `approve` | `nonpayable` | **`pure`** | 되돌리기만 한다 |
| `setApprovalForAll` | `nonpayable` | **`pure`** | 되돌리기만 한다 |
| `getApproved` | `view` | **`pure`** | 저장된 값을 읽지 않고 `address(0)` 을 돌려준다 |
| `isApprovedForAll` | `view` | **`pure`** | 저장된 값을 읽지 않고 `false` 를 돌려준다 |

### 다섯 경로가 어디서 막히는가

```text
  transferFrom ─────────┐
  safeTransferFrom(3) ──┼──→  _update  ──→  이미 존재하는 토큰인가?  ──→ Soulbound()
  safeTransferFrom(4) ──┘                          │
                                                   └─ 아니다(= 발행) ──→ 통과
  approve ──────────────→  오버라이드  ──→ Soulbound()
  setApprovalForAll ────→  오버라이드  ──→ Soulbound()

  mintFor ──→ _mint ──→ _update ──→ 통과 ──→ emit Locked(tokenId)
```

---

## 2. 코드 — 파일별로 무엇을 왜 그렇게 썼나

### 2-1. `contracts/contracts/IERC5192.sol` (신규)

EIP-5192 원문을 그대로 옮긴 인터페이스다.

```solidity
interface IERC5192 {
    event Locked(uint256 tokenId);
    event Unlocked(uint256 tokenId);

    function locked(uint256 tokenId) external view returns (bool);
}
```

**왜 별도 파일인가 — `type(IERC5192).interfaceId` 하나 때문이다.**

인터페이스로 선언해 두면 컴파일러가 ID 를 계산해 준다. 그래야 `supportsInterface` 안에
`0xb45a3c0e` 를 **리터럴로 적지 않는다.** 상수를 손으로 적으면 나중에 시그니처를 고쳤을 때
상수만 옛 값으로 남아 **ABI 와 신고하는 ID 가 어긋난 채로 컴파일이 통과한다.**

OZ 5.6.1 에는 이 인터페이스가 없다 — ADR-0015 결정 2 가 "직접 쓴다"고 정한 부분이다.
`contracts/contracts/` 는 평평한 구조라(`contracts/README.md` §디렉터리) `interfaces/` 를
새로 파지 않았다.

> **`Unlocked` 는 선언만 하고 영원히 방출하지 않는다.** `locked()` 가 항상 `true` 라 잠금이
> 풀리는 상태 전이가 없다. 그래도 EIP 원문에서 빼지 않은 이유는, 표준 인터페이스를 부분만
> 옮겨 적으면 나중에 읽는 사람이 *"원문에 있는 걸 왜 뺐지"* 를 매번 되짚어야 하기 때문이다.
> 이 컨트랙트에는 이미 같은 사례가 있다 — OZ 의 `EIP712DomainChanged` 도 도메인이
> `immutable` 이라 방출될 일이 없다.

### 2-2. `contracts/contracts/PlayerCard.sol` (수정)

#### `_update` — 검사를 `super` **앞**에 두었다

```solidity
function _update(
    address to,
    uint256 tokenId,
    address auth
) internal override returns (address) {
    if (_ownerOf(tokenId) != address(0)) revert Soulbound();

    return super._update(to, tokenId, auth);
}
```

`_ownerOf(tokenId) != address(0)` 은 *"토큰이 이미 존재한다"* 를 뜻한다. 발행은 없는 토큰을
만드는 일이므로 이 조건이 곧 **"발행이 아니다"** 다.

**이 선택이 이 티켓에서 가장 미묘한 지점이다.** 흔히 쓰는 방식은 `super` 를 먼저 부르고
반환값(이전 소유자)으로 판정하는 쪽이고, 그쪽이 SLOAD 한 번만큼 싸다.

```solidity
address previousOwner = super._update(to, tokenId, auth);
if (previousOwner != address(0)) revert Soulbound();   // ← 쓰지 않았다
```

쓰지 않은 이유는 **에러가 달라지기 때문**이다. `super._update` 는 상태를 고치기 전에
`_checkAuthorized` 를 돌려, 승인이 없으면 OZ 의 `ERC721InsufficientApproval` 로 되돌린다.
그런데 이 컨트랙트는 **승인 자체를 막으므로 소유자 본인 외에는 전부 "승인 없음"** 이다.

| | `super` 먼저 | **검사 먼저 (채택)** |
|---|---|---|
| 소유자의 `transferFrom` | `Soulbound` | `Soulbound` |
| **제3자의 `transferFrom`** | ⚠️ `ERC721InsufficientApproval` | **`Soulbound`** |

완료 기준 1 이 *"나머지 소유권 이동을 `Soulbound()` 로 거부한다"* 이므로 오른쪽이 맞다.
게다가 왼쪽의 에러는 호출자에게 *"승인만 받으면 되겠구나"* 로 읽힌다 — 사실이 아니다.

대가는 발행마다 `_owners[tokenId]` SLOAD 한 번(약 100가스)이다. **이 선택을 테스트가
붙잡는다** — §9 의 "제3자" 테스트 세 개가 그것만을 위해 있다.

> 소각(`to == 0`)도 함께 막힌다. 태우는 함수가 없어 도달 경로가 없고(ADR-0015 결정 6
> §부수확정), 의미도 맞다.

#### 승인 계열 넷

```solidity
function approve(address, uint256) public pure override { revert Soulbound(); }
function setApprovalForAll(address, bool) public pure override { revert Soulbound(); }
function getApproved(uint256) public pure override returns (address) { return address(0); }
function isApprovedForAll(address, address) public pure override returns (bool) { return false; }
```

인자 이름을 지운 것은 쓰지 않는 인자에 이름을 두면 컴파일 경고가 나기 때문이다.

**🔴 `getApproved` 가 ERC-721 원문에서 이탈한다.** OZ 기본 구현은 `_requireOwned` 로 없는
토큰에 `ERC721NonexistentToken` 을 던지고, ERC-721 원문도 *"유효하지 않은 NFT 면 throw"* 라고
적었다. 여기서는 **없는 토큰에도 `address(0)` 을 돌려준다.**

이탈하는 쪽을 고른 이유는 셋이다.

1. 완료 기준 2 가 *"`getApproved` 는 **항상** `address(0)`"* 이라고 적었다
2. 승인이 구조적으로 불가능하므로 "승인 없음"은 없는 토큰에도 참이다
3. `_requireOwned` 를 남기면 승인 계열 넷 중 이것 하나만 다른 종류의 에러를 낸다

잃는 정보는 "그 토큰이 존재하는가"인데 `ownerOf` 가 그대로 답해 준다.

#### `locked` — 여기는 반대로 되돌린다

```solidity
function locked(uint256 tokenId) external view override returns (bool) {
    _requireOwned(tokenId);

    return true;
}
```

**`getApproved` 와 방향이 다른 것이 의도다.** EIP-5192 원문이 `locked()` 에 대해서만
명시적으로 요구했기 때문이다 — *"SBTs assigned to zero address are considered invalid, and
queries about them do throw."* 완료 기준도 `getApproved` 에만 "항상"을 붙였고 `locked` 에는
붙이지 않았다. `-700` 이 `tokenId` 를 1부터 시작시킨 이유("존재하지 않는 토큰과 구분이
쉽다")와도 맞는다.

`_requireOwned` 를 부르므로 `pure` 가 아니라 **`view`** 다.

#### `supportsInterface`

```solidity
function supportsInterface(
    bytes4 interfaceId
) public view override returns (bool) {
    return
        interfaceId == type(IERC5192).interfaceId ||
        super.supportsInterface(interfaceId);
}
```

ERC-165 · ERC-721 · ERC-721Metadata 셋은 `super` 가 이미 켜 준다. 우리가 더하는 것은 하나다.

#### `mintFor` 에 한 줄

```solidity
_mint(owner, tokenId);

emit Locked(tokenId);          // ← 추가

emit CardMinted(tokenId, owner, cid);
```

EIP-5192 는 발행 시점에 이미 잠겨 있으면 그때 `Locked` 를 방출하라고 적었다 — 상태가 바뀌는
순간이 따로 없기 때문이다.

#### 헤더 주석을 사실에 맞게 고쳤다

`-700` 이 남긴 🔴 경고가 *"지금 이 컨트랙트는 전송할 수 있습니다 / `-701` 이전에 배포하면
안 됩니다"* 였다. **그 문장이 이제 거짓이므로** 남은 사실로 바꿨다.

```diff
- 🔴 지금 이 컨트랙트는 전송할 수 있습니다. (…) -701 이전에 배포하면 안 됩니다.
+ 🔴 아직 배포하면 안 됩니다. tokenURI 가 OZ 의 기본 구현(빈 baseURI)이라 빈 문자열을
+    돌려줍니다. 지갑·마켓플레이스가 카드를 그리지 못합니다. 그 구현은 -702 입니다.
```

OZ 버전을 올릴 때의 ⚠️ 도 "`-701` 의 오버라이드" → "아래 §전송 차단의 오버라이드 다섯"으로
바꿨다. **상속 훅이 바뀌면 오버라이드가 조용히 무력화된다** — v4 의 `_beforeTokenTransfer` 가
v5 에서 `_update` 로 대체된 전례가 그것이다.

### 2-3. `contracts/test/PlayerCard.ts` (수정)

#### 계약층 — 기존 고정값 갱신

함수 16→17, 이벤트 5→7, 에러 셀렉터 6→7, 그리고 승인 계열 넷의 `stateMutability`.

#### 계약층 §5 — 인터페이스 ID 를 **계산해서** 대조 (신설)

ADR-0015 §결정 2 의 ⚠️ 가 요구한 방식이다. 문서의 ID 를 베껴 와 `supportsInterface` 에 넣어만
보면 **실제 ABI 가 다른데 상수만 맞는 상태**를 놓친다. 그래서 컨트랙트의 **실제 셀렉터를
XOR** 해서 ID 를 만든 뒤 둘 다 본다.

```
① 계산한 ID == 문서의 리터럴     → 우리 ABI 가 표준의 함수 목록과 같다
② supportsInterface(ID) == true  → 컨트랙트가 그 인터페이스를 신고한다
```

①만 보면 신고 여부를 모르고, ②만 보면 ID 가 옳은지 모른다. 네 인터페이스 전부에 대해 돌린다.

| 인터페이스 | 구성 | 계산 결과 |
|---|---|---|
| ERC-165 | `supportsInterface(bytes4)` | `0x01ffc9a7` |
| ERC-721 | 9개 셀렉터의 XOR | `0x80ac58cd` |
| ERC-721Metadata | `name` `symbol` `tokenURI` 의 XOR | `0x5b5e139f` |
| ERC-5192 | `locked(uint256)` | `0xb45a3c0e` |

`getFunction` 이 ABI 에 없는 시그니처에 `null` 을 돌려주므로, 함수가 사라지면 헬퍼가 던진다 —
**조용히 0 으로 취급해 ID 가 우연히 맞는 일이 없다.**

`0xffffffff` 에 `false`(ERC-165 필수 조항)와 ERC-721Enumerable(`0x780e9d63`)을 신고하지 않는
것도 함께 본다. 후자를 잘못 신고하면 지갑이 없는 `tokenOfOwnerByIndex` 를 부른다.

#### 동작층 §9 — 전송·승인 거부 다섯 (신설)

다섯을 각각 본다. **전송 3경로는 소유자와 제3자를 나눠서** — §2-2 의 검사 순서 선택을
붙잡는 것이 그 목적이다.

#### 동작층 §10 — 잠금 상태 (신설)

`Locked` 방출 · `locked()==true` · 없는 토큰 revert · `getApproved` 항상 0 ·
`isApprovedForAll` 항상 false, 그리고 **"소울바운드가 붙어도 발행은 그대로 된다"**.
마지막 것은 `_update` 조건을 잘못 써서 발행까지 막아 버리는 사고를 잡는다 — 발행도
`_update` 를 지나므로 실제로 가능한 사고다.

#### 헤더 주석

`-700` 이 남긴 *"이 시점의 PlayerCard 는 아직 소울바운드가 아니다"* 를 지우고, 대신
**거부 경로가 두 벌**이라는 주의를 넣었다. 이름이 겹쳐 헷갈리기 쉽다.

```
발행 거부 5 (-700)  호출자 · 서명 · 만료 · 논스 · CID  → §8
전송 거부 5 (-701)  전송 3 · 승인 2                   → §9
```

---

## 3. 검증 결과 — 실제로 돌린 것

| 명령 | 결과 |
|---|---|
| `pnpm --filter contracts compile` | ✅ `Compiled 2 Solidity files successfully (evm target: cancun)` — **경고 없음** |
| `pnpm --filter contracts test` | ✅ **302 passing** (`PlayerCard` 84 · 나머지 218) |
| `pnpm lint` | ✅ `packages/shared` · `be` · `fe` 전부 Done |
| `pnpm typecheck` | ✅ `packages/shared` · `contracts` · `be` · `fe` 전부 Done |

`PlayerCard` 84개 중 이 티켓이 더한 것이 **29개**다 (`-700` 이 55개).

```
계약층  기존 목록이 늘어난 분                                                4
          locked 의 stateMutability 1 · 이벤트 topic0 2 · Soulbound 셀렉터 1
계약층  §5 인터페이스 판정 (신설)                                           10
          ID 4종 × (계산 + 신고) 8 · 모르는 ID 1 · Enumerable 미신고 1
동작층  §9 전송·승인 거부 (신설)                                             9
          전송 3경로 × (소유자 + 제3자) 6 · approve 1 · setApprovalForAll 1 · 상태 불변 1
동작층  §10 잠금 상태 (신설)                                                 6
          Locked 방출 · locked() true · 없는 토큰 · getApproved · isApprovedForAll · 발행 회귀
                                                                        ─────
                                                                            29
```

> **승인 계열 넷의 `stateMutability` 는 새 테스트가 아니다.** 계약층의 mutability 테스트는
> `FUNCTIONS` 목록에서 자동 생성되므로, 넷은 기존 테스트의 **기댓값만** `nonpayable`·`view`
> 에서 `pure` 로 바뀌었다. 개수로는 `locked` 하나만 늘었다.

세는 방법: `-700` 기준 55개 = 단독 `it` 28 + 자동 생성 27(함수 16 · 이벤트 5 · 에러 6).
`-701` 이후 84개 = 단독 `it` 45 + 자동 생성 39(함수 17 · 이벤트 7 · 에러 7 · 인터페이스 8).

### ⚠️ `pnpm lint` · `pnpm typecheck` 가 처음에는 빨갰다 — 내 변경 때문이 아니다

처음 돌렸을 때 `be lint` 40 errors, `fe typecheck` 2 errors 가 났다. **원인을 확인했고 내
변경과 무관하다.**

| 증상 | 실제 원인 |
|---|---|
| `be`: `Unsafe member access .TERMS_OF_SERVICE on a type that cannot be resolved` (40건) | `packages/shared` 가 빌드되지 않아 `@app/shared` 타입이 해석되지 않음 |
| `fe`: `Module '"@app/shared"' has no exported member 'CONSENT_VERSIONS'` (2건) | 〃 |

**확인 방법 두 가지를 다 썼다.**

1. 내 변경을 `git stash` 로 치우고 `pnpm lint` 를 다시 돌렸다 → **같은 40 errors**
2. `pnpm build`(= `packages/shared` 빌드)를 한 번 돌리자 → **양쪽 다 통과**

`packages/shared/dist/` 가 아예 없었다. 이 워킹 카피에서 한 번도 빌드된 적이 없고,
루트 `typecheck` · `lint` 스크립트는 `pnpm generate` 는 앞세우지만 `pnpm build` 는 앞세우지
않는다(`package.json:16-17`). `fe:dev` · `fe:build` 는 앞세운다.

> 📌 **BE/FE 파트에 전달할 사항** — 새 클론이나 `dist` 가 없는 상태에서는 `pnpm lint` ·
> `pnpm typecheck` 가 `@app/shared` 를 쓰는 코드에서 실패한다. 루트 스크립트에 `pnpm build` 를
> 앞세울지는 그쪽 판단 사항이라 **보고만 하고 고치지 않았다** (루트 `CLAUDE.md` §3).

---

## 4. 완료 기준 대조

| # | 완료 기준 | 상태 |
|---|---|---|
| 1 | `_update` 오버라이드로 발행만 허용하고 나머지를 `Soulbound()` 로 거부 | ✅ 제3자 호출까지 `Soulbound` 로 통일 |
| 2 | `approve`·`setApprovalForAll` 따로 거부. `getApproved` 항상 `address(0)`, `isApprovedForAll` 항상 `false` | ✅ |
| 3 | 발행 시 `Locked(tokenId)` 방출, `locked(tokenId)` 가 `true` | ✅ |
| 4 | `supportsInterface` 가 ERC-5192 ID 에 `true`. **값은 셀렉터로 계산해 대조** | ✅ 컨트랙트는 `type(IERC5192).interfaceId`, 테스트는 실제 셀렉터 XOR |
| 5 | 거부 경로 5개와 인터페이스 판정이 테스트로 고정 | ✅ 거부 9개(제3자 포함) · 인터페이스 10개 |

**다섯 개 전부 채웠다.**

---

## 5. 아직 안 끝난 것 · 남은 위험

### 🔴 배포하면 안 된다 — `tokenURI` 가 비어 있다

`tokenURI` 가 아직 OZ 기본 구현(빈 `baseURI`)이라 **빈 문자열**을 돌려준다. 지갑·마켓플레이스가
카드를 그리지 못한다. `-702` 가 채운다. 이 컨트랙트에는 관리자도 업그레이드 경로도 없으므로
(ADR-0015 결정 6) **배포한 뒤에는 고칠 수 없다.**

```
-702  tokenURI (Base64 JSON 조립)        ← 다음
-703  배포 스크립트 · abi/ · README
-704  전체 컨트랙트 Amoy 재배포          ← 이 티켓이 blocks 하고 있던 것
```

### 범위에서 의도적으로 뺀 것

| 항목 | 어디로 |
|---|---|
| `contracts/abi/PlayerCard.json` 커밋 · `export-abi.ts` 등록 | **`-703`**. `-702` 가 표면을 한 번 더 바꾸므로 지금 커밋하면 같은 파일이 두 MR 에 걸쳐 흔들린다 |
| 인덱서의 `Transfer` topic0 충돌 | **BE 파트**. `-700` 이 사실만 고정해 뒀다 (ADR-0015 §결과의 🔴) |
| `PointToken`·`PredictionMarket` 의 OZ 이관 | **`-713`** |
| 루트 `lint`/`typecheck` 에 `pnpm build` 선행 | **BE/FE 파트 판단**. §3 의 📌 |

### 실행하지 못한 검증

| 못 한 것 | 이유 |
|---|---|
| **로컬 체인·테스트넷 실배포 확인** | 배포 스크립트가 `PlayerCard` 를 아직 모른다 (`-703`). 검증은 Hardhat 인메모리 체인에서만 했다 |
| **지갑·마켓플레이스 실제 반응** | ERC-5192 를 신고했을 때 MetaMask·OpenSea 가 전송 버튼을 실제로 숨기는지는 배포 후에만 볼 수 있다. **표준 준수는 확인했지만 UI 반응은 확인하지 못했다** |
| **가스 측정** | `hardhat-gas-reporter` 를 켜지 않았다. `_update` 의 SLOAD 추가분(약 100가스)은 계산값이고 실측이 아니다 |

### 알아 둘 것

- **Node 버전이 `.nvmrc` 와 다르다.** 이 환경은 v24.18.0 이고 `engines` 는 `>=22 <23` 이라
  pnpm 이 매번 경고를 낸다. 테스트·컴파일·타입체크는 전부 통과했지만 **CI 와 다른 런타임에서
  검증한 것**이다. 기존부터 있던 상태이고 이 티켓에서 건드리지 않았다.
- **OZ 버전을 올릴 때는 오버라이드 다섯을 다시 봐야 한다.** 상속 훅 이름이 바뀌면
  `override` 키워드가 컴파일 에러를 내 주지만, 훅의 **호출 시점**이 바뀌면 조용히 지나간다.
  `contracts/package.json` 의 `5.6.1` 은 캐럿 없이 고정돼 있다.
