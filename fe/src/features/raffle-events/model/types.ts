/**
 * 응모(raffle) 도메인 타입.
 *
 * 베팅과 다른 도메인이다 — 맞히는 것이 아니라 뽑히고, 차감되는 화폐도 포인트가 아니라
 * **마일리지**다. 흐름은 한 방향이다.
 *
 *   ① GET /raffle-events            열려 있는 이벤트를 본다 (비로그인 200)
 *   ② POST .../:id/entries          마일리지를 넣는다. **차감이 즉시 확정된다**
 *   ③ GET .../:id/result            추첨이 끝난 뒤 결과를 본다 (추첨 전에는 409)
 *
 * 금액(`entryPrice`·`spentMileage`·`myMileageBalance`)과 id 는 전부 **정수 문자열**이다.
 * `number` 로 파싱하면 BigInt 정밀도가 깨진다.
 */

import { RAFFLE_EVENT_STATUSES, type RaffleEventStatus } from '@app/shared'

// 상태값은 @app/shared 가 원본이다. 여기서 다시 적지 않는다 —
// FE 가 자기 문자열을 쓰면 백엔드를 붙이는 날 목록이 통째로 안 뜬다.
export { RAFFLE_EVENT_STATUSES }
export type { RaffleEventStatus }

/* ── 이벤트 ── */

/**
 * 응모 상품. 프로토타입은 이벤트당 한 줄이라 `rank` 는 항상 1 이다.
 *
 * `quantity` 는 **상품 개수가 아니라 당첨 인원**이다.
 */
export type RafflePrize = {
  id: string
  rank: number
  name: string
  /** 당첨 인원. */
  quantity: number
  description: string | null
  imageUrl: string | null
}

/**
 * 응모 이벤트 한 건. **목록 항목과 상세가 같은 모양이다** — 상세에만 있는 필드가 없어
 * 타입을 둘로 들지 않는다(백엔드도 `RaffleEventDetailDto` 하나로 둘 다 낸다).
 */
export type RaffleEvent = {
  /** DB 기본키. BigInt 라 문자열이다. */
  id: string
  title: string
  /**
   * ⚠️ **저장된 값이 아니라 조회 시점의 판정값이다.** `closesAt` 이 지난 `OPEN` 행은
   * `CLOSED` 로 내려온다 — 마감 잡이 없어 저장되는 값은 `OPEN` 과 `DRAWN` 뿐이다.
   *
   * ⚠️ **"시작 전" 이라는 상태값이 없다.** 판정에 `opensAt` 이 들어가지 않아서, 아직
   * 시작하지 않은 이벤트도 `OPEN` 으로 온다. 시작 여부는 **화면이 `opensAt` 을 현재 시각과
   * 비교해서** 판단해야 한다. 투입 자체는 서버가 409 로 막는다.
   */
  status: RaffleEventStatus
  /** 응모 시작 시각. ISO 8601. */
  opensAt: string
  /** 응모 마감 시각. ISO 8601. 상태 판정의 기준이다. */
  closesAt: string
  /** 1엔트리당 차감 마일리지. 정수 문자열. */
  entryPrice: string
  prize: RafflePrize
  /** 총 엔트리 수. **줄 수가 아니라 `quantity` 의 합**이다. */
  totalEntries: number
  /**
   * 내가 넣은 엔트리 수. **비로그인이면 `null` 이다.**
   *
   * `0`(로그인했고 안 넣음)과 `null`(모름)을 뭉개지 않는다. `?? 0` 으로 덮으면 화면이
   * 비로그인 사용자에게 "0개 넣었다" 고 말한다.
   */
  myEntries: number | null
  /** 생성 시각. ISO 8601. 목록 정렬 기준이며 최신순 고정이다. */
  createdAt: string
}

/**
 * 목록 한 쪽.
 *
 * ⚠️ **`myMileageBalance` 가 항목이 아니라 페이지 수준에 있다.** 이벤트마다 같은 값이라
 * 백엔드가 여기 뒀다 — 화면이 목록과 잔액을 한 번에 그릴 수 있다.
 *
 * ⚠️ **이 값은 스냅샷이다. 잔액의 정본이 아니다.** 정본은 `GET /me` 의 `mileageBalance`
 * 이고 `features/auth` 가 읽는다. 두 곳이 잔액을 말하면 한쪽만 갱신되는 순간이 생긴다.
 */
