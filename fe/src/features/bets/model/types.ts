/**
 * 베팅 접수 도메인 타입.
 *
 * 베팅은 **두 번 왕복**한다. 한 번에 끝나지 않는 이유는 서명 대상에 프론트가 알 수 없는 값이
 * 둘 들어가기 때문이다 — 온체인 이벤트 번호(목록·상세는 DB 기본키만 준다)와 마켓 컨트랙트
 * 주소(`fe/.env` 의 자리는 비어 있다).
 *
 *   ① POST /bets/intents  →  서버가 서명할 문서를 통째로 만들어 준다
 *   ② 지갑이 그 문서에 서명
 *   ③ POST /bets          →  서명을 실어 접수. 금액이 곧바로 묶인다(차감이 아니라 예약)
 *
 * ⚠️ **틀린 값으로도 서명은 정상적으로 만들어진다.** 지갑은 불평하지 않고, 접수도 성공하고,
 * 실패는 수십 초 뒤 온체인 거절로만 드러난다. 그래서 이 계층의 규율은 하나다 —
 * **발급 응답을 손대지 않고 그대로 나른다.**
 */

import {
  BET_STATUSES,
  type BetSignaturePayload,
  type BetStatus,
  type BettingEventStatus,
  type Eip712Domain,
} from '@app/shared'

import { CLAIM_STATUSES, type ClaimStatus } from '@/features/claims'

// 상태·서명 페이로드 모양은 @app/shared 가 원본이다. 여기서 다시 적지 않는다 —
// 컨트랙트·백엔드·프론트가 같은 정의를 봐야 서명이 성립한다.
export { BET_STATUSES }
export type { BetStatus, BettingEventStatus, Eip712Domain }

/* ── 오류 코드 ── */

/**
 * 베팅 전용 오류 코드. 공통 코드(`NOT_FOUND` 등)는 `app/types.ts` 에 있다.
 *
 * `BET_NONCE_DUPLICATED` 만 **서명 재료 발급부터 다시** 받아야 하는 경우다. 나머지는 다시
 * 서명해도 결과가 같다. 화면 문구는 S15P21A503-333 이 붙인다.
 */
export const BET_ERROR_CODES = [
  'BET_EVENT_CLOSED',
  'BET_ALREADY_PLACED',
  'BET_NONCE_DUPLICATED',
  'BET_AMOUNT_OUT_OF_RANGE',
  'BET_INSUFFICIENT_BALANCE',
] as const

export type BetErrorCode = (typeof BET_ERROR_CODES)[number]

/* ── 발급 (①) ── */

/** 서명 재료 발급 요청. 지갑 주소를 보내지 않는다 — 서버가 바인딩 지갑으로 채운다. */
export type BetIntentRequest = {
  /**
   * 이벤트의 **DB 기본키**. 목록·상세 응답의 `id` 를 그대로 쓴다.
   * **온체인 이벤트 번호가 아니다** — 그 값은 서버가 채워 `message.eventId` 에 넣는다.
   */
  eventId: string
  /** 0부터. 이벤트의 `options[].optionIndex` 중 하나. */
  optionIndex: number
  /** 표시 단위 정수 문자열. number 로 다루지 않는다. */
  amount: string
}

/** EIP-712 타입 정의 한 줄. */
export type Eip712Field = { name: string; type: string }

/**
 * 지갑에 **그대로** 넘길 서명 문서. `eth_signTypedData_v4` 의 인자 규격이다.
 *
 * `types` 에 `EIP712Domain` 이 들어 있고 **빼지 않는다** — 지갑이 요구한다.
 * (그 항목을 빼야 하는 것은 ethers 의 `signTypedData` 를 쓸 때뿐이다.)
 */
export type BetSigningDocument = {
  primaryType: 'Bet'
  domain: Eip712Domain
  types: Record<string, Eip712Field[]>
  message: BetSignaturePayload
}

/* ── 접수 (③) ── */

/**
 * 접수 요청.
 *
 * `nonce`·`deadline` 은 발급 응답의 값을 **그대로** 싣는다. 한 글자만 달라도 서명이 깨지고,
 * 그 실패는 접수 성공 뒤 온체인에서야 드러난다. 조립은 `toSubmitRequest` 가 한다.
 */
