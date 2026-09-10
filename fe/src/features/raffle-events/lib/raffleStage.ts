// 응모 이벤트의 **화면 단계**를 정한다. 아무것도 import 하지 않는다.
//
// 상태값(`OPEN` · `CLOSED` · `DRAWN`)과 화면 단계는 1:1 이 아니다. `OPEN` 하나가 두 갈래로
// 갈리기 때문이다 — **"시작 전" 이라는 상태값이 서버에 없어서**, 아직 열리지 않은 이벤트도
// `OPEN` 으로 내려온다(`model/types.ts` 가 경고해 둔 자리). 그 한 가지를 가르려고 `opensAt`
// 을 함께 본다.

/**
 * 화면이 보여줄 단계. **진입점이 단계마다 하나씩 붙는다.**
 *
 * | 단계 | 진입점 |
 * |---|---|
 * | `BEFORE_OPEN` | 없음 (비활성 + 시작 시각 안내) |
 * | `OPEN` | 투입하기 |
 * | `CLOSED` | 없음 (추첨 대기 안내) |
 * | `DRAWN` | 결과 확인 |
 */
export type RaffleStage = 'BEFORE_OPEN' | 'OPEN' | 'CLOSED' | 'DRAWN'

/**
 * 지금 이 이벤트가 화면에서 어느 단계인가.
 *
 * 🔴 **마감은 `closesAt` 으로 다시 판정하지 않는다.** 서버의 `CLOSED` 는 저장값이 아니라
 * **조회 시점 파생값**이라(`closesAt` 이 지난 `OPEN` 행을 그때 바꿔 준다) 지연이 없다.
 * 베팅의 `resolveBetGate` 가 표시 마감을 시각으로 보완하는 것은 그쪽에 **마감 잡 폴링
 * 지연**이 있어서인데, 응모에는 그 잡 자체가 없다. 여기서 시각으로 뒤집으면 서버가 받는
 * 응모를 화면만 거부하는 상태가 된다.
 *
 * ⚠️ 그래서 화면을 오래 열어둔 채 마감이 지나면 잠깐 `OPEN` 으로 보인다. 그때 투입은
 * 서버가 409 로 막고, 그 문구는 S15P21A503-379 가 맡는다.
 *
 * @param event 상태와 시작 시각. 상세·목록이 같은 모양이라 둘 다 넘길 수 있다
 * @param now 기준 시각(ms). 렌더 중 `Date.now()` 를 부르면 매 렌더 값이 달라진다
 */
export function resolveRaffleStage(
  event: { status: 'OPEN' | 'CLOSED' | 'DRAWN'; opensAt: string },
  now: number,
): RaffleStage {
  if (event.status !== 'OPEN') return event.status

  const opensAt = Date.parse(event.opensAt)

  // 파싱이 안 되면 시각으로 판단하지 않는다. 서버가 OPEN 이라고 한 것을 화면이 스스로
  // 막으면, 열려 있는 이벤트에 아무도 못 들어가는 상태가 된다.
  if (Number.isFinite(opensAt) && now < opensAt) return 'BEFORE_OPEN'

  return 'OPEN'
}
