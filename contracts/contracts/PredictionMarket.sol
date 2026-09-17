// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.28;

/// @title IPointToken
/// @notice 이 컨트랙트가 `PointToken` 에게 시키는 일만 추린 최소 표면 (S15P21A503-184).
///
/// @dev **파일을 새로 만들지 않고 여기 둡니다.** 쓰는 곳이 `PredictionMarket` 뿐이고,
///      배포 대상이 아니라 호출 규약일 뿐입니다.
///
///      **필요해지는 시점에 하나씩 늘렸습니다.** `transfer`(배당·환불 지급)를 `-195` 가,
///      `burnFrom`(소각)을 `-198` 이 넣었습니다. 지금 다 적어 두면 "누가 무엇을 쓰는지" 가
///      흐려지고, 아직 아무도 부르지 않는 선언이 검증 없이 남습니다.
///
///      ✅ **`-198` 로 이 인터페이스는 완성됐습니다.** `PredictionMarket` 이 토큰에게 시키는
///      일이 더 없습니다 — 넣기(`transferFrom`) · 주기(`transfer`) · 없애기(`burnFrom`) ·
///      묻기(`balanceOf`) 넷이 전부입니다.
///
///      실제 구현은 `PointToken.sol` 이고, 세 함수 모두 **마켓만** 부를 수 있습니다.
///      연결(`setMarket`)은 배포 스크립트가 합니다 — `scripts/deploy-local.ts`.
interface IPointToken {
    function balanceOf(address account) external view returns (uint256);

    function transferFrom(address from, address to, uint256 value) external returns (bool);

    /// @dev 마켓 **자신의** 잔액에서 나갑니다. 예치금이 마켓 이름으로 들어와 있으므로
    ///      배당·환불 지급이 이 함수입니다 (`-195`).
    function transfer(address to, uint256 value) external returns (bool);

    /// @dev 사용자 잔액에서 **없앱니다.** 인출은 돈이 어디론가 옮겨 가는 것이 아니라
    ///      사라지는 것입니다 — 실제 지급은 오프체인이고 백엔드가 합니다 (`-199`).
    ///      그래서 `transfer` 가 아니라 이 함수입니다 (`-198`).
    function burnFrom(address from, uint256 amount) external;
}

