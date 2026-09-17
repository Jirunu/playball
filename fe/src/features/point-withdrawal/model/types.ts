/**
 * 포인트 인출 도메인 타입.
 *
 * 인출은 **두 번 왕복**한다. 사용자가 서명해야 성립하는 흐름이고(백엔드는 릴레이어일 뿐이다),
 * 서명 대상에 프론트가 알 수 없는 값이 둘 들어간다 — 논스와 마켓 컨트랙트 주소.
 *
 *   ① POST .../withdrawals/intents  →  서버가 서명할 문서를 통째로 만들어 준다 (저장 없음)
 *   ② 지갑이 그 문서에 서명
 *   ③ POST .../withdrawals          →  서명을 실어 접수. **금액이 곧바로 묶인다**(차감이 아니라 예약)
 *   ④ GET /users/{userId}/withdrawals/{id}  →  소각 확정을 지켜본다. **잔액은 여기서 준다**
 *
 * ⚠️ **틀린 값으로도 서명은 정상적으로 만들어진다.** 지갑은 불평하지 않고, 실패는 컨트랙트
 * 거절로만 드러난다. 그래서 이 계층의 규율은 하나다 — **발급 응답을 손대지 않고 그대로 나른다.**
 *
 * 금액은 전부 정수 문자열이다. PointToken 은 decimals 0 이고 1P = 1코인 고정이다.
 */

import {
  WITHDRAW_STATUSES,
  type Eip712Domain,
  type WithdrawSignaturePayload,
  type WithdrawStatus,
} from '@app/shared'

// 상태·서명 페이로드 모양은 @app/shared 가 원본이다. 여기서 다시 적지 않는다 —
// 컨트랙트·백엔드·프론트가 같은 정의를 봐야 서명이 성립한다.
export { WITHDRAW_STATUSES }
export type { Eip712Domain, WithdrawStatus }

/* ── 오류 코드 ── */

/**
 * 인출 전용 오류 코드. 공통 코드(`NOT_FOUND` 등)는 `app/types.ts` 에 있다.
 *
 * `BET_INSUFFICIENT_BALANCE` 를 재사용하지 않는다 — 인출하다 막힌 사용자에게 베팅 안내가
 * 나가면 안 된다(백엔드도 같은 이유로 코드를 따로 뒀다).
 */
export const WITHDRAW_ERROR_CODES = [
  'WITHDRAW_INSUFFICIENT_BALANCE',
  'WITHDRAW_AMOUNT_INVALID',
  'WITHDRAW_CHAIN_REJECTED',
] as const

export type WithdrawErrorCode = (typeof WITHDRAW_ERROR_CODES)[number]

/* ── 발급 (①) ── */

/** 서명 재료 발급 요청. 지갑 주소를 보내지 않는다 — 서버가 바인딩 지갑으로 채운다. */
export type WithdrawIntentRequest = {
  /** 정수 문자열. 앞자리 0 은 서버가 400 으로 막는다. */
  amount: string
}

/** EIP-712 타입 정의 한 줄. */
export type Eip712Field = { name: string; type: string }

/**
 * 지갑에 **그대로** 넘길 서명 문서. `eth_signTypedData_v4` 의 인자 규격이다.
 *
 * `types` 에 `EIP712Domain` 이 들어 있고 **빼지 않는다** — 지갑이 요구한다.
 */
export type WithdrawSigningDocument = {
  primaryType: 'Withdraw'
  domain: Eip712Domain
  types: Record<string, Eip712Field[]>
  message: WithdrawSignaturePayload
}

/* ── 접수 (③) ── */

/**
 * 접수 요청. **네 값이 전부 서명한 문서에서 온다** — 조립은 `toSubmitRequest` 가 한다.
 *
 * 베팅과 달리 요청에서 따로 가져오는 값이 없다. 인출은 이벤트와 무관해서 `eventId` 가 없고,
 * 금액·논스·만료가 모두 서명 대상이다.
 */
