/**
 * 내 응모 내역 도메인 타입 (S15P21A503-857).
 *
 * **`features/raffle-events` 와 다른 feature 인 이유**는 부르는 경로가 다르기 때문이다.
 * 공개 이벤트 조회는 `/raffle-events` 이고 비로그인도 200 이지만, 이쪽은
 * `/users/{userId}/entries` 이고 **본인만** 볼 수 있다 (남의 ID 는 403). 베팅이
 * `betting-events`(공개) / `bets`(내 것)로 갈라 둔 것과 같은 선이다.
 *
 *   GET /users/{userId}/entries    내가 넣은 응모 줄을 최신순으로 (인증 필수)
 *
 * 금액과 id 는 **정수 문자열**이다. `number` 로 파싱하면 BigInt 정밀도가 깨진다.
 */

import type { RaffleEventStatus } from '@app/shared'

/**
 * 내 응모 한 줄.
 *
 * 🔴 **이벤트 하나가 아니라 "응모 한 번" 이다.** 응모는 나눠 넣을 수 있고 넣을 때마다 줄이
 * 하나 생기므로, **같은 이벤트가 여러 줄로 올 수 있다.** 화면에서 묶지 않는다 — 같은
 * 이벤트의 줄이 쪽 경계에 걸치면 합계가 틀린다.
 *
 * 응답 타입과 도메인 타입을 **짝으로 두지 않았다.** 아홉 칸이 전부 1:1 이라 짝을 두면 매퍼가
 * 항등함수가 되고 파일만 두 배가 된다 (`features/raffle-events` 와 같은 판단).
 */
export type MyRaffleEntry = {
  /** 응모 줄의 id. BigInt 라 문자열이다. 목록의 key 로 쓴다. */
  id: string
  raffleEventId: string
  /**
   * 어느 이벤트에 넣었는가.
   *
   * ⚠️ **상품 이름이 아니다.** 목록 응답에 `prize` 가 통째로 오지 않아서, 이 화면은 응모
   * 목록 카드와 달리 **제목을 크게 쓴다.** 상품 이름은 당첨됐을 때만 `prizeName` 으로 온다.
   */
  raffleEventTitle: string
  /** 이번 응모로 넣은 응모권 수. 금액이 아니라 개수라 `number` 다. */
  quantity: number
  /**
   * 이 응모로 나간 마일리지. 정수 문자열.
   *
   * ⚠️ **저장된 값이 아니라 `quantity × entryPrice` 역산이다.** 마일리지 차감 원장을 두지
   * 않기로 했고(ADR-0008), 단가가 불변이라 이 계산이 성립한다.
   */
  mileageSpent: string
  /** 응모한 이벤트의 상태. 추첨은 `DRAWN` 에서만 끝나 있다. */
  raffleStatus: RaffleEventStatus
  /**
   * 🔴 **세 값이다.** `true`(당첨) · `false`(낙첨) · **`null`(아직 추첨 전)**.
   *
   * `?? false` 로 덮으면 추첨을 기다리는 응모가 전부 낙첨으로 그려진다. 화면은 `raffleStatus`
   * 가 `DRAWN` 일 때만 당락을 말한다.
   */
  isWinner: boolean | null
  /** 당첨 상품 이름. 당첨이 아니거나 추첨 전이면 `null`. */
  prizeName: string | null
  /** 응모 시각. ISO 8601. 목록은 이 값의 내림차순이다. */
  createdAt: string
}

/** 내 응모 내역 한 쪽. */
export type MyRaffleEntriesPage = {
  items: MyRaffleEntry[]
  page: number
  size: number
  /** 내 응모 **줄** 전체 건수. 이벤트 수가 아니다. */
  totalElements: number
  /** `ceil(totalElements / size)`. **0건이면 0 이다.** */
  totalPages: number
}

/** `page` 는 1부터. `size` 상한은 100. 상태 필터·정렬 옵션이 서버에 없다. */
export type MyRaffleEntriesQuery = {
  page: number
  size: number
}
