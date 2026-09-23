/**
 * @file 에러 코드 카탈로그 (Error Codes Catalog)
 * @description 시스템 전역 및 각 비즈니스 도메인에서 사용하는 표준 에러 코드를 정의한다.
 * 클라이언트는 HTTP 상태 코드 외에 본 에러 코드를 기준으로 UI 분기 처리를 수행하며,
 * 본 상수는 API 응답 봉투 및 Swagger 스펙의 기준이 된다.
 */
export const ERROR_CODES = {
  // ── 공통 에러 ──
  /** 잘못된 형식의 요청 (파라미터 누락, 변환 실패 등) */
  INVALID_REQUEST: 'INVALID_REQUEST',
  /** DTO 유효성 검증 실패 (class-validator 위반) */
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  /** 미인증 접근 또는 유효하지 않은 인증 토큰 */
  UNAUTHORIZED: 'UNAUTHORIZED',
  /** 리소스 접근 권한 부족 (관리자 전용 기능 일반 유저 접근 등) */
  FORBIDDEN: 'FORBIDDEN',
  /** 요청한 리소스를 찾을 수 없음 */
  NOT_FOUND: 'NOT_FOUND',
  /** 현재 리소스 상태와의 충돌 (중복 생성, 동시성 충돌 등) */
  CONFLICT: 'CONFLICT',
  /** 비즈니스 도메인 규칙 위반 (잔액 부족, 허용 범위 초과 등) */
  UNPROCESSABLE_ENTITY: 'UNPROCESSABLE_ENTITY',
  /**
   * 허용된 요청 횟수를 넘김 (429). S15P21A503-483.
   *
   * 🔴 **다시 보내면 되는 오류다** — 다른 4xx 와 성격이 다르다. 요청 자체는 올바르고
   * **잠시 뒤에는 성공한다.** 화면은 사용자를 탓하지 말고 대기를 안내해야 한다.
   *
   * 482 와 한 쌍이다. 그쪽이 해싱을 비동기로 바꿔 *"서버가 죽은 것처럼 보이는 것"* 을
   * 막았고, 이 상한이 *"CPU·외부 API 비용을 태우는 것"* 을 막는다.
   */
  TOO_MANY_REQUESTS: 'TOO_MANY_REQUESTS',
  /** 서버 내부 예기치 않은 오류 */
  INTERNAL_ERROR: 'INTERNAL_ERROR',

  // ── 인증 도메인 ──
  /** 이미 사용 중인 로그인 아이디 */
  USER_LOGIN_ID_DUPLICATED: 'USER_LOGIN_ID_DUPLICATED',
  /** 이미 사용 중인 닉네임 */
  USER_NICKNAME_DUPLICATED: 'USER_NICKNAME_DUPLICATED',
  /**
   * 아이디·닉네임에 사용 금지어가 들어 있음 (400). S15P21A503-861.
   *
   * 운영 주체 사칭어(`admin09` · `관리자1`)와 욕설을 **한 코드로** 답한다. 화면이 할 일이
   * *"그 칸으로 돌아가 고쳐라"* 로 같아서 가를 실익이 없다 — 무엇에 걸렸는지는 `message` 가
   * 말한다. 판정은 `common/moderation/restricted-name.ts` 한 곳이다.
   *
   * 🔴 `VALIDATION_FAILED` 와 갈라 둔다. 길이 위반과 달리 **사용자가 무엇을 고쳐야 할지
   * 모르는 거절**이라 화면이 입력을 지우면 안 된다 — `COMMENT_PROFANITY_DETECTED` 를 가른
   * 이유와 같다.
   *
   * ⚠️ **중복확인(`GET /auth/availability`)에서는 이 코드가 안 나온다.** 그쪽은 200 에
   * `available: false` 다 — 응답이 이유를 실을 자리가 없어 "이미 사용 중" 과 합쳐진다.
   */
  USER_NAME_NOT_ALLOWED: 'USER_NAME_NOT_ALLOWED',
  /** 이미 다른 계정에 바인딩된 지갑 주소 */
  WALLET_ALREADY_BOUND: 'WALLET_ALREADY_BOUND',
  /** 만료되었거나 형식이 올바르지 않은 지갑 챌린지 논스 */
  NONCE_EXPIRED: 'NONCE_EXPIRED',
  /** EIP-712 지갑 전자서명 검증 실패 */
  SIGNATURE_INVALID: 'SIGNATURE_INVALID',
  /** 세션 만료 또는 로그아웃으로 무효화된 액세스 토큰 */
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  /**
   * 아이디·비밀번호가 맞지 않아 로그인이 거절됨 (401, S15P21A503-514).
   *
   * `UNAUTHORIZED` 에서 이것만 덜어낸 이유는 **프론트가 할 일이 반대**여서다. 토큰이
   * 없거나 위조·만료된 401 은 세션이 끝났다는 뜻이라 화면이 로그인 상태를 내려야 하지만,
   * 로그인 실패는 기존 세션과 무관하다. 한 코드로 두면 이미 로그인한 사용자가 로그인
   * 화면에서 비밀번호를 한 번 틀렸을 때 **멀쩡한 세션이 로그아웃된다**
   * (프론트가 `skipUnauthorizedSignal` 플래그로 우회하던 문제, S15P21A503-505).
   *
   * 🔴 **아이디 부존재와 비밀번호 불일치를 이 코드 아래에서 더 나누지 않는다.** 나누면
   * 응답만 보고 계정 존재 여부를 알 수 있다. `auth.service.ts` 의 `invalidCredentials()`
   * 팩토리 하나가 두 경로를 모두 담당하고, 두 스펙이 그 동일성을 지킨다.
   */
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',

  // ── 베팅 이벤트 도메인 ──
  /** 동일한 메타데이터 해시를 가진 이벤트가 이미 존재함 */
  EVENT_METADATA_DUPLICATED: 'EVENT_METADATA_DUPLICATED',
  /**
   * 스마트 컨트랙트 실행 조건 위반으로 트랜잭션이 revert 됨.
   *
   * **상태 코드가 경로마다 다르다** (S15P21A503-196 에서 정정) —
   * 생성은 **422**(마감 시각·베팅 범위 같은 입력 오류라 고쳐서 재시도한다),
   * 확정·취소는 **409**(이미 종결됨 등 리소스 상태라 목록을 새로고침하면 된다).
   * 근거는 `betting-events.service.ts` 의 `toChainError` 주석에 있다.
   */
  EVENT_CHAIN_REJECTED: 'EVENT_CHAIN_REJECTED',
  /**
   * RPC 노드 통신 장애, 가스비 부족 등으로 체인 전송 실패 (5xx).
   * 도메인 접두사를 두지 않는다 — 포인트 충전(S15P21A503-174)도 같은 코드를 재사용한다.
   */
  CHAIN_SEND_FAILED: 'CHAIN_SEND_FAILED',

  // ── 결과 확정·취소 도메인 (S15P21A503-191) ──
  //
  // 셋 다 컨트랙트가 어차피 revert 로 막는 것을 미리 걸러 준 자리다. 체인까지 갔다 오면
  // 가스를 태우고 관리자에게는 EVENT_CHAIN_REJECTED 라는 뭉뚱그린 답만 남는다.
  /**
   * 이미 정산(`SETTLED`)되었거나 취소(`CANCELLED`)된 이벤트에 확정·취소 요청 (409).
   *
   * 컨트랙트는 `AlreadySettled` 와 `AlreadyCancelled` 를 나누지만 여기서는 합친다 —
   * API 로서는 *"이미 종결돼 더 손댈 수 없다"* 하나이고, 화면이 할 일도 목록 새로고침
   * 하나다. 어느 쪽이었는지는 목록의 `status` 가 말해 준다.
   */
  EVENT_ALREADY_FINALIZED: 'EVENT_ALREADY_FINALIZED',
  /**
   * 온체인 마감(`closesAt`) 전이라 아직 확정할 수 없음 (409).
   *
   * ⚠️ **화면 마감(`closesAt − CLOSE_MARGIN_SECONDS`)이 아니라 온체인 마감이 기준이다.**
   * 그 사이 구간에서는 목록에 `CLOSED` 로 보이는 이벤트가 아직 정산되지 않는다.
   * 취소에는 이 제약이 없다 — 컨트랙트도 마감과 무관하게 취소를 허용한다.
   *
   * **마감과 경기 시작 사이 구간은 `EVENT_NOT_STARTED` 가 답한다** (S15P21A503-781).
   */
  EVENT_NOT_CLOSED: 'EVENT_NOT_CLOSED',
  /**
   * 경기(`startsAt`) 시작 전이라 아직 확정할 수 없음 (409).
   *
   * `closesAt = startsAt − 30분` 이므로 마감만 보면 **결과가 나오기 30분 전부터 승리
   * 선택지를 박을 수 있었다**. 온체인 `Event` 에는 `startsAt` 이 아예 없어
   * (`PredictionMarket.sol` 의 `struct Event`) 컨트랙트가 막아 주지 못한다 — 이 가드가
   * 유일한 방어선이다 (S15P21A503-781).
   *
   * 마감 전이면 `EVENT_NOT_CLOSED` 가 먼저 걸린다. 이 코드가 답하는 구간은 정확히
   * `[closesAt, startsAt)` 이다. **취소에는 이 제약이 없다** — 우천 취소·연기는 경기
   * 시작 전에 결정되는 일이고, 컨트랙트 `cancel` 도 시각을 보지 않는다.
   */
  EVENT_NOT_STARTED: 'EVENT_NOT_STARTED',
  /** 그 이벤트에 없는 선택지 번호로 확정 요청 (422). 상한은 이벤트마다 달라 DTO 가 아니라 서비스가 본다 */
  EVENT_INVALID_OPTION: 'EVENT_INVALID_OPTION',
  /**
   * `chainEventId` 가 온체인 번호가 아니어서 확정·취소를 보낼 수 없음 (409).
   *
   * 인덱서가 만든 줄은 항상 십진수다. 그러나 **`betting_events` 에 직접 넣은 줄은 아니다** —
   * 로컬 시드(`be/prisma/seed.ts`)가 `seed-1` 같은 값을 쓴다. 그 줄을 확정하면
   * `BigInt('seed-1')` 이 던져 **500 이 나갔다**(S15P21A503-191 수동 확인에서 발견).
   *
   * 요청은 멀쩡하고 그 줄의 상태가 문제라 409 다. 새로고침해도 달라지지 않는다 —
   * 체인에 대응하는 경기가 아예 없다는 뜻이다.
   */
  EVENT_NOT_ON_CHAIN: 'EVENT_NOT_ON_CHAIN',

  // ── 포인트 충전 도메인 ──
  /** 동일한 결제 요청 식별자로 이미 처리된 충전 (409). 판정은 point_transactions.paymentId UNIQUE 가 한다 */
  CHARGE_PAYMENT_DUPLICATED: 'CHARGE_PAYMENT_DUPLICATED',
  /** 민팅 트랜잭션이 체인에서 revert 됨 (4xx). 브로드캐스트 전에 걸리므로 원장 줄은 FAILED 로 확정된다 */
  CHARGE_CHAIN_REJECTED: 'CHARGE_CHAIN_REJECTED',

  // ── 베팅 접수 도메인 (S15P21A503-185) ──
  //
  // api_convention §4 가 *"다른 도메인은 그 도메인의 첫 티켓이 프론트와 맞춰서 정한다"* 로
  // 정했고, 베팅 도메인의 첫 티켓이 -185 다. 트랙별 접두사 규약은 폐기됐으므로 접두사는
  // 강제가 아니다 — 도메인이 드러나게만 지었다.
  //
  // 409 와 422 의 구분은 같은 문서 §2 를 따랐다 —
  // **리소스 상태 때문이면 409, 요청 값 자체가 규칙 위반이면 422.**
  /** 마감됐거나 OPEN 이 아닌 이벤트에 베팅 (409). 판정 기준은 화면 마감(closesAt − CLOSE_MARGIN_SECONDS) 이다 */
  BET_EVENT_CLOSED: 'BET_EVENT_CLOSED',
  /** 같은 이벤트에 이미 참여함 (409). 판정은 bets 의 UNIQUE(eventId, walletAddress) 가 한다 */
  BET_ALREADY_PLACED: 'BET_ALREADY_PLACED',
  /** 이미 쓴 논스로 접수 시도 (409). 판정은 bets 의 UNIQUE(walletAddress, nonce) 가 한다 — 재시도하려면 서명 재료부터 다시 받아야 한다 */
  BET_NONCE_DUPLICATED: 'BET_NONCE_DUPLICATED',
  /** 이벤트가 정한 minBet·maxBet 밖의 금액 (422) */
  BET_AMOUNT_OUT_OF_RANGE: 'BET_AMOUNT_OUT_OF_RANGE',
  /** 예약할 만큼 가용 포인트가 모자람 (422). 판정은 조건부 갱신이 한다 */
  BET_INSUFFICIENT_BALANCE: 'BET_INSUFFICIENT_BALANCE',

  // ── 정산 수령 도메인 (S15P21A503-196) ──
  //
  // 넷 다 컨트랙트가 어차피 revert 로 막는 것을 미리 걸러 준 자리다. 체인까지 갔다 오면
  // 릴레이어 가스를 태우고 사용자에게는 뭉뚱그린 답만 남는다.
  //
  // 409 와 422 의 구분은 `api_convention` §2 를 따랐다 —
  // **리소스 상태 때문이면 409, 요청 값 자체가 규칙 위반이면 422.**
  /**
   * 아직 정산(`SETTLED`)도 취소(`CANCELLED`)도 되지 않아 수령할 것이 정해지지 않음 (409).
   *
   * 판정 근거는 `bets.payoutAmount IS NULL` 이다. 그 값을 쓰는 주체는 인덱서 하나뿐이라
   * (`indexer/handlers/settle.ts`), 비어 있다는 것은 곧 정산 로그가 아직 안 왔다는 뜻이다.
   */
  CLAIM_NOT_SETTLED: 'CLAIM_NOT_SETTLED',
  /**
   * 받을 금액이 0 이라 수령할 것이 없음 (422). 미적중이거나 적중자 0명 정산이다.
   *
   * 컨트랙트의 `NothingToClaim` 을 미리 거른 자리다. **새로고침해도 달라지지 않는다** —
   * 이미 종결된 판정이라 화면은 재시도 버튼을 띄우지 않는다.
   */
  CLAIM_NOTHING_TO_CLAIM: 'CLAIM_NOTHING_TO_CLAIM',
  /** 이미 수령이 확정된 건 (409). 판정은 `bets.claimedAt` 이고, 온체인 `_claimed` 표식과 짝이다 */
  CLAIM_ALREADY_CLAIMED: 'CLAIM_ALREADY_CLAIMED',
  /**
   * 이미 접수돼 배출을 기다리는 수령이 있음 (409, S15P21A503-693).
   *
   * 🔴 **`CLAIM_ALREADY_CLAIMED` 와 다르다.** 그쪽은 *"체인에서 끝났다"* 이고 이것은
   * *"보내는 중이니 기다려라"* 다. 화면 문구도 달라야 한다 — 전자는 재시도가 무의미하고
   * 후자는 잠시 뒤 상태가 바뀐다.
   *
   * 큐 전환 전에는 이 상태가 없었다. 요청 안에서 즉시 보냈으므로 *"접수됐지만 아직 안
   * 보낸"* 구간이 아예 존재하지 않았다.
   */
  CLAIM_ALREADY_REQUESTED: 'CLAIM_ALREADY_REQUESTED',
  /**
   * 컨트랙트가 수령 트랜잭션을 되돌림 (409).
   *
   * 접수 전 판정을 통과하고도 체인이 거절한 경우다 — 정산 로그와 우리 프로젝션 사이의
   * 짧은 시차, 또는 같은 건을 두 번 눌러 `AlreadyClaimed` 에 걸린 경우가 여기 온다.
   * **잔액은 움직이지 않았다** — 수령은 실패 시 트랜잭션 전체가 되돌아간다.
   */
  CLAIM_CHAIN_REJECTED: 'CLAIM_CHAIN_REJECTED',

  // ── 포인트 인출 도메인 (S15P21A503-199) ──
  //
  // **충전(`CHARGE_*`)과 코드를 공유하지 않는다.** 같은 원장 테이블을 쓰지만 화면 문구가
  // 다르다 — "결제가 거절됐다" 와 "인출이 거절됐다" 를 한 코드로 묶으면 프론트가 방향을
  // 따로 들고 다니며 분기해야 한다.
  /**
   * 조건부 예약에 실패할 만큼 포인트가 모자람 (422).
   *
   * 판정은 조건부 갱신 한 문장(`balance/ledger` 의 `reserveForWithdraw`)이 한다. 미리 읽고
   * 비교하면 동시 요청 둘이 같은 잔액을 읽어 **둘 다 통과한다.** 발급(`intents`)에도 같은
   * 검사가 있지만 그쪽은 헛서명을 막는 빠른 실패일 뿐이고, **진짜 판정은 접수의 이 조건부
   * 갱신이다.**
   *
   * 인출이 보는 것은 **가용 인출액(`hardBalance − hardReserved`)** 이다 — 체인에 실재하는
   * 토큰만 소각할 수 있어 Soft 를 쓸 수 없다 (S15P21A503-355).
   *
   * `BET_INSUFFICIENT_BALANCE` 를 재사용하지 않는 이유는 화면 문구다 — 인출하다 막힌
   * 사용자에게 베팅 관련 안내가 나가면 안 된다.
   */
  WITHDRAW_INSUFFICIENT_BALANCE: 'WITHDRAW_INSUFFICIENT_BALANCE',
  /**
   * 인출 금액이 0 이거나 담을 수 있는 범위를 넘음 (422).
   *
   * 컨트랙트의 `InvalidAmount`(`amount == 0`)를 미리 거른 자리다. 0 을 통과시키면 체인에
   * 남는 것이 **되돌릴 수 없는 빈 로그**뿐이다. 상한은 `point_transactions.amount` 가
   * BIGINT 라는 데서 온다(S15P21A503-306).
   */
  WITHDRAW_AMOUNT_INVALID: 'WITHDRAW_AMOUNT_INVALID',
  /**
   * 컨트랙트가 인출 트랜잭션을 되돌림 (409).
   *
   * 서명·만료·잔액을 앞에서 검증하고도 체인이 거절한 경우다 — 같은 서명을 두 번 보내
   * `NonceAlreadyUsed` 에 걸렸거나, 표시 잔액과 온체인 `balanceOf` 가 잠깐 어긋난 경우가
   * 여기 온다.
   *
   * **이 응답을 받았다면 예약은 이미 풀려 있다.** revert 는 브로드캐스트 전에 확정되는
   * 실패라 체인에 아무것도 남지 않는다(`withdrawals.service.ts` 의 `RESTORE_ON`).
   */
  WITHDRAW_CHAIN_REJECTED: 'WITHDRAW_CHAIN_REJECTED',
  /**
   * 이미 접수된 논스로 다시 인출 접수 (409). 판정은 `point_transactions` 의
   * UNIQUE(userId, nonce) 가 한다 — 재시도하려면 서명 재료부터 다시 받아야 한다.
   *
   * 🔴 **이 코드가 없으면 인덱서가 멈춘다** (S15P21A503-446). 같은 논스로 두 줄이 생기면
   * 소각 로그 하나가 두 줄을 동시에 물어 **같은 온체인 좌표**를 쓰고, 그 순간
   * UNIQUE(chainId, txHash, logIndex) 를 위반해 틱 전체가 롤백된다. 커서가 서면 인출만이
   * 아니라 충전 확정·베팅 확정·정산·수령이 전부 멈춘다.
   *
   * `BET_NONCE_DUPLICATED` 와 뜻은 같지만 **재사용하지 않는다** — 인출하다 막힌 사용자에게
   * 베팅 관련 문구가 나가면 안 된다. `WITHDRAW_INSUFFICIENT_BALANCE` 가 `BET_*` 를
   * 재사용하지 않은 것과 같은 판단이다.
   */
  WITHDRAW_NONCE_DUPLICATED: 'WITHDRAW_NONCE_DUPLICATED',

  // ── 응모 도메인 (S15P21A503-514) ──
  //
  // api_convention §4 의 *"다른 도메인은 그 도메인의 첫 티켓이 프론트와 맞춰서 정한다"* 에
  // 따라 -514 가 정했다. 근거는 프론트 요청 문서 `fe/docs/api/raffle-entry-conflict-codes.md`.
  //
  // **여섯 다 409 다.** 전부 리소스 상태 때문에 막히는 것이라 §2 의 409/422 구분에서 409 쪽이다.
  // 나누기 전에는 이 여섯이 전부 `CONFLICT` 하나였고, 프론트는 원인을 알아내려고 409 마다
  // `GET /raffle-events/{id}` 를 다시 읽어 단계를 되짚는 소거법을 썼다. 왕복이 한 번 더 나가고,
  // 재조회가 실패하면 원인을 말하지 못했다.
  //
  // 접두사 `RAFFLE_` 은 강제가 아니다(§4 가 트랙별 접두사 규약을 폐기했다). 한 티켓이 여섯을
  // 한꺼번에 만들어서 묶어 두었을 뿐이다.
  /** 아직 `opensAt` 전이라 투입할 수 없음 (409). 화면은 시작 시각을 안내하고 기다리게 한다 */
  RAFFLE_NOT_OPENED: 'RAFFLE_NOT_OPENED',
  /**
   * `closesAt` 이 지나 투입이 마감됨 (409).
   *
   * ⚠️ `RAFFLE_NOT_CLOSED` 와 **방향이 반대인 다른 상황이다.** 이쪽은 마감돼서 투입이 막힌
   * 것이고, 저쪽은 마감이 안 돼서 추첨을 못 하는 것이다. 각자 자기 경로에서만 나간다.
   *
   * 추첨 완료(`RAFFLE_ALREADY_DRAWN`)와 반드시 갈라야 한다 — 마감은 아직 결과가 없어서
   * 화면이 결과 링크를 주면 사용자를 또 다른 409 로 보내게 된다.
   */
  RAFFLE_CLOSED: 'RAFFLE_CLOSED',
  /**
   * 이미 추첨이 끝난 이벤트 (409). 저장값 `status === 'DRAWN'` 이 판정한다.
   *
   * 투입 거절과 관리자 추첨 거절이 **같은 코드를 쓴다.** 추첨 쪽은 동시 실행 경합
   * (`updateMany` 가 0 행 갱신)도 여기로 온다 — 뜻은 "이미 완료됐거나 진행 중"으로 조금
   * 더 넓지만 화면이 할 일이 목록 새로고침 하나로 같다.
   */
  RAFFLE_ALREADY_DRAWN: 'RAFFLE_ALREADY_DRAWN',
  /**
   * 그 `requestId` 가 **다른 내용의 요청**에 이미 쓰임 (409).
   *
   * 남의 키를 쓰거나 수량을 바꿔 보낸 것이라 앞선 결과를 돌려주면 안 된다.
   * **다시 보내도 달라지지 않는다** — 화면을 새로 열어 새 키를 받아야 한다.
   */
  RAFFLE_REQUEST_ID_REUSED: 'RAFFLE_REQUEST_ID_REUSED',
  /**
   * 같은 요청이 아직 처리 중이라 적립이 UNIQUE 제약에 걸림 (409). 같은 요청을 동시에 두 번
   * 보낸 경우다.
   *
   * 🔴 **`RAFFLE_REQUEST_ID_REUSED` 와 반드시 갈라 둔다.** 이쪽은 **잠시 뒤 같은 키로 다시
   * 보내면 앞선 엔트리가 그대로 성공으로 돌아온다.** 하나로 묶으면 화면이 "다른 내용으로
   * 처리됐다"고 잘못 안내하며 새 키를 만들게 해서 **중복 투입 쪽으로 민다.**
   *
   * 차감은 남지 않는다 — 트랜잭션이 통째로 되감긴다.
   */
  RAFFLE_ENTRY_IN_PROGRESS: 'RAFFLE_ENTRY_IN_PROGRESS',
  /**
   * 아직 `closesAt` 전이라 추첨할 수 없음 (409, 관리자 전용).
   *
   * 저장되는 값이 `OPEN` 과 `DRAWN` 뿐이라 `CLOSED` 는 조회 시점 파생값이다. 그래서
   * `status === 'CLOSED'` 가 아니라 `closesAt <= now` 를 직접 비교해 판정한다.
   */
  RAFFLE_NOT_CLOSED: 'RAFFLE_NOT_CLOSED',
  /** 아직 추첨 전이라 결과를 제공할 수 없음 (409). 판정은 `status !== 'DRAWN'` 이다 */
  RAFFLE_NOT_DRAWN: 'RAFFLE_NOT_DRAWN',

  // ── 실시간 중계 도메인 (S15P21A503-496) ──────────────────────────────
  //
  // 이름·상태 코드는 `docs/ai_api_contract.md` §3 이 프론트와 맞춰 확정한 값이다.
  // 둘 다 도메인 코드라 `@app/shared` 에 올리지 않는다 (`api_convention` §9-1) —
  // `fe/src/app/types.ts` 의 `CommonErrorCode` 는 공통 코드만 담는다.
  /**
   * 중계를 붙일 경기를 찾지 못함 (404).
   *
   * 두 경우가 여기로 온다 — **이벤트에 경기가 연결돼 있지 않거나**(관리자가 손으로 만든
   * 이벤트다), **네이버 일정에서 그 날짜·팀 조합을 찾지 못했다.** 화면이 할 일이 하나라
   * (중계 영역만 접는다) 나누지 않는다.
   *
   * 🔴 **공통 `NOT_FOUND` 와 반드시 갈라 둔다.** 이벤트 자체가 없으면 화면은 목록으로
   * 돌려보내야 하고, 그 안의 한 영역만 없으면 상세 화면은 그대로 두어야 한다. 한 코드로
   * 묶으면 중계가 없는 경기를 열 때마다 사용자가 목록으로 튕긴다.
   */
  RELAY_NOT_AVAILABLE: 'RELAY_NOT_AVAILABLE',
  /**
   * 네이버 호출 실패 (502). 타임아웃 · 5xx · 응답 형식 변경이 전부 여기로 온다.
   *
   * **재시도 가능하다** — 화면은 다음 폴링에서 저절로 회복된다. 비공식 API 라 무공지로
   * 바뀔 수 있어(한 번 겪었다) 원인 구분은 서버 로그가 갖는다. `KboRelayError.message` 에
   * 어느 호출인지 · 상태 코드 · 본문 앞부분이 담긴다.
   *
   * ⚠️ **네이버 응답 본문을 사용자에게 실어 보내지 않는다.** `api_convention` §4 가
   * *"5xx 에 내부 정보를 담지 않는 것은 던지는 쪽 책임"* 이라고 한 자리다.
   */
  RELAY_UPSTREAM_FAILED: 'RELAY_UPSTREAM_FAILED',

  // ── AI 경기 정보 도메인 (S15P21A503-182) ──
  /**
   * 경기 사전 정보를 줄 수 없음 (404).
   *
   * 두 경우가 여기로 온다 — **이벤트에 경기가 연결돼 있지 않거나**(관리자가 손으로 만든
   * 이벤트다), **정오 수집 잡(S15P21A503-504)이 아직 그 경기를 채우지 않았다.**
   * `RELAY_NOT_AVAILABLE` 과 같은 판단으로 나누지 않는다 — 화면이 할 일이 하나다
   * (사전 정보 영역만 접는다). 상세 응답의 `game` 이 이미 앞의 경우를 구분해 준다.
   *
   * 🔴 공통 `NOT_FOUND`(이벤트 자체가 없다)와는 갈라 둔다. 그쪽은 목록으로 돌려보내야 한다.
   */
  PREGAME_BRIEF_NOT_READY: 'PREGAME_BRIEF_NOT_READY',
  /**
   * 경기 요약을 줄 수 없음 (404). **경기가 끝나기 전에는 이것이 정상 응답이다.**
   *
   * 세 경우가 여기로 온다 — **경기가 아직 안 끝났거나**(요약 생성은 경기 다음 날 자정
   * 일괄이다), **이벤트에 경기가 연결돼 있지 않거나**(관리자가 손으로 만든 이벤트다),
   * **요약 생성 워커(S15P21A503-494)가 그 경기를 만들지 못했다.**
   * `PREGAME_BRIEF_NOT_READY` 와 같은 판단으로 나누지 않는다 — 화면이 할 일이 하나다
   * (사후 요약 영역만 접는다).
   *
   * ⚠️ **정산 여부와 무관하다** (2026-09-11 트리거 변경). 정산되지 않은 이벤트에도 요약이
   * 있고, 정산된 이벤트에 요약이 없을 수도 있다 — 워커가 그 경기에서 실패했고 **다시
   * 시도하지 않는 경우**다.
   *
   * ⚠️ **실패한 요약은 저장되지 않는다.** AI 가 안내 문구를 200 으로 흘리지 않고 502 로
   * 바꿔 주고(S15P21A503-499) 워커는 그것을 저장하지 않는다. 그래서 *"요약을 생성할 수
   * 없습니다"* 같은 문구가 `summary` 에 실려 나가는 대신 이 코드가 나간다.
   *
   * 🔴 공통 `NOT_FOUND`(이벤트 자체가 없다)와는 갈라 둔다. 한 코드로 묶으면 요약이 아직
   * 없는 경기를 열 때마다 사용자가 목록으로 튕긴다.
   */
  RESULT_SUMMARY_NOT_READY: 'RESULT_SUMMARY_NOT_READY',
  /**
   * 이벤트에 경기가 연결돼 있지 않아 질의응답을 받지 않음 (409). S15P21A503-800.
   *
   * 관리자가 손으로 만든 이벤트다(S15P21A503-488). 질문에 답하려면 AI 가 `game_id` 로
   * **정오 수집 잡이 채워 둔 사전요약 캐시**를 찾아 근거 맨 앞에 꽂아야 하는데
   * (S15P21A503-719) 찾을 경기가 없다. 그대로 부르면 AI 는 RAG·웹 검색만으로 답하고,
   * **이 이벤트와 무관한 경기의 정보가 그럴듯하게 나간다** — 사용자가 알아챌 수 없는 쪽이다.
   *
   * ⚠️ **404 가 아니라 409 인 것이 이웃 셋과 다르다.** `PREGAME_BRIEF_NOT_READY` ·
   * `RESULT_SUMMARY_NOT_READY` · `RELAY_NOT_AVAILABLE` 은 전부 **GET** 이라 404 가
   * *"달라는 산출물이 없다"* 는 사실 진술로 성립한다. 이 경로는 아무것도 읽어 주지 않는
   * **POST 액션**이라 없는 것이 없다 — *"그 이벤트 상태에서는 그 동작을 할 수 없다"* 는
   * 거절이고, `api_convention` §2 가 그 자리를 409 로 못 박았다(`BET_EVENT_CLOSED` ·
   * `CLAIM_NOT_SETTLED` 와 같은 계열).
   *
   * **`_NOT_READY` 를 쓰지 않는 것도 의도다.** 그 접미사는 *"나중에는 생긴다"* 는 뜻인데
   * 수동 생성 이벤트에는 경기가 **영영 붙지 않는다.** 영구적 불가를 뜻하는
   * `RELAY_NOT_AVAILABLE` 쪽 이름을 따랐다 — 화면은 재시도를 권하면 안 된다.
   *
   * 🔴 공통 `NOT_FOUND`(이벤트 자체가 없다)와는 갈라 둔다. 한 코드로 묶으면 화면이 이벤트가
   * 없는 것으로 읽고 사용자를 목록으로 튕긴다. 이웃 셋이 전부 같은 이유로 갈라 둔 자리다.
   */
  AI_QUESTION_NOT_AVAILABLE: 'AI_QUESTION_NOT_AVAILABLE',
  /**
   * AI 서버 호출 실패 (502). 연결 실패 · 타임아웃 · 5xx · 응답 형식 불일치가 전부 여기다.
   *
   * **재시도 가능하다** — 화면은 이 코드를 받으면 재시도 버튼을 띄운다. 완료 기준의
   * *"실패 시 재시도 가능한 오류를 반환한다"* 를 이 코드가 갚는다.
   *
   * 원인 구분은 서버 로그가 갖는다 — `AiError.message` 에 어느 호출인지 · 상태 코드 ·
   * 본문 앞부분이 담긴다. **AI 응답 본문을 사용자에게 실어 보내지 않는다**
   * (`api_convention` §4).
   */
  AI_UNAVAILABLE: 'AI_UNAVAILABLE',

  // ── 댓글 (S15P21A503-723) ──
  /**
   * 요청한 댓글이 없거나 이미 지워짐 (404).
   *
   * 🔴 공통 `NOT_FOUND`(이벤트 자체가 없다)와 갈라 둔다. 그쪽은 화면이 목록으로 돌려보내야
   * 하지만 이쪽은 **모달을 닫을 이유가 없다** — 남이 먼저 지웠거나 내가 두 번 눌렀을 뿐이라
   * 목록에서 그 줄만 빼면 된다.
   *
   * 소프트 삭제라 **이미 지워진 댓글도 이 코드**다. 행은 남아 있지만 사용자에게는 없는 것과
   * 같고, "있는데 못 지운다" 는 403 과 구분된다.
   */
  COMMENT_NOT_FOUND: 'COMMENT_NOT_FOUND',
  /**
   * 클린봇이 부적절한 표현을 잡음 (400). S15P21A503-723.
   *
   * **작성 시점에 막고 DB 에 넣지 않는다.** 그래서 목록·`deletedIds`·`totalCount` 어디에도
   * 흔적이 없다 — "저장하되 가림" 방식이었으면 그 셋이 전부 갈라졌을 것이다.
   *
   * 🔴 **화면은 입력 내용을 지우면 안 된다.** 사전 기반 판정이라 오탐이 날 수 있고, 그때
   * 사용자가 고쳐 쓸 수단이 사라진다. `VALIDATION_FAILED` 와 갈라 둔 이유가 이것이다 —
   * 길이·빈 값 위반과 달리 **사용자가 무엇을 고쳐야 할지 모르는** 거절이다.
   */
  COMMENT_PROFANITY_DETECTED: 'COMMENT_PROFANITY_DETECTED',
  /**
   * 이미 발행을 마친 사용자가 또 발행하려 함 (409). S15P21A503-760.
   *
   * 🔴 **판정의 정본은 앱이 아니라 DB 다.** `nft_mints_user_pinned_unique`(부분 유니크,
   * `WHERE "imageCid" IS NOT NULL`)가 강제하고, 앱의 선검사는 업로드를 헛되게 하지 않으려는
   * 편의 장치일 뿐이다 — **경합으로 선검사를 통과해도 관문이 막는다**(ADR-0014 §근거 2).
   *
   * ⚠️ `NFT_MINT_NOT_READY` 와 갈라 둔다. 이쪽은 *"기회를 이미 썼다"* 라 화면이 발행 버튼
   * 자체를 없애야 하고, 저쪽은 *"아직 차례가 아니다"* 라 기다리면 된다.
   */
  NFT_ALREADY_MINTED: 'NFT_ALREADY_MINTED',
  /**
   * 발행을 시작할 수 있는 상태가 아님 (409). S15P21A503-760.
   *
   * 결정 대기(`DECIDING`)인 행에서만 민팅이 시작된다. 생성 중이거나, 이미 민팅으로 넘어갔거나,
   * 30분이 지나 폐기된 행이 여기로 온다.
   *
   * **만료도 이 코드다.** 사용자에게는 "지금은 안 된다" 로 같고, 무엇이었는지는 조회
   * API 의 상태가 말해 준다 — 409 코드를 상태 수만큼 늘리지 않는다.
   */
  NFT_MINT_NOT_READY: 'NFT_MINT_NOT_READY',
  /**
   * 발행 비용만큼의 마일리지가 없음 (422). S15P21A503-760.
   *
   * 🔴 **응모 부족(`UNPROCESSABLE_ENTITY`)과 갈라 둔다.** 발행은 1회뿐이라 화면이
   * *"얼마가 더 필요한지"* 를 말해 줄 값이 하나로 정해진다(`NFT_MINT_COST`).
   *
   * 판정은 차감과 **한 문장**에서 일어난다 — 읽고 비교한 뒤 쓰면 동시 요청 둘이 같은 잔액을
   * 읽어 둘 다 통과한다(`raffle-entries.service.ts` 와 같은 방식).
   */
  NFT_MINT_INSUFFICIENT_MILEAGE: 'NFT_MINT_INSUFFICIENT_MILEAGE',
  /**
   * 제출한 `MintCard` 서명의 만료가 이미 지났거나 임박함 (422). S15P21A503-761.
   *
   * 마감은 **FE 가 정한다** — 우리가 강제하지 않는다. 그래서 접수 시점에 여유
   * (`RELAYER_EXPIRY_MARGIN_SECONDS`)를 두고 본다. 여기서 막지 않으면 릴레이어가 가스를
   * 태워 보낸 뒤 컨트랙트의 `SignatureExpired` 로 되돌아온다.
   *
   * 사용자가 할 일은 **다시 서명하는 것** 하나다 — 마일리지는 이미 빠졌고 핀도 끝났으므로
   * 발행 자체를 다시 시작할 필요는 없다.
   */
  NFT_MINT_SIGNATURE_EXPIRED: 'NFT_MINT_SIGNATURE_EXPIRED',
  /**
   * `MintCard` 서명에서 복원한 주소가 본인 지갑이 아님 (422). S15P21A503-761.
   *
   * 🔴 **컨트랙트도 같은 검사를 한다.** 여기서 먼저 막는 것은 잘못된 서명 때문에 릴레이어
   * 가스를 태우지 않으려는 것이다 — 컨트랙트까지 가면 `InvalidSignature` 로 revert 하고,
   * 그 분류가 환불 경로를 깨울 수 있다.
   *
   * 서명 대상 네 칸(`owner`·`cid`·`nonce`·`deadline`) 중 하나라도 어긋나면 복원 주소가
   * 달라지므로, 이 코드 하나가 그 전부를 뜻한다.
   */
  NFT_MINT_SIGNATURE_INVALID: 'NFT_MINT_SIGNATURE_INVALID',
  /**
   * 이미 진행 중인 발행이 있는데 사진을 또 올림 (409). S15P21A503-758.
   *
   * 🔴 **`NFT_ALREADY_MINTED` 와 화면의 행동이 다르다.** 저쪽은 *"기회를 다 썼다"* 라
   * 발행 버튼을 없애야 하고, 이쪽은 *"이미 하고 있다"* 라 **진행 중인 화면으로 보내야**
   * 한다 — 사용자가 잃은 것이 없다.
   *
   * `NFT_MINT_NOT_READY` 와도 다르다. 그쪽은 민팅(`POST :mintId/mint`)의 거절이고
   * 이쪽은 업로드의 거절이다.
   *
   * 판정의 정본은 앱이 아니라 DB 다 — `nft_mints_user_active_unique`(부분 유니크,
   * `WHERE status IN ('GENERATING','DECIDING')`)가 강제하고, 앱의 선검사는 5MB 를 헛되게
   * 받지 않으려는 편의 장치다. **경합으로 선검사를 통과해도 INSERT 가 막힌다.**
   */
  NFT_MINT_IN_PROGRESS: 'NFT_MINT_IN_PROGRESS',
  /**
   * 올린 사진이 크기 상한을 넘음 (400). S15P21A503-758.
   *
   * 413 을 쓰지 않는다 — `api_convention.md` §2 표에 없고, 전역 필터의
   * `STATUS_FALLBACK_CODE` 에도 없어 **`INTERNAL_ERROR` 로 새어 나간다.**
   *
   * `details.maxBytes` 에 상한을 실어 화면이 숫자를 지어내지 않게 한다.
   */
  NFT_IMAGE_TOO_LARGE: 'NFT_IMAGE_TOO_LARGE',
  /**
   * 올린 사진이 PNG·JPEG 가 아님 (400). S15P21A503-758.
   *
   * **두 검사가 같은 코드로 모인다** — 멀티파트 헤더(`Content-Type`)와 실제 시그니처
   * 바이트. 사용자가 할 일이 *"다른 사진을 고르는 것"* 하나로 같아서 가르지 않는다.
   */
  NFT_IMAGE_UNSUPPORTED_TYPE: 'NFT_IMAGE_UNSUPPORTED_TYPE',
  /**
   * 응원 구단을 고르지 않아 카드를 만들 수 없음 (422). S15P21A503-759.
   *
   * GPU 가 **어느 구단 유니폼을 입힐지** 알아야 해서 `team_key` 가 필수다
   * (`ai_api_contract.md` §7-2, S15P21A503-816). 값은 `users.supportedTeam` 인데 그 칸은
   * nullable 이고 미선택이 정상값이다 — 기본값도 백필도 없다(`schema.prisma`).
   *
   * 🔴 **422 다.** `NFT_MINT_IN_PROGRESS`(409)와 뜻이 다르다 — 저쪽은 *"이미 하고 있다"* 라
   * 진행 중인 화면으로 보내야 하고, 이쪽은 *"계정이 조건을 못 갖췄다"* 라 **프로필로
   * 보내야 한다.** 성격이 같은 것은 `NFT_MINT_INSUFFICIENT_MILEAGE`(422)다.
   *
   * ⚠️ **이 코드가 입구에서만 나오는 것은 아니다.** `supportedTeam` 은 `PATCH /users/me` 로
   * 언제든 `null` 이 되므로, 업로드를 통과한 뒤 구단을 지우면 워커가 그 행을 `FAILED` 로
   * 끝낸다. 그때는 응답이 아니라 `nft_mints.generationFailReason` 에 남는다.
   */
  NFT_MINT_TEAM_REQUIRED: 'NFT_MINT_TEAM_REQUIRED',
  /**
   * GPU 서버가 생성 요청을 받지 못함 (502). S15P21A503-759.
   *
   * 업로드 요청이 사진을 **그 자리에서** GPU 로 넘기므로(원본을 DB 에 두지 않는다),
   * GPU 가 죽어 있으면 접수 자체가 실패한다.
   *
   * 🔴 **재시도 가능한 오류다.** 사용자가 할 일은 잠시 뒤 **같은 사진을 다시 올리는 것**
   * 하나다 — 우리가 사진을 들고 있지 않아 서버가 알아서 다시 시도할 수 없다. 그 대가로
   * 얼굴 사진이 DB 에 남는 구간이 없어졌다(ADR-0014 §결과 2026-09-21 정정).
   *
   * ⚠️ `AI_UNAVAILABLE`(경기 정보 `ai:8000`)과 **다른 서버다.** 코드를 빌려 쓰면 화면이
   * 어느 기능이 죽었는지 구분하지 못한다.
   */
  NFT_GENERATION_UNAVAILABLE: 'NFT_GENERATION_UNAVAILABLE',
  /**
   * GPU 가 이미 상한만큼 작업을 물고 있음 (429). S15P21A503-759.
   *
   * GPU 는 **한 장당 10~18초, 순차 처리**라 많이 보낸다고 빨리 끝나지 않는다. 상한
   * (`NFT_GENERATION_MAX_INFLIGHT`, 기본 10)을 넘으면 **받아 놓고 타임아웃을 내는 대신
   * 즉시 거절한다** — 사용자를 4분 세워 두고 실패를 알리는 것보다 정직하다.
   *
   * 🔴 **`NFT_MINT_IN_PROGRESS`(409)와 다르다.** 저쪽은 *"당신이 이미 하고 있다"* 라
   * 진행 화면으로 보내야 하고, 이쪽은 *"서버가 바쁘다"* 라 **잠시 뒤 그대로 다시 누르면
   * 된다.** 사용자 잘못이 아니다.
   *
   * ⚠️ **소프트 상한이다.** 동시 요청 둘이 같은 `count` 를 읽고 둘 다 통과할 수 있어
   * 1~2건 초과가 가능하다. 엄밀히 막으려면 DB 제약이 필요한데, 타임아웃 여유(55초)가
   * 그 정도를 흡수한다.
   *
   * `details` 에 `inFlight`·`maxInFlight` 를 실어 화면이 숫자를 지어내지 않게 한다.
   */
  NFT_GENERATION_BUSY: 'NFT_GENERATION_BUSY',
  /**
   * 프로필 사진으로 걸려는 CID 가 그 사용자의 카드가 아님 (422). S15P21A503-832.
   *
   * 🔴 **이 검사가 없으면 남의 카드를 자기 프로필로 걸 수 있다.** CID 는 공개망 주소라
   * 남의 것을 알아내는 데 아무 권한도 필요 없다 — 카드 화면에 그대로 보인다.
   *
   * ⚠️ `VALIDATION_FAILED`(400)와 갈라 둔다. 저쪽은 **모양** 위반(전역 `ValidationPipe`
   * 가 내는 것)이고 이쪽은 모양은 멀쩡한데 **뜻이 틀린** 거절이다. 성격이 같은 것은
   * `NFT_MINT_TEAM_REQUIRED`(422) · `NFT_MINT_INSUFFICIENT_MILEAGE`(422)다.
   *
   * **이미 지워진 카드도 여기로 온다.** 환불(S15P21A503-762)이 `nft_mints.imageCid` 를
   * 비우므로, 설정 요청과 환불이 겹치면 진 쪽이 이 코드를 받는다
   * (`users.service.ts` 의 `updateWithOwnedImage`).
   */
  PROFILE_IMAGE_NOT_OWNED: 'PROFILE_IMAGE_NOT_OWNED',
  /**
   * 그 경기에는 지금 베팅 이벤트를 만들 수 없음 (409). S15P21A503-862.
   *
   * **사유는 코드가 아니라 `details.reason` 이 싣는다** — `NOT_SCHEDULED` · `TOO_EARLY` ·
   * `CLOSE_PASSED` · `EVENT_EXISTS` · `PENDING_EXISTS`
   * (`modules/kbo-games/event-creation.rules.ts` 의 `CREATION_BLOCK_REASONS`).
   *
   * 🔴 **사유마다 코드를 따로 두지 않는 것이 이 티켓의 완료 기준이다.** 목록
   * (`GET /admin/kbo-games`)이 같은 값을 `reason` 으로 내보내는데, 코드로 쪼개면 두 경로의
   * 어휘가 갈라져 화면이 매핑 표를 두 벌 들게 된다.
   *
   * ⚠️ **판정을 통과한 뒤 대기 줄 UNIQUE(P2002)가 터진 경우도 여기로 온다** —
   * `details.reason` 은 `PENDING_EXISTS` 다. 판정과 생성 사이가 트랜잭션이 아니라 워커 틱이
   * 먼저 만들 수 있는데, 매핑이 없으면 **500 으로 나간다.**
   */
  GAME_EVENT_NOT_CREATABLE: 'GAME_EVENT_NOT_CREATABLE',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];
