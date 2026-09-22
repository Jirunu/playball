// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";

import {IERC5192} from "./IERC5192.sol";

/// @title PlayerCard
/// @notice 사용자 얼굴에서 만든 이미지를 담는 카드 NFT. 사용자가 EIP-712 로 서명하고
///         릴레이어가 대신 제출해 발행합니다. **한번 받으면 넘길 수 없습니다.**
///
/// @dev 설계 근거는 **ADR-0015**(`docs/adr/0015-player-card-contract.md`, 승인)와
///      저장 방식을 정한 **ADR-0014**(`docs/adr/0014-nft-image-pin-on-mint.md`)입니다.
///      구현은 세 티켓이 나눠 갖습니다.
///
///          S15P21A503-700  발행 · 서명 검증 · CID 가드      ← 담겨 있습니다
///          S15P21A503-701  전송 차단 (ERC-5192)            ← 담겨 있습니다
///          S15P21A503-702  tokenURI (Base64 JSON 조립)      ← 담겨 있습니다
///
///      **컨트랙트 자체는 완성됐습니다.** 남은 것은 배포 배선입니다 —
///      `abi/PlayerCard.json` 과 배포 스크립트가 `-703`, Amoy 재배포가 `-704` 입니다.
///
///      ---
///      **이 컨트랙트가 하는 일은 둘뿐입니다 — 서명이 유효한 발행, 그리고 그 뒤의 잠금.**
///
///      관리자가 없습니다. 생성자 인자는 릴레이어 주소 하나이고, 권한을 바꾸는 함수도
///      토큰을 태우는 함수도 없습니다(ADR-0015 결정 6 · 부수확정). 그래서 **관리 권한이
///      유출될 표면 자체가 없습니다.**
///
///      발행 비용도 여기에 없습니다. 마일리지 차감은 릴레이어가 `mintFor` 를 보내기
///      **전에** 백엔드가 DB 에서 끝냅니다(ADR-0015 결정 7). 온체인 포인트 차감은
///      구조적으로 불가능합니다 — `PointToken` 잔액을 움직일 수 있는 주소는 `market()`
///      하나이고 `setMarket` 은 1회성이라, `PlayerCard` 를 그 자리에 넣을 수 없습니다.
///
///      ---
///      **저장하는 것 (ADR-0014)**
///
///      Pinata 에 핀된 **이미지 CID 하나**입니다. 메타데이터 JSON 을 IPFS 에 올리지 않고
///      `tokenURI()` 가 저장된 CID 로 조립합니다(아래 §메타데이터). 그래서 `ERC721URIStorage` 를
///      쓰지 않습니다 — 그쪽은 토큰마다 URI 문자열 전체를 저장해 "CID 만 저장한다" 와
///      정면으로 어긋납니다.
///
///      ---
///      **OpenZeppelin 을 씁니다. 저장소에서 처음입니다.**
///
///      `PointToken`·`PredictionMarket` 은 ERC20·EIP-712·ECDSA 를 손으로 썼고 그 코드는
///      `s` 가변성까지 제대로 막고 있습니다 — **허술해서 바꾸는 것이 아닙니다.**
///      바꾸는 이유는 누적 면적입니다(ADR-0015 §근거 2). ERC-721 + ERC-165 + Base64 +
///      `uint256 → string` 은 EIP-712 복원 하나보다 검토할 표면이 훨씬 넓고, 소울바운드의
///      진짜 위험은 전송을 구현하는 것이 아니라 **막아야 할 경로 하나를 빠뜨리는 것**입니다.
///      OZ 는 소유권 변경을 `_update` 하나로 모아 그 오류 종류를 구조적으로 없앱니다.
///
///      ⚠️ **버전을 정확히 고정했습니다** (`contracts/package.json` 의 `5.6.1`, 캐럿 없음).
///         v4 의 `_beforeTokenTransfer` 가 v5 에서 `_update` 로 대체된 전례가 있습니다.
///         **올릴 때는 아래 §전송 차단의 오버라이드 다섯이 여전히 유효한지 다시 봐야
///         합니다** — 상속 훅이 바뀌면 오버라이드가 조용히 무력화됩니다.
///
///      ✅ **S15P21A503-713 이 기존 두 컨트랙트도 OZ 로 옮겼습니다.** `PointToken` 은
///      `ERC20` 을, `PredictionMarket` 은 `EIP712`·`ECDSA` 를 씁니다 — 저장소에 구현 방식이
///      하나만 남았습니다.
contract PlayerCard is ERC721, EIP712, IERC5192 {
    // ─────────────────────────────────────────────────────────────
    // 이벤트
    //
    // 발행 한 번에 둘이 나갑니다 — 상속받은 ERC-721 의 `Transfer(0x0 → owner, tokenId)`
    // 와 아래 `CardMinted` 입니다.
    //
    // 🔴 **`CardMinted` 를 따로 두는 이유는 `Transfer` 가 ERC-20 과 겹치기 때문입니다.**
    //    두 표준의 시그니처가 똑같이 `Transfer(address,address,uint256)` 이라 **`topic0`
    //    가 같습니다.** 다른 것은 세 번째 인자가 `indexed` 인지뿐인데 그것은 topic0 에
    //    반영되지 않습니다. 백엔드 인덱서는 지금 ERC-20 프래그먼트 하나로 파싱하고
    //    이름만 보고 핸들러를 고르므로, 이 컨트랙트의 `Transfer` 를 포인트 충전으로
    //    잘못 읽습니다.
    //
    //    `CardMinted` 는 그 충돌을 **없애지 못합니다.** 없애는 변경은 BE 파트 몫입니다
    //    (ADR-0015 §결과의 🔴). 이 이벤트가 하는 일은 *"그다음 무엇을 읽을지"* 를
    //    안전한 쪽으로 옮겨 놓는 것입니다 — 겹치지 않는 이름이라 인덱서가 기존
    //    `handleTransfer` 를 고치지 않고 새 핸들러를 붙일 수 있습니다.
    //
    //    `cid` 를 함께 싣는 이유는 대사(對査)입니다. 핸들러는 외부 네트워크 호출이
    //    금지돼 `tokenURI()` 를 `eth_call` 할 수 없으므로, 로그에 없으면 체인 값과
    //    DB `imageCid` 를 맞춰 볼 방법이 없습니다. 대가는 발행당 약 2,500 가스입니다.
    // ─────────────────────────────────────────────────────────────

    /// @notice 카드가 발행됐습니다.
    /// @dev `cid` 는 indexed 가 아닙니다 — 동적 타입을 indexed 로 두면 원문이 아니라
    ///      해시가 실려 대사에 쓸 수 없습니다.
    event CardMinted(
        uint256 indexed tokenId,
        address indexed owner,
        string cid
    );

    // ─────────────────────────────────────────────────────────────
    // 커스텀 에러
    //
    // 문자열 `require` 를 쓰지 않습니다 — `PointToken`·`PredictionMarket` 관례이고
    // ADR-0015 §부수확정이 다시 못 박았습니다.
    //
    // ⚠️ 백엔드 주의: ethers 는 ABI 를 모르는 커스텀 에러에 `error.reason` 을 채우지
    //    않습니다. 사유를 구분하려면 백엔드도 조각을 선언해야 합니다.
    // ─────────────────────────────────────────────────────────────

    /// @dev `mintFor` 는 릴레이어만 부릅니다 (ADR-0015 결정 6).
    error NotRelayer();

    /// @dev 복원한 서명자가 `owner` 와 다르거나, 서명 자체가 복원되지 않습니다.
    ///      길이 · `v` 범위 · `s` 가변성 거부까지 전부 이 하나로 모읍니다 —
    ///      호출자가 구분해서 할 수 있는 일이 없습니다.
    error InvalidSignature();

    /// @dev `deadline` 을 지난 서명입니다.
    error SignatureExpired();

    /// @dev 이미 쓴 논스입니다.
    error NonceAlreadyUsed();

    /// @dev 같은 CID 로 이미 발행했습니다 (ADR-0015 결정 5).
    ///      **사용자당 1회 제한이 아닙니다** — 그쪽 정본은 DB 의 부분 유니크
    ///      인덱스입니다(ADR-0014). 이것이 막는 것은 재시도 사고로 같은 이미지가
    ///      두 번 박히는 것입니다.
    error CardAlreadyMinted();

    /// @dev 생성자에 0 주소를 넘겼습니다.
    error ZeroAddress();

    /// @dev 카드를 넘기거나 넘길 권한을 주려 했습니다 (ADR-0015 결정 1).
    ///      **전송 3경로와 승인 2경로가 전부 이 하나로 나옵니다** — 호출자 입장에서
    ///      사유가 같기 때문입니다. 어느 경로로 왔는지는 트랜잭션이 이미 말해 줍니다.
    error Soulbound();

    // ─────────────────────────────────────────────────────────────
    // EIP-712
    //
    // **도메인이 `PredictionMarket` 과 다릅니다.** `name = 'PlayerCard'`, `version = '1'`,
    // `verifyingContract` 는 이 컨트랙트 주소입니다. 도메인이 다르면 서명이 서로
    // 호환되지 않습니다 — 마켓용 서명을 여기에 넣어도 복원 주소가 달라져 거부됩니다.
    //
    // 🔴 **원천은 `packages/shared/src/eip712.ts` 입니다.** 아래 typehash 문자열과 위
    //    생성자의 두 문자열은 그곳의 `MINT_CARD_EIP712_TYPES` ·
    //    `PLAYER_CARD_EIP712_DOMAIN_NAME` · `..._VERSION` 과 **한 글자도 달라선
    //    안 됩니다.** 어긋나면 서명은 정상적으로 만들어지고 이 컨트랙트만 거부합니다.
    //
    //    셋을 잇는 장치가 있습니다.
    //
    //      packages/shared/src/eip712.ts                      ← 사람이 고치는 곳은 여기 하나
    //           ↕  eip712.spec.ts 가 "같은가" 를 단언
    //      packages/test-vectors/eip712/player-card-signing.json  ← 거울
    //           ↓  contracts/test/PlayerCard.ts 가 이 값으로 서명
    //      이 파일의 typehash 가 검증한다
    // ─────────────────────────────────────────────────────────────

    /// @dev `packages/shared` 의 `MINT_CARD_EIP712_TYPES` 와 같아야 합니다.
    ///      **`mintFor` 의 인자에서 `signature` 만 뺀 전부입니다** —
    ///      `PredictionMarket` 의 세 typehash 와 같은 규칙입니다. 하나라도 빼면
    ///      릴레이어가 그 값을 바꿔 제출할 수 있습니다(`cid` 를 빼면 사용자가 서명하지
    ///      않은 이미지가 영구히 박힙니다).
    ///
    ///      `owner` 라는 이름은 `mintFor(address owner, …)` 의 파라미터 이름입니다.
    ///      서명 대상은 그 함수의 인자이고, 이름이 달라지면 타입 문자열이 달라져
    ///      서명이 전부 거부됩니다.
    ///
    ///      `nonce` 가 uint256, `deadline` 이 uint64 인 것은 기존 세 구조체와 폭을 맞춘
    ///      것입니다 — 다르면 공용 패키지에 예외가 하나 생깁니다.
    bytes32 private constant _MINT_CARD_TYPEHASH =
        keccak256(
            "MintCard(address owner,string cid,uint256 nonce,uint64 deadline)"
        );

    // ─────────────────────────────────────────────────────────────
    // 상태
    // ─────────────────────────────────────────────────────────────

    /// @dev 사용자 서명을 대신 제출하는 계정. 배포 후 바뀌지 않습니다.
    ///      전용 키를 따로 두지 않고 기존 릴레이어를 재사용합니다 — 논스 충돌은
    ///      새 키가 아니라 `rpc-relayer-tx.adapter.ts` 의 인프로세스 직렬화 큐가
    ///      막습니다(ADR-0015 §근거 4).
    ///
    ///      ⚠️ 이 결정은 **가역적입니다.** 규모가 커지면 배포 시 넘기는 주소만 바꾸면
    ///         되고 이 파일은 바뀌지 않습니다.
    address private immutable _relayer;

    /// @dev 다음에 발행할 `tokenId`. **1 부터 시작합니다** — 0 을 쓰지 않아야
    ///      "존재하지 않는 토큰" 과 구분이 쉽습니다 (ADR-0015 §부수확정).
    uint256 private _nextTokenId = 1;

    /// @dev 계정별로 쓴 논스입니다. **비트맵이 아닙니다** — 발급되는 논스가 난수
    ///      uint64 라(`packages/shared/src/nonce.ts`) 서로 다른 워드에 흩어져 비트맵의
    ///      묶음 효과가 나오지 않고, 카드 발행은 사용자당 1회라 논스 개수 자체가 극히
    ///      적습니다.
    ///
    ///      계정별인 이유: 서명이 이미 `owner` 에 묶여 있어 의미가 맞고, 전역으로 두면
    ///      A 가 쓴 난수를 B 가 뽑았을 때 B 가 막힙니다.
    mapping(address => mapping(uint256 => bool)) private _usedNonces;

    /// @dev 이미 발행한 이미지 CID 의 `keccak256(bytes(cid))` 입니다.
    ///      **주소 기준이 아닙니다** — 주소 기준으로 하면 "사용자당 1회" 의 정본이
    ///      DB 와 컨트랙트 둘이 되어, 정책 변경이 재배포 사안이 됩니다(ADR-0015 §근거 3).
    mapping(bytes32 => bool) private _mintedCids;

    /// @dev 토큰별 이미지 CID. 아래 `tokenURI` 가 읽습니다.
    ///      `ipfs://` 접두사를 붙이지 않은 **CID 원문**을 담습니다 — 접두사 조립은
    ///      `tokenURI` 의 몫이고, 온체인에 게이트웨이 주소를 넣지 않습니다.
    mapping(uint256 => string) private _cids;

    /// @param relayer_ 사용자 서명을 대신 제출할 계정.
    /// @dev **인자가 하나뿐인 것이 설계입니다.** 관리자를 두지 않습니다(ADR-0015 결정 6).
    constructor(
        address relayer_
    ) ERC721("PlayerCard", "CARD") EIP712("PlayerCard", "1") {
        if (relayer_ == address(0)) revert ZeroAddress();

        _relayer = relayer_;
    }

    // ─────────────────────────────────────────────────────────────
    // 조회
    // ─────────────────────────────────────────────────────────────

    /// @notice 발행 트랜잭션을 보낼 수 있는 유일한 주소입니다.
    function relayer() external view returns (address) {
        return _relayer;
    }

    // ─────────────────────────────────────────────────────────────
    // 발행
    // ─────────────────────────────────────────────────────────────

    /// @notice 사용자 서명을 확인하고 카드를 발행합니다. **릴레이어만 부를 수 있습니다.**
    ///
    /// @dev 거부 경로가 다섯입니다. 순서는 `PredictionMarket.claimFor` 와 같게 맞췄습니다
    ///      — 서명 → 만료 → 논스, 그 뒤에 이 컨트랙트에만 있는 CID 가드가 붙습니다.
    ///
    ///        ① 호출자   → NotRelayer
    ///        ② 서명     → InvalidSignature
    ///        ③ 만료     → SignatureExpired
    ///        ④ 논스     → NonceAlreadyUsed
    ///        ⑤ CID     → CardAlreadyMinted
    ///
    ///      **`_safeMint` 가 아니라 `_mint` 입니다.** 수신자는 EIP-712 서명에서 복원한
    ///      주소라 반드시 EOA 이고(컨트랙트는 EOA 서명을 만들 수 없습니다), `-701` 이
    ///      전송을 막으면 `onERC721Received` 수신자 검사가 지켜 줄 것이 남지 않습니다.
    ///
    ///      **CID 의 형식을 검사하지 않습니다.** 사용자가 그 값에 직접 서명하므로
    ///      릴레이어가 바꿔 넣을 수 없고, 길이·문자 검사를 두면 Pinata 가 돌려주는 CID
    ///      형식을 영구히 고정하게 됩니다 — CIDv1 base32 가 59자인 것은
    ///      `dag-pb`+`sha2-256` 조합일 때뿐이라, 코덱이 바뀌면 정상 CID 가 거부됩니다.
    ///
    /// @param owner 카드를 받을 주소. **서명자와 같아야 합니다.**
    ///              릴레이어가 고를 여지가 없습니다 — 서명에서 복원한 값과 대조합니다.
    /// @param cid Pinata 에 핀된 이미지의 CID. `ipfs://` 접두사 없이 넘깁니다.
    /// @param nonce `packages/shared` 의 `issueNonce()` 가 발급한 값.
    /// @param deadline 유닉스 초. **이 시각 그 초까지 유효합니다.**
    /// @param signature EIP-712 `MintCard` 서명 65바이트.
    /// @return tokenId 발행된 토큰 번호. 1 부터 순차입니다.
    function mintFor(
        address owner,
        string calldata cid,
        uint256 nonce,
        uint64 deadline,
        bytes calldata signature
    ) external returns (uint256 tokenId) {
        // ── ① 호출자 ──
        if (msg.sender != _relayer) revert NotRelayer();

        // ── ② 서명 ──
        // `tryRecover` 를 쓰고 우리 에러로 되돌립니다. `ECDSA.recover` 는 OZ 자신의 에러
        // 셋(ECDSAInvalidSignature · ...Length · ...S)으로 revert 하는데, 그러면 백엔드가
        // 구분해야 할 에러가 늘어납니다. 호출자가 그 셋을 나눠서 할 수 있는 일이 없으므로
        // `InvalidSignature` 하나로 모읍니다 — `PredictionMarket` 이 복원 실패를
        // `address(0)` 으로 통일하고 호출자가 대조하게 한 것과 같은 규약입니다.
        //
        // **`s` 가변성과 `v` 범위 거부는 OZ 가 맡습니다.** 직접 쓰지 않는 이유가 이것입니다.
        (address recovered, ECDSA.RecoverError err, ) = ECDSA
            .tryRecoverCalldata(
                _hashTypedDataV4(
                    keccak256(
                        abi.encode(
                            _MINT_CARD_TYPEHASH,
                            owner,
                            // 동적 문자열은 해시로 인코딩합니다 — EIP-712 규격입니다.
                            keccak256(bytes(cid)),
                            nonce,
                            deadline
                        )
                    )
                ),
                signature
            );

        // `err` 를 먼저 봅니다. OZ 가 "오류 없이 address(0) 을 돌려주지 않는다" 를
        // 보장하므로, 이 검사를 통과하면 `recovered` 는 0 이 아닙니다.
        // 따라서 `owner` 가 0 주소인 호출도 여기서 걸립니다.
        if (err != ECDSA.RecoverError.NoError || recovered != owner) {
            revert InvalidSignature();
        }

        // ── ③ 만료 ── 경계는 `claimFor` 와 같습니다 (`deadline` 그 초까지 유효).
        if (block.timestamp > deadline) revert SignatureExpired();

        // ── ④ 논스 ──
        if (_usedNonces[owner][nonce]) revert NonceAlreadyUsed();
        _usedNonces[owner][nonce] = true;

        // ── ⑤ CID ──
        bytes32 cidKey = keccak256(bytes(cid));
        if (_mintedCids[cidKey]) revert CardAlreadyMinted();
        _mintedCids[cidKey] = true;

        // ── 발행 ──
        tokenId = _nextTokenId++;
        _cids[tokenId] = cid;

        // Transfer(0x0 → owner, tokenId) 가 여기서 나갑니다 (ERC-721 필수).
        _mint(owner, tokenId);

        // 발행된 순간 이미 잠겨 있습니다. EIP-5192 는 그 경우 발행 시점에 방출하라고
        // 적었습니다 — 상태가 바뀌는 순간이 따로 없기 때문입니다.
        emit Locked(tokenId);

        emit CardMinted(tokenId, owner, cid);
    }

    // ─────────────────────────────────────────────────────────────
    // 전송 차단 (ERC-5192) — S15P21A503-701
    //
    // ADR-0015 결정 1 입니다. 카드는 **사용자 간에 이전되지 않습니다.**
    //
    // 🔴 **막아야 할 경로가 다섯인데 `_update` 가 닫는 것은 셋입니다.**
    //
    //        _update 를 지난다          transferFrom
    //                                   safeTransferFrom(address,address,uint256)
    //                                   safeTransferFrom(address,address,uint256,bytes)
    //
    //        _update 를 지나지 않는다   approve              ← 따로 되돌립니다
    //                                   setApprovalForAll    ← 따로 되돌립니다
    //
    //    `approve` 계열은 소유권을 옮기지 않으므로 `_update` 를 부르지 않습니다.
    //    빼먹으면 **승인은 성공하고 전송만 실패하는 어중간한 상태**가 됩니다 —
    //    지갑·마켓플레이스 UI 는 승인 성공을 보고 "전송 가능" 으로 표시합니다.
    //
    //    ADR-0015 §근거 2 가 OZ 를 들인 이유로 든 것이 이것입니다. 소울바운드의 위험은
    //    전송을 구현하는 것이 아니라 **경로 하나를 빠뜨리는 것**이고, `_update` 는 그
    //    오류 종류를 줄여 주지만 없애지는 못합니다.
    // ─────────────────────────────────────────────────────────────

    /// @inheritdoc IERC5192
    /// @dev **항상 `true` 입니다.** 잠금이 풀리는 상태 전이가 없어 `Unlocked` 도 방출되지
    ///      않습니다.
    ///
    ///      **없는 토큰에는 되돌립니다.** EIP-5192 원문이 `locked()` 에 대해서만 명시적으로
    ///      요구한 것입니다 — *"SBTs assigned to zero address are considered invalid, and
    ///      queries about them do throw."* 아래 `getApproved` 가 반대로 가는 것과 의도적으로
    ///      다릅니다(그쪽 주석을 보세요).
    function locked(uint256 tokenId) external view override returns (bool) {
        _requireOwned(tokenId);

        return true;
    }

    /// @notice ERC-165. ERC-5192 를 신고하는 것이 이 오버라이드의 전부입니다.
    /// @dev ERC-165 · ERC-721 · ERC-721Metadata 셋은 `super` 가 이미 켜 줍니다.
    ///
    ///      **`0xb45a3c0e` 를 리터럴로 적지 않습니다.** `type(IERC5192).interfaceId` 는
    ///      컴파일러가 실제 인터페이스 선언에서 계산하므로, 시그니처를 고치면 ID 도 같이
    ///      따라옵니다. 상수로 두면 ABI 만 바뀌고 신고하는 ID 는 옛 값으로 남습니다.
    function supportsInterface(
        bytes4 interfaceId
    ) public view override returns (bool) {
        return
            interfaceId == type(IERC5192).interfaceId ||
            super.supportsInterface(interfaceId);
    }

    /// @dev 소유권이 움직이는 **모든** 경로가 지나는 한 지점입니다. 발행만 통과시킵니다.
    ///
    ///      ⚠️ **검사를 `super._update` 앞에 둔 것이 의도입니다.** 흔한 방식은 `super` 를
    ///         먼저 부르고 반환값(이전 소유자)으로 판정하는 것이고, 그쪽이 SLOAD 한 번만큼
    ///         쌉니다. 쓰지 않은 이유는 **에러가 달라지기 때문**입니다.
    ///
    ///         `super._update` 는 상태를 고치기 전에 `_checkAuthorized` 를 돌려, 승인이
    ///         없으면 OZ 의 `ERC721InsufficientApproval` 로 되돌립니다. 그런데 이 컨트랙트는
    ///         **승인 자체를 막으므로 소유자 본인 외에는 전부 "승인 없음"** 입니다.
    ///         그대로 두면 제3자의 `transferFrom` 은 `Soulbound()` 가 아니라 OZ 의 에러로
    ///         실패합니다 — 호출자가 보기에 *"승인만 받으면 되겠구나"* 로 읽히는 에러입니다.
    ///
    ///      `_ownerOf(tokenId) != address(0)` 은 *"토큰이 이미 존재한다"* 입니다. 발행은
    ///      없는 토큰을 만드는 일이므로 이 조건이 곧 "발행이 아니다" 입니다. 소각(`to == 0`)도
    ///      함께 막히는데, 태우는 함수가 없어 도달 경로가 없고 의미도 맞습니다.
    function _update(
        address to,
        uint256 tokenId,
        address auth
    ) internal override returns (address) {
        if (_ownerOf(tokenId) != address(0)) revert Soulbound();

        return super._update(to, tokenId, auth);
    }

    /// @dev `_update` 를 지나지 않으므로 따로 되돌립니다.
    function approve(address, uint256) public pure override {
        revert Soulbound();
    }

    /// @dev `_update` 를 지나지 않으므로 따로 되돌립니다.
    function setApprovalForAll(address, bool) public pure override {
        revert Soulbound();
    }

    /// @dev **항상 `address(0)` 입니다.** 승인이 구조적으로 불가능하므로 "승인 없음" 은
    ///      어떤 `tokenId` 에도 참입니다.
    ///
    ///      ⚠️ **없는 토큰에도 되돌리지 않습니다.** OZ 기본 구현은 `_requireOwned` 로
    ///         `ERC721NonexistentToken` 을 던지고, ERC-721 원문도 *"유효하지 않은 NFT 면
    ///         throw"* 라고 적었습니다. **여기서 그 조항을 이탈합니다.**
    ///
    ///         이탈하는 쪽을 고른 이유는 승인 계열 넷의 표면을 같게 두기 위해서입니다 —
    ///         `_requireOwned` 를 남기면 넷 중 이것 하나만 다른 종류의 에러를 내게 됩니다.
    ///         잃는 정보는 "그 토큰이 존재하는가" 인데 `ownerOf` 가 그대로 답해 줍니다.
    ///         EIP-5192 자체가 ERC-721 의 전송 가정에서 이탈하는 표준이라는 점도 같이
    ///         봤습니다 (ADR-0015 §결과).
    function getApproved(uint256) public pure override returns (address) {
        return address(0);
    }

    /// @dev **항상 `false` 입니다.** `setApprovalForAll` 이 되돌리므로 `true` 가 될 수 있는
    ///      경로가 없습니다. 저장된 값을 읽지 않고 상수를 돌려주는 것이 그 사실을 드러냅니다.
    function isApprovedForAll(
        address,
        address
    ) public pure override returns (bool) {
        return false;
    }

    // ─────────────────────────────────────────────────────────────
    // 메타데이터 (tokenURI) — S15P21A503-702
    //
    // ADR-0014 가 *"민팅한 이미지만 IPFS 에 핀하고 컨트랙트는 이미지 CID 만 저장한다"* 로
    // 정했습니다. **그 결정의 대가가 이 함수입니다** — 메타데이터 JSON 이 IPFS 에 없으므로
    // 조립 책임이 컨트랙트로 넘어옵니다.
    //
    //     _cids[tokenId]  ──▶  {"name":…,"description":…,"image":"ipfs://…"}
    //                     ──▶  base64
    //                     ──▶  data:application/json;base64,<...>
    //
    // `view` 라 가스가 들지 않습니다. 지갑·마켓플레이스가 `eth_call` 로 읽습니다.
    //
    // 🔴 **온체인에 게이트웨이 주소를 넣지 않습니다.** `ipfs://<cid>` 까지만 씁니다
    //    (`pinata_integration.md:153-166`). 어느 게이트웨이로 읽을지는 **읽는 쪽(FE/BE)이
    //    고를 문제**이고, 여기에 박으면 게이트웨이를 바꿀 때 재배포해야 합니다.
    // ─────────────────────────────────────────────────────────────

    /// @dev `tokenURI` JSON 의 `description`. **토큰마다 같습니다** (ADR-0015 결정 3).
    ///      한글이라 `unicode""` 리터럴입니다 — Solidity 는 일반 `""` 안의 비 ASCII
    ///      바이트를 컴파일 에러로 거부합니다.
    ///
    ///      **아래 접두사에 `;charset=utf-8` 을 붙이지 않은 것이 맞습니다.**
    ///      `application/json` 에는 **`charset` 파라미터가 정의되어 있지 않습니다** —
    ///      RFC 8259 §11 이 *"No 'charset' parameter is defined for this registration.
    ///      Adding one really has no effect on compliant recipients."* 라고 적었고,
    ///      같은 문서 §8.1 이 JSON 을 **UTF-8 로 인코딩할 것을 의무화**합니다.
    ///      즉 UTF-8 이 이미 유일하게 올바른 해석이고, 파라미터를 더해도 바뀌는 것이
    ///      없습니다.
    ///
    ///      ⚠️ RFC 2397 의 *"기본이 `text/plain;charset=US-ASCII`"* 조항은
    ///         **mediatype 을 통째로 생략했을 때**의 기본값입니다. 우리는
    ///         `application/json` 을 명시하므로 해당되지 않습니다.
    string private constant _DESCRIPTION =
        unicode"KBO 예측 플랫폼에서 발행한 전송 불가 카드입니다.";

    /// @notice 카드의 메타데이터를 `data:application/json;base64,…` 로 조립해 돌려줍니다.
    ///
    /// @dev **JSON 필드는 셋뿐입니다** — `name` · `description` · `image`.
    ///      `attributes` 를 넣지 않습니다. **빈 배열도 넣지 않습니다** (ADR-0015 결정 3).
    ///
    ///      **없는 토큰에는 `_requireOwned` 가 OZ 의 `ERC721NonexistentToken(uint256)` 으로
    ///      되돌립니다.** 위 `locked()` 와 **같은 에러**입니다 — 같은 파일 안에서 *"없는
    ///      토큰"* 의 사유가 한 종류로 남습니다. 백엔드가 선언할 에러 조각도 늘지 않습니다.
    ///
    ///      ⚠️ ADR-0015 §부수확정과 티켓 원문은 여기에 **`NonexistentToken()` 커스텀 에러**를
    ///         적었습니다. 구현 중 `locked()` 와의 통일을 택해 뒤집은 결정입니다
    ///         (계획서 `docs/plan/blockchain/S15P21A503-702-player-card-token-uri.md` §7 결정 2).
    ///
    ///      **JSON 이 깨질 수 있는 지점에 형식 검사를 두지 않습니다.** `name` 은 상수 +
    ///      숫자, `description` 은 상수라 **사용자 입력이 JSON 에 들어가는 자리는 `cid`
    ///      하나뿐**이고, 그 `cid` 는 사용자가 EIP-712 로 직접 서명한 값이라 릴레이어가
    ///      바꿔 넣을 수 없습니다. 길이·문자 검사를 두면 Pinata 가 돌려주는 CID 형식을
    ///      영구히 고정하게 됩니다 (`mintFor` 의 같은 주석을 보세요).
    ///
    ///      `super.tokenURI` 를 부르지 않습니다 — OZ 구현은 `_baseURI() + tokenId` 이고
    ///      우리와 겹치는 부분이 없습니다. 같은 이유로 `_baseURI()` 도 오버라이드하지
    ///      않습니다. 도달 경로가 없습니다.
    ///
    /// @param tokenId 조회할 토큰 번호.
    /// @return 디코딩하면 `{"name":…,"description":…,"image":"ipfs://<cid>"}` 인 data URI.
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
}
