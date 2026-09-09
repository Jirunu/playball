import type {
  CreateRaffleEventRequest,
  CreateRaffleEventResult,
  RaffleDrawResult,
} from '@/features/raffle-events/model/types'

/**
 * 관리자 화면이 호출하는 유일한 응모 경계.
 *
 * 공개 포트(`raffleEventsAdapterPort`)와 나눠 둔다 — 권한이 다르고(403), 한 포트에 합치면
 * 6개 메서드가 되어 "이건 누가 부르는 것인가" 가 흐려진다. **env 키는 공유한다**
 * (`VITE_RAFFLE_EVENTS_ADAPTER`): 응모라는 feature 단위로 목업/실서버가 통째로 갈린다.
 *
 * 둘 다 `POST` 라 **`AbortSignal` 을 받지 않는다.** 끊어도 서버 처리가 취소되지 않아,
 * 실제로 만들어진 이벤트나 확정된 추첨을 관리자에게 못 알려주는 상태가 된다.
 *
 * ── 여기 **없는** 것 ──
 *
 * **수정·삭제가 없다.** 백엔드에 엔드포인트가 없다. 응모는 등록하면 마감까지 그대로
 * 가는 것이 현재 설계다.
 *
 * **관리자용 목록이 없다.** 별도 API 가 없고, 공개 목록(`raffleEventsAdapter.getAll`)이
 * 전 상태를 최신순으로 준다. 관리자 화면은 그것을 그대로 쓴다.
 *
 * **결과 조회가 없다.** 추첨을 **실행**하는 것과 이미 나온 결과를 **읽는** 것은 다른
 * 동작이다. 읽기는 공개 포트의 `getResult` 가 한다 — 관리자가 결과를 다시 보려고
 * `drawEvent` 를 부르면 409 다.
 */
export interface AdminRaffleEventsAdapter {
  /** 이벤트와 상품을 한 번에 만든다. 체인을 안 거쳐서 완성된 이벤트가 즉시 돌아온다. */
  createEvent(request: CreateRaffleEventRequest): Promise<CreateRaffleEventResult>
  /**
   * 마감된 이벤트의 추첨을 실행한다. **되돌릴 수 없다.**
   *
   * 마감 전이거나 이미 추첨된 이벤트는 409 다. 판정 기준은 저장된 `status` 가 아니라
   * `closesAt` 이다 — `CLOSED` 는 저장되지 않는 파생값이다.
   */
  drawEvent(id: string): Promise<RaffleDrawResult>
}
