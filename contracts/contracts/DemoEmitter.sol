// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title DemoEmitter
/// @notice 백엔드 인덱서를 실제 체인 위에서 검증하기 위한 **더미 컨트랙트**입니다.
/// @dev 비즈니스 로직이 아닙니다. 상태를 저장하지 않고 로그만 남깁니다.
///      실제 슬라이스(참여·정산 등) 컨트랙트 작업이 시작되면
///      이 파일과 `test/DemoEmitter.ts`, `scripts/deploy-demo.ts` 는 삭제 대상입니다.
contract DemoEmitter {
    /// @notice commit() 호출 시 발생하는 유일한 이벤트
    /// @dev itemId 만 indexed 입니다. 인덱서가 특정 아이템의 로그만 골라 받는
    ///      topic 필터를 구현할 수 있어야 하기 때문입니다.
    ///      - itemId → 로그의 topics[1] 로 올라감 (필터 가능)
    ///      - amount → 로그의 data 에 ABI 인코딩되어 들어감 (필터 불가)
    /// @param itemId 아이템 식별자 (지금은 의미 없는 임의 값)
    /// @param amount 수량 (지금은 의미 없는 임의 값)
    event DemoCommitted(bytes32 indexed itemId, uint256 amount);

    /// @notice 로그 한 줄을 남깁니다.
    /// @dev 상태를 바꾸지 않지만 view 가 아닙니다 — 이벤트를 남기려면
    ///      트랜잭션이어야 하고, 트랜잭션이어야 블록에 실려 인덱서가 읽을 수 있습니다.
    function commit(bytes32 itemId, uint256 amount) external {
        emit DemoCommitted(itemId, amount);
    }

    /// @notice 한 트랜잭션에서 로그 여러 줄을 남깁니다.
    /// @dev 인덱서 버그는 "한 트랜잭션 안에 로그가 여러 개일 때" 가장 잘 드러납니다.
    ///      (logIndex 처리, 중복 삽입 방지, 커서 저장 단위 등)
    ///      그 상황을 백엔드가 재현할 수 있도록 열어 둡니다.
    /// @param itemIds 아이템 식별자 배열
    /// @param amounts 수량 배열 (itemIds 와 길이가 같아야 함)
    function commitMany(bytes32[] calldata itemIds, uint256[] calldata amounts) external {
        require(itemIds.length == amounts.length, "DemoEmitter: length mismatch");

        for (uint256 i = 0; i < itemIds.length; i++) {
            emit DemoCommitted(itemIds[i], amounts[i]);
        }
    }
}
