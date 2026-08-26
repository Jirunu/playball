// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title Ping
/// @notice 툴체인이 실제로 도는지 확인하기 위한 최소 컨트랙트입니다.
/// @dev 비즈니스 로직이 아닙니다. 실제 기능 컨트랙트 작업이 시작되면
///      이 파일과 `test/Ping.ts` 는 삭제해도 됩니다.
contract Ping {
    /// @notice ping() 이 호출된 횟수
    uint256 public count;

    /// @notice ping() 호출 시 발생
    event Pinged(address indexed from, uint256 count);

    /// @notice 호출 횟수를 1 올리고 이벤트를 발생시킵니다.
    /// @return 증가된 이후의 호출 횟수
    function ping() external returns (uint256) {
        count += 1;
        emit Pinged(msg.sender, count);
        return count;
    }
}
