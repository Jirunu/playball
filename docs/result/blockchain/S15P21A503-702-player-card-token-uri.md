# [S15P21A503-702] PlayerCard tokenURI 구현 — 결과

| 항목 | 값 |
|---|---|
| 티켓 | [S15P21A503-702](https://ssafy.atlassian.net/browse/S15P21A503-702) |
| 제목 | [블록체인] PlayerCard tokenURI 구현 |
| 상위 에픽 | [S15P21A503-698](https://ssafy.atlassian.net/browse/S15P21A503-698) `[DEV-블록체인] 카드 NFT 발행` |
| 브랜치 | `feature/S15P21A503-702-player-card-token-uri` (`develop` 기준) |
| 계획서 | [`S15P21A503-702-player-card-token-uri.md`](../../plan/blockchain/S15P21A503-702-player-card-token-uri.md) |
| 전제 문서 | [ADR-0015](../../adr/0015-player-card-contract.md) (결정 2·3) · [ADR-0014](../../adr/0014-nft-image-pin-on-mint.md) |

**한 줄 결과** — `PlayerCard.tokenURI` 가 저장된 이미지 CID 로 메타데이터 JSON 을 조립해
`data:application/json;base64,…` 로 돌려준다. **이로써 `PlayerCard.sol` 자체는 완성됐고**,
남은 것은 배포 배선(`-703`)과 Amoy 재배포(`-704`)뿐이다.

> ⚠️ **완료 기준 6개 중 5개를 채웠다.** 나머지 하나(지갑·탐색기 확인)는 배포가 있어야
> 가능해 **`-704` 로 이관했다**(티켓 갱신 완료). §4 와 §6-2 에 적었다.
>
> 📝 **원문 완료 기준 4 를 뒤집었다** — 커스텀 `NonexistentToken()` 대신 OZ 의
> `ERC721NonexistentToken` 을 쓴다. 티켓과 ADR-0015 를 함께 갱신했다 (§2-1 (다) ② · §6-3).
>
> 📝 초안의 §6-1 은 한글 `description` 의 charset 위험을 과장해 적었다. **정정했다** —
> `application/json` 에는 `charset` 파라미터가 정의되어 있지 않고 JSON 은 UTF-8 이
> 의무라, 붙이지 않은 지금이 규격에 맞다.

---

## 0. 개념 정리 — 이 문서에 계속 나오는 것들

처음 보는 사람을 위해 넷만 잡고 간다.

| 용어 | 뜻 |
|---|---|
| **`tokenURI`** | ERC-721 표준 함수. 지갑·마켓플레이스가 **NFT 의 이름·설명·그림을 알아내는 유일한 창구**다. 보통 `https://…/1.json` 같은 주소를 돌려준다 |
| **IPFS · CID** | 분산 파일 저장소와 그 안의 파일 주소. `ipfs://bafy…` 형태다. **CID 는 내용의 해시**라 내용이 같으면 주소도 같다 |
| **`data:` URI** | 주소가 아니라 **내용을 그 자리에 담은 URI**. `data:application/json;base64,eyJ…` 처럼 생겼다. 서버가 필요 없다 |
| **Base64** | 임의의 바이트를 ASCII 문자로 바꾸는 인코딩. `data:` URI 에 JSON 을 싣기 위해 쓴다 |

**그래서 이 티켓이 한 일을 한 문장으로 쓰면 이렇다.**

> `tokenURI` 가 *"JSON 파일이 있는 주소"* 를 돌려주는 대신, **JSON 을 그 자리에서 만들어
> 통째로 돌려주게 했다.**

### 왜 그렇게 하는가 — 파일이 아니라 조립인 이유

[ADR-0014](../../adr/0014-nft-image-pin-on-mint.md) 가 *"민팅한 **이미지만** IPFS 에 핀하고,
컨트랙트는 **이미지 CID 만** 저장한다"* 로 정했다. 즉 **메타데이터 JSON 파일이 IPFS 에
아예 없다.** 그러면 `tokenURI` 가 가리킬 주소가 없으므로, 남은 방법은 하나뿐이다 —
컨트랙트가 조회 시점에 JSON 을 만들어 `data:` URI 로 싣는 것.

```text
                 저장된 것 (온체인)            만들어지는 것 (조회 시점)
  ┌──────────────────────────────┐      ┌────────────────────────────────────┐
  │ _cids[1] = "bafybeig…"       │ ───▶ │ {"name":"PlayerCard #1",           │
  │  (ipfs:// 접두사 없는 원문)   │      │  "description":"KBO 예측 …",       │
  └──────────────────────────────┘      │  "image":"ipfs://bafybeig…"}       │
                                        └────────────────┬───────────────────┘
                                                         │ Base64
                                                         ▼
                                    data:application/json;base64,eyJuYW1lIjoi…
```

**`view` 함수라 가스가 들지 않는다.** 지갑이 `eth_call` 로 읽는다. 저장을 늘리지 않고
조회 때마다 계산하는 쪽을 고른 것이 ADR-0014 의 핵심 거래다.

---

## 1. 구조 — 무엇이 어디에 생겼는가

### 1-1. 바뀐 파일

```text
contracts/
├── contracts/
│   └── PlayerCard.sol          ← +89 / -7   (§2-1)
├── test/
│   └── PlayerCard.ts           ← +159       (§2-2)
└── README.md                   ← +11 / -6   (§2-3)

docs/
├── plan/blockchain/S15P21A503-702-player-card-token-uri.md    ← 신규
└── result/blockchain/S15P21A503-702-player-card-token-uri.md  ← 이 문서
```

**이 넷이 전부다.** 배포 스크립트 · `abi/PlayerCard.json` · `packages/*` · `be` · `fe` 는
한 글자도 건드리지 않았다.

### 1-2. `PlayerCard.sol` 안에서의 위치

컨트랙트는 주석 구획으로 나뉘어 있다. 이 티켓이 **맨 끝에 구획 하나를 더했다.**

```text
  이벤트 · 커스텀 에러 · EIP-712 · 상태 · 생성자
  조회            relayer()
  발행            mintFor()                        ← -700
  전송 차단       _update · approve · …            ← -701
  메타데이터      _DESCRIPTION · tokenURI()        ← -702  ★ 이번에 추가
```

기존 구획은 **읽는 순서만 바뀌지 않게 두고 건드리지 않았다.** 예외는 사실이 바뀌어
거짓이 된 주석 셋이다(§2-1 (라)).

### 1-3. ⭐ ABI 가 한 글자도 바뀌지 않았다

**이 티켓의 성질을 가장 잘 말해 주는 사실이다.**

| 항목 | 전 | 후 |
|---|---|---|
| external 함수 | 17 | **17** |
| 이벤트 | 7 | **7** |
| 우리 커스텀 에러 | 7 | **7** |

`tokenURI(uint256)` 는 ERC-721Metadata 의 일부라 **상속만으로 이미 ABI 에 있었다.**
오버라이드해도 시그니처도 `stateMutability`(`view`)도 그대로다. 바뀐 것은 **함수의
내용물뿐**이다.

그래서 `-700`·`-701` 이 깔아 둔 표면 고정 테스트(*"함수는 계획한 17개뿐이다"* ·
*"에러 7종이 전부 ABI 에 있다"*)를 **한 줄도 수정하지 않았고, 그대로 통과한다.**
백엔드·프론트가 다시 맞춰야 할 것도 없다.

> 원래 계획은 커스텀 에러 `NonexistentToken()` 을 추가해 7 → 8 로 늘리는 것이었다.
> §2-1 (다) 의 결정으로 그것이 없어졌다.

---

## 2. 코드 — 무엇을 왜 그렇게 썼는가

### 2-1. [`contracts/contracts/PlayerCard.sol`](../../../contracts/contracts/PlayerCard.sol)

#### (가) import 둘 — [`:5-6`](../../../contracts/contracts/PlayerCard.sol#L5-L6)

```solidity
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
```

`Base64.encode(bytes)` 와 `Strings.toString(uint256)` 만 쓴다. 손으로 쓰지 않은 이유는
ADR-0015 §결정 2 가 이미 적어 두었다 — *"설계 내용이 0인 순수 유틸이다. 손으로 쓸
이유가 없다."* 버전은 `contracts/package.json` 의 `5.6.1` 고정(캐럿 없음)을 그대로 쓴다.

#### (나) `_DESCRIPTION` 상수 — [`:467`](../../../contracts/contracts/PlayerCard.sol#L467)

```solidity
string private constant _DESCRIPTION =
    unicode"KBO 예측 플랫폼에서 발행한 전송 불가 카드입니다.";
```

ADR-0015 §결정 3 이 `"<컨트랙트 상수 문구>"` 자리표시자로 남겨 둔 것을 **사용자 결정으로
확정했다**(계획서 §7 결정 1). 토큰마다 같은 값이다.

- `unicode""` 리터럴이 **필요하다.** Solidity 는 일반 `""` 안의 비 ASCII 바이트를
  컴파일 에러로 거부한다.
- **`;charset=utf-8` 을 붙이지 않은 것이 규격에 맞다** — `application/json` 에는 그
  파라미터가 정의되어 있지 않고 JSON 은 UTF-8 이 의무다. §6-1 에 근거를 적었다.

#### (다) `tokenURI` — [`:495`](../../../contracts/contracts/PlayerCard.sol#L495)

```solidity
function tokenURI(
    uint256 tokenId
) public view override returns (string memory) {
    _requireOwned(tokenId);

    return
        string.concat(
            "data:application/json;base64,",
            Base64.encode(
                bytes(
                    string.concat(
                        '{"name":"PlayerCard #',
                        Strings.toString(tokenId),
                        '","description":"',
                        _DESCRIPTION,
                        '","image":"ipfs://',
                        _cids[tokenId],
                        '"}'
                    )
                )
            )
        );
}
```

**실질 코드 20줄이다.** 판단이 들어간 곳만 넷 짚는다.

**① 필드가 셋뿐이고 `attributes` 가 없다.** ADR-0015 §결정 3 이 *"`attributes` 를 넣지
않는다. **빈 배열도 넣지 않는다**"* 로 못 박았다. 지금 카드에 붙일 속성이 없는데 빈 배열을
넣으면, 읽는 쪽이 *"속성 체계가 있는데 비어 있다"* 로 오해한다.

**② 없는 토큰은 OZ 의 `ERC721NonexistentToken` 으로 되돌린다 — 티켓 원문을 뒤집은 결정이다.**

| | 티켓 원문 · ADR §부수확정 | 실제 구현 |
|---|---|---|
| `tokenURI(없는 id)` | `revert NonexistentToken()` (커스텀) | **`_requireOwned` → OZ 의 `ERC721NonexistentToken(uint256)`** |

`locked()` 가 이미 `_requireOwned` 를 쓰고 있었다. 커스텀 에러를 새로 만들면 **같은 파일
안에서 *"없는 토큰"* 의 사유가 두 종류**가 되고, 백엔드가 선언해야 할 에러 조각도 하나
늘어난다. 사용자 결정으로 `locked()` 쪽에 맞춰 통일했다(계획서 §7 결정 2).

> 🔴 **그래서 티켓 완료 기준 4 와 ADR-0015 §부수확정이 낡았다.** 둘 다 갱신 대상이다 → §6-3

**③ 게이트웨이 주소를 넣지 않는다.** 온체인에 나가는 값은 `ipfs://<cid>` 까지다
(`pinata_integration.md:153-166`). 게이트웨이를 박으면 **그것을 바꿀 때 재배포해야 한다.**
어느 게이트웨이로 읽을지는 읽는 쪽(FE/BE)이 고를 문제다.

**④ JSON 형식 검사를 두지 않는다.** ADR-0015 §결정 3 의 판단을 그대로 따른다.
JSON 이 깨질 수 있는 자리는 `cid` 하나뿐인데 — `name` 은 상수 + 숫자, `description` 은
상수라 **사용자 입력이 들어가는 자리가 아니다** — 그 `cid` 는 사용자가 EIP-712 로 직접
서명한 값이라 릴레이어가 바꿔 넣을 수 없다. 길이·문자 검사를 두면 Pinata 가 돌려주는
CID 형식을 **영구히 고정**하게 된다(CIDv1 base32 가 59자인 것은 `dag-pb`+`sha2-256` 일
때뿐이라, 코덱이 바뀌면 정상 CID 가 거부된다).

`super.tokenURI` 와 `_baseURI()` 는 쓰지 않는다. OZ 구현은 `_baseURI() + tokenId` 라
우리와 겹치는 부분이 없고, `tokenURI` 를 통째로 대체했으므로 `_baseURI()` 는 도달 경로가
없다.

#### (라) 거짓이 된 주석 셋을 고쳤다

이 커밋이 **파일 안의 서술을 사실이 아니게 만든 곳**이다. 방치하면 다음 사람이 속는다.

| 위치 | 전 | 후 |
|---|---|---|
| 머리말 티켓 지도 | `-702 tokenURI … ← 아직 없습니다` | `← 담겨 있습니다` |
| 머리말 🔴 경고 | *"**아직 배포하면 안 됩니다.** `tokenURI` 가 … 빈 문자열을 돌려줍니다"* | *"컨트랙트 자체는 완성됐습니다. 남은 것은 배포 배선(`-703`·`-704`)입니다"* |
| `_cids` 선언 주석 | *"`-702` 의 `tokenURI` 가 읽습니다"* | *"아래 `tokenURI` 가 읽습니다"* |

### 2-2. [`contracts/test/PlayerCard.ts`](../../../contracts/test/PlayerCard.ts) — [`:1001` 이후](../../../contracts/test/PlayerCard.ts#L1001)

`§11. 동작 층 — 메타데이터` 블록을 **파일 끝에 덧붙였다. 기존 테스트는 한 줄도 고치지
않았다.**

공용 헬퍼 하나를 뒀다 — [`decodeTokenUri`](../../../contracts/test/PlayerCard.ts#L1022).
접두사 검사와 `JSON.parse` 를 **분리해 두 번** 본다. `Buffer.from(…, 'base64')` 가
**잘못된 base64 를 조용히 삼키기** 때문에, 한 번만 보면 조립이 깨진 것을 놓친다.

테스트 12개다.

| # | 테스트 | 무엇을 잡는가 |
|---|---|---|
| 1 | `data:application/json;base64,` 로 시작한다 | 접두사 (완료 기준 1) |
| 2 | 디코딩하면 파싱 가능한 JSON 이다 | 조립 중 따옴표·중괄호 누락 |
| 3 | **키가 정확히 `name`·`description`·`image` 셋뿐이다** | 완료 기준 1·2 |
| 4 | `attributes` 를 넣지 않는다 — 빈 배열도 | 완료 기준 2 |
| 5 | `name` 이 `PlayerCard #<tokenId>` 다 | `Strings.toString` 배선 |
| 6 | `description` 이 상수 그대로다 (한글 왕복) | `unicode""` 리터럴 |
| 7 | `image` 가 `ipfs://<발행에 쓴 CID>` 다 | 완료 기준 1 |
| 8 | **`image` 에 게이트웨이 주소가 없다** | 완료 기준 6 |
| 9 | 토큰마다 자기 `tokenId` 와 자기 CID 를 담는다 | `tokenId` ↔ CID 짝 어긋남 |
| 10 | 없는 토큰(`999`)은 `ERC721NonexistentToken` | §2-1 (다) ② |
| 11 | 채번 전 `tokenId` 1 도 같은 에러 | 경계 |
| 12 | `tokenURI` 와 `locked` 가 **같은 에러**로 되돌린다 | §2-1 (다) ② 를 고정 |

**3번을 왜 `deep.equal` 로 썼는가.** 완료 기준이 *"셋**만**"* 이기 때문이다.

```ts
expect(Object.keys(decodeTokenUri(await ctx.card.tokenURI(1n)))).to.deep.equal(
  ['name', 'description', 'image'],
);
```

`expect(json).to.have.property(…)` 를 세 번 쓰면 **넷째 키가 늘어난 것을 못 잡는다.**
키 목록을 통째로 비교하면 순서까지 함께 고정된다.

**9번을 왜 두 장 발행해서 보는가.** 한 장만 발행하면 `_cids[tokenId]` 대신 *"마지막에
저장된 CID"* 를 읽는 잘못된 구현도 통과해 버린다.

**12번이 하는 일.** *"이 파일에서 **없는 토큰**의 사유는 한 종류다"* 를 고정한다.
`NonexistentToken()` 이 ABI 에 **없음**까지 단언하므로, 나중에 누가 커스텀 에러를 되살리면
여기서 걸린다.

### 2-3. [`contracts/README.md`](../../../contracts/README.md)

구현 현황표의 `-702` 행을 ✅ 로 바꾸고, `### PlayerCard — 아직 배포되지 않습니다` 절에서
*"지금 있는 것은 첫 번째뿐입니다"* 와 `🔴 아직 소울바운드가 아닙니다` 블록을 지웠다.
`tokenURI` 가 하는 일과 게이트웨이 금지 원칙을 대신 적었다.

> **범위 밖 한 줄을 함께 고쳤다.** 같은 표의 `-701` 행이 **머지된 뒤에도 `⬜` 로 남아
> 있었다**(`-701` 의 MR 이 README 를 갱신하지 않았다). 바로 아랫줄을 ✅ 로 바꾸면서 한 줄만
> 틀린 표를 남기지 않기 위해 **사용자 확인을 받고**(계획서 §7 결정 3) 함께 고쳤다.

---

## 3. 검증 결과 — 실제로 돌린 것

| # | 명령 | 결과 |
|---|---|---|
| 1 | `pnpm --filter contracts compile` | ✅ `Compiled 2 Solidity files successfully (evm target: cancun)` · 경고 없음 |
| 2 | `pnpm --filter contracts test` | ✅ **314 passing, 0 failing** (신규 12개 포함) |
| 3 | `pnpm typecheck` | ✅ `contracts` · `packages/shared` · `be` · `fe` 전부 `Done` |
| 4 | `pnpm lint` | ✅ `packages/shared` · `be` · `fe` 전부 `Done` |

3·4 는 **MR 직전에 각각 한 번만** 실행했다.

> ⚠️ **`pnpm lint` 는 `contracts` 를 보지 않는다.** 루트 스크립트가
> `--filter be --filter @app/shared --filter fe` 다. **이 티켓의 변경 전부가 `contracts/`
> 안에 있으므로, 실질 검증은 1·2·3 이 한 것이다.** 4 는 회귀 확인 용도로만 의미가 있다.

### 3-1. ⭐ 테스트가 비어 있지 않은지 직접 확인했다

*"통과한다"* 는 *"잡는다"* 가 아니다. **핵심 완료 기준인 "필드가 셋뿐" 을 돌연변이로
검증했다.** `tokenURI` 의 JSON 조립에 `"attributes":[]` 를 일부러 끼워 넣고 돌렸다.

```text
1) JSON 의 키가 정확히 name·description·image 셋뿐이다:
   AssertionError: expected [ 'name', 'description', 'image', 'attributes' ]
                   to deeply equal [ 'name', 'description', 'image' ]
2) attributes 를 넣지 않는다 — 빈 배열도 넣지 않는다:
   AssertionError: expected { name: 'PlayerCard #1', …(3) } to not have property 'attributes'

312 passing, 2 failing
```

**의도한 두 개가 정확히 잡혔다.** 확인 후 원본으로 되돌리고 `314 passing` 을 재확인했다.
돌연변이 코드는 저장소에 남아 있지 않다.

### 3-2. 검증 중 마주친 것 — 내 변경과 무관한 실패

`pnpm typecheck` 첫 실행이 `be` 에서 실패했다.

```text
be typecheck: src/modules/comments/lib/profanity.ts(6,23):
  error TS2307: Cannot find module 'korcen' or its corresponding type declarations.
```

**원인은 로컬 설치가 낡은 것이었다.** `korcen` 은 방금 머지된 `-723`(이벤트 댓글 API)이
`be/package.json` 에 추가한 의존성인데 `node_modules` 에 없었다.
`pnpm install --frozen-lockfile` 로 설치한 뒤 전부 통과했다. **`pnpm-lock.yaml` 은 바뀌지
않았다**(`git status` 로 확인). 이 티켓의 변경과 무관하다.

---

## 4. 완료 기준 대조

| # | 완료 기준 | 상태 |
|---|---|---|
| 1 | `data:application/json;base64,` 로 시작하고 JSON 이 `name`·`description`·`image` 셋만 담는다 | ✅ 테스트 1·3·5·6·7 |
| 2 | `attributes` 를 넣지 않는다. 빈 배열도 넣지 않는다 | ✅ 테스트 3·4 + §3-1 돌연변이 검증 |
| 3 | Base64 와 정수→문자열은 OZ 의 `Base64`·`Strings` 를 쓴다 | ✅ §2-1 (가) |
| 4 | 없는 토큰에는 revert 한다 | ✅ **OZ 의 `ERC721NonexistentToken`** — 원문의 커스텀 `NonexistentToken()` 을 의도적으로 뒤집었고 **티켓·ADR 을 갱신했다** (§2-1 (다) ② · §6-3) |
| 5 | ~~실제 Pinata CID 로 만든 `tokenURI` 를 지갑·탐색기에서 읽을 수 있는지 확인~~ | ➡️ **`-704` 로 이관** — 배포가 있어야 가능하다 (§6-2). 티켓에서 삭제 완료 |
| 6 | 온체인 JSON 에 들어가는 값은 `ipfs://<cid>` 뿐. 게이트웨이 주소 금지 | ✅ 테스트 8 |

---

## 5. 다음 티켓이 이어받는 것

| 티켓 | 할 일 |
|---|---|
| [-703](https://ssafy.atlassian.net/browse/S15P21A503-703) | `export-abi.ts` 의 `CONTRACTS` 에 `PlayerCard` 추가 → `abi/PlayerCard.json` 커밋 · 배포 스크립트 배선. **그 뒤에야** `test/PlayerCard.ts` 의 계약층이 컴파일 산출물 대신 커밋된 ABI 를 읽게 바꿀 수 있다 |
| [-704](https://ssafy.atlassian.net/browse/S15P21A503-704) | Amoy 재배포. **§6-2 의 지갑·탐색기 확인을 여기서 실물로 해야 한다** |

---

## 6. 아직 안 끝난 것 · 남은 위험

### 6-1. 한글 `description` 과 `;charset=utf-8` — 붙이지 않은 것이 맞다

**`;charset=utf-8` 을 붙이지 않았다.** 이것이 규격에 맞는 선택이다.

| 근거 | 내용 |
|---|---|
| RFC 8259 §11 (`application/json` 등록) | *"No `charset` parameter is defined for this registration. **Adding one really has no effect on compliant recipients.**"* — 애초에 **정의되지 않은 파라미터**다 |
| RFC 8259 §8.1 | *"JSON text … **MUST** be encoded using UTF-8"* — UTF-8 이 이미 유일하게 올바른 해석이다 |
| RFC 2397 | *"기본이 `text/plain;charset=US-ASCII`"* 는 **mediatype 을 통째로 생략했을 때**의 기본값이다. 우리는 `application/json` 을 명시하므로 해당되지 않는다 |

즉 붙여 봐야 **규격을 지키는 소비자에게는 아무 효과가 없고**, 접두사가
`data:application/json;charset=utf-8;base64,` 가 되어 완료 기준 1 의 문자열만 깨진다.
온체인 NFT 들이 `data:application/json;base64,` 를 쓰는 것도 같은 이유다.

우리 쪽 인코딩이 온전한지는 테스트 6 이 왕복으로 확인한다. 실제 바이트는 이렇다.

```text
한글 UTF-8 바이트    예측 → ec9888 ecb8a1
표준 디코딩          KBO 예측 플랫폼에서 발행한 전송 불가 카드입니다.     ✅
latin1 로 잘못 읽으면  iption":"KBO ìì¸¡ íë«í¼ì                    ❌
```

**남는 위험은 규격을 지키지 않는 소비자뿐이고, 그런 소비자는 `charset` 파라미터를
붙여도 무시한다.** 따라서 이 항목은 파라미터로 방어할 수 있는 성질이 아니다.
`-704` 의 실물 확인(§6-2)에서 같이 보면 충분하다.

> 📝 **정정.** 이 문서의 초안과 계획서 §7 결정 1 은 *"charset 이 없으면 RFC 2397 상 기본이
> US-ASCII 라 한글이 깨질 수 있고 재배포 말고는 못 고친다"* 로 적었다. **틀린 서술이었다** —
> 그 기본값 조항은 mediatype 을 생략했을 때만 적용된다. 위 표가 정정한 내용이다.

### 6-2. ❌ 완료 기준 5 를 채우지 못했다 — `-704` 로 이관하기로 했다

*"실제 Pinata CID 로 만든 `tokenURI` 를 지갑이나 탐색기에서 읽을 수 있는지 확인"* 은
**컨트랙트가 체인 위에 있어야** 가능하다. 배포는 `-703`·`-704` 의 몫이라 이 티켓 안에서
완결할 수 없다.

- **이 티켓에서 한 데까지** — 테스트가 Pinata 형식의 실제 CIDv1 base32 값(`CID_A`·`CID_B`)으로
  조립된 URI 를 Node 에서 디코딩해 JSON 을 확인한다
- **못 한 것** — 지갑·탐색기 같은 **실제 소비자**가 이 `data:` URI 를 읽는지. 티켓 원문도
  *"일부 도구는 `data:` URI 를 못 읽을 수 있음"* 이라고 미리 적어 두었다

사용자 결정(계획서 §7 결정 4)으로 **이 항목을 `-702` 에서 빼고 `-704` 의 완료 기준으로
옮긴다.**

### 6-3. ✅ 이 구현으로 낡은 문서 — 사용자 승인 후 갱신을 마쳤다

§2-1 (다) ② 와 §6-2 의 결정이 이미 적혀 있는 문서와 어긋났다. **코드가 정본이고 문서가
낡은 경우**라, 사용자 승인을 받고 넷을 고쳤다.

| 대상 | 원래 | 고친 뒤 |
|---|---|---|
| Jira `-702` 완료 기준 4 | *"없는 토큰에는 `NonexistentToken()` 으로 revert 한다"* | ✅ OZ 의 `ERC721NonexistentToken(uint256)` |
| Jira `-702` 완료 기준 5 | 지갑·탐색기 확인 | ✅ 삭제하고 `-704` 로 이관 (§6-2). 이관 사유를 *"구현 중 변경"* 절에 남겼다 |
| Jira `-704` 완료 기준 | *"테스트 발행 1건이 성공하고 `tokenURI` 조회 결과를 확인한다"* | ✅ *"…`tokenURI` 를 **지갑이나 탐색기에서 읽어 카드가 정상적으로 그려지는지** 확인한다"* 로 정교화. 별도 항목을 새로 만들지 않고 기존 줄이 이관분을 흡수하게 했다 |
| [ADR-0015](../../adr/0015-player-card-contract.md) | §부수확정의 `revert NonexistentToken()` · §결정 3 의 `<컨트랙트 상수 문구>` 자리표시자 | ✅ 둘 다 갱신. **승인된 ADR 이므로 §부수확정 아래에 "승인 후 변경" 이력을 함께 남겼다** |

> ADR 은 CLAUDE.md §6 이 *"되돌리기 어려운 결정"* 으로 분류한 문서다. 내 판단으로 고치지
> 않고 승인을 받은 뒤 고쳤고, **무엇이 왜 바뀌었는지를 문서 안에 남겨** 나중에 읽는
> 사람이 원래 결정과 변경 사유를 함께 볼 수 있게 했다.

### 6-4. 범위 밖이라 보고만 하는 것

- **`contracts/` 는 `pnpm lint` 대상이 아니다.** 루트 `lint` 스크립트가 `be`·`@app/shared`·`fe`
  만 돈다. Solidity 린터(solhint 등)가 없다. 도입 여부는 별도 논의 사항이다
- **로컬 Node 가 `v24.18.0` 이다.** `.nvmrc`·`engines` 는 `>=22 <23` 이고, 모든 워크스페이스
  설치·실행에 `Unsupported engine` 경고가 뜬다. **컴파일·테스트·타입체크는 전부 통과했지만**
  CI 와 다른 런타임에서 검증한 것이다
- **`-701` 이 `contracts/README.md` 를 갱신하지 않았다.** 이번에 함께 고쳤다(§2-3).
  같은 누락이 반복되지 않게 하려면 MR 체크리스트에 *"구현 현황표 갱신"* 을 넣는 것이
  방법이지만, 그건 이 티켓의 범위가 아니다
