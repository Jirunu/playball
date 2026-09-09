import type {
  CreateRaffleEntryRequest,
  ListRafflesQuery,
  RaffleEntryReceipt,
  RaffleEvent,
  RaffleEventsPage,
  RaffleResult,
} from '@/features/raffle-events/model/types'

/**
 * 화면이 호출하는 유일한 응모 경계.
 *
 * 네 메서드가 한 흐름의 앞뒤다 — 목록에서 고르고, 상세를 보고, 넣고, 추첨 뒤 결과를 본다.
 *
 * `AbortSignal` 은 **조회 셋만** 받는다 (코드 규칙 9). 투입은 끊어도 서버 차감이 취소되지
 * 않아, 실제로 만들어진 엔트리를 사용자에게 못 알려주는 상태가 된다.
 *
 * ── 여기 **없는** 것 ──
 *
 * **잔액 조회가 없다.** 마일리지 잔액의 정본은 `GET /users/:userId` 이고 `features/auth` 가 읽는다.
 * 목록 응답의 `myMileageBalance` 는 그 화면이 한 번에 그리기 위한 **스냅샷**일 뿐이며,
 * 이 feature 에 잔액 상태를 새로 만들지 않는다. 두 곳이 잔액을 말하면 한쪽만 갱신되는
 * 순간이 생긴다 (`features/mileage/adapters/mileageAdapterPort.ts` 와 같은 판단, 그리고
 * `-384` 가 포인트에서 실제로 겪은 버그다).
 *
 * **내 응모 이력(`GET /users/:userId/entries`)이 없다.** 백엔드가 `-205` 로 이미 만들어 뒀지만
 * 사용자 단위 목록이라 화면도 따로다. 별도 티켓으로 다룬다.
 *
 * **관리자 등록·추첨이 없다.** `-374` 가 자기 포트를 만든다. 공개 화면과 관리자 화면이
 * 같은 싱글턴을 쓰면 목업 전환도 함께 묶인다.
 */
export interface RaffleEventsAdapter {
  /** 목록 한 쪽. 최신순 고정이라 정렬 옵션이 없다. 비로그인도 200 이다. */
  getAll(query: ListRafflesQuery, signal?: AbortSignal): Promise<RaffleEventsPage>
  /** 이벤트 한 건. 목록 항목과 같은 모양이다. 없으면 404. */
  getOne(id: string, signal?: AbortSignal): Promise<RaffleEvent>
  /** 추첨 결과. **추첨 전에는 409** 다 — 화면이 그 코드로 "아직" 을 구분한다. */
  getResult(id: string, signal?: AbortSignal): Promise<RaffleResult>
  /**
   * 마일리지를 넣는다. 차감이 즉시 확정된다.
   *
   * `request.requestId` 는 **부르는 쪽이 만들어 쥔다.** 재시도에 같은 값을 다시 보내야
   * 이중 차감이 막힌다.
   */
  createEntry(request: CreateRaffleEntryRequest): Promise<RaffleEntryReceipt>
}
