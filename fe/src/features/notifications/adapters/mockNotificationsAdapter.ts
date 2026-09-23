import type { NotificationType } from '@app/shared'

import { ApiError } from '@/app/api/client'
import { readPointBalance } from '@/features/auth'
import { MOCK_CANCELLED_EVENT_ID, mockEventTitle } from '@/features/betting-events'
import type { NotificationsAdapter } from '@/features/notifications/adapters/notificationsAdapterPort'
import { parseNotificationsPage } from '@/features/notifications/api/notificationsApi'
import type {
  ListNotificationsRequest,
  NotificationsPage,
} from '@/features/notifications/model/types'

/**
 * 목업 알림 어댑터 (S15P21A503-879, `-881` 에서 다시 씀).
 *
 * ## 🔴 내 데이터에 실제로 있는 일만 알린다
 *
 * 처음에는 종류 5종을 **15초마다 돌려 가며 찍어냈다.** 내가 베팅했는지, 충전했는지, 카드를
 * 만들었는지 하나도 보지 않아서 **남의 일 같은 알림이 끝없이 쏟아졌다.**
 *
 * 실제 백엔드는 그렇지 않다 — `-874` 가 *"그 이벤트에 **베팅한 사용자 전원**에게 적재한다"*
 * 로 못 박았고, 나머지 넷도 **내 충전 · 내 인출 · 내 베팅 · 내 카드**가 실패했을 때만 생긴다.
 *
 * 그래서 이 목업은 `features/bets`·`features/claims` 의 목업이 들고 있는 **내 기록에서**
 * 알림을 만든다.
 *
 * | 알림 | 붙는 내 기록 |
 * |---|---|
 * | `BET_REJECTED` | 거절된 내 베팅 (`8/20 롯데 vs 한화` · `8/14 NC vs KT`) |
 * | `EVENT_CANCELLED` | **취소 환불이 수령 가능한 경기** (`MOCK_CANCELLED_EVENT_ID`) |
 * | `CHARGE_FAILED`·`WITHDRAWAL_FAILED`·`NFT_GENERATION_FAILED` | 내 원장·카드 |
 *
 * ## 도착은 정해진 만큼만이다
 *
 * 전에는 끝없이 도착했다. 확인에는 좋았지만 **현실과 달랐고**, 화면을 오래 열어 두면 알림이
 * 수십 건으로 불어 목록이 목업 쓰레기로 찼다. 지금은 {@link ARRIVALS} 를 순서대로 흘려보내고
 * **다 쓰면 멈춘다.** 다시 보려면 새로고침한다.
 *
 * ## 그 밖
 *
 * - **같은 파서를 거친다** (코드 규칙 3). 우회하면 연동 시점에 검증 안 된 모양으로 붙는다
 * - **`userId` 를 받지만 쓰지 않는다.** 목업 세계에는 알림을 받는 사람이 하나뿐이다
 * - ⚠️ 메모리에만 있다. **새로고침하면 시드로 돌아간다**
 */

const LATENCY_MS = 200

/** 새 알림이 도착하는 간격(ms). 폴링(20초)보다 짧아야 한 폴에 한 건씩 들어온다. */
const ARRIVAL_EVERY_MS = 15_000

type Row = {
  id: bigint
  type: NotificationType
  targetId: bigint
  targetTitle: string | null
  targetDate: string | null
  readAt: string | null
  createdAt: string
}

type Script = {
  type: NotificationType
  /** 서버의 `targetId`. 종류마다 가리키는 표가 다르다 (`@app/shared` 의 종류 주석). */
  targetId: bigint
  /**
   * 서버가 줄 대상 이름. **`-876` 이 아직 안 주는 칸**이라 목업이 미리 채워 화면을 확인한다.
   *
   * 원장·카드 알림은 `null` 이다 — 이름 붙일 대상이 마땅치 않고, **칸이 없을 때 화면이 그
   * 줄을 그리지 않는 것**도 함께 확인해야 한다.
   */
  targetTitle: string | null
  /**
   * 대상 날짜. 대부분 `null` 인 이유는 **목업 제목이 이미 날짜를 품고 있기 때문**이다 —
   * `buildMockEventTitle` 이 BE 의 자동 생성 형식(`M/D 원정 vs 홈`)을 그대로 쓴다.
   *
   * 🔴 **그런데 모든 제목이 그런 것은 아니다.** 관리자가 직접 만든 이벤트의 `title` 은
   * 자유 텍스트(`VarChar(200)`)라 날짜가 없을 수 있고, 그때 쓰라고 있는 칸이다. 아래
   * 시드 한 줄이 그 경우를 흉내 내 **날짜가 따로 붙는 화면**을 확인하게 한다.
   */
  targetDate: string | null
}

/** 취소 환불이 **수령 가능한** 경기. `features/claims` 목업이 그렇게 두었다. */
const cancelledEventTitle =
  mockEventTitle(MOCK_CANCELLED_EVENT_ID) ?? `지난 경기 #${MOCK_CANCELLED_EVENT_ID}`

