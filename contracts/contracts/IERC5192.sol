// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title IERC5192 — Minimal Soulbound Token
/// @notice [EIP-5192](https://eips.ethereum.org/EIPS/eip-5192) 원문을 그대로 옮긴
///         인터페이스입니다. `PlayerCard` 가 구현합니다.
///
/// @dev **OpenZeppelin 5.6.1 에 이 인터페이스가 없어서 직접 둡니다** (ADR-0015 결정 2).
///      OZ 에서 가져오는 것은 `ERC721` · `EIP712` · `ECDSA` 이고, 소울바운드 쪽은
///      표준만 있고 구현체가 없습니다.
///
///      ---
///      **별도 파일인 이유는 `type(IERC5192).interfaceId` 하나입니다.**
///
///      인터페이스로 선언해 두면 컴파일러가 인터페이스 ID 를 계산해 줍니다. 그래야
///      `PlayerCard.supportsInterface` 가 `0xb45a3c0e` 를 **리터럴로 적지 않습니다.**
///      상수를 손으로 적으면 함수 시그니처를 고쳤을 때 상수만 옛 값으로 남아, ABI 와
///      신고하는 ID 가 어긋난 채로 컴파일이 통과합니다.
///
///      ID 는 함수 셀렉터들의 XOR 인데 여기는 함수가 하나뿐이라 `locked(uint256)` 의
///      셀렉터가 곧 인터페이스 ID 입니다. 이벤트는 ID 계산에 들어가지 않습니다.
///
///      ---
///      ⚠️ **`Unlocked` 는 이 프로젝트에서 영원히 방출되지 않습니다.** `PlayerCard` 의
///         `locked()` 가 항상 `true` 라 잠금이 풀리는 상태 전이 자체가 없습니다.
///
///         그럼에도 EIP 원문에서 빼지 않았습니다. 표준 인터페이스를 부분만 옮겨 적으면
///         나중에 읽는 사람이 *"원문에 있는 걸 왜 뺐지"* 를 매번 되짚어야 합니다.
///         대가는 ABI 에 쓰이지 않는 이벤트 한 줄인데, 이 컨트랙트에는 이미 같은 사례가
///         있습니다 — OZ 의 `EIP712DomainChanged` 도 도메인이 `immutable` 이라 방출될 일이
///         없습니다.
///
///      `contracts/contracts/` 는 평평한 구조라(`contracts/README.md` §디렉터리)
///      `interfaces/` 를 새로 파지 않았습니다.
interface IERC5192 {
    /// @notice 잠금 상태가 잠김으로 바뀌었습니다.
    /// @dev 발행 시점에 이미 잠겨 있다면 그때 방출합니다 — `PlayerCard` 가 그 경우입니다.
    /// @param tokenId 토큰 식별자.
    event Locked(uint256 tokenId);

    /// @notice 잠금 상태가 풀림으로 바뀌었습니다.
    /// @dev **`PlayerCard` 는 방출하지 않습니다.** 위 ⚠️ 를 보세요.
    /// @param tokenId 토큰 식별자.
    event Unlocked(uint256 tokenId);

    /// @notice 소울바운드 토큰의 잠금 상태를 돌려줍니다.
    /// @dev EIP 원문: *"SBTs assigned to zero address are considered invalid, and
    ///      queries about them do throw."* — **없는 토큰에는 되돌려야 합니다.**
    /// @param tokenId 토큰 식별자.
    function locked(uint256 tokenId) external view returns (bool);
}
