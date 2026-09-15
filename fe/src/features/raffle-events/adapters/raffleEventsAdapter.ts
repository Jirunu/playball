import { notifyBalanceChanged } from '@/app/api/balanceSignal'
import { HttpRaffleEventsAdapter } from '@/features/raffle-events/adapters/httpRaffleEventsAdapter'
import { MockRaffleEventsAdapter } from '@/features/raffle-events/adapters/mockRaffleEventsAdapter'
import type { RaffleEventsAdapter } from '@/features/raffle-events/adapters/raffleEventsAdapterPort'

// 기본값을 두지 않는다. 오타가 조용히 목업으로 떨어지면 "백엔드를 붙였는데 가짜 데이터가
// 나오는" 상황을 한나절 헤맨다. 던지면 첫 실행에서 알아채고 한 줄 고치면 끝난다.
const adapterName: unknown = import.meta.env.VITE_RAFFLE_EVENTS_ADAPTER

if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(
    `VITE_RAFFLE_EVENTS_ADAPTER 값이 올바르지 않습니다: "${String(adapterName)}". ` +
      'mock 또는 http 여야 합니다. (fe/.env.example 을 참고해 fe/.env 에 키를 추가해 주세요.)',
  )
}

// 조회와 투입을 메서드별로 쪼개지 않는다 — feature 단위 all-or-nothing 이다.
// 백엔드가 일부만 먼저 내는 상황이 실제로 오면 그때 늘린다. 미리 쪼개지 않는다.
const base: RaffleEventsAdapter =
  adapterName === 'http' ? new HttpRaffleEventsAdapter() : new MockRaffleEventsAdapter()

/*
  응모 투입이 성공하면 헤더 **마일리지**를 갱신시킨다 (S15P21A503-604). 어댑터가 보내는
  이유와 빠뜨렸을 때의 대가는 `app/api/balanceSignal.ts` 주석에 있다.

  여기만 차감이 즉시 확정이라 신호 시점의 값이 곧 최종이다 — 충전·베팅·수령·인출과 다르다.

  ⚠️ 목록 응답의 `myMileageBalance` 스냅샷은 여기서 건드리지 않는다. 헤더가 읽는 정본은
  `features/auth` 의 `GET /users/:userId` 이고, 이 feature 에 잔액 상태를 만들지 않는다는
  포트의 판단을 그대로 둔다 (`raffleEventsAdapterPort.ts`).
*/
export const raffleEventsAdapter: RaffleEventsAdapter = {
  getAll: (query, signal) => base.getAll(query, signal),
  getOne: (id, signal) => base.getOne(id, signal),
  getResult: (id, signal) => base.getResult(id, signal),
  async createEntry(request) {
    const receipt = await base.createEntry(request)
    notifyBalanceChanged()
    return receipt
  },
}