/**
 * 처음부터 쌓여 있는 알림. **안 읽음 4 · 읽음 2** 라 배지에 현실적인 숫자가 뜬다.
 *
 * 오래된 것이 뒤로 가도록 `minutesAgo` 오름차순으로 적는다.
 */
const SEEDS: (Script & { minutesAgo: number; read: boolean })[] = [
  // 내 베팅의 거절 건(`8/20 롯데 vs 한화`, 사유 `EVENT_NOT_OPEN`)에 붙는다.
  {
    type: 'BET_REJECTED',
    targetId: 7_155n,
    targetTitle: '8/20 롯데 vs 한화',
    targetDate: null,
    minutesAgo: 3,
    read: false,
  },
  {
    type: 'CHARGE_FAILED',
    targetId: 902n,
    targetTitle: null,
    targetDate: null,
    minutesAgo: 18,
    read: false,
  },
  // 🔴 이 한 건이 "내 베팅 → 환불 수령" 까지 끝까지 밟아볼 수 있는 경로다.
  {
    type: 'EVENT_CANCELLED',
    targetId: BigInt(MOCK_CANCELLED_EVENT_ID),
    targetTitle: cancelledEventTitle,
    targetDate: null,
    minutesAgo: 95,
    read: false,
  },
  {
    type: 'NFT_GENERATION_FAILED',
    targetId: 12n,
    targetTitle: null,
    targetDate: null,
    minutesAgo: 140,
    read: false,
  },
  {
    type: 'WITHDRAWAL_FAILED',
    targetId: 915n,
    targetTitle: null,
    targetDate: null,
    minutesAgo: 600,
    read: true,
  },
  /*
    관리자가 직접 만든 이벤트를 흉내 낸다 — **제목에 날짜가 없다.** 서버가 `targetDate` 를
    따로 줬을 때 화면이 `제목 · 날짜` 로 잇는지 이 한 줄로 확인한다 (§`Script.targetDate`).
  */
  {
    type: 'BET_REJECTED',
    targetId: 7_154n,
    targetTitle: '개막 기념 스페셜 매치',
    targetDate: '2026-08-14T18:30:00+09:00',
    minutesAgo: 1_500,
    read: true,
  },
]

/**
 * 시간이 지나면 하나씩 도착한다. **다 쓰면 멈춘다** (위 주석).
 *
 * 셋으로 둔 이유: 토스트가 뜨는 것 · 같은 알림이 다시 안 뜨는 것 · 여러 건이 차례로 오는 것을
 * 보는 데 셋이면 충분하고, 그 이상은 목록을 목업으로 채울 뿐이다.
 */
const ARRIVALS: Script[] = [
  /*
    🔴 **`SOFT_CLAWBACK` 경로다.** 내 베팅에 `QUEUED` 로 남아 있는 `9/30 두산 vs LG` 가
    나중에 거절된다 — *"충전이 완료되지 않아 참가가 취소되었습니다"*. 접수 성공 화면까지 본
    뒤에 뒤집히는 경로라, **알림이 없으면 사용자가 영영 모른다.** 이 종류가 있는 이유 자체다.
  */
  { type: 'BET_REJECTED', targetId: 7_157n, targetTitle: '9/30 두산 vs LG', targetDate: null },
  { type: 'CHARGE_FAILED', targetId: 903n, targetTitle: null, targetDate: null },
  { type: 'WITHDRAWAL_FAILED', targetId: 916n, targetTitle: null, targetDate: null },
]

class Store {
  private rows: Row[] = []
  private nextId = 1n
  private lastArrivalAt = Date.now()
  private arrivalCursor = 0

  constructor() {
    // 오래된 것부터 넣어 id 가 시간 순서와 같아지게 한다. 서버도 BIGSERIAL 이라 그렇다.
    for (const seed of [...SEEDS].sort((a, b) => b.minutesAgo - a.minutesAgo)) {
      const at = Date.now() - seed.minutesAgo * 60_000
      const row = this.push(seed, at)
      // 받은 지 한참 된 것을 읽었다고 둔다. 읽은 시각은 생성보다 뒤여야 한다.
      if (seed.read) row.readAt = new Date(at + 60_000).toISOString()
    }
  }

  private push(script: Script, at = Date.now()): Row {
    const row: Row = {
      id: this.nextId,
      type: script.type,
      targetId: script.targetId,
      targetTitle: script.targetTitle,
      targetDate: script.targetDate,
      readAt: null,
      createdAt: new Date(at).toISOString(),
    }
    this.nextId += 1n
    this.rows.push(row)
    return row
  }

