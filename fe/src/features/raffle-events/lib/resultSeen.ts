/**
 * "이 추첨 결과를 봤는가" 와 그때 본 당락 (S15P21A503-866).
 *
 * ## 왜 저장하나
 *
 * `결과 확인 →` 스티커(`-718`)는 **"가서 봐라" 라는 부름**인데, 지금은 추첨이 끝난 카드에
 * 영원히 붙어 있다. 이미 본 사람에게도 매번 같은 소리를 내므로 **어느 것이 아직 안 본
 * 것인지**를 알려주지 못한다. 한 번 본 뒤에는 그 자리에 결과 자체가 와야 한다.
 *
 * ## 🔴 왜 당락까지 저장하나 — 목록이 그걸 모른다
 *
 * | 응답 | 당락 |
 * |---|---|
 * | `RaffleEvent` (목록·상세) | **없다** |
 * | `MyRaffleEntry` (내 응모 내역) | `isWinner` · `prizeName` 있다 |
 * | `RaffleResult` (결과 페이지) | `myResult` 에 전부 있다 |
 *
 * 목록에서 결과를 그리려면 값을 어디선가 가져와야 하는데, 카드마다 결과 API 를 부르면
 * 20건짜리 목록에 요청이 20개 붙는다. 대신 **결과 페이지가 이미 화면에 그린 값을 그 자리에서
 * 적어 둔다** — 사용자가 이미 본 것만 다시 보여주는 것이라 요청이 한 건도 늘지 않는다.
 *
 * 추첨은 되돌아가지 않으므로(`raffle_winners` 가 확정이다) 이 값이 낡을 일이 없다.
 *
 * ⚠️ **정본이 있는 자리에서는 이 값을 쓰지 않는다.** 내 응모 내역은 서버가 `isWinner` 를
 * 주므로 그쪽을 쓰고, 여기서는 "봤나" 만 읽는다.
 *
 * ## 한계 — 이 브라우저에만 있다
 *
 * 서버에 둘 자리가 없어 `localStorage` 다. 다른 기기에서는 스티커가 다시 붙는다. 잘못돼도
 * 결과 페이지가 한 번 클릭 거리라 감수한다.
 *
 * `lib/` 이라 아무것도 import 하지 않는다 (코드 규칙 5). `userId` 는 **부르는 쪽이 넣는다.**
 */

/**
 * 결과 페이지에서 본 내용.
 *
 * 🔴 **`isEntered` 가 있어야 한다.** 참여하지 않은 사람에게 `아쉽게 안 됐어요` 는 거짓이다 —
 * 카드는 이 값으로 "결과 문구를 쓸지" 를 가른다. 당첨은 이벤트당 1인 1회라 `prizeName` 은
 * `isWinner` 일 때만 채워진다.
 */
export type SeenResult = {
  isEntered: boolean
  isWinner: boolean
  prizeName: string | null
}

/**
 * 접두사를 붙인다. `localStorage` 는 origin 단위라 `localhost:5173` 저장소를 다른
 * 프로젝트와 공유한다 (`app/api/authToken.ts` 와 같은 이유).
 *
 * 🔴 **`userId` 로 키를 나눈다.** 안 나누면 한 브라우저를 같이 쓰는 다른 계정에게 **남의
 * 당락**이 보인다.
 */
function storageKey(userId: string): string {
  return `playball:raffleResultSeen:${userId}`
}

function isSeenResult(value: unknown): value is SeenResult {
  if (typeof value !== 'object' || value === null) return false

  const record = value as Record<string, unknown>
  return (
    typeof record.isEntered === 'boolean' &&
    typeof record.isWinner === 'boolean' &&
    (typeof record.prizeName === 'string' || record.prizeName === null)
  )
}

/**
 * 이 사용자가 본 결과들. **비로그인(`null`)이면 빈 객체다** — 키에 넣을 `userId` 가 없고,
 * 애초에 비로그인은 개인 결과를 받지 못해 적어 둔 것도 없다.
 *
 * 못 읽으면 "아무것도 안 봤다" 로 떨어진다. 사파리 프라이빗 모드나 "사이트 데이터 차단"
 * 에서는 접근 자체가 던지는데(`authToken.ts` 가 같은 이유로 감싼다), 여기서 던지면 응모
 * 목록이 통째로 죽는다. 스티커가 한 번 더 붙는 것이 훨씬 가벼운 손해다.
 *
 * 저장된 값이 우리가 쓴 모양인지 확인한다 — 사용자가 직접 고칠 수 있는 자리이고, 깨진
 * 값을 그대로 믿으면 화면이 `undefined` 를 그린다.
 */
export function readSeenResults(userId: string | null): Record<string, SeenResult> {
  if (userId === null) return {}

  try {
    const raw = window.localStorage.getItem(storageKey(userId))
    if (raw === null) return {}

    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return {}

    const entries = Object.entries(parsed as Record<string, unknown>).filter(([, value]) =>
      isSeenResult(value),
    )
    return Object.fromEntries(entries) as Record<string, SeenResult>
  } catch {
    return {}
  }
}

/**
 * 하나를 봤다고 적는다. **결과를 실제로 받은 뒤에만 부른다** — 추첨 전(409)·404·오류에는
 * 볼 결과가 없었다.
 *
 * 실패를 삼킨다. 적지 못하면 스티커가 계속 붙을 뿐이고, 그것 때문에 결과 화면이 오류로
 * 끊기면 안 된다.
 */
export function markResultSeen(userId: string, eventId: string, seen: SeenResult): void {
  try {
    const next = { ...readSeenResults(userId), [eventId]: seen }
    window.localStorage.setItem(storageKey(userId), JSON.stringify(next))
  } catch {
    // 저장소를 쓸 수 없는 환경. 다음에 와도 스티커가 붙어 있을 뿐이다.
  }
}
