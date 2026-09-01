// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title PointToken
/// @notice 클로즈드 포인트 토큰. 서비스 안에서만 도는 포인트를 ERC20 형태로 담습니다.
///
/// @dev **이 파일은 스텁입니다 (S15P21A503-151).**
///      백엔드·프론트가 ABI 를 확정해야 진행할 수 있어 **표면만** 커밋합니다.
///      쓰기 함수의 본문은 S15P21A503-173 이 채웁니다 — 지금은 모두 revert 합니다.
///
///      조회 함수는 상태를 실제로 읽습니다. `revert` 로 비워 두지 않는 이유가 두 가지입니다.
///        1. `stateMutability` 가 **ABI 의 일부**입니다. 조회를 `pure` 로 선언하면
///           `-173` 이 본문을 채울 때 `view` 로 바뀌어 ABI 가 달라집니다.
///           그러면 이 티켓이 커밋한 ABI 가 거짓이 됩니다.
///        2. `view` 로 선언하고 본문을 `revert` 만 두면 컴파일러가
///           "pure 로 좁힐 수 있다" 고 경고합니다.
///      그래서 **최소 상태 + 자명한 getter** 까지가 이 스텁의 범위입니다.
///      정산 산식·논스 비트 연산 같은 로직은 한 줄도 없습니다.
///
///      ---
///      **표준 ERC20 관례에서 벗어나는 지점 3개** (근거는 ADR S15P21A503-166 이 남깁니다)
///
///      1. **decimals = 0**
///         화면·DB·컨트랙트 값이 **같은 숫자**여야 합니다. 1000 포인트는 어디서 봐도 1000 입니다.
///         소수점이 있으면 프론트가 `10 ** decimals` 로 나누고 DB 는 그 결과를 저장해,
///         "화면의 1000" 과 "체인의 1000" 이 다른 값이 됩니다.
///         `be/prisma/schema.prisma` 가 금액을 BIGINT 로 잡은 것도 이 결정에 기댑니다.
///
///      2. **고정 operator 가 approve 를 대체한다**
///         `market()` 주소는 `approve` 없이 사용자 잔액을 옮기고 소각할 수 있습니다.
///         표준 흐름이라면 베팅마다 사용자가 `approve` 트랜잭션을 한 번 더 보내야 하는데,
///         이 서비스는 사용자가 가스를 내지 않는 것이 전제입니다(릴레이어가 대납).
///         승인 트랜잭션은 대납할 수 없으므로(사용자 자신이 보내야 함) 관례를 비틉니다.
///         `approve`·`allowance` 표면은 남겨 둡니다 — 지갑·탐색기가 ERC20 으로 인식해야 하고,
///         실제 동작 방식은 `-173` 이 정합니다.
///
///      3. **민팅 권한을 백엔드가 갖는다**
///         충전은 오프체인 결제가 **먼저** 끝나야 성립합니다(모킹 PG, S15P21A503-174).
///         컨트랙트는 결제 성공 여부를 알 수 없으므로 백엔드가 결제를 확인한 뒤 `mint` 합니다.
///         클로즈드 포인트(현금 교환 불가, 서비스 내부 전용)라 허용되는 타협입니다.
///
///      실서비스 전환 시의 제약은 ADR(S15P21A503-166)에 적습니다.
contract PointToken {
    // ─────────────────────────────────────────────────────────────
    // 이벤트 — 표준 ERC20 두 종뿐입니다.
    //
    // 이 티켓이 확정한 "도메인 이벤트 8종" 에 이 둘은 들어가지 않습니다.
    // 8종은 PredictionMarket 의 것이고, 여기 둘은 ERC20 표준 이벤트입니다.
    // 충전(mint)·인출(burn)도 별도 이벤트를 만들지 않고 Transfer 로 표현합니다
    // (from = address(0) 이면 발행, to = address(0) 이면 소각).
    // 지갑·탐색기가 잔액 변화를 추적할 수 있어야 하기 때문입니다.
    // ─────────────────────────────────────────────────────────────

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    // ─────────────────────────────────────────────────────────────
    // 커스텀 에러
    //
    // require(cond, "문자열") 대신 커스텀 에러를 씁니다. 4바이트 셀렉터로 revert 하므로
    // 가스가 싸고, 호출자가 사유를 정확히 구분할 수 있습니다.
    //
    // ⚠️ 백엔드 주의: ethers 는 ABI 를 모르는 커스텀 에러에 error.reason 을 채우지 않습니다.
    //    사유를 구분하려면 백엔드도 에러 조각을 선언해야 합니다 ('error NotMinter()' 등).
    // ─────────────────────────────────────────────────────────────

    /// @dev 스텁 전용. S15P21A503-173 이 본문을 채울 때 제거됩니다.
    error NotImplemented();

    /// @dev mint 는 백엔드 지갑만 부릅니다 (위 3번).
    error NotMinter();

    /// @dev burnFrom 은 market 만 부릅니다 (위 2번). 인출 소각 경로 S15P21A503-198.
    error NotMarket();

    error InsufficientBalance();
    error InsufficientAllowance();

    /// @dev address(0) 으로의 전송·발행. 소각은 burnFrom 으로만 합니다.
    error ZeroAddress();

    // ─────────────────────────────────────────────────────────────
    // 상태 — 조회 함수의 stateMutability 를 `view` 로 확정하기 위한 최소 집합.
    // 전송·발행 로직은 없습니다 (S15P21A503-173).
    // ─────────────────────────────────────────────────────────────

    mapping(address => uint256) private _balances;
    mapping(address => mapping(address => uint256)) private _allowances;
    uint256 private _totalSupply;

    /// @dev 고정 operator. 배포 후 바뀌지 않는다는 전제는 `-173`·`-166` 이 확정합니다.
    address private _market;
    address private _minter;

    // ─────────────────────────────────────────────────────────────
    // 조회 — ERC20 표준
    // ─────────────────────────────────────────────────────────────

    /// @dev `pure` 가 아니라 상수를 반환합니다. ERC20 구현체 관례(OpenZeppelin)와 같은
    ///      `view` 로 두어 `-173` 이 저장된 문자열로 바꾸더라도 ABI 가 흔들리지 않게 합니다.
    function name() external view returns (string memory) {
        _touch();
        return 'Point';
    }

    function symbol() external view returns (string memory) {
        _touch();
        return 'PNT';
    }

    /// @notice 항상 0 입니다. 포인트는 나눌 수 없습니다 (위 1번).
    /// @dev 이 값이 틀리면 FE·BE·DB 가 동시에 어긋나므로 스텁에서도 실제 값을 돌려줍니다.
    function decimals() external view returns (uint8) {
        _touch();
        return 0;
    }

    function totalSupply() external view returns (uint256) {
        return _totalSupply;
    }

    function balanceOf(address account) external view returns (uint256) {
        return _balances[account];
    }

    function allowance(address owner, address spender) external view returns (uint256) {
        return _allowances[owner][spender];
    }

    /// @notice 고정 operator 주소. 이 주소는 approve 없이 전송·소각할 수 있습니다 (위 2번).
    function market() external view returns (address) {
        return _market;
    }

    /// @notice 발행 권한을 가진 백엔드 주소 (위 3번).
    function minter() external view returns (address) {
        return _minter;
    }

    // ─────────────────────────────────────────────────────────────
    // 전송 — ERC20 표준. 본문은 S15P21A503-173.
    // ─────────────────────────────────────────────────────────────

    function transfer(address to, uint256 value) external returns (bool) {
        to;
        value;
        _stub();
    }

    function approve(address spender, uint256 value) external returns (bool) {
        spender;
        value;
        _stub();
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        from;
        to;
        value;
        _stub();
    }

    // ─────────────────────────────────────────────────────────────
    // 발행·소각 — 표준 밖. 관례를 비트는 지점 (위 2·3번)
    // ─────────────────────────────────────────────────────────────

    /// @notice 포인트를 발행합니다. 오프체인 결제가 확인된 뒤 백엔드가 부릅니다.
    /// @dev onlyMinter. 충전 흐름은 S15P21A503-174.
    function mint(address to, uint256 amount) external {
        to;
        amount;
        _stub();
    }

    /// @notice 포인트를 소각합니다. 인출 시 market 이 부릅니다.
    /// @dev onlyMarket. 소각 후 오프체인 지급이 일어납니다 (S15P21A503-198).
    ///      approve 를 요구하지 않는 이유가 위 2번입니다.
    function burnFrom(address from, uint256 amount) external {
        from;
        amount;
        _stub();
    }

    // ─────────────────────────────────────────────────────────────

    /// @dev 상수를 반환하는 조회 함수가 `view` 로 남게 하는 장치입니다. 상태를 한 번 읽습니다.
    ///      `-173` 이 본문을 채우면 사라집니다.
    function _touch() private view {
        _totalSupply;
    }

    /// @dev 미구현 표시. 상태를 한 번 쓰고 즉시 revert 합니다.
    ///
    ///      **상태를 쓰는 이유가 ABI 정확성입니다.** 본문이 `revert` 뿐이면 컴파일러가
    ///      "view/pure 로 좁힐 수 있다"(경고 2018) 고 알립니다. 그 말을 따르면
    ///      `stateMutability` 가 바뀌고, 그것은 **JSON ABI 의 일부**입니다.
    ///      `pure`·`view` 로 선언된 함수를 ethers 는 트랜잭션이 아니라 `eth_call` 로 보냅니다 —
    ///      즉 이 티켓이 커밋한 ABI 로 만든 목 어댑터가 틀리게 동작합니다.
    ///      쓰기 함수는 `nonpayable` 이어야 하므로 상태를 건드려 그 사실을 지킵니다.
    ///
    ///      S15P21A503-173 이 본문을 채우면 이 함수는 사라집니다.
    function _stub() private {
        // 값이 바뀌지 않는 자기 대입. 새 슬롯을 만들지 않고 "쓰기" 로만 셉니다.
        _totalSupply = _totalSupply;
        revert NotImplemented();
    }
}