  /**
   * 시간이 흐른 만큼 세상을 움직인다.
   *
   * 읽을 때마다 돈다 — 타이머를 따로 두지 않는 이유는 아무도 보고 있지 않은 동안에도 목업이
   * 자라면 **"화면을 떠나면 폴링이 멈춘다"** 를 확인할 수 없기 때문이다.
   *
   * 🔴 **한 번 읽을 때 최대 한 건이고, 놓친 간격을 되메우지 않는다.**
   * 처음에는 `while` 로 지난 간격을 전부 채웠는데, 그러면 탭을 한 시간 두고 돌아왔을 때 첫
   * 폴링에서 수백 건이 한꺼번에 생긴다 — `-881` 의 토스트가 그 전부에 터져서, 확인하려고
   * 만든 목업이 확인을 방해한다. 실제로 8분 만에 36건까지 불었다.
   * `mockEventCommentsAdapter`(`-724`)도 같은 이유로 `if` + `= now` 다.
   */
  private tick(): void {
    const script = ARRIVALS[this.arrivalCursor]
    // 대본을 다 썼으면 조용해진다. 현실에서도 알림은 끝없이 오지 않는다.
    if (script === undefined) return

    const now = Date.now()
    if (now - this.lastArrivalAt < ARRIVAL_EVERY_MS) return

    this.lastArrivalAt = now
    this.arrivalCursor += 1
    this.push(script)
  }

  /** 최신순(id 내림차순) 전체. 서버가 주는 순서와 같다. */
  readAll(): Row[] {
    this.tick()
    return [...this.rows].sort((a, b) => (a.id < b.id ? 1 : -1))
  }

  unreadCount(): number {
    return this.rows.filter((row) => row.readAt === null).length
  }

  /** 이미 읽었으면 그대로 둔다 — 두 번 눌러도 결과가 같아야 한다 (`-877` 완료 기준). */
  markRead(id: string): boolean {
    this.tick()
    const row = this.rows.find((candidate) => candidate.id.toString() === id)
    if (row === undefined) return false
    row.readAt ??= new Date().toISOString()
    return true
  }
}

const store = new Store()

/** `size` 가 없을 때 서버가 쓰는 기본값 (`docs/api_convention.md` §7). */
const DEFAULT_SIZE = 20

/** 한 줄을 서버 응답 모양으로. **id 는 문자열**이다 — `BIGINT` 라 숫자로 내보내면 안 된다. */
function toResponse(row: Row) {
  return {
    id: row.id.toString(),
    type: row.type,
    targetId: row.targetId.toString(),
    targetTitle: row.targetTitle,
    targetDate: row.targetDate,
    readAt: row.readAt,
    createdAt: row.createdAt,
  }
}

export class MockNotificationsAdapter implements NotificationsAdapter {
  /**
   * 커서 조회 (S15P21A503-904). 세 모드를 **서버와 같은 규약**으로 흉내 낸다.
   *
   * 🔴 **`after` 응답에는 `hasMore` 를 싣지 않는다.** 서버가 안 주는 칸을 목업이 주면,
   * 그 칸에 기대는 코드가 들어가도 목업에서는 멀쩡히 돌아가 연동 시점에야 드러난다.
   *
   * 🔴 **비교를 `bigint` 로 한다.** 문자열끼리 비교하면 `'9' > '10'` 이라 커서가 어긋난다.
   */
  async list(_userId: string, request: ListNotificationsRequest): Promise<NotificationsPage> {
    await new Promise((resolve) => setTimeout(resolve, LATENCY_MS))
    requireLogin()

    // id 내림차순 = 최신이 앞.
    const all = store.readAll()
    const totalCount = all.length
    const unreadCount = store.unreadCount()

    // 폴링 — 커서보다 **새 것만**. 개수를 자르지 않는다: 그동안 쌓인 것은 전부 알려야 한다.
    if (request.after !== undefined) {
      const after = BigInt(request.after)
      return parseNotificationsPage({
        items: all.filter((row) => row.id > after).map(toResponse),
        totalCount,
        unreadCount,
      })
    }

    /*
      더 보기(`before`) 와 최초 진입은 **같은 갈래**다. 커서가 있으면 그보다 오래된 것부터,
      없으면 처음부터 `size` 만큼 자른다.

      지역 변수로 받는 이유: `request.before` 를 콜백 안에서 바로 쓰면 좁혀진 타입이 풀린다.
    */
    const before = request.before
    const size = request.size ?? DEFAULT_SIZE
    const older = before === undefined ? all : all.filter((row) => row.id < BigInt(before))

    return parseNotificationsPage({
      items: older.slice(0, size).map(toResponse),
      totalCount,
      unreadCount,
      // 자르고도 남았으면 과거가 더 있다.
      hasMore: older.length > size,
    })
  }

  async markRead(_userId: string, notificationId: string): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, LATENCY_MS))
    requireLogin()

    // 실서버는 남의 알림에도 못 닿으므로 "없음" 과 "남의 것" 이 같은 답이다. 목업에는 남이
    // 없어서 없는 id 만 여기로 온다.
    if (!store.markRead(notificationId)) {
      throw new ApiError('NOT_FOUND', 404, '알림을 찾을 수 없습니다.')
    }
  }
}

/** 실서버는 토큰이 없으면 컨트롤러 단계에서 막는다. 목업에는 그 관문이 없어 여기서 본다. */
function requireLogin(): void {
  if (readPointBalance() === null) {
    throw new ApiError('UNAUTHORIZED', 401, '로그인이 필요합니다.')
  }
}
