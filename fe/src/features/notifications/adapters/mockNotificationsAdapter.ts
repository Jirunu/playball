import { NOTIFICATION_TYPES, type NotificationType } from '@app/shared'

import { ApiError } from '@/app/api/client'
import { readPointBalance } from '@/features/auth'
import type { NotificationsAdapter } from '@/features/notifications/adapters/notificationsAdapterPort'
import { parseNotificationsPage } from '@/features/notifications/api/notificationsApi'
import type { NotificationsPage, NotificationsQuery } from '@/features/notifications/model/types'

/**
 * 목업 알림 어댑터 (S15P21A503-879).
 *
 * 🔴 **가만히 있지 않는다 — 시간이 지나면 새 알림이 도착한다.**
 *
 * `-881`(새 알림 토스트)의 완료 기준은 *"새 알림이 생기면 토스트가 한 번 뜨고, 같은 알림으로
 * 다시 표시되지 않는다"* 인데, **새 알림이 실제로 도착해야** 확인할 수 있다. FE 에 테스트
 * 러너가 없어(`fe/package.json` 에 test 스크립트도 vitest 도 없다) 손으로 보는 것이 유일한
 * 수단이고, 도착이 없으면 `-881` 은 BE 다섯 장(`-870`·`-871`·`-872`·`-874`·`-876`)이 전부
 * 끝나야 비로소 확인 가능해진다. `mockEventCommentsAdapter`(`-724`)가 같은 이유로 같은 일을
 * 한다.
 *
 * | 흉내 내는 것 | 무엇을 확인하려고 |
 * |---|---|
 * | 시드 6건 (안 읽음 4 · 읽음 2, **종류 5종 전부**) | 종류별 문구·아이콘 · 배지 숫자 |
 * | ~15초마다 새 알림 1건 도착 | 폴링 → 토스트 1회 · 배지 증가 |
 * | `markRead` 가 `readAt` 을 채움 (두 번 불러도 같음) | 배지 감소 · 멱등 |
 * | 로그인 안 했으면 401 | 실서버 컨트롤러 관문 대체 |
 *
 * **같은 파서를 거친다** (코드 규칙 3). 목업이 파서를 우회하면 연동 시점에 검증되지 않은
 * 모양으로 붙는다.
 *
 * **`userId` 를 받지만 쓰지 않는다.** 포트가 요구해서 받을 뿐, 목업 세계에는 알림을 받는
 * 사람이 하나뿐이라 거를 대상이 없다 (`MockRaffleEntriesAdapter` 와 같다).
 *
 * ⚠️ 메모리에만 있다. **브라우저를 새로고침하면 시드 6건으로 돌아간다.**
 */

const LATENCY_MS = 200

/** 새 알림이 도착하는 간격(ms). 폴링 주기보다 넉넉히 길어야 "가끔 온다" 가 된다. */
const ARRIVAL_EVERY_MS = 15_000

type Row = {
  id: bigint
  type: NotificationType
  targetId: bigint
  readAt: string | null
  createdAt: string
}

/**
 * 시드 6건. **종류 5종이 모두 한 번씩 나온다** — `-880` 이 종류별 문구·아이콘을 다섯 벌
 * 그려야 해서, 하나라도 빠지면 그 분기를 손으로 볼 수 없다.
 *
 * `readAgo` 가 `null` 이면 안 읽음이다. 넷을 안 읽음으로 둬서 배지에 두 자리가 아닌
 * 현실적인 숫자가 뜨게 한다.
 */
const SEEDS: { type: NotificationType; targetId: bigint; minutesAgo: number; read: boolean }[] = [
  { type: 'BET_REJECTED', targetId: 41n, minutesAgo: 3, read: false },
  { type: 'CHARGE_FAILED', targetId: 902n, minutesAgo: 18, read: false },
  { type: 'EVENT_CANCELLED', targetId: 7n, minutesAgo: 95, read: false },
  { type: 'NFT_GENERATION_FAILED', targetId: 12n, minutesAgo: 140, read: false },
  { type: 'WITHDRAWAL_FAILED', targetId: 915n, minutesAgo: 600, read: true },
  { type: 'BET_REJECTED', targetId: 33n, minutesAgo: 1_500, read: true },
]

class Store {
  private rows: Row[] = []
  private nextId = 1n
  private nextTargetId = 1_000n
  private lastArrivalAt = Date.now()
  private arrivalCursor = 0

  constructor() {
    // 오래된 것부터 넣어 id 가 시간 순서와 같아지게 한다. 서버도 BIGSERIAL 이라 그렇다.
    for (const seed of [...SEEDS].sort((a, b) => b.minutesAgo - a.minutesAgo)) {
      const at = Date.now() - seed.minutesAgo * 60_000
      const row = this.push(seed.type, seed.targetId, at)
      // 받은 지 한참 된 것을 읽었다고 둔다. 읽은 시각은 생성보다 뒤여야 한다.
      if (seed.read) row.readAt = new Date(at + 60_000).toISOString()
    }
  }

  private push(type: NotificationType, targetId: bigint, at = Date.now()): Row {
    const row: Row = {
      id: this.nextId,
      type,
      targetId,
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
   * 🔴 **한 번 읽을 때 최대 한 건이다. 놓친 간격을 되메우지 않는다.**
   * 처음에는 `while` 로 지난 간격을 전부 채웠는데, 그러면 탭을 한 시간 두고 돌아왔을 때 첫
   * 폴링에서 수백 건이 한꺼번에 생긴다 — `-881` 의 토스트가 그 전부에 대해 터져서, 확인하려고
   * 만든 목업이 확인을 방해한다. 실제로 8분 만에 36건까지 불었다.
   * `mockEventCommentsAdapter`(`-724`)도 같은 이유로 `if` + `= now` 다.
   */
  private tick(): void {
    const now = Date.now()
    if (now - this.lastArrivalAt < ARRIVAL_EVERY_MS) return

    this.lastArrivalAt = now
    const type = NOTIFICATION_TYPES[this.arrivalCursor % NOTIFICATION_TYPES.length]
    this.arrivalCursor += 1
    // noUncheckedIndexedAccess 때문에 undefined 가능성이 남는다. 나머지 연산이라 실제로는
    // 늘 값이 있지만 타입을 우회하지 않고 첫 값으로 떨어뜨린다.
    this.push(type ?? NOTIFICATION_TYPES[0], this.nextTargetId)
    this.nextTargetId += 1n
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

export class MockNotificationsAdapter implements NotificationsAdapter {
  async list(_userId: string, query: NotificationsQuery): Promise<NotificationsPage> {
    await new Promise((resolve) => setTimeout(resolve, LATENCY_MS))
    requireLogin()

    const all = store.readAll()
    const start = (query.page - 1) * query.size

    return parseNotificationsPage({
      items: all.slice(start, start + query.size).map((row) => ({
        id: row.id.toString(),
        type: row.type,
        targetId: row.targetId.toString(),
        readAt: row.readAt,
        createdAt: row.createdAt,
      })),
      page: query.page,
      size: query.size,
      totalElements: all.length,
      // 0건이면 0 이다. 1 로 두면 "1쪽 중 1쪽" 이라면서 목록은 비어 있게 된다.
      totalPages: Math.ceil(all.length / query.size),
      unreadCount: store.unreadCount(),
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
