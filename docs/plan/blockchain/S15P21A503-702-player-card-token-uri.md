# [S15P21A503-702] PlayerCard tokenURI 구현 — 계획서

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-702](https://ssafy.atlassian.net/browse/S15P21A503-702) |
| 제목 | [블록체인] PlayerCard tokenURI 구현 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) `[DEV-블록체인] 카드 NFT 발행` |
| 브랜치 | `feature/S15P21A503-702-player-card-token-uri` (`develop` 기준) |
| 담당 | 이정태 (티켓 담당자) |
| 우선순위 | Medium |
| 전제 문서 | [`ADR-0015`](../../adr/0015-player-card-contract.md) (결정 2·3 · 부수확정) · [`ADR-0014`](../../adr/0014-nft-image-pin-on-mint.md) |
| 앞 티켓 | [-700](https://ssafy.atlassian.net/browse/S15P21A503-700) 발행·서명 · [-701](https://ssafy.atlassian.net/browse/S15P21A503-701) 전송 차단 — **둘 다 `develop` 에 머지됨** |
| 형제 티켓 | [-703](https://ssafy.atlassian.net/browse/S15P21A503-703)(배포 스크립트 · ABI) · [-704](https://ssafy.atlassian.net/browse/S15P21A503-704)(Amoy 재배포) |

**완료 기준 (티켓 원문)**

1. `tokenURI` 가 `data:application/json;base64,` 로 시작하고, 디코딩한 JSON 이 `name`(`PlayerCard #<tokenId>`) · `description` · `image`(`ipfs://<cid>`) **셋만** 담는다
2. `attributes` 를 넣지 않는다. **빈 배열도 넣지 않는다**
3. Base64 와 정수→문자열은 **OpenZeppelin 의 `Base64` · `Strings`** 를 쓴다
4. 없는 토큰에는 **`NonexistentToken()`** 으로 revert 한다
5. 실제 Pinata CID 로 만든 `tokenURI` 를 지갑이나 탐색기에서 읽을 수 있는지 확인한다
6. 온체인 JSON 에 들어가는 값은 `ipfs://<cid>` 뿐이다. **게이트웨이 주소를 넣지 않는다**

> ⚠️ **5번은 이 티켓 안에서 끝낼 수 없다.** 지갑·탐색기가 `tokenURI` 를 읽으려면 컨트랙트가
> 체인 위에 있어야 하는데, 배포는 `-703`(스크립트) · `-704`(Amoy) 의 몫이다. §5 와 §7 에서
> 다시 다룬다.
>
> 🔴 **4번은 사용자 결정으로 뒤집혔다.** §7 결정 2 — `tokenURI` 도 `locked()` 와 같이 OZ 의
> `ERC721NonexistentToken(uint256)` 으로 되돌린다. **`NonexistentToken()` 을 만들지 않는다.**
> 티켓 원문과 ADR-0015 §부수확정이 이 결정으로 낡았고, **둘 다 갱신을 마쳤다** → §9.
>
> ✅ **위 1~6 은 착수 시점의 티켓 원문이다.** 4·5 의 갱신이 반영된 현재 티켓 본문과는
> 다르다. 이 계획서는 착수 시점 기록으로 남긴다.

---

## 1. 왜 이 작업이 필요한가

**지금 `PlayerCard` 의 `tokenURI` 는 빈 문자열을 돌려준다. 그리고 그 사실이 파일 안에
빨간 경고로 적혀 있다.**

[`PlayerCard.sol:20-23`](../../../contracts/contracts/PlayerCard.sol#L20-L23) 이 자기 상태를
이렇게 적어 두었다.

```
🔴 **아직 배포하면 안 됩니다.** `tokenURI` 가 OZ 의 기본 구현(빈 `baseURI`)이라
   빈 문자열을 돌려줍니다. 지갑·마켓플레이스가 카드를 그리지 못합니다.
   그 구현은 `-702` 이고, 배포는 `-703`·`-704` 입니다.
```

이것이 **왜 치명적인가**를 짚어야 이 티켓의 무게가 보인다.

**① 카드가 보이지 않는다.** ERC-721 에서 지갑·마켓플레이스가 그림을 그리는 유일한 창구가
`tokenURI` 다. OZ 의 `ERC721.tokenURI` 는 `_baseURI()` 와 `tokenId` 를 이어 붙이는데,
우리는 `_baseURI()` 를 오버라이드하지 않았으므로 기본값인 빈 문자열이 나온다. 즉 **지금
발행하면 소유권은 체인에 남지만 사용자에게는 아무것도 보이지 않는 토큰**이 된다.

**② 되돌릴 수 없다.** `contracts/` 에는 프록시도 `delegatecall` 도 없다(ADR-0015 §맥락 ①).
`tokenURI` 를 나중에 고치려면 재배포해야 하고, ERC-721 재배포는 **이미 발행된 `tokenId` 와
소유권 기록을 통째로 버리는 것**이다. 그래서 `-703`·`-704` 앞에 이 티켓이 있다.

**③ 이미지를 어디서 읽을지가 여기에만 있다.** [ADR-0014](../../adr/0014-nft-image-pin-on-mint.md)
가 *"메타데이터 JSON 을 IPFS 에 올리지 않고 컨트랙트는 이미지 CID 만 저장한다"* 로 정했다.
그 결정의 대가가 **JSON 조립 책임이 컨트랙트로 넘어온 것**이고, 그 조립이 이 티켓이다.
`-700` 이 `_cids[tokenId]` 에 CID 를 넣어 두었지만 **아직 그것을 읽는 코드가 하나도 없다.**

---

## 2. 현재 상태

### 2-1. 있는 것

| 항목 | 위치 | 상태 |
|---|---|---|
| `_cids[tokenId]` 저장 (`ipfs://` 접두사 **없는** CID 원문) | [`PlayerCard.sol:246`](../../../contracts/contracts/PlayerCard.sol) | ✅ `-700` |
| `tokenId` 1부터 순차 채번 | `mintFor` 의 `_nextTokenId++` | ✅ `-700` |
| OpenZeppelin `5.6.1` 고정 (캐럿 없음) | [`contracts/package.json`](../../../contracts/package.json) | ✅ `-700` |
| 전송 차단 · `locked()` · `supportsInterface` | `PlayerCard.sol` §전송 차단 | ✅ `-701` |
| 표면 고정 테스트 (함수 17 · 이벤트 7 · 에러 7) | [`contracts/test/PlayerCard.ts`](../../../contracts/test/PlayerCard.ts) | ✅ `-700`·`-701` |

### 2-2. 없는 것 — 이 티켓이 채운다

| 항목 | 지금 |
|---|---|
| `tokenURI` 오버라이드 | 없다. OZ 기본 구현이 **빈 문자열**을 돌려준다 |
| `Base64` · `Strings` import | 없다 (`-700` 계획서가 *"`-702` 의 것"* 이라고 명시) |
| `description` 상수 문구 | ADR-0015 §결정 3 이 `"<컨트랙트 상수 문구>"` 자리표시자로 남겼다 → **§7 결정 1 에서 확정** |

**커스텀 에러는 7종 그대로 둔다** — §7 결정 2.

### 2-3. 이 티켓이 **바꾸지 않는** 표면

ABI 함수 목록은 그대로다. `tokenURI(uint256)` 는 ERC-721Metadata 의 일부라 **이미 ABI 에
있고**, 오버라이드해도 시그니처·`stateMutability`(`view`)가 달라지지 않는다.
테스트의 `FUNCTIONS` 맵(17개)은 **손대지 않는다.**

§7 결정 2 로 새 커스텀 에러도 만들지 않으므로, **이 티켓은 ABI 를 한 글자도 바꾸지 않는다.**
`tokenURI` 의 *내용물*만 바뀐다.

---

## 3. 무엇을 할 것인가

### 3-1. `contracts/contracts/PlayerCard.sol`

**(가) import 둘을 추가한다**

```solidity
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
```

완료 기준 3 이 요구하는 것이고, ADR-0015 §결정 2 가 *"설계 내용이 0인 순수 유틸이다.
손으로 쓸 이유가 없다"* 로 이미 승인했다. 둘 다 `5.6.1` 에 존재함을 확인했다
(`utils/Base64.sol` · `utils/Strings.sol`).

**(나) 새 커스텀 에러를 만들지 않는다** — §7 결정 2

`tokenURI` 는 `locked()` 와 **똑같이** `_requireOwned(tokenId)` 를 불러 OZ 의
`ERC721NonexistentToken(uint256)` 으로 되돌린다. 같은 파일 안에서 *"없는 토큰"* 의 에러가
**한 종류**로 남는다.

> 🔴 **티켓 완료 기준 4 와 ADR-0015 §부수확정이 이 결정으로 낡는다.** 둘 다
> `NonexistentToken()` 을 지정하고 있다. 코드는 결정을 따르고, **두 문서의 갱신 필요성을
> §9 에 적어 사용자 승인 대상으로 올린다.** (CLAUDE.md §3 — *"문서와 실제 설정이 다르면
> 코드와 설정을 먼저 믿고, 차이와 문서 갱신 필요성을 보고한다"*)

**(다) `tokenURI` 를 오버라이드한다**

```solidity
function tokenURI(uint256 tokenId) public view override returns (string memory) {
    _requireOwned(tokenId);

    return string.concat(
        "data:application/json;base64,",
        Base64.encode(
            bytes(
                string.concat(
                    '{"name":"PlayerCard #', Strings.toString(tokenId),
                    '","description":"', _DESCRIPTION,
                    '","image":"ipfs://', _cids[tokenId],
                    '"}'
                )
            )
        )
    );
}
```

판단 근거를 넷 적는다.

| 판단 | 이유 |
|---|---|
| `_requireOwned` 를 쓴다 | `locked()` 와 에러를 맞춘다 (§7 결정 2). 반환값을 버리는 것은 존재 검사만 필요하기 때문 |
| `super.tokenURI` 를 부르지 않는다 | OZ 구현은 `_baseURI() + tokenId` 이고 우리와 겹치는 부분이 0이다 |
| 필드 순서 `name` → `description` → `image` | 완료 기준 1 · ADR §결정 3 의 JSON 그대로 |
| `attributes` 를 문자열에 아예 쓰지 않는다 | 완료 기준 2. 빈 배열도 넣지 않는다 |

**JSON 이 깨질 수 있는 지점에 온체인 검사를 두지 않는다.** ADR-0015 §결정 3 이 이미 판단한
것이다 — `name`·`description` 은 컨트랙트 상수, `tokenId` 는 숫자라 **사용자 입력이 JSON 에
들어가지 않고**, `cid` 는 사용자 EIP-712 서명에 포함돼 릴레이어가 바꿔 넣을 수 없다.
길이·문자 검사를 두면 Pinata 가 돌려주는 CID 형식을 영구히 고정하게 된다.

**(라) `description` 상수를 선언한다**

§7 결정 1 로 확정했다.

```solidity
string private constant _DESCRIPTION =
    unicode"KBO 예측 플랫폼에서 발행한 전송 불가 카드입니다.";
```

`unicode""` 리터럴이 필요하다 — Solidity 0.8 은 일반 `""` 안에 비 ASCII 바이트를 넣으면
컴파일 에러를 낸다.

> **`;charset=utf-8` 을 붙이지 않는다 — 그것이 규격에 맞다.**
> `application/json` 에는 `charset` 파라미터가 **정의되어 있지 않고**(RFC 8259 §11 —
> *"Adding one really has no effect on compliant recipients"*), JSON 은 UTF-8 인코딩이
> **의무**다(§8.1). RFC 2397 의 US-ASCII 기본값은 **mediatype 을 생략했을 때**의
> 이야기라 해당되지 않는다. 붙이면 완료 기준 1 의 접두사만 깨진다.
>
> 📝 **이 계획서 초안(§7 결정 1)은 이것을 위험으로 과장해 적었다.** 구현 중 규격을 다시
> 확인해 정정했다 — 결과 문서 §6-1 이 정정 내용이다.

**(마) 파일 머리말의 🔴 경고와 티켓 지도를 갱신한다**

`-702  tokenURI (Base64 JSON 조립)  ← 아직 없습니다` 줄과 *"아직 배포하면 안 됩니다"* 블록이
**이 커밋으로 거짓이 된다.** 문장을 사실에 맞게 고치고, 남는 배포 전 조건(`-703` ABI ·
배포 스크립트)만 남긴다. `_cids` 선언 주석의 *"`-702` 의 `tokenURI` 가 읽습니다"* 도
시제를 맞춘다.

### 3-2. `contracts/test/PlayerCard.ts`

**(가) `ERROR_SELECTORS` 와 `FUNCTIONS` 는 손대지 않는다** (§2-3 · §7 결정 2)

**(나) `§tokenURI` 블록을 새로 붙인다**

| # | 테스트 | 무엇을 막는가 |
|---|---|---|
| 1 | `data:application/json;base64,` 로 시작한다 | 완료 기준 1 |
| 2 | Base64 를 디코딩하면 **파싱 가능한 JSON** 이다 | 조립 중 따옴표·중괄호 누락 |
| 3 | 키가 **정확히 `['name','description','image']` 셋**이다 (순서 포함) | 완료 기준 1·2 — 넷째 키가 생기면 잡힌다 |
| 4 | `attributes` 키가 없다 | 완료 기준 2 (3번과 겹치지만 의도를 이름으로 남긴다) |
| 5 | `name` 이 `PlayerCard #1` 이다 | `Strings.toString` 배선 |
| 6 | `image` 가 `ipfs://<발행에 쓴 CID>` 다 | 완료 기준 1 |
| 7 | `image` 에 `http` · `gateway` · `pinata` 가 들어 있지 않다 | **완료 기준 6** — 게이트웨이 주소 금지 |
| 8 | 두 번째 토큰은 `#2` 와 **자기 CID** 를 담는다 | `tokenId` ↔ CID 짝이 어긋나는 것 |
| 9 | `description` 이 한국어 상수 그대로다 (디코딩 왕복) | `unicode""` 리터럴이 깨지지 않는 것 |
| 10 | 없는 토큰(`999`)은 `ERC721NonexistentToken` 으로 되돌린다 | §7 결정 2 |
| 11 | 발행 **전** 의 `tokenId` 1 도 `ERC721NonexistentToken` 이다 | 경계 — 채번 전 조회 |
| 12 | `locked()` 와 `tokenURI()` 가 **같은 에러**로 되돌린다 | §7 결정 2 를 고정한다 |

> **"셋만" 을 어떻게 단언하는가.** `JSON.parse` 후 `Object.keys(...)` 를 `deep.equal` 로
> 배열 비교한다. `expect(json).to.have.property(...)` 3번으로는 **넷째 키가 늘어난 것을
> 못 잡는다.** 완료 기준 1 의 "셋만" 이 그 차이다.

### 3-3. `contracts/README.md`

`| PlayerCard.tokenURI | ⬜ -702 |` 행을 ✅ 로 바꾸고, `### PlayerCard — 아직 배포되지
않습니다` 절의 *"지금 있는 것은 첫 번째뿐입니다"* 를 사실에 맞게 고친다.

**같은 표의 `-701` 행도 함께 고친다** (§7 결정 3). `develop` 에 머지됐는데 `⬜` 로 남아
있다 — `-701` 의 MR 이 README 를 갱신하지 않았다. 바로 아랫줄을 ✅ 로 바꾸면서 한 줄만
틀린 상태로 두지 않는다. `🔴 아직 소울바운드가 아닙니다` 블록도 같은 이유로 낡았으므로
함께 정리한다.

### 3-4. 건드리지 않는 파일

`scripts/export-abi.ts` · `scripts/deploy-*.ts` · `abi/PlayerCard.json` — 전부 `-703` 이다.
`packages/shared` · `packages/test-vectors` — `tokenURI` 는 서명과 무관하다.

---

## 4. 예상 diff 규모

| 파일 | 대략 |
|---|---|
| `contracts/contracts/PlayerCard.sol` | +55 줄 (주석 포함) · 머리말 주석 수정 |
| `contracts/test/PlayerCard.ts` | +130 줄 (테스트 12개). **`FUNCTIONS`·`ERROR_SELECTORS` 는 그대로** |
| `contracts/README.md` | 4~6 줄 |
| `docs/adr/0015-player-card-contract.md` | 1 줄 (§9 — 승인 대상) |
| `docs/plan/` · `docs/result/` | 문서 2개 |

**`.sol` 의 실질 코드는 20 줄 안쪽이다.** 나머지는 주석이고, 이 파일의 기존 밀도에 맞춘 것이다.

---

## 5. 검증

| # | 단계 | 확인 방법 |
|---|---|---|
| 1 | 컴파일된다 | `pnpm --filter contracts compile` — 경고 없이 성공 |
| 2 | `tokenURI` 동작 12 항목 | `pnpm --filter contracts test` — §3-2 (나) 12개 통과 |
| 3 | 기존 테스트가 깨지지 않는다 | 같은 명령. `-700`·`-701` 의 표면 고정 테스트 전부 초록 |
| 4 | ABI 가 바뀌지 않았다 | 같은 명령. 함수 17 · 이벤트 7 · 에러 7 고정 테스트가 **수정 없이** 통과 |
| 5 | 린트 · 타입체크 | **MR 직전에 각각 한 번** `pnpm lint` · `pnpm typecheck` |
| 6 | 실제 CID 로 만든 URI 를 사람이 읽는다 | **§7 결정 4 — `-704` 로 이관** |

**6번을 어디까지 할 수 있는가.** 테스트가 실제 Pinata 형식 CID(`CID_A`)로 조립된 URI 를
Node 에서 디코딩해 JSON 을 확인하는 것까지는 이 티켓에서 끝난다. 하지만 *"지갑이나
탐색기에서 읽힌다"* 는 **배포된 주소가 있어야** 확인되므로, §7 결정 4 대로 **완료 기준 5 를
`-704` 로 옮긴다.** 결과 문서에도 남긴다.

---

## 6. 하지 않을 것

- ❌ **`NonexistentToken()` 커스텀 에러를 만들지 않는다.** §7 결정 2 로 OZ 의
  `ERC721NonexistentToken` 을 쓴다. `locked()` 쪽 코드·테스트도 건드릴 필요가 없어졌다
- ❌ **`_baseURI()` 를 오버라이드하지 않는다.** `tokenURI` 를 통째로 대체하므로 도달 경로가 없다
- ❌ **`attributes` · `external_url` · `animation_url` 등 확장 필드를 넣지 않는다** (완료 기준 2)
- ❌ **게이트웨이 URL 을 온체인에 넣지 않는다.** 게이트웨이 선택은 읽는 쪽(FE/BE) 몫이다 (완료 기준 6)
- ❌ **CID 형식 검사를 넣지 않는다** (ADR-0015 §결정 3)
- ❌ **`abi/PlayerCard.json` 을 만들지 않고 `export-abi`·배포 스크립트를 고치지 않는다** — `-703`
- ❌ **`burn`·`setBaseURI` 등 새 함수를 만들지 않는다.** ABI 함수 17개를 그대로 둔다
- ❌ **`PointToken`·`PredictionMarket` 을 건드리지 않는다** (OZ 이관은 `-713`)
- ❌ **BE 인덱서의 `Transfer` topic0 충돌을 건드리지 않는다** (ADR-0015 §결과의 🔴, BE 파트 몫)

---

## 7. 사용자 결정 (2026-09-17)

계획서 초안의 열린 질문 넷에 받은 답이다. **아래가 정본이고, §1~§6 은 이 답에 맞춰
고쳐 두었다.**

### 결정 1 — `description` 은 한국어로 한다

```text
KBO 예측 플랫폼에서 발행한 전송 불가 카드입니다.
```

내가 권한 것은 ASCII 영문이었다. 이유로 든 것은 *"`data:` URI 는 RFC 2397 상 `charset`
파라미터가 없으면 기본이 US-ASCII 라, 한국어를 넣으면 UTF-8 바이트가 선언 없이 실린다"*
였다. **이 근거는 틀렸다** — 아래 정정을 보라.

**사용자가 한국어를 골랐고, 규격상 문제가 없으므로 그대로 간다.**

> 📝 **위 우려는 구현 중 정정됐다.** `application/json` 에는 `charset` 파라미터가
> **정의되어 있지 않고**(RFC 8259 §11), JSON 은 UTF-8 이 **의무**다(§8.1). RFC 2397 의
> US-ASCII 기본값은 **mediatype 을 생략했을 때**만 적용되므로 우리에겐 해당되지 않는다.
> **한국어를 골라도 규격상 문제가 없고**, `;charset=utf-8` 은 붙이지 않는 것이 맞다
> (붙여도 규격을 지키는 소비자에겐 효과가 없고 완료 기준 1 의 접두사만 깨진다).
> 결과 문서 §6-1 이 정정 내용이다.

### 결정 2 — "없는 토큰" 은 OZ 의 `ERC721NonexistentToken` 으로 통일한다

`tokenURI` 도 `locked()` 와 같이 `_requireOwned(tokenId)` 를 쓴다.
**`NonexistentToken()` 커스텀 에러를 만들지 않는다.**

내가 제시한 두 선택지(그대로 둔다 / 우리 에러로 통일)가 아니라 **반대 방향의 통일**을
골랐다. 결과적으로 이쪽이 더 단순하다 — 새 에러가 0개이고, 백엔드가 선언할 조각도 늘지
않으며, `-701` 의 테스트도 건드릴 필요가 없다.

> 🔴 **대신 티켓과 ADR 이 낡는다.** 둘 다 `NonexistentToken()` 을 명시하고 있다 → **§9**

### 결정 3 — `contracts/README.md` 의 낡은 `-701` 행도 같이 고친다

한 줄짜리이고, 같은 표 안에 틀린 줄을 남기지 않는다.

### 결정 4 — 완료 기준 5 를 `-704` 로 옮긴다

*"실제 Pinata CID 로 만든 `tokenURI` 를 지갑이나 탐색기에서 읽을 수 있는지 확인"* 은
배포가 있어야 가능하다. **`-702` 에서 빼고 `-704`(Amoy 재배포)의 완료 기준에 넣는다.**
Jira 티켓 두 개를 수정한다 → §9.

---

## 8. 작업 순서

1. ✅ §7 의 네 결정을 받았다
2. `PlayerCard.sol` 수정 (import 2 · `_DESCRIPTION` · `tokenURI` · 머리말 주석)
3. `contracts/test/PlayerCard.ts` 에 §3-2 추가 → `pnpm --filter contracts test`
4. `contracts/README.md` 갱신 (`-701` · `-702` 두 행 + 배포 전 조건)
5. `pnpm lint` · `pnpm typecheck` **각각 한 번**
6. `docs/result/blockchain/S15P21A503-702-player-card-token-uri.md` 작성
7. ✅ §9 의 티켓·ADR 갱신 — 승인받고 실행 완료
8. 🛑 **커밋 계획(메시지 + `git add` 목록)을 제시하고 허락을 받는다**

---

## 9. 결정으로 낡는 문서 — ✅ 승인 후 갱신 완료

§7 결정 2·4 는 이미 적혀 있는 문서와 어긋났다. CLAUDE.md §3 이 *"문서와 실제 설정이 다르면
코드와 설정을 먼저 믿고, 차이와 문서 갱신 필요성을 보고한다"* 로 정한 경우다. **코드를
결정대로 가져가고, 아래 넷은 사용자 승인을 받은 뒤 고쳤다.**

| # | 대상 | 원래 | 고친 뒤 | 근거 |
|---|---|---|---|---|
| 1 | Jira `-702` 완료 기준 4 | *"없는 토큰에는 `NonexistentToken()` 으로 revert 한다"* | ✅ OZ 의 `ERC721NonexistentToken(uint256)` | 결정 2 |
| 2 | Jira `-702` 완료 기준 5 | 지갑·탐색기 확인 | ✅ 삭제하고 `-704` 로 이관 | 결정 4 |
| 3 | Jira `-704` 완료 기준 | *"테스트 발행 1건이 성공하고 `tokenURI` 조회 결과를 확인한다"* | ✅ *"…지갑이나 탐색기에서 읽어 카드가 정상적으로 그려지는지 확인한다"* 로 정교화 (새 항목 추가 대신 기존 줄이 흡수) | 결정 4 |
| 4 | `docs/adr/0015-player-card-contract.md` | §부수확정의 `revert NonexistentToken()` · §결정 3 의 `<컨트랙트 상수 문구>` 자리표시자 | ✅ 둘 다 갱신 + **"승인 후 변경" 이력 추가** | 결정 2 · 결정 1 |

> **4번은 승인된 ADR 이다.** CLAUDE.md §6 이 `docs/adr/` 를 *"되돌리기 어려운 결정"* 으로
> 분류하므로 내 판단으로 고치지 않고 승인을 받았고, 고친 뒤에는 **원래 결정과 변경 사유를
> 문서 안에 남겨** 나중에 읽는 사람이 둘을 함께 볼 수 있게 했다.
