/**
 * 수령(claim) 도메인 타입.
 *
 * 수령은 **두 번 왕복**한다. 인출과 같은 모양이고, 이유도 같다 — 서명 대상에 프론트가 알 수
 * 없는 값이 들어간다(온체인 이벤트 번호와 마켓 컨트랙트 주소).
 *
 *   ① POST /claims/intents      →  서버가 서명할 문서를 통째로 만들어 준다 (저장 없음)
 *   ② 지갑이 그 문서에 서명
 *   ③ POST /claims              →  서명을 실어 접수. **202 다 — 수령 완료가 아니다**
 *   ④ GET /users/{userId}/claims/{eventId}  →  CLAIMED 로 바뀌기를 지켜본다
 *
 * ⚠️ **③ 이 성공해도 돈은 아직 안 왔다.** 응답 시점에 채굴이 끝나지 않았고 체인이 되돌릴 수도
 * 있다. `claimedAt` 이 찍히는 것은 인덱서가 온체인 `Claimed`/`Refunded` 로그를 받은 뒤다.
 *
 * **서명에 금액이 없다.** 지급액은 컨트랙트가 풀에서 계산한다. 화면에 보여줄 금액은
 * `payoutAmount` 에서 온다.
 */

import { CLAIM_EIP712_TYPES, type BettingEventStatus, type Eip712Domain } from '@app/shared'

// 서명 타입 원본은 @app/shared 다. 여기서 다시 적지 않는다 —
// 컨트랙트·백엔드·프론트가 같은 정의를 봐야 서명이 성립한다.
export { CLAIM_EIP712_TYPES }
export type { BettingEventStatus, Eip712Domain }

/* ── 수령 상태 ── */

/**
 * 수령 상태 5종.
 *
 * **`@app/shared` 에 없다.** DB 에 저장되는 값이 아니라 응답 시점에 서버가 계산하는 파생값이라
 * 공유 패키지에 올리지 않는다고 백엔드가 정했다(`be/src/modules/claims/claim-status.ts`).
 * 그래서 이 목록은 FE 가 들고 런타임에 검증한다.
 *
 * **프론트가 판정하지 않는다.** `payoutAmount`·`claimedAt`·`claimTxHash` 세 칸의 조합으로
 * 직접 계산하면 같은 규칙이 두 곳에 생기고, 한쪽만 고쳐지는 날 화면이 거짓을 말한다.
 */
export const CLAIM_STATUSES = [
  /** 결과 대기. **폴링하지 않는다** — 관리자가 언제 확정할지 알 수 없다. */
  'PENDING_SETTLEMENT',
  /** 수령 버튼을 띄운다. */
  'CLAIMABLE',
  /**
   * 접수됐고 **아직 안 보냈다** (S15P21A503-693).
   *
   * 백엔드가 수령을 큐로 바꾸면서 생긴 구간이다 — 전에는 요청 안에서 즉시 보내
   * `CLAIMABLE` 다음이 곧 `CLAIMING` 이었다.
   *
   * 🔴 **`CLAIMING` 과 함께 폴링해야 한다.** 여기서 멈추면 배출을 기다리는 동안 화면이
   * 죽은 것처럼 보이고, 사용자가 수령 버튼을 다시 누른다.
   */
  'ACCEPTED',
  /** 보냈고 확정 대기. `ACCEPTED` 와 함께 폴링한다. */
  'CLAIMING',
  /** 수령 완료. 폴링을 멈추고 잔액을 다시 읽는다. */
  'CLAIMED',
  /** 미적중이거나 적중자 0명. 새로고침해도 달라지지 않는다. */
  'NOTHING_TO_CLAIM',
] as const

export type ClaimStatus = (typeof CLAIM_STATUSES)[number]

/* ── 오류 코드 ── */

/**
 * 수령 전용 오류 코드. 공통 코드(`NOT_FOUND` 등)는 `app/types.ts` 에 있다.
 *
 * 넷 중 **`CLAIM_CHAIN_REJECTED` 만 다시 시도가 의미 있다.** 나머지 셋은 상태가 바뀌기 전에는
 * 몇 번을 눌러도 같은 답이 온다.
 */
export const CLAIM_ERROR_CODES = [
  'CLAIM_NOT_SETTLED',
  'CLAIM_NOTHING_TO_CLAIM',
  'CLAIM_ALREADY_CLAIMED',
  'CLAIM_CHAIN_REJECTED',
] as const