/// @title PredictionMarket
/// @notice 예측 이벤트의 생성·참여·확정·정산을 담는 컨트랙트.
///
/// @dev **표면(ABI)은 S15P21A503-151 이 확정했고, 본문은 티켓별로 채워집니다.**
///      백엔드가 이 표면을 기다리느라 막혀 있어(`-177`·`-191`) 선언을 먼저 확정했습니다.
///
///        createEvent            → S15P21A503-176   ✅ 구현됨
///        비트맵 논스             → S15P21A503-183   ✅ 구현됨 (조회 `isNonceUsed` + 소비 `_tryUseNonce`)
///        placeBetBatch          → S15P21A503-184   ✅ 구현됨 (EIP-712 검증 + 예치)
///        settle · cancel        → S15P21A503-190   ✅ 구현됨 (종결 상태 + 풀 집계)
///        claimFor               → S15P21A503-195   ✅ 구현됨 (배당 지급 · 취소 환불)
///        withdrawFor            → S15P21A503-198   ✅ 구현됨 (서명 검증 + 소각)
///        previewOdds            → S15P21A503-316   ✅ 구현됨 (예상 배당 조회)
///        previewOddsMany        → S15P21A503-707   ✅ 구현됨 (배당 묶음 조회 · ADR-0017)
///
///      ⚠️ **`-316` 이 `-151` 이 확정한 표면을 처음으로 늘렸습니다.** 함수가 10개에서 11개가
///      되었고, `contracts/test/PredictionMarket.ts` §3 의 개수 고정을 함께 올렸습니다.
///      그 잠금은 *"조회용 헬퍼가 슬쩍 늘면 백엔드가 그것에 기대기 시작한다"* 를 막으려고
///      있었는데, 이번에는 **백엔드가 기대는 것이 목적**입니다 — `-317` 이 이 값을 내려줍니다.
///
///      ✅ **`-198` 로 스텁이 전부 사라졌습니다.** 쓰기 함수 6개가 모두 동작하므로
///      `_stub()` 과 `error NotImplemented()` 를 제거했습니다. 그것은 **ABI 변경**이라
///      `abi/PredictionMarket.json` 을 함께 다시 뽑았습니다 — 에러 목록에서 한 항목이 빠집니다.
///      함수·이벤트 표면은 `-151` 이 확정한 그대로입니다.
///
///      ✅ **`-183` 이 넘긴 논스 검증을 `-184` 가 닫았습니다.** `_tryUseNonce` 는 부르는
///      external 함수가 없어 테스트 없이 머지됐었습니다. `placeBetBatch` 가 첫 호출자가
///      되면서 `contracts/test/PredictionMarket.ts` §12 가
///      `docs/plan/blockchain/S15P21A503-183-bitmap-nonce.md` §3-3 의 일곱 가지를 전부 돕니다.
///
///      ✅ **`-184` 가 넘긴 풀 집계를 `-190` 이 닫았습니다.**
///      `EventSettled(…, totalPool, winnerPool, rake)` 의 세 값은 **베팅을 받는 자리에서
///      누적하지 않으면 나중에 계산할 수 없습니다** — 컨트랙트는 로그를 읽지 못하고,
///      참가자를 순회할 배열도 없습니다. `placeBetBatch` 의 통과 분기가 `_events[].totalPool`
///      과 `_optionPool` 을 함께 올리고, `settle` 이 그 두 값을 로그에 싣습니다.
///      `-184` 가 미룬 이유는 **검증할 수단이 없었기 때문입니다**(조회 함수를 늘릴 수 없고
///      읽는 함수도 없었습니다). `settle` 이 첫 독자가 되면서 `contracts/test/PredictionMarket.ts`
///      §13 이 집계를 `EventSettled` 로 직접 확인합니다.
///
///      **권한·의존 주소는 S15P21A503-173 이 채웠습니다.**
///      `token` · `admin` · `relayer` 를 담을 변수가 없어서 `-159`(로컬 배포)가 권한 연결을
///      못 했고, 그 항목이 `-173` 으로 이관됐습니다. 그때는 저장만 했고,
///      **`_admin` 으로 실제 판정하는 첫 함수가 `createEvent`(`-176`)입니다.**
///      `onlyRelayer` 와 토큰 호출은 `-184`(예치) · `-195`(지급) · `-198`(소각) 이 채웠고,
///      이제 세 주소 모두 실제 판정에 쓰입니다.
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
///      `-184` 가 그 도메인 아래에서 서명할 **구조체 타입**까지 확정했습니다.
///      `packages/shared/src/eip712.ts` 의 `BET_EIP712_TYPES` 와 같은 값입니다.
///
///          Bet(uint256 eventId,address bettor,uint8 optionIndex,uint256 amount,uint256 nonce,uint64 deadline)
///
///      `eip712Domain()` 같은 조회 함수는 여전히 노출하지 않습니다 — 부를 쪽이 없고,
///      테스트가 external 함수 10개를 고정하고 있습니다.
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
    // **이름과 번호가 공유 패키지 `packages/shared/src/reject-reasons.ts` 의 REJECT_REASONS 와
    // 한 글자도 다르지 않아야 합니다.** 그 파일이 화면 문구까지 들고 있는 원천입니다.
    //
    // ✅ **번호를 S15P21A503-184 가 확정했습니다.** `-151` 이 선언 순서를 임시로 잡아 두고
    //    "숫자 ↔ 문자열 매핑은 -184 가 정한다" 고 남겼던 항목입니다. 공유 패키지 표를 정본으로
    //    삼고 이쪽을 맞췄습니다 — 그 표가 합의 가이드 §4-5 이고 인덱서
    //    (`be/src/indexer/handlers/bet.ts`)가 `rejectReasonFromNumber` 로 그대로 조회하기
    //    때문입니다. 번호가 어긋나면 **에러 없이** failReason 에 UNKNOWN_REASON_n 이 쌓입니다.
    //
    // 이벤트 인자가 uint8 이라 이 재정렬로 ABI 는 바뀌지 않았습니다.
    //
    // 만료(DEADLINE_EXPIRED)가 여기 **있습니다.** `-151` 은 "체인에 도달하지 못한 건이라 거절
    // 로그가 없다" 고 적었지만, ADR-0006 §결과 3 이 `placeBetBatch` 에 만료 요청 거부를
    // 요구합니다. 거부한 사실을 로그로 남기지 않으면 그 항목은 흔적 없이 사라집니다.
    // 인덱서의 거절 처리는 `status === REJECTED` 로 멱등해서, 릴레이어가 이미 만료 처리한
    // 건에 이 로그가 도착해도 잔액이 두 번 복구되지 않습니다.
    //
    // 8·9(ALREADY_CLAIMED·NOTHING_TO_CLAIM)는 넣지 않습니다 — 수령 경로(`-195`) 전용이고
    // 그쪽은 배치가 아니라 revert 입니다.
    //
    // NONE 을 0 에 둔 이유: uint8 의 기본값이 0 이므로 "사유 없음" 이 기본이어야 합니다.
    // ─────────────────────────────────────────────────────────────
    enum RejectReason {
        NONE,
        SIGNATURE_INVALID,
        DEADLINE_EXPIRED,
        NONCE_ALREADY_USED,
        EVENT_NOT_OPEN,
        ALREADY_PARTICIPATED,
        AMOUNT_OUT_OF_RANGE,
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
    // 배당률 묶음 조회 항목 — S15P21A503-707 (ADR-0017).
    //
    // **두 배열(`uint256[]` + `uint8[]`)이 아니라 구조체 배열입니다.** 티켓 원문은 두 배열을
    // 제안했는데, 그러면 **길이가 어긋날 수 있어** 검증과 새 `error` 가 필요합니다. 구조체
    // 배열은 어긋남이 **구조적으로 불가능**해 검증도 에러도 없어도 됩니다 — ABI 표면이
    // 함수 하나만큼만 늘어납니다. `placeBetBatch` 가 이미 같은 모양을 받습니다.
    //
    // ABI 인코딩 비용도 구조체 쪽이 작습니다. `uint8[]` 도 원소마다 32바이트로 패딩되므로
    // 두 배열은 길이 워드가 하나 더 듭니다.
    // ─────────────────────────────────────────────────────────────
    struct OddsQuery {
        uint256 eventId;
        uint8 optionIndex;
    }

    // ─────────────────────────────────────────────────────────────
    // 도메인 이벤트 8종 — 이 티켓이 확정하는 핵심 산출물.
    //
    // 인덱서가 이 로그만 보고 DB 프로젝션을 만듭니다(ADR-0002: 인덱서가 단일 기록자).
    // 그래서 **프로젝션에 필요한 값이 로그에 전부 있어야** 합니다 — 나중에 조회로
    // 메꾸려 하면 재구축(replay)이 과거 상태를 복원할 수 없습니다.
    //
    // `indexed` 는 인덱서가 topic 으로 골라 받을 값에만 붙입니다.
    // 이벤트당 최대 3개이고, 금액·논스는 data 에 둡니다.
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

    /// @notice 누적 수수료를 회수했습니다.
    /// @dev `-557`([ADR-0012](../../docs/adr/0012-rake-sweep.md)). `to` 를 indexed 로 두어
    ///      수령 주소별로 걸러 볼 수 있게 합니다 — eventId 가 없어 다른 축이 없습니다.
    ///      `amount` 는 회수 직전의 `_sweepable` 전액이며, 부분 회수는 없습니다.
    event RakeSwept(address indexed to, uint256 amount);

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

    /// @dev 인출 금액이 0 입니다 (`-198`).
    ///
    ///      **0 을 통과시키면 되돌릴 수 없는 로그가 남습니다.** `burnFrom(account, 0)` 은
    ///      성공하고 `Withdrawn(account, 0, nonce)` 가 발행돼, `-199` 가 0 포인트짜리 인출
    ///      내역을 만들고 논스도 하나 소비됩니다. `claimFor` 가 `payout == 0` 을
    ///      `NothingToClaim` 으로 되돌리는 것과 같은 판단입니다.
    ///
    ///      릴레이어가 만들어 낼 수 있는 값은 아닙니다 — `amount` 는 서명 안에 있습니다.
    ///      막는 대상은 **0 이 서명 흐름까지 들어온 프론트·백엔드의 실수**입니다.
    error InvalidAmount();

    /// @dev 회수할 수수료가 없습니다 (`-557`).
    ///
    ///      **0 을 전송하고 로그를 남기지 않습니다.** `RakeSwept(to, 0)` 이 발행되면
    ///      "회수했다" 는 기록이 남는데 실제로는 아무 일도 없었던 것이 되고, 그 로그를
    ///      세는 쪽이 회수 횟수를 잘못 셉니다. `InvalidAmount` · `NothingToClaim` 과 같은
    ///      판단입니다 — **되돌릴 수 없는 로그를 0 으로 남기지 않습니다.**
    error NothingToSweep();

    // ─────────────────────────────────────────────────────────────
    // 상태
    // ─────────────────────────────────────────────────────────────

    /// @dev account → (논스 상위 248비트) → 256비트 워드.
    ///      논스 하나가 워드 하나의 비트 하나를 차지합니다. 순서 조건이 없어
    ///      만료로 버려진 값이 다음 요청을 막지 않습니다 (`-183` 완료 기준).
    mapping(address => mapping(uint256 => uint256)) private _nonceBitmap;

    // ─────────────────────────────────────────────────────────────
    // 이벤트의 생애 상태 — S15P21A503-190
    //
    // **한 축입니다.** `bool settled` · `bool cancelled` 두 개로 두면
    // `settled && cancelled` 라는 조합이 **타입 안에 존재하고**, 그것을 막는 것은 각 함수에
    // 넣은 검사뿐입니다. 즉 "확정과 취소는 상호 배타" 라는 불변식이 타입이 아니라 코드
    // 규율에 얹힙니다 — 나중에 상태를 세우는 세 번째 경로가 생기면 한쪽만 세워도 컴파일됩니다.
    // enum 이면 그 조합을 **표현할 수조차 없습니다.**
    //
    // 그리고 검사도 하나 줄어듭니다 — `_checkBet` 이 `state != OPEN` 한 줄로 끝납니다.
    // bool 두 개였다면 "왜 `cancelled` 만 보고 `settled` 는 안 보는가" 를 설명해야 했습니다.
    //
    // **`CLOSED` 를 넣지 않습니다.** DB 의 `BETTING_EVENT_STATUSES` 는 4종이지만
    // `packages/shared/src/statuses.ts` 가 적어 둔 대로 `CLOSED` 는 **체인 로그가 없는 유일한
    // 상태**입니다 — `closesAt` 과 `block.timestamp` 의 비교로 파생되므로, 컨트랙트가
    // 저장하면 누군가 이벤트마다 전이 함수를 불러 줘야 합니다.
    // 이 enum 은 DB 상태 목록의 **부분집합이고 1:1 대응이 아닙니다.**
    //
    // `OPEN` 이 0 이어야 합니다. 구조체의 기본값이 0 이므로 `createEvent` 가 무엇을 넣든
    // 새 이벤트는 열린 상태로 태어납니다.
    // ─────────────────────────────────────────────────────────────
    enum EventState {
        OPEN,
        SETTLED,
        CANCELLED
    }

    // ─────────────────────────────────────────────────────────────
    // 이벤트 장부 — S15P21A503-176 이 정하고 `-190` 이 늘렸습니다.
    //
    // `-176` 은 **`createEvent` 가 쓰는 값만** 담았습니다. 정산 결과와 풀 집계를 미룬 이유는
    // "그 값의 모양은 그것을 구현하는 티켓이 정하는 편이 낫다(`-184`·`-190`)" 였습니다.
    // `-190` 이 세 개를 더했고, **셋 다 그 시점에 기록하지 않으면 영영 복원할 수 없는 값**입니다
    // (컨트랙트는 로그를 읽지 못합니다).
    //
    //   winningOptionIndex  settle 이 기록. `-195` 가 적중을 판정할 유일한 근거
    //   state               종결 상태. "이벤트당 한 번" 과 상호 배타의 근거
    //   totalPool           placeBetBatch 가 누적. EventSettled 에 실립니다
    //
    // `winningOptionIndex`·`state` 를 `optionCount` 옆에 둔 것은 **슬롯을 늘리지 않기**
    // 위해서입니다 — `closesAt`(64) + `optionCount`(8) + `winningOptionIndex`(8) +
    // `state`(8, enum 은 uint8 로 저장) 가 한 슬롯(256)에 들어갑니다.
    //
    // **구조체를 통째로 내보내는 조회 함수는 없습니다.** `contracts/test/PredictionMarket.ts` 의
    // "external 함수는 계획한 11개뿐이다" 가 초과를 실패시킵니다. `public` 상태 변수도
    // getter 를 만들므로 쓰지 않습니다. 노출하지 않아도 되는 이유는 인덱서가 조회를 하지 않고
    // **로그만** 보기 때문입니다(ADR-0002). 같은 컨트랙트 안의 후속 함수는 직접 읽습니다.
    //
    // `-316`의 previewOdds는 배당률에 필요한 순풀과 선택지 풀만 공개합니다.
    // 이벤트 구조체 전체를 반환하지 않으며, 서버의 표시용 배당률 계산에 사용합니다.
    // ─────────────────────────────────────────────────────────────

    struct Event {
        bytes32 metadataHash;
        uint64 closesAt;
        uint8 optionCount;
        uint8 winningOptionIndex;
        EventState state;
        uint256 minBet;
        uint256 maxBet;
        uint256 totalPool;
    }

    /// @dev eventId → 이벤트. id 는 1부터이므로 0번 자리는 비어 있습니다.
    mapping(uint256 => Event) private _events;

    /// @dev eventId → optionIndex → 그 선택지에 걸린 합계. `winnerPool` 의 원천입니다 (`-190`).
    ///
    ///      **`totalPool` 을 이 표에서 순회해 더하지 않는 이유**: `optionCount` 는 최대 255
    ///      이고, 그러면 `settle` 의 가스가 선택지 개수에 비례합니다. 베팅 한 건당 저장소
    ///      쓰기를 하나 더 쓰는 편이 정산 쪽 상한을 예측 가능하게 만듭니다.
    mapping(uint256 => mapping(uint8 => uint256)) private _optionPool;

    // ─────────────────────────────────────────────────────────────
    // 참가 기록 — S15P21A503-184
    //
    // `amount != 0` 이 곧 "이 사람은 이 이벤트에 참가했다" 입니다. 그래서 중복 참가 판정
    // (ALREADY_PARTICIPATED)이 읽기 한 번으로 끝납니다. 별도 bool 을 두면 슬롯이 하나 늘고
    // 두 값이 어긋날 여지가 생깁니다 — `createEvent` 가 `minAmount == 0` 을 막으므로
    // (`InvalidBetRange`) 예치된 베팅의 금액은 절대 0 이 될 수 없습니다.
    //
    // `betting_events` 의 `@@unique([eventId, walletAddress])` 주석이 적어 둔
    // *"1인 1이벤트 1회 — 접수 시점에 걸린다(**컨트랙트 체크와 이중 방어**)"* 의 그 체크입니다.
    // 접수 API(`-185`)가 DB 에서 막고, 여기서 체인이 한 번 더 막습니다.
    //
    // `optionIndex` 를 함께 담는 이유는 `-195`(수령)가 "어디에 걸었는지" 를 알아야 하기
    // 때문입니다. 같은 쓰기에서 같이 남기지 않으면 나중에 복원할 수 없습니다 — 로그는
    // 컨트랙트가 읽지 못합니다.
    // ─────────────────────────────────────────────────────────────

    struct Bet {
        uint8 optionIndex;
        uint256 amount;
    }

    /// @dev eventId → 참가자 → 베팅. 없으면 `amount == 0` 입니다.
    mapping(uint256 => mapping(address => Bet)) private _bets;

    // ─────────────────────────────────────────────────────────────
    // 수령 기록 — S15P21A503-195
    //
    // **`_bets` 의 `amount` 를 0 으로 지워 대신하지 않습니다.** `amount != 0` 은 `-184` 가
    // "이 사람은 참가했다" 의 뜻으로 쓰고 있어서(`ALREADY_PARTICIPATED` 판정), 지우면 한 값이
    // 두 가지를 뜻하게 됩니다. 그러면 두 번째 수령의 답이 `NothingToClaim` 이 되어
    // **`AlreadyClaimed` 를 발생시키는 경로가 사라집니다** — 그 에러는 `-151` 이 ABI 에 못 박았고
    // 테스트가 셀렉터 `0x646cf558` 을 고정합니다.
    //
    // 사용자에게 "받을 게 없다" 와 "이미 받았다" 는 다른 말입니다. 앞의 것은 미적중이고
    // 뒤의 것은 지갑을 확인하라는 뜻입니다.
    // ─────────────────────────────────────────────────────────────

    /// @dev eventId → 참가자 → 수령 완료 여부. 중복 수령을 막는 유일한 근거입니다.
    mapping(uint256 => mapping(address => bool)) private _claimed;

    /// @dev 지금까지 만들어진 개수이자 마지막 id. **id 는 1부터 시작합니다.**
    ///      0 을 유효한 id 로 쓰면 `uint256` 의 기본값과 겹쳐 "없는 이벤트" 와
    ///      "0번 이벤트" 가 구분되지 않습니다. `betting_events` 의 BIGSERIAL 도 1부터입니다.
    ///      존재 판정은 `id != 0 && id <= _eventCount` 입니다 (`-184`·`-190` 이 씁니다).
    uint256 private _eventCount;

    // ─────────────────────────────────────────────────────────────
    // 회수 가능 잔액 — S15P21A503-557 ([ADR-0012](../../docs/adr/0012-rake-sweep.md))
    //
    // `settle` 이 뗀 수수료가 **꺼낼 경로 없이 이 컨트랙트에 쌓이던 것**을 해소합니다
    // (감사 `PM-01`). 정산마다 `rake` 만큼 오르고 `sweepRake` 가 0 으로 되돌립니다.
    //
    // **왜 "잔액 − 미지급 채무" 로 구하지 않는가.** 그러려면 미지급 채무 원장을 새로
    // 들여야 하고, 그 원장이 틀리면 **그대로 사용자 돈이 나갑니다.** 아래 부등식이
    // 원장 없이 같은 안전을 줍니다.
    //
    //     한 이벤트의 지급 총액
    //       = Σ floor(staked × netPool / winnerPool)
    //       ≤ netPool = totalPool − rake
    //
    // 즉 그 이벤트가 받은 예치금 중 **최소 `rake` 만큼은 어떤 경우에도 지급 대상이
    // 아닙니다.** 이벤트마다 성립하므로 합해도 성립합니다 —
    // **`마켓 잔액 ≥ Σ rake = _sweepable` 이 항상 참입니다.**
    //
    // 부등호는 실제로 더 벌어집니다. `claimFor` 가 `payout == 0` 으로 되돌린 적중자의
    // 예치금도 잔액에 남기 때문입니다. 넘치는 쪽이라 안전합니다.
    //
    // **여기 들어가지 않는 것** — 절사 먼지와 미수령 배당입니다. 먼지를 회수하려면
    // "이제 아무도 수령하지 않는다" 를 판정해야 하고, 그것은 수령 마감 시한이라는
    // 새 개념을 들여옵니다. 미수령 배당은 사용자 몫입니다. 둘 다 ADR-0012 가
    // 명시적으로 범위 밖에 두었습니다.
    //
    // `cancel` 은 `rake` 를 계산하지 않으므로 이 값을 건드리지 않습니다 — 취소는
    // 전액 환불이라는 `-190` 완료 기준이 여기서도 지켜집니다.
    // ─────────────────────────────────────────────────────────────

    /// @dev 관리자가 회수할 수 있는 누적 수수료. `settle` 만 올리고 `sweepRake` 만 내립니다.
    uint256 private _sweepable;

    // ─────────────────────────────────────────────────────────────
    // 적중자 없는 정산 — S15P21A503-557 ([ADR-0012](../../docs/adr/0012-rake-sweep.md))
    //
    // **무승부는 "선택지" 가 아니라 "승자가 없다" 입니다.** KBO 이벤트의 선택지는
    // `[원정팀, 홈팀]` 둘뿐이고, 무승부로 끝나면 **양쪽 다 틀립니다.** 그런데 `settle` 에
    // 넣을 수 있는 값이 0·1 뿐이라 그 사실을 표현할 방법이 없었습니다 — 관리자는 이기지
    // 않은 팀을 고르거나(배당이 잘못 나갑니다) 취소하거나(전액 환불) 둘 중 하나였습니다.
    //
    // **왜 255 가 안전한가 — 증명.** `optionCount` 는 `uint8` 이고 2 미만이면 되돌립니다
    // (`createEvent`). 베팅은 `optionIndex >= optionCount` 면 거절됩니다(`_rejectReason`).
    // 따라서 성립하는 베팅의 번호는 최대 `optionCount − 1 ≤ 254` 입니다.
    // **255 인 베팅은 어떤 이벤트에서도 존재할 수 없습니다.**
    //
    // 그래서 기존 산식이 그대로 맞습니다. 새 분기가 필요 없습니다.
    //
    //     _optionPool[eventId][255] == 0   (255 에 건 사람이 없으므로)
    //       → winnerPool == 0
    //       → _rake 가 totalPool 전체를 반환        (기존 "적중자 0명" 분기)
    //       → _sweepable += totalPool               (판돈 전체가 회수 대상)
    //       → claimFor 는 전원 NothingToClaim       (bet.optionIndex 는 254 이하)
    //
    // **왜 `optionCount` 를 쓰지 않는가.** 2지선다에서는 `2` 도 같은 성질을 갖지만, 그
    // 값의 뜻이 **이벤트마다 달라집니다** — 3지선다 이벤트에서 `2` 는 진짜 선택지입니다.
    // 관리자 생성 API 는 선택지를 2~255 개까지 허용하므로(`@ArrayMaxSize(255)`), 거기에
    // 무승부 의도로 `2` 를 보내면 **2번에 건 사람들이 배당을 받고 하우스는 5% 만 가져갑니다.
    // 에러 없이 조용히 틀립니다.** 고정 상수는 그 가능성이 구조적으로 없습니다.
    //
    // 🔴 **이 값에는 거울이 있습니다** — `packages/shared/src/settlement.ts` 의
    //    `NO_WINNER_OPTION_INDEX`. 백엔드가 `settle` 을 부를 때 넣는 값이고, 인덱서가
    //    이 값을 다시 `null` 로 되돌려 DB·API 에 기록합니다. `contracts` 는 `@app/shared`
    //    를 import 할 수 없어 두 벌이 됩니다. **한쪽만 고치면 무승부가 일반 정산으로
    //    조용히 처리됩니다.**
    // ─────────────────────────────────────────────────────────────

    /// @dev "적중자 없음" 을 뜻하는 예약 번호. 베팅 번호로는 나올 수 없습니다.
    uint8 private constant _NO_WINNER = type(uint8).max;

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

        // 뒤 세 필드는 기본값이지만 이름 있는 생성은 전부 적어야 합니다.
        // `-190` 이 더한 값들이고, 각각 `settle`(둘)과 `placeBetBatch`(하나)가 채웁니다.
        _events[eventId] = Event({
            metadataHash: metadataHash,
            closesAt: closesAt,
            optionCount: optionCount,
            minBet: minAmount,
            maxBet: maxAmount,
            winningOptionIndex: 0,
            state: EventState.OPEN,
            totalPool: 0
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

    /// @notice 결과를 확정합니다. **관리자만 호출할 수 있습니다.**
    /// @dev 셀렉터 `0xf0d82e27`. 마감 이후 이벤트당 한 번만 가능하고
    ///      **되돌리는 함수는 존재하지 않습니다** (`-190` 완료 기준).
    ///      `state` 를 `SETTLED` 에서 다른 값으로 바꾸는 대입이 이 컨트랙트에 없습니다.
    ///
    ///      **검사 순서에는 근거가 있습니다.**
    ///
    ///        ① 권한   → NotAdmin
    ///        ② 존재   → EventNotFound
    ///        ③ 취소됨 → AlreadyCancelled
    ///        ④ 확정됨 → AlreadySettled
    ///        ⑤ 마감 전 → EventNotClosed
    ///        ⑥ 범위   → InvalidOption
    ///
    ///      **③④ 가 ⑤ 보다 앞입니다.** 종결된 이벤트에 대한 답은 마감 여부와 무관하게 같아야
    ///      합니다 — 이미 확정된 이벤트에 `EventNotClosed` 가 나오면 호출자는 "기다리면 되는
    ///      상황" 으로 오해합니다.
    ///
    ///      **⑥ 이 마지막인 이유**는 그것만이 인자 자체의 문제이고, ①~⑤ 를 통과한 뒤에야
    ///      `optionCount` 를 신뢰할 수 있기 때문입니다(없는 이벤트의 `optionCount` 는 0 입니다).
    ///
    ///      **마감 경계는 같은 초부터 열립니다.** `_checkBet` 이 `block.timestamp >= closesAt`
    ///      을 "닫힘" 으로 보므로 그 경계를 그대로 뒤집었습니다. 두 함수가 다른 경계를 쓰면
    ///      아무도 걸 수 없고 확정도 안 되는 1초가 생깁니다.
    ///
    /// @param eventId 대상 이벤트. 1부터입니다.
    /// @param winningOption 적중 선택지. `optionCount` 범위 안이거나 `_NO_WINNER` 입니다.
    function settle(uint256 eventId, uint8 winningOption) external {
        if (msg.sender != _admin) revert NotAdmin();
        if (eventId == 0 || eventId > _eventCount) revert EventNotFound();

        Event storage betEvent = _events[eventId];

        if (betEvent.state == EventState.CANCELLED) revert AlreadyCancelled();
        if (betEvent.state == EventState.SETTLED) revert AlreadySettled();
        if (block.timestamp < betEvent.closesAt) revert EventNotClosed();

        // `_NO_WINNER` 만 범위 밖을 허용합니다 (`-557`). 그 값의 안전성 증명은 선언부에
        // 있습니다 — 요약하면 **255 인 베팅은 존재할 수 없어** 아래 `_optionPool` 조회가
        // 반드시 0 이 되고, 그 0 이 "적중자 없음" 의 기존 산식을 그대로 탑니다.
        if (
            winningOption != _NO_WINNER && winningOption >= betEvent.optionCount
        ) revert InvalidOption();

        betEvent.state = EventState.SETTLED;
        betEvent.winningOptionIndex = winningOption;

        uint256 totalPool = betEvent.totalPool;
        uint256 winnerPool = _optionPool[eventId][winningOption];

        // ── 수수료 ──
        //
        // **식과 그 근거는 `_rake` 에 있습니다.** `-195` 가 그리로 옮겼습니다 — `claimFor` 가
        // 지급액을 구할 때 같은 값이 필요한데 `rake` 는 로그로만 나가고 저장되지 않기
        // 때문입니다. 두 곳에 적으면 갈라지는 순간 **로그에 실린 배당 총액과 실제 지급 총액이
        // 달라집니다.**
        uint256 rake = _rake(totalPool, winnerPool);

        // 이 정산이 남긴 수수료를 회수 대상에 더합니다 (`-557`). **저장하는 유일한 자리**
        // 입니다 — `rake` 는 원래 로그로만 나갔고, 그래서 꺼낼 근거가 없었습니다.
        // 적중자 0명이면 `rake == totalPool` 이라 판돈 전체가 이 줄을 통과합니다.
        _sweepable += rake;

        emit EventSettled(eventId, winningOption, totalPool, winnerPool, rake);
    }

    /// @notice 이벤트를 취소합니다. **관리자만 호출할 수 있습니다.**
    /// @dev 셀렉터 `0x40e58ee5`. 확정 이전에만 가능하고, 수수료 없이 전액 환불
    ///      대상으로 만듭니다 (`-190` 완료 기준).
    ///
    ///      **마감 여부를 보지 않습니다.** 완료 기준에 시각 조건이 없고, KBO 의 취소는
    ///      마감 전후 양쪽에서 옵니다.
    ///
    ///        경기 시작 전 우천 취소                     → 마감 **전**
    ///        강우 노게임 (5이닝 이내 강우 취소)           → 마감 **후** (경기 진행 중 결정)
    ///
    ///      어느 한쪽으로 좁히면 실제로 일어나는 경우를 담지 못합니다. `EventNotClosed` 는
    ///      `settle` 에만 쓰입니다. `packages/shared/src/statuses.ts` 의 전이 표기
    ///      (`OPEN → CANCELLED` 가 따로 있는 것)도 같은 사실을 적어 두었습니다.
    ///
    ///      **수수료를 계산하지 않습니다.** 이 함수에 수수료가 등장하지 않는다는 것이
    ///      "수수료 없이 전액 환불 대상" 의 구현입니다. 예치금은 그대로 컨트랙트에 남고
    ///      실제 환불 지급은 `-195`(`claimFor` → `Refunded`)입니다.
    ///
    /// @param eventId 대상 이벤트. 1부터입니다.
    function cancel(uint256 eventId) external {
        if (msg.sender != _admin) revert NotAdmin();
        if (eventId == 0 || eventId > _eventCount) revert EventNotFound();

        Event storage betEvent = _events[eventId];

        if (betEvent.state == EventState.SETTLED) revert AlreadySettled();
        if (betEvent.state == EventState.CANCELLED) revert AlreadyCancelled();

        betEvent.state = EventState.CANCELLED;

        emit EventCancelled(eventId);
    }

    /// @notice 누적된 수수료를 지정한 주소로 회수합니다. **관리자만 호출할 수 있습니다.**
    /// @dev `-557`([ADR-0012](../../docs/adr/0012-rake-sweep.md)). 감사 `PM-01` 이 지적한
    ///      *"마켓에 쌓이는 돈을 꺼낼 경로가 없다"* 를 해소하는 유일한 함수입니다.
    ///
    ///      **사용자 몫에는 닿지 않습니다.** 옮기는 금액은 `_sweepable` 전액이고, 그 값은
    ///      `settle` 이 뗀 수수료만 누적한 것입니다. 왜 그것이 항상 안전한지는
    ///      `_sweepable` 선언부의 부등식에 있습니다. 미수령 배당·환불·절사 먼지는
    ///      **이 함수가 건드릴 수 없습니다** — 애초에 세지 않았기 때문입니다.
    ///
    ///      **수령 주소를 인자로 받습니다.** 배포 시점에 `immutable` 로 박지 않은 이유는
    ///      회수 지갑을 잃어버렸을 때 **이미 회수한 포인트까지 함께 묶이기** 때문입니다 —
    ///      이 함수가 없애려던 상황과 같은 모양이 됩니다. 대신 주소를 사람이 손으로 치지
    ///      않도록 운영 설정(`CHAIN_TREASURY_ADDRESS`)에 두는 것이 ADR-0012 의 결론입니다.
    ///
    ///      **effects 를 먼저 씁니다.** `_sweepable = 0` 이 `transfer` 앞에 옵니다.
    ///      `PointToken` 은 사용자 코드를 부르지 않아 재진입 경로가 없지만, 순서를 지키는
    ///      편이 쌉니다 — `claimFor` 와 같은 판단입니다.
    ///
    ///      **부분 회수가 없습니다.** 금액을 인자로 받으면 "얼마나 남았는지" 를 밖에서
    ///      알아야 하는데 그 조회 수단이 없고, 잘못 넣으면 남은 값이 조용히 어긋납니다.
    ///      전액만 허용하면 `RakeSwept` 하나로 그 시점의 누적액이 그대로 기록됩니다.
    ///
    /// @param to 수령 주소. 관리자·릴레이어와 별개인 전용 회수 지갑입니다 (ADR-0012 §결정 3).
    function sweepRake(address to) external {
        if (msg.sender != _admin) revert NotAdmin();
        if (to == address(0)) revert ZeroAddress();

        uint256 amount = _sweepable;
        if (amount == 0) revert NothingToSweep();

        _sweepable = 0;
        IPointToken(_token).transfer(to, amount);

        emit RakeSwept(to, amount);
    }

    // ─────────────────────────────────────────────────────────────
    // 2. 릴레이어 대납 — 서명 기반
    // ─────────────────────────────────────────────────────────────

    /// @notice 서명 묶음을 받아 항목별로 검증하고 통과분만 예치합니다.
    /// @dev **한 건이 실패해도 배치를 되돌리지 않습니다.** 거절은 `BetRejected` 로 남기고
    ///      다음 항목으로 넘어갑니다 (`-184` 완료 기준). 그래서 이 함수 자체가 revert 하는
    ///      경우는 릴레이어 권한 실패뿐이어야 합니다.
    ///      묶음 편성 정책(건수·경과시간·만료 임박 제외)은 백엔드 릴레이어(`-186`)의 몫입니다.
    ///
    ///      **왜 revert 가 아니라 로그인가 — 가스 문제가 아닙니다.**
    ///      접수(`-185`)는 잔액을 **먼저 깎고** 요청을 대기열에 넣습니다. 거절이 로그로
    ///      나오지 않으면 인덱서(`be/src/indexer/handlers/bet.ts`)가 그 사실을 알 수 없고,
    ///      **깎인 포인트를 되돌려 줄 자리가 사라집니다.**
    ///
    ///      **검사 순서에는 근거가 있습니다.**
    ///
    ///        ① 서명   → SIGNATURE_INVALID(1)
    ///        ② 만료   → DEADLINE_EXPIRED(2)
    ///        ③ 논스   → NONCE_ALREADY_USED(3)
    ///        ④ 이벤트 → EVENT_NOT_OPEN(4)
    ///        ⑤ 중복   → ALREADY_PARTICIPATED(5)
    ///        ⑥ 금액   → AMOUNT_OUT_OF_RANGE(6)
    ///        ⑦ 잔액   → INSUFFICIENT_BALANCE(7)
    ///
    ///      **① 이 맨 앞인 이유는 가스가 아니라 신뢰입니다.** 서명을 확인하기 전의 `bettor`
    ///      는 릴레이어가 적어 넣은 값일 뿐입니다. ① 을 먼저 통과시키면 ②~⑦ 의 거절 로그가
    ///      전부 **서명으로 확인된 주소**를 싣게 됩니다. 확인되지 않은 주소를 싣는 로그는
    ///      `SIGNATURE_INVALID` 하나뿐입니다.
    ///
    ///      **② 가 ③ 보다 앞입니다.** 만료된 서명은 논스를 소비시키지 않습니다 — 어차피 다시
    ///      쓸 수 없는 서명이고, 소비시키면 "쓴 적 없는 논스가 사용됨으로 보이는" 상태가 됩니다.
    ///
    ///      **③ 이 ④~⑦ 보다 앞입니다.** 서명이 진짜이고 만료도 아니면 그 요청은 이 자리에서
    ///      결론이 납니다 — 통과든 거절이든. 논스를 여기서 소비해야 같은 서명이 두 번 판정되지
    ///      않습니다. 두 번 판정되면 `BetRejected` 가 두 번 나오고 인덱서가 같은 행을 두 번 봅니다.
    ///
    ///      **⑦ 을 우리가 먼저 검사하는 것이 필수입니다.** `PointToken._transfer` 는 잔액이
    ///      모자라면 `InsufficientBalance()` 로 **되돌립니다.** 그러면 배치 전체가 되돌아가
    ///      완료 기준("한 건이 실패해도 되돌리지 않는다")이 깨집니다. 먼저 확인해야 그 revert
    ///      가 발생할 수 없습니다.
    ///
    ///      ✅ **통과 분기가 풀 집계를 누적합니다** (`-190`). `settle` 이 그 값을 읽습니다.
    function placeBetBatch(BetRequest[] calldata requests) external {
        // 이 함수의 유일한 revert 입니다. 권한이 없으면 배치가 성립할 수 없으므로
        // 항목별 거절로 다룰 수 없습니다.
        if (msg.sender != _relayer) revert NotRelayer();

        // 도메인 분리자는 **배치당 한 번만** 계산합니다. 항목마다 계산해도 값이 같습니다.
        bytes32 domainSeparator = _domainSeparator();

        for (uint256 i = 0; i < requests.length; i++) {
            BetRequest calldata request = requests[i];

            // ── ① 서명 ──
            //
            // 0 주소를 먼저 봅니다. `ecrecover` 도 실패하면 `address(0)` 을 돌려주므로,
            // 그 검사가 없으면 "복원 실패" 와 "0 주소가 서명자" 가 같은 값이 되어 통과합니다.
            //
            // **이 한 줄의 로그만 서명으로 확인되지 않은 `bettor` 를 싣습니다.** 그래도 남기는
            // 이유는 완료 기준이 "거절 로그를 남긴 뒤 다음 항목으로" 이기 때문입니다 —
            // 조용히 건너뛰면 그 항목은 흔적 없이 사라지고, 접수 건은 만료될 때까지
            // 대기 상태로 남습니다. 인덱서가 `(bettor, nonce)` 로 **대기 중인 접수 건을
            // 찾지 못하면 건너뛰므로**(`bet.ts` 의 `findBet`), 아무 주소나 실어도 남의 행이
            // 바뀌지는 않습니다.
            if (
                request.bettor == address(0) ||
                _recoverBetSigner(domainSeparator, request) != request.bettor
            ) {
                emit BetRejected(request.bettor, request.nonce, uint8(RejectReason.SIGNATURE_INVALID));
                continue;
            }

            // ── ② 만료 ── ADR-0006 §결과 3 이 요구한 검사입니다.
            //
            // 받아들이면 릴레이어가 이미 만료 처리해 잔액을 복구한 건에 온체인 차감이
            // 겹쳐 **포인트가 새로 생겨납니다.**
            if (block.timestamp > request.deadline) {
                emit BetRejected(request.bettor, request.nonce, uint8(RejectReason.DEADLINE_EXPIRED));
                continue;
            }

            // ── ③ 논스 ── 여기부터 이 서명은 소비됐습니다. 아래 어느 분기로 가든 다시 쓸 수 없습니다.
            if (!_tryUseNonce(request.bettor, request.nonce)) {
                emit BetRejected(request.bettor, request.nonce, uint8(RejectReason.NONCE_ALREADY_USED));
                continue;
            }

            uint8 reason = _checkBet(request);
            if (reason != uint8(RejectReason.NONE)) {
                emit BetRejected(request.bettor, request.nonce, reason);
                continue;
            }

            // ── 통과 ── 상태를 먼저 쓰고 외부 호출을 나중에 합니다(checks-effects-interactions).
            _bets[request.eventId][request.bettor] = Bet({
                optionIndex: request.optionIndex,
                amount: request.amount
            });

            // 풀 집계 (`-190`). **거절 분기에는 없습니다** — 예치되지 않은 금액이 풀에 들어가면
            // 지급 총액이 컨트랙트 잔액을 넘어섭니다. `_bets` 를 쓰는 자리와 정확히 같은
            // 지점에 두어 예치와 집계가 갈라질 수 없게 합니다.
            // 오버플로는 Solidity 0.8 의 기본 checked 연산이 막습니다.
            _events[request.eventId].totalPool += request.amount;
            _optionPool[request.eventId][request.optionIndex] += request.amount;

            // 되돌 수 있는 두 경우(잔액 부족·0 주소 수신)를 위에서 이미 막았으므로
            // 이 호출은 배치를 되돌리지 않습니다. 반환값은 항상 true 이거나 revert 입니다.
            IPointToken(_token).transferFrom(request.bettor, address(this), request.amount);

            emit BetPlaced(
                request.eventId,
                request.bettor,
                request.optionIndex,
                request.amount,
                request.nonce
            );
        }
    }

    /// @notice 적중 배당 또는 취소 환불을 수령합니다.
    /// @dev 이벤트 상태에 따라 `Claimed` / `Refunded` 로 분기합니다.
    ///      중복 수령을 차단하고 **실패는 되돌립니다** — 배치가 아니라 개별 호출입니다 (`-195`).
    ///
    ///      **`placeBetBatch` 와 정반대입니다.** 저쪽은 한 건이 실패해도 로그만 남기고
    ///      넘어가야 했습니다 — 접수 시 이미 잔액을 깎았기 때문에 거절 사실이 로그로 나오지
    ///      않으면 되돌려 줄 자리가 사라집니다. 수령에는 그런 선지급이 없습니다. 실패하면
    ///      **아무 일도 일어나지 않은 것이 정확한 결과**이고, 사용자는 그대로 다시 부르면 됩니다.
    ///
    ///      **검사 순서에는 근거가 있습니다.**
    ///
    ///        ① 권한   → NotRelayer
    ///        ② 존재   → EventNotFound
    ///        ③ 서명   → InvalidSignature
    ///        ④ 만료   → SignatureExpired
    ///        ⑤ 논스   → NonceAlreadyUsed
    ///        ⑥ 중복   → AlreadyClaimed
    ///        ⑦ 금액   → NothingToClaim
    ///
    ///      **③ 이 ④⑤ 보다 앞인 이유는 `placeBetBatch` 와 같습니다.** 서명으로 확인되기 전의
    ///      `bettor` 는 릴레이어가 적어 넣은 값일 뿐입니다. ⑤ 를 먼저 두면 **아무나 남의 주소로
    ///      논스를 소비시킬 수 있습니다** — 그 계정의 진짜 서명이 나중에 거부됩니다.
    ///
    ///      **⑤ 의 논스는 성공할 때만 소비됩니다.** 배치와 달리 아래 어느 검사가 실패해도
    ///      트랜잭션 전체가 되돌아가므로 비트도 함께 풀립니다. 그래서 **일시적 실패는 같은
    ///      서명으로 재시도할 수 있습니다** — 릴레이어(`-196`)가 이 성질에 기댑니다.
    ///      그럼에도 논스가 필요한 이유는 성공한 수령의 서명이 **다시 제출되는 것**을 막기
    ///      위해서입니다. ⑥ 이 이미 막지만, 두 방어는 서로 다른 것을 봅니다 — ⑤ 는 서명,
    ///      ⑥ 은 사람입니다. 같은 사람이 새 서명으로 두 번 수령하는 것은 ⑥ 만 막습니다.
    ///
    /// @param eventId 대상 이벤트.
    /// @param bettor 서명자. msg.sender 는 릴레이어입니다.
    /// @param nonce 순서 없는 비트맵 논스. 베팅과 같은 비트맵을 씁니다 — 계정별로 하나입니다.
    /// @param deadline 유닉스 초. 이 시각을 지난 서명은 거부합니다.
    /// @param signature EIP-712 `Claim` 서명. `packages/shared` 의 `CLAIM_EIP712_TYPES`.
    function claimFor(
        uint256 eventId,
        address bettor,
        uint256 nonce,
        uint64 deadline,
        bytes calldata signature
    ) external {
        // ── ① 권한 ──
        if (msg.sender != _relayer) revert NotRelayer();

        // ── ② 존재 ── 없는 이벤트의 `optionCount`·`state` 는 0 이라, 이 검사가 없으면
        // 0번 이벤트가 "OPEN 인 이벤트" 처럼 읽힙니다.
        if (eventId == 0 || eventId > _eventCount) revert EventNotFound();

        // ── ③ 서명 ──
        //
        // 0 주소를 함께 봅니다. `ecrecover` 도 실패하면 `address(0)` 을 돌려주므로,
        // 그 검사가 없으면 "복원 실패" 와 "0 주소가 서명자" 가 같은 값이 되어 통과합니다.
        if (
            bettor == address(0) ||
            _recoverSigner(
                _domainSeparator(),
                keccak256(abi.encode(_CLAIM_TYPEHASH, eventId, bettor, nonce, deadline)),
                signature
            ) !=
            bettor
        ) revert InvalidSignature();

        // ── ④ 만료 ── 경계는 `placeBetBatch` 와 같습니다 (`deadline` 그 초까지 유효).
        if (block.timestamp > deadline) revert SignatureExpired();

        // ── ⑤ 논스 ──
        if (!_tryUseNonce(bettor, nonce)) revert NonceAlreadyUsed();

        // ── ⑥ 중복 수령 ──
        if (_claimed[eventId][bettor]) revert AlreadyClaimed();

        Event storage betEvent = _events[eventId];
        Bet storage bet = _bets[eventId][bettor];

        // ── ⑦ 금액 ── `amount != 0` 이 곧 참가 기록입니다 (`_bets` 주석).
        uint256 staked = bet.amount;
        if (staked == 0) revert NothingToClaim();

        // ── 취소: 원금 그대로 ──
        //
        // 수수료를 떼지 않습니다 (`-190` 완료 기준 "수수료 없이 전액 환불"). `cancel` 이
        // 수수료를 계산하지 않은 것과 짝입니다 — 이 분기에 `_rake` 가 등장하지 않는다는
        // 사실이 그 구현입니다. 적중 여부도 보지 않습니다. 결과가 없으므로 적중이 없습니다.
        if (betEvent.state == EventState.CANCELLED) {
            _claimed[eventId][bettor] = true;
            IPointToken(_token).transfer(bettor, staked);

            emit Refunded(eventId, bettor, staked);
            return;
        }

        // 아직 결과가 없으면 받을 것도 없습니다. 되돌리므로 논스도 함께 풀립니다 —
        // 정산 뒤에 같은 서명으로 다시 부르면 됩니다.
        if (betEvent.state != EventState.SETTLED) revert NothingToClaim();

        // 미적중. **적중자 0명(`winnerPool == 0`)인 정산도 전원 이 줄에서 걸러집니다** —
        // 아무도 적중 선택지에 걸지 않았으므로 이 조건을 통과하는 사람이 없습니다.
        // 그래서 아래 나눗셈에 0 이 들어올 수 없습니다.
        if (bet.optionIndex != betEvent.winningOptionIndex) revert NothingToClaim();

        uint256 totalPool = betEvent.totalPool;
        uint256 winnerPool = _optionPool[eventId][betEvent.winningOptionIndex];

        // ── 배당 산식 ──
        //
        //     netPool = totalPool - rake
        //     payout  = floor(staked * netPool / winnerPool)
        //
        // 인덱서가 로그를 받아 계산하는 식과 **같아야 합니다**
        // (`be/src/indexer/handlers/settle.ts`, `packages/test-vectors/payout/settlement.json`).
        // 다르면 화면에 뜬 금액과 지갑에 들어온 금액이 어긋납니다.
        //
        // **곱셈이 먼저입니다.** `staked * (netPool / winnerPool)` 로 쓰면 비율을 먼저 내림해
        // 대부분의 배분에서 0 이 나옵니다. 나눗셈은 마지막 한 번뿐이어야 합니다.
        //
        // 내림으로 남는 먼지(dust)는 컨트랙트에 남습니다. 공용 벡터 시나리오 2 가
        // 그 경우(9500 중 9499 지급, 1 잔여)를 못 박아 두었습니다.
        //
        // `winnerPool >= staked > 0` 이므로 0 나눗셈이 없습니다 — 이 줄에 닿았다는 것은
        // 이 사람이 적중 선택지에 `staked` 를 걸었다는 뜻이고, 그 금액이 `winnerPool` 에
        // 들어 있습니다.
        uint256 payout = (staked * (totalPool - _rake(totalPool, winnerPool))) / winnerPool;

        // 적중했는데 0 이 되는 경우(`totalPool` 이 너무 작아 `netPool` 이 0)는 되돌립니다.
        // 0 을 보내고 `Claimed(…, 0)` 을 남기면 인덱서가 **"0 포인트를 수령 완료"** 로
        // 기록해 사용자가 다시 시도할 수 없게 됩니다. 실제 `minBet` 은 수천 단위라
        // 도달하지 않지만, 도달했을 때의 답은 "받을 것이 없다" 가 맞습니다.
        if (payout == 0) revert NothingToClaim();

        // 상태를 먼저 쓰고 외부 호출을 나중에 합니다(checks-effects-interactions).
        // `PointToken` 은 사용자 코드를 부르지 않아 재진입 경로가 없지만, 순서를 지키는
        // 편이 쌉니다.
        _claimed[eventId][bettor] = true;
        IPointToken(_token).transfer(bettor, payout);

        emit Claimed(eventId, bettor, payout);
    }

    /// @notice 포인트를 소각해 인출을 개시합니다.
    /// @dev 서명·만료·논스·잔액을 검증한 뒤 소각하고 `Withdrawn` 을 발행합니다.
    ///      실패는 되돌립니다. 마켓이 소각 권한을 갖습니다 (`-198`).
    ///
    ///      `amount` 를 인자로 받으므로 **서명 payload 에 amount 가 포함되어야** 합니다 —
    ///      아니면 릴레이어가 금액을 바꿔 제출할 수 있습니다. 서명 구조는 `-154`·`-198`.
    ///
    ///      ---
    ///      **검사 순서** — `claimFor` 와 같은 규칙입니다.
    ///
    ///        ① 권한   → NotRelayer
    ///        ② 서명   → InvalidSignature
    ///        ③ 만료   → SignatureExpired
    ///        ④ 논스   → NonceAlreadyUsed
    ///        ⑤ 금액   → InvalidAmount
    ///        ⑥ 잔액   → InsufficientBalance
    ///
    ///      **② 가 ③④ 보다 앞인 이유는 `claimFor` 와 같습니다.** 서명으로 확인되기 전의
    ///      `account` 는 릴레이어가 적어 넣은 값일 뿐입니다. ④ 를 먼저 두면 **아무나 남의
    ///      주소로 논스를 소비시킬 수 있습니다** — 그 계정의 진짜 서명이 나중에 거부됩니다.
    ///
    ///      **이벤트 존재 검사가 없습니다.** 인출에는 `eventId` 가 없습니다. 이 함수가 보는
    ///      것은 계정과 잔액뿐이고, 그래서 `_events`·`_bets` 를 한 번도 읽지 않습니다.
    ///
    ///      ---
    ///      **재사용 방어가 논스 한 겹뿐입니다.** `claimFor` 는 논스 + `_claimed` 두 겹이었는데,
    ///      그것은 수령이 **이벤트당 한 번**이기 때문입니다. 인출에는 그 상한이 없습니다 —
    ///      잔액이 남아 있으면 몇 번이든 빼는 것이 정상입니다. 따라서 같은 서명의 재제출을
    ///      막는 것은 논스뿐이고, **`-199` 는 인출마다 새 논스를 발급해야 합니다**
    ///      (`packages/shared/src/nonce.ts`).
    ///
    ///      논스는 성공할 때만 남습니다. 아래 어느 검사가 실패해도 트랜잭션 전체가 되돌아가
    ///      비트도 함께 풀리므로, 일시적 실패는 같은 서명으로 재시도할 수 있습니다.
    /// @param account 서명자. msg.sender 는 릴레이어입니다.
    /// @param amount 소각할 포인트. **사용자가 정하는 값이라 서명 안에 들어 있습니다.**
    /// @param nonce 순서 없는 비트맵 논스. 베팅·수령과 같은 비트맵을 씁니다 — 계정별로 하나입니다.
    /// @param deadline 유닉스 초. 이 시각을 지난 서명은 거부합니다.
    /// @param signature EIP-712 `Withdraw` 서명. `packages/shared` 의 `WITHDRAW_EIP712_TYPES`.
    function withdrawFor(
        address account,
        uint256 amount,
        uint256 nonce,
        uint64 deadline,
        bytes calldata signature
    ) external {
        // ── ① 권한 ──
        if (msg.sender != _relayer) revert NotRelayer();

        // ── ② 서명 ──
        //
        // 0 주소를 함께 봅니다. `ecrecover` 도 실패하면 `address(0)` 을 돌려주므로,
        // 그 검사가 없으면 "복원 실패" 와 "0 주소가 서명자" 가 같은 값이 되어 통과합니다.
        if (
            account == address(0) ||
            _recoverSigner(
                _domainSeparator(),
                keccak256(abi.encode(_WITHDRAW_TYPEHASH, account, amount, nonce, deadline)),
                signature
            ) !=
            account
        ) revert InvalidSignature();

        // ── ③ 만료 ── 경계는 `placeBetBatch`·`claimFor` 와 같습니다 (그 초까지 유효).
        if (block.timestamp > deadline) revert SignatureExpired();

        // ── ④ 논스 ──
        if (!_tryUseNonce(account, nonce)) revert NonceAlreadyUsed();

        // ── ⑤ 금액 ── 0 을 통과시키면 남는 것이 되돌릴 수 없는 로그입니다 (`InvalidAmount` 주석).
        if (amount == 0) revert InvalidAmount();

        // ── ⑥ 잔액 ──
        //
        // ⚠️ **이 검사는 의도적인 중복입니다.** `PointToken.burnFrom` 도 잔액이 모자라면
        //    자기 `InsufficientBalance()` 로 되돌리고, 커스텀 에러는 셀렉터로만 구분되므로
        //    두 revert 는 호출자 입장에서 **완전히 같은 값**입니다. 즉 이 줄을 지워도
        //    어떤 테스트도 깨지지 않습니다.
        //
        //    그럼에도 두는 이유는 둘입니다. 티켓(`-198`) 완료 기준이 "서명·만료·논스·잔액을
        //    검증한 뒤" 라고 네 검사를 나열하고, 이 함수를 읽는 사람이 그 넷을 한자리에서
        //    봐야 합니다. 그리고 `PointToken` 이 에러 이름을 바꾸면 이 컨트랙트가 선언한
        //    `InsufficientBalance` 가 아무도 던지지 않는 선언이 됩니다.
        //
        //    `-184` 가 같은 검사를 넣은 이유는 달랐습니다 — 배치 전체가 되돌아가는 것을
        //    막기 위해서였고, 거기서는 지우면 완료 기준이 실제로 깨집니다.
        if (IPointToken(_token).balanceOf(account) < amount) revert InsufficientBalance();

        // 상태를 먼저 쓰고 외부 호출을 나중에 합니다(checks-effects-interactions).
        // 이 함수가 쓰는 상태는 논스뿐이고 ④ 에서 이미 썼습니다.
        //
        // **`emit` 은 `burnFrom` 뒤입니다.** 소각이 되돌면 로그도 함께 사라져야 합니다 —
        // 인덱서가 근거로 삼는 것이 이 로그이고, `-199` 는 이것을 "소각 확정" 으로 읽습니다.
        IPointToken(_token).burnFrom(account, amount);

        emit Withdrawn(account, amount, nonce);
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
    /// @dev 세 함수 모두 이 값으로 판정합니다 — `createEvent`(`-176`) · `settle`·`cancel`(`-190`).
    function admin() external view returns (address) {
        return _admin;
    }

    /// @notice 릴레이어 경로(`placeBetBatch`·`claimFor`·`withdrawFor`)의 허용 주소.
    /// @dev `placeBetBatch` 가 이 값으로 판정합니다 (`-184`).
    ///      `claimFor`·`withdrawFor` 는 후속 티켓(`-195`·`-198`)이 넣습니다.
    function relayer() external view returns (address) {
        return _relayer;
    }

    /// @notice 현재 풀 기준 선택지별 예상 배당률의 분자와 분모를 조회합니다.
    /// @dev 사용자 베팅 여부와 금액에 독립적인 조회입니다 (S15P21A503-316).
    ///      서버는 floor(netPool * 10000 / optionPool)로 표시용 oddsBp를 계산합니다.
    ///      기존 _rake를 재사용하며 추가 베팅 금액을 풀에 가정하지 않습니다.
    ///      없는 이벤트·선택지, 취소, 정산 후 패배 선택지, 빈 풀·순풀 0은
    ///      revert 없이 (false, 0, 0)을 반환합니다. 이 값으로 사유를 구분할 수 없습니다.
    ///      available은 배당률 산정 가능 여부이며 개인 수령 가능 여부가 아닙니다.
    /// @param eventId 대상 온체인 이벤트 ID.
    /// @param optionIndex 적중을 가정할 선택지.
    /// @return available 산정 가능 여부. false이면 두 숫자는 사용하지 않습니다.
    /// @return netPool 수수료 차감 후 순풀. 원금 포함 배당률의 분자입니다.
    /// @return optionPool 선택지에 걸린 합계. 배당률의 분모입니다.
    function previewOdds(
        uint256 eventId,
        uint8 optionIndex
    ) external view returns (bool available, uint256 netPool, uint256 optionPool) {
        return _previewOdds(eventId, optionIndex);
    }

    /// @notice 여러 (이벤트, 선택지) 쌍의 배당률 재료를 **한 번에** 조회합니다.
    /// @dev S15P21A503-707 · [ADR-0017](../../docs/adr/0017-odds-batch-read.md).
    ///
    ///      **목록 한 쪽의 `eth_call` 수를 N 에서 1 로 줄이려고 있습니다.** 단건
    ///      `previewOdds` 만 있을 때 서버는 이벤트 × 선택지만큼 호출해야 했고,
    ///      그 총량이 무계라 S15P21A503-641 이 상한(`ODDS_MAX_CALLS`)을 둬 **넘는 쪽은
    ///      배당을 비운 채** 내보내게 했습니다. 이 함수가 그 상한을 실질적으로 무의미하게
    ///      만듭니다 — 감사 `CHN-10` 이 *"컨트랙트에 묶음 view 가 없어 포트만 바꾸면 실익이
    ///      없다"* 고 지목한 자리입니다.
    ///
    ///      ⚠️ **판정은 `previewOdds` 와 한 글자도 다르지 않습니다.** 둘 다
    ///      `_previewOdds` 하나를 부르므로 같은 입력에 같은 답이 나옵니다. 본문을 복제하면
    ///      한쪽만 고쳐져 **같은 화면의 목록과 상세가 다른 배당**을 보이게 됩니다.
    ///
    ///      ⚠️ **길이 상한을 두지 않습니다.** `eth_call` 은 노드의 가스 상한 안에서만
    ///      돌고 그 값은 노드마다 다릅니다 — 컨트랙트가 고른 숫자를 박으면 그 숫자가 곧
    ///      틀린 값이 됩니다. **몇 개씩 끊어 부를지는 호출자가 정합니다.**
    ///
    ///      빈 배열은 되돌리지 않고 빈 배열 셋을 돌려줍니다. 호출자가 온체인 이벤트가 없는
    ///      쪽을 그대로 넘길 수 있어야 분기가 하나 줄어듭니다.
    /// @param queries 조회할 (이벤트 ID, 선택지) 쌍들. 순서가 그대로 반환 배열의 순서입니다.
    /// @return available 쌍마다의 산정 가능 여부. false 이면 같은 자리의 두 숫자는 쓰지 않습니다.
    /// @return netPool 쌍마다의 수수료 차감 후 순풀.
    /// @return optionPool 쌍마다의 선택지 합계.
    function previewOddsMany(
        OddsQuery[] calldata queries
    )
        external
        view
        returns (
            bool[] memory available,
            uint256[] memory netPool,
            uint256[] memory optionPool
        )
    {
        uint256 length = queries.length;

        available = new bool[](length);
        netPool = new uint256[](length);
        optionPool = new uint256[](length);

        for (uint256 i = 0; i < length; i++) {
            (available[i], netPool[i], optionPool[i]) = _previewOdds(
                queries[i].eventId,
                queries[i].optionIndex
            );
        }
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
    // 5. 내부 — EIP-712 서명 검증 (S15P21A503-184)
    //
    // 라이브러리를 쓰지 않고 직접 씁니다. OpenZeppelin 을 들이면 `ECDSA`·`EIP712` 두 파일을
    // 위해 의존성 트리 하나가 통째로 들어오는데, 여기서 필요한 것은 40줄입니다
    // (`CLAUDE.md` §3 "기존 도구로 해결되면 새 의존성을 추가하지 않는다").
    // `PointToken` 이 ERC20 을 직접 쓴 것과 같은 판단입니다.
    // ─────────────────────────────────────────────────────────────

    /// @dev EIP-712 표준이 정한 도메인 타입. 문자열이 규격이라 바꿀 여지가 없습니다.
    bytes32 private constant _DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    /// @dev `packages/shared` 의 `EIP712_DOMAIN_NAME`. 한 글자만 달라도 서명이 전부 거부됩니다.
    bytes32 private constant _NAME_HASH = keccak256("PredictionMarket");

    /// @dev `packages/shared` 의 `EIP712_DOMAIN_VERSION`.
    bytes32 private constant _VERSION_HASH = keccak256("1");

    /// @dev 사용자가 서명하는 구조체. `packages/shared` 의 `BET_EIP712_TYPES` 와 같아야 합니다.
    ///
    ///      **`BetRequest` 에서 `signature` 만 뺀 전부입니다.** 필드를 하나라도 빼면 릴레이어가
    ///      그 값을 바꿔 제출할 수 있습니다 — 금액을 뺐다면 릴레이어가 금액을 고쳐 걸 수 있습니다.
    ///      `bettor` 도 넣습니다. 서명자와 대조하는 값이라 중복처럼 보이지만, 빼면 "누구의
    ///      요청인지" 를 서명이 말하지 않게 되고 복원 결과를 그대로 믿는 구조가 됩니다.
    bytes32 private constant _BET_TYPEHASH =
        keccak256(
            "Bet(uint256 eventId,address bettor,uint8 optionIndex,uint256 amount,uint256 nonce,uint64 deadline)"
        );

    /// @dev 수령 서명 구조 — S15P21A503-195 가 정합니다.
    ///      `packages/shared` 의 `CLAIM_EIP712_TYPES` 와 같아야 합니다.
    ///
    ///      **`claimFor` 의 인자에서 `signature` 만 뺀 전부입니다** — `_BET_TYPEHASH` 와 같은 규칙.
    ///
    ///      **금액이 없습니다.** 지급액은 컨트랙트가 풀에서 계산하므로 사용자가 서명할 수 있는
    ///      값이 아닙니다. `Bet` 에 `amount` 가 있었던 것은 그것이 **사용자가 정하는 값**이고,
    ///      빼면 릴레이어가 금액을 고쳐 걸 수 있었기 때문입니다. 여기에는 그 위험이 없습니다 —
    ///      릴레이어가 바꿀 수 있는 값은 `eventId` 뿐이고 그것은 서명에 들어 있습니다.
    bytes32 private constant _CLAIM_TYPEHASH =
        keccak256("Claim(uint256 eventId,address bettor,uint256 nonce,uint64 deadline)");

    /// @dev 인출 서명 구조 — S15P21A503-198 이 정합니다.
    ///      `packages/shared` 의 `WITHDRAW_EIP712_TYPES` 와 같아야 합니다.
    ///
    ///      **`withdrawFor` 의 인자에서 `signature` 만 뺀 전부입니다** — 앞의 둘과 같은 규칙.
    ///
    ///      **`amount` 가 있습니다.** `Claim` 에 없었던 것은 지급액을 컨트랙트가 풀에서
    ///      계산하기 때문이었습니다. 인출액은 **사용자가 정하는 값**이라 `Bet` 쪽에 가깝습니다 —
    ///      빼면 릴레이어가 금액을 고쳐 제출해 남의 잔액을 통째로 태울 수 있습니다.
    ///
    ///      **`eventId` 가 없습니다.** 인출은 이벤트와 무관합니다.
    ///
    ///      필드 이름이 `bettor` 가 아니라 `account` 인 것은 `withdrawFor` 의 파라미터
    ///      이름이 그것이기 때문입니다. 서명 대상은 그 함수의 인자이고, 이름이 달라지면
    ///      타입 문자열이 달라져 서명이 전부 거부됩니다.
    bytes32 private constant _WITHDRAW_TYPEHASH =
        keccak256("Withdraw(address account,uint256 amount,uint256 nonce,uint64 deadline)");

    /// @dev secp256k1 위수의 절반. 서명 가변성(malleability) 차단에 씁니다.
    bytes32 private constant _HALF_CURVE_ORDER =
        0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    /// @dev 도메인 분리자. **immutable 에 캐시하지 않고 부를 때 계산합니다.**
    ///
    ///      캐시하면 체인이 포크됐을 때 옛 `chainId` 로 만든 분리자가 남아 다른 체인의 서명이
    ///      그대로 통합니다. 그것을 막으려면 캐시 + `chainId` 대조 코드를 함께 둬야 하는데,
    ///      그러면 같은 안전성에 코드가 두 배입니다. 배치당 keccak 한 번이면 됩니다 —
    ///      `placeBetBatch` 가 루프 밖에서 한 번만 부릅니다.
    function _domainSeparator() private view returns (bytes32) {
        return
            keccak256(
                abi.encode(_DOMAIN_TYPEHASH, _NAME_HASH, _VERSION_HASH, block.chainid, address(this))
            );
    }

    /// @dev 서명에서 서명자를 복원합니다. **되돌리지 않습니다** — 배치가 한 건 때문에
    ///      멈추면 안 되므로, 판정할 수 없는 서명은 `address(0)` 으로 답합니다.
    ///      호출자가 `bettor` 와 대조해 `SIGNATURE_INVALID` / `InvalidSignature` 로 처리합니다.
    ///
    ///      `ecrecover` 자체도 실패 시 `address(0)` 을 돌려주므로 반환 규약이 일관됩니다.
    ///      **그래서 호출자는 서명자로 주장된 주소가 0 이 아닌 것도 함께 확인해야 합니다** —
    ///      아니면 "복원 실패" 와 "0 주소가 서명자" 가 같은 값이 되어 통과합니다.
    ///
    ///      ✅ **`-195` 가 `_recoverBetSigner` 에서 떼어냈습니다.** `Bet` 과 `Claim` 은 구조체만
    ///      다르고 ①65바이트 ②`s` 가변성 ③`\x19\x01` 다이제스트는 똑같습니다. 복제하면
    ///      가변성 검사가 두 벌이 되고, **한쪽만 고치면 다른 쪽이 조용히 뚫립니다.**
    /// @param structHash 서명 대상 구조체의 해시. 타입해시를 첫 항목으로 넣어 인코딩한 값입니다.
    /// @return 서명자 주소. 길이나 `s` 가 규격 밖이면 `address(0)`.
    ///         `v` 가 27·28 이 아닌 경우도 `ecrecover` 가 `address(0)` 을 돌려줍니다.
    function _recoverSigner(
        bytes32 domainSeparator,
        bytes32 structHash,
        bytes calldata signature
    ) private pure returns (address) {
        // 65바이트(r 32 + s 32 + v 1)가 아니면 잘라 읽는 것 자체가 뜻이 없습니다.
        if (signature.length != 65) return address(0);

        bytes32 r = bytes32(signature[0:32]);
        bytes32 s = bytes32(signature[32:64]);
        uint8 v = uint8(signature[64]);

        // 같은 서명의 s 를 뒤집으면 **같은 주소로 복원되는 다른 65바이트**가 만들어집니다.
        // 논스가 재사용을 막으므로 치명적이지는 않지만, 위쪽 절반을 거부하는 것이 규격이고
        // 두 줄이면 됩니다.
        if (uint256(s) > uint256(_HALF_CURVE_ORDER)) return address(0);

        // `v` 를 따로 검사하지 않습니다. `ecrecover` 가 27·28 이 아닌 값에 `address(0)` 을
        // 돌려주므로 같은 결과가 나오고, 검사를 넣으면 **어떤 테스트로도 구분할 수 없는
        // 코드**가 한 줄 늘어납니다. 실제로 넣어 두었다가 지웠습니다 — 지우고 돌려도
        // 테스트가 전부 통과해서(§11-4-1 의 `v` 테스트가 그대로 초록), 그 줄이 아무것도
        // 지키지 않는다는 것이 확인됐습니다. OpenZeppelin `ECDSA` 도 같은 이유로 검사하지
        // 않고 `ecrecover` 의 반환값에 기댑니다.

        // "\x19\x01" 접두사가 EIP-712 규격입니다. 이것이 있어야 서명이 트랜잭션으로
        // 재사용될 수 없습니다.
        return ecrecover(keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash)), v, r, s);
    }

    /// @dev 베팅 요청의 서명자를 복원합니다. 구조체 해시를 만드는 것이 전부이고
    ///      나머지 검사는 `_recoverSigner` 가 합니다.
    ///
    ///      **`_BET_TYPEHASH` 뒤의 여섯 필드는 `BetRequest` 에서 `signature` 만 뺀 전부입니다.**
    ///      하나라도 빼면 릴레이어가 그 값을 바꿔 제출할 수 있습니다.
    function _recoverBetSigner(
        bytes32 domainSeparator,
        BetRequest calldata request
    ) private pure returns (address) {
        return
            _recoverSigner(
                domainSeparator,
                keccak256(
                    abi.encode(
                        _BET_TYPEHASH,
                        request.eventId,
                        request.bettor,
                        request.optionIndex,
                        request.amount,
                        request.nonce,
                        request.deadline
                    )
                ),
                request.signature
            );
    }

    /// @dev 서명·만료·논스를 통과한 항목의 나머지 사전 조건을 봅니다.
    ///      통과하면 `RejectReason.NONE`(0), 아니면 거절 사유 번호입니다.
    ///
    ///      `placeBetBatch` 에서 떼어 둔 이유는 루프 본문의 중첩을 줄이기 위해서입니다.
    ///      **상태를 바꾸지 않습니다**(`view`) — 판정만 하고 기록은 호출자가 합니다.
    function _checkBet(BetRequest calldata request) private view returns (uint8) {
        // ── ④ 이벤트 ──
        //
        // 존재하지 않는 이벤트도 `EVENT_NOT_OPEN` 입니다. 공유 패키지 표에 "없는 이벤트" 항목이
        // 없고, 실제로 열려 있지 않다는 점에서 사용자에게 보이는 뜻이 같습니다.
        if (request.eventId == 0 || request.eventId > _eventCount) {
            return uint8(RejectReason.EVENT_NOT_OPEN);
        }

        Event storage betEvent = _events[request.eventId];

        // 종결된 이벤트는 새 참가를 받지 않습니다 (`-190`).
        //
        // **`CANCELLED` 때문에 필요한 검사입니다.** `cancel` 은 마감과 무관하게 되므로
        // 취소된 이벤트가 아직 마감 전일 수 있습니다. 그 이벤트가 베팅을 계속 받으면,
        // 인덱서의 환불 산출은 `EventCancelled` 가 도착한 시점에 **한 번만** 돌기 때문에
        // (`be/src/indexer/handlers/settle.ts`) 그 뒤에 확정된 베팅은 `payoutAmount` 가
        // 영영 비어 있습니다 — 사용자 화면에 환불액이 뜨지 않습니다.
        //
        // `SETTLED` 도 같은 줄에 걸립니다. 확정은 마감 이후에만, 베팅은 마감 전에만 되므로
        // 도달 경로 자체가 없지만, 상태가 한 축이라 그 경우를 따로 빼지 않는 편이 짧습니다.
        if (betEvent.state != EventState.OPEN) return uint8(RejectReason.EVENT_NOT_OPEN);

        // 마감 시각과 같은 초도 닫힌 것으로 봅니다 — `createEvent` 가 `closesAt <= now` 를
        // 거부하는 것과 같은 경계입니다.
        if (block.timestamp >= betEvent.closesAt) return uint8(RejectReason.EVENT_NOT_OPEN);

        // 선택지 범위 밖도 여기로 묶습니다. 접수 API(`-185`)가 `betting_options` 로 이미 막으므로
        // 여기 도달하려면 손으로 만든 서명이어야 합니다. 사유를 새로 만드는 것보다
        // "받을 수 없는 요청" 으로 묶는 편이 공유 패키지·화면 문구에 미치는 파급이 작습니다.
        if (request.optionIndex >= betEvent.optionCount) return uint8(RejectReason.EVENT_NOT_OPEN);

        // ── ⑤ 중복 참가 ── `amount != 0` 이 곧 참가 기록입니다 (`_bets` 주석).
        if (_bets[request.eventId][request.bettor].amount != 0) {
            return uint8(RejectReason.ALREADY_PARTICIPATED);
        }

        // ── ⑥ 금액 범위 ──
        if (request.amount < betEvent.minBet || request.amount > betEvent.maxBet) {
            return uint8(RejectReason.AMOUNT_OUT_OF_RANGE);
        }

        // ── ⑦ 잔액 ── 이 검사를 빼면 `transferFrom` 이 되돌아 **배치 전체가 무효가 됩니다.**
        if (IPointToken(_token).balanceOf(request.bettor) < request.amount) {
            return uint8(RejectReason.INSUFFICIENT_BALANCE);
        }

        return uint8(RejectReason.NONE);
    }

    // ─────────────────────────────────────────────────────────────
    // 6. 내부 — 수수료 (S15P21A503-190 이 정하고 `-195` 가 여기로 옮겼습니다)
    // ─────────────────────────────────────────────────────────────

    /// @dev 풀에서 떼는 수수료. **`settle` 과 `claimFor` 가 같은 값을 봐야 합니다.**
    ///
    ///      `settle` 은 이 값을 `EventSettled` 에 싣고 **저장하지 않습니다.** `claimFor` 는
    ///      지급액을 구할 때 `netPool = totalPool - _rake(...)` 가 필요합니다. 두 곳에 식을
    ///      적으면 갈라지는 순간 **로그에 실린 배당 총액과 실제 지급 총액이 달라지고**,
    ///      로그만 보는 인덱서는 어느 쪽이 틀렸는지 알 수 없습니다.
    ///
    ///      **나눗셈은 마지막에 한 번만** 합니다 (ADR-0005 §6: 반올림은 항상 내림).
    ///      `totalPool * 5 / 100` 으로 구하지 않는 이유: 배당분과 수수료를 각각 내리면 둘의
    ///      합이 `totalPool` 보다 작아지는 조합이 생기고(10001 → 9500 + 500 = 10000), 그 1
    ///      포인트는 어느 장부에도 없는 돈이 됩니다. 인덱서는 `netPool = totalPool - rake` 로
    ///      되짚으므로 **뺄셈으로 만든 값만이 양쪽을 일치시킵니다.**
    ///
    ///      **적중자가 0명이면 풀 전체가 수수료입니다.** 나눠줄 대상이 없어 풀이 그대로
    ///      마켓에 남고, 인덱서가 되짚는 `netPool` 이 0 이 되어 **"나눠줄 돈이 없다" 가 산식으로
    ///      표현됩니다.** `claimFor` 쪽에서는 그 정산의 참가자가 전부 "미적중" 줄에 걸리므로
    ///      이 값이 쓰이지 않습니다.
    ///
    ///      `totalPool == 0`(참가 0건)도 같은 식으로 0 이 되어 특수 분기가 필요 없습니다.
    function _rake(uint256 totalPool, uint256 winnerPool) private pure returns (uint256) {
        return winnerPool == 0 ? totalPool : totalPool - ((totalPool * 95) / 100);
    }

    // ─────────────────────────────────────────────────────────────
    // 7. 내부 — 배당률 산정 (S15P21A503-316 이 쓰고 `-707` 이 여기로 옮겼습니다)
    // ─────────────────────────────────────────────────────────────

    /// @dev 배당률 판정의 **유일한 본문**입니다. `previewOdds`(단건)와 `previewOddsMany`(묶음)
    ///      둘 다 이것만 부릅니다.
    ///
    ///      `-316` 이 `previewOdds` 안에 직접 썼던 것을 `-707` 이 묶음 조회를 더하면서
    ///      빼냈습니다. **복제하지 않은 이유**는 `_rake` 와 같습니다 — 같은 값을 두 곳에서
    ///      계산하면 갈라지는 순간 **같은 화면의 목록과 상세가 다른 배당**을 보이는데,
    ///      둘 다 `available: true` 라서 어느 쪽이 틀렸는지 화면이 알 수 없습니다.
    ///
    ///      **false 의 사유는 다섯 가지고 값으로 구분되지 않습니다** — 없는 이벤트·선택지,
    ///      취소, 정산 후 패배 선택지, 빈 풀, 순풀 0. 되돌리지 않는 이유는 묶음 조회에서
    ///      더 분명해집니다: 한 쌍이 되돌면 **나머지 전부가 함께 사라집니다.**
    function _previewOdds(
        uint256 eventId,
        uint8 optionIndex
    ) private view returns (bool available, uint256 netPool, uint256 optionPool) {
        if (eventId == 0 || eventId > _eventCount) return (false, 0, 0);

        Event storage betEvent = _events[eventId];
        if (optionIndex >= betEvent.optionCount) return (false, 0, 0);
        if (betEvent.state == EventState.CANCELLED) return (false, 0, 0);
        if (
            betEvent.state == EventState.SETTLED &&
            optionIndex != betEvent.winningOptionIndex
        ) {
            return (false, 0, 0);
        }

        uint256 pool = _optionPool[eventId][optionIndex];
        if (pool == 0) return (false, 0, 0);

        uint256 total = betEvent.totalPool;
        uint256 net = total - _rake(total, pool);
        if (net == 0) return (false, 0, 0);

        return (true, net, pool);
    }
}