export type BetSubmitRequest = {
  /** DB 기본키. ⚠️ 서명 문서의 `message.eventId`(온체인 번호)가 아니다. */
  eventId: string
  optionIndex: number
  amount: string
  /** 발급받은 값 그대로. 앞자리 0 도 `0x` 표기도 안 된다. */
  nonce: string
  /** **유닉스 초 정수.** ISO 문자열이 아니다. */
  deadline: number
  /** `0x` + 130자 hex. */
  signature: string
}

/**
 * 접수 결과.
 *
 * `status` 는 **항상 `QUEUED`** 다. 확정(`CONFIRMED`)·거절(`REJECTED`)은 배치가 체인에 오른 뒤
 * 인덱서가 바꾼다 — **이 응답은 체결을 보장하지 않는다.**
 */
export type BetReceipt = {
  /** 베팅 줄 ID. BIGINT 라 문자열이다. */
  id: string
  status: BetStatus
  eventId: string
  optionIndex: number
  amount: string
  /** 저장된 논스. 확정·거절이 이 값으로 이 줄을 찾는다. */
  nonce: string
  /**
   * 서명 만료 시각. **여기는 ISO 8601 이다** — 요청의 `deadline`(유닉스 초)과 이름이 다른 것은
   * 의도적이다. 같은 이름이면 서명에 이 값을 넣는 실수가 난다.
   */
  deadlineAt: string
  /**
   * 예약이 빠진 가용 베팅액. 접수와 예약이 한 트랜잭션이라 이미 확정된 값이다
   * (`be/src/balance/ledger.ts` 의 `availableForBet`).
   *
   * ⚠️ **접수 시점의 값이다.** 이 베팅이 거절되면 예약이 풀려 다시 늘어난다.
   * 잔액의 정본은 `GET /api/v1/users/{userId}` 다.
   */
  pointBalance: string
}

/* ── 예상 수령액 견적 (S15P21A503-319) ── */

/** 견적을 물을 때 보내는 값. 접수 발급(`BetIntentRequest`)과 필드가 같다. */
export type PayoutQuoteQuery = {
  eventId: string
  optionIndex: number
  /** 앞자리 0 이 없는 양의 정수 문자열. `checkBetAmount` 가 정규화한 값을 그대로 쓴다. */
  amount: string
}

/**
 * 견적 응답 (`GET /api/v1/bets/quotes`).
 *
 * ## 🔴 상세 조회의 `oddsBp` 와 다른 값이다
 *
 * 상세(`BettingEventDetailOption.oddsBp`, S15P21A503-317)는 **내 베팅이 반영되기 전** 값이라
 * 그것으로 곱하면 항상 실제보다 후하다. 백엔드가 예까지 들어 못박아 두었다:
 *
 *     현재 풀 30000 (선택지0 = 20000), oddsBp = 14250
 *     5000 × 14250 / 10000 = 7125   ← 상세 조회로 계산한 값
 *     실제(5000 반영)              = 6650   ← 이 API 가 주는 값
 *
 * ## 확정값이 아니다
 *
 * 뒤에 들어오는 남의 베팅이 풀을 다시 바꾼다. 실제 지급액은 **마감 시점 풀**로 정해진다.
 * 화면 문구가 그 사실을 말해야 한다.
 */
export type PayoutQuote = {
  /**
   * 요청값 되울림. **늦게 도착한 응답을 버리는 데 쓴다.**
   *
   * 이 엔드포인트는 금액을 고칠 때마다 불려서 응답 순서가 뒤집힐 수 있다. 이 세 칸이 없으면
   * 화면이 *"방금 지운 금액의 견적"* 을 표시하게 된다 (백엔드 DTO 주석).
   */
  eventId: string
  optionIndex: number
  amount: string
  /**
   * 견적을 낼 수 있었는가. `false` 면 아래 세 값이 모두 `null` 이다.
   *
   * ⚠️ **경기 상태 때문에 `false` 가 되지는 않는다** — 마감·정산·취소는 409 로 온다.
   * 여기서 `false` 는 체인을 읽지 못했거나 온체인 경기가 아닐 때(시드 데이터)다.
   */
  available: boolean
  /**
   * 적중 시 받는 금액. 표시 단위 정수 문자열이며 **원금을 포함한다**
   * (5000 을 걸어 6650 이면 순이익은 1650). 화면이 "수익" 으로 읽히면 안 된다.
   */
  expectedPayout: string | null
  /**
   * 이 금액을 건 뒤의 배당률. 기준점 정수 문자열로 `10000` 이 원금 그대로다.
   *
   * ⚠️ **상세의 센티널(`ODDS_UNAVAILABLE`, `'0'`)과 표현이 다르다.** 여기는 산정 불가를
   * `null` 로 준다. `formatOdds` 에 `null` 을 넘기면 정규식을 통과하지 못해 `unreadable`
   * (*"서버가 이상함"*)로 떨어지므로, **`null` 은 그 앞에서 갈라야 한다.**
   */
  oddsBp: string | null
  /** 풀을 읽은 블록 번호. 이 견적이 "언제의 판" 인지를 가리킨다. */
  oddsBlockNumber: string | null
}

