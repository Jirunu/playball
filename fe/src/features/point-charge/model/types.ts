/**
 * 포인트 충전 도메인 타입.
 *
 * 금액은 전부 **정수 문자열**이다. PointToken 은 소수점 0 이고(`docs/adr/0005-closed-point-token.md`)
 * 1코인 = 1P 고정 환율이라 변환이 없다. `number` 로 다루지 않는 이유는 잔액이 체인 값이라
 * 자바스크립트 안전 정수 범위를 넘을 수 있고, `Number()` 를 한 번 거치면 조용히 값이 틀어지기
 * 때문이다. 비교는 `BigInt` 로 한다.
 */

import type { ChargeStatus, MockPaymentResult, PointTransactionStatus } from '@app/shared'

/** 화면에 버튼으로 놓는 금액. 오름차순으로 둔다 — 렌더 순서가 이 순서다. */
export const CHARGE_AMOUNT_PRESETS = ['10000', '50000', '100000'] as const

/**
 * 충전 금액의 단위 (S15P21A503-666).
 *
 * 화면에는 **직접 입력칸이 없고** 위 버튼 누적으로만 금액을 만들므로, 정상 경로에서는 이
 * 단위를 벗어난 값이 **구조적으로 생기지 않는다.** 그런데도 검사가 필요한 이유는
 * `ChargeConfirmPage` 가 **쿼리 파라미터로 금액을 받기** 때문이다 — 주소창에 15000 을 직접
 * 넣는 경로가 있다.
 */
export const CHARGE_AMOUNT_STEP = '10000'

/**
 * 한 번에 충전할 수 있는 하한·상한.
 *
 * 🔴 **상한은 백엔드의 일일 한도(`DAILY_CHARGE_MAX_PER_USER`, 기본 100,000)에 맞춘 값이다**
 * (S15P21A503-666). 그 전에는 1,000,000 이라 **서버 한도보다 10배 컸고**, 사용자가 결제를
 * 다 마친 뒤에야 `DAILY_CHARGE_LIMIT_EXCEEDED` 로 거절당했다. 그 거절은 결제 승인 뒤라
 * `REFUND_REQUIRED:`(사람이 환불해야 하는 실패)로 남는다.
 *
 * ⚠️ **서버가 `DAILY_CHARGE_MAX_PER_USER` 를 바꾸면 이 값도 함께 바꿔야 한다.** 응답의
 * `dailyChargeLimit` 을 쓰지 않고 상수로 둔 이유는 `ChargeConfirmPage` 가 잔액을 조회하지
 * 않기 때문이다 — 그 화면의 URL 직접 진입을 막을 수단이 이것뿐이다.
 *
 * 🔴 **이 둘은 형식 검증일 뿐 실제 차단이 아니다.** 오늘 남은 금액은 응답의
 * `dailyChargeRemaining` 이고, 최종 판정은 서버가 한다.
 */
export const CHARGE_AMOUNT_MIN = '10000'
export const CHARGE_AMOUNT_MAX = '100000'

/**
 * 충전 요청. **신청과 결제 결과를 한 번에 보낸다** — 모킹 PG 는 서버가 기다릴 대상이 없어서
 * 프론트가 결과를 정해 실어 보낸다(S15P21A503-174).
 *
 * `failReason` 은 싣지 않는다. 서버가 기본 문구를 넣고, 시연에서 사유를 고를 이유가 없다.
 */
export type ChargeRequest = {
  /** 모킹 PG 의 결제 요청 식별자. 프론트가 만든다. 같은 값으로 두 번 오면 409 다. */
  paymentId: string
  /** 정수 문자열. 앞자리 0 은 서버가 400 으로 막는다. */
  amount: string
  paymentResult: MockPaymentResult
}

/**
 * 충전 한 건의 상태.
 *
 * 신청 응답(`POST charges`)과 조회 응답(`GET charges/:id`)이 **같은 모양**이다 — 조회에만
 * `createdAt` 이 더 붙는다. 백엔드가 "화면은 둘을 같은 렌더러로 처리한다" 를 의도로 적어
 * 두었으므로 타입도 하나로 둔다 — `createdAt` 만 optional 이다.
 */