export type WithdrawSubmitRequest = {
  /** 발급받은 값 그대로. 고쳐 보내면 400 이다. */
  amount: string
  /** 앞자리 0 없는 78자 이하 10진 정수. **인출마다 새 값이어야 한다.** */
  nonce: string
  /** **유닉스 초 정수.** ISO 문자열이 아니다. */
  deadline: number
  /** `0x` + 130자 hex. */
  signature: string
}

/**
 * 인출 한 건.
 *
 * 접수 응답(`POST withdrawals`)과 단건 조회(`GET /users/{userId}/withdrawals/{id}`)가
 * 거의 같은 모양이라
 * 타입을 하나로 둔다 — 조회에만 있는 `createdAt`·`failReason` 이 optional 이다.
 *
 * **잔액이 없다.** 정본은 `GET /api/v1/users/{userId}` 하나다.
 */
export type WithdrawalReceipt = {
  /** 원장 줄 ID. **문자열이다** — BIGINT 라 number 로 다루면 정밀도를 잃는다. */
  id: string
  /**
   * `REQUESTED` 는 **처리 중**이다(접수됐고 소각 확정 대기, 금액은 그때까지 묶여 있다).
   * `COMPLETED` 는 확정 — **잔액이 실제로 주는 자리는 여기 하나뿐이다.**
   * `FAILED` 는 실패(묶여 있던 금액이 풀린 상태).
   * **`BURNED` 는 백엔드가 저장하지 않는다** — 모킹 지급에는 대기 단계가 없다.
   */
  status: WithdrawStatus
  amount: string
  /** 소각 트랜잭션을 보낸 체인. 보낸 것이 없으면 `null`. */
  chainId: number | null
  /**
   * ⚠️ `null` 은 "안 보냈다" 가 아니라 **"보냈는지 모른다"** 일 수 있다. 전송은 나갔는데
   * 해시 기록이 실패한 경우가 여기 온다 — 화면이 실패로 단정하지 않는다.
   */
  txHash: string | null
  /** 조회 응답에만 있다(ISO 8601). */
  createdAt?: string
  /** `status` 가 `FAILED` 일 때만 채워진다. */
  failReason?: string | null
  /**
   * 잠긴 인출액이 **늦어도 언제 돌아오는지** (ISO 8601, S15P21A503-613).
   *
   * 아직 체인에 나가지 않은 건(`REQUESTED` + `txHash` 가 `null`)에만 값이 있다. 값은 서명
   * 마감 시각이며, 그 시각을 지나면 그 접수는 더 보낼 수 없어 **배출기가 수 초 안에
   * `FAILED` 로 확정하고 예약을 푼다** — 초 단위로 정확한 약속이 아니라 "이때쯤 풀린다" 는
   * 예정이다.
   *
   * ⚠️ `null` 은 **"안 돌아온다" 가 아니라 "자동 회수 대상이 아니다"** 다. 이미 체인에 나간
   * 건은 소각이 성사됐는지부터 가려야 해서 예정 시각을 말할 수 없다.
   *
   * 접수 응답(`POST withdrawals`)에는 이 칸이 없어 거기서도 `null` 이다 — 확인 화면은 첫
   * 폴링에서 값을 받는다.
   */
  recoverBy: string | null
}

/* ── 내역 (④) ── */

/** 내 인출 내역 조회 조건. `page` 는 1부터다. */
export type MyWithdrawalsQuery = {
  page: number
  size: number
}

/**
 * 인출 내역 한 페이지.
 *
 * 페이지 정보는 **`data` 안에** 들어온다 — 봉투의 형제가 아니다(`api_convention` §7).
 * `totalPages` 는 0건이면 **0** 이다. 1로 두면 화면이 "1쪽 중 1쪽" 이라면서 목록은 빈다.
 */
export type MyWithdrawalsPage = {
  items: WithdrawalReceipt[]
  page: number
  size: number
  totalElements: number
  totalPages: number
}