/* ── 내 참가 내역 (Slice 1.4.7) ── */

/**
 * BE가 응답 시점에 계산하는 수령 상태. DB에 저장하는 상태가 아니다.
 *
 * **정의는 `features/claims` 에 있고 여기서는 다시 적지 않는다** (S15P21A503-337 에서 합침).
 * 같은 5종을 두 파일이 각자 들고 있으면 한쪽만 고쳐지는 날 조용히 어긋난다 —
 * `CANCELED`/`CANCELLED` 로 목록이 통째로 죽었던 것과 같은 종류의 사고다.
 * 판정 규칙도 문구도 수령 도메인 소유라 그쪽을 정본으로 둔다.
 */
export { CLAIM_STATUSES }
export type { ClaimStatus }

/** 화면이 정산 결과를 구분할 때 쓰는 파생 상태. */
export const SETTLEMENT_TYPES = [
  'UNSETTLED',
  'PAYOUT',
  'NO_WINNER',
  'NO_PAYOUT',
  'CANCELLED_REFUND',
] as const

export type SettlementType = (typeof SETTLEMENT_TYPES)[number]

/** 내 베팅 목록 API의 한 항목. 외부 응답 모양을 그대로 보존한다. */
export type MyBetResponse = {
  eventId: string | number
  eventTitle: string
  optionIndex: number
  optionLabel: string
  amount: string
  betStatus: BetStatus
  createdAt: string
  betTxHash: string | null
  /** 베팅이 기록된 체인 ID. 체인에 실리지 않은 건은 `null`. */
  chainId: number | null
  rejectReason: string | null
  eventStatus: BettingEventStatus
  winningOptionIndex: number | null
  /** 서버가 내려준 적중 판정. `null` 은 "아직 판정할 것이 없다". */
  isHit: boolean | null
  settledAt: string | null
  payoutAmount: string | null
  /** 정산 확정 로그에서 받은 전체 풀. 아직 정산되지 않았거나 응답에 없으면 `null`. */
  totalPool: string | null
  /** 정산 확정 로그에서 받은 승자 측 풀. 아직 정산되지 않았거나 응답에 없으면 `null`. */
  winnerPool: string | null
  /** 정산 확정 로그에서 받은 수수료 금액. 프론트에서 계산하지 않는다. */
  rake: string | null
  claimStatus: ClaimStatus | null
  claimedAt: string | null
  claimTxHash: string | null
  /**
   * 이 베팅으로 적립된 마일리지 (S15P21A503-338).
   *
   * ⚠️ **아직 서버가 주지 않는 필드다.** `GET /users/{userId}/claims` 항목에 추가를 요청해 둔
   * 상태이고
   * (`fe/docs/api/my-bets-mileage.md`), 목업만 값을 낸다. 없으면 `null` 이다.
   */
  mileageAmount: string | null
}

/**
 * 적중 집계 (S15P21A503-511).
 *
 * 🔴 **필터·페이지와 무관한 전적 전체다.** `?status=QUEUED` 로 걸러도 이 값은 그대로다.
 * 그래서 표에 보이는 줄 수와 `settledBets` 는 원래 다르다 — 취소된 경기와
 * `QUEUED`·`REJECTED` 는 분모에서 빠진다.
 */
export type BetHitSummary = {
  /**
   * 0~1 사이 비율. 소수 4자리.
   *
   * 🔴 **분모가 0 이면 `0` 이 아니라 `null` 이다.** `0` 은 "다 틀렸다" 이고 `null` 은
   * "아직 판정할 것이 없다" 다 — 가입 직후에 0% 를 보여주면 한 번도 못 맞힌 사람이 된다.
   */
  hitRate: number | null
  /** 분모. 체결됐고 정산까지 끝난 내 베팅 수. */
  settledBets: number
  /** 분자. 그중 승리 선택지를 고른 수. */
  hitBets: number
}