export type ChargeResult = {
  /** 원장 줄 ID. **문자열이다** — BIGINT 라 number 로 다루면 정밀도를 잃는다. */
  id: string
  /**
   * `PAID` 는 **처리 중**이다(결제는 끝났고 민팅 확정 대기). `COMPLETED` 는 확정,
   * `FAILED` 는 거절이거나 체인이 민팅을 거부한 것이다.
   * **`REQUESTED` 는 모킹 PG 흐름에 나타나지 않는다.**
   */
  status: ChargeStatus
  amount: string
  /** 조회 응답에만 있다(ISO 8601). 신청 응답에는 없어서 optional 이다. */
  createdAt?: string
  chainId: number | null
  /**
   * ⚠️ `null` 은 "안 보냈다" 가 아니라 **"보냈는지 모른다"** 다. 전송은 나갔는데 해시 기록이
   * 실패했을 수 있다(백엔드 DTO). 이 값이 없다고 실패로 읽으면 정상 충전을 실패로 보여준다.
   */
  txHash: string | null
  failReason: string | null
}

/**
 * 내역 한 줄이 어느 축에 속하는지.
 *
 * **원장(`point_transactions`)의 `direction` 과 같은 값이다** — `@app/shared` 의
 * `POINT_DIRECTIONS` 가 원본이고, 이 표는 그 원장만 보여준다.
 *
 * 예전에 있던 `SPEND`(사용)는 지웠다(담당자 결정, 2026-09-08). 베팅은 `bets`, 응모는
 * `raffle_entries` 라 **이 원장에 들어오지 않는 값**이었고, 포인트를 어디에 썼는지는
 * 헤더의 **내 베팅**(`/account/bets`, `-335`)에서 본다. 축을 남겨 두면 눌러도 늘 비어 있는
 * 필터가 되고, 사용자는 그 화면이 있다는 것을 모른 채 여기서 찾는다.
 *
 * ⚠️ 마일리지는 ADR-0008 이 차감 원장을 두지 않기로 해서 이 원장에 줄이 없다. 그 축은
 * `features/mileage` 가 별도 API 로 그린다 (S15P21A503-400).
 */
export const HISTORY_DIRECTIONS = ['CHARGE', 'WITHDRAW'] as const
export type HistoryDirection = (typeof HISTORY_DIRECTIONS)[number]

export const HISTORY_ASSETS = ['POINT', 'MILEAGE'] as const
export type HistoryAsset = (typeof HISTORY_ASSETS)[number]

/**
 * 내역 한 줄. 충전 결과에 "무엇이 어느 자산에서" 를 더한 모양이다.
 *
 * ⚠️ **`status` 만 넓다.** 목록은 원장(`point_transactions`)을 그대로 보므로 **`BURNED` 를
 * 포함한 5종**이 온다. 충전 단건(`ChargeResult`)은 4종 그대로다 — 거기에 `BURNED` 가 올 일이
 * 없고, 넓히면 충전 화면이 있을 수 없는 상태를 처리해야 한다 (S15P21A503-401).
 */
export type WalletHistoryRow = Omit<ChargeResult, 'status'> & {
  status: PointTransactionStatus
  direction: HistoryDirection
  asset: HistoryAsset
}

/**
 * 내 포인트 원장 조회 조건. `page` 는 1부터.
 *
 * `ALL` 은 화면 전용 값이라 요청에서는 빼고 보낸다 — 서버에 "전체" 라는 필터를 보내는 것보다
 * 조건을 생략하는 편이 계약이 단순하다.
 */
export type PointTransactionsQuery = {
  page: number
  size: number
  direction?: HistoryDirection
  asset?: HistoryAsset
  status?: PointTransactionStatus
  /**
   * 트랜잭션 해시(부분 일치) 또는 금액(**완전 일치**). 빈 문자열이면 보내지 않는다.
   *
   * ⚠️ 금액은 부분 일치가 아니다 — `100` 으로 `10000` 을 찾을 수 없다. 서버가 `amount` 를
   * BIGINT 로 두고 캐스팅을 피한 결과이며(BE 쿼리 DTO), 화면이 따로 더 거르지 않는다.
   * 프론트가 다시 거르면 서버 건수와 화면 건수가 어긋난다.
   */
  keyword?: string
}

/**
 * 내 포인트 원장 한 쪽.
 *
 * 모양을 `BettingEventPage` 와 맞춘다 — 같은 저장소 안에서 목록 응답이 두 형태로 갈리면
 * 화면마다 페이지 처리 코드가 달라진다.
 *
 * **충전과 인출이 한 목록으로 온다.** 원장 테이블이 하나라서다
 * (`GET /users/{userId}/point-transactions`,
 * S15P21A503-205). 전에는 이 계약이 프론트의 제안이었고 두 API 를 합쳐 흉내 냈다.
 */
export type PointTransactionsPage = {
  items: WalletHistoryRow[]
  page: number
  size: number
  totalElements: number
  totalPages: number
}