export type RaffleEventsPage = {
  items: RaffleEvent[]
  page: number
  size: number
  totalElements: number
  /** `ceil(totalElements / size)`. **0건이면 0 이다.** */
  totalPages: number
  /** 조회자의 마일리지 잔액. 정수 문자열. **비로그인이면 `null`.** */
  myMileageBalance: string | null
}

/** `page` 는 1부터. `size` 상한은 100. `status` 를 생략하면 전 상태를 받는다. */
export type ListRafflesQuery = {
  page: number
  size: number
  status?: RaffleEventStatus
}

/* ── 투입 ── */

/**
 * 응모 투입 요청.
 *
 * 🔴 **`requestId` 는 부르는 쪽이 만들어 쥐고 있는다.** 어댑터가 `crypto.randomUUID()` 를
 * 부르면 재시도마다 새 키가 나와 멱등이 깨진다 — 네트워크가 끊겨 응답을 못 받은 사용자가
 * 다시 누르면 **두 번 차감된다.** 멱등키는 "한 번의 사용자 의도" 에 붙는 값이라 그 의도를
 * 아는 화면이 들고 있어야 한다.
 *
 * 새 투입에는 **새 값**을 만든다. 같은 이벤트에 여러 번 넣을 수 있다.
 */
export type CreateRaffleEntryRequest = {
  raffleEventId: string
  /** UUID. 같은 값으로 다시 보내면 이중 차감 없이 앞선 결과가 돌아온다. */
  requestId: string
  /** 이번에 넣을 엔트리 수. 1 이상. 차감액은 `entryPrice × quantity`. */
  quantity: number
}

/**
 * 투입 접수증.
 *
 * **차감과 적립이 한 트랜잭션이라 응답 시점에 이미 확정돼 있다** — 충전·인출과 달리
 * 체인을 기다리지 않는다. 그래서 `myMileageBalance` 가 곧 최신 잔액이고, 화면이 `GET /me`
 * 를 다시 부를 필요가 없다.
 *
 * 여기서는 `myMileageBalance` 가 `null` 이 아니다 — 투입은 인증 필수라 항상 사용자가 있다.
 * 목록의 같은 이름 필드(`string | null`)와 타입이 다르다.
 */
export type RaffleEntryReceipt = {
  /** 엔트리 줄의 id. BigInt 라 문자열. */
  id: string
  raffleEventId: string
  /** 이번 투입으로 넣은 엔트리 수. */
  quantity: number
  /** 이번 투입으로 차감된 마일리지. 정수 문자열. */
  spentMileage: string
  /** 차감 직후 잔액. 정수 문자열. */
  myMileageBalance: string
  /** 이 이벤트에 넣은 **누적** 엔트리 수. 이번 투입까지 포함한다. */
  myEntries: number
  createdAt: string
}

/* ── 결과 ── */

/** 공개 당첨자 한 줄. **닉네임만 공개된다** — userId·지갑 주소는 서버가 지운다. */
export type RaffleWinner = {
  rank: number
  nickname: string
}

/** 당첨자에게만 보이는 확정 상품. 낙첨·미참여자에게는 `null` 이다. */
export type MyRafflePrize = {
  rank: number
  name: string
}

/** 조회자 개인의 결과. **비로그인이면 이 객체 자체가 `null`.** */
export type MyRaffleResult = {
  /** 1엔트리 이상 넣었는가. */
  isEntered: boolean
  myEntries: number
  isWinner: boolean
  /** 당첨자에게만 채워진다. */
  prize: MyRafflePrize | null
}

/**
 * 추첨 결과.
 *
 * `randomValue` 와 `formula` 는 **사후 재현 검증용**이다. 추첨을 온체인으로 하지 않기로 한
 * 대신, 누구나 같은 계산을 다시 돌려 결과를 확인할 수 있게 시드와 계산식을 공개한다.
 *
 * `status` 를 `'DRAWN'` 리터럴로 좁힌다 — 추첨 전에는 응답 자체가 오지 않고 409 다.
 */
export type RaffleResult = {
  id: string
  title: string
  status: 'DRAWN'
  opensAt: string
  closesAt: string
  /** 추첨 확정 시각. ISO 8601. */
  drawnAt: string
  /** 추첨 난수 시드. 66자 hex(`0x` + 64). */
  randomValue: string
  /** 추첨 계산식 설명. 그대로 화면에 보여 재현 가능성을 알린다. */
  formula: string
  prize: RafflePrize
  totalEntries: number
  totalWinners: number
  winners: RaffleWinner[]
  myResult: MyRaffleResult | null
}