/** 내 베팅 목록 API의 페이지 응답. 항목은 파싱된 API 응답 타입이다. */
export type MyBetsPageResponse = BetHitSummary & {
  items: MyBetResponse[]
  page: number
  size: number
  totalElements: number
  totalPages: number
}

/**
 * 내 베팅 한 건.
 *
 * ⚠️ **계약이 아직 가정이다.** BE 에 내 베팅 목록 조회가 없어(`bets` 컨트롤러는 POST 둘뿐)
 * `GET /api/v1/users/{userId}/claims` 의 `CONFIRMED` 고정 필터를 열어 달라고 요청해 둔 상태다
 * (`fe/docs/api/my-bets.md`). 확정되면 **파서만** 고친다.
 *
 * **베팅 줄 id 가 없다.** 가정한 응답에 그 값이 없고, 한 사람이 한 경기에 한 번만 걸 수
 * 있으므로 `eventId` 가 사실상 유일 키다.
 */
export type MyBet = {
  /** 이벤트 DB 기본키. 목록의 key 로도 쓴다. */
  eventId: string
  eventTitle: string
  optionIndex: number
  optionLabel: string
  /** 정수 문자열. */
  amount: string
  /** 처리 상태. 이벤트 상태(OPEN/CLOSED/…)와 다른 축이다. */
  betStatus: BetStatus
  /** 참가 시각. ISO 8601. */
  createdAt: string
  /**
   * 베팅이 기록된 트랜잭션. **수령(claim) 트랜잭션이 아니다.**
   * 확정 전이거나 거절된 건은 `null`.
   */
  betTxHash: string | null
  /**
   * `betTxHash` 가 기록된 체인 ID (S15P21A503-399).
   *
   * **탐색기 링크를 이 값으로 만든다.** 설정된 체인(`targetChain`) 하나로 가정하면, 개발 중
   * 체인을 오간 기록이 섞였을 때 틀린 탐색기를 가리킨다. `null` 이면 설정된 체인으로 떨어진다.
   */
  chainId: number | null
  /**
   * 거절 사유 코드. `@app/shared` 의 `REJECT_REASON_MESSAGES` 로 문구를 만든다.
   * 모르는 코드나 `null` 이면 화면이 일반 문구로 떨어진다.
   */
  rejectReason: string | null
  /**
   * 서버가 내려준 적중 판정 (S15P21A503-399). `settlementType` 을 파생할 때 먼저 본다.
   *
   * **`false` 는 "틀렸다" 이지 "아직 모른다" 가 아니다.** `null` 은 판정할 것이 없다는 뜻으로,
   * 정산 전 · 취소된 경기 · `QUEUED`/`REJECTED` 가 여기 해당한다.
   */
  isHit: boolean | null
  /** API 정산 필드에서 매퍼가 파생한 정산 종류. */
  settlementType: SettlementType
  /** 정산 결과. 미정산이면 `null`. 정수 문자열을 유지한다. */
  payoutAmount: string | null
  /** 서버가 내려준 정산 전체 풀. 정수 문자열을 유지한다. */
  totalPool: string | null
  /** 서버가 내려준 승자 측 풀. 정수 문자열을 유지한다. */
  winnerPool: string | null
  /** 서버가 내려준 수수료 금액. 정수 문자열을 유지한다. */
  rake: string | null
  /** BE가 계산한 수령 상태. 대기·거절 행에는 없을 수 있다. */
  claimStatus: ClaimStatus | null
  /** 수령 확정 시각. */
  claimedAt: string | null
  /** 수령 트랜잭션 해시. */
  claimTxHash: string | null
  /**
   * 이 베팅으로 적립된 마일리지. 정수 문자열을 유지한다.
   *
   * **`null` 은 적립이 없었다는 뜻이다** — 적중자 0명이거나 경기가 취소된 경우다
   * (S15P21A503-291: 원금이 전액 환불되어 실제 지출이 0이라 적립하지 않는다).
   * 화면은 `null` 일 때 칸을 그리지 않는다. `0 M` 로 쓰면 "적립됐는데 0" 으로 읽힌다.
   */
  mileageAmount: string | null
}

/** `page` 는 1부터. `status` 를 생략하면 전체다. */
export type MyBetsQuery = {
  page: number
  size: number
  status?: BetStatus
}

/** 모양을 `BettingEventPage`·`PointTransactionsPage` 와 맞춘다. 화면의 페이지 처리 코드가 같아진다. */
export type MyBetsPage = BetHitSummary & {
  items: MyBet[]
  page: number
  size: number
  totalElements: number
  totalPages: number
}
