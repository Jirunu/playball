// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

import {ERC20} from '@openzeppelin/contracts/token/ERC20/ERC20.sol';

/// @title PointToken
/// @notice 클로즈드 포인트 토큰. 서비스 안에서만 도는 포인트를 ERC20 형태로 담습니다.
///
/// @dev 설계 근거는 **ADR-0005**(`docs/adr/0005-closed-point-token.md`, 승인)입니다.
///      구현은 S15P21A503-173. 표면(ABI)은 S15P21A503-151 이 먼저 확정했고
///      그 티켓이 본문과 권한 저장 경로를 채웠습니다.
///      **본문을 OpenZeppelin `ERC20` 상속으로 바꾼 것은 S15P21A503-713** 입니다 (아래 §OZ).
///
///      이 컨트랙트가 들고 있는 것은 **잔액 표와 총 발행량**뿐입니다. 예측 이벤트·베팅·배당은
///      전부 `PredictionMarket` 의 장부이고, 이 파일에는 그 개념이 없습니다.
///
///      ---
///      **표준 ERC20 관례에서 벗어나는 지점 3개** (근거·한계는 ADR-0005)
///
///      1. **decimals = 0**
///         화면·DB·컨트랙트 값이 **같은 숫자**여야 합니다. 1000 포인트는 어디서 봐도 1000 입니다.
///         소수점이 있으면 프론트가 `10 ** decimals` 로 나누고 DB 는 그 결과를 저장해,
///         "화면의 1000" 과 "체인의 1000" 이 다른 값이 됩니다.
///         `be/prisma/schema.prisma` 가 금액을 BIGINT 로 잡은 것도 이 결정에 기댑니다.
///
///      2. **잔액을 움직일 수 있는 것은 `market()` 뿐이다**
///         `market()` 주소는 `approve` 없이 사용자 잔액을 옮기고(`transferFrom`·`transfer`)
///         소각할 수 있습니다(`burnFrom`). **그리고 그 밖의 누구도 옮길 수 없습니다.**
///
///         승인을 없앤 이유: 표준 흐름이라면 베팅마다 사용자가 `approve` 트랜잭션을 한 번 더
///         보내야 하는데, 이 서비스는 사용자가 가스를 내지 않는 것이 전제입니다(릴레이어가 대납).
///         **승인 트랜잭션은 대납할 수 없습니다** — 사용자 자신이 보내야 하기 때문입니다.
///
///         사용자 간 전송을 막은 이유: 이 포인트는 서비스 밖으로 나가지 않는 클로즈드 포인트이고
///         (ADR-0005 전제), 사용자끼리 주고받을 요구가 기획에 없습니다. **막는 것은 컨트랙트
///         에서만 가능합니다** — 사용자는 자기 지갑으로 노드에 직접 트랜잭션을 보낼 수 있고,
///         컨트랙트는 그것이 우리 서비스를 거친 요청인지 구분할 수단이 없습니다.
///         `transfer` 만 막으면 `approve` → 제3자 `transferFrom` 으로 우회되므로 셋을 함께 좁힙니다.
///
///         `approve` 는 `TransfersDisabled()` 로 거부하고 `allowance()` 는 항상 0 입니다.
///         **표면은 남깁니다** — 지갑·탐색기가 이 토큰을 ERC20 으로 인식해야 합니다
///         (`name`·`symbol`·`decimals`·`balanceOf`·`Transfer` 가 그 판정의 재료입니다).
///
///         ⚠️ ADR-0005 §근거 2 는 "`approve`·`allowance` 표면 자체는 남긴다" 까지만 정하고
///            실동작을 `-173` 에 넘겼습니다. 이 파일이 그 결정을 **거부**로 확정합니다.
///            사용자 간 전송을 허용해야 할 일이 생기면 ADR을 먼저 고쳐야 합니다.
///
///         ⚠️ 이 권한은 **마켓 컨트랙트의 코드**가 갖습니다. 사람이 갖는 것이 아닙니다.
///            따라서 안전성은 마켓 쪽 접근 제한(`onlyAdmin`·`onlyRelayer`)과
///            **항목별 사용자 서명 검증**에 달려 있습니다. 마켓에 서명 검증을 빠뜨린 함수가
///            생기면 그 함수가 곧 전체 잔액의 인출구입니다(ADR-0005 `결과`).
///
///      3. **민팅 권한을 백엔드가 갖는다**
///         충전은 오프체인 결제가 **먼저** 끝나야 성립합니다(모킹 PG, S15P21A503-174).
///         컨트랙트는 결제 성공 여부를 알 수 없으므로 백엔드가 결제를 확인한 뒤 `mint` 합니다.
///         **민터 = 관리자 계정**입니다(ADR-0005 §근거 4). 민터 전용 키를 따로 두지 않습니다.
///         클로즈드 포인트(현금 교환 불가, 서비스 내부 전용)라 허용되는 타협입니다.
///
///      ---
///      **OpenZeppelin `ERC20` 을 상속합니다** (S15P21A503-713)
///
///      잔액 표·총 발행량·`name`·`symbol`·`allowance` 와 그 조회 함수 다섯은 **이 파일에
///      없습니다.** OZ 가 들고 있습니다. 여기 남은 것은 위 세 가지 예외와 권한 배선뿐입니다.
///
///      **손으로 쓴 구현이 허술해서 바꾼 것이 아닙니다.** ADR-0015 §근거 2 가 `PlayerCard` 에서
///      같은 판단을 적었습니다 — 바꾸는 이유는 **저장소에 구현 방식이 둘로 갈라져 있던 것**입니다.
///      `PlayerCard` 가 OZ 를 쓰기 시작한 뒤로 서명·표준 코드가 두 벌이 되었고, 한쪽만 고치면
///      다른 쪽이 조용히 뒤처집니다.
///
///      ⚠️ **버전을 정확히 고정했습니다** (`contracts/package.json` 의 `5.6.1`, 캐럿 없음).
///         v4 의 `_beforeTokenTransfer` 가 v5 에서 `_update` 로 대체된 전례가 있습니다.
///         **올릴 때는 아래 오버라이드 넷(`decimals`·`transfer`·`approve`·`transferFrom`)이
///         여전히 유효한지 다시 봐야 합니다** — 상속 훅이 바뀌면 오버라이드가 조용히 무력화됩니다.
///
///      ⚠️ **잔액·수신자 관련 revert 사유는 OZ 의 것입니다.** 잔액 부족은
///         `ERC20InsufficientBalance(sender, balance, needed)`, 0 주소 수신은
///         `ERC20InvalidReceiver(address)` 입니다. `-713` 이전에는 각각 `InsufficientBalance()` ·
///         `ZeroAddress()` 였습니다. 되돌아가는 조건은 그대로이고 **사유 셀렉터만 달라졌습니다.**
///
///      ---
///      **권한 저장 경로와 배포 순서** (S15P21A503-159 에서 이관된 항목)
///
///          ① PointToken 배포            constructor(minter) — 민터를 immutable 로 잠근다
///          ② PredictionMarket 배포       constructor(token, admin, relayer)
///          ③ token.setMarket(마켓주소)    민터만 · 1회만
///
///      **왜 `_market` 만 setter 인가.** 두 컨트랙트는 서로의 주소를 알아야 하는데,
///      토큰을 배포하는 순간 마켓은 아직 존재하지 않습니다. 반대 방향(마켓 → 토큰)은
///      ② 시점에 토큰이 이미 있으므로 `constructor` + `immutable` 로 끝납니다.
///      그래서 **방향은 둘인데 setter 는 하나**입니다.
///
///      `setMarket` 은 `_market` 이 비어 있을 때만 통과하므로 한 번 정하면 되돌릴 수 없습니다.
///      배포된 컨트랙트의 코드는 수정할 수 없고, `_market` 에 쓰는 경로가 이 함수뿐이며,
///      프록시·`delegatecall` 같은 업그레이드 장치를 두지 않았기 때문입니다.
///      `immutable` 만큼 강하지는 않지만 "배포 후 바뀌지 않는 고정 operator" 라는
///      ADR-0005 결정 2의 성질은 지킵니다.
contract PointToken is ERC20 {
    // ─────────────────────────────────────────────────────────────
    // 이벤트 — 표준 ERC20 두 종뿐입니다. **선언은 OZ `IERC20` 에 있습니다.**
    //
    // 충전(mint)·인출(burn)도 별도 이벤트를 만들지 않고 Transfer 로 표현합니다
    // (from = address(0) 이면 발행, to = address(0) 이면 소각).
    // 지갑·탐색기가 잔액 변화를 추적할 수 있어야 하기 때문입니다.
    //
    // 늘리면 안 됩니다 — `be/src/clients/chain/watched-events.ts` 가 이 목록을 대조하고,
    // 티켓 완료 기준이 "표준 전송 이벤트만 사용한다" 입니다.
    // ─────────────────────────────────────────────────────────────

    // ─────────────────────────────────────────────────────────────
    // 커스텀 에러 — 이 컨트랙트만의 것
    //
    // require(cond, "문자열") 대신 커스텀 에러를 씁니다. 4바이트 셀렉터로 revert 하므로
    // 가스가 싸고, 호출자가 사유를 정확히 구분할 수 있습니다.
    //
    // 잔액 부족·0 주소 수신은 여기 없습니다. OZ `IERC20Errors` 의
    // `ERC20InsufficientBalance` · `ERC20InvalidReceiver` 입니다 (상단 §OZ).
    //
    // ⚠️ 백엔드 주의: ethers 는 ABI 를 모르는 커스텀 에러에 error.reason 을 채우지 않습니다.
    //    사유를 구분하려면 백엔드도 에러 조각을 선언해야 합니다 ('error NotMinter()' 등).
    // ─────────────────────────────────────────────────────────────

    /// @dev mint 는 백엔드(관리자) 지갑만 부릅니다 (위 3번).
    error NotMinter();

    /// @dev 잔액을 움직이는 함수는 market 만 부릅니다 (위 2번) —
    ///      `transfer` · `transferFrom` · `burnFrom`. 인출 소각 경로 S15P21A503-198.
    error NotMarket();

    /// @dev 고정 operator 는 한 번만 정할 수 있습니다.
    error MarketAlreadySet();

    /// @dev `approve` 전용. 승인 흐름을 쓰지 않으므로 거부합니다 (위 2번).
    ///      표면을 남기면서 "동작하지 않는다" 를 조용히가 아니라 **명시적으로** 알립니다.
    error TransfersDisabled();

    /// @dev 권한 대상으로 0 주소를 지정. `constructor` 와 `setMarket` 전용입니다 —
    ///      **잔액 이동·발행 경로는 OZ `ERC20InvalidReceiver` 를 씁니다** (상단 §OZ).
    error ZeroAddress();

    // ─────────────────────────────────────────────────────────────
    // 상태 — 잔액·발행량·표시 문자열·allowance 는 OZ `ERC20` 이 들고 있습니다.
    // ─────────────────────────────────────────────────────────────

    /// @dev 고정 operator. `setMarket` 이 한 번만 채웁니다 (상단 주석).
    address private _market;

    /// @dev 발행 권한자 = 관리자 계정. 배포 후 바뀌지 않습니다.
    address private immutable _minter;

    /// @param minter_ 발행 권한을 가질 주소. 관리자 지갑입니다 (ADR-0005 §근거 4).
    /// @dev 시그니처를 바꾸면 `scripts/lib/deploy-common.ts` 의 배포 순서도 함께 고쳐야 합니다.
    constructor(address minter_) ERC20('Point', 'PNT') {
        if (minter_ == address(0)) revert ZeroAddress();

        _minter = minter_;
    }

    // ─────────────────────────────────────────────────────────────
    // 조회 — 표준 밖 둘과, 표준이지만 값을 바꾸는 하나
    //
    // `name` · `symbol` · `totalSupply` · `balanceOf` · `allowance` 는 OZ 것을 그대로 씁니다.
    // ─────────────────────────────────────────────────────────────

    /// @notice 항상 0 입니다. 포인트는 나눌 수 없습니다 (위 1번).
    /// @dev OZ 의 기본값은 18 이라 **반드시 덮어야 합니다.** `virtual` 을 유지하는 이유는
    ///      상태를 읽지 않는 `view` 함수에 대한 경고(2018) 억제이고 ABI 에는 나타나지 않습니다.
    ///      `pure` 로 바꾸면 stateMutability 가 달라집니다.
    ///      이 값이 틀리면 FE·BE·DB 가 동시에 어긋나므로 배포 스크립트도 0 인지 검사합니다.
    function decimals() public view virtual override returns (uint8) {
        return 0;
    }

    /// @notice 고정 operator 주소. 잔액을 옮기고 소각할 수 있는 **유일한** 주소입니다 (위 2번).
    ///         `setMarket` 전에는 `address(0)` 입니다.
    function market() external view returns (address) {
        return _market;
    }

    /// @notice 발행 권한을 가진 백엔드(관리자) 주소 (위 3번).
    function minter() external view returns (address) {
        return _minter;
    }

    // ─────────────────────────────────────────────────────────────
    // 권한 설정 — 표준 밖. 1회성입니다.
    // ─────────────────────────────────────────────────────────────

    /// @notice 고정 operator 를 지정합니다. **한 번만 가능합니다.**
    /// @dev 민터(= 관리자)만 부를 수 있습니다. 별도 이벤트를 만들지 않습니다 —
    ///      이벤트를 늘리지 않는 것이 완료 기준이고, 배포 직후 한 번 일어나는 일이라
    ///      인덱서가 추적할 대상이 아닙니다. 배포 스크립트가 `market()` 을 읽어 검증합니다.
    /// @param market_ `PredictionMarket` 의 주소.
    function setMarket(address market_) external {
        if (msg.sender != _minter) revert NotMinter();
        if (market_ == address(0)) revert ZeroAddress();
        if (_market != address(0)) revert MarketAlreadySet();

        _market = market_;
    }

    // ─────────────────────────────────────────────────────────────
    // 전송 — 표면은 ERC20 표준, 동작은 마켓 전용 (상단 주석 2번)
    //
    // 세 함수를 함께 좁히지 않으면 우회로가 남습니다 —
    // `transfer` 만 막아도 `approve` → 제3자 `transferFrom` 으로 같은 이전이 성립합니다.
    // ─────────────────────────────────────────────────────────────

    /// @notice 잔액을 옮깁니다. **마켓만 부를 수 있습니다.**
    /// @dev 마켓이 배당·환불을 지급하는 경로입니다 (S15P21A503-195).
    ///      사용자끼리 포인트를 주고받는 것은 허용하지 않습니다.
    ///      권한만 좁히고 이전 자체는 OZ 에 넘깁니다.
    function transfer(address to, uint256 value) public virtual override returns (bool) {
        if (_msgSender() != _market) revert NotMarket();

        return super.transfer(to, value);
    }

    /// @notice 승인은 지원하지 않습니다. 항상 되돌립니다.
    /// @dev 표면을 남기는 이유는 지갑·탐색기의 ERC20 인식입니다 (상단 주석 2번).
    ///      마켓이 승인 없이 옮기므로 승인 흐름 자체가 쓰이지 않고,
    ///      열어 두면 사용자 간 전송의 우회로가 됩니다.
    ///
    ///      `virtual` 은 경고 2018 억제용입니다 — 본문이 `revert` 뿐이라 컴파일러가
    ///      `pure` 로 좁히라고 권하는데, 그러면 `stateMutability` 가 바뀝니다.
    ///      그것은 **JSON ABI 의 일부**이고, ethers 는 `pure` 함수를 트랜잭션이 아니라
    ///      `eth_call` 로 보냅니다 — 커밋된 ABI 가 거짓이 됩니다. `virtual` 은 ABI 에
    ///      나타나지 않으므로 `nonpayable` 을 지키면서 경고만 없앱니다.
    function approve(address spender, uint256 value) public virtual override returns (bool) {
        spender;
        value;
        revert TransfersDisabled();
    }

    /// @notice 남의 잔액을 옮깁니다. **마켓만 부를 수 있습니다.**
    /// @dev 마켓이 베팅 예치를 걷는 경로입니다 (S15P21A503-184).
    ///      승인(allowance)을 보지 않습니다 — 사용자는 가스를 낼 수 없어 `approve` 를
    ///      보낼 수 없고, 그 트랜잭션은 대납할 수도 없습니다.
    ///
    ///      ⚠️ **`super.transferFrom` 을 부르면 안 됩니다.** OZ 의 본문은 `_spendAllowance`
    ///      를 먼저 돌리는데, 이 토큰의 `allowance` 는 `approve` 가 거부되어 **항상 0** 입니다.
    ///      그러면 마켓의 모든 예치가 `ERC20InsufficientAllowance` 로 되돌아갑니다.
    ///      승인 단계를 건너뛰는 것이 이 함수의 존재 이유이므로 `_transfer` 를 직접 부릅니다.
    function transferFrom(address from, address to, uint256 value) public virtual override returns (bool) {
        if (_msgSender() != _market) revert NotMarket();

        _transfer(from, to, value);
        return true;
    }

    // ─────────────────────────────────────────────────────────────
    // 발행·소각 — 표준 밖. 관례를 비트는 지점 (상단 주석 2·3번)
    //
    // OZ 의 `_mint` · `_burn` 은 `internal` 이라 표면이 없습니다.
    // 여기서 권한을 씌워 외부에 엽니다.
    // ─────────────────────────────────────────────────────────────

    /// @notice 포인트를 발행합니다. 오프체인 결제가 확인된 뒤 백엔드가 부릅니다.
    /// @dev onlyMinter. 충전 흐름은 S15P21A503-174.
    ///      발행 상한(cap)을 두지 않았습니다 — ADR-0005 가 실서비스 전환 항목으로 미뤘습니다.
    ///      `to == address(0)` 은 OZ `_mint` 가 `ERC20InvalidReceiver` 로 되돌립니다.
    function mint(address to, uint256 amount) external {
        if (msg.sender != _minter) revert NotMinter();

        _mint(to, amount);
    }

    /// @notice 포인트를 소각합니다. 인출 시 market 이 부릅니다.
    /// @dev onlyMarket. 소각 후 오프체인 지급이 일어납니다 (S15P21A503-198).
    ///      approve 를 요구하지 않는 이유가 상단 주석 2번입니다.
    ///      `market()` 이 비어 있으면 msg.sender 가 0 일 수 없으므로 항상 NotMarket 입니다.
    ///      잔액이 모자라면 OZ `_burn` 이 `ERC20InsufficientBalance` 로 되돌립니다.
    function burnFrom(address from, uint256 amount) external {
        if (msg.sender != _market) revert NotMarket();

        _burn(from, amount);
    }
}
