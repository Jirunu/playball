// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title PredictionMarket
/// @notice 예측 이벤트의 생성·참여·확정·정산을 담는 컨트랙트.
///
/// @dev **표면(ABI)은 S15P21A503-151 이 확정했고, 본문은 티켓별로 채워집니다.**
///      백엔드가 이 표면을 기다리느라 막혀 있어(`-177`·`-191`) 선언을 먼저 확정했습니다.
///
///        createEvent            → S15P21A503-176   ✅ 구현됨
///        비트맵 논스             → S15P21A503-183   ✅ 구현됨 (조회 `isNonceUsed` + 소비 `_tryUseNonce`)
///        placeBetBatch          → S15P21A503-184
///        settle · cancel        → S15P21A503-190
///        claimFor               → S15P21A503-195
///        withdrawFor            → S15P21A503-198
///
///      아직 스텁인 함수는 `_stub()` 을 불러 `NotImplemented()` 로 되돌립니다.
///
///      ⚠️ **`-184` 에게: `_tryUseNonce` 는 아직 테스트가 없습니다.**
///      부르는 external 함수가 없어서 `-183` 이 동작을 검증하지 못한 채 넘겼습니다
///      (테스트 전용 컨트랙트를 소스 트리에 두지 않기로 한 결정입니다).
///      `placeBetBatch` 를 구현할 때 `contracts/test/PredictionMarket.ts` 에 논스 테스트를
///      함께 넣어 주십시오. 목록은 `docs/plan/blockchain/S15P21A503-183-bitmap-nonce.md` §3-3
///      에 일곱 가지로 적어 두었습니다. 비트 인덱싱 실수는 **조용히** 서명 재사용을 뚫습니다.
///
///      **권한·의존 주소는 S15P21A503-173 이 채웠습니다.**
///      `token` · `admin` · `relayer` 를 담을 변수가 없어서 `-159`(로컬 배포)가 권한 연결을
///      못 했고, 그 항목이 `-173` 으로 이관됐습니다. 그때는 저장만 했고,
///      **`_admin` 으로 실제 판정하는 첫 함수가 `createEvent`(`-176`)입니다.**
///      `onlyRelayer` 와 토큰 호출은 여전히 없습니다 — `-184`·`-195`·`-198` 의 몫입니다.
///
///      ---
///      **두 개의 호출 경로**
///
///      1. **관리자 직접 전송** — `createEvent` · `settle` · `cancel`
///         백엔드 관리자 지갑이 자기 가스로 보냅니다. `be/src/clients/chain/admin-tx.port.ts`.
///         이 세 함수의 셀렉터는 `-153` 이 이미 백엔드에 박아 둔 값과 **같아야 합니다.**
///         `contracts/test/PredictionMarket.ts` 가 그 값을 리터럴로 고정합니다.
///
///      2. **릴레이어 대납** — `placeBetBatch` · `claimFor` · `withdrawFor`
///         사용자는 가스를 내지 않습니다. EIP-712 서명만 하고 릴레이어가 제출합니다.
///         그래서 서명자를 인자로 받습니다(`bettor`·`account`) — `msg.sender` 는 릴레이어입니다.
///         재사용을 막는 것은 비트맵 논스이고, 유효기간은 `deadline` 입니다.
///
///      ---
///      **이벤트 8종은 Phase 0 합의 가이드 D1 확정분입니다.**
///      `be/src/clients/chain/watched-events.ts` 의 `MARKET_EVENT_FRAGMENTS` 와
///      이름·타입·indexed 여부가 **한 글자도 달라선 안 됩니다.** 다르면 topic0 이 어긋나
///      인덱서가 로그를 조용히 건너뜁니다. 양쪽 테스트가 같은 topic0 을 고정합니다.
///
///      **EIP712Domain 은 공유 패키지가 이미 정했습니다** — 서명 검증을 구현하는 티켓
///      (`-184`·`-195`·`-198`)은 아래 값을 그대로 써야 합니다. 다르면 서명은 만들어지는데
///      컨트랙트만 거부하는, 찾기 어려운 실패가 납니다.
///
///          name    = "PredictionMarket"     (packages/shared EIP712_DOMAIN_NAME)
///          version = "1"                     (packages/shared EIP712_DOMAIN_VERSION)
///
///      이 티켓은 값을 기록만 합니다. `eip712Domain()` 같은 조회 함수를 노출하지 않는 이유는
///      티켓 체크리스트에 없고, 부를 쪽이 아직 없기 때문입니다.
///
///      ---
///      **타입 폭의 근거는 ERD v4.3(`be/prisma/schema.prisma`)입니다.**
///        eventId       uint256  ← betting_events.chainEventId VarChar(100) (불투명 문자열)
///        metadataHash  bytes32  ← VarChar(66) = 0x + 64hex
///        closesAt      uint64   ← Timestamptz. 유닉스 초
///        optionCount   uint8    ← Int. 선택지 개수는 작습니다
///        amount        uint256  ← BigInt(int64). DB 가 좁은 쪽이고 컨트랙트는 표준 폭을 씁니다
///        nonce         uint256  ← VarChar(78) = uint256 10진수 최대 자릿수
///        deadline      uint64   ← closesAt 과 같은 폭으로 맞춥니다
contract PredictionMarket {
    // ─────────────────────────────────────────────────────────────
    // 거절 사유 — placeBetBatch 가 항목별로 실어 보내는 코드.
    //
    // 배치는 한 건이 실패해도 되돌리지 않고 거절 로그를 남기고 다음으로 넘어갑니다
    // (S15P21A503-184). 그래서 "왜 떨어졌는지" 를 revert 가 아니라 **이벤트로** 알려야 합니다.
    //
    // **이름은 공유 패키지 `packages/shared/src/reject-reasons.ts` 의 REJECT_REASONS 와
    // 한 글자도 다르지 않아야 합니다.** 그 파일이 화면 문구까지 들고 있는 원천입니다.
    // 목록은 `-184` 가 "각각 사유 코드로 구분한다" 고 명시한 네 가지입니다.
    //
    // 만료(deadline 초과)는 여기 없습니다 — 체인에 도달하지 못한 건이라 거절 로그가 없고,
    // 릴레이어가 bets.failReason 에 적습니다(합의 가이드 D5).
    //
    // ⚠️ **숫자 ↔ 문자열 매핑은 이 티켓이 정하지 않습니다.** 공유 패키지 주석이
    // "그 번호는 S15P21A503-184 가 정한다" 고 못 박았습니다. 여기 선언 순서는 그 결정의
    // 입력이지 확정이 아닙니다. 이벤트 인자가 uint8 이라 순서가 바뀌어도 ABI 는 그대로입니다.
    //
    // NONE 을 0 에 둔 이유: uint8 의 기본값이 0 이므로 "사유 없음" 이 기본이어야 합니다.
    // ─────────────────────────────────────────────────────────────
    enum RejectReason {
        NONE,
        EVENT_CLOSED,
        AMOUNT_OUT_OF_RANGE,
        DUPLICATE_BET,
        INSUFFICIENT_BALANCE
    }

    // ─────────────────────────────────────────────────────────────
    // 배치 항목.
    //
    // 필드 구성은 `bets` 테이블의 "운송 흡수 5종"(signature·nonce·deadline·batchId·failReason)
    // 중 체인에 실려야 하는 것 + 접수값입니다. batchId·failReason 은 DB 전용입니다.
    // ─────────────────────────────────────────────────────────────
    struct BetRequest {
        uint256 eventId;
        /// @dev 서명자. msg.sender 는 릴레이어이므로 따로 받습니다.
        address bettor;
        uint8 optionIndex;
        uint256 amount;
        /// @dev 순서 없는 비트맵 논스. 순차가 아니라 임의 고유값입니다.
        uint256 nonce;
        uint64 deadline;
        /// @dev EIP-712. 도메인 상수는 공유 패키지(S15P21A503-154)가 정합니다.
        bytes signature;
    }

    // ─────────────────────────────────────────────────────────────
    // 도메인 이벤트 8종 — 이 티켓이 확정하는 핵심 산출물.
    //
    // 인덱서가 이 로그만 보고 DB 프로젝션을 만듭니다(ADR-0002: 인덱서가 단일 기록자).
    // 그래서 **프로젝션에 필요한 값이 로그에 전부 있어야** 합니다 — 나중에 조회로
    // 메꾸려 하면 재구축(replay)이 과거 상태를 복원할 수 없습니다.
    //
    // `indexed` 는 인덱서가 topic 으로 골라 받을 값에만 붙입니다
    // (`DemoEmitter.sol` 의 판단 그대로). 이벤트당 최대 3개이고, 금액·논스는 data 에 둡니다.
    // ─────────────────────────────────────────────────────────────

    /// @notice 이벤트가 생성됐습니다.
    /// @dev 표시 문자열(제목·설명·라벨)은 올리지 않습니다 — `metadataHash` 만 커밋합니다.
    ///      인덱서가 `pending_event_metadata` 와 결합하고 해시를 재계산해 대조합니다(`-178`).
    ///      `optionCount` 가 로그에 있어야 인덱서가 `betting_options` 를 그 개수만큼 만듭니다
    ///      (`-176` 완료 기준: "생성 로그에 선택지 개수가 포함된다").
    event EventCreated(
        uint256 indexed eventId,
        bytes32 metadataHash,
        uint64 closesAt,
        uint8 optionCount,
        uint256 minBet,
        uint256 maxBet
    );

    /// @notice 베팅이 접수·예치됐습니다.
    /// @dev `nonce` 를 담는 이유: 백엔드가 어느 접수 건(`bets.nonce`)이 체결됐는지
    ///      대조해야 합니다. `bets` 는 접수 시 논스를 이미 갖고 있습니다.
    event BetPlaced(
        uint256 indexed eventId,
        address indexed bettor,
        uint8 optionIndex,
        uint256 amount,
        uint256 nonce
    );

    /// @notice 배치 항목 하나가 거절됐습니다. 배치 전체는 되돌아가지 않습니다.
    /// @dev `-184` 완료 기준: "한 건이 실패해도 되돌리지 않고 거절 로그를 남긴 뒤 다음 항목으로".
    ///
    ///      **`eventId` 가 없습니다.** 서명 검증 전에 거절되는 항목은 어느 이벤트를 향한
    ///      것인지조차 신뢰할 수 없기 때문입니다. 백엔드는 `(bettor, nonce)` 로 접수 건을
    ///      찾습니다 — `bets` 가 접수 시점에 이미 그 둘을 갖고 있습니다.
    ///
    ///      `reason` 은 uint8 입니다. enum 을 그대로 쓰면 항목을 추가할 때 ABI 가 바뀝니다.
    ///      숫자 ↔ 공유 패키지(`packages/shared`)의 `REJECT_REASONS` 문자열 매핑은
    ///      `-184` 가 정합니다.
    event BetRejected(address indexed bettor, uint256 nonce, uint8 reason);

    /// @notice 결과가 확정됐습니다. 이벤트당 한 번뿐이고 되돌리는 함수는 없습니다.
    /// @dev `-190` 완료 기준.
    ///
    ///      정산 산식에 필요한 값을 로그에 전부 싣습니다. 인덱서는 조회를 못 하고
    ///      로그만 보므로(ADR-0002), 여기 없는 값은 재구축 때 복원할 수 없습니다.
    ///      `rake` 는 수수료입니다 — 나눗셈은 `totalPool × 95 / 100` 처럼 **마지막에 한 번만**
    ///      해야 항목별 반올림 오차가 쌓이지 않습니다.
    event EventSettled(
        uint256 indexed eventId,
        uint8 winningOptionIndex,
        uint256 totalPool,
        uint256 winnerPool,
        uint256 rake
    );

    /// @notice 이벤트가 취소됐습니다. 전액 환불 대상이 됩니다.
    /// @dev `-190` 완료 기준: "수수료 없이 전액 환불 대상으로 만든다".
    event EventCancelled(uint256 indexed eventId);

    /// @notice 적중 배당을 지급했습니다.
    /// @dev `-195` 완료 기준: "정산 이벤트는 배당 지급 로그를".
    event Claimed(uint256 indexed eventId, address indexed user, uint256 amount);

    /// @notice 취소된 이벤트의 원금을 환불했습니다.
    /// @dev `-195` 완료 기준: "취소 이벤트는 원금 환불 로그를". `Claimed` 와 나눠 둔
    ///      이유는 인덱서가 배당과 환불을 구분해 기록해야 하기 때문입니다.
    event Refunded(uint256 indexed eventId, address indexed user, uint256 amount);

    /// @notice 포인트를 소각해 인출을 개시했습니다. 실제 지급은 오프체인입니다.
    /// @dev `-198` 완료 기준. eventId 가 없으므로 `user` 를 indexed 로 둡니다.
    ///      `PointToken` 의 `Transfer(to = 0x0)` 와 짝입니다.
    event Withdrawn(address indexed user, uint256 amount, uint256 nonce);

    // ─────────────────────────────────────────────────────────────
    // 커스텀 에러
    //
    // `-153` 티켓 코멘트 2번이 요청한 항목입니다. require(cond, "문자열") 이 아니라
    // 커스텀 에러로 정합니다 — 4바이트 셀렉터로 revert 하므로 가스가 싸고 정확히 구분됩니다.
    //
    // ⚠️ **백엔드 주의.** ethers 는 ABI 를 모르는 커스텀 에러에 `error.reason` 을 채우지
    //    않습니다(`Error(string)` revert 에만 채웁니다). `rpc-admin-tx.adapter.ts` 의
    //    `mapEthersError` 가 `NOT_ADMIN` 을 구분하려면 `ADMIN_FUNCTIONS` 에
    //    `'error NotAdmin()'` 조각을 추가해야 합니다. 그 변경은 이 티켓 범위 밖입니다.
    // ─────────────────────────────────────────────────────────────

    /// @dev 스텁 전용. 후속 티켓이 본문을 채울 때 제거됩니다.
    error NotImplemented();

    /// @dev 관리자 경로(createEvent·settle·cancel). `-153` 이 요청한 NOT_ADMIN 분기 대상입니다.
    error NotAdmin();

    /// @dev 릴레이어 경로(placeBetBatch·claimFor·withdrawFor).
    error NotRelayer();

    error EventNotFound();
    /// @dev 마감 전이어야 하는데 지났습니다.
    error EventNotOpen();
    /// @dev 마감 후여야 하는데 아직입니다. settle 은 마감 이후에만 (`-190`).
    error EventNotClosed();
    error AlreadySettled();
    error AlreadyCancelled();
    /// @dev winningOption·optionIndex 가 optionCount 범위를 벗어났습니다.
    error InvalidOption();

    // ── 생성 인자 검증 (S15P21A503-176) ──
    //
    // 셋 다 **로그를 되돌릴 수 없다**는 사실에서 나옵니다. 잘못된 값으로 한 번 발행되면
    // 인덱서가 그것으로 프로젝션을 만들고, 이 컨트랙트에는 수정 함수가 없습니다(ADR-0002).
    // 그래서 "이 값이면 그 이벤트는 영영 쓸모없다" 는 것만 골라 막습니다.

    /// @dev 마감이 이미 지났습니다. 태어날 때부터 아무도 베팅할 수 없는 이벤트가 됩니다.
    error InvalidClosesAt();
    /// @dev 선택지가 2개 미만입니다. 인덱서가 `betting_options` 를 그 개수만큼 만들므로
    ///      화면이 고를 것 없는 목록을 받습니다.
    error InvalidOptionCount();
    /// @dev `minAmount == 0` 이거나 `maxAmount < minAmount` 입니다.
    ///      후자면 `-184` 가 모든 항목을 `AMOUNT_OUT_OF_RANGE` 로 거절합니다.
    error InvalidBetRange();

    /// @dev 수령할 금액이 없습니다 (미적중 또는 정산 전).
    error NothingToClaim();
    /// @dev 중복 수령 차단 (`-195`).
    error AlreadyClaimed();

    error InvalidSignature();
    /// @dev 비트맵에 이미 표시된 논스입니다.
    error NonceAlreadyUsed();
    error SignatureExpired();
    error InsufficientBalance();

    // ─────────────────────────────────────────────────────────────
    // 상태
    // ─────────────────────────────────────────────────────────────

    /// @dev account → (논스 상위 248비트) → 256비트 워드.
    ///      논스 하나가 워드 하나의 비트 하나를 차지합니다. 순서 조건이 없어
    ///      만료로 버려진 값이 다음 요청을 막지 않습니다 (`-183` 완료 기준).
    mapping(address => mapping(uint256 => uint256)) private _nonceBitmap;

    // ─────────────────────────────────────────────────────────────
    // 이벤트 장부 — S15P21A503-176 이 정합니다.
    //
    // **`createEvent` 가 쓰는 값만 담습니다.** 정산 결과(`settled`·`winningOptionIndex`)와
    // 풀 집계는 넣지 않았습니다 — 여기서 쓰지 않는 필드이고, 그 값의 모양은 그것을
    // 구현하는 티켓이 정하는 편이 낫습니다(`-184`·`-190`). 구조체에 필드를 더하는 것은
    // 재배포뿐이라 나중에 넣어도 비용이 없습니다.
    //
    // **조회 함수를 노출하지 않습니다.** `contracts/test/PredictionMarket.ts` 의
    // "external 함수는 계획한 10개뿐이다" 가 초과를 실패시킵니다. `public` 상태 변수도
    // getter 를 만들므로 쓰지 않습니다. 노출하지 않아도 되는 이유는 인덱서가 조회를 하지 않고
    // **로그만** 보기 때문입니다(ADR-0002). 같은 컨트랙트 안의 후속 함수는 직접 읽습니다.
    // ─────────────────────────────────────────────────────────────

    struct Event {
        bytes32 metadataHash;
        uint64 closesAt;
        uint8 optionCount;
        uint256 minBet;
        uint256 maxBet;
    }

    /// @dev eventId → 이벤트. id 는 1부터이므로 0번 자리는 비어 있습니다.
    mapping(uint256 => Event) private _events;

    /// @dev 지금까지 만들어진 개수이자 마지막 id. **id 는 1부터 시작합니다.**
    ///      0 을 유효한 id 로 쓰면 `uint256` 의 기본값과 겹쳐 "없는 이벤트" 와
    ///      "0번 이벤트" 가 구분되지 않습니다. `betting_events` 의 BIGSERIAL 도 1부터입니다.
    ///      존재 판정은 `id != 0 && id <= _eventCount` 입니다 (`-184`·`-190` 이 씁니다).
    uint256 private _eventCount;

    // ─────────────────────────────────────────────────────────────
    // 권한·의존 주소 — S15P21A503-173 이 **저장까지만** 했습니다.
    //
    // `-159` 가 "릴레이어와 관리자 계정 설정" 을 채우지 못한 이유가 이 세 변수의 부재였고,
    // 그 항목이 `-173`(포인트 토큰 구현)으로 이관됐습니다. 그래서 저장 공간과 조회만
    // 여기서 만들었고, **판정은 각 쓰기 함수를 구현하는 티켓이 넣습니다.**
    // `createEvent` 가 `_admin` 을 처음 썼고(`-176`), `_relayer` 와 `_token` 은 아직
    // 아무도 쓰지 않습니다 — `-184`·`-190`·`-195`·`-198` 의 몫입니다.
    //
    // 셋 모두 immutable 입니다. 배포 시점에 대상이 전부 존재하기 때문입니다 —
    // `PointToken` 이 먼저 배포되고, 관리자·릴레이어는 사람이 들고 있는 지갑입니다.
    // 반대 방향(토큰이 이 컨트랙트의 주소를 아는 것)만 배포 순서상 뒤여서
    // `PointToken.setMarket` 이 필요합니다 (`PointToken.sol` 상단 주석).
    //
    //     ① PointToken 배포            constructor(minter)
    //     ② PredictionMarket 배포       constructor(token, admin, relayer)   ← 여기
    //     ③ token.setMarket(마켓주소)    민터만 · 1회만
    // ─────────────────────────────────────────────────────────────

    /// @dev 포인트 원장. 예치·배당·소각을 이 주소에 요청합니다.
    address private immutable _token;

    /// @dev 관리자 직접 전송 경로(`createEvent`·`settle`·`cancel`)의 허용 주소.
    address private immutable _admin;

    /// @dev 릴레이어 대납 경로(`placeBetBatch`·`claimFor`·`withdrawFor`)의 허용 주소.
    address private immutable _relayer;

    /// @dev 0 주소를 권한·의존 대상으로 지정. 배포 인자 검증 전용입니다.
    error ZeroAddress();

    /// @param token_ `PointToken` 주소. 이 컨트랙트보다 먼저 배포됩니다.
    /// @param admin_ 관리자 지갑 (`CHAIN_ADMIN_PRIVATE_KEY`). 민터와 같은 계정입니다.
    /// @param relayer_ 릴레이어 지갑 (`CHAIN_RELAYER_PRIVATE_KEY`).
    constructor(address token_, address admin_, address relayer_) {
        if (token_ == address(0) || admin_ == address(0) || relayer_ == address(0)) {
            revert ZeroAddress();
        }

        _token = token_;
        _admin = admin_;
        _relayer = relayer_;
    }

    // ─────────────────────────────────────────────────────────────
    // 1. 관리자 직접 전송 — 셀렉터가 `-153` 과 일치해야 합니다.
    // ─────────────────────────────────────────────────────────────

    /// @notice 예측 이벤트를 생성합니다. **관리자만 호출할 수 있습니다** (`-176` 완료 기준).
    /// @dev 셀렉터 `0xb1dadca5`.
    ///
    ///      **표시 문자열은 올라오지 않습니다** (`-176` 완료 기준). 인자가 `metadataHash`
    ///      하나뿐인 것이 그 사실을 강제합니다 — 제목·설명·라벨은 백엔드 대기소
    ///      (`pending_event_metadata`)에 남고, 인덱서가 그것으로 해시를 재계산해 대조합니다
    ///      (`-178`). 즉 이 컨트랙트는 사람이 읽는 값을 **가질 수 없습니다.**
    ///
    ///      `block.timestamp` 로 마감을 판정합니다. 채굴자가 초 단위로 밀 수 있지만
    ///      마감이 분·시간 단위라 영향이 없습니다.
    ///
    /// @param metadataHash 제목·설명·라벨 배열·startsAt 을 직렬화한 해시. 표시 문자열은 올리지 않습니다.
    /// @param closesAt 온체인 마감 시각(유닉스 초). 화면 마감은 여기서 전역 여유 상수를 뺀 값입니다.
    /// @param optionCount 선택지 개수. 생성 로그에 실려 인덱서가 그만큼 행을 만듭니다.
    /// @param minAmount 최소 베팅액 (decimals 0 이므로 값이 곧 포인트 수).
    /// @param maxAmount 최대 베팅액.
    /// @return eventId 생성된 이벤트 식별자. 1부터 1씩 늘어납니다.
    ///         백엔드가 이 값을 `betting_events.chainEventId` 로 받습니다.
    function createEvent(
        bytes32 metadataHash,
        uint64 closesAt,
        uint8 optionCount,
        uint256 minAmount,
        uint256 maxAmount
    ) external returns (uint256 eventId) {
        if (msg.sender != _admin) revert NotAdmin();

        if (closesAt <= block.timestamp) revert InvalidClosesAt();
        if (optionCount < 2) revert InvalidOptionCount();
        if (minAmount == 0 || maxAmount < minAmount) revert InvalidBetRange();

        eventId = ++_eventCount;

        _events[eventId] = Event({
            metadataHash: metadataHash,
            closesAt: closesAt,
            optionCount: optionCount,
            minBet: minAmount,
            maxBet: maxAmount
        });

        // 저장한 값과 로그의 값이 같아야 합니다. 인덱서는 로그만 보고(ADR-0002),
        // 베팅 판정은 저장분을 보므로 둘이 어긋나면 화면과 체인이 다른 규칙을 씁니다.
        emit EventCreated(
            eventId,
            metadataHash,
            closesAt,
            optionCount,
            minAmount,
            maxAmount
        );
    }

    /// @notice 결과를 확정합니다.
    /// @dev 셀렉터 `0xf0d82e27`. 마감 이후 이벤트당 한 번만 가능하고
    ///      **되돌리는 함수는 존재하지 않습니다** (`-190` 완료 기준).
    function settle(uint256 eventId, uint8 winningOption) external {
        eventId;
        winningOption;
        _stub();
    }

    /// @notice 이벤트를 취소합니다.
    /// @dev 셀렉터 `0x40e58ee5`. 확정 이전에만 가능하고, 수수료 없이 전액 환불
    ///      대상으로 만듭니다 (`-190` 완료 기준).
    function cancel(uint256 eventId) external {
        eventId;
        _stub();
    }

    // ─────────────────────────────────────────────────────────────
    // 2. 릴레이어 대납 — 서명 기반
    // ─────────────────────────────────────────────────────────────

    /// @notice 서명 묶음을 받아 항목별로 검증하고 통과분만 예치합니다.
    /// @dev **한 건이 실패해도 배치를 되돌리지 않습니다.** 거절은 `BetRejected` 로 남기고
    ///      다음 항목으로 넘어갑니다 (`-184` 완료 기준). 그래서 이 함수 자체가 revert 하는
    ///      경우는 릴레이어 권한 실패뿐이어야 합니다.
    ///      묶음 편성 정책(건수·경과시간·만료 임박 제외)은 백엔드 릴레이어(`-186`)의 몫입니다.
    function placeBetBatch(BetRequest[] calldata requests) external {
        requests;
        _stub();
    }

    /// @notice 적중 배당 또는 취소 환불을 수령합니다.
    /// @dev 이벤트 상태에 따라 `PayoutClaimed` / `Refunded` 로 분기합니다.
    ///      중복 수령을 차단하고 **실패는 되돌립니다** — 배치가 아니라 개별 호출입니다 (`-195`).
    /// @param eventId 대상 이벤트.
    /// @param bettor 서명자. msg.sender 는 릴레이어입니다.
    function claimFor(
        uint256 eventId,
        address bettor,
        uint256 nonce,
        uint64 deadline,
        bytes calldata signature
    ) external {
        eventId;
        bettor;
        nonce;
        deadline;
        signature;
        _stub();
    }

    /// @notice 포인트를 소각해 인출을 개시합니다.
    /// @dev 서명·만료·논스·잔액을 검증한 뒤 소각하고 `Withdrawn` 을 발행합니다.
    ///      실패는 되돌립니다. 마켓이 소각 권한을 갖습니다 (`-198`).
    ///
    ///      `amount` 를 인자로 받으므로 **서명 payload 에 amount 가 포함되어야** 합니다 —
    ///      아니면 릴레이어가 금액을 바꿔 제출할 수 있습니다. 서명 구조는 `-154`·`-198`.
    function withdrawFor(
        address account,
        uint256 amount,
        uint256 nonce,
        uint64 deadline,
        bytes calldata signature
    ) external {
        account;
        amount;
        nonce;
        deadline;
        signature;
        _stub();
    }

    // ─────────────────────────────────────────────────────────────
    // 3. 조회
    // ─────────────────────────────────────────────────────────────

    /// @notice 논스가 이미 쓰였는지 봅니다.
    /// @dev 순서 조건이 없습니다 — 사용 여부만 판정합니다 (`-183` 완료 기준).
    ///      본문을 실제로 구현한 이유: `view` 인데 상태를 읽지 않으면 컴파일러가
    ///      `pure` 로 좁히라고 경고하고, `pure` 로 바꾸면 stateMutability 가 달라져
    ///      이 티켓이 커밋한 ABI 가 거짓이 됩니다. 비트 조회는 세 줄이고 애매함이 없습니다.
    /// @param account 서명자 주소.
    /// @param nonce 임의 고유값. 상위 248비트가 워드 위치, 하위 8비트가 워드 안 비트 위치입니다.
    function isNonceUsed(address account, uint256 nonce) external view returns (bool) {
        uint256 word = _nonceBitmap[account][nonce >> 8];
        uint256 bit = 1 << (nonce & 0xff);
        return word & bit != 0;
    }

    /// @notice 포인트 원장(`PointToken`) 주소.
    /// @dev 조회를 노출하는 이유는 **배포 스크립트가 권한 연결을 검증해야** 하기 때문입니다.
    ///      `-159` 가 세 값이 비어 있다는 사실을 출력으로만 남길 수 있었던 것을 대체합니다.
    function token() external view returns (address) {
        return _token;
    }

    /// @notice 관리자 경로(`createEvent`·`settle`·`cancel`)의 허용 주소.
    /// @dev `createEvent` 가 이 값으로 판정합니다 (`-176`).
    ///      `settle`·`cancel` 은 아직 스텁이라 검사가 없습니다 — `-190` 이 넣습니다.
    function admin() external view returns (address) {
        return _admin;
    }

    /// @notice 릴레이어 경로(`placeBetBatch`·`claimFor`·`withdrawFor`)의 허용 주소.
    /// @dev **아직 검사에 쓰이지 않습니다.** `onlyRelayer` 는 `-184`·`-195`·`-198` 이 넣습니다.
    function relayer() external view returns (address) {
        return _relayer;
    }

    // ─────────────────────────────────────────────────────────────
    // 4. 내부 — 서명 재사용 방지 (S15P21A503-183)
    // ─────────────────────────────────────────────────────────────

    /// @dev 논스를 소비합니다. 처음 쓰는 값이면 비트를 세우고 `true`,
    ///      이미 쓴 값이면 아무것도 바꾸지 않고 `false` 를 돌려줍니다.
    ///
    ///      **되돌리지 않는 이유**: 배치(`-184`)는 한 건이 실패해도 나머지를 살려야 합니다.
    ///      되돌려야 하는 호출자(`-195`·`-198`)가 결과가 `false` 일 때 직접 revert 합니다 —
    ///      `if (!_tryUseNonce(a, n)) revert NonceAlreadyUsed();` 한 줄입니다.
    ///      여기서 revert 하는 판을 따로 두면 같은 비트 연산이 두 벌이 됩니다.
    ///
    ///      **검사와 기록이 한 함수인 이유**: 워드를 한 번만 읽고 한 번만 씁니다.
    ///      나누면 호출자가 검사를 잊거나 같은 슬롯을 두 번 읽습니다.
    ///
    ///      비트 위치 계산(`>> 8`·`& 0xff`)은 `isNonceUsed` 와 **같은 식이어야 합니다.**
    ///      갈라지면 "썼다고 기록했는데 조회는 안 썼다고 답하는" 상태가 되고,
    ///      그것은 곧 서명 재사용이 뚫린 상태입니다.
    /// @param account 서명자 주소. `msg.sender`(릴레이어)가 아닙니다.
    /// @param nonce 임의 고유값. 상위 248비트가 워드 위치, 하위 8비트가 워드 안 비트 위치입니다.
    function _tryUseNonce(address account, uint256 nonce) private returns (bool) {
        uint256 word = nonce >> 8;
        uint256 bit = 1 << (nonce & 0xff);
        uint256 bits = _nonceBitmap[account][word];

        if (bits & bit != 0) {
            return false;
        }

        // 슬롯을 통째로 덮어쓰므로 원래 값에 얹습니다. `= bit` 로 쓰면
        // 같은 워드에 있던 논스 255개의 기록이 함께 지워집니다.
        _nonceBitmap[account][word] = bits | bit;
        return true;
    }

    // ─────────────────────────────────────────────────────────────

    /// @dev 미구현 표시. 상태를 한 번 쓰고 즉시 revert 합니다.
    ///
    ///      **상태를 쓰는 이유가 ABI 정확성입니다.** 본문이 `revert` 뿐이면 컴파일러가
    ///      "view/pure 로 좁힐 수 있다"(경고 2018) 고 알립니다. 그 말을 따르면
    ///      `stateMutability` 가 바뀌고, 그것은 **JSON ABI 의 일부**입니다.
    ///      `pure`·`view` 로 선언된 함수를 ethers 는 트랜잭션이 아니라 `eth_call` 로 보냅니다 —
    ///      즉 이 티켓이 커밋한 ABI 로 만든 목 어댑터가 틀리게 동작합니다.
    ///      쓰기 함수는 `nonpayable` 이어야 하므로 상태를 건드려 그 사실을 지킵니다.
    ///
    ///      후속 티켓이 본문을 채우면 이 함수는 사라집니다.
    function _stub() private {
        // 값이 바뀌지 않는 자기 대입. 새 슬롯을 만들지 않고 "쓰기" 로만 셉니다.
        _nonceBitmap[address(0)][0] = _nonceBitmap[address(0)][0];
        revert NotImplemented();
    }
}