export type ClaimErrorCode = (typeof CLAIM_ERROR_CODES)[number]

/* ── 발급 (①) ── */

/** 서명 재료 발급 요청. 지갑 주소를 보내지 않는다 — 서버가 바인딩 지갑으로 채운다. */
export type ClaimIntentRequest = {
  /**
   * 이벤트의 **DB 기본키**. 내 참가 내역의 `eventId` 를 그대로 쓴다.
   * **온체인 이벤트 번호가 아니다** — 그 값은 서버가 채워 `message.eventId` 에 넣는다.
   */
  eventId: string
}

/** EIP-712 타입 정의 한 줄. */
export type Eip712Field = { name: string; type: string }

/**
 * 지갑에 **그대로** 넘길 서명 문서. `eth_signTypedData_v4` 의 인자 규격이다.
 *
 * `types` 에 `EIP712Domain` 이 들어 있고 **빼지 않는다** — 지갑이 요구한다.
 */
export type ClaimSigningDocument = {
  primaryType: 'Claim'
  domain: Eip712Domain
  types: Record<string, Eip712Field[]>
  /**
   * ⚠️ `message.eventId` 는 **온체인 번호**다. 요청에 넣은 DB 기본키와 다른 값이고,
   * 접수 요청에는 DB 기본키를 실어야 한다. 둘을 바꿔 넣으면 서명이 조용히 거절된다.
   */
  message: {
    eventId: string
    bettor: string
    nonce: string
    /** **유닉스 초 정수.** ISO 문자열이 아니다. */
    deadline: number
  }
}

/* ── 접수 (③) ── */

/**
 * 접수 요청.
 *
 * `nonce`·`deadline` 은 발급 응답의 값을 **그대로** 싣는다. 조립은 `toSubmitRequest` 가 한다.
 */
export type ClaimSubmitRequest = {
  /** DB 기본키. ⚠️ 서명 문서의 `message.eventId`(온체인 번호)가 아니다. */
  eventId: string
  nonce: string
  deadline: number
  /** `0x` + 130자 hex. */
  signature: string
}

/**
 * 접수증. **영수증이 아니다.**
 *
 * 수령 성사 여부는 인덱서가 로그로 확인한다. 이 응답이 말하는 것은 "체인으로 보냈다" 까지다.
 */
export type ClaimTxReceipt = {
  /** 🔴 접수 시점에는 `null` 이다 (S15P21A503-693) — 전송을 워커가 배출한다 */
  chainId: number | null
  /** 🔴 접수 시점에는 `null` 이다. 진행은 `claimStatus` 로 본다 */
  txHash: string | null
  /**
   * 이 트랜잭션에 배정된 **계정 논스**(릴레이어 전송 순번).
   * ⚠️ 요청에 실은 서명 논스(비트맵 논스)와 다른 값이다.
   */
  nonce: string
}

/* ── 단건 조회 (④) ── */

/**
 * 내 수령 건 하나. `GET /users/{userId}/claims/{eventId}` 응답이고, 목록 항목과 같은 모양이다.
 *
 * 폴링 중 실제로 변하는 것은 `claimStatus`·`claimedAt`·`claimTxHash` 셋뿐이다.
 */
export type MyClaim = {
  eventId: string
  eventTitle: string
  /** 경기 상태. **저장된 값 그대로다** — 조회 시점 마감 판정을 하지 않는다. */
  eventStatus: BettingEventStatus
  optionIndex: number
  optionLabel: string
  /** 내가 건 금액. 정수 문자열. */
  amount: string
  /** 승리 선택지. 정산 전이거나 취소된 경기면 `null`. */
  winningOptionIndex: number | null
  settledAt: string | null
  /**
   * 수령할 금액.
   *
   * 🔴 **`null` 과 `"0"` 의 뜻이 다르다.** `null` 은 아직 정산되지 않았다는 뜻이고 `"0"` 은
   * 받을 것이 없다는 뜻이다. 둘을 같게 취급하면 정산 전 이벤트에 "받을 배당 없음" 이 뜬다.
   */
  payoutAmount: string | null
  claimStatus: ClaimStatus
  /** 수령 **확정** 시각. 접수 시점이 아니다. */
  claimedAt: string | null
  /** 접수 직후 채워진다 — 값이 있다고 수령이 끝난 것은 아니다. 완료 판정은 `claimedAt` 이 한다. */
  claimTxHash: string | null
}
